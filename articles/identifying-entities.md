---
title: Identifying Entities
importance: High
minutes: 19
summary: How to find classes from requirements by noun extraction, then sort them into entities, value objects, enums and services, using a library system.
---

> **In one line:** Identifying entities means turning the nouns in your requirements into the right set of types, and deciding for each one whether it is an entity with identity, a value object, an enum, a service, a plain field, or not a class at all.

> **Analogy:** It is like sorting the contents of a moving box into labelled crates: things you will track individually (the piano, with its own serial number), interchangeable things (a bag of identical screws), fixed categories (room labels), and things that are not yours to pack (the removal crew). The analogy breaks because, unlike screws, two value objects in code are not just similar but truly equal, and the code should treat them as the same thing.

A library wants software that lets members borrow books. The first instinct is a `Book` class with a `borrowed` flag. Then the interviewer mentions that the library owns two copies of "Sapiens". Is "Sapiens" borrowed or not? One member has a copy and the other copy is on the shelf. A single `Book` class cannot represent that. The fix is not clever code; it is noticing that the requirements contain two different nouns, the title and the physical copy, that a casual reading merges into one. Getting the entities right is the step that decides whether the rest of the design is easy or a constant fight.

## The idea

Entity identification is step two of [how to approach LLD problems](#how-to-approach-lld-problems), and it only works on clarified requirements. If you have not agreed the scope, you are extracting nouns from a prompt that will change.

### Start with noun extraction

Write the clarified requirements as a few sentences and underline the nouns. For the library:

> A *member* can borrow up to two *books*. Each *book* has an *ISBN*, a *title* and an *author*. The *library* holds several *copies* of a book, each with a *barcode*. A *loan* records which *copy* a member borrowed and its *due date*. A *librarian* can add copies.

Candidates: member, book, ISBN, title, author, library, copy, barcode, loan, due date, librarian. Also scan the verbs (borrow, return, add); they become methods, and sometimes they hide entities.

### Then filter every noun

Not every noun becomes a class. Ask these questions about each one, in order:

| Question | If yes | Library example |
|---|---|---|
| Does it have an identity that persists while its data changes? | **Entity** | Member, BookCopy, Loan |
| Is it defined entirely by its value, and immutable? | **[Value object](#value-objects-vs-entities)** | Isbn, Money, DateRange |
| Is it one of a small fixed set of options? | **[Enum](#enums)** | CopyStatus, MembershipTier |
| Is it behaviour spanning several entities and belonging to none? | **Service** | LoanService |
| Is it a plain attribute of something else, with no rules? | **Field** | title, author, barcode |
| Is it outside the system or out of scope? | **Actor or nothing** | Librarian |
| Is it the system itself? | Usually a facade or root, or nothing | Library |

Applied to our list: member, copy and loan are entities; book, the catalogue title, is keyed by its ISBN; ISBN is a value object; title, author and barcode are fields; due date is a field on `Loan`; librarian is an actor who calls `addCopy`; library is the system, represented by the service that callers use.

> **Key insight:** A field graduates to a value object the moment it carries a rule. A due date is a plain field until the requirement says "loans can be extended twice, never beyond 28 days"; then a `LoanPeriod` type with `extend()` is the natural home for that rule.

### Watch for hidden splits

The most valuable skill is noticing when one word means two things:

- **Book vs BookCopy:** the catalogue title versus the physical item on a shelf.
- **Movie vs Show:** the film versus a screening at a time on a screen.
- **Product vs CartItem:** the thing for sale versus one line in one cart, with a quantity.
- **Flight vs FlightInstance:** route AI-202 versus the departure on 10 December.
- **RoomType vs Room:** "Deluxe double" versus room 412.

The test: "Can there be many of these for one of those, each with its own state?" If yes, they are separate types. This is sometimes called the type/instance or catalogue/item split.

### Watch for hidden entities

Some entities are verbs in disguise. "A member *borrows* a copy" hides a **Loan**: an event with its own data (due date, return date, fine) and its own lifecycle. Whenever a relationship carries data or history, it usually deserves to become an entity. Other examples: Booking, Payment, Transfer, Enrollment, Ride. In interviews, these event entities are often the most important classes in the design, because the core flow creates them.

### Entity, value object, or service

- **Entity:** identified by an ID; two members both named "Priya" are different people, and a member who changes their name is the same person. Equality by ID.
- **Value object:** identified by its content; two `Isbn("978-0062316097")` objects are interchangeable. Make it immutable: in Java 8 that is a `final` class with `private final` fields, no setters, and `equals`, `hashCode` and `toString` based on its fields (IDEs generate them; newer Java versions can generate them with records).
- **Service:** behaviour that needs several entities, such as "find a free copy and create a loan". Rules about one entity's own state stay on that entity (`Member.canBorrow()`), or you drift into an [anemic domain model](#anemic-vs-rich-domain-model).

> **Watch out:** Field-based `equals` is perfect for `Isbn`, but if you let the IDE generate the same field-based `equals` for an entity such as `Loan`, two loans with identical fields compare equal and one can silently replace the other in a `Set` or `Map`. Leave entities with the default identity equality, or compare by an explicit id field, and say aloud which you chose.

### How much to extract

Aim for the smallest set of types that gives every rule in the scope a home. Twelve classes for a 45-minute round is plenty; twenty-five means you are modelling things that have no rules. When a later requirement needs a new home, add the type then.

## How it works in code

### Before: one noun, one class

```java
import java.util.*;

// One noun, one class: "book" is used for both the title and the physical copy.
class Book {
    String isbn, title;
    boolean borrowed;
    String borrowedBy;
    Book(String isbn, String title) { this.isbn = isbn; this.title = title; }
}

class Library {
    private final Map<String, Book> books = new HashMap<>();    // keyed by ISBN
    void add(Book b) { books.put(b.isbn, b); }                  // second copy overwrites the first
    String borrow(String isbn, String member) {
        Book b = books.get(isbn);
        if (b.borrowed) return member + ": '" + b.title + "' is out (borrowed by " + b.borrowedBy + ")";
        b.borrowed = true; b.borrowedBy = member;
        return member + ": got '" + b.title + "'";
    }
}

public class Main {
    public static void main(String[] args) {
        Library lib = new Library();
        lib.add(new Book("978-0062316097", "Sapiens"));
        lib.add(new Book("978-0062316097", "Sapiens"));          // the library owns two copies
        System.out.println(lib.borrow("978-0062316097", "Priya"));
        System.out.println(lib.borrow("978-0062316097", "Jon"));  // a copy is on the shelf...
    }
}
```

```output
Priya: got 'Sapiens'
Jon: 'Sapiens' is out (borrowed by Priya)
```

Jon is refused although a copy is on the shelf. The second `add` silently overwrote the first copy because both share an ISBN key, and the `borrowed` flag can only describe one physical item. No amount of patching (a `count` field, a list of borrowers) fixes the root problem: the model has one type where the domain has two.

### After: entities, value objects, an enum and a service

```java
import java.util.*;

// Value object: immutable, equal when the value is equal (safe as a map key)
final class Isbn {
    private final String value;
    Isbn(String value) { this.value = Objects.requireNonNull(value); }
    String value() { return value; }
    @Override public boolean equals(Object o) { return o instanceof Isbn && ((Isbn) o).value.equals(value); }
    @Override public int hashCode() { return value.hashCode(); }
    @Override public String toString() { return value; }
}

// Catalogue title, immutable; its natural identity is the ISBN
final class Book {
    private final Isbn isbn;
    private final String title, author;
    Book(Isbn isbn, String title, String author) { this.isbn = isbn; this.title = title; this.author = author; }
    Isbn isbn() { return isbn; }
    String title() { return title; }
    String author() { return author; }
    @Override public boolean equals(Object o) { return o instanceof Book && ((Book) o).isbn.equals(isbn); }
    @Override public int hashCode() { return isbn.hashCode(); }
}

enum CopyStatus { AVAILABLE, ON_LOAN }

// Entity: one physical copy. Two copies of the same Book are different things.
class BookCopy {
    private final String barcode;
    private final Book book;
    private CopyStatus status = CopyStatus.AVAILABLE;
    BookCopy(String barcode, Book book) { this.barcode = barcode; this.book = book; }
    String barcode() { return barcode; }
    Book book() { return book; }
    boolean isAvailable() { return status == CopyStatus.AVAILABLE; }
    void markOnLoan() { status = CopyStatus.ON_LOAN; }
}

// Entity with its own rule
class Member {
    static final int MAX_LOANS = 2;
    private final String id;
    private final String name;
    private final List<Loan> loans = new ArrayList<>();
    Member(String id, String name) { this.id = id; this.name = name; }
    String name() { return name; }
    boolean canBorrow() { return loans.size() < MAX_LOANS; }
    void addLoan(Loan loan) { loans.add(loan); }
    @Override public boolean equals(Object o) { return o instanceof Member && ((Member) o).id.equals(id); }
    @Override public int hashCode() { return id.hashCode(); }
}

// Entity hidden in the verb "borrow": who took which copy, and until when.
// No equals override: two loans are different objects even if their fields match.
final class Loan {
    private final BookCopy copy;
    private final Member member;
    private final int dueDay;
    Loan(BookCopy copy, Member member, int dueDay) { this.copy = copy; this.member = member; this.dueDay = dueDay; }
    BookCopy copy() { return copy; }
    Member member() { return member; }
    int dueDay() { return dueDay; }
}

// Service: coordinates several entities; single-entity rules stay on the entities
class LoanService {
    private final Map<Isbn, List<BookCopy>> shelf = new HashMap<>();
    void addCopy(BookCopy c) { shelf.computeIfAbsent(c.book().isbn(), k -> new ArrayList<>()).add(c); }

    Optional<Loan> lend(Isbn isbn, Member member, int today) {
        if (!member.canBorrow()) return Optional.empty();
        Optional<BookCopy> free = shelf.getOrDefault(isbn, Collections.<BookCopy>emptyList()).stream()
            .filter(BookCopy::isAvailable).findFirst();
        return free.map(copy -> {
            copy.markOnLoan();
            Loan loan = new Loan(copy, member, today + 14);
            member.addLoan(loan);
            return loan;
        });
    }
}

public class Main {
    public static void main(String[] args) {
        Book sapiens = new Book(new Isbn("978-0062316097"), "Sapiens", "Harari");
        LoanService loans = new LoanService();
        loans.addCopy(new BookCopy("C-001", sapiens));
        loans.addCopy(new BookCopy("C-002", sapiens));
        Member priya = new Member("M1", "Priya"), jon = new Member("M2", "Jon");

        Isbn key = new Isbn("978-0062316097");         // a fresh value object still matches
        System.out.println("Same ISBN value? " + key.equals(sapiens.isbn()));
        System.out.println("Same member after rename? " + priya.equals(new Member("M1", "Priya S.")));
        for (Member m : Arrays.asList(priya, jon, priya))
            System.out.println(m.name() + " -> " + loans.lend(key, m, 1)
                .map(l -> l.copy().barcode() + " due day " + l.dueDay()).orElse("none available"));
    }
}
```

```output
Same ISBN value? true
Same member after rename? true
Priya -> C-001 due day 15
Jon -> C-002 due day 15
Priya -> none available
```

Four things to notice. First, the `Isbn` built separately in `main` equals the one inside the book, because `Isbn` overrides `equals` and `hashCode` to compare the value; that is what makes it a safe map key. Second, `Member` overrides `equals` by id, so the same member with a changed name is still the same entity. Third, splitting `Book` from `BookCopy` lets two members hold two copies of one title; Priya's second request fails only because both copies are out. Fourth, `title`, `author` and `barcode` stayed as fields, `CopyStatus` became an enum rather than a boolean so `RESERVED` or `LOST` can be added later, and `Librarian` did not become a class because in this scope it has no state or rules.

Two choices worth saying aloud: `Book` is immutable and compares by ISBN only, which is acceptable because the ISBN is its natural identity; and `Loan` keeps Java's default identity equality instead of a generated field-based `equals`, so two loans of the same copy on the same day stay distinct objects. A real system would also give each loan an id so it can be stored and looked up.

## Diagram

```mermaid
classDiagram
    class Isbn {
        <<value object>>
        -String value
    }
    class Book {
        <<entity>>
        -Isbn isbn
        -String title
        -String author
    }
    class CopyStatus {
        <<enumeration>>
        AVAILABLE
        ON_LOAN
    }
    class BookCopy {
        <<entity>>
        -String barcode
        -CopyStatus status
        ~isAvailable() boolean
        ~markOnLoan()
    }
    class Member {
        <<entity>>
        -String id
        -String name
        ~canBorrow() boolean
        ~addLoan(Loan loan)
    }
    class Loan {
        <<entity>>
        -BookCopy copy
        -Member member
        -int dueDay
    }
    class LoanService {
        ~addCopy(BookCopy c)
        ~lend(Isbn isbn, Member member, int today) Optional
    }
    Book --> Isbn
    BookCopy "*" --> "1" Book
    BookCopy --> CopyStatus
    Loan --> BookCopy
    Loan --> Member
    Member "1" --> "0..2" Loan : loans
    LoanService --> BookCopy : shelf
    LoanService ..> Member
```

The diagram shows the catalogue/item split between `Book` and `BookCopy`, the `Loan` entity that came from the verb "borrow", and which types are value objects (equality by value) versus entities with identity.

## When to use it and when not to

| Make it a class when | Keep it as a field or skip it when |
|---|---|
| It has identity and state that changes over time | It is a simple attribute like a name or a count |
| It enforces rules (limits, validation, invariants) | It is an actor outside the system with no stored state |
| Several exist per parent, each with its own state | It is purely presentational (screen, button) |
| A relationship carries data or history (loan, booking) | It is out of the agreed scope (fines, reservations, for now) |
| A primitive keeps getting validated in many places | The primitive has no rules and no confusion risk |

Trade-off: too few types produce god objects, boolean flags and primitives validated everywhere ("primitive obsession"). Too many produce ceremony and slow you down in a timed round. The heuristic is one type per concept that owns a rule, plus value objects only where they remove real bugs, such as money or date ranges.

## Real-world usage

- **JDBC row mapping by hand:** a plain-Java repository maps a table with a primary key (`member_id`) to an entity class, while columns such as `street` and `city` in the same row are read into an immutable `Address` value object; the database key becomes the entity's `equals`.
- **`java.util.Objects.equals` and `Objects.hash`** (since Java 7) are the JDK helpers for writing value-based `equals` and `hashCode` by hand, null-safe and in one line each, which is how Java 8 code builds value objects such as `Isbn` or `Money`.
- **JDK value types:** `java.time.LocalDate` is documented as a value-based class, and `java.math.BigDecimal` and `java.util.UUID` are immutable values; you compare them with `equals`, never `==` (for `BigDecimal`, use `compareTo` when scales may differ, since `2.0` and `2.00` are not `equals`).
- **Domain-Driven Design** (Eric Evans, 2003) named the Entity, Value Object, Service and Aggregate categories used in the filter table.
- **Hibernate's documentation** discusses how to implement `equals` and `hashCode` for entities, because identity-based equality interacts with generated ids and collections.

## In an LLD interview

- **BookMyShow:** the split between `Movie` and `Show`, plus `Seat` versus `ShowSeat` (a physical seat versus its status for one show). Booking attaches to `ShowSeat`, never to `Movie`.
- **Parking lot:** `ParkingSpot` is an entity; `Vehicle` may be a value if you only need plate and size; `Ticket` is the event entity hidden in "parks".
- **Splitwise:** `Expense` is the event entity; `Money` is a value object (use `BigDecimal` or long minor units, never `double`); a user's balance is derived, not stored as a separate entity.

**What to say:** "I'll extract nouns from the requirements and sort them. Member, copy and loan have identity, so they are entities. ISBN is a value object, so I'll make it an immutable class with value-based equals. Title and author are just fields. The word 'book' hides two concepts, the catalogue title and the physical copy, and only the copy can be on loan. 'Borrow' carries a due date, so it becomes a `Loan` entity."

**Red flags interviewers notice:**

- A boolean flag (`borrowed`, `booked`) on a type that clearly has many instances per title or show.
- Classes for every actor (`Admin`, `Librarian`, `Customer`) with no fields or methods.
- Money as `double`, or dates as strings with parsing scattered around.
- Twenty classes before a single method signature.

## Common mistakes

- **Merging two concepts behind one noun.** Fix: ask "many of these per one of those, each with state?" and split catalogue from item.
- **Classes for actors with no state.** Fix: model them as callers or roles until the scope gives them rules.
- **Mutable value objects**, so that changing one `Money` silently changes another order's total. Fix: make them immutable (final fields, no setters, operations return new objects).
- **Missing the entity behind a verb**, such as a list of books on `Member` instead of a `Loan` with a due date. Fix: if a relationship carries data, make it a type.
- **Every rule in a service.** Fix: keep single-entity rules like `canBorrow()` on the entity.
- **Class hierarchies for fixed options** with no differing behaviour, such as `GoldMember` and `SilverMember`. Fix: an enum, possibly with fields.
- **Booleans for states that will grow.** Fix: an enum like `CopyStatus`, so `LOST` or `RESERVED` is one new constant.

## Interview questions

**Q: How do you identify classes from a problem statement?**
Write the clarified requirements as sentences and extract the nouns, and scan the verbs for hidden events. Then filter: nouns with identity or rules become entities, value-defined ones become value objects, fixed sets become enums, cross-entity behaviour becomes a service, and simple attributes and external actors stay out.

**Q: What is the difference between an entity and a value object?**
An entity has an identity that persists while its attributes change, like a member who changes address. A value object is defined only by its attributes and is immutable, like an ISBN or an amount of money. Entities compare by id; value objects compare by value and can be freely shared.

**Q: How do you know when a relationship should become its own class?**
When it carries its own data or lifecycle. "Member borrows copy" needs a due date, a return date and maybe a fine, so it becomes `Loan`. "Member likes genre" with no extra data stays a simple association.

**Q: Should `Librarian` be a class in a library system?**
Only if the scope gives it state or rules, such as permissions or shift schedules. In a basic lending design the librarian is an actor that calls operations, represented by a role check if anything.

**Q: Where should business rules live: entities or services?**
Rules about one entity's own state belong on that entity, for example `Member.canBorrow()`. Rules that coordinate several entities, like finding a free copy and creating a loan, belong in a service. Putting everything in services produces an anemic model where invariants are easy to bypass.

**Q: When would you use an enum instead of a boolean or a class hierarchy?**
Use an enum when the options form a small closed set, like copy status or membership tier, and especially when a boolean is likely to grow a third state. Use a hierarchy only when the options have genuinely different behaviour that would otherwise become a switch repeated across the code.

**Q: Follow-up: is `Book` an entity or a value object?**
It depends on the scope. If the catalogue can edit a title's details while keeping the same ISBN, it is an entity keyed by ISBN. If titles are reference data that never change in this system, treating it as a value is fine. Saying "it depends, and here is what decides it" is the strong answer.

**Q: Follow-up: two users edit the same `Member` concurrently. Does the entity/value split help?**
Yes. Value objects are immutable, so they can be shared across threads safely, and only entities need concurrency control, typically optimistic locking with a version field or a lock per entity. That narrows the thread-safety problem to a few types.

**Q: Follow-up: the library adds e-books with unlimited simultaneous loans. What changes?**
`BookCopy` no longer fits e-books, because there is no physical item. You could introduce a lending policy per format, or a separate `DigitalLicense` that does not track availability, while `Loan` stays the event entity for both. The split between title and lendable item keeps the change local.

## Practice

Identify the entities for a small hotel booking system and code the core. Requirements: the hotel has rooms, each with a number and a type (single, double, suite) that sets the nightly rate. A guest books a room type for a date range; the system assigns a specific free room of that type. Two reservations for the same room must not overlap, and check-out on day 12 must not block a check-in on day 12. Show the total price for each reservation.

**Hint:** "Room type" and "room" are a catalogue/item split, "books" hides a `Reservation`, and the date range has rules, so it deserves to be a value object.

<details>
<summary>Show solution</summary>

`RoomType` is an enum carrying the rate. `DateRange` is a value object that validates itself and owns `overlaps` and `nights`. `Room` and `Reservation` are entities: `Room` compares by its number, and `Reservation` carries an id and keeps default identity equality. `BookingService` coordinates them. The half-open overlap test (`checkIn < other.checkOut && other.checkIn < checkOut`) is what lets Lina check out on day 12 as Arjun checks in.

```java
import java.util.*;

// Enum: small fixed set, each with a nightly rate
enum RoomType { SINGLE(3000), DOUBLE(4500), SUITE(9000);
    final int nightlyRate; RoomType(int rate) { this.nightlyRate = rate; } }

// Value object: immutable, compared by value, owns its own rules
final class DateRange {
    private final int checkIn, checkOut;
    DateRange(int checkIn, int checkOut) {
        if (checkOut <= checkIn) throw new IllegalArgumentException("checkOut must be after checkIn");
        this.checkIn = checkIn; this.checkOut = checkOut;
    }
    int nights() { return checkOut - checkIn; }
    boolean overlaps(DateRange other) { return checkIn < other.checkOut && other.checkIn < checkOut; }
    @Override public boolean equals(Object o) {
        if (!(o instanceof DateRange)) return false;
        DateRange d = (DateRange) o;
        return d.checkIn == checkIn && d.checkOut == checkOut;
    }
    @Override public int hashCode() { return 31 * checkIn + checkOut; }
    @Override public String toString() { return "days " + checkIn + "-" + checkOut; }
}

// Entity: a physical room, identified by its number
final class Room {
    private final String number;
    private final RoomType type;
    Room(String number, RoomType type) { this.number = number; this.type = type; }
    String number() { return number; }
    RoomType type() { return type; }
    @Override public boolean equals(Object o) { return o instanceof Room && ((Room) o).number.equals(number); }
    @Override public int hashCode() { return number.hashCode(); }
}

// Entity hidden in the verb "book"; its id is its identity
final class Reservation {
    private final int id;
    private final String guest;
    private final Room room;
    private final DateRange stay;
    Reservation(int id, String guest, Room room, DateRange stay) {
        this.id = id; this.guest = guest; this.room = room; this.stay = stay;
    }
    int id() { return id; }
    Room room() { return room; }
    DateRange stay() { return stay; }
    int total() { return stay.nights() * room.type().nightlyRate; }
}

// Service: coordinates rooms and reservations
class BookingService {
    private final List<Room> rooms;
    private final List<Reservation> reservations = new ArrayList<>();
    private int nextId = 1;
    BookingService(List<Room> rooms) { this.rooms = rooms; }

    private boolean isFree(Room room, DateRange stay) {
        return reservations.stream().noneMatch(r -> r.room().equals(room) && r.stay().overlaps(stay));
    }

    Optional<Reservation> book(String guest, RoomType type, DateRange stay) {
        return rooms.stream()
            .filter(r -> r.type() == type && isFree(r, stay))
            .findFirst()
            .map(r -> {
                Reservation res = new Reservation(nextId++, guest, r, stay);
                reservations.add(res);
                return res;
            });
    }
}

public class Main {
    public static void main(String[] args) {
        BookingService hotel = new BookingService(Arrays.asList(
            new Room("101", RoomType.DOUBLE), new Room("102", RoomType.DOUBLE),
            new Room("201", RoomType.SUITE)));
        String[][] requests = { {"Meera", "DOUBLE", "10", "13"}, {"Arjun", "DOUBLE", "12", "14"},
                                {"Lina", "DOUBLE", "11", "12"}, {"Tom", "DOUBLE", "13", "15"},
                                {"Zoe", "SUITE", "10", "11"} };
        for (String[] q : requests) {
            DateRange stay = new DateRange(Integer.parseInt(q[2]), Integer.parseInt(q[3]));
            System.out.println(q[0] + ": " + hotel.book(q[0], RoomType.valueOf(q[1]), stay)
                .map(r -> "room " + r.room().number() + ", " + "nights " + stay.nights() + ", total " + r.total())
                .orElse("no " + q[1] + " free for " + stay));
        }
        try { new DateRange(5, 5); } catch (IllegalArgumentException e) { System.out.println("Rejected: " + e.getMessage()); }
    }
}
```

```output
Meera: room 101, nights 3, total 13500
Arjun: room 102, nights 2, total 9000
Lina: room 102, nights 1, total 4500
Tom: room 101, nights 2, total 9000
Zoe: room 201, nights 1, total 9000
Rejected: checkOut must be after checkIn
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Start | Nouns from clarified requirements; scan verbs for events |
| Entity | Identity plus changing state; equality by id |
| Value object | Defined by value, immutable; final class with value-based `equals`/`hashCode` |
| Enum | Small closed set; prefer over a boolean that may grow |
| Service | Coordinates several entities; single-entity rules stay on the entity |
| Hidden splits | Book vs copy, movie vs show, room type vs room |
| Hidden entities | Verbs with data: loan, booking, reservation, payment |
| Size | Smallest set that gives every rule a home |

## Quiz

```quiz
[
  {"q": "A library owns three copies of the same title. What is the best modelling choice?", "options": ["One Book class with a count field and a borrowed flag", "A Book type for the title and a BookCopy entity for each physical copy", "Three subclasses of Book", "A static list of titles in LoanService"], "answer": 1, "why": "Each copy has its own state, so it needs its own entity separate from the catalogue title."},
  {"q": "Which of these is best modelled as a value object?", "options": ["Member", "Loan", "BookCopy", "Isbn"], "answer": 3, "why": "An ISBN is defined entirely by its value and never changes."},
  {"q": "The requirement says a member borrows a copy and must return it within 14 days. What does 'borrows' suggest?", "options": ["A Loan entity holding the copy, member and due date", "A borrow() method on Book only", "A Borrower subclass of Member", "Nothing; it is just a verb"], "answer": 0, "why": "The relationship carries data and a lifecycle, so it becomes its own entity."},
  {"q": "You let the IDE generate equals and hashCode for Loan from its copy, member and dueDay fields. What is the hidden risk?", "options": ["Final classes cannot hold references", "The class becomes mutable", "Two distinct loans with identical fields compare equal", "Loans can no longer be stored in a List"], "answer": 2, "why": "Field-based equality is value equality, so an entity modelled that way needs an id, or the default identity equality, to stay distinct."},
  {"q": "A copy can be available or on loan, and the librarian mentions lost copies may come later. What should model the status?", "options": ["A boolean onLoan", "An enum CopyStatus", "A String status", "Subclasses AvailableCopy and OnLoanCopy"], "answer": 1, "why": "An enum is a closed set that grows by one constant, unlike a boolean, and is type-safe, unlike a string."}
]
```
