---
title: Specification Pattern
importance: Medium
minutes: 16
summary: How to turn business rules into small composable objects that filter, validate and query, using hotel room search and cab driver matching in Java.
---

> **In one line:** The Specification pattern wraps a single business rule ("room sleeps at least three", "price at most 7000") in an object with one `isSatisfiedBy` method, so rules can be named, combined with and/or/not, and reused for filtering, validation and queries.

> **Analogy:** Think of the checklist a recruiter hands to a screening agency: "Java, at least five years, based in Pune, or any location if senior". Each line is a separate, named criterion, the agency can combine them, and the same checklist is used both to search a database of CVs and to judge one candidate who walks in. The analogy breaks at scale: a human can scan a pile of CVs, but a database needs the checklist translated into its own query language.

A hotel booking site starts with a search for rooms by capacity. Then it needs capacity and price. Then sea view or price, but only rooms that are available. Each new filter adds a method like `findByCapacityAndMaxPriceAndSeaView(...)`, and the same "is this room family friendly" logic ends up copied into the search page, the booking validator and a nightly report. When marketing changes "family room" from three guests to four, someone has to find every copy. The Specification pattern gives each rule one home and lets you build complex queries by combining simple ones.

## The idea

Eric Evans and Martin Fowler described the pattern in a short paper called "Specifications", and Evans made it part of the toolkit in *Domain-Driven Design*. The core is tiny:

```java
interface Spec<T> {
    boolean isSatisfiedBy(T candidate);
}
```

### Composition is where the power comes from

If you can ask a single spec a yes/no question, you can build `and`, `or` and `not` specs that ask several. This is the [Composite](#composite) pattern applied to predicates: a combined spec is itself a spec, so you can nest them to any depth and hand the whole tree to code that only knows the interface.

Two kinds of spec appear in every implementation:

- **Leaf specs** test one fact: `CapacityAtLeast(3)`, `PriceAtMost(7000)`, `IsAvailable`.
- **Composite specs** combine others: `And(a, b)`, `Or(a, b)`, `Not(a)`. Since Java 8 these are usually default methods returning lambdas rather than separate classes.

> **Key insight:** The value is not the `if` statement; it is giving the rule a **name and a single home**. Once "family room" is `CapacityAtLeast(FAMILY_SIZE)` in one place, the search page, the booking validator and the report all change together when the business changes its mind.

### Three uses of the same rule

A spec can serve three purposes, which is what makes it more than a fancy `if`:

| Use | Question it answers | Example |
|---|---|---|
| **Selection** | Which items match? | Search results for a family on a budget |
| **Validation** | Does this one item qualify? | Can this booking request be upgraded? |
| **Construction / query** | Build something that satisfies it | Translate the spec to a SQL `WHERE` clause |

Validation is the use people forget. If the search page filters with one rule and the booking service validates with a hand-copied rule, a customer can see a "family room under 7000" that the booking step then rejects. Using the same spec object in both places makes that impossible.

### Specification vs plain `Predicate`

Java 8 already has `java.util.function.Predicate<T>` with `and`, `or` and `negate` (a static `Predicate.not` helper was added only in later releases; in Java 8 you call `negate()`). In plain code, a `Predicate` is often enough. The pattern adds value when:

- rules have **business names** (`CapacityAtLeast`, `EligibleForLoyaltyUpgrade`) that domain experts recognise,
- rules carry **parameters that must be inspectable**, for example to translate to a database query or to explain a rejection,
- you want the same rule object in the domain layer, in validation, and in a [Repository](#repository-pattern) query method.

A lambda is opaque: once you have `r -> r.capacity() >= 3`, nothing can read the `3` back out. A small immutable class such as `CapacityAtLeast` with a `guests` field can be printed, compared, logged and translated. That inspectability is the real dividing line between "a predicate" and "a specification".

Many persistence libraries offer the same idea for the query case: a spec object that can turn itself into a database predicate, so a repository needs only one `findAll(spec)` method. You can build the plain-Java version yourself in a few lines, as the SQL sketch below shows.

> **Interview tip:** If the interviewer asks "how do you avoid dozens of `findByXAndY` methods?", answer with specifications plus one `find(spec)` method, then immediately mention the catch: in-memory specs do not scale, so for real data each leaf needs a database translation.

### Edge cases experts probe

- **Short-circuiting:** `and` should stop at the first false. Put cheap checks (a boolean field) before expensive ones (a remote pricing call).
- **Purity:** `isSatisfiedBy` must not change anything. A spec that mutates the candidate or depends on the current time gives different answers in search and in validation. If time matters, pass the date in as a parameter.
- **Empty combinations:** a search with no filters selected should mean "match everything". An `all()` spec that always returns true is a cleaner starting point than null checks.

## How it works in code

### Before: one method per combination

```java
class RoomCatalog {
    List<Room> findByCapacity(int guests) { ... }
    List<Room> findByCapacityAndMaxPrice(int guests, int maxPrice) { ... }
    List<Room> findAvailableByCapacityAndMaxPrice(int guests, int maxPrice) { ... }
    List<Room> findSeaViewOrMaxPrice(int maxPrice) { ... }
    // every new search screen adds another method and another copy of each rule
}
```

The number of methods grows with the number of combinations (four boolean filters already give sixteen), and the definition of "fits a family" is repeated inside several of them.

### After: small specs, combined at the call site

```java
import java.util.*;
import java.util.stream.Collectors;

public class Main {
    public static void main(String[] args) {
        RoomCatalog catalog = new RoomCatalog(Arrays.asList(
                new Room("101", 2, 3500, false, true),
                new Room("102", 4, 6200, true, true),
                new Room("201", 2, 4800, true, false),
                new Room("305", 3, 9000, true, true)));

        Spec<Room> available = Room::available;      // a method reference is a spec too
        Spec<Room> seaView = Room::seaView;
        Spec<Room> forFamily = new CapacityAtLeast(3);
        Spec<Room> budget = new PriceAtMost(7000);

        show("Family rooms in budget", catalog.find(available.and(forFamily).and(budget)));
        show("Sea view or cheap", catalog.find(seaView.or(new PriceAtMost(3000))));
        show("Currently blocked", catalog.find(available.not()));

        // The same rule object can validate a single room, not just filter a list.
        Room requested = new Room("305", 3, 9000, true, true);
        System.out.println("305 fits family budget? " + forFamily.and(budget).isSatisfiedBy(requested));
    }
    static void show(String label, List<Room> rooms) {
        System.out.println(label + ": " + rooms.stream().map(Room::number).collect(Collectors.toList()));
    }
}

final class Room {
    private final String number;
    private final int capacity, pricePerNight;
    private final boolean seaView, available;
    Room(String number, int capacity, int pricePerNight, boolean seaView, boolean available) {
        this.number = number; this.capacity = capacity; this.pricePerNight = pricePerNight;
        this.seaView = seaView; this.available = available;
    }
    String number() { return number; }
    int capacity() { return capacity; }
    int pricePerNight() { return pricePerNight; }
    boolean seaView() { return seaView; }
    boolean available() { return available; }
}

// The pattern: one predicate-like interface plus combinators.
interface Spec<T> {
    boolean isSatisfiedBy(T candidate);

    default Spec<T> and(Spec<T> other) { return c -> isSatisfiedBy(c) && other.isSatisfiedBy(c); }
    default Spec<T> or(Spec<T> other)  { return c -> isSatisfiedBy(c) || other.isSatisfiedBy(c); }
    default Spec<T> not()              { return c -> !isSatisfiedBy(c); }
}

// Named, parameterised business rules: small immutable value classes.
final class CapacityAtLeast implements Spec<Room> {
    final int guests;
    CapacityAtLeast(int guests) { this.guests = guests; }
    public boolean isSatisfiedBy(Room r) { return r.capacity() >= guests; }
    @Override public boolean equals(Object o) {
        return o instanceof CapacityAtLeast && ((CapacityAtLeast) o).guests == guests;
    }
    @Override public int hashCode() { return guests; }
    @Override public String toString() { return "CapacityAtLeast(" + guests + ")"; }
}

final class PriceAtMost implements Spec<Room> {
    final int rupees;
    PriceAtMost(int rupees) { this.rupees = rupees; }
    public boolean isSatisfiedBy(Room r) { return r.pricePerNight() <= rupees; }
    @Override public boolean equals(Object o) {
        return o instanceof PriceAtMost && ((PriceAtMost) o).rupees == rupees;
    }
    @Override public int hashCode() { return rupees; }
    @Override public String toString() { return "PriceAtMost(" + rupees + ")"; }
}

// One query method replaces findByCapacityAndPriceAndSeaView(...) and friends.
class RoomCatalog {
    private final List<Room> rooms;
    RoomCatalog(List<Room> rooms) { this.rooms = rooms; }
    List<Room> find(Spec<Room> spec) {
        return rooms.stream().filter(spec::isSatisfiedBy).collect(Collectors.toList());
    }
}
```

```output
Family rooms in budget: [102]
Sea view or cheap: [102, 201, 305]
Currently blocked: [201]
305 fits family budget? false
```

Things to notice:

- **Default methods do the composition.** `and`, `or` and `not` return new lambdas that are themselves `Spec<Room>`. No extra classes are needed for the combinators, and `&&` and `||` give short-circuiting for free.
- **Small value classes make parameterised rules explicit.** `new CapacityAtLeast(3)` is a named rule with its parameter visible in a final field, and its hand-written `equals` and `toString` (printing `CapacityAtLeast(3)`) help in logs and tests. Newer Java versions can generate those methods with records; in Java 8 you write them once per leaf.
- **Method references are specs.** `Room::available` fits because `Spec` has a single abstract method, so Java treats it as a functional interface.
- **One query method.** `RoomCatalog.find(Spec<Room>)` replaces the whole family of `findByXAndY` methods. New search screens combine existing rules; they do not add catalog methods.
- **Validation reuses the same rule.** The last line checks one requested room against the family-budget rule, so search and booking cannot drift apart.

> **Watch out:** The combined specs here are anonymous lambdas, so `available.and(forFamily)` cannot be printed or translated to SQL, even though its leaves can. If you need explanations or query generation, make the combinators real classes that keep references to their children, as the practice solution does for descriptions.

### Translating specs to a database

In-memory filtering works for small sets, but real catalogs live in a database. The usual approach is to give each leaf spec a second method that produces a query fragment, as in this non-runnable sketch:

```java
interface SqlSpec<T> extends Spec<T> {
    String toSqlWhere();   // e.g. "capacity >= ?"
    List<Object> params(); // bound separately, never concatenated
}

final class CapacityAtLeast implements SqlSpec<Room> {
    private final int guests;
    CapacityAtLeast(int guests) { this.guests = guests; }
    public boolean isSatisfiedBy(Room r) { return r.capacity() >= guests; }
    public String toSqlWhere() { return "capacity >= ?"; }
    public List<Object> params() { return Collections.<Object>singletonList(guests); }
}
```

An `and` combinator over two `SqlSpec`s joins the fragments as `"(" + a + ") AND (" + b + ")"` and concatenates their parameter lists. The repository then prepares `"SELECT ... FROM rooms WHERE " + spec.toSqlWhere()` and binds each value with `PreparedStatement.setObject(i, value)`, so user input never becomes part of the SQL text.

## Diagram

```mermaid
classDiagram
    class Spec {
        <<interface>>
        +isSatisfiedBy(candidate) boolean
        +and(other) Spec
        +or(other) Spec
        +not() Spec
    }
    class CapacityAtLeast {
        ~guests int
    }
    class PriceAtMost {
        ~rupees int
    }
    class RoomCatalog {
        ~find(spec) List
    }
    class Room {
        ~capacity() int
        ~pricePerNight() int
        ~seaView() boolean
        ~available() boolean
    }
    Spec <|.. CapacityAtLeast
    Spec <|.. PriceAtMost
    RoomCatalog --> Spec : filters with
    RoomCatalog o-- Room
    Spec ..> Room : tests
```

Leaf rules implement `Spec`, combinators return new `Spec` objects, and the catalog only ever depends on the interface.

## When to use it and when not to

| Use specifications when | Avoid when |
|---|---|
| Search screens combine many optional filters | There are one or two fixed filters; a plain method is clearer |
| The same rule is needed in search, validation and reports | The rule is used once and has no business name |
| Domain experts talk about named rules ("premium guest", "overdue loan") | Performance needs hand-tuned SQL that does not map to composable fragments |
| Search screens need dynamic SQL composed safely from optional filters | A plain `Predicate<T>` already does everything you need |

Trade-offs: many tiny classes, and an in-memory spec cannot always be pushed down to the database. If you filter a million rows in Java because the spec has no SQL form, you have traded design neatness for a performance problem. Debugging a deeply nested composite is also harder than reading one `WHERE` clause, which is why self-describing specs pay off.

## Real-world usage

- **JDK `Predicate`:** `java.util.function.Predicate` supplies the same combinator shape (`and`, `or`, `negate`), and `Collection.removeIf` and `Stream.filter` accept it.
- **`java.util.logging.Filter`:** a one-method interface, `isLoggable(LogRecord)`, attached to a `Logger` or `Handler`; each filter is a named rule deciding whether a record qualifies.
- **`java.io.FileFilter` and `java.nio.file.DirectoryStream.Filter`:** small rule objects passed to `File.listFiles(filter)` or `Files.newDirectoryStream(dir, filter)` to select directory entries, the selection use of a spec.
- **Querydsl:** `BooleanExpression` objects such as `room.capacity.goe(3)` are type-safe, composable query specifications that the library translates into SQL.
- **Rule-driven systems** such as e-commerce promotion engines and loan eligibility checks model each condition as a named rule and combine them, which is the same idea at a larger scale.

## In an LLD interview

Specifications show up whenever the problem has search filters or eligibility rules.

- **Hotel or flight booking search:** `RoomSearchService.find(spec)` with `CapacityAtLeast`, `PriceAtMost`, `HasAmenity`; the booking step validates the chosen room with the same spec.
- **Cab booking driver matching:** `vehicle(SEDAN).and(notOnTrip()).and(minRating(4.5)).and(within(3km))` decides which drivers receive the ride request; self-describing specs explain why a driver was skipped.
- **E-commerce coupons or library rules:** "coupon applies if cart over 500 and first order, or user is premium"; "member may borrow if no overdue loans and under the limit". Each condition is a leaf, and the policy is a composite.

**What to say:** "I will model each business rule as a small specification with an `isSatisfiedBy` method and compose them with and, or and not. The repository exposes one `find(spec)` method instead of a method per filter combination. The same spec objects validate a single item at booking time, so search and validation cannot drift. For large data I would give each leaf a translation to a SQL fragment with bound parameters, so filtering happens in the database."

**Red flags interviewers notice:**

- A repository with a method for every filter combination.
- The same rule copied into search, validation and reporting code.
- `findAll()` followed by in-memory filtering on what is obviously a large table.
- Specs that call external services or mutate the candidate.

## Common mistakes

- **Filtering in memory after loading everything.** `findAll().stream().filter(spec)` is fine for a hundred rooms and terrible for a million. Fix: push specs to the database when data is large.
- **Specs with side effects.** A spec that logs, caches mutable state or updates the candidate makes combinations unpredictable. Fix: keep `isSatisfiedBy` a pure question and pass time or context in as parameters.
- **Building SQL by string concatenation.** Turning parameters into raw SQL invites injection. Fix: bind parameters through `PreparedStatement`, as `SqlSpec.params()` allows.
- **Anonymous lambdas for important rules.** `r -> r.capacity() >= 3` scattered in ten places is duplication with new syntax. Fix: give recurring rules a name, as a small class or a static factory.
- **One mega-spec.** A `RoomSearchSpec` with twelve optional fields and a long `isSatisfiedBy` is a hidden God method. Fix: keep leaves small and compose them, in the spirit of [Single Responsibility](#single-responsibility-principle-srp).
- **Ignoring short-circuit order.** Fix: in `and`, put cheap checks first so an expensive spec runs only when the cheap ones pass.

## Interview questions

**Q: What is the Specification pattern?**
It encapsulates a business rule as an object with an `isSatisfiedBy(candidate)` method. Specs can be combined with `and`, `or` and `not` into new specs. The same spec can be used to filter collections, validate a single object, or generate a database query.

**Q: How is it different from Java's Predicate?**
Structurally they are similar, and a `Predicate` is fine for local filtering. A specification is a domain concept: it has a business name, often carries inspectable parameters, and may also know how to translate or describe itself. The `SqlSpec` sketch above, which can also emit a SQL `WHERE` fragment, is an example of the richer version.

**Q: Which design pattern does combining specifications resemble?**
Composite. An `AndSpec` holds two specs and is itself a spec, so you can build trees of arbitrary depth and treat the whole tree like a single rule.

**Q: How do specifications help a repository?**
Instead of adding a method for every filter combination, the repository exposes `find(Spec)` and callers combine rules. This keeps the repository interface small and moves query intent into named, reusable objects.

**Q: What is the performance risk?**
If specs can only be evaluated in memory, the repository must load all candidates first. For large data sets, specs need a translation to the database query language so filtering happens where the data lives.

**Q: How would you test specifications?**
Each leaf is a pure function, so test it with a few candidates at and around the boundary (capacity 2, 3, 4). Test the combinators once generically. Composed business rules then need only a couple of checks.

**Q: How does the pattern relate to the Open-Closed Principle?**
Adding a new filter means adding a new leaf spec, not editing the catalog or existing rules. The search code is closed for modification and open for extension through new spec classes, which is the [Open-Closed Principle](#open-closed-principle-ocp) in action.

**Q: Follow-up: support staff ask "why did driver D2 not get this ride?" How do you answer from your design?**
Make specs self-describing: each leaf has a `describe()` and the `and` composite reports the first child that fails. The matcher can then log "D2 fails rating>=4.5" without any extra bookkeeping. Opaque lambdas cannot do this, which is a strong argument for named spec objects.

**Q: Follow-up: one leaf spec calls a pricing service over the network. What changes?**
It is no longer pure or cheap, so place it last in `and` chains to benefit from short-circuiting, and consider caching its result per request. Better still, fetch the price once before evaluating and pass it in as data, so the spec stays a pure function you can test and translate.

## Practice

In a cab booking system, a ride request for a SEDAN should go only to drivers who drive a sedan, are not on a trip, have a rating of at least 4.5, and are within 3 km. Operations staff also want each rejected driver logged with the first rule they failed, and the full matching rule printed in human-readable form. Implement driver matching with specifications so that adding a new rule (say, "accepts cash") does not touch the matching loop.

**Hint:** Give the spec interface a `describe()` method and a default `whyNot(driver)` that the `and` combinator overrides to report the first failing child.

<details>
<summary>Show solution</summary>

Each leaf is created by a small factory that pairs a description with a predicate, so rules are named and printable. The `and` combinator keeps references to both children, which is what lets it describe itself and pinpoint the failing leaf. The matching loop only knows `DriverSpec`.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<Driver> drivers = Arrays.asList(
                new Driver("D1", "SEDAN", 4.8, false, 1.2),
                new Driver("D2", "SEDAN", 4.2, false, 0.8),
                new Driver("D3", "SUV", 4.9, false, 2.0),
                new Driver("D4", "SEDAN", 4.7, true, 0.5),
                new Driver("D5", "SEDAN", 4.6, false, 4.5));

        DriverSpec match = DriverSpec.vehicle("SEDAN")
                .and(DriverSpec.notOnTrip())
                .and(DriverSpec.minRating(4.5))
                .and(DriverSpec.within(3.0));

        System.out.println("Rule: " + match.describe());
        for (Driver d : drivers) {
            Optional<String> why = match.whyNot(d);
            System.out.println(d.id() + " -> " + why.map(r -> "fails " + r).orElse("MATCH"));
        }
    }
}

final class Driver {
    private final String id, vehicle;
    private final double rating, kmAway;
    private final boolean onTrip;
    Driver(String id, String vehicle, double rating, boolean onTrip, double kmAway) {
        this.id = id; this.vehicle = vehicle; this.rating = rating; this.onTrip = onTrip; this.kmAway = kmAway;
    }
    String id() { return id; }
    String vehicle() { return vehicle; }
    double rating() { return rating; }
    boolean onTrip() { return onTrip; }
    double kmAway() { return kmAway; }
}

// A spec that can also explain itself: useful for logs, support tools and tests.
interface DriverSpec {
    boolean isSatisfiedBy(Driver d);
    String describe();

    default Optional<String> whyNot(Driver d) {
        return isSatisfiedBy(d) ? Optional.empty() : Optional.of(describe());
    }

    default DriverSpec and(DriverSpec other) {
        DriverSpec self = this;
        return new DriverSpec() {
            public boolean isSatisfiedBy(Driver d) { return self.isSatisfiedBy(d) && other.isSatisfiedBy(d); }
            public String describe() { return self.describe() + " AND " + other.describe(); }
            public Optional<String> whyNot(Driver d) {
                Optional<String> first = self.whyNot(d);          // report the first failing child
                return first.isPresent() ? first : other.whyNot(d);
            }
        };
    }

    static DriverSpec of(String description, java.util.function.Predicate<Driver> test) {
        return new DriverSpec() {
            public boolean isSatisfiedBy(Driver d) { return test.test(d); }
            public String describe() { return description; }
        };
    }
    static DriverSpec vehicle(String type) { return of("vehicle=" + type, d -> d.vehicle().equals(type)); }
    static DriverSpec notOnTrip()          { return of("not on trip", d -> !d.onTrip()); }
    static DriverSpec minRating(double r)  { return of("rating>=" + r, d -> d.rating() >= r); }
    static DriverSpec within(double km)    { return of("within " + km + "km", d -> d.kmAway() <= km); }
}
```

```output
Rule: vehicle=SEDAN AND not on trip AND rating>=4.5 AND within 3.0km
D1 -> MATCH
D2 -> fails rating>=4.5
D3 -> fails vehicle=SEDAN
D4 -> fails not on trip
D5 -> fails within 3.0km
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Core method | `isSatisfiedBy(candidate)` returning boolean |
| Composition | `and`, `or`, `not` return new specs (Composite) |
| Three uses | Select, validate, build queries |
| Spec vs Predicate | Spec is named and inspectable; a lambda is opaque |
| JDK relatives | `Predicate`, `java.util.logging.Filter`, `FileFilter` |
| Benefit | One home per rule; no `findByXAndYAndZ` explosion |
| Risk | In-memory filtering over large data |
| Rule | Specs must be pure; cheap checks first in `and` |

## Quiz

```quiz
[
  {"q": "What does available.and(new CapacityAtLeast(3)) return?", "options": ["A boolean", "A list of rooms", "A new specification", "A SQL string"], "answer": 2, "why": "Combinators produce new specs that can be combined further or evaluated later."},
  {"q": "Which situation most justifies the Specification pattern?", "options": ["A single fixed filter used once", "Many optional search filters whose rules are also reused in validation", "Sorting a list alphabetically", "Reading a configuration file"], "answer": 1, "why": "Specs shine when rules are combined in many ways and reused across features."},
  {"q": "Why is findAll().stream().filter(spec) risky in production?", "options": ["It loads every record into memory before filtering", "Streams cannot use lambdas", "Specs cannot be used with streams", "It changes the order of results"], "answer": 0, "why": "In-memory filtering on large tables wastes memory and time compared with filtering in the database."},
  {"q": "You need to log which rule rejected each driver. Why does a named spec object like new MinRating(4.5) help more than the lambda d -> d.rating() >= 4.5?", "options": ["Named classes run faster than lambdas", "Lambdas cannot be combined with and", "Named classes are thread-safe and lambdas are not", "The named object keeps its parameter and name inspectable, while a lambda is opaque"], "answer": 3, "why": "A named, parameterised spec can describe or translate itself; a lambda exposes nothing beyond its result."},
  {"q": "In cheap.and(expensive), where expensive calls a remote service, what is the benefit of the order shown?", "options": ["None; and evaluates both sides anyway", "The expensive check runs only when the cheap one passes, thanks to short-circuiting", "It makes the result cacheable", "It turns the spec into SQL"], "answer": 1, "why": "With && semantics the right-hand spec is skipped when the left is false, saving remote calls."}
]
```
