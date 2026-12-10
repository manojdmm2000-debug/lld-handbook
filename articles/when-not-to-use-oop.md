---
title: When NOT to use OOP
importance: Medium
minutes: 15
summary: The situations where classes, hierarchies and objects add cost without benefit, and simpler alternatives such as plain data, pure functions and utilities.
---

> **In one line:** Object-oriented modelling pays off when there is meaningful state to protect and behaviour that varies; when the problem is a stateless calculation, a data transformation, a short script or a tight numeric loop, plain data and functions are usually simpler and better.

> **Analogy:** You do not hire a building contractor, an architect and a site manager to hang one picture; you use a hammer and a nail. Objects, interfaces and factories are the contractor team: worth every penny for a house, absurd for a picture hook. The analogy breaks when the "picture" quietly becomes a renovation, which is why you add structure when the need appears, not never.

A bank's reporting team needs a monthly statement summary: total credits, total debits, and spend per category for one account. An engineer fresh from design-pattern practice builds a `TransactionProcessor` interface, an abstract `BaseAggregator`, a `CategoryAggregatorFactory` and a `SummaryBuilder`, seven types in all. A teammate writes one method of 15 lines over a list of plain transaction objects. Both print the same numbers. Only one of them can be read in a minute, changed in five, and tested with a single assertion. Knowing when not to reach for objects is part of good low level design, and interviewers notice when a candidate over-models a simple problem.

## The idea

### What OOP is actually for

OOP earns its cost when at least one of these is true:

- There is **state with rules** that must be protected (an account balance that cannot go negative).
- There is **identity and lifecycle** (an order that moves through statuses).
- There is **behaviour that varies** by type, now or with a concrete planned change (different payment methods).
- There is a **boundary** to hide complexity behind a small API (a repository, a client for an external service).

> **Key insight:** Every class, interface and level of inheritance is a cost paid in reading time and indirection. OOP is worth it only when it buys something back: a protected invariant, a hidden complexity, or a cheap future change. If you cannot name what a type buys, it probably buys nothing.

### Situations where objects add little

When none of those holds, classes and hierarchies become ceremony. Common cases:

| Situation | Why OOP adds little | Better fit |
|---|---|---|
| Stateless calculations (tax, interest, distance) | No state to encapsulate | A pure static method or a function |
| Data transformation and reporting | Input data in, summary out | Small immutable data classes plus streams or a loop |
| Short scripts and one-off tools | Lifespan too short for abstraction to pay back | A single procedural file |
| Hot numeric loops (simulations, matrix maths) | Many small objects cost memory and cache locality | Primitive arrays, a struct-of-arrays layout |
| Simple CRUD with no rules | Classes become getter and setter wrappers around rows | Plain DTOs mapped directly |
| Configuration and constants | Nothing to do, only values | Enums, constants, a properties file |
| Glue code between libraries | Behaviour belongs to the libraries | A short function wiring calls |

### The JDK does this too

The Java standard library follows the same rule. `java.lang.Math`, `java.util.Collections`, `java.util.Arrays` and `java.util.Objects` are utility classes of static methods, because a square root or a sort has no state to own. Plain data gets the same treatment: a small final class with `final` fields and a constructor is enough, with no behaviour it has no use for. (Newer Java versions add `record` for exactly this; in Java 8 you write those few lines by hand, as the code below does.)

### A quick decision check

Before creating a class for a new piece of logic, ask in order: does it hold state with rules? Does it have identity or a lifecycle? Does its behaviour vary by type today or with a concrete planned change? Does it hide a messy boundary? If every answer is no, start with plain data and functions. If one becomes yes later, extract a class then; refactoring a small function into a class is cheap.

### "Not OOP" is not "no design"

You still name things well, separate concerns ([Separation of Concerns](#separation-of-concerns)), keep functions small, validate input and pick the right data types. In the statement example, the most important decision is storing money in paise as a `long`, not any class structure. For the wider comparison of styles see [Functional Design vs Object-Oriented Design](#functional-design-vs-object-oriented-design).

> **Interview tip:** When you choose a plain function in an LLD round, say why in one sentence: "This is a stateless calculation over immutable data, so I am keeping it as a pure function; if partners need different formats later, that is where an interface would go." It shows judgment rather than laziness.

## How it works in code

The over-modelled version of the statement summary. Every arrow in it is technically "good OOP", yet together they bury a 15-line calculation.

```java
import java.util.*;

final class Txn {                                       // negative amount = debit
    final String date, category;
    final long amountPaise;
    Txn(String date, String category, long amountPaise) {
        this.date = date; this.category = category; this.amountPaise = amountPaise;
    }
}

interface TransactionProcessor { void process(Txn t); }

abstract class BaseAggregator implements TransactionProcessor {
    protected long credits, debits;
    public void process(Txn t) { if (t.amountPaise >= 0) credits += t.amountPaise; else debits -= t.amountPaise; onTxn(t); }
    protected abstract void onTxn(Txn t);
}

class CategoryAggregator extends BaseAggregator {
    final Map<String, Long> spend = new TreeMap<>();
    protected void onTxn(Txn t) { if (t.amountPaise < 0) spend.merge(t.category, -t.amountPaise, Long::sum); }
}

class CategoryAggregatorFactory { static BaseAggregator create() { return new CategoryAggregator(); } }

class SummaryBuilder {
    private BaseAggregator agg;
    SummaryBuilder withAggregator(BaseAggregator a) { this.agg = a; return this; }
    String build() {
        return "credits=" + agg.credits + " debits=" + agg.debits + " spend=" + ((CategoryAggregator) agg).spend;
    }
}

class StatementEngine {
    private final List<TransactionProcessor> processors = new ArrayList<>();
    void register(TransactionProcessor p) { processors.add(p); }
    void run(List<Txn> txns) { txns.forEach(t -> processors.forEach(p -> p.process(t))); }
}

public class Main {
    public static void main(String[] args) {
        List<Txn> txns = Arrays.asList(
            new Txn("2026-11-01", "salary", 8_500_000), new Txn("2026-11-03", "groceries", -342_050),
            new Txn("2026-11-07", "rent", -2_500_000), new Txn("2026-11-12", "groceries", -118_000),
            new Txn("2026-11-20", "refund", 49_900), new Txn("2026-11-25", "dining", -86_000));

        BaseAggregator agg = CategoryAggregatorFactory.create();
        StatementEngine engine = new StatementEngine();
        engine.register(agg);
        engine.run(txns);
        System.out.println(new SummaryBuilder().withAggregator(agg).build());
    }
}
```

```output
credits=8549900 debits=3046050 spend={dining=86000, groceries=460050, rent=2500000}
```

Note the downcast in `SummaryBuilder`, the mutable counters in an abstract base, and a factory that only calls `new`. None of these classes protects an invariant or hides a real variation. Running the engine twice on the same aggregator would also double every number, a bug that exists only because of the mutable state the design introduced.

> **Watch out:** The downcast `(CategoryAggregator) agg` is the clearest smell here. When a design has to cast to reach its own data, the abstraction is in the wrong place, and a `ClassCastException` is waiting for the first new aggregator.

Here is the same feature as data plus one pure function.

```java
import java.util.*;
import java.util.stream.*;

final class Txn {                                       // negative amount = debit
    final String date, category;
    final long amountPaise;
    Txn(String date, String category, long amountPaise) {
        this.date = date; this.category = category; this.amountPaise = amountPaise;
    }
}
final class Summary {
    final long credits, debits;
    final Map<String, Long> spendByCategory;
    Summary(long credits, long debits, Map<String, Long> spendByCategory) {
        this.credits = credits; this.debits = debits;
        this.spendByCategory = Collections.unmodifiableMap(new TreeMap<>(spendByCategory));   // defensive copy
    }
}

public class Main {
    static Summary summarize(List<Txn> txns) {
        long credits = txns.stream().mapToLong(t -> t.amountPaise).filter(a -> a > 0).sum();
        long debits = -txns.stream().mapToLong(t -> t.amountPaise).filter(a -> a < 0).sum();
        Map<String, Long> spend = txns.stream()
            .filter(t -> t.amountPaise < 0)
            .collect(Collectors.groupingBy(t -> t.category, TreeMap::new,
                     Collectors.summingLong(t -> -t.amountPaise)));
        return new Summary(credits, debits, spend);
    }

    static String rupees(long paise) { return String.format("%d.%02d", paise / 100, paise % 100); }

    public static void main(String[] args) {
        List<Txn> txns = Arrays.asList(
            new Txn("2026-11-01", "salary", 8_500_000), new Txn("2026-11-03", "groceries", -342_050),
            new Txn("2026-11-07", "rent", -2_500_000), new Txn("2026-11-12", "groceries", -118_000),
            new Txn("2026-11-20", "refund", 49_900), new Txn("2026-11-25", "dining", -86_000));

        Summary s = summarize(txns);
        System.out.println("Credits: " + rupees(s.credits) + "  Debits: " + rupees(s.debits));
        s.spendByCategory.forEach((cat, amt) -> System.out.println("  " + cat + ": " + rupees(amt)));

        // Testing is a single assertion on a value:
        System.out.println("Test passes: " + (summarize(Collections.singletonList(new Txn("d", "x", -500))).debits == 500));
    }
}
```

```output
Credits: 85499.00  Debits: 30460.50
  dining: 860.00
  groceries: 4600.50
  rent: 25000.00
Test passes: true
```

Same numbers, two types instead of seven, no casts, no mutable fields, and testing needs no setup. If a real variation appears later, say, the bank wants pluggable statement formats for several partner banks, that is the moment to introduce an interface. The code above still sits nicely inside an OO service such as a `StatementService`; the point is that the calculation itself does not need objects. Money is kept in paise as a `long` so that no floating-point rounding creeps in, which matters far more than any class hierarchy here.

## Diagram

```mermaid
classDiagram
    class Txn {
        ~date String
        ~category String
        ~amountPaise long
    }
    class Summary {
        ~credits long
        ~debits long
        ~spendByCategory Map
    }
    class Main {
        ~summarize(txns) Summary$
        ~rupees(paise) String$
    }
    Main ..> Txn : reads
    Main ..> Summary : returns
```

The whole final design: two immutable data classes and one pure function that turns a list of `Txn` into a `Summary`, replacing the seven-type version.

## When to use it and when not to

| Skip heavy OOP when | Keep OOP when |
|---|---|
| The logic is a pure calculation or report | Invariants must hold across operations (balances, seat counts) |
| The code is a script or prototype with a short life | The module will grow and many people will change it |
| Performance requires primitive arrays and tight loops | Clarity of the domain model matters more than raw speed |
| Every class would have one method and no fields | Several implementations of a behaviour exist or are concretely planned |

The trade-off: OOP buys protection and extension points at the cost of indirection. If there is nothing to protect and nothing to extend, you pay the cost for nothing. On the other hand, refusing objects where state and rules exist leads to procedural code where any function can corrupt any data, which is worse than mild over-modelling. See [YAGNI (You Aren't Gonna Need It)](#yagni-you-arent-gonna-need-it) and [Overengineering vs Good Design](#overengineering-vs-good-design).

## Real-world usage

- **JDK utility classes:** `java.lang.Math`, `java.util.Arrays`, `java.util.Collections` and `java.util.Objects` are classes of static methods with private constructors (`Math` and `Objects` are also declared `final`), because their operations hold no state.
- **`AbstractMap.SimpleImmutableEntry`:** the JDK's own plain pair of values, an immutable data carrier with `equals`, `hashCode` and `toString` and no behaviour beyond that, often used for report rows and key-value results.
- **`Collectors.groupingBy` and `summingLong`:** the JDK's answer to reporting-style aggregation, used in the example instead of a custom aggregator hierarchy.
- **Primitive streams and arrays:** `IntStream`, `LongStream` and `int[]` avoid boxing in numeric code, which is why performance-sensitive libraries prefer them to collections of wrapper objects.
- **Guava and Apache Commons:** `com.google.common.base.Preconditions` and `org.apache.commons.lang3.StringUtils` are widely used static utility classes, not object models.

## In an LLD interview

- **Splitwise:** the `Group`, `Expense` and `User` objects deserve classes, but "simplify debts" is a pure function over balances; wrapping it in a `DebtSimplifierFactory` is a common over-modelling trap.
- **Parking lot:** the fee calculation for a duration is a stateless function of entry time, exit time and vehicle type, while `ParkingSpot` and `Ticket` need objects because they have state and lifecycle.
- **Logger:** formatting a log line is a pure function; the `Logger` with its level, appenders and thread safety is where objects earn their place.

**What to say:** "I will use classes where there is state with rules or behaviour that varies, such as the `Ticket` lifecycle and the pricing policy. Pure calculations, like turning a duration into a fee for a fixed tariff, I will keep as plain functions over immutable data, because they have nothing to protect. If a second tariff appears, that function becomes one implementation of a `PricingPolicy` interface."

**Red flags interviewers notice:**

- A `Manager`, `Processor` or `Factory` class with one method and no fields.
- Interfaces with exactly one implementation and no stated reason.
- Downcasts needed to reach data the design hid.
- The opposite extreme: entities with invariants replaced by maps and static helpers.

## Common mistakes

- **A class per verb.** `Validator`, `Processor` and `Handler` classes with one method and no state are functions in disguise. Fix: write a method or a lambda.
- **Factories that only call `new`.** Fix: call the constructor until creation logic actually varies or grows complex.
- **Abstract base classes for two lines of shared code.** Inheritance couples subclasses tightly. Fix: share code with a helper function.
- **Wrapping plain data in layers of setters, builders and managers.** Fix: if a type is just data, a final class with final fields and a constructor is enough; stop there.
- **Going too far the other way.** Turning an `Account` with balance rules into a map and static functions removes the only guard on the invariant. Fix: keep objects where rules live.
- **Allocating objects in hot paths without measuring.** Fix: profile first; switch to primitive arrays only where the profiler points.

## Interview questions

**Q: When would you avoid object-oriented modelling?**
When there is no state with rules, no identity or lifecycle, and no varying behaviour: for example, stateless calculations, data transformations and reports, short scripts, and performance-critical numeric code. Plain data and functions are simpler there.

**Q: Isn't a static utility method bad design?**
Not when the method is pure and stateless, like `Math.max` or `Integer.parseInt`. Static methods become a problem when they hide mutable global state or make it impossible to substitute a dependency in tests.

**Q: How does over-modelling show up in an interview?**
Many single-method classes, factories that only call constructors, interfaces with one implementation and no planned variation, downcasts to reach data, and diagrams with more boxes than use cases.

**Q: How do you decide whether to add an interface?**
Add one when there are, or concretely will be, multiple implementations, or when a test needs to substitute a dependency such as a clock or a payment gateway. Otherwise start with a concrete class or function and extract the interface when the need appears.

**Q: Why can many small objects hurt performance?**
Each object has a header and is reached through a reference, so large collections of tiny objects use more memory and are less cache-friendly than primitive arrays. In most business code this does not matter, but in tight numeric loops it can.

**Q: Can you mix OO and non-OO styles in one design?**
Yes, and it is common. Use objects at boundaries and for entities with rules, and pure functions inside them for calculations and transformations.

**Q: Why keep money as a `long` of paise instead of a `double`?**
Binary floating point cannot represent most decimal fractions exactly, so sums of `double` amounts drift by tiny errors. Integer minor units, or `BigDecimal` when you need arbitrary scale, keep money arithmetic exact.

**Q: Follow-up: the interviewer says "now three partner banks need different statement formats". Does your answer change?**
Yes, because a real variation has appeared. The calculation stays a pure function, but formatting becomes a `StatementFormatter` interface with one implementation per bank, chosen by configuration. The change is driven by the requirement, not added in advance.

**Q: Follow-up: is a service class with no fields and only stateless instance methods "not OOP"?**
It is an object, but used as a container for functions so it can be passed in through a constructor and swapped for a fake in tests. That is fine; the value comes from dependency injection and testability, not from encapsulated state. Problems start only if it accumulates mutable fields shared across requests.

## Practice

A school wants a small grades module. Teachers record marks per student and subject until the term is locked; after locking, no marks may be added. Reports must show each student's average and a letter grade (A for 85 and above, B for 70 and above, C otherwise). Decide which parts need an object and which should be plain functions, and implement both in one runnable program.

**Hint:** Only one part has state with a rule (the lock); averages and letter grades are pure calculations over immutable marks.

<details>
<summary>Show solution</summary>

`Gradebook` is an object because it guards a rule: no marks after locking. The report logic, `average` and `letter`, has nothing to protect, so it is a pair of pure static functions over the immutable `Mark` objects the gradebook exposes.

```java
import java.util.*;
import java.util.stream.*;

final class Mark {
    final String student, subject;
    final int score;
    Mark(String student, String subject, int score) {
        this.student = student; this.subject = subject; this.score = score;
    }
}

class Gradebook {
    private final List<Mark> marks = new ArrayList<>();
    private boolean locked;

    void record(String student, String subject, int score) {
        if (locked) throw new IllegalStateException("term is locked");
        if (score < 0 || score > 100) throw new IllegalArgumentException("score out of range: " + score);
        marks.add(new Mark(student, subject, score));
    }
    void lock() { locked = true; }
    List<Mark> marks() { return Collections.unmodifiableList(new ArrayList<>(marks)); }
}

class Reports {
    static Map<String, Double> averages(List<Mark> marks) {
        return marks.stream().collect(Collectors.groupingBy(m -> m.student, TreeMap::new,
            Collectors.averagingInt(m -> m.score)));
    }
    static char letter(double average) {
        return average >= 85 ? 'A' : average >= 70 ? 'B' : 'C';
    }
}

public class Main {
    public static void main(String[] args) {
        Gradebook book = new Gradebook();
        book.record("Anil", "Maths", 92);
        book.record("Anil", "Science", 81);
        book.record("Bina", "Maths", 64);
        book.record("Bina", "Science", 73);
        try { book.record("Bina", "Art", 120); }
        catch (IllegalArgumentException e) { System.out.println("Rejected: " + e.getMessage()); }

        book.lock();
        try { book.record("Anil", "Art", 88); }
        catch (IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }

        Reports.averages(book.marks()).forEach((student, avg) ->
            System.out.printf("%s: average %.1f, grade %c%n", student, avg, Reports.letter(avg)));
    }
}
```

```output
Rejected: score out of range: 120
Rejected: term is locked
Anil: average 86.5, grade A
Bina: average 68.5, grade C
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| OOP pays off for | State with rules, identity, varying behaviour, boundaries |
| Skip it for | Pure calculations, reports, scripts, hot loops, rule-free CRUD |
| JDK precedent | `Math`, `Collections`, `Arrays`, `Objects` are static utilities |
| Plain data | A small final class with final fields |
| Smells | One-method classes, trivial factories, downcasts |
| Add abstraction | When variation is real, not imagined |
| Money | Integer minor units or `BigDecimal`, never `double` |
| Balance | Do not strip objects that guard invariants |

## Quiz

```quiz
[
  {"q": "Which case most clearly does NOT need an object model?", "options": ["An account whose balance must never go negative", "An order that moves through statuses", "Computing total debits and credits from a list of transactions", "Several payment gateways chosen at runtime"], "answer": 2, "why": "A stateless summary over data has no invariant or variation to protect, so a function is enough."},
  {"q": "Why is CategoryAggregatorFactory a smell in the first program?", "options": ["Factories are always wrong", "It only calls a constructor and hides no creation logic or variation", "It is not thread-safe", "Static methods cannot return objects"], "answer": 1, "why": "A factory earns its place only when creation varies or is complex; this one adds indirection only."},
  {"q": "Which is a sign you have gone too far in avoiding OOP?", "options": ["Using small immutable classes for transaction data", "Using a static method for an interest formula", "Using streams to group spend by category", "Replacing an Account class with a map that any function can modify"], "answer": 3, "why": "An account has invariants, and removing the object removes the only guard on them."},
  {"q": "In the grades practice, why is Gradebook a class while letter() is a static function?", "options": ["Gradebook guards a rule (no marks after lock); letter() is a pure calculation", "Static methods are faster", "Classes cannot return chars", "Final classes cannot be stored in lists"], "answer": 0, "why": "Objects earn their place by protecting state with rules; stateless calculations do not need one."},
  {"q": "A design needs a cast like (CategoryAggregator) agg to read its own results. What does that usually indicate?", "options": ["Good use of polymorphism", "The abstraction hides data the caller actually needs, so it is in the wrong place", "A required Java idiom for generics", "Better runtime performance"], "answer": 1, "why": "A downcast to reach your own data shows the chosen supertype does not fit how the code is used."}
]
```
