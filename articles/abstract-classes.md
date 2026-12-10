---
title: Abstract Classes
importance: Medium
minutes: 15
summary: When to choose an abstract class over an interface, how abstract and concrete members combine, and the skeletal-implementation pattern in the JDK.
---

> **In one line:** An abstract class is a partially built class that cannot be instantiated on its own; it holds shared state and code and leaves specific steps for subclasses to fill in.

> **Analogy:** An abstract class is like a pre-printed exam answer booklet: the school's name, the rules, the page numbering and the grading box are already printed, and each blank section must be filled in by the student. Nobody hands in an empty booklet as a finished paper. The analogy breaks slightly because Java will not even let you hand it in: an abstract class with an unfilled section simply does not compile into a usable object.

A hotel booking system has a `Room` base class with a `nightlyRate()` method that returns 0 "to be overridden". A new developer adds a booking screen for a pop-up "Event Room" and, under deadline pressure, creates it with `new Room(...)`. The class compiles, the booking goes through, and the guest stays three nights for free. The base class was never meant to exist on its own, but nothing in the code said so. Marking it `abstract` would have made that mistake impossible to compile.

## The idea

Declaring a class `abstract` does two things:

1. It **forbids** `new Room(...)`. Only concrete subclasses can be instantiated.
2. It **allows** `abstract` methods: declarations without a body that every concrete subclass must implement.

Everything else a normal class can do, an abstract class can do too: fields, constructors, concrete methods, static members, nested types, any access level, even a `main` method. That combination of *state plus partial behaviour plus required hooks* is what sets it apart from an [interface](#interfaces).

| Feature | Abstract class | Interface |
|---|---|---|
| Instance fields | Yes | No (constants only) |
| Constructors | Yes, run via `super(...)` | No |
| How many per class | Exactly one parent | Many |
| Method bodies | Any | `default` and `static` only (Java 8) |
| Non-public members | Yes (`protected`, package-private) | None: every member is public (Java 8) |
| Best for | Shared skeleton of closely related classes | Capabilities across unrelated classes |

### Three kinds of methods in an abstract class

A well-designed abstract class usually mixes three kinds of methods, and naming them clearly is a strong interview move:

- **Template (final) methods** that fix the algorithm and the invariants: `quote()` below. Making them `final` guarantees no subclass can skip validation or tax.
- **Abstract methods** (primitive operations) that each subclass must supply: `nightlyRate()`, `type()`.
- **Hooks**: concrete methods with a sensible default that subclasses *may* override: `weekendSurchargePercent()`.

This is the [Template Method](#template-method) pattern, and it is the most common reason abstract classes exist.

> **Key insight:** An abstract class lets the parent say "I own the order of steps and the rules; you own the details." An interface cannot do that, because it cannot hold state and cannot make a method final. If you need that guarantee, the abstract class is the right tool.

### Abstract classes after Java 8

Since interfaces gained `default` methods, the line has blurred: interfaces can now provide behaviour too. What interfaces still cannot do is hold per-instance state, run constructor validation, declare `private`, `protected` or package-private methods (in Java 8 every interface method is public), or mark a method `final`. So the modern decision rule is simple: if the shared code needs fields or protected hooks, use an abstract class; if it is pure behaviour built on other interface methods, a default method is enough.

### The skeletal implementation pattern

The JDK pairs an interface (`List`) with an abstract class (`AbstractList`). Callers depend on the interface; implementers can extend the abstract class to avoid boilerplate, or implement the interface directly if they need a different parent. An abstract class may implement an interface *partially*: it can leave interface methods unimplemented, and only the first concrete subclass must fill them in. This gives the flexibility of interfaces with the convenience of shared code, and it is a strong answer when an interviewer asks "interface or abstract class?": often both.

> **Watch out:** "Abstract classes cannot be instantiated" has a twist: `new Room("X", 2) { ... }` with a body *does* compile if the body implements every abstract method, because it creates an anonymous concrete subclass. Interviewers sometimes use this to check whether you understand what "cannot be instantiated" really means.

### Rules the compiler enforces

- A class with at least one abstract method must itself be declared `abstract`.
- Abstract methods cannot be `private`, `static` or `final`, since each of those prevents overriding.
- A concrete subclass must implement every inherited abstract method; an abstract subclass may defer some.
- Constructors cannot be abstract, but they run as part of every subclass construction, top-down.

> **Interview tip:** When an interviewer asks you to compare abstract classes and interfaces, finish with a recommendation, not a table: "I default to an interface for the contract callers see, and add an abstract base class only when implementations share state or a fixed algorithm."

## How it works in code

### Before: a concrete base with placeholder behaviour

```java
class Room {
    final String number;
    Room(String number) { this.number = number; }
    long nightlyRate() { return 0; } // rupees; "subclasses will override"
    long total(int nights) { return nightlyRate() * nights * 112 / 100; } // plus 12% tax
}

class DeluxeRoom extends Room {
    DeluxeRoom(String n) { super(n); }
    @Override long nightlyRate() { return 4000; }
}

class SuiteRoom extends Room {
    SuiteRoom(String n) { super(n); }
    long nightlyRat() { return 9000; } // typo: does not override
}

public class Main {
    public static void main(String[] args) {
        Room[] rooms = { new DeluxeRoom("201"), new SuiteRoom("501"), new Room("EVT-1") };
        for (Room r : rooms) {
            System.out.println("Room " + r.number + ", 3 nights: Rs " + r.total(3));
        }
    }
}
```

```output
Room 201, 3 nights: Rs 13440
Room 501, 3 nights: Rs 0
Room EVT-1, 3 nights: Rs 0
```

Two rooms are free: the suite because of a typo the compiler couldn't catch, and the event room because the base class could be instantiated.

### After: an abstract base that enforces the contract

```java
import java.util.*;

abstract class Room {
    private static final int TAX_PERCENT = 12;
    private final String number;
    private final int capacity;

    protected Room(String number, int capacity) {
        if (capacity <= 0) throw new IllegalArgumentException("capacity must be positive");
        this.number = number;
        this.capacity = capacity;
    }

    protected abstract long nightlyRate();   // whole rupees
    protected abstract String type();

    // hook with a sensible default
    protected int weekendSurchargePercent() { return 10; }

    // returns paise; money stays in long, never double
    public final long quote(int nights, int weekendNights, int guests) {
        if (guests > capacity) throw new IllegalArgumentException(type() + " " + number + " fits " + capacity);
        long base = nightlyRate() * 100 * nights;
        long surcharge = nightlyRate() * weekendNights * weekendSurchargePercent(); // rupees x percent = paise
        long beforeTax = base + surcharge;
        return (beforeTax * (100 + TAX_PERCENT) + 50) / 100;                       // rounded to the nearest paisa
    }

    public String number() { return number; }
}

class DeluxeRoom extends Room {
    DeluxeRoom(String n) { super(n, 2); }
    @Override protected long nightlyRate() { return 4000; }
    @Override protected String type() { return "Deluxe"; }
}

class Suite extends Room {
    Suite(String n) { super(n, 4); }
    @Override protected long nightlyRate() { return 9000; }
    @Override protected String type() { return "Suite"; }
    @Override protected int weekendSurchargePercent() { return 25; }
}

class EventRoom extends Room {
    EventRoom(String n) { super(n, 40); }
    @Override protected long nightlyRate() { return 15000; }
    @Override protected String type() { return "Event"; }
    @Override protected int weekendSurchargePercent() { return 0; }
}

public class Main {
    public static void main(String[] args) {
        List<Room> rooms = Arrays.asList(new DeluxeRoom("201"), new Suite("501"), new EventRoom("EVT-1"));
        for (Room r : rooms) {
            long paise = r.quote(3, 1, 2);
            System.out.printf("Room %s, 3 nights (1 weekend), 2 guests: Rs %d.%02d%n", r.number(), paise / 100, paise % 100);
        }
        try {
            rooms.get(0).quote(2, 0, 3);
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        // new Room("X", 1);  -> compile error: Room is abstract; cannot be instantiated
    }
}
```

```output
Room 201, 3 nights (1 weekend), 2 guests: Rs 13888.00
Room 501, 3 nights (1 weekend), 2 guests: Rs 32760.00
Room EVT-1, 3 nights (1 weekend), 2 guests: Rs 50400.00
Rejected: Deluxe 201 fits 2
```

The base class holds the shared state (number, capacity), validates it once in its constructor, and owns the pricing algorithm in a `final` method. Subclasses must supply `nightlyRate()` and `type()`; forgetting one, or misspelling it, is now a compile error ("is not abstract and does not override abstract method"). `weekendSurchargePercent()` is a concrete hook with a default that only some subclasses change.

Notice the constructor is `protected`: it can only be called through `super(...)`, which documents intent even though `abstract` already blocks direct instantiation. Note also that `quote` calls the abstract methods, but the constructor does not; calling them from the constructor would run subclass code before the subclass is initialised.

## Diagram

```mermaid
classDiagram
    class Room {
        <<abstract>>
        -String number
        -int capacity
        +quote(nights, weekendNights, guests) long
        +number() String
        #nightlyRate() long*
        #type() String*
        #weekendSurchargePercent() int
    }
    class DeluxeRoom {
        #nightlyRate() long
        #type() String
    }
    class Suite {
        #nightlyRate() long
        #type() String
        #weekendSurchargePercent() int
    }
    class EventRoom {
        #nightlyRate() long
        #type() String
        #weekendSurchargePercent() int
    }
    Room <|-- DeluxeRoom
    Room <|-- Suite
    Room <|-- EventRoom
```

Abstract methods (marked with `*`) must be implemented by each room type, the `weekendSurchargePercent` hook is overridden only where it differs, and `quote` stays fixed in the parent.

## When to use it and when not to

| Use an abstract class when | Use an interface (or composition) when |
|---|---|
| Subclasses share fields and constructor validation | Types share only a capability, not state |
| There is a fixed algorithm with variable steps | A class needs several roles at once |
| You need protected or package-private hooks | Implementations come from unrelated hierarchies |
| The hierarchy is closely related and owned by you | Behaviour should be swappable at runtime |

Trade-off: an abstract class uses up the subclass's single `extends` slot and couples subclasses to its internals, so changes to the base ripple into every room type. If you expect implementations from other teams or libraries, publish an interface and offer the abstract class as an optional skeleton. If the varying step is likely to be swapped at runtime (seasonal pricing), pass it in as a [Strategy](#strategy) object instead of a subclass; [Inheritance vs Composition (when to use what)](#inheritance-vs-composition-when-to-use-what) covers that choice in depth.

## Real-world usage

- **`java.util.AbstractList`, `AbstractMap`, `AbstractSet`**: implement a few primitive methods (`get` and `size` for an unmodifiable list) and inherit the rest of the large collection interface.
- **`java.io.InputStream`**: subclasses implement the abstract `read()`; the class provides `read(byte[])`, `read(byte[], int, int)` and `skip` on top of it.
- **`java.lang.Number`**: the abstract parent of `Integer`, `Long`, `BigDecimal` and others, declaring `intValue()`, `doubleValue()` and friends.
- **`java.util.TimerTask`**: an abstract class implementing `Runnable`; you implement `run()` and inherit `cancel()` and `scheduledExecutionTime()`, which work on state the base class keeps for `java.util.Timer`.
- **`java.util.concurrent.locks.AbstractQueuedSynchronizer`**: the skeleton behind `ReentrantLock`, `Semaphore` and `CountDownLatch`; subclasses override protected hooks such as `tryAcquire` and `tryRelease`, while the base class owns the queue of waiting threads.

## In an LLD interview

Abstract classes appear wherever several types share state and a fixed flow:

- **Hotel booking:** an abstract `Room` with shared number, capacity and a final pricing method, exactly as above; room types supply rates.
- **Logger framework:** an abstract `Appender` that owns level filtering and formatting in a final `append`, with `write` left abstract for console, file and remote appenders.
- **Vending machine or ATM:** an abstract `State` base class can hold a reference to the machine and provide default "invalid operation" responses for every event, so each concrete state only overrides the events it handles.

**What to say:** "Callers see an interface, or the abstract type directly if the hierarchy is closed. The abstract base holds the shared fields, validates them in a protected constructor, and fixes the algorithm in a final method, so no subclass can skip a rule. Subclasses implement a small number of abstract steps, and optional variation goes through hooks with defaults. If a step needs to change at runtime, I extract it as a strategy instead."

**Red flags interviewers notice:**

- A concrete base class with methods returning 0 or `null` "to be overridden".
- An abstract class with no state and no shared code (should be an interface).
- Abstract classes used for capabilities, blocking classes from extending what they really are.
- Eight or more hooks, making it unclear which combinations are valid.

## Common mistakes

- **Concrete base classes with dummy methods.** Returning 0 or `null` "to be overridden" invites the instantiation and typo bugs shown above. Fix: declare the class and the methods `abstract`.
- **Calling abstract methods from the constructor.** The subclass's override runs before its own fields are set (see [Inheritance](#inheritance) for the construction order). Fix: call them from regular methods only.
- **Abstract classes with no abstract methods and no shared state.** Fix: if nothing is shared, an interface is simpler.
- **Using abstract classes for capabilities.** `abstract class Printable` stops a `Report` from also extending `Document`. Fix: use an interface.
- **Too many hooks.** Subclasses can combine eight overridable steps into invalid states. Fix: keep hooks few and purposeful, and make the template method `final`.
- **Public constructors on abstract classes.** Harmless but misleading. Fix: make them `protected` to state intent.

## Interview questions

**Q: Can an abstract class have a constructor, and why, if it can't be instantiated?**
Yes. The constructor runs when a subclass is created, via `super(...)`, and initialises and validates the shared fields. That is one of the main reasons to choose an abstract class over an interface.

**Q: Can an abstract class have no abstract methods?**
Yes. Marking it `abstract` still prevents direct instantiation, which is useful for a base class that only makes sense when specialised. `java.awt.event.KeyAdapter` is an example: all its methods have empty bodies, but it is abstract because you are meant to subclass it and override only the events you care about.

**Q: Must a subclass implement every abstract method?**
A concrete subclass must. A subclass that is itself declared `abstract` may leave some unimplemented for its own subclasses.

**Q: When would you choose an abstract class over an interface?**
When implementations share state and initialisation logic, when you want non-public hooks, or when you want to fix an algorithm in a `final` method. Otherwise prefer an interface, possibly with an abstract skeletal class beside it.

**Q: Can an abstract method be private, static or final?**
No. `private` and `final` methods can't be overridden, and `static` methods aren't dispatched by instance, so each combination with `abstract` is a compile error.

**Q: What is the skeletal implementation pattern?**
Pair an interface with an abstract class that implements most of it in terms of a few primitive methods, like `List` with `AbstractList`. Clients depend on the interface; implementers extend the skeleton for convenience or implement the interface directly if they need a different parent.

**Q: Can an abstract class implement an interface without implementing its methods?**
Yes. An abstract class may leave any interface methods unimplemented; the obligation passes to the first concrete subclass. This is exactly how skeletal implementations implement part of a large interface.

**Q: Follow-up: `new Room("X", 2) { protected long nightlyRate() { return 1; } protected String type() { return "Temp"; } }` compiles. Doesn't that contradict "abstract classes can't be instantiated"?**
No. The braces define an anonymous concrete subclass of `Room`, and it is that subclass which is instantiated. The abstract class itself still never exists as a direct instance, and the anonymous class must implement every abstract method or it will not compile.

**Q: Follow-up: since interfaces have default methods now, why not replace every abstract class with an interface?**
Interfaces still cannot hold instance fields, run constructor validation, declare private, protected or package-private methods, or make a method final. If the shared code depends on state, or the base must guarantee an algorithm cannot be bypassed, an abstract class is still required.

## Practice

Design the core of a logging framework. Create an abstract `Appender` with a minimum level (`DEBUG < INFO < WARN < ERROR`) set in its constructor. A `final append(level, message)` method must drop messages below the minimum level and format accepted ones as `[LEVEL] message` before calling an abstract `write(String line)`. Add a `format` hook that subclasses may override. Implement `ConsoleAppender` and a `MemoryAppender` that keeps lines in a list and upper-cases ERROR messages through the hook.

**Hint:** Put the levels in an enum and compare them with `compareTo` or `ordinal()`.

<details>
<summary>Show solution</summary>

`Appender` owns the filtering rule and the call order, so no subclass can forget to filter. Subclasses only decide where a line goes, and one of them customises formatting through the hook.

```java
import java.util.*;

enum Level { DEBUG, INFO, WARN, ERROR }

abstract class Appender {
    private final Level minimum;

    protected Appender(Level minimum) { this.minimum = Objects.requireNonNull(minimum); }

    public final void append(Level level, String message) {
        if (level.compareTo(minimum) < 0) return;
        write(format(level, message));
    }

    protected String format(Level level, String message) { return "[" + level + "] " + message; }

    protected abstract void write(String line);
}

class ConsoleAppender extends Appender {
    ConsoleAppender(Level minimum) { super(minimum); }
    @Override protected void write(String line) { System.out.println("console " + line); }
}

class MemoryAppender extends Appender {
    private final List<String> lines = new ArrayList<>();
    MemoryAppender(Level minimum) { super(minimum); }
    @Override protected String format(Level level, String message) {
        String base = super.format(level, message);
        return level == Level.ERROR ? base.toUpperCase() : base;
    }
    @Override protected void write(String line) { lines.add(line); }
    List<String> lines() { return Collections.unmodifiableList(new ArrayList<>(lines)); }
}

public class Main {
    public static void main(String[] args) {
        ConsoleAppender console = new ConsoleAppender(Level.INFO);
        MemoryAppender memory = new MemoryAppender(Level.WARN);
        List<Appender> appenders = Arrays.asList(console, memory);

        String[][] events = { {"DEBUG", "cache warmed"}, {"INFO", "order placed"},
                              {"WARN", "payment slow"}, {"ERROR", "payment failed"} };
        for (String[] e : events) {
            for (Appender a : appenders) a.append(Level.valueOf(e[0]), e[1]);
        }
        System.out.println("memory " + memory.lines());
    }
}
```

```output
console [INFO] order placed
console [WARN] payment slow
console [ERROR] payment failed
memory [[WARN] payment slow, [ERROR] PAYMENT FAILED]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Cannot instantiate | `new` only on concrete subclasses (anonymous ones count) |
| Can hold | Fields, constructors, concrete and abstract methods |
| Abstract method | No body; cannot be private, static or final |
| Method kinds | Final template, abstract steps, optional hooks |
| One parent | Uses the single `extends` slot |
| Versus interface | Needed for state, constructors, protected hooks, final methods |
| JDK examples | AbstractList, InputStream, Number, KeyAdapter |
| Best of both | Interface for callers, abstract class for implementers |

## Quiz

```quiz
[
  {"q": "What is the main reason an abstract class has a constructor?", "options": ["To allow new AbstractClass()", "To initialise and validate shared fields when a subclass is created", "To make it a singleton", "Java requires one in every class body"], "answer": 1, "why": "Subclass constructors call super(...), which runs the abstract class's initialisation."},
  {"q": "Which modifier combination compiles?", "options": ["abstract private void f();", "abstract static void f();", "protected abstract void f();", "abstract final void f();"], "answer": 2, "why": "protected abstract is fine; private, static and final all prevent overriding."},
  {"q": "In the JDK, which is an abstract class that offers a skeleton for an interface?", "options": ["AbstractList for List", "ArrayList for List", "Runnable for Thread", "String for CharSequence"], "answer": 0, "why": "AbstractList implements most of List in terms of get and size."},
  {"q": "Which requirement can an abstract class meet but an interface cannot?", "options": ["Providing a method body", "Being implemented by many unrelated classes", "Holding per-instance fields validated in a constructor", "Declaring a static method"], "answer": 2, "why": "Interfaces have no instance fields or constructors; default and static methods already allow bodies."},
  {"q": "`new Room(\"X\", 2) { ... }` compiles even though Room is abstract. Why?", "options": ["Abstract classes can be instantiated with arguments", "The braces create an anonymous concrete subclass that is instantiated", "The compiler ignores abstract for anonymous code", "Room's constructor is public"], "answer": 1, "why": "The anonymous class extends Room and implements its abstract methods, so it is the subclass that gets instantiated."}
]
```
