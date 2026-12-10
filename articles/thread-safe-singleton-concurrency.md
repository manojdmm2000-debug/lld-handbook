---
title: Thread-safe Singleton (Memory Model & Safe Publication)
importance: High
minutes: 17
summary: Why naive lazy singletons race, what the Java Memory Model says about publication, why double-checked locking needs volatile, and why the holder idiom is safe.
---

> **In one line:** A thread-safe singleton guarantees exactly one instance is created and that every thread sees it fully constructed, which requires both atomic creation and safe publication under the Java Memory Model.

> **Analogy:** A new shop hangs its "Open" sign while staff are still stocking the shelves. A customer who trusts the sign walks in and finds empty racks: the shop exists, but it is not ready. Safe publication is the rule that the sign goes up only after the shelves are full, and that every passer-by sees the sign and the stocked shelves together. Where the analogy breaks: in a shop you can see the empty shelves; in the JVM the half-built object looks perfectly normal, with fields quietly holding `null` or `0`.

An e-commerce checkout service uses one `PaymentGatewayClient` that holds a TLS connection pool and merchant credentials. It is expensive to create, so the team made it lazily initialised. On launch day, eight checkout threads hit `getInstance()` within a millisecond of each other, and the logs show the client being constructed several times, each opening its own connection pool. Worse, on a different JVM a thread occasionally got a client whose config field was still `null`. The first problem is a race on creation; the second is a publication problem. This article looks at both from the concurrency side; for a side-by-side comparison of singleton implementations, see [Thread-safe Singleton (creational pattern)](#thread-safe-singleton) and [Singleton](#singleton).

## The idea

### Two separate requirements

1. **Exactly one creation** (atomicity). The "is it null? then create" logic is a check-then-act race unless it runs under mutual exclusion or an equivalent JVM guarantee.
2. **Safe publication** (visibility and ordering). When thread A creates the object and assigns it to a shared field, thread B reading that field must see the object's fields as the constructor set them, not default values.

Requirement 2 surprises people. Inside `instance = new Client()`, the JVM allocates memory, runs the constructor, and stores the reference. The Java Memory Model (JMM) allows the compiler and CPU to make the reference store visible to other threads *before* some constructor writes, as long as the creating thread itself cannot tell the difference. Without a **happens-before** relationship between the writer and the reader, another thread may see a non-null reference to an object that still looks partly unconstructed. See [Memory Visibility](#memory-visibility) for the full rules.

> **Key insight:** "Only one thread creates it" and "every thread sees it correctly" are different guarantees. A lock around creation gives the first; the second needs the *reader* to be on the other end of a happens-before edge too. Most broken singletons fix the writer and forget the reader.

### Ways to publish safely

| Mechanism | Why it is safe |
|---|---|
| Static initialiser (`static final INSTANCE = new X()`) | Class initialisation runs under a JVM-held lock; its completion happens-before any other thread uses the class (JLS 12.4.2) |
| `volatile` field | A volatile write happens-before every subsequent read of that field |
| `synchronized` getter | Unlock happens-before the next lock of the same monitor |
| `final` fields of a properly constructed object | Guaranteed visible after construction (JLS 17.5), but only the final fields and what they reach |
| Concurrent collections, `AtomicReference` | Documented to publish safely |

### Double-checked locking (DCL)

DCL avoids locking on every call: check without the lock, lock only if null, check again inside. Under the original Java memory model it was broken in every form. Since Java 5, where JSR-133 revised the memory model and strengthened `volatile`, it is correct **only if the field is `volatile`**. Without `volatile`, the unsynchronized first read has no happens-before edge with the write, so a thread can see the reference before the constructor's writes. The read inside `synchronized` is fine; it is the fast-path read outside the lock that is dangerous.

> **Watch out:** Broken DCL usually passes every test on x86 laptops, because x86 hardware rarely reorders stores in a way that exposes it. The JIT compiler, however, is allowed to reorder, and ARM processors (including Apple Silicon and AWS Graviton) have a weaker memory model. "It works on my machine" proves nothing here.

### The holder idiom

The *initialization-on-demand holder* puts the instance in a static field of a nested class. The JVM initialises a class lazily, the first time it is actively used, and JLS 12.4.2 requires initialisation to happen under a per-class lock so exactly one thread runs it and all others wait and then see the result. You get laziness, atomic creation and safe publication with no explicit locks and no volatile read on the fast path. The trade-off: if the constructor throws, the class is marked erroneous, and every later access throws `NoClassDefFoundError` for the life of the class loader. There is no retry.

### Enum and container singletons

An `enum` singleton gets the same class-initialisation guarantee and the JVM also prevents reflection and serialization from creating extra instances. In application code, though, most "singletons" are **wiring-scoped**: a composition root in `main` (or a dependency-injection container) creates one instance at startup and passes the same object to every class that needs it, so no `getInstance()` is required at all. In all cases, a safe *creation* says nothing about the instance's mutable *state*, which still needs its own [thread safety](#thread-safety).

### Java 8 pitfalls worth knowing

- **Class-initialisation deadlock.** If class `A`'s static initialiser touches class `B` and `B`'s touches `A`, two threads initialising them at the same time can each hold one class-init lock and wait for the other. Keep static initialisers small and free of cross-class cycles.
- **Recursive `computeIfAbsent`.** In Java 8, a mapping function that modifies the same `ConcurrentHashMap` (for example, computing another key) can spin forever; later JDKs detect this and throw `IllegalStateException`. Keep per-key factories independent of the map they populate.

## How it works in code

### Before: naive lazy initialisation

The constructor is slow, as real clients are, and a barrier releases eight threads together. All eight pass the null check before any of them assigns.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

// BEFORE: naive lazy initialisation. "check" and "create" are two separate steps.
class PaymentGatewayClient {
    static final AtomicInteger constructed = new AtomicInteger();
    private static PaymentGatewayClient instance;          // not volatile, no lock

    private PaymentGatewayClient() {
        constructed.incrementAndGet();
        try { Thread.sleep(50); } catch (InterruptedException e) { }  // slow setup: TLS, config...
    }

    static PaymentGatewayClient getInstance() {
        if (instance == null) {                 // many threads can pass this check...
            instance = new PaymentGatewayClient(); // ...before any of them assigns
        }
        return instance;
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        int callers = 8;
        CyclicBarrier startTogether = new CyclicBarrier(callers);
        Set<PaymentGatewayClient> seen = ConcurrentHashMap.newKeySet();
        List<Thread> threads = new ArrayList<>();
        for (int i = 0; i < callers; i++) {
            threads.add(new Thread(() -> {
                try { startTogether.await(2, TimeUnit.SECONDS); } catch (Exception e) { }
                seen.add(PaymentGatewayClient.getInstance());
            }));
        }
        for (Thread t : threads) t.start();
        for (Thread t : threads) t.join();

        System.out.println("more than one instance created: "
                + (PaymentGatewayClient.constructed.get() > 1));
        System.out.println("callers got different objects: " + (seen.size() > 1));
    }
}
```

```output
more than one instance created: true
callers got different objects: true
```

This program reliably prints `true` because the 50 ms constructor leaves a wide window; in production the window is smaller, so the bug shows up rarely, which makes it worse. Even if only one instance were created, the non-volatile field would still lack safe publication.

### After: DCL with volatile, and the holder idiom

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

// AFTER (1): double-checked locking. volatile is what makes it correct.
class AuditLogger {
    static final AtomicInteger constructed = new AtomicInteger();
    private static volatile AuditLogger instance;

    private AuditLogger() {
        constructed.incrementAndGet();
        try { Thread.sleep(50); } catch (InterruptedException e) { }
    }

    static AuditLogger getInstance() {
        AuditLogger local = instance;            // one volatile read on the fast path
        if (local == null) {
            synchronized (AuditLogger.class) {
                local = instance;                // re-check: someone may have won the race
                if (local == null) {
                    local = new AuditLogger();
                    instance = local;            // volatile write = safe publication
                }
            }
        }
        return local;
    }
}

// AFTER (2): initialization-on-demand holder. The JVM's class-init lock does the work.
class FeatureFlags {
    static final AtomicInteger constructed = new AtomicInteger();
    private FeatureFlags() {
        constructed.incrementAndGet();
        try { Thread.sleep(50); } catch (InterruptedException e) { }
    }
    private static class Holder {                // not initialised until getInstance() runs
        static final FeatureFlags INSTANCE = new FeatureFlags();
    }
    static FeatureFlags getInstance() { return Holder.INSTANCE; }
}

public class Main {
    static int distinctResults(Callable<Object> getter) throws Exception {
        int callers = 8;
        CyclicBarrier startTogether = new CyclicBarrier(callers);
        Set<Object> seen = ConcurrentHashMap.newKeySet();
        List<Thread> threads = new ArrayList<>();
        for (int i = 0; i < callers; i++) {
            threads.add(new Thread(() -> {
                try { startTogether.await(2, TimeUnit.SECONDS); seen.add(getter.call()); } catch (Exception e) { }
            }));
        }
        for (Thread t : threads) t.start();
        for (Thread t : threads) t.join();
        return seen.size();
    }

    public static void main(String[] args) throws Exception {
        System.out.println("DCL distinct objects seen: " + distinctResults(AuditLogger::getInstance));
        System.out.println("DCL constructor calls: " + AuditLogger.constructed.get());
        System.out.println("FeatureFlags built before first use: " + FeatureFlags.constructed.get());
        System.out.println("Holder distinct objects seen: " + distinctResults(FeatureFlags::getInstance));
        System.out.println("Holder constructor calls: " + FeatureFlags.constructed.get());
    }
}
```

```output
DCL distinct objects seen: 1
DCL constructor calls: 1
FeatureFlags built before first use: 0
Holder distinct objects seen: 1
Holder constructor calls: 1
```

Both versions create one instance under the same eight-way race. The third line shows the holder idiom's laziness: touching the outer `FeatureFlags` class to read its counter did not initialise `Holder`, so the instance was not built until `getInstance()` was first called.

> **Interview tip:** If you write DCL on a whiteboard, say the three load-bearing parts out loud: the `volatile` field, the second null check inside the lock, and that the lock is on a shared object such as the class. Then mention that the holder idiom gives the same result with less code, and you will have covered what most interviewers probe.

The local variable in DCL is a small optimisation: it reads the volatile field once on the fast path instead of twice. An `enum` singleton is even shorter:

```java
enum IdGenerator {
    INSTANCE;
    private final AtomicLong next = new AtomicLong();
    long nextId() { return next.incrementAndGet(); }
}
```

`IdGenerator` uses an `AtomicLong` because many threads will call `nextId()` concurrently; see [Atomic Operations and CAS](#atomic-operations-and-cas).

## Diagram

```mermaid
classDiagram
    class AuditLogger {
        -volatile AuditLogger instance$
        ~constructed AtomicInteger$
        -AuditLogger()
        ~getInstance() AuditLogger$
    }
    class FeatureFlags {
        ~constructed AtomicInteger$
        -FeatureFlags()
        ~getInstance() FeatureFlags$
    }
    class Holder {
        ~INSTANCE FeatureFlags$
    }
    class Main {
        ~distinctResults(Callable getter) int$
        +main(String[] args)$
    }
    FeatureFlags *-- Holder : private static nested
    Holder --> FeatureFlags : INSTANCE built on first access
    Main --> AuditLogger : 8 threads call getInstance()
    Main --> FeatureFlags : 8 threads call getInstance()
```

`AuditLogger` relies on a volatile field plus a lock inside `getInstance()`, while `FeatureFlags` delegates the same guarantee to the JVM's initialisation of its nested `Holder` class.

## When to use it and when not to

| Approach | Use when | Watch out for |
|---|---|---|
| Eager `static final` | Construction is cheap or always needed | Created at class initialisation even if unused |
| Holder idiom | You want lazy creation with no locking cost | Constructor exceptions cause `ExceptionInInitializerError`, then `NoClassDefFoundError` on later calls |
| `enum` | Simple self-contained singletons | Cannot extend a class; lazy only as far as enum class initialisation |
| DCL with `volatile` | Creation needs runtime parameters or must be retried after failure | Easy to get subtly wrong in reviews |
| `synchronized` getter | Low call rate, simplest code | Every call takes the lock |
| One instance created in the composition root (or a DI container) | Application code | Wiring handles creation; you still make the object's state thread-safe |

Trade-off in one line: eager and holder are the simplest correct options; DCL earns its complexity only when creation needs arguments or a retry path.

## Real-world usage

- `java.lang.Runtime.getRuntime()` returns a single eagerly created instance held in a `private static final` field.
- Guava's `Suppliers.memoize(...)` implements lazy, thread-safe, compute-once values using double-checked locking on a volatile field.
- `java.util.concurrent.ConcurrentHashMap.computeIfAbsent` gives "one instance per key" semantics: the mapping function is applied at most once per absent key.
- `java.util.logging.LogManager.getLogManager()` returns one global `LogManager` created during the class's static initialisation, the eager-singleton pattern inside the JDK.
- `Collections.emptyList()` returns the single shared immutable `Collections.EMPTY_LIST` instance, an eagerly created `static final` singleton that is safe because it has no mutable state.

## In an LLD interview

- **Parking lot**: `ParkingLot.getInstance()` is the classic ask. Expect "what if two gates call it at once?" followed by "now make `park()` thread-safe too".
- **Logger**: a `Logger` singleton is created once, but its `log()` method is called by every thread, so the interviewer will check that the writer is synchronized or queue-based.
- **Rate limiter or ID generator**: a `RateLimiterRegistry` or `IdGenerator` must create one limiter per client exactly once; `computeIfAbsent` is the per-key version of a thread-safe singleton.

**What to say:** "There are two problems: creating exactly one instance, and making sure every thread sees it fully constructed. I'd use the holder idiom, because the JVM's class-initialisation lock gives me both with no locking on the fast path. If creation needed runtime config, I'd use double-checked locking with a volatile field. And the singleton's own mutable state, like the spot map, still needs its own synchronization, since safe creation doesn't cover it."

**Red flags interviewers notice:**

- DCL without `volatile`, or claiming `volatile` is "just for performance".
- `synchronized` around creation with an unsynchronized, non-volatile read outside it.
- Treating a thread-safe `getInstance()` as making the whole class thread-safe.
- Heavy I/O in a static initialiser with no thought about failure.

## Common mistakes

- **Writing DCL without `volatile`.** It may pass every test and still be incorrect under the JMM. Fix: declare the field `volatile`, or use the holder idiom.
- **Synchronizing creation but reading outside the lock** without `volatile`: the same bug in a different shape. Fix: the reader must also use a happens-before mechanism.
- **Assuming the singleton's methods are thread-safe** because creation is. Fix: protect its mutable fields with locks or atomics.
- **Letting `this` escape from the constructor**, for example by registering with a static registry, which publishes a partly built object regardless of how the field is declared. Fix: register after construction.
- **Heavy or failure-prone work in a holder's static initialiser.** A failure permanently breaks the class. Fix: keep it simple, or use DCL with retry.
- **Forgetting class loaders.** Each class loader gets its own "singleton" in containers with several loaders. Fix: know your deployment, or scope it via DI.

## Interview questions

**Q: Why does naive lazy initialisation create multiple instances?**
`if (instance == null) instance = new X();` is check-then-act. Several threads can see `null` before any assignment completes, and each constructs its own object. It needs mutual exclusion or a class-initialisation guarantee.

**Q: Why does double-checked locking need `volatile`?**
The first null check happens outside the lock, so without `volatile` there is no happens-before between the writer's constructor and the reader's use. The JMM permits the reference to become visible before the object's fields, letting a reader use a half-constructed object. A volatile write and read establish the needed ordering.

**Q: Why is the holder idiom thread-safe without any locks in your code?**
Class initialisation is performed by the JVM under a per-class initialisation lock, runs once, and its completion happens-before any other thread uses the class. The nested holder class is only initialised on first access, which gives laziness.

**Q: What is safe publication?**
Making an object reference available to other threads in a way that guarantees they see its fully constructed state. Common ways: a static initialiser, a volatile or atomic field, a lock shared by writer and reader, or a thread-safe collection.

**Q: Is an enum singleton lazy?**
It is created when the enum class is initialised, typically on first access to `INSTANCE` or another static member. That is lazy enough for most designs, but any static access to the enum triggers it.

**Q: Was double-checked locking always broken?**
Under the original Java memory model it could not be fixed even with `volatile`, because volatile did not order the surrounding non-volatile writes. JSR-133 in Java 5 strengthened volatile semantics, making DCL with a volatile field correct.

**Q: Would making the singleton's fields `final` remove the need for `volatile` in DCL?**
Final-field semantics guarantee that any thread seeing the reference sees the final fields correctly, so the half-constructed-object risk goes away for those fields. But it is fragile: any non-final field loses the guarantee, and readers might still see `null` and take the lock. Using `volatile` or the holder idiom is clearer.

**Q: Follow-up: the holder's constructor throws on the first call because the config server is down. What happens on the second call?**
The first call throws `ExceptionInInitializerError`, and the `Holder` class is marked as failed. Every later call throws `NoClassDefFoundError`; the JVM never retries. If creation can fail transiently, use DCL with a volatile field so a later call can try again.

**Q: Follow-up: you need one `RateLimiter` per API key, created lazily and exactly once. Do you need DCL per key?**
No. `ConcurrentHashMap.computeIfAbsent(key, k -> new RateLimiter(...))` applies the function at most once per absent key and publishes the result safely. Keep the function short and never modify the same map from inside it, because other updates on that bin wait while it runs.

## Practice

A cab booking app needs exactly one `CityRateCard` per city, loaded lazily because loading hits the database. Build a `RateCardRegistry` whose `forCity(city)` creates the card at most once per city, even when 16 threads ask for four different cities at the same moment. Print how many cards were constructed, and whether every thread asking for the same city got the same object.

**Hint:** `ConcurrentHashMap.computeIfAbsent` is a thread-safe "singleton per key".

<details>
<summary>Show solution</summary>

`computeIfAbsent` runs the loader atomically for each absent key, so concurrent callers for the same city wait and then receive the one instance. The barrier releases all 16 threads together with a timeout, and the slow constructor widens the race window, yet the counts stay exact.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

class CityRateCard {
    static final AtomicInteger constructed = new AtomicInteger();
    final String city;
    CityRateCard(String city) {
        this.city = city;
        constructed.incrementAndGet();
        try { Thread.sleep(30); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }
}

class RateCardRegistry {
    private final ConcurrentHashMap<String, CityRateCard> cards = new ConcurrentHashMap<>();
    CityRateCard forCity(String city) { return cards.computeIfAbsent(city, CityRateCard::new); }
}

public class Main {
    // Java 8 helper: create and start a platform thread.
    static Thread startThread(Runnable task) {
        Thread t = new Thread(task);
        t.start();
        return t;
    }

    public static void main(String[] args) throws Exception {
        RateCardRegistry registry = new RateCardRegistry();
        List<String> cities = Arrays.asList("Pune", "Delhi", "Chennai", "Kolkata");
        CyclicBarrier startTogether = new CyclicBarrier(16);
        Map<String, Set<CityRateCard>> seenPerCity = new ConcurrentHashMap<>();
        List<Thread> callers = new ArrayList<>();
        for (int i = 0; i < 16; i++) {
            String city = cities.get(i % 4);
            callers.add(startThread(() -> {
                try { startTogether.await(2, TimeUnit.SECONDS); } catch (Exception e) { return; }
                seenPerCity.computeIfAbsent(city, c -> ConcurrentHashMap.newKeySet())
                           .add(registry.forCity(city));
            }));
        }
        for (Thread t : callers) t.join(5_000);

        System.out.println("rate cards constructed: " + CityRateCard.constructed.get());
        for (String city : cities) {
            System.out.println(city + " -> distinct objects seen: " + seenPerCity.get(city).size());
        }
    }
}
```

```output
rate cards constructed: 4
Pune -> distinct objects seen: 1
Delhi -> distinct objects seen: 1
Chennai -> distinct objects seen: 1
Kolkata -> distinct objects seen: 1
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Two needs | One creation (atomic) plus safe publication (visible) |
| Naive lazy | Check-then-act race, multiple instances |
| DCL | Correct only with `volatile`, since Java 5 (JSR-133) |
| Holder idiom | JVM class-init lock, lazy, no explicit locks, no retry on failure |
| Enum | Safe, also blocks reflection and serialization copies |
| Per key | `computeIfAbsent` gives one instance per key |
| Happens-before | Needed between writer and every reader |
| Singleton state | Still needs its own thread safety |

## Quiz

```quiz
[
  {"q": "In double-checked locking, what goes wrong if the field is not volatile?", "options": ["Two instances are always created", "A thread may see a non-null reference to a partly constructed object", "The lock is never released", "The class fails to load"], "answer": 1, "why": "Without a happens-before edge on the unlocked read, the reference can become visible before the constructor's writes."},
  {"q": "What guarantees thread safety in the initialization-on-demand holder idiom?", "options": ["A volatile field", "A synchronized getter", "The JVM's class initialisation lock and happens-before rules", "An AtomicReference"], "answer": 2, "why": "JLS 12.4.2 requires class initialisation to happen once under a lock, with its effects visible to all later users."},
  {"q": "A singleton is created safely but has a plain `int counter` incremented by many threads. Is it thread-safe?", "options": ["No, its mutable state still needs protection", "Yes, safe creation covers all methods", "Yes, if it is an enum", "Only on single-core machines"], "answer": 0, "why": "Safe creation guarantees one instance, not atomic updates to its fields."},
  {"q": "The holder idiom's constructor throws once at startup. What do later calls to getInstance() do?", "options": ["Retry construction", "Return null", "Return a default instance", "Throw NoClassDefFoundError"], "answer": 3, "why": "A failed class initialisation marks the class erroneous, and the JVM never re-runs it."},
  {"q": "A DCL singleton without volatile passes 10,000 test runs on an x86 laptop. What can you conclude?", "options": ["It is correct on all JVMs", "Nothing about correctness: the JMM and JIT still allow the reordering, and ARM hardware exposes it more", "volatile is only needed on 32-bit JVMs", "x86 makes volatile redundant, so it can be removed everywhere"], "answer": 1, "why": "Testing on strong hardware cannot prove absence of a reordering that the memory model permits."}
]
```
