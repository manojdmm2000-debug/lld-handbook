---
title: Naming Conventions
importance: High
minutes: 14
summary: Java naming rules plus the judgement behind good names for classes, methods, booleans, constants and factories, shown by renaming a cab fare calculator.
---

> **In one line:** Naming conventions are the shared rules for how classes, methods, variables and constants are spelled and chosen, so that a reader can tell what something is and does from its name alone.

> **Analogy:** Names in code are like labels on the jars in a busy kitchen. A jar marked "white powder" could be salt, sugar or baking soda, and the cook has to taste it every time; a jar marked "caster sugar, 1 kg" needs no tasting. The analogy breaks in one way: a kitchen label rarely becomes wrong, but a code name silently goes stale when the behaviour behind it changes, so renaming is part of maintenance.

A cab booking app has a class called `RdMgr` with a method `calc(double d, int t, boolean f)`. A new engineer is asked to change the night surcharge. Is `d` distance or duration? Is `t` time in minutes or seconds? Is `f` "female driver", "fixed price" or "festival"? They have to read every caller to find out, and they guess wrong. The code compiles and works; it just cannot be understood. In an LLD interview, names are the first thing the interviewer reads, and vague ones make even a good design look careless.

## The idea

Naming has two layers: **mechanical conventions** that the whole Java world agrees on, and **judgement** about which words to use. The first is easy to learn in an afternoon; the second is where most review comments come from.

### Java's mechanical conventions

| Kind | Style | Examples |
|---|---|---|
| Class, interface, enum | `PascalCase` noun or noun phrase | `FareCalculator`, `Trip`, `PaymentGateway`, `VehicleType` |
| Method | `camelCase`, usually starts with a verb | `calculateFare`, `bookRide`, `cancel` |
| Variable, parameter, field | `camelCase` noun | `distanceKm`, `driver`, `pendingRides` |
| Constant (`static final` value) | `UPPER_SNAKE_CASE` | `MINIMUM_FARE`, `MAX_RETRIES` |
| Enum constant | `UPPER_SNAKE_CASE` | `VehicleType.SEDAN`, `RideStatus.IN_PROGRESS` |
| Package | all lowercase, reversed domain | `com.example.rides.pricing` |
| Type parameter | single capital letter | `T`, `K`, `V`, `E` |

These follow Oracle's original Java code conventions and are what the JDK itself uses (`ArrayList`, `toString`, `Integer.MAX_VALUE`, `java.util.concurrent`). Breaking them makes code look foreign to every Java developer. Note that "constant" means a deeply immutable value: a `static final List<String>` that callers can still `add()` to is better named like a field, or better still made immutable with `Collections.unmodifiableList(...)`.

### Idioms the JDK has taught everyone

Beyond spelling, Java has naming idioms that readers recognize instantly, and using them saves explanation:

- **Accessors.** The JavaBeans convention is `getPrice()` and `setPrice()`, with `isActive()` for booleans; the JDK's own `java.beans.Introspector` and libraries such as Jackson rely on it to discover properties. The code in this handbook is Java 8, so value classes use it: `Trip` has `getDistanceKm()` and `isDuringPeakHours()`. (Records, added in later Java versions, break the convention on purpose and generate `distanceKm()`; you will meet both styles.)
- **Static factories.** `of` builds from parts (`EnumSet.of`, `LocalDate.of`, `Optional.of`), `from` converts from another type (`Instant.from`), `valueOf` converts and may cache (`Integer.valueOf`), `parse` reads text (`Integer.parseInt`, `Duration.parse`), and `newX` or `create` promise a fresh instance.
- **Conversions.** `toX()` returns a new representation (`toString`, `toArray`, `LocalDateTime.toLocalDate`); `asX()` returns a view backed by the original (`Arrays.asList`).
- **Interfaces.** Java does not prefix interfaces with `I`. Name the interface after the role (`PaymentGateway`) and the implementation after what makes it specific (`StripePaymentGateway`). A lone `PaymentGatewayImpl` usually means the interface was not needed yet.

> **Interview tip:** In a machine-coding round, interviewers skim your class list before reading any method. A list like `ParkingLot`, `ParkingSpot`, `Ticket`, `FeeCalculator`, `EntryGate` already communicates the design. A list like `Manager`, `Helper`, `Data`, `Utils` communicates that you have not decided who does what.

### Judgement: choosing the words

1. **Reveal intent.** A name should answer why it exists and what it holds. `elapsedMinutes` beats `t`; `fareFor(trip)` beats `calc(...)`.
2. **Include units.** `timeout` is ambiguous; `timeoutMillis` or a `java.time.Duration` is not. NASA's Mars Climate Orbiter was lost in 1999 because ground software produced thruster impulse in pound-force seconds while the navigation software expected newton-seconds; names and types that carry units prevent this class of bug.
3. **Booleans read as questions.** `isPeakHour`, `hasActiveRide`, `canCancel`. Avoid negatives like `isNotAvailable`, which turn `!isNotAvailable` into a puzzle.
4. **Methods are verbs, classes are nouns.** `Driver.assign()` is odd; `Dispatcher.assign(driver, ride)` reads naturally. Methods returning values can be noun-like when they behave like properties (`size()`, `fareFor(trip)`).
5. **Use the domain's language.** If the business says "surge", call it `surgeMultiplier`, not `factor2`. Domain-Driven Design calls this the *ubiquitous language*: the same words in meetings, tickets and code, which is also what makes [Domain Models](#domain-models) readable.
6. **Length proportional to scope.** A loop index `i` over three lines is fine. A field used across a 300-line class needs a full name. For methods the rule flips: a public method called from everywhere can be short (`cancel()`), while a private helper doing something specific deserves a longer name.
7. **Avoid noise words.** `Manager`, `Processor`, `Helper`, `Util`, `Data`, `Info` say almost nothing. `RideManager` could do anything; `RideMatcher` or `FareCalculator` says exactly what it does. A class you cannot name without "Manager" often has too many jobs; see [Class Size and Responsibilities](#class-size-and-responsibilities).
8. **Be consistent.** Pick one of `fetch`, `get`, `retrieve`, `load` for the same idea across the codebase. Mixed verbs make readers wonder whether they behave differently.

> **Key insight:** A hard-to-name class or method is a design signal, not a vocabulary problem. If the honest name is `validateAndSaveAndNotify`, the method does three things; if the honest class name is `OrderStuffManager`, the class has no single purpose. Fix the design and the name usually becomes obvious.

### Names versus types

Sometimes the best fix for a confusing name is a type. `double amount` needs a comment about currency; a `Money` value object does not. `String status` invites typos; a `RideStatus` enum makes invalid values uncompilable. Types carry meaning the compiler can check, while names carry meaning only humans can. Use both: `Duration waitingTime` is clearer than either `long waitingTimeMillis` or `Duration d`.

## How it works in code

### Before: correct but opaque

```java
import java.math.BigDecimal;
import java.math.RoundingMode;

public class Main {
    public static void main(String[] args) {
        RdMgr m = new RdMgr();
        System.out.println(m.calc(12.5, 30, true));
        System.out.println(m.calc(3, 8, false));
    }
}

class RdMgr {
    BigDecimal calc(double d, int t, boolean f) {
        BigDecimal x = new BigDecimal("50")
                .add(BigDecimal.valueOf(d).multiply(new BigDecimal("12")))
                .add(BigDecimal.valueOf(t).multiply(new BigDecimal("1.5")));
        if (f) x = x.multiply(new BigDecimal("1.25"));
        return x.max(new BigDecimal("80")).setScale(2, RoundingMode.HALF_UP);
    }
}
```

```output
306.25
98.00
```

To know what `306.25` means you must decode `d`, `t`, `f`, `x`, `50`, `12`, `1.5`, `1.25` and `80`, and you must guess that the class "manages rides" when it actually just prices them.

### After: the same logic, named

```java
import java.math.BigDecimal;
import java.math.RoundingMode;

public class Main {
    public static void main(String[] args) {
        FareCalculator calculator = new FareCalculator();
        System.out.println(calculator.fareFor(new Trip(12.5, 30, true)));
        System.out.println(calculator.fareFor(new Trip(3, 8, false)));
    }
}

final class Trip {
    private final double distanceKm;
    private final int durationMinutes;
    private final boolean duringPeakHours;

    Trip(double distanceKm, int durationMinutes, boolean duringPeakHours) {
        this.distanceKm = distanceKm;
        this.durationMinutes = durationMinutes;
        this.duringPeakHours = duringPeakHours;
    }

    double getDistanceKm() { return distanceKm; }
    int getDurationMinutes() { return durationMinutes; }
    boolean isDuringPeakHours() { return duringPeakHours; }
}

class FareCalculator {
    private static final BigDecimal BASE_FARE = new BigDecimal("50");
    private static final BigDecimal RATE_PER_KM = new BigDecimal("12");
    private static final BigDecimal RATE_PER_MINUTE = new BigDecimal("1.5");
    private static final BigDecimal PEAK_SURGE_MULTIPLIER = new BigDecimal("1.25");
    private static final BigDecimal MINIMUM_FARE = new BigDecimal("80");

    BigDecimal fareFor(Trip trip) {
        BigDecimal fare = BASE_FARE
                .add(BigDecimal.valueOf(trip.getDistanceKm()).multiply(RATE_PER_KM))
                .add(BigDecimal.valueOf(trip.getDurationMinutes()).multiply(RATE_PER_MINUTE));
        if (trip.isDuringPeakHours()) fare = fare.multiply(PEAK_SURGE_MULTIPLIER);
        return fare.max(MINIMUM_FARE).setScale(2, RoundingMode.HALF_UP);
    }
}
```

```output
306.25
98.00
```

The output is identical, which is the point: renaming is a pure readability refactoring. What changed:

- `RdMgr` became `FareCalculator`: a noun saying exactly what the class is.
- `calc(d, t, f)` became `fareFor(trip)`: the method name reads as a phrase at the call site, `calculator.fareFor(trip)`, and the three loose parameters became an immutable `Trip` value class whose fields and getters carry units (`getDistanceKm()`, `getDurationMinutes()`).
- `f` became `duringPeakHours`, read through `isDuringPeakHours()`, a boolean that reads like a yes/no question.
- Magic numbers became named constants. A product manager's "change the surge" now maps to a text search for `PEAK_SURGE_MULTIPLIER`.

Both versions keep the fare in `BigDecimal` and round it once to two decimal places, so the money is exact and the outputs match line for line. Only the distance stays a `double`, because it is a measurement rather than money; a larger codebase would go one step further and wrap the fare in a `Money` type, as the "Names versus types" section above suggests.

Modern IDEs rename safely across the whole project (Shift+F6 in IntelliJ IDEA, F2 in VS Code with the Java extension), so there is no excuse for keeping a bad name once you notice it. Names are only the first step; [Code Readability](#code-readability) covers structure and layout.

### Names that lie are worse than names that say nothing

```java
List<Driver> availableDrivers = driverRepository.findAll();   // includes offline drivers
boolean isValid = ride.validate();                             // validate() also saves the ride
int getFare() { fare = recalculate(); return fare; }           // a "getter" with a side effect
```

Each of these will cause a bug the day someone trusts the name. A cryptic name makes the reader check; a lying name makes them stop checking.

> **Watch out:** Names rot. When a method gains a side effect, a list starts including extra items, or a flag changes meaning, rename it in the same change. Reviewers rarely catch a stale name later, because by then everyone has learned to read past it.

## Diagram

```mermaid
flowchart TD
    A[Need a name] --> B{What kind of thing?}
    B -->|Type| C[PascalCase noun: FareCalculator]
    B -->|Method| D[camelCase verb: fareFor]
    B -->|Boolean| E[question form: duringPeakHours]
    B -->|Constant| F[UPPER_SNAKE_CASE: MINIMUM_FARE]
    C --> G{Contains Manager, Helper or Util?}
    G -->|Yes| H[Find the real responsibility]
    G -->|No| I[Check units and domain words]
    D --> I
```

A quick decision path for the renamed calculator: pick the convention by kind, then check for noise words, units and domain vocabulary.

## When to use it and when not to

Conventions always apply; the judgement calls have nuance.

| Guideline | Bend it when |
|---|---|
| Full descriptive names | Tiny scopes: loop indices `i`, `j`; lambda parameters like `r -> r.fare()` where the type is obvious |
| No abbreviations | Universally known ones: `id`, `url`, `html`, `max`, `min` |
| Methods start with verbs | Property-like accessors (`size()`, `length()`, `name()` on enums), fluent builders (`.withDriver(d)`) |
| Avoid `Util` classes | Pure stateless helpers on a type you do not own, as in the JDK's own `Collections` and `Arrays` |
| Use the domain's words | The domain term is misleading or overloaded; agree a clearer term with the business and use it everywhere |

Trade-off: very long names (imagine `AbstractCachingRemoteRideRequestHandlerFactory`) hurt readability too, because the meaningful word drowns in qualifiers. Aim for the shortest name that is still unambiguous in context. Renaming also has a cost on public APIs: a published method name is a contract, so deprecate the old name and add the new one rather than breaking callers.

## Real-world usage

- **The JDK** applies the conventions uniformly: `java.util.ArrayList`, `Integer.MAX_VALUE`, `Thread.State.RUNNABLE`, `java.util.concurrent`.
- **`java.time`** is a model of unit-carrying names and types: `Duration.ofMillis`, `plusMinutes`, `ChronoUnit.SECONDS`, `LocalDate.parse`.
- **Static factory naming** in the JDK: `EnumSet.of`, `Optional.ofNullable`, `Integer.valueOf`, `Instant.from`, `Files.newBufferedReader`.
- **`java.beans.Introspector`** in the JDK derives properties from method names: `getDistanceKm()` and `setDistanceKm(double)` become a property called `distanceKm`, and `isDuringPeakHours()` a boolean property. A method named `fetchDistance()` is simply not a property.
- **JavaBeans naming** (`getX`, `setX`, `isX`) is what Jackson, expression languages and many template engines use to discover properties, so a misnamed getter silently disappears from JSON or a rendered page.

## In an LLD interview

- **Parking lot:** the class list is the design. `ParkingSpot`, `SpotType`, `Ticket`, `EntryGate`, `FeeCalculator`, `isAvailable()` each tell the interviewer one responsibility. `ParkingManager` with everything inside tells them nothing.
- **Splitwise:** money and people names matter. `amountPaise` or a `Money` type avoids float rounding confusion; `paidBy`, `owedBy` and `splitAmong` make balance code readable, while `u1`, `u2`, `amt` turn it into a puzzle.
- **Elevator system:** state names (`ElevatorState.MOVING_UP`, `DOORS_OPEN`) and requests (`HallRequest`, `CabinRequest`) separate concepts that a single `Request` with a `type` string would blur.

**What to say:** "I name classes after domain nouns the interviewer used, and methods after the action from the caller's point of view, like `ticket.close()` or `calculator.feeFor(ticket)`. Booleans read as questions, numbers carry units, and states are enums rather than strings. If I cannot name a class without Manager or Helper, I take that as a sign the responsibility is unclear and split it."

**Red flags interviewers notice:**

- Classes named `Manager`, `Handler`, `Helper` or `Utils` holding most of the logic.
- String or int codes (`status = "B"`, `type = 2`) instead of enums.
- Money and time as bare `double`/`long` with no unit in the name.
- Inconsistent verbs for the same operation across classes.

## Common mistakes

- **Single letters and cryptic abbreviations** for anything wider than a few lines: `d`, `tmp`, `cnt`, `RdMgr`. Fix: spell it out; the IDE completes long names for you.
- **Missing units** in numeric names: `timeout`, `distance`, `price` without `Millis`, `Km` or a currency, leading to off-by-1000 bugs. Fix: add the unit or use `Duration` or a `Money` type.
- **Negative booleans** such as `isNotCancelled` or `disableSurge`, which force double negation in conditions. Fix: name the positive case and negate at the call site.
- **Generic suffixes** like `Manager`, `Processor`, `Data` that hide what the class does and invite it to grow. Fix: name the single responsibility, or split the class.
- **Encoding types in names** (Hungarian notation: `strName`, `lstRides`, `iCount`). The prefix goes stale when the type changes. Fix: let the type system carry the type.
- **Inconsistent vocabulary**: `getDriver`, `fetchRider`, `loadTrip` in one service for the same kind of operation. Fix: agree one verb per meaning and use it everywhere.

## Interview questions

**Q: What are Java's standard naming conventions?**
Classes, interfaces and enums in PascalCase; methods and variables in camelCase; constants and enum values in UPPER_SNAKE_CASE; packages in lowercase. They come from Oracle's code conventions and are used throughout the JDK.

**Q: How should boolean variables and methods be named?**
As yes/no questions with prefixes like `is`, `has`, `can` or `should`, for example `isPeakHour` or `hasActiveRide`. Keep them positive so conditions avoid double negation.

**Q: Why are names like RideManager or DataHelper considered smells?**
They describe no specific responsibility, so anything can be added to them and they tend to become God objects. If you cannot name a class without a vague suffix, it probably does several things and should be split.

**Q: Why include units in variable names?**
Numbers without units are a classic source of bugs, like treating seconds as milliseconds. Names such as `timeoutMillis` or types such as `java.time.Duration` make the unit explicit at every use.

**Q: How long should a name be?**
Long enough to be unambiguous in its scope. Short names suit tiny scopes like loop indices; fields, public types and widely used variables need fuller names.

**Q: What do the JDK factory names of, from, valueOf and parse signal?**
`of` builds an instance from component values, `from` converts from another type, `valueOf` converts and may return a cached instance, and `parse` reads text. Following these idioms lets readers predict behaviour without opening the method.

**Q: What is a ubiquitous language and how does it affect naming?**
It is a Domain-Driven Design term for a shared vocabulary between developers and domain experts. Code should use the same words, like `surge`, `trip` and `dispatch`, so conversations map directly to classes and methods.

**Q: Follow-up: a method named getFare() also recalculates and stores the fare. What is wrong and how do you fix it?**
The name promises a cheap, side-effect-free read, so callers will call it freely, in loops or logs, and trigger repeated recalculation and writes. Either make it a pure getter and move recalculation to a separately named `recalculateFare()`, or rename it to describe what it really does.

**Q: Follow-up: should an interface be called IPaymentGateway and its class PaymentGateway?**
Not in Java. The convention is to give the interface the role name, `PaymentGateway`, and name implementations by what distinguishes them, like `StripePaymentGateway` or `FakePaymentGateway`. The `I` prefix is a C# convention and adds nothing in Java.

## Practice

A library system has this late-fee code: `class LibHelper { static BigDecimal chk(String m, int d, boolean p) { int x = d - 14; if (x <= 0) return new BigDecimal("0.00"); BigDecimal r = new BigDecimal(m.equals("B") ? "5" : "10"); BigDecimal v = r.multiply(BigDecimal.valueOf(x)); if (p) v = v.multiply(new BigDecimal("0.5")); return v.min(new BigDecimal("500")).setScale(2, RoundingMode.HALF_UP); } }` where `"B"` means book and anything else means DVD. Rename and restructure it so every name and number explains itself, without changing any result. Print the fee for four sample loans.

**Hint:** Turn the item code into an enum that carries its daily rate, group the parameters into an immutable value class, and name every number.

<details>
<summary>Show solution</summary>

`LibHelper.chk` becomes `LateFeeCalculator.lateFeeFor(Loan)`. The `"B"` string becomes `ItemType.BOOK`, which owns its `dailyLateFee`, so adding a new item type no longer means editing a ternary. The flag `p` becomes the `premiumMember` field, read through `isPremiumMember()`, and 14, 0, 0.5 and 500 become named constants. The fee stays a `BigDecimal` rounded to two decimal places, exactly as in the original, so every result is unchanged.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Arrays;
import java.util.List;

public class Main {
    public static void main(String[] args) {
        LateFeeCalculator calculator = new LateFeeCalculator();
        List<Loan> loans = Arrays.asList(
                new Loan(ItemType.BOOK, 10, false),
                new Loan(ItemType.BOOK, 20, false),
                new Loan(ItemType.DVD, 20, true),
                new Loan(ItemType.DVD, 90, false));
        for (Loan loan : loans) {
            System.out.println(loan + " -> fee " + calculator.lateFeeFor(loan));
        }
    }
}

enum ItemType {
    BOOK("5"), DVD("10");

    private final BigDecimal dailyLateFee;
    ItemType(String dailyLateFee) { this.dailyLateFee = new BigDecimal(dailyLateFee); }
    BigDecimal getDailyLateFee() { return dailyLateFee; }
}

final class Loan {
    private final ItemType itemType;
    private final int daysBorrowed;
    private final boolean premiumMember;

    Loan(ItemType itemType, int daysBorrowed, boolean premiumMember) {
        this.itemType = itemType;
        this.daysBorrowed = daysBorrowed;
        this.premiumMember = premiumMember;
    }

    ItemType getItemType() { return itemType; }
    int getDaysBorrowed() { return daysBorrowed; }
    boolean isPremiumMember() { return premiumMember; }

    @Override public String toString() {
        return "Loan[itemType=" + itemType + ", daysBorrowed=" + daysBorrowed + ", premiumMember=" + premiumMember + "]";
    }
}

class LateFeeCalculator {
    private static final int LOAN_PERIOD_DAYS = 14;
    private static final BigDecimal NO_FEE = new BigDecimal("0.00");
    private static final BigDecimal PREMIUM_MEMBER_DISCOUNT = new BigDecimal("0.5");
    private static final BigDecimal MAXIMUM_LATE_FEE = new BigDecimal("500");

    BigDecimal lateFeeFor(Loan loan) {
        int daysOverdue = loan.getDaysBorrowed() - LOAN_PERIOD_DAYS;
        if (daysOverdue <= 0) return NO_FEE;
        BigDecimal fee = loan.getItemType().getDailyLateFee().multiply(BigDecimal.valueOf(daysOverdue));
        if (loan.isPremiumMember()) fee = fee.multiply(PREMIUM_MEMBER_DISCOUNT);
        return fee.min(MAXIMUM_LATE_FEE).setScale(2, RoundingMode.HALF_UP);
    }
}
```

```output
Loan[itemType=BOOK, daysBorrowed=10, premiumMember=false] -> fee 0.00
Loan[itemType=BOOK, daysBorrowed=20, premiumMember=false] -> fee 30.00
Loan[itemType=DVD, daysBorrowed=20, premiumMember=true] -> fee 30.00
Loan[itemType=DVD, daysBorrowed=90, premiumMember=false] -> fee 500.00
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Types | PascalCase nouns; no `I` prefix on interfaces |
| Methods | camelCase verbs; JavaBeans getters `getName()`, `isActive()` |
| Constants | UPPER_SNAKE_CASE, and truly immutable |
| Booleans | `is`, `has`, `can`; positive |
| Units | `distanceKm`, `timeoutMillis`, or a typed value |
| Factories | `of`, `from`, `valueOf`, `parse` |
| Smell | `Manager`, `Helper`, `Util`, `Data` |
| Lying names | Rename in the same change as the behaviour |

## Quiz

```quiz
[
  {"q": "Which name best follows Java conventions for a constant?", "options": ["minimumFare", "MinimumFare", "MINIMUM_FARE", "kMinimumFare"], "answer": 2, "why": "Java constants use UPPER_SNAKE_CASE."},
  {"q": "Which boolean name is clearest?", "options": ["isNotUnavailable", "hasActiveRide", "flag2", "rideBool"], "answer": 1, "why": "A positive question-style name reads naturally in conditions."},
  {"q": "What does the name RideManager most likely signal?", "options": ["A class with an unclear, possibly overloaded responsibility", "A well-scoped value object", "An enum of ride states", "A thread-safe singleton"], "answer": 0, "why": "Vague suffixes like Manager hide what a class does and let it accumulate unrelated work."},
  {"q": "Following the JavaBeans convention, what should the getter for a boolean field duringPeakHours be called?", "options": ["getDuringPeakHours()", "isDuringPeakHours()", "duringPeakHoursFlag()", "checkPeakHours()"], "answer": 1, "why": "JavaBeans uses the is prefix for boolean getters, so java.beans.Introspector and libraries such as Jackson see a property called duringPeakHours."},
  {"q": "A team stores a timeout as long timeout = 30. A caller passes it to an API expecting milliseconds, but the author meant seconds. Which change prevents this class of bug best?", "options": ["Add a comment saying seconds", "Rename it to t", "Use a java.time.Duration, or at least name it timeoutSeconds", "Make it static"], "answer": 2, "why": "Carrying the unit in the type or name makes the mismatch visible at every use."}
]
```
