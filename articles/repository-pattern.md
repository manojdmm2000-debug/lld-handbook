---
title: Repository Pattern
importance: High
minutes: 16
summary: How a repository hides storage behind a collection-like interface so business code never touches maps, SQL or ORM details, with library and hotel examples.
---

> **In one line:** A repository is an object that looks like an in-memory collection of domain objects (add, find, remove) and hides how and where those objects are actually stored.

> **Analogy:** A library's front desk is a repository. You ask for "books by Fowler that are on the shelf" and the librarian hands them over; whether they came from the open stacks, the basement archive or another branch is not your concern. The analogy breaks if the librarian starts deciding who is allowed to borrow: that is a rule, and a repository should only find and store, never decide.

Imagine a library system where the loan service needs to find a book, check that it is not already on loan, and mark it borrowed. In the first version, `LoanService` has a `HashMap<String, Book>` field and loops over it to find books by author. Then the team moves to PostgreSQL, and every service that touched that map has to be rewritten with JDBC calls and SQL strings mixed into the loan rules. Unit tests now need a database. The Repository pattern draws a line so that business code talks to "the shelf of books" and never to the storage technology.

## The idea

Martin Fowler's *Patterns of Enterprise Application Architecture* (2002) describes a repository as mediating between the domain and data mapping layers, acting like an in-memory collection of domain objects. In Domain-Driven Design (DDD), Eric Evans gives each **aggregate root** (a cluster of objects treated as one consistency unit, like an `Order` with its lines) its own repository.

### The pieces

| Piece | Role |
|---|---|
| **Repository interface** | Declares operations in domain language: `findById`, `findAvailable`, `save`. Lives with the domain code. |
| **Implementation** | Knows the storage: a `HashMap`, JDBC, JPA, a REST API, a file. Lives in the infrastructure layer. |
| **Client (service)** | Depends only on the interface. Receives an implementation via constructor injection. |

This is the [Dependency Inversion Principle](#dependency-inversion-principle-dip) applied to persistence: the high-level loan policy owns the abstraction, and the low-level storage detail implements it. The compile-time arrow points from the JDBC class to the domain interface, never the other way.

> **Key insight:** The test of a good repository interface is that you could read it aloud to a librarian. `findAvailable()` and `findByAuthor(author)` pass; `executeQuery(sql)` or `findByColumnStatus(int)` fail. If the interface speaks storage, the abstraction has already leaked.

### What belongs in a repository and what does not

A repository answers questions and stores results. It does not make decisions.

- **In:** loading by id, finding by meaningful criteria, saving, removing, paging, generating ids (if storage owns sequences), mapping rows to fully assembled domain objects.
- **Out:** "is this member allowed to borrow?", "apply a late fee", "send a reminder email". Those are business rules and belong in a service or the entity itself.

The line can feel blurry with queries such as "find reservations overlapping these dates". That is still a query: the repository returns the clashes, and the service decides that a clash means "reject". Keeping the decision out of the repository means a different policy (allow overbooking by 5%, say) changes service code only.

### Collection-style versus persistence-style

There are two common flavours of repository interface:

- **Collection-oriented:** `add(order)` once, then mutate the object and rely on a unit of work to detect changes and flush them. JPA with a managed `EntityManager` works this way.
- **Persistence-oriented:** call `save(order)` explicitly after every change. Spring Data's `CrudRepository.save` and hand-written in-memory repositories work this way.

Both are valid. The persistence-oriented style is easier to reason about in interviews because every write is visible in the code.

### Repository vs DAO

These terms are often used interchangeably, and in many codebases the difference is blurry. A useful distinction for interviews:

| | DAO (Data Access Object) | Repository |
|---|---|---|
| Vocabulary | Table-oriented: `insertRow`, `updateBookTable` | Domain-oriented: `findAvailable`, `save(book)` |
| Granularity | Often one per table | One per aggregate root |
| Returns | Often raw records or DTOs | Domain objects, fully assembled |
| Mental model | "Talk to the database" | "A collection of books" |

A repository may use one or more DAOs internally. Spring Data blurs the line further: you declare `interface BookRepository extends JpaRepository<Book, String>` and Spring generates the implementation, including query methods derived from names like `findByAuthor`.

> **Interview tip:** When the interviewer says "assume a database", do not write SQL. Declare a repository interface with three or four domain-named methods, implement it with a `HashMap`, and say "in production this would be a JPA or JDBC implementation behind the same interface". That shows design sense and keeps your code runnable.

## How it works in code

### Before: storage details inside the service

```java
class LoanService {
    private final Map<String, Book> books = new HashMap<>();   // storage leaks in

    void borrow(String id) {
        Book book = books.get(id);
        if (book == null) throw new IllegalArgumentException("No book " + id);
        if (book.onLoan()) throw new IllegalStateException("already on loan");
        books.put(id, book.markLoaned());
    }

    List<Book> booksBy(String author) {           // query logic mixed with business logic
        List<Book> result = new ArrayList<>();
        for (Book b : books.values()) if (b.author().equals(author)) result.add(b);
        return result;
    }
}
```

The service owns the data structure, so it cannot be tested with different data setups easily, cannot share data with other services (a `ReturnService` would need its own copy), and must be rewritten when storage changes.

### After: a repository interface and an in-memory implementation

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        BookRepository repo = new InMemoryBookRepository();
        repo.save(new Book("B1", "The Pragmatic Programmer", "Hunt", false));
        repo.save(new Book("B2", "Refactoring", "Fowler", false));
        repo.save(new Book("B3", "Patterns of Enterprise Application Architecture", "Fowler", false));

        LoanService loans = new LoanService(repo);
        loans.borrow("B2");
        System.out.println("By Fowler: " + ids(repo.findByAuthor("Fowler")));
        System.out.println("Available: " + ids(repo.findAvailable()));
        try {
            loans.borrow("B2");
        } catch (IllegalStateException e) {
            System.out.println("Error: " + e.getMessage());
        }
        System.out.println("B9 exists? " + repo.findById("B9").isPresent());
    }
    static List<String> ids(List<Book> books) { return books.stream().map(Book::id).toList(); }
}

record Book(String id, String title, String author, boolean onLoan) {
    Book markLoaned() { return new Book(id, title, author, true); }
}

// Collection-like contract, written in domain words. The service depends on this.
interface BookRepository {
    void save(Book book);
    Optional<Book> findById(String id);
    List<Book> findByAuthor(String author);
    List<Book> findAvailable();
}

// A HashMap plays the database. A JDBC or JPA version can replace it later.
class InMemoryBookRepository implements BookRepository {
    private final Map<String, Book> table = new LinkedHashMap<>();

    public void save(Book book) { table.put(book.id(), book); }
    public Optional<Book> findById(String id) { return Optional.ofNullable(table.get(id)); }
    public List<Book> findByAuthor(String author) {
        return table.values().stream().filter(b -> b.author().equals(author)).toList();
    }
    public List<Book> findAvailable() {
        return table.values().stream().filter(b -> !b.onLoan()).toList();
    }
}

// Business logic. No maps, no SQL, no idea where books are stored.
class LoanService {
    private final BookRepository books;
    LoanService(BookRepository books) { this.books = books; }

    void borrow(String id) {
        Book book = books.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("No book " + id));
        if (book.onLoan()) throw new IllegalStateException(book.title() + " is already on loan");
        books.save(book.markLoaned());
        System.out.println("Borrowed: " + book.title());
    }
}
```

```output
Borrowed: Refactoring
By Fowler: [B2, B3]
Available: [B1, B3]
Error: Refactoring is already on loan
B9 exists? false
```

What the design buys you:

- `LoanService` reads like the business rule it implements. There is no `Map`, no loop, no SQL.
- Swapping to a database means writing `JdbcBookRepository implements BookRepository` and changing one line of wiring. `LoanService` is untouched.
- Tests can pass the in-memory implementation pre-loaded with exactly the books a test needs. A hand-written working implementation like this is called a **fake**, and it is often better than a mocking library because it behaves like real storage.
- `findById` returns `Optional<Book>`, so "not found" is part of the contract instead of a surprise `null`.
- Query methods have names that describe intent. If `findAvailable` later needs an index or a SQL `WHERE` clause, only the implementation changes.

> **Watch out:** `toList()` (Java 16+) returns an unmodifiable list, so callers cannot add to the repository's results and expect it to persist. If your implementation returned the live `table.values()` collection instead, a caller could remove books from storage without ever calling the repository.

### The Spring Data version

In Spring Boot you rarely write the implementation. This snippet is not runnable here:

```java
@Entity
class Book { @Id String id; String title; String author; boolean onLoan; /* getters */ }

interface BookRepository extends JpaRepository<Book, String> {
    List<Book> findByAuthor(String author);        // query derived from the method name
    List<Book> findByOnLoanFalse();
}

@Service
class LoanService {
    private final BookRepository books;
    LoanService(BookRepository books) { this.books = books; }
}
```

The service code looks the same as our hand-written version, which is the point. Spring parses `findByOnLoanFalse` at startup and builds the query, so a typo in a property name fails fast when the application context starts.

### Keeping query methods under control

A common pressure is to add one method per screen: `findByAuthorAndYearAndGenreAndAvailable`. Two healthy alternatives exist. One is to pass a criteria object, which is the [Specification Pattern](#specification-pattern). The other is to separate read models (simple query objects for screens and reports) from repositories used for writes, an idea known as CQRS (Command Query Responsibility Segregation). Both stop the interface from growing without limit.

## Diagram

```mermaid
classDiagram
    class LoanService {
        +borrow(id)
    }
    class BookRepository {
        <<interface>>
        +save(book)
        +findById(id) Optional
        +findByAuthor(author) List
        +findAvailable() List
    }
    class InMemoryBookRepository
    class Book {
        +markLoaned() Book
    }
    LoanService --> BookRepository : depends on
    BookRepository <|.. InMemoryBookRepository
    BookRepository ..> Book : stores and returns
```

The service points only at the interface, so storage implementations (a future `JdbcBookRepository`, for example) can be swapped without the business code noticing.

## When to use it and when not to

| Use a repository when | Skip or simplify when |
|---|---|
| Business rules should not depend on storage technology | The app is a thin CRUD screen over tables with no rules; a DAO or direct query is fine |
| You want fast unit tests with in-memory fakes | You are writing a one-off script or report query |
| You model aggregates in DDD style | Heavy reporting needs joins across many tables; use dedicated query code instead |
| Storage may change (database migration, caching, remote API) | The framework already gives you a repository and you are just wrapping it again |

Trade-offs: an extra interface and class per aggregate, and the risk of a leaky abstraction where repository methods return lazy ORM proxies that explode outside a transaction, or accept SQL fragments. A repository that exposes `executeQuery(String sql)` is not hiding anything. Another cost is performance blindness: a clean `findByAuthor` can hide an N+1 query problem (one query for the list, then one per item for related data), so check the generated SQL for hot paths.

## Real-world usage

- **Spring Data:** `CrudRepository`, `ListCrudRepository`, `PagingAndSortingRepository` and `JpaRepository` are repository interfaces; Spring generates implementations at runtime, including derived queries from method names and `@Query` methods.
- **Spring stereotype:** the `@Repository` annotation marks persistence classes and enables translation of vendor-specific exceptions into Spring's `DataAccessException` hierarchy.
- **Jakarta Data (Jakarta EE 11):** a standard `@Repository` annotation and interfaces such as `CrudRepository` and `BasicRepository`, bringing the Spring Data style to the Jakarta platform.
- **JPA `EntityManager`:** often wrapped by repositories; it acts as the unit of work and identity map behind them.
- **Micronaut Data** generates repository implementations at compile time from interfaces, avoiding runtime reflection.

## In an LLD interview

Almost every LLD problem with stored entities has repositories, even if you only sketch them.

- **Library management:** `BookRepository` and `MemberRepository`; `LoanService` asks for the book and member, applies borrowing limits, then saves. Interviewers check that the borrowing limit is not hidden in the repository.
- **Hotel booking:** `ReservationRepository.findOverlapping(roomId, checkIn, checkOut)` supplies clashing bookings; `BookingService` decides to reject. The half-open date range (checkout day can be the next check-in) is a classic probe.
- **Parking lot or cab booking:** `SpotRepository.findFreeByType(type)` or `DriverRepository.findAvailableNear(location)` keep lookup logic swappable, so an in-memory map today can become a geo-index tomorrow.

**What to say:** "I will put persistence behind repository interfaces named in domain terms, one per aggregate, and implement them in memory for this exercise. Services depend on the interfaces through constructor injection, so swapping to a database changes only the wiring. Repositories find and save; they do not make business decisions. If the number of query methods grows, I would move to specifications or a separate read model."

**Red flags interviewers notice:**

- Services holding raw `HashMap` fields for entities, shared through static globals.
- Repository methods that contain business rules, such as `borrowIfAllowed()`.
- A repository for every table, including child entities that should only change through their aggregate root.
- SQL strings or JDBC types appearing in service code.

## Common mistakes

- **Generic repository for everything.** A single `Repository<T>` with `findAll()` and `query(String)` loses the domain vocabulary and leaks query languages to callers. Fix: typed repositories per aggregate with intent-named methods.
- **Business logic inside the repository.** "Mark as borrowed if not already on loan" is a rule. Fix: put it in the service or the `Book` entity and keep `save()` dumb.
- **One repository per table instead of per aggregate.** A separate `OrderLineRepository` lets callers change lines without the order enforcing its invariants. Fix: load and save lines through `OrderRepository`.
- **Returning mutable internal collections.** Handing back the live `Map.values()` lets callers bypass `save`. Fix: return copies or unmodifiable lists.
- **Leaking persistence types.** Returning a `ResultSet` or accepting a JPA `CriteriaQuery` ties every caller to that technology. Fix: accept and return domain types or specifications.
- **Unbounded `findAll`.** It works in tests and runs out of memory on a million rows. Fix: paging or purpose-specific queries.

## Interview questions

**Q: What problem does the Repository pattern solve?**
It decouples business logic from data storage. Services depend on a collection-like interface with domain-named methods, while the implementation handles maps, SQL or remote calls. This keeps rules readable, lets storage change, and makes testing with in-memory fakes easy.

**Q: How is a repository different from a DAO?**
A DAO is usually table-centric and speaks in rows and columns. A repository is domain-centric, works per aggregate root, and returns fully formed domain objects. In practice a repository may use DAOs internally, and many teams use the words loosely.

**Q: Where does the repository interface live, and why?**
With the domain or business layer, not with the database code. The business layer owns the contract it needs, and infrastructure implements it. That is dependency inversion, and it keeps the arrows pointing from details toward policy.

**Q: Should a repository have a findAll method?**
Only if callers really need every record, which is rare in production. Unbounded `findAll` on a large table can exhaust memory. Prefer purpose-specific queries with paging or criteria.

**Q: How do repositories help with unit testing?**
You inject an in-memory implementation seeded with test data. Tests run in milliseconds, need no database, and verify the business rule in isolation. Integration tests then check the real implementation separately, ideally against the same contract tests the fake passes.

**Q: How do repositories relate to Unit of Work?**
Repositories load and register objects; a [Unit of Work](#unit-of-work) tracks which of them changed and commits all the changes in one transaction. In JPA, the `EntityManager` plays the unit of work role behind Spring Data repositories.

**Q: Why one repository per aggregate root rather than per entity?**
The aggregate root guards invariants for everything inside it, such as an order total matching its lines. If child entities have their own repositories, code can change them directly and skip those checks. One repository per root forces all changes through the object that enforces the rules.

**Q: Follow-up: two librarians call `borrow("B2")` at the same time against a real database. Your service does find, check, save. What breaks and how do you fix it?**
Both can read `onLoan = false` and both save, so the book is lent twice. Fix it with optimistic locking (a version column, JPA `@Version`, so the second save fails), a conditional update such as `UPDATE ... WHERE id = ? AND on_loan = false` that reports affected rows, or a pessimistic row lock. The repository exposes the mechanism; the service handles the failure.

**Q: Follow-up: reads are slow, so you want a cache. Where does it go without touching `LoanService`?**
Wrap the real repository in a `CachingBookRepository` that implements the same interface, which is the [Decorator](#decorator) pattern. It serves `findById` from the cache and invalidates on `save`. Wiring changes; business code does not.

## Practice

Design the storage side of a hotel booking system. A `BookingService` must accept a booking for a room and date range only if it does not overlap an existing reservation for that room. A guest checking out on the 13th must not block a guest checking in on the 13th. Also support "list all reservations for a room" and "list all reservations for a guest". Keep storage in memory but design it so a database can replace it later.

**Hint:** Treat date ranges as half-open `[checkIn, checkOut)` and let the repository return clashes while the service decides what a clash means.

<details>
<summary>Show solution</summary>

`ReservationRepository` speaks booking language, including an overlap query. Two half-open ranges overlap when each starts before the other ends. `BookingService` validates input, asks for clashes, and owns the decision to reject, so a future overbooking policy would change only the service.

```java
import java.time.LocalDate;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        ReservationRepository repo = new InMemoryReservationRepository();
        BookingService bookings = new BookingService(repo);

        bookings.book("R101", "Asha", LocalDate.of(2026, 3, 10), LocalDate.of(2026, 3, 13));
        bookings.book("R101", "Ravi", LocalDate.of(2026, 3, 12), LocalDate.of(2026, 3, 14)); // overlaps
        bookings.book("R101", "Meera", LocalDate.of(2026, 3, 13), LocalDate.of(2026, 3, 15)); // checkout day is free
        bookings.book("R102", "Ravi", LocalDate.of(2026, 3, 12), LocalDate.of(2026, 3, 14));

        System.out.println("R101 bookings: " + repo.findByRoom("R101").stream().map(Reservation::guest).toList());
        System.out.println("Ravi: " + repo.findByGuest("Ravi").stream().map(Reservation::roomId).toList());
    }
}

record Reservation(String id, String roomId, String guest, LocalDate checkIn, LocalDate checkOut) {}

// Domain-language contract. The overlap query is a query; rejecting is a business rule.
interface ReservationRepository {
    void save(Reservation r);
    List<Reservation> findByRoom(String roomId);
    List<Reservation> findByGuest(String guest);
    List<Reservation> findOverlapping(String roomId, LocalDate checkIn, LocalDate checkOut);
    String nextId();
}

class InMemoryReservationRepository implements ReservationRepository {
    private final Map<String, Reservation> rows = new LinkedHashMap<>();
    private int seq = 0;

    public void save(Reservation r) { rows.put(r.id(), r); }
    public List<Reservation> findByRoom(String roomId) {
        return rows.values().stream().filter(r -> r.roomId().equals(roomId)).toList();
    }
    public List<Reservation> findByGuest(String guest) {
        return rows.values().stream().filter(r -> r.guest().equals(guest)).toList();
    }
    public List<Reservation> findOverlapping(String roomId, LocalDate in, LocalDate out) {
        // half-open ranges [checkIn, checkOut): a checkout day can be someone else's check-in day
        return findByRoom(roomId).stream()
                .filter(r -> r.checkIn().isBefore(out) && in.isBefore(r.checkOut())).toList();
    }
    public String nextId() { return "RES-" + (++seq); }
}

class BookingService {
    private final ReservationRepository reservations;
    BookingService(ReservationRepository reservations) { this.reservations = reservations; }

    void book(String roomId, String guest, LocalDate in, LocalDate out) {
        if (!in.isBefore(out)) throw new IllegalArgumentException("check-out must be after check-in");
        List<Reservation> clashes = reservations.findOverlapping(roomId, in, out);
        if (!clashes.isEmpty()) {
            System.out.println("Rejected " + guest + " for " + roomId + ": clashes with " + clashes.get(0).id());
            return;
        }
        Reservation r = new Reservation(reservations.nextId(), roomId, guest, in, out);
        reservations.save(r);
        System.out.println("Booked " + r.id() + " " + guest + " " + roomId + " " + in + " to " + out);
    }
}
```

```output
Booked RES-1 Asha R101 2026-03-10 to 2026-03-13
Rejected Ravi for R101: clashes with RES-1
Booked RES-2 Meera R101 2026-03-13 to 2026-03-15
Booked RES-3 Ravi R102 2026-03-12 to 2026-03-14
R101 bookings: [Asha, Meera]
Ravi: [R102]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Collection-like interface over storage, in domain words |
| Interface lives | In the domain layer; implementation in infrastructure |
| Granularity | One per aggregate root, not per table |
| Responsibility | Find and store; never decide business rules |
| Testing | In-memory fake beats a database in unit tests |
| Spring Data | `JpaRepository` generates implementations from method names |
| Concurrency | Find-check-save races; use `@Version` or conditional updates |
| Growth control | Specifications or separate read queries instead of method explosion |

## Quiz

```quiz
[
  {"q": "Which method name best fits a repository rather than a DAO?", "options": ["insertIntoBooksTable", "findAvailable", "executeSql", "updateRowById"], "answer": 1, "why": "Repositories use domain vocabulary describing intent, not table operations."},
  {"q": "LoanService depends on BookRepository. Where should the BookRepository interface be defined?", "options": ["In the JDBC driver package", "Next to the SQL scripts", "In the domain or business layer", "In the web controller package"], "answer": 2, "why": "The business layer owns the abstraction it needs and infrastructure implements it."},
  {"q": "Why is an in-memory repository useful in unit tests?", "options": ["It behaves like storage but needs no database, so tests are fast and isolated", "It automatically generates SQL", "It removes the need for any assertions", "It makes production code faster"], "answer": 0, "why": "A fake repository gives realistic behaviour with no external dependencies."},
  {"q": "A team adds a separate OrderLineRepository so screens can edit lines directly. What is the main risk?", "options": ["Queries become slower", "Spring cannot generate the implementation", "It needs a second database", "Lines can change without the Order enforcing its invariants, such as the total"], "answer": 3, "why": "Repositories belong to aggregate roots so every change passes through the object that guards the rules."},
  {"q": "You need caching for BookRepository.findById without changing LoanService. Which approach fits best?", "options": ["Add a static HashMap inside LoanService", "Wrap the repository in a caching class that implements the same interface", "Make Book a singleton", "Move the cache into the controller"], "answer": 1, "why": "A decorator implementing BookRepository adds caching transparently, so callers are unaffected."}
]
```
