---
title: Design an LRU Cache
importance: High
minutes: 25
summary: An LRU cache built from a HashMap and a hand-written doubly linked list, with O(1) get and put, capacity eviction, an eviction listener, a lock-based thread-safe decorator and a TTL extension.
---

> **In one line:** An LRU cache tests whether you can combine two data structures so that each covers the other's weakness: a hash map finds a key in O(1), a doubly linked list moves and removes a node in O(1), and the design is the discipline of keeping the two in step on every operation.

> **Analogy:** Think of a small desk with room for three files. Whenever you use a file you put it on top of the pile, and when a new file arrives and the desk is full, the one at the bottom of the pile goes back to the archive. An index card on the wall tells you where each file sits in the pile, so you never have to dig. Where the analogy breaks: on a real desk, looking at a file and moving it are free, while in a shared cache even a read rearranges the pile, so two readers at once need the same coordination as two writers.

"Design a cache with a fixed capacity that evicts the least recently used entry. Both `get` and `put` must be O(1)." The shape of the problem is **a data structure question wearing an LLD costume**. The algorithm (map plus list) is well known; what earns the grade is the object design around it: a clean `Cache` interface, a private node type nobody outside can corrupt, sentinel nodes that remove null checks, a listener that tells the outside world what was evicted, and a credible answer to "now make it thread-safe" that does not reach for a read-write lock by reflex.

## Requirements

### Clarifying questions

1. **What does "used" mean?** Both a successful `get` and a `put` (insert or update) make an entry the most recently used. Assume that; a miss changes nothing.
2. **Does updating an existing key evict anything?** No. The size does not change, so only the recency and the value change.
3. **Are null keys or null values allowed?** No. A null value would make "miss" and "cached null" indistinguishable when `get` returns null. Assume both are rejected.
4. **Is capacity counted in entries or in bytes?** Entries. Byte-weighted capacity is a follow-up.
5. **Does anyone need to know about evictions?** Yes: callers may want to write back dirty values or update metrics. Assume an eviction listener that also reports replacements and explicit removals, with a cause.
6. **Single-threaded or shared?** Start single-threaded, then provide a thread-safe variant, because most real caches are shared by request threads.
7. **Do entries expire by time?** Not in the core. Time to live (TTL) is the most common follow-up and is the Practice exercise.

> **Interview tip:** Say "map from key to node, list ordered by recency, sentinels at both ends" in the first two minutes, then spend the rest of the round on the parts that are actually design: what the interface hides, what the listener reports, and why the thread-safe version needs an exclusive lock even for reads.

### Functional

- `get(key)` returns the value and marks the entry most recently used, or returns null on a miss.
- `put(key, value)` inserts or updates and marks the entry most recently used.
- When an insert would exceed the capacity, the least recently used entry is removed first.
- `remove(key)` deletes an entry explicitly and reports whether it existed.
- An `EvictionListener` is told about every removal with its cause: `EVICTED`, `REPLACED` or `EXPLICIT`.
- Basic statistics (hits, misses) for tuning.

### Non-functional

- **O(1)** time for `get`, `put` and `remove`, independent of capacity.
- **O(capacity)** memory: one map entry and one node per cached key, nothing that grows with traffic.
- **Encapsulation:** callers cannot reach the nodes or the list; the two structures can only change together.
- **Thread safety** in the shared variant, with a structural invariant (map and list agree) that a test can check.
- **Determinism:** eviction order depends only on the sequence of operations.

### Out of scope

Distributed caching, write-through to a database, size-in-bytes weighing, refresh-ahead and soft or weak references. The loader on a miss is the caller's code.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Cache<K, V>` | The contract callers depend on | `get`, `put`, `remove`, `size` |
| `LruCache<K, V>` | Map plus doubly linked list; enforces capacity and recency | `get`, `put`, `remove`, `keysByRecency`, `stats` |
| `Node<K, V>` | Private list node holding key, value and both links | fields only |
| `EvictionListener<K, V>` | Callback for every removal and its cause | `onRemoval` |
| `RemovalCause` | Why an entry left: evicted, replaced or removed explicitly | enum values |
| `LockedCache<K, V>` | Decorator that makes any `Cache` safe for many threads | same as `Cache` |

**Relationships.** `LruCache` **realizes** `Cache` and **composes** its `HashMap` and its `Node` chain: the nodes exist only inside one cache and die with it, which is why `Node` is a private static nested class. The `EvictionListener` is an **association** supplied from outside; the cache calls it but does not own it. `LockedCache` also realizes `Cache` and **aggregates** the inner cache it wraps (the inner object is created by the caller and could be inspected separately, as the demo does). Callers depend only on `Cache`, so switching from the plain cache to the locked one is a one-line change at the composition root.

## Class diagram

```mermaid
classDiagram
    class Cache {
        <<interface>>
        +get(K key) V
        +put(K key, V value)
        +remove(K key) boolean
        +size() int
    }
    class LruCache {
        -int capacity
        -Map index
        -Node head
        -Node tail
        -EvictionListener listener
        -long hits
        -long misses
        +get(K key) V
        +put(K key, V value)
        +remove(K key) boolean
        ~keysByRecency() List
        -addAfterHead(Node n)
        -unlink(Node n)
        -moveToFront(Node n)
    }
    class Node {
        ~K key
        ~V value
        ~Node prev
        ~Node next
    }
    class EvictionListener {
        <<interface>>
        +onRemoval(K key, V value, RemovalCause cause)
    }
    class RemovalCause {
        <<enumeration>>
        EVICTED
        REPLACED
        EXPLICIT
    }
    class LockedCache {
        -Cache inner
        -ReentrantLock lock
    }
    Cache <|.. LruCache
    Cache <|.. LockedCache
    LockedCache o-- Cache : inner
    LruCache *-- Node : head, tail
    Node --> Node : prev, next
    LruCache --> EvictionListener
    EvictionListener ..> RemovalCause
```

## Patterns and why

**Decorator, in `LockedCache`.** Thread safety is a cross-cutting concern, not a property of the LRU algorithm. Wrapping any `Cache` in a class that takes a lock around each call keeps `LruCache` small and testable without threads, and lets a single-threaded caller (a per-request cache, for instance) skip the locking cost entirely. This is the **Single Responsibility Principle**: the algorithm class changes when eviction rules change, the decorator when the concurrency strategy changes. See [Decorator](#decorator).

**Observer, in `EvictionListener`.** The cache has no idea whether an evicted entry needs to be written back, logged or counted. It publishes a removal event with a `RemovalCause`, and the listener decides. New reactions are new listeners, never edits to `LruCache` (**Open/Closed Principle**). One listener is enough here; a composite listener can fan out to several. See [Observer](#observer).

**Information hiding through a private `Node` and sentinels.** Not a GoF pattern, but the part interviewers watch. With `head` and `tail` sentinels every real node has non-null neighbours, so `unlink` and `addAfterHead` have no special cases. Because `Node` is private, no caller can hold a node and corrupt the list: [Encapsulation](#encapsulation) is what makes the map-list invariant enforceable.

**Deliberately not used: Strategy for the eviction policy.** It is tempting to write `EvictionPolicy` with LRU, LFU and FIFO implementations behind one cache. But the policy *is* the data structure here: LFU needs frequency buckets, FIFO needs no reordering on `get`, and a generic interface ends up exposing hooks like `onAccess(node)` that leak the internals. Keep one class per policy behind the shared `Cache` interface; introduce a policy Strategy only if the product really lets users pick a policy at runtime.

> **Key insight:** Every operation must update the map and the list together, or not at all. Write the three private helpers (`addAfterHead`, `unlink`, `moveToFront`) first, make them the only code that touches links, and the public methods become short sequences of helper calls that are easy to check against the invariant "every map entry has exactly one node in the list, and vice versa".

## Key flow

```mermaid
sequenceDiagram
    actor Client
    participant LC as LockedCache
    participant LRU as LruCache
    participant Index as HashMap
    participant L as EvictionListener
    Client->>LC: put("u4", "Dev")
    LC->>LC: lock()
    LC->>LRU: put("u4", "Dev")
    LRU->>Index: get("u4")
    Index-->>LRU: null (new key)
    LRU->>LRU: size == capacity, victim = tail.prev
    LRU->>LRU: unlink(victim)
    LRU->>Index: remove(victim.key)
    LRU->>L: onRemoval(u2, Ben, EVICTED)
    LRU->>Index: put("u4", node)
    LRU->>LRU: addAfterHead(node)
    LC->>LC: unlock()
    LC-->>Client: done
```

An insert into a full cache is the interesting path. The victim is always `tail.prev`, found in O(1). Eviction happens *before* the insert, so the cache never exceeds `capacity`, and the listener runs only after the victim is out of both structures.

## Code

One file, the whole design. The scenario fills the cache, refreshes an entry with `get`, overflows it, updates an existing key, removes a key twice, and then exercises the failure paths: zero capacity, a null value, and access through the locked decorator.

```java
import java.util.*;
import java.util.concurrent.locks.ReentrantLock;

// ---- Contracts ----
interface Cache<K, V> {
    V get(K key);                 // null on miss; null values are not allowed
    void put(K key, V value);
    boolean remove(K key);
    int size();
}

enum RemovalCause { EVICTED, REPLACED, EXPLICIT }

interface EvictionListener<K, V> {
    void onRemoval(K key, V value, RemovalCause cause);
}

// ---- Core: HashMap for lookup + doubly linked list for recency ----
class LruCache<K, V> implements Cache<K, V> {
    private static final class Node<K, V> {
        final K key;
        V value;
        Node<K, V> prev, next;
        Node(K key, V value) { this.key = key; this.value = value; }
    }

    private final int capacity;
    private final Map<K, Node<K, V>> index = new HashMap<>();
    private final Node<K, V> head = new Node<>(null, null);   // sentinel: most recent side
    private final Node<K, V> tail = new Node<>(null, null);   // sentinel: least recent side
    private final EvictionListener<K, V> listener;
    private long hits, misses;

    LruCache(int capacity, EvictionListener<K, V> listener) {
        if (capacity <= 0) throw new IllegalArgumentException("capacity must be positive: " + capacity);
        this.capacity = capacity;
        this.listener = listener;
        head.next = tail;
        tail.prev = head;
    }

    public V get(K key) {
        Node<K, V> n = index.get(Objects.requireNonNull(key, "key"));
        if (n == null) { misses++; return null; }
        hits++;
        moveToFront(n);
        return n.value;
    }

    public void put(K key, V value) {
        Objects.requireNonNull(key, "key");
        Objects.requireNonNull(value, "value");
        Node<K, V> n = index.get(key);
        if (n != null) {                          // update: no eviction, just refresh recency
            V old = n.value;
            n.value = value;
            moveToFront(n);
            listener.onRemoval(key, old, RemovalCause.REPLACED);
            return;
        }
        if (index.size() == capacity) {           // full: drop the least recently used first
            Node<K, V> lru = tail.prev;
            unlink(lru);
            index.remove(lru.key);
            listener.onRemoval(lru.key, lru.value, RemovalCause.EVICTED);
        }
        n = new Node<>(key, value);
        index.put(key, n);
        addAfterHead(n);
    }

    public boolean remove(K key) {
        Node<K, V> n = index.remove(key);
        if (n == null) return false;
        unlink(n);
        listener.onRemoval(key, n.value, RemovalCause.EXPLICIT);
        return true;
    }

    public int size() { return index.size(); }

    String stats() { return "hits=" + hits + " misses=" + misses; }

    // Most recent first; used for printing and tests.
    List<K> keysByRecency() {
        List<K> keys = new ArrayList<>();
        for (Node<K, V> n = head.next; n != tail; n = n.next) keys.add(n.key);
        return keys;
    }

    // ---- O(1) list surgery ----
    private void addAfterHead(Node<K, V> n) {
        n.prev = head;
        n.next = head.next;
        head.next.prev = n;
        head.next = n;
    }
    private void unlink(Node<K, V> n) {
        n.prev.next = n.next;
        n.next.prev = n.prev;
        n.prev = n.next = null;
    }
    private void moveToFront(Node<K, V> n) {
        if (head.next == n) return;
        unlink(n);
        addAfterHead(n);
    }
}

// ---- Thread-safe decorator: one lock, because even get() writes ----
class LockedCache<K, V> implements Cache<K, V> {
    private final Cache<K, V> inner;
    private final ReentrantLock lock = new ReentrantLock();
    LockedCache(Cache<K, V> inner) { this.inner = inner; }

    public V get(K key) { lock.lock(); try { return inner.get(key); } finally { lock.unlock(); } }
    public void put(K key, V value) { lock.lock(); try { inner.put(key, value); } finally { lock.unlock(); } }
    public boolean remove(K key) { lock.lock(); try { return inner.remove(key); } finally { lock.unlock(); } }
    public int size() { lock.lock(); try { return inner.size(); } finally { lock.unlock(); } }
}

public class Main {
    public static void main(String[] args) {
        EvictionListener<String, String> log =
            (k, v, cause) -> System.out.println("  listener: " + cause + " " + k + "=" + v);
        LruCache<String, String> cache = new LruCache<>(3, log);

        System.out.println("> put u1, u2, u3");
        cache.put("u1", "Asha"); cache.put("u2", "Ben"); cache.put("u3", "Chen");
        System.out.println("  order " + cache.keysByRecency());

        System.out.println("> get u1");
        System.out.println("  -> " + cache.get("u1") + ", order " + cache.keysByRecency());

        System.out.println("> put u4 (cache full)");
        cache.put("u4", "Dev");
        System.out.println("  order " + cache.keysByRecency());

        System.out.println("> get u2");
        System.out.println("  -> " + cache.get("u2") + " (miss)");

        System.out.println("> put u3 again with a new value");
        cache.put("u3", "Chen L.");
        System.out.println("  order " + cache.keysByRecency() + ", size " + cache.size());

        System.out.println("> remove u1, then remove u1 again");
        System.out.println("  first " + cache.remove("u1") + ", second " + cache.remove("u1"));

        System.out.println("> put u5, u6");
        cache.put("u5", "Eli"); cache.put("u6", "Fay");
        System.out.println("  order " + cache.keysByRecency() + ", " + cache.stats());

        System.out.println("> invalid inputs");
        try { new LruCache<String, String>(0, log); }
        catch (IllegalArgumentException e) { System.out.println("  rejected: " + e.getMessage()); }
        try { cache.put("u7", null); }
        catch (NullPointerException e) { System.out.println("  rejected: null " + e.getMessage()); }

        System.out.println("> same cache behind a lock");
        Cache<String, String> shared = new LockedCache<>(cache);
        System.out.println("  get u5 -> " + shared.get("u5") + ", order " + cache.keysByRecency());
    }
}
```

```output
> put u1, u2, u3
  order [u3, u2, u1]
> get u1
  -> Asha, order [u1, u3, u2]
> put u4 (cache full)
  listener: EVICTED u2=Ben
  order [u4, u1, u3]
> get u2
  -> null (miss)
> put u3 again with a new value
  listener: REPLACED u3=Chen
  order [u3, u4, u1], size 3
> remove u1, then remove u1 again
  listener: EXPLICIT u1=Asha
  first true, second false
> put u5, u6
  listener: EVICTED u4=Dev
  order [u6, u5, u3], hits=1 misses=1
> invalid inputs
  rejected: capacity must be positive: 0
  rejected: null value
> same cache behind a lock
  get u5 -> Eli, order [u5, u6, u3]
```

The `get u1` saves `u1`: without it, `u1` would have been the oldest entry when `u4` arrived. The update of `u3` reports `REPLACED` but evicts nothing. After `u1` is removed there is room for `u5`, and `u6` then pushes out `u4`. A read through the decorator reorders the shared list exactly like a direct read.

> **Watch out:** `unlink` clears the removed node's `prev` and `next`. That is not just tidiness: it turns a bug where a stale node is relinked into an immediate `NullPointerException` instead of a silently corrupted list that fails three operations later.

## Concurrency and edge cases

The contention point is the **whole structure**, not individual keys. A `get` on one key moves its node to the head, which writes `head.next` and the neighbours' links; a `put` of another key writes the same `head.next` and may unlink the tail. So every operation, including reads, mutates shared state. Two consequences follow:

- A `ConcurrentHashMap` for the index does not help on its own (see [Concurrent Collections](#concurrent-collections)). The map would be safe, but the list beside it would not, and the invariant spans both. Atomicity must cover the whole operation (see [Thread Safety](#thread-safety)).
- A read-write lock does not help either. `get` needs the write lock because it reorders the list, so a [read-write lock](#read-write-locks) degenerates to an exclusive lock with extra overhead. Use one plain `ReentrantLock` (or `synchronized`), as `LockedCache` does.

The demo runs four threads against one locked cache of capacity 100. Each thread inserts 5,000 new keys and reads one of its recent keys after each insert, picked with a seeded `Random`. Afterwards the cache walks its list forwards and backwards and compares it with the map. Every put is a new key, so the eviction count must be exactly 20,000 minus 100, whatever the interleaving.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.ReentrantLock;

class ConcurrentLru<K, V> {
    private static final class Node<K, V> {
        final K key; V value; Node<K, V> prev, next;
        Node(K key, V value) { this.key = key; this.value = value; }
    }
    private final int capacity;
    private final Map<K, Node<K, V>> index = new HashMap<>();
    private final Node<K, V> head = new Node<>(null, null), tail = new Node<>(null, null);
    private final ReentrantLock lock = new ReentrantLock();
    final AtomicInteger evictions = new AtomicInteger();

    ConcurrentLru(int capacity) { this.capacity = capacity; head.next = tail; tail.prev = head; }

    V get(K key) {
        lock.lock();
        try {
            Node<K, V> n = index.get(key);
            if (n == null) return null;
            unlink(n); addFirst(n);            // a read reorders the list, so it needs the same lock
            return n.value;
        } finally { lock.unlock(); }
    }

    void put(K key, V value) {
        lock.lock();
        try {
            Node<K, V> n = index.get(key);
            if (n != null) { n.value = value; unlink(n); addFirst(n); return; }
            if (index.size() == capacity) {
                Node<K, V> lru = tail.prev;
                unlink(lru); index.remove(lru.key);
                evictions.incrementAndGet();
            }
            n = new Node<>(key, value);
            index.put(key, n); addFirst(n);
        } finally { lock.unlock(); }
    }

    // Walks the list both ways and compares with the map: the structural invariant.
    String check() {
        lock.lock();
        try {
            int forward = 0, backward = 0;
            Set<K> seen = new HashSet<>();
            for (Node<K, V> n = head.next; n != tail; n = n.next) {
                forward++;
                if (!seen.add(n.key) || index.get(n.key) != n) return "BROKEN at " + n.key;
            }
            for (Node<K, V> n = tail.prev; n != head; n = n.prev) backward++;
            return "size " + index.size() + ", list forward " + forward + ", backward " + backward
                + (forward == index.size() && backward == forward ? " (consistent)" : " (BROKEN)");
        } finally { lock.unlock(); }
    }

    private void addFirst(Node<K, V> n) { n.prev = head; n.next = head.next; head.next.prev = n; head.next = n; }
    private void unlink(Node<K, V> n) { n.prev.next = n.next; n.next.prev = n.prev; }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        for (int run = 1; run <= 3; run++) {
            ConcurrentLru<Integer, String> cache = new ConcurrentLru<>(100);
            int threads = 4, putsPerThread = 5_000;
            ExecutorService pool = Executors.newFixedThreadPool(threads);
            CountDownLatch start = new CountDownLatch(1);
            for (int t = 0; t < threads; t++) {
                final int id = t;
                pool.submit(() -> {
                    start.await();
                    Random rnd = new Random(id);              // seeded: same key pattern every run
                    for (int i = 0; i < putsPerThread; i++) {
                        int key = id * 1_000_000 + i;         // every put is a new key
                        cache.put(key, "v" + key);
                        cache.get(id * 1_000_000 + rnd.nextInt(i + 1));   // reads of recent keys
                    }
                    return null;
                });
            }
            start.countDown();
            pool.shutdown();
            if (!pool.awaitTermination(10, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
            System.out.println("run " + run + ": puts " + threads * putsPerThread
                + ", evictions " + cache.evictions.get() + ", " + cache.check());
        }
    }
}
```

```output
run 1: puts 20000, evictions 19900, size 100, list forward 100, backward 100 (consistent)
run 2: puts 20000, evictions 19900, size 100, list forward 100, backward 100 (consistent)
run 3: puts 20000, evictions 19900, size 100, list forward 100, backward 100 (consistent)
```

Every run prints the same lines. Which keys survive does depend on the interleaving, so the demo prints counts and the invariant rather than the final key order. Without the lock the result is undefined: lost evictions, forward and backward lengths that disagree, or an exception from a `HashMap` resized by two threads at once.

One lock serialises everything and becomes the bottleneck under heavy load. The standard ways out are to **stripe** the cache (independent LRU segments chosen by key hash, giving approximate global LRU), or to record reads in a buffer and replay them into the list in batches, as high-performance caching libraries do. Mention both; implement neither unless asked.

> **Watch out:** In `LockedCache`, the eviction listener runs while the lock is held. A slow listener (a database write-back) then blocks every reader, and a listener that calls back into the cache from another thread can deadlock. In production, collect removals during the operation and notify after `unlock()`, or hand them to an executor.

Edge cases to mention:

- **Capacity of 0 or less:** rejected in the constructor, so `tail.prev` is never the head sentinel when evicting.
- **Capacity of 1:** every new key evicts the previous one; the sentinels make this need no special case.
- **Update of an existing key:** refreshes recency, replaces the value, never evicts.
- **`get` on a miss:** changes nothing and counts a miss.
- **Null key or value:** rejected with a clear message, because a cached null is indistinguishable from a miss.

## Follow-ups interviewers ask

**1. "Can you do it with the JDK instead?"** Yes: `LinkedHashMap` with `accessOrder = true` keeps entries in access order, and overriding `removeEldestEntry` gives capacity eviction. It is the right answer in production code and a fine thing to mention, but interviewers usually want the hand-written version first to see the pointer work.

```java
class JdkLruCache<K, V> extends LinkedHashMap<K, V> {
    private final int capacity;
    JdkLruCache(int capacity) {
        super(16, 0.75f, true);              // true = access order, not insertion order
        this.capacity = capacity;
    }
    @Override
    protected boolean removeEldestEntry(Map.Entry<K, V> eldest) {
        return size() > capacity;            // evicts after the insert, unlike LruCache
    }
}
```

`removeEldestEntry` runs after the insert, so the map briefly holds `capacity + 1` entries. It is not thread-safe either; wrap it with `Collections.synchronizedMap`.

**2. "Add a time to live."** Each node stores an `expiresAt` computed from an injected clock. `get` treats an expired entry as a miss and removes it lazily, and `put` on a full cache drops an expired entry before evicting a live one. `Cache` and `LockedCache` do not change. This is the Practice exercise.

**3. "Make it LFU instead."** A different class behind the same `Cache` interface: a map from key to node plus a map from frequency to a doubly linked list, and a `minFrequency` pointer, which keeps O(1). Callers and `LockedCache` do not change.

**4. "Weigh entries by size in bytes."** Inject a `Weigher<K, V>`, keep a running `totalWeight`, and evict from the tail in a loop until the new entry fits. Reject an entry heavier than the whole capacity instead of emptying the cache for it.

**5. "Load values automatically on a miss."** A `LoadingCache` decorator with a `Function<K, V>` loader, plus a map of in-flight `CompletableFuture`s so two threads missing on the same key load it once.

**6. "Scale the thread-safe version."** Stripe it: `N` segments, each an `LruCache` behind its own lock, segment chosen by `key.hashCode()`. Eviction becomes per-segment, so it is approximately LRU globally. Say that trade-off explicitly.

## Common mistakes

- **Using a singly linked list or an `ArrayList` for recency.** Removing a node from the middle then costs O(n). Fix: a doubly linked list where each node knows its `prev`.
- **Storing only values in the list nodes.** On eviction you have the tail node but cannot remove its map entry. Fix: the node stores its key too.
- **Special-casing empty and single-element lists.** Fix: head and tail sentinels, so every real node has two real neighbours.
- **Forgetting that `get` changes recency.** The cache then behaves as FIFO. Fix: `moveToFront` on every hit.
- **Evicting after inserting.** Briefly exceeds capacity, and with capacity 1 evicts the entry just inserted if the order is wrong. Fix: evict first, then insert.
- **Making it thread-safe with `ConcurrentHashMap` or a read lock for `get`.** The list is still unprotected. Fix: one exclusive lock around each whole operation, or a striped design.
- **Calling slow listeners while holding the lock.** Fix: notify after unlocking, or asynchronously.

## Interview questions

**Q: Why do you need both a hash map and a doubly linked list?**
The map gives O(1) lookup by key but has no notion of order. The list keeps entries ordered by recency and allows O(1) removal and insertion at known positions, but finding a key in it is O(n). The map stores pointers into the list, so together they give O(1) lookup, reorder and eviction.

**Q: Why must the list be doubly linked?**
To unlink a node you must update its predecessor's `next`. With a singly linked list you would have to walk from the head to find the predecessor, which is O(n). With `prev` pointers, unlinking any node is four assignments.

**Q: What are the sentinel nodes for?**
`head` and `tail` are dummy nodes that are never removed. Every real node therefore always has non-null neighbours, so insertion and removal need no checks for an empty list or for the first and last positions. The least recently used entry is always `tail.prev`.

**Q: Why does each node store its key?**
Eviction starts from the list: the victim is `tail.prev`. To remove it from the map as well, you need its key. Without the key in the node, eviction would require a reverse lookup, which is O(n).

**Q: What does the eviction listener give you, and what is the risk?**
It decouples the cache from whatever must happen on removal: write-back of dirty entries, metrics, logging. The cause tells the listener whether the entry was evicted, replaced or removed on purpose. The risk is running slow or re-entrant code inside the cache's critical section, so listeners should be fast or be called after the lock is released.

**Q: Follow-up: why not use a `ReadWriteLock` so that readers run in parallel?**
Because `get` is not a read in an LRU cache: it moves the node to the head, which writes several links shared with other operations. Every `get` would need the write lock, so the read-write lock is just a slower exclusive lock. Parallel reads need a different design, such as recording accesses in a buffer and applying them later.

**Q: Follow-up: is `ConcurrentHashMap` plus a `ConcurrentLinkedDeque` thread-safe?**
Each structure is safe on its own, but an LRU operation changes both, and nothing makes the pair change atomically. Another thread can see a key in the map whose node was just unlinked, or two threads can move the same node. In addition, removing an arbitrary element from a `ConcurrentLinkedDeque` is O(n). Atomicity has to cover the whole operation.

**Q: Follow-up: how would you test this?**
Script a sequence against the single-threaded `LruCache` and assert `keysByRecency` after each step, including capacity 1. For the locked version, run a seeded multi-threaded workload and check invariants that do not depend on interleaving: exact eviction count, and a list that matches the map walked in both directions.

## Practice

Add a **time to live** to the cache. Every entry expires a fixed duration after its last `put`. A `get` of an expired entry is a miss and removes the entry. When the cache is full, `put` removes an expired entry, if any exists, before evicting a live one. Reading an entry refreshes its recency but not its expiry. Time must be controllable in tests.

**Hint:** Store `expiresAt` in each node, inject a small `Ticker` interface instead of calling `System.currentTimeMillis()`, and check expiry lazily on `get` instead of running a background thread.

<details>
<summary>Show solution</summary>

Expiry is checked lazily: a dead entry costs memory until it is touched or room is needed, but there is no cleanup thread to synchronise or shut down. A full cache scans from the LRU end for an expired entry before evicting a live one. With per-entry TTLs, a structure ordered by expiry (a priority queue or timer wheel) would avoid the scan.

```java
import java.util.*;

interface Ticker { long nowMillis(); }

class ManualTicker implements Ticker {
    private long now;
    public long nowMillis() { return now; }
    void advance(long millis) { now += millis; }
}

class TtlLruCache<K, V> {
    private static final class Node<K, V> {
        final K key; V value; long expiresAt; Node<K, V> prev, next;
        Node(K key, V value, long expiresAt) { this.key = key; this.value = value; this.expiresAt = expiresAt; }
    }
    private final int capacity;
    private final long ttlMillis;
    private final Ticker ticker;
    private final Map<K, Node<K, V>> index = new HashMap<>();
    private final Node<K, V> head = new Node<>(null, null, 0), tail = new Node<>(null, null, 0);

    TtlLruCache(int capacity, long ttlMillis, Ticker ticker) {
        this.capacity = capacity; this.ttlMillis = ttlMillis; this.ticker = ticker;
        head.next = tail; tail.prev = head;
    }

    V get(K key) {
        Node<K, V> n = index.get(key);
        if (n == null) return null;
        if (expired(n)) { drop(n, "expired"); return null; }    // lazy expiry on read
        unlink(n); addFirst(n);                                // recency changes, expiry does not
        return n.value;
    }

    void put(K key, V value) {
        long expiresAt = ticker.nowMillis() + ttlMillis;
        Node<K, V> n = index.get(key);
        if (n != null) { n.value = value; n.expiresAt = expiresAt; unlink(n); addFirst(n); return; }
        if (index.size() == capacity) {
            Node<K, V> victim = oldestExpired();
            if (victim != null) drop(victim, "expired");       // prefer a dead entry over a live one
            else drop(tail.prev, "evicted (LRU)");
        }
        n = new Node<>(key, value, expiresAt);
        index.put(key, n); addFirst(n);
    }

    // Scan from the LRU end; with one fixed TTL, the scan is short in practice.
    private Node<K, V> oldestExpired() {
        for (Node<K, V> n = tail.prev; n != head; n = n.prev) if (expired(n)) return n;
        return null;
    }
    private boolean expired(Node<K, V> n) { return ticker.nowMillis() >= n.expiresAt; }
    private void drop(Node<K, V> n, String why) {
        unlink(n); index.remove(n.key);
        System.out.println("  removed " + n.key + ": " + why);
    }
    List<K> keys() { List<K> l = new ArrayList<>(); for (Node<K, V> n = head.next; n != tail; n = n.next) l.add(n.key); return l; }
    private void addFirst(Node<K, V> n) { n.prev = head; n.next = head.next; head.next.prev = n; head.next = n; }
    private void unlink(Node<K, V> n) { n.prev.next = n.next; n.next.prev = n.prev; }
}

public class Main {
    public static void main(String[] args) {
        ManualTicker clock = new ManualTicker();
        TtlLruCache<String, String> cache = new TtlLruCache<>(3, 10_000, clock);

        cache.put("a", "A"); clock.advance(4_000);
        cache.put("b", "B"); clock.advance(4_000);
        cache.put("c", "C");
        System.out.println("t=8s get a -> " + cache.get("a") + ", order " + cache.keys());

        clock.advance(3_000);   // t=11s: a expired (written at 0), b and c alive
        System.out.println("t=11s get a -> " + cache.get("a"));
        System.out.println("t=11s order " + cache.keys());

        cache.put("d", "D");    // room exists after a was removed
        cache.put("e", "E");    // full: no expired entry, so plain LRU eviction
        System.out.println("t=11s order " + cache.keys());

        clock.advance(9_000);   // t=20s: c (written at 8s) is dead, d and e are alive
        cache.put("f", "F");    // full: an expired entry is dropped before any live one
        System.out.println("t=20s order " + cache.keys() + ", get c -> " + cache.get("c"));
    }
}
```

```output
t=8s get a -> A, order [a, c, b]
  removed a: expired
t=11s get a -> null
t=11s order [c, b]
  removed b: evicted (LRU)
t=11s order [e, d, c]
  removed c: expired
t=20s order [f, e, d], get c -> null
```

The read of `a` at 8 seconds made it most recent but did not extend its life, so it expired at 10 seconds. At 20 seconds the expired `c` was dropped in preference to the live `d` and `e`.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Structures | `HashMap<K, Node>` for lookup, doubly linked list for recency |
| Sentinels | `head` and `tail` dummies remove all edge cases; LRU is `tail.prev` |
| Node | Stores key and value, so eviction can clean the map |
| `get` | Moves the node to the front; it is a write |
| `put` | Update refreshes; insert evicts first if full, then adds at front |
| Listener | Reports `EVICTED`, `REPLACED`, `EXPLICIT`; call it outside the lock in production |
| Thread safety | One exclusive lock per whole operation; read-write lock does not help |
| JDK shortcut | `LinkedHashMap(16, 0.75f, true)` plus `removeEldestEntry` |

## Quiz

```quiz
[
  {"q": "Why does each list node store its key as well as its value?", "options": ["To make get faster", "So that evicting tail.prev can also remove the map entry in O(1)", "Because HashMap requires it", "To support null values"], "answer": 1, "why": "Eviction starts from the list; without the key in the node there is no O(1) way back to the map entry."},
  {"q": "Capacity 3. Operations: put a, put b, put c, get a, put d. Which key is evicted?", "options": ["a", "c", "d", "b"], "answer": 3, "why": "After get a the recency order is a, c, b, so b is least recently used when d arrives."},
  {"q": "Why is a ReadWriteLock a poor fit for a shared LRU cache?", "options": ["get reorders the list, so it needs exclusive access anyway", "ReadWriteLock is not available in Java 8", "It would make put O(n)", "It prevents eviction"], "answer": 0, "why": "Every hit moves a node to the head, which is a write to shared links, so reads cannot run in parallel with each other."},
  {"q": "What do the head and tail sentinel nodes buy you?", "options": ["Thread safety without locks", "Faster hashing", "Insert and unlink code with no null checks for empty or end positions", "Automatic expiry"], "answer": 2, "why": "Every real node always has two real neighbours, so the pointer updates are the same in every case."},
  {"q": "In the TTL variant, what does a get on a live entry do to its expiry time?", "options": ["Resets it to now plus TTL", "Nothing; only put sets the expiry", "Halves the remaining time", "Removes the entry"], "answer": 1, "why": "The requirement is expire-after-write: reads refresh recency, not lifetime."}
]
```
