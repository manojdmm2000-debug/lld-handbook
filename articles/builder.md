---
title: Builder
importance: High
minutes: 16
summary: Use Builder to construct objects with many optional fields readably, validate them once, and keep the result immutable.
---

> **In one line:** Builder separates the step-by-step setup of a complex object from the object itself, so you set only the fields you need by name and get a validated, usually immutable, result.

> **Analogy:** Ordering at a sandwich counter: you say the bread first, then add fillings and sauces one at a time, and the sandwich is only wrapped and handed over when you say "that's it". The person behind the counter refuses impossible combinations at the end ("we can't toast a salad wrap"). The analogy breaks slightly: a real counter shows you the half-made sandwich, while a good Builder never lets anyone hold the half-built object.

A ride booking app's `RideRequest` has a pickup, a drop, a vehicle type, a seat count, a promo code, a note for the driver, and flags for scheduled rides, wheelchair access and quiet rides. The class grew a chain of constructors, the longest taking nine arguments including three booleans in a row. A developer meant to request a quiet ride, swapped two booleans, and the app quietly dispatched a wheelchair-accessible van instead. Nothing failed to compile. Builder replaces positional arguments with named steps and puts all validation in one place.

## The idea

Instead of one constructor with every parameter, the class gets a companion **builder** object. You call one method per field you care about, each returning the builder so calls can be chained, and finish with `build()`. `build()` checks the rules that involve several fields at once and then creates the real object.

This is the Java-idiomatic Builder, popularised by Joshua Bloch's *Effective Java*. The original GoF Builder adds a **director** that runs a fixed sequence of build steps against different builders to produce different representations; that form is rarer in day-to-day code but still worth knowing.

### The problem shape that signals it

- A constructor has more than four or five parameters, especially several of the same type.
- Many parameters are optional and have sensible defaults.
- You see **telescoping constructors** (constructors that call each other with more and more arguments) or many `null` arguments at call sites.
- The object should be immutable, but setting it up takes several steps.
- Some combinations of fields are invalid and you want one place to reject them.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Product | The object being built; often immutable | `RideRequest` |
| Builder | Collects values, applies defaults, validates in `build()` | `RideRequest.Builder` |
| Client | Calls builder steps and `build()` | `Main` |
| Director (GoF form, optional) | Runs a known recipe of steps on any builder | not used here |

### Alternatives compared

| Approach | Readable call site | Immutable result | Validates combinations | Boilerplate |
|---|---|---|---|---|
| Telescoping constructors | No | Yes | Partly | Medium |
| JavaBeans (no-arg + setters) | Yes | No | No, object is usable half-built | Low |
| Builder | Yes | Yes | Yes, in `build()` | Higher |
| Immutable class with one constructor (few fields) | Yes if few params | Yes | In the constructor | Lowest |

> **Interview tip:** Say which Builder you mean. "I'll use a Bloch-style builder: required fields in the entry point, optional ones chained, validation in `build()`" is precise. Interviewers who know the GoF version may ask about the director next, so have the one-sentence explanation ready.

### Variants

- **Bloch builder (static nested class).** The form in this article; the default in Java codebases.
- **GoF builder with a director.** A `Builder` interface with several implementations, and a director that calls the steps in a fixed order. Same steps, different representations (an SMS text and an HTML email from one booking).
- **Step builder.** Each step returns a different interface (`PickupStep` then `DropStep` then `OptionalSteps`), so the compiler forces required fields in order. Strongest safety, most types.
- **Copy builder (`toBuilder()`).** Starts a builder pre-filled from an existing immutable object, so you can derive a modified copy; it is one extra method on the product that copies every field into a new builder.
- **Generated builders.** IDEs can generate a Bloch builder from a class's fields, and annotation-processing tools can generate one at compile time; either way the result is the same plain Java shown here.

### Builder vs look-alikes

- **Fluent setters on a mutable object** (`order.setX().setY()` returning `this`) look like a builder but there is no `build()` boundary: the object is live and unvalidated the whole time.
- **[Factory Method](#factory-method) / [Abstract Factory](#abstract-factory)** decide *which type* to create in one call; Builder decides *how one object is assembled* over many calls.
- **[Prototype](#prototype)** starts from an existing object and copies it; a copy builder is the immutable-friendly cousin of that idea.

> **Key insight:** The `build()` call is a boundary. Before it, you have a mutable scratch pad that may be invalid; after it, you have a validated, immutable object. Every design decision in a builder (private product constructor, validation location, no product setters) exists to keep that boundary sharp.

## How it works in code

### Before: telescoping constructors

```java
// Before: a telescoping constructor. Which boolean is which?
class RideRequest {
    final String pickup, drop, vehicle, promoCode, note;
    final int seats;
    final boolean scheduled, wheelchair, quietRide;

    RideRequest(String pickup, String drop) {
        this(pickup, drop, "MINI", 1);
    }
    RideRequest(String pickup, String drop, String vehicle, int seats) {
        this(pickup, drop, vehicle, seats, null, null, false, false, false);
    }
    RideRequest(String pickup, String drop, String vehicle, int seats, String promoCode,
                String note, boolean scheduled, boolean wheelchair, boolean quietRide) {
        this.pickup = pickup; this.drop = drop; this.vehicle = vehicle; this.seats = seats;
        this.promoCode = promoCode; this.note = note;
        this.scheduled = scheduled; this.wheelchair = wheelchair; this.quietRide = quietRide;
    }

    @Override public String toString() {
        return pickup + " -> " + drop + " [" + vehicle + ", seats=" + seats + ", promo=" + promoCode
            + ", note=" + note + ", scheduled=" + scheduled + ", wheelchair=" + wheelchair
            + ", quiet=" + quietRide + "]";
    }
}

public class Main {
    public static void main(String[] args) {
        // Caller meant: quiet ride, no wheelchair. Swapped two booleans; it compiles fine.
        RideRequest r = new RideRequest("Airport", "MG Road", "SEDAN", 2,
                                        null, "Gate 4", false, true, false);
        System.out.println(r);

        // Nothing stops an invalid combination either.
        RideRequest bad = new RideRequest("Home", "Home", "BIKE", 3);
        System.out.println(bad);
    }
}
```

```output
Airport -> MG Road [SEDAN, seats=2, promo=null, note=Gate 4, scheduled=false, wheelchair=true, quiet=false]
Home -> Home [BIKE, seats=3, promo=null, note=null, scheduled=false, wheelchair=false, quiet=false]
```

The first call reads as a list of unlabeled values. The second shows that invalid requests (same pickup and drop, three seats on a bike) are accepted because each constructor can only check what it sees, and nobody wrote cross-field checks.

### After: a builder with required fields up front

```java
import java.util.*;

final class RideRequest {
    private final String pickup, drop, vehicle, promoCode, note;
    private final int seats;
    private final boolean wheelchair, quietRide;

    private RideRequest(Builder b) {           // only the builder can construct it
        pickup = b.pickup; drop = b.drop; vehicle = b.vehicle; seats = b.seats;
        promoCode = b.promoCode; note = b.note; wheelchair = b.wheelchair; quietRide = b.quietRide;
    }

    static Builder from(String pickup, String drop) { return new Builder(pickup, drop); }

    @Override public String toString() {
        return pickup + " -> " + drop + " [" + vehicle + ", seats=" + seats
            + (promoCode != null ? ", promo=" + promoCode : "") + (note != null ? ", note=" + note : "")
            + (wheelchair ? ", wheelchair" : "") + (quietRide ? ", quiet" : "") + "]";
    }

    static final class Builder {
        private final String pickup, drop;    // required: taken up front
        private String vehicle = "MINI", promoCode, note;   // optional: sensible defaults
        private int seats = 1;
        private boolean wheelchair, quietRide;

        private Builder(String pickup, String drop) {
            this.pickup = Objects.requireNonNull(pickup);
            this.drop = Objects.requireNonNull(drop);
        }
        Builder vehicle(String v)  { this.vehicle = v; return this; }
        Builder seats(int n)       { this.seats = n; return this; }
        Builder promo(String code) { this.promoCode = code; return this; }
        Builder note(String n)     { this.note = n; return this; }
        Builder wheelchair()       { this.wheelchair = true; return this; }
        Builder quietRide()        { this.quietRide = true; return this; }

        RideRequest build() {                  // cross-field rules live in one place
            List<String> errors = new ArrayList<>();
            if (pickup.equals(drop)) errors.add("pickup and drop are the same");
            if (vehicle.equals("BIKE") && seats > 1) errors.add("bike takes 1 seat");
            if (wheelchair && !vehicle.equals("XL")) errors.add("wheelchair needs XL");
            if (!errors.isEmpty()) throw new IllegalStateException(String.join("; ", errors));
            return new RideRequest(this);
        }
    }
}

public class Main {
    public static void main(String[] args) {
        RideRequest r = RideRequest.from("Airport", "MG Road")
            .vehicle("SEDAN").seats(2).note("Gate 4").quietRide()
            .build();
        System.out.println(r);

        System.out.println(RideRequest.from("Office", "Station").build());

        try {
            RideRequest.from("Home", "Home").vehicle("BIKE").seats(3).build();
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }
}
```

```output
Airport -> MG Road [SEDAN, seats=2, note=Gate 4, quiet]
Office -> Station [MINI, seats=1]
Rejected: pickup and drop are the same; bike takes 1 seat
```

Design choices worth calling out in an interview:

- **Required fields go into the builder's entry point** (`RideRequest.from(pickup, drop)`), so you cannot forget them. Optional fields get chained methods and defaults.
- **The product constructor is private** and takes the builder, so the only way to get a `RideRequest` is through `build()`.
- **Boolean flags become verbs** (`quietRide()`, `wheelchair()`). The call site says what it means, so the swapped-boolean bug cannot happen.
- **`build()` validates combinations** and reports every problem at once. This follows the [Fail Fast Principle](#fail-fast-principle): an invalid request never exists as an object.
- **The product is immutable**: all fields are `final` and there are no setters. That makes it safe to share between threads; see [Immutability](#immutability).

> **Watch out:** A builder object itself is mutable and not thread-safe. Build on one thread, then share the product. Reusing one builder to make two products can also leak values set for the first into the second.

## Diagram

```mermaid
classDiagram
    class RideRequest {
        -String pickup
        -String drop
        -String vehicle
        -int seats
        -RideRequest(builder)
        ~from(pickup, drop) Builder$
    }
    class Builder {
        -String pickup
        -String drop
        -String vehicle
        -int seats
        ~vehicle(v) Builder
        ~seats(n) Builder
        ~quietRide() Builder
        ~build() RideRequest
    }
    class Main
    RideRequest -- Builder : nested class
    Main ..> Builder : configures
    Builder ..> RideRequest : creates
```

The builder is a nested class that collects values through chained calls and is the only code allowed to construct the immutable product.

## When to use it and when not to

| Use it when | Skip it when |
|---|---|
| Four or more parameters, many optional | Two or three required parameters: a plain constructor on an immutable class is clearer |
| You want an immutable result but stepwise setup | The object is a mutable DTO that is fine with setters |
| Cross-field validation matters | There are no invalid combinations to guard |
| The same construction steps produce different representations (GoF form) | You would be writing a builder "just in case" |

Trade-offs: every field is declared twice (product and builder), so adding a field means touching both. IDE or annotation-processor generation reduces the typing but not the conceptual size. A builder also allocates one extra object per build, which only matters in very hot loops.

## Real-world usage

- **`java.util.Calendar.Builder`** (added in Java 8): `new Calendar.Builder().setDate(2024, Calendar.MARCH, 15).setTimeOfDay(9, 30, 0).build()` collects fields in any order and creates the `Calendar` only when `build()` is called (with `setLenient(false)`, `build()` rejects invalid field values).
- **`java.lang.ProcessBuilder`**: `new ProcessBuilder("git", "status").directory(dir).redirectErrorStream(true).start()` configures a process step by step and then launches it.
- **`java.util.Locale.Builder`** and **`java.util.stream.Stream.builder()`** in the JDK.
- **Guava immutable collections**: `ImmutableList.builder().add(...).build()` collects elements and then freezes them.
- **`java.lang.StringBuilder`**: appends pieces step by step into a mutable buffer and produces the immutable `String` with `toString()`, the same scratch-pad-then-freeze idea in its simplest form.

## In an LLD interview

- **Cab booking / food delivery**: a `RideRequest` or `Order` with many optional fields (promo, notes, scheduling, accessibility). Builder keeps the API readable and puts cross-field checks in `build()`.
- **Pizza or burger ordering, vending-machine product configuration**: a classic "build a customised item" question; the builder validates combinations (no more than five toppings, size required).
- **BookMyShow / notification service**: the GoF director form fits rendering one `Booking` into SMS, email and PDF confirmations.

**What to say:** "`RideRequest` has two required fields and seven optional ones, and several are booleans, so I'll use a builder. Pickup and drop go into `RideRequest.from(...)`, the optional ones are named methods with defaults, and `build()` checks combinations like wheelchair needing an XL car. The product has a private constructor and final fields, so it's immutable and can't exist in an invalid state. If it only had three fields I'd just use a constructor on an immutable class."

**Red flags interviewers notice:**

- A builder whose product also has public setters.
- Required fields offered as optional chained methods with no check in `build()`.
- Using a builder for a two-field class "because it's a pattern".
- Validation spread across setters, so cross-field rules are never enforced.

## Common mistakes

- **Putting required fields in optional setters.** If `pickup` is a chained method, callers can forget it and you only learn at runtime. Take required values in the builder's constructor or entry method.
- **Validating in each setter instead of in `build()`.** Single-field checks are fine there, but rules that span fields (wheelchair needs an XL vehicle) can only be checked once all values are known.
- **Exposing setters on the product as well.** Then it is not immutable and the builder's validation can be bypassed after construction.
- **Sharing a builder between threads** or reusing one builder for several products without resetting it. Builders are mutable scratch pads.
- **Copying mutable inputs by reference.** If the builder accepts a `List`, copy it (for example `Collections.unmodifiableList(new ArrayList<>(list))`) in the product, or callers can mutate the product later.
- **Using Builder for a three-field value.** An immutable final class whose constructor validates its arguments is simpler and just as safe.

## Interview questions

**Q: What problem with constructors does Builder solve?**
Long positional parameter lists are hard to read and easy to get wrong, especially with several parameters of the same type. Telescoping constructors multiply the overloads. Builder gives named, chainable steps with defaults and one place for validation.

**Q: How is Builder different from the JavaBeans setter approach?**
With setters, the object exists and is usable before it is fully configured, and it stays mutable afterwards. With Builder, the product is only created in `build()`, after validation, and can be immutable.

**Q: What is the director in the GoF Builder?**
A director encodes a fixed sequence of build steps and runs it against any builder implementation. Different builders then produce different representations from the same steps, for example the same report rendered as HTML or as plain text.

**Q: How do you enforce required fields with a builder?**
Pass them to the builder's constructor or static entry method, such as `RideRequest.from(pickup, drop)`. Advanced variants use a chain of interfaces (a "step builder") so the compiler only offers `build()` after every required step has been called.

**Q: Is the builder thread-safe?**
Normally not, and it does not need to be. It is used by one thread to configure and build. The immutable product it returns is the thing you share.

**Q: Follow-up: the builder accepts `List<String> stops`, and the caller mutates the list after `build()`. What happens and how do you prevent it?**
If the product stores the same list reference, the "immutable" ride silently changes. Copy defensively in the product constructor with `Collections.unmodifiableList(new ArrayList<>(b.stops))`: the new `ArrayList` breaks the link to the caller's list, and the unmodifiable wrapper stops anyone mutating the copy through the getter. (Unlike some newer copy methods, this allows null elements, so reject them explicitly if they are invalid.) The same applies to any mutable input such as arrays or dates from older APIs.

**Q: Follow-up: you need a slightly different copy of an existing `RideRequest`, say with a new drop location. How?**
Add a `toBuilder()` method that returns a builder pre-filled from the existing object, change the one field, and call `build()` again. Validation runs again on the new combination, and the original stays untouched. For a small immutable class, a `withDrop(...)` method that returns a new instance with one field changed is a lighter alternative.

**Q: How does a plain immutable class with one constructor compare to a builder?**
A final class with `private final` fields, a validating constructor, getters, `equals` and `hashCode` is ideal for a few required fields, and it has the least code. Once there are many optional fields, its call sites become positional again, and a builder (nested inside the class) restores readability. Newer Java versions add records, which generate that small immutable class for you, but the trade-off against a builder is the same.

**Q: Builder vs [Abstract Factory](#abstract-factory)?**
Abstract Factory creates families of different objects, each in a single call. Builder creates one complex object in several steps. Builder is about how one object is assembled; Abstract Factory is about which family of objects you get.

## Practice

A movie-ticket app must send each booking confirmation in two formats: a compact SMS line and an HTML email. Both formats contain the same parts in the same order (title, venue and time, seats, total), and the team also wants a short "title and seats only" version for reminders. Design it so adding a PDF format later does not touch the code that decides which parts go in which order.

**Hint:** This is the GoF Builder: put the order of steps in a director and the formatting in interchangeable builders.

<details>
<summary>Show solution</summary>

`ConfirmationBuilder` declares the steps; `SmsConfirmationBuilder` and `HtmlConfirmationBuilder` produce different representations. `ConfirmationDirector` owns the recipes (`compose` and `composeShort`) and works with any builder, so a PDF builder would be one new class. The `Booking` is a small immutable class with one constructor because it has few required fields and no optional ones.

```java
import java.util.*;

final class Booking {
    private final String movie, theatre, showTime;
    private final List<String> seats;
    private final int totalRupees;
    Booking(String movie, String theatre, String showTime, List<String> seats, int totalRupees) {
        this.movie = movie; this.theatre = theatre; this.showTime = showTime;
        this.seats = Collections.unmodifiableList(new ArrayList<>(seats));
        this.totalRupees = totalRupees;
    }
    String movie() { return movie; }
    String theatre() { return theatre; }
    String showTime() { return showTime; }
    List<String> seats() { return seats; }
    int totalRupees() { return totalRupees; }
}

// Builder interface: the steps every representation supports
interface ConfirmationBuilder {
    void title(String movie);
    void venue(String theatre, String showTime);
    void seats(List<String> seats);
    void total(int rupees);
    String result();
}

class SmsConfirmationBuilder implements ConfirmationBuilder {
    private final StringBuilder out = new StringBuilder();
    public void title(String movie) { out.append(movie.toUpperCase()); }
    public void venue(String theatre, String time) { out.append(" @").append(theatre).append(' ').append(time); }
    public void seats(List<String> seats) { out.append(" Seats:").append(String.join(",", seats)); }
    public void total(int rupees) { out.append(" Rs").append(rupees); }
    public String result() { return out.toString(); }
}

class HtmlConfirmationBuilder implements ConfirmationBuilder {
    private final List<String> lines = new ArrayList<>();
    public void title(String movie) { lines.add("<h1>" + movie + "</h1>"); }
    public void venue(String theatre, String time) { lines.add("<p>" + theatre + ", " + time + "</p>"); }
    public void seats(List<String> seats) {
        lines.add("<ul>" + seats.stream().map(s -> "<li>" + s + "</li>").reduce("", String::concat) + "</ul>");
    }
    public void total(int rupees) { lines.add("<p><b>Total: Rs " + rupees + "</b></p>"); }
    public String result() { return String.join("\n", lines); }
}

// Director: owns the recipe (which steps, in what order); knows nothing about formats
class ConfirmationDirector {
    String compose(Booking b, ConfirmationBuilder builder) {
        builder.title(b.movie());
        builder.venue(b.theatre(), b.showTime());
        builder.seats(b.seats());
        builder.total(b.totalRupees());
        return builder.result();
    }

    String composeShort(Booking b, ConfirmationBuilder builder) {   // a second recipe
        builder.title(b.movie());
        builder.seats(b.seats());
        return builder.result();
    }
}

public class Main {
    public static void main(String[] args) {
        Booking booking = new Booking("Midnight Orbit", "Galaxy Screen 3", "21:30", Arrays.asList("F7", "F8"), 640);
        ConfirmationDirector director = new ConfirmationDirector();

        System.out.println(director.compose(booking, new SmsConfirmationBuilder()));
        System.out.println(director.compose(booking, new HtmlConfirmationBuilder()));
        System.out.println(director.composeShort(booking, new SmsConfirmationBuilder()));
    }
}
```

```output
MIDNIGHT ORBIT @Galaxy Screen 3 21:30 Seats:F7,F8 Rs640
<h1>Midnight Orbit</h1>
<p>Galaxy Screen 3, 21:30</p>
<ul><li>F7</li><li>F8</li></ul>
<p><b>Total: Rs 640</b></p>
MIDNIGHT ORBIT Seats:F7,F8
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Build a complex object step by step; separate setup from the product |
| Signal | Many optional params, telescoping constructors, boolean soup |
| Required fields | Take them in the builder's entry point |
| Validation | Cross-field rules in `build()` |
| Product | Private constructor, final fields, no setters |
| Real uses | `Calendar.Builder`, `Locale.Builder`, `ProcessBuilder`, `StringBuilder` |
| Skip when | Few fields; use a constructor on an immutable class |
| GoF form | Director runs steps; builders produce different representations |

## Quiz

```quiz
[
  {"q": "Where should a rule like 'wheelchair rides need an XL vehicle' be checked?", "options": ["In the wheelchair() setter", "In build(), once all fields are known", "In the product's toString()", "In the client before calling the builder"], "answer": 1, "why": "Cross-field rules need every value, which is only guaranteed at build time."},
  {"q": "What is the main advantage of Builder over a no-arg constructor plus setters?", "options": ["The product can be immutable and is never visible half-configured", "It uses less memory", "It needs no validation", "It is automatically thread-safe to share the builder"], "answer": 0, "why": "The product is only created after all steps and validation complete."},
  {"q": "In the GoF version of Builder, what does the director do?", "options": ["Validates the product", "Caches built products", "Runs a fixed sequence of build steps on any builder", "Clones existing products"], "answer": 2, "why": "The director encodes the construction recipe so different builders can produce different representations."},
  {"q": "A builder takes a List of stops and the product stores that same reference. What is the risk?", "options": ["The caller can mutate the product after build()", "build() will throw ConcurrentModificationException", "The list will be garbage collected", "None, final fields make the list immutable"], "answer": 0, "why": "final freezes the reference, not the list contents; copy it into a new ArrayList and wrap it with Collections.unmodifiableList."},
  {"q": "Which design forces at compile time that pickup and drop are set before build() is available?", "options": ["JavaBeans setters", "A step builder where each step returns a different interface", "A telescoping constructor", "A director class"], "answer": 1, "why": "Each interface exposes only the next legal step, so build() is unreachable until required steps are done."}
]
```
