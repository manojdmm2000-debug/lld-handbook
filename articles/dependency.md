---
title: Dependency
importance: High
minutes: 14
summary: What a dependency relationship is, how it differs from association, and how passing collaborators in makes Java classes easier to change and test.
---

> **In one line:** A dependency is a short-lived "uses" relationship: one class needs another to do its job, but does not keep a lasting reference to it.

> **Analogy:** A taxi driver uses a fuel pump: they depend on it to finish today's work, but they do not own it, carry it around or remember which pump they used last week. If the pump's nozzle changes shape, the driver is affected, which is exactly what UML dependency means. The analogy breaks if the driver installs a pump at home; then it is a lasting link, an association.

Take a ride-booking app that calculates cab fares. The fare depends on a surge multiplier, which normally comes from a live pricing feed. If `FareCalculator` creates that feed itself with `new LiveSurgeFeed()` and stores it in a field, you can no longer test a fixed 1.5x festival surge, run the calculator offline, or switch to a different pricing source without editing the calculator. The calculator only needs a multiplier for the duration of one fare calculation. Expressing that as a weak, temporary "uses" link is what the dependency relationship is about.

## The idea

### The UML meaning

In UML, a **dependency** means a change in one class (the supplier) may affect another (the client), even though the client does not structurally hold the supplier. It is the weakest relationship and is drawn as a dashed arrow from client to supplier.

In code, a dependency shows up when a class uses another type as:

- a method parameter,
- a local variable,
- a return type,
- the target of a static call or a `new` expression inside a method,
- an exception type it throws or catches.

If the reference is stored in a field and lives across calls, that is [Association](#association) instead.

| | Dependency | Association |
|---|---|---|
| Duration | One method call | The object's lifetime |
| Code shape | Parameter, local, return type | Field |
| UML | Dashed arrow `..>` | Solid line |
| Coupling strength | Weakest | Stronger |
| Example | `fare(Ride r, SurgePolicy p)` | `Driver` has a `Vehicle` field |

> **Key insight:** "Weakest" does not mean "harmless". A dependency still means that a change in the supplier can break the client. The goal is not zero dependencies but dependencies that are visible (in signatures), few, and pointed at stable abstractions.

### Two meanings of the same word

Two different ideas often share the word "dependency", and interviewers expect you to separate them:

1. **The UML relationship** described above: a temporary "uses".
2. **A dependency in the DI sense**: any collaborator a class needs, whether stored in a field or passed per call. [Dependency Injection (DI)](#dependency-injection-di) is about supplying those collaborators from outside instead of creating them inside, and the [Dependency Inversion Principle (DIP)](#dependency-inversion-principle-dip) says to depend on abstractions rather than concrete classes.

The common thread: a class should know as little as possible about what it uses, and should not decide which concrete thing it gets.

### Visible versus hidden dependencies

A parameter is a *visible* dependency: anyone reading the signature knows what the method needs, and a test can pass something else. A `new LiveSurgeFeed()` inside the method, a call to `LocalDateTime.now()`, or a static `PaymentGateway.getInstance()` are *hidden* dependencies: still there, still coupling, but invisible to callers and impossible to substitute without editing the class.

> **Interview tip:** When you spot `now()`, `new SomeClient()` or `getInstance()` inside business logic in an interview problem, name it: "this is a hidden dependency; I will pass a `Clock` and the client in so the rule can be tested deterministically." It is one of the quickest ways to show design maturity.

### Direction matters

A dependency arrow points from the user to the used. Good designs make arrows point toward things that change less often: business rules depend on interfaces such as `SurgePolicy`, and the volatile details (an HTTP feed) implement those interfaces. When arrows point from stable code to volatile code, every change in the volatile part ripples back.

## How it works in code

### Before: a hard-wired collaborator

```java
import java.math.BigDecimal;
import java.math.RoundingMode;

// Before: the fare calculator builds its own surge source and keeps it as a field.
class LiveSurgeFeed {
    BigDecimal multiplierFor(String zone) {
        // Imagine an HTTP call here; it is hard-wired and cannot be swapped.
        return zone.equals("AIRPORT") ? new BigDecimal("1.8") : BigDecimal.ONE;
    }
}

class FareCalculator {
    private final LiveSurgeFeed feed = new LiveSurgeFeed();

    BigDecimal fare(double km, String zone) {
        BigDecimal base = BigDecimal.valueOf(40).add(BigDecimal.valueOf(km).multiply(BigDecimal.valueOf(12)));
        return base.multiply(feed.multiplierFor(zone)).setScale(2, RoundingMode.HALF_UP);
    }
}

public class Main {
    public static void main(String[] args) {
        FareCalculator calc = new FareCalculator();
        System.out.println("City 10 km: " + calc.fare(10, "CITY"));
        System.out.println("Airport 10 km: " + calc.fare(10, "AIRPORT"));
        System.out.println("Test with a fixed 1.5x surge? Not possible without editing FareCalculator.");
    }
}
```

```output
City 10 km: 160.00
Airport 10 km: 288.00
Test with a fixed 1.5x surge? Not possible without editing FareCalculator.
```

`FareCalculator` creates `LiveSurgeFeed` itself and stores it. That is a stronger tie than the task needs: the calculator is permanently coupled to one concrete class, which in real life would make network calls.

### After: the policy is passed in for each calculation

```java
import java.math.BigDecimal;
import java.math.RoundingMode;

interface SurgePolicy {
    BigDecimal multiplierFor(String zone);
}

class ZoneSurge implements SurgePolicy {
    public BigDecimal multiplierFor(String zone) {
        return zone.equals("AIRPORT") ? new BigDecimal("1.8") : BigDecimal.ONE;
    }
}

final class Ride {                       // a simple immutable value
    private final double km;
    private final String zone;
    Ride(double km, String zone) { this.km = km; this.zone = zone; }
    double km() { return km; }
    String zone() { return zone; }
}

// Dependency: FareCalculator uses SurgePolicy only for the duration of one call.
// It keeps no field pointing at it.
class FareCalculator {
    BigDecimal fare(Ride ride, SurgePolicy surge) {
        BigDecimal base = BigDecimal.valueOf(40).add(BigDecimal.valueOf(ride.km()).multiply(BigDecimal.valueOf(12)));
        return base.multiply(surge.multiplierFor(ride.zone())).setScale(2, RoundingMode.HALF_UP);
    }
}

public class Main {
    public static void main(String[] args) {
        FareCalculator calc = new FareCalculator();
        Ride city = new Ride(10, "CITY");
        Ride airport = new Ride(10, "AIRPORT");

        SurgePolicy normal = new ZoneSurge();
        SurgePolicy festival = zone -> new BigDecimal("1.5");   // swapped per call, e.g. in a test

        System.out.println("City, normal: " + calc.fare(city, normal));
        System.out.println("Airport, normal: " + calc.fare(airport, normal));
        System.out.println("City, festival: " + calc.fare(city, festival));
    }
}
```

```output
City, normal: 160.00
Airport, normal: 288.00
City, festival: 240.00
```

What changed:

- `FareCalculator` has no fields at all. It depends on `SurgePolicy` only through a method parameter, which is a textbook UML dependency.
- It depends on an interface, not on `ZoneSurge`, so any policy works, including a lambda in a test. That is DIP applied to a dependency.
- The caller decides which policy applies to each ride. That suits cases where the policy varies per call, such as per city or per promotion.

When the same collaborator is used on every call, passing it in each time gets noisy. Then you would store it in a field received through the constructor, which turns the relationship into an association but keeps the benefit of injection. A hand-written composition root in `main` (or any DI container) supplies such constructor dependencies the same way. Either form is fine; what you want to avoid is the class choosing a concrete collaborator for itself.

> **Watch out:** The fare and the surge multiplier are `BigDecimal`, and the result is rounded to paise with `setScale(2, RoundingMode.HALF_UP)`. Only the distance is a `double`; it is converted with `BigDecimal.valueOf` before any money arithmetic, so no fare ever passes through floating-point rounding.

## Diagram

```mermaid
classDiagram
    class FareCalculator {
        ~fare(ride, surge) BigDecimal
    }
    class SurgePolicy {
        <<interface>>
        +multiplierFor(zone) BigDecimal
    }
    class ZoneSurge {
        +multiplierFor(zone) BigDecimal
    }
    class Ride {
        -km double
        -zone String
        ~km() double
        ~zone() String
    }
    FareCalculator ..> SurgePolicy : uses
    FareCalculator ..> Ride : uses
    ZoneSurge ..|> SurgePolicy
```

`FareCalculator` has only dashed "uses" arrows to `SurgePolicy` and `Ride` because it receives them as parameters and keeps no fields, while `ZoneSurge` realizes the `SurgePolicy` interface.

## When to use it and when not to

| Prefer a method-level dependency when | Prefer a stored field (association) when |
|---|---|
| The collaborator varies per call (per ride, per request) | The same collaborator is used on every call |
| The class should stay stateless and easy to reuse | Passing it everywhere would clutter many method signatures |
| You want the smallest possible coupling | The object's identity includes the collaborator (an order's customer) |

Trade-offs:

- Every parameter is something callers must supply. A method with six collaborator parameters is a sign it does too much, not a triumph of loose coupling.
- Depending on an interface adds a type but removes a hard link to a concrete class. Worth it when there are real variations (normal and festival surge) or you need to test; not worth it for a stable value type such as `Ride`.
- Hidden dependencies (static calls to singletons, `new` buried inside methods) are still dependencies; they just do not show up in the signature, which makes them harder to see and replace.

## Real-world usage

- **`List.sort(Comparator)` and `Collections.sort(list, comparator)`:** use the comparator only during the call and keep no reference afterward.
- **`java.time.Clock`:** `LocalDateTime.now(Clock)` and similar overloads exist so code can take time as an explicit dependency, and `Clock.fixed(...)` makes tests deterministic.
- **`java.util.ServiceLoader`:** `ServiceLoader.load(SomeInterface.class)` finds implementations listed in `META-INF/services` files, so calling code depends only on the interface and the concrete class is chosen outside it.
- **`jdeps`:** the JDK's dependency analysis tool lists which packages and classes your code depends on, useful for spotting unwanted links.
- **ArchUnit:** a testing library for asserting dependency rules, such as "classes in `..domain..` must not depend on classes in `..infrastructure..`".

## In an LLD interview

- **Parking lot:** the fee calculation should receive the exit time (or a `Clock`) and a `PricingStrategy` instead of calling `now()` and hard-coding rates, so "weekend rates" and tests are easy.
- **Notification service:** a `NotificationService.send(message, channel)` that receives a `Channel` interface depends on it per call; one that does `new SmsClient()` inside hides a dependency on a vendor.
- **Rate limiter:** a token bucket must read time; injecting a time source is what lets you test "10 requests, then wait one second, then 5 more" without sleeping.

**What to say:** "`FareCalculator` only needs a surge multiplier during one calculation, so I will pass a `SurgePolicy` into `fare()` rather than store one. That is a dependency, the weakest relationship, drawn as a dashed arrow. It points at an interface, so tests can pass a fixed multiplier. If every call used the same policy, I would inject it through the constructor instead, which becomes an association but stays replaceable."

**Red flags interviewers notice:**

- `LocalDateTime.now()`, `new Random()` or `new HttpClient()` buried inside domain rules.
- Global singletons accessed from deep inside business methods.
- Solid association lines drawn for every type that appears in a method signature.
- Inability to explain the difference between the UML dependency and dependency injection.

## Common mistakes

- **Calling `new ConcreteService()` inside business methods.** It hides the dependency and blocks substitution. Fix: receive it as a parameter or through the constructor.
- **Reaching for a global singleton or static helper** for a collaborator with behaviour. Fix: pass it in; keep statics for pure utilities.
- **Storing a collaborator in a field "for convenience"** when only one method needs it. Fix: make it a method parameter.
- **Depending on concrete classes** when callers need variations. Fix: depend on an interface the variations implement.
- **Drawing solid lines for parameters and locals.** Fix: use dashed dependency arrows for them.
- **Mixing up UML dependency and dependency injection.** Fix: explain one as a relationship and the other as a technique for supplying collaborators.

## Interview questions

**Q: What is the difference between dependency and association?**
Dependency is temporary: a class uses another type in a method through a parameter, local variable or return type. Association is structural: the class keeps a reference in a field across calls. Dependency is drawn with a dashed arrow and association with a solid line.

**Q: How does dependency relate to dependency injection?**
Dependency injection is a technique for supplying a class's collaborators from outside, through the constructor, a setter or a method parameter. Passing a collaborator as a method argument is the simplest form of injection and also creates a UML dependency. Constructor injection stores it, which makes it an association.

**Q: Why is `new` inside a method considered a hidden dependency?**
The class has silently decided which concrete type to use, and callers cannot see or change that choice. Tests cannot substitute a fake, and switching implementations means editing the class. Moving creation to the caller or a factory makes the dependency explicit.

**Q: Can you give a JDK example of a dependency?**
`Collections.sort(list, comparator)` depends on `Comparator` only for that call and keeps no reference afterward. `List.forEach(consumer)` uses a `Consumer` the same way. These designs let callers plug in behaviour without the library being tied to it.

**Q: Is a dependency on a return type or exception type real?**
Yes. If a method returns `Receipt`, the class depends on `Receipt`: changing `Receipt` may force changes in the class or its callers. The same goes for thrown exception types. They are weaker than parameter dependencies but still coupling.

**Q: When would you turn a method-parameter dependency into a constructor-injected field?**
When the same collaborator is used by most methods and does not vary per call, such as a repository or a clock. Passing it into every method would add noise. Constructor injection keeps it explicit and replaceable while removing the repetition.

**Q: Is depending on `String` or `List` a design problem?**
No. Dependencies on stable, general-purpose types from the JDK carry almost no risk because those types rarely change in breaking ways. Design attention belongs on dependencies on volatile things: vendors, infrastructure, other teams' modules.

**Q: Follow-up: your method calls `LocalDate.now()` to decide whether a book is overdue. Why does an interviewer care?**
The result depends on the day the test runs, so the rule cannot be tested deterministically, and the dependency on the system clock is invisible. Inject a `java.time.Clock` (or pass the date in) and call `LocalDate.now(clock)`; tests then use `Clock.fixed(...)`.

**Q: Follow-up: two classes depend on each other. Is that a problem, and how do you fix it?**
A cycle means neither can change, be tested or be reused without the other, and in modules it can block compilation order. Break it by extracting an interface that one side owns and the other implements, by moving the shared logic into a third class, or by replacing one direction with an event or callback.

## Practice

A hotel checkout service has two hidden dependencies: it calls `LocalDateTime.now()` to decide the late checkout fee, and it creates `new SmsSender()` to text the guest a receipt. Redesign it so both are explicit. Free checkout is until 11:00; after that, each started hour costs 500. Time is used on every call, while the receipt channel can differ per guest (SMS or email). Show a deterministic run with a fixed time of 13:30 and two guests on different channels.

**Hint:** Inject a `java.time.Clock` through the constructor (always needed) and pass a `ReceiptSender` interface as a method parameter (varies per call).

<details>
<summary>Show solution</summary>

The clock is used by every checkout, so it is a constructor-injected field: an association, but still explicit and replaceable. The receipt sender varies per guest, so it is a method parameter: a pure dependency. Both point at abstractions, and the fixed clock makes the output repeatable.

```java
import java.time.*;
import java.util.*;

interface ReceiptSender { String send(String guest, String text); }

final class Stay {
    private final String guest;
    private final String room;
    private final int roomCharge;
    Stay(String guest, String room, int roomCharge) { this.guest = guest; this.room = room; this.roomCharge = roomCharge; }
    String guest() { return guest; }
    String room() { return room; }
    int roomCharge() { return roomCharge; }
}

class CheckoutService {
    private static final LocalTime FREE_UNTIL = LocalTime.of(11, 0);
    private static final int FEE_PER_HOUR = 500;
    private final Clock clock;

    CheckoutService(Clock clock) { this.clock = clock; }

    int checkout(Stay stay, ReceiptSender sender) {
        LocalTime now = LocalTime.now(clock);
        int lateFee = 0;
        if (now.isAfter(FREE_UNTIL)) {
            long minutesLate = Duration.between(FREE_UNTIL, now).toMinutes();
            lateFee = (int) ((minutesLate + 59) / 60) * FEE_PER_HOUR;   // each started hour
        }
        int total = stay.roomCharge() + lateFee;
        System.out.println(sender.send(stay.guest(),
            "Room " + stay.room() + ": " + stay.roomCharge() + " + late fee " + lateFee + " = " + total));
        return total;
    }
}

public class Main {
    public static void main(String[] args) {
        Clock fixed = Clock.fixed(Instant.parse("2026-12-10T13:30:00Z"), ZoneOffset.UTC);
        CheckoutService service = new CheckoutService(fixed);

        ReceiptSender sms = (guest, text) -> "SMS to " + guest + ": " + text;
        ReceiptSender email = (guest, text) -> "EMAIL to " + guest + ": " + text;

        service.checkout(new Stay("Farah", "204", 4200), sms);
        service.checkout(new Stay("Gopal", "310", 6100), email);

        CheckoutService early = new CheckoutService(Clock.offset(fixed, Duration.ofHours(-3)));
        early.checkout(new Stay("Hana", "112", 3900), sms);
    }
}
```

```output
SMS to Farah: Room 204: 4200 + late fee 1500 = 5700
EMAIL to Gopal: Room 310: 6100 + late fee 1500 = 7600
SMS to Hana: Room 112: 3900 + late fee 0 = 3900
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Meaning | Temporary "uses" relationship |
| Code shape | Parameter, local variable, return type, static call, `new` |
| UML | Dashed arrow from user to used |
| vs Association | No field, no lifetime link |
| Visible vs hidden | Parameters are visible; `now()`, `new`, singletons are hidden |
| Best practice | Depend on interfaces, let callers choose the implementation |
| Direction | Point arrows at things that change less often |
| Smell | Cycles between classes or modules |

## Quiz

```quiz
[
  {"q": "A ReportService has a method render(Formatter f) and keeps no Formatter field. What relationship is ReportService to Formatter?", "options": ["Composition", "Aggregation", "Association", "Dependency"], "answer": 3, "why": "Using a type only as a method parameter is a dependency."},
  {"q": "How is a dependency drawn in a UML class diagram?", "options": ["Dashed line with an open arrowhead", "Solid line with a filled diamond", "Solid line with a hollow triangle", "Dashed line with a hollow triangle"], "answer": 0, "why": "A dashed arrow from the client to the supplier marks a dependency."},
  {"q": "Why is creating new LiveSurgeFeed() inside FareCalculator a problem?", "options": ["Java forbids new inside methods", "It hard-wires a concrete class and blocks substitution in tests", "It creates a composition cycle", "It makes the class immutable"], "answer": 1, "why": "The class chooses its own concrete collaborator, so callers and tests cannot swap it."},
  {"q": "Which call hides a dependency that makes a rule hard to test?", "options": ["list.sort(comparator)", "fare(ride, policy)", "LocalDate.now() inside isOverdue()", "new ArrayList<>() for a local result"], "answer": 2, "why": "Reading the system clock inside the rule ties results to the current date and cannot be substituted."},
  {"q": "A collaborator is needed by every method of a service and never varies per call. What is the usual choice?", "options": ["Create it with new in each method", "Inject it through the constructor and keep it in a final field", "Pass it as a parameter to every method", "Access it via a static singleton"], "answer": 1, "why": "Constructor injection keeps it explicit and replaceable without repeating it in every signature."}
]
```
