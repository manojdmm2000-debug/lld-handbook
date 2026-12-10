---
title: Static Members
importance: Medium
minutes: 16
summary: What static fields, methods, blocks and nested classes are, when class-level state is the right choice, and why mutable statics hurt testing and thread safety.
---

> **In one line:** A static member belongs to the class itself rather than to any one object, so there is exactly one copy shared by every instance and every caller.

> **Analogy:** In a shared office, each employee has their own desk drawer (instance fields), but there is one notice board on the wall (a static field) that everyone reads and writes. A notice board is perfect for things that never change, like the fire exit map. It becomes chaos when everyone scribbles on it at once, and you cannot give one team a different board to test a new process. That is the whole story of static members.

A movie ticketing service generates ticket numbers inside the `TicketCounter` class with `private int next = 1`. Each cinema screen creates its own `TicketCounter`, so screen 1 and screen 2 both issue ticket `T-1`, then `T-2`. At the entrance, the scanner rejects a valid ticket as "already used". The counter was meant to be one shared sequence for the whole system, but it was declared per object. Understanding what `static` means, and what it costs, is how you decide whether something is "one per object" or "one per class".

## The idea

Anything marked `static` is attached to the class, initialised once when the class is initialised, and accessed through the class name (`Ticket.MAX_SEATS`, `Ticket.book(...)`). Non-static members are *instance* members: each object has its own copy of the fields, and instance methods run with a `this` reference.

| Member | Static version | Typical use |
|---|---|---|
| Field | One shared copy for the class | Constants, shared counters, caches |
| Method | No `this`; can only touch static state or its parameters | Factories, pure helpers (`Math.max`) |
| Initialiser block | `static { ... }` runs once at class initialisation | Building lookup tables |
| Nested class | Does not hold a reference to an outer instance | Builders, helper value types, `Map.Entry`-style types |
| Import | `import static java.lang.Math.max;` | Readability for frequently used static names |

### Rules worth knowing

- A static method cannot use `this` or call instance methods directly, because there is no instance.
- Static methods are not polymorphic: they are *hidden*, not overridden, in subclasses (see [Polymorphism](#polymorphism)).
- `static final` fields with compile-time constant values (`static final int MAX = 10`, or a `String` literal) are inlined into calling classes by the compiler, so changing them requires recompiling the callers.
- Class initialisation is lazy and thread-safe: the JVM runs static initialisers once, on first active use (creating an instance, calling a static method, reading a non-constant static field). The initialisation-on-demand holder idiom for a [Thread-safe Singleton](#thread-safe-singleton) relies on this.
- Prefer a `static` nested class over an inner (non-static) one unless you genuinely need the outer instance; inner classes hold a hidden reference to the outer object, which can keep it alive longer than intended.

> **Watch out:** "One copy per class" really means one copy per class *per class loader*. Application servers and plugin systems that load the same class through two class loaders get two separate static counters. That is one more reason a static field is a poor choice for anything that must be globally unique.

### The cost of static state

Static *constants* are harmless. Static *mutable* state is effectively a global variable:

- **Testing.** Tests share it, so one test's leftovers break another, and test order starts to matter. You can't swap it for a fake.
- **Concurrency.** Every thread shares it; unsynchronised `count++` on a static `int` loses updates.
- **Coupling.** Code that calls `TicketCounter.next()` is hard-wired to that implementation instead of receiving a dependency, which works against [Dependency Injection (DI)](#dependency-injection-di).
- **Lifecycle.** Static state lives as long as its class loader, usually the whole application, which is how unbounded static caches turn into memory leaks.

> **Key insight:** Ask two questions before typing `static`. Does this value or behaviour depend on any particular object? And will I ever want a different implementation of it, even just in a test? If the answers are "no" and "no" (a constant, a pure formula), static is ideal. If either is "yes", make it an instance member of an injected object.

### Static versus singleton

Both give you "one of something", but they differ. A class full of static methods cannot implement an interface, cannot be passed as a parameter and cannot be replaced in tests. A [Singleton](#singleton) is a real object, so it can implement an interface and be injected; even better, a dependency injection container can create exactly one instance of a normal class without the class enforcing it. In interviews, prefer "one instance managed by the composition root" over a hand-rolled static global.

### Utility classes

Classes such as `java.lang.Math`, `java.util.Collections` and `java.util.Objects` contain only static methods and a private constructor so they cannot be instantiated. That is the right shape for genuinely stateless helpers: formatting, parsing, arithmetic. The warning sign is a utility class that starts holding a database connection or a cache; at that point it is a service pretending to be a helper.

> **Interview tip:** If you write `static` in an interview, justify it in a few words: "static because it is a constant", or "static factory so the constructor can stay private". Unexplained statics, especially mutable ones, invite questions about testing and thread safety that eat your time.

## How it works in code

### Before: a per-object counter

```java
class TicketCounter {
    private int next = 1;   // one per TicketCounter object
    String issue(String screen, String seat) { return "T-" + (next++) + " " + screen + " " + seat; }
}

public class Main {
    public static void main(String[] args) {
        TicketCounter screen1 = new TicketCounter();
        TicketCounter screen2 = new TicketCounter();
        System.out.println(screen1.issue("Screen1", "A1"));
        System.out.println(screen2.issue("Screen2", "C4"));
        System.out.println(screen1.issue("Screen1", "A2"));
        System.out.println(screen2.issue("Screen2", "C5"));
    }
}
```

```output
T-1 Screen1 A1
T-1 Screen2 C4
T-2 Screen1 A2
T-2 Screen2 C5
```

Two different tickets share the number `T-1`, and two more share `T-2`.

### After: class-level sequence, constants, factory and nested class

```java
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

final class Ticket {
    static final int MAX_SEATS_PER_BOOKING = 6;              // constant
    private static final AtomicInteger SEQUENCE = new AtomicInteger(1000);
    private static final Map<Character, String> ROW_CLASS = new HashMap<>();

    static {                                                  // runs once
        for (char r = 'A'; r <= 'E'; r++) ROW_CLASS.put(r, "RECLINER");
        for (char r = 'F'; r <= 'P'; r++) ROW_CLASS.put(r, "REGULAR");
    }

    private final int number;
    private final String screen;
    private final String seat;

    private Ticket(String screen, String seat) {
        this.number = SEQUENCE.incrementAndGet();
        this.screen = screen;
        this.seat = seat;
    }

    static List<Ticket> book(String screen, String... seats) {   // static factory
        if (seats.length > MAX_SEATS_PER_BOOKING) {
            throw new IllegalArgumentException("max " + MAX_SEATS_PER_BOOKING + " seats");
        }
        List<Ticket> out = new ArrayList<>();
        for (String s : seats) out.add(new Ticket(screen, s));
        return out;
    }

    static int issuedSoFar() { return SEQUENCE.get() - 1000; }

    String seatClass() { return ROW_CLASS.getOrDefault(seat.charAt(0), "UNKNOWN"); }

    public String toString() { return "T-" + number + " " + screen + " " + seat + " " + seatClass(); }

    static final class Summary {                          // static nested class
        private final int count; private final String screen;
        Summary(String screen, int count) { this.screen = screen; this.count = count; }
        public String toString() { return screen + ": " + count + " tickets"; }
    }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        System.out.println(Ticket.book("Screen1", "A1", "A2"));
        System.out.println(Ticket.book("Screen2", "G7"));
        System.out.println(new Ticket.Summary("Screen1", 2));
        try {
            Ticket.book("Screen3", "H1", "H2", "H3", "H4", "H5", "H6", "H7");
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }

        // four box-office threads share the one static sequence
        List<Thread> threads = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            Thread t = new Thread(() -> { for (int j = 0; j < 250; j++) Ticket.book("Screen4", "K1"); });
            threads.add(t);
            t.start();
        }
        for (Thread t : threads) t.join();
        System.out.println("Total issued: " + Ticket.issuedSoFar());
    }
}
```

```output
[T-1001 Screen1 A1 RECLINER, T-1002 Screen1 A2 RECLINER]
[T-1003 Screen2 G7 REGULAR]
Screen1: 2 tickets
Rejected: max 6 seats
Total issued: 1003
```

`SEQUENCE` is one counter for the whole class, so numbers are unique across screens. It is an `AtomicInteger` because static state is shared by all threads; four threads issuing 250 tickets each produce exactly 1,000 more numbers, with no duplicates. The seat-class lookup table is built once in a static block and never modified afterwards. `book` is a static factory that controls how tickets are created, and the constructor is private. `Summary` is a static nested class: it needs no `Ticket` instance to exist.

In a production system, ticket numbers would come from a database sequence or an injected `IdGenerator`, so tests can control it and multiple servers don't clash. A static counter works only within one JVM and one class loader; the practice exercise below shows that refactoring.

## Diagram

```mermaid
classDiagram
    class Ticket {
        +int MAX_SEATS_PER_BOOKING$
        -AtomicInteger SEQUENCE$
        -Map ROW_CLASS$
        -int number
        -String screen
        -String seat
        -Ticket(screen, seat)
        +book(screen, seats) List$
        +issuedSoFar() int$
        +seatClass() String
        +toString() String
    }
    class Summary {
        -String screen
        -int count
        +toString() String
    }
    Ticket .. Summary : static nested
```

Members marked `$` (rendered underlined) belong to the `Ticket` class itself, while `number`, `screen` and `seat` exist once per ticket object; `Summary` is nested inside `Ticket` but needs no `Ticket` instance.

## When to use it and when not to

| Good use of static | Poor use of static |
|---|---|
| Constants (`static final` immutable values) | Mutable business state (current user, cart) |
| Pure functions with no state (`Math`, `Collections`) | Services with dependencies (repositories, gateways) |
| Static factory methods (`Collections.emptyList`, `Integer.valueOf`) | Anything you need to fake in tests |
| Nested helper types that don't need the outer instance | Caches without size limits or eviction |
| `main`, loggers and test fixtures | IDs that must be unique across many servers |

Trade-off: static access is convenient (no object to pass around) but hard-codes the dependency at compile time. Once a static helper grows state or collaborators, convert it into an injected object; the refactor is cheap early and expensive once fifty call sites depend on it.

## Real-world usage

- **`java.lang.Math`, `java.util.Collections`, `java.util.Objects`**: utility classes with only static methods and a private constructor.
- **`Integer.valueOf`, `Collections.emptyList`, `Optional.of`**: static factory methods; `Integer.valueOf` also serves cached instances from a static cache for small values.
- **SLF4J loggers**: the idiom `private static final Logger log = LoggerFactory.getLogger(OrderService.class);` gives one logger per class, shared by every instance.
- **`java.util.HashMap`** declares its entry type `Node` as a static nested class, and `Map.Entry` is a nested interface (implicitly static), so entries don't carry a hidden reference to the map.
- **`System.out`** is a `public static final PrintStream` field, which is why it can be used anywhere but is awkward to replace in tests without `System.setOut`.

## In an LLD interview

Static members show up in small but telling places:

- **Parking lot:** constants like `MAX_FLOORS` or rates per hour as `static final`, but the `ParkingLot` itself as a normal object (possibly one instance), not a class of static methods, so tests can create small lots.
- **Logger / notification service:** a static factory such as `Logger.getLogger(name)` that caches one logger per name in a static `ConcurrentHashMap`; interviewers may ask how that cache stays thread-safe.
- **Food delivery or BookMyShow IDs:** order or booking ID generation. Mention that a static `AtomicLong` works for one process, but you would inject an `IdGenerator` backed by a database sequence or UUIDs in a multi-server system.

**What to say:** "I use static for constants, pure helpers and factory methods. I avoid mutable static state because it behaves like a global: it leaks between tests, needs synchronisation and can't be replaced. Anything with state or dependencies, such as an ID generator or a repository, is an instance created once at startup and injected where it's needed."

**Red flags interviewers notice:**

- `static` services (`static PaymentService.pay(...)`) that hide I/O.
- Mutable static collections used as an in-memory database without synchronisation.
- Static counters presented as globally unique IDs in a distributed system.
- Calling static methods through instance references.

## Common mistakes

- **Mutable static fields used as globals.** They leak between tests and requests. Fix: make the state an instance field of an injected object.
- **Unsynchronised static counters.** `static int count; count++` from several threads loses increments. Fix: use `AtomicInteger`, `LongAdder` or a lock.
- **Calling static methods through an instance.** `ticket.issuedSoFar()` compiles but misleads readers. Fix: always call via the class name.
- **"Overriding" static methods.** A subclass's static method with the same signature only hides the parent's. Fix: use instance methods for polymorphic behaviour.
- **Inner classes by default.** A non-static inner class keeps a reference to its outer object. Fix: declare nested classes `static` unless they need that link.
- **Utility classes with public constructors.** Fix: add a private constructor so nobody instantiates them.
- **Unbounded static caches.** They grow for the life of the application. Fix: bound them and evict, or tie the cache to an object with a lifecycle.

## Interview questions

**Q: Can a static method access instance fields?**
Not directly, because there is no `this`. It can access instance fields of an object passed to it as a parameter, or one it creates.

**Q: Why is `main` traditionally static?**
The JVM needs to call it before any object of the class exists, so a static method lets the launcher invoke it on the class directly. Much newer JDK releases also let the launcher accept instance `main` methods by creating an object first, but in Java 8 (the version used on this site) `public static void main(String[] args)` is the only form the launcher accepts.

**Q: Are static fields thread-safe?**
No. They are shared by all threads, so mutable statics need the same care as any shared state: atomics, locks or immutability. Static initialisation itself is thread-safe, which is why static final constants are safe to publish.

**Q: What is the difference between a static nested class and an inner class?**
A static nested class is just a class scoped inside another; it has no link to an outer instance. An inner class implicitly holds a reference to the enclosing object and can use its instance members, at the cost of that extra reference.

**Q: Why are static methods hard to test?**
Callers are bound to the specific implementation at compile time, so you cannot substitute a fake without bytecode tricks. Pure static functions are fine to test directly; problems appear when static methods hide I/O or state.

**Q: When does a static block run?**
Once, when the class is initialised, which happens on first active use such as creating an instance, calling a static method or reading a non-constant static field. If it throws, the first use fails with `ExceptionInInitializerError` and later uses get `NoClassDefFoundError`.

**Q: What is the difference between a class with static methods and a singleton?**
A static-only class has no instance, so it cannot implement an interface, be passed around or be swapped in tests. A singleton is an object, so it can do all of those. The most flexible option is a normal class that the application simply creates once and injects.

**Q: Follow-up: you change `static final int MAX_SEATS = 6` to 8 in a library and redeploy only the library. Callers still enforce 6. Why?**
Compile-time constants are inlined into the calling classes' bytecode, so callers compiled against the old library keep the old value until they are recompiled. To avoid this for values that may change, expose them through a method or make them non-constant (for example initialised from a method call).

**Q: Follow-up: two web apps in the same server both use your library's static ID counter, and IDs collide. How is that possible?**
Each web app usually has its own class loader, so each loads its own copy of the class with its own static counter starting from the same value. Static means one per class per class loader, not one per JVM. Use a shared external source such as a database sequence, or UUIDs.

## Practice

A food delivery backend generates order IDs with a static utility, `OrderIds.next()`, used directly by `OrderService` and `RefundService`. Tests cannot predict IDs, and a second server would clash. Refactor it: keep a `static final` prefix and a pure static `format(long)` helper, but move ID generation behind an injected `IdGenerator` interface with a `SequentialIdGenerator` (thread-safe). Show both services sharing one generator instance, and a test using a fixed generator.

**Hint:** Static stays only for the parts that are constant or pure; anything with state becomes an instance passed through constructors.

<details>
<summary>Show solution</summary>

The constant and the pure formatting function stay static because they have no state and never need replacing. The counter becomes an object behind an interface, so production shares one instance and a test can pass a fixed generator.

```java
import java.util.concurrent.atomic.AtomicLong;

final class OrderIds {
    static final String PREFIX = "ORD-";
    private OrderIds() {}
    static String format(long n) { return PREFIX + String.format("%06d", n); }
}

interface IdGenerator {
    long next();
}

class SequentialIdGenerator implements IdGenerator {
    private final AtomicLong counter;
    SequentialIdGenerator(long start) { this.counter = new AtomicLong(start); }
    public long next() { return counter.incrementAndGet(); }
}

class OrderService {
    private final IdGenerator ids;
    OrderService(IdGenerator ids) { this.ids = ids; }
    String place(String item) { return OrderIds.format(ids.next()) + " placed: " + item; }
}

class RefundService {
    private final IdGenerator ids;
    RefundService(IdGenerator ids) { this.ids = ids; }
    String refund(String orderId) { return OrderIds.format(ids.next()) + " refunds " + orderId; }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        IdGenerator shared = new SequentialIdGenerator(41);
        OrderService orders = new OrderService(shared);
        RefundService refunds = new RefundService(shared);
        System.out.println(orders.place("masala dosa"));
        System.out.println(refunds.refund("ORD-000042"));

        Thread[] workers = new Thread[4];
        for (int i = 0; i < workers.length; i++) {
            workers[i] = new Thread(() -> { for (int j = 0; j < 500; j++) orders.place("chai"); });
            workers[i].start();
        }
        for (Thread w : workers) w.join();
        System.out.println("Next after 2000 concurrent orders: " + orders.place("samosa"));

        IdGenerator fixedForTest = () -> 7;
        System.out.println("Test: " + new OrderService(fixedForTest).place("idli"));
    }
}
```

```output
ORD-000042 placed: masala dosa
ORD-000043 refunds ORD-000042
Next after 2000 concurrent orders: ORD-002044 placed: samosa
Test: ORD-000007 placed: idli
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Belongs to | The class, one copy per class loader |
| Static method | No `this`, no polymorphism (hidden, not overridden) |
| Constants | `static final` immutable values are safe; primitives and strings get inlined |
| Mutable statics | Globals: test leaks, thread races, no substitution |
| Counters | `AtomicInteger`, and only within one JVM |
| Nested classes | Prefer static nested over inner |
| Initialisation | Lazy, once, thread-safe |
| Versus singleton | An injected single instance beats a static-only class |

## Quiz

```quiz
[
  {"q": "Two objects of a class each increment a static int field once. What is the field's value if it started at 0?", "options": ["1 in each object", "2", "0", "It depends on the garbage collector"], "answer": 1, "why": "Static fields have one shared copy, so both increments apply to the same variable."},
  {"q": "Which is the safest static field?", "options": ["static List<String> activeUsers = new ArrayList<>()", "static int requestCount", "static final String CURRENCY = \"INR\"", "static Cart currentCart"], "answer": 2, "why": "An immutable constant cannot be corrupted by shared access; the others are mutable globals."},
  {"q": "A subclass declares a static method with the same signature as its parent. What happens?", "options": ["The parent method is hidden, and calls resolve by declared type", "It overrides the parent method", "Compile error", "Both methods run"], "answer": 0, "why": "Static methods are bound at compile time, so they are hidden rather than overridden."},
  {"q": "OrderService calls a static IdUtil.next() that increments a static counter. What is the biggest design problem?", "options": ["Static methods are slow", "It cannot be compiled", "Static methods cannot return long", "The dependency is hard-wired, shared globally and cannot be replaced in tests"], "answer": 3, "why": "Mutable static state acts as a global: it leaks between tests, needs synchronisation and cannot be swapped for a fake."},
  {"q": "Which nested type does NOT hold a hidden reference to an instance of its enclosing class?", "options": ["An inner class", "A static nested class", "An anonymous class created in an instance method", "A local class in an instance method"], "answer": 1, "why": "Only static nested classes are independent of an outer instance; the others capture the enclosing this."}
]
```
