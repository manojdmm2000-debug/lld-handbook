---
title: When NOT to use Design Patterns
importance: Medium
minutes: 14
summary: How to recognise pattern overuse, the signals that plain code is better, and how to defend a simple design in an interview.
---

> **In one line:** Skip a design pattern when the problem it solves is not actually present, because every pattern adds indirection that someone has to read and maintain.

> **Analogy:** Scaffolding is essential while you build a tall building, but nobody wraps a garden shed in scaffolding "in case it becomes a skyscraper". It costs money, blocks the door and has to be climbed around every day. Patterns are scaffolding for change; put them up where change is happening, and take the shed as it is.

A school's grading module needs one rule: 90 and above is an A, 75 and above a B, 60 a C, anything else an F. A developer fresh from a patterns course builds a `GradeStrategy` interface, a `StandardGradeStrategy`, a `GradeStrategyFactory`, and a `GradeCalculator.Builder` to wire them together. Six types later, the only grading rule is still the one in the first sentence, and a new teammate needs ten minutes to find where "90" lives. Nothing is wrong with any individual pattern here. The mistake is using them where there was no problem to solve.

## The idea

Patterns are answers to specific forces: many variants, frequent change, creation complexity, the need to decouple. When none of those forces exist, a pattern is pure cost. The cost is easy to underestimate because each extra class looks small on its own.

The informal name for this failure is "patternitis", or pattern-driven design: starting from "which pattern can I use?" instead of "what problem do I have?". It is closely tied to two principles on this site, [YAGNI (You Aren't Gonna Need It)](#yagni-you-arent-gonna-need-it) and [KISS (Keep It Simple, Stupid)](#kiss-keep-it-simple-stupid).

> **Key insight:** A pattern's cost is paid on day one and every day after (more files, more hops, more names to learn), while its benefit arrives only when the variation it anticipates actually happens. If the variation never comes, you paid for nothing.

### Signals that you do not need a pattern

| Signal | Why it matters |
|---|---|
| Only one implementation exists and none is in the requirements | An interface with one implementor adds a hop with no flexibility gained |
| The "variation" is a number or string | Configuration or a constant is enough; you do not need a class per value |
| The logic fits in a short method | Splitting five lines across four files makes it harder to read, not easier |
| The code is a prototype, script or one-off migration | It will be deleted before the flexibility is ever used |
| The language already solves it | Lambdas replace one-method Strategy or Command classes; `enum` gives a safe Singleton and simple state tables; `Comparator.comparing` and `java.util.function` types replace many hand-written helper classes |
| You cannot name the force the pattern resolves | If you cannot say what would hurt without it, it is decoration |

### Patterns that are frequently overused

- **[Singleton](#singleton):** used as a convenient global variable. It hides dependencies and makes tests share state. Usually a single instance created at startup and passed in is better.
- **[Factory Method](#factory-method) / Abstract Factory:** a factory that only ever does `new X()` adds nothing; call the constructor.
- **[Builder](#builder):** worth it for many optional parameters; noise for a class with two required fields, where a plain constructor on an immutable final class is clearer.
- **Visitor:** powerful for stable class hierarchies with many operations, but heavy and confusing for small trees; an abstract method on each node class (plain polymorphism), or an `enum` of node kinds with a `switch`, often reads better.
- **Observer:** for one listener that never changes, a direct method call is clearer and easier to trace.

### A quick decision flow

Before adding a pattern, ask in order. Can I name the force it resolves? If not, write plain code. Are there two or more real variants now, or stated in the requirements? If not, write plain code. Does a Java 8 language feature (lambda, method reference, `enum`, default method) solve it? If yes, use that. Only then apply the full pattern. Whatever you choose, refactor toward a pattern later when variants appear.

### Refactor toward patterns, not away from them

The safer default is to write the simple version first and introduce a pattern when a second or third real variant arrives. Refactoring a switch into Strategy takes minutes when you need it. Removing a speculative abstraction that other code has started to depend on takes much longer. Martin Fowler's *Refactoring* and Joshua Kerievsky's *Refactoring to Patterns* both encourage this incremental direction.

> **Interview tip:** If you choose plain code, say where the seam would go: "Grading is a single method today; if a pass/fail scheme appears, this becomes a `GradingScheme` interface or an enum with one constant per scheme." That shows the restraint is a decision, not a gap in knowledge.

### Cheap seams versus expensive machinery

Not all flexibility is costly. Small classes, constructor-injected dependencies and clear method names are cheap seams: they rarely hurt and make later patterns easy. Pattern machinery (factory hierarchies, abstract base classes with hooks, registries) is expensive. A good default is "cheap seams always, machinery on demand".

## How it works in code

Here is the over-engineered grading module from the opening, compressed. Every type has a reason in theory and none in practice.

```java
// Over-engineered: factory + strategy + builder for a single, fixed grading rule.
interface GradeStrategy { String grade(int marks); }

class StandardGradeStrategy implements GradeStrategy {
    public String grade(int m) { return m >= 90 ? "A" : m >= 75 ? "B" : m >= 60 ? "C" : "F"; }
}

interface GradeStrategyFactory { GradeStrategy create(); }
class StandardGradeStrategyFactory implements GradeStrategyFactory {
    public GradeStrategy create() { return new StandardGradeStrategy(); }
}

class GradeCalculator {
    private final GradeStrategy strategy;
    private GradeCalculator(GradeStrategy s) { this.strategy = s; }
    String calculate(int marks) { return strategy.grade(marks); }

    static class Builder {
        private GradeStrategyFactory factory;
        Builder withFactory(GradeStrategyFactory f) { this.factory = f; return this; }
        GradeCalculator build() { return new GradeCalculator(factory.create()); }
    }
}

public class Main {
    public static void main(String[] args) {
        GradeCalculator calc = new GradeCalculator.Builder()
                .withFactory(new StandardGradeStrategyFactory())
                .build();
        for (int m : new int[]{95, 80, 61, 40}) System.out.println(m + " -> " + calc.calculate(m));
    }
}
```

```output
95 -> A
80 -> B
61 -> C
40 -> F
```

Note that forgetting `withFactory(...)` would make `build()` throw a `NullPointerException`: the extra machinery created a new way to fail. Now the plain version. Same output for the same inputs, plus input validation that the bloated version forgot because the effort went into wiring.

```java
// Simple: one rule, one place. Same behaviour, a fraction of the code.
final class Grades {
    private Grades() {}

    static String of(int marks) {
        if (marks < 0 || marks > 100) throw new IllegalArgumentException("marks out of range: " + marks);
        if (marks >= 90) return "A";
        if (marks >= 75) return "B";
        if (marks >= 60) return "C";
        return "F";
    }
}

public class Main {
    public static void main(String[] args) {
        for (int m : new int[]{95, 80, 61, 40}) System.out.println(m + " -> " + Grades.of(m));
        try {
            Grades.of(120);
        } catch (IllegalArgumentException e) {
            System.out.println("Error: " + e.getMessage());
        }
    }
}
```

```output
95 -> A
80 -> B
61 -> C
40 -> F
Error: marks out of range: 120
```

If a second grading scheme really does arrive, say a pass/fail scale for elective courses, that is the moment to introduce a `GradingScheme` interface with two implementations, or even an `enum` with a method per constant. You have lost nothing by waiting, and now the abstraction has two real users to shape it.

> **Watch out:** "Simple" is not "no structure". `Grades` still validates input, has a clear name and a single home for the rule. Replacing patterns with a 300-line method full of copy-pasted branches is the opposite failure.

## Diagram

```mermaid
classDiagram
    class GradeStrategy {
        <<interface>>
        +grade(marks) String
    }
    class StandardGradeStrategy
    class GradeStrategyFactory {
        <<interface>>
        +create() GradeStrategy
    }
    class StandardGradeStrategyFactory
    class GradeCalculator {
        +calculate(marks) String
    }
    class Builder {
        +withFactory(f) Builder
        +build() GradeCalculator
    }
    class Grades {
        +of(marks) String
    }
    GradeStrategy <|.. StandardGradeStrategy
    GradeStrategyFactory <|.. StandardGradeStrategyFactory
    StandardGradeStrategyFactory ..> StandardGradeStrategy : creates
    GradeCalculator --> GradeStrategy
    Builder ..> GradeStrategyFactory : uses
    Builder ..> GradeCalculator : builds
```

Six types and five relationships in the over-engineered version deliver the same behaviour as the single `Grades` class with one static method.

## When to use it and when not to

| Use the pattern | Do not use the pattern |
|---|---|
| Requirements list several providers, rules or modes | There is exactly one and no hint of more |
| Change in this area has caused bugs before | The area is stable and small |
| Others will extend it without editing your code (a plug-in point) | Only your own team edits it, and refactoring is cheap |
| Object creation is genuinely complex or varies | Creation is a single constructor call |
| The interviewer explicitly asks for extensibility here | The interviewer is testing whether you over-build |

The trade-off: waiting risks a slightly bigger refactor later; building early risks maintaining an abstraction that never pays off. In most codebases the second cost is larger, because speculative abstractions attract dependants. One exception is a public API or plug-in point used by other teams: there, changing a contract later is expensive, so a little up-front design is justified.

## Real-world usage

- **Enum singletons:** *Effective Java* recommends a single-element `enum` as the simplest correct singleton, avoiding hand-written double-checked locking.
- **Composition roots:** applications that create each shared service once in `main` (or a small bootstrap class) and pass it through constructors get single instances without any GoF Singleton code; dependency injection containers automate the same idea.
- **`Comparator.comparing(...)`:** composes ordering logic with lambdas and method references, replacing hand-written strategy classes for most sorting needs.
- **`java.util.function` interfaces:** `Function`, `Predicate`, `Supplier` and `Consumer` (Java 8) let a method accept behaviour directly, so many one-method Strategy, Command and Factory interfaces never need to be declared.
- **`java.util.EnumMap` and enums with constant-specific bodies:** a fixed set of rules becomes one enum, each constant overriding an abstract method, which replaces a Strategy hierarchy plus a factory for small closed sets.

## In an LLD interview

- **Parking lot:** a `ParkingLotFactory`, `ParkingLotBuilder` and Singleton `ParkingLot` are a common over-build; the interviewer usually wants spots, tickets and pricing, with one lot created in `main`.
- **Tic-tac-toe or snake and ladder:** small, closed rule sets; a `Board` class and a game loop beat a Command and Observer layer nobody asked for.
- **Logger:** making the logger a Singleton is the reflex; injecting one logger instance keeps the same single-instance property without hidden global state.

**What to say:** "There is only one grading rule and nothing in the requirements suggests more, so I will keep it as one method with validation. If a second scheme arrives, I will extract a `GradingScheme` interface or an enum; that refactor is small. I would rather add the abstraction when it has two real users than maintain one that never pays off."

**Red flags interviewers notice:**

- A Singleton, a Factory and a Builder before the first use case is written.
- Interfaces with exactly one implementation everywhere, justified only by "testability".
- "It is more extensible" without naming what will be extended.
- Refusing to simplify when the interviewer suggests the design is too heavy.

## Common mistakes

- **An interface for every class "for testability"** when the class has no dependencies worth faking. Fix: add the interface when a real seam is needed.
- **Singleton for shared mutable state.** Tests then leak data between cases. Fix: create one instance and inject it.
- **Factory hierarchies for one constructor call.** Fix: call `new` until creation varies.
- **Template Method steps that are never overridden.** Fix: keep the algorithm in one method until a variant exists.
- **Defending complexity with "it is more extensible".** Fix: name the concrete extension, or simplify.
- **Refusing all abstraction.** A 300-line switch nobody dares edit is the opposite failure. Fix: remember that "not yet" is different from "never".

## Interview questions

**Q: When would you deliberately not use a design pattern?**
When I cannot name the concrete problem it would solve, when there is only one variant, or when a language feature such as a lambda or enum does the same job. In those cases the extra indirection makes the code harder to read for no gain.

**Q: Why is Singleton often called overused?**
It is frequently used as a global variable, which hides dependencies inside method bodies and makes tests share state. Creating one instance at startup and passing it in, often through dependency injection, keeps the single-instance property without the hidden coupling.

**Q: How do you balance YAGNI with designing for extensibility?**
I design clear seams, such as small classes and injected dependencies, which are cheap, but I do not add pattern machinery until a real second variant appears. If the requirements explicitly name future variants, that counts as real and I design for it now.

**Q: An interviewer says your design is over-engineered. How do you respond?**
I would ask which part they think is unnecessary, then check whether I can name the force behind it. If I cannot, I collapse it to plain code and say so. Being willing to simplify is itself a positive signal.

**Q: Can Java 8 language features replace some patterns?**
Yes. One-method Strategy or Command classes become lambdas or method references, `enum` gives a serialization-safe singleton and simple state machines, `Supplier` replaces many tiny factory interfaces, and default methods let an interface grow without an abstract base class. (Newer Java versions add records and sealed types that remove even more boilerplate, but none of that is needed to apply this restraint.)

**Q: What does "refactor toward patterns" mean?**
Start with the simplest working code and introduce a pattern only when duplication or change pressure appears. The pattern then fits real variants instead of imagined ones.

**Q: Is it ever right to add a pattern before the second variant exists?**
Yes, when changing the code later is expensive: a public library API, a plug-in point for other teams, or a contract between services. There, the cost of a breaking change outweighs the cost of an early abstraction, so a small amount of up-front design is justified.

**Q: Follow-up: you removed an interface with one implementation, and now a unit test cannot fake that class. What do you do?**
First check whether the test needs a fake at all; a pure class can often be used directly. If it talks to something slow or external, that boundary is a real seam, so reintroduce a narrow interface there. Modern mocking libraries can also mock concrete classes, so an interface is not the only option.

**Q: Follow-up: the interviewer now says "there will be three grading schemes". How does your design change?**
The force is now real, so I introduce the abstraction. With a small fixed set, an `enum GradingScheme` with an abstract `grade(int)` method per constant is the lightest option; if schemes are configurable per school at runtime, an interface with implementations chosen by configuration fits better.

## Practice

You inherit a parking fee module with a `FeeStrategy` interface (one implementation), a `FeeStrategyFactory`, and a `FeeContext` Singleton holding the current strategy. The only rule is 20 per started hour, minimum one hour. Simplify it. Then the business announces exactly one new rule: weekends cost 30 per started hour. Introduce the lightest abstraction that handles both, with validation for negative durations, and show fees for 30 minutes, 2.5 hours and a weekend 2.5 hours.

**Hint:** A plain method covers the first rule; when the weekend rate arrives, an `enum` with a rate per constant is usually lighter than an interface plus classes.

<details>
<summary>Show solution</summary>

After removing the factory, the Singleton and the single-implementation interface, the rule is one method. When the second rule arrives, a two-constant `enum` captures the variation with no wiring at all, and it can still grow into an interface later if tariffs become configurable at runtime.

```java
enum Tariff {
    WEEKDAY(20), WEEKEND(30);

    private final int perHour;
    Tariff(int perHour) { this.perHour = perHour; }

    int fee(int minutes) {
        if (minutes < 0) throw new IllegalArgumentException("negative duration: " + minutes);
        int hours = Math.max(1, (minutes + 59) / 60);   // each started hour, minimum one
        return hours * perHour;
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println("30 min weekday: " + Tariff.WEEKDAY.fee(30));
        System.out.println("150 min weekday: " + Tariff.WEEKDAY.fee(150));
        System.out.println("150 min weekend: " + Tariff.WEEKEND.fee(150));
        System.out.println("0 min weekday: " + Tariff.WEEKDAY.fee(0));
        try {
            Tariff.WEEKEND.fee(-5);
        } catch (IllegalArgumentException e) {
            System.out.println("Error: " + e.getMessage());
        }
    }
}
```

```output
30 min weekday: 20
150 min weekday: 60
150 min weekend: 90
0 min weekday: 20
Error: negative duration: -5
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Rule | No named force, no pattern |
| One implementor | Usually no interface needed yet |
| Language first | Lambda, method reference, enum, `Supplier` before a full pattern |
| Overused | Singleton, needless factories, tiny builders |
| Default path | Simple code first, refactor when variants arrive |
| Exception | Public APIs and plug-in points justify early design |
| Interview | Name the seam you would use later; be ready to simplify |
| Balance | "Not yet" is not "never" |

## Quiz

```quiz
[
  {"q": "Which is the strongest sign that a factory is unnecessary?", "options": ["It is used in tests", "It only ever calls one constructor with no decision", "It returns an interface type", "It lives in its own package"], "answer": 1, "why": "A factory that never chooses between types adds a hop with no benefit."},
  {"q": "Which Java 8 feature most directly replaces a one-method Strategy class?", "options": ["Optional", "Default methods", "Lambdas", "java.time"], "answer": 2, "why": "A single-method interface is a functional interface, so a lambda can implement it."},
  {"q": "A requirement explicitly lists three payment providers coming next quarter. What should you do?", "options": ["Design the variation point now since the need is real", "Ignore it because of YAGNI", "Use a Singleton for each provider", "Wait for the first bug"], "answer": 0, "why": "YAGNI targets imagined needs; stated requirements are real needs."},
  {"q": "Where is early abstraction most justified even before a second variant exists?", "options": ["A private helper method", "A one-off data migration script", "A unit test", "A public library API used by other teams"], "answer": 3, "why": "Changing a published contract later is expensive, so a little up-front design pays off there."},
  {"q": "A second fixed tariff (weekend) is added to a single parking rate. What is usually the lightest correct design?", "options": ["Abstract Factory of tariff strategies", "An enum with a rate per constant", "A Singleton TariffContext", "A Visitor over tariffs"], "answer": 1, "why": "A small closed set of variants with the same behaviour shape fits an enum with no extra wiring."}
]
```
