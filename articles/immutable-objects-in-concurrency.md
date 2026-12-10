---
title: Immutable Objects in Concurrency
importance: High
minutes: 16
summary: Why immutable objects are automatically thread-safe, what final-field semantics guarantee, and how to update shared state by swapping snapshots.
---

> **In one line:** An immutable object cannot change after construction, so any number of threads can read it at once without locks, and updates become "build a new object and swap the reference".

> **Analogy:** A restaurant that prints its menu instead of writing prices on a whiteboard. Diners can read a printed menu at the same time as anyone else, and nobody ever sees a half-erased price. When prices change, the manager prints a new menu and swaps it into the holder at the door; diners already holding the old one finish their order with consistent old prices. Where it breaks down: in a JVM the "menu holder" itself must be a visible, atomically swapped reference, or some diners may keep picking up yesterday's menu.

A cab booking platform keeps a fare table: base fare, per-kilometre rate and a surge multiplier. Thousands of fare-calculation threads read it every second, and the pricing team updates it a few times an hour. If the table is a mutable object and an update changes the per-km rate before the surge multiplier, a rider can be quoted a price computed from half-old, half-new values that never existed together. Locking every read would fix it, at the cost of contention on the hottest path in the system. Making the fare table immutable removes the problem at the root.

## The idea

### What immutable means in Java

**Immutable** means the object's observable state cannot change after its constructor finishes. In Java that usually requires:

- all fields `private final`,
- no setters or other mutating methods,
- the class cannot be subclassed to add mutability (make it `final`; newer Java versions also offer records, which are implicitly final),
- mutable components (arrays, lists, dates) are defensively copied on the way in and never handed out directly,
- `this` does not escape during construction.

**Shallow** immutability fixes only the references; **deep** immutability means everything reachable is immutable too. A final class with a `List` field is only shallowly immutable unless its constructor copies the list, for example `Collections.unmodifiableList(new ArrayList<>(dishes))`.

### Why that makes it thread-safe

| Hazard | Mutable shared object | Immutable shared object |
|---|---|---|
| Lost update | Possible | Impossible: nothing is updated in place |
| Torn read (half old, half new) | Possible across multiple fields | Impossible: each object is one consistent snapshot |
| Visibility of construction | Needs synchronization | `final` fields are guaranteed visible once the constructor completes |
| Locking on reads | Required | Not needed |

The third row is a specific Java Memory Model rule, **final field semantics** (JLS 17.5). If an object is properly constructed, meaning `this` did not escape, then any thread that obtains a reference to it sees the correct values of its `final` fields, and of objects reachable through them as they were at the end of construction, even if the reference was handed over through a data race. Non-final fields have no such guarantee: another thread could see their default values. See [Memory Visibility](#memory-visibility).

> **Key insight:** Immutability makes the *object* safe, not the *variable that points to it*. If a field `currentTable` is reassigned while other threads read it, that field is ordinary shared mutable state and must be `volatile` or an `AtomicReference`. Most immutable-object bugs in real code are really bugs in the reference.

### The snapshot-and-swap pattern

1. Keep related state together in one immutable snapshot object.
2. Hold the current snapshot in a single `AtomicReference` (or `volatile` field).
3. Readers call `get()` once and use that local snapshot for the whole calculation.
4. Writers build a new snapshot from the old one and swap it in with `compareAndSet` or `updateAndGet`, so concurrent writers never lose each other's changes.

Readers never block and never see a mixed state; writers pay for a copy. This is the right trade when reads vastly outnumber writes. `CopyOnWriteArrayList` applies a close cousin of the idea: writers copy the internal array and publish the new one through a volatile field, while readers and iterators work on whichever array they picked up. (Its writers serialise on an internal lock rather than using CAS.)

### Effectively immutable and safe publication

Brian Goetz's term **effectively immutable** describes an object that is technically mutable but never modified after it is published, such as a `HashMap` filled once at startup. It is safe to share *only* if it was **safely published**: through a `final` field, a `volatile` field, a static initializer, or a thread-safe handoff like a `BlockingQueue` or `ConcurrentHashMap`. Truly immutable objects with final fields are the only kind that tolerate unsafe publication.

> **Watch out:** In Java 8, `final` is a contract rather than an absolute barrier: after `setAccessible(true)`, `Field.set` can overwrite a non-static final instance field, which is how some serialization libraries restore objects. Never mutate a published immutable object this way; the final-field visibility guarantee covers only values set during construction, and the JIT may already have folded the old value into compiled code.

### Neighbouring ideas

The general OOP side of immutability is covered in [Immutability](#immutability), and value objects in [Value Objects vs Entities](#value-objects-vs-entities). In concurrency, immutable messages are also what make queue-based designs like the [Producer Consumer Problem](#producer-consumer-problem) safe: once a producer hands an immutable event over, it cannot accidentally change it under the consumer.

## How it works in code

First, the pain. `MutableFareTable` is updated by two setter calls. The latches below force a reader to run exactly between those calls, which a real scheduler does only occasionally, so the bug is shown every time instead of once a week in production.

```java
import java.util.concurrent.*;

class MutableFareTable {
    private volatile int perKm = 11, surgePct = 10;      // version 1: (11, 10)
    void setPerKm(int v) { perKm = v; }
    void setSurgePct(int v) { surgePct = v; }
    int perKm() { return perKm; }
    int surgePct() { return surgePct; }
}

public class Main {
    // Java 8 helper: create and start a platform thread.
    static Thread startThread(Runnable task) {
        Thread t = new Thread(task);
        t.start();
        return t;
    }

    public static void main(String[] args) throws Exception {
        MutableFareTable table = new MutableFareTable();
        CountDownLatch halfUpdated = new CountDownLatch(1), readDone = new CountDownLatch(1);

        Thread pricingTeam = startThread(() -> {
            try {
                table.setPerKm(12);                       // moving to version 2: (12, 20)
                halfUpdated.countDown();
                readDone.await(2, TimeUnit.SECONDS);      // the scheduler runs a reader here
                table.setSurgePct(20);
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        });

        halfUpdated.await(2, TimeUnit.SECONDS);
        System.out.println("reader saw perKm=" + table.perKm() + ", surgePct=" + table.surgePct());
        readDone.countDown();
        pricingTeam.join();
        System.out.println("valid tables: (11, 10) and (12, 20). Mixed read is a fare that never existed.");
    }
}
```

```output
reader saw perKm=12, surgePct=10
valid tables: (11, 10) and (12, 20). Mixed read is a fare that never existed.
```

Note that both fields are `volatile`: visibility is not the problem. The problem is that two writes form one logical change, and a reader can land between them.

The fix uses an immutable final class (all fields final, no setters) whose constructor refuses inconsistent values, and an `AtomicReference` that a writer swaps 100,000 times while four readers check the invariant 800,000 times in total.

```java
import java.util.*;
import java.util.concurrent.atomic.*;

// Immutable snapshot: all fields final, set once in the constructor, no setters.
// Invariant: surgeMultiplierPct is always version * 10, perKm is always version + 10.
final class FareTable {
    private final int version, baseFare, perKm, surgeMultiplierPct;

    FareTable(int version, int baseFare, int perKm, int surgeMultiplierPct) {
        if (perKm != version + 10 || surgeMultiplierPct != version * 10)
            throw new IllegalArgumentException("inconsistent table");
        this.version = version; this.baseFare = baseFare;
        this.perKm = perKm; this.surgeMultiplierPct = surgeMultiplierPct;
    }
    int version() { return version; }
    int baseFare() { return baseFare; }
    int perKm() { return perKm; }
    int surgeMultiplierPct() { return surgeMultiplierPct; }

    static FareTable ofVersion(int v) { return new FareTable(v, 50, v + 10, v * 10); }
    FareTable next() { return ofVersion(version + 1); }   // "modify" = build a new one
    boolean consistent() { return perKm == version + 10 && surgeMultiplierPct == version * 10; }
}

class FareService {
    // The only mutable thing is this one reference; swapping it is atomic.
    private final AtomicReference<FareTable> current = new AtomicReference<>(FareTable.ofVersion(1));
    FareTable snapshot() { return current.get(); }
    void publishNext() { current.updateAndGet(FareTable::next); }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        FareService service = new FareService();
        AtomicLong inconsistentReads = new AtomicLong();
        AtomicLong totalReads = new AtomicLong();

        Thread writer = new Thread(() -> {
            for (int i = 0; i < 100_000; i++) service.publishNext();
        });

        List<Thread> readers = new ArrayList<>();
        for (int r = 0; r < 4; r++) {
            readers.add(new Thread(() -> {
                for (int i = 0; i < 200_000; i++) {
                    FareTable t = service.snapshot();     // grab once, use many times
                    if (!t.consistent()) inconsistentReads.incrementAndGet();
                    totalReads.incrementAndGet();
                }
            }));
        }
        writer.start();
        readers.forEach(Thread::start);
        writer.join();
        for (Thread t : readers) t.join();

        System.out.println("final version: " + service.snapshot().version());
        System.out.println("reads: " + totalReads.get());
        System.out.println("inconsistent reads: " + inconsistentReads.get());
    }
}
```

```output
final version: 100001
reads: 800000
inconsistent reads: 0
```

The result is the same on every run. Each reader grabs the reference once into a local variable `t` and reads every field from that one snapshot; since the snapshot can never change, its fields are always mutually consistent. `updateAndGet` uses compare-and-set internally, so even with several writers no update would be lost (see [Atomic Operations and CAS](#atomic-operations-and-cas)). The function passed to `updateAndGet` may run more than once under contention, which is fine here because it has no side effects.

> **Interview tip:** Say the phrase "one snapshot per calculation". The classic slip is reading through the shared reference twice, which can mix two versions just like the mutable table did.

```java
// Wrong: two different snapshots may be read
int price = service.snapshot().baseFare() + km * service.snapshot().perKm();

// Right: one snapshot for the whole calculation
FareTable t = service.snapshot();
int price = t.baseFare() + km * t.perKm();
```

Defensive copying matters when a component is a collection:

```java
final class Menu {
    private final List<String> dishes;
    Menu(List<String> dishes) {
        // copy first (caller's list can change freely), then wrap so nobody can modify ours
        this.dishes = Collections.unmodifiableList(new ArrayList<>(dishes));
    }
    List<String> dishes() { return dishes; }   // safe to hand out: a read-only view of a private copy
}
```

Without the copy, the field is final but the list it points to is still mutable by whoever passed it in. Without the wrapper, anyone calling `dishes()` could modify the internal copy.

## Diagram

```mermaid
sequenceDiagram
    participant W as Writer thread
    participant S as FareService.current (AtomicReference)
    participant Q as Reader thread
    Q->>S: snapshot() returns FareTable v1
    W->>W: publishNext() runs FareTable.next(), building v2 from v1
    W->>S: updateAndGet swaps v1 to v2 with CAS
    Q->>Q: consistent() on v1, still true
    Q->>S: next snapshot() returns v2
```

A reader finishes its check on the old `FareTable` while `publishNext()` swaps in the new one, with no locks and no mixed state.

## When to use it and when not to

| Good fit | Poor fit |
|---|---|
| Read-mostly configuration, price lists, feature flags, routing tables | Large objects changed many times per second (copying cost dominates) |
| Value objects: money, coordinates, date ranges, IDs | State where several snapshots must be updated together atomically |
| Messages passed between threads (events, commands) | Objects with identity whose lifecycle is about change (a cart being edited) |
| Cache entries and map keys | Huge snapshots in memory-constrained services |

Trade-offs:

- Every change allocates a new object, costing memory and garbage-collection work. For small snapshots this is cheap on modern JVMs, where short-lived allocation is fast.
- Copying a 10,000-entry map on every write is expensive if writes are frequent; under heavy write contention, CAS retries also repeat the copy. A [read-write lock](#read-write-locks) or a `ConcurrentHashMap` may be better.
- Readers may act on a snapshot that is a few microseconds stale. That is usually acceptable for prices and config, but not for "has this seat been sold?"

## Real-world usage

- `String`, boxed primitives, `BigDecimal`, `BigInteger` and the `java.time` types (`LocalDate`, `Instant`, `Duration`) are immutable and documented as thread-safe.
- `java.time.format.DateTimeFormatter` is immutable and replaces the classic bug of sharing a mutable `SimpleDateFormat` between threads.
- `Collections.unmodifiableList`, `unmodifiableMap` and `unmodifiableSet` wrapped around a private copy (`new ArrayList<>(source)`) are the Java 8 tools for defensive copies; the wrapper alone is only a read-only view of a collection someone else may still change.
- `java.util.concurrent.CopyOnWriteArrayList` and `CopyOnWriteArraySet` publish a fresh internal array on each write so iteration never needs a lock.
- Guava's `ImmutableList` and `ImmutableMap` are widely used for shared, read-only collections.
- Event-driven systems such as Kafka-based services commonly model events as immutable value objects, so a message cannot change after it is produced.

## In an LLD interview

- **Cab booking or food delivery pricing**: a `FareTable` or `SurgePolicy` is read on every quote and updated rarely; store it as an immutable snapshot in an `AtomicReference`.
- **Rate limiter or API gateway**: per-client limit rules (`RateLimitConfig`) are reloaded from config; swapping an immutable rule set avoids locking on every request.
- **Parking lot, hotel, splitwise**: value objects such as `Money`, `ParkingTicket` or `DateRange` should be immutable so they can be passed between threads and used as map keys safely.

**What to say:** "Reads of the fare table vastly outnumber writes, so I'll make `FareTable` an immutable final class and hold the current version in an `AtomicReference`. Each quote grabs one snapshot and uses it throughout, so it never mixes old and new values, and reads need no locks. An update builds a new table and swaps it with `updateAndGet`, so two admins updating at once can't lose a change. If the table were huge and updated constantly, I'd reconsider and use a concurrent map or a read-write lock."

**Red flags interviewers notice:**

- A `final` field holding a mutable list, called "immutable".
- An immutable snapshot stored in a plain, reassigned, non-volatile field.
- Replacing a snapshot with `get()` then `set()`, losing concurrent updates.
- Proposing snapshot-copying for something like a seat map with thousands of writes per second.

## Common mistakes

- **Marking fields `final` but storing a mutable `List` or array.** Callers can still modify it. Fix: copy in the constructor and wrap the copy with `Collections.unmodifiableList`.
- **Exposing internal arrays through getters.** Fix: return a copy or an unmodifiable view.
- **Letting `this` escape in the constructor** by starting a thread or registering a listener, which voids the final-field guarantee. Fix: a static factory that registers after construction.
- **Storing the snapshot in a plain non-volatile field** that is reassigned, so readers may never see the new version. Fix: `volatile` or `AtomicReference`.
- **Reading the shared reference several times in one calculation.** Fix: capture one snapshot in a local variable.
- **Check-then-swap with `get()` and `set()`.** Two writers lose an update. Fix: `compareAndSet` or `updateAndGet` with a side-effect-free function.

## Interview questions

**Q: Why are immutable objects thread-safe?**
Because no thread can change them after construction, so there is no lost update or inconsistent intermediate state to observe. Combined with final-field semantics, any thread that gets a reference sees fully constructed values without locks.

**Q: Is a class with all final fields automatically immutable?**
No. A final field holding a mutable list or array only fixes the reference, not the contents. You also need defensive copies, no mutators, and a class that cannot be subclassed.

**Q: How do you update shared state if objects are immutable?**
Create a new instance with the changed values and publish it through a `volatile` field or `AtomicReference`. Use `compareAndSet` or `updateAndGet` when several writers may update concurrently so none is lost.

**Q: What do final fields guarantee in the Java Memory Model?**
If construction does not leak `this`, every thread that sees the object reference sees the values the constructor assigned to final fields, and the state of objects reachable from them as of the end of construction, even without synchronization. Non-final fields could appear as default values under a data race.

**Q: What is the cost of immutability?**
Allocation and copying on every change, plus GC pressure, and CAS retries that repeat the copy under write contention. It is negligible for small value objects and read-mostly data, but can hurt for large, frequently changing structures.

**Q: What is an effectively immutable object?**
One that is mutable in principle but never modified after publication, such as a `HashMap` filled once at startup. It is thread-safe only if safely published, for example via a `final` or `volatile` field or a concurrent collection.

**Q: Which immutable classes from the JDK can you name?**
`String`, the boxed primitives like `Integer`, `BigDecimal`, `BigInteger`, the `java.time` types such as `LocalDate` and `Instant`, and the immutable collections returned by `Collections.emptyList()` and `Collections.singletonList(...)`.

**Q: Follow-up: your config snapshot is immutable but some threads keep using the old config for minutes. Why?**
The reference holding the snapshot is probably a plain field without `volatile`, so the JIT may hoist the read out of a loop or the thread may never see the new value. Or a long-running task captured the snapshot once at startup by design. Make the reference volatile or atomic, and re-read it at a sensible boundary such as each request.

**Q: Follow-up: two admins update different keys of an immutable routing map at the same time. How do you avoid losing one change?**
Use `AtomicReference.updateAndGet(old -> old.with(key, value))`. If the other admin's swap lands first, the CAS fails, and the function reruns on the newer map, so both changes survive. The function must be side-effect free because it can run more than once.

## Practice

A food delivery app routes each city to a warehouse. Design an immutable `RouteTable` with a method `withRoute(city, warehouse)` that returns a new table, and a `RoutingService` holding the current table. Run four admin threads that each add 250 distinct cities concurrently while two reader threads look up routes. Print the final number of routes, whether any update was lost, and whether readers ever saw a table whose stored count disagreed with its map size.

**Hint:** Let the constructor copy the map and validate `count == routes.size()`, and use `updateAndGet` for writers.

<details>
<summary>Show solution</summary>

Each `withRoute` builds a fresh unmodifiable map, so no published table ever changes. Writers race through `updateAndGet`; when a CAS fails, the update function reruns against the newer table, so all 1,000 routes survive. Readers capture one snapshot per check, so the count and the map always agree.

```java
import java.util.*;
import java.util.concurrent.atomic.*;

final class RouteTable {
    private final Map<String, String> routes;
    private final int count;

    RouteTable(Map<String, String> routes, int count) {
        // copy, then wrap: deep enough because keys and values are immutable Strings
        this.routes = Collections.unmodifiableMap(new HashMap<>(routes));
        if (count != this.routes.size()) throw new IllegalArgumentException("count mismatch");
        this.count = count;
    }
    Map<String, String> routes() { return routes; }
    int count() { return count; }

    static RouteTable empty() { return new RouteTable(Collections.<String, String>emptyMap(), 0); }
    RouteTable withRoute(String city, String warehouse) {
        Map<String, String> next = new HashMap<>(routes);
        next.put(city, warehouse);
        return new RouteTable(next, next.size());
    }
}

class RoutingService {
    private final AtomicReference<RouteTable> current = new AtomicReference<>(RouteTable.empty());
    void addRoute(String city, String warehouse) { current.updateAndGet(t -> t.withRoute(city, warehouse)); }
    RouteTable snapshot() { return current.get(); }
}

public class Main {
    // Java 8 helper: create and start a platform thread.
    static Thread startThread(Runnable task) {
        Thread t = new Thread(task);
        t.start();
        return t;
    }

    public static void main(String[] args) throws InterruptedException {
        RoutingService service = new RoutingService();
        AtomicBoolean writersDone = new AtomicBoolean();
        AtomicLong badReads = new AtomicLong();

        List<Thread> admins = new ArrayList<>();
        for (int a = 0; a < 4; a++) {
            int admin = a;
            admins.add(startThread(() -> {
                for (int i = 0; i < 250; i++) service.addRoute("city-" + admin + "-" + i, "wh-" + admin);
            }));
        }
        List<Thread> readers = new ArrayList<>();
        for (int r = 0; r < 2; r++) {
            readers.add(startThread(() -> {
                while (!writersDone.get()) {
                    RouteTable t = service.snapshot();     // one snapshot per check
                    if (t.count() != t.routes().size()) badReads.incrementAndGet();
                }
            }));
        }
        for (Thread t : admins) t.join(10_000);
        writersDone.set(true);
        for (Thread t : readers) t.join(10_000);

        RouteTable last = service.snapshot();
        System.out.println("routes: " + last.count());
        System.out.println("lost updates: " + (1_000 - last.count()));
        System.out.println("inconsistent snapshots seen: " + badReads.get());
        System.out.println("city-3-249 -> " + last.routes().get("city-3-249"));
    }
}
```

```output
routes: 1000
lost updates: 0
inconsistent snapshots seen: 0
city-3-249 -> wh-3
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Immutable | State fixed after constructor |
| Recipe | private final fields, no setters, final class, defensive copies |
| Thread safety | No writes, so no races on the object |
| Final fields | Visible to all threads after proper construction (JLS 17.5) |
| The reference | Still needs volatile or AtomicReference |
| Updates | Build new snapshot, swap with CAS via updateAndGet |
| Readers | Capture one snapshot in a local |
| Cost | Allocation per change; poor for huge, write-heavy state |

## Quiz

```quiz
[
  {"q": "A final class stores a `List<String>` passed by the caller in a final field without copying. Is it safely immutable?", "options": ["Yes, its fields are final", "Yes, because the class cannot be subclassed", "No, the caller can still modify the list", "No, final classes cannot hold lists"], "answer": 2, "why": "A final field fixes the reference, not the list contents, so a defensive copy is needed."},
  {"q": "What should hold the current immutable config snapshot that a writer replaces?", "options": ["A volatile field or AtomicReference", "A plain static field", "A ThreadLocal", "A local variable"], "answer": 0, "why": "The reference itself is shared mutable state and needs visibility and atomic swapping."},
  {"q": "Which JDK class is immutable and safe to share across threads?", "options": ["SimpleDateFormat", "StringBuilder", "ArrayList", "LocalDate"], "answer": 3, "why": "java.time types like LocalDate are immutable value classes."},
  {"q": "Two writers both do `ref.set(ref.get().withRoute(...))` at the same time. What can happen?", "options": ["Nothing bad, AtomicReference makes the pair atomic", "One writer's route is lost", "A ConcurrentModificationException", "Both routes are merged automatically"], "answer": 1, "why": "get then set is a check-then-act; the second set overwrites a table that lacks the first writer's route."},
  {"q": "A FareTable has two volatile int fields updated by two setter calls. A reader reads both. Which problem remains?", "options": ["The reader may see one new and one old value", "The reader may see values that were never written by anyone", "volatile ints can be torn into halves", "None, volatile fixes everything"], "answer": 0, "why": "volatile makes each write visible, but two writes are still two steps, so a reader can land between them."}
]
```
