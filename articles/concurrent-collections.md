---
title: Concurrent Collections
importance: High
minutes: 16
summary: The java.util.concurrent collections, how they differ from synchronized wrappers, and how to do compound updates atomically with merge and computeIfAbsent.
---

> **In one line:** Concurrent collections are thread-safe data structures designed for many threads at once, using fine-grained locking, lock-free algorithms or copy-on-write instead of one big lock, and offering atomic compound operations so callers do not have to lock.

> **Analogy:** A synchronized map is a library with one librarian and one queue: every borrower, even someone just checking a title, waits in the same line. A `ConcurrentHashMap` is a library with a self-service catalogue anyone can read at any time, and a separate desk per shelf for check-outs, so people borrowing from different shelves never wait for each other. Where it breaks: a real library can tell you exactly how many books are out right now, while a concurrent map's `size()` is only a best-effort figure while updates are in flight.

A grocery chain's inventory service tracks units sold per product as four checkout tills report sales in real time. The first version used a `HashMap<String, Integer>` with `map.put(sku, map.get(sku) + qty)`. Under load the totals came out low, and occasionally entries vanished because concurrent resizes corrupted the map's internal table. Wrapping it with `Collections.synchronizedMap` fixed the corruption but made every till wait on a single lock, and a report thread iterating the map started throwing `ConcurrentModificationException`. The right tool is a collection built for concurrency, used through its atomic compound operations.

## The idea

### Three generations of thread-safe collections

| Kind | Examples | How it is made safe | Iteration |
|---|---|---|---|
| Legacy synchronized | `Vector`, `Hashtable` | Every method `synchronized` on the instance | Fail-fast; must lock externally while iterating |
| Synchronized wrappers | `Collections.synchronizedList/Map(...)` | Same, via a wrapper object | Same: you must `synchronized (list)` around iteration |
| Concurrent (`java.util.concurrent`) | `ConcurrentHashMap`, `CopyOnWriteArrayList`, `ConcurrentLinkedQueue`, `ConcurrentSkipListMap`, `BlockingQueue`s | Fine-grained locks, CAS, or copy-on-write | Weakly consistent or snapshot: never throws `ConcurrentModificationException` |

**Fail-fast** iterators (plain `ArrayList`, `HashMap`, and the synchronized wrappers) detect structural modification made outside the iterator and throw `ConcurrentModificationException` on a best-effort basis. Despite the name, this happens even in a single thread, for example when a listener removes itself from the list being iterated.

**Weakly consistent** iterators (`ConcurrentHashMap`, `ConcurrentLinkedQueue`, `ConcurrentSkipListMap`) reflect the collection at some point at or after the iterator was created. They may or may not show concurrent updates, never throw, and never return an element twice. **Snapshot** iterators (`CopyOnWriteArrayList`) iterate the exact array that existed when iteration began.

### The main concurrent collections

- **`ConcurrentHashMap`**: the default thread-safe map. Reads are generally lock-free; since Java 8 a write uses CAS to fill an empty bin and otherwise locks only that bin. Offers atomic compound operations: `putIfAbsent`, `computeIfAbsent`, `compute`, `merge`, `replace(k, old, new)`, `remove(k, v)`. It does not allow `null` keys or values. `ConcurrentHashMap.newKeySet()` gives a concurrent `Set`.
- **`CopyOnWriteArrayList` / `CopyOnWriteArraySet`**: each write copies the whole underlying array. Reads and iteration need no locks and see a stable snapshot. Ideal for listener lists that are read constantly and changed rarely, as in [Observer](#observer) implementations.
- **`ConcurrentLinkedQueue` / `ConcurrentLinkedDeque`**: unbounded, lock-free (CAS-based) queues. Non-blocking: `poll()` returns `null` when empty. Their `size()` walks the whole queue, so it is O(n).
- **`BlockingQueue`** implementations: for handoff and back-pressure between threads, covered in [Producer Consumer Problem](#producer-consumer-problem).
- **`ConcurrentSkipListMap` / `ConcurrentSkipListSet`**: sorted, concurrent and navigable, a thread-safe alternative to `TreeMap`. Good for leaderboards, time-ordered indexes and range queries.
- **`LongAdder`**: not a collection, but often stored as map values for hot counters; see [Atomic Operations and CAS](#atomic-operations-and-cas).

> **Key insight:** A thread-safe collection makes each *method* atomic, not your *sequence* of methods. `if (!map.containsKey(k)) map.put(k, v)` and `map.put(k, map.get(k) + 1)` are still races on a `ConcurrentHashMap`. The fix is always a single call: `putIfAbsent`, `computeIfAbsent`, or `merge`.

### Why ConcurrentHashMap forbids null

With concurrent writers, `get(k) == null` followed by `containsKey(k)` cannot tell "absent" from "mapped to null", because the map may change between the two calls. Forbidding null makes a `null` result from `get` mean only "absent". It also lets `compute` and `merge` use a `null` return from your function to mean "remove this key".

### Rules for compute, computeIfAbsent and merge

On `ConcurrentHashMap`, the function you pass runs while that key's bin is locked. That gives atomicity, and three rules:

1. Keep the function short. Other writers that hash to the same bin wait for it.
2. Never update other keys of the same map inside it. Recursive updates can deadlock, can loop forever on Java 8, and on Java 9 and later may throw `IllegalStateException("Recursive update")`.
3. The function runs at most once per call for `computeIfAbsent` on `ConcurrentHashMap`, but other maps' default implementations do not promise that, so do not rely on it for side effects in general.

> **Watch out:** `size()` and `isEmpty()` on a `ConcurrentHashMap` are estimates while other threads are writing; they are fine for metrics, not for invariants such as "at most 100 sessions". Use a separate atomic counter or a `Semaphore` for limits, and `mappingCount()` when the count could exceed `Integer.MAX_VALUE`.

### Where they stop helping

Concurrent collections protect themselves, not your invariants across keys or across collections. "Move a seat from available to booked" touches two keys; "decrement stock and add to the order" touches two structures. Those still need a lock, a single immutable snapshot, or a design that keeps the invariant inside one key.

## How it works in code

First, the pain in its most common real-world form: an event dispatcher using a plain `ArrayList` of listeners, where one listener unsubscribes itself while being notified. No second thread is needed to trigger the fail-fast iterator. The same dispatcher with a `CopyOnWriteArrayList` works.

```java
import java.util.*;
import java.util.concurrent.*;

interface StockListener { void onLowStock(String sku); }

class StockEvents {
    private final List<StockListener> listeners;
    StockEvents(List<StockListener> backing) { listeners = backing; }
    void subscribe(StockListener l) { listeners.add(l); }
    void unsubscribe(StockListener l) { listeners.remove(l); }
    void publish(String sku) { for (StockListener l : listeners) l.onLowStock(sku); }
    int count() { return listeners.size(); }
}

public class Main {
    static String run(List<StockListener> backing) {
        StockEvents events = new StockEvents(backing);
        StockListener oneShot = new StockListener() {
            public void onLowStock(String sku) { events.unsubscribe(this); }   // removes itself
        };
        events.subscribe(oneShot);
        events.subscribe(sku -> { });            // two more listeners after the one-shot
        events.subscribe(sku -> { });
        try {
            events.publish("milk");
            return "ok, listeners left: " + events.count();
        } catch (ConcurrentModificationException e) {
            return "ConcurrentModificationException";
        }
    }

    public static void main(String[] args) {
        System.out.println("ArrayList: " + run(new ArrayList<>()));
        System.out.println("CopyOnWriteArrayList: " + run(new CopyOnWriteArrayList<>()));
    }
}
```

```output
ArrayList: ConcurrentModificationException
CopyOnWriteArrayList: ok, listeners left: 2
```

"Best effort" is meant literally: with only two listeners, removing the first one during iteration happens to end the loop early with no exception, silently skipping the second listener. Fail-fast detection is a debugging aid, not a guarantee, so never rely on it.

The full tracker below uses each collection for the access pattern it was built for: `merge` for atomic per-key counts, a copy-on-write watcher list, a lock-free audit queue, and `computeIfAbsent` to create exactly one cart per user.

```java
import java.util.*;
import java.util.concurrent.*;

final class Sale {
    private final String sku;
    private final int qty;
    Sale(String sku, int qty) { this.sku = sku; this.qty = qty; }
    String sku() { return sku; }
    int qty() { return qty; }
}

class InventoryTracker {
    // Many writers, many readers: ConcurrentHashMap with atomic per-key updates.
    private final ConcurrentHashMap<String, Integer> unitsSold = new ConcurrentHashMap<>();
    // Rarely changed, iterated on every sale: CopyOnWriteArrayList.
    private final List<String> lowStockWatchers = new CopyOnWriteArrayList<>();
    // Unbounded, non-blocking FIFO for audit events.
    private final Queue<String> audit = new ConcurrentLinkedQueue<>();

    void addWatcher(String name) { lowStockWatchers.add(name); }

    void record(Sale s) {
        unitsSold.merge(s.sku(), s.qty(), Integer::sum);   // atomic read-modify-write
        audit.offer(s.sku());
    }

    Map<String, Integer> snapshot() { return new TreeMap<>(unitsSold); }  // sorted copy for printing
    int auditSize() { return audit.size(); }
    List<String> watchers() { return lowStockWatchers; }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        InventoryTracker tracker = new InventoryTracker();
        tracker.addWatcher("warehouse-bot");
        String[] skus = {"apple", "bread", "milk"};

        List<Thread> tills = new ArrayList<>();
        for (int t = 0; t < 4; t++) {
            tills.add(new Thread(() -> {
                for (int i = 0; i < 30_000; i++) tracker.record(new Sale(skus[i % 3], 1));
            }));
        }
        // A thread that adds a watcher while sales are being recorded: no exception.
        Thread admin = new Thread(() -> tracker.addWatcher("purchasing-team"));
        tills.forEach(Thread::start);
        admin.start();
        for (Thread t : tills) t.join();
        admin.join();

        System.out.println("units sold: " + tracker.snapshot());
        System.out.println("audit events: " + tracker.auditSize());
        System.out.println("watchers: " + new TreeSet<>(tracker.watchers()));

        // Compound action done right: computeIfAbsent runs the factory at most once per key.
        ConcurrentHashMap<String, List<String>> carts = new ConcurrentHashMap<>();
        List<Thread> shoppers = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            String item = "item-" + i;
            shoppers.add(new Thread(() ->
                carts.computeIfAbsent("user-42", k -> new CopyOnWriteArrayList<>()).add(item)));
        }
        shoppers.forEach(Thread::start);
        for (Thread t : shoppers) t.join();
        System.out.println("items in user-42's cart: " + carts.get("user-42").size());
    }
}
```

```output
units sold: {apple=40000, bread=40000, milk=40000}
audit events: 120000
watchers: [purchasing-team, warehouse-bot]
items in user-42's cart: 8
```

The totals are exact on every run: 4 tills times 30,000 sales spread evenly over three SKUs gives 40,000 each. `computeIfAbsent` guarantees only one cart list is created for `user-42` even when eight threads race on the empty key, so no items are lost to a list that was overwritten. The list *inside* the map must itself be thread-safe, since several threads add to it after `computeIfAbsent` returns.

> **Interview tip:** When you write `map.computeIfAbsent(k, ...).add(x)`, say out loud that the map call is atomic but the `add` is not covered by it, so the value type must be thread-safe too. That one sentence shows you understand where the collection's guarantee ends.

Short reminders of the right single-call forms:

```java
// Wrong: two calls, race between them
if (!stock.containsKey(sku)) stock.put(sku, 0);

// Right: one atomic call
stock.putIfAbsent(sku, 0);

// Wrong on a synchronized wrapper: iteration is not covered by the lock
for (String s : syncList) process(s);

// Right
synchronized (syncList) { for (String s : syncList) process(s); }
```

## Diagram

```mermaid
classDiagram
    class InventoryTracker {
        -unitsSold ConcurrentHashMap
        -lowStockWatchers CopyOnWriteArrayList
        -audit ConcurrentLinkedQueue
        ~addWatcher(String name)
        ~record(Sale s)
        ~snapshot() Map
        ~auditSize() int
        ~watchers() List
    }
    class Sale {
        <<immutable>>
        -sku String
        -qty int
        ~sku() String
        ~qty() int
    }
    class Main {
        +main(String[] args)$
    }
    Main --> InventoryTracker : 4 till threads call record()
    Main --> InventoryTracker : admin thread calls addWatcher()
    InventoryTracker ..> Sale : merge(sku, qty, Integer sum)
```

`InventoryTracker` picks one structure per access pattern: atomic per-key `merge` on the map, rare writes on the copy-on-write list, and lock-free appends on the audit queue.

## When to use it and when not to

| Access pattern | Pick | Avoid |
|---|---|---|
| Shared key-value lookups, per-key updates | `ConcurrentHashMap` with `merge`/`compute` | `Collections.synchronizedMap`, `Hashtable` |
| Sorted keys, range queries, leaderboards | `ConcurrentSkipListMap` | `synchronized` `TreeMap` under contention |
| Listener lists, config subscribers (read-mostly) | `CopyOnWriteArrayList` | Write-heavy or large lists: every write copies the array |
| Handoff with back-pressure | `ArrayBlockingQueue` | Unbounded queues on bursty input |
| Non-blocking FIFO, no bound needed | `ConcurrentLinkedQueue` | Calling `size()` in a hot path (O(n)) |
| Data confined to one thread or request | Plain `ArrayList`/`HashMap` | Concurrent collections: slower for no benefit |

Trade-off: concurrent collections give per-operation safety with good scalability, but invariants spanning several keys or collections still need a lock or an immutable snapshot.

## Real-world usage

- `ConcurrentHashMap` is the standard JDK map for shared caches and registries, and the JDK uses it on itself: a parallel-capable `ClassLoader` keeps its per-class-name lock objects in a `ConcurrentHashMap` so different classes can load concurrently.
- `CopyOnWriteArrayList` is the common choice for listener lists, so dispatch can iterate while listeners subscribe or unsubscribe.
- Caffeine, a widely used Java caching library, is built on top of a `ConcurrentHashMap` and adds eviction policies around it.
- `ConcurrentSkipListMap` gives a concurrent, sorted, navigable map with `ceilingKey`, `headMap` and `tailMap`, useful for order books and time-window indexes.
- `java.util.concurrent.ThreadPoolExecutor` and `ForkJoinPool` rely on concurrent queues internally to hand tasks to workers.

## In an LLD interview

- **LRU cache**: a thread-safe LRU needs both a map and a recency order. `ConcurrentHashMap` alone has no ordering, and a `LinkedHashMap` in access order is not thread-safe, so you either lock around both, or say you would use a library like Caffeine in production.
- **Rate limiter**: `ConcurrentHashMap<String, TokenBucket>` with `computeIfAbsent(clientId, ...)` creates one bucket per client exactly once; the bucket itself must be thread-safe.
- **Chat or notification service**: `ConcurrentHashMap<String, Session>` for online users, and a `CopyOnWriteArrayList` of subscribers per room, since rooms are read on every message and joined rarely.

**What to say:** "The session registry is shared by every request thread, so I'll use a `ConcurrentHashMap` and only touch it through single atomic calls like `computeIfAbsent` and `merge`, never get-then-put. Per-room subscriber lists are read on every message and change rarely, so `CopyOnWriteArrayList` fits. The values I store must themselves be thread-safe. Anything that spans two keys, like moving a user between rooms, needs a lock or a different model."

**Red flags interviewers notice:**

- `containsKey` then `put`, or `get` then `put`, on a concurrent map.
- A plain `ArrayList` stored as a value in a `ConcurrentHashMap` and mutated by many threads.
- `CopyOnWriteArrayList` for a high-write list such as a chat history.
- Using `size()` of a concurrent map to enforce a hard limit.

## Common mistakes

- **Combining `containsKey` + `put` or `get` + `put`** on a `ConcurrentHashMap` and assuming it is atomic. Fix: `putIfAbsent`, `computeIfAbsent`, `merge`.
- **Iterating a `Collections.synchronizedList` without holding its lock.** Fix: `synchronized (list) { ... }`, or switch to a concurrent collection.
- **Using `CopyOnWriteArrayList` for a write-heavy list.** Every `add` copies the entire array. Fix: a concurrent queue or a locked `ArrayList`.
- **Storing `null` in a `ConcurrentHashMap`.** It throws `NullPointerException`. Fix: use `Optional` or a sentinel value, or simply leave the key absent.
- **Putting a non-thread-safe value inside a concurrent map** and mutating it from several threads. Fix: thread-safe values or immutable values replaced via `compute`.
- **Doing slow work, or updating other keys, inside `computeIfAbsent`'s function.** It blocks other writers to that bin and can deadlock or throw on recursive updates. Fix: compute outside, or keep the function trivial.

## Interview questions

**Q: How is `ConcurrentHashMap` different from `Collections.synchronizedMap(new HashMap<>())`?**
The wrapper uses one lock for the whole map, so all operations serialise and iteration needs external locking. `ConcurrentHashMap` allows concurrent reads without locks, locks only individual bins on write, offers atomic compound methods, and has weakly consistent iterators that never throw `ConcurrentModificationException`.

**Q: Why does `ConcurrentHashMap` not allow null?**
Under concurrency you cannot follow `get(k) == null` with `containsKey(k)` reliably, because the map may change in between. Forbidding null makes `null` from `get` unambiguously mean "absent", and lets `compute` use a null result to mean "remove".

**Q: When would you choose `CopyOnWriteArrayList`?**
When reads and iteration vastly outnumber writes and the list is small, such as event listener lists or configuration subscribers. Iteration is lock-free over a snapshot, but each write copies the array.

**Q: How do you increment a per-key counter safely?**
`map.merge(key, 1, Integer::sum)` on a `ConcurrentHashMap`, or for very hot keys `map.computeIfAbsent(key, k -> new LongAdder()).increment()`. Both avoid the get-then-put race.

**Q: What does "weakly consistent iterator" mean?**
The iterator reflects the state at some point since it was created, may or may not show concurrent changes, never throws `ConcurrentModificationException`, and never returns the same element twice. It trades exact snapshot semantics for not blocking writers.

**Q: What is a thread-safe sorted map in Java?**
`ConcurrentSkipListMap`, which provides concurrent, lock-free navigable operations like `ceilingKey` and `headMap`, with expected O(log n) cost. A synchronized `TreeMap` works but serialises all access.

**Q: Can a fail-fast `ConcurrentModificationException` happen with a single thread?**
Yes. It fires whenever a collection is structurally modified during iteration other than through the iterator itself, for example a listener removing itself from an `ArrayList` during dispatch. The name is about concurrent *modification*, not concurrent threads.

**Q: Follow-up: your service enforces "max 1,000 active sessions" with `if (sessions.size() < 1000) sessions.put(id, s)`. What is wrong?**
It is a check-then-act across two calls, so several threads can pass the check together, and `size()` is only an estimate during concurrent updates. Use a `Semaphore(1000)` or an `AtomicInteger` with CAS to reserve a slot before inserting, and release it on removal.

**Q: Follow-up: inside `computeIfAbsent` for key A, your loader calls `map.get(B)` and sometimes `computeIfAbsent(B, ...)`. What can happen?**
Reading another key is fine, but computing another key from inside the function is a recursive update. If B hashes to the same bin, Java 8 can spin forever, while Java 9 and later detect it and throw `IllegalStateException("Recursive update")`; across different bins with other threads involved, it risks deadlock. Load dependencies first, outside the function.

## Practice

A quiz app shows a live leaderboard. Eight player threads each submit 1,000 scores for their own player name, and every submission must update both the player's best score and their attempt count. Design a `Leaderboard` using concurrent collections only, with no explicit locks, then print the top three players (score descending, then name) and the total number of attempts.

**Hint:** `merge(player, score, Math::max)` keeps the best score atomically; `computeIfAbsent(player, k -> new LongAdder()).increment()` counts attempts.

<details>
<summary>Show solution</summary>

Each update is a single atomic call on a `ConcurrentHashMap`, so no submission is lost even when threads race. The best score and attempt count are separate keys in separate maps, which is fine here because no invariant links them; if one did, a lock or a combined immutable value would be needed. Scores are computed from a formula, so the output is deterministic.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.stream.Collectors;

class Leaderboard {
    private final ConcurrentHashMap<String, Integer> bestScore = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, LongAdder> attempts = new ConcurrentHashMap<>();

    void submit(String player, int score) {
        bestScore.merge(player, score, Math::max);                       // atomic per key
        attempts.computeIfAbsent(player, k -> new LongAdder()).increment();
    }

    List<Map.Entry<String, Integer>> top(int n) {
        return bestScore.entrySet().stream()
                .<Map.Entry<String, Integer>>map(e ->                     // detach from the live map
                        new AbstractMap.SimpleImmutableEntry<>(e.getKey(), e.getValue()))
                .sorted(Map.Entry.<String, Integer>comparingByValue().reversed()
                        .thenComparing(Map.Entry.<String, Integer>comparingByKey()))
                .limit(n).collect(Collectors.toList());
    }

    long totalAttempts() { return attempts.values().stream().mapToLong(LongAdder::sum).sum(); }
}

public class Main {
    // Java 8 helper: create and start a platform thread.
    static Thread startThread(Runnable task) {
        Thread t = new Thread(task);
        t.start();
        return t;
    }

    public static void main(String[] args) throws InterruptedException {
        Leaderboard board = new Leaderboard();
        List<Thread> players = new ArrayList<>();
        for (int p = 1; p <= 8; p++) {
            String name = "player-" + p;
            int skill = (p * 37) % 100;                                  // fixed per player
            players.add(startThread(() -> {
                for (int round = 0; round < 1_000; round++) board.submit(name, (round * 7) % skill + skill * 10);
            }));
        }
        for (Thread t : players) t.join(5_000);

        board.top(3).forEach(e -> System.out.println(e.getKey() + " best=" + e.getValue()));
        System.out.println("total attempts: " + board.totalAttempts());
    }
}
```

```output
player-8 best=1055
player-5 best=934
player-2 best=813
total attempts: 8000
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Default map | `ConcurrentHashMap`; atomic `merge`, `compute`, `putIfAbsent` |
| Compound ops | Thread-safe methods do not make sequences atomic |
| Copy-on-write | Read-heavy, write-rare lists such as listeners |
| Lock-free queue | `ConcurrentLinkedQueue`, non-blocking, O(n) size |
| Sorted | `ConcurrentSkipListMap` |
| Iterators | Weakly consistent or snapshot, no CME |
| Nulls | Not allowed in CHM |
| compute functions | Short, no updates to other keys |

## Quiz

```quiz
[
  {"q": "Which call atomically adds 5 to a per-key counter in a ConcurrentHashMap?", "options": ["map.put(k, map.get(k) + 5)", "map.merge(k, 5, Integer::sum)", "map.putIfAbsent(k, 5)", "map.replace(k, 5)"], "answer": 1, "why": "merge performs the read-modify-write for that key as one atomic operation."},
  {"q": "What happens when you iterate a CopyOnWriteArrayList while another thread adds to it?", "options": ["ConcurrentModificationException", "The iteration blocks until the add finishes", "The iterator sees a stable snapshot without the new element", "The list becomes corrupted"], "answer": 2, "why": "Iterators run over the array snapshot that existed when iteration began."},
  {"q": "Which statement about Collections.synchronizedList is true?", "options": ["You must hold its lock while iterating", "Its iterators are weakly consistent", "It allows parallel writes to different indexes", "It copies the array on write"], "answer": 0, "why": "Each method is synchronized, but iteration spans many calls so the caller must lock the list."},
  {"q": "Eight threads run `carts.computeIfAbsent(user, k -> new ArrayList<>()).add(item)` on a ConcurrentHashMap. What is the remaining risk?", "options": ["Several lists are created for the same user", "computeIfAbsent throws because of contention", "The map loses the key", "Concurrent add calls on the shared ArrayList can lose items or corrupt it"], "answer": 3, "why": "computeIfAbsent creates one list atomically, but the add happens after it returns, on a non-thread-safe ArrayList."},
  {"q": "A single thread iterates an ArrayList of listeners and one listener removes itself during the loop. What happens?", "options": ["Nothing, it is single-threaded", "ConcurrentModificationException from the fail-fast iterator", "The removed listener is called twice", "A deadlock"], "answer": 1, "why": "Fail-fast iterators detect any structural change not made through the iterator, regardless of threads."}
]
```
