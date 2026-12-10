---
title: Open/Closed Principle (OCP)
importance: High
minutes: 18
summary: How to add new behaviour by writing new code instead of editing tested code, and how to choose extension points that pay for themselves.
---

> **In one line:** Software entities should be open for extension but closed for modification: you add new behaviour by adding new code, not by editing code that already works.

> **Analogy:** A power strip is closed for modification and open for extension. You never rewire the strip to use a new kettle; you plug the kettle into a standard socket. The analogy breaks down when the new device needs a plug shape the socket never anticipated, which is exactly the case where OCP stops protecting you and the "socket" itself has to change.

A cab booking app calculates fares with one method containing a `switch` on vehicle type: mini, sedan, SUV. Each case has its own base fare, per-kilometre rate and surge rules. When electric cabs launch with a green discount, a developer adds a fourth case, accidentally changes the SUV branch during a merge, and SUV fares go up overnight. Every new vehicle risks breaking the old ones because they all live in one block of code. OCP is about arranging the code so that a new vehicle type is a new class and the fare engine does not change at all.

## The idea

Bertrand Meyer described the principle in 1988 in *Object-Oriented Software Construction*. His version relied on inheritance: once a class is published and others depend on it, leave its source alone and extend it by subclassing. Robert C. Martin popularised the version used today in the 1990s, which relies on **abstractions and polymorphism**. Client code depends on an interface; new behaviour arrives as new implementations of that interface. Martin made OCP the "O" in SOLID.

| Term | Meaning |
|---|---|
| Open for extension | You can make the module do new things |
| Closed for modification | You do not need to change its existing source to do so |
| Extension point | The interface, hook or plug-in slot where new behaviour attaches |
| Protected variation | Shielding stable code from a part that is expected to vary (Craig Larman's name for the same idea) |
| Switch smell | A `switch` or `if`-chain on a type code that keeps growing, often copied in several places |

### What "closed" really means

"Closed" does not mean frozen forever. You still fix bugs in a closed class and refactor it. It means the class does not need to change **for this particular kind of new requirement**. If every new payment method forces an edit to `CheckoutService`, its correctness depends on every future edit being done carefully.

Some code always has to change, for example the place that decides which implementations exist. The goal is to keep that change small and in one predictable place, usually a factory, a registry or the dependency-injection wiring, rather than scattered through business logic.

> **Key insight:** OCP is not "never edit code". It is "make the most common kind of change an addition". Pick the axis of change you see most often and make that axis cheap.

### OCP depends on prediction

You can only be closed against the kinds of change you built for. If vehicle type is an extension point but the next requirement is "fares depend on the city", the code is not closed against that and must be edited. Meyer and Martin both acknowledged this: no design is closed against every change, so the designer has to choose. This is why experienced engineers add an extension point **when the first real variation appears or is clearly on the roadmap**, not upfront for every class. Adding interfaces "just in case" is a classic way to violate [YAGNI](#yagni-you-arent-gonna-need-it) while believing you are following OCP.

### How OCP is achieved

The core mechanism is dynamic dispatch: the caller holds a reference typed as an interface and calls a method; the runtime picks the implementation. Patterns package this idea: [Strategy](#strategy) picks one algorithm from a family, [Decorator](#decorator) wraps behaviour to add something, Template Method fixes a skeleton with variable steps, and Observer and Chain of Responsibility add reactions or processing steps.

Data-driven designs also satisfy OCP. If vehicles only differ by base fare and per-kilometre rate, a configuration table is open for extension (add a row) without a single new class.

> **Watch out:** A growing `switch` is the smell, but the cure is not always a class hierarchy. If the variants differ only by numbers, use data. Reach for polymorphism when the variants differ in *behaviour*.

### OCP and sealed types

Java 17 made sealed classes and interfaces a standard feature, and Java 21 finalised pattern matching for `switch`. A sealed interface deliberately **closes** a hierarchy: `sealed interface Shape permits Circle, Square`. A `switch` over it with no `default` is checked by the compiler for exhaustiveness. This is the opposite trade-off to OCP-style open interfaces, often called the expression problem:

| Design | Adding a new type | Adding a new operation |
|---|---|---|
| Open interface, one method per operation | Easy: one new class | Hard: edit every implementation |
| Sealed type plus exhaustive `switch` | Hard: edit every `switch` (compiler finds them) | Easy: one new `switch` |

Neither is "more SOLID"; choose by which axis changes more often. Payment methods keep growing, so open interfaces fit; the node kinds of a parsed JSON value rarely change, so sealed types fit.

### Relation to other principles

OCP needs the [Dependency Inversion Principle](#dependency-inversion-principle-dip), because stable code must depend on the abstraction or there is nothing to plug into. It needs the [Liskov Substitution Principle](#liskov-substitution-principle-lsp), because an implementation that breaks the contract forces callers to add special cases, reopening them. [SRP](#single-responsibility-principle-srp) helps too: a class with one job has one obvious axis of variation.

> **Interview tip:** When you introduce an interface in a design round, say which change it protects against: "New vehicle types will be new `FareRule` classes; the engine will not change." That one sentence shows you are applying OCP deliberately rather than by reflex.

## How it works in code

The closed-to-extension version. Every vehicle lives inside one method, and surge rules for one type leak into the others.

```java
public class Main {
    public static void main(String[] args) {
        FareCalculator calc = new FareCalculator();
        System.out.println("MINI  12km: " + calc.fare("MINI", 12, false));
        System.out.println("SEDAN 12km: " + calc.fare("SEDAN", 12, true));
        System.out.println("SUV   12km: " + calc.fare("SUV", 12, false));
        try {
            System.out.println("EV    12km: " + calc.fare("EV", 12, false));
        } catch (IllegalArgumentException e) {
            System.out.println("EV    12km: " + e.getMessage());           // not supported yet
        }
    }
}

class FareCalculator {
    double fare(String type, double km, boolean surge) {
        double fare;
        switch (type) {
            case "MINI"  -> fare = 40 + 10 * km;
            case "SEDAN" -> fare = 60 + 14 * km;
            case "SUV"   -> fare = 80 + 18 * km;
            default      -> throw new IllegalArgumentException("unknown type " + type);
        }
        if (surge) fare *= type.equals("SUV") ? 1.3 : 1.5;   // rules for one type leak into all
        return fare;
    }
}
```

```output
MINI  12km: 160.0
SEDAN 12km: 342.0
SUV   12km: 296.0
EV    12km: unknown type EV
```

The electric cab is rejected. To support it you must edit `FareCalculator`, a class that already works for three other types, and retest all of them.

The open version. `FareRule` is the extension point; the engine only looks rules up and calls them.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        FareEngine engine = new FareEngine(List.of(
                new StandardFare("MINI", 40, 10, 1.5),
                new StandardFare("SEDAN", 60, 14, 1.5),
                new StandardFare("SUV", 80, 18, 1.3),
                new ElectricFare(new StandardFare("EV", 60, 14, 1.5), 0.10)));  // added, nothing edited

        System.out.println("MINI  12km: " + engine.fare("MINI", new Trip(12, false)));
        System.out.println("SEDAN 12km: " + engine.fare("SEDAN", new Trip(12, true)));
        System.out.println("SUV   12km: " + engine.fare("SUV", new Trip(12, false)));
        System.out.println("EV    12km: " + engine.fare("EV", new Trip(12, false)));
        System.out.println("EV surge  : " + engine.fare("EV", new Trip(12, true)));
    }
}

record Trip(double km, boolean surge) {}

interface FareRule {                                    // the extension point
    String vehicleType();
    double fare(Trip trip);
}

class StandardFare implements FareRule {
    private final String type; private final double base, perKm, surgeFactor;
    StandardFare(String type, double base, double perKm, double surgeFactor) {
        this.type = type; this.base = base; this.perKm = perKm; this.surgeFactor = surgeFactor;
    }
    public String vehicleType() { return type; }
    public double fare(Trip t) {
        double f = base + perKm * t.km();
        return t.surge() ? f * surgeFactor : f;
    }
}

class ElectricFare implements FareRule {                // new behaviour in a new class
    private final FareRule inner; private final double greenDiscount;
    ElectricFare(FareRule inner, double greenDiscount) { this.inner = inner; this.greenDiscount = greenDiscount; }
    public String vehicleType() { return inner.vehicleType(); }
    public double fare(Trip t) { return Math.round(inner.fare(t) * (1 - greenDiscount) * 100) / 100.0; }
}

class FareEngine {                                      // closed: never edited for new vehicles
    private final Map<String, FareRule> rules = new HashMap<>();
    FareEngine(List<FareRule> all) { for (FareRule r : all) rules.put(r.vehicleType(), r); }
    double fare(String type, Trip trip) {
        FareRule rule = rules.get(type);
        if (rule == null) throw new IllegalArgumentException("unknown type " + type);
        return rule.fare(trip);
    }
}
```

```output
MINI  12km: 160.0
SEDAN 12km: 342.0
SUV   12km: 296.0
EV    12km: 205.2
EV surge  : 307.8
```

`FareEngine` and `StandardFare` were not touched to add electric cabs. The only edit was in `main`, the wiring code, which is the one place that decides which rules exist. In a Spring application that list would be every `FareRule` bean, injected automatically as a `List<FareRule>`, so even the wiring would not change. `ElectricFare` wraps another rule, which is the Decorator pattern; choosing among rules by key is the Strategy pattern.

The refactor also removed hidden coupling: each surge factor now belongs to its own rule. MINI, SEDAN and SUV share one `StandardFare` class because they differ only by numbers; only behaviour that differs gets its own class.

> **Watch out:** Keyed lookups like `Map<String, FareRule>` silently overwrite on duplicate keys. In production wiring, fail fast if two rules claim the same vehicle type instead of letting the last one win.

## Diagram

```mermaid
classDiagram
    class FareEngine {
        -rules
        +fare(type, trip)
    }
    class FareRule {
        <<interface>>
        +vehicleType()
        +fare(trip)
    }
    class StandardFare {
        +vehicleType()
        +fare(trip)
    }
    class ElectricFare {
        -inner
        +vehicleType()
        +fare(trip)
    }
    class Trip {
        +km
        +surge
    }
    FareEngine --> FareRule
    FareRule <|.. StandardFare
    FareRule <|.. ElectricFare
    ElectricFare --> FareRule : wraps
    FareRule ..> Trip
```

The engine depends only on the `FareRule` interface; `ElectricFare` decorates another rule, so new vehicle rules plug in as new classes without changing the engine.

## When to use it and when not to

| Apply OCP when | Do not force it when |
|---|---|
| A `switch` on a type code keeps growing or is copied in several classes | There are two stable cases and no sign of more |
| Different teams add variants (payment methods, vehicles, report formats) | The set of types is fixed by the domain; a sealed type may be clearer |
| You ship a library or framework others extend without access to your source | You own all the code and a direct edit is small, local and well tested |
| Variants have distinct behaviour that deserves its own tests | The "variation" is just numbers; a config table is simpler than classes |
| A bug in one variant must not be able to break others | You are prototyping and the domain is still unclear |

Concrete costs: one interface, one class per behaviour variant, a registry, and harder navigation because readers must find which `FareRule` runs. On a real axis of change this pays back with the first new variant; on an imagined one it is pure overhead.

## Real-world usage

- **`java.util.Comparator`**: `List.sort` and `Collections.sort` never change, yet you can sort by any rule by passing a new comparator.
- **JDBC drivers**: since JDBC 4.0, `java.sql.DriverManager` discovers `java.sql.Driver` implementations on the classpath through `java.util.ServiceLoader`, so a new database is supported by adding a jar.
- **`java.util.ServiceLoader`** in general: the JDK's service provider mechanism lets a module declare an interface and have implementations supplied by other modules (`provides ... with ...` in `module-info.java`).
- **Jakarta Servlet `Filter`** and **Spring MVC `HandlerInterceptor`**: new cross-cutting request processing is added by registering a class, not by editing the container or the dispatcher.
- **Spring collection injection**: a constructor parameter of type `List<PaymentGateway>` receives every bean of that type, so a new gateway is a new `@Component`.
- **`java.util.stream.Collector`**: `Stream.collect` accepts any collector, so new aggregation behaviour (including your own via `Collector.of`) needs no change to the stream library.

## In an LLD interview

OCP is rarely asked by name in a design round, but it is what interviewers grade when they add a follow-up requirement halfway through.

- **Parking lot:** pricing per vehicle type or per hour band is the classic extension point. A `PricingStrategy` interface lets you add "weekend pricing" or "EV charging spots" without editing `ParkingLot` or `Ticket`. Spot allocation (`SpotAllocationStrategy`: nearest, by floor) is a second axis.
- **Notification service:** channels (email, SMS, push, WhatsApp) implement a `NotificationChannel` interface. The `NotificationService` loops over channels chosen by user preference and never changes when a new channel arrives.
- **Splitwise:** split types (equal, exact, percentage, shares) are separate `SplitStrategy` classes. Adding "split by adjustment" is a new class plus validation of its own input.

**What to say:** "I expect new vehicle types and pricing rules to be the most common change, so I'll put pricing behind a `PricingStrategy` interface and inject the strategies into `ParkingLot`. Adding a new rule is a new class plus one line of wiring; the lot, the ticket and existing rules don't change. I won't add interfaces for parts I don't expect to vary, like `Ticket`, to keep the design small."

Red flags interviewers notice:

- A single `calculate()` with `if (type == CAR) ... else if (type == BIKE)` that would need editing for the follow-up requirement.
- An interface for every class with exactly one implementation and no stated reason.
- Adding a new variant still requires editing an `enum`, a factory `switch` and a validator in three different places.
- Subclassing a concrete working class and overriding half its methods to "extend" it.

## Common mistakes

- **Abstracting everything upfront.** Interfaces for every class "to be open" add clutter. Fix: introduce the extension point when the second real variant appears or is on the roadmap.
- **Copying the switch instead of removing it.** Moving one `switch` into a factory is fine; leaving the same `switch` in the calculator, the validator and the report is not. Fix: keep at most one selection point, ideally a registry keyed by type.
- **Leaky extension points.** If adding a vehicle still needs edits to a shared `enum` and two `if` statements elsewhere, the design is not closed. Fix: let each implementation carry its own key and metadata, as `vehicleType()` does above.
- **Extending by overriding concrete classes.** Overriding pieces of a working class couples the new code to the old internals (the fragile base class problem). Fix: implement an interface, and reuse behaviour by composition or decoration.
- **Turning pure data into classes.** If variants differ only by numbers, a class per variant is noise. Fix: one class parameterised by data, or a configuration table.
- **Implementations that break the contract.** A new rule that throws for some inputs forces callers to add `instanceof` checks, which reopens the caller. Fix: respect the interface's contract (LSP) or change the interface deliberately.

## Interview questions

**Q: What does "open for extension, closed for modification" mean?**
You can add new behaviour to a module without changing its existing, tested source. In modern Java this usually means the stable code depends on an interface and new behaviour arrives as new implementations, selected by configuration or wiring.

**Q: Who introduced OCP, and how did the meaning change?**
Bertrand Meyer described it in 1988 in *Object-Oriented Software Construction*, using implementation inheritance: extend a published class by subclassing it. Robert C. Martin reframed it around abstract interfaces and polymorphism, which is the version taught today as part of SOLID.

**Q: Is it possible to be fully closed to modification?**
No. Some code must change to register or select the new behaviour, typically a factory, a registry or DI configuration. Also, a design is only closed against the kinds of change it anticipated. The aim is to confine the unavoidable edit to one small, safe place.

**Q: How do you decide where to put an extension point?**
Look for real, repeated variation: a growing `switch`, a feature that product already asks for in variants, or code that other teams need to extend. Add the abstraction when the second variant forces an edit, so later variants become additions.

**Q: How do OCP and sealed classes relate?**
They are opposite choices. Open interfaces make adding new types cheap but adding new operations expensive. Sealed hierarchies with exhaustive `switch` make adding operations cheap, and the compiler finds every `switch` to update when a type is added. Choose based on which axis changes more often.

**Q: Follow-up: your fare engine now needs city-specific pricing, which you did not anticipate. Does that mean the design failed?**
No; it means the new axis was not one the design was closed against, which is normal. You would refactor once to make city an input or a second extension point, for example a `FareRule` lookup keyed by city and vehicle, so that the next city is an addition. Admitting this calmly is better than claiming a design can anticipate everything.

**Q: Follow-up: two teams each register a `FareRule` for "EV". What happens in your design, and what should happen?**
With a plain `HashMap`, the last registration silently wins, which is a nasty bug. The engine should detect duplicate keys at startup and fail fast, or the design should make precedence explicit, such as a priority or a decorator chain. Extension points need clear rules for conflicts.

**Q: Is a configuration table compatible with OCP?**
Yes. If variants differ only in data, adding a row extends behaviour without editing code, which is OCP at its cheapest.

## Practice

An e-commerce checkout applies discounts: a flat coupon, a bulk-purchase discount for 3 or more items, and now product wants a 10% first-order discount. Today all three live in one `if`-chain in `CheckoutService`. Redesign it so that a new discount is a new class and `CheckoutService` never changes. The output should show the payable amount and which discounts were applied, in order.

**Hint:** Give each rule a method that returns the discount amount, or zero when it does not apply, and let the service loop over an injected list.

<details>
<summary>Show solution</summary>

Each discount is a `DiscountRule` implementation that decides for itself whether it applies. `CheckoutService` receives the list of rules, applies each in order and records which ones fired. Adding `FirstOrderRule` required a new record and one line in the wiring; the service is untouched. A real system would also define how rules stack (for example, a maximum combined discount), which would be another policy object rather than an edit to every rule.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<DiscountRule> rules = List.of(
                new FlatCouponRule("SAVE100", 100),
                new BulkItemRule(3, 0.05),
                new FirstOrderRule(0.10));               // new rule: one new class, one line here
        CheckoutService checkout = new CheckoutService(rules);

        Cart regular = new Cart(1200, 2, "SAVE100", false);
        Cart bulkNewUser = new Cart(2000, 4, null, true);
        System.out.println("Regular:  " + checkout.payable(regular));
        System.out.println("Bulk new: " + checkout.payable(bulkNewUser));
    }
}

record Cart(double subtotal, int items, String coupon, boolean firstOrder) {}

interface DiscountRule {                                 // extension point
    String name();
    double discount(Cart cart);                          // 0 when the rule does not apply
}

record FlatCouponRule(String code, double amount) implements DiscountRule {
    public String name() { return "coupon " + code; }
    public double discount(Cart c) { return code.equals(c.coupon()) ? amount : 0; }
}

record BulkItemRule(int minItems, double rate) implements DiscountRule {
    public String name() { return "bulk"; }
    public double discount(Cart c) { return c.items() >= minItems ? c.subtotal() * rate : 0; }
}

record FirstOrderRule(double rate) implements DiscountRule {
    public String name() { return "first order"; }
    public double discount(Cart c) { return c.firstOrder() ? c.subtotal() * rate : 0; }
}

class CheckoutService {                                  // closed: unchanged when rules are added
    private final List<DiscountRule> rules;
    CheckoutService(List<DiscountRule> rules) { this.rules = List.copyOf(rules); }

    String payable(Cart cart) {
        double total = cart.subtotal();
        List<String> applied = new ArrayList<>();
        for (DiscountRule r : rules) {
            double d = r.discount(cart);
            if (d > 0) { total -= d; applied.add(r.name() + " -" + d); }
        }
        return Math.max(total, 0) + " " + applied;
    }
}
```

```output
Regular:  1100.0 [coupon SAVE100 -100.0]
Bulk new: 1700.0 [bulk -100.0, first order -200.0]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Extend with new code, do not edit working code |
| Origin | Meyer 1988 (inheritance); Martin's version uses interfaces |
| Mechanism | Depend on an abstraction; polymorphism picks the behaviour |
| Tools | Strategy, Decorator, Template Method, Observer, plug-in registries |
| Smell | A growing `switch` on a type code, copied in several places |
| Not absolute | Wiring or factory code still changes; closed only on anticipated axes |
| Timing | Add the extension point when the second real variant appears |
| Opposite tool | Sealed types when the set of types is fixed and operations grow |

## Quiz

```quiz
[
  {"q": "Which change best follows OCP when adding an electric cab fare?", "options": ["Add a new case to the existing switch", "Copy FareCalculator and edit the copy", "Add a new class implementing FareRule and register it", "Add a boolean isElectric parameter to every fare method"], "answer": 2, "why": "New behaviour arrives as a new implementation while the engine stays unchanged."},
  {"q": "In which situation is a sealed interface with an exhaustive switch a better fit than open interfaces?", "options": ["The set of types is fixed and new operations are added often", "Third parties must add new types", "Every type comes from a plugin jar", "Types are discovered at runtime"], "answer": 0, "why": "Sealed types make adding operations easy and let the compiler check all cases."},
  {"q": "Vehicle types differ only by base fare and per-km rate. What is the simplest OCP-friendly design?", "options": ["One subclass per vehicle", "A Decorator per vehicle", "An abstract factory per vehicle", "One class parameterised by data from a table"], "answer": 3, "why": "When variants differ only in data, adding a row extends behaviour without new classes."},
  {"q": "A new FareRule throws UnsupportedOperationException for surge trips, so FareEngine adds an instanceof check. Which principle broke first, reopening the engine?", "options": ["Interface Segregation", "Liskov Substitution", "DRY", "Law of Demeter"], "answer": 1, "why": "An implementation that breaks the interface contract forces callers to special-case it, which undoes OCP."},
  {"q": "Which statement about 'closed for modification' is true?", "options": ["Closed classes may never be edited, even for bug fixes", "Closed means the class is declared final", "The class does not need to change for the anticipated kind of new requirement", "Closed means all fields are private"], "answer": 2, "why": "Closure is relative to an axis of change; bug fixes and refactoring are still allowed."}
]
```
