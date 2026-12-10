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

### OCP and deliberately closed type sets

Sometimes you want the opposite: a set of types that is **closed** on purpose. In Java 8 the usual tools are an `enum` (a fixed list of constants, often with a `switch` over it) and the [Visitor](#visitor) pattern, where every operation is a visitor class with one method per type. With Visitor, adding a type means adding a method to the visitor interface, and the compiler then flags every visitor that does not implement it. (Newer Java versions also add direct language support for closed hierarchies.) This is the opposite trade-off to OCP-style open interfaces, often called the expression problem:

| Design | Adding a new type | Adding a new operation |
|---|---|---|
| Open interface, one method per operation | Easy: one new class | Hard: edit every implementation |
| Closed set: `enum` with `switch`, or Visitor | Hard: edit every `switch` or visitor (the compiler finds visitors) | Easy: one new `switch` or visitor class |

Neither is "more SOLID"; choose by which axis changes more often. Payment methods keep growing, so open interfaces fit; the node kinds of a parsed JSON value rarely change, so a closed set fits.

### Relation to other principles

OCP needs the [Dependency Inversion Principle](#dependency-inversion-principle-dip), because stable code must depend on the abstraction or there is nothing to plug into. It needs the [Liskov Substitution Principle](#liskov-substitution-principle-lsp), because an implementation that breaks the contract forces callers to add special cases, reopening them. [SRP](#single-responsibility-principle-srp) helps too: a class with one job has one obvious axis of variation.

> **Interview tip:** When you introduce an interface in a design round, say which change it protects against: "New vehicle types will be new `FareRule` classes; the engine will not change." That one sentence shows you are applying OCP deliberately rather than by reflex.

## How it works in code

The closed-to-extension version. Every vehicle lives inside one method, and surge rules for one type leak into the others.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;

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
    BigDecimal fare(String type, int km, boolean surge) {
        long rupees;
        switch (type) {
            case "MINI":  rupees = 40 + 10 * km; break;
            case "SEDAN": rupees = 60 + 14 * km; break;
            case "SUV":   rupees = 80 + 18 * km; break;
            default:      throw new IllegalArgumentException("unknown type " + type);
        }
        BigDecimal fare = BigDecimal.valueOf(rupees);
        if (surge) fare = fare.multiply(new BigDecimal(type.equals("SUV") ? "1.3" : "1.5"));  // rules for one type leak into all
        return fare.setScale(2, RoundingMode.HALF_UP);
    }
}
```

```output
MINI  12km: 160.00
SEDAN 12km: 342.00
SUV   12km: 296.00
EV    12km: unknown type EV
```

The electric cab is rejected. To support it you must edit `FareCalculator`, a class that already works for three other types, and retest all of them.

The open version. `FareRule` is the extension point; the engine only looks rules up and calls them.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        FareEngine engine = new FareEngine(Arrays.asList(
                new StandardFare("MINI", 40, 10, "1.5"),
                new StandardFare("SEDAN", 60, 14, "1.5"),
                new StandardFare("SUV", 80, 18, "1.3"),
                new ElectricFare(new StandardFare("EV", 60, 14, "1.5"), "0.10")));  // added, nothing edited

        System.out.println("MINI  12km: " + engine.fare("MINI", new Trip(12, false)));
        System.out.println("SEDAN 12km: " + engine.fare("SEDAN", new Trip(12, true)));
        System.out.println("SUV   12km: " + engine.fare("SUV", new Trip(12, false)));
        System.out.println("EV    12km: " + engine.fare("EV", new Trip(12, false)));
        System.out.println("EV surge  : " + engine.fare("EV", new Trip(12, true)));
    }
}

final class Trip {                                      // immutable value object
    private final int km; private final boolean surge;
    Trip(int km, boolean surge) { this.km = km; this.surge = surge; }
    int km() { return km; }
    boolean surge() { return surge; }
}

interface FareRule {                                    // the extension point
    String vehicleType();
    BigDecimal fare(Trip trip);                         // money as BigDecimal, never double
}

class StandardFare implements FareRule {
    private final String type; private final BigDecimal base, perKm, surgeFactor;
    StandardFare(String type, long base, long perKm, String surgeFactor) {
        this.type = type; this.base = BigDecimal.valueOf(base); this.perKm = BigDecimal.valueOf(perKm);
        this.surgeFactor = new BigDecimal(surgeFactor);
    }
    public String vehicleType() { return type; }
    public BigDecimal fare(Trip t) {
        BigDecimal f = base.add(perKm.multiply(BigDecimal.valueOf(t.km())));
        return (t.surge() ? f.multiply(surgeFactor) : f).setScale(2, RoundingMode.HALF_UP);
    }
}

class ElectricFare implements FareRule {                // new behaviour in a new class
    private final FareRule inner; private final BigDecimal greenDiscount;
    ElectricFare(FareRule inner, String greenDiscount) { this.inner = inner; this.greenDiscount = new BigDecimal(greenDiscount); }
    public String vehicleType() { return inner.vehicleType(); }
    public BigDecimal fare(Trip t) {
        return inner.fare(t).multiply(BigDecimal.ONE.subtract(greenDiscount)).setScale(2, RoundingMode.HALF_UP);
    }
}

class FareEngine {                                      // closed: never edited for new vehicles
    private final Map<String, FareRule> rules = new HashMap<>();
    FareEngine(List<FareRule> all) { for (FareRule r : all) rules.put(r.vehicleType(), r); }
    BigDecimal fare(String type, Trip trip) {
        FareRule rule = rules.get(type);
        if (rule == null) throw new IllegalArgumentException("unknown type " + type);
        return rule.fare(trip);
    }
}
```

```output
MINI  12km: 160.00
SEDAN 12km: 342.00
SUV   12km: 296.00
EV    12km: 205.20
EV surge  : 307.80
```

`FareEngine` and `StandardFare` were not touched to add electric cabs. The only edit was in `main`, the wiring code, which is the one place that decides which rules exist. If the wiring instead loaded every `FareRule` through `java.util.ServiceLoader.load(FareRule.class)`, even `main` would not change: a new rule would be a new class (with a public no-argument constructor, which `ServiceLoader` requires) plus one line in a `META-INF/services` file. `ElectricFare` wraps another rule, which is the Decorator pattern; choosing among rules by key is the Strategy pattern.

The refactor also removed hidden coupling: each surge factor now belongs to its own rule. MINI, SEDAN and SUV share one `StandardFare` class because they differ only by numbers; only behaviour that differs gets its own class. Fares are `BigDecimal` rounded to two decimal places, because money should never be held in `double`.

> **Watch out:** Keyed lookups like `Map<String, FareRule>` silently overwrite on duplicate keys. In production wiring, fail fast if two rules claim the same vehicle type instead of letting the last one win.

## Diagram

```mermaid
classDiagram
    class FareEngine {
        -rules
        ~fare(type, trip)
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
        ~km()
        ~surge()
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
| Different teams add variants (payment methods, vehicles, report formats) | The set of types is fixed by the domain; an `enum` or Visitor may be clearer |
| You ship a library or framework others extend without access to your source | You own all the code and a direct edit is small, local and well tested |
| Variants have distinct behaviour that deserves its own tests | The "variation" is just numbers; a config table is simpler than classes |
| A bug in one variant must not be able to break others | You are prototyping and the domain is still unclear |

Concrete costs: one interface, one class per behaviour variant, a registry, and harder navigation because readers must find which `FareRule` runs. On a real axis of change this pays back with the first new variant; on an imagined one it is pure overhead.

## Real-world usage

- **`java.util.Comparator`**: `List.sort` and `Collections.sort` never change, yet you can sort by any rule by passing a new comparator.
- **JDBC drivers**: since JDBC 4.0, `java.sql.DriverManager` discovers `java.sql.Driver` implementations on the classpath through `java.util.ServiceLoader`, so a new database is supported by adding a jar.
- **`java.util.ServiceLoader`** in general: a jar declares an implementation of an interface in a `META-INF/services/<interface name>` file, and code that iterates `ServiceLoader.load(Interface.class)` picks it up without being edited.
- **`java.util.logging.Handler`**: new log destinations are added by attaching a new `Handler` subclass to a `Logger`, without editing `Logger` or the rest of the logging API.
- **`java.nio.file.spi.FileSystemProvider`**: new file systems, such as the JDK's own zip file system, plug into `FileSystems.newFileSystem` without changes to the `java.nio.file` API that callers use.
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

**Q: How does OCP relate to a deliberately closed set of types, such as an enum or a Visitor?**
They are opposite choices. Open interfaces make adding new types cheap but adding new operations expensive. A closed set (an `enum` with a `switch`, or a Visitor with one method per type) makes adding operations cheap; with Visitor, the compiler flags every visitor to update when a type is added. Choose based on which axis changes more often.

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

Each discount is a `DiscountRule` implementation that decides for itself whether it applies. `CheckoutService` receives the list of rules, applies each in order and records which ones fired. Adding `FirstOrderRule` required one new small class and one line in the wiring; the service is untouched. A real system would also define how rules stack (for example, a maximum combined discount), which would be another policy object rather than an edit to every rule.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<DiscountRule> rules = Arrays.asList(
                new FlatCouponRule("SAVE100", 100),
                new BulkItemRule(3, 5),
                new FirstOrderRule(10));                 // new rule: one new class, one line here
        CheckoutService checkout = new CheckoutService(rules);

        Cart regular = new Cart(1200, 2, "SAVE100", false);
        Cart bulkNewUser = new Cart(2000, 4, null, true);
        System.out.println("Regular:  " + checkout.payable(regular));
        System.out.println("Bulk new: " + checkout.payable(bulkNewUser));
    }
}

final class Cart {                                       // amounts in whole rupees (long), never double
    private final long subtotal; private final int items; private final String coupon; private final boolean firstOrder;
    Cart(long subtotal, int items, String coupon, boolean firstOrder) {
        this.subtotal = subtotal; this.items = items; this.coupon = coupon; this.firstOrder = firstOrder;
    }
    long subtotal() { return subtotal; }
    int items() { return items; }
    String coupon() { return coupon; }
    boolean firstOrder() { return firstOrder; }
}

interface DiscountRule {                                 // extension point
    String name();
    long discount(Cart cart);                            // 0 when the rule does not apply
}

final class FlatCouponRule implements DiscountRule {
    private final String code; private final long amount;
    FlatCouponRule(String code, long amount) { this.code = code; this.amount = amount; }
    public String name() { return "coupon " + code; }
    public long discount(Cart c) { return code.equals(c.coupon()) ? amount : 0; }
}

final class BulkItemRule implements DiscountRule {
    private final int minItems, percent;
    BulkItemRule(int minItems, int percent) { this.minItems = minItems; this.percent = percent; }
    public String name() { return "bulk"; }
    public long discount(Cart c) { return c.items() >= minItems ? c.subtotal() * percent / 100 : 0; }
}

final class FirstOrderRule implements DiscountRule {
    private final int percent;
    FirstOrderRule(int percent) { this.percent = percent; }
    public String name() { return "first order"; }
    public long discount(Cart c) { return c.firstOrder() ? c.subtotal() * percent / 100 : 0; }
}

class CheckoutService {                                  // closed: unchanged when rules are added
    private final List<DiscountRule> rules;
    CheckoutService(List<DiscountRule> rules) { this.rules = new ArrayList<>(rules); }

    String payable(Cart cart) {
        long total = cart.subtotal();
        List<String> applied = new ArrayList<>();
        for (DiscountRule r : rules) {
            long d = r.discount(cart);
            if (d > 0) { total -= d; applied.add(r.name() + " -" + d); }
        }
        return Math.max(total, 0) + " " + applied;
    }
}
```

```output
Regular:  1100 [coupon SAVE100 -100]
Bulk new: 1700 [bulk -100, first order -200]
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
| Opposite tool | An `enum` or Visitor when the set of types is fixed and operations grow |

## Quiz

```quiz
[
  {"q": "Which change best follows OCP when adding an electric cab fare?", "options": ["Add a new case to the existing switch", "Copy FareCalculator and edit the copy", "Add a new class implementing FareRule and register it", "Add a boolean isElectric parameter to every fare method"], "answer": 2, "why": "New behaviour arrives as a new implementation while the engine stays unchanged."},
  {"q": "In which situation is a closed set of types (an enum or a Visitor) a better fit than open interfaces?", "options": ["The set of types is fixed and new operations are added often", "Third parties must add new types", "Every type comes from a plugin jar", "Types are discovered at runtime"], "answer": 0, "why": "A closed set makes adding operations easy; with Visitor the compiler flags every visitor when a type is added."},
  {"q": "Vehicle types differ only by base fare and per-km rate. What is the simplest OCP-friendly design?", "options": ["One subclass per vehicle", "A Decorator per vehicle", "An abstract factory per vehicle", "One class parameterised by data from a table"], "answer": 3, "why": "When variants differ only in data, adding a row extends behaviour without new classes."},
  {"q": "A new FareRule throws UnsupportedOperationException for surge trips, so FareEngine adds an instanceof check. Which principle broke first, reopening the engine?", "options": ["Interface Segregation", "Liskov Substitution", "DRY", "Law of Demeter"], "answer": 1, "why": "An implementation that breaks the interface contract forces callers to special-case it, which undoes OCP."},
  {"q": "Which statement about 'closed for modification' is true?", "options": ["Closed classes may never be edited, even for bug fixes", "Closed means the class is declared final", "The class does not need to change for the anticipated kind of new requirement", "Closed means all fields are private"], "answer": 2, "why": "Closure is relative to an axis of change; bug fixes and refactoring are still allowed."}
]
```
