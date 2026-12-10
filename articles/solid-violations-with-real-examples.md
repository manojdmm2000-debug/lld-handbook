---
title: SOLID Violations (with real examples)
importance: High
minutes: 19
summary: How each SOLID principle gets broken in real code, including well-known JDK cases, and the smells that let you spot and fix violations fast in a review.
---

> **In one line:** Most SOLID violations show up as a handful of recognisable smells, they usually travel in groups, and even the JDK contains famous examples worth knowing by name.

> **Analogy:** A doctor does not memorise every disease; they learn symptoms that point to a few likely causes, then confirm. Reviewing a design works the same way: a growing `switch`, an override that throws, a `new` on a database client are symptoms, and each points to a principle and a standard treatment. The analogy breaks down in one way: in code, several "diseases" usually share one root cause, so treating the right one often cures the rest.

A payments team reviews a pull request that adds UPI support. The diff touches eight files: a new `case` in a `switch` in the payment service, a type check in the cancellation flow, a `voidAuthorization()` in the UPI class that throws, a hard-coded SMTP client in the checkout code, and the 1,400-line `PaymentManager` grows again. Nothing in the change is unusual. Each of those edits is a small SOLID violation that the team has learned to live with, and together they are why "add one payment method" takes a week. Recognising these smells by name, and knowing the fix for each, is exactly what interviewers probe when they ask "what is wrong with this design?".

## The idea

Each principle has a typical way of being broken. Learn the left two columns of this table and you can diagnose most designs within minutes.

| Principle | Typical smell | Why it hurts | Usual fix |
|---|---|---|---|
| [SRP](#single-responsibility-principle-srp) | A class several teams edit; names like `Manager`, `Helper`, `Util` | Unrelated changes collide; tests need huge setup | Split by actor or reason to change |
| [OCP](#open-closed-principle-ocp) | A `switch` or `if`-chain on a type code that grows with each feature | Every new variant edits tested code | Interface plus one class per behaviour variant |
| [LSP](#liskov-substitution-principle-lsp) | Overrides that throw `UnsupportedOperationException` or do nothing; callers using `instanceof` | Polymorphic code fails at runtime for some subtypes | Fix the contract or split capabilities; prefer composition |
| [ISP](#interface-segregation-principle-isp) | Implementers with empty or `null`-returning methods; adapter classes full of no-ops | Clients and implementers coupled to unused methods | Role interfaces sized for each client |
| [DIP](#dependency-inversion-principle-dip) | `new` of infrastructure inside business code; static calls to clocks, randomness or I/O | Untestable rules, vendor lock-in | Core-owned interfaces, constructor injection |

### Violations travel in groups

The most useful insight for an interview is that violations cause each other. A typical chain in the payment example looks like this:

1. `PaymentMethod` is too wide: it includes `voidAuthorization()`, which only cards support (**ISP**).
2. UPI cannot honour it, so its override throws (**LSP**).
3. Callers now check the type before cancelling (`if (type.equals("UPI"))`), which is a type switch (**OCP**): every new method means editing the caller.
4. The same `PaymentManager` also sends emails and builds the finance report, so three teams edit it (**SRP**), and it creates its own SMTP client, so none of this can be tested without a mail server (**DIP**).

Fixing the root, a contract that matches what callers actually need, removes the LSP override and the type switch at once. That is why it pays to ask "which violation caused the others?" before refactoring.

> **Key insight:** An LSP violation is often a contract written at the wrong level. Callers did not want "void an authorisation"; they wanted "give the customer their money back". Raise the contract to that level and every payment method can honour it in its own way.

### Smell is not proof

A smell is a reason to look, not a verdict. A `switch` in one factory, or a `switch` over an `enum` whose set of constants is closed by design, is fine. A large class that only one team edits and that rarely changes may not be worth splitting. A static `Math.max` call is not a DIP violation; `LocalDate.now()` inside a pricing rule is, because it makes the rule depend on a global, uncontrollable detail. The question is always the consequence: what change, test or bug does this structure make harder?

> **Interview tip:** Name the consequence, not just the principle. "This violates OCP" is weak. "Every new payment method edits `checkout`, which is tested code shared by all methods" is what an interviewer wants to hear, followed by the fix.

### A review checklist

When an interviewer hands you a class, scan in this order:

1. **Size and name.** Over a few hundred lines, or named `Manager`? Look for multiple actors (SRP).
2. **Branching on type.** `switch (type)` or `instanceof` chains? Ask whether variants keep arriving (OCP, LSP).
3. **Overrides.** Any that throw, return `null` or do nothing? (LSP, ISP).
4. **Construction.** Does business code call `new` on databases, mailers or HTTP clients, or use static `now()` and random? (DIP).
5. **Parameters.** Does a method take a large interface but use one method of it? (ISP, Law of Demeter).

### Why the JDK keeps its mistakes

The Java platform has kept backward compatibility for decades, so it preserves design decisions that are now cautionary tales: `java.util.Date` mixing responsibilities, `Stack extends Vector`, `Timestamp extends Date`. The platform's answer is to add better alternatives (`java.time`, `Deque`) rather than break millions of programs. The same reasoning applies at work: a stable, published API with a known flaw is often wrapped or superseded, not rewritten.

## How it works in code

First, the JDK cases. Every line this program prints, except the last, is a contract surprise for code that trusts the base type.

```java
import java.sql.Timestamp;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        // LSP: equals is not symmetric between Date and its subclass Timestamp
        java.util.Date date = new java.util.Date(1_000L);
        Timestamp ts = new Timestamp(1_000L);
        System.out.println("date.equals(ts) = " + date.equals(ts));
        System.out.println("ts.equals(date) = " + ts.equals(date));

        // LSP: java.sql.Date is a java.util.Date that refuses toInstant()
        java.util.Date sqlDate = java.sql.Date.valueOf("2026-01-15");
        try {
            System.out.println(sqlDate.toInstant());
        } catch (UnsupportedOperationException e) {
            System.out.println("sql.Date.toInstant() -> UnsupportedOperationException");
        }

        // Inheritance misuse: Stack inherits Vector, so the middle is reachable
        Stack<String> undo = new Stack<>();
        undo.push("type A"); undo.push("type B");
        undo.add(0, "sneaky insert at bottom");
        System.out.println("Stack contents: " + undo);

        // ISP / optional operations: a List that cannot be added to
        List<String> methods = Collections.unmodifiableList(Arrays.asList("CARD", "UPI"));
        try {
            methods.add("WALLET");
        } catch (UnsupportedOperationException e) {
            System.out.println("unmodifiableList(...).add -> UnsupportedOperationException");
        }

        // A safer modern alternative for a stack
        Deque<String> history = new ArrayDeque<>();
        history.push("type A"); history.push("type B");
        System.out.println("Deque pop: " + history.pop());
    }
}
```

```output
date.equals(ts) = true
ts.equals(date) = false
sql.Date.toInstant() -> UnsupportedOperationException
Stack contents: [sneaky insert at bottom, type A, type B]
unmodifiableList(...).add -> UnsupportedOperationException
Deque pop: type B
```

Now the application code from the opening scenario, the kind you are more likely to be shown in an interview. These few classes contain all five smells.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        PaymentManager pm = new PaymentManager();
        System.out.println(pm.checkout("CARD", 500, "asha@example.com"));
        System.out.println(pm.checkout("UPI", 250, "ravi@example.com"));
        System.out.println(pm.cancel("CARD", 500));
        System.out.println(pm.cancel("UPI", 250));
        System.out.println(pm.settlementCsv());
        try {
            pm.checkout("WALLET", 99, "meera@example.com");
        } catch (IllegalArgumentException e) {
            System.out.println("WALLET: " + e.getMessage());
        }
    }
}

interface PaymentMethod {                                       // amounts in whole rupees (long), never double
    String authorize(long amount);
    String voidAuthorization(long amount);
}

class CardPayment implements PaymentMethod {
    public String authorize(long amt) { return "card hold " + amt; }
    public String voidAuthorization(long amt) { return "card hold released " + amt; }
}

class UpiPayment implements PaymentMethod {
    public String authorize(long amt) { return "upi debit " + amt; }
    public String voidAuthorization(long amt) {                       // LSP + ISP smell
        throw new UnsupportedOperationException("UPI has no authorization hold");
    }
}

class SmtpMailer {
    SmtpMailer() { System.out.println("[smtp] connecting to mail.prod:25"); }
    void send(String to, String body) { System.out.println("[smtp] " + to + " <- " + body); }
}

class PaymentManager {                                          // SRP smell: payments + email + finance report
    private final SmtpMailer mailer = new SmtpMailer();          // DIP smell: concrete infrastructure
    private final List<String> ledger = new ArrayList<>();

    String checkout(String type, long amt, String email) {
        PaymentMethod m;
        switch (type) {                                         // OCP smell: grows with every method
            case "CARD": m = new CardPayment(); break;
            case "UPI":  m = new UpiPayment(); break;
            default: throw new IllegalArgumentException("unsupported");
        }
        String result = m.authorize(amt);
        ledger.add(type + "," + amt);
        mailer.send(email, "Paid " + amt);
        return result;
    }

    String cancel(String type, long amt) {
        if (type.equals("UPI")) return "upi refund " + amt;     // type check because UPI breaks the contract
        return new CardPayment().voidAuthorization(amt);
    }

    String settlementCsv() { return "settlement: " + String.join(";", ledger); }
}
```

```output
[smtp] connecting to mail.prod:25
[smtp] asha@example.com <- Paid 500
card hold 500
[smtp] ravi@example.com <- Paid 250
upi debit 250
card hold released 500
upi refund 250
settlement: CARD,500;UPI,250
WALLET: unsupported
```

Adding a wallet would mean editing the `switch`, the `cancel` type check and probably the report; every run talks to a mail server; and finance, payments and notifications all edit the same class. The refactor fixes the contract first, then moves each remaining responsibility to its own home.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Ledger ledger = new Ledger();
        RecordingSender receipts = new RecordingSender();
        PaymentService payments = new PaymentService(
                Arrays.asList(new CardPayment(), new UpiPayment(), new WalletPayment()), receipts, ledger);

        System.out.println(payments.checkout("CARD", 500, "asha@example.com"));
        System.out.println(payments.checkout("UPI", 250, "ravi@example.com"));
        System.out.println(payments.checkout("WALLET", 99, "meera@example.com"));
        System.out.println(payments.cancel("CARD", 500));
        System.out.println(payments.cancel("UPI", 250));
        System.out.println(new SettlementReport(ledger).csv());
        System.out.println("receipts: " + receipts.sentTo);
    }
}

interface PaymentMethod {                                       // contract callers actually need
    String type();
    String pay(long amount);
    String reverse(long amount);                              // "give the customer the money back"
}

class CardPayment implements PaymentMethod {
    public String type() { return "CARD"; }
    public String pay(long amt) { return "card hold " + amt; }
    public String reverse(long amt) { return "card hold released " + amt; }
}

class UpiPayment implements PaymentMethod {
    public String type() { return "UPI"; }
    public String pay(long amt) { return "upi debit " + amt; }
    public String reverse(long amt) { return "upi refund " + amt; }   // honours the same contract
}

class WalletPayment implements PaymentMethod {                  // new method: new class, no edits
    public String type() { return "WALLET"; }
    public String pay(long amt) { return "wallet debit " + amt; }
    public String reverse(long amt) { return "wallet credit " + amt; }
}

interface ReceiptSender { void send(String to, String body); }  // port owned by payments core

class RecordingSender implements ReceiptSender {                // an SMTP adapter would also fit here
    final List<String> sentTo = new ArrayList<>();
    public void send(String to, String body) { sentTo.add(to); }
}

class Ledger {
    private final List<String> entries = new ArrayList<>();
    void record(String type, long amt) { entries.add(type + "," + amt); }
    List<String> entries() { return Collections.unmodifiableList(new ArrayList<>(entries)); }
}

class SettlementReport {                                        // finance's reason to change lives here
    private final Ledger ledger;
    SettlementReport(Ledger ledger) { this.ledger = ledger; }
    String csv() { return "settlement: " + String.join(";", ledger.entries()); }
}

class PaymentService {
    private final Map<String, PaymentMethod> methods = new HashMap<>();
    private final ReceiptSender receipts; private final Ledger ledger;

    PaymentService(List<PaymentMethod> all, ReceiptSender receipts, Ledger ledger) {
        for (PaymentMethod m : all) methods.put(m.type(), m);
        this.receipts = receipts; this.ledger = ledger;
    }

    String checkout(String type, long amt, String email) {
        String result = method(type).pay(amt);
        ledger.record(type, amt);
        receipts.send(email, "Paid " + amt);
        return result;
    }

    String cancel(String type, long amt) { return method(type).reverse(amt); }

    private PaymentMethod method(String type) {
        PaymentMethod m = methods.get(type);
        if (m == null) throw new IllegalArgumentException("unsupported " + type);
        return m;
    }
}
```

```output
card hold 500
upi debit 250
wallet debit 99
card hold released 500
upi refund 250
settlement: CARD,500;UPI,250;WALLET,99
receipts: [asha@example.com, ravi@example.com, meera@example.com]
```

Map each smell to its fix: `reverse` is a contract every method can honour, so the throwing override and the type check disappear (LSP, ISP). The `switch` became a registry, and `WalletPayment` was added without editing `PaymentService` (OCP). Receipts go through a core-owned `ReceiptSender` port, so the run needed no mail server (DIP). The finance export moved to `SettlementReport`, which finance can change alone (SRP).

> **Watch out:** Do not refactor all five smells in one giant commit in real life. Fix the contract first (it unblocks the others), then extract one responsibility at a time with tests green in between. In an interview you can describe the steps in that order.

## Diagram

```mermaid
classDiagram
    class PaymentService {
        ~checkout(type, amt, email)
        ~cancel(type, amt)
    }
    class PaymentMethod {
        <<interface>>
        +type()
        +pay(amount)
        +reverse(amount)
    }
    class ReceiptSender {
        <<interface>>
        +send(to, body)
    }
    class Ledger {
        ~record(type, amt)
        ~entries()
    }
    class SettlementReport {
        ~csv()
    }
    PaymentService --> PaymentMethod
    PaymentService --> ReceiptSender
    PaymentService --> Ledger
    SettlementReport --> Ledger
    PaymentMethod <|.. CardPayment
    PaymentMethod <|.. UpiPayment
    PaymentMethod <|.. WalletPayment
    ReceiptSender <|.. RecordingSender
```

The refactored payment design: methods plug in behind one honest contract, receipts go through a port, and the finance report reads the ledger from its own class.

## When to use it and when not to

| Treat as a real violation | Treat with judgement |
|---|---|
| The smell is in code that changes often | Stable legacy code nobody touches |
| Bugs or merge conflicts already trace back to it | A two-case `switch` over an `enum` in a single factory method |
| It blocks testing of business rules | Optional operations in well-known JDK interfaces you only consume |
| New variants keep arriving | Small scripts and prototypes |
| It is in a public API others will extend | Internal code where one direct edit is cheaper than a new abstraction |

Trade-off: fixing every smell everywhere produces an abstraction-heavy codebase, which is its own problem (see [Overengineering vs Good Design](#overengineering-vs-good-design)). Prioritise hotspots: files with frequent changes and frequent bugs. The refactor above grew the code from five types to nine; that is worth it because payment methods keep arriving, and would not be for a two-method internal tool.

## Real-world usage

- **`java.util.Date` (SRP)**: in JDK 1.0 it represented an instant and also handled calendar fields and string parsing. JDK 1.1 deprecated most of those methods in favour of `Calendar` and `DateFormat`, and Java 8's `java.time` separated `Instant`, `LocalDate`, `ZonedDateTime` and `DateTimeFormatter`.
- **`java.sql.Timestamp` (LSP)**: it extends `java.util.Date`, and its Javadoc says the relationship is implementation inheritance, not type inheritance, and that `equals` is not symmetric with `Date.equals`.
- **`java.sql.Date` (LSP)**: it extends `java.util.Date` but throws `UnsupportedOperationException` from `toInstant()` because it has no time component.
- **`java.util.Stack` (inheritance misuse)**: it extends `Vector`, so callers can insert or remove at any index; its Javadoc recommends `Deque` implementations such as `ArrayDeque` instead.
- **Collection optional operations and `MouseAdapter` (ISP)**: `Collections.unmodifiableList`, `Collections.emptyList` and `Arrays.asList` reject some mutators, and AWT ships `MouseAdapter` because few clients want all five `MouseListener` methods.
- **`java.time.Clock` (DIP done right)**: the JDK provides it so code can call `LocalDate.now(clock)` and tests can inject `Clock.fixed(...)`.

## In an LLD interview

Interviewers often hand you a flawed class, or add a requirement that exposes a flaw in yours.

- **Parking lot:** a `ParkingLot` class that allocates spots, computes fees with a `switch` on vehicle type, prints tickets and talks to the payment terminal has SRP, OCP and DIP problems at once. Expected fix: `SpotAllocator`, `PricingStrategy`, `PaymentProcessor` port.
- **Hotel booking:** pricing by `switch (roomType)` plus `LocalDate.now()` for seasonal rates is the standard OCP plus DIP pair, and it is exactly the practice exercise below.
- **Library management:** `ReferenceBook extends Book` overriding `checkout()` to throw is the textbook LSP case; split `Borrowable` from `CatalogItem`.
- **Notification service:** a `Notifier` interface with `sendSms`, `sendEmail` and `sendPush` forces each channel class to stub the others (ISP), usually followed by `instanceof` checks in the dispatcher.

**What to say:** "I see three related problems here. The interface promises `voidAuthorization`, which UPI can't do, so it throws and the caller has to check the type: that's ISP leading to LSP leading to an OCP problem. I'd change the contract to `reverse`, which every method can honour, and register methods in a map instead of switching. Separately, I'd inject a `ReceiptSender` instead of creating an SMTP client, and move the settlement report out, because finance owns that."

Red flags interviewers notice:

- Labelling every line with a principle name without explaining what it costs.
- Proposing an interface for every class as the fix, including stable value objects.
- Missing the root cause and fixing the `instanceof` check while leaving the dishonest contract.
- Claiming JDK "violations" you cannot back up.

## Common mistakes

- **Naming the principle without the consequence.** Fix: state the change, test or bug the structure makes harder, then the remedy.
- **Confusing LSP and ISP.** LSP is about subtypes breaking behaviour; ISP is about interfaces being too wide. A fat interface often *causes* LSP violations. Fix: diagnose both and say which came first.
- **Treating every `switch` as an OCP violation.** Fix: allow one selection point in a factory or registry, and a `switch` over an `enum` whose constants are fixed by the domain.
- **Thinking DI equals DIP.** Injecting a concrete `SmtpMailer` still couples the core to SMTP. Fix: inject a core-owned port.
- **Fixing symptoms, not roots.** Replacing the `instanceof` with a boolean `supportsVoid()` keeps the broken contract. Fix: redesign the contract or split capabilities.
- **Inventing JDK "violations".** Fix: quote only documented cases such as `Stack`, `Timestamp`, `java.sql.Date` and collection optional operations.

## Interview questions

**Q: What is a real example of an LSP violation in the JDK?**
`java.sql.Timestamp` extends `java.util.Date`, but its documentation says the inheritance should not be treated as type inheritance, and `equals` is not symmetric between them. `java.sql.Date` also throws `UnsupportedOperationException` from `toInstant()`, which a `java.util.Date` caller would not expect.

**Q: What is wrong with java.util.Stack?**
It extends `Vector`, so it exposes list operations like inserting or removing at any index, which break stack semantics. It is inheritance used for code reuse instead of composition. `Deque` implementations such as `ArrayDeque` are recommended instead.

**Q: How do you spot an OCP violation in a review?**
Look for a conditional on a type code that has grown with every feature, especially if the same `switch` appears in several places. Check the history: if each new variant edits the same method, it is not closed for modification.

**Q: How would you fix business logic that calls LocalDate.now() directly?**
Inject a `java.time.Clock` through the constructor and call `LocalDate.now(clock)`. Production code passes the system clock and tests pass `Clock.fixed(...)`, so results are deterministic. This applies DIP to time.

**Q: Why does the JDK keep these flawed designs?**
Backward compatibility. Millions of programs depend on `Date`, `Stack` and the collections interfaces, so the platform adds better alternatives, like `java.time` and `Deque`, rather than changing or removing the old ones.

**Q: Which smell usually indicates an ISP problem?**
Implementations with empty methods, methods returning `null` or throwing because the operation does not apply, adapter classes whose only job is to provide no-op defaults, and mocks that need many stubs for a single test.

**Q: Follow-up: you find an `instanceof` check in a service. Which principle do you blame, and how do you fix it?**
The `instanceof` is the OCP symptom, but the cause is usually an LSP or ISP problem: a subtype cannot honour the base contract. Fix the contract, for example raise "void" to "reverse", or split the capability into its own interface so the service's parameter type admits only what it can handle; the check then disappears.

**Q: Follow-up: the team has no time for a full refactor. What would you fix first?**
The violation that blocks the most work or causes the most bugs, usually in the most frequently changed file. Fixing a dishonest contract or injecting a hard-coded dependency often gives the biggest payoff because it unblocks testing; splitting a large class can follow incrementally.

**Q: Can fixing SOLID violations make a design worse?**
Yes, if the "violation" is in stable code or the fix adds abstractions no variation needs. Five interfaces for a script that never changes is overengineering. Judge by the cost the structure causes, not by the presence of a smell.

## Practice

A hotel booking service quotes room prices with a `switch (roomType)` over STANDARD and DELUXE, and applies a 20% December surcharge by calling `LocalDate.now()` inside `quote`. Product now wants suites, priced per night plus a fixed butler fee, and QA cannot test the December rule without changing the machine's date. Identify the violations and refactor so a suite is a new class and both seasons can be tested deterministically.

**Hint:** One violation is OCP (the `switch`), the other is DIP (the hidden system clock).

<details>
<summary>Show solution</summary>

Room pricing moves behind a `RoomRate` interface: standard and deluxe share `FlatRate`, and `SuiteRate` adds the butler fee as a new class, with no change to `BookingService`. The seasonal rule becomes a `SeasonalPolicy`, and the current date comes from an injected `Clock`, so the test creates one service for July and one for December using `Clock.fixed`. Production would pass `Clock.systemDefaultZone()`.

```java
import java.time.*;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<RoomRate> rates = Arrays.asList(new FlatRate("STANDARD", 3000), new FlatRate("DELUXE", 5000),
                new SuiteRate(9000, 1500));                          // suite: new class, nothing edited
        Clock offSeason = Clock.fixed(Instant.parse("2026-07-10T08:00:00Z"), ZoneOffset.UTC);
        Clock peak = Clock.fixed(Instant.parse("2026-12-24T08:00:00Z"), ZoneOffset.UTC);

        BookingService july = new BookingService(rates, new DecemberSurcharge(20), offSeason);
        BookingService dec = new BookingService(rates, new DecemberSurcharge(20), peak);
        System.out.println("July DELUXE x2: " + july.quote("DELUXE", 2));
        System.out.println("Dec  DELUXE x2: " + dec.quote("DELUXE", 2));
        System.out.println("Dec  SUITE  x3: " + dec.quote("SUITE", 3));
    }
}

interface RoomRate { String roomType(); long priceFor(int nights); }       // whole rupees, never double

final class FlatRate implements RoomRate {
    private final String roomType; private final long perNight;
    FlatRate(String roomType, long perNight) { this.roomType = roomType; this.perNight = perNight; }
    public String roomType() { return roomType; }
    public long priceFor(int nights) { return perNight * nights; }
}

final class SuiteRate implements RoomRate {
    private final long perNight, butlerFee;
    SuiteRate(long perNight, long butlerFee) { this.perNight = perNight; this.butlerFee = butlerFee; }
    public String roomType() { return "SUITE"; }
    public long priceFor(int nights) { return perNight * nights + butlerFee; }
}

interface SeasonalPolicy { int percentOfBase(LocalDate stayDate); }   // 100 = no change

final class DecemberSurcharge implements SeasonalPolicy {
    private final int surchargePercent;
    DecemberSurcharge(int surchargePercent) { this.surchargePercent = surchargePercent; }
    public int percentOfBase(LocalDate d) { return d.getMonth() == Month.DECEMBER ? 100 + surchargePercent : 100; }
}

class BookingService {
    private final Map<String, RoomRate> rates = new HashMap<>();
    private final SeasonalPolicy season; private final Clock clock;

    BookingService(List<RoomRate> all, SeasonalPolicy season, Clock clock) {
        for (RoomRate r : all) rates.put(r.roomType(), r);
        this.season = season; this.clock = clock;
    }

    long quote(String roomType, int nights) {
        RoomRate rate = Optional.ofNullable(rates.get(roomType))
                .orElseThrow(() -> new IllegalArgumentException("unknown room " + roomType));
        return rate.priceFor(nights) * season.percentOfBase(LocalDate.now(clock)) / 100;
    }
}
```

```output
July DELUXE x2: 10000
Dec  DELUXE x2: 12000
Dec  SUITE  x3: 34200
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| SRP smell | Many actors edit one class; `Manager` names |
| OCP smell | Growing `switch` on type, repeated in several places |
| LSP smell | Throwing or empty overrides, `instanceof` in callers |
| ISP smell | `null` or no-op implementations, huge mocks |
| DIP smell | `new` of infrastructure, static `now()` in business rules |
| Root cause | Violations chain; a wrong-level contract often causes the rest |
| JDK cases | `Date`, `Timestamp`, `java.sql.Date`, `Stack`, `unmodifiableList`, `MouseAdapter` |
| Judgement | Fix hotspots by consequence, not every smell everywhere |

## Quiz

```quiz
[
  {"q": "Why is java.util.Stack considered a design mistake?", "options": ["It is too slow", "It is not generic", "It extends Vector, exposing operations that break stack behaviour", "It cannot hold null"], "answer": 2, "why": "Inheritance from Vector lets callers insert or remove anywhere in the stack."},
  {"q": "A business method calls LocalDate.now() directly. Which principle does the fix with java.time.Clock apply?", "options": ["Dependency Inversion", "Interface Segregation", "Liskov Substitution", "Open/Closed"], "answer": 0, "why": "The rule now depends on an injected abstraction of time instead of a global detail."},
  {"q": "UpiPayment throws from voidAuthorization(), and the service checks the type before cancelling. What is the best root-cause fix?", "options": ["Add a supportsVoid() boolean and keep the check", "Catch UnsupportedOperationException in the service", "Change the contract to an operation every method can honour, such as reverse()", "Make UpiPayment extend CardPayment"], "answer": 2, "why": "A contract at the right level removes both the throwing override and the type check."},
  {"q": "Which statement about a single switch over an enum inside one factory method is most accurate?", "options": ["It always violates OCP", "It is often acceptable because the set of constants is closed and it is the only selection point", "It violates LSP", "It is a DIP violation"], "answer": 1, "why": "One switch over a closed set in one place is a deliberate selection point, not a type check repeated across the code."},
  {"q": "Which JDK class's Javadoc states that its inheritance from java.util.Date is implementation inheritance, not type inheritance?", "options": ["java.time.Instant", "java.util.Calendar", "java.time.LocalDate", "java.sql.Timestamp"], "answer": 3, "why": "Timestamp's documentation warns callers not to treat it generically as a Date."}
]
```
