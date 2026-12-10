---
title: Locks vs Semaphores
importance: High
minutes: 16
summary: Understand how a lock gives one owner exclusive access while a semaphore hands out N permits, and how to pick the right one in a design.
---

> **In one line:** A lock lets exactly one owner thread into a critical section at a time; a semaphore holds N permits and lets up to N threads use a pool of resources at once, with no notion of ownership.

> **Analogy:** A lock is the single key to a bathroom: whoever holds it is inside, and only they can hand it back. A semaphore is a car park with a counter at the gate showing "3 spaces free": any car can enter while the number is above zero, and the counter goes up whenever any car leaves, whoever it was. The analogy breaks in one place: a real car park knows which car left, while a Java semaphore does not, so a "release" by someone who never entered still adds a space.

A hospital has three MRI machines and a waiting room full of patients. You need two different kinds of control. First, no more than three scans can run at once, because there are only three machines. Second, the shared scan log that records completed scans must be updated by one writer at a time, or entries get corrupted. The first problem is "limit concurrency to N"; the second is "exclusive access". Those map neatly onto a semaphore and a lock, and confusing the two is a classic interview slip, in both directions.

## The idea

### Locks: exclusive and owned

A **lock** (mutex, short for mutual exclusion) protects a critical section. One thread acquires it, does its work, and the *same* thread releases it. In Java: `synchronized`, `java.util.concurrent.locks.ReentrantLock`, and the write side of `ReentrantReadWriteLock`.

`ReentrantLock` adds features the `synchronized` keyword lacks:

- `tryLock()` and `tryLock(timeout, unit)` for bounded waiting.
- `lockInterruptibly()`, so a waiting thread can be cancelled.
- A fairness option in the constructor.
- `newCondition()`, giving any number of separate wait queues on one lock.
- Introspection such as `isHeldByCurrentThread()` and `getHoldCount()`.

The price is that you must call `unlock()` yourself, in a `finally` block.

### Semaphores: counting and ownerless

A **semaphore** is a counter of permits. `acquire()` takes a permit, blocking while none are left; `release()` returns one. Nothing records *who* holds a permit, so any thread may release, even one that never acquired. That makes a semaphore useful for two jobs: **limiting concurrency** to N, and **signalling** between threads (start at zero; one thread releases, another acquires). In Java: `java.util.concurrent.Semaphore`, which also supports acquiring several permits at once (`acquire(3)`), `acquireUninterruptibly()`, and even a negative initial count.

| Aspect | Lock (`ReentrantLock`) | Semaphore |
|---|---|---|
| How many holders | Exactly 1 | Up to N permits |
| Ownership | Yes: only the holder can unlock | No: any thread can release |
| Reentrant | Yes (holder can lock again, count increments) | No: a second `acquire()` takes another permit |
| Main purpose | Protect shared mutable state | Limit access to a pool of resources, or signal events |
| Condition variables | `newCondition()` gives wait/signal queues | None |
| Misuse symptom | `IllegalMonitorStateException` if a non-owner unlocks | Permit leaks or over-release silently change N |

> **Key insight:** A semaphore limits *how many* threads are inside; it does not protect data among them. Three threads holding three permits can still race on a shared `ArrayList`. If those threads share state, you need a lock (or a thread-safe structure) as well.

### Binary semaphore is not a mutex

A **binary semaphore** (one permit) looks like a lock but is not quite one. It is not reentrant, so a thread that holds the permit and calls a method that acquires again blocks on itself. It has no owner, so another thread can release it while the first is still in the critical section, silently breaking exclusion. It is the right tool for a one-shot or repeated *signal*; use a lock for mutual exclusion.

### Fairness and barging

Both classes accept a fairness flag. A **fair** lock or semaphore grants access roughly in arrival order (FIFO), which prevents [starvation](#deadlock-livelock-starvation). The default is non-fair, which allows **barging**: a thread that arrives just as the lock is freed can take it ahead of queued threads. Barging is faster because it avoids waking and context-switching a parked thread. The `ReentrantLock` Javadoc warns that fair locks can be much slower overall.

> **Watch out:** The untimed `tryLock()` and `tryAcquire()` *ignore* fairness and barge even on a fair lock or semaphore, as their Javadoc states. If you need fair behaviour with a non-blocking attempt, use the timed form `tryLock(0, TimeUnit.SECONDS)`.

### Where each one appears

Semaphore uses: limiting concurrent calls to a downstream service (the bulkhead pattern), bounding open file handles or in-flight uploads, building a simple connection pool, and handing off "one item ready" signals. Lock uses: guarding any shared mutable object such as an in-memory order book, a seat map, or a [thread-safe singleton's](#thread-safe-singleton-concurrency) lazy initialisation. For time-based limits such as "100 requests per second", neither is enough on its own; see [Rate Limiter](#rate-limiter-token-bucket-leaky-bucket).

## How it works in code

First, the wrong tool. Using one lock for "only three scans at a time" over-restricts: a lock admits exactly one thread, so two machines sit idle the whole day.

```java
import java.util.*;
import java.util.concurrent.atomic.*;

class LockedMriCentre {
    private final AtomicInteger inUse = new AtomicInteger();
    private final AtomicInteger peak = new AtomicInteger();

    synchronized void scan(String patient) throws InterruptedException {   // one at a time!
        peak.accumulateAndGet(inUse.incrementAndGet(), Math::max);
        Thread.sleep(20);                    // pretend to scan
        inUse.decrementAndGet();
    }
    int peak() { return peak.get(); }
}

public class Main {
    // Java 8 helper: create and start a platform thread.
    static Thread startThread(Runnable task) {
        Thread t = new Thread(task);
        t.start();
        return t;
    }

    public static void main(String[] args) throws InterruptedException {
        LockedMriCentre centre = new LockedMriCentre();
        List<Thread> patients = new ArrayList<>();
        for (int i = 1; i <= 6; i++) {
            String name = "patient-" + i;
            patients.add(startThread(() -> {
                try { centre.scan(name); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            }));
        }
        for (Thread t : patients) t.join();
        System.out.println("machines available: 3");
        System.out.println("peak machines in use: " + centre.peak());
    }
}
```

```output
machines available: 3
peak machines in use: 1
```

The design below uses each tool for its own job. A fair `Semaphore(3)` caps concurrent scans; a `ReentrantLock` protects the shared log. It also demonstrates the ownership difference directly: a permit released by another thread can be acquired, while unlocking a `ReentrantLock` from a non-owner thread throws.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.concurrent.locks.*;

// Semaphore: up to N holders at once (a pool of identical resources).
class MriCentre {
    private final Semaphore machines;
    private final AtomicInteger inUse = new AtomicInteger();
    private final AtomicInteger peak = new AtomicInteger();
    MriCentre(int count) { machines = new Semaphore(count, true); }   // fair: FIFO order

    void scan(String patient, ScanLog log) throws InterruptedException {
        machines.acquire();                      // blocks while all machines are busy
        try {
            int now = inUse.incrementAndGet();
            peak.accumulateAndGet(now, Math::max);
            Thread.sleep(20);                    // pretend to scan
            log.record(patient);
        } finally {
            inUse.decrementAndGet();
            machines.release();                  // always give the permit back
        }
    }
    int peak() { return peak.get(); }
}

// Lock: exactly one holder at a time, and only the owner may unlock.
class ScanLog {
    private final ReentrantLock lock = new ReentrantLock();
    private final List<String> entries = new ArrayList<>();   // guarded by lock
    void record(String patient) {
        lock.lock();
        try { entries.add(patient); } finally { lock.unlock(); }
    }
    int size() {
        lock.lock();
        try { return entries.size(); } finally { lock.unlock(); }
    }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        MriCentre centre = new MriCentre(3);
        ScanLog log = new ScanLog();
        List<Thread> patients = new ArrayList<>();
        for (int i = 1; i <= 12; i++) {
            String name = "patient-" + i;
            patients.add(new Thread(() -> {
                try { centre.scan(name, log); }
                catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            }));
        }
        for (Thread t : patients) t.start();
        for (Thread t : patients) t.join();

        System.out.println("scans logged: " + log.size());
        System.out.println("never more than 3 machines in use: " + (centre.peak() <= 3));

        // A permit is not owned: any thread may release it. A lock is owned.
        Semaphore s = new Semaphore(0);
        Thread other = new Thread(s::release);   // a different thread "signals"
        other.start(); other.join();
        System.out.println("permit released by another thread: " + s.tryAcquire());

        ReentrantLock lock = new ReentrantLock();
        Thread stranger = new Thread(() -> {
            try { lock.unlock(); }
            catch (IllegalMonitorStateException e) {
                System.out.println("unlock by non-owner -> IllegalMonitorStateException");
            }
        });
        stranger.start(); stranger.join();
    }
}
```

```output
scans logged: 12
never more than 3 machines in use: true
permit released by another thread: true
unlock by non-owner -> IllegalMonitorStateException
```

The output is the same every run because it prints only invariants: all 12 scans are logged, peak usage never exceeds the permit count, and the ownership rules behave as documented.

> **Interview tip:** Point at the two `finally` blocks. If a scan throws and the permit is never released, the centre permanently loses a machine; three such failures and every future patient blocks forever. Interviewers listen for "release in finally" and "acquire before the try".

Both classes offer bounded waiting, useful when blocking forever is unacceptable, for example returning "all machines busy, try later" instead of tying up a request thread:

```java
if (!machines.tryAcquire(2, TimeUnit.SECONDS)) {
    throw new ServiceBusyException("No MRI machine free");
}
try { runScan(); } finally { machines.release(); }   // release only after a successful acquire
```

## Diagram

```mermaid
classDiagram
    class MriCentre {
        -machines Semaphore
        -inUse AtomicInteger
        -peak AtomicInteger
        +scan(String patient, ScanLog log)
        +peak() int
    }
    class ScanLog {
        -lock ReentrantLock
        -entries List
        +record(String patient)
        +size() int
    }
    class Semaphore {
        +acquire()
        +release()
        +tryAcquire() boolean
    }
    class ReentrantLock {
        +lock()
        +unlock()
    }
    MriCentre --> Semaphore : 3 fair permits
    MriCentre --> ScanLog : record() inside permit
    ScanLog --> ReentrantLock : exclusive access to entries
```

The semaphore bounds how many threads are inside `MriCentre.scan()` at once, while the separate lock in `ScanLog` makes each `record()` and `size()` exclusive among those threads.

## When to use it and when not to

| Use a lock when | Use a semaphore when |
|---|---|
| You protect shared mutable state with an invariant | You limit how many threads use a pool of N identical resources |
| The same thread acquires and releases | One thread signals another (release from producer, acquire in consumer) |
| You need reentrancy or `Condition` queues | You build a bulkhead or throttle around a slow dependency |
| You want misuse to fail loudly | You need to acquire several units at once (`acquire(n)`) |

Trade-offs:

- A semaphore's lack of ownership is flexible but easy to misuse: releasing twice silently raises capacity from 3 to 4, and nothing throws.
- Locks are stricter and safer for data protection, but admit only one thread, which is wasteful when the resource genuinely has N copies.
- A semaphore says nothing about *which* resource you got. For a real pool you also need a thread-safe structure holding the resources, as in the practice below.
- Neither tool bounds a *rate* over time; permits are returned as soon as work finishes.

## Real-world usage

- `java.util.concurrent.Semaphore` is the JDK counting semaphore, with fair and non-fair modes and multi-permit `acquire(int)`.
- Resilience4j's semaphore-based bulkhead (`Bulkhead`, implemented by `SemaphoreBulkhead`) limits concurrent calls to a dependency using a semaphore.
- `java.util.concurrent.locks.ReentrantLock` backs many JDK classes; `ArrayBlockingQueue` and `LinkedBlockingQueue` guard their buffers with it and wait on its `Condition` objects.
- Both `ReentrantLock` and `Semaphore` are built on `AbstractQueuedSynchronizer`, the JDK framework that manages the wait queue: exclusive mode for the lock, shared mode for permits.
- Connection pools such as HikariCP cap the number of connections and make callers wait up to `connectionTimeout` for one, the same bounded-acquire idea as `tryAcquire(timeout)`.

## In an LLD interview

- **Parking lot**: the number of free spots per vehicle type is naturally a semaphore (`tryAcquire` for "lot full"), while assigning a *specific* spot and updating the floor map needs a lock or a CAS.
- **Rate limiter / API gateway**: a "max 10 concurrent requests per client" rule is a `Semaphore(10)` per client; "max 10 requests per second" is a token bucket, not a semaphore.
- **Hotel or cab booking with a third-party API**: a `PaymentGatewayClient` wrapped in a semaphore bulkhead stops a slow gateway from consuming every request thread.

**What to say:** "I need two different controls here. Limiting how many requests can hit the payment gateway at once is a counting problem, so I'll use a `Semaphore` with `tryAcquire` and a timeout, and release in `finally`. Updating the booking record is mutual exclusion on shared state, so that gets a lock. I won't use a binary semaphore as a mutex because it isn't reentrant and has no owner. And I'll remember the semaphore doesn't protect data among the N threads it lets in."

**Red flags interviewers notice:**

- Using a lock where the resource has N copies, or a semaphore to guard a shared data structure.
- Releasing a permit in `finally` even when `tryAcquire` failed.
- Calling a binary semaphore "the same as a mutex".
- Suggesting a semaphore for requests-per-second limits.

## Common mistakes

- **Using a binary semaphore as a mutex**, then calling a method that acquires it again. The thread blocks on itself. Fix: use `ReentrantLock` for exclusion.
- **Forgetting `release()` in `finally`**, leaking permits until the system grinds to a halt. Fix: acquire, then `try { ... } finally { release(); }`.
- **Releasing a permit you never acquired**, for example in a `finally` after a failed `tryAcquire`. The limit silently rises. Fix: only enter the `try` after a successful acquire.
- **Assuming a semaphore protects data.** With 3 permits, 3 threads can still race on a shared list. Fix: add a lock or a concurrent collection.
- **Calling `lock()` inside the `try`.** If `lock()` fails, `finally` calls `unlock()` on a lock you do not hold. Fix: `lock.lock(); try { ... } finally { lock.unlock(); }`.
- **Turning on fairness everywhere.** Fair locks have notably lower throughput. Fix: use fairness only where starvation is observed or a contract requires FIFO.

## Interview questions

**Q: What is the core difference between a lock and a semaphore?**
A lock allows one owner and only the owner can release it. A semaphore holds N permits, allows up to N concurrent holders and has no ownership, so any thread can release a permit.

**Q: Is a binary semaphore the same as a mutex?**
Functionally close, but no. A mutex has an owner and in Java is reentrant; a binary semaphore has no owner, is not reentrant, and can be released by another thread. That makes it good for signalling but risky for mutual exclusion.

**Q: How would you limit a service to 10 concurrent calls to a payment gateway?**
Wrap the call in a `Semaphore(10)`: `tryAcquire` with a timeout, call the gateway inside `try`, `release` in `finally`, and fail fast if no permit is available. That is the bulkhead pattern.

**Q: What does fairness mean for a lock or semaphore?**
A fair one grants access in approximately the order threads asked. It prevents starvation but reduces throughput, because the lock cannot be handed to an already-running thread that arrived later; it must wake the queued one.

**Q: Can a semaphore be used to implement a bounded buffer?**
Yes. The classic solution uses two counting semaphores (empty slots and filled slots) plus a mutex for the buffer itself. In Java you would normally just use an `ArrayBlockingQueue`.

**Q: Why put `lock()` before the `try` block?**
If `lock()` threw inside `try`, the `finally` would call `unlock()` on a lock the thread does not own, throwing `IllegalMonitorStateException` and hiding the original error.

**Q: What do `ReentrantLock` and `Semaphore` have in common internally?**
Both are built on `AbstractQueuedSynchronizer`, which keeps an atomic state integer and a FIFO queue of parked threads. A lock uses exclusive mode with the state as the hold count; a semaphore uses shared mode with the state as the number of available permits.

**Q: Follow-up: your fair semaphore still lets late threads jump the queue. Why?**
Probably because the code uses the untimed `tryAcquire()`, which barges regardless of the fairness setting. Use `tryAcquire(0, TimeUnit.SECONDS)` to respect fairness, or `acquire()` if blocking is acceptable.

**Q: Follow-up: after a week in production, your pool of 20 permits behaves like a pool of 23. What happened?**
Some code path released permits it never acquired, most likely a `finally` that runs after a failed or timed-out `tryAcquire`, or a double release on an error path. Semaphores do not check ownership, so the count just grows. Structure the code so `release()` is only reachable after a successful acquire, and monitor `availablePermits()`.

## Practice

Build a `DbConnectionPool` for a food delivery backend with three connections. `borrow(timeout)` returns a free connection or empty if none frees up within the timeout; `giveBack(conn)` returns it. Ten order-processing threads each run five queries. Print the total queries run, whether more than three connections were ever in use, and how many connections are back in the pool. Then show that a fourth borrow fails fast while all three are held.

**Hint:** A `Semaphore(3)` counts free connections; a `ConcurrentLinkedQueue` holds the actual connection objects, because the semaphore does not know which one you get.

<details>
<summary>Show solution</summary>

The semaphore decides *whether* a thread may take a connection; the concurrent queue decides *which* one. Releasing happens only after the connection is back in the queue, so a waiting thread always finds one. The final fail-fast check holds all three connections on the main thread, so the timed borrow deterministically returns empty.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

final class Connection {
    private final String id;
    Connection(String id) { this.id = id; }
    String id() { return id; }
}

class DbConnectionPool {
    private final Semaphore free;
    private final Queue<Connection> idle = new ConcurrentLinkedQueue<>();
    private final AtomicInteger inUse = new AtomicInteger(), peak = new AtomicInteger();

    DbConnectionPool(int size) {
        for (int i = 1; i <= size; i++) idle.add(new Connection("conn-" + i));
        free = new Semaphore(size, true);
    }

    Optional<Connection> borrow(long timeoutMs) throws InterruptedException {
        if (!free.tryAcquire(timeoutMs, TimeUnit.MILLISECONDS)) return Optional.empty();
        peak.accumulateAndGet(inUse.incrementAndGet(), Math::max);
        return Optional.of(idle.poll());          // a permit guarantees one is idle
    }

    void giveBack(Connection c) {
        inUse.decrementAndGet();
        idle.add(c);
        free.release();                           // only after the connection is back
    }

    int peak() { return peak.get(); }
    int idleCount() { return idle.size(); }
}

public class Main {
    // Java 8 helper: create and start a platform thread.
    static Thread startThread(Runnable task) {
        Thread t = new Thread(task);
        t.start();
        return t;
    }

    public static void main(String[] args) throws InterruptedException {
        DbConnectionPool pool = new DbConnectionPool(3);
        AtomicInteger queries = new AtomicInteger();
        List<Thread> workers = new ArrayList<>();
        for (int w = 0; w < 10; w++) {
            workers.add(startThread(() -> {
                for (int q = 0; q < 5; q++) {
                    try {
                        Connection c = pool.borrow(2_000)
                                .orElseThrow(() -> new IllegalStateException("no connection in 2 s"));
                        try { Thread.sleep(2); queries.incrementAndGet(); }
                        finally { pool.giveBack(c); }
                    } catch (InterruptedException e) { return; }
                }
            }));
        }
        for (Thread t : workers) t.join(10_000);
        System.out.println("queries run: " + queries.get());
        System.out.println("more than 3 in use at once: " + (pool.peak() > 3));
        System.out.println("connections back in pool: " + pool.idleCount());

        List<Connection> held = new ArrayList<>();
        for (int i = 0; i < 3; i++) held.add(pool.borrow(100).get());   // all three are idle here
        System.out.println("4th borrow while all held: " + pool.borrow(100));
        held.forEach(pool::giveBack);
        System.out.println("after returning: " + pool.idleCount() + " idle");
    }
}
```

```output
queries run: 50
more than 3 in use at once: false
connections back in pool: 3
4th borrow while all held: Optional.empty
after returning: 3 idle
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Lock | One owner, owner unlocks, reentrant |
| Semaphore | N permits, no owner, not reentrant |
| Binary semaphore | Good for signals, not a drop-in mutex |
| Release in finally | Leaked permits shrink capacity forever |
| Over-release | Silently raises the limit; release only after acquiring |
| Semaphore uses | Resource pools, bulkheads, signalling |
| tryLock / tryAcquire | Bounded waiting; untimed forms barge past fairness |
| Shared internals | Both built on AbstractQueuedSynchronizer |

## Quiz

```quiz
[
  {"q": "A thread that never acquired a Semaphore calls release(). What happens?", "options": ["IllegalMonitorStateException", "It blocks", "The available permit count increases by one", "Nothing"], "answer": 2, "why": "Semaphores have no ownership, so any thread may release and the count simply goes up."},
  {"q": "You must allow at most 5 concurrent uploads to a storage service. Best fit?", "options": ["ReentrantLock", "Semaphore with 5 permits", "volatile boolean", "synchronized method"], "answer": 1, "why": "Counting permits is exactly what a semaphore provides."},
  {"q": "A method holding a binary semaphore calls another method that acquires the same semaphore. What happens?", "options": ["The thread blocks on itself", "It succeeds because semaphores are reentrant", "The JVM throws IllegalStateException", "The semaphore gets a second permit automatically"], "answer": 0, "why": "Semaphores are not reentrant, so the second acquire waits for a permit that only this thread could release."},
  {"q": "Three threads hold the three permits of a Semaphore(3) and all append to one shared ArrayList. Is the list safe?", "options": ["Yes, the semaphore serialises them", "Yes, if the semaphore is fair", "Only if the list is declared final", "No, a semaphore limits count but does not give mutual exclusion"], "answer": 3, "why": "Up to three threads are inside together, so they can still race on the list."},
  {"q": "Which requirement is NOT a good fit for a Semaphore on its own?", "options": ["At most 20 open file handles", "At most 100 API requests per second", "At most 4 concurrent video transcodes", "Signal a consumer that one item is ready"], "answer": 1, "why": "Permits come back as soon as work finishes, so a semaphore bounds concurrency, not a rate over time."}
]
```
