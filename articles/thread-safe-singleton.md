---
title: Thread-safe Singleton
importance: High
minutes: 18
summary: Compare the five standard ways to build a thread-safe Singleton in Java, why naive lazy init breaks, and which one to pick in an interview.
---

> **In one line:** A thread-safe Singleton guarantees that even when many threads ask for the instance at the same moment, exactly one object is ever created and every thread sees it fully built.

> **Analogy:** A shared office has one coffee machine that someone must switch on each morning. If two early arrivals both see it off and both press the button at the same moment, nothing bad happens; but if "switching on" meant ordering a new machine, the office would end up with two. A thread-safe Singleton is the rule "whoever arrives first holds the door while they set it up; everyone else waits and then uses that one". Where the analogy breaks: threads can also see a machine that *looks* switched on but is still warming up, which is the visibility problem people forget.

A cab-fare service keeps a `RateCardCache` that loads city fare tables from the database the first time anyone asks for them. At 9 a.m. a burst of ride requests arrives on dozens of request threads, all of which call `RateCardCache.getInstance()` within the same millisecond. The naive lazy code checks `instance == null`, sees `true` on several threads, and builds several caches. Some requests use one cache, some use another, and the database gets hit several times for the same data. The fix is a choice among a handful of well-known implementations, each with different costs.

## The idea

**Intent:** keep the Singleton promise (one instance) when the instance is created lazily and many threads can ask for it concurrently. **Problem signals:** the object is expensive to build (loads data, opens connections), it may not be needed on every run, and it is first requested from request-handling threads rather than from a single startup thread. If you can build it at startup on one thread, most of this article's difficulty disappears.

A [Singleton](#singleton) has two jobs: create the instance once, and publish it safely. "Publish safely" means that when another thread reads the reference, it also sees every field the constructor wrote, not a half-initialised object. Lazy creation (waiting until the first call) is where both jobs get hard, because "check if null, then create" is a **check-then-act** race: two threads can both pass the check before either one acts.

There are five standard implementations. This article compares them as design options. The underlying Java Memory Model rules (happens-before, why `volatile` prevents reordering) are covered in [Thread-safe Singleton (Memory Model & Safe Publication)](#thread-safe-singleton-concurrency) and [Memory Visibility](#memory-visibility).

| Variant | Lazy? | Cost per `getInstance()` call | Code size | Main risk |
|---|---|---|---|---|
| Eager static field | When the class is first initialised | None (plain field read) | Tiny | Built even if any other static member touches the class |
| `synchronized` method | Yes | Takes a lock every call | Tiny | Contention under heavy concurrent calls |
| Double-checked locking + `volatile` | Yes | One volatile read after creation | Medium | Easy to get subtly wrong (missing `volatile`) |
| Holder idiom (static nested class) | Yes, on first `getInstance()` | None | Small | Cannot pass constructor arguments at runtime |
| Enum with one constant | When the enum is initialised | None | Tiny | Cannot extend a class; no lazy control |

### Why the JVM does the heavy lifting for three of them

The Java Language Specification guarantees that a class is initialised at most once, under a lock the JVM manages, and that everything written during initialisation is visible to every thread that later uses the class. The eager, holder and enum variants all put the `new` inside a static initialiser, so they inherit that guarantee for free. Only the two variants that create the object inside a regular method need you to handle locking yourself.

### Participants

| Role | What it does |
|---|---|
| Singleton class | Private constructor, owns the instance |
| Instance field | `static`, and `volatile` if it is written outside class initialisation |
| Guard | The class-init lock (eager, holder, enum) or an explicit `synchronized` block |
| Accessor | `getInstance()`, the only way in |

> **Key insight:** There are two separate hazards. *Atomicity*: two threads must not both create. *Visibility*: a thread that did not create must see a fully constructed object. A plain `synchronized` block fixes both; double-checked locking fixes the first with the lock and the second with `volatile`; class initialisation fixes both for you.

### Neighbouring ideas that get confused with it

- **Thread-safe Singleton vs thread-safe instance.** The variants here protect *creation* only. If the singleton has a mutable `HashMap` inside, that map still needs a `ConcurrentHashMap` or locking.
- **Lazy singleton vs lazy per-key cache.** When you need one object per key (one fare card per city), the same atomicity problem appears per key. `ConcurrentHashMap.computeIfAbsent` solves it without any hand-written locking.
- **Lazy singleton vs lazy field.** A lazy *instance* field cannot use the holder idiom (static state only); use double-checked locking or a memoizing supplier.
- **Lazy singleton vs memoizing `Supplier`.** In Java 8 you can wrap the double-checked pattern once in a small `Supplier<T>` decorator (a `volatile` field plus a `synchronized` slow path) and reuse it for every lazy field, instead of repeating the idiom by hand.

## How it works in code

### Before: naive lazy initialisation

The bug is a race, which is normally non-deterministic. To make it reproducible, this demo puts a `CyclicBarrier` (a sync point that waits until N threads arrive) between the check and the creation. That forces the unlucky interleaving every run. Real code has no barrier; the window is just smaller.

```java
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

// Naive lazy singleton. The barrier is a test hook that forces the
// unlucky interleaving every time: both threads pass the null check
// before either one assigns the field.
class RateCardCache {
    static final AtomicInteger created = new AtomicInteger();
    static CyclicBarrier testHook = new CyclicBarrier(2);
    private static RateCardCache instance;

    private RateCardCache() { created.incrementAndGet(); }

    static RateCardCache getInstance() throws Exception {
        if (instance == null) {          // check
            testHook.await();            // both threads are now "inside"
            instance = new RateCardCache(); // act
        }
        return instance;
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        RateCardCache[] seen = new RateCardCache[2];
        Thread t1 = new Thread(() -> seen[0] = get());
        Thread t2 = new Thread(() -> seen[1] = get());
        t1.start(); t2.start();
        t1.join(); t2.join();

        System.out.println("Constructor ran: " + RateCardCache.created.get() + " times");
        System.out.println("Both threads got the same object? " + (seen[0] == seen[1]));
    }

    static RateCardCache get() {
        try { return RateCardCache.getInstance(); }
        catch (Exception e) { throw new RuntimeException(e); }
    }
}
```

```output
Constructor ran: 2 times
Both threads got the same object? false
```

Two threads both saw `null`, both called the constructor, and each walked away with a different object. Without the barrier this happens rarely, which is worse: it passes tests and fails in production under load.

### After: the five correct variants, side by side

Each variant counts how many times its constructor ran. Eight threads call `getInstance()` 10,000 times each and record which object they got. The program also shows the one behavioural difference between eager and holder: touching an unrelated static method.

```java
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

class Eager {
    static final AtomicInteger made = new AtomicInteger();
    private static final Eager INSTANCE = new Eager();
    private Eager() { made.incrementAndGet(); }
    static Eager getInstance() { return INSTANCE; }
    static String version() { return "v1"; }     // touching the class creates INSTANCE
}

class SyncMethod {
    static final AtomicInteger made = new AtomicInteger();
    private static SyncMethod instance;
    private SyncMethod() { made.incrementAndGet(); }
    static synchronized SyncMethod getInstance() {   // lock on every call
        if (instance == null) instance = new SyncMethod();
        return instance;
    }
}

class DoubleChecked {
    static final AtomicInteger made = new AtomicInteger();
    private static volatile DoubleChecked instance;  // volatile is required
    private DoubleChecked() { made.incrementAndGet(); }
    static DoubleChecked getInstance() {
        DoubleChecked local = instance;              // one volatile read on the fast path
        if (local == null) {
            synchronized (DoubleChecked.class) {
                local = instance;
                if (local == null) instance = local = new DoubleChecked();
            }
        }
        return local;
    }
}

class Holder {
    static final AtomicInteger made = new AtomicInteger();
    private Holder() { made.incrementAndGet(); }
    private static class Lazy { static final Holder INSTANCE = new Holder(); }
    static Holder getInstance() { return Lazy.INSTANCE; }
    static String version() { return "v1"; }     // does NOT create the instance
}

class EnumCount { static final AtomicInteger made = new AtomicInteger(); }

enum EnumSingleton {
    INSTANCE;
    EnumSingleton() { EnumCount.made.incrementAndGet(); }
}

public class Main {
    static void hammer(String name, Supplier<Object> getter, AtomicInteger made) throws Exception {
        Set<Object> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        List<Thread> threads = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            Thread t = new Thread(() -> {
                for (int j = 0; j < 10_000; j++) {
                    Object o = getter.get();
                    synchronized (seen) { seen.add(o); }
                }
            });
            threads.add(t);
            t.start();
        }
        for (Thread t : threads) t.join();
        System.out.printf("%-14s constructor runs=%d distinct objects=%d%n", name, made.get(), seen.size());
    }

    public static void main(String[] args) throws Exception {
        System.out.println("Eager.version()  -> " + Eager.version() + ", instances so far: " + Eager.made.get());
        System.out.println("Holder.version() -> " + Holder.version() + ", instances so far: " + Holder.made.get());

        hammer("Eager", Eager::getInstance, Eager.made);
        hammer("SyncMethod", SyncMethod::getInstance, SyncMethod.made);
        hammer("DoubleChecked", DoubleChecked::getInstance, DoubleChecked.made);
        hammer("Holder", Holder::getInstance, Holder.made);
        hammer("Enum", () -> EnumSingleton.INSTANCE, EnumCount.made);
    }
}
```

```output
Eager.version()  -> v1, instances so far: 1
Holder.version() -> v1, instances so far: 0
Eager          constructor runs=1 distinct objects=1
SyncMethod     constructor runs=1 distinct objects=1
DoubleChecked  constructor runs=1 distinct objects=1
Holder         constructor runs=1 distinct objects=1
Enum           constructor runs=1 distinct objects=1
```

What to notice:

- **All five produce one instance** under contention. They differ in cost and laziness, not correctness.
- **`Eager.version()` created the instance** even though nobody asked for it, because calling any static method initialises the class. `Holder.version()` did not, because the instance lives in the nested `Lazy` class, which is only initialised when `getInstance()` first reads `Lazy.INSTANCE`.
- **`SyncMethod` is correct but takes a lock on every call**, forever, even though the lock is only needed once. On modern JVMs an uncontended lock is cheap, so this is often acceptable; it hurts under heavy multi-threaded access.
- **`DoubleChecked` copies the field into a local variable.** That is a small optimisation: after creation the fast path performs exactly one volatile read instead of two.

### Why double-checked locking needs `volatile`

```java
private static DoubleChecked instance;          // BROKEN without volatile

static DoubleChecked getInstance() {
    if (instance == null) {                      // read outside the lock
        synchronized (DoubleChecked.class) {
            if (instance == null) instance = new DoubleChecked();
        }
    }
    return instance;
}
```

`new` is several steps: allocate memory, run the constructor, assign the reference. Without `volatile`, the compiler or CPU may let another thread observe the reference assignment before the constructor's writes. That thread skips the lock (the reference is non-null) and uses an object whose fields still hold default values. Declaring the field `volatile` forbids that reordering for the reader. Before Java 5, even `volatile` did not fix this; since Java 5's revised memory model it does.

> **Interview tip:** If asked to "write a thread-safe Singleton", write the holder idiom first (five lines, obviously correct), then offer DCL with `volatile` and explain why `volatile` is needed. Leading with DCL invites a long probe of the memory model; leading with the holder shows judgement.

> **Watch out:** Copying a DCL snippet that declares the field without `volatile` is the most common bug in this topic. It passes every test you can write on a laptop and fails rarely on real hardware.

## Diagram

```mermaid
sequenceDiagram
    participant T1 as Thread 1
    participant T2 as Thread 2
    participant S as getInstance
    T1->>S: instance == null?
    T2->>S: instance == null?
    S-->>T1: yes
    S-->>T2: yes
    T1->>S: new RateCardCache()
    T2->>S: new RateCardCache()
    Note over T1,T2: Two instances exist. Locking, class init, or an enum closes this window.
```

The sequence shows the check-then-act race in naive lazy initialisation: both threads pass the null check before either assigns the field.

## When to use it and when not to

| Situation | Recommended variant |
|---|---|
| Cheap object, always used | Eager static final field |
| Expensive object, maybe never used | Holder idiom |
| Need serialization and reflection safety | Single-constant enum |
| Lazy, and needs runtime config or is a per-object field | Double-checked locking with `volatile` |
| Rarely called, simplicity matters most | `synchronized` method |
| A DI container already manages lifecycle | None of these; use the container's singleton scope |

Trade-offs: laziness only pays off when construction is expensive and might never be needed. Every lazy variant adds a small amount of reasoning burden. If initialisation can fail (database down), eager and holder variants surface the failure as an `ExceptionInInitializerError` and the class becomes unusable for the life of the class loader; a DCL or synchronized variant can retry on the next call.

## Real-world usage

- **`java.lang.Runtime`** uses the eager form: a private static `Runtime` field created during class initialisation, returned by `Runtime.getRuntime()`.
- **Guava `Suppliers.memoize(Supplier)`** wraps a supplier so the value is computed once and then cached, using a double-checked pattern internally; it is the library answer for lazy fields.
- **`ConcurrentHashMap.computeIfAbsent`** runs the mapping function at most once per key while other threads asking for the same key wait, which makes it the standard tool for lazy per-key singletons (a Multiton).
- **`java.util.logging.LogManager`** creates its single global instance in a static initialiser and returns it from `LogManager.getLogManager()`, relying on the JVM's class-initialisation lock for thread safety, the same guarantee the holder idiom uses.
- **`java.util.concurrent.atomic.AtomicReference.compareAndSet`** gives a lock-free "first writer wins" publish: several threads may build a candidate, but only one is installed and everyone returns that one; acceptable when construction is cheap and side-effect free.

## In an LLD interview

- **Logger or notification service.** The interviewer adds "the logger is used from many request threads"; you show the holder idiom and point out that the log buffer inside also needs a thread-safe queue.
- **Rate limiter.** A global `RateLimiterRegistry` holds one token bucket per user. Creation of the bucket is a per-key lazy singleton, which `computeIfAbsent` handles; the bucket's own counters need atomics.
- **Cab booking / food delivery.** Pricing tables or a city-config cache loaded on first request: exactly the expensive, maybe-unused object where laziness is worth it.

**What to say:** "I'd create this at startup if I can, because then there is no race at all. If it has to be lazy, I'll use the holder idiom: the JVM initialises the nested class once, under its own lock, and publishes it safely to every thread. If it needs runtime arguments I'd use double-checked locking with a `volatile` field. And this only protects creation; the methods on the instance have their own thread-safety story."

**Red flags interviewers notice:**

- DCL without `volatile`, or not knowing why it is needed.
- Using `synchronized` on `getInstance()` and claiming it is "slow" without being able to say why or when it matters.
- Believing a thread-safe Singleton makes all of its methods thread-safe.
- Building a hand-rolled lock-per-key map when `computeIfAbsent` already does it.

## Common mistakes

- **Double-checked locking without `volatile`.** It compiles and usually works, which is why it survives code review. It can still hand out a partly constructed object.
- **Locking on the wrong monitor.** `synchronized (this)` inside a static method does not compile; `synchronized (new Object())` locks nothing shared. Use `ClassName.class` or a `private static final Object LOCK`.
- **Assuming the eager form is "never lazy" or "always lazy".** It is created when the class is initialised, which happens on first use of any static member, not at JVM start.
- **Thinking a thread-safe Singleton makes its methods thread-safe.** Only construction is protected. Mutable fields of the instance still need their own guarding.
- **Throwing in a static initialiser.** In the holder or eager form, a constructor exception leaves the class in an erroneous state; later calls get `NoClassDefFoundError` rather than a retry.
- **Using DCL where the holder idiom would do.** More code, more ways to break it, no benefit for a static singleton.
- **Doing slow work inside `computeIfAbsent` that touches the same map.** The mapping function must not modify the map; on Java 8 a recursive update can hang forever (later versions throw `IllegalStateException`), and a slow function blocks other updates to the same part of the map. Keep the function self-contained.

## Interview questions

**Q: Why is the holder idiom both lazy and thread-safe without any locks in your code?**
The nested class is not initialised until `getInstance()` first references it, which gives laziness. Class initialisation is performed once by the JVM under its own lock, and its writes are visible to all threads afterwards. So the JVM provides the locking and safe publication.

**Q: What exactly goes wrong in double-checked locking without `volatile`?**
The write of the reference can become visible to another thread before the constructor's field writes. That thread sees a non-null reference on the unsynchronized first check and returns an object with default field values. `volatile` creates the ordering that prevents this.

**Q: Is `synchronized getInstance()` slow?**
It acquires a monitor on every call. Uncontended locking is cheap on modern JVMs, but under many threads calling constantly it creates contention for no benefit after the first call. It is a correct, simple choice for rarely called code.

**Q: When would you still pick double-checked locking?**
When the lazily created value is an instance field rather than a static one, such as a lazily computed cache inside each object, or when creation needs parameters only known at runtime. The holder idiom only works for static, argument-free initialisation.

**Q: How does an enum Singleton handle serialization?**
Java serializes enum constants by name and deserializes them by looking up the existing constant, so no new object is created. Class-based singletons need a `readResolve()` method to get the same behaviour.

**Q: Your eager Singleton's constructor reads a config file that is missing. What happens?**
The static initialiser throws, the JVM wraps it in `ExceptionInInitializerError`, and the class is marked as failed. Every later attempt to use the class fails with `NoClassDefFoundError`. A lazily locked variant can instead throw on that call and retry on the next.

**Q: Follow-up: can reflection break your holder-idiom Singleton, and how do you stop it?**
Yes. `setAccessible(true)` on the private constructor lets code create a second instance. You can throw from the constructor if `Lazy.INSTANCE` already exists, though that check has its own ordering subtleties; the enum form is the clean answer because the JVM refuses to reflectively instantiate enums.

**Q: Follow-up: the interviewer asks for one lazily created rate-card cache per city instead of one overall. What changes?**
It becomes a Multiton: a map from city to instance, with the same check-then-act race per key. Use `ConcurrentHashMap.computeIfAbsent(city, loader)`, which runs the loader at most once per key and makes other threads for that key wait. Do not wrap a `HashMap` in your own double-checked logic.

**Q: Do you need `volatile` on the instance field of the eager or holder variant?**
No. The field is written during class initialisation, and the JVM guarantees that every thread that uses the class afterwards sees writes made during its initialisation. `volatile` is only needed when the field is written by ordinary code outside class initialisation, as in DCL.

## Practice

A cab-booking service needs one `FareCard` per city, loaded from the database the first time that city is requested. At peak, 300 requests across Pune, Delhi and Chennai arrive at the same instant on 12 threads. Design a `FareCardRegistry` that loads each city exactly once and hands every request for a city the same `FareCard` object. Show from `main` the number of database loads and the number of distinct objects per city.

**Hint:** This is a lazy singleton per key; reach for the JDK's atomic per-key operation rather than writing locks.

<details>
<summary>Show solution</summary>

`computeIfAbsent` on a `ConcurrentHashMap` is atomic per key: the loader runs at most once for each city, and other threads asking for the same city wait for that result. A `CountDownLatch` releases all 300 tasks together to maximise contention, and the identity-based sets prove each city got exactly one object.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

final class FareCard {
    private final String city;
    private final int baseFare;
    FareCard(String city, int baseFare) { this.city = city; this.baseFare = baseFare; }
    int quote(int km) { return baseFare + km * 12; }
    String city() { return city; }
}

// One FareCard per city, created at most once even under concurrent first access.
final class FareCardRegistry {
    private final ConcurrentHashMap<String, FareCard> cards = new ConcurrentHashMap<>();
    private final AtomicInteger loads = new AtomicInteger();

    FareCard forCity(String city) {
        return cards.computeIfAbsent(city, this::loadFromDatabase);   // atomic per key
    }

    private FareCard loadFromDatabase(String city) {
        loads.incrementAndGet();                                      // the expensive part
        int base;
        switch (city) {
            case "Pune":  base = 40; break;
            case "Delhi": base = 50; break;
            default:      base = 45;
        }
        return new FareCard(city, base);
    }

    int loads() { return loads.get(); }
}

public class Main {
    public static void main(String[] args) throws Exception {
        FareCardRegistry registry = new FareCardRegistry();
        List<String> cities = Arrays.asList("Pune", "Delhi", "Chennai");
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(12);
        List<Future<FareCard>> futures = new ArrayList<>();

        for (int i = 0; i < 300; i++) {
            String city = cities.get(i % 3);
            futures.add(pool.submit(() -> { start.await(); return registry.forCity(city); }));
        }
        start.countDown();                                   // release all requests together

        Map<String, Set<FareCard>> seen = new TreeMap<>();
        for (Future<FareCard> f : futures) {
            FareCard card = f.get();
            seen.computeIfAbsent(card.city(), c -> Collections.newSetFromMap(new IdentityHashMap<>())).add(card);
        }
        pool.shutdown();

        System.out.println("Database loads: " + registry.loads());
        seen.forEach((city, set) -> System.out.println(city + ": distinct cards=" + set.size()
                + ", 10 km quote=" + set.iterator().next().quote(10)));
    }
}
```

```output
Database loads: 3
Chennai: distinct cards=1, 10 km quote=165
Delhi: distinct cards=1, 10 km quote=170
Pune: distinct cards=1, 10 km quote=160
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Core race | Check-then-act on `instance == null` |
| JVM-guarded forms | Eager, holder, enum: class init is once-only and safely published |
| DCL rule | Field must be `volatile`; check, lock, check again |
| Holder benefit | Lazy and lock-free; static nested class initialises on first access |
| Enum benefit | Reflection- and serialization-safe |
| Cost of synchronized method | Lock on every call, even after creation |
| What is NOT covered | Thread safety of the instance's own methods |
| Per-key lazy singletons | `ConcurrentHashMap.computeIfAbsent` |

## Quiz

```quiz
[
  {"q": "In the holder idiom, what triggers creation of the instance?", "options": ["Loading the outer class", "The first read of the nested class's static field inside getInstance()", "JVM startup", "The first call to any static method of the outer class"], "answer": 1, "why": "The nested class is initialised only when its static field is first referenced."},
  {"q": "Which variant takes a lock on every call even after the instance exists?", "options": ["Synchronized method", "Double-checked locking with volatile", "Holder idiom", "Enum singleton"], "answer": 0, "why": "A synchronized static method acquires the class monitor on each invocation."},
  {"q": "What does volatile prevent in double-checked locking?", "options": ["Two threads entering the synchronized block", "The class being loaded twice", "Garbage collection of the instance", "Another thread seeing the reference before the constructor's writes"], "answer": 3, "why": "Volatile ordering stops a reader from observing a published but not fully constructed object."},
  {"q": "A team writes double-checked locking but forgets volatile. Tests pass on every laptop. What is the correct assessment?", "options": ["It is fine because the synchronized block makes it safe", "It is fine on Java 5 and later", "It can still publish a partially constructed object, so it is broken", "It will create two instances on every run"], "answer": 2, "why": "The unsynchronized first read can see the reference before the constructor's writes; the failure is rare, not impossible."},
  {"q": "You need one lazily loaded config object per tenant ID, shared across threads. What is the simplest correct tool?", "options": ["A holder class per tenant", "ConcurrentHashMap.computeIfAbsent", "An enum with one constant per tenant", "A synchronized HashMap with a null check outside the lock"], "answer": 1, "why": "computeIfAbsent runs the loader at most once per key and makes concurrent callers for that key wait."}
]
```
