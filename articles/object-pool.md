---
title: Object Pool
importance: Medium
minutes: 16
summary: How an Object Pool reuses a bounded set of expensive objects like connections, the acquire/release contract, and when pooling is a mistake.
---

> **In one line:** Object Pool keeps a bounded set of expensive, reusable objects; clients borrow one, use it, and return it instead of creating and destroying their own.

> **Analogy:** A bike-share station has twenty bikes. You unlock one, ride, and dock it again; when every bike is out you wait or walk away, and the operator removes any bike with a flat tyre instead of handing it to the next rider. Where it breaks down: a docked bike does not need "resetting", but a returned software object often carries leftovers (an open transaction, a half-filled buffer) that the pool must clear.

An inventory service answers "how many units of this SKU are in stock?" a thousand times a minute. Each call opens a new database connection, which means a TCP handshake, a TLS handshake and an authentication round trip before the query even runs. Under load the service spends more time connecting than querying, and the database starts refusing new connections because hundreds are open at once. The fix is not a faster database; it is to stop creating connections per request. An Object Pool keeps a few connections open and lends them out.

## The idea

A pool owns a collection of ready-to-use objects. Clients call `acquire()` to borrow one and `release()` to give it back. The pool decides when to create new objects, how many may exist at most, what happens when all are busy, and how to reset or discard an object that comes back dirty or broken.

This is not in the original GoF catalogue, but it is a widely used creational pattern because it controls *how many* objects exist and *when* they are created.

### The problem shape that signals it

- Creating the object is expensive compared with using it (network handshakes, threads, large native buffers).
- The object is reusable: after a reset, it is as good as new.
- The underlying resource is limited (database connection slots, OS threads), so an upper bound protects the system.
- Many short-lived uses happen concurrently.

If creation is cheap, pooling adds complexity for no gain. Modern JVM allocation and garbage collection make pooling ordinary small objects counterproductive.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Reusable object | The expensive thing being shared | `DbConnection` |
| Pool | Creates, stores, lends, validates and resets objects; enforces the limit | `ConnectionPool` |
| Client | Acquires, uses, and always releases | `InventoryService` |

### Design decisions every pool must make

| Decision | Common choices |
|---|---|
| Maximum size | Fixed cap sized to the downstream resource |
| Creation | Eager (fill at startup) or lazy (create on demand up to the cap) |
| Pool exhausted | Block, block with timeout, fail fast, or grow temporarily |
| Validation | Check health on borrow, on return, or periodically |
| Reset | Clear per-use state (transactions, buffers, flags) before reuse |
| Leak detection | Log or reclaim objects held longer than expected |

> **Key insight:** A pool is two things at once: a *reuse* mechanism (skip expensive creation) and a *throttle* (never more than N in use). In production the throttle is often the more important half, because it protects the database or remote service from being overwhelmed.

### Variants

- **Fixed vs elastic.** A fixed pool holds exactly N; an elastic pool keeps a minimum idle count and grows to a maximum, shrinking idle objects after a timeout.
- **Keyed pool.** One sub-pool per key, such as per remote host in an HTTP client or per database in a multi-tenant service. Apache Commons Pool calls this a `KeyedObjectPool`.
- **Lease / handle API.** `acquire()` returns an `AutoCloseable` wrapper so try-with-resources returns the object automatically; a JDBC pooled `Connection` is exactly this.
- **Per-thread reuse.** A `ThreadLocal` holding one object per thread (historically used for `SimpleDateFormat`) gives reuse without borrowing, but no global bound and a risk of leaks in thread pools.

### Object Pool vs look-alikes

| Pattern | Sharing model | Difference |
|---|---|---|
| Object Pool | Exclusive: one borrower at a time | Objects are mutable and must come back |
| [Flyweight](#flyweight) | Shared by everyone at once | Objects are immutable; no borrowing or returning |
| Cache | Shared reads of a computed value | Evicts by policy; does not limit concurrent users |
| [Singleton](#singleton) | Exactly one, shared | No bound to manage, but no parallel use either |

## How it works in code

### Before: one new connection per request

```java
import java.util.concurrent.atomic.AtomicInteger;

// Pretend each connection costs a TCP + TLS + auth handshake.
class DbConnection {
    static final AtomicInteger opened = new AtomicInteger();
    private final int id;

    DbConnection() {
        id = opened.incrementAndGet();
        // imagine ~50 ms of network handshakes here
    }

    String query(String sql) { return "conn#" + id + " ran: " + sql; }
    void close() { /* tear down socket */ }
}

class InventoryService {
    int stockOf(String sku) {
        DbConnection c = new DbConnection();      // new connection for every call
        try {
            c.query("SELECT qty FROM stock WHERE sku='" + sku + "'");
            return sku.length() * 10;             // fake quantity
        } finally {
            c.close();
        }
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        InventoryService inventory = new InventoryService();
        Thread[] workers = new Thread[4];
        AtomicInteger served = new AtomicInteger();
        for (int i = 0; i < workers.length; i++) {
            workers[i] = new Thread(() -> {
                for (int j = 0; j < 250; j++) {
                    inventory.stockOf("SKU-" + j);
                    served.incrementAndGet();
                }
            });
            workers[i].start();
        }
        for (Thread t : workers) t.join();
        System.out.println("Requests served:     " + served.get());
        System.out.println("Connections opened:  " + DbConnection.opened.get());
    }
}
```

```output
Requests served:     1000
Connections opened:  1000
```

A thousand requests opened a thousand connections. With real handshakes that is a thousand times the setup latency, and at peak it is as many concurrent connections as there are threads.

### After: a bounded pool

```java
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class DbConnection {
    static final AtomicInteger opened = new AtomicInteger();
    private final int id;
    private boolean inTransaction;

    DbConnection() { id = opened.incrementAndGet(); }
    String query(String sql) { return "conn#" + id + " ran: " + sql; }
    void begin() { inTransaction = true; }
    void reset() { inTransaction = false; }      // clean state before reuse
    boolean isHealthy() { return true; }
}

class ConnectionPool {
    private final BlockingQueue<DbConnection> idle;
    private final Semaphore permits;             // caps total connections
    final AtomicInteger maxInUse = new AtomicInteger();
    private final AtomicInteger inUse = new AtomicInteger();

    ConnectionPool(int maxSize) {
        idle = new LinkedBlockingQueue<>();
        permits = new Semaphore(maxSize);
    }

    DbConnection acquire(long timeoutMs) throws InterruptedException {
        if (!permits.tryAcquire(timeoutMs, TimeUnit.MILLISECONDS))
            throw new IllegalStateException("pool exhausted");
        DbConnection c = idle.poll();
        if (c == null || !c.isHealthy()) c = new DbConnection();   // create lazily
        maxInUse.accumulateAndGet(inUse.incrementAndGet(), Math::max);
        return c;
    }

    void release(DbConnection c) {
        c.reset();
        inUse.decrementAndGet();
        idle.offer(c);
        permits.release();
    }
}

class InventoryService {
    private final ConnectionPool pool;
    InventoryService(ConnectionPool pool) { this.pool = pool; }

    int stockOf(String sku) throws InterruptedException {
        DbConnection c = pool.acquire(1_000);
        try {
            c.query("SELECT qty FROM stock WHERE sku='" + sku + "'");
            return sku.length() * 10;
        } finally {
            pool.release(c);                    // always give it back
        }
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        ConnectionPool pool = new ConnectionPool(2);
        InventoryService inventory = new InventoryService(pool);
        Thread[] workers = new Thread[4];
        AtomicInteger served = new AtomicInteger();
        for (int i = 0; i < workers.length; i++) {
            workers[i] = new Thread(() -> {
                try {
                    for (int j = 0; j < 250; j++) {
                        inventory.stockOf("SKU-" + j);
                        served.incrementAndGet();
                    }
                } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            });
            workers[i].start();
        }
        for (Thread t : workers) t.join();
        System.out.println("Requests served:       " + served.get());
        System.out.println("Connections opened <= 2? " + (DbConnection.opened.get() <= 2));
        System.out.println("Peak in use <= 2?        " + (pool.maxInUse.get() <= 2));
    }
}
```

```output
Requests served:       1000
Connections opened <= 2? true
Peak in use <= 2?        true
```

How the pool works:

- A `Semaphore` (a counter of permits that threads acquire and release) caps the number of borrowed connections at two. A third thread waits until one is returned, or gives up after the timeout.
- Connections are created **lazily** the first time a permit is taken and no idle connection is available. After warm-up, every request reuses one of the existing two.
- `release()` **resets** the connection before putting it back, so the next borrower does not inherit an open transaction.
- The client uses `try`/`finally` so the connection goes back even if the query throws. A missed release is a leak: the pool slowly runs dry and every thread ends up waiting.
- The output prints the cap checks instead of exact numbers because the precise count of connections created (one or two) depends on thread timing; the bound is what the design guarantees.

> **Watch out:** Never keep a reference to a pooled object after `release()`. The next borrower now owns it, and your stale reference turns into a data race that only shows up under load.

The concurrency pieces used here, `Semaphore` and `BlockingQueue`, are covered in [Locks vs Semaphores](#locks-vs-semaphores) and [Concurrent Collections](#concurrent-collections).

## Diagram

```mermaid
sequenceDiagram
    participant C as InventoryService
    participant P as ConnectionPool
    participant D as DbConnection
    C->>P: acquire(timeout)
    alt idle connection available
        P-->>C: existing connection
    else under the cap
        P->>D: new DbConnection()
        P-->>C: new connection
    else cap reached
        P-->>C: wait for a release, or timeout error
    end
    C->>D: query(sql)
    C->>P: release(connection)
    P->>D: reset()
```

The sequence shows the three outcomes of borrowing (reuse, create under the cap, wait) and the reset step on return.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| Creation costs far more than use (connections, threads) | Objects are small and cheap: the garbage collector handles them well |
| A downstream resource has a hard limit | Objects hold per-user state that is hard to reset completely |
| Usage is frequent and short | Usage is rare: idle pooled objects just waste resources |
| A mature library exists for your resource | You would be writing your own JDBC pool instead of using HikariCP |

Trade-offs: a pool adds failure modes that plain allocation does not have. Leaks (borrow without return), stale objects (a connection killed by a firewall while idle), dirty state from a previous user, and contention when the pool is undersized. Sizing is a real engineering decision: too small and threads queue, too large and you overload the database you were trying to protect.

## Real-world usage

- **JDBC connection pools** such as HikariCP, Apache Commons DBCP and application-server pools. Code calls `dataSource.getConnection()` and `connection.close()`; with a pooled `DataSource`, `close()` returns the connection to the pool instead of closing the socket.
- **Thread pools**: `java.util.concurrent.ThreadPoolExecutor` keeps worker threads alive and reuses them for many tasks. See [Thread Pools and Executors](#thread-pools-and-executors).
- **`ForkJoinPool.commonPool()`** (Java 8) is a JVM-wide pool of worker threads, sized by default to one less than the number of available processors, that parallel streams and `CompletableFuture.supplyAsync` (without an explicit executor) borrow instead of creating threads per task.
- **Apache Commons Pool** (`GenericObjectPool`, `GenericKeyedObjectPool`) provides borrow, return, validation and eviction policies; Jedis uses it to pool Redis connections.
- **HTTP clients**: Apache HttpClient's `PoolingHttpClientConnectionManager` and OkHttp's `ConnectionPool` keep open connections per route for reuse.

## In an LLD interview

- **Parking lot.** The set of parking spots behaves like a keyed pool: per vehicle type, acquire a free spot at entry, release at exit, and reject (fail fast) when full. Talking about it this way makes the concurrency requirement obvious.
- **Cab booking / food delivery.** Available drivers or delivery partners per zone are "borrowed" for a trip and returned when it ends; the "exhausted" policy is a product decision (wait, surge, or reject).
- **Logger, notification service, rate-limited API clients.** Pools of SMTP or HTTP connections, and the bound doubles as protection for the third-party provider.

**What to say:** "Opening a connection costs more than the query, and the database allows only so many, so I'll go through a bounded pool. Clients get a lease in try-with-resources so it always comes back; the pool resets it on return and discards it if it's unhealthy. When the pool is empty, callers wait up to a timeout and then fail with a clear error instead of hanging. In real code I'd use HikariCP rather than write this myself."

**Red flags interviewers notice:**

- An unbounded pool, or no answer to "what happens when it's empty?".
- `release()` not in `finally` or try-with-resources.
- Pooling cheap value objects "for performance".
- No reset step, so the next user inherits state.

## Common mistakes

- **Not releasing in `finally`** (or try-with-resources). One exception path that skips `release()` leaks an object forever.
- **Returning objects without resetting them.** The next user sees an open transaction, a half-written buffer or another user's session data.
- **Pooling cheap objects** like small DTOs or `StringBuilder`s. It usually makes performance worse and adds bugs.
- **No upper bound.** A pool that grows without limit is just a cache of leaks and does not protect the downstream resource.
- **Using a borrowed object after releasing it.** Another thread may already own it; keep borrowed references local to the `try` block.
- **Never validating idle objects.** Databases and load balancers close idle connections; hand-out-time or periodic checks prevent "connection reset" errors on the first query.

## Interview questions

**Q: What is the difference between an Object Pool and a cache?**
A cache stores values so the same result can be returned to many callers, often concurrently and read-only. A pool lends interchangeable objects exclusively: one borrower at a time, and the object must come back. Pools manage lifecycle and limits; caches manage lookups and eviction.

**Q: How would you handle a client that never returns a borrowed object?**
Track borrow times and log or reclaim objects held longer than a threshold (HikariCP calls this leak detection). Design the client API so release is automatic, for example by returning an `AutoCloseable` wrapper for try-with-resources.

**Q: What should happen when the pool is exhausted?**
Typical policies are to block until one is free, block with a timeout and then fail, or fail immediately. Blocking forever risks deadlocks and hidden outages; a timeout with a clear error is the usual production choice.

**Q: Why not pool every object to reduce garbage collection?**
Modern collectors make short-lived allocations very cheap. Pooled objects live long, survive into older heap generations, and add synchronization and reset costs. Pooling only pays off for objects with expensive external setup.

**Q: How is a pool related to [Singleton](#singleton)?**
The pool itself is often one shared instance per resource, such as one `DataSource` per database. The objects inside it are many. A pool is the "bounded many" counterpart to the singleton's "exactly one".

**Q: Follow-up: a connection sat idle for an hour and a firewall silently dropped it. The next borrower's query fails. How should the pool handle this?**
Validate before handing out (a cheap check such as JDBC's `Connection.isValid(timeout)`) or validate idle objects periodically and evict dead ones. Also retire connections after a maximum lifetime shorter than any network or database idle timeout, which is what HikariCP's `maxLifetime` setting is for.

**Q: Follow-up: should you pool small, short-lived objects such as `StringBuilder`s or request DTOs to reduce garbage collection?**
No. On a modern JVM, allocating a small object is a pointer bump in a thread-local allocation buffer, and a young-generation collection reclaims dead short-lived objects very cheaply. Pooling them keeps them alive long enough to be promoted to the old generation, adds synchronization on every borrow and return, and risks one caller seeing another's leftover state. If the real goal is to limit concurrent access to a resource, use a `Semaphore` around that resource, or a pool of the expensive resource itself.

**Q: How do you make a pool's release automatic for clients?**
Return an `AutoCloseable` lease (or a proxy of the resource whose `close()` returns it to the pool) and have clients use try-with-resources. Make `close()` idempotent so double-closing is harmless, and reject use of the lease after it is closed.

**Q: How do you size a database connection pool?**
Start from what the database can handle and the number of concurrent queries you actually need, not the number of request threads. Measure wait time on acquire and database load, then adjust. Bigger is not automatically faster.

## Practice

An invoice service renders PDFs with a `PdfRenderer` engine that is slow to start and keeps a per-job buffer. Allow at most two renderers to exist. Clients must not be able to forget to return one, a request that cannot get a renderer within 50 ms must fail with a clear message, and a renderer that crashes during a job must be thrown away rather than reused. Show two jobs in parallel, a rejected third, a crashing job, and three more jobs afterwards.

**Hint:** Wrap the borrowed object in an `AutoCloseable` lease, and decide in `close()` whether the object goes back to the idle list.

<details>
<summary>Show solution</summary>

A `Semaphore` caps renderers at two and gives the timeout policy. `acquire()` returns a `Lease`; its `close()` resets a healthy renderer and returns it, or drops a broken one, and always releases the permit. After renderer #1 crashes, only renderer #2 is left idle, so the later jobs reuse it; `reset()` clears its buffer between jobs, which is why the outputs do not accumulate.

```java
import java.util.*;
import java.util.concurrent.*;

class PdfRenderer {
    private static int created = 0;
    private final int id = ++created;
    private final StringBuilder buffer = new StringBuilder();   // per-job scratch state
    private boolean broken = false;

    String render(String invoice) {
        if (invoice.contains("corrupt")) { broken = true; throw new IllegalStateException("renderer crashed"); }
        buffer.append(invoice).append(".pdf");
        return "renderer#" + id + " -> " + buffer;
    }
    boolean isHealthy() { return !broken; }
    void reset() { buffer.setLength(0); }              // skip this and output piles up
    static int created() { return created; }
}

final class RendererPool {
    private final Deque<PdfRenderer> idle = new ArrayDeque<>();
    private final Semaphore permits;

    RendererPool(int max) { permits = new Semaphore(max); }

    // A lease is AutoCloseable, so try-with-resources always returns the renderer.
    final class Lease implements AutoCloseable {
        private final PdfRenderer renderer;
        private boolean closed;
        private Lease(PdfRenderer r) { renderer = r; }
        PdfRenderer get() { if (closed) throw new IllegalStateException("lease closed"); return renderer; }
        @Override public void close() {
            if (closed) return;
            closed = true;
            synchronized (idle) {
                if (renderer.isHealthy()) { renderer.reset(); idle.push(renderer); }   // broken ones are dropped
            }
            permits.release();
        }
    }

    Lease acquire(long timeoutMs) throws InterruptedException {
        if (!permits.tryAcquire(timeoutMs, TimeUnit.MILLISECONDS))
            throw new IllegalStateException("no renderer free within " + timeoutMs + " ms");
        PdfRenderer r;
        synchronized (idle) { r = idle.poll(); }
        return new Lease(r != null ? r : new PdfRenderer());
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        RendererPool pool = new RendererPool(2);

        try (RendererPool.Lease a = pool.acquire(50); RendererPool.Lease b = pool.acquire(50)) {
            System.out.println(a.get().render("INV-1"));
            System.out.println(b.get().render("INV-2"));
            try (RendererPool.Lease c = pool.acquire(50)) {
                System.out.println(c.get().render("INV-3"));
            } catch (IllegalStateException e) {
                System.out.println("Third request: " + e.getMessage());
            }
        }

        try (RendererPool.Lease lease = pool.acquire(50)) {
            lease.get().render("INV-4-corrupt");
        } catch (IllegalStateException e) {
            System.out.println("Job failed: " + e.getMessage());
        }

        for (String inv : Arrays.asList("INV-5", "INV-6", "INV-7")) {
            try (RendererPool.Lease lease = pool.acquire(50)) {
                System.out.println(lease.get().render(inv));
            }
        }
        System.out.println("Renderers ever created: " + PdfRenderer.created());
    }
}
```

```output
renderer#1 -> INV-1.pdf
renderer#2 -> INV-2.pdf
Third request: no renderer free within 50 ms
Job failed: renderer crashed
renderer#2 -> INV-5.pdf
renderer#2 -> INV-6.pdf
renderer#2 -> INV-7.pdf
Renderers ever created: 2
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Reuse a bounded set of expensive objects |
| Contract | acquire, use, release in `finally` |
| Must decide | Max size, creation policy, exhaustion policy, validation, reset |
| Main risks | Leaks, dirty state, stale objects, wrong size |
| Real uses | HikariCP and other JDBC pools, `ThreadPoolExecutor`, Commons Pool |
| Do not pool | Cheap, short-lived plain objects such as `StringBuilder`s or DTOs |
| vs Flyweight | Pool lends mutable objects exclusively; Flyweight shares immutable ones |

## Quiz

```quiz
[
  {"q": "Why must release() be called in a finally block?", "options": ["To make the object immutable", "So the object returns to the pool even when the work throws", "Because the JVM requires it", "To make acquire() faster"], "answer": 1, "why": "An exception that skips release() leaks the object and slowly drains the pool."},
  {"q": "Which object is the weakest candidate for pooling?", "options": ["A small immutable value object", "A database connection", "A worker thread", "An HTTP connection to a remote host"], "answer": 0, "why": "Cheap objects gain nothing from pooling and the GC handles them efficiently."},
  {"q": "What does resetting an object on release protect against?", "options": ["Exceeding the pool size", "Garbage collection pauses", "The next borrower inheriting the previous user's state", "Network timeouts"], "answer": 2, "why": "Reused objects must start clean, like a connection with no open transaction."},
  {"q": "A pool has a cap of 10 and all 10 objects are borrowed. Which exhaustion policy is the usual production choice?", "options": ["Block forever until one is returned", "Create an 11th object silently", "Wait up to a timeout, then fail with a clear error", "Return null"], "answer": 2, "why": "A bounded wait protects the resource and turns a hidden hang into a visible, handleable error."},
  {"q": "How does Object Pool differ from Flyweight?", "options": ["Pool objects are borrowed exclusively and returned; flyweights are shared by many users at once", "Flyweights must be returned after use", "Pools only hold immutable objects", "They are the same pattern with different names"], "answer": 0, "why": "Pooled objects are mutable and lent to one user at a time, while flyweights are immutable and shared simultaneously."}
]
```
