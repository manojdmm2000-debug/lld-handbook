---
title: Single Responsibility Principle (SRP)
importance: High
minutes: 17
summary: What "one reason to change" really means, how to find the actors behind a class, and how to split a mixed class without creating a swarm of tiny ones.
---

> **In one line:** A class should have one reason to change, which in practice means it should answer to one group of stakeholders, or "actor", in the system.

> **Analogy:** A restaurant keeps the chef, the cashier and the cleaner as separate roles, so nobody rewrites the recipes while fixing the till. The analogy bends in a small cafe where one person does two jobs; a tiny class may likewise wear two hats until they pull apart.

An e-commerce site has an `Invoice` class. It calculates the order total with GST, formats a printable invoice for the customer, and builds a CSV line for the accounts team's export. In one sprint finance changes the GST rule for books, design wants the invoice to show savings, and accounts wants extra export columns, so three teams edit one class in the same week. A merge conflict hides a bug, and the CSV export now shows the pre-tax total. The class was responsible to three different groups of people, so it had three reasons to change. SRP says to split it along exactly those lines.

## The idea

SRP is the "S" in SOLID, the five principles collected by Robert C. Martin (often called Uncle Bob) in the early 2000s; the SOLID acronym itself was later suggested by Michael Feathers. The short form, "a class should have only one reason to change", is often misread as "a class should do only one thing". That reading is too strict; "do one thing" is advice for *functions*, while SRP is about *classes and modules*.

### Reason to change means actor

Martin later sharpened the wording in *Clean Architecture* (2017): a module should be responsible to **one actor**. An actor is a person or group who would request changes: finance, customer support, operations, the mobile team, a regulator. If two actors can ask for changes to the same class for different reasons, their changes can collide, as merge conflicts or as silent breakage.

| Term | Meaning |
|---|---|
| Responsibility | A reason to change, tied to a stakeholder or policy |
| Actor | A group of users or stakeholders who drive one kind of change |
| Cohesion | How closely a class's members belong together; SRP aims for high cohesion |
| God class | A class that has gathered many unrelated responsibilities |

The principle grew out of older work on [cohesion](#coupling-and-cohesion) by Tom DeMarco and Meilir Page-Jones. Martin's version turns it into a question you can answer in review: *who will ask me to change this?*

### The shared-helper trap

The most dangerous SRP violation is not the obvious one. Imagine the mixed `Invoice` has a private helper `taxableAmount()` used by both the customer total and the accounts export. Finance asks for books to be tax-exempt on the printed invoice. A developer edits the helper, the printout looks right, and the change ships. Nobody notices that the accounts export, which also called the helper, now reports different numbers than the ledger expects. The two actors were coupled through code that looked like healthy reuse.

> **Key insight:** Code that looks the same is not always the same rule. Two actors sharing one helper is accidental duplication of *text*, not of *knowledge*, and merging it creates hidden coupling. SRP and [DRY](#dry-dont-repeat-yourself) agree once you ask whether both callers would always want the same change.

### Practical tests

- **The "and" test.** Describe the class in one sentence without "and" or "or". "Calculates the payable amount for an order" passes. "Calculates the amount, prints the invoice and writes the accounting export" does not.
- **The actor test.** Group methods and fields by who would ask to change them. If the groups barely share fields, you are looking at several classes in one file.
- **The change-history test.** Look at the version control log. If commits to one file come from different teams with unrelated tickets, the file has more than one actor.

> **Interview tip:** When asked to define SRP, say "one reason to change" and immediately follow with "meaning one actor". That one extra phrase shows you know the modern formulation and keeps you clear of the "one method per class" trap.

### What SRP is not

SRP does not mean every class must be tiny. A `ShoppingCart` with `add`, `remove`, `changeQuantity` and `total` has one responsibility: managing the contents of a cart for the shopper. Splitting those methods into four classes would hurt readability without separating any real reasons to change.

SRP also does not mean "one layer per class". A controller, a service and a repository are technical layers. Each of them can still mix rules from several business actors.

### Scale and neighbours

At the service level the same idea becomes "a service owns one business capability", echoing Conway's law: systems mirror the communication structure of the teams that build them. [Separation of concerns](#separation-of-concerns) is the general principle; SRP is its class-level form, with the actor as the dividing line. A class that ignores SRP for long enough becomes one of the [god objects](#avoiding-god-objects) every codebase dreads.

## How it works in code

The mixed version. Tax rules, presentation and export format all live in `Invoice`, and every team edits this one file.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Invoice inv = new Invoice("INV-9", Arrays.asList(
                new Line("Book: Java Concurrency", 1, 600, "BOOK"),
                new Line("USB-C cable", 2, 250, "ELECTRONICS")));
        System.out.print(inv.printForCustomer());
        System.out.println(inv.csvForAccounts());
    }
}

final class Line {
    private final String name; private final int qty; private final long unitPrice; private final String category;
    Line(String name, int qty, long unitPrice, String category) {
        this.name = name; this.qty = qty; this.unitPrice = unitPrice; this.category = category;
    }
    String name() { return name; }
    int qty() { return qty; }
    long unitPrice() { return unitPrice; }
    String category() { return category; }
}

class Invoice {
    private final String id; private final List<Line> lines;
    Invoice(String id, List<Line> lines) { this.id = id; this.lines = lines; }

    long total() {                                           // finance owns this rule
        long sum = 0;                                        // whole rupees, never double
        for (Line l : lines) {
            int taxPct = l.category().equals("BOOK") ? 0 : 18;
            sum += l.qty() * l.unitPrice() * (100 + taxPct) / 100;
        }
        return sum;
    }

    String printForCustomer() {                              // design team owns this
        StringBuilder sb = new StringBuilder("Invoice " + id + "\n");
        for (Line l : lines) sb.append("  ").append(l.qty()).append(" x ").append(l.name()).append("\n");
        return sb.append("  Total: Rs ").append(total()).append("\n").toString();
    }

    String csvForAccounts() {                                // accounts team owns this
        return id + "," + lines.size() + "," + total();
    }
}
```

```output
Invoice INV-9
  1 x Book: Java Concurrency
  2 x USB-C cable
  Total: Rs 1190
INV-9,2,1190
```

Three owners, one file: adding a net column for accounts means editing the tax rule's class, and every change to `total()` affects both outputs.

> **Watch out:** The "before" `Invoice` class is only about 20 lines and looks harmless. SRP violations rarely look bad on day one; they hurt on the day two teams change the class in the same release. Judge by actors, not by length.

The split version. Each class answers to one actor, and `Invoice` is now just the data and identity of the invoice.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Invoice inv = new Invoice("INV-9", Arrays.asList(
                new Line("Book: Java Concurrency", 1, 600, Category.BOOK),
                new Line("USB-C cable", 2, 250, Category.ELECTRONICS)));
        Map<Category, Integer> taxPct = new EnumMap<>(Category.class);
        taxPct.put(Category.BOOK, 0);
        taxPct.put(Category.ELECTRONICS, 18);
        TaxCalculator tax = new TaxCalculator(taxPct);
        System.out.print(new CustomerInvoicePrinter(tax).print(inv));
        System.out.println(new AccountsCsvExporter(tax).row(inv));
    }
}

enum Category { BOOK, ELECTRONICS }
final class Line {                                   // immutable invoice line
    private final String name; private final int qty; private final long unitPrice; private final Category category;
    Line(String name, int qty, long unitPrice, Category category) {
        this.name = name; this.qty = qty; this.unitPrice = unitPrice; this.category = category;
    }
    String name() { return name; }
    int qty() { return qty; }
    long unitPrice() { return unitPrice; }
    Category category() { return category; }
    long net() { return qty * unitPrice; }                // whole rupees, never double
}

final class Invoice {                                // just data and identity
    private final String id; private final List<Line> lines;
    Invoice(String id, List<Line> lines) {
        this.id = id; this.lines = Collections.unmodifiableList(new ArrayList<>(lines));
    }
    String id() { return id; }
    List<Line> lines() { return lines; }
}

class TaxCalculator {                                // reason to change: tax policy (finance)
    private final Map<Category, Integer> taxPct;
    TaxCalculator(Map<Category, Integer> taxPct) { this.taxPct = taxPct; }
    long net(Invoice inv)   { return inv.lines().stream().mapToLong(Line::net).sum(); }
    long gross(Invoice inv) {
        return inv.lines().stream().mapToLong(l -> l.net() * (100 + taxPct.get(l.category())) / 100).sum();
    }
}

class CustomerInvoicePrinter {                       // reason to change: customer layout (design)
    private final TaxCalculator tax;
    CustomerInvoicePrinter(TaxCalculator tax) { this.tax = tax; }
    String print(Invoice inv) {
        StringBuilder sb = new StringBuilder("Invoice " + inv.id() + "\n");
        for (Line l : inv.lines()) sb.append("  ").append(l.qty()).append(" x ").append(l.name()).append("\n");
        return sb.append("  Total: Rs ").append(tax.gross(inv)).append("\n").toString();
    }
}

class AccountsCsvExporter {                          // reason to change: export format (accounts)
    private final TaxCalculator tax;
    AccountsCsvExporter(TaxCalculator tax) { this.tax = tax; }
    String row(Invoice inv) {
        long net = tax.net(inv), gross = tax.gross(inv);
        return String.join(",", inv.id(), String.valueOf(inv.lines().size()),
                String.valueOf(net), String.valueOf(gross - net), String.valueOf(gross));
    }
}
```

```output
Invoice INV-9
  1 x Book: Java Concurrency
  2 x USB-C cable
  Total: Rs 1190
INV-9,2,1100,90,1190
```

Accounts got their new net and tax columns by editing only `AccountsCsvExporter`. The design team can redesign the printout without opening tax code, and finance can change rates in one place that both outputs reuse. `TaxCalculator` can be tested with no string formatting at all.

The tax rule is shared on purpose: both outputs must show the same gross amount, and the rule has one owner. Sharing that is good; sharing a helper with two owners is the trap described above. (Money is kept in whole rupees as `long`, never `double`; a production system would use integer paise or `BigDecimal` and define a rounding rule for tax.)

> **Interview tip:** After splitting, say out loud which actor owns each class and what change request would touch it. "Finance changes `TaxCalculator`, accounts changes `AccountsCsvExporter`" is far more convincing than "I separated concerns".

### How far to split

Stop splitting when each remaining class has a single actor and a sentence without "and". Going further, say a class for "format one line" and another for "format the total", only scatters one responsibility. The goal is to separate things that change for *different* reasons while keeping things that change *together* in one place. That second half matters as much as the first and is what keeps SRP from turning into fragmentation, a theme picked up in [Tradeoffs of SOLID](#tradeoffs-of-solid). For step-by-step techniques on larger legacy classes, see [Refactoring to SOLID](#refactoring-to-solid).

## Diagram

```mermaid
classDiagram
    class Invoice {
        +id()
        +lines()
    }
    class Line {
        +name()
        +qty()
        +unitPrice()
        +category()
        +net()
    }
    class Category {
        <<enumeration>>
        BOOK
        ELECTRONICS
    }
    class TaxCalculator {
        +net(Invoice)
        +gross(Invoice)
    }
    class CustomerInvoicePrinter {
        +print(Invoice)
    }
    class AccountsCsvExporter {
        +row(Invoice)
    }
    Invoice *-- Line
    Line --> Category
    CustomerInvoicePrinter --> TaxCalculator
    AccountsCsvExporter --> TaxCalculator
    CustomerInvoicePrinter ..> Invoice
    AccountsCsvExporter ..> Invoice
    TaxCalculator ..> Invoice
```

The invoice data (`Invoice`, `Line`, `Category`) stays separate from the behaviour; tax rules, the customer printout and the accounts export are separate classes, each owned by one team, with both outputs reusing the single tax rule.

## When to use it and when not to

| Split when | Keep together when |
|---|---|
| Different teams or stakeholders request changes to the same class | All methods serve one purpose and change together |
| Methods use disjoint sets of fields | Splitting would create classes with one trivial method each |
| A class mixes business rules with I/O, formatting or persistence | The code is a short script or prototype unlikely to live long |
| Tests need heavy setup for unrelated parts | The "responsibilities" are imagined, not seen in real change requests |
| Commits to the file come from unrelated tickets | Splitting would force passing half the object's state between classes |

The trade-off is concrete: the invoice went from one class to four. In exchange, a tax change is reviewed by finance alone and a layout change cannot break the ledger. For code two teams touch, that is worth it; for a weekend script, it is not.

## Real-world usage

- **`java.util.logging`** splits logging into `Logger` (decides whether a record is logged), `Handler` (decides where it goes, such as `ConsoleHandler` or `FileHandler`) and `Formatter` (decides how it looks, such as `SimpleFormatter`).
- **SLF4J with Logback** follows the same separation: the `Logger` API, `Appender` implementations for destinations, and encoders or layouts for the output format.
- **`java.time`** keeps values and presentation apart: `LocalDate` represents a date, while `DateTimeFormatter` handles formatting and parsing, so a new display format never touches the date class.
- **JDBC** gives each job its own type: `Connection` manages the session and transactions, `PreparedStatement` holds one parameterised query, and `ResultSet` reads rows, so a change in how results are read never touches connection handling.
- **`java.util.stream`** separates where data comes from (`Collection.stream()`, `Files.lines`), how it is transformed (`map`, `filter`) and how it is gathered (`Collector`), so each part can change on its own.

## In an LLD interview

SRP is the principle you apply first, usually while turning nouns into classes.

- **Parking lot.** A beginner puts fee calculation, spot allocation and ticket printing in `ParkingLot`. Split it into `SpotAllocator` (operations decides how spots are assigned), `FeeCalculator` or a pricing strategy (the business owner sets rates) and `TicketPrinter` or a receipt formatter.
- **Library management.** `Book` should not calculate overdue fines or send reminder emails. A `FineCalculator` owns the fine policy, a `NotificationService` sends reminders, and `Loan` records who borrowed what and when.
- **Splitwise.** Keep `Expense` (who paid, how it is split), `BalanceCalculator` (who owes whom) and a `SettlementSimplifier` (minimising transactions) apart.

**What to say:** "I want each class to have one reason to change, which I read as one actor. Here, pricing is owned by the business, allocation by operations and receipts by the front desk, so I'll give each its own class and let `ParkingLot` coordinate them. I won't split further than that, because pieces that always change together should stay together."

**Red flags interviewers notice:**

- A central "Manager" or "System" class that ends up with every method in the design.
- Entity classes that send emails, write to the database or print to the console.
- Splitting into many one-method classes with no stated reason, which reads as pattern-dropping rather than design.
- Being unable to say *who* would ask for a change to a class you just created.

## Common mistakes

- **Reading SRP as "one method per class".** Responsibility means reason to change, not number of functions.
- **Splitting by technical layer only.** An `InvoiceDao`, `InvoiceService` and `InvoiceController` can still each mix several business actors' rules. Fix: inside each layer, check again who owns each rule.
- **Duplicating the shared rule while splitting.** If printer and exporter each compute tax, you traded one SRP problem for a DRY problem. Fix: extract the rule into one class that both depend on.
- **Merging look-alike code from two actors.** A shared helper used by two teams couples them invisibly. Fix: keep separate copies when the rules belong to different owners and may diverge.
- **"Manager" and "Helper" classes.** Vague names invite unrelated methods to accumulate. Fix: name classes for the one job they do, such as `FineCalculator`.
- **Splitting on speculation.** Separating "in case marketing wants a different format" adds classes for no current reason. Fix: split when a second actor actually appears, or is clearly in the requirements.

## Interview questions

**Q: What does the Single Responsibility Principle state?**
A class should have one reason to change. Robert C. Martin refines this to: a module should be responsible to one actor, meaning one group of stakeholders whose requests drive changes.

**Q: How do you identify responsibilities in a class?**
Ask who would request changes to each method and group them by that actor. Look for methods that use disjoint fields, for business rules mixed with formatting or I/O, and for a class description that needs "and".

**Q: Is a class with many methods a violation?**
Not necessarily. A cart with add, remove, update and total has one responsibility. A class with three methods can violate SRP if each method serves a different stakeholder.

**Q: Can SRP be overdone?**
Yes. Splitting one cohesive responsibility into many tiny classes makes the code harder to follow. The test is whether the split separates different reasons to change; if both halves always change together, keep them together.

**Q: How does SRP relate to separation of concerns?**
Separation of concerns is the general idea at any scale, from methods to architecture. SRP applies it to classes and modules, using the reason to change as the dividing line.

**Q: Does an entity with both data and behaviour violate SRP?**
No. A rich `Order` that adds lines and computes its subtotal keeps rules that belong to the order's own owner. It violates SRP only when it also takes on rules from other actors, such as saving itself to a database or rendering an email.

**Q: Follow-up: two teams need almost identical tax code today. Should you share one class?**
Share it only if the rule is truly the same piece of knowledge with one owner, for example a legal tax rate. If each team's version may change independently, sharing creates hidden coupling where one team's edit breaks the other.

**Q: Follow-up: how would you apply SRP to a 3,000-line legacy class without breaking it?**
Add characterisation tests around its public behaviour first. Then extract one actor's methods at a time into a new class, delegating from the old class so callers do not change, until it is a thin coordinator.

## Practice

A hotel booking system has a `Reservation` class that calculates the stay price (with a 10% long-stay discount for 3 or more nights), renders the guest's confirmation message, and produces the housekeeping team's daily schedule line. The revenue manager wants to run a weekly offer that raises the long-stay discount to 20%, guest experience wants to change the message wording, and operations wants the room-ready time in the schedule. Redesign it so each of these requests touches exactly one class, and show that the offer price can be computed without changing the message or schedule code. Use whole rupees as `long` to avoid floating-point surprises.

**Hint:** List the three actors first, then give each one a class and keep `Reservation` as plain data.

<details>
<summary>Show solution</summary>

`Reservation` becomes a small immutable class holding only facts about the booking. `RoomPricing` owns rates and discounts for the revenue manager, `ConfirmationMessage` owns wording for guest experience and reuses the pricing rule so the quoted total can never drift, and `HousekeepingSchedule` owns the operations view and needs no pricing at all.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Reservation r = new Reservation("R-101", "Asha", RoomType.DELUXE, 3, "2026-12-20");
        Map<RoomType, Long> rates = new EnumMap<>(RoomType.class);
        rates.put(RoomType.STANDARD, 3000L);
        rates.put(RoomType.DELUXE, 4500L);
        RoomPricing pricing = new RoomPricing(rates, 10);
        System.out.println(new ConfirmationMessage(pricing).render(r));
        System.out.println(new HousekeepingSchedule().entry(r));
        System.out.println("Weekly offer price: Rs " + new RoomPricing(rates, 20).total(r));
    }
}

enum RoomType { STANDARD, DELUXE }
final class Reservation {                            // plain data, no behaviour owned by any team
    private final String id, guest, checkIn; private final RoomType room; private final int nights;
    Reservation(String id, String guest, RoomType room, int nights, String checkIn) {
        this.id = id; this.guest = guest; this.room = room; this.nights = nights; this.checkIn = checkIn;
    }
    String id() { return id; }
    String guest() { return guest; }
    RoomType room() { return room; }
    int nights() { return nights; }
    String checkIn() { return checkIn; }
}

class RoomPricing {                                  // actor: revenue manager
    private final Map<RoomType, Long> nightlyRate; private final int longStayDiscountPct;
    RoomPricing(Map<RoomType, Long> nightlyRate, int longStayDiscountPct) {
        this.nightlyRate = nightlyRate; this.longStayDiscountPct = longStayDiscountPct;
    }
    long total(Reservation r) {
        long base = nightlyRate.get(r.room()) * r.nights();
        return r.nights() >= 3 ? base * (100 - longStayDiscountPct) / 100 : base;
    }
}

class ConfirmationMessage {                          // actor: guest-experience team
    private final RoomPricing pricing;
    ConfirmationMessage(RoomPricing pricing) { this.pricing = pricing; }
    String render(Reservation r) {
        return "Dear " + r.guest() + ", your " + r.room().name().toLowerCase() + " room is booked for "
                + r.nights() + " nights from " + r.checkIn() + ". Total: Rs " + pricing.total(r);
    }
}

class HousekeepingSchedule {                         // actor: operations
    String entry(Reservation r) {
        return r.checkIn() + " | " + r.id() + " | " + r.room() + " | prepare before 12:00";
    }
}
```

```output
Dear Asha, your deluxe room is booked for 3 nights from 2026-12-20. Total: Rs 12150
2026-12-20 | R-101 | DELUXE | prepare before 12:00
Weekly offer price: Rs 10800
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | One reason to change, meaning one actor |
| Origin | Robert C. Martin; "actor" wording from *Clean Architecture* (2017) |
| Quick test | Describe the class without "and" |
| Signals | Disjoint fields, mixed rules and I/O, commits from unrelated teams |
| Hidden trap | One helper shared by two actors couples them silently |
| Not | One method per class, or one layer per class |
| Keep together | Things that change for the same reason |
| Payoff | Local changes, fewer conflicts, simple tests |

## Quiz

```quiz
[
  {"q": "According to Robert C. Martin's refined wording, a module should be responsible to:", "options": ["Exactly one method", "One database table", "One actor or group of stakeholders", "One package"], "answer": 2, "why": "Responsibility is defined by who requests changes, not by method count."},
  {"q": "Which class most clearly violates SRP?", "options": ["A report class that computes tax, renders HTML and uploads files to storage", "A cart with add, remove and total", "A small immutable class holding three fields", "A comparator that orders products by price"], "answer": 0, "why": "Tax rules, presentation and storage change for different reasons and are owned by different teams."},
  {"q": "While splitting a class, both the printer and the exporter start computing tax separately. What went wrong?", "options": ["Too few classes were created", "Interfaces were not used", "Nothing, this is correct SRP", "The shared rule was duplicated instead of extracted into one class"], "answer": 3, "why": "A rule with one owner should live in one class that both outputs reuse."},
  {"q": "Payroll and HR reporting both call one private helper that computes regular hours. Payroll changes the helper. What is the SRP risk?", "options": ["The helper becomes too slow", "HR reports change silently even though nobody edited HR code", "The class can no longer be compiled", "There is no risk because the code is reused"], "answer": 1, "why": "Two actors coupled through a shared helper means one actor's change breaks the other's feature."},
  {"q": "In a parking lot design, which split best follows SRP?", "options": ["One ParkingLotManager with all methods", "One class per method of ParkingLot", "ParkingLot coordinating SpotAllocator, FeeCalculator and a receipt formatter", "Putting fee rules inside the Ticket entity's toString"], "answer": 2, "why": "Allocation, pricing and receipts are owned by different actors, while ParkingLot only coordinates."}
]
```
