---
title: Overengineering vs Good Design
importance: High
minutes: 17
summary: How to tell structure that answers real forces from structure built for imagined ones, with signals, a worked split-bill example and an interview playbook.
---

> **In one line:** Good design fits the forces you actually have; overengineering adds structure for forces you only imagine, and underengineering ignores forces that are already there.

> **Analogy:** Packing for a weekend trip. The overengineer brings three suitcases "just in case": ski gear, a tuxedo, a tent. The underengineer brings only a phone and gets caught in the rain. A good packer checks the weather and the plans, packs what those call for, and knows a shop exists if something unexpected comes up. Where it breaks: code can be "repacked" cheaply only if it is small and tested.

A group expense app needs to split a dinner bill. The requirements say two things: split equally, or split by exact amounts each person enters. One candidate in an LLD interview spends thirty minutes on an `AbstractSplitStrategyFactory`, a generic `Splitter<T extends Participant>`, an event bus for "split completed", a builder for a two-field object, and a plugin registry. The core split logic is still unfinished when time runs out, and nobody has checked that the shares add up to the bill. Another candidate writes a small `Split` interface with two implementations, stores money as integer paise, validates that exact amounts add up, shows it running, and says where percentage splits would plug in. Both "used design principles"; only the second used them for the problem in front of them.

## The idea

**Overengineering** is building more generality, flexibility or infrastructure than the requirements need. **Underengineering** is the opposite: missing structure that real requirements already demand, such as validation, separation of a growing set of variants, or a seam for testing an external service. **Good design** sits between the two and is judged against concrete *forces*: current requirements, changes you actually know are coming, testing needs, and the cost of changing your mind later.

| Signal | Overengineered | Good design | Underengineered |
|---|---|---|---|
| Abstractions | Interfaces with one implementation and no test need | Interfaces where variants or test seams really exist | Type `switch` copied in several places |
| Patterns | Chosen first, problem fitted to them | Chosen because a force calls for one | Avoided even when a growing variant set needs one |
| Generics and config | Type parameters and flags nobody varies | Concrete types; config for what really changes | Magic numbers scattered in code |
| Change cost | Small change touches many layers | Typical change touches one or two classes | Every change risks breaking something |

### Essential versus accidental complexity

Fred Brooks, in his 1986 essay "No Silver Bullet", separated *essential* complexity, which comes from the problem itself, from *accidental* complexity, which we add through our tools and choices. Rounding money so shares always sum to the bill is essential: the domain demands it. A registry of strategy factories for two split types is accidental. This explains a common paradox: overengineered code is often *missing* essential parts, because the effort went into layers instead.

> **Key insight:** Good design is not "less code". It is code where every piece answers a real force. Sometimes that means adding things (validation, integer money, a seam around a payment gateway) that an overengineered design forgot.

### Why engineers overengineer

- **Fear of change**, trying to write code that never needs editing. All code needs editing; the aim is to make editing cheap.
- **Pattern enthusiasm** after learning [design patterns](#when-not-to-use-design-patterns): the urge to use them all, so the problem is reshaped to fit them.
- **Résumé- or framework-driven design**, using a technology because it is interesting, not because it is needed.
- **Misreading principles**, for example "DIP means every class needs an interface" or "OCP means nothing may ever be edited".
- **Imitating framework code.** Libraries serve unknown callers and need deep extension points; application code usually does not.

### Why engineers underengineer

Time pressure and unfamiliarity with the domain (treating money as `double`) are the usual causes, plus over-applying [YAGNI](#yagni-you-arent-gonna-need-it). YAGNI says not to build imagined features; it never said to skip validation or tests for the feature you are building now.

### The core test

For each piece of structure, ask: **"Which requirement, change or test does this serve?"** If you can name one, keep it. If the answer is "in case", postpone it. This merges YAGNI (what to build) and [KISS](#kiss-keep-it-simple-stupid) (how to build it) into one habit.

Three practical refinements make the test sharper:

1. **The rule of three.** Popularised through Martin Fowler's *Refactoring*: tolerate duplication the second time, abstract on the third occurrence.
2. **Reversibility.** Cheap-to-change decisions (an internal class split) can wait. Expensive ones (a public API, a stored data format, a database schema used by other teams) deserve more thought up front.
3. **The wrong abstraction costs more than duplication.** An early abstraction encodes a guess; when the guess is wrong, each new case adds a flag to it.

> **Interview tip:** When you add an abstraction, say the force out loud: "I am making `Split` an interface because we already have two split types and percentage is a likely third." When you skip one, say that too: "There is only one notification channel, so I will call it directly and extract an interface when a second one appears."

## How it works in code

The overengineered version. It runs and gives correct results for the one case it handles, but most of the structure serves nothing in the requirements.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;
import java.util.function.*;

public class Main {
    public static void main(String[] args) {
        EventBus bus = new EventBus();
        bus.subscribe(e -> System.out.println("[event] " + e));
        SplitStrategyRegistry<Participant> registry = new SplitStrategyRegistry<>();
        registry.register("EQUAL", new EqualSplitStrategyFactory<>());
        SplitRequest<Participant> req = new SplitRequestBuilder<Participant>()
                .total(new BigDecimal("1200")).participants(Arrays.asList(new Participant("asha"), new Participant("ravi"),
                        new Participant("meera"))).build();
        Map<Participant, BigDecimal> result = registry.lookup("EQUAL").create().split(req);
        bus.publish("split completed for " + result.size());
        result.forEach((p, amt) -> System.out.println(p.name() + " owes " + amt));
    }
}

class Participant {
    private final String name;
    Participant(String name) { this.name = name; }
    String name() { return name; }
}

class SplitRequest<T extends Participant> {
    private final BigDecimal total; private final List<T> participants;
    SplitRequest(BigDecimal total, List<T> participants) { this.total = total; this.participants = participants; }
    BigDecimal total() { return total; }
    List<T> participants() { return participants; }
}

class SplitRequestBuilder<T extends Participant> {
    private BigDecimal total; private List<T> participants;
    SplitRequestBuilder<T> total(BigDecimal t) { total = t; return this; }
    SplitRequestBuilder<T> participants(List<T> p) { participants = p; return this; }
    SplitRequest<T> build() { return new SplitRequest<>(total, participants); }
}

interface SplitStrategy<T extends Participant> { Map<T, BigDecimal> split(SplitRequest<T> r); }
interface SplitStrategyFactory<T extends Participant> { SplitStrategy<T> create(); }

class EqualSplitStrategyFactory<T extends Participant> implements SplitStrategyFactory<T> {
    public SplitStrategy<T> create() {
        return r -> {
            Map<T, BigDecimal> out = new LinkedHashMap<>();
            BigDecimal n = BigDecimal.valueOf(r.participants().size());
            for (T p : r.participants()) out.put(p, r.total().divide(n, 2, RoundingMode.HALF_UP));
            return out;
        };
    }
}

class SplitStrategyRegistry<T extends Participant> {
    private final Map<String, SplitStrategyFactory<T>> factories = new HashMap<>();
    void register(String key, SplitStrategyFactory<T> f) { factories.put(key, f); }
    SplitStrategyFactory<T> lookup(String key) { return factories.get(key); }
}

class EventBus {
    private final List<Consumer<String>> subscribers = new ArrayList<>();
    void subscribe(Consumer<String> s) { subscribers.add(s); }
    void publish(String e) { subscribers.forEach(s -> s.accept(e)); }
}
```

```output
[event] split completed for 3
asha owes 400.00
ravi owes 400.00
meera owes 400.00
```

Count what is there: a generic type parameter nobody varies, a factory that creates a stateless strategy, a string-keyed registry that returns `null` for a typo, a builder for two fields, and an event bus with one subscriber that prints. Meanwhile the "exact amounts" requirement is not implemented at all, and each share is rounded on its own with no rule for the leftover paisa: a bill of 1000 split three ways would print `333.33` for everyone, and those shares add up to 999.99, not the bill.

> **Watch out:** The overengineered version *looks* extensible, but try adding exact splits: the strategy needs per-person amounts, which `SplitRequest` cannot carry. You would have to change the request, the builder, the strategy signature and the factory. Speculative flexibility usually guesses the wrong axis of change, so it does not even buy the flexibility it promised.

The right-sized version. One small interface, because there are two real split types; validation, because money must balance; exact rounding, because three people sharing 1000 cannot each owe 333.33.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<String> people = Arrays.asList("asha", "ravi", "meera");
        print("Equal 1200", new EqualSplit().shares(1200_00, people));
        print("Equal 1000", new EqualSplit().shares(1000_00, people));
        print("Exact 1200", new ExactSplit(amounts(500_00L, 400_00L, 300_00L)).shares(1200_00, people));
        try {
            new ExactSplit(amounts(500_00L, 400_00L, 200_00L)).shares(1200_00, people);
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }

    static Map<String, Long> amounts(long asha, long ravi, long meera) {
        Map<String, Long> m = new HashMap<>();
        m.put("asha", asha); m.put("ravi", ravi); m.put("meera", meera);
        return m;
    }

    static void print(String label, Map<String, Long> shares) {
        StringBuilder sb = new StringBuilder(label + ":");
        shares.forEach((p, paise) -> sb.append(" ").append(p).append("=")
                .append(paise / 100).append(".").append(String.format("%02d", paise % 100)));
        System.out.println(sb);
    }
}

/** Amounts are in paise (long) to avoid floating point errors with money. */
interface Split {
    Map<String, Long> shares(long totalPaise, List<String> people);
}

class EqualSplit implements Split {
    public Map<String, Long> shares(long total, List<String> people) {
        long base = total / people.size(), remainder = total % people.size();
        Map<String, Long> out = new LinkedHashMap<>();
        for (int i = 0; i < people.size(); i++) {
            out.put(people.get(i), base + (i < remainder ? 1 : 0));    // spread leftover paise
        }
        return out;
    }
}

class ExactSplit implements Split {
    private final Map<String, Long> amounts;
    ExactSplit(Map<String, Long> amounts) { this.amounts = new HashMap<>(amounts); }

    public Map<String, Long> shares(long total, List<String> people) {
        long sum = amounts.values().stream().mapToLong(Long::longValue).sum();
        if (sum != total) throw new IllegalArgumentException("exact amounts add to " + sum + " paise, bill is " + total);
        Map<String, Long> out = new LinkedHashMap<>();
        for (String p : people) out.put(p, amounts.getOrDefault(p, 0L));
        return out;
    }
}
```

```output
Equal 1200: asha=400.00 ravi=400.00 meera=400.00
Equal 1000: asha=333.34 ravi=333.33 meera=333.33
Exact 1200: asha=500.00 ravi=400.00 meera=300.00
Rejected: exact amounts add to 110000 paise, bill is 120000
```

This version is about the same length *and* does more: both required split types, money in integer paise, leftover paise distributed so totals always balance, and validation that [fails fast](#fail-fast-principle) on bad input. It has exactly one abstraction, justified by two existing implementations. When "split by percentage" arrives, it is a third class implementing `Split`, with no change to the other two.

### What "right-sized" left out, on purpose

No factory: `new EqualSplit()` is clear, and a factory earns its place only when the class is chosen from runtime input in several places. No [builder](#builder): *Effective Java* recommends one for many, mostly optional, constructor parameters, not two fields. No event bus and no generics: nobody asked for reactions to a split, and there is one kind of participant.

## Diagram

```mermaid
classDiagram
    class Split {
        <<interface>>
        +shares(totalPaise, people) Map
    }
    class EqualSplit {
        +shares(total, people) Map
    }
    class ExactSplit {
        -amounts Map
        ~ExactSplit(amounts)
        +shares(total, people) Map
    }
    class Main {
        +main(args)$
        ~print(label, shares)$
    }
    Split <|.. EqualSplit
    Split <|.. ExactSplit
    Main ..> Split : uses
```

The right-sized design has one interface with the two required implementations; `Main` creates them directly and calls both through `shares`, and a future `PercentSplit` would be one more box under `Split`.

## When to use it and when not to

| Invest in structure when | Keep it lean when |
|---|---|
| Variation already exists (two or more real implementations) | Only one case exists and none is scheduled |
| A boundary is external or slow (payments, DB, network) and needs a test seam | Logic is in-process, fast and stable |
| The decision is expensive to reverse (public API, data format, schema) | The decision is cheap to change later (internal classes) |
| Correctness demands it (money, concurrency, security) | Generality would only make it "reusable" for unknown callers |

Trade-off: leaning too lean risks rework when a known requirement lands; leaning too heavy guarantees ongoing cost (reading, onboarding, debugging through indirection) for benefits that may never come. Rework on small, tested code is cheap, so lean-but-clean is usually the better bet.

## Real-world usage

- **FizzBuzzEnterpriseEdition** is a well-known satirical open-source Java project that implements FizzBuzz with factories, strategies and layers of interfaces.
- **`javax.xml.parsers.DocumentBuilderFactory`**: the JDK's XML API asks for a factory, which creates a `DocumentBuilder`, which parses a `Document`. That depth is justified for a platform API whose parser implementation is pluggable and whose users are unknown, which is exactly why copying the style into application code is overengineering.
- **Java 8 lambdas** removed much of the boilerplate that used to push developers towards anonymous classes and one-off strategy classes; a comparator is now one expression, such as `Comparator.comparing(Person::name)`.
- **`Collections` and `Arrays` static helpers** such as `Collections.unmodifiableList` and `Arrays.asList` show that a plain static method is often all the "factory" you need; no factory object or registry is involved.
- **The `java.util.function` interfaces** (`Function`, `Supplier`, `Consumer`) mean you rarely need to invent a custom single-method interface or factory type just to pass behaviour around.

## In an LLD interview

- **Splitwise / expense sharing.** The split type (equal, exact, percent) is a real variation point, so a `Split` interface is justified. Building a plugin registry, event bus or generic participant types is not. Integer money and a "shares add up" check are essential and often forgotten.
- **Parking lot.** Vehicle types often differ only by data (an hourly rate, a spot size). An enum with fields is enough; a `Vehicle` class hierarchy with `Car`, `Bike` and `Truck` subclasses that add no behaviour is overengineering.
- **Vending machine or elevator.** Behaviour really does change by state (idle, has money, dispensing), so the [State](#state) pattern answers a real force there.

**What to say:** "I will start with the core entities and the main flow, and only add abstractions at the variation points we listed. Splits vary by type today, so `Split` is an interface with two implementations; everything else is concrete. Money is stored as integer paise and exact splits are validated, because correctness here is not optional. If percentage splits or notifications come up, I can show where they plug in without changing existing classes."

**Red flags interviewers notice:**

- Interfaces, factories or generics introduced before a single use case runs end to end.
- Names like `AbstractManagerFactoryProvider` that describe the structure rather than the domain.
- Elaborate layering combined with `double` for money, no validation and no handling of the obvious edge case.
- Answering "why is this here?" with "for flexibility" without naming what would vary.

## Common mistakes

- **Starting with patterns.** Picking Factory, Builder and Observer before understanding the problem puts structure in the wrong places. Fix: list variation points first.
- **Generics nobody varies.** `Splitter<T extends Participant>` with only `Participant` ever used adds noise to every signature. Fix: generify when a second real type appears.
- **Builders for tiny objects.** A two-field object needs a constructor. Fix: reserve builders for many parameters or many optional ones.
- **Skipping essential complexity while adding accidental complexity.** Elaborate layers but `double` for money and no validation. Fix: handle domain correctness before adding layers.
- **Confusing lean with sloppy.** Copy-pasted type switches and no tests are underengineering, not simplicity. Fix: keep code small *and* tested.
- **Abstracting on the second occurrence with a guess.** Two similar classes merged into one with a boolean flag usually grows more flags. Fix: wait for the third case or until you understand what truly varies.
- **Building every follow-up upfront in an interview.** Fix: describe where they plug in; build them when asked.

## Interview questions

**Q: How do you recognise overengineering?**
Abstractions with a single implementation and no test need, patterns that do not answer any stated force, generic parameters nobody varies, and designs that need a long tour to explain a simple flow.

**Q: What is underengineering?**
Missing structure that current requirements already need: duplicated type switches, no validation, money in floating point, business logic hard-wired to external services so it cannot be tested. It looks simple but is fragile, and it fails on the first unusual input.

**Q: How do you decide whether to add an abstraction?**
Ask which requirement, upcoming change or test it serves. Add it if there are already two real implementations, if a test needs a seam around something slow or external, or if adding it later would be very expensive, such as with a public API.

**Q: How should you balance this in an LLD interview?**
Build a working core with clear entities first, add abstractions at the variation points the problem states, handle correctness issues, and then describe how the design would extend for likely follow-ups.

**Q: Is fewer classes always better?**
No. Good design sometimes adds code, such as validation, integer money or a seam for an external service. The goal is that every class answers a real force, not that the count is minimal.

**Q: Follow-up: the interviewer says "now add percentage splits". Was skipping a factory a mistake?**
No. Percentage becomes a third `Split` implementation, and callers that already work with `Split` do not change. A factory method can come later, if split types start being chosen from user input in several places.

**Q: Follow-up: you only have one payment gateway. Should it still sit behind an interface?**
Usually yes, but for testing rather than flexibility. A payment gateway is external, slow and has side effects, so unit tests need a fake. That is a real force today, which is different from adding an interface to an in-memory calculator "in case".

**Q: Follow-up: when is building flexibility upfront the right call?**
When changing later is expensive or outside your control: a public API, a stored data format, a schema shared with other teams, or a plugin point that other teams will implement independently.

## Practice

A parking lot charges by vehicle type: bikes Rs 20 per hour, cars Rs 40, trucks Rs 100. The first 30 minutes are free, any started hour is charged in full, and the charge is capped at 8 hours per stay. A teammate proposes a `PricingEngineFactory`, a `PricingRule` plugin loader, a `Vehicle` hierarchy with one subclass per type and an event published for each fee calculated. Write a right-sized design that meets the requirements, rejects bad input, and prints fees for a 20-minute bike, a 95-minute car, a 4-hour truck and an 11-hour car.

**Hint:** Ask whether vehicle types differ in behaviour or only in data.

<details>
<summary>Show solution</summary>

Vehicle types differ only by their hourly rate, so an enum with a field replaces the class hierarchy. The pricing rules are the same for every vehicle, so one `Tariff` class holds them, with the free period and cap passed in rather than hard-coded. Negative durations are rejected immediately. If a genuinely different rule arrives later (say, a flat night fee), that is the point to extract a pricing interface.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Tariff tariff = new Tariff(30, 8);
        System.out.println("Bike 20 min:  Rs " + tariff.fee(VehicleType.BIKE, 20));
        System.out.println("Car 95 min:   Rs " + tariff.fee(VehicleType.CAR, 95));
        System.out.println("Truck 4h:     Rs " + tariff.fee(VehicleType.TRUCK, 240));
        System.out.println("Car 11h:      Rs " + tariff.fee(VehicleType.CAR, 660));
        try {
            tariff.fee(VehicleType.CAR, -5);
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }
}

/** The variation is data (a rate), not behaviour, so an enum is enough. */
enum VehicleType {
    BIKE(20), CAR(40), TRUCK(100);
    final int ratePerHour;
    VehicleType(int ratePerHour) { this.ratePerHour = ratePerHour; }
}

class Tariff {
    private final int freeMinutes;
    private final int maxBillableHours;

    Tariff(int freeMinutes, int maxBillableHours) {
        this.freeMinutes = freeMinutes;
        this.maxBillableHours = maxBillableHours;
    }

    int fee(VehicleType type, int minutesParked) {
        if (minutesParked < 0) throw new IllegalArgumentException("minutes cannot be negative: " + minutesParked);
        if (minutesParked <= freeMinutes) return 0;
        int billableHours = (minutesParked + 59) / 60;                 // any started hour is charged
        return Math.min(billableHours, maxBillableHours) * type.ratePerHour;
    }
}
```

```output
Bike 20 min:  Rs 0
Car 95 min:   Rs 80
Truck 4h:     Rs 400
Car 11h:      Rs 320
Rejected: minutes cannot be negative: -5
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Good design | Fits real forces: requirements, known changes, test needs |
| Overengineering | Structure for imagined forces; often misses essentials |
| Underengineering | Ignoring forces that already exist, such as validation and money |
| Core question | Which requirement, change or test does this serve? |
| Abstraction trigger | Two or three real variants, a test seam, or an expensive-to-reverse decision |
| Data vs behaviour | Variation in data needs an enum or config, not a class hierarchy |
| Interview order | Core first, abstractions at stated variation points, talk through extensions |
| Brooks | Minimise accidental complexity; handle essential complexity fully |

## Quiz

```quiz
[
  {"q": "The requirements list two split types: equal and exact. How many abstractions does the split logic most clearly justify?", "options": ["None", "One Split interface with two implementations", "A factory, a registry and a strategy interface", "A generic interface for every participant type"], "answer": 1, "why": "Two real variants justify one interface, and nothing else in the requirements calls for more."},
  {"q": "Which of these is an example of underengineering rather than overengineering?", "options": ["A builder for a two-field class", "An event bus with one subscriber", "A generic type parameter nobody varies", "Storing money as double and never checking that shares add up"], "answer": 3, "why": "It ignores essential forces, the correctness of money, that already exist."},
  {"q": "In an LLD interview, what should you usually do with likely follow-up features?", "options": ["Describe how the design would extend, and build them only if asked", "Build all of them before the core works", "Ignore them entirely", "Add a plugin system to cover all possibilities"], "answer": 0, "why": "It shows foresight without spending limited time on speculative code."},
  {"q": "In a parking lot, bikes, cars and trucks differ only in their hourly rate. What is the right-sized model?", "options": ["An abstract Vehicle with three subclasses", "A VehicleFactory plus a registry", "An enum VehicleType with a rate field", "A separate pricing service per vehicle type"], "answer": 2, "why": "The variation is data, not behaviour, so an enum with a field captures it without a hierarchy."},
  {"q": "You have exactly one payment gateway. Which reason best justifies putting it behind an interface now?", "options": ["Every class should have an interface under DIP", "Unit tests need a fake for a slow, external, side-effecting service", "A second gateway might be added someday", "Interfaces make code run faster"], "answer": 1, "why": "A test seam around an external boundary is a real force today; speculation about a second vendor is not."}
]
```
