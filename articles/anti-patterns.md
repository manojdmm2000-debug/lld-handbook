---
title: Anti-Patterns
importance: High
minutes: 16
summary: The common anti-patterns in object-oriented code, how to spot each one, and the refactoring that fixes it, with a runnable global-state bug.
---

> **In one line:** An anti-pattern is a commonly used approach that looks reasonable at first but reliably leads to bad outcomes, and has a known better alternative.

> **Analogy:** Keeping the house key under the doormat is an anti-pattern for home security: everyone does it because it is convenient, it works fine for months, and its failure mode is well known to burglars. The fix is also well known (give each person their own key). Software anti-patterns are the same mix of convenience now and predictable trouble later.

A hotel booking system has a `BookingContext` singleton that holds "the current guest" and "the current room", so any class can grab them without passing parameters. It feels convenient for weeks. Then two front-desk agents check guests in at the same moment, the second flow overwrites the first one's data, and Asha's booking disappears while Ben ends up booked twice. Nobody wrote an obvious bug; the design invited one. That is the signature of an anti-pattern: a tempting shortcut whose failure mode is well known.

## The idea

### More than a mistake

The term was coined by Andrew Koenig in 1995 and popularised by the 1998 book *AntiPatterns* by Brown, Malveau, McCormick and Mowbray. An anti-pattern is more than a mistake. It has two parts: a recurring "solution" that people reach for because it seems to work, and a documented refactored solution that fixes it. Calling something an anti-pattern means "this is common, it fails in predictable ways, and here is the escape route".

Interviewers love anti-patterns because spotting them shows design judgment. In LLD rounds they appear in follow-ups: "What is wrong with this class?", "How would you test this?", "What happens with two concurrent requests?"

> **Key insight:** Anti-patterns survive because their costs are delayed and their benefits are immediate. The global context saves a parameter today; the double booking arrives weeks later under load. Learning to see the delayed cost is most of the skill.

### A catalogue of the ones that matter in LLD

| Anti-pattern | What it looks like | Why it hurts | Fix |
|---|---|---|---|
| God Object | One class, such as `HotelManager`, does bookings, billing, emails and reports | Every change touches it; impossible to test or understand | Split by responsibility; see [Avoiding God Objects](#avoiding-god-objects) |
| Anemic Domain Model | Entities are bags of getters and setters; all logic sits in services | Rules are duplicated and invariants are not enforced | Move behaviour into the objects that own the data; see [Anemic vs Rich Domain Model](#anemic-vs-rich-domain-model) |
| Global mutable state / Singleton abuse | Static fields or singletons used to pass data around | Hidden coupling, cross-request leaks, flaky tests | Pass data explicitly; inject dependencies |
| Golden Hammer | Using one favourite tool or pattern for everything | Solutions fit the tool, not the problem | Choose by the problem's forces; see [Pattern Selection Guidelines](#pattern-selection-guidelines) |
| Primitive Obsession | Money as `double`, IDs and emails as raw `String` | No validation, easy to swap arguments, rounding bugs | Small value types such as `Money`, `RoomId`, `Email` |
| Shotgun Surgery | One logical change requires edits in many classes | Easy to miss a spot; high regression risk | Gather the scattered logic into one place |
| Spaghetti Code | Tangled control flow with no clear structure | Hard to follow or modify safely | Extract methods and classes with clear names |
| Lava Flow | Dead or half-finished code nobody dares delete | Readers waste time; it may hide real bugs | Delete it with tests and version control as a safety net |
| Copy-Paste Programming | Same logic duplicated with small changes | A fix in one copy is missed in the others | Extract a shared method or class |
| Poltergeist | Short-lived classes that only pass calls along | Extra hops with no responsibility | Inline them into the caller or callee |

### Smells versus anti-patterns

Some items, like Shotgun Surgery and Primitive Obsession, are more often called "code smells" (a term from Fowler and Beck's *Refactoring*). The distinction is loose: a smell is a symptom that suggests a problem, and an anti-pattern is a named recurring bad solution. Interviewers will accept either term if your explanation is right.

### Design-level anti-patterns in LLD answers

Beyond code, a few anti-patterns show up in interview designs themselves: a `Manager` class for every noun (`BookingManager`, `RoomManager`, `GuestManager`) that hold all logic while entities are empty; deep inheritance trees for variations better modelled as strategies; and "Swiss army knife" interfaces with fifteen methods. Each one is the catalogue above at diagram scale.

> **Interview tip:** When asked "what is wrong with this code?", answer in three beats: name the anti-pattern, describe the concrete failure it causes here ("two requests overwrite each other's guest"), and state the refactoring. Naming alone is trivia; the failure and the fix are what score.

## How it works in code

Here is the hotel example. `BookingContext` is a global singleton holding mutable fields. Two booking flows interleave, which is exactly what happens when a web server handles two requests at once.

```java
import java.util.ArrayList;
import java.util.List;

// Anti-pattern: a global mutable "context" singleton used to pass data around.
class BookingContext {
    private static final BookingContext INSTANCE = new BookingContext();
    static BookingContext get() { return INSTANCE; }
    String currentGuest;   // shared, mutable, invisible in method signatures
    String currentRoom;
}

class RoomService {
    void selectRoom(String room) { BookingContext.get().currentRoom = room; }
}

class BookingService {
    final List<String> confirmed = new ArrayList<>();
    void confirm() {
        BookingContext ctx = BookingContext.get();
        confirmed.add(ctx.currentGuest + " -> " + ctx.currentRoom);
    }
}

public class Main {
    public static void main(String[] args) {
        RoomService rooms = new RoomService();
        BookingService bookings = new BookingService();

        // Two front-desk flows interleave (think two requests on one server).
        BookingContext.get().currentGuest = "Asha";
        rooms.selectRoom("101");
        BookingContext.get().currentGuest = "Ben";   // second flow overwrites
        rooms.selectRoom("202");
        bookings.confirm();                          // meant for Asha
        bookings.confirm();                          // meant for Ben

        bookings.confirmed.forEach(System.out::println);
    }
}
```

```output
Ben -> 202
Ben -> 202
```

Asha's booking has vanished and Ben is booked twice. No single line is obviously wrong, which is why this anti-pattern survives code review. The method signatures `selectRoom(String)` and `confirm()` hide what they actually depend on.

The fix is to make the data explicit. Each flow carries its own immutable request object, validated at construction.

```java
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

// Fix: make the data explicit. Each flow carries its own immutable request.
final class BookingRequest {
    private final String guest;
    private final String room;
    BookingRequest(String guest, String room) {
        if (guest == null || guest.trim().isEmpty()) throw new IllegalArgumentException("guest required");
        if (room == null || room.trim().isEmpty()) throw new IllegalArgumentException("room required");
        this.guest = guest;
        this.room = room;
    }
    String guest() { return guest; }
    String room() { return room; }
}

class BookingService {
    private final List<String> confirmed = new ArrayList<>();

    void confirm(BookingRequest req) { confirmed.add(req.guest() + " -> " + req.room()); }
    List<String> confirmed() { return Collections.unmodifiableList(new ArrayList<>(confirmed)); }
}

public class Main {
    public static void main(String[] args) {
        BookingService bookings = new BookingService();

        BookingRequest asha = new BookingRequest("Asha", "101");
        BookingRequest ben = new BookingRequest("Ben", "202");
        bookings.confirm(asha);
        bookings.confirm(ben);

        bookings.confirmed().forEach(System.out::println);
    }
}
```

```output
Asha -> 101
Ben -> 202
```

Three things improved. Dependencies are visible in method signatures. `BookingRequest` is an immutable final class with `private final` fields and no setters, so nothing can overwrite it mid-flow, which also makes it safe to share across threads (see [Immutability](#immutability)). (Newer Java versions offer records for exactly this kind of class.) And the constructor rejects a blank guest, so invalid data fails at the boundary rather than deep in the booking logic.

> **Watch out:** The singleton itself was not the only problem. A single shared `BookingService` instance is fine; what broke things was *mutable per-request data* stored in a global place. The fixed `BookingService` still uses an `ArrayList`, so if many threads call `confirm` at once, guard it or use a concurrent collection. `ThreadLocal` exists for request-scoped data in frameworks, but it is a targeted tool, not a substitute for passing parameters in your own domain code.

## Diagram

```mermaid
sequenceDiagram
    participant Main
    participant Asha as BookingRequest Asha
    participant Ben as BookingRequest Ben
    participant Svc as BookingService
    Main->>Asha: new BookingRequest("Asha", "101")
    Main->>Ben: new BookingRequest("Ben", "202")
    Main->>Svc: confirm(asha)
    Svc->>Asha: guest(), room()
    Asha-->>Svc: Asha, 101
    Main->>Svc: confirm(ben)
    Svc->>Ben: guest(), room()
    Ben-->>Svc: Ben, 202
    Main->>Svc: confirmed()
    Svc-->>Main: [Asha -> 101, Ben -> 202]
```

In the fixed design each flow passes its own immutable `BookingRequest`, so `BookingService` reads exactly the data it was given and nothing is shared between flows.

## When to use it and when not to

You never want an anti-pattern on purpose, but some look-alikes are acceptable in context:

| Acceptable in context | Becomes an anti-pattern when |
|---|---|
| A large class in a quick spike or prototype | It ships to production and keeps growing |
| A stateless singleton service, such as a logger or a pricing service created once in `main` | It holds mutable per-request or per-user data |
| A data-only class at a boundary, such as a DTO | Your core domain is all data classes with logic scattered in services |
| Raw `String` for a free-text note | Used for IDs, money, emails or anything with rules |
| Temporarily duplicated code while you learn the shape | The duplicates diverge and fixes stop reaching all copies |

The trade-off is usually time now versus pain later. A prototype that will be thrown away can carry a God Object; the moment it is promised to customers, the refactoring cost starts compounding.

## Real-world usage

- **`java.util.Date` and `Calendar`:** mutable, confusing date types that led to many bugs; Java 8 replaced them for new code with the immutable `java.time` API (JSR 310).
- **`java.lang.ThreadLocal` in thread pools:** a value set by one task stays attached to the pooled worker thread and leaks into the next task that runs on it, which is why per-request `ThreadLocal` data must be cleared with `remove()` in a `finally` block; it is a targeted tool, not a replacement for passing parameters.
- **Money types:** `java.math.BigDecimal`, and the JSR 354 Money and Currency API (`javax.money`, reference implementation Moneta), exist precisely to avoid primitive obsession with `double` amounts.
- **PMD's `GodClass` rule:** the static analyser includes a design rule that flags classes with high complexity, low cohesion and heavy access to other classes' data.
- **SonarQube rules:** flag code smells such as duplicated blocks and overly complex methods, putting the anti-pattern catalogue into continuous integration.

## In an LLD interview

- **Hotel or movie booking:** a global "current user" or "current show" object is the classic trap; interviewers follow up with "two users at once?" to see if you notice.
- **Splitwise:** amounts as `double` (primitive obsession) produce rounding errors when splitting 100 three ways; a `Money` type in minor units with an explicit remainder rule is the expected fix.
- **Parking lot:** a `ParkingLotManager` that parks, prices, prints tickets and sends receipts is a God Object; splitting into `ParkingLot`, `PricingStrategy` and `TicketService` is the refactoring interviewers look for.

**What to say:** "The booking context is global mutable state: two concurrent check-ins overwrite each other, so one guest loses a booking and another is double-booked. I would pass an immutable `BookingRequest` through the flow instead, validated in its constructor. A shared stateless service is still fine; the problem is per-request data in a shared place."

**Red flags interviewers notice:**

- A static "current user" or "current order" field anywhere in the design.
- `double` for money with no mention of rounding.
- One `Manager` or `Service` class holding every rule while entities are empty.
- Calling every Singleton an anti-pattern without explaining the real harm.

## Common mistakes

- **Calling every Singleton an anti-pattern.** The problem is hidden global mutable state, not having one instance. Fix: judge by state and visibility of the dependency.
- **Splitting a God Object into `Helper1`, `Helper2`.** Fix: split by responsibility and name by domain concept.
- **Using `double` for money "just for the interview".** Fix: mention `BigDecimal` or a `Money` type in minor units at least once.
- **Treating an anemic model as automatically wrong.** It is fine for simple CRUD. Fix: move behaviour in when business rules start duplicating.
- **Leaving dead code "just in case".** Fix: delete it; version control is the "just in case".
- **Refactoring without tests in place.** That swaps a design problem for a regression. Fix: pin current behaviour with tests first.

## Interview questions

**Q: What is the difference between an anti-pattern and a bug?**
A bug is a specific defect. An anti-pattern is a recurring design choice that seems reasonable but predictably causes defects and maintenance pain, and it comes with a known refactored solution. The global context in the hotel example produces a bug, but the anti-pattern is the design that made the bug easy to write.

**Q: What is a God Object and how do you fix it?**
It is a class that knows or does too much, such as one manager handling bookings, payments and notifications. You fix it by identifying separate responsibilities and extracting each into a cohesive class, applying the [Single Responsibility Principle (SRP)](#single-responsibility-principle-srp), with the original class becoming a thin coordinator or disappearing.

**Q: Why is global mutable state dangerous?**
Any code can change it, so behaviour depends on hidden call order. It breaks under concurrency, because requests overwrite each other, and in tests, because state leaks between test cases. Passing data explicitly or using immutable objects removes both problems.

**Q: What is Primitive Obsession?**
Using primitives such as `String`, `int` or `double` for domain concepts that have rules. It invites mixed-up arguments and missing validation. Small value objects such as `Money` or `Email` enforce the rules once, in one place.

**Q: What is the Golden Hammer?**
Over-relying on one familiar tool or pattern for every problem, for example making everything an Observer or putting every piece of state in a database. The fix is to choose tools by the problem's needs, which means knowing several options and their trade-offs.

**Q: How would you spot Shotgun Surgery in a design?**
Ask what it takes to make one plausible change, such as adding a new room type. If the answer is editing many unrelated classes, related logic is scattered and should be gathered behind one abstraction.

**Q: How do you refactor away an anti-pattern safely in a large codebase?**
Pin current behaviour with tests, then change in small steps that keep the build green: introduce the new structure alongside the old, move callers over gradually, and delete the old path last. Big-bang rewrites of anti-patterns tend to create new ones.

**Q: Follow-up: is `ThreadLocal` a fix for the global booking context?**
It stops two threads from overwriting each other, but it keeps the hidden dependency and adds new risks: data leaks between requests when pooled threads are reused without cleanup, and it does not follow work handed to other threads. Passing an explicit request object is the real fix; `ThreadLocal` is for framework plumbing.

**Q: Follow-up: why does `0.1 + 0.2` matter in a design interview?**
Because in `double` it is not exactly `0.3`, which shows why money as `double` is primitive obsession with real consequences. Totals drift, comparisons fail and reconciliations break. A `Money` type backed by `long` minor units or `BigDecimal` removes the problem and gives a home to currency and rounding rules.

## Practice

A wallet transfer service has the signature `transfer(String fromAccount, String toAccount, double amount)`. Last month a caller passed a customer's phone number where an account ID was expected, and finance found totals off by fractions of a paisa. Refactor it to remove the primitive obsession: give account IDs and money their own types with validation, keep money exact, and make transfers reject non-positive amounts and insufficient balance. Show the floating-point drift with `double`, then the same sums with your `Money` type.

**Hint:** Use small immutable value classes: `AccountId` wrapping a `String` with a format check, and `Money` wrapping a `long` count of paise with `plus` and `minus` (both with `equals` and `hashCode`), so malformed IDs and decimal drift both disappear.

<details>
<summary>Show solution</summary>

`AccountId` and `Money` give each concept its own type: a phone number can no longer pass as an account ID, passing an amount where an ID is expected does not compile, and validation lives in one place. `Money` stores paise in a `long`, so repeated additions stay exact. Types do not stop someone swapping `from` and `to`, since both are `AccountId`; clear parameter names, or an immutable `TransferRequest` class with named fields, cover that remaining risk.

```java
import java.util.*;

final class AccountId {
    private final String value;
    AccountId(String value) {
        if (value == null || !value.matches("ACC-\\d{4}")) throw new IllegalArgumentException("bad account id: " + value);
        this.value = value;
    }
    String value() { return value; }
    @Override public boolean equals(Object o) {
        return o instanceof AccountId && value.equals(((AccountId) o).value);
    }
    @Override public int hashCode() { return value.hashCode(); }
}

final class Money {
    private final long paise;
    Money(long paise) {
        if (paise < 0) throw new IllegalArgumentException("negative money");
        this.paise = paise;
    }
    long paise() { return paise; }
    @Override public boolean equals(Object o) { return o instanceof Money && paise == ((Money) o).paise; }
    @Override public int hashCode() { return Long.hashCode(paise); }
    static Money ofRupees(long rupees, int paise) { return new Money(rupees * 100 + paise); }
    Money plus(Money o) { return new Money(paise + o.paise); }
    Money minus(Money o) { return new Money(paise - o.paise); }
    boolean lessThan(Money o) { return paise < o.paise; }
    public String toString() { return String.format("Rs %d.%02d", paise / 100, paise % 100); }
}

class WalletService {
    private final Map<AccountId, Money> balances = new LinkedHashMap<>();
    void open(AccountId id, Money initial) { balances.put(id, initial); }

    void transfer(AccountId from, AccountId to, Money amount) {
        if (amount.paise() == 0) throw new IllegalArgumentException("amount must be positive");
        Money available = balance(from);
        balance(to);                                   // fail fast on an unknown target account
        if (available.lessThan(amount)) throw new IllegalStateException("insufficient balance in " + from.value());
        balances.put(from, available.minus(amount));
        balances.put(to, balance(to).plus(amount));
    }
    Money balance(AccountId id) {
        Money m = balances.get(id);
        if (m == null) throw new IllegalArgumentException("unknown account " + id.value());
        return m;
    }
}

public class Main {
    public static void main(String[] args) {
        double d = 0;
        for (int i = 0; i < 10; i++) d += 0.10;
        System.out.println("double: ten x 0.10 = " + d + ", equals 1.0? " + (d == 1.0));
        Money m = new Money(0);
        for (int i = 0; i < 10; i++) m = m.plus(Money.ofRupees(0, 10));
        System.out.println("Money:  ten x 0.10 = " + m + ", equals 1.00? " + m.equals(Money.ofRupees(1, 0)));

        WalletService wallet = new WalletService();
        AccountId asha = new AccountId("ACC-0001"), ben = new AccountId("ACC-0002");
        wallet.open(asha, Money.ofRupees(500, 0));
        wallet.open(ben, Money.ofRupees(50, 0));
        wallet.transfer(asha, ben, Money.ofRupees(120, 50));
        System.out.println("Asha " + wallet.balance(asha) + ", Ben " + wallet.balance(ben));

        for (Runnable r : Arrays.<Runnable>asList(
                () -> wallet.transfer(ben, asha, Money.ofRupees(1000, 0)),
                () -> wallet.transfer(asha, ben, new Money(0)),
                () -> new AccountId("12345"))) {
            try { r.run(); } catch (RuntimeException e) { System.out.println("Rejected: " + e.getMessage()); }
        }
    }
}
```

```output
double: ten x 0.10 = 0.9999999999999999, equals 1.0? false
Money:  ten x 0.10 = Rs 1.00, equals 1.00? true
Asha Rs 379.50, Ben Rs 170.50
Rejected: insufficient balance in ACC-0002
Rejected: amount must be positive
Rejected: bad account id: 12345
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Recurring bad solution plus known refactoring |
| Why they survive | Benefits now, costs later |
| God Object | Split by responsibility |
| Global state | Pass data explicitly; prefer immutability |
| Singleton | One instance is fine; hidden mutable state is not |
| Primitive Obsession | Wrap money, IDs, emails in value types |
| Shotgun Surgery | One change, many edits means scattered logic |
| Interview answer | Name it, show the failure, give the fix |

## Quiz

```quiz
[
  {"q": "In the hotel example, what is the root cause of the wrong bookings?", "options": ["BookingService is a class", "Per-request data stored in shared global mutable state", "Using a List for bookings", "Room numbers are strings"], "answer": 1, "why": "Both flows wrote to the same global context, so one overwrote the other."},
  {"q": "Representing a price as a raw double across the codebase is an example of which anti-pattern?", "options": ["Lava Flow", "Poltergeist", "God Object", "Primitive Obsession"], "answer": 3, "why": "A domain concept with rules is modelled as a bare primitive."},
  {"q": "Which statement about Singleton is most accurate?", "options": ["Having exactly one instance is always an anti-pattern", "Singletons make testing easier", "A stateless singleton service is usually fine; hidden mutable global state is the problem", "Singletons should hold per-user data"], "answer": 2, "why": "The harm comes from shared mutable state and hidden dependencies, not from single instantiation."},
  {"q": "Adding a new room type requires edits in pricing, booking, housekeeping, reporting and invoicing classes. Which anti-pattern is this?", "options": ["Shotgun Surgery", "Golden Hammer", "Lava Flow", "Poltergeist"], "answer": 0, "why": "One logical change scattered across many classes is the definition of Shotgun Surgery."},
  {"q": "Why is wrapping the global context in a ThreadLocal not a full fix?", "options": ["ThreadLocal is deprecated", "It makes the code run on one thread only", "Immutable objects cannot be stored in a ThreadLocal", "The dependency stays hidden, and pooled threads can leak data between requests if not cleared"], "answer": 3, "why": "ThreadLocal separates threads but keeps the invisible coupling and adds cleanup risks."}
]
```
