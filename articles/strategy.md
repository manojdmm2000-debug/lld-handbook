---
title: Strategy
importance: High
minutes: 16
summary: Package interchangeable algorithms behind one interface so the caller can swap them at runtime without if-else chains.
---

> **In one line:** Strategy puts each variant of an algorithm in its own class behind a shared interface, so the code that uses it can swap one for another without changing.

> **Analogy:** A navigation app asks how you want to travel: fastest, shortest, no tolls, or walking. The app's job (show a route and guide you) never changes; only the route-finding rule you picked does. The analogy breaks down slightly in that you choose the mode on screen, while in code the choice is usually made by configuration or a factory, not by the end user.

A cab-booking app quotes fares for Mini, Sedan, and surge-priced rides. The first version is one `calculateFare(type, km, minutes)` method with an `if-else` per ride type. Then product asks for airport flat rates, a night tariff, a corporate rate card, and a festival discount, each with its own formula. Every request means editing the same method, re-testing every other formula, and hoping nobody's copy-paste of the sedan maths drifts. Strategy turns each formula into an object you can plug in.

## The idea

### Intent

Strategy is about **varying *how* something is done while keeping *when* and *why* it is done fixed**. The classic definition: define a family of algorithms, encapsulate each one, and make them interchangeable so the algorithm can vary independently of the code that uses it. The context decides the moment to compute; the strategy decides the formula.

### Problem signals

You are looking at a Strategy-shaped problem when you see these:

- A method contains a `switch` or `if-else` on a "type" or "mode" where every branch computes the **same kind of result** in a different way.
- The variant must be chosen at runtime: per user, per region, per A/B test bucket, per tenant.
- You want to unit-test each algorithm alone, without building the whole surrounding object.
- Different variants need different parameters (a surge multiplier, a rate card).

### Participants and roles

| Participant | Role | In the cab example |
|---|---|---|
| **Strategy** (interface) | Declares the one operation all variants share | `FareStrategy.fare(Trip)` |
| **Concrete strategies** | One class (or lambda) per algorithm | `MiniFare`, `SedanFare`, `SurgeFare` |
| **Context** | Holds a strategy and calls it at the right moment; knows nothing about formulas | `RideQuote` |
| **Client** | Picks which strategy the context gets | the booking flow, a config, a feature flag |

The context depends on the interface, not on any concrete formula, which is the [Dependency Inversion Principle (DIP)](#dependency-inversion-principle-dip) in action. New formulas are new classes, so the context stays closed to modification, as the [Open/Closed Principle (OCP)](#open-closed-principle-ocp) asks.

> **Key insight:** Strategy does not remove the decision; it separates *selecting* an algorithm from *running* it. The context runs whatever it was given. One small piece of wiring code selects.

### Variants

- **Class per strategy.** The textbook form. Best when a strategy has configuration, several lines of logic, or its own tests.
- **Lambda or method reference.** In Java a single-method interface is a functional interface, so `t -> new BigDecimal("499")` is a valid `FareStrategy`. Ideal for one-line rules. `Comparator.comparing(Order::total)` is this variant.
- **Enum strategies.** An enum whose constants each override an abstract method (`enum Shipping { STANDARD { ... }, EXPRESS { ... } }`). Good when the set is closed and known at compile time.
- **Composed or decorated strategies.** A strategy that wraps another (`SurgeFare` wraps `SedanFare`). This avoids duplicated formulas and is really [Decorator](#decorator) applied to a strategy.
- **Fixed at construction vs swappable.** Most code passes the strategy in the constructor and never changes it; a setter is useful when a long-lived context changes rule, like a music player's shuffle mode.
- **Strategy registry.** A `Map<Key, Strategy>` built at startup, so selection is a lookup instead of an `if-else`.

### Confusable patterns

- **Strategy vs [State](#state):** both delegate to an object behind an interface, and the class diagrams look identical. In Strategy the *client* chooses the object and the strategies do not know each other. In State the *state objects themselves* trigger transitions to the next state as the context's lifecycle moves on.
- **Strategy vs [Command](#command):** a strategy answers "how should this operation be computed?" and is called by the context as part of its own work, usually returning a value. A command packages "do this action" as an object so an invoker can queue, log, retry, or undo it.
- **Strategy vs [Template Method](#template-method):** Template Method varies *steps* through inheritance (a subclass overrides a hook while the base class fixes the skeleton). Strategy varies the *whole algorithm* through composition (pass a different object). Prefer Strategy when you need to switch at runtime or combine variants.
- **Strategy vs [Factory Method](#factory-method):** a factory *creates* objects; a strategy *does* work.

> **Interview tip:** When an interviewer says "and tomorrow we will add another pricing rule", that is your cue to name Strategy out loud and show that adding the rule is a new class plus one line of wiring.

## How it works in code

### Before: one method that knows every formula

```java
import java.math.BigDecimal;

public class Main {
    public static void main(String[] args) {
        FareCalculator calc = new FareCalculator();
        System.out.println("MINI  : " + calc.fare("MINI", 12, 30));
        System.out.println("SEDAN : " + calc.fare("SEDAN", 12, 30));
        System.out.println("SURGE : " + calc.fare("SURGE", 12, 30));
    }
}

class FareCalculator {
    // Every new pricing rule means editing (and re-testing) this method.
    // Money is BigDecimal, never double; km is a distance, so double is fine.
    String fare(String type, double km, int minutes) {
        BigDecimal d = BigDecimal.valueOf(km), m = BigDecimal.valueOf(minutes);
        BigDecimal amount;
        if (type.equals("MINI")) {
            amount = new BigDecimal("40").add(d.multiply(new BigDecimal("10")));
        } else if (type.equals("SEDAN")) {
            amount = new BigDecimal("60").add(d.multiply(new BigDecimal("14"))).add(m.multiply(new BigDecimal("1.5")));
        } else if (type.equals("SURGE")) {           // copy-pasted sedan formula
            amount = new BigDecimal("60").add(d.multiply(new BigDecimal("14"))).add(m.multiply(new BigDecimal("1.5")))
                    .multiply(new BigDecimal("1.8"));
        } else {
            throw new IllegalArgumentException("Unknown type " + type);
        }
        return String.format("%.2f", amount);
    }
}
```

```output
MINI  : 160.00
SEDAN : 273.00
SURGE : 491.40
```

The surge branch duplicates the sedan formula. Add a night tariff and you edit the method again; change the sedan base fare and you must remember the surge branch too.

### After: each formula is a strategy

```java
import java.math.BigDecimal;

final class Trip {
    private final double km;
    private final int minutes;
    Trip(double km, int minutes) { this.km = km; this.minutes = minutes; }
    double km() { return km; }
    int minutes() { return minutes; }
}

// The family of interchangeable algorithms. Money is BigDecimal, never double.
interface FareStrategy {
    BigDecimal fare(Trip trip);
}

class MiniFare implements FareStrategy {
    public BigDecimal fare(Trip t) {
        return new BigDecimal("40").add(BigDecimal.valueOf(t.km()).multiply(new BigDecimal("10")));
    }
}

class SedanFare implements FareStrategy {
    public BigDecimal fare(Trip t) {
        return new BigDecimal("60").add(BigDecimal.valueOf(t.km()).multiply(new BigDecimal("14")))
                .add(BigDecimal.valueOf(t.minutes()).multiply(new BigDecimal("1.5")));
    }
}

class SurgeFare implements FareStrategy {
    private final FareStrategy base;
    private final BigDecimal multiplier;
    SurgeFare(FareStrategy base, double multiplier) {
        this.base = base;
        this.multiplier = BigDecimal.valueOf(multiplier);
    }
    public BigDecimal fare(Trip t) { return base.fare(t).multiply(multiplier); }
}

// Context: knows WHEN to price, not HOW
class RideQuote {
    private FareStrategy strategy;
    RideQuote(FareStrategy strategy) { this.strategy = strategy; }
    void setStrategy(FareStrategy strategy) { this.strategy = strategy; }
    String quote(Trip trip) { return String.format("%.2f", strategy.fare(trip)); }
}

public class Main {
    public static void main(String[] args) {
        Trip trip = new Trip(12, 30);
        RideQuote quote = new RideQuote(new MiniFare());
        System.out.println("MINI    : " + quote.quote(trip));

        quote.setStrategy(new SedanFare());
        System.out.println("SEDAN   : " + quote.quote(trip));

        quote.setStrategy(new SurgeFare(new SedanFare(), 1.8));
        System.out.println("SURGE   : " + quote.quote(trip));

        // A one-off strategy as a lambda: flat airport fare
        quote.setStrategy(t -> new BigDecimal("499"));
        System.out.println("AIRPORT : " + quote.quote(trip));
    }
}
```

```output
MINI    : 160.00
SEDAN   : 273.00
SURGE   : 491.40
AIRPORT : 499.00
```

Notice three things. `RideQuote` never changes when a pricing rule is added. `SurgeFare` composes another strategy instead of copying its formula, so the sedan maths lives in exactly one place. And the airport rate is a lambda, because a one-line rule does not deserve its own file.

### Choosing the strategy

Somebody still has to pick. Push that choice to the edge of the system: a factory, a `Map<RideType, FareStrategy>`, or [dependency injection](#dependency-injection-di) configuration. The `if-else` does not vanish completely, but it moves to one place that only *selects* and never *computes*.

```java
Map<String, FareStrategy> byType = new HashMap<>();
byType.put("MINI", new MiniFare());
byType.put("SEDAN", new SedanFare());
byType.put("SURGE", new SurgeFare(new SedanFare(), 1.8));
FareStrategy chosen = byType.getOrDefault(rideType, new MiniFare());
```

> **Watch out:** a setter like `setStrategy` makes the context mutable. If one `RideQuote` is shared between request threads, one request can swap the rule under another. Prefer constructor injection and a new context per use, or make the field `final`, unless runtime swapping is a real requirement.

## Diagram

```mermaid
classDiagram
    class RideQuote {
        -FareStrategy strategy
        +setStrategy(FareStrategy s)
        +quote(Trip t) String
    }
    class FareStrategy {
        <<interface>>
        +fare(Trip t) BigDecimal
    }
    class MiniFare {
        +fare(Trip t) BigDecimal
    }
    class SedanFare {
        +fare(Trip t) BigDecimal
    }
    class SurgeFare {
        -FareStrategy base
        -BigDecimal multiplier
        +fare(Trip t) BigDecimal
    }
    class Trip {
        +km() double
        +minutes() int
    }
    RideQuote --> FareStrategy : uses
    FareStrategy <|.. MiniFare
    FareStrategy <|.. SedanFare
    FareStrategy <|.. SurgeFare
    SurgeFare --> FareStrategy : wraps
    FareStrategy ..> Trip : reads
```

The context holds a reference to the interface only; every concrete fare formula realizes that interface independently, and `SurgeFare` wraps another strategy instead of copying it.

## When to use it and when not to

| Use Strategy when | Avoid it when |
|---|---|
| Several algorithms produce the same kind of result and must be swappable | There are two variants that will never grow; a plain `if` is clearer |
| The choice is made at runtime or by configuration (tenant, region, flag) | The variants differ only by a number; pass the number or a rate-card value object instead |
| You want each algorithm tested in isolation | The "algorithms" need deep access to the context's private state |
| Branches are duplicating logic across methods | The caller would have to know every concrete class anyway, so nothing is decoupled |

Trade-off in concrete terms: three pricing rules become four small types (an interface plus three classes) instead of one twenty-line method. You gain isolation, tests per rule, and a context you never reopen. You pay with indirection: a reader has to find which strategy is wired in to know what a quote will be, so keep the selection code in one obvious place.

## Real-world usage

- `java.util.Comparator`, passed to `List.sort`, `Collections.sort`, `TreeMap`, or `Stream.sorted`: the sorting algorithm is fixed, the comparison rule is the strategy.
- `java.util.concurrent.RejectedExecutionHandler` in `ThreadPoolExecutor`, with the built-in `AbortPolicy`, `CallerRunsPolicy`, `DiscardPolicy`, and `DiscardOldestPolicy`, decides what happens when the pool cannot accept a task.
- `java.util.zip.Checksum`, with the JDK implementations `CRC32` and `Adler32`, lets code that streams bytes plug in the checksum algorithm without knowing which one it is using.
- Hibernate's `PhysicalNamingStrategy` lets you plug in the rule that maps entity and field names to table and column names.
- Jackson's `PropertyNamingStrategies` (for example `SNAKE_CASE`) is a strategy for turning Java property names into JSON keys.

## In an LLD interview

Strategy is the pattern interviewers most expect you to reach for, because most classic problems have a "rule that varies":

- **Parking lot:** `FeeStrategy` per vehicle type or per pricing plan (hourly, flat weekend, EV free for two hours). `ParkingLot` or `ExitGate` calls `feeStrategy.fee(ticket)` and never switches on vehicle type. Slot allocation (nearest to entrance, lowest floor first) is a second strategy.
- **Splitwise:** `SplitStrategy` with `EqualSplit`, `ExactSplit`, and `PercentSplit`, each validating and computing shares for an `Expense`.
- **Elevator:** the dispatch rule that picks which car answers a hall call (nearest car, least loaded, SCAN-style) is a `DispatchStrategy` held by the `ElevatorController`.

**What to say:** "The fee rules will keep changing, so I'll put them behind a `FeeStrategy` interface with one method that takes the ticket and returns an amount. `ParkingLot` depends only on that interface; each rule is its own class, so I can test each one alone. The choice of strategy lives in one place, a map from vehicle type to strategy built at startup, so adding a rule means one new class and one line of wiring. I'll keep strategies stateless so they can be shared safely."

**Red flags interviewers notice:**

- Naming Strategy but keeping the `switch` inside the context and calling a strategy from each branch.
- Creating a strategy hierarchy for something that is just a different constant.
- Strategy interfaces with several methods where most implementations throw `UnsupportedOperationException`.
- Not being able to say who picks the strategy, or picking it inside the strategy classes themselves.

## Common mistakes

- **Leaving the `switch` inside the context** and just calling a strategy from each branch. Fix: move selection to a factory, map, or wiring code so the context only holds an interface.
- **Making strategies stateful and sharing them.** If a strategy stores per-request data in fields and is a shared singleton, concurrent requests corrupt each other. Fix: keep strategies stateless, put configuration in `final` fields, and pass per-call data as arguments.
- **Fat strategy interfaces.** An interface with five methods where most strategies throw `UnsupportedOperationException` for three of them breaks the [Liskov Substitution Principle (LSP)](#liskov-substitution-principle-lsp). Fix: split it into focused interfaces.
- **Using Strategy for a constant.** If `MiniFare` and `SedanFare` differ only in a per-km rate, a `RateCard` value object is simpler than two classes. Fix: parameterise first, add strategies when the formulas genuinely differ.
- **Letting strategies reach back into the context** through getters for everything. Fix: pass exactly the data they need (`Trip`) so they stay independent and testable.
- **Copying formulas between strategies.** A surge rule that re-types the sedan formula drifts the day someone changes one. Fix: compose, as `SurgeFare` wraps a base strategy.

## Interview questions

**Q: How does Strategy help with the Open/Closed Principle?**
The context depends only on the strategy interface, so adding a new algorithm means writing a new class and wiring it in. The context's code is not edited, so existing behaviour is not put at risk. The selection point (factory or config) may still change, but that is a small, focused edit.

**Q: Where does the `if-else` go after you apply Strategy?**
It moves to the place that chooses the strategy: a factory, a lookup map, or the dependency injection configuration. That code only selects; it never computes. You end up with one selection point instead of the same branching repeated in several methods.

**Q: Can a lambda be a strategy?**
Yes. Any single-method interface is a functional interface in Java, so `t -> new BigDecimal("499")` is a valid `FareStrategy`. Use lambdas for small, obvious rules and named classes for anything with configuration, tests, or more than a couple of lines.

**Q: What is the difference between Strategy and State?**
Structurally they look the same. The difference is who changes the delegate and why. With Strategy the client picks an algorithm and the strategies are unaware of each other; with State the current state object decides what the next state is, so transitions are part of the pattern.

**Q: Should strategies be stateless?**
Ideally yes, because a stateless strategy can be shared safely across threads and reused. If an algorithm needs configuration (a surge multiplier), make it an immutable field set in the constructor. Per-call data should come in as method parameters.

**Q: Which JDK types are examples of Strategy?**
`Comparator` is the classic one: `list.sort(Comparator.comparing(Order::total))` plugs a comparison strategy into a fixed sorting algorithm. `RejectedExecutionHandler` in `ThreadPoolExecutor` is another: the pool's behaviour is fixed, the overflow policy is pluggable.

**Q: When would you choose Template Method over Strategy?**
When the algorithm has a fixed skeleton and only one or two steps vary, and the variation is fixed per subclass rather than chosen at runtime. Template Method keeps the ordering enforced in one base class. Strategy is better when you need to switch at runtime, combine variants, or avoid an inheritance hierarchy.

**Q: Follow-up: different strategies need different inputs, for example a corporate rate needs a company ID but Mini does not. How do you keep one interface?**
Pass a richer context object (`Trip` carrying optional rider and company data) rather than growing the method signature per strategy. Strategy-specific configuration that does not change per call, like a rate card, goes into that strategy's constructor. If inputs truly diverge, that is a hint the variants are not one family and might deserve separate interfaces.

**Q: Follow-up: the pricing team wants to add rules without a redeploy. Does Strategy still help?**
Yes, but the strategies become data-driven: a `ConfigurableFare` strategy reads coefficients from a database or config service, and the registry maps keys to configured instances. Strategy gives you the seam; the configuration source decides whether new behaviour needs code or only data.

**Q: Follow-up: two strategies apply at once, such as a surge multiplier and a festival discount. How do you model that?**
Compose them. Either decorate (`new DiscountFare(new SurgeFare(new SedanFare(), 1.8), 0.1)`) or keep a list of adjustment strategies applied in order by the context. Make the ordering explicit, because discount-then-surge and surge-then-discount give different totals.

## Practice

Design the fee calculation for a parking lot. Bikes pay 10 per hour. Cars pay 40 per hour but never more than 300 per visit. Electric vehicles park free for the first two hours and then pay 30 per hour. Any stay under an hour is billed as one hour for hourly plans. The `FeeCalculator` must not contain a switch on vehicle type, and adding a new vehicle type should not edit it.

**Hint:** Build an `EnumMap<VehicleType, FeeStrategy>` at startup, and make the car cap a strategy that wraps an hourly strategy.

<details>
<summary>Show solution</summary>

Each rule is a `FeeStrategy`. `CappedFee` decorates any other strategy with a ceiling, so the car rule reuses `HourlyFee` rather than copying it, and the EV rule is short enough to be a lambda. `FeeCalculator` only looks up and delegates; it fails fast if a vehicle type has no rule.

```java
import java.util.EnumMap;
import java.util.Map;

enum VehicleType { BIKE, CAR, EV }

final class ParkingTicket {
    private final VehicleType type;
    private final int hoursParked;
    ParkingTicket(VehicleType type, int hoursParked) { this.type = type; this.hoursParked = hoursParked; }
    VehicleType type() { return type; }
    int hoursParked() { return hoursParked; }
}

interface FeeStrategy {
    int fee(ParkingTicket ticket);
}

class HourlyFee implements FeeStrategy {
    private final int perHour;
    HourlyFee(int perHour) { this.perHour = perHour; }
    public int fee(ParkingTicket t) { return Math.max(1, t.hoursParked()) * perHour; }
}

class CappedFee implements FeeStrategy {
    private final FeeStrategy base;
    private final int cap;                     // ceiling per visit
    CappedFee(FeeStrategy base, int cap) { this.base = base; this.cap = cap; }
    public int fee(ParkingTicket t) { return Math.min(base.fee(t), cap); }
}

class FeeCalculator {
    private final Map<VehicleType, FeeStrategy> strategies;
    FeeCalculator(Map<VehicleType, FeeStrategy> strategies) { this.strategies = strategies; }
    int charge(ParkingTicket ticket) {
        FeeStrategy s = strategies.get(ticket.type());
        if (s == null) throw new IllegalStateException("No fee rule for " + ticket.type());
        return s.fee(ticket);
    }
}

public class Main {
    public static void main(String[] args) {
        Map<VehicleType, FeeStrategy> rules = new EnumMap<>(VehicleType.class);
        rules.put(VehicleType.BIKE, new HourlyFee(10));
        rules.put(VehicleType.CAR, new CappedFee(new HourlyFee(40), 300));
        rules.put(VehicleType.EV, t -> t.hoursParked() <= 2 ? 0 : (t.hoursParked() - 2) * 30);

        FeeCalculator calculator = new FeeCalculator(rules);
        ParkingTicket[] tickets = {
            new ParkingTicket(VehicleType.BIKE, 3),
            new ParkingTicket(VehicleType.CAR, 4),
            new ParkingTicket(VehicleType.CAR, 10),
            new ParkingTicket(VehicleType.EV, 2),
            new ParkingTicket(VehicleType.EV, 5)
        };
        for (ParkingTicket t : tickets) {
            System.out.printf("%-4s %2dh -> %d%n", t.type(), t.hoursParked(), calculator.charge(t));
        }
    }
}
```

```output
BIKE  3h -> 30
CAR   4h -> 160
CAR  10h -> 300
EV    2h -> 0
EV    5h -> 90
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Swap algorithms behind one interface; vary *how*, keep *when* |
| Signal | `switch` on type where each branch computes the same kind of result |
| Participants | Strategy interface, concrete strategies, context, client |
| Mechanism | Composition, not inheritance |
| Variants | Class, lambda, enum constants, decorated strategies, registry map |
| Selection | Factory, map, or DI config; never inside the context |
| JDK | `Comparator`, `RejectedExecutionHandler` |
| Vs State | Client picks a strategy; states pick the next state |

## Quiz

```quiz
[
  {"q": "Which code smell most strongly suggests the Strategy pattern?", "options": ["A class with too many fields", "A switch on a type where each branch computes the same kind of result differently", "Two classes that call each other in a cycle", "A method that is called from many places"], "answer": 1, "why": "Strategy replaces type-based branching over interchangeable algorithms with polymorphic objects."},
  {"q": "In Strategy, who usually decides which concrete strategy is used?", "options": ["The concrete strategy itself", "The previous strategy", "The JVM at class-loading time", "The client or wiring code outside the context"], "answer": 3, "why": "The client or configuration selects the strategy; letting the delegate choose its successor is what State does."},
  {"q": "Which JDK type is a textbook strategy?", "options": ["java.util.Comparator", "java.lang.Thread", "java.util.Iterator", "java.io.Serializable"], "answer": 0, "why": "A Comparator plugs a comparison algorithm into a fixed sorting routine."},
  {"q": "A singleton strategy stores the current trip in a field before computing the fare. What is the main risk?", "options": ["It violates the Open/Closed Principle", "Concurrent requests can overwrite each other's trip and get wrong fares", "Lambdas can no longer implement the interface", "The context must now be abstract"], "answer": 1, "why": "Shared mutable state in a strategy is a race condition; pass per-call data as arguments instead."},
  {"q": "Two cab types differ only in their per-km rate. What is the simplest good design?", "options": ["Two strategy classes", "A Template Method with a rate hook", "One fare rule parameterised by a rate-card value", "A State machine for ride types"], "answer": 2, "why": "When variants differ only by data, pass the data; Strategy pays off when the formulas themselves differ."}
]
```
