---
title: Classes
importance: High
minutes: 17
summary: What a class really is, how to decide what belongs in one, and how to turn loose data and functions into a cohesive Java class.
---

> **In one line:** A class is a named blueprint that bundles state (fields) with the behaviour (methods) allowed to change that state, plus the rules that keep it valid.

> **Analogy:** A class is like the rulebook and form design for a library card: it says which boxes exist (name, card number, books out) and which desk procedures may change them. Each printed card is an object. The analogy breaks down in one place: a paper form cannot stop someone scribbling in a box, but a well-written class can refuse any change that breaks its rules.

Picture a small library system written as a handful of maps and helper functions: one map from book ID to title, another from book ID to "is borrowed", a third from book ID to due date. Every feature that touches a book has to remember to update all three maps in the right order. One day someone marks a book as returned but forgets to clear the due date, and the overdue report starts fining people for books already on the shelf. The data was never the problem; the problem was that nothing owned the rules about how the data changes together. A class gives those rules a home.

## The idea

A class answers two questions at once: *what does this thing know* (its fields) and *what can this thing do* (its methods). The key design insight is that the methods should be the only way to change the fields. When the class is the single gatekeeper for its own data, it can enforce **invariants**: facts that must always be true, such as "a borrowed book always has a due date" or "a returned book never has one".

In LLD interviews, almost every answer starts with identifying classes. The interviewer is watching whether your classes are *cohesive* (everything inside relates to one concept) and whether they *own their behaviour* instead of being passive bags of fields that some "manager" pushes around.

| Term | Meaning | Library example |
|---|---|---|
| Field | A piece of state each instance holds | `title`, `dueDay` |
| Method | Behaviour that reads or changes state | `borrow()`, `giveBack()` |
| Constructor | Code that builds a valid instance | `new Book("B1", "Dune")` |
| Invariant | A rule that must hold after every public method | borrowed implies due date is set |
| Instance | One concrete object made from the class | the copy of *Dune* with ID B1 |
| Static member | Belongs to the class, shared by all instances | a `MAX_LOAN_DAYS` constant |

### State, behaviour and invariants

Think of a class as a small state machine. Its fields describe which state it is in, and its public methods are the only legal transitions. A good class makes illegal states *unrepresentable* where possible (for example, deriving "is borrowed" from "has a due date" rather than storing both) and *unreachable* everywhere else (methods throw rather than move into a bad state). The constructor is the first transition: it must produce an object that already satisfies every invariant, otherwise every later method has to defend against half-built objects.

> **Key insight:** A class is not defined by its fields but by its invariants. Two classes with identical fields but different rules (a `SavingsAccount` that cannot go negative and a `CreditAccount` that can) are genuinely different classes.

### The cohesion test

A useful mental test: describe the class in one sentence. If you need the word "and" more than once, it is probably doing too much. "A Book tracks its title and loan status" is fine. "A Book tracks its loan status and sends reminder emails and calculates fines for the member" is three classes in a trench coat. A more mechanical version: look at which methods use which fields. If methods split into two groups that touch disjoint fields, two classes are hiding inside one. See [Single Responsibility Principle (SRP)](#single-responsibility-principle-srp) for the formal version of this test.

### Kinds of classes in Java

Java has more than one flavour of class, and interviewers sometimes probe whether you know when each fits:

| Kind | What it is | Typical use |
|---|---|---|
| Top-level class | Declared directly in a source file, not inside another class; `public` or package-private | Domain types like `Book`, `Order` |
| Static nested class | Declared inside another class with `static`; no link to an outer instance | Helpers tightly tied to one class, such as a `Builder` |
| Inner class | Non-static nested class; every instance holds a hidden reference to an outer instance | Iterators that read the outer collection's fields |
| Local and anonymous class | Declared inside a method | One-off callbacks (mostly replaced by lambdas) |
| Immutable value class | A `final` class with `private final` fields set in the constructor and no setters | Values like `Isbn`, `Money`, DTOs |
| `enum` | A class with a fixed set of instances | Statuses, types, small strategies |

A file may contain at most one `public` top-level class, and its name must match the file name. That is why the runnable examples on this site put helper classes in the same file without the `public` keyword.

> **Watch out:** An inner (non-static) class silently keeps its outer object alive because it holds a reference to it. If the nested class does not need the outer instance, declare it `static`. This is a classic memory-leak question.

### Stateful classes versus immutable value classes

An immutable value class is still an ordinary class, written with a few rules: declare it `final` so nobody can subclass it and add mutable state, make every field `private final`, validate and assign everything in the constructor, offer getters but no setters, and override `equals`, `hashCode` and `toString` when two instances with the same values should count as equal. Use value classes for data with no lifecycle (a `Money` amount, an `Isbn`); use a regular stateful class when the object changes state over time or has behaviour to protect. (Newer Java versions add `record` as a one-line shorthand for this pattern; in Java 8 you write it by hand, and an IDE can generate the boilerplate.) More on this split in [Value Objects vs Entities](#value-objects-vs-entities).

> **Interview tip:** When you name a class, say its responsibility out loud in one sentence. "ParkingSpot knows its size and whether it is occupied, and decides if a vehicle fits." Interviewers reward the habit because it shows you are designing, not just typing.

## How it works in code

### Before: data and logic scattered

```java
import java.util.*;

public class Main {
    static Map<String, String> titles = new LinkedHashMap<>();
    static Map<String, Boolean> borrowed = new HashMap<>();
    static Map<String, Integer> dueDay = new HashMap<>();

    static void borrow(String id, int today) {
        borrowed.put(id, true);
        dueDay.put(id, today + 14);
    }

    static void giveBack(String id) {
        borrowed.put(id, false);
        // forgot: dueDay.remove(id);
    }

    public static void main(String[] args) {
        titles.put("B1", "Dune");
        borrow("B1", 1);
        giveBack("B1");
        int today = 20;
        for (String id : titles.keySet()) {
            Integer due = dueDay.get(id);
            if (due != null && today > due) {
                System.out.println("Overdue fine for " + titles.get(id) + ": " + (today - due) + " days");
            }
        }
        // anyone can also do this:
        titles.put("B2", "Emma");
        borrowed.put("B2", true);
        System.out.println("Emma borrowed with no due date? " + (borrowed.get("B2") && !dueDay.containsKey("B2")));
    }
}
```

```output
Overdue fine for Dune: 5 days
Emma borrowed with no due date? true
```

The fine is wrong because the "returned" path forgot one map, and any code anywhere can set `borrowed` without a due date. No single place in the program knows what a valid book looks like.

### After: a Book class that owns its rules

```java
import java.util.*;
import java.util.stream.Collectors;

class Book {
    private final String id;
    private final String title;
    private Integer dueDay; // null means on the shelf

    Book(String id, String title) {
        if (id == null || id.trim().isEmpty()) throw new IllegalArgumentException("id required");
        this.id = id;
        this.title = title;
    }

    boolean isBorrowed() { return dueDay != null; }

    void borrow(int today, int loanDays) {
        if (isBorrowed()) throw new IllegalStateException(title + " is already borrowed");
        dueDay = today + loanDays;
    }

    void giveBack() {
        if (!isBorrowed()) throw new IllegalStateException(title + " was not borrowed");
        dueDay = null; // one place, cannot be forgotten
    }

    int overdueDays(int today) {
        return isBorrowed() ? Math.max(0, today - dueDay) : 0;
    }

    String id() { return id; }
    String title() { return title; }
}

class Library {
    private final Map<String, Book> books = new LinkedHashMap<>();

    void add(Book book) { books.put(book.id(), book); }

    Book find(String id) {
        Book b = books.get(id);
        if (b == null) throw new NoSuchElementException("no book " + id);
        return b;
    }

    List<Book> overdue(int today) {
        return books.values().stream().filter(b -> b.overdueDays(today) > 0).collect(Collectors.toList());
    }
}

public class Main {
    public static void main(String[] args) {
        Library library = new Library();
        library.add(new Book("B1", "Dune"));
        library.add(new Book("B2", "Emma"));

        library.find("B1").borrow(1, 14);
        library.find("B1").giveBack();
        library.find("B2").borrow(1, 14);

        int today = 20;
        for (Book b : library.overdue(today)) {
            System.out.println(b.title() + " overdue days: " + b.overdueDays(today));
        }

        try {
            library.find("B2").borrow(20, 14);
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }
}
```

```output
Emma overdue days: 5
Rejected: Emma is already borrowed
```

Three things changed. The state that belongs together (title, due date) lives together. The "is borrowed" flag disappeared because it can be derived from the due date, which removes a whole category of inconsistency. And illegal transitions such as borrowing twice now fail loudly instead of silently corrupting data. `Library` is a second class with its own clear job: it holds books and answers questions about the collection, while each `Book` answers questions about itself. This is [Encapsulation](#encapsulation) doing its job.

## Diagram

```mermaid
classDiagram
    class Book {
        -String id
        -String title
        -Integer dueDay
        ~borrow(today, loanDays)
        ~giveBack()
        ~isBorrowed() boolean
        ~overdueDays(today) int
        ~id() String
        ~title() String
    }
    class Library {
        -Map books
        ~add(book)
        ~find(id) Book
        ~overdue(today) List
    }
    Library "1" o-- "*" Book : holds
```

The diagram shows `Book` with private state (`-`) and package-private behaviour (`~`, no modifier in the code), and `Library` holding many books and delegating per-book questions to them.

## When to use it and when not to

| Use a class when | Prefer something else when |
|---|---|
| State changes over time and must stay consistent (a seat moving from free to held to booked) | The data never changes after creation: use an immutable value class |
| Several values must be updated together (balance and transaction list) | It is a pure calculation with no state, such as a tax formula: a static method is fine |
| A noun in the requirements has its own rules (Book, Seat, Order) | It is only a fixed set of named constants: use an [enum](#enums) |
| You want to hide how something is stored so you can change it later | You are only shipping data across a boundary: a plain immutable DTO is enough |

Trade-off: every class is a new name a reader must learn and a new file to navigate. Splitting too eagerly produces dozens of tiny classes with one getter each, which is as hard to follow as one giant class. A good rule in interviews is to create a class when a concept has *both* state and at least one rule; otherwise keep it as a field or a value.

## Real-world usage

- **`java.util.ArrayList`** keeps its backing array (`elementData`) and `size` private; `add` grows the array when needed, so callers can never see a list whose size disagrees with its contents.
- **`java.lang.String`** is a `final` class whose internal storage has changed over time (a `byte[]` with a coder flag since the compact strings work in Java 9) without breaking any caller, because the representation was never exposed.
- **`java.time.LocalDate`** is an immutable class whose factory methods (`LocalDate.of`) reject invalid dates such as February 30 by throwing `DateTimeException`.
- **`java.util.concurrent.atomic.AtomicInteger`** wraps a single `volatile int` and exposes only operations such as `incrementAndGet` and `compareAndSet`, so the class, not its callers, guarantees that updates are atomic.
- **`java.util.Optional`** is a `final` class with a private constructor and static factories (`of`, `ofNullable`, `empty`); `Optional.of(null)` throws at once, so an `Optional` built with `of` always holds a value.

## In an LLD interview

Classes are the first thing you draw in every problem:

- **Parking lot:** `ParkingSpot` owns its size and occupancy and decides `canFit(vehicle)`; `ParkingLot` owns the collection of spots and the search for a free one; `Ticket` owns entry time and fee calculation.
- **Library management:** `Book` (title, author) versus `BookCopy` (one physical copy with loan state) is a classic split interviewers look for, because one title can have many copies.
- **Elevator system:** `Elevator` owns current floor, direction and its request queue; a separate `Dispatcher` decides which elevator serves a call. Putting dispatching inside `Elevator` is a common cohesion slip.

**What to say:** "I start from the nouns in the requirements and keep the ones that have both state and rules. Each class gets one responsibility I can state in a sentence, private fields, and methods that are the only way to change those fields. The constructor validates input so no invalid object can exist. Plain data with no behaviour becomes a small immutable value class, and fixed sets of values become enums."

**Red flags interviewers notice:**

- Classes that are only getters and setters, with all logic in a `Manager` or `Service`.
- One giant `System` class that knows about every entity.
- Public mutable fields, or setters for values that should never change after creation (IDs).
- Creating a class for every noun, including plain attributes like `SeatNumber` with no rules.

## Common mistakes

- **Public fields "for convenience".** The moment `dueDay` is public, the class can no longer guarantee its invariant. Fix: keep fields private and expose intention-revealing methods such as `borrow()`.
- **Storing derived state.** Keeping both `borrowed` and `dueDay` invites them to disagree. Fix: store the minimum and compute the rest.
- **Getter-setter classes with logic elsewhere.** A `Book` with only `getDueDay()`/`setDueDay()` and a `BookService` that does all the work is a struct, not a class. Fix: move each rule next to the data it protects; see [Anemic vs Rich Domain Model](#anemic-vs-rich-domain-model).
- **Naming after implementation, not concept.** `BookMapWrapper` or `BookManagerHelper` tells the reader nothing. Fix: name classes after the domain thing they model.
- **God classes.** A `LibrarySystem` with 60 methods covering books, members, fines and emails changes for every feature. Fix: split by responsibility into `Catalog`, `LoanService`, `FinePolicy`, `Notifier`.
- **Skipping validation in the constructor.** If an object can be created invalid, every method has to defend against that state forever. Fix: validate once at construction and throw.
- **Inner classes that should be static.** A non-static nested class holds a hidden reference to its outer object. Fix: add `static` unless it truly needs the outer instance.

## Interview questions

**Q: What is the difference between a class and an object?**
A class is the definition: the fields every instance will have and the methods that operate on them. An object is one instance created from that class at runtime, with its own copy of the instance fields. You write a class once and create as many objects as you need; static members belong to the class and are shared.

**Q: How do you decide which classes to create in an LLD problem?**
Start with the nouns in the requirements and keep those that have their own state and rules rather than plain attributes. Then assign each verb to the class that owns the data it changes. Merge classes with no behaviour into their owners and split classes that change for unrelated reasons.

**Q: Why should fields usually be private?**
Private fields let the class guarantee its invariants because only its own methods can change them. They also let you change the internal representation later without breaking callers. Public fields turn every caller into a co-owner of the rules.

**Q: When would you write an immutable value class instead of a stateful class?**
When the type is a carrier of values with no lifecycle, such as a coordinate, a money amount or an API response. Make it `final` with `private final` fields, validate in the constructor, and override `equals` and `hashCode` so two instances with the same values are equal. If the object needs to change state over time, use a regular class that guards its transitions.

**Q: What makes a class cohesive?**
Its fields and methods all serve one concept, and most methods use most of the fields. Low cohesion shows up as groups of methods that touch disjoint sets of fields, a sign that two classes are hiding inside one.

**Q: Should a class validate its input in the constructor?**
Yes, for anything that would make the object invalid. Rejecting bad input at construction means the rest of the class can assume a valid state. This is an application of the [Fail Fast Principle](#fail-fast-principle).

**Q: What is the difference between a static nested class and an inner class?**
A static nested class is just a class scoped inside another; it has no link to an outer instance. An inner class is tied to an instance of the outer class and can read its fields, which means it keeps that outer object reachable. Prefer static nested classes unless you need the outer state.

**Q: Follow-up: your `Book` class now needs reservations, fines and email reminders. Do you add them to `Book`?**
No. Reservations are a separate concept with their own lifecycle, so they become a `Reservation` class. Fine calculation is a policy that may change independently, so it belongs in a `FinePolicy`. Email reminders are infrastructure and go to a notifier. `Book` keeps only what describes the book and its loan state.

**Q: Follow-up: two classes have exactly the same fields. Should you merge them?**
Not necessarily. Classes are defined by their rules and reasons to change, not their fields. A `ShippingAddress` and a `BillingAddress` may look identical yet be validated and changed by different teams; merging them couples those changes. Merge only if the behaviour and invariants are also the same.

## Practice

Design a `ParkingSpot` class for a parking lot. A spot has an ID and a size (`SMALL` or `LARGE`). A small car fits any spot; a truck needs a large spot. `park(vehicle, hour)` must reject an occupied spot or a vehicle that does not fit, and `leave(hour)` frees the spot and returns the fee: 20 per started hour, minimum one hour. Write a `main` that parks, rejects a bad request and prints a fee.

**Hint:** Store the parked vehicle and entry hour together; "occupied" is simply "vehicle is not null".

<details>
<summary>Show solution</summary>

The spot owns both pieces of occupancy state and the fit rule, so no caller can create a spot that is "occupied" without a vehicle, and the fee is computed from data the spot already holds. Vehicle size is a small enum, and the vehicle itself is an immutable value class.

```java
enum Size { SMALL, LARGE }

final class Vehicle {
    private final String plate;
    private final Size needs;
    Vehicle(String plate, Size needs) { this.plate = plate; this.needs = needs; }
    String plate() { return plate; }
    Size needs() { return needs; }
}

class ParkingSpot {
    private final String id;
    private final Size size;
    private Vehicle parked;
    private int entryHour;

    ParkingSpot(String id, Size size) {
        this.id = id;
        this.size = size;
    }

    boolean isFree() { return parked == null; }

    boolean canFit(Vehicle v) { return v.needs() == Size.SMALL || size == Size.LARGE; }

    void park(Vehicle v, int hour) {
        if (!isFree()) throw new IllegalStateException(id + " is occupied by " + parked.plate());
        if (!canFit(v)) throw new IllegalArgumentException(v.plate() + " does not fit in " + id);
        parked = v;
        entryHour = hour;
    }

    int leave(int hour) {
        if (isFree()) throw new IllegalStateException(id + " is already free");
        int hours = Math.max(1, hour - entryHour);
        parked = null;
        return hours * 20;
    }
}

public class Main {
    public static void main(String[] args) {
        ParkingSpot small = new ParkingSpot("S1", Size.SMALL);
        ParkingSpot large = new ParkingSpot("L1", Size.LARGE);
        Vehicle car = new Vehicle("KA-01", Size.SMALL);
        Vehicle truck = new Vehicle("TN-09", Size.LARGE);

        small.park(car, 9);
        try {
            small.park(truck, 10);
        } catch (IllegalStateException | IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        try {
            new ParkingSpot("S2", Size.SMALL).park(truck, 10);
        } catch (IllegalStateException | IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        large.park(truck, 10);
        System.out.println("Car fee: " + small.leave(12));
        System.out.println("Truck fee: " + large.leave(10));
        System.out.println("S1 free again? " + small.isFree());
    }
}
```

```output
Rejected: S1 is occupied by KA-01
Rejected: TN-09 does not fit in S2
Car fee: 60
Truck fee: 20
S1 free again? true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Blueprint of fields plus methods that guard them |
| Invariants | Rules the class keeps true after every public method |
| Fields | Private by default; expose behaviour, not data |
| Derived state | Compute it instead of storing a second copy |
| Value classes | `final`, `private final` fields, no setters, value equality |
| Nested classes | Make them `static` unless they need the outer instance |
| Cohesion test | One-sentence description without a chain of "and" |
| Constructor | Reject invalid input so no invalid object ever exists |

## Quiz

```quiz
[
  {"q": "Which is the strongest reason to make a class's fields private?", "options": ["It makes the code run faster", "It lets the class enforce its own invariants", "Java requires it for compilation", "It reduces memory usage"], "answer": 1, "why": "Only the class's own methods can change private state, so it alone controls whether the rules hold."},
  {"q": "A Book stores both a boolean borrowed and a nullable dueDay. What is the main risk?", "options": ["Higher memory use", "Slower lookups", "Books cannot be serialized", "The two fields can disagree"], "answer": 3, "why": "Storing derived state twice lets the copies drift apart; deriving borrowed from dueDay removes the risk."},
  {"q": "Which type is the best fit for an immutable value class?", "options": ["An immutable ISBN value", "A shopping cart that items are added to", "A seat that moves from free to held to booked", "A connection pool"], "answer": 0, "why": "Immutable value classes suit values that never change; the others change state over time."},
  {"q": "A nested Iterator class never reads the outer list's fields. How should it be declared?", "options": ["As a public top-level class in the same file", "As a static nested class", "As an inner (non-static) class", "As an anonymous class"], "answer": 1, "why": "A static nested class avoids holding a hidden reference to the outer object, which can keep it alive unnecessarily."},
  {"q": "In a parking lot design, where does the rule 'a truck needs a large spot' belong?", "options": ["In a ParkingUtils static helper", "In the Main method", "In ParkingSpot, which knows its own size", "In the Ticket class"], "answer": 2, "why": "The rule depends on the spot's size, so the class that owns that data should decide whether a vehicle fits."}
]
```
