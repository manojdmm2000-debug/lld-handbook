---
title: Read-Write Locks
importance: Medium
minutes: 16
summary: How a read-write lock lets many readers share access while writers get exclusivity, plus ReentrantReadWriteLock rules, downgrading and StampedLock.
---

> **In one line:** A read-write lock has two modes: many threads may hold the read lock together, but the write lock is exclusive and waits until no reader or writer holds the lock.

> **Analogy:** A museum gallery. Any number of visitors can look at the paintings at the same time, because looking never changes anything. When curators need to rehang the room, they wait for the last visitor to leave, close the doors, work alone, and reopen. Where it breaks down: a museum guard can see the curator queueing and stop admitting visitors, but whether a read-write lock does the same depends on its fairness policy, and with some policies a steady stream of visitors keeps the curator waiting indefinitely.

A food delivery app keeps each restaurant's menu with prices in memory. Every customer browsing the app reads it, thousands of times a second; the restaurant updates a price a few times a day. With a plain `synchronized` cache, every read waits for every other read, even though reads never conflict with each other. A read-write lock lets all those readers proceed in parallel and only makes them pause during the rare price update.

## The idea

### Two modes instead of one

A normal mutex treats all access the same: one thread at a time. But two reads of unchanging data cannot interfere. A read-write lock exploits that:

| Currently held | Another read request | A write request |
|---|---|---|
| Nothing | Granted | Granted |
| Read lock (by one or more threads) | Granted (usually, see fairness) | Waits until all readers release |
| Write lock | Waits (unless it is the writer itself) | Waits |

The write lock gives the same guarantees as any lock: mutual exclusion and visibility, since releasing the write lock happens-before a later acquisition of the read or write lock. Readers therefore see everything the last writer did. See [Memory Visibility](#memory-visibility).

### ReentrantReadWriteLock rules

In Java, `ReentrantReadWriteLock` provides `readLock()` and `writeLock()`, both ordinary `Lock` objects:

- **Reentrant**: a reader can re-acquire the read lock; a writer can re-acquire the write lock and can also take the read lock.
- **Downgrading is allowed**: holding the write lock, acquire the read lock, then release the write lock. You keep a consistent view without letting another writer in between.
- **Upgrading is not allowed**: a thread holding the read lock that calls `writeLock().lock()` blocks forever, because the write lock waits for all readers, including itself. Two readers attempting it deadlock each other.
- **Fairness**: non-fair mode (default) gives higher throughput. Fair mode grants roughly in arrival order. Even in non-fair mode, a new reader usually blocks if a writer is waiting at the head of the queue, which reduces writer starvation.
- **Conditions**: only the write lock supports `newCondition()`; the read lock throws `UnsupportedOperationException`.
- **Limits**: the lock tracks read and write holds in 16-bit halves of one integer, so each is capped at 65,535 holds; exceeding it throws an `Error`.

> **Key insight:** Read-write locks pay off only when *read critical sections are long enough* and *writes are rare*. Every read still updates a shared reader count with an atomic operation, so for a one-field getter on a busy server that shared counter can be the bottleneck, and a plain lock, a `volatile` field or an immutable snapshot is faster.

### StampedLock and optimistic reads

`StampedLock` (Java 8) adds an **optimistic read**: `tryOptimisticRead()` returns a stamp without locking; you copy fields into locals and then call `validate(stamp)`. If no write happened in between, you are done with no shared write at all. Otherwise fall back to a real read lock. It shines under heavy read load with tiny read sections, but it is **not reentrant**, has no conditions, and optimistic reads may see inconsistent intermediate values, so you must never act on them before validating. It also offers `tryConvertToWriteLock`, which can upgrade when no other reader holds the lock.

> **Watch out:** With optimistic reads, code between `tryOptimisticRead()` and `validate()` can observe a half-written state, such as a new latitude with an old longitude, or a `null` from a structure being rebuilt. Only copy primitives or references into locals there; never follow pointers into structures or throw on what you read until after validation.

### Alternatives for read-heavy data

Read-write locks are one option. [Immutable snapshots](#immutable-objects-in-concurrency) swapped through a volatile or atomic reference give readers zero locking at all, at the cost of copying on write. [Concurrent collections](#concurrent-collections) such as `ConcurrentHashMap` already allow lock-free reads per key. Choose a read-write lock when you need a consistent view across several fields or a non-concurrent structure (a `TreeMap`, a graph, a trie) and writes are infrequent.

## How it works in code

First, the pain. A `synchronized` menu cache serialises readers. Three readers try to be "inside" a read at the same moment; with a monitor, only one can be, so the check times out.

```java
import java.util.*;
import java.util.concurrent.*;

class SynchronizedMenu {
    private final Map<String, Integer> prices = new HashMap<>(Collections.singletonMap("biryani", 250));
    synchronized Integer readSlowly(String dish, CountDownLatch inside, CountDownLatch letGo)
            throws InterruptedException {
        inside.countDown();                         // "I am inside a read"
        letGo.await(2, TimeUnit.SECONDS);           // a long read: rendering the menu page
        return prices.get(dish);
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        SynchronizedMenu menu = new SynchronizedMenu();
        CountDownLatch allInside = new CountDownLatch(3), letGo = new CountDownLatch(1);
        List<Thread> readers = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            Thread worker = new Thread(() -> {
                try { menu.readSlowly("biryani", allInside, letGo); }
                catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            });
            worker.start();
            readers.add(worker);
        }
        boolean together = allInside.await(300, TimeUnit.MILLISECONDS);
        System.out.println("3 readers inside at the same time: " + together);
        letGo.countDown();
        for (Thread t : readers) t.join();
        System.out.println("readers had to take turns: " + !together);
    }
}
```

```output
3 readers inside at the same time: false
readers had to take turns: true
```

The fix uses `ReentrantReadWriteLock`. The demo proves the two key behaviours deterministically: three readers take the read lock and stay inside until released by a latch, and a `tryLock` on the write lock fails during that time and succeeds once they leave.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.locks.*;

class MenuCache {
    private final Map<String, Integer> prices = new HashMap<>();    // guarded by rw
    private final ReentrantReadWriteLock rw = new ReentrantReadWriteLock();
    private final Lock read = rw.readLock();
    private final Lock write = rw.writeLock();

    Integer price(String dish) {
        read.lock();                       // many readers may hold this at once
        try { return prices.get(dish); } finally { read.unlock(); }
    }

    void updatePrice(String dish, int price) {
        write.lock();                      // exclusive: waits for all readers to leave
        try { prices.put(dish, price); } finally { write.unlock(); }
    }

    // Helpers for the demo only
    Lock readLock() { return read; }
    boolean tryWrite(long ms) throws InterruptedException { return write.tryLock(ms, TimeUnit.MILLISECONDS); }
    void releaseWrite() { write.unlock(); }
}

public class Main {
    public static void main(String[] args) throws Exception {
        MenuCache menu = new MenuCache();
        menu.updatePrice("biryani", 250);

        // Three readers take the read lock and stay inside until we say "go".
        CountDownLatch allInside = new CountDownLatch(3);
        CountDownLatch letGo = new CountDownLatch(1);
        List<Thread> readers = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            readers.add(new Thread(() -> {
                menu.readLock().lock();
                try {
                    allInside.countDown();
                    letGo.await();
                } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                finally { menu.readLock().unlock(); }
            }));
        }
        readers.forEach(Thread::start);
        boolean together = allInside.await(2, TimeUnit.SECONDS);   // none has released yet

        System.out.println("3 readers held the read lock at the same time: " + together);
        System.out.println("writer got lock while readers inside: " + menu.tryWrite(100));

        letGo.countDown();
        for (Thread t : readers) t.join();

        boolean gotIt = menu.tryWrite(1000);
        System.out.println("writer got lock after readers left: " + gotIt);
        if (gotIt) menu.releaseWrite();

        menu.updatePrice("biryani", 270);
        System.out.println("biryani now costs: " + menu.price("biryani"));
    }
}
```

```output
3 readers held the read lock at the same time: true
writer got lock while readers inside: false
writer got lock after readers left: true
biryani now costs: 270
```

The output never varies because the latches control timing. `allInside.await` returning `true` means all three readers called `countDown()` while still holding the read lock, which is only possible if the read lock is shared. The writer's `tryLock(100 ms)` fails because write access needs every reader to leave first.

> **Interview tip:** If asked "how would you upgrade from read to write?", say: you cannot with `ReentrantReadWriteLock`; release the read lock, take the write lock, and *re-check* the condition, because another writer may have acted in the gap. That re-check is exactly what the practice below exercises.

Downgrading, the safe way to update and then keep reading:

```java
void refreshAndRead() {
    write.lock();
    try {
        prices.put("dosa", 120);
        read.lock();                 // acquire read BEFORE releasing write
    } finally {
        write.unlock();              // now holding only the read lock
    }
    try {
        render(prices);              // other readers can join; writers still wait
    } finally {
        read.unlock();
    }
}
```

Optimistic reads with `StampedLock`:

```java
long stamp = sl.tryOptimisticRead();
int lat = this.lat, lng = this.lng;      // copy fields to locals
if (!sl.validate(stamp)) {               // a write happened: retry under a real read lock
    stamp = sl.readLock();
    try { lat = this.lat; lng = this.lng; } finally { sl.unlockRead(stamp); }
}
return distance(lat, lng);
```

## Diagram

```mermaid
classDiagram
    class MenuCache {
        -prices Map
        -rw ReentrantReadWriteLock
        -read Lock
        -write Lock
        ~price(String dish) Integer
        ~updatePrice(String dish, int price)
        ~readLock() Lock
        ~tryWrite(long ms) boolean
        ~releaseWrite()
    }
    class ReentrantReadWriteLock {
        +readLock() Lock
        +writeLock() Lock
    }
    class Lock {
        <<interface>>
        +lock()
        +unlock()
        +tryLock(long time, TimeUnit unit) boolean
    }
    MenuCache --> ReentrantReadWriteLock : owns rw
    ReentrantReadWriteLock --> Lock : hands out shared read and exclusive write
    MenuCache ..> Lock : price() uses read, updatePrice() uses write
```

`MenuCache` guards its plain `HashMap` with one `ReentrantReadWriteLock`: `price()` takes the shared read view, `updatePrice()` the exclusive write view, and the demo helpers expose those same two `Lock` objects.

## When to use it and when not to

| Use a read-write lock when | Prefer something else when |
|---|---|
| Reads vastly outnumber writes | Reads and writes are roughly balanced: a plain lock is simpler and often faster |
| Read critical sections are long enough that sharing pays off | Critical sections are tiny: the reader-count bookkeeping outweighs gains |
| The data structure is not already concurrent (a `TreeMap`, a custom graph) | A `ConcurrentHashMap` or immutable snapshot already gives lock-free reads |
| Readers need a consistent view across several fields | You need upgrade from read to write: redesign, or use `StampedLock.tryConvertToWriteLock` |

Trade-offs:

- `ReentrantReadWriteLock` is heavier than a mutex because it tracks reader counts and per-thread hold counts for reentrancy.
- Under very high read rates, the shared reader count becomes a contention point; `StampedLock` optimistic reads avoid writing shared state on the read path.
- Writer starvation is possible with a continuous stream of readers under some policies; fair mode fixes it at a throughput cost.

## Real-world usage

- `java.util.concurrent.locks.ReentrantReadWriteLock` is the JDK's standard read-write lock, with fair and non-fair modes and write-to-read downgrading.
- `java.util.concurrent.locks.StampedLock` (Java 8) offers write, read and optimistic-read modes; its Javadoc uses a 2D `Point` class as the canonical optimistic-read example.
- Many in-memory caches and registries in frameworks and applications guard a non-concurrent structure such as a `TreeMap` or a routing trie with a `ReentrantReadWriteLock` so lookups run in parallel.
- Databases apply the same idea at the row and table level with shared (S) and exclusive (X) locks, where many transactions may read a row but a writer needs exclusive access.
- `java.nio.channels.FileLock` supports shared and exclusive locks on file regions, the read-write idea across processes.

## In an LLD interview

- **Food delivery or e-commerce catalogue**: a `MenuCache` or `ProductCatalog` read on every page view and updated by an admin is the textbook fit; mention snapshots as the alternative.
- **Parking lot or hotel booking dashboards**: `AvailabilityBoard.view()` reads many floors' counts for a consistent display, while `park()` or `book()` writes; if writes are frequent, per-floor locks beat a global read-write lock.
- **Rate limiter or feature-flag service**: rule tables are read on every request and reloaded rarely; a read-write lock works, though an immutable rule set in an `AtomicReference` is usually simpler.

**What to say:** "The menu is read thousands of times a second and changed a few times a day, so I don't want readers blocking each other. I'll guard the map with a `ReentrantReadWriteLock`: reads take the read lock, price updates take the write lock. Since you can't upgrade a read lock, a cache miss releases the read lock, takes the write lock and re-checks. If profiling showed the reader count itself was contended, I'd switch to an immutable snapshot in an `AtomicReference` or `StampedLock` optimistic reads."

**Red flags interviewers notice:**

- Acquiring the write lock while holding the read lock.
- Modifying shared data while holding only the read lock.
- Using a read-write lock for a write-heavy structure or a one-field getter.
- Returning the internal map from a read-locked getter.

## Common mistakes

- **Trying to upgrade from read to write lock**, which deadlocks the thread with itself. Fix: release read, acquire write, re-check.
- **Modifying data while holding only the read lock**, "because it's a small update". That defeats the lock completely. Fix: every mutation under the write lock.
- **Using an RW lock for very short operations** like reading one field, where a `volatile` or an atomic is cheaper. Fix: measure; prefer simpler tools.
- **Forgetting `unlock()` in `finally`**, leaving the write lock held forever after an exception. Fix: `lock(); try { ... } finally { unlock(); }`.
- **Treating `StampedLock` as reentrant.** Acquiring it twice in the same thread can deadlock. Fix: structure code so each path acquires once.
- **Returning a reference to the internal mutable map** from a read-locked getter, so callers read it after the lock is released while a writer changes it. Fix: return a copy or an immutable view of a snapshot.

## Interview questions

**Q: When is a read-write lock better than a mutex?**
When reads greatly outnumber writes and read sections do meaningful work, so letting readers run in parallel improves throughput. For short or write-heavy operations, the extra bookkeeping can make it slower than a simple lock.

**Q: Can you upgrade a read lock to a write lock in `ReentrantReadWriteLock`?**
No. The write lock waits for all readers to leave, including the current thread, so it blocks forever. Release the read lock first and re-check state after acquiring the write lock, or use `StampedLock.tryConvertToWriteLock`.

**Q: What is lock downgrading?**
Acquiring the read lock while holding the write lock, then releasing the write lock. It lets a thread publish an update and keep reading a consistent state without letting another writer in between.

**Q: What is an optimistic read in `StampedLock`?**
A non-blocking read: you get a stamp, read fields into locals, then validate the stamp. If no write occurred, the read is consistent at no locking cost; otherwise you retry under a real read lock.

**Q: Can writers starve with a read-write lock?**
Yes, if readers keep arriving and the lock always admits them. `ReentrantReadWriteLock` mitigates this: in non-fair mode new readers usually wait if a writer is first in the queue, and fair mode orders strictly by arrival.

**Q: How would you design a read-mostly config cache?**
In order of simplicity: an immutable snapshot in a volatile or atomic reference, replaced on refresh; a `ConcurrentHashMap`; or a `ReentrantReadWriteLock` around a non-concurrent structure if reads need a consistent multi-field view. The immutable snapshot is usually the cleanest.

**Q: Do readers see the writer's changes without `volatile`?**
Yes, as long as every access goes through the lock. Releasing the write lock happens-before a later acquisition of the read lock, so the reader sees all writes made under the write lock. Reading the fields without the lock loses that guarantee.

**Q: Follow-up: two threads both hold the read lock and both decide they need to write. What happens if each calls `writeLock().lock()`?**
Each waits for all readers to release, but each is itself a reader waiting for the other, so they deadlock permanently. That is why upgrade is forbidden; release the read lock first and re-check after acquiring the write lock.

**Q: Follow-up: profiling shows threads spinning on the read lock's internal counter even though writes are rare. What would you try?**
The shared reader count is being hammered by atomic updates from many cores. Switch to `StampedLock` optimistic reads, which do not write shared state on success, or to an immutable snapshot behind an `AtomicReference`, where reads are a single volatile load.

## Practice

A hotel booking site caches room rates per city in a `TreeMap` loaded from a slow pricing service. Build a `RateCache` with `getOrLoad(city)` that uses a `ReentrantReadWriteLock`: a hit is served under the read lock; a miss releases the read lock, takes the write lock, re-checks, and loads only if still missing. Run eight threads that each request the same four cities at the same moment, and print how many loads happened and whether every thread saw the same rates.

**Hint:** Without the re-check under the write lock, several threads that missed together would each load the same city.

<details>
<summary>Show solution</summary>

All eight threads may miss together on the first city, but they then queue for the write lock one at a time, and every thread after the first finds the entry already loaded when it re-checks. So the loader runs exactly once per city, and the counts are deterministic regardless of timing.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.concurrent.locks.*;

class RateCache {
    private final Map<String, Integer> rates = new TreeMap<>();      // guarded by rw
    private final ReentrantReadWriteLock rw = new ReentrantReadWriteLock();
    final AtomicInteger loads = new AtomicInteger();

    int getOrLoad(String city) {
        rw.readLock().lock();
        try {
            Integer hit = rates.get(city);
            if (hit != null) return hit;
        } finally { rw.readLock().unlock(); }          // must release before writing: no upgrade

        rw.writeLock().lock();
        try {
            Integer again = rates.get(city);           // re-check: another thread may have loaded it
            if (again != null) return again;
            int loaded = loadFromPricingService(city);
            rates.put(city, loaded);
            return loaded;
        } finally { rw.writeLock().unlock(); }
    }

    private int loadFromPricingService(String city) {
        loads.incrementAndGet();
        try { Thread.sleep(20); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        return city.length() * 1_000;                  // deterministic fake rate
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        RateCache cache = new RateCache();
        List<String> cities = Arrays.asList("Goa", "Jaipur", "Mumbai", "Shimla");
        CyclicBarrier together = new CyclicBarrier(8);
        Set<String> viewsSeen = ConcurrentHashMap.newKeySet();
        List<Thread> threads = new ArrayList<>();
        for (int t = 0; t < 8; t++) {
            Thread worker = new Thread(() -> {
                try { together.await(2, TimeUnit.SECONDS); } catch (Exception e) { return; }
                StringBuilder view = new StringBuilder();
                for (String city : cities) view.append(city).append('=').append(cache.getOrLoad(city)).append(' ');
                viewsSeen.add(view.toString().trim());
            });
            worker.start();
            threads.add(worker);
        }
        for (Thread t : threads) t.join(5_000);

        System.out.println("requests: " + 8 * cities.size());
        System.out.println("loads from pricing service: " + cache.loads.get());
        System.out.println("distinct views across threads: " + viewsSeen.size());
        System.out.println("view: " + viewsSeen.iterator().next());
    }
}
```

```output
requests: 32
loads from pricing service: 4
distinct views across threads: 1
view: Goa=3000 Jaipur=6000 Mumbai=6000 Shimla=6000
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Read lock | Shared among readers |
| Write lock | Exclusive, waits for all readers |
| Downgrade | Write to read is allowed |
| Upgrade | Read to write deadlocks; release, re-acquire, re-check |
| Best fit | Read-heavy, non-trivial read sections, non-concurrent structure |
| StampedLock | Optimistic reads, validate before use, not reentrant |
| Visibility | Write unlock happens-before later read lock |
| Alternatives | Immutable snapshots, ConcurrentHashMap |

## Quiz

```quiz
[
  {"q": "Three threads hold the read lock. A fourth calls writeLock().lock(). What happens?", "options": ["It waits until all three readers release", "It gets the lock immediately", "It throws IllegalStateException", "One reader is forcibly released"], "answer": 0, "why": "The write lock is exclusive, so it must wait for every reader to leave."},
  {"q": "Which lock transition is allowed in ReentrantReadWriteLock?", "options": ["Read to write upgrade", "Write to read downgrade", "Both", "Neither"], "answer": 1, "why": "A writer may acquire the read lock and then release the write lock; the reverse blocks forever."},
  {"q": "Which statement about StampedLock is true?", "options": ["It is reentrant", "It supports conditions on the read lock", "It offers optimistic reads that must be validated", "It replaces ConcurrentHashMap"], "answer": 2, "why": "tryOptimisticRead returns a stamp that must be validated after reading."},
  {"q": "A cache miss under the read lock releases it, takes the write lock and loads without re-checking. With 8 threads missing together, how many loads can happen?", "options": ["Exactly 1", "0", "At most 2", "Up to 8"], "answer": 3, "why": "Each thread that missed takes the write lock in turn and, without a re-check, loads again."},
  {"q": "For a counter read and incremented equally often by many threads, which is the best choice?", "options": ["ReentrantReadWriteLock", "StampedLock optimistic reads", "AtomicLong or LongAdder", "A fair ReentrantReadWriteLock"], "answer": 2, "why": "With a balanced, single-variable workload an RW lock adds overhead; atomics are simpler and faster."}
]
```
