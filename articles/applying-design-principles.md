---
title: Applying Design Principles
importance: High
minutes: 20
summary: How to apply SRP, OCP, DIP and friends during an LLD interview by finding the axes of change, with a before and after food delivery order service.
---

> **In one line:** Applying design principles in an interview means using SOLID and related rules as quick tests on your draft design, and fixing only the spots where a class has several reasons to change or depends on details it should not know about.

> **Analogy:** A building inspector does not recite the building code to you. They walk through your house with a few sharp questions (is this wall load-bearing, is this wiring on its own breaker?) and point at the exact spot that fails. The analogy breaks down in one way: an inspector enforces every rule, while a good designer knowingly skips rules where the risk they protect against is not real.

A food delivery app's first version has one `OrderManager.place()` method. It works out the delivery fee by zone, applies a "free delivery over 500" promotion, picks a bike or car rider, and sends an SMS or push notification. It works. Then marketing wants a rainy-day surcharge, operations want riders assigned by availability, and product wants WhatsApp notifications. Every one of these requests edits the same method, each edit can break the others, and testing the fee logic means faking notifications. Design principles tell you early how to split that method so each change lands in its own place, and just as importantly, where splitting would be a waste.

## The idea

Principles are not a checklist to recite. In an interview they are lenses you hold up to a draft. Each one asks a specific question and has a visible symptom when it is violated.

| Principle | Question to ask of your design | Symptom when violated |
|---|---|---|
| [Single Responsibility (SRP)](#single-responsibility-principle-srp) | Does this class have more than one reason to change? | Unrelated edits keep touching the same class |
| [Open/Closed (OCP)](#open-closed-principle-ocp) | Can I add a new variant without editing working code? | Growing `if`/`switch` chains on a type or mode string |
| [Liskov Substitution (LSP)](#liskov-substitution-principle-lsp) | Can every implementation replace another without surprising the caller? | Overrides that throw "unsupported" or quietly ignore inputs |
| [Interface Segregation (ISP)](#interface-segregation-principle-isp) | Does each client depend only on the methods it uses? | Fat interfaces with empty or throwing methods |
| [Dependency Inversion (DIP)](#dependency-inversion-principle-dip) | Do business classes depend on abstractions they own, not on infrastructure? | A service calling `new SmsClient()` inside a method |
| DRY, KISS, YAGNI | Is a rule duplicated? Is this the simplest thing? Am I building for imagined needs? | Copy-pasted rules; speculative layers |
| [Law of Demeter](#law-of-demeter) | Does this method talk only to its direct collaborators? | Chains like `order.getCustomer().getAddress().getZone()` |

### Find the axes of change first

The most useful single technique is to list the **axes of change**: the independent reasons the code might need to change, usually tied to different people or teams. SRP's original wording by Robert Martin is about "reasons to change", and later he sharpened it to "one actor": a module should answer to one group of stakeholders. For the food delivery order:

1. Fee rules (zones, promotions, surcharges) change when marketing asks.
2. Rider assignment changes when operations asks.
3. Notification channels change when product asks.
4. The order workflow itself (price, assign, notify) rarely changes.

Each axis that is likely to vary gets its own interface. The workflow class coordinates them but contains no rule details. This one step usually satisfies SRP, OCP and DIP together, which is why it is worth doing out loud.

> **Key insight:** SRP, OCP and DIP are three views of the same move. Pulling a varying rule behind an interface (SRP) lets you add variants without edits (OCP), and because the service now depends on that interface instead of a concrete class, you get DIP for free.

### OCP is about the likely changes, not all changes

No class is closed against every possible change. OCP asks you to pick which changes you protect against. Bertrand Meyer's original 1988 version relied on inheritance; the version used today (popularised by Martin) relies on interfaces and composition. In practice you make a class closed against the change the requirements predict ("new promotions every week") and accept that an unexpected change may still require an edit. Saying this shows you understand the principle rather than treating it as absolute.

### LSP and ISP guard the interfaces you just created

Once you introduce `DeliveryFeeRule`, you own a contract. LSP says every implementation must honour it: if the contract is "returns a fee that is zero or more, for any zone", then a rule that throws for unknown zones, or returns a negative fee as a discount, breaks every caller that trusted it. Write the contract as a comment or in the method name. ISP says keep that interface narrow. A `Notifier` with `send`, `sendBulk`, `scheduleCampaign` and `trackOpens` forces a simple SMS class to stub methods it does not support, which then also breaks LSP.

### Principles conflict, so rank them

Principles pull in different directions. DRY says merge two similar fee rules; SRP says they belong to different teams and should stay apart. OCP says add an interface; KISS and [YAGNI](#yagni-you-arent-gonna-need-it) say not yet. A practical ranking for interviews:

- Correctness and clarity first (KISS).
- Then isolate the variations the requirements actually name (SRP, OCP, DIP).
- Then remove duplication of *knowledge*, not of text (DRY). Two lines that look alike but change for different reasons are not duplication.

> **Watch out:** Over-applying principles is penalised as much as ignoring them. Ten interfaces for a five-rule problem, each with one implementation, signals that you apply rules without judgement. See [overengineering vs good design](#overengineering-vs-good-design).

### How to narrate it in the interview

Do not stop and lecture. Draft the classes, then do one quick pass: "Let me check this against a few principles." Point at the class, name the problem, make the fix, and say what you are leaving alone and why. One sentence per decision is enough: "I'll make fee rules pluggable because promotions change weekly; zone lookup stays a plain map for now."

## How it works in code

### Before: one method, four reasons to change

```java
// BEFORE: one class prices, picks the rider, and notifies. Every new rule edits it.
class OrderManager {
    String place(String customer, String zone, int itemsTotal, String channel) {
        int fee;
        if (zone.equals("NEAR")) fee = 20;
        else if (zone.equals("FAR")) fee = 50;
        else fee = 80;
        if (itemsTotal > 500) fee = 0;                 // free delivery promo, hard-coded
        String rider = zone.equals("NEAR") ? "bike-rider" : "car-rider";
        int total = itemsTotal + fee;
        if (channel.equals("SMS")) System.out.println("  [SMS] " + customer + ": total " + total);
        else if (channel.equals("PUSH")) System.out.println("  [PUSH] " + customer + ": total " + total);
        return customer + " pays " + total + " via " + rider;
    }
}

public class Main {
    public static void main(String[] args) {
        OrderManager m = new OrderManager();
        System.out.println(m.place("Ira", "NEAR", 300, "SMS"));
        System.out.println(m.place("Kabir", "FAR", 600, "PUSH"));
        System.out.println(m.place("Zoya", "NEAR", 200, "WHATSAPP"));
    }
}
```

```output
  [SMS] Ira: total 320
Ira pays 320 via bike-rider
  [PUSH] Kabir: total 600
Kabir pays 600 via car-rider
Zoya pays 220 via bike-rider
```

Run the lenses over it. SRP: four reasons to change in one method. OCP: a rainy-day surcharge or a WhatsApp channel means editing the `if` chains. DIP: the business method knows exactly how notifications are delivered. And look at Zoya: her order went through, but she got no notification at all, because `"WHATSAPP"` fell off the end of an `if` chain with no `else`. Stringly typed variants hide bugs like this.

### After: one home per axis of change

```java
import java.util.*;
import java.util.function.BooleanSupplier;

final class Order {                                       // immutable: values that travel together
    private final String customer, zone;
    private final int itemsTotal;
    Order(String customer, String zone, int itemsTotal) { this.customer = customer; this.zone = zone; this.itemsTotal = itemsTotal; }
    String customer() { return customer; }
    String zone() { return zone; }
    int itemsTotal() { return itemsTotal; }
}

interface DeliveryFeeRule { int fee(Order order); }        // contract: result is never negative

class ZoneFee implements DeliveryFeeRule {
    private final Map<String, Integer> byZone = new HashMap<>();
    ZoneFee() { byZone.put("NEAR", 20); byZone.put("FAR", 50); }
    public int fee(Order o) { return byZone.getOrDefault(o.zone(), 80); }
}
class FreeAbove implements DeliveryFeeRule {               // promotion wraps another rule
    private final DeliveryFeeRule inner; private final int threshold;
    FreeAbove(DeliveryFeeRule inner, int threshold) { this.inner = inner; this.threshold = threshold; }
    public int fee(Order o) { return o.itemsTotal() > threshold ? 0 : inner.fee(o); }
}
class RainSurcharge implements DeliveryFeeRule {           // added later: no existing class edited
    private final DeliveryFeeRule inner; private final BooleanSupplier raining;
    RainSurcharge(DeliveryFeeRule inner, BooleanSupplier raining) { this.inner = inner; this.raining = raining; }
    public int fee(Order o) { return inner.fee(o) + (raining.getAsBoolean() ? 30 : 0); }
}

interface RiderAssigner { String assign(Order order); }
class ZoneBasedAssigner implements RiderAssigner {
    public String assign(Order o) { return o.zone().equals("NEAR") ? "bike-rider" : "car-rider"; }
}

interface Notifier { void send(String customer, String message); }
class SmsNotifier implements Notifier {
    public void send(String c, String msg) { System.out.println("  [SMS] " + c + ": " + msg); }
}
class PushNotifier implements Notifier {
    public void send(String c, String msg) { System.out.println("  [PUSH] " + c + ": " + msg); }
}

class OrderService {                                       // only orchestrates
    private final DeliveryFeeRule feeRule; private final RiderAssigner riders;
    OrderService(DeliveryFeeRule feeRule, RiderAssigner riders) { this.feeRule = feeRule; this.riders = riders; }
    String place(Order order, Notifier notifier) {
        int total = order.itemsTotal() + feeRule.fee(order);
        String rider = riders.assign(order);
        notifier.send(order.customer(), "total " + total);
        return order.customer() + " pays " + total + " via " + rider;
    }
}

public class Main {
    public static void main(String[] args) {
        RiderAssigner riders = new ZoneBasedAssigner();
        OrderService dryDay = new OrderService(new FreeAbove(new ZoneFee(), 500), riders);
        System.out.println(dryDay.place(new Order("Ira", "NEAR", 300), new SmsNotifier()));
        System.out.println(dryDay.place(new Order("Kabir", "FAR", 600), new PushNotifier()));

        // Composition root decides the wrapping order: free delivery also waives the surcharge.
        OrderService rainyDay = new OrderService(
            new FreeAbove(new RainSurcharge(new ZoneFee(), () -> true), 500), riders);
        System.out.println(rainyDay.place(new Order("Zoya", "OUTSKIRTS", 200), new SmsNotifier()));
        System.out.println(rainyDay.place(new Order("Dev", "FAR", 650), new SmsNotifier()));

        // DIP pays off in tests: a fake notifier records instead of printing.
        List<String> sent = new ArrayList<>();
        rainyDay.place(new Order("Test", "NEAR", 100), (c, msg) -> sent.add(c + " -> " + msg));
        System.out.println("fake notifier captured: " + sent);
    }
}
```

```output
  [SMS] Ira: total 320
Ira pays 320 via bike-rider
  [PUSH] Kabir: total 600
Kabir pays 600 via car-rider
  [SMS] Zoya: total 310
Zoya pays 310 via car-rider
  [SMS] Dev: total 650
Dev pays 650 via car-rider
fake notifier captured: [Test -> total 150]
```

Ira and Kabir get exactly the same result as before, which is the first rule of refactoring: change the structure, keep the behaviour. Then the new requests each land as an addition:

- **Rainy-day surcharge**: `RainSurcharge` wraps the existing rule. No existing class changed. The wrapping is the [Decorator](#decorator) pattern, and the *order* of wrapping is a business decision: here free delivery above 500 also waives the surcharge (Dev pays 650), so ask the interviewer which they want.
- **Availability-based riders**: a new `RiderAssigner`; `OrderService` is untouched.
- **WhatsApp**: a new `Notifier`. An unknown channel string can no longer slip through, because the compiler only accepts real notifiers.
- **Tests**: the last line uses a lambda as a fake `Notifier`. No console, no SMS gateway.

> **Interview tip:** Say what you chose *not* to abstract. Zone lookup is a plain `Map`, not a `ZoneRepository` interface with a database implementation, because nothing in the requirements asks for that yet. Interviewers reward this restraint.

Notice also that `place` takes an immutable `Order` object rather than four loose parameters. That is a small KISS and cohesion win: the values that travel together are named together, and adding a field later does not change every signature.

## Diagram

```mermaid
classDiagram
    class OrderService {
        +place(order, notifier) String
    }
    class DeliveryFeeRule {
        <<interface>>
        +fee(order) int
    }
    class ZoneFee
    class FreeAbove
    class RainSurcharge
    class RiderAssigner {
        <<interface>>
        +assign(order) String
    }
    class ZoneBasedAssigner
    class Notifier {
        <<interface>>
        +send(customer, message)
    }
    class SmsNotifier
    class PushNotifier
    OrderService --> DeliveryFeeRule
    OrderService --> RiderAssigner
    OrderService ..> Notifier
    DeliveryFeeRule <|.. ZoneFee
    DeliveryFeeRule <|.. FreeAbove
    DeliveryFeeRule <|.. RainSurcharge
    FreeAbove --> DeliveryFeeRule : wraps
    RainSurcharge --> DeliveryFeeRule : wraps
    RiderAssigner <|.. ZoneBasedAssigner
    Notifier <|.. SmsNotifier
    Notifier <|.. PushNotifier
```

The orchestrating service depends only on three interfaces, one per axis of change; fee rules stack by wrapping each other, and the notifier is a per-call dependency (dashed arrow) rather than a field.

## When to use it and when not to

| Apply principles firmly when | Hold back when |
|---|---|
| The requirements or the interviewer mention variants (promos, channels, strategies) | A part is stable and only one implementation is in sight |
| A class keeps growing `if`/`switch` chains on a type or mode | The interface would just rename a single class |
| You need to test business rules without I/O | The core flow is not finished and time is short |
| Different teams own different rules | The extra layer exists only "for SOLID" |
| An external system (SMS vendor, payment gateway) may be replaced | The "external" thing is a JDK class you will never swap |

The trade-off is concrete: each extracted interface costs a file, a name and one more hop when reading the code, and pays back only when a second implementation or a test double actually appears. In a 45-minute round, two or three well-chosen interfaces usually beat seven speculative ones.

## Real-world usage

- **`java.util.Comparator` with `List.sort`**: the sorting algorithm is closed for modification, and new orderings are added as new comparators. This is OCP through Strategy, and `Comparator.thenComparing` composes rules much like `FreeAbove` wraps `ZoneFee`.
- **JDBC (`java.sql.Connection`, `DataSource`)**: application code depends on interfaces in `java.sql` and `javax.sql`, and each database vendor ships the implementation. That is Dependency Inversion at platform scale.
- **SLF4J**: libraries log against the `org.slf4j.Logger` interface and the application picks the backend (Logback, Log4j 2) at deployment, so no library is tied to one logging implementation.
- **Constructor injection in the JDK**: `ThreadPoolExecutor`'s constructor receives its `BlockingQueue`, `ThreadFactory` and `RejectedExecutionHandler` as interfaces. The executor depends only on abstractions, and whoever builds it plays the role of the composition root in `main` above.
- **`java.util.logging` handlers and filters**: new cross-cutting behaviour (another destination, a `java.util.logging.Filter` that drops noisy records, a different `Formatter`) is added by attaching a new object to a `Logger` or its `Handler`, not by editing `Logger`. OCP again.
- **The Collections "optional operations" trade-off**: `Collections.unmodifiableList(...)` and `Arrays.asList(...)` return lists whose `add` throws `UnsupportedOperationException`. The JDK designers knowingly accepted this weaker LSP guarantee to keep one `List` interface instead of separate mutable and read-only ones, a real example of ranking ISP and LSP against simplicity.

## In an LLD interview

- **Parking lot**: fee calculation (hourly, flat, weekend) is the classic axis of change, so a `PricingPolicy` interface is justified. Spot allocation (nearest, by vehicle size) is a second axis. The `ParkingLot` class should orchestrate and hold neither rule.
- **Notification service**: channels (email, SMS, push) are the axis; ISP keeps `Channel` to a single `send` method, and retry or rate limiting goes in a wrapper, not inside each channel.
- **Splitwise**: split types (equal, exact, percentage) belong behind a `SplitStrategy`. LSP matters here: every strategy must produce shares that sum exactly to the expense amount, or balances drift.

**What to say:** "Before I code, let me list what is likely to change: fee rules, rider assignment and notification channels, each owned by a different team. I'll put each behind a small interface so new variants are new classes, and `OrderService` just coordinates. Zone lookup and order validation are stable, so they stay concrete. If a requirement later says zones come from a database, that's when I'd extract an interface."

**Red flags interviewers notice:**

- Reciting SOLID definitions without pointing at a class in your own design.
- An interface for every class, each with exactly one implementation and no stated reason.
- "Injecting" a dependency but still calling `new` inside the method.
- Refactoring that silently changes behaviour, such as a new rule order that changes totals.

## Common mistakes

- **Reciting instead of applying.** Fix: for each principle you mention, name the class it shaped and the change it protects against.
- **Abstracting stable parts.** An interface over a hard-coded zone map adds noise. Fix: extract only when a second implementation is named or a test needs a fake.
- **Splitting by technical layer only.** Controller, service and DAO exist, but one service still holds every business rule. Fix: split by axis of change inside the business layer.
- **Breaking behaviour while refactoring.** Fix: keep the old inputs and outputs and show they match, as Ira and Kabir do above.
- **Using enum or string switches for variants that carry behaviour.** Fix: if each case has its own logic and more cases are coming, make each case a class behind an interface; keep enums for pure data.
- **Treating DRY as "no similar-looking lines".** Fix: merge code only when it represents the same knowledge that would change together.
- **Weak contracts on new interfaces.** Fix: state the contract (non-negative fee, never null) so LSP has something to check against.

## Interview questions

**Q: How do you apply SRP in practice during an interview?**
List the reasons the code might change, such as fee rules, rider assignment and notifications, and check whether one class is affected by more than one. If so, move each reason into its own class or interface and let a coordinator call them. Naming the reasons out loud lets the interviewer follow your logic.

**Q: How does the Open/Closed Principle show up in the food delivery design?**
New fee rules arrive as new `DeliveryFeeRule` implementations, often wrapping existing ones, as `RainSurcharge` does, without editing `ZoneFee` or `OrderService`. New notifiers and rider assigners work the same way. Tested code stays untouched while behaviour grows.

**Q: What does Dependency Inversion buy you here?**
`OrderService` depends on `Notifier` and `RiderAssigner` abstractions, so production code plugs in real clients and tests plug in fakes such as a lambda. It also keeps vendor SDK details out of business logic, so replacing an SMS provider touches one class.

**Q: When would applying a principle be a mistake?**
When it adds abstraction no requirement needs, such as a repository interface for a hard-coded map, or splitting a ten-line class into four. Principles serve maintainability, and if the change they guard against is unlikely, they only add reading cost.

**Q: How do you show LSP in an LLD answer?**
State the interface's contract and check every implementation against it. Every `DeliveryFeeRule` must return a non-negative fee for any order; a rule that threw for an unknown zone would break callers that rely on the contract. Mentioning the contract when you define the interface is usually enough.

**Q: Two principles conflict in your design. How do you decide?**
Rank them by what the requirements say. If two fee rules look alike but are owned by different teams, SRP wins over DRY and they stay separate. If an extension point has no named second variant, KISS and YAGNI win over OCP. Explain the ranking in one sentence so it reads as a decision, not an accident.

**Q: Follow-up: should free delivery also waive the rainy-day surcharge, and where does that decision live in your code?**
It is a business question, so ask. In this design the answer lives only in the composition root: `new FreeAbove(new RainSurcharge(...))` waives it, while `new RainSurcharge(new FreeAbove(...))` charges it even on free-delivery orders. No rule class changes either way, which shows the decorators are well separated.

**Q: Follow-up: a new requirement says the fee depends on the customer's subscription tier. Does your design still hold?**
Yes, if the rule receives the whole `Order` (or a context object) rather than just a zone string. Add a tier field to `Order` and write a `SubscriberDiscount` rule that wraps the others. If the rule interface had taken only `zone`, every implementation's signature would have to change, which is why passing a small context object is a deliberate choice.

**Q: How is the Law of Demeter related to these principles?**
It limits how far a method reaches through other objects: `order.zone()` is fine, `order.getCustomer().getAddress().getCity().getZone()` couples the fee rule to four classes' structure. Violations make SRP harder because a change in one class ripples through every chain that walks it. The fix is to ask the nearest object for what you need.

## Practice

A library's `LoanService.returnBook()` computes the late fine with a `switch` on member type (student 2 per day, regular 5 per day), prints an email directly with `System.out`, and returns the fine. The interviewer then asks for three changes: a senior member type at 1 per day, a cap of 100 on student fines, and SMS instead of email for members who prefer it. Refactor so all three changes are additions, not edits to `LoanService`, and show that unknown member types fail fast instead of silently charging nothing.

**Hint:** Find the two axes of change (fine rule, contact channel) and give each one an interface; a cap is a wrapper around another rule.

<details>
<summary>Show solution</summary>

The fine rule becomes a `FinePolicy` interface with `PerDayFine` and a `CappedFine` wrapper, and the policies are wired into an `EnumMap` in the composition root. Each `Member` carries the `Notifier` they chose at sign-up, so `LoanService` only computes, looks up and notifies. Adding `SENIOR` is a one-word data change in the enum plus one map entry; no logic branch is edited. A missing policy throws at once, which is the [fail fast](#fail-fast-principle) principle.

```java
import java.util.*;

enum MemberType { STUDENT, REGULAR, SENIOR }

interface FinePolicy { int fine(int daysLate); }           // contract: never negative
final class PerDayFine implements FinePolicy {
    private final int rate;
    PerDayFine(int rate) { this.rate = rate; }
    public int fine(int daysLate) { return Math.max(0, daysLate) * rate; }
}
final class CappedFine implements FinePolicy {             // decorator: wraps another policy
    private final FinePolicy inner; private final int cap;
    CappedFine(FinePolicy inner, int cap) { this.inner = inner; this.cap = cap; }
    public int fine(int daysLate) { return Math.min(cap, inner.fine(daysLate)); }
}

interface Notifier { void send(String to, String message); }
class EmailNotifier implements Notifier {
    public void send(String to, String m) { System.out.println("  [EMAIL] " + to + ": " + m); }
}
class SmsNotifier implements Notifier {
    public void send(String to, String m) { System.out.println("  [SMS] " + to + ": " + m); }
}

final class Member {
    private final String name; private final MemberType type; private final Notifier contact;
    Member(String name, MemberType type, Notifier contact) { this.name = name; this.type = type; this.contact = contact; }
    String name() { return name; }
    MemberType type() { return type; }
    Notifier contact() { return contact; }
}

class LoanService {
    private final Map<MemberType, FinePolicy> policies;
    LoanService(Map<MemberType, FinePolicy> policies) { this.policies = new EnumMap<>(policies); }
    int returnBook(Member m, String title, int daysLate) {
        FinePolicy policy = policies.get(m.type());
        if (policy == null) throw new IllegalStateException("no fine policy for " + m.type());
        int fine = policy.fine(daysLate);
        m.contact().send(m.name(), "returned '" + title + "', fine " + fine);
        return fine;
    }
}

public class Main {
    public static void main(String[] args) {
        Map<MemberType, FinePolicy> policies = new EnumMap<>(MemberType.class);
        policies.put(MemberType.STUDENT, new CappedFine(new PerDayFine(2), 100));
        policies.put(MemberType.REGULAR, new PerDayFine(5));
        policies.put(MemberType.SENIOR, new PerDayFine(1));
        LoanService loans = new LoanService(policies);

        Notifier email = new EmailNotifier(), sms = new SmsNotifier();
        loans.returnBook(new Member("Asha", MemberType.STUDENT, email), "Dune", 80);
        loans.returnBook(new Member("Ben", MemberType.REGULAR, sms), "Emma", 3);
        loans.returnBook(new Member("Chen", MemberType.SENIOR, email), "Ulysses", 10);
        loans.returnBook(new Member("Dina", MemberType.REGULAR, email), "Beloved", 0);

        LoanService misconfigured = new LoanService(Collections.singletonMap(MemberType.REGULAR, new PerDayFine(5)));
        try {
            misconfigured.returnBook(new Member("Eli", MemberType.STUDENT, sms), "Ivanhoe", 4);
        } catch (IllegalStateException e) {
            System.out.println("failed fast: " + e.getMessage());
        }
    }
}
```

```output
  [EMAIL] Asha: returned 'Dune', fine 100
  [SMS] Ben: returned 'Emma', fine 15
  [EMAIL] Chen: returned 'Ulysses', fine 10
  [EMAIL] Dina: returned 'Beloved', fine 0
failed fast: no fine policy for STUDENT
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Use principles as | Questions applied to your draft, not definitions to recite |
| Axes of change | List them first; one home per independent reason to change |
| SRP + OCP + DIP | Pulling a varying rule behind an interface gives all three |
| LSP | Write the interface contract; every implementation honours it |
| ISP | Keep new interfaces narrow; one or two methods is normal |
| Conflicts | Clarity first, then named variations, then DRY of knowledge |
| YAGNI check | No interface without a named second variant or a test need |
| Refactor rule | Same inputs, same outputs, before and after |

## Quiz

```quiz
[
  {"q": "Which symptom most directly signals an Open/Closed violation?", "options": ["A class with private fields", "A growing if/else chain on a mode string that must be edited for each new variant", "An interface with one method", "A class that uses constructor injection"], "answer": 1, "why": "Editing existing branching code for every new variant means the code is not closed to modification."},
  {"q": "In the after design, the rainy-day surcharge must apply even to orders that get free delivery. What changes?", "options": ["Add an if inside FreeAbove", "Edit OrderService.place", "Swap the wrapping order in the composition root so RainSurcharge wraps FreeAbove", "Make RainSurcharge extend FreeAbove"], "answer": 2, "why": "The rule classes stay the same; only the order in which they wrap each other changes."},
  {"q": "Why was zone lookup left as a simple map rather than an interface?", "options": ["Maps are faster than interfaces", "Nothing in the requirements suggests it will vary, so an abstraction would be speculative", "Interfaces cannot hold maps", "SOLID forbids interfaces for data"], "answer": 1, "why": "YAGNI: add abstraction where change is expected, not everywhere."},
  {"q": "A new DeliveryFeeRule returns -40 to model a discount. Which principle does this most directly break?", "options": ["Liskov Substitution, because the contract says fees are never negative", "Interface Segregation", "Law of Demeter", "DRY"], "answer": 0, "why": "Callers rely on the stated contract, and an implementation that violates it is not safely substitutable."},
  {"q": "Two fee rules contain similar-looking arithmetic but are owned by different teams and change for different reasons. What should you do?", "options": ["Merge them into one class to satisfy DRY", "Delete one of them", "Put both into OrderService", "Keep them separate, because they are not the same knowledge"], "answer": 3, "why": "DRY is about duplicated knowledge; code that changes for different reasons should stay apart, as SRP says."}
]
```
