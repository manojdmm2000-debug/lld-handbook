---
title: Domain Models
importance: High
minutes: 18
summary: What a domain model is, its building blocks (entities, value objects, aggregates, domain services, repositories), and how to build one in an LLD round.
---

> **In one line:** A domain model is a set of classes that represents the business's concepts, rules and vocabulary in code, so the software's structure mirrors how the business actually works.

> **Analogy:** A domain model is like the rulebook and pieces of a board game, as opposed to a photo of the board. The photo (a database schema) shows where everything is right now; the rulebook says which moves are legal, what happens when you land on a square, and who wins. If all you have is the photo, every player has to remember the rules in their head, and sooner or later two players disagree.

A car rental startup built its first version from the database schema: tables `cars`, `customers`, `rentals` became classes with the same columns and foreign-key IDs, and a `RentalService` full of SQL-shaped logic. When the business said "a car can't be booked for overlapping dates", "a rental of 7 days or more gets a weekly rate" and "late returns cost 1.5 times the daily rate per extra day", each rule landed in a different service method, some in a scheduled job, one in a stored procedure. Nobody could point at the code and say "this is how rentals work". A domain model is the place where that answer lives.

## The idea

The domain is the subject area the software serves: car rentals, hospital scheduling, payments. A domain model captures the *concepts* (Car, Rental, RentalPeriod), the *relationships* between them, and the *rules* (no overlaps, weekly rates). The term is used broadly in object-oriented design, and Eric Evans' *Domain-Driven Design* (DDD) gave it a vocabulary that interviewers often use:

| Building block | What it is | Car rental example |
|---|---|---|
| Entity | Object with identity and lifecycle | `Car`, `Rental`, `Customer` |
| Value object | Immutable, defined by its values ([Value Objects vs Entities](#value-objects-vs-entities)) | `RentalPeriod`, `Money` |
| Aggregate | A cluster of objects changed together through one root that guards its invariants | `Car` with its list of rentals |
| Aggregate root | The only entry point into the aggregate | `Car.reserve(period)` |
| Domain service | A rule that doesn't naturally belong to one entity | `PricingPolicy` |
| Repository | Collection-like access to aggregates, hiding storage ([Repository Pattern](#repository-pattern)) | `CarRepository.findByPlate` |
| Domain event | A record that something meaningful happened | `CarReserved`, `CarReturnedLate` |
| Ubiquitous language | Shared vocabulary used by business and code alike | "reserve", "return late", "weekly rate" |

### Aggregates: the most important idea

An aggregate is a consistency boundary. Everything inside it must satisfy its invariants after every operation, and the only way in is through the root. In the car example, "no overlapping rentals" is a rule about one car's rentals, so the `Car` owns them and `Car.reserve` checks the rule before adding one. Nothing else may add a rental directly, which is what makes the rule impossible to bypass.

> **Key insight:** Draw aggregate boundaries around *invariants*, not around nouns that feel related. Ask "which rule must be true immediately after this change?" and put exactly the objects that rule needs inside one aggregate. Everything else is referenced by ID and updated separately, possibly a moment later.

Practical consequences that interviewers probe:

- **One aggregate per transaction** is the usual guideline. Changing a car and a customer in one transaction is a hint that the boundary or the use case is wrong; cross-aggregate updates usually go through domain events.
- **Reference other aggregates by ID.** A `Rental` holds a `customerId`, not a `Customer` object, so loading a car does not drag in customers.
- **Keep aggregates small.** A giant `Customer` aggregate holding every rental, invoice and review causes slow loads and lock contention.

### Domain services and application services

A *domain service* holds a business rule that doesn't belong to one entity, such as a pricing policy that depends on tiers and seasons. An *application service* (sometimes called a use-case service) orchestrates: load the aggregate from a repository, call its method, save it, publish events, handle transactions. Application services contain no business rules; if you find an `if` about rental days in one, that rule probably belongs in the model. This split is what keeps entities from becoming anemic, covered in [Anemic vs Rich Domain Model](#anemic-vs-rich-domain-model).

> **Watch out:** Validation and invariants are not the same. "Email must look like an email" is input validation and can live at the boundary in a DTO. "A car cannot be double-booked" is an invariant that must hold no matter which entry point (API, batch import, admin tool) is used, so it must live inside the model.

### How to build one in an interview

1. **Listen for nouns and verbs.** Nouns with identity become entities; descriptive nouns become value objects; verbs become methods on the object that owns the data ([Identifying Entities](#identifying-entities)).
2. **Find the invariants.** Write them down as sentences: "no overlapping rentals for a car", "a member may hold at most two loans".
3. **Draw aggregate boundaries small.** One aggregate per consistency rule.
4. **Place rules with the data they need.** If a rule needs several aggregates or external policy, use a domain service.
5. **Keep infrastructure out.** No SQL, HTTP or JSON in the model. That makes it testable with plain unit tests.

### Domain model versus data model

A data model is shaped for storage: normalised tables and foreign keys. A domain model is shaped for behaviour. They often look similar, but driving the domain model from the schema tends to produce classes with fields and no rules. A repository and a mapping layer (or an ORM) translate between the two. Large systems also split the model into *bounded contexts*: "Customer" in billing and "Customer" in support can be different classes with different rules, and trying to force one universal model is a common source of complexity.

> **Interview tip:** Before writing code in an LLD round, say your invariants out loud and name the aggregate that guards each one. "Show owns its seats, so `Show.hold(seats)` enforces no double holds." It takes thirty seconds and gives the interviewer a map of your whole design.

## How it works in code

### Before: classes mirroring tables

```java
import java.util.*;

class CarRow { long id; String plate; }
class RentalRow { long id; long carId; int startDay; int endDay; }

public class Main {
    static List<RentalRow> rentals = new ArrayList<>();
    static long nextId = 1;

    static RentalRow book(long carId, int start, int end) {
        RentalRow r = new RentalRow();
        r.id = nextId++; r.carId = carId; r.startDay = start; r.endDay = end;
        rentals.add(r);              // overlap rule lives "somewhere else"
        return r;
    }

    public static void main(String[] args) {
        CarRow car = new CarRow(); car.id = 7; car.plate = "KA01AB1234";
        book(car.id, 10, 14);
        book(car.id, 12, 16);        // overlaps, accepted
        long onCar = rentals.stream().filter(r -> r.carId == car.id).count();
        System.out.println("Rentals on " + car.plate + ": " + onCar);
        int days = 16 - 12;
        System.out.println("Price for second rental: " + days * 1500);
    }
}
```

```output
Rentals on KA01AB1234: 2
Price for second rental: 6000
```

The overlap rule and the pricing rule exist only in people's heads, so a double booking slips through.

### After: a small domain model

```java
import java.util.*;

final class RentalPeriod {                                // value object
    private final int startDay;
    private final int endDay;

    RentalPeriod(int startDay, int endDay) {
        if (endDay <= startDay) throw new IllegalArgumentException("end must be after start");
        this.startDay = startDay;
        this.endDay = endDay;
    }
    int startDay() { return startDay; }
    int endDay() { return endDay; }
    int days() { return endDay - startDay; }
    boolean overlaps(RentalPeriod o) { return startDay < o.endDay && o.startDay < endDay; }

    @Override public boolean equals(Object o) {
        if (!(o instanceof RentalPeriod)) return false;
        RentalPeriod p = (RentalPeriod) o;
        return p.startDay == startDay && p.endDay == endDay;
    }
    @Override public int hashCode() { return 31 * startDay + endDay; }
}

final class Rental {                                       // entity inside the Car aggregate
    private final String id; private final String customerId; private final RentalPeriod period;
    Rental(String id, String customerId, RentalPeriod period) { this.id = id; this.customerId = customerId; this.period = period; }
    String id() { return id; }
    RentalPeriod period() { return period; }
}

final class Car {                                          // aggregate root
    private final String plate;
    private final long dailyRate;
    private final List<Rental> rentals = new ArrayList<>();

    Car(String plate, long dailyRate) { this.plate = plate; this.dailyRate = dailyRate; }

    Rental reserve(String rentalId, String customerId, RentalPeriod period) {
        for (Rental r : rentals) {
            if (r.period().overlaps(period)) {
                throw new IllegalStateException(plate + " already rented for days " + r.period().startDay() + "-" + r.period().endDay());
            }
        }
        Rental rental = new Rental(rentalId, customerId, period);
        rentals.add(rental);
        return rental;
    }
    long dailyRate() { return dailyRate; }
    String plate() { return plate; }
}

class PricingPolicy {                                      // domain service
    long quote(Car car, RentalPeriod p) {
        long rate = car.dailyRate();
        int weeks = p.days() / 7, rest = p.days() % 7;
        return weeks * rate * 6 + rest * rate;             // weekly rate: 7 days for the price of 6
    }
    long lateFee(Car car, int lateDays) { return lateDays * car.dailyRate() * 3 / 2; }
}

class CarRepository {                                      // in-memory stand-in for storage
    private final Map<String, Car> cars = new HashMap<>();
    Car findByPlate(String plate) { return cars.get(plate); }
    void save(Car car) { cars.put(car.plate(), car); }
}

public class Main {
    public static void main(String[] args) {
        CarRepository repo = new CarRepository();
        repo.save(new Car("KA01AB1234", 1500));
        PricingPolicy pricing = new PricingPolicy();

        Car swift = repo.findByPlate("KA01AB1234");
        Rental r1 = swift.reserve("R-1", "C-9", new RentalPeriod(10, 14));
        System.out.println(r1.id() + " for " + r1.period().days() + " days: " + pricing.quote(swift, r1.period()));
        try {
            swift.reserve("R-2", "C-3", new RentalPeriod(12, 16));
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        Rental r3 = swift.reserve("R-3", "C-3", new RentalPeriod(14, 24));
        repo.save(swift);
        System.out.println(r3.id() + " for " + r3.period().days() + " days: " + pricing.quote(swift, r3.period()));
        System.out.println("Late fee for 2 days: " + pricing.lateFee(swift, 2));
    }
}
```

```output
R-1 for 4 days: 6000
Rejected: KA01AB1234 already rented for days 10-14
R-3 for 10 days: 13500
Late fee for 2 days: 4500
```

Each rule now has an obvious home. `RentalPeriod` knows what "overlap" means and refuses impossible ranges. `Car` is the aggregate root that owns its rentals, so the no-overlap invariant is checked every time and can't be bypassed. Pricing needs policy that may change independently of cars (weekly rates, late fees), so it sits in a domain service. A `Rental` refers to the customer by ID instead of holding a `Customer` object, keeping the aggregate small. `CarRepository` loads and saves whole `Car` aggregates and is the only class that would know about storage; none of the domain classes know about databases or HTTP. In a full system an application service would do the orchestration that `main` does here: load, call `reserve`, save, publish a `CarReserved` event.

## Diagram

```mermaid
classDiagram
    class Car {
        <<AggregateRoot>>
        -String plate
        -long dailyRate
        +reserve(rentalId, customerId, period) Rental
        +dailyRate() long
        +plate() String
    }
    class Rental {
        <<Entity>>
        -String id
        -String customerId
        +period() RentalPeriod
    }
    class RentalPeriod {
        <<ValueObject>>
        -int startDay
        -int endDay
        +startDay() int
        +endDay() int
        +overlaps(o) boolean
        +days() int
    }
    class PricingPolicy {
        <<DomainService>>
        +quote(car, p) long
        +lateFee(car, lateDays) long
    }
    class CarRepository {
        <<Repository>>
        +findByPlate(plate) Car
        +save(car)
    }
    Car "1" *-- "*" Rental
    Rental --> RentalPeriod
    PricingPolicy ..> Car
    CarRepository ..> Car
```

The `Car` aggregate owns its rentals and their periods; `PricingPolicy` and `CarRepository` work with the aggregate from outside, and `Rental` refers to customers only by ID.

## When to use it and when not to

| A rich domain model pays off when | Simpler approaches suffice when |
|---|---|
| The business has many interacting rules | The app is mostly CRUD forms over tables |
| Rules change often and must be found quickly | Logic is a thin pass-through to another system |
| Several entry points (API, batch, events) must apply the same rules | A one-off script or report |
| Domain experts and developers need a shared vocabulary | Performance-critical bulk processing better done in SQL |

Trade-off: a domain model takes design effort and mapping work between objects and storage. For simple CRUD, a *transaction script* (one procedure per use case, a pattern also named by Fowler) is often clearer and faster to build. Many real systems mix both: a rich model for the core (bookings, pricing) and plain scripts for supporting features (admin reports).

## Real-world usage

- **Hand-written JDBC repositories**: one repository per aggregate root (`CarRepository` with `findByPlate` and `save`, built on `PreparedStatement`) loads and saves the root together with the rows it owns, matching the DDD rule that only roots are loaded and saved directly.
- **ORMs such as Hibernate** map entities, embedded value objects and aggregate-owned collections (with cascading deletes) onto tables, which is how many Java domain models are persisted.
- **`java.util.EventListener` and `EventObject`**: the JDK's listener convention is the plain-Java way to publish domain events; an aggregate collects events in a list and an application service passes them to registered listeners after saving.
- **Axon Framework** is a Java framework built around DDD aggregates, commands and events, with annotations such as `@Aggregate` and `@CommandHandler`.
- **`java.time.LocalDate` and `java.math.BigDecimal`**: immutable JDK value types that domain models use for dates and amounts instead of raw `int` days or `double` money.

## In an LLD interview

Every LLD problem is secretly a domain modelling exercise:

- **BookMyShow:** `Show` is an aggregate root owning its seat states, so `Show.hold(user, seats)` enforces "no seat held or booked twice". `Booking` is a separate aggregate referencing the show and seats by ID; `PricingPolicy` is a domain service.
- **Library management:** `Member` can be the aggregate enforcing "at most N active loans and no borrowing with unpaid fines", while `BookCopy` owns its availability. A `LendingService` application service coordinates both.
- **Splitwise:** `Group` (or a `Ledger`) is the aggregate whose invariant is that balances sum to zero; `Expense` and `Money` are inside or referenced by ID, and settlement simplification is a domain service.

**What to say:** "I start from the business rules and write them as invariants. Each invariant gets an aggregate root that owns the data the rule needs and is the only way to change it. Values like Money and DateRange are immutable final classes; rules that span aggregates or depend on changing policy go into domain services; repositories load and save whole aggregates. Application services just orchestrate, and nothing in the model knows about HTTP or SQL."

**Red flags interviewers notice:**

- Classes that mirror tables with getters and setters and a "Manager" holding all the logic.
- One huge aggregate containing everything, or no aggregate boundaries at all.
- Business rules inside controllers or repositories.
- Object references across aggregates that make every load pull in the whole database.

## Common mistakes

- **Deriving the model from the schema.** Tables-as-classes produce data holders with no behaviour. Fix: start from the rules and verbs.
- **Huge aggregates.** Putting every rental, customer and invoice under one root causes contention and slow loads. Fix: one aggregate per invariant.
- **Holding object references across aggregates.** `Rental` holding a full `Customer` drags in another aggregate. Fix: refer by ID.
- **Leaking infrastructure into the model.** ORM mapping annotations are a pragmatic compromise many teams accept, but SQL strings, HTTP clients or JSON in domain classes are not. Fix: keep those in adapters and repositories.
- **Turning everything into a domain service.** If every rule is in a service, the entities become anemic. Fix: services only for rules that truly span objects.
- **Ignoring the business vocabulary.** Calling it `processRecord()` when the business says "reserve" makes code and conversation drift apart. Fix: name classes and methods with the ubiquitous language.

## Interview questions

**Q: What is a domain model?**
A set of classes representing the business's concepts and rules in code: entities, value objects and the operations on them. It aims to make the structure of the code match how domain experts describe the business.

**Q: What is an aggregate and why does it matter?**
A cluster of related objects treated as one unit for changes, accessed only through its root. The root enforces invariants that span the cluster, like no overlapping rentals for a car. Transactions typically modify one aggregate at a time.

**Q: When do you use a domain service instead of an entity method?**
When a rule doesn't naturally belong to a single entity or value object: it spans several aggregates or depends on a policy that varies independently, like pricing tiers. Keep domain services stateless and in the domain's language.

**Q: What is the difference between a domain service and an application service?**
A domain service contains business rules that don't fit one entity. An application service orchestrates a use case: loads aggregates, calls domain methods, saves, publishes events and manages transactions, without containing business rules itself.

**Q: How does a domain model differ from a data model?**
A data model is optimised for storage, normalisation and queries. A domain model is optimised for expressing behaviour and rules. A repository and mapping layer translate between them.

**Q: What is ubiquitous language?**
A DDD term for a shared vocabulary between developers and domain experts, used consistently in conversation, documentation and code. Class and method names like `reserve` and `RentalPeriod` come straight from it.

**Q: Is a domain model always worth it?**
No. For simple CRUD or thin integration layers, a transaction script or plain service is simpler. The model earns its keep when rules are numerous, change frequently, and must be applied consistently across entry points.

**Q: Follow-up: reserving a car must also increase the customer's loyalty points. Do you put both in one transaction?**
Usually not. Car and Customer are separate aggregates, so `Car.reserve` succeeds on its own and raises a `CarReserved` event; a handler then updates loyalty points in a separate transaction. Loyalty is allowed to be eventually consistent, while the no-overlap rule stays strictly consistent inside the car aggregate.

**Q: Follow-up: two requests try to reserve the same car for overlapping dates at the same moment. How does the model stay correct?**
The invariant check inside `Car.reserve` is only safe if two updates to the same aggregate can't both commit. Use optimistic locking with a version column on the car (or a lock per aggregate), so the second save fails and is retried, re-running the check against the first reservation.

## Practice

Model the core of a library's lending rules. A `Member` aggregate must enforce: at most two active loans, and no new loans while the member has unpaid fines. A `Loan` records a copy ID and due day; a `FinePolicy` domain service charges 10 per day late. `Member.returnCopy(copyId, today, policy)` closes the loan and adds any fine; `payFines()` clears them. Demonstrate a third loan being refused, a late return creating a fine, and borrowing blocked until the fine is paid.

**Hint:** Keep the loans and the fine balance inside `Member`, so both rules can be checked in one method.

<details>
<summary>Show solution</summary>

Both rules depend only on the member's own loans and fines, so `Member` is the aggregate root that owns that data and checks it on every borrow. The fine amount is policy that may change independently, so it lives in a stateless domain service passed in when needed.

```java
import java.util.*;

final class Loan {                                         // value object inside Member
    private final String copyId;
    private final int dueDay;
    Loan(String copyId, int dueDay) { this.copyId = copyId; this.dueDay = dueDay; }
    String copyId() { return copyId; }
    int dueDay() { return dueDay; }
    @Override public boolean equals(Object o) {
        return o instanceof Loan && ((Loan) o).copyId.equals(copyId) && ((Loan) o).dueDay == dueDay;
    }
    @Override public int hashCode() { return 31 * copyId.hashCode() + dueDay; }
}

class FinePolicy {                                         // domain service
    long fineFor(Loan loan, int returnDay) { return Math.max(0, returnDay - loan.dueDay()) * 10L; }
}

final class Member {                                       // aggregate root
    private static final int MAX_LOANS = 2;
    private final String id;
    private final Map<String, Loan> activeLoans = new LinkedHashMap<>();
    private long unpaidFines;

    Member(String id) { this.id = id; }

    void borrow(String copyId, int today) {
        if (unpaidFines > 0) throw new IllegalStateException(id + " has unpaid fines of " + unpaidFines);
        if (activeLoans.size() >= MAX_LOANS) throw new IllegalStateException(id + " already has " + MAX_LOANS + " loans");
        activeLoans.put(copyId, new Loan(copyId, today + 14));
    }

    void returnCopy(String copyId, int today, FinePolicy policy) {
        Loan loan = activeLoans.remove(copyId);
        if (loan == null) throw new IllegalArgumentException(id + " did not borrow " + copyId);
        unpaidFines += policy.fineFor(loan, today);
    }

    void payFines() { unpaidFines = 0; }

    String summary() { return id + " loans=" + activeLoans.keySet() + " fines=" + unpaidFines; }
}

public class Main {
    static void attempt(String label, Runnable action) {
        try {
            action.run();
            System.out.println(label + ": ok");
        } catch (RuntimeException e) {
            System.out.println(label + ": rejected (" + e.getMessage() + ")");
        }
    }

    public static void main(String[] args) {
        Member meera = new Member("M-1");
        FinePolicy fines = new FinePolicy();

        attempt("borrow C-1", () -> meera.borrow("C-1", 1));
        attempt("borrow C-2", () -> meera.borrow("C-2", 1));
        attempt("borrow C-3", () -> meera.borrow("C-3", 2));
        attempt("return C-1 on day 18", () -> meera.returnCopy("C-1", 18, fines));
        System.out.println(meera.summary());
        attempt("borrow C-3", () -> meera.borrow("C-3", 18));
        meera.payFines();
        attempt("borrow C-3 after paying", () -> meera.borrow("C-3", 18));
        System.out.println(meera.summary());
    }
}
```

```output
borrow C-1: ok
borrow C-2: ok
borrow C-3: rejected (M-1 already has 2 loans)
return C-1 on day 18: ok
M-1 loans=[C-2] fines=30
borrow C-3: rejected (M-1 has unpaid fines of 30)
borrow C-3 after paying: ok
M-1 loans=[C-2, C-3] fines=0
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Domain model | Business concepts and rules as code |
| Building blocks | Entity, value object, aggregate, domain service, repository, event |
| Aggregate root | Single entry point guarding invariants |
| Boundaries | Drawn around invariants; reference other aggregates by ID |
| Transactions | One aggregate per transaction; events for the rest |
| Services | Domain service holds rules; application service orchestrates |
| Purity | No SQL, HTTP or JSON in the model |
| Alternative | Transaction script for simple CRUD |

## Quiz

```quiz
[
  {"q": "Where should the rule 'a car cannot have overlapping rentals' be enforced?", "options": ["In the REST controller", "In the Car aggregate root's reserve method", "In a nightly batch job", "In the RentalPeriod DTO"], "answer": 1, "why": "The aggregate root owns the rentals and is the only way to add one, so it can always enforce the invariant."},
  {"q": "A Rental needs to know its customer. What is usually best across aggregate boundaries?", "options": ["Hold the full Customer object graph", "Copy every customer field into Rental", "Make Customer a static field", "Refer to the customer by ID"], "answer": 3, "why": "Referencing by ID keeps aggregates small and independently loadable."},
  {"q": "Which belongs in a domain service rather than an entity?", "options": ["A pricing policy that depends on tiers and changes independently of cars", "Checking that an end day is after a start day", "Returning a car's plate number", "Storing a rental's ID"], "answer": 0, "why": "Policies spanning objects or varying independently fit a stateless domain service."},
  {"q": "An application service method contains `if (days >= 7) price = rate * 6 * weeks ...`. What is wrong?", "options": ["Application services cannot use if statements", "Nothing, this is the right place", "A business rule has leaked out of the domain model into orchestration code", "Pricing must be in the repository"], "answer": 2, "why": "Application services should orchestrate; pricing rules belong in the model or a domain service."},
  {"q": "Reserving a car should also award loyalty points to the Customer aggregate. What is the usual DDD approach?", "options": ["Update both aggregates in one big transaction", "Raise a CarReserved event and update loyalty points in a separate handler", "Store loyalty points inside the Car", "Let the controller update both tables with SQL"], "answer": 1, "why": "One aggregate per transaction; cross-aggregate effects are handled through events with eventual consistency."}
]
```
