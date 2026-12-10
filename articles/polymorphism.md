---
title: Polymorphism
importance: High
minutes: 16
summary: Runtime and compile-time polymorphism in Java, how dynamic dispatch replaces type switches, and the overloading traps interviewers like to test.
---

> **In one line:** Polymorphism lets one piece of code work with many types through a common interface, with each type supplying its own behaviour for the same call.

> **Analogy:** A universal TV remote has one "power" button, yet pressing it does something different for the TV, the soundbar and the set-top box, because each device interprets the same signal its own way. You never ask "which brand is this?" before pressing. Where the analogy stops: the remote chooses the device at runtime by what it is pointed at, but Java's overloaded methods are chosen earlier, at compile time, by what the code *says* it is pointed at.

A cab app prices rides with a `calculateFare(String type, double km, int minutes)` method. It started with `if (type.equals("MINI"))` and `else if ("SEDAN")`. Then came `AUTO` with a minimum fare, `PREMIUM` with a per-minute charge, and `SHARED` with a seat discount. Now the method is 80 lines long, every new ride type means editing it, and the same `if` ladder has been copied into the ETA estimator and the receipt printer. Polymorphism replaces that question, "what type is this?", with a simpler one: "ask the object."

## The idea

The word means "many forms". In Java it comes in three flavours:

| Kind | Also called | Mechanism | Decided at |
|---|---|---|---|
| Runtime polymorphism | Subtype polymorphism, dynamic dispatch | Overriding a method from a superclass or interface | Runtime, by the object's actual class |
| Compile-time polymorphism | Ad hoc polymorphism | Method overloading (same name, different parameters) | Compile time, by the declared argument types |
| Parametric polymorphism | Generics | `List<T>`, `Comparator<T>` | Compile time, checked by the type system |

When interviewers say "polymorphism" they almost always mean the first one.

### Dynamic dispatch

If a variable's declared type is `RideType` and the object behind it is a `Premium`, then `ride.fare(km, min)` runs `Premium`'s version. The JVM looks up the method on the object's runtime class, not on the variable's declared type. This is what lets a single loop over `List<RideType>` price every kind of ride correctly, and it is why adding a new type means adding a class rather than editing every `if` ladder. That property is the [Open/Closed Principle (OCP)](#open-closed-principle-ocp) in action.

Under the hood, HotSpot uses per-class method tables plus inline caches at each call site. A call site that only ever sees one class (monomorphic) or two (bimorphic) is usually inlined by the JIT and costs nothing; only call sites that see many classes (megamorphic) pay for a real table lookup. In practice the cost of a virtual call is almost never the reason to avoid polymorphism.

> **Key insight:** The compiler decides *which method signature* to call; the runtime decides *which implementation* of that signature runs. Overloading lives entirely in the first step, overriding in the second. Almost every polymorphism trick question is testing whether you keep the two steps apart.

### Upcasting and downcasting

Assigning a `Premium` to a `RideType` variable is an *upcast*: always safe, implicit, and it narrows what you can call to the interface's methods. Going back (`(Premium) ride`) is a *downcast*: it needs an explicit cast and throws `ClassCastException` if the object is not actually a `Premium`. In Java 8 the safe form is a check followed by a cast: `if (ride instanceof Premium) { Premium p = (Premium) ride; ... }`. Needing to downcast often is a sign the interface is missing an operation.

### What is *not* dynamically dispatched

- **Overloads** are picked at compile time from declared types. Passing a `RideType` variable that holds a `Premium` to overloads `describe(RideType)` and `describe(Premium)` calls the `RideType` one.
- **Static methods** are hidden, not overridden.
- **Fields** are not polymorphic: `parentRef.field` reads the parent's field even if the subclass declares one with the same name.
- **Private methods** cannot be overridden.

> **Watch out:** Overload resolution also interacts with boxing and varargs. Java first looks for a match without boxing or varargs, then with boxing, and only then with varargs. So `pay(int)` and `pay(Integer)` and `pay(int...)` can all exist, and `pay(5)` picks `pay(int)`. Designing an API where overloads differ only by boxed versus primitive types is a reliable way to confuse callers.

### Double dispatch

Java dispatches on one object only: the receiver. If behaviour depends on the runtime types of *two* objects (a collision between a `Car` and a `Bike`, or pricing that depends on both a `Vehicle` and a `Spot`), a single virtual call is not enough. The classic workaround is the [Visitor](#visitor) pattern, where the first call dispatches on one object and that object calls back with `this`, dispatching on the second. When both sides are small, fixed sets that can be enums, a two-level lookup table (an `EnumMap` of `EnumMap`s) is often simpler.

### The other side: closed types, growing operations

Overriding is not the only legitimate design. Sometimes the set of types is closed but the operations keep growing (pricing, rendering, serialisation of a fixed set of messages), and adding one more method to every class for each new operation gets tedious. In Java 8 the usual answers are an `enum` with a `switch` per operation, where the language itself closes the set of constants, or the [Visitor](#visitor) pattern, where a new operation is one new visitor class and the compiler forces every visitor to handle every type. Classic overriding suits the opposite: a growing set of types with a stable set of operations. This trade-off is known as the *expression problem*, and naming it in an interview is a strong signal. (Newer Java versions add sealed interfaces with pattern-matching `switch` for the closed-types case.)

> **Interview tip:** If asked "how would you remove this if-else ladder?", answer in two parts: "If new types keep arriving, move the behaviour into each type behind an interface. If the types are fixed and new operations keep arriving, use an enum with a switch per operation, or a Visitor." Showing you know both is better than reflexively reaching for subclasses.

## How it works in code

### Before: type switch everywhere

```java
public class Main {
    // fares are whole rupees in a long; only the distance is a double
    static long fare(String type, double km, int minutes) {
        if (type.equals("MINI")) {
            return 40 + Math.round(10 * km);
        } else if (type.equals("SEDAN")) {
            return 60 + Math.round(14 * km);
        } else if (type.equals("AUTO")) {
            return Math.max(30, Math.round(8 * km));
        } else if (type.equals("PREMIUM")) {
            return 100 + Math.round(20 * km) + 2 * minutes;
        }
        throw new IllegalArgumentException("Unknown type " + type);
    }

    public static void main(String[] args) {
        String[] types = {"MINI", "SEDAN", "AUTO", "PREMIUM", "SHARED"};
        for (String t : types) {
            try {
                System.out.println(t + " -> " + fare(t, 5, 18));
            } catch (IllegalArgumentException e) {
                System.out.println(t + " -> " + e.getMessage());
            }
        }
    }
}
```

```output
MINI -> 90
SEDAN -> 130
AUTO -> 40
PREMIUM -> 236
SHARED -> Unknown type SHARED
```

`SHARED` was added to the menu but nobody updated this ladder, and the failure only shows up at runtime.

### After: each ride type prices itself

```java
import java.util.*;

interface RideType {
    String name();
    long fare(double km, int minutes); // whole rupees
    default String receipt(double km, int minutes) {
        return String.format("%-8s %5.1f km %3d min  Rs %d", name(), km, minutes, fare(km, minutes));
    }
}

class Mini implements RideType {
    public String name() { return "MINI"; }
    public long fare(double km, int minutes) { return 40 + Math.round(10 * km); }
}

class Auto implements RideType {
    public String name() { return "AUTO"; }
    public long fare(double km, int minutes) { return Math.max(30, Math.round(8 * km)); }
}

class Premium implements RideType {
    public String name() { return "PREMIUM"; }
    public long fare(double km, int minutes) { return 100 + Math.round(20 * km) + 2 * minutes; }
}

class Shared implements RideType {
    private final RideType base;
    private final int seats;
    Shared(RideType base, int seats) { this.base = base; this.seats = seats; }
    public String name() { return "SHARED"; }
    public long fare(double km, int minutes) { return base.fare(km, minutes) * 60 * seats / 100; } // 60% per seat
}

class Printer {
    static String describe(RideType r) { return "some ride"; }
    static String describe(Premium p) { return "a premium ride"; }
}

public class Main {
    public static void main(String[] args) {
        List<RideType> menu = Arrays.asList(new Mini(), new Auto(), new Premium(), new Shared(new Mini(), 2));
        for (RideType r : menu) {
            System.out.println(r.receipt(5, 18));
        }

        // overloading is chosen by the declared type, not the object
        RideType declaredAsRide = new Premium();
        Premium declaredAsPremium = new Premium();
        System.out.println("describe(declaredAsRide): " + Printer.describe(declaredAsRide));
        System.out.println("describe(declaredAsPremium): " + Printer.describe(declaredAsPremium));
        System.out.println("fare via RideType ref: " + declaredAsRide.fare(5, 18));
    }
}
```

```output
MINI       5.0 km  18 min  Rs 90
AUTO       5.0 km  18 min  Rs 40
PREMIUM    5.0 km  18 min  Rs 236
SHARED     5.0 km  18 min  Rs 108
describe(declaredAsRide): some ride
describe(declaredAsPremium): a premium ride
fare via RideType ref: 236
```

The loop never asks what kind of ride it holds. `receipt` is a default method written once in the interface, yet it calls each type's own `fare` through dynamic dispatch. `Shared` even wraps another `RideType`, which shows that polymorphism and composition work well together: a shared Mini and a shared Premium need no extra classes. The last three lines show the trap: overload selection used the declared type `RideType`, while the overridden `fare` still ran `Premium`'s logic.

## Diagram

```mermaid
classDiagram
    class RideType {
        <<interface>>
        +name() String
        +fare(km, minutes) long
        +receipt(km, minutes) String
    }
    class Mini {
        +name() String
        +fare(km, minutes) long
    }
    class Auto {
        +name() String
        +fare(km, minutes) long
    }
    class Premium {
        +name() String
        +fare(km, minutes) long
    }
    class Shared {
        -RideType base
        -int seats
        +name() String
        +fare(km, minutes) long
    }
    class Printer {
        ~describe(RideType r) String$
        ~describe(Premium p) String$
    }
    RideType <|.. Mini
    RideType <|.. Auto
    RideType <|.. Premium
    RideType <|.. Shared
    Shared o-- RideType : wraps
    Printer ..> RideType
```

All ride types share one contract and `Shared` both implements it and wraps another implementation; `Printer`'s two static overloads are resolved at compile time.

## When to use it and when not to

| Use runtime polymorphism when | Consider something else when |
|---|---|
| New variants keep arriving (ride types, payment methods) | The set of types is fixed and new operations keep arriving: use an enum with a `switch`, or a Visitor |
| Behaviour differs per type but the call is the same | Only data differs (rates): a single class with a rate table may be enough |
| You want to test callers with fakes | There is only one implementation and no seam is needed |
| You need to swap behaviour at runtime ([Strategy](#strategy)) | The variation depends on two types at once: consider Visitor or a two-level switch |

Trade-off: polymorphism spreads one operation's logic across many classes. To see all fares, you open four files instead of one method. That is a fair price when types change often, and a poor one when they never do. A useful sanity check: if every subclass would differ only by a number, you have data variation, not behaviour variation.

## Real-world usage

- **`java.util.Comparator`** and **`Comparable`**: `Collections.sort` and `List.sort` call `compare`/`compareTo` without knowing the element type, and each type supplies its own ordering.
- **`java.util.List`**: code written against `List` works with `ArrayList`, `LinkedList` or the read-only views from `Collections.unmodifiableList` because each implements the same operations differently.
- **`java.lang.Runnable` and `java.util.concurrent.Callable`**: executors run any task polymorphically through `run()` or `call()`.
- **`java.io.OutputStream`**: code that writes to an `OutputStream` works unchanged whether it is a `FileOutputStream`, a `ByteArrayOutputStream` or a `GZIPOutputStream` wrapping another stream.
- **`java.util.ServiceLoader`**: `ServiceLoader.load(PaymentMethod.class)` finds every implementation listed in `META-INF/services` files on the classpath, a JDK way to build polymorphic registries without `if` ladders.

## In an LLD interview

Polymorphism is the mechanism behind most "make it extensible" answers:

- **Parking lot:** `Vehicle` subtypes answer `requiredSpotSize()`, and `PricingStrategy` implementations (`HourlyPricing`, `FlatWeekendPricing`) answer `fee(ticket)`. The `ParkingLot` never switches on vehicle type.
- **Splitwise:** `EqualSplit`, `ExactSplit` and `PercentSplit` all implement one `Split` contract, so `ExpenseService` adds an expense the same way regardless of split type.
- **Vending machine or ATM:** each state (`Idle`, `HasMoney`, `Dispensing`) implements the same event methods differently, which is the [State](#state) pattern built on polymorphism.

**What to say:** "Wherever behaviour varies by type, I put the varying operation behind an interface and let each type implement it. Callers hold the interface, so a new type is a new class and existing code doesn't change. I keep overloading for convenience only, never for type-based behaviour, because overloads are chosen at compile time. If the set of types is closed and new operations keep arriving, I'd consider an enum or a Visitor instead."

**Red flags interviewers notice:**

- `switch (vehicle.getType())` or `instanceof` chains repeated in several services.
- Overloads used where runtime behaviour was intended.
- Subclasses that differ only by a constant.
- Overrides that throw `UnsupportedOperationException`, breaking substitution.

## Common mistakes

- **Using `instanceof` chains on your own types.** If you write `if (r instanceof Premium)` in business code, the behaviour probably belongs in `Premium`. Fix: add the operation to the interface and override it.
- **Expecting overloads to dispatch at runtime.** Overload choice uses declared types. Fix: use overriding for type-specific behaviour.
- **Overriding with a different signature.** `fare(int km)` in a subclass overloads `fare(double km)` instead of overriding it. Fix: always add `@Override`.
- **Subclasses that violate the contract.** An override that throws for valid input breaks callers that rely on substitution. Fix: follow the [Liskov Substitution Principle (LSP)](#liskov-substitution-principle-lsp).
- **Modelling pure data variation as subclasses.** Ten classes that differ only in a rate constant. Fix: one class configured with data, or an enum with fields.
- **Thinking fields are polymorphic.** Field access is resolved by the declared type. Fix: expose varying values through methods.

## Interview questions

**Q: What is the difference between compile-time and runtime polymorphism?**
Compile-time polymorphism is overloading: the compiler chooses which method signature to call based on declared argument types. Runtime polymorphism is overriding: the JVM chooses the implementation based on the actual class of the receiver object when the call happens.

**Q: How does polymorphism support the Open/Closed Principle?**
Callers depend on an interface, so a new behaviour is added by writing a new implementing class. Existing, tested callers are not modified, and the `if`/`switch` ladders that would otherwise need editing disappear.

**Q: Can you override a static or private method?**
No. Static methods are hidden: the one called depends on the declared type. Private methods are not visible to subclasses, so a same-named method in the subclass is unrelated.

**Q: When would you prefer a Visitor or an enum switch over overriding?**
When the set of variants is closed and stable but you keep adding operations over them, such as different renderers or exporters for a fixed set of message types. With a Visitor each new operation is one class, and the compiler forces every visitor to implement a method for every type.

**Q: What does `instanceof` in business logic usually signal?**
That behaviour is in the wrong class. Moving the varying logic into an overridden method usually removes the check. Exceptions include `equals` methods and code at system boundaries dealing with types you don't own.

**Q: Is a virtual method call slow?**
Rarely in practice. HotSpot's inline caches let the JIT inline call sites that see one or two receiver classes, so most polymorphic calls cost the same as direct ones. Only megamorphic call sites in very hot loops pay noticeably, and you should measure before designing around it.

**Q: What is double dispatch and when do you need it?**
Choosing behaviour based on the runtime types of two objects rather than one. Java's virtual calls dispatch only on the receiver, so you emulate double dispatch with the Visitor pattern or, when both sides are small enums, a two-level lookup table.

**Q: Follow-up: `void pay(Object o)` and `void pay(String s)` exist, and you call `pay(null)`. Which runs?**
`pay(String)`, because overload resolution picks the most specific applicable method and `String` is more specific than `Object`. If you add `pay(Integer)` as well, the call becomes ambiguous and fails to compile, since neither `String` nor `Integer` is more specific than the other.

**Q: Follow-up: a parent class has `String label = "ride"` and the subclass declares its own `String label = "premium"`. What does `RideBase r = new PremiumRide(); r.label` give?**
`"ride"`, because fields are not polymorphic; access is resolved by the declared type `RideBase`. A `label()` method overridden in the subclass would return `"premium"`. This is one more reason to keep fields private and vary behaviour through methods.

## Practice

In a Splitwise-style app, an expense of a whole number of paise is split among users. Define a `SplitStrategy` interface with `Map<String, Long> split(long amount, List<String> users)` and implement `EqualSplit` (any remainder paise go to the first users, one each), `PercentSplit` (constructed with percentages that must sum to 100) and `ExactSplit` (constructed with exact amounts that must sum to the total). An `ExpenseService.add(...)` method must work with any strategy and print each share.

**Hint:** Validation belongs inside each strategy; the service only calls `split` and records the result.

<details>
<summary>Show solution</summary>

`ExpenseService` holds a `SplitStrategy` reference and never asks which kind it has. Each strategy validates its own inputs, so a bad percentage table fails inside `PercentSplit`, not in the service.

```java
import java.util.*;

interface SplitStrategy {
    Map<String, Long> split(long amount, List<String> users);
}

class EqualSplit implements SplitStrategy {
    public Map<String, Long> split(long amount, List<String> users) {
        Map<String, Long> shares = new LinkedHashMap<>();
        long base = amount / users.size(), remainder = amount % users.size();
        for (int i = 0; i < users.size(); i++) shares.put(users.get(i), base + (i < remainder ? 1 : 0));
        return shares;
    }
}

class PercentSplit implements SplitStrategy {
    private final Map<String, Integer> percents;
    PercentSplit(Map<String, Integer> percents) {
        int sum = percents.values().stream().mapToInt(Integer::intValue).sum();
        if (sum != 100) throw new IllegalArgumentException("percentages sum to " + sum);
        this.percents = percents;
    }
    public Map<String, Long> split(long amount, List<String> users) {
        Map<String, Long> shares = new LinkedHashMap<>();
        long assigned = 0;
        for (int i = 0; i < users.size(); i++) {
            String u = users.get(i);
            long share = i == users.size() - 1 ? amount - assigned : amount * percents.get(u) / 100;
            shares.put(u, share);
            assigned += share;
        }
        return shares;
    }
}

class ExactSplit implements SplitStrategy {
    private final Map<String, Long> exact;
    ExactSplit(Map<String, Long> exact) { this.exact = exact; }
    public Map<String, Long> split(long amount, List<String> users) {
        long sum = users.stream().mapToLong(exact::get).sum();
        if (sum != amount) throw new IllegalArgumentException("exact shares sum to " + sum + ", not " + amount);
        Map<String, Long> shares = new LinkedHashMap<>();
        for (String u : users) shares.put(u, exact.get(u));
        return shares;
    }
}

class ExpenseService {
    void add(String title, long amount, List<String> users, SplitStrategy strategy) {
        try {
            System.out.println(title + " " + amount + " -> " + strategy.split(amount, users));
        } catch (IllegalArgumentException e) {
            System.out.println(title + " rejected: " + e.getMessage());
        }
    }
}

public class Main {
    public static void main(String[] args) {
        List<String> trio = Arrays.asList("asha", "ravi", "meena");
        ExpenseService service = new ExpenseService();
        service.add("Dinner", 1000, trio, new EqualSplit());
        Map<String, Integer> cabPercents = new HashMap<>();
        cabPercents.put("asha", 50); cabPercents.put("ravi", 30); cabPercents.put("meena", 20);
        service.add("Cab", 900, trio, new PercentSplit(cabPercents));

        Map<String, Long> hotelShares = new HashMap<>();
        hotelShares.put("asha", 2000L); hotelShares.put("ravi", 2000L); hotelShares.put("meena", 500L);
        service.add("Hotel", 5000, trio, new ExactSplit(hotelShares));

        Map<String, Integer> badPercents = new HashMap<>();
        badPercents.put("asha", 60); badPercents.put("ravi", 30);
        try {
            new PercentSplit(badPercents);
        } catch (IllegalArgumentException e) {
            System.out.println("Strategy rejected: " + e.getMessage());
        }
    }
}
```

```output
Dinner 1000 -> {asha=334, ravi=333, meena=333}
Cab 900 -> {asha=450, ravi=270, meena=180}
Hotel rejected: exact shares sum to 4500, not 5000
Strategy rejected: percentages sum to 90
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Runtime polymorphism | Overriding, chosen by the object's class |
| Compile-time | Overloading, chosen by declared types |
| Two steps | Compiler picks the signature, runtime picks the implementation |
| Dispatch | Not for static methods, private methods or fields |
| Replaces | `if`/`switch` on type codes |
| Closed type sets | Enum with a `switch`, or a Visitor, when operations keep growing |
| Two-type behaviour | Double dispatch via Visitor or nested switch |
| Safety net | Always use `@Override` |

## Quiz

```quiz
[
  {"q": "`RideType r = new Premium(); r.fare(5, 18);` Which fare runs?", "options": ["RideType's default", "Premium's override", "It depends on the import order", "None, it does not compile"], "answer": 1, "why": "Overridden methods are dispatched on the object's runtime class."},
  {"q": "Overloads describe(RideType) and describe(Premium) exist. Which is called by describe(r) when r is declared RideType but holds a Premium?", "options": ["describe(Premium)", "Both", "describe(RideType)", "A runtime error is thrown"], "answer": 2, "why": "Overload resolution happens at compile time using the declared type."},
  {"q": "Which situation best suits the Visitor pattern?", "options": ["A fixed set of message types with new operations added often", "Third-party plugins adding new types at runtime", "A single class with no variants", "A class that must be mutable"], "answer": 0, "why": "Visitor makes each new operation one class, with the compiler checking every type is handled, which pays off when types are closed and operations grow."},
  {"q": "Ten ParkingRate subclasses differ only in the hourly rate constant. What is the better design?", "options": ["Add more subclasses as rates change", "Use instanceof to pick the rate", "Make the rate a static field", "One class (or enum) configured with the rate as data"], "answer": 3, "why": "Polymorphism is for varying behaviour; varying data is better expressed as fields or configuration."},
  {"q": "Both pay(Object) and pay(String) exist. What does pay(null) call?", "options": ["pay(Object)", "pay(String)", "It is a compile error", "It throws NullPointerException before choosing"], "answer": 1, "why": "Overload resolution picks the most specific applicable method, and String is more specific than Object."}
]
```
