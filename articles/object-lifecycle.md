---
title: Object Lifecycle
importance: Medium
minutes: 16
summary: The stages of a Java object from allocation to garbage collection, how reachability decides its fate, and how to design lifecycles that do not leak.
---

> **In one line:** An object's lifecycle is the path from creation through use to becoming unreachable and being reclaimed, and good design makes the meaningful stages (open, active, closed) explicit instead of leaving them to the garbage collector.

> **Analogy:** A library book's life is not over when you stop reading it; it is over when nobody has it checked out and it is not on any shelf list. If your name is still on the loan record, the library considers the book yours, no matter how long it has been gathering dust under your bed. The garbage collector works the same way: it only reclaims objects nobody can reach, so the real question is always "who still has this on their list?".

A chat server creates a `ChatSession` when a user connects and registers it with the room so it receives new messages. When the user disconnects, the handler just drops its own reference, assuming the garbage collector will clean up. But the room still holds the session in its listener list. After a busy weekend, the server has a million dead sessions in memory, each still being sent every message, and it falls over with `OutOfMemoryError`. The JVM did nothing wrong: those objects were still reachable. Understanding the lifecycle is how you notice who is still holding on.

## The idea

There are two lifecycles to think about: the one the JVM manages, and the one your domain needs.

### The JVM lifecycle

| Stage | What happens |
|---|---|
| Class loading and initialisation | The class is loaded once; static initialisers run on first active use |
| Allocation | `new` reserves heap memory; fields get default values (0, `false`, `null`) |
| Construction | Field initialisers and the constructor run, parent first ([Constructors and Destructors](#constructors-and-destructors)) |
| In use | Reachable from a GC root: a local variable on a live thread's stack, a static field, an active thread, a JNI reference |
| Unreachable | No chain of strong references from any GC root; eligible for collection |
| Collected | The garbage collector reclaims memory at a time of its choosing |

The key rule: **an object is alive as long as it is reachable, not as long as you are "using" it.** Setting your own variable to `null` changes nothing if a collection, cache, listener list or static field still points to the object. Conversely, an object can become unreachable while a method that created it is still running, if no later code uses the reference.

> **Key insight:** A Java memory leak is not "memory the GC forgot"; it is an object your program no longer needs but still references. So every leak has an owner: some collection, field or thread that should have let go. Finding leaks means asking "who holds a reference to this, and when should they drop it?".

### How the collector sees objects

HotSpot's collectors (Parallel GC is the Java 8 default; G1, available in Java 8, became the default later, and newer versions add others such as ZGC) are *generational* or region-based: most objects die young, so new objects are allocated in a young area that is collected often and cheaply, and survivors are promoted to an old area collected less often. This is why short-lived immutable objects are cheap in Java, and why long-lived caches that keep growing are expensive: they get promoted and make old-generation collections slower. Reachability, not age, still decides whether an object can be reclaimed. The JIT's escape analysis can also avoid heap allocation entirely for some objects that never leave a method.

### Reference strengths

`java.lang.ref` provides weaker references for special cases:

- **Strong**: normal references; prevent collection.
- **Soft** (`SoftReference`): cleared when memory is tight; historically used for caches, though a bounded cache with eviction is usually more predictable.
- **Weak** (`WeakReference`, `WeakHashMap`): cleared once no strong or soft references remain; useful for canonicalising maps and metadata attached to objects you don't own.
- **Phantom** (`PhantomReference` with a `ReferenceQueue`): lets you run cleanup after an object becomes unreachable, without being able to resurrect it.

> **Watch out:** Weak references are a tool, not a fix for sloppy lifecycles. Relying on GC timing for business behaviour (like "stop sending messages to disconnected users") is non-deterministic: the session may keep receiving messages for seconds or minutes until the next collection. Business lifecycle must be explicit.

### The domain lifecycle

Many objects have meaningful states beyond "alive": a session is `CREATED`, `ACTIVE`, then `CLOSED`; a booking is `HELD`, `CONFIRMED`, `EXPIRED`. Making those states explicit, usually with an [enum](#enums), lets the object:

- reject operations in the wrong state (sending on a closed session),
- acquire and release what it needs (subscribe and unsubscribe, open and close sockets) exactly once,
- make cleanup idempotent, so calling `close()` twice is harmless.

A useful habit is pairing: every `subscribe` has an `unsubscribe`, every `open` a `close`, every `acquire` a `release`, every `ThreadLocal.set` in pooled threads a `remove`. If you can't point to where the second half happens, you have found a leak.

### Pooled and reused objects

Some objects are deliberately *not* thrown away: database connections, threads and large buffers are borrowed from a pool and returned. Their lifecycle has an extra loop (idle, borrowed, returned, possibly reset, borrowed again), and the classic bug is a borrower that never returns the object. Wrapping the borrowed object in an `AutoCloseable` lease, so that `close()` means "give it back", uses the same try-with-resources machinery to make returning automatic. See [Object Pool](#object-pool).

> **Interview tip:** When you introduce any object that registers itself somewhere or holds a resource, say in the same breath how it is released: "the session subscribes in `open()` and unsubscribes in `close()`, which is idempotent and called from try-with-resources or a disconnect handler." Interviewers rarely ask about cleanup, but they notice when it's there.

## How it works in code

### Before: dropped reference, still reachable

```java
import java.util.*;

class ChatRoom {
    private final List<ChatSession> listeners = new ArrayList<>();
    void join(ChatSession s) { listeners.add(s); }
    int deliver(String msg) { for (ChatSession s : listeners) s.receive(msg); return listeners.size(); }
    int listenerCount() { return listeners.size(); }
}

class ChatSession {
    private final String user;
    private final List<String> inbox = new ArrayList<>();
    ChatSession(String user, ChatRoom room) { this.user = user; room.join(this); }
    void receive(String msg) { inbox.add(msg); }
}

public class Main {
    public static void main(String[] args) {
        ChatRoom room = new ChatRoom();
        for (int i = 0; i < 1000; i++) {
            ChatSession s = new ChatSession("user" + i, room);
            s = null; // "disconnect": the handler forgets the session
        }
        System.out.println("Listeners still registered: " + room.listenerCount());
        System.out.println("Messages pushed to dead sessions: " + room.deliver("hello"));
    }
}
```

```output
Listeners still registered: 1000
Messages pushed to dead sessions: 1000
```

All 1,000 sessions are still reachable through the room's list, so none can be collected, and each keeps receiving messages. (The constructor also leaks `this` to the room before construction finishes, another lifecycle smell.)

### After: an explicit, idempotent lifecycle

```java
import java.util.*;

class ChatRoom {
    private final Set<ChatSession> listeners = new LinkedHashSet<>();
    void subscribe(ChatSession s) { listeners.add(s); }
    void unsubscribe(ChatSession s) { listeners.remove(s); }
    int deliver(String msg) { for (ChatSession s : listeners) s.receive(msg); return listeners.size(); }
    int listenerCount() { return listeners.size(); }
}

class ChatSession implements AutoCloseable {
    enum State { CREATED, ACTIVE, CLOSED }

    private final String user;
    private final ChatRoom room;
    private final List<String> inbox = new ArrayList<>();
    private State state = State.CREATED;

    ChatSession(String user, ChatRoom room) { this.user = user; this.room = room; } // no escaping this

    void open() {
        if (state != State.CREATED) throw new IllegalStateException(user + " cannot open from " + state);
        room.subscribe(this);
        state = State.ACTIVE;
    }

    void receive(String msg) { if (state == State.ACTIVE) inbox.add(msg); }

    void send(String msg) {
        if (state != State.ACTIVE) throw new IllegalStateException(user + " is " + state);
        room.deliver(user + ": " + msg);
    }

    @Override public void close() {
        if (state == State.CLOSED) return;   // idempotent
        room.unsubscribe(this);
        state = State.CLOSED;
    }

    State state() { return state; }
    int inboxSize() { return inbox.size(); }
}

public class Main {
    public static void main(String[] args) {
        ChatRoom room = new ChatRoom();
        for (int i = 0; i < 1000; i++) {
            try (ChatSession s = new ChatSession("user" + i, room)) {
                s.open();
            } // close() runs here even if open() or later code throws
        }
        System.out.println("Listeners after 1000 disconnects: " + room.listenerCount());

        ChatSession asha = new ChatSession("asha", room);
        ChatSession ravi = new ChatSession("ravi", room);
        asha.open(); ravi.open();
        asha.send("hi ravi");
        System.out.println("ravi inbox: " + ravi.inboxSize() + ", listeners: " + room.listenerCount());

        ravi.close();
        ravi.close();                        // harmless second call
        try {
            ravi.send("are you there?");
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        System.out.println("asha " + asha.state() + ", ravi " + ravi.state() + ", listeners: " + room.listenerCount());
    }
}
```

```output
Listeners after 1000 disconnects: 0
ravi inbox: 1, listeners: 2
Rejected: ravi is CLOSED
asha ACTIVE, ravi CLOSED, listeners: 1
```

The session acquires its subscription in `open()` and releases it in `close()`, and try-with-resources guarantees the release. Once closed and dropped, nothing reaches the session, so the GC can reclaim it. The state enum turns misuse (sending after close) into a clear error, and `close()` is safe to call twice. The constructor no longer publishes `this`, so the room never sees a half-built session.

## Diagram

```mermaid
stateDiagram-v2
    [*] --> CREATED : new ChatSession(user, room)
    CREATED --> ACTIVE : open() and room.subscribe
    ACTIVE --> ACTIVE : send() or receive()
    ACTIVE --> CLOSED : close() and room.unsubscribe
    CREATED --> CLOSED : close()
    CLOSED --> CLOSED : close() again is a no-op
    CLOSED --> Unreachable : last reference dropped
    Unreachable --> [*] : garbage collected
```

The domain states (`ChatSession.State`) end at `CLOSED`, which removes the room's reference so the JVM's own lifecycle can finish with collection.

## When to use it and when not to

| Model an explicit lifecycle when | Let the GC handle it when |
|---|---|
| The object registers itself somewhere (listeners, caches, schedulers) | The object is a plain value with no external links |
| It holds files, sockets, threads, locks or native memory | It lives only inside one method call |
| Operations are valid only in certain states | Its state never changes ([Immutability](#immutability)) |
| The runtime calls lifecycle hooks (a JVM shutdown hook) | Adding `close()` would just be ceremony |
| It is borrowed from a pool and must be returned | It is created and discarded in a tight loop |

Trade-off: explicit lifecycles add states, checks and tests. For short-lived value objects, that's pure overhead; for long-lived, registered or resource-holding objects, it is the only reliable way to avoid leaks and "zombie" behaviour such as notifications sent to users who left.

## Real-world usage

- **`Runtime.getRuntime().addShutdownHook(thread)`**: the JVM starts every registered hook thread during an orderly shutdown (normal exit, `System.exit`, Ctrl+C), the standard place to flush buffers and close long-lived resources.
- **`java.lang.ThreadLocal.remove()`**: in thread pools, worker threads live for the whole application, so values set in a `ThreadLocal` and never removed stay reachable (and can leak into the next request).
- **`java.util.WeakHashMap`**: drops entries whose keys are no longer strongly reachable, which suits metadata attached to objects owned elsewhere.
- **`java.lang.ref.PhantomReference` with a `ReferenceQueue`**: the GC enqueues the reference after its object becomes phantom reachable, so a background thread can poll the queue and release native resources as a safety net.
- **HikariCP**: calling `close()` on a pooled `Connection` returns it to the pool instead of closing the physical connection, so try-with-resources gives correct pool lifecycle for free.

## In an LLD interview

Lifecycles hide inside many classic problems:

- **Notification service / chat:** subscriptions and sessions must be removed on disconnect, or the [Observer](#observer) subject leaks memory and keeps notifying dead clients.
- **BookMyShow / hotel booking:** a seat hold or room hold has states (`HELD`, `CONFIRMED`, `EXPIRED`); an expiry job or timestamp check must release holds, otherwise inventory leaks just like memory does.
- **Rate limiter or LRU cache:** per-user buckets or cache entries must be evicted (by size or idle time), or the map grows for every user who ever called the API.

**What to say:** "For each long-lived or resource-holding object I make the lifecycle explicit: a state enum, an `open` or `acquire` that registers it, and an idempotent `close` that unregisters it, used with try-with-resources or a disconnect hook. Anything stored in a map or registry has an eviction rule. I don't rely on the garbage collector or weak references for business behaviour, only for memory."

**Red flags interviewers notice:**

- Registries, listener lists or maps with only `add` and no `remove`.
- Holds or reservations with no expiry.
- `this` passed to other objects from inside a constructor.
- Calling `System.gc()` or setting references to `null` as a cleanup strategy.

## Common mistakes

- **Assuming `obj = null` frees memory.** It only removes one reference. Fix: remove the object from every collection or registry that holds it.
- **Forgetting to unregister listeners or callbacks.** Observers registered with long-lived subjects are a classic leak. Fix: pair every subscribe with an unsubscribe in `close()`.
- **Unbounded static caches.** A static `Map` that only grows holds every entry for the life of the class loader. Fix: bound it and evict (for example with Caffeine or an LRU map).
- **Calling `System.gc()` to "fix" leaks.** It is only a hint and cannot collect reachable objects. Fix: find and remove the reference.
- **Publishing `this` from a constructor.** Other code may use a half-built object. Fix: register in a separate `open()` or `start()`.
- **Non-idempotent `close()`.** Double-close can throw or double-release. Fix: track state and make the second call a no-op.
- **ThreadLocals in pooled threads without `remove()`.** Values outlive the request. Fix: clear them in a `finally` block.

## Interview questions

**Q: When is an object eligible for garbage collection?**
When it can no longer be reached through any chain of strong references from a GC root, such as live thread stacks, static fields or JNI handles. Eligibility doesn't mean immediate collection; the collector decides when.

**Q: Can Java have memory leaks with a garbage collector?**
Yes. A leak in Java is an object that is no longer needed but is still reachable, typically through collections, caches, listener lists, static fields or ThreadLocals in pooled threads. The GC can't know you don't need it.

**Q: What are weak references used for?**
To refer to an object without keeping it alive. `WeakHashMap` drops entries once keys are only weakly reachable, which suits metadata attached to objects owned by someone else. They are not a substitute for explicit cleanup of resources.

**Q: What lifecycle hooks does plain Java (Java 8) give you?**
Initialisation happens in constructors and initialiser blocks, ideally followed by an explicit `open()` or `start()` so `this` doesn't escape. Scoped release comes from `AutoCloseable.close()` with try-with-resources, and process-wide release from `Runtime.addShutdownHook`, whose threads the JVM starts (in no guaranteed order) on orderly shutdown. `Object.finalize()` exists but is unpredictable and should not be relied on; `PhantomReference` with a `ReferenceQueue` is only a safety net.

**Q: Why make `close()` idempotent?**
Cleanup may be triggered from several places, such as a finally block and a shutdown hook. If the second call is a no-op, you avoid double-release bugs and exceptions during shutdown. `java.io.Closeable` documents that closing an already closed stream has no effect.

**Q: What is the difference between the JVM lifecycle and a domain lifecycle?**
The JVM lifecycle is about memory: allocated, reachable, collected. A domain lifecycle is about meaning: a session is active or closed, a booking is held or confirmed. The domain lifecycle should release references so the JVM lifecycle can end.

**Q: Why are short-lived objects cheap in Java?**
Generational collectors allocate new objects in a young area by bumping a pointer, and collect that area frequently by copying only the few survivors. Objects that die young cost almost nothing to reclaim, which is why creating small immutable objects is usually fine.

**Q: Follow-up: two objects reference each other, but nothing else references either. Will they be collected?**
Yes. Java's collectors trace reachability from GC roots rather than counting references, so a cycle that is unreachable from any root is garbage like anything else. Reference-counting schemes struggle with cycles; tracing collectors do not.

**Q: Follow-up: your service's memory grows slowly over days, but heap dumps show no single huge object. Where would you look?**
At collections that only grow: listener lists, caches without eviction, maps keyed by user or session ID, and ThreadLocals in pooled threads. A heap dump's dominator tree usually shows a long-lived owner such as a static map holding many small entries. Then find the missing remove, unsubscribe or eviction rule.

## Practice

A food delivery backend borrows database connections from a small pool. Design a `ConnectionPool` with a fixed number of connections and a `Lease` class implementing `AutoCloseable`, where `close()` returns the connection to the pool exactly once even if called twice. Borrowing when the pool is empty must fail fast with a clear message. Show that a lease is returned even when the work inside try-with-resources throws, and print the number of idle connections along the way.

**Hint:** Keep idle connection names in a `Deque`; the lease remembers its connection and a `returned` flag.

<details>
<summary>Show solution</summary>

The lease makes the borrowed connection's lifecycle explicit: acquire in `pool.borrow()`, release in `close()`. Try-with-resources guarantees the release on every path, and the flag makes a second `close()` harmless, so the pool can never receive the same connection twice.

```java
import java.util.*;

class ConnectionPool {
    private final Deque<String> idle = new ArrayDeque<>();

    ConnectionPool(int size) {
        for (int i = 1; i <= size; i++) idle.add("conn-" + i);
    }

    Lease borrow() {
        String conn = idle.pollFirst();
        if (conn == null) throw new IllegalStateException("pool exhausted");
        return new Lease(this, conn);
    }

    void giveBack(String conn) { idle.addFirst(conn); }

    int idleCount() { return idle.size(); }
}

class Lease implements AutoCloseable {
    private final ConnectionPool pool;
    private final String connection;
    private boolean returned;

    Lease(ConnectionPool pool, String connection) {
        this.pool = pool;
        this.connection = connection;
    }

    String query(String sql) {
        if (returned) throw new IllegalStateException(connection + " already returned");
        return connection + " ran: " + sql;
    }

    @Override public void close() {
        if (returned) return;
        returned = true;
        pool.giveBack(connection);
    }
}

public class Main {
    public static void main(String[] args) {
        ConnectionPool pool = new ConnectionPool(2);

        try (Lease a = pool.borrow(); Lease b = pool.borrow()) {
            System.out.println(a.query("select menu"));
            System.out.println("idle while both borrowed: " + pool.idleCount());
            pool.borrow();
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        System.out.println("idle after block: " + pool.idleCount());

        Lease manual = pool.borrow();
        manual.close();
        manual.close();
        System.out.println("idle after double close: " + pool.idleCount());
        try {
            manual.query("select orders");
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }
}
```

```output
conn-1 ran: select menu
idle while both borrowed: 0
Rejected: pool exhausted
idle after block: 2
idle after double close: 2
Rejected: conn-1 already returned
```

Both leases were returned before the `catch` ran, because try-with-resources closes resources before handling the exception.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Alive means | Reachable from a GC root, not "still in use" |
| `null` assignment | Removes one reference only |
| Leaks | Collections, listeners, statics, ThreadLocals, holds without expiry |
| Reference types | Strong, soft, weak, phantom |
| Cycles | Unreachable cycles are collected (tracing, not counting) |
| End-of-life hook | `AutoCloseable.close()`, JVM shutdown hook |
| Good close | Idempotent, releases registrations |
| Construction | Don't let `this` escape |

## Quiz

```quiz
[
  {"q": "A session object is set to null in the handler but is still in a static listener list. What happens?", "options": ["It is collected at the next GC", "It stays in memory because it is still reachable", "The JVM throws NullPointerException", "It becomes a weak reference"], "answer": 1, "why": "Reachability from any GC root, including a static list, keeps the object alive."},
  {"q": "Which reference type is cleared once an object has no strong references, at the next GC?", "options": ["Strong reference", "Final reference", "Soft reference only under memory pressure", "Weak reference"], "answer": 3, "why": "Weak references do not keep their referent alive past the next collection cycle."},
  {"q": "Where should a ChatSession register itself with the room?", "options": ["In an explicit open() method, not the constructor", "In the constructor", "In finalize()", "In a static initialiser"], "answer": 0, "why": "Registering in open() avoids leaking a half-constructed this and pairs with close() for release."},
  {"q": "Objects A and B reference each other and nothing else references either. What does the JVM do?", "options": ["Keeps both forever because each is referenced", "Throws OutOfMemoryError", "Can collect both, since neither is reachable from a GC root", "Collects only the older one"], "answer": 2, "why": "Java uses tracing collection, so unreachable cycles are garbage."},
  {"q": "A rate limiter stores a token bucket per user ID in a HashMap with no removal. What is the lifecycle problem?", "options": ["Buckets are collected too early", "The map grows forever because every bucket stays reachable", "HashMap cannot store objects", "Token buckets must be static"], "answer": 1, "why": "Entries for inactive users remain reachable from the map, so memory grows unless entries are evicted."}
]
```
