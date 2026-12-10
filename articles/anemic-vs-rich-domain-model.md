---
title: Anemic vs Rich Domain Model
importance: High
minutes: 16
summary: Anemic models (data plus services) versus rich models (objects that own their rules), the real trade-offs, and how to refactor between them.
---

> **In one line:** In an anemic domain model, objects are bags of getters and setters and all business rules live in service classes; in a rich domain model, objects carry their own rules and expose intention-revealing operations.

> **Analogy:** An anemic model is like a paper form that anyone in the office can fill in or white-out, with the rules kept in a binder on someone's desk: correct only if every clerk reads the binder first. A rich model is like an ATM: you can only press "withdraw", and the machine itself checks your balance and daily limit before anything happens. The analogy also shows the cost: building an ATM takes more effort than printing a form, which is why simple back-office forms are often fine as forms.

A hotel booking platform has a `Reservation` class with setters for every field and a `ReservationService` that implements cancellation: full refund if 48 hours or more before check-in, 50% refund within 48 hours, nothing after check-in. Then the front-desk app gets its own `FrontDeskService`, which marks no-shows by calling `setStatus("CANCELLED")` and `setRefund(total)` directly. Guests who never showed up are refunded in full. The rule existed, but nothing forced anyone to use it, because the `Reservation` object let anyone set any state. This is the core weakness of an anemic model.

## The idea

Martin Fowler named the *Anemic Domain Model* in a 2003 article and called it an anti-pattern: it looks like an object model, with classes named after domain concepts, but the objects have almost no behaviour. It is procedural code with objects as data structures.

| | Anemic model | Rich model |
|---|---|---|
| Entities contain | Fields, getters, setters | Fields plus the rules that change them |
| Business logic lives in | Service classes (`ReservationService`) | The entities and value objects themselves |
| State changes via | `setStatus(...)`, `setRefund(...)` | `cancel(now)`, `checkIn(now)` |
| Invariants | Enforced only if every service remembers | Enforced by the object, always |
| Services | Fat, contain the rules | Thin, orchestrate: load, call, save |
| Testing rules | Needs services and their dependencies | Plain unit tests on the entity |
| Fits | Simple CRUD, data-centric apps | Rule-heavy domains |

### Why anemic models happen

- Frameworks and tutorials generate entities from database tables with getters and setters for everything.
- Serialisation libraries and older ORMs historically wanted no-arg constructors and setters.
- "Services hold logic, entities hold data" is an easy rule to follow in a layered architecture, and it *feels* like separation of concerns.

None of these force an anemic model. JPA works with field access and needs only a no-argument constructor, which may be `protected`; Jackson can bind JSON through constructors instead of setters.

> **Key insight:** The difference is not where code physically sits but who makes the *decision*. If a service reads an entity's fields, decides what should happen and writes the result back with setters, the model is anemic no matter how many methods the entity has. If the service only says "this happened" and the entity decides, the model is rich.

### What "rich" really means

A rich model is not "put every method on the entity". It means each rule lives with the data it needs:

- Rules about one reservation's state go on `Reservation`.
- Rules about a value go on the value object (`Money`, `DateRange`); see [Value Objects vs Entities](#value-objects-vs-entities).
- Rules spanning aggregates or needing external data go in a domain service.
- Application services coordinate: transactions, repositories, sending emails. They contain no business decisions.

The result is strong [Encapsulation](#encapsulation): the reservation can only move through legal transitions, and "tell, don't ask" becomes the default style. The [Domain Models](#domain-models) article covers the surrounding building blocks (aggregates, repositories, events).

> **Watch out:** "Rich" can be overdone. An entity that injects a repository, an email client and a payment gateway is no longer a domain object; it is a service wearing an entity costume, and it becomes impossible to unit test. Rich entities depend on values and other domain objects only, and receive anything else as method arguments.

### Spotting anemia in a codebase

Quick signals that a model is anemic: entities with a public setter for every field; services named `XxxManager` or `XxxHelper` with long methods full of `get`/`set` calls; the same status check copied in several services; and unit tests for business rules that need mocks of repositories. A rich model shows the opposite: entities with verbs (`cancel`, `approve`, `ship`), few or no setters, and rule tests that are plain `new Reservation(...)` plus a method call.

### It isn't always wrong

For apps that are essentially forms over a database, an anemic model with simple services, or a transaction script, is honest and cheap. Fowler's own catalogue includes Transaction Script as a legitimate pattern for simple logic. The problem is using an anemic model where rules are numerous and must hold across many entry points (API, batch import, admin screens, message consumers), because every entry point then has to re-implement or remember them.

> **Interview tip:** If you see yourself writing `order.setStatus(...)` in an interview, stop and rename it to the business verb: `order.ship()`, `order.cancel(reason)`. Then mention which invariant that method guards. It is the smallest change that most clearly signals object-oriented design maturity.

## How it works in code

### Before: anemic Reservation with rules in services

```java
class Reservation {
    private String id; private String status; private long total; private long refund; private int checkInHour;
    public String getId() { return id; } public void setId(String v) { id = v; }
    public String getStatus() { return status; } public void setStatus(String v) { status = v; }
    public long getTotal() { return total; } public void setTotal(long v) { total = v; }
    public long getRefund() { return refund; } public void setRefund(long v) { refund = v; }
    public int getCheckInHour() { return checkInHour; } public void setCheckInHour(int v) { checkInHour = v; }
}

class ReservationService {
    void cancel(Reservation r, int nowHour) {
        if (!r.getStatus().equals("CONFIRMED")) throw new IllegalStateException("cannot cancel " + r.getStatus());
        int hoursBefore = r.getCheckInHour() - nowHour;
        long refund = hoursBefore >= 48 ? r.getTotal() : hoursBefore > 0 ? r.getTotal() / 2 : 0;
        r.setRefund(refund);
        r.setStatus("CANCELLED");
    }
}

class FrontDeskService {
    void markNoShow(Reservation r) {       // written later, by another team
        r.setStatus("CANCELLED");
        r.setRefund(r.getTotal());
    }
}

public class Main {
    public static void main(String[] args) {
        Reservation a = new Reservation();
        a.setId("RES-1"); a.setStatus("CONFIRMED"); a.setTotal(12_000); a.setCheckInHour(100);
        new ReservationService().cancel(a, 70);
        System.out.println(a.getId() + " " + a.getStatus() + " refund " + a.getRefund());

        Reservation b = new Reservation();
        b.setId("RES-2"); b.setStatus("CONFIRMED"); b.setTotal(12_000); b.setCheckInHour(100);
        new FrontDeskService().markNoShow(b);
        System.out.println(b.getId() + " " + b.getStatus() + " refund " + b.getRefund());
    }
}
```

```output
RES-1 CANCELLED refund 6000
RES-2 CANCELLED refund 12000
```

The correct rule exists in one service, but the second service bypasses it with setters and refunds a no-show in full.

### After: a rich Reservation

```java
import java.util.*;

enum Status { CONFIRMED, CHECKED_IN, CANCELLED, NO_SHOW }

final class Reservation {
    private final String id;
    private final long total;
    private final int checkInHour;
    private Status status = Status.CONFIRMED;
    private long refund;

    Reservation(String id, long total, int checkInHour) {
        if (total <= 0) throw new IllegalArgumentException("total must be positive");
        this.id = id; this.total = total; this.checkInHour = checkInHour;
    }

    void cancel(int nowHour) {
        requireStatus(Status.CONFIRMED, "cancel");
        int hoursBefore = checkInHour - nowHour;
        refund = hoursBefore >= 48 ? total : hoursBefore > 0 ? total / 2 : 0;
        status = Status.CANCELLED;
    }

    void checkIn(int nowHour) {
        requireStatus(Status.CONFIRMED, "check in");
        if (nowHour < checkInHour) throw new IllegalStateException(id + ": too early to check in");
        status = Status.CHECKED_IN;
    }

    void markNoShow(int nowHour) {
        requireStatus(Status.CONFIRMED, "mark no-show");
        if (nowHour < checkInHour + 24) throw new IllegalStateException(id + ": guest still has time");
        refund = 0;                                  // policy lives here, once
        status = Status.NO_SHOW;
    }

    private void requireStatus(Status expected, String action) {
        if (status != expected) throw new IllegalStateException(id + ": cannot " + action + " when " + status);
    }

    String summary() { return id + " " + status + " refund " + refund; }
}

class FrontDeskService {                             // thin application service
    private final Map<String, Reservation> repo;
    FrontDeskService(Map<String, Reservation> repo) { this.repo = repo; }
    String noShow(String id, int nowHour) {
        Reservation r = repo.get(id);
        r.markNoShow(nowHour);                       // tell, don't ask
        return r.summary();
    }
}

public class Main {
    public static void main(String[] args) {
        Map<String, Reservation> repo = new LinkedHashMap<>();
        repo.put("RES-1", new Reservation("RES-1", 12_000, 100));
        repo.put("RES-2", new Reservation("RES-2", 12_000, 100));
        repo.put("RES-3", new Reservation("RES-3", 8_000, 100));

        repo.get("RES-1").cancel(70);
        System.out.println(repo.get("RES-1").summary());

        FrontDeskService desk = new FrontDeskService(repo);
        System.out.println(desk.noShow("RES-2", 130));

        repo.get("RES-3").checkIn(101);
        for (Runnable bad : Arrays.<Runnable>asList(
                () -> repo.get("RES-3").cancel(102),
                () -> desk.noShow("RES-1", 130))) {
            try { bad.run(); } catch (IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }
        }
        System.out.println(repo.get("RES-3").summary());
    }
}
```

```output
RES-1 CANCELLED refund 6000
RES-2 NO_SHOW refund 0
Rejected: RES-3: cannot cancel when CHECKED_IN
Rejected: RES-1: cannot mark no-show when CANCELLED
RES-3 CHECKED_IN refund 0
```

There are no setters. The only ways to change a reservation are `cancel`, `checkIn` and `markNoShow`, each of which checks the current status and applies the policy. The front desk can't refund a no-show because it can't touch `refund` at all; it can only ask the reservation to record a no-show, and the reservation decides the refund. The service shrank to "load, tell, return", and every rule can be unit-tested with nothing but `new Reservation(...)`.

## Diagram

```mermaid
classDiagram
    class Reservation {
        -String id
        -long total
        -int checkInHour
        -Status status
        -long refund
        ~cancel(nowHour)
        ~checkIn(nowHour)
        ~markNoShow(nowHour)
        ~summary() String
        -requireStatus(expected, action)
    }
    class Status {
        <<enumeration>>
        CONFIRMED
        CHECKED_IN
        CANCELLED
        NO_SHOW
    }
    class FrontDeskService {
        -Map repo
        ~noShow(id, nowHour) String
    }
    Reservation --> Status
    FrontDeskService --> Reservation : tells markNoShow
```

In the rich design `Reservation` owns its status and refund with no setters, every transition goes through a guarded verb, and `FrontDeskService` only loads the reservation and tells it what happened.

## When to use it and when not to

| Prefer a rich model when | An anemic model is acceptable when |
|---|---|
| Rules are complex and change often | The app is CRUD with little logic |
| Many entry points must apply the same rules | There is a single, simple entry point per operation |
| State transitions must be guarded | Objects are just read and displayed |
| You want fast unit tests of business rules | The "logic" is mostly queries or reports, better in SQL |

Trade-off: rich models need more design thought, and some frameworks need configuration (field access in JPA, constructor binding in Jackson). Overdone, they become entities with dozens of methods and dependencies; keep cross-aggregate logic in domain services and infrastructure in application services. Anemic models are quicker to start but their cost grows with every rule and every new entry point.

## Real-world usage

- **Martin Fowler's "AnemicDomainModel" article (2003)** is the standard reference for the term and its criticism; it is commonly cited alongside Evans' *Domain-Driven Design*.
- **JPA / Hibernate** support field-based access (mapping the identifier on a field rather than a getter), so entities can drop public setters entirely and expose only business methods; the required no-argument constructor may be `protected`.
- **`Collections.unmodifiableList`** lets a rich entity hand out read-only views of its internal collections, so callers can inspect them but must go through business methods such as `cancel()` to change anything.
- **Jackson** can deserialise into constructors annotated with `@JsonCreator`, so DTOs don't force setters onto domain classes either.
- **Transaction Script** (from Fowler's *Patterns of Enterprise Application Architecture*) is the named, legitimate alternative for simple domains, which is the honest version of an anemic design.

## In an LLD interview

Interviewers judge this constantly, often without naming it:

- **Parking lot:** `Ticket.close(exitTime, pricing)` computes and stores the fee and moves the ticket to `PAID`, instead of a `ParkingService` calling `ticket.setFee(...)` and `ticket.setStatus(...)`.
- **ATM / banking:** `Account.withdraw(amount)` enforces balance and daily limits; a `TransferService` domain service coordinates two accounts because the rule spans two aggregates, but each account still guards its own balance.
- **Food delivery:** `Order.assignRider(rider)`, `Order.markPickedUp()`, `Order.cancel(reason)` with transitions guarded by the order itself, so the restaurant app, rider app and support tool cannot disagree about what is allowed.

**What to say:** "I keep decisions with the data: entities expose business verbs, not setters, and each verb checks the current state before changing anything. Rules that need two aggregates go into a domain service, and application services only load, call and save. For a purely CRUD feature I'd happily use a simpler transaction script, but for bookings and payments the rich model is what keeps rules from being bypassed."

**Red flags interviewers notice:**

- Every entity generated with a getter and setter per field.
- A `XxxManager` class holding all logic while entities are data holders.
- Status strings set from multiple services.
- Entities that inject repositories or HTTP clients.

## Common mistakes

- **Public setters "for the framework".** Fix: use field access or protected setters; public setters reopen every rule to bypass.
- **Injecting repositories or HTTP clients into entities.** A rich entity knows rules, not infrastructure. Fix: pass in what it needs as arguments, or use a domain service.
- **Moving everything into entities.** Pricing across many reservations or availability across rooms does not belong on one reservation. Fix: use a domain service for cross-object rules.
- **Services that ask, decide and set.** `if (r.getStatus() == CONFIRMED) r.setStatus(CANCELLED)` is the anemic pattern even inside a "rich" codebase. Fix: tell the object instead.
- **Duplicating rules in the UI and the domain.** Client-side checks are fine for user experience. Fix: keep the domain as the single authority.
- **Refactoring all at once.** Fix: move one rule at a time, add a domain method, route callers through it, then remove the setter.

## Interview questions

**Q: What is an anemic domain model?**
A model whose entities have state but little or no behaviour, with business rules implemented in separate service classes that read and set fields. Fowler described it as an anti-pattern because it loses the main benefit of objects: keeping data and the rules for it together.

**Q: What are the practical problems with anemic models?**
Rules can be bypassed via setters, they get duplicated across services, invariants hold only if every caller cooperates, and finding "how does cancellation work?" means searching many services. Testing rules often requires wiring services and mocks.

**Q: In a rich model, what goes in services?**
Application services handle orchestration: loading aggregates, transactions, calling other systems, publishing events. Domain services handle rules that span several aggregates or depend on external policy. Neither should make decisions that belong to a single entity.

**Q: Is an anemic model ever the right choice?**
Yes, for simple CRUD applications or reporting, where there are few rules. Building a rich model there adds complexity without benefit. The choice should match how much behaviour the domain actually has.

**Q: How would you refactor an anemic model to a rich one?**
Pick one rule, move it into a method on the entity with an intention-revealing name, change callers to use it, then remove the setters it made unnecessary. Repeat, adding tests at the entity level as you go. See [Refactoring to SOLID](#refactoring-to-solid) for the same incremental mindset.

**Q: Do ORMs or DI containers force an anemic model?**
No. JPA providers such as Hibernate can use field access, so setters aren't needed, and entities can have business methods. Services, whether wired by hand or by a container, can be thin coordinators. Anemic models are a habit, not a framework requirement.

**Q: How do rich models make testing easier?**
Business rules live in plain objects with no dependencies, so a test is just construction plus a method call plus an assertion. In anemic designs the same rule lives in a service that needs repositories and other collaborators mocked before you can exercise it.

**Q: Follow-up: a transfer debits one account and credits another. Should that logic live on `Account`?**
Each `Account` should guard its own balance with `withdraw` and `deposit`, but the transfer itself spans two aggregates, so it belongs in a domain service such as `TransferService` that calls both. That service still makes no decisions about a single account's rules; it only coordinates and handles failure of the second step.

**Q: Follow-up: an admin tool genuinely needs to correct a reservation's refund by hand. Do you add `setRefund` back?**
No. Add an explicit, named operation such as `adjustRefund(amount, reason, adminId)` that validates the amount, records who did it and why, and perhaps raises an audit event. Special cases become first-class, auditable behaviour instead of a back door that bypasses every rule.

## Practice

A banking module has an anemic `Account` with `getBalance`/`setBalance` and a `TransferService` that checks the balance and calls the setters on both accounts; an ATM controller also calls `setBalance` directly. Refactor to a rich model: `Account` exposes `withdraw` and `deposit` that enforce a positive amount, sufficient balance and a daily withdrawal limit of 20,000; `TransferService` becomes a thin domain service that only coordinates two accounts. Show a successful transfer, a transfer blocked by the daily limit, and that a failed transfer leaves both balances unchanged.

**Hint:** Withdraw first; if it throws, nothing has changed yet, so no rollback is needed for the second account.

<details>
<summary>Show solution</summary>

`Account` now owns every rule about its own balance, so the ATM and the transfer service cannot bypass the limit. `TransferService` makes no decisions about balances; it coordinates two aggregates in an order that keeps them consistent when the first step fails.

```java
final class Account {
    private static final long DAILY_LIMIT = 20_000;
    private final String id;
    private long balance;
    private long withdrawnToday;

    Account(String id, long openingBalance) { this.id = id; this.balance = openingBalance; }

    void withdraw(long amount) {
        requirePositive(amount);
        if (amount > balance) throw new IllegalStateException(id + ": insufficient funds");
        if (withdrawnToday + amount > DAILY_LIMIT) throw new IllegalStateException(id + ": daily limit reached");
        balance -= amount;
        withdrawnToday += amount;
    }

    void deposit(long amount) {
        requirePositive(amount);
        balance += amount;
    }

    private static void requirePositive(long amount) {
        if (amount <= 0) throw new IllegalArgumentException("amount must be positive");
    }

    String summary() { return id + "=" + balance; }
}

class TransferService {                                  // domain service spanning two aggregates
    void transfer(Account from, Account to, long amount) {
        from.withdraw(amount);                           // all checks happen here first
        to.deposit(amount);
    }
}

public class Main {
    public static void main(String[] args) {
        Account asha = new Account("ASHA", 50_000);
        Account ravi = new Account("RAVI", 5_000);
        TransferService transfers = new TransferService();

        transfers.transfer(asha, ravi, 15_000);
        System.out.println("After transfer: " + asha.summary() + ", " + ravi.summary());

        try {
            transfers.transfer(asha, ravi, 8_000);
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        System.out.println("Unchanged: " + asha.summary() + ", " + ravi.summary());

        try {
            ravi.withdraw(-100);
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        ravi.withdraw(4_000);
        System.out.println("ATM withdrawal: " + ravi.summary());
    }
}
```

```output
After transfer: ASHA=35000, RAVI=20000
Rejected: ASHA: daily limit reached
Unchanged: ASHA=35000, RAVI=20000
Rejected: amount must be positive
ATM withdrawal: RAVI=16000
```

In a real system the two steps would run in one database transaction, or the transfer would be modelled with its own state if accounts live in different services.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Anemic | Data in entities, decisions in services |
| Rich | Entities own their rules and transitions |
| Real test | Who makes the decision: the service or the entity? |
| Smell | Setters for status, totals, refunds |
| Services in rich model | Thin orchestration; domain services for cross-object rules |
| Overdoing it | Entities must not inject repositories or clients |
| Fine for | Simple CRUD and reporting (Transaction Script) |
| Refactor | One rule at a time, remove setters as you go |

## Quiz

```quiz
[
  {"q": "Which code is a sign of an anemic model?", "options": ["reservation.cancel(now)", "Money.plus(other)", "if (r.getStatus() == CONFIRMED) { r.setStatus(CANCELLED); r.setRefund(x); } in a service", "A thin service that loads, calls a method and saves"], "answer": 2, "why": "The service is making the decision and pushing state in through setters."},
  {"q": "In a rich domain model, what should an application service typically do?", "options": ["Load the aggregate, tell it what happened, save it", "Calculate refunds and set them on the entity", "Hold all invariants", "Expose entity setters to controllers"], "answer": 0, "why": "Application services orchestrate; decisions about one entity belong to that entity."},
  {"q": "When is an anemic model a reasonable choice?", "options": ["When rules must hold across many entry points", "When state transitions must be guarded", "When business rules change weekly", "In a simple CRUD app with very little business logic"], "answer": 3, "why": "With few rules there is little to encapsulate, so a richer model adds cost without much benefit."},
  {"q": "A Reservation entity has an injected EmailClient and ReservationRepository so it can save itself and send emails. What is the problem?", "options": ["Nothing, that is what rich means", "It mixes infrastructure into the domain object, making it hard to test and reason about", "Entities cannot have fields", "Records should be used instead"], "answer": 1, "why": "Rich entities hold business rules, not infrastructure; saving and emailing belong in application services."},
  {"q": "An admin needs to override a refund manually. What is the rich-model approach?", "options": ["Add a public setRefund method", "Edit the database directly", "Add a named operation like adjustRefund(amount, reason, adminId) with its own checks", "Make refund a public field"], "answer": 2, "why": "Exceptional cases become explicit, validated and auditable behaviour rather than a setter that bypasses every rule."}
]
```
