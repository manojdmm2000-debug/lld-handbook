---
title: Tradeoffs of SOLID
importance: Medium
minutes: 18
summary: What each SOLID principle costs, where the principles conflict with each other and with simplicity, and how to right-size a design.
---

> **In one line:** Every SOLID principle buys cheaper future change by adding structure today, so the skill is spending that structure only where change actually happens.

> **Analogy:** SOLID is like insurance. A policy on your house in a flood zone is wise; insuring every coffee mug you own costs more in premiums and paperwork than the mugs are worth. The analogy breaks in one place: with code you can often buy the policy after the flood is announced, because a small, tested class can be refactored in an hour.

A parking garage app charges Rs 30 for the first hour and Rs 20 for each extra hour, with a daily cap. One engineer writes a 15-line class. Another, fresh from a SOLID workshop, produces two interfaces, a decorator, a factory and a calculator. Both give identical fees. Six months later the rules have not changed once, and new joiners spend a morning finding where "20" lives. In a chain where pricing changes monthly per city, the second design would have paid for itself many times. Same code, different context, different verdict.

## The idea

SOLID principles are heuristics for managing change, not laws of correctness. A program that follows all five can still be wrong. Each principle adds structure (an interface, a split, an indirection) to make one kind of change cheaper. If that change never comes, the structure is pure cost: more files to read and more names to learn.

### What each principle buys and costs

| Principle | What it buys | What it costs | Pays off when |
|---|---|---|---|
| [SRP](#single-responsibility-principle-srp) | Changes stay local to one actor | More classes; one feature spread across files | Several teams or reasons change the same code |
| OCP | Add variants without editing old code | Interfaces, registries, indirection; you must guess the axis | Variants keep arriving on a known axis |
| LSP | Polymorphism you can trust | Sometimes gives up convenient inheritance; more types | Hierarchies are used through the base type |
| ISP | Narrow dependencies, easy fakes | Many small interfaces; harder to see the whole object | Different clients use different subsets |
| DIP | Testable core, swappable infrastructure | Ports, adapters, wiring code | Details are volatile, slow or external |

LSP is the odd one out: it is closer to a correctness rule, because a subtype that breaks the base contract breaks callers. The real LSP decision is whether to use a hierarchy at all. The other four are dials you turn up or down.

### The principles pull against each other

- **SRP versus cohesion.** If two classes always change together, SRP pushed too far has *lowered* [cohesion](#coupling-and-cohesion).
- **OCP versus YAGNI.** OCP asks for extension points; [YAGNI](#yagni-you-arent-gonna-need-it) warns against building them before they are needed. The usual resolution is to add the extension point when the second or third real variant arrives. This is close to the "rule of three" that Martin Fowler credits to Don Roberts in *Refactoring*.
- **ISP versus discoverability.** Ten tiny interfaces are precise but hide what an object can actually do.
- **DIP versus directness.** Every port is an extra hop. Behind a stable in-process class such as a money formatter, it buys nothing.
- **All of them versus [KISS](#kiss-keep-it-simple-stupid).** Each principle adds concepts; simplicity subtracts them.

> **Key insight:** An abstraction is a prediction. An interface says "this will vary along this axis". When the prediction is right, the code bends easily; when it is wrong, you pay twice, once to build the wrong seam and again to remove or reshape it.

### Hidden costs teams underestimate

1. **Navigation.** "Go to implementation" offers five choices, and the debugger steps through layers of delegation.
2. **Wrong abstractions.** An interface designed before the second implementation is shaped like the first one, and reshaping an interface with many implementers is harder than changing one class.
3. **Wiring.** DIP moves construction to the edges, where a large object graph needs a container or lots of setup code.
4. **Change amplification.** One new field flowing through a port, adapter, DTO and mapper means four edits for a one-line feature.

Fowler's code-smell catalogue names structure added "just in case": *Speculative Generality*.

### Performance is rarely the cost

HotSpot profiles call sites and can inline interface calls that see only one or two receiver types, so a single-implementation interface usually costs nothing measurable. Megamorphic sites (many types) are not inlined, which matters only in very hot loops. The cost of SOLID is paid in human understanding, not CPU.

> **Interview tip:** When an interviewer asks "isn't this over-engineered?", do not defend every class. Name the cost ("one more hop to read"), name the change it buys ("a new city plan without editing `Garage`"), and offer to inline it if that change is not expected. Showing you can weigh both sides scores higher than either extreme.

### Under-applying is a real failure too

Hard-wiring a payment SDK into business logic "because YAGNI" means every unit test needs the network. Boundaries to databases, vendors, clocks and networks pay off immediately, because tests need a fake on day one: the second implementation already exists. See [Overengineering vs Good Design](#overengineering-vs-good-design).

## How it works in code

The direct version. One class, every rule visible.

```java
public class Main {
    public static void main(String[] args) {
        ParkingFee fee = new ParkingFee();
        for (int minutes : new int[] {20, 60, 61, 185, 900}) {
            System.out.println(minutes + " min -> Rs " + fee.forMinutes(minutes));
        }
    }
}

class ParkingFee {
    private static final int FIRST_HOUR = 30, EXTRA_HOUR = 20, DAILY_CAP = 200;

    int forMinutes(int minutes) {
        if (minutes <= 0) throw new IllegalArgumentException("minutes must be positive");
        int hours = (minutes + 59) / 60;                       // round up to whole hours
        int fee = FIRST_HOUR + (hours - 1) * EXTRA_HOUR;
        return Math.min(fee, DAILY_CAP);
    }
}
```

```output
20 min -> Rs 30
60 min -> Rs 30
61 min -> Rs 50
185 min -> Rs 90
900 min -> Rs 200
```

The fully "SOLID" version of the same rules. It is not wrong, and every piece follows a principle, but notice how much you must read to find the numbers.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        FeePolicyFactory factory = new FeePolicyFactory();
        FeeCalculator calc = new FeeCalculator(factory.create("STANDARD"), new CeilHourRounding());
        for (int minutes : new int[] {20, 60, 61, 185, 900}) {
            System.out.println(minutes + " min -> Rs " + calc.calculate(new Stay(minutes)));
        }
    }
}

final class Stay {
    private final int minutes;
    Stay(int minutes) {
        if (minutes <= 0) throw new IllegalArgumentException("minutes must be positive");
        this.minutes = minutes;
    }
    int minutes() { return minutes; }
}

interface RoundingRule { int billableHours(Stay stay); }
interface FeePolicy { int feeFor(int hours); }

class CeilHourRounding implements RoundingRule {
    public int billableHours(Stay s) { return (s.minutes() + 59) / 60; }
}

class HourlyFeePolicy implements FeePolicy {
    private final int firstHour, extraHour;
    HourlyFeePolicy(int firstHour, int extraHour) { this.firstHour = firstHour; this.extraHour = extraHour; }
    public int feeFor(int hours) { return firstHour + (hours - 1) * extraHour; }
}

class DailyCap implements FeePolicy {                         // decorator
    private final FeePolicy inner; private final int cap;
    DailyCap(FeePolicy inner, int cap) { this.inner = inner; this.cap = cap; }
    public int feeFor(int hours) { return Math.min(inner.feeFor(hours), cap); }
}

class FeePolicyFactory {
    FeePolicy create(String plan) {
        switch (plan) {
            case "STANDARD": return new DailyCap(new HourlyFeePolicy(30, 20), 200);
            default: throw new IllegalArgumentException("unknown plan " + plan);
        }
    }
}

class FeeCalculator {
    private final FeePolicy policy; private final RoundingRule rounding;
    FeeCalculator(FeePolicy policy, RoundingRule rounding) { this.policy = policy; this.rounding = rounding; }
    int calculate(Stay stay) { return policy.feeFor(rounding.billableHours(stay)); }
}
```

```output
20 min -> Rs 30
60 min -> Rs 30
61 min -> Rs 50
185 min -> Rs 90
900 min -> Rs 200
```

Identical output, eight types instead of one. A one-case factory, a one-implementation rounding interface and a decorator for a cap every plan has: each is a prediction that has not come true.

> **Watch out:** "It follows SOLID" is not an argument on its own. Count the predictions in a design (every interface with one implementation, every factory with one case) and ask which of them has evidence behind it.

### The right-sized version

Now a real change arrives: the company opens a Mumbai garage with different prices. That is evidence for exactly one axis of variation, the price plan. Rounding is still the same everywhere, so it stays inline.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, FeePolicy> plans = new HashMap<>();
        plans.put("PUNE", new HourlyPlan(30, 20, 200));
        plans.put("MUMBAI", new HourlyPlan(50, 40, 400));
        for (String city : Arrays.asList("PUNE", "MUMBAI")) {
            Garage garage = new Garage(plans.get(city));
            for (int minutes : new int[] {20, 61, 900}) {
                System.out.println(city + " " + minutes + " min -> Rs " + garage.charge(minutes));
            }
        }
    }
}

interface FeePolicy { int feeFor(int billableHours); }

final class HourlyPlan implements FeePolicy {                 // a plan is just three numbers
    private final int firstHour, extraHour, dailyCap;
    HourlyPlan(int firstHour, int extraHour, int dailyCap) {
        this.firstHour = firstHour; this.extraHour = extraHour; this.dailyCap = dailyCap;
    }
    public int feeFor(int hours) {
        return Math.min(firstHour + (hours - 1) * extraHour, dailyCap);
    }
}

class Garage {
    private final FeePolicy policy;
    Garage(FeePolicy policy) { this.policy = policy; }

    int charge(int minutes) {
        if (minutes <= 0) throw new IllegalArgumentException("minutes must be positive");
        int hours = (minutes + 59) / 60;                       // rounding stays inline: one rule today
        return policy.feeFor(hours);
    }
}
```

```output
PUNE 20 min -> Rs 30
PUNE 61 min -> Rs 50
PUNE 900 min -> Rs 200
MUMBAI 20 min -> Rs 50
MUMBAI 61 min -> Rs 90
MUMBAI 900 min -> Rs 400
```

A new city with the same pricing shape is a new `HourlyPlan` value; a genuinely different shape (a flat night rate) is a second `FeePolicy`, and `Garage` is untouched, so OCP holds on the axis that varies. If a city later bills in 30-minute blocks, pull rounding out then. The move took minutes because the first version was small, as [Refactoring to SOLID](#refactoring-to-solid) shows.

### A practical way to decide

Ask three questions about any proposed abstraction:

1. **Is there a second implementation today, or a test that needs one?** If yes, the interface is justified.
2. **Has this code changed on this axis before, or is a change scheduled?** Change history is better evidence than imagination.
3. **What does it cost to add later?** For in-process code with tests, usually little. For a public API, a plugin contract or a persisted format, a lot, so think earlier.

If all three answers are "no", keep the code direct, with small methods and constants in one place so the seam is easy to cut later.

## Diagram

```mermaid
classDiagram
    class Main {
        +main()$
    }
    class Garage {
        -policy
        ~charge()
    }
    class FeePolicy {
        <<interface>>
        +feeFor()
    }
    class HourlyPlan {
        -firstHour
        -extraHour
        -dailyCap
        +feeFor()
    }
    Main ..> Garage : creates per city
    Main ..> HourlyPlan : configures
    Garage --> FeePolicy
    HourlyPlan ..|> FeePolicy
```

The right-sized design has a single seam, `FeePolicy`, on the one axis that has really varied (price per city); rounding and validation stay inline inside `Garage.charge()`.

## When to use it and when not to

| Lean heavily on SOLID | Apply lightly |
|---|---|
| Core domains with frequent rule changes (pricing, eligibility, tax) | Stable utilities and small internal tools |
| Libraries and frameworks used by other teams, where changing the API later is expensive | Prototypes, spikes and throwaway scripts |
| Boundaries to databases, vendors, clocks and networks | Pure value objects and simple data carriers |
| Long-lived codebases with many contributors | Code owned by one person that rarely changes |
| LLD interviews where the interviewer explicitly asks for extensibility | The first 20 minutes of a machine-coding round, when a working core matters most |

Concrete trade-off: the eight-type design costs a reader seven extra files before they find a price. Worth it if pricing changes monthly; pure overhead if nobody has touched it in a year.

## Real-world usage

- **Java Collections Framework:** instead of separate read-only and mutable interfaces, `java.util.List` marks `add`, `remove` and `set` as "optional operations" that may throw `UnsupportedOperationException` (as `Collections.unmodifiableList` does). The Collections design FAQ explains this avoids an explosion of interfaces: a weaker ISP for a smaller API.
- **`java.lang.String` is `final`:** the JDK closes `String` to extension by inheritance, giving up OCP-style subclassing to guarantee immutability and security for a type used everywhere.
- **`java.time.LocalDate` and friends** are final, value-based classes with no interface in front of them, because dates are stable concepts. The one thing that genuinely varies in tests, the current time, sits behind the abstract class `java.time.Clock`.
- **`java.lang.reflect.Proxy`:** JDK dynamic proxies can only implement interfaces, which historically pushed Java teams to put an interface in front of every service just so it could be wrapped with logging or transactions. When proxying is the only reason, a hand-written decorator or a direct call is usually simpler than an interface with one implementation.

## In an LLD interview

- **Parking lot:** the fee calculator is the classic spot. Hourly versus flat versus per-vehicle-type pricing is a likely follow-up, so a `FeePolicy` (or pricing strategy) is justified. A `RoundingRule` interface or a `SpotFactory` with one case usually is not.
- **Splitwise:** equal, exact and percentage splits are all in the standard problem statement, so a split strategy interface has three implementations on day one. A pluggable currency-conversion layer, when the prompt has only one currency, is speculation.
- **Notification service:** email, SMS and push are real channels, so a `NotificationChannel` interface earns its place. Abstracting the template engine or the retry policy before anyone asks for a second one adds wiring without value.

**What to say:** "I'll add interfaces only where the requirements already show variation or where I need a test fake. Pricing varies by vehicle type, so `FeePolicy` is an interface; ticket ID generation doesn't, so it's a plain method. If rounding differs per city, I'd extract it then, which is quick because `Garage` is small. The design stays open on the axes that move without paying for the ones that don't."

**Red flags interviewers notice:**

- An interface in front of every class, each with exactly one implementation and no test reason.
- Factories, builders or decorators introduced before a working core exists, so the time runs out with nothing runnable.
- The opposite extreme: a single `ParkingLot` class with a `switch` on vehicle type in five methods, presented as "keeping it simple".
- Being unable to say what change a given abstraction makes cheaper.

## Common mistakes

- **Treating SOLID as a checklist.** "Every class needs an interface" misreads DIP. Fix: add one for a second implementation, a test fake or a real boundary.
- **Arguing only from benefits.** Fix: name the cost too, for example "one more hop, in exchange for new cities without editing `Garage`".
- **Abstracting on the first case.** The interface fits only its first implementation. Fix: design it from the second real variant.
- **Using SOLID to justify rewrites.** Fix: refactor toward a principle when a feature needs it, one seam at a time.
- **Blaming performance.** Fix: measure first; the JIT handles most interface calls well.
- **Under-applying at boundaries.** Calling a payment SDK or `LocalDate.now()` from business logic. Fix: put external details behind a port from the start.
- **Splitting one reason to change into many classes.** Fix: merge classes that always change together.

## Interview questions

**Q: What are the downsides of SOLID?**
More types, more indirection when reading and debugging, wiring complexity, and abstractions shaped wrongly before real variation is known. The cost is paid in understanding, not runtime.

**Q: How do OCP and YAGNI conflict, and how do you resolve it?**
OCP encourages extension points; YAGNI says not to build them yet. Keep code simple until a real second variant appears, then refactor, which is cheap when the code is small and tested. Public APIs are the exception.

**Q: Can SRP reduce cohesion?**
Yes, if applied too finely. Splitting things that always change together scatters one responsibility across files. SRP separates different reasons to change, not one reason into pieces.

**Q: Does SOLID hurt performance?**
Rarely in any measurable way. HotSpot can inline interface calls at call sites that see only one or two implementations, and even megamorphic dispatch is cheap outside very hot loops. The real cost is cognitive: more types to read and more hops to trace.

**Q: Which SOLID principle is least of a trade-off, and why?**
Liskov substitution, because breaking it is a correctness bug rather than a style choice: callers using the base type get wrong behaviour. The real decision is whether to use inheritance at all, not whether to honour the contract once you do.

**Q: How do you decide how much SOLID to apply in an interview?**
Build a working core first, then add abstractions where the problem signals variation, such as payment methods or vehicle types. Say where you would add a seam for a follow-up instead of building it upfront.

**Q: Follow-up: your interviewer says "now add a second city with different prices". What do you change, and what do you leave alone?**
Extract the price rule behind `FeePolicy`, make the existing numbers one implementation, and inject it into `Garage`. Leave rounding and validation inline because they have not varied.

**Q: Follow-up: a colleague says every service needs an interface so it can be wrapped by a `java.lang.reflect.Proxy` for logging or transactions. Is that a good reason?**
Only if you really use dynamic proxies: `Proxy.newProxyInstance` can implement interfaces only, so a proxy-based wrapper does need one. For one or two cross-cutting concerns, a hand-written decorator or an explicit call inside the service is clearer, and an interface added only for proxying is a prediction with no second implementation. Interfaces still earn their place for several implementations or a module boundary.

**Q: Follow-up: how do you undo an abstraction that turned out to be wrong?**
Inline it: point callers at the single implementation, delete the interface and any factory, and run the tests. Do it early, since each new implementer makes removal harder.

## Practice

A food delivery app charges Rs 25 per order plus Rs 8 per started kilometre beyond 2 km. From next week, rainy days add a flat Rs 20 surcharge. Payment goes through an external gateway, and unit tests must never hit the network. Design `Checkout.placeOrder(orderId, km, foodTotal)` and justify, in comments, which abstractions you add.

**Hint:** Count the real variants and the real boundaries; give each an interface, and keep everything else inline.

<details>
<summary>Show solution</summary>

Two abstractions have evidence behind them: the fee rule (two variants exist today) and the payment gateway (an external boundary that tests must fake). The rain surcharge wraps the standard rule instead of copying it. Validation and totalling stay inline in `Checkout`, because nothing suggests they will vary.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        FakeGateway gateway = new FakeGateway();
        FeeRule standard = new StandardFee(25, 8, 2);
        Checkout dry = new Checkout(standard, gateway);
        Checkout rainy = new Checkout(new RainSurcharge(standard, 20), gateway);

        dry.placeOrder("ORD-1", 1.5, 300);
        dry.placeOrder("ORD-2", 5.2, 450);
        rainy.placeOrder("ORD-3", 5.2, 450);
        gateway.charges().forEach(System.out::println);
    }
}

// Justified: two fee rules exist today (normal days and rainy days).
interface FeeRule { int feeFor(double km); }

final class StandardFee implements FeeRule {
    private final int base, perKm, freeKm;
    StandardFee(int base, int perKm, int freeKm) { this.base = base; this.perKm = perKm; this.freeKm = freeKm; }
    public int feeFor(double km) {
        int extraKm = (int) Math.ceil(Math.max(0, km - freeKm));
        return base + extraKm * perKm;
    }
}

final class RainSurcharge implements FeeRule {                  // wraps the standard rule, no copy
    private final FeeRule inner; private final int surcharge;
    RainSurcharge(FeeRule inner, int surcharge) { this.inner = inner; this.surcharge = surcharge; }
    public int feeFor(double km) { return inner.feeFor(km) + surcharge; }
}

// Justified: a real vendor boundary, and tests need a fake.
interface PaymentGateway { void charge(String orderId, int amount); }

class FakeGateway implements PaymentGateway {
    private final List<String> charges = new ArrayList<>();
    public void charge(String orderId, int amount) { charges.add(orderId + " charged Rs " + amount); }
    List<String> charges() { return charges; }
}

// Not abstracted: validation and totalling are one stable rule each, kept inline.
class Checkout {
    private final FeeRule feeRule;
    private final PaymentGateway gateway;
    Checkout(FeeRule feeRule, PaymentGateway gateway) { this.feeRule = feeRule; this.gateway = gateway; }

    void placeOrder(String orderId, double km, int foodTotal) {
        if (km <= 0 || foodTotal <= 0) throw new IllegalArgumentException("bad order " + orderId);
        gateway.charge(orderId, foodTotal + feeRule.feeFor(km));
    }
}
```

```output
ORD-1 charged Rs 325
ORD-2 charged Rs 507
ORD-3 charged Rs 527
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Nature | Heuristics for managing change, not correctness rules (LSP is the exception) |
| Main cost | Human understanding and navigation, not CPU |
| Tensions | SRP vs cohesion, OCP vs YAGNI, ISP vs discoverability, DIP vs directness |
| An abstraction is | A prediction about which axis will vary |
| Evidence | Second implementation, test fake, change history, cost of adding later |
| Default | Simple and refactorable, then abstract on the second real variant |
| Exceptions | Public APIs and external boundaries deserve seams early |
| Interview move | Name both the cost and the change it buys |

## Quiz

```quiz
[
  {"q": "Which is the strongest evidence that a new interface is justified?", "options": ["It might be useful someday", "The class has more than 50 lines", "A second implementation exists now or a test needs a fake", "A style guide says every service needs one"], "answer": 2, "why": "Real implementations or test needs show the abstraction has a concrete purpose today."},
  {"q": "Where is the cost of heavy SOLID usage usually paid?", "options": ["Human time spent reading, tracing and wiring code", "CPU time from interface calls", "Garbage collection pauses", "Disk space for class files"], "answer": 0, "why": "Indirection costs readers and maintainers far more than the JVM, which inlines most interface calls."},
  {"q": "A parking app gains a second city with different prices but identical rounding. What is the right-sized change?", "options": ["Add interfaces for pricing, rounding and validation plus a factory", "Copy the fee class per city", "Leave everything in one class with an if on the city name", "Put pricing behind one interface and keep rounding inline"], "answer": 3, "why": "Only the axis that actually varied needs a seam; the others are still predictions."},
  {"q": "Why does java.util.List declare add and remove as optional operations instead of splitting into read-only and mutable interfaces?", "options": ["Interfaces could not have default methods at the time", "The designers chose a small API over a strict ISP, accepting UnsupportedOperationException", "Mutable lists are always slower", "It is a bug fixed in a later release"], "answer": 1, "why": "It is a documented trade-off to avoid an explosion of collection interfaces."},
  {"q": "Which statement about SOLID trade-offs is a trap?", "options": ["Breaking LSP is closer to a correctness bug than a style choice", "OCP and YAGNI can pull against each other", "Following all five principles guarantees the program is correct", "Over-applied SRP can lower cohesion"], "answer": 2, "why": "SOLID manages the cost of change; a fully SOLID program can still compute the wrong answer."}
]
```
