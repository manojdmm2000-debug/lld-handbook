---
title: Facade
importance: High
minutes: 17
summary: How Facade gives a complex subsystem one simple entry point for common tasks, with a movie-ticket booking example and the god-object trap to avoid.
---

> **In one line:** Facade provides one simple, higher-level interface to a group of subsystem classes, so clients can do common tasks without knowing how the parts fit together.

> **Analogy:** A hotel concierge. You say "I'd like dinner at eight and a taxi afterwards", and the concierge calls the restaurant, the taxi firm and the front desk in the right order, and sorts it out if the restaurant is full. You can still phone the taxi firm yourself if you want something unusual. Where it breaks down: a concierge can use judgement, while a code facade only follows the workflow you wrote, so its failure rules must be explicit.

A movie-ticket backend has separate classes for seat inventory, pricing, payments, ticket issuing and SMS notifications. Booking a seat means holding it, pricing it, charging the card, issuing the ticket, notifying the user, and releasing the seat if anything fails. The mobile app's controller does all six steps itself. The web controller has its own copy, written a month later, which forgets to release the seat when payment is declined, so seats get stuck as "held" and the show looks sold out. Facade puts the booking workflow, including its rollback rule, in one place.

## The idea

A **facade** is a class that sits in front of a subsystem and offers a few task-oriented methods, like `book(user, show, seats)`. Internally it calls the subsystem classes in the right order and handles the cross-cutting rules between them. Clients talk to the facade instead of to five classes.

Two important properties:

- The facade **does not hide the subsystem by force**. Clients with unusual needs can still use the subsystem classes directly. The facade is a convenience, not a wall.
- The facade **does not add new capabilities**. It coordinates what the subsystem already does.

> **Key insight:** The most valuable code in a facade is usually the failure path. Calling five classes in order is easy to copy; releasing the seats, re-crediting the account or cancelling the hold when step four fails is what each copy gets wrong. That is the strongest argument for a facade in an interview.

### The problem shape that signals it

- Several clients repeat the same sequence of calls across multiple classes.
- Getting the sequence wrong causes bugs (missed rollback, wrong order).
- Client code depends on many subsystem classes, so any internal change ripples outward.
- You want a clean boundary between layers, for example between controllers and domain services.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Facade | Offers simple task-level operations; coordinates subsystems | `TicketBookingFacade` |
| Subsystem classes | Do the real work; know nothing about the facade | `SeatInventory`, `PricingEngine`, `PaymentGateway`, `TicketIssuer`, `Notifier` |
| Clients | Call the facade for common tasks | app and web controllers |

### Facade vs the other wrappers

| Pattern | Wraps | Interface it exposes | Goal |
|---|---|---|---|
| Facade | Many classes | New, smaller, task-oriented | Simplify use of a subsystem |
| [Adapter](#adapter) | Usually one class | An existing interface the client expects | Fix a mismatch |
| [Decorator](#decorator) | One object | Same as the wrapped object | Add behaviour |
| [Proxy](#proxy) | One object | Same as the wrapped object | Control access |
| [Mediator](#mediator) | Many peers | Peers talk to the mediator, which talks back | Coordinate peers that would otherwise talk to each other |

The Mediator contrast is subtle: with Facade, communication is one-way (client to facade to subsystem), and the subsystem classes do not know the facade exists. With Mediator, the colleagues know the mediator and send it events.

### Variants

- **Use-case facade**: one class per area (booking, cancellation, refunds). The default, and the best defence against a god object.
- **Facade behind an interface**: clients depend on `BookingService`, with `TicketBookingFacade` as one implementation, so tests and alternative back ends can swap it.
- **Module or package facade**: the only public class of a package or Java module, with the subsystem classes package-private. This turns the convenience into an enforced boundary, a deliberate step beyond the classic pattern.
- **Remote facade / service layer**: a coarse-grained API (one call per use case) in front of fine-grained domain objects, so remote clients do not make ten network calls for one task.
- **System-level facade**: an API gateway or backend-for-frontend service plays the same role across microservices.

> **Interview tip:** In most LLD answers the facade already exists under another name: the `BookingService` or `ParkingLotService` your controller calls. Saying "this service acts as a facade over inventory, pricing and payment" connects the pattern to the design you have drawn instead of adding a new box.

## How it works in code

### Before: the controller orchestrates everything

```java
import java.util.*;

// Subsystem classes of a movie-ticket backend.
class SeatInventory {
    private final Set<String> held = new HashSet<>();
    boolean hold(String show, String seat) { return held.add(show + ":" + seat); }
    void release(String show, String seat) { held.remove(show + ":" + seat); }
}
class PricingEngine {
    int priceFor(String show, String seat) { return seat.startsWith("A") ? 350 : 220; }
}
class PaymentGateway {
    String charge(String user, int amount) {
        if (amount > 1000) throw new IllegalStateException("card declined");
        return "PAY-" + amount;
    }
}
class TicketIssuer {
    String issue(String show, String seat, String paymentId) { return "TKT[" + show + "/" + seat + "/" + paymentId + "]"; }
}
class Notifier {
    void send(String user, String msg) { System.out.println("  sms to " + user + ": " + msg); }
}

// Before: the mobile-app controller orchestrates five subsystems itself,
// including the rollback rule. The web controller has a copy of this too.
public class Main {
    public static void main(String[] args) {
        SeatInventory seats = new SeatInventory();
        PricingEngine pricing = new PricingEngine();
        PaymentGateway payments = new PaymentGateway();
        TicketIssuer issuer = new TicketIssuer();
        Notifier notifier = new Notifier();

        String user = "neha", show = "Dune-7PM", seat = "A4";
        if (!seats.hold(show, seat)) { System.out.println("Seat taken"); return; }
        try {
            int price = pricing.priceFor(show, seat);
            String paymentId = payments.charge(user, price);
            String ticket = issuer.issue(show, seat, paymentId);
            notifier.send(user, "Booked " + ticket);
            System.out.println("App controller got: " + ticket);
        } catch (RuntimeException e) {
            seats.release(show, seat);            // easy to forget in the copy
            System.out.println("Failed: " + e.getMessage());
        }
    }
}
```

```output
  sms to neha: Booked TKT[Dune-7PM/A4/PAY-350]
App controller got: TKT[Dune-7PM/A4/PAY-350]
```

It works for one seat, but the controller now owns pricing order, payment and rollback. Every other entry point (web, kiosk, partner API) must repeat it exactly.

### After: one booking facade

```java
import java.util.*;

class SeatInventory {
    private final Set<String> held = new HashSet<>();
    boolean hold(String show, String seat) { return held.add(show + ":" + seat); }
    void release(String show, String seat) { held.remove(show + ":" + seat); }
}
class PricingEngine {
    int priceFor(String show, String seat) { return seat.startsWith("A") ? 350 : 220; }
}
class PaymentGateway {
    String charge(String user, int amount) {
        if (amount > 1000) throw new IllegalStateException("card declined");
        return "PAY-" + amount;
    }
}
class TicketIssuer {
    String issue(String show, String seat, String paymentId) { return "TKT[" + show + "/" + seat + "/" + paymentId + "]"; }
}
class Notifier {
    void send(String user, String msg) { System.out.println("  sms to " + user + ": " + msg); }
}

final class BookingResult {
    private final boolean ok;
    private final String detail;
    BookingResult(boolean ok, String detail) { this.ok = ok; this.detail = detail; }
    boolean ok() { return ok; }
    String detail() { return detail; }
    @Override public String toString() { return "BookingResult[ok=" + ok + ", detail=" + detail + "]"; }
}

// Facade: one simple entry point for the common use case.
class TicketBookingFacade {
    private final SeatInventory seats;
    private final PricingEngine pricing;
    private final PaymentGateway payments;
    private final TicketIssuer issuer;
    private final Notifier notifier;

    TicketBookingFacade(SeatInventory s, PricingEngine p, PaymentGateway g, TicketIssuer i, Notifier n) {
        seats = s; pricing = p; payments = g; issuer = i; notifier = n;
    }

    BookingResult book(String user, String show, List<String> seatList) {
        List<String> held = new ArrayList<>();
        for (String seat : seatList) {
            if (!seats.hold(show, seat)) { releaseAll(show, held); return new BookingResult(false, seat + " taken"); }
            held.add(seat);
        }
        try {
            int total = seatList.stream().mapToInt(s -> pricing.priceFor(show, s)).sum();
            String paymentId = payments.charge(user, total);
            String ticket = issuer.issue(show, String.join(",", seatList), paymentId);
            notifier.send(user, "Booked " + ticket);
            return new BookingResult(true, ticket);
        } catch (RuntimeException e) {
            releaseAll(show, held);               // rollback rule lives in ONE place
            return new BookingResult(false, e.getMessage());
        }
    }

    private void releaseAll(String show, List<String> held) { held.forEach(s -> seats.release(show, s)); }
}

public class Main {
    public static void main(String[] args) {
        SeatInventory inventory = new SeatInventory();
        TicketBookingFacade booking = new TicketBookingFacade(inventory, new PricingEngine(),
            new PaymentGateway(), new TicketIssuer(), new Notifier());

        System.out.println(booking.book("neha", "Dune-7PM", Collections.singletonList("A4")));
        System.out.println(booking.book("arjun", "Dune-7PM", Arrays.asList("A4", "A5")));
        System.out.println(booking.book("kabir", "Dune-7PM", Arrays.asList("A5", "A6", "A7")));
        // A5 was released by the failed booking above, so it is free again.
        System.out.println(booking.book("zoya", "Dune-7PM", Arrays.asList("A5", "B1")));
    }
}
```

```output
  sms to neha: Booked TKT[Dune-7PM/A4/PAY-350]
BookingResult[ok=true, detail=TKT[Dune-7PM/A4/PAY-350]]
BookingResult[ok=false, detail=A4 taken]
BookingResult[ok=false, detail=card declined]
  sms to zoya: Booked TKT[Dune-7PM/A5,B1/PAY-570]
BookingResult[ok=true, detail=TKT[Dune-7PM/A5,B1/PAY-570]]
```

What changed:

- Clients call `book(user, show, seats)` and get a `BookingResult`. They depend on one class instead of five.
- The rollback rule lives in one place: Kabir's declined payment released A5, A6 and A7, which is why Zoya could book A5 afterwards.
- The facade handles multiple seats atomically from the client's point of view: either all are held and paid for, or none are kept.
- Subsystem classes are unchanged and still usable on their own, for example by an admin tool that only adjusts prices.
- Dependencies are passed into the facade's constructor, so tests can supply a fake `PaymentGateway`. See [Dependency Injection (DI)](#dependency-injection-di).

> **Watch out:** The facade's rollback is only as good as each step's reversibility. Seat holds can be released, but an SMS cannot be unsent and a captured payment needs a refund call. Order the steps so irreversible ones (notification) come last.

In layered designs, this "facade" role is often what a service class in the [Business Logic Layer (BLL)](#business-logic-layer-bll) plays: controllers call one service method per use case, and the service coordinates repositories and gateways.

## Diagram

```mermaid
classDiagram
    class AppController
    class TicketBookingFacade {
        ~book(user, show, seats) BookingResult
    }
    class SeatInventory {
        ~hold(show, seat) boolean
        ~release(show, seat)
    }
    class PricingEngine {
        ~priceFor(show, seat) int
    }
    class PaymentGateway {
        ~charge(user, amount) String
    }
    class TicketIssuer {
        ~issue(show, seat, paymentId) String
    }
    class Notifier {
        ~send(user, msg)
    }
    AppController --> TicketBookingFacade
    TicketBookingFacade --> SeatInventory
    TicketBookingFacade --> PricingEngine
    TicketBookingFacade --> PaymentGateway
    TicketBookingFacade --> TicketIssuer
    TicketBookingFacade --> Notifier
```

The client depends only on the facade, and the facade alone knows how the five subsystem classes cooperate to complete a booking.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| Many clients repeat the same multi-class workflow | There is one client and one simple call |
| A subsystem is complex and most users need a few common operations | The facade would just forward every method one-to-one (no simplification) |
| You want a stable boundary between layers or modules | You are using it to hide a design that should really be simplified |
| You are wrapping a legacy or third-party subsystem to limit its spread | Clients need fine-grained control the facade cannot express |

Trade-offs: a facade is one more class to maintain, and it can grow into a [god object](#avoiding-god-objects) if every new feature adds another method to it. Keep facades focused on one area (booking, refunds, reporting) rather than one facade for the whole application.

## Real-world usage

- **SLF4J** is literally the "Simple Logging Facade for Java": application code calls one small logging API regardless of the backend.
- **`java.nio.file.Files`** (Java 7) turns "open a channel, wrap it in a stream, decode bytes with a charset, split lines, close everything" into one call such as `Files.readAllLines(path, StandardCharsets.UTF_8)`.
- **`java.net.URL.openStream()`** hides protocol-handler lookup, `URLConnection` setup, socket handling and response decoding behind a single method that returns an `InputStream`.
- **A hand-written `JdbcHelper`** in plain-Java projects is a classic home-grown facade: one `query(sql, rowMapper, params...)` method hides getting a `Connection`, preparing the `PreparedStatement`, iterating the `ResultSet`, translating `SQLException` and closing all three in `try-with-resources`.
- **Microservices**: an API gateway or backend-for-frontend aggregates several services into the few calls a mobile app needs, a facade at system scale.

## In an LLD interview

- **BookMyShow / movie tickets**: `BookingService.book(user, show, seats)` over seat inventory, pricing, payment, ticketing and notification, with seat release on failure.
- **ATM**: `AtmFacade.withdraw(card, pin, amount)` over card authentication, ledger, cash dispenser and receipt printer, with a re-credit if the dispenser fails.
- **Parking lot or hotel booking**: `ParkingLotService.park(vehicle)` coordinating spot allocation, ticket issue and gate control; `HotelBookingService.reserve(...)` over availability, pricing and payment.

**What to say:** "Controllers shouldn't know the five steps of a booking, so I'll have a `BookingService` that acts as a facade: it holds the seats, prices them, charges, issues the ticket and notifies, in that order. The important part is the failure path: if payment fails it releases every held seat, and that rule lives in exactly one place. Subsystems are injected, so I can test it with a fake payment gateway. I'll keep one facade per use-case area so it doesn't turn into a god class."

**Red flags interviewers notice:**

- One `SystemManager` facade with every operation in the application.
- Business rules (pricing formulas) written inside the facade instead of the domain classes.
- No failure handling, so the facade just chains calls.
- Subsystems created with `new` inside the facade, making it untestable.

## Common mistakes

- **One giant facade for everything.** `ApplicationFacade` with 80 methods is a god class. Split by use-case area.
- **Putting business rules that belong in the domain into the facade.** Pricing logic belongs in `PricingEngine`; the facade only decides the order of calls and handles failure.
- **Forbidding direct subsystem access by reflex.** A facade is for the common path; advanced clients may legitimately need the parts.
- **Pass-through facades.** If every facade method calls exactly one subsystem method with the same arguments, it adds indirection without simplification.
- **Instantiating subsystems inside the facade with `new`.** That makes the facade impossible to test without real payment calls; inject them.
- **Confusing facade with Adapter.** The question to ask: am I simplifying many things, or converting one thing?

## Interview questions

**Q: What is the difference between Facade and Adapter?**
A facade defines a new, simpler interface over a subsystem of many classes to make it easier to use. An adapter converts one existing interface into a different existing interface the client already expects. Facade simplifies; Adapter translates.

**Q: Does a facade prevent clients from using the subsystem directly?**
Not necessarily. The classic intent is to provide a convenient default path while leaving the subsystem accessible. Some teams additionally restrict access with package visibility or module boundaries, but that is a separate decision.

**Q: How is Facade different from Mediator?**
With a facade, clients call the facade and the facade calls subsystem classes; the subsystem does not know the facade exists. With a mediator, the participating objects know the mediator and communicate through it in both directions.

**Q: What is a real-world facade in the Java ecosystem?**
SLF4J is explicitly a facade over logging backends. In the JDK itself, `java.nio.file.Files` is a facade over channels, streams and charset decoding: `Files.readAllLines(path, charset)` replaces a dozen lines of stream plumbing and resource closing.

**Q: How do you stop a facade from becoming a god object?**
Give each facade one area of responsibility and keep domain rules in domain classes. If a facade keeps growing, split it by use case, such as booking, cancellation and reporting.

**Q: Follow-up: the payment succeeds but issuing the ticket fails. What should the facade do?**
It must compensate in reverse order: refund the payment, then release the seats, and report a clear failure. In a single database this could be one transaction; across external services it is a compensation sequence (a small saga). Making each step idempotent lets the facade retry compensation safely; see [Idempotency](#idempotency).

**Q: Follow-up: two users book the last seat at the same moment through the facade. Who prevents a double booking?**
Not the facade's step order alone. The seat inventory must make `hold` atomic (a synchronized method, a concurrent set's `add`, or a database unique constraint), so exactly one caller succeeds. The facade then relies on that result; it should not try to lock the whole booking flow, which would serialise every booking in the system.

**Q: Should controllers ever call subsystem classes directly if a facade exists?**
For the common use case, no; going around the facade duplicates the workflow it protects. For a genuinely different task, such as an admin screen that only edits prices, calling `PricingEngine` directly is fine. The rule is "use the facade for its use case", not "never touch the subsystem".

**Q: How does Facade relate to the Law of Demeter?**
Clients that would otherwise reach through several objects to get work done can talk to one immediate collaborator, the facade. That reduces how much of the subsystem's structure the client must know.

## Practice

Design the withdrawal flow of an ATM. The subsystems are a card authenticator (PIN check), an account ledger (debit, credit, balance), a cash dispenser that can run out of notes, and a receipt printer. The ATM screen should make one call and get a message back. Two rules are mandatory: invalid amounts are rejected before any money moves, and a customer is never left debited without receiving cash. Show a wrong PIN, a successful withdrawal, insufficient balance, an invalid amount and an empty dispenser.

**Hint:** Validate first, debit second, dispense third, and give the dispense step a compensation.

<details>
<summary>Show solution</summary>

`AtmFacade.withdraw` is the only method the screen needs. It checks the PIN and the amount before touching the ledger, debits, and if the dispenser fails it re-credits the account. The final balance proves the failed attempt left the customer whole. The subsystem classes know nothing about the facade.

```java
import java.util.*;

// ----- Subsystem classes (unchanged, usable on their own) -----
class CardAuthenticator {
    private final Map<String, String> pins = new HashMap<>();
    { pins.put("CARD-1", "1234"); pins.put("CARD-2", "9999"); }
    boolean verify(String card, String pin) { return pin.equals(pins.get(card)); }
}

class AccountLedger {
    private final Map<String, Integer> balance = new HashMap<>();
    { balance.put("CARD-1", 5000); balance.put("CARD-2", 800); }
    void debit(String card, int amount) {
        if (balance.get(card) < amount) throw new IllegalStateException("insufficient balance");
        balance.merge(card, -amount, Integer::sum);
    }
    void credit(String card, int amount) { balance.merge(card, amount, Integer::sum); }
    int balanceOf(String card) { return balance.get(card); }
}

class CashDispenser {
    private int notesOf500 = 6;                    // cash cassette holds Rs 3000
    void dispense(int amount) {
        if (amount / 500 > notesOf500) throw new IllegalStateException("ATM out of cash");
        notesOf500 -= amount / 500;
    }
}

class ReceiptPrinter {
    String print(String card, int amount, int balance) { return "receipt: " + card + " -" + amount + ", bal " + balance; }
}

// ----- Facade: the withdrawal use case, including its compensation rule -----
class AtmFacade {
    private final CardAuthenticator auth;
    private final AccountLedger ledger;
    private final CashDispenser dispenser;
    private final ReceiptPrinter printer;

    AtmFacade(CardAuthenticator a, AccountLedger l, CashDispenser d, ReceiptPrinter p) {
        auth = a; ledger = l; dispenser = d; printer = p;
    }

    String withdraw(String card, String pin, int amount) {
        if (!auth.verify(card, pin)) return "denied: wrong PIN";
        if (amount <= 0 || amount % 500 != 0) return "denied: amount must be a multiple of 500";   // validate before money moves
        try {
            ledger.debit(card, amount);
        } catch (IllegalStateException e) {
            return "denied: " + e.getMessage();
        }
        try {
            dispenser.dispense(amount);
        } catch (IllegalStateException e) {
            ledger.credit(card, amount);           // compensate: never debit without cash
            return "failed: " + e.getMessage() + " (account re-credited)";
        }
        return printer.print(card, amount, ledger.balanceOf(card));
    }
}

public class Main {
    public static void main(String[] args) {
        AccountLedger ledger = new AccountLedger();
        AtmFacade atm = new AtmFacade(new CardAuthenticator(), ledger, new CashDispenser(), new ReceiptPrinter());

        System.out.println(atm.withdraw("CARD-1", "0000", 1000));
        System.out.println(atm.withdraw("CARD-1", "1234", 2000));
        System.out.println(atm.withdraw("CARD-2", "9999", 1500));
        System.out.println(atm.withdraw("CARD-1", "1234", 750));
        System.out.println(atm.withdraw("CARD-1", "1234", 1500));
        System.out.println("CARD-1 balance now: " + ledger.balanceOf("CARD-1"));
    }
}
```

```output
denied: wrong PIN
receipt: CARD-1 -2000, bal 3000
denied: insufficient balance
denied: amount must be a multiple of 500
failed: ATM out of cash (account re-credited)
CARD-1 balance now: 3000
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | One simple interface to a complex subsystem |
| Shape | Task-level methods that coordinate many classes |
| Not a wall | Subsystem stays usable directly |
| Adds | Ordering and failure handling, not new capabilities |
| Danger | God-object facade, pass-through facade |
| Real uses | SLF4J, `java.nio.file.Files`, a JDBC helper class |
| vs Adapter | Facade simplifies many; Adapter converts one |
| Most valuable part | The failure and compensation path |

## Quiz

```quiz
[
  {"q": "Which statement best describes a facade?", "options": ["It has the same interface as one wrapped object", "It provides a simpler, task-level interface over several subsystem classes", "It converts one interface into another expected one", "It controls lazy access to an expensive object"], "answer": 1, "why": "Facade simplifies use of a subsystem with a new, smaller interface."},
  {"q": "In the booking example, where should the rule 'release held seats if payment fails' live?", "options": ["In every controller", "In the PaymentGateway", "In the facade's booking method", "In the Notifier"], "answer": 2, "why": "It is a coordination rule across subsystems, which is the facade's job."},
  {"q": "Why is a facade whose every method forwards one call, with the same arguments, to one subsystem class a problem?", "options": ["It adds indirection without simplifying anything", "It breaks the subsystem", "It becomes an adapter", "It makes the subsystem thread-unsafe"], "answer": 0, "why": "A facade earns its place by reducing complexity; pure pass-through adds none."},
  {"q": "How does Facade differ from Mediator?", "options": ["Facade objects know each other; Mediator objects do not", "They are the same pattern", "Subsystem classes do not know the facade, while mediator colleagues know and talk to the mediator", "Mediator only works with one class"], "answer": 2, "why": "Facade communication is one-way into the subsystem; Mediator is two-way between colleagues and the mediator."},
  {"q": "An ATM facade debits the account and then the dispenser jams. What must the facade do?", "options": ["Re-credit the account and report a failure", "Print the receipt anyway", "Retry the debit", "Nothing, the dispenser will handle it"], "answer": 0, "why": "Coordinating compensation across subsystems is exactly the rule a facade should own."}
]
```
