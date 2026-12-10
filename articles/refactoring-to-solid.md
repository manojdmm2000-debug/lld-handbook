---
title: Refactoring to SOLID
importance: High
minutes: 20
summary: Refactor a messy booking class into a SOLID design in small, safe steps, keeping behaviour identical and stopping where more change stops paying.
---

> **In one line:** Refactoring to SOLID means improving the structure of working code in small, safe steps, each guided by one principle, while the observable behaviour stays exactly the same.

> **Analogy:** Renovating a restaurant kitchen while it keeps serving dinner. You move one station at a time and cook a test dish after every move. Where it breaks down: in code, version control undoes a step in seconds, which is why tiny steps are so cheap.

A concert ticketing startup has one class, `BookingManager`, that checks seats, prices tickets, applies student discounts, validates cards and UPI IDs, updates a static seat map and prints the confirmation email. It works. Now the business wants wallet payments, an "early bird" pricing rule, and email moved to a notification service. Every request lands in the same 25-line method. Rewriting is risky and slow; refactoring step by step is how real teams fix this.

## The idea

### What refactoring is, and is not

**Refactoring**, as Martin Fowler defines it in *Refactoring* (first edition 1999 with Java examples, second edition 2018 with JavaScript examples), is changing the internal structure of code without changing its observable behaviour. Callers and tests cannot tell the difference; only the next developer can, because the next change is easier. A **rewrite**, by contrast, replaces code wholesale, often drifts in behaviour, and delivers nothing until it is finished.

Kent Beck's "two hats" image, which Fowler uses in the book, captures the discipline: at any moment you are either adding function or refactoring, never both.

### Rule 1: lock behaviour before touching anything

Before the first move, capture what the code does today. Michael Feathers, in *Working Effectively with Legacy Code* (2004), calls these **characterization tests**: tests that record current behaviour, right or wrong, so that any change shows up. They document reality, not the specification. If the old code charges a strange fee on a corner case, the test asserts that strange fee. Fixing it is a separate, deliberate change.

When unit tests are hard to write, a "golden master" works: run a fixed script of inputs, save the output, and compare later runs against it, as step 0 below does.

### Rule 2: take small, reversible steps

Each step applies one named move (Extract Class, Replace Conditional with Polymorphism, Introduce Parameter Object), then you rerun the checks. If they fail, the cause is the last small step, and you revert it rather than debug it.

> **Key insight:** Kent Beck summarised the purpose of refactoring as "make the change easy, then make the easy change". You refactor toward the change you actually need next, not toward an abstract ideal of SOLID.

### Why SOLID gives a useful order

Each principle targets a different smell, so the principles suggest a sequence of moves:

| Step | Principle | Smell in the messy class | Move |
|---|---|---|---|
| 0 | none | No safety net | Pin current output with a script or tests |
| 1 | [SRP](#single-responsibility-principle-srp) | One method does pricing, payment, storage and email | Extract a class per responsibility |
| 2 | [OCP](#open-closed-principle-ocp) | `if`-chain on payment type and customer type | Interface per growing variant, lookup by key |
| 3 | [LSP](#liskov-substitution-principle-lsp) | Each payment branch fails differently | One contract every payment honours |
| 4 | ISP | (check only) Do clients see methods they do not use? | Split only if yes |
| 5 | [DIP](#dependency-inversion-principle-dip) | Static map and `System.out` hard-wired | Core-owned interfaces, constructor injection |

The order is not sacred, but SRP first usually makes the rest obvious: once responsibilities live in their own classes, variation points and hard-wired dependencies become visible.

### Seams: how to start when the code fights back

Feathers defines a **seam** as a place where you can change behaviour without editing the code at that spot, such as a constructor parameter or an overridable method. Legacy code often has none, which is why the first refactoring is sometimes just creating one: passing a collaborator in instead of calling `new` inside, or wrapping a static call behind a small interface. Once a seam exists, a test can substitute a fake.

> **Watch out:** "Refactoring" is often used loosely to mean any cleanup, including behaviour changes. In an interview, use the strict meaning and say so. A pure refactor needs no product sign-off.

## How it works in code

### Step 0: the messy class and its pinned behaviour

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        BookingManager m = new BookingManager();
        System.out.println(m.book("asha@mail", "STUDENT", "Coldplay", 1, "CARD", "4111222233334444"));
        System.out.println(m.book("ravi@mail", "VIP", "Coldplay", 1, "UPI", "ravi@okbank"));
        System.out.println(m.book("meera@mail", "REGULAR", "Coldplay", 1, "CARD", "5555666677778888"));
        System.out.println(m.book("dev@mail", "REGULAR", "Arijit Live", 2, "UPI", "dev-at-bank"));
        System.out.println(m.book("kiran@mail", "REGULAR", "Arijit Live", 2, "WALLET", "W-9"));
    }
}

class BookingManager {
    static Map<String, Integer> seatsLeft = new HashMap<>();
    static { seatsLeft.put("Coldplay", 2); seatsLeft.put("Arijit Live", 100); }
    static List<String> bookings = new ArrayList<>();

    String book(String user, String userType, String show, int qty, String payType, String payRef) {
        if (!seatsLeft.containsKey(show)) return "ERROR no such show";
        if (seatsLeft.get(show) < qty) return "ERROR sold out";
        long price = show.equals("Coldplay") ? 4500 : 2000;    // whole rupees
        long total = price * qty;
        if (userType.equals("STUDENT")) total = total * 90 / 100;
        long fee = userType.equals("VIP") ? 0 : 50 * qty;
        total = total + fee;
        String receipt;
        if (payType.equals("CARD")) {
            if (payRef.length() != 16) return "ERROR bad card";
            receipt = "CARD-" + payRef.substring(12);
        } else if (payType.equals("UPI")) {
            if (!payRef.contains("@")) return "ERROR bad upi id";
            receipt = "UPI-" + payRef;
        } else {
            return "ERROR unsupported payment " + payType;
        }
        seatsLeft.put(show, seatsLeft.get(show) - qty);
        bookings.add(user + ":" + show + ":" + qty);
        System.out.println("EMAIL " + user + ": " + qty + " x " + show + ", paid " + total + " (" + receipt + ")");
        return "OK " + total;
    }
}
```

```output
EMAIL asha@mail: 1 x Coldplay, paid 4100 (CARD-4444)
OK 4100
EMAIL ravi@mail: 1 x Coldplay, paid 4500 (UPI-ravi@okbank)
OK 4500
ERROR sold out
ERROR bad upi id
ERROR unsupported payment WALLET
```

This output is the contract: every later version must print exactly these lines for the same five calls.

> **Interview tip:** In a machine coding round, a `main` that runs fixed scenarios is an acceptable golden master; say you would turn it into JUnit tests in real code.

### Step 1: SRP, pull responsibilities apart

Label each block of `book` by who would ask to change it: the pricing team (price, discount, fee), the payments team (card and UPI checks), operations (seat counts) and the CRM team (email). Extract one class per label, leaving `book` as a coordinator. The classes stay concrete for now.

```java
// sketch of the extracted classes (bodies moved unchanged from book)
class TicketPricer  { long total(String show, String userType, int qty) { /* moved as is */ } }
class PaymentDesk   { String charge(String payType, String payRef)      { /* moved as is */ } }
class SeatStore     { boolean has(String show, int qty) { /* ... */ } void reserve(String show, int qty) { /* ... */ } }
class EmailSender   { void confirm(String user, int qty, String show, long total, String receipt) { /* ... */ } }
```

Rerun: same output, and each piece can now be tested alone.

### Step 2: OCP, replace the growing type branch with types

Two `if`-chains branch on type codes. Payment type is the one that keeps growing (wallet is next), so it gets an interface and a lookup by key. Customer type becomes an `enum` carrying its payable percentage and fee, which is enough for a small fixed set; an interface there would be speculative (YAGNI).

```java
interface PaymentMethod { String code(); String charge(String reference); }
enum CustomerType { REGULAR(100, 50), STUDENT(90, 50), VIP(100, 0); /* payable percent, fee per ticket; fields and constructor as in the final code */ }
```

### Step 3: LSP, give every payment the same contract

The original signalled failures by returning slightly different strings. If a future `WalletPayment` returned `null` on failure, callers would break. So the contract becomes explicit: `charge` returns a receipt on success and throws `PaymentRejected` with a reason on failure, and never returns `null`. Card and UPI honour it, and a shared contract test run against every `PaymentMethod` would keep new ones honest.

### Step 4: ISP, check and deliberately do nothing

Is any client forced to depend on methods it does not use? `PaymentMethod` has two methods, both used by the booking flow. There is no refund client yet. Splitting into `Chargeable` and `Refundable` now would be guessing, so we stop. Knowing when a principle does not call for a change is part of the skill.

### Step 5: DIP, invert the infrastructure dependencies

The static map and `System.out` are details. The booking flow should depend on interfaces it owns, `SeatInventory` and `Notifier`, with concrete versions passed in through the constructor. Here is the final result, driven by the same script.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> seats = new HashMap<>();
        seats.put("Coldplay", 2); seats.put("Arijit Live", 100);
        Map<String, Long> prices = new HashMap<>();             // whole rupees
        prices.put("Coldplay", 4500L); prices.put("Arijit Live", 2000L);
        BookingService m = new BookingService(
                new InMemorySeats(seats),
                new TicketPricer(prices),
                Arrays.asList(new CardPayment(), new UpiPayment()),
                new ConsoleEmail());
        System.out.println(m.book("asha@mail", "STUDENT", "Coldplay", 1, "CARD", "4111222233334444"));
        System.out.println(m.book("ravi@mail", "VIP", "Coldplay", 1, "UPI", "ravi@okbank"));
        System.out.println(m.book("meera@mail", "REGULAR", "Coldplay", 1, "CARD", "5555666677778888"));
        System.out.println(m.book("dev@mail", "REGULAR", "Arijit Live", 2, "UPI", "dev-at-bank"));
        System.out.println(m.book("kiran@mail", "REGULAR", "Arijit Live", 2, "WALLET", "W-9"));
    }
}

enum CustomerType {
    REGULAR(100, 50), STUDENT(90, 50), VIP(100, 0);
    final int payablePercent; final long feePerTicket;
    CustomerType(int payablePercent, long fee) { this.payablePercent = payablePercent; this.feePerTicket = fee; }
}

class PaymentRejected extends RuntimeException { PaymentRejected(String why) { super(why); } }

interface PaymentMethod { String code(); String charge(String reference); }   // receipt or throws
interface SeatInventory { boolean exists(String show); boolean has(String show, int qty); void reserve(String show, int qty); }
interface Notifier { void confirmed(String user, int qty, String show, long total, String receipt); }

class CardPayment implements PaymentMethod {
    public String code() { return "CARD"; }
    public String charge(String ref) {
        if (ref.length() != 16) throw new PaymentRejected("bad card");
        return "CARD-" + ref.substring(12);
    }
}
class UpiPayment implements PaymentMethod {
    public String code() { return "UPI"; }
    public String charge(String ref) {
        if (!ref.contains("@")) throw new PaymentRejected("bad upi id");
        return "UPI-" + ref;
    }
}

class TicketPricer {
    private final Map<String, Long> basePrice;
    TicketPricer(Map<String, Long> basePrice) { this.basePrice = basePrice; }
    long total(String show, CustomerType type, int qty) {
        return basePrice.get(show) * qty * type.payablePercent / 100 + type.feePerTicket * qty;
    }
}

class InMemorySeats implements SeatInventory {
    private final Map<String, Integer> left;
    InMemorySeats(Map<String, Integer> initial) { left = new HashMap<>(initial); }
    public boolean exists(String show) { return left.containsKey(show); }
    public boolean has(String show, int qty) { return left.get(show) >= qty; }
    public void reserve(String show, int qty) { left.merge(show, -qty, Integer::sum); }
}

class ConsoleEmail implements Notifier {
    public void confirmed(String user, int qty, String show, long total, String receipt) {
        System.out.println("EMAIL " + user + ": " + qty + " x " + show + ", paid " + total + " (" + receipt + ")");
    }
}

class BookingService {
    private final SeatInventory seats; private final TicketPricer pricer;
    private final Map<String, PaymentMethod> payments = new HashMap<>(); private final Notifier notifier;

    BookingService(SeatInventory s, TicketPricer p, List<PaymentMethod> methods, Notifier n) {
        seats = s; pricer = p; notifier = n;
        for (PaymentMethod pm : methods) payments.put(pm.code(), pm);
    }

    String book(String user, String userType, String show, int qty, String payType, String payRef) {
        if (!seats.exists(show)) return "ERROR no such show";
        if (!seats.has(show, qty)) return "ERROR sold out";
        long total = pricer.total(show, CustomerType.valueOf(userType), qty);
        PaymentMethod method = payments.get(payType);
        if (method == null) return "ERROR unsupported payment " + payType;
        try {
            String receipt = method.charge(payRef);
            seats.reserve(show, qty);
            notifier.confirmed(user, qty, show, total, receipt);
            return "OK " + total;
        } catch (PaymentRejected e) {
            return "ERROR " + e.getMessage();
        }
    }
}
```

```output
EMAIL asha@mail: 1 x Coldplay, paid 4100 (CARD-4444)
OK 4100
EMAIL ravi@mail: 1 x Coldplay, paid 4500 (UPI-ravi@okbank)
OK 4500
ERROR sold out
ERROR bad upi id
ERROR unsupported payment WALLET
```

The output matches step 0 line for line: a refactor, not a rewrite. The original `bookings` list was written but never read, so it was removed (confirm with a usage search in real code). Money is whole rupees in a `long` in both versions, and the student discount is the same integer arithmetic (`* 90 / 100` became `* payablePercent / 100`), so the totals match exactly. Had step 0 used `double`, switching to `long` or `BigDecimal` would change what is printed (`4100.0` becomes `4100`), so it would belong in its own deliberate commit, not inside the refactor.

> **Watch out:** The original priced an unknown type like `"GOLD"` silently as regular; the new code's `CustomerType.valueOf` throws `IllegalArgumentException`. The pinned script never sent an unknown type, so the golden master missed this drift. Pin edge cases before refactoring.

### What the business requests cost now

- **Wallet payments:** add `WalletPayment implements PaymentMethod` and pass it in the list. No existing class changes.
- **Early bird pricing:** change `TicketPricer` only; its tests need no seats, payments or email.
- **Notification service instead of email:** write a new `Notifier` implementation. `BookingService` is untouched.

We did not add a factory, an abstract payment base class, an event bus, or interfaces for `TicketPricer` and `CustomerType`. None was needed by a current change. Stopping at the right point is covered in [Overengineering vs Good Design](#overengineering-vs-good-design).

## Diagram

```mermaid
classDiagram
    class BookingService {
        ~book()
    }
    class TicketPricer {
        ~total()
    }
    class CustomerType {
        <<enumeration>>
        REGULAR
        STUDENT
        VIP
    }
    class PaymentMethod {
        <<interface>>
        +code()
        +charge()
    }
    class SeatInventory {
        <<interface>>
        +exists()
        +has()
        +reserve()
    }
    class Notifier {
        <<interface>>
        +confirmed()
    }
    class PaymentRejected
    BookingService --> SeatInventory
    BookingService --> TicketPricer
    BookingService --> PaymentMethod
    BookingService --> Notifier
    TicketPricer ..> CustomerType
    PaymentMethod ..> PaymentRejected : throws
    PaymentMethod <|.. CardPayment
    PaymentMethod <|.. UpiPayment
    SeatInventory <|.. InMemorySeats
    Notifier <|.. ConsoleEmail
```

After the refactor, `BookingService` coordinates small collaborators and depends on interfaces for every volatile detail; the stable customer tiers stay an enum.

## When to use it and when not to

| Refactor toward SOLID when | Hold back when |
|---|---|
| A class is a hotspot, changed often by several people | The code is stable and rarely touched |
| A concrete feature request is blocked by the structure | There is no way to pin behaviour yet; add tests first |
| Bugs cluster in one tangled method | The refactor would be a rewrite in disguise |
| You are already changing the code for a feature | The code is about to be deleted or replaced |

The refactored version costs more classes and some wiring; in return each upcoming request touches one class. Refactoring is an investment that pays only on code that will change again.

## Real-world usage

- **IntelliJ IDEA and Eclipse** ship automated refactorings such as Extract Method, Extract Interface, Introduce Parameter Object and Change Signature, covering most moves in this article.
- **OpenRewrite** runs recipe-based, automated refactorings across Java codebases, such as JUnit 4 to JUnit 5 migrations or Java version upgrades.
- **ApprovalTests** (with a Java library) implements the golden-master style: it saves a received output and fails when it differs from the approved one.
- **Java 8 default methods** let the JDK add `Iterable.forEach`, `Collection.stream` and `Map.getOrDefault` to long-published interfaces without breaking a single existing implementation, a behaviour-preserving evolution of a contract.
- **`Closeable` and `AutoCloseable` (Java 7)**: the JDK introduced the narrower `AutoCloseable` role and made the existing `Closeable` extend it, so try-with-resources works with every old `Closeable` class unchanged, an extract-interface refactoring done in place.

## In an LLD interview

Refactoring shows up as the classic follow-up, "now add X".

- **Parking lot:** a `FeeCalculator` with an `if` on vehicle type works for car, bike and truck. When EVs arrive, extract a `Tariff` interface looked up by vehicle type instead of adding a branch.
- **Vending machine:** a `switch` on a `state` string inside `insertCoin`, `selectItem` and `dispense` is the classic target for refactoring into the [State](#state) pattern.
- **Notification service:** a service that formats, picks the channel and calls SMTP splits into a formatter and an injected `Channel` interface with SMS, email and push implementations.

**What to say:** "I would first pin current behaviour with a few scenario tests, so I can prove nothing changed. Then I would extract responsibilities, replace the type conditional that is actually growing with an interface, and inject the infrastructure. I would stop when the requested change is a new class rather than an edit, and I would not abstract the parts that are not changing."

**Red flags interviewers notice:**

- Rewriting the whole design from scratch when asked for one new feature.
- Changing behaviour while restructuring and not noticing, for example a different rounding.
- Adding interfaces and factories for every class, including stable ones, "to be SOLID".
- No mention of how you would verify that the refactor kept behaviour the same.

## Common mistakes

- **Refactoring without a safety net.** Without pinned output or tests you cannot tell a refactor from a behaviour change. Fix: write characterization tests or a golden-master script first.
- **Big-bang rewrites.** Replacing the whole class at once hides which step broke what. Fix: take steps you can verify and revert individually.
- **Changing behaviour "while you are there".** Fixing a pricing bug mid-refactor mixes two kinds of change. Fix: note it and fix it in a separate commit with its own test.
- **Pinning only the happy path.** The golden master misses drift on inputs it never sends, as the `valueOf` example shows. Fix: add edge cases (unknown types, empty input, limits) before step 1.
- **Applying every principle mechanically.** Step 4 shows the right outcome of a check can be no change. An interface for three fixed customer tiers is ceremony. Fix: justify each abstraction with a real change request.

## Interview questions

**Q: How would you refactor a large class toward SOLID without breaking it?**
Pin its behaviour with characterization tests first. Then extract responsibilities (SRP), replace growing type conditionals with polymorphism (OCP), align implementations to one contract (LSP), split interfaces only if clients need it (ISP), and inject abstractions for infrastructure (DIP), rerunning the tests after each small step.

**Q: What is a characterization test?**
A term from Michael Feathers: a test that records what existing code currently does, right or wrong, so that a refactor that changes behaviour is detected. A known bug is asserted as-is until someone fixes it deliberately.

**Q: How do you decide which conditionals to replace with polymorphism?**
Replace those on an axis that actually grows, such as payment methods. A small, fixed set like three customer tiers can stay an `enum` with data.

**Q: What is the difference between refactoring and rewriting?**
Refactoring keeps behaviour identical and moves in small verified steps that can each be reverted. Rewriting replaces code wholesale and often changes behaviour, intentionally or not, with nothing usable until it is finished.

**Q: What is a seam and why does it matter for refactoring?**
A seam, in Feathers' terms, is a place where you can change behaviour without editing the code there, such as a constructor parameter. Tangled code often has none, so creating one, for example injecting a dependency instead of calling `new` inside, is often the first refactoring.

**Q: When would you stop refactoring?**
When the next known change is a new class or a one-line edit, and further abstraction would serve only hypothetical needs. Measure against real change requests, not a checklist.

**Q: Follow-up: your golden-master output matches, but a production bug appears after the refactor. How is that possible?**
The pinned script did not exercise the input that changed, such as an unknown customer type that used to be priced as regular and now throws. Matching output proves equality only for the inputs you pinned. The fix is to add that case to the characterization tests and decide deliberately which behaviour is correct.

**Q: Follow-up: the team has no time for a separate refactoring sprint. How do you still improve the code?**
Refactor opportunistically: when a feature touches the class, first make the change easy with a few small refactors, then make the change. Each pull request leaves the hotspot slightly better, and effort goes only where change is happening.

## Practice

A parking lot has a `LegacyParking.checkout(plate, type, hours)` method. It computes the fee with an `if`-chain (car: 40 for the first hour and 30 per extra hour, bike: 20 per hour, truck: 100 per hour), adds a 200 overnight surcharge for stays over 24 hours, and appends an SMS line to a static `outbox` list. EV parking is next. Refactor so a new vehicle type needs no edits to the checkout class and the SMS sender can be faked in tests, and prove in `main` that old and new produce identical results and messages for a fixed script.

**Hint:** Pin the old outputs into a list, extract a `Tariff` interface looked up by vehicle type, inject a `Notifier`, then compare the two lists.

<details>
<summary>Show solution</summary>

The legacy class stays in the file as the golden master. `Tariff` covers the growing axis (vehicle types), `FlatTariff` removes duplication for per-hour types, and `Notifier` replaces the static outbox. Comparing the two transcripts proves behaviour is identical; EV is then added as one more entry in the tariff list, with no edit to `ParkingCheckout`.

```java
import java.util.*;

public class Main {
    static final class Visit {                              // one scripted checkout
        private final String plate, type; private final int hours;
        Visit(String plate, String type, int hours) { this.plate = plate; this.type = type; this.hours = hours; }
        String plate() { return plate; }
        String type() { return type; }
        int hours() { return hours; }
    }

    public static void main(String[] args) {
        List<Visit> script = Arrays.asList(new Visit("KA01", "CAR", 3), new Visit("KA02", "BIKE", 4),
                new Visit("KA03", "TRUCK", 26), new Visit("KA04", "BUS", 1));

        LegacyParking legacy = new LegacyParking();
        List<String> before = new ArrayList<>();
        for (Visit v : script) before.add(legacy.checkout(v.plate(), v.type(), v.hours()));
        before.addAll(LegacyParking.outbox);

        RecordingNotifier sms = new RecordingNotifier();
        ParkingCheckout checkout = new ParkingCheckout(
                Arrays.asList(new CarTariff(), new FlatTariff("BIKE", 20), new FlatTariff("TRUCK", 100)), sms);
        List<String> after = new ArrayList<>();
        for (Visit v : script) after.add(checkout.checkout(v.plate(), v.type(), v.hours()));
        after.addAll(sms.sent);

        after.forEach(System.out::println);
        System.out.println("Behaviour identical: " + before.equals(after));

        ParkingCheckout withEv = new ParkingCheckout(
                Arrays.asList(new CarTariff(), new FlatTariff("EV", 15)), sms);  // new type, no edits
        System.out.println(withEv.checkout("KA05", "EV", 4));
    }
}

class LegacyParking {                                   // the "before": pin its behaviour
    static List<String> outbox = new ArrayList<>();
    String checkout(String plate, String type, int hours) {
        int fee;
        if (type.equals("CAR")) fee = 40 + Math.max(0, hours - 1) * 30;
        else if (type.equals("BIKE")) fee = 20 * hours;
        else if (type.equals("TRUCK")) fee = 100 * hours;
        else return "ERROR unknown vehicle " + type;
        if (hours > 24) fee += 200;
        outbox.add("SMS " + plate + ": paid " + fee);
        return "PAID " + fee;
    }
}

interface Tariff { String vehicleType(); int fee(int hours); }
interface Notifier { void send(String plate, String text); }

class CarTariff implements Tariff {
    public String vehicleType() { return "CAR"; }
    public int fee(int hours) { return 40 + Math.max(0, hours - 1) * 30; }
}

final class FlatTariff implements Tariff {
    private final String vehicleType; private final int perHour;
    FlatTariff(String vehicleType, int perHour) { this.vehicleType = vehicleType; this.perHour = perHour; }
    public String vehicleType() { return vehicleType; }
    public int fee(int hours) { return perHour * hours; }
}

class RecordingNotifier implements Notifier {
    final List<String> sent = new ArrayList<>();
    public void send(String plate, String text) { sent.add("SMS " + plate + ": " + text); }
}

class ParkingCheckout {
    private static final int OVERNIGHT_SURCHARGE = 200;
    private final Map<String, Tariff> tariffs = new HashMap<>();
    private final Notifier notifier;

    ParkingCheckout(List<Tariff> list, Notifier notifier) {
        for (Tariff t : list) tariffs.put(t.vehicleType(), t);
        this.notifier = notifier;
    }

    String checkout(String plate, String type, int hours) {
        Tariff tariff = tariffs.get(type);
        if (tariff == null) return "ERROR unknown vehicle " + type;
        int fee = tariff.fee(hours) + (hours > 24 ? OVERNIGHT_SURCHARGE : 0);
        notifier.send(plate, "paid " + fee);
        return "PAID " + fee;
    }
}
```

```output
PAID 100
PAID 80
PAID 2800
ERROR unknown vehicle BUS
SMS KA01: paid 100
SMS KA02: paid 80
SMS KA03: paid 2800
Behaviour identical: true
PAID 60
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Refactoring | Same observable behaviour, better structure |
| First step | Pin behaviour with characterization tests or a golden master |
| Order | SRP, OCP, LSP, ISP check, DIP |
| Step size | Small, verified, reversible; two hats, never both |
| Seam | A place to swap behaviour without editing there |
| Limits of pinning | Only the inputs you pinned are protected |
| Stop when | The next real change is cheap |

## Quiz

```quiz
[
  {"q": "What must be in place before the first refactoring step?", "options": ["A new framework", "A way to pin current behaviour, such as characterization tests", "Interfaces for every class", "A database migration"], "answer": 1, "why": "Without pinned behaviour you cannot prove the refactor changed nothing observable."},
  {"q": "Why was CustomerType left as an enum instead of an interface?", "options": ["Enums are faster", "Interfaces cannot hold data", "Java does not allow interfaces for pricing", "The set of customer types was small and fixed, so an interface would be speculative"], "answer": 3, "why": "Abstraction is added on axes that actually vary, not on stable sets."},
  {"q": "In the LSP step, what contract was given to every PaymentMethod?", "options": ["Return a receipt on success or throw PaymentRejected, never return null", "Always return a String, possibly null", "Print the receipt directly", "Return a boolean only"], "answer": 0, "why": "One uniform success and failure contract lets the booking service treat every method the same way."},
  {"q": "Mid-refactor you spot what looks like a pricing bug in the old code. What should you do?", "options": ["Fix it in the same commit since you are already there", "Note it, finish the refactor with behaviour unchanged, then fix it in a separate commit with a test", "Delete the discount logic", "Stop refactoring permanently"], "answer": 1, "why": "Mixing a behaviour change into a refactor makes it impossible to tell which change caused a difference."},
  {"q": "The golden master matches after refactoring, yet an unknown customer type now throws an exception. Why was this missed?", "options": ["Golden masters only check performance", "The JVM cached the old output", "The pinned script never sent an unknown customer type", "Enums cannot be compared"], "answer": 2, "why": "A golden master protects only the inputs it actually exercises."}
]
```
