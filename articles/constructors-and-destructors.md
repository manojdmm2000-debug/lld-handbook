---
title: Constructors and Destructors
importance: Medium
minutes: 16
summary: How Java constructors build valid objects, how this() and super() chaining works, and why Java uses try-with-resources instead of destructors for cleanup.
---

> **In one line:** A constructor turns raw memory into a valid object; a destructor (in languages that have one) tears it down, and in Java that cleanup job belongs to `AutoCloseable` and try-with-resources instead.

> **Analogy:** A constructor is the hotel check-in desk: nobody gets a room key until their ID is checked, the dates are valid and payment is on file, so every guest inside the building is a valid guest. A destructor is check-out: the key card is deactivated and the room is released. Java's twist is that the building's cleaners (the garbage collector) only tidy rooms whenever they like, so anything that must be returned promptly, like the key card, needs an explicit check-out step.

A hospital appointment class has three constructors: one for walk-ins, one for booked visits, and one for follow-ups. Each copies the same validation, and when the clinic starts rejecting slots outside 9 am to 6 pm, the check is added to two of them. Follow-ups booked at 11 pm start appearing on doctors' schedules. Separately, the slot-locking code opens a lock on the doctor's calendar and releases it at the end of the method, except when an exception skips that line, leaving the slot locked until a restart. Both bugs are about the edges of an object's life: how it is born and how its resources are let go.

## The idea

### Constructors

A constructor has the class's name, no return type, and runs once when `new` creates an object. Its job is to establish the class's invariants so that every method can assume a valid object, which is the foundation of [Encapsulation](#encapsulation) and of [Immutability](#immutability).

| Concept | What it means |
|---|---|
| Default constructor | Added by the compiler only if you declare none; takes no arguments |
| Overloading | Several constructors with different parameter lists |
| `this(...)` | Calls another constructor of the same class |
| `super(...)` | Calls a parent constructor; implicit `super()` if omitted |
| Canonical constructor | The one "real" constructor, usually the one with every parameter, that others delegate to |
| Private constructor | Blocks `new` from outside the class; used with static factories and utility classes |

**Chaining.** Overloaded constructors should delegate to one canonical constructor with `this(...)`, so validation happens in exactly one place. A subclass constructor runs the parent's constructor through `super(...)`, all the way up to `Object`. In Java 8, `this(...)` or `super(...)` must be the very first statement, so you cannot run a check before the parent constructor in the usual way. The standard workaround is to validate inside a static helper called in the argument list, as in `super(requireName(patient))`: the helper runs before the parent constructor and cannot touch `this`. (Much later, Java 25 relaxed the rule with flexible constructor bodies.)

> **Key insight:** If an object can be constructed in an invalid state, every method has to defend against that state forever. A constructor that validates once lets every other method assume validity, which is why "the constructor's job is to establish invariants" is the most important sentence in this topic.

**Initialisation order** when you call `new Child()`: static initialisers run once, parent before child, when the classes are first used. Then, for each object: memory is zeroed (fields hold `0`, `false` or `null`), the parent constructor runs to completion, the child's field initialisers and instance initialiser blocks run in textual order, and finally the rest of the child's constructor body.

> **Watch out:** Because the parent constructor runs before the child's fields are initialised, a parent constructor that calls an overridable method will run the child's override against default values. Also avoid letting `this` escape from a constructor (registering a listener, starting a thread): another thread may observe a half-built object.

### Constructors versus factories and builders

A constructor's name is fixed and it must return a new instance of exactly that class. A static factory method (`Appointment.followUp(...)`, `Integer.valueOf(...)`) can have a descriptive name, return a cached instance or a subtype, and replace confusing boolean flags. When constructors get long parameter lists or many optional values, switch to the [Builder](#builder) pattern. A good rule: two or three constructors at most, all delegating to one canonical constructor.

### Destructors, and why Java doesn't have them

In C++, a destructor (`~Appointment()`) runs automatically and deterministically when an object goes out of scope or is deleted. This enables RAII (Resource Acquisition Is Initialization): acquire a file, lock or socket in the constructor, release it in the destructor, and the language guarantees release even when exceptions fly.

Java has garbage collection, so memory is freed for you, at a time the JVM chooses. That makes the GC unsuitable for releasing anything *other* than memory: a file handle or database connection could stay open for minutes, or until the process exits. Java's answer is explicit, scoped cleanup:

- Implement `AutoCloseable` (or `Closeable`) and put the release logic in `close()`.
- Use `try (Resource r = ...) { ... }`. The compiler generates a `finally` that calls `close()`, in reverse order of declaration, even if the body throws. If `close()` also throws, that exception is attached to the original as a *suppressed* exception rather than hiding it.

**What about `finalize()`?** `Object.finalize()` was Java's attempt at a destructor, and even in Java 8 it is a known anti-pattern: it may run late or never, runs on an unspecified thread, can resurrect objects, and slows down garbage collection. (Later Java versions deprecated it and then marked it for removal.) In Java 8 the safety net for native resources, in case a caller forgets to close, is a `java.lang.ref.PhantomReference` registered with a `ReferenceQueue` that a background thread drains; newer versions package that pattern as `java.lang.ref.Cleaner`. Either way it is a backstop, not a replacement for `close()`.

> **Interview tip:** If asked "does Java have destructors?", give the three-part answer: no, because memory is managed by the GC; non-memory resources use `AutoCloseable` with try-with-resources, which is Java's RAII; and `finalize()` is unreliable and should never be used, with a phantom-reference cleaner only as a safety net.

## How it works in code

### Before: copied validation in overloaded constructors

```java
class Appointment {
    final String patient; final String doctor; final int hour; final String type;

    Appointment(String patient, String doctor, int hour) {           // booked
        if (hour < 9 || hour >= 18) throw new IllegalArgumentException("clinic closed at " + hour);
        this.patient = patient; this.doctor = doctor; this.hour = hour; this.type = "BOOKED";
    }
    Appointment(String patient, int hour) {                          // walk-in
        if (hour < 9 || hour >= 18) throw new IllegalArgumentException("clinic closed at " + hour);
        this.patient = patient; this.doctor = "ANY"; this.hour = hour; this.type = "WALK_IN";
    }
    Appointment(String patient, String doctor, int hour, boolean followUp) {
        this.patient = patient; this.doctor = doctor; this.hour = hour; this.type = "FOLLOW_UP";
    }
}

public class Main {
    public static void main(String[] args) {
        Appointment a = new Appointment("Meera", "Dr. Rao", 23, true);
        System.out.println(a.type + " for " + a.patient + " at " + a.hour + ":00 accepted");
    }
}
```

```output
FOLLOW_UP for Meera at 23:00 accepted
```

The follow-up constructor forgot the check, so an 11 pm slot was accepted.

### After: one canonical constructor, chained

```java
class Visit {
    protected final String patient;
    Visit(String patient) {
        if (patient == null || patient.trim().isEmpty()) throw new IllegalArgumentException("patient required");
        this.patient = patient;
        System.out.println("  1. Visit constructor");
    }
}

class Appointment extends Visit {
    enum Type { BOOKED, WALK_IN, FOLLOW_UP }
    private final String doctor;
    private final int hour;
    private final Type type;
    private final String note = initNote();          // field initialiser

    private String initNote() { System.out.println("  2. Appointment field initialisers"); return ""; }

    // canonical constructor: the only place with validation
    Appointment(String patient, String doctor, int hour, Type type) {
        super(patient);
        if (hour < 9 || hour >= 18) throw new IllegalArgumentException("clinic closed at " + hour + ":00");
        this.doctor = doctor; this.hour = hour; this.type = type;
        System.out.println("  3. Appointment constructor body");
    }
    Appointment(String patient, String doctor, int hour) { this(patient, doctor, hour, Type.BOOKED); }
    Appointment(String patient, int hour) { this(patient, "ANY", hour, Type.WALK_IN); }

    static Appointment followUp(String patient, String doctor, int hour) {
        return new Appointment(patient, doctor, hour, Type.FOLLOW_UP);
    }

    public String toString() { return type + " " + patient + " with " + doctor + " at " + hour + ":00"; }
}

public class Main {
    public static void main(String[] args) {
        System.out.println("Creating walk-in:");
        Appointment walkIn = new Appointment("Arjun", 10);
        System.out.println(walkIn);
        try {
            Appointment.followUp("Meera", "Dr. Rao", 23);
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }
}
```

```output
Creating walk-in:
  1. Visit constructor
  2. Appointment field initialisers
  3. Appointment constructor body
WALK_IN Arjun with ANY at 10:00
  1. Visit constructor
  2. Appointment field initialisers
Rejected: clinic closed at 23:00
```

Every path funnels into the canonical constructor, so the clinic-hours rule cannot be skipped. The printed steps show Java's order: parent constructor, then the child's field initialisers, then the child's constructor body. `followUp` is a static factory method, which gives a meaningful name where a boolean flag parameter used to be. Notice that for the rejected follow-up the parent constructor and field initialisers still ran before the hour check. Java 8 requires `super(patient)` to come first, so to fail even earlier you would move the hour check into a static helper called inside that argument list.

### Cleanup: AutoCloseable and try-with-resources

```java
class SlotLock implements AutoCloseable {
    private final String slot;
    SlotLock(String slot) { this.slot = slot; System.out.println("lock " + slot); }
    @Override public void close() { System.out.println("unlock " + slot); }
}

class AuditLog implements AutoCloseable {
    AuditLog() { System.out.println("open audit log"); }
    void write(String s) { System.out.println("audit: " + s); }
    @Override public void close() throws Exception {
        System.out.println("close audit log");
        throw new Exception("audit flush failed");
    }
}

public class Main {
    static void book(String slot, boolean fail) throws Exception {
        try (AuditLog log = new AuditLog(); SlotLock lock = new SlotLock(slot)) {
            log.write("booking " + slot);
            if (fail) throw new IllegalStateException("payment declined");
            log.write("booked " + slot);
        }
    }

    public static void main(String[] args) {
        try {
            book("DrRao-10:00", true);
        } catch (Exception e) {
            System.out.println("Primary: " + e.getMessage());
            for (Throwable s : e.getSuppressed()) System.out.println("Suppressed: " + s.getMessage());
        }
    }
}
```

```output
open audit log
lock DrRao-10:00
audit: booking DrRao-10:00
unlock DrRao-10:00
close audit log
Primary: payment declined
Suppressed: audit flush failed
```

The lock is released even though the body threw, resources close in reverse order (lock first, then log), and the failing `close()` is recorded as suppressed instead of masking the real error. This is Java's equivalent of RAII.

## Diagram

```mermaid
sequenceDiagram
    participant C as Main.book
    participant L as AuditLog
    participant K as SlotLock
    C->>L: new AuditLog()
    C->>K: new SlotLock(slot)
    C->>L: write("booking ...")
    Note over C: body throws IllegalStateException
    C->>K: close() prints unlock
    C->>L: close() throws Exception
    Note over C: close error added via addSuppressed
```

Try-with-resources in `book` opens `AuditLog` then `SlotLock`, and closes them in reverse order even when the body fails, keeping the body's exception as the primary one.

## When to use it and when not to

| Technique | Use when | Avoid when |
|---|---|---|
| Overloaded constructors with `this(...)` | Two or three common ways to build an object | Many optional parameters: use a Builder |
| Static factory methods | You want names (`followUp`), caching or subtype choice | Frameworks need a public no-arg constructor |
| try-with-resources | Anything holding files, sockets, locks, connections | Plain objects with no external resources |
| `PhantomReference` cleaner | Safety net for native resources if `close` is forgotten | As the primary cleanup mechanism |
| `finalize()` | Never in new code | Always |

Trade-off: constructor validation makes objects safe but can make tests verbose, since every test must build a valid object. That is usually the right cost; test data builders or factory helpers in the test code fix the verbosity without weakening production rules.

## Real-world usage

- **JDBC**: `Connection`, `Statement` and `ResultSet` all implement `AutoCloseable`, so the standard pattern is a single try-with-resources that closes them in reverse order.
- **`java.util.concurrent.ExecutorService`** is not `AutoCloseable` in Java 8, so the idiom is `shutdown()` in a `finally` block followed by `awaitTermination(...)`; forgetting it leaves non-daemon worker threads that keep the JVM running.
- **`java.nio.file.Files.lines(path)`** returns a `Stream` backed by an open file, and its documentation says to use it in try-with-resources so the file is closed.
- **`java.util.concurrent.locks.Lock`** is *not* `AutoCloseable`, so the idiom is `lock.lock(); try { ... } finally { lock.unlock(); }`.
- **`Runtime.getRuntime().addShutdownHook(thread)`** lets an application release resources when the JVM shuts down normally, the process-level counterpart of `close()`; like `finalize()`, it is not guaranteed to run if the process is killed hard.

## In an LLD interview

Construction and cleanup show up in quieter parts of most designs:

- **Hotel booking / BookMyShow:** a `Booking` constructor validates dates, guest count and room or seat IDs so no invalid booking can exist; a static factory such as `Booking.hold(...)` names the creation path.
- **Parking lot:** a `Ticket` is created with an entry time and spot in its constructor and never changes those fields; `ParkingLot` creates tickets only through one method that also occupies the spot.
- **Rate limiter / connection pool:** a pooled connection or lease implements `AutoCloseable`, so `try (Lease lease = pool.acquire())` guarantees it is returned even when the caller fails.

**What to say:** "Every entity validates its invariants in one canonical constructor, and other constructors or named factories delegate to it, so there is no way to build an invalid object. For many optional fields I use a builder. Anything that holds a lock, connection or file implements AutoCloseable and is used with try-with-resources; I never rely on the garbage collector or finalize for cleanup."

**Red flags interviewers notice:**

- Constructors that perform network or database calls.
- Objects created with a no-arg constructor and then a series of setters to become valid.
- `lock()` without a `finally` that unlocks.
- Mentioning `finalize()` as a cleanup mechanism.

## Common mistakes

- **Duplicating validation across constructors.** Fix: chain to one canonical constructor.
- **Calling overridable methods from a constructor.** The subclass override runs before the subclass's fields are assigned. Fix: call only private or final methods.
- **Doing heavy work in constructors.** Network calls or file reads make objects hard to test and failures hard to handle. Fix: inject dependencies or use a factory method.
- **Letting `this` escape during construction**, for example registering a listener, so another thread may see a half-built object. Fix: register after construction; see [Object Lifecycle](#object-lifecycle).
- **Relying on GC or `finalize` to release resources.** Fix: use `close()` with try-with-resources.
- **Swallowing exceptions in `close()`.** Fix: let them propagate; try-with-resources records them as suppressed.
- **Boolean flag parameters to pick a variant.** `new Appointment(p, d, h, true)` is unreadable. Fix: a named static factory or an enum parameter.

## Interview questions

**Q: Does Java have destructors?**
No. Memory is reclaimed by the garbage collector at an unpredictable time, so Java uses explicit cleanup: implement `AutoCloseable` and use try-with-resources. `finalize()` was meant to play that role but is unreliable, and later Java versions deprecated it.

**Q: Why should you not rely on `finalize()`?**
There is no guarantee when or whether it runs, it runs on an arbitrary thread, it can resurrect objects, and it adds GC overhead and security risks. Those problems are why later Java versions deprecated it and marked it for removal.

**Q: What is constructor chaining?**
One constructor calling another with `this(...)` in the same class, or a parent constructor with `super(...)`. It lets all paths share one place for validation and initialisation.

**Q: What is the order of initialisation when creating a subclass object?**
Static initialisers of parent then child run once when the classes initialise. For each object, fields start at default values, the parent constructor completes first, then the child's field initialisers and instance blocks run in textual order, then the child's constructor body.

**Q: What are suppressed exceptions?**
When the body of a try-with-resources throws and `close()` also throws, the close exception is attached to the primary one via `addSuppressed`. You can read them with `getSuppressed()`, so no error is lost.

**Q: Constructor or static factory method?**
Factories can have descriptive names, return cached instances or subtypes, and avoid confusing overloads. Constructors are simpler and are what subclasses must call. `Optional.of`, `Integer.valueOf` and `EnumSet.of` are standard factories.

**Q: What is a private constructor for?**
It stops code outside the class from calling `new`. Utility classes such as `java.util.Collections` use one so they can never be instantiated, and classes with static factories use one so every instance goes through a named, validated creation path.

**Q: Follow-up: must `super(...)` be the first statement in a constructor?**
Yes in Java 8: an explicit `this(...)` or `super(...)` call must be the first statement, and the compiler inserts `super()` there if you write none. To validate or compute an argument first, call a static helper inside the argument list, such as `super(requirePositive(nights))`; a static method cannot touch the half-built `this`, which is exactly why it is allowed there. (Java 25 later relaxed this rule.)

**Q: Follow-up: why doesn't `java.util.concurrent.locks.ReentrantLock` work in try-with-resources?**
`Lock` does not implement `AutoCloseable`, so it cannot be declared as a resource. The idiom is `lock.lock()` followed by `try { ... } finally { lock.unlock(); }`. Some teams wrap it in a tiny `AutoCloseable` adapter to get try-with-resources syntax.

## Practice

A hotel issues digital key cards. Model an immutable `Stay` class whose constructor rejects non-positive nights and blank room numbers, and a static factory `Stay.weekend(room)` for a 2-night stay. Then write a `KeyCard` class implementing `AutoCloseable` that prints when it is activated and deactivated. Show that a key card is deactivated even if the guest's checkout throws an exception.

**Hint:** Activate in the `KeyCard` constructor and deactivate in `close()`; wrap usage in try-with-resources and catch the exception outside it.

<details>
<summary>Show solution</summary>

The `Stay` constructor guarantees no invalid `Stay` exists, and the named factory reads better than `new Stay(room, 2)`. `KeyCard` follows the RAII idea: it acquires access in its constructor and try-with-resources guarantees `close()` releases it.

```java
final class Stay {
    private final String room;
    private final int nights;

    Stay(String room, int nights) {
        if (room == null || room.trim().isEmpty()) throw new IllegalArgumentException("room required");
        if (nights <= 0) throw new IllegalArgumentException("nights must be positive");
        this.room = room;
        this.nights = nights;
    }
    static Stay weekend(String room) { return new Stay(room, 2); }
    String room() { return room; }
    int nights() { return nights; }
}

class KeyCard implements AutoCloseable {
    private final String room;
    KeyCard(Stay stay) {
        this.room = stay.room();
        System.out.println("key active for room " + room + ", " + stay.nights() + " nights");
    }
    void open() { System.out.println("door " + room + " opened"); }
    @Override public void close() { System.out.println("key deactivated for room " + room); }
}

public class Main {
    static void stayAndCheckout(Stay stay, boolean minibarDispute) {
        try (KeyCard card = new KeyCard(stay)) {
            card.open();
            if (minibarDispute) throw new IllegalStateException("checkout blocked: minibar dispute");
            System.out.println("checkout complete");
        }
    }

    public static void main(String[] args) {
        stayAndCheckout(Stay.weekend("304"), false);
        try {
            stayAndCheckout(new Stay("512", 3), true);
        } catch (IllegalStateException e) {
            System.out.println("Error: " + e.getMessage());
        }
        try {
            new Stay("101", 0);
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }
}
```

```output
key active for room 304, 2 nights
door 304 opened
checkout complete
key deactivated for room 304
key active for room 512, 3 nights
door 512 opened
key deactivated for room 512
Error: checkout blocked: minibar dispute
Rejected: nights must be positive
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Constructor job | Establish invariants, nothing else heavy |
| Chaining | Delegate with `this(...)` or `super(...)` to one canonical constructor |
| First statement | `this(...)`/`super(...)` must come first; validate early via a static helper in the argument list |
| Init order | Defaults, parent constructor, child fields, child body |
| Destructors | Not in Java; C++ has deterministic ones (RAII) |
| Cleanup | `AutoCloseable` plus try-with-resources |
| Close order | Reverse of declaration, errors become suppressed |
| finalize | Never use it; a phantom-reference cleaner only as backstop |

## Quiz

```quiz
[
  {"q": "Why should overloaded constructors delegate to one canonical constructor with this(...)?", "options": ["It makes objects immutable automatically", "So validation and initialisation live in one place", "Because Java forbids more than one constructor body", "It speeds up garbage collection"], "answer": 1, "why": "Chaining ensures every creation path runs the same checks, so none can be skipped."},
  {"q": "In try (A a = new A(); B b = new B()) { ... }, in which order are resources closed?", "options": ["a then b", "Random order", "Only the one that threw", "b then a"], "answer": 3, "why": "Resources are closed in reverse order of declaration."},
  {"q": "What is the recommended way to release a file handle in Java?", "options": ["Implement AutoCloseable and use try-with-resources", "Override finalize()", "Call System.gc()", "Set the reference to null"], "answer": 0, "why": "try-with-resources guarantees close() runs deterministically, even on exceptions."},
  {"q": "A parent constructor calls describe(), which the child overrides to print its own final field `name` set in the child constructor. What is printed?", "options": ["The child's name", "null", "A compile error", "The parent's name"], "answer": 1, "why": "The parent constructor runs before the child's fields are assigned, but dynamic dispatch still calls the child's override."},
  {"q": "In Java 8, how can a subclass validate an argument before the parent constructor runs?", "options": ["Put an if statement before super(...)", "Call an instance method of this before super(...)", "Pass the argument through a static helper inside super(...), such as super(requireValid(x))", "It cannot; validation must wait until after super(...)"], "answer": 2, "why": "super(...) must be the first statement, but its arguments are evaluated first, and a static helper there cannot touch the half-built this."}
]
```
