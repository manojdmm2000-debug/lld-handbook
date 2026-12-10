---
title: Singleton
importance: High
minutes: 17
summary: What Singleton guarantees, how to build one in Java, why it hurts testing, and when dependency injection is the better answer.
---

> **In one line:** Singleton makes a class have exactly one instance in the process and gives everyone a single, well-known way to reach it.

> **Analogy:** A country has one official mint. Every bank that needs new notes goes to that mint, so serial numbers never collide, and nobody is allowed to open a second mint in their basement. The analogy breaks in one place: a real mint is one for the whole country, while a Java Singleton is only one per JVM (strictly, per class loader), so three servers mean three mints.

A hotel booking platform hands out booking references like `BK-1000`, `BK-1001` and so on. Room bookings, spa bookings and restaurant reservations each create their own `BookingIdGenerator`, and each generator starts counting from 1000. Two guests now hold the same reference, and the front desk cannot tell their bookings apart. The counter is state that must exist exactly once, and nothing in the code enforces that. Singleton is the pattern that turns "please only create one" into "you cannot create a second one".

## The idea

Singleton is a creational pattern (a pattern about how objects get made) with two promises:

1. **One instance.** The class controls its own construction, so a second instance cannot be created by accident.
2. **Global access point.** There is a single, known way to get that instance, usually a static `getInstance()` method.

The mechanics in Java are always the same three moves: make the constructor `private`, keep the instance in a `static` field, and expose it through a `static` method (or make the class an `enum` with one constant).

### The problem shape that signals it

You should think about Singleton when all of these are true:

- The object represents something that is genuinely one-per-process: a shared counter, a registry, an in-memory cache, a hardware handle, process-wide configuration.
- Two instances would be a **bug**, not just a waste (duplicate IDs, two caches disagreeing, two pools fighting for the same connections).
- The object is expensive or stateful enough that sharing it matters.

If the only reason is "it is convenient to reach from anywhere", that is a smell, not a signal. Convenience of access is the part of Singleton that causes most of the damage.

### Participants

| Role | What it does | In the example |
|---|---|---|
| Singleton class | Holds the one instance, hides its constructor | `BookingIdGenerator` |
| Static instance field | Stores the single object | `INSTANCE` |
| Access method | Returns the instance | `getInstance()` |
| Clients | Use the instance; ideally receive it rather than look it up | `RoomService`, `SpaService` |

### Singleton the pattern vs singleton the scope

Interviewers often probe this distinction. The **GoF Singleton** (from the "Gang of Four" design patterns book) enforces uniqueness inside the class itself. A **singleton by wiring** means the application's startup code (a composition root such as `main`, or a dependency injection container doing the same job) creates one instance and hands that same object to every class that needs it. The class itself is an ordinary class with a public or package-private constructor; you can still create another one in a unit test. Most well-tested Java code prefers the second form because it gives the "only one" benefit without the hidden global lookup. See [Dependency Injection (DI)](#dependency-injection-di).

> **Interview tip:** When you say "I'll make this a Singleton", immediately add "and I'll inject it into the classes that use it". That one sentence shows you know the pattern's main cost and how to avoid it.

### Variants you should be able to name

- **Eager (static final field).** Created during class initialisation. Simple and thread-safe.
- **Lazy, synchronized accessor.** `getInstance()` is `synchronized` and creates on first call. Correct but takes a lock on every call.
- **Double-checked locking.** Locks only on first creation; the field must be `volatile`. Easy to get wrong.
- **Initialization-on-demand holder.** A private static nested class holds the instance; the JVM initialises it on first access. Lazy, lock-free on reads, thread-safe.
- **Enum singleton.** One constant. Safe against reflection and serialization copies.
- **Wiring-managed singleton.** `main` (or a DI container) creates one instance at startup and passes it through constructors; the class does not enforce anything itself.
- **Multiton (registry of named instances).** One instance per key, for example one `CurrencyFormatter` per currency code. It is Singleton's sibling: the class controls creation, but uniqueness is per key.

The details of the lazy variants live in [Thread-safe Singleton](#thread-safe-singleton).

### Singleton vs look-alikes

| Looks like | How it differs from Singleton |
|---|---|
| Static utility class (`Math`, `Collections`) | No instance at all, no state, cannot implement an interface or be passed as an object |
| Monostate | Many instances, but all fields are `static`, so they share state; callers cannot tell |
| One instance created in `main` and injected | One per application, enforced by the wiring code, not by the class |
| [Flyweight](#flyweight) | Many shared instances, one per distinct intrinsic state, held in a factory |
| [Object Pool](#object-pool) | A fixed set of reusable instances borrowed and returned, not one |

> **Key insight:** A Singleton is an *object*, so it can implement an interface, be passed as a parameter and be replaced by a fake. A static utility class cannot. If you need none of that, a static class is simpler; if you need any of it, a Singleton (or a container singleton) is the right shape.

## How it works in code

### Before: every service makes its own generator

```java
import java.util.*;

class BookingIdGenerator {
    private int next = 1000;

    String nextId() {
        return "BK-" + (next++);
    }
}

class RoomService {
    private final BookingIdGenerator ids = new BookingIdGenerator(); // its own copy
    String book(String guest) { return ids.nextId(); }
}

class SpaService {
    private final BookingIdGenerator ids = new BookingIdGenerator(); // another copy
    String book(String guest) { return ids.nextId(); }
}

public class Main {
    public static void main(String[] args) {
        RoomService rooms = new RoomService();
        SpaService spa = new SpaService();

        List<String> issued = new ArrayList<>();
        issued.add(rooms.book("Asha"));
        issued.add(spa.book("Ravi"));
        issued.add(rooms.book("Meera"));
        issued.add(spa.book("John"));

        System.out.println("Issued: " + issued);
        Set<String> unique = new HashSet<>(issued);
        System.out.println("Unique IDs: " + unique.size() + " of " + issued.size());
    }
}
```

```output
Issued: [BK-1000, BK-1000, BK-1001, BK-1001]
Unique IDs: 2 of 4
```

Each service owns a private generator, so `BK-1000` and `BK-1001` are each issued twice. Nothing in the type system warned anyone.

### After: one instance, enforced by the class

```java
import java.util.*;

final class BookingIdGenerator {
    // Created once, when the class is initialised.
    private static final BookingIdGenerator INSTANCE = new BookingIdGenerator();

    private int next = 1000;

    private BookingIdGenerator() {            // nobody else can call new
        System.out.println("BookingIdGenerator created");
    }

    static BookingIdGenerator getInstance() {
        return INSTANCE;
    }

    synchronized String nextId() {           // shared state, so guard it
        return "BK-" + (next++);
    }
}

class RoomService {
    private final BookingIdGenerator ids;
    RoomService(BookingIdGenerator ids) { this.ids = ids; }   // injected, not looked up
    String book(String guest) { return ids.nextId(); }
}

class SpaService {
    private final BookingIdGenerator ids;
    SpaService(BookingIdGenerator ids) { this.ids = ids; }
    String book(String guest) { return ids.nextId(); }
}

public class Main {
    public static void main(String[] args) {
        BookingIdGenerator gen = BookingIdGenerator.getInstance();
        RoomService rooms = new RoomService(gen);
        SpaService spa = new SpaService(BookingIdGenerator.getInstance());

        List<String> issued = new ArrayList<>();
        issued.add(rooms.book("Asha"));
        issued.add(spa.book("Ravi"));
        issued.add(rooms.book("Meera"));
        issued.add(spa.book("John"));

        System.out.println("Issued: " + issued);
        System.out.println("Unique IDs: " + new HashSet<>(issued).size() + " of " + issued.size());
        System.out.println("Same object? " + (gen == BookingIdGenerator.getInstance()));
    }
}
```

```output
BookingIdGenerator created
Issued: [BK-1000, BK-1001, BK-1002, BK-1003]
Unique IDs: 4 of 4
Same object? true
```

Key details in the "after" version:

- `private BookingIdGenerator()` means no other class can call `new`. A second instance is now impossible outside reflection or serialization tricks.
- `static final INSTANCE` is created when the class is initialised. The JVM guarantees class initialisation happens once and is thread-safe, so this "eager" form is safe without any locking.
- `nextId()` is `synchronized` because the **instance** is shared. Singleton guarantees one object, not safe access to its fields. Two threads calling `nextId()` at the same moment could otherwise read the same `next` value.
- The services take the generator in their constructor instead of calling `getInstance()` inside their methods. Only `main` (the composition root, where objects get wired together) knows it is a singleton. That keeps `RoomService` testable with a fake generator.

> **Watch out:** `synchronized` on `nextId()` protects this one JVM. It does nothing for two JVMs running the same code, and it does nothing if someone adds a second mutable field and forgets to guard it.

The thread-safety of lazy creation (creating the instance only on first use) is a topic of its own; [Thread-safe Singleton](#thread-safe-singleton) compares the eager, synchronized, double-checked, holder and enum variants side by side.

### The enum form

```java
enum BookingIdGenerator {
    INSTANCE;
    private int next = 1000;
    synchronized String nextId() { return "BK-" + (next++); }
}
```

An enum with one constant is the shortest correct Singleton in Java. The JVM creates the constant once, reflection cannot call an enum constructor, and Java serialization preserves enum identity, so deserializing does not produce a second copy. Its limits: it cannot extend another class, and it is always created when the enum class is initialised.

## Diagram

```mermaid
classDiagram
    class BookingIdGenerator {
        -BookingIdGenerator INSTANCE$
        -int next
        -BookingIdGenerator()
        ~getInstance() BookingIdGenerator$
        ~nextId() String
    }
    class RoomService {
        ~book(guest) String
    }
    class SpaService {
        ~book(guest) String
    }
    RoomService --> BookingIdGenerator : uses
    SpaService --> BookingIdGenerator : uses
```

The class holds a static reference to its own single instance behind a private constructor, and every client shares that one object.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| Two instances would corrupt shared state (ID counters, a cache, a registry) | You only want "easy access from anywhere" |
| The resource is truly one-per-process (a runtime handle, a logger backend) | The object holds per-user or per-request data |
| The instance is stateless or its state is safely guarded | You need different configurations in tests vs production |
| You are writing a small library with no DI container | A DI container already exists and can give it singleton scope |

Trade-offs to state in an interview:

- **Hidden dependencies.** A method that calls `Config.getInstance()` deep inside depends on it, but its signature does not say so. Readers and tests cannot see the coupling.
- **Test pollution.** State left in a singleton by one test leaks into the next, and tests start failing depending on run order.
- **"One per process" is not "one per system".** With three app servers you have three singletons. A Singleton counter does not give globally unique IDs across a cluster; you would need a database sequence or an ID service.
- **Class loaders.** In an application server, two class loaders that each load the class get two separate instances.

## Real-world usage

- **`java.lang.Runtime`**: `Runtime.getRuntime()` returns the one `Runtime` for the current JVM; the constructor is private.
- **`java.util.logging.LogManager`**: `LogManager.getLogManager()` returns the single global log manager that owns the logger namespace.
- **Shared immutable instances in the JDK**: `Collections.emptyList()` returns the same immutable empty list every time, and `Comparator.naturalOrder()` returns a single shared comparator instance. These are stateless singletons used as constants.
- **`java.awt.Toolkit`**: `Toolkit.getDefaultToolkit()` returns the one default toolkit for the JVM, created lazily on first call; `java.awt.Desktop.getDesktop()` follows the same idea.
- **Composition roots and DI containers**: applications that build their object graph once in `main` create one `DataSource`, one `ExecutorService` or one cache and inject it everywhere; DI containers automate the same idea with a "singleton scope", one instance per container, without a private constructor.

## In an LLD interview

Singleton appears in almost every LLD round, usually in small supporting roles:

- **Parking lot.** `ParkingLot` itself is often modelled as a Singleton because the problem says "one lot". A stronger answer keeps `ParkingLot` a normal class and creates exactly one in `main`, injecting it into `EntryGate` and `ExitGate`.
- **Logger / notification service.** A `Logger` or `NotificationDispatcher` with shared sinks is a classic candidate: two dispatchers could double-send.
- **ID generation** in BookMyShow, Splitwise or food delivery (`BookingIdGenerator`, `OrderIdGenerator`). Here you should mention that a per-JVM counter does not scale to many servers.

**What to say:** "There should be exactly one `ParkingLot` in this system, so I'll create one instance at startup and pass it to the gates. If we are not using a DI container I can enforce it with a private constructor and a holder class, which is lazy and thread-safe. The shared state inside it, like the free-spot map, still needs its own synchronization. And if we later run multiple instances of the service, uniqueness has to move to the database."

**Red flags interviewers notice:**

- Making every manager class a Singleton (`UserManager`, `BookingManager`, `PaymentManager`) just to reach them easily.
- Writing a lazy `if (instance == null) instance = new ...` without mentioning threads.
- Claiming a Singleton gives globally unique IDs across servers.
- Calling `getInstance()` inside business methods, so nothing can be tested in isolation.

## Common mistakes

- **Leaving the constructor public or package-private.** Then the "single instance" is a convention, and someone will eventually write `new`.
- **Confusing one instance with thread safety.** The single object's mutable fields still need `synchronized`, atomics or immutability.
- **Lazy initialisation with a plain `if (instance == null)` check.** Two threads can both see `null` and create two instances. Use the eager form, the holder idiom or an enum unless you have a real reason for something else.
- **Calling `getInstance()` everywhere.** Pass the instance through constructors so that only the wiring code knows it is unique.
- **Putting request or user data in a singleton.** A field like `currentUser` in a shared object will be overwritten by concurrent requests.
- **Forgetting serialization and reflection.** A `Serializable` class-based singleton needs a `readResolve()` method returning the instance, or deserialization creates a copy. The enum form avoids both issues.
- **Using Singleton where you need one-per-tenant or one-per-request.** If "exactly one" is really "one per key", use a Multiton or a map inside a factory, not a single global.

## Interview questions

**Q: What two things does Singleton guarantee, and which one causes trouble?**
It guarantees one instance and a global access point to it. The uniqueness is often useful; the global access point is what creates hidden dependencies and makes code hard to test. Separating the two, by enforcing one instance but injecting it, keeps the benefit and drops most of the cost.

**Q: Is one instance created in `main` and injected everywhere (or a DI container's singleton scope) the same as the Singleton pattern?**
No. That is one instance per application, created and handed out by the wiring code. The class has a normal constructor, so tests can build their own instance or a mock. The GoF pattern enforces uniqueness inside the class itself with a private constructor.

**Q: Why is Singleton sometimes called an anti-pattern?**
Because it is frequently used as a disguised global variable. Global mutable state couples distant parts of the code, makes test order matter and hides what a class depends on. The pattern itself is fine for genuinely unique resources; the overuse is the problem. See [Anti-Patterns](#anti-patterns).

**Q: How would you make a class-based Singleton safe against reflection and serialization?**
For reflection, throw an exception from the private constructor if the instance already exists. For serialization, add `readResolve()` that returns the existing instance so the deserialized copy is discarded. Or use a single-constant enum, which gets both protections from the JVM.

**Q: Where does the JDK use Singleton?**
`Runtime.getRuntime()` returns the single `Runtime` object for the running JVM, and its constructor is private. `java.awt.Desktop.getDesktop()` similarly returns one shared instance for the desktop integration API.

**Q: Your Singleton counter generates order IDs. The service is scaled to four instances. What breaks?**
Each JVM has its own singleton, so four counters produce overlapping IDs. Uniqueness across machines needs a shared source, such as a database sequence, a distributed ID scheme (machine ID plus timestamp plus counter) or UUIDs.

**Q: How is a Singleton different from a class with only static methods?**
A Singleton is an object: it can implement an interface, be passed to a constructor, be swapped for a fake in tests and be created lazily. A static utility class has no instance and no polymorphism. Use static methods for pure stateless helpers and a Singleton when the single thing has state or must satisfy an interface.

**Q: Follow-up: two web applications in the same Tomcat both bundle your Singleton class. How many instances exist?**
Two. Each web application has its own class loader, and a static field belongs to a class as loaded by a particular loader. If the class were placed in a shared parent loader instead, there would be one, which can then leak state between the applications.

**Q: Follow-up: your Singleton's constructor throws an exception on first use. What happens on the next call?**
With the eager or holder form, the failed class initialisation leaves the class in an erroneous state: the first call gets `ExceptionInInitializerError` and later calls get `NoClassDefFoundError`, so the system cannot recover without a restart. Keep constructors of singletons simple, or create the instance explicitly at startup where failure is visible and can stop the application cleanly.

## Practice

A rate limiter reads per-plan limits (free: 10 requests, pro: 100) from a configuration source that is slow to load. Design `RateLimitConfig` so it is loaded exactly once, lazily, even when many request threads hit it at the same moment during startup. `RateLimiter` must not call `getInstance()` itself. Show from `main` that 50 concurrent calls produce one instance and that a free user is cut off after 10 requests.

**Hint:** The initialization-on-demand holder idiom gives you lazy creation with the JVM's class-initialisation lock for free.

<details>
<summary>Show solution</summary>

The holder class `Holder` is initialised only when `getInstance()` first touches it, and the JVM guarantees that class initialisation runs once even under contention. Touching the `CREATED` counter initialises `RateLimitConfig` but not `Holder`, which is why the first line prints 0. `RateLimiter` receives the config through its constructor, so a test could pass a different one.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

final class RateLimitConfig {
    static final AtomicInteger CREATED = new AtomicInteger();
    private final Map<String, Integer> limits;

    private RateLimitConfig() {
        CREATED.incrementAndGet();
        Map<String, Integer> m = new HashMap<>();   // pretend this came from a file
        m.put("free", 10);
        m.put("pro", 100);
        limits = Collections.unmodifiableMap(m);
    }

    private static final class Holder {          // loaded on first getInstance()
        static final RateLimitConfig INSTANCE = new RateLimitConfig();
    }

    static RateLimitConfig getInstance() { return Holder.INSTANCE; }

    int limitFor(String plan) { return limits.getOrDefault(plan, 1); }
}

class RateLimiter {
    private final RateLimitConfig config;
    private final Map<String, Integer> used = new ConcurrentHashMap<>();
    RateLimiter(RateLimitConfig config) { this.config = config; }

    boolean allow(String user, String plan) {
        int count = used.merge(user, 1, Integer::sum);
        return count <= config.limitFor(plan);
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        System.out.println("Created before first use: " + RateLimitConfig.CREATED.get());

        ExecutorService pool = Executors.newFixedThreadPool(8);
        List<Future<RateLimitConfig>> results = new ArrayList<>();
        for (int i = 0; i < 50; i++) results.add(pool.submit(RateLimitConfig::getInstance));
        Set<RateLimitConfig> distinct = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Future<RateLimitConfig> f : results) distinct.add(f.get());
        pool.shutdown();

        System.out.println("Created after 50 concurrent calls: " + RateLimitConfig.CREATED.get());
        System.out.println("Distinct instances seen: " + distinct.size());

        RateLimiter limiter = new RateLimiter(RateLimitConfig.getInstance());
        int allowed = 0;
        for (int i = 0; i < 12; i++) if (limiter.allow("asha", "free")) allowed++;
        System.out.println("asha (free) allowed " + allowed + " of 12 requests");
    }
}
```

```output
Created before first use: 0
Created after 50 concurrent calls: 1
Distinct instances seen: 1
asha (free) allowed 10 of 12 requests
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Exactly one instance plus a known access point |
| Mechanics | Private constructor, static field, static accessor (or a one-constant enum) |
| Safest simple forms | Eager static final field, holder idiom, enum |
| Shared state | One instance still needs synchronized or immutable fields |
| Testability | Inject the instance; avoid `getInstance()` inside business methods |
| Scope | One per class loader per JVM, not one per cluster |
| Real use | `Runtime.getRuntime()`; one instance created in `main` and injected is the DI alternative |
| Not the same as | Static utility class (no object), Multiton (one per key), Flyweight (many shared) |

## Quiz

```quiz
[
  {"q": "Which change makes a Singleton class easiest to unit test?", "options": ["Making getInstance() synchronized", "Passing the instance into clients through their constructors", "Switching from eager to lazy initialisation", "Marking the class final"], "answer": 1, "why": "Injected dependencies can be replaced with fakes, while getInstance() calls inside methods cannot."},
  {"q": "A Singleton holds a counter incremented by many threads. The instance is created eagerly. What is still required?", "options": ["Nothing, eager creation makes it fully thread-safe", "A volatile instance field", "Synchronizing or otherwise guarding the counter updates", "A private static holder class"], "answer": 2, "why": "Eager creation makes construction safe, but concurrent updates to the shared field still race."},
  {"q": "Why is a single-constant enum considered a robust Singleton in Java?", "options": ["Enums are always created lazily", "Enums can extend any class", "Enums are stored outside the heap", "The JVM prevents reflective construction and preserves identity on deserialization"], "answer": 3, "why": "Enum constructors cannot be invoked by reflection and enum serialization resolves to the existing constant."},
  {"q": "A Payment service is deployed on 3 servers, each with a Singleton OrderIdGenerator starting at 1. What happens?", "options": ["IDs are unique because the class enforces one instance", "Each server issues the same IDs, so they collide", "The JVM coordinates the three instances", "Only the first server to start can issue IDs"], "answer": 1, "why": "A Singleton is unique per JVM and class loader, not across machines."},
  {"q": "A RateLimiter is created once in main and passed to every service that needs it. Which statement is true?", "options": ["Its class must have a private constructor", "It is one instance per JVM no matter how many applications share the JVM", "It is one instance per application, and tests can still call its constructor", "It is created fresh for every service"], "answer": 2, "why": "The wiring code enforces the single instance, so the class stays an ordinary, testable class."}
]
```
