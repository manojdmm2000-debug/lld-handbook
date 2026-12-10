---
title: Objects
importance: High
minutes: 15
summary: What an object is at runtime: identity, state and behaviour, how references and aliasing work in Java, and when two objects count as equal.
---

> **In one line:** An object is a runtime instance of a class with its own identity, its own state, and the behaviour its class defines, reached in Java only through references.

> **Analogy:** An object is like a house, and a variable is a sticky note with the house's address written on it. Copying the note gives you a second note, not a second house, so anyone who repaints the house through either address changes the one house both notes point to. The analogy breaks down slightly because Java never lets you do arithmetic on the "address"; you can only follow it.

In a ride booking app, a rider saves "Home" as a pickup point and then books two rides from it: one tonight, one tomorrow morning. Tonight's driver can't find the building, so support edits tonight's pickup to the side gate. The next morning, tomorrow's driver also goes to the side gate, because both rides were pointing at the very same `Location` object in memory. Nobody wrote a bug in the edit screen; the bug was in not understanding what an object is and what a variable actually holds.

## The idea

Every object has three properties, and interviewers like candidates who can name them:

| Property | Question it answers | Ride example |
|---|---|---|
| Identity | Which one is it? | This specific `Ride` instance, distinct from every other |
| State | What does it currently hold? | pickup, drop, status = `REQUESTED` |
| Behaviour | What can it do? | `assignDriver()`, `cancel()` |

**Identity** is independent of state. Two rides with identical pickup, drop and fare are still two rides. In Java, `==` on objects compares identity: are these two references pointing at the same object?

**State** is the current values of the fields. It can change over the object's life unless the object is [immutable](#immutability).

**Behaviour** comes from the class and is shared by every instance, but each call operates on that instance's own state through the hidden `this` reference. Methods are not copied per object; only instance fields are.

### Variables hold references, not objects

In Java, a variable of a class type never contains the object itself. It holds a reference that points to an object on the heap. Assigning `b = a` copies the reference, not the object, so both variables now name the same object. This is called **aliasing**. Passing an object to a method also copies the reference: Java is always pass-by-value, but the value being passed is the reference. The method can therefore mutate the caller's object but cannot make the caller's variable point somewhere else.

> **Watch out:** "Java passes objects by reference" is a common wrong answer. Java passes *references by value*. The test: if a method does `param = new Location(...)`, the caller's variable is unaffected. If it does `param.label = "x"`, the caller sees the change.

### Equality: `==` versus `equals`

- `==` asks "same object?" (identity).
- `equals` asks "equivalent object?" and means whatever the class defines. The default inherited from `Object` is identity, so you must override it, together with `hashCode`, when value-based equality matters, for example for a `Location` used as a `HashMap` key.

The `equals` contract requires it to be reflexive, symmetric, transitive, consistent, and to return false for `null`. The `hashCode` contract adds one rule: equal objects must have equal hash codes. Unequal objects may collide; that only costs performance. `java.util.Objects.equals(a, b)` and `Objects.hash(...)` are the null-safe helpers for writing these by hand, and IDEs can generate both from the fields you pick.

This split is the root of the [Value Objects vs Entities](#value-objects-vs-entities) distinction: value objects are compared by state, entities by identity, usually through a stable ID.

### The boxed-integer trap

Autoboxing goes through `Integer.valueOf`, which is guaranteed to return cached objects for values from -128 to 127. So `Integer a = 100, b = 100; a == b` is `true`, but with `1000` it is usually `false`, because two separate `Integer` objects were created. The code "works" in tests with small IDs and fails in production with large ones. String literals have a similar effect: identical literals are interned to one object, while strings built at runtime are not. Always compare boxed numbers and strings with `equals`.

> **Interview tip:** If an interviewer shows you `Integer x = 127, y = 127; x == y` and then the same with 128, explain the cache and then say the real lesson: never use `==` on objects unless you genuinely mean identity.

### Copies: shallow versus deep

Because assignment only aliases, getting an independent object needs an explicit copy. A **shallow copy** creates a new outer object but shares its inner objects (a new `Ride` pointing at the same mutable `Location`). A **deep copy** recursively copies the inner objects too. Shallow copies of objects containing mutable parts quietly reintroduce aliasing. The cleanest fix is to make inner parts immutable, at which point a shallow copy is enough because nothing shared can change.

### How objects come into being

Most objects are created with `new`, which allocates memory, sets fields to defaults, and runs the constructor chain. Others come from static factory methods (`Integer.valueOf`, `LocalDate.of`), which may return cached or shared instances, from `clone()`, from deserialization, or from reflection, as serialization libraries and dependency-injection containers do. That is why identity cannot be assumed from "I called a method that returned an object"; only `new` guarantees a fresh one. The full journey is covered in [Object Lifecycle](#object-lifecycle).

> **Key insight:** The design question behind every object is "does identity matter here?" If yes, give it an ID and keep identity equality. If no, make it an immutable value and let equality follow its data. Most aliasing bugs come from a value that was accidentally modelled as a mutable identity object.

## How it works in code

### Before: shared mutable object

```java
class Location {
    double lat, lng;
    String label;
    Location(double lat, double lng, String label) { this.lat = lat; this.lng = lng; this.label = label; }
    public String toString() { return label + "(" + lat + "," + lng + ")"; }
}

class Ride {
    final String id;
    Location pickup;
    Ride(String id, Location pickup) { this.id = id; this.pickup = pickup; }
}

public class Main {
    public static void main(String[] args) {
        Location home = new Location(12.97, 77.59, "Home");
        Ride tonight = new Ride("R1", home);
        Ride tomorrow = new Ride("R2", home);

        // support fixes tonight's pickup in place
        tonight.pickup.label = "Side gate";
        tonight.pickup.lat = 12.98;

        System.out.println("R1 pickup: " + tonight.pickup);
        System.out.println("R2 pickup: " + tomorrow.pickup);
        System.out.println("Same object? " + (tonight.pickup == tomorrow.pickup));
    }
}
```

```output
R1 pickup: Side gate(12.98,77.59)
R2 pickup: Side gate(12.98,77.59)
Same object? true
```

Both rides alias one mutable `Location`, so editing one silently edits the other.

### After: immutable value, explicit identity

```java
import java.util.*;

final class Location {
    private final double lat, lng;
    private final String label;

    Location(double lat, double lng, String label) { this.lat = lat; this.lng = lng; this.label = label; }

    Location withAdjustment(double newLat, String newLabel) {
        return new Location(newLat, lng, newLabel);
    }
    String label() { return label; }

    @Override public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof Location)) return false;
        Location l = (Location) o;
        return Double.compare(lat, l.lat) == 0 && Double.compare(lng, l.lng) == 0 && Objects.equals(label, l.label);
    }
    @Override public int hashCode() { return Objects.hash(lat, lng, label); }
    @Override public String toString() { return "Location[lat=" + lat + ", lng=" + lng + ", label=" + label + "]"; }
}

class Ride {
    private final String id;
    private Location pickup;
    Ride(String id, Location pickup) { this.id = id; this.pickup = pickup; }
    void changePickup(Location p) { this.pickup = p; }
    Location pickup() { return pickup; }
    String id() { return id; }
}

public class Main {
    public static void main(String[] args) {
        Location home = new Location(12.97, 77.59, "Home");
        Ride tonight = new Ride("R1", home);
        Ride tomorrow = new Ride("R2", home);

        tonight.changePickup(home.withAdjustment(12.98, "Side gate"));

        System.out.println("R1 pickup: " + tonight.pickup());
        System.out.println("R2 pickup: " + tomorrow.pickup());

        Location typedAgain = new Location(12.97, 77.59, "Home");
        System.out.println("home == typedAgain: " + (home == typedAgain));
        System.out.println("home.equals(typedAgain): " + home.equals(typedAgain));

        Map<Location, Integer> ridesFrom = new HashMap<>();
        ridesFrom.merge(home, 1, Integer::sum);
        ridesFrom.merge(typedAgain, 1, Integer::sum);
        System.out.println("Rides from Home: " + ridesFrom.get(home));

        Ride copyOfR1Ref = tonight;
        System.out.println("Alias sees same ride: " + (copyOfR1Ref.id() + " " + copyOfR1Ref.pickup().label()));
    }
}
```

```output
R1 pickup: Location[lat=12.98, lng=77.59, label=Side gate]
R2 pickup: Location[lat=12.97, lng=77.59, label=Home]
home == typedAgain: false
home.equals(typedAgain): true
Rides from Home: 2
Alias sees same ride: R1 Side gate
```

Now a `Location` can't be edited in place; changing a pickup means pointing the ride at a new value. Because `Location` is a `final` class with `final` fields that overrides `equals` and `hashCode` to compare those fields, two separately created "Home" locations count as the same map key. `Ride` keeps identity semantics: two rides are different even with the same pickup, and the alias `copyOfR1Ref` sees R1's change because it is the same ride.

## Diagram

```mermaid
flowchart LR
    v1["variable tonight"] --> R1["Ride R1"]
    v2["variable tomorrow"] --> R2["Ride R2"]
    v3["variable copyOfR1Ref"] --> R1
    R1 --> L2["Location Side gate"]
    R2 --> L1["Location Home"]
    v4["variable home"] --> L1
    v5["variable typedAgain"] --> L3["Location Home copy"]
    L1 -.->|equal values, different objects| L3
```

Variables on the left are references and boxes on the right are heap objects: two references to `Ride R1` are aliases of one object, while `home` and `typedAgain` point at two distinct but equal `Location` values.

## When to use it and when not to

This is less "use or don't use" and more "which kind of object":

| Model as an identity object when | Model as a value object when |
|---|---|
| It has a lifecycle (a ride is requested, assigned, completed) | It is fully described by its values (a coordinate, a fare amount) |
| Two instances with the same data are still different things | Two instances with the same data are interchangeable |
| Other objects refer to it by ID | It is safe to copy and share freely |
| Changes must be tracked and audited | Changes are expressed by creating a new value |

Trade-off: immutable value objects mean a new allocation per change, which is almost always cheap on the JVM because short-lived objects are collected efficiently. In very hot loops over millions of items, a mutable, reused object can still be justified, but keep it private to one class so aliasing cannot leak out.

## Real-world usage

- **`java.lang.Integer.valueOf`** caches instances for -128 to 127, which is why `==` on small boxed values appears to work and on larger values does not.
- **`java.util.IdentityHashMap`** deliberately uses `==` and `System.identityHashCode` instead of `equals` and `hashCode`; it is used for tasks such as tracking already-visited objects during graph copying or serialization.
- **`java.util.Objects`** (since Java 7) provides `equals`, `hash` and `requireNonNull`, the standard building blocks for hand-written `equals`/`hashCode`.
- **`java.time.LocalDate`** is a value class: `equals` compares year, month and day, and every "change" such as `plusDays(1)` returns a new object, so dates are safe to share and to use as map keys.
- **Hibernate** guarantees that within one session, loading the same database row twice returns the same Java object, so `==` works for entities inside a session but not across sessions; this is why entity `equals` is usually based on a stable business key or ID.

## In an LLD interview

Object identity and aliasing show up quietly in many problems:

- **Splitwise:** an `Expense` is an identity object (it can be edited and deleted), while the `Money` amount and each user's `Share` are values. If shares are mutable and shared between expenses, editing one expense corrupts another.
- **BookMyShow:** `Seat` objects in a `Show` are identity objects with state (free, held, booked). A `SeatId` (row plus number) used as a map key must have correct `equals`/`hashCode`, or lookups silently miss.
- **LRU cache:** the cache key's `equals` and `hashCode` decide whether a `get` finds the entry; a mutable key changed after insertion becomes unreachable and leaks memory.

**What to say:** "For each type I decide whether identity matters. Entities like Booking or Ride have an ID and identity-based equality; values like Money, Location or SeatId are immutable value classes with value equality, so they are safe to share and to use as map keys. Getters never hand out internal mutable objects, so there is no aliasing between aggregates."

**Red flags interviewers notice:**

- Comparing IDs, strings or boxed numbers with `==`.
- Mutable objects used as `HashMap` keys.
- A getter that returns the internal `List` so callers can modify it.
- Overriding `equals` without `hashCode`, or basing an entity's equality on mutable fields.

## Common mistakes

- **Thinking assignment copies an object.** `Location b = a;` creates an alias. Fix: use a copy constructor, a `with...` method, or an immutable type when you need independence.
- **Comparing objects with `==`.** It checks identity and often returns false for equal data. Fix: use `equals`, or `Objects.equals` when either side may be null.
- **Overriding `equals` without `hashCode`.** `HashMap` and `HashSet` use `hashCode` first, so equal objects with different hash codes end up as duplicate keys. Fix: always override both together, from the same fields.
- **Mutating an object used as a map key.** If a key's fields change after insertion, its hash code changes and the map can no longer find it. Fix: make keys immutable.
- **Returning internal mutable objects from getters.** Returning the live `List` of passengers lets callers modify the ride behind its back. Fix: return `Collections.unmodifiableList(new ArrayList<>(...))` or an unmodifiable view.
- **Shallow copies of mutable graphs.** Copying a `Ride` but sharing its mutable `Location` brings back aliasing. Fix: deep-copy mutable parts or make them immutable.

## Interview questions

**Q: What are the three characteristics of an object?**
Identity, state and behaviour. Identity distinguishes it from every other object even with the same data, state is the current values of its fields, and behaviour is the set of methods its class provides. A good design decides which of these matters for equality.

**Q: Is Java pass-by-value or pass-by-reference?**
Always pass-by-value. For object types the value copied is the reference, so a method can call mutators on the caller's object, but assigning a new object to the parameter does not change the caller's variable.

**Q: What is the contract between `equals` and `hashCode`?**
If two objects are equal by `equals`, they must return the same `hashCode`. The reverse need not hold; collisions are allowed but slow lookups. Breaking this contract makes hash-based collections lose or duplicate entries.

**Q: What is aliasing and why is it dangerous?**
Aliasing is having two or more references to the same object. With mutable objects, a change made through one reference is visible through all the others, which causes action-at-a-distance bugs like the shared pickup location. Immutability or defensive copies remove the danger.

**Q: Where do objects live in memory in Java?**
Objects are allocated on the heap and reclaimed by the garbage collector once no live references reach them. Local variables holding references live in the thread's stack frames. The JIT may remove some short-lived allocations through escape analysis, but the programming model is still heap allocation.

**Q: When should two objects be equal by value instead of identity?**
When the type is defined entirely by its attributes, such as a money amount, a date range or a coordinate. Entities like a ride, user or order should keep identity-based equality, usually via a stable ID.

**Q: What is the difference between a shallow and a deep copy?**
A shallow copy duplicates the outer object but shares the objects its fields point to. A deep copy duplicates those inner objects as well. If the inner objects are immutable, a shallow copy is safe and much cheaper.

**Q: Follow-up: why does `Integer a = 127, b = 127; a == b` print true, but the same with 128 usually prints false?**
Autoboxing calls `Integer.valueOf`, which must return cached instances for -128 to 127, so both variables reference one object. Outside that range new objects are typically created, and `==` compares identity. The fix is to compare with `equals` or unbox to `int`.

**Q: Follow-up: an entity's `equals` uses its `email` field, and the user changes their email while stored in a `HashSet`. What happens?**
The object's hash code changes, so the set looks in the wrong bucket and `contains` returns false even though the object is still inside. It may also be impossible to remove. Base entity equality on an immutable ID instead of mutable attributes.

## Practice

A hotel booking system stores bookings per room keyed by a `StayDates` value (check-in day and check-out day, as integers). Write `StayDates` as an immutable `final` class with correct `equals` and `hashCode`, validating that check-out is after check-in. Show that two separately created equal `StayDates` collapse to one entry in a `HashSet`, and add an `overlaps` method that a booking service could use to reject double bookings.

**Hint:** Use `Objects.hash` for `hashCode`, and make both fields `final` so the hash can never change.

<details>
<summary>Show solution</summary>

`StayDates` is a value object: equality depends only on its two days, so equal instances are interchangeable and safe as set members or map keys. Making the fields `final` guarantees the hash code never changes after insertion. Overlap is half-open, so a stay ending on day 5 does not clash with one starting on day 5.

```java
import java.util.*;

final class StayDates {
    private final int checkIn;
    private final int checkOut;

    StayDates(int checkIn, int checkOut) {
        if (checkOut <= checkIn) throw new IllegalArgumentException("check-out must be after check-in");
        this.checkIn = checkIn;
        this.checkOut = checkOut;
    }

    boolean overlaps(StayDates other) {
        return checkIn < other.checkOut && other.checkIn < checkOut;
    }

    @Override public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof StayDates)) return false;
        StayDates s = (StayDates) o;
        return checkIn == s.checkIn && checkOut == s.checkOut;
    }

    @Override public int hashCode() { return Objects.hash(checkIn, checkOut); }

    @Override public String toString() { return "day " + checkIn + "-" + checkOut; }
}

public class Main {
    public static void main(String[] args) {
        StayDates a = new StayDates(3, 5);
        StayDates b = new StayDates(3, 5);
        System.out.println("a == b: " + (a == b));
        System.out.println("a.equals(b): " + a.equals(b));

        Set<StayDates> requested = new HashSet<>(Collections.singletonList(a));
        requested.add(b);
        System.out.println("Distinct stays: " + requested.size());

        StayDates next = new StayDates(5, 7);
        StayDates clash = new StayDates(4, 6);
        System.out.println(a + " overlaps " + next + "? " + a.overlaps(next));
        System.out.println(a + " overlaps " + clash + "? " + a.overlaps(clash));

        try {
            new StayDates(8, 8);
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }
}
```

```output
a == b: false
a.equals(b): true
Distinct stays: 1
day 3-5 overlaps day 5-7? false
day 3-5 overlaps day 4-6? true
Rejected: check-out must be after check-in
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Object | Identity plus state plus behaviour |
| Variable | Holds a reference, not the object |
| Assignment | Copies the reference, creating an alias |
| `==` | Same object (identity) |
| `equals` | Same meaning, as defined by the class |
| Hashing | Override `equals` and `hashCode` together; keys must be immutable |
| Boxed values | `Integer` cache covers -128 to 127; never compare with `==` |
| Safety | Prefer immutable values to avoid aliasing bugs |

## Quiz

```quiz
[
  {"q": "After `Location b = a;` and then `b.label = \"Gate\";`, what is `a.label`?", "options": ["Unchanged", "\"Gate\"", "null", "It does not compile"], "answer": 1, "why": "Assignment copies the reference, so a and b point to the same object."},
  {"q": "Point is an immutable class whose equals compares x and y. `new Point(1,2)` and `new Point(1,2)` are compared. Which is true?", "options": ["== is true and equals is true", "== is true and equals is false", "== is false and equals is true", "Both are false"], "answer": 2, "why": "They are different objects, but the overridden equals compares values."},
  {"q": "A class overrides equals but not hashCode. What breaks first?", "options": ["Sorting with Comparator", "String concatenation", "Serialization", "HashMap and HashSet lookups"], "answer": 3, "why": "Hash-based collections check hashCode before equals, so equal objects land in different buckets."},
  {"q": "A method receives a Ride and executes `ride = new Ride(\"R9\", loc);`. What does the caller see?", "options": ["Its variable still points at the original ride", "Its variable now points at R9", "A compile error", "The original ride's fields are overwritten with R9's"], "answer": 0, "why": "Java passes the reference by value, so reassigning the parameter does not affect the caller's variable."},
  {"q": "Which key type is the safest choice for a HashMap of bookings?", "options": ["A mutable Booking entity whose equals uses its status", "A StringBuilder holding the seat code", "An immutable SeatId value class", "An int[] array of row and seat"], "answer": 2, "why": "An immutable value class has stable value-based equals and hashCode; arrays use identity and mutable keys can change their hash."}
]
```
