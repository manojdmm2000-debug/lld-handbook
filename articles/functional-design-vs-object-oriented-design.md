---
title: Functional Design vs Object-Oriented Design
importance: Medium
minutes: 16
summary: How object-oriented and functional design differ in handling state, behaviour and change, compared on the same shopping cart discount feature in Java.
---

> **In one line:** Object-oriented design bundles state with the behaviour that changes it, while functional design keeps data immutable and expresses behaviour as pure functions that transform one value into another.

> **Analogy:** An object-oriented cart is a whiteboard that each discount rule walks up to and edits; whoever comes last sees everyone's scribbles. A functional cart is a stack of printed receipts: each rule takes the latest receipt and prints a new one, so you can always look back at any earlier version. Paper is not free, and neither are new objects, but in Java they are usually cheaper than people expect.

An e-commerce cart needs discounts: 10 percent off electronics, a flat 100 off orders above 1500, and a "buy two, get one free" deal on snacks. In an object-oriented design you might have a mutable `Cart` whose rules each adjust it in place. In a functional design you might keep the cart as an immutable value and run it through a pipeline of functions, each returning a new cart. Both work. They make different things easy: one makes adding a new kind of rule trivial, the other makes it trivial to test, reorder and reason about each step. Modern Java supports both, and interviewers increasingly ask when you would pick which.

## The idea

### Two ways to organise behaviour

**Object-oriented design (OOD)** models the domain as objects. Each object owns its data and exposes methods that operate on it. Variation is handled by [Polymorphism](#polymorphism): a new behaviour is a new class implementing an interface. State usually changes in place, protected by encapsulation.

**Functional design (FD)** models the domain as data plus functions. Data is immutable. Functions are pure, meaning the same input always gives the same output and nothing outside is changed (no side effects). Behaviour is composed by chaining functions. Variation is handled by passing functions as values or by matching on data shapes.

| Aspect | Object-oriented | Functional |
|---|---|---|
| Core unit | Object (data plus methods) | Immutable data plus pure functions |
| State | Mutable, encapsulated | Immutable; new values instead of updates |
| Adding a new variant (new rule type) | Easy: one new class | Harder if functions switch on data shapes: every function must handle it |
| Adding a new operation (new report on rules) | Harder: add a method to every class | Easy: one new function |
| Testing | Needs object setup, maybe mocks | Input in, output out |
| Concurrency | Must guard shared mutable state | Immutable data is safe to share |
| Java tools | Classes, interfaces, abstract classes | Records, sealed interfaces, lambdas, streams, `Function` |

### The expression problem

The row about "new variant vs new operation" is known as the **expression problem**. OOD makes adding types cheap; FD with pattern matching makes adding operations cheap. Neither makes both cheap at once. Knowing which kind of change your domain expects is the main reason to choose one over the other.

> **Key insight:** Ask "what will I add more often: new kinds of things, or new things to do with them?" New payment methods every quarter point to OO classes; new reports, validations and exports over a stable set of shapes point to functional data plus functions.

### Purity, side effects and where they belong

Pure functions are easy to test and to run in parallel, but every useful program has side effects: saving to a database, sending an email, printing. Functional design does not ban them; it pushes them to the edges. A common shape is "functional core, imperative shell": the pricing and validation logic is pure, and a thin outer layer reads input, calls the core and writes results. That shape fits Java well because the shell is often a Spring service or a controller.

### Java's functional toolkit, by version

- **Java 8:** lambdas, method references, `java.util.function` (`Function`, `Predicate`, `Supplier`) and the Streams API.
- **Java 16:** records (JEP 395), compact immutable data carriers.
- **Java 17:** sealed classes and interfaces (JEP 409), which close a hierarchy to a known set of subtypes.
- **Java 21:** pattern matching for `switch` (JEP 441) and record patterns (JEP 440), which make exhaustive matching over sealed types practical.

### Most real Java is a hybrid

Spring services are objects, but they increasingly use records for data, streams for transformations, and lambdas for small strategies. `java.util.Comparator` is a good example: it is an interface (OO), but you usually build it with functional combinators like `Comparator.comparing(...).thenComparing(...)`. When OOP is the wrong tool altogether is covered in [When NOT to use OOP](#when-not-to-use-oop).

> **Interview tip:** If asked "OO or functional?", avoid picking a side. Say which part of the problem has identity and a lifecycle (model it as an object) and which part is a calculation (model it as a pure function), then show both in one design.

## How it works in code

First the object-oriented version. The cart is mutable and each discount is an object implementing a common interface.

```java
import java.util.*;

class Item {
    final String name, category; final int price; final int qty;
    Item(String name, String category, int price, int qty) {
        this.name = name; this.category = category; this.price = price; this.qty = qty;
    }
}

class Cart {
    private final List<Item> items = new ArrayList<>();
    private int discount = 0;
    void add(Item i) { items.add(i); }
    int subtotal() { return items.stream().mapToInt(i -> i.price * i.qty).sum(); }
    List<Item> items() { return items; }
    void addDiscount(int amount) { discount += amount; }
    int total() { return subtotal() - discount; }
}

interface DiscountRule { void apply(Cart cart); }

class CategoryPercent implements DiscountRule {
    private final String category; private final int percent;
    CategoryPercent(String category, int percent) { this.category = category; this.percent = percent; }
    public void apply(Cart c) {
        int base = c.items().stream().filter(i -> i.category.equals(category)).mapToInt(i -> i.price * i.qty).sum();
        c.addDiscount(base * percent / 100);
    }
}
class FlatAbove implements DiscountRule {
    private final int threshold, off;
    FlatAbove(int threshold, int off) { this.threshold = threshold; this.off = off; }
    public void apply(Cart c) { if (c.subtotal() > threshold) c.addDiscount(off); }
}
class BuyTwoGetOne implements DiscountRule {
    private final String category;
    BuyTwoGetOne(String category) { this.category = category; }
    public void apply(Cart c) {
        c.items().stream().filter(i -> i.category.equals(category))
            .forEach(i -> c.addDiscount((i.qty / 3) * i.price));
    }
}

public class Main {
    public static void main(String[] args) {
        Cart cart = new Cart();
        cart.add(new Item("Headphones", "electronics", 1500, 1));
        cart.add(new Item("Chips", "snacks", 50, 3));
        cart.add(new Item("Notebook", "stationery", 120, 2));

        List<DiscountRule> rules = List.of(new CategoryPercent("electronics", 10), new FlatAbove(1500, 100), new BuyTwoGetOne("snacks"));
        rules.forEach(r -> r.apply(cart));
        System.out.println("Subtotal: " + cart.subtotal() + ", total: " + cart.total());
        rules.forEach(r -> r.apply(cart));   // accidental second call mutates again
        System.out.println("After applying twice: " + cart.total());
    }
}
```

```output
Subtotal: 1890, total: 1590
After applying twice: 1290
```

Adding a fourth rule type is just a new class, which is the OO strength. The weakness is visible in the last line: because `apply` mutates shared state, calling it twice silently double-discounts. The `items()` getter also hands out the internal mutable list, so any rule could add or remove items.

> **Watch out:** Mutation is not wrong in itself; unguarded mutation is. A well-designed OO cart would compute discounts from scratch inside `total()` instead of accumulating them, which removes the double-apply bug without going fully functional.

Now the functional version with immutable records, a sealed interface for rule shapes, and pure functions.

```java
import java.util.*;
import java.util.function.*;

record Item(String name, String category, int price, int qty) { int amount() { return price * qty; } }
record Cart(List<Item> items, int discount) {
    int subtotal() { return items.stream().mapToInt(Item::amount).sum(); }
    int total() { return subtotal() - discount; }
    Cart withExtraDiscount(int d) { return new Cart(items, discount + d); }
}

sealed interface Rule permits CategoryPercent, FlatAbove, BuyTwoGetOne {}
record CategoryPercent(String category, int percent) implements Rule {}
record FlatAbove(int threshold, int off) implements Rule {}
record BuyTwoGetOne(String category) implements Rule {}

public class Main {
    // Operation 1: apply a rule. A pure function of (rule, cart).
    static Cart apply(Rule rule, Cart c) {
        return switch (rule) {
            case CategoryPercent p -> c.withExtraDiscount(sumOf(c, p.category()) * p.percent() / 100);
            case FlatAbove f -> c.subtotal() > f.threshold() ? c.withExtraDiscount(f.off()) : c;
            case BuyTwoGetOne b -> c.withExtraDiscount(c.items().stream()
                .filter(i -> i.category().equals(b.category())).mapToInt(i -> (i.qty() / 3) * i.price()).sum());
        };
    }
    // Operation 2: describe a rule. Adding it touched no rule type.
    static String describe(Rule rule) {
        return switch (rule) {
            case CategoryPercent p -> p.percent() + "% off " + p.category();
            case FlatAbove f -> f.off() + " off above " + f.threshold();
            case BuyTwoGetOne b -> "buy 2 get 1 on " + b.category();
        };
    }
    static int sumOf(Cart c, String cat) {
        return c.items().stream().filter(i -> i.category().equals(cat)).mapToInt(Item::amount).sum();
    }

    public static void main(String[] args) {
        Cart cart = new Cart(List.of(
            new Item("Headphones", "electronics", 1500, 1),
            new Item("Chips", "snacks", 50, 3),
            new Item("Notebook", "stationery", 120, 2)), 0);
        List<Rule> rules = List.of(new CategoryPercent("electronics", 10), new FlatAbove(1500, 100), new BuyTwoGetOne("snacks"));

        Function<Cart, Cart> pipeline = rules.stream()
            .<Function<Cart, Cart>>map(r -> c -> apply(r, c))
            .reduce(Function.identity(), Function::andThen);

        Cart priced = pipeline.apply(cart);
        rules.forEach(r -> System.out.println("- " + describe(r)));
        System.out.println("Subtotal: " + priced.subtotal() + ", total: " + priced.total());
        System.out.println("Original cart untouched, discount: " + cart.discount());
    }
}
```

```output
- 10% off electronics
- 100 off above 1500
- buy 2 get 1 on snacks
Subtotal: 1890, total: 1590
Original cart untouched, discount: 0
```

The totals match, but the original cart is unchanged and there is no way to "apply twice by accident" to the same value. Adding the `describe` operation needed one function and no edits to rule types, which is the FD strength. The cost is the mirror image: a fourth rule type means updating every `switch`. Because the interface is sealed and the switches have no `default`, the compiler flags each switch that misses the new case, which turns the cost into a checklist rather than a hidden bug.

## Diagram

```mermaid
classDiagram
    class Rule {
        <<interface>>
    }
    class CategoryPercent {
        +category String
        +percent int
    }
    class FlatAbove {
        +threshold int
        +off int
    }
    class BuyTwoGetOne {
        +category String
    }
    class Cart {
        +items List
        +discount int
        +subtotal() int
        +total() int
        +withExtraDiscount(d) Cart
    }
    class Item {
        +amount() int
    }
    class Main {
        +apply(rule, c) Cart
        +describe(rule) String
        +sumOf(c, cat) int
    }
    Rule <|.. CategoryPercent
    Rule <|.. FlatAbove
    Rule <|.. BuyTwoGetOne
    Cart *-- Item
    Main ..> Rule
    Main ..> Cart
```

In the functional version the rules are plain data under a sealed interface, and the operations `apply` and `describe` are separate functions that take a rule and return a new value.

## When to use it and when not to

| Prefer object-oriented when | Prefer functional when |
|---|---|
| New kinds of things are added often (new rule, payment or vehicle types) | New operations over a fixed set of shapes are added often (pricing, describing, validating, exporting) |
| Entities have identity and a lifecycle (an `Order` that moves through states) | The work is a transformation pipeline (pricing, reports, ETL) |
| You need to hide complex mutable state behind a small API | You need easy testing and safe sharing across threads |
| Frameworks expect objects (Spring beans, JPA entities) | Data is naturally immutable (events, messages, configuration) |

The trade-off: OO optimises for adding types and hiding state; FD optimises for adding operations and reasoning locally. In the cart example, OO costs you a class per rule and careful mutation; FD costs you a `switch` update per new rule type. Most good Java designs use objects for boundaries and lifecycle, and functional style inside methods for calculations. See also [Immutability](#immutability).

## Real-world usage

- **Streams API (`java.util.stream`):** declarative pipelines such as `filter`, `map` and `reduce` over collections, built on lambdas since Java 8.
- **`java.util.function`:** `Function.andThen` and `compose` let you build pipelines of behaviour exactly like the discount pipeline above.
- **`Comparator` combinators:** `Comparator.comparing(...).thenComparing(...).reversed()` is an OO interface assembled in a functional style.
- **`java.time`:** types such as `LocalDate` are immutable, so `date.plusDays(1)` returns a new value instead of changing the old one.
- **Spring WebFlux:** besides annotated controllers, it offers functional endpoints with `RouterFunction` and `HandlerFunction`, and Project Reactor's `Mono` and `Flux` compose asynchronous work as chained functions.

## In an LLD interview

- **Shopping cart or food delivery pricing:** discounts, taxes and fees are a natural pure pipeline over an immutable order snapshot, while the `Order` itself remains an object with states.
- **Splitwise:** the balance simplification step (turning many debts into fewer transfers) is a pure calculation over immutable expense data, easy to test in isolation.
- **Cab booking fares:** base fare, per-km, surge and night charges are components applied to an immutable trip summary; the `Trip` object owns the lifecycle.

**What to say:** "I will model the things with identity and lifecycle, like `Order` or `Trip`, as objects with intent methods that protect their state. Calculations such as pricing will be pure functions over immutable records, so they are easy to test and safe to share. If the set of rule types is closed and I expect new operations, I will use a sealed interface with pattern matching; if I expect new rule types often, a polymorphic interface is cheaper."

**Red flags interviewers notice:**

- Streams with `forEach` that mutate an outer collection, presented as "functional".
- Long `instanceof` chains over an open hierarchy instead of polymorphism or a sealed type.
- Insisting every class must be immutable, including entities with lifecycles.
- Not knowing what a pure function is or why it helps testing.

## Common mistakes

- **Treating the choice as all-or-nothing.** Fix: mix styles; an OO service can compute prices with a pure function.
- **Fake functional code.** Streams that mutate an outer list inside `forEach` keep every risk of shared mutable state. Fix: use `map`, `filter` and collectors that return new values.
- **Using a non-sealed hierarchy with switch.** Without `sealed`, the compiler cannot warn about a missing case. Fix: seal the interface and avoid `default` branches.
- **Mutating "value" objects.** A cart mutated by each rule causes order-dependent bugs. Fix: return new values, or compute derived numbers on demand.
- **Overusing `instanceof` chains in OO code.** Fix: either polymorphism or a sealed type with pattern matching.
- **Assuming immutability is always slow.** Fix: new small objects are cheap in modern JVMs; measure before optimising a hot loop.

## Interview questions

**Q: What is the core difference between functional and object-oriented design?**
OO couples data with the methods that change it and handles variation with polymorphism. Functional design separates immutable data from pure functions and composes behaviour by chaining functions or matching on data shapes.

**Q: What is the expression problem?**
It describes the trade-off between adding new data variants and adding new operations. In OO, a new variant is one class but a new operation touches every class; in functional style with pattern matching, a new operation is one function but a new variant touches every function.

**Q: How does Java support functional design today?**
Records for immutable data, sealed interfaces for closed hierarchies, pattern matching in `switch` (final in Java 21), lambdas and method references, `java.util.function` interfaces, and the Streams API for pipelines.

**Q: Why is functional style helpful for concurrency?**
Immutable values can be shared between threads without locks because nobody can change them. Pure functions have no hidden shared state, so running them in parallel cannot cause data races.

**Q: Would you model an Order lifecycle functionally?**
You can, by returning a new order for each transition, but an order has identity and a lifecycle, so an encapsulated object with intent methods is often clearer. The pricing calculation inside it can still be a pure function.

**Q: Is Strategy pattern OO or functional?**
Both. Classically it is an interface with implementing classes; in modern Java a strategy is often just a lambda passed as a `Function` or a custom functional interface.

**Q: What does "functional core, imperative shell" mean?**
Keep decision-making logic pure and side-effect free, and put input, output and persistence in a thin outer layer that calls it. The core becomes trivially testable, and the shell stays small enough to check by reading.

**Q: Follow-up: is a record automatically immutable?**
Its fields are final, so you cannot reassign them, but a field holding a mutable `List` can still be changed through that list. For true immutability, copy defensively in the compact constructor, for example with `List.copyOf(items)`.

**Q: Follow-up: your sealed `Rule` hierarchy now needs a new rule type every month. What do you do?**
That is the change functional style handles worst, since every `switch` must be updated. Move the behaviour onto the rule types (each record implements `apply`), which turns the design back into polymorphic OO and makes new types one class each.

## Practice

Design fare calculation for a cab booking app as a hybrid. A `Trip` object has a lifecycle (`REQUESTED`, `STARTED`, `ENDED`) and must reject ending a trip twice. Once ended, it produces an immutable `TripSummary` (kilometres, minutes, surge flag, night flag). The fare must be a pure function of the summary and a list of fare components (base fare, per-kilometre, surge multiplier, night charge), and calling it twice must give the same result. Print an itemised fare.

**Hint:** Make each fare component a record under a sealed interface and fold them over a running total; keep the state checks only in `Trip`.

<details>
<summary>Show solution</summary>

`Trip` is classic OO: identity, state and guarded transitions. `FareCalculator.fare` is a pure function; it reads the summary and components and returns a new `Fare` without touching anything else, so calling it twice is safe.

```java
import java.util.*;

enum TripState { REQUESTED, STARTED, ENDED }
record TripSummary(int km, int minutes, boolean surge, boolean night) {}

class Trip {
    private TripState state = TripState.REQUESTED;
    void start() { move(TripState.REQUESTED, TripState.STARTED); }
    TripSummary end(int km, int minutes, boolean surge, boolean night) {
        move(TripState.STARTED, TripState.ENDED);
        return new TripSummary(km, minutes, surge, night);
    }
    private void move(TripState from, TripState to) {
        if (state != from) throw new IllegalStateException("cannot go " + state + " -> " + to);
        state = to;
    }
}

sealed interface FareComponent permits BaseFare, PerKm, Surge, NightCharge {}
record BaseFare(int amount) implements FareComponent {}
record PerKm(int rate) implements FareComponent {}
record Surge(double multiplier) implements FareComponent {}
record NightCharge(int amount) implements FareComponent {}

record Fare(int total, List<String> lines) {}

class FareCalculator {
    static Fare fare(TripSummary s, List<FareComponent> components) {
        int total = 0;
        List<String> lines = new ArrayList<>();
        for (FareComponent c : components) {
            int before = total;
            total = switch (c) {
                case BaseFare b -> total + b.amount();
                case PerKm p -> total + p.rate() * s.km();
                case Surge g -> s.surge() ? (int) Math.round(total * g.multiplier()) : total;
                case NightCharge n -> s.night() ? total + n.amount() : total;
            };
            if (total != before) lines.add(c.getClass().getSimpleName() + " +" + (total - before));
        }
        return new Fare(total, List.copyOf(lines));
    }
}

public class Main {
    public static void main(String[] args) {
        Trip trip = new Trip();
        trip.start();
        TripSummary summary = trip.end(12, 30, true, false);
        try { trip.end(12, 30, true, false); }
        catch (IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }

        List<FareComponent> components = List.of(new BaseFare(50), new PerKm(12), new Surge(1.5), new NightCharge(40));
        Fare first = FareCalculator.fare(summary, components);
        Fare second = FareCalculator.fare(summary, components);
        first.lines().forEach(l -> System.out.println("  " + l));
        System.out.println("Total: " + first.total() + ", same on second call: " + first.equals(second));
    }
}
```

```output
Rejected: cannot go ENDED -> ENDED
  BaseFare +50
  PerKm +144
  Surge +97
Total: 291, same on second call: true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| OO | Objects own mutable state; vary by polymorphism |
| Functional | Immutable data, pure functions, composition |
| Expression problem | OO: easy new types; FP: easy new operations |
| Java FP tools | Records (16), sealed (17), switch patterns (21), lambdas and streams (8) |
| Testing | Pure functions need no mocks |
| Concurrency | Immutable values share safely |
| Shape | Functional core, imperative shell |
| Real world | Hybrid: objects for lifecycle, functions for calculations |

## Quiz

```quiz
[
  {"q": "Which change is cheapest in the object-oriented discount design?", "options": ["Adding a new rule type", "Adding a describe() operation to all rules", "Making the cart immutable", "Reordering rules safely"], "answer": 0, "why": "In OO, a new variant is just one new class implementing the interface."},
  {"q": "What bug did the mutable OO cart allow in the example?", "options": ["A compile error on new rules", "Applying the rules twice silently doubled the discount", "Threads deadlocked", "The subtotal ignored quantities"], "answer": 1, "why": "Because apply() mutates shared state, repeated calls accumulate extra discounts."},
  {"q": "Why is the functional Rule interface declared sealed?", "options": ["Sealed interfaces run faster", "Records cannot implement normal interfaces", "So the compiler can check that every switch handles all rule types", "To prevent lambdas"], "answer": 2, "why": "A sealed hierarchy lets switch pattern matching be exhaustive, so a missing case is a compile error."},
  {"q": "A record has a field List<Item> items. Which statement is true?", "options": ["The list can never be modified", "Records forbid collection fields", "Records copy collections automatically", "The field cannot be reassigned, but the list itself may still be mutable unless copied"], "answer": 3, "why": "Record fields are final references; deep immutability needs a defensive copy such as List.copyOf."},
  {"q": "In the cab fare practice, which part is best modelled as an object with state?", "options": ["The Trip with its REQUESTED, STARTED, ENDED lifecycle", "The NightCharge component", "The fare calculation", "The TripSummary"], "answer": 0, "why": "The trip has identity and guarded transitions, while the fare is a pure calculation over immutable data."}
]
```
