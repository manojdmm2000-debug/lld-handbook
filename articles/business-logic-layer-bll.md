---
title: Business Logic Layer (BLL)
importance: High
minutes: 19
summary: What belongs in the business logic layer, how to keep it free of UI and database details, and how to tell a rule from plumbing, using an e-commerce checkout.
---

> **In one line:** The business logic layer (BLL) is the part of an application that holds the rules of the business, such as prices, eligibility, limits and workflows, kept separate from how data is shown and how it is stored.

> **Analogy:** A bank's rulebook says who may open an account, what overdraft fee applies and when a loan is approved. The branch counter, the mobile app and the phone banking line all follow the same rulebook; none of them writes its own. The vault (storage) just keeps the money. The analogy breaks in one way: a paper rulebook can be read by every clerk and still be ignored, while a well-built BLL is the only path to a change, so ignoring it is impossible.

An online electronics shop has a checkout page, a mobile app and a "buy again" email link. The rule "the BIG20 coupon needs a subtotal of at least 4000" was first written in the web page's JavaScript, then copied into the mobile app, then into a stored procedure for the email flow. Finance changes the threshold to 5000 and two of the three copies get updated. Customers on mobile now get a discount they should not. The business logic layer exists so that rules like this live in exactly one place, written in ordinary code that every channel calls.

## The idea

The term comes from the classic three-tier model: presentation layer, business logic layer, data access layer (DAL). [Layered Architecture](#layered-architecture) explains the stack as a whole; this topic zooms into the middle layer and asks what should and should not be in it. Other names for roughly the same thing are the domain layer, the service layer, or (in hexagonal and clean architectures) the core.

### What is a business rule?

A quick test: **would a business person recognise it and care if it changed?**

| Business logic (BLL) | Not business logic |
|---|---|
| GST is 18% of the discounted price | Converting a request body from JSON |
| A coupon needs a minimum subtotal | Retrying a failed database connection |
| You cannot buy more than is in stock | Choosing a CSS colour for an error |
| Gold members get free shipping | Mapping a row to an object |
| An order can be cancelled only before dispatch | Writing a log line |

If a rule changes because the business changed, it belongs in the BLL. If it changes because technology changed (new database, new UI framework), it belongs elsewhere.

> **Key insight:** Separate the *rule* from its *parameters*. "A coupon has a minimum subtotal" is a rule and lives in code. "BIG20 needs 4000" is a parameter and can live in data the BLL reads. Then finance can change the number without a deploy, while the rule itself stays tested and in one place.

### Kinds of business logic

It helps to name the kinds, because each has a natural home:

- **Validation rules** about a single object ("check-out must be after check-in"): on the entity or value object itself, often in its constructor.
- **Calculations** (tax, fees, refunds): on the entity if they use only its own data, or in a domain service such as `PricingService` if they combine several objects.
- **Rules across many objects** ("no two bookings for one room may overlap"): in a service that can see all of them, backed by the database for concurrency.
- **Workflows and state transitions** ("pending, then paid, then shipped; only pending orders can be cancelled"): on the entity as guarded methods, or a [State](#state) object when transitions multiply.

### What the BLL looks like inside

There are two common styles, and both are legitimate:

| Style | Shape | Fits |
|---|---|---|
| **Transaction script** | One service method per use case, procedural steps inside | Simple domains, mostly CRUD with a few rules |
| **Domain model** | Rules live on rich entities and value objects; services coordinate | Complex domains with many interacting rules (see [Anemic vs Rich Domain Model](#anemic-vs-rich-domain-model)) |

Most real systems start as transaction scripts and move rules onto entities as complexity grows. Either way, the defining property of the BLL is the same: **it does not depend on presentation or storage technology**. It talks to the data access layer through interfaces or simple DAO objects, and to the presentation layer only through return values and exceptions.

### Boundaries in practice

- **Inputs** are plain values or command objects, never HTTP request objects or form widgets.
- **Outputs** are domain results (a `Quote`) or domain exceptions (`CheckoutException`), never HTML, status codes or JSON.
- **Data access** goes through objects such as `ProductDao` that return domain objects. The BLL does not build SQL.
- **Constants with business meaning** (`GST_PERCENT`, coupon thresholds) are named and live here, or in data the BLL reads, not as magic numbers in the UI.
- **Transactions** are usually started at the BLL's use-case methods, because a business operation is the unit that must fully succeed or fully fail.

> **Watch out:** Validation in the front end is not business logic, it is user experience. Any client that skips the UI (a script, a partner integration, a modified app) also skips the check. Keep the front-end check for fast feedback, and enforce the same rule again in the BLL.

## How it works in code

A checkout quote with stock checks, coupon eligibility and tax. The presentation layer is just `show()`, and the data access layer is two small DAOs over maps.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        // Data access layer (in memory)
        ProductDao products = new ProductDao(Arrays.asList(
                new Product("kbd", "Keyboard", 2500, 5),
                new Product("mouse", "Mouse", 800, 0),
                new Product("cable", "USB-C cable", 300, 20)));
        CouponDao coupons = new CouponDao(Arrays.asList(new Coupon("SAVE10", 10, 0), new Coupon("BIG20", 20, 4000)));

        // Business logic layer
        CheckoutService checkout = new CheckoutService(products, coupons);

        // Presentation layer: call the BLL and display what comes back
        show(checkout, Arrays.asList(new Line("kbd", 1), new Line("cable", 2)), "SAVE10");
        show(checkout, Arrays.asList(new Line("kbd", 2)), "BIG20");
        show(checkout, Arrays.asList(new Line("cable", 1)), "BIG20");
        show(checkout, Arrays.asList(new Line("mouse", 1)), null);
        show(checkout, Arrays.asList(new Line("cable", 1)), "FREE100");
    }
    static void show(CheckoutService checkout, List<Line> cart, String coupon) {
        try { System.out.println(checkout.quote(cart, coupon)); }
        catch (CheckoutException e) { System.out.println("Cannot check out: " + e.getMessage()); }
    }
}

// Immutable value objects (plain final classes in Java 8).
final class Product {
    private final String sku, name; private final int price, stock;
    Product(String sku, String name, int price, int stock) { this.sku = sku; this.name = name; this.price = price; this.stock = stock; }
    String sku() { return sku; }
    String name() { return name; }
    int price() { return price; }
    int stock() { return stock; }
}
final class Coupon {
    private final String code; private final int percentOff, minSubtotal;
    Coupon(String code, int percentOff, int minSubtotal) { this.code = code; this.percentOff = percentOff; this.minSubtotal = minSubtotal; }
    String code() { return code; }
    int percentOff() { return percentOff; }
    int minSubtotal() { return minSubtotal; }
}
final class Line {
    private final String sku; private final int qty;
    Line(String sku, int qty) { this.sku = sku; this.qty = qty; }
    String sku() { return sku; }
    int qty() { return qty; }
}
final class Quote {
    private final int subtotal, discount, gst, total;
    Quote(int subtotal, int discount, int gst, int total) {
        this.subtotal = subtotal; this.discount = discount; this.gst = gst; this.total = total;
    }
    public String toString() {
        return "subtotal=" + subtotal + " discount=" + discount + " gst=" + gst + " total=" + total;
    }
}
class CheckoutException extends RuntimeException { CheckoutException(String m) { super(m); } }

// ===== Business logic layer: every pricing and eligibility rule lives here =====
class CheckoutService {
    static final int GST_PERCENT = 18;
    private final ProductDao products;
    private final CouponDao coupons;
    CheckoutService(ProductDao products, CouponDao coupons) { this.products = products; this.coupons = coupons; }

    Quote quote(List<Line> cart, String couponCode) {
        int subtotal = 0;
        for (Line line : cart) {
            Product p = products.find(line.sku())
                    .orElseThrow(() -> new CheckoutException("unknown item " + line.sku()));
            if (p.stock() < line.qty()) throw new CheckoutException(p.name() + " is out of stock");
            subtotal += p.price() * line.qty();
        }
        int discount = couponCode == null ? 0 : discountFor(couponCode, subtotal);
        int taxable = subtotal - discount;
        int gst = taxable * GST_PERCENT / 100;
        return new Quote(subtotal, discount, gst, taxable + gst);
    }

    private int discountFor(String code, int subtotal) {
        Coupon c = coupons.find(code).orElseThrow(() -> new CheckoutException("invalid coupon " + code));
        if (subtotal < c.minSubtotal())
            throw new CheckoutException(code + " needs a subtotal of at least " + c.minSubtotal());
        return subtotal * c.percentOff() / 100;
    }
}

// ===== Data access layer: fetch and store, nothing else =====
class ProductDao {
    private final Map<String, Product> table = new HashMap<>();
    ProductDao(List<Product> rows) { rows.forEach(p -> table.put(p.sku(), p)); }
    Optional<Product> find(String sku) { return Optional.ofNullable(table.get(sku)); }
}

class CouponDao {
    private final Map<String, Coupon> table = new HashMap<>();
    CouponDao(List<Coupon> rows) { rows.forEach(c -> table.put(c.code(), c)); }
    Optional<Coupon> find(String code) { return Optional.ofNullable(table.get(code)); }
}
```

```output
subtotal=3100 discount=310 gst=502 total=3292
subtotal=5000 discount=1000 gst=720 total=4720
Cannot check out: BIG20 needs a subtotal of at least 4000
Cannot check out: Mouse is out of stock
Cannot check out: invalid coupon FREE100
```

What to observe:

- **Every rule is in `CheckoutService`.** Stock, coupon validity, coupon minimum and GST are all in one class. A mobile API, an admin tool and the "buy again" flow would call `quote()` and get identical answers.
- **The coupon threshold is data, not code.** `Coupon` carries `minSubtotal`, so changing BIG20 from 4000 to 5000 is a data change. The rule ("respect the minimum") is code; the parameter is data.
- **Errors are domain errors.** `CheckoutException` says what went wrong in business terms. The presentation layer decides how to show it (a red banner, a 422 response, an SMS).
- **The DAOs are dumb.** `ProductDao.find` does not check stock or apply discounts. If it did, rules would be split across two layers.
- **Integer money.** Prices are whole rupees here for clarity, and integer division truncates the GST (502.2 becomes 502). In production, money is usually held in the smallest unit (paise) as `long`, or as `BigDecimal` with an explicit `RoundingMode`, never as `double`, because binary floating point cannot represent most decimal fractions exactly. The rounding rule itself is business logic and should be named.

### Before: the same rules spread across layers

```java
// Presentation layer (web handler)
if (coupon.equals("BIG20") && subtotal < 4000) showError("Not eligible");

// Data access layer
String sql = "SELECT price * 1.18 AS price_with_gst FROM products WHERE sku = ?";

// Another presentation layer (mobile API), written later by another team
if (coupon.equals("BIG20") && subtotal < 3000) return badRequest();   // drifted
```

Tax is computed in SQL, the coupon rule is duplicated with different numbers, and nothing can be tested without a database and a UI.

> **Interview tip:** When you present a BLL class, say which rules you deliberately did *not* put there and why: "the JSON shape is checked in the controller, the unique-booking guarantee is also a database constraint". It shows you know the boundary, not just the layer name.

## Diagram

```mermaid
classDiagram
    class Main {
        ~show(checkout, cart, coupon)$
    }
    class CheckoutService {
        ~GST_PERCENT int$
        ~quote(cart, couponCode) Quote
        -discountFor(code, subtotal) int
    }
    class ProductDao {
        ~find(sku) Optional
    }
    class CouponDao {
        ~find(code) Optional
    }
    class Quote
    class CheckoutException
    Main --> CheckoutService : calls quote
    CheckoutService --> ProductDao : reads products
    CheckoutService --> CouponDao : reads coupons
    CheckoutService ..> Quote : returns
    CheckoutService ..> CheckoutException : throws
```

The presentation code only calls `quote()` and displays the result or the domain exception; the DAOs only fetch; every pricing and eligibility rule sits in `CheckoutService`.

## When to use it and when not to

| A distinct BLL pays off when | It can be thin or merged when |
|---|---|
| Several channels (web, mobile, batch, partner API) share the same rules | There is one channel and almost no rules, only forms over tables |
| Rules change often and need fast unit tests | A prototype or hackathon where speed beats structure |
| Rules are audited (finance, healthcare, insurance) | Reporting queries where the "logic" is just aggregation best done in SQL |
| Several teams work on UI and storage separately | An existing codebase already has strong domain layering you can follow |

Trade-offs: an explicit BLL adds classes, mapping and wiring, and a request may cross three objects to do something trivial. Pushing every rule into application code can also be wrong for correctness and performance: a uniqueness rule must also be a database unique constraint, because two concurrent requests can both pass an in-code check, and filtering millions of rows belongs in a query, not a Java loop. Use the BLL as the primary home for rules and the database as a safety net for invariants that must survive concurrency.

## Real-world usage

- **Plain-Java service classes over JDBC**: a service method that takes one `Connection`, calls `setAutoCommit(false)`, runs its rules and DAO calls, then `commit()`s or `rollback()`s makes each business operation succeed or fail as a unit, with no framework involved.
- **`java.time`**: `LocalDate`, `Period` and `ChronoUnit.DAYS.between(...)` are the JDK tools for date rules such as refund windows, stay lengths and due dates, keeping that arithmetic inside the BLL instead of in SQL.
- **Drools** (part of the KIE / Apache KIE project) is a rule engine used when business rules are numerous and change often enough to be externalized from Java code.
- **Camunda** and other BPMN engines model long-running business workflows (approvals, claims) as diagrams executed by an engine, with Java delegates holding the step logic.
- **`java.math.BigDecimal`** with `RoundingMode.HALF_UP` or `HALF_EVEN` is the standard JDK tool for money calculations in a BLL.

## In an LLD interview

Almost every LLD problem is judged on whether the rules end up in the right classes.

- **Hotel booking:** `BookingService.book` checks for overlapping stays in the same room; `Booking.refundPercent` encodes the cancellation policy. Interviewers often add a new policy ("gold members always get a full refund") to see if it fits in one place.
- **Splitwise:** the split rules (equal, exact, percentage) and the "percentages must add to 100" check live in the business layer, not in the expense controller, and balances are computed by a service, not stored by the UI.
- **Vending machine or ATM:** "cannot dispense without enough balance", "ATM daily withdrawal limit" and "give change with the fewest notes" are business logic inside the machine or account classes, independent of the keypad or screen.

**What to say:** "I will keep all business rules in the business layer, independent of the UI and the database. Rules about one object go on that entity, rules across many objects go in a service, and parameters like fees or thresholds are data the service reads. The layer takes plain values and returns domain results or domain exceptions, so every channel shares it and it is unit-testable with in-memory repositories. For invariants that concurrency can break, I also add a database constraint."

**Red flags interviewers notice:**

- Fee or eligibility logic inside controllers or UI classes.
- Entities with only getters and setters while one service holds every rule.
- `double` used for money with no thought about rounding.
- A rule like "no double booking" enforced only by a check-then-insert in Java.

## Common mistakes

- **Rules in the UI.** Front-end validation is for user experience. Fix: enforce the same rule in the BLL, which is the single source of truth.
- **Rules in stored procedures or SQL.** Computing tax in `SELECT` hides business logic where it is harder to test and version. Fix: query raw data and calculate in the BLL, unless the volume truly requires SQL.
- **Anemic everything.** Entities with only getters and setters, plus one giant service that knows every rule, eventually becomes a [God object](#avoiding-god-objects). Fix: move rules that belong to a concept onto that concept.
- **Leaking presentation types.** A BLL method that returns an HTTP status code or takes an `HttpExchange` is tied to one channel. Fix: return domain results and throw domain exceptions.
- **Magic numbers.** `* 18 / 100` without a name, or `"BIG20"` hard-coded in an `if`, makes rules hard to find and easy to duplicate. Fix: named constants or configuration data.
- **Using `double` for money.** Rounding errors accumulate. Fix: integer minor units or `BigDecimal` with an explicit rounding mode.

## Interview questions

**Q: What is the business logic layer?**
The layer that contains the business rules and workflows: pricing, eligibility, limits and state transitions. It sits between presentation and data access and depends on neither's technology, so every channel shares the same rules.

**Q: How do you decide whether a piece of code is business logic?**
Ask whether a business stakeholder would care if it changed and whether it changes for business reasons. Tax rates and coupon thresholds do; JSON parsing and connection retries do not.

**Q: Why not keep validation only in the front end?**
Because clients can be bypassed: another app, a script or a modified browser can call the API directly. Front-end checks improve user experience, but the BLL must enforce the rule as the single source of truth.

**Q: When do you choose a transaction script over a domain model?**
Transaction script is simpler and fine when rules are few and independent. A domain model, with rules on entities and value objects, scales better when rules interact and the domain is complex. Many systems evolve from the first to the second as rules accumulate.

**Q: Where does a rule go if it involves several entities?**
Into a domain or application service that can see all of them, such as `BookingService` checking overlaps across bookings. A rule that uses only one entity's data, like a refund percentage, belongs on that entity.

**Q: Should the BLL ever rely on the database to enforce rules?**
For invariants that concurrent requests could break, such as unique usernames or not overselling the last unit, a database constraint or atomic update is an essential backstop. The BLL still states the rule and turns the resulting error into a business-level exception.

**Q: How do you test the BLL?**
Construct the service with in-memory DAOs or fakes (see [Unit Testing and Testability](#unit-testing-and-testability)), call its methods with plain values, and assert on returned results and thrown domain exceptions. No UI or database is required, so tests are fast and numerous.

**Q: Follow-up: finance wants to change the coupon threshold every week. How do you avoid a deploy each time?**
Keep the rule in code and move the parameter to data: store `minSubtotal` with the coupon in a table or configuration that the BLL reads. The code that enforces "subtotal must meet the minimum" stays tested; only the number changes.

**Q: Follow-up: two customers buy the last unit at the same moment and both succeed. Your BLL checked stock. What went wrong?**
The check and the decrement were separate steps, so both requests saw stock 1 before either wrote. Fix it with an atomic conditional update (`UPDATE ... SET stock = stock - 1 WHERE sku = ? AND stock > 0` and check the affected row count), optimistic locking with a version column, or a lock. The BLL keeps the rule and maps the failure to "out of stock".

## Practice

Build the business layer for a small hotel booking system. A guest books a room for a range of days; a room cannot have two overlapping active bookings, and a stay cannot exceed 14 nights. Cancelling gives a full refund 7 or more days before check-in, 50% at 2 to 6 days, and nothing later, except that gold members always get a full refund. Put each rule where it belongs, keep storage dumb, and make sure failed bookings do not consume booking ids.

**Hint:** Single-booking rules (night limit, refund percent, double cancellation) go on `Booking`; the cross-booking overlap rule goes in `BookingService`.

<details>
<summary>Show solution</summary>

`Booking` validates itself in its constructor and owns the refund policy, so the rule is in one place and testable without any service. `BookingService` checks overlaps because that rule needs every booking for the room. `BookingRepository` only stores and finds, and only advances its id sequence on a successful save.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        BookingRepository repo = new BookingRepository();
        BookingService service = new BookingService(repo);

        // Presentation layer stand-in: days are plain day numbers to keep it deterministic.
        run(() -> "booked " + service.book("asha", "101", 10, 13, false));
        run(() -> "booked " + service.book("ravi", "101", 12, 14, false));
        run(() -> "booked " + service.book("ravi", "102", 12, 30, false));
        run(() -> "booked " + service.book("meera", "102", 20, 22, true));
        run(() -> "refund " + service.cancel("B1", 7, 6000));   // 3 days before check-in
        run(() -> "refund " + service.cancel("B2", 19, 6000));  // gold member, 1 day before
        run(() -> "refund " + service.cancel("B2", 19, 6000));  // already cancelled
    }
    static void run(java.util.function.Supplier<String> action) {
        try { System.out.println(action.get()); }
        catch (BookingException e) { System.out.println("rejected: " + e.getMessage()); }
    }
}

class BookingException extends RuntimeException { BookingException(String m) { super(m); } }

// Domain entity: rules that belong to one booking live on the booking.
class Booking {
    static final int MAX_NIGHTS = 14;
    final String id, guest, room; final int checkIn, checkOut; final boolean gold;
    private boolean cancelled;

    Booking(String id, String guest, String room, int checkIn, int checkOut, boolean gold) {
        if (checkOut <= checkIn) throw new BookingException("check-out must be after check-in");
        if (checkOut - checkIn > MAX_NIGHTS) throw new BookingException("stay longer than " + MAX_NIGHTS + " nights");
        this.id = id; this.guest = guest; this.room = room;
        this.checkIn = checkIn; this.checkOut = checkOut; this.gold = gold;
    }
    boolean overlaps(String otherRoom, int in, int out) {
        return !cancelled && room.equals(otherRoom) && in < checkOut && checkIn < out;
    }
    int refundPercent(int today) {
        int daysBefore = checkIn - today;
        if (gold || daysBefore >= 7) return 100;
        return daysBefore >= 2 ? 50 : 0;
    }
    int cancel(int today, int amountPaid) {
        if (cancelled) throw new BookingException(id + " is already cancelled");
        cancelled = true;
        return amountPaid * refundPercent(today) / 100;
    }
    public String toString() { return id + " " + guest + " room " + room + " days " + checkIn + "-" + checkOut; }
}

// Business service: coordinates rules that span several bookings.
class BookingService {
    private final BookingRepository repo;
    BookingService(BookingRepository repo) { this.repo = repo; }

    Booking book(String guest, String room, int in, int out, boolean gold) {
        boolean clash = repo.all().stream().anyMatch(b -> b.overlaps(room, in, out));
        if (clash) throw new BookingException("room " + room + " is taken for days " + in + "-" + out);
        Booking booking = new Booking(repo.nextId(), guest, room, in, out, gold);
        repo.save(booking);
        return booking;
    }
    int cancel(String bookingId, int today, int amountPaid) {
        Booking b = repo.find(bookingId).orElseThrow(() -> new BookingException("no booking " + bookingId));
        return b.cancel(today, amountPaid);
    }
}

// Data access: stores and finds, no rules.
class BookingRepository {
    private final Map<String, Booking> rows = new LinkedHashMap<>();
    private int seq = 0;
    String nextId() { return "B" + (seq + 1); }           // reserved only when saved
    void save(Booking b) { rows.put(b.id, b); seq++; }
    Optional<Booking> find(String id) { return Optional.ofNullable(rows.get(id)); }
    Collection<Booking> all() { return rows.values(); }
}
```

```output
booked B1 asha room 101 days 10-13
rejected: room 101 is taken for days 12-14
rejected: stay longer than 14 nights
booked B2 meera room 102 days 20-22
refund 3000
refund 6000
rejected: B2 is already cancelled
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Home of business rules, between UI and data access |
| Rule test | Would the business care if it changed? |
| Inputs and outputs | Plain values and domain exceptions; no HTTP or SQL |
| Placement | One-entity rules on the entity; cross-entity rules in a service |
| Styles | Transaction script or rich domain model |
| Parameters | Thresholds as data; the rule as code |
| Money | Integer minor units or `BigDecimal`, never `double` |
| Safety net | DB constraints for concurrency-sensitive invariants |

## Quiz

```quiz
[
  {"q": "Which of these belongs in the business logic layer?", "options": ["Parsing a JSON request body", "Choosing the colour of an error banner", "Rejecting a coupon when the subtotal is below its minimum", "Retrying a dropped database connection"], "answer": 2, "why": "Coupon eligibility is a rule the business owns and may change."},
  {"q": "Why is validating the coupon only in the web front end a problem?", "options": ["Other clients or direct API calls can skip it", "Browsers cannot do arithmetic", "It makes the page load slower", "Front-end code cannot read numbers"], "answer": 0, "why": "Rules must be enforced in the shared business layer because front ends can be bypassed."},
  {"q": "What should a BLL method return when checkout is not allowed?", "options": ["An HTTP 422 response object", "A domain result or a domain exception such as CheckoutException", "An HTML error snippet", "A raw SQL error code"], "answer": 1, "why": "The BLL speaks in business terms and leaves presentation decisions to the calling layer."},
  {"q": "Where should 'a room cannot have two overlapping bookings' be checked?", "options": ["In the Booking constructor only", "In the booking form's JavaScript", "In the repository's save method", "In a service that sees all bookings, backed by a database constraint"], "answer": 3, "why": "The rule spans many bookings, so a single entity cannot check it, and concurrency needs a storage-level guarantee too."},
  {"q": "Finance changes a fee threshold weekly. What is the best design?", "options": ["Hard-code the number and redeploy weekly", "Keep the rule in code and read the threshold as data", "Move the rule into a stored procedure", "Let each client app decide the threshold"], "answer": 1, "why": "Separating the rule from its parameters lets the number change without touching tested code."}
]
```
