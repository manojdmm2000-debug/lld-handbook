---
title: DRY (Don’t Repeat Yourself)
importance: High
minutes: 17
summary: Why every business rule should live in one place, how to tell real duplication from look-alike code, and when copying is the better choice.
---

> **In one line:** Every piece of knowledge in a system should have a single, authoritative home, so a change to a rule is made in exactly one place.

> **Analogy:** A company keeps one master price list, and every shop prints its price tags from it. Change the master and every tag follows; let each shop keep its own handwritten list and one of them will always be out of date. The analogy breaks when two shops sell different products that just happen to cost the same today: they should not share a list just because the numbers match.

A hotel booking system shows a price on the search page, charges a price at checkout, and computes a refund when a guest cancels. Each screen was built by a different developer, and each one has its own copy of the "weekend nights cost 20% more, plus tax" rule. Then the tax rate changes from 12% to 18%. Two of the three copies get updated; the refund screen does not. Guests are now refunded less than they paid, and support tickets pile up before anyone finds the third copy. That is the problem DRY exists to prevent.

## The idea

DRY was named by Andy Hunt and Dave Thomas in *The Pragmatic Programmer* (1999). Their wording is that every piece of knowledge must have a single, unambiguous, authoritative representation within a system. The key word is **knowledge**. DRY is not a rule against similar characters on the screen; it is a rule about business facts and decisions. A pricing rule, a validation rule, the mapping from status codes to messages, the shape of a database table: each should be written down once, and everything else should refer to that one place.

### Knowledge duplication versus look-alike code

Two code fragments that look alike are not automatically duplication. If they change for different reasons, they are different pieces of knowledge that happen to look similar today. Merging them couples two things that should evolve separately. The reverse is also true: two fragments that look nothing alike can still be duplication. A `CHECK (age >= 18)` constraint in SQL and an `if (age < 18) throw` in Java encode the same fact in two languages.

The practical test is a question you can ask of any rule: "If this requirement changes, how many places must I edit?" If the honest answer is more than one, you have a DRY problem, no matter how different the copies look.

| Term | Meaning |
|---|---|
| Knowledge duplication | The same business rule or fact is encoded in several places. This is what DRY targets. |
| Incidental duplication | Code that looks the same but represents different rules. Leave it alone or wait. |
| Single source of truth | The one place a fact is defined; every other place reads from it or is generated from it. |
| Rule of three | A common heuristic: tolerate a second copy, extract on the third. |
| WET | "Write everything twice", the jokey opposite of DRY. |
| AHA | "Avoid hasty abstractions", a counterweight that favours waiting until the shape is clear. |

> **Key insight:** DRY is measured by how many places a single requirement change touches, not by how many lines look the same. A copy-paste detector finds text; only a person who understands the domain can find duplicated knowledge.

### Where duplication hides

Duplication shows up in more forms than copy-pasted methods:

- **Constants and magic numbers**, such as a tax rate typed into five files.
- **Parallel structures**, such as a `switch` over order statuses repeated in the UI, the API and the email templates. Add a new status and you must find every switch.
- **Data and code**, such as a column length defined in SQL and again in a validation annotation, or a JSON contract hand-copied into client and server classes.
- **Documentation**, such as a comment that restates what the code does and goes stale when the code changes.

### The cost of getting it wrong in both directions

Duplicated knowledge costs you on every change: someone must remember every copy, and the copies drift. But a wrong abstraction costs too. When you merge two things that only looked alike, the shared method grows boolean flags and `if (caller == X)` branches as each side's needs diverge. This is why many experienced engineers say that a little duplication is cheaper than the wrong abstraction.

> **Watch out:** "Removing duplication" by adding a parameter for every difference is not DRY. A method like `price(stay, true, false, "REFUND")` has merged several rules into one place where each must now step around the others. If you need more than one mode flag, you probably have more than one piece of knowledge.

### How DRY relates to neighbouring principles

DRY and the [Single Responsibility Principle](#single-responsibility-principle-srp) push in the same direction: once a rule has one home, that home has a clear reason to change. DRY is limited by [KISS](#kiss-keep-it-simple-stupid) and [YAGNI](#yagni-you-arent-gonna-need-it): if the abstraction needed to remove a repeat is more complex than the repeat itself, or exists for a reuse that has not happened yet, the cure is worse than the disease. And every extraction adds a dependency, so DRY trades against low [coupling](#coupling-and-cohesion). Shared code is a promise that its callers will change together.

## How it works in code

Here is the hotel example with the rule copied into three methods. Notice that the refund path still uses the old tax rate.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Arrays;
import java.util.List;

public class Main {
    public static void main(String[] args) {
        List<String> nights = Arrays.asList("FRI", "SAT", "SUN");
        BigDecimal rate = new BigDecimal("100");
        BookingScreens screens = new BookingScreens();
        System.out.println("Quote:   " + screens.quote(nights, rate));
        System.out.println("Charged: " + screens.charge(nights, rate));
        System.out.println("Refund:  " + screens.refund(nights, rate));
    }
}

class BookingScreens {
    BigDecimal quote(List<String> nights, BigDecimal baseRate) {
        BigDecimal total = BigDecimal.ZERO;
        for (String n : nights) {
            total = total.add((n.equals("SAT") || n.equals("SUN")) ? baseRate.multiply(new BigDecimal("1.2")) : baseRate);
        }
        return total.multiply(new BigDecimal("1.18")).setScale(2, RoundingMode.HALF_UP);   // tax updated to 18%
    }

    BigDecimal charge(List<String> nights, BigDecimal baseRate) {
        BigDecimal total = BigDecimal.ZERO;
        for (String n : nights) {
            total = total.add((n.equals("SAT") || n.equals("SUN")) ? baseRate.multiply(new BigDecimal("1.2")) : baseRate);
        }
        return total.multiply(new BigDecimal("1.18")).setScale(2, RoundingMode.HALF_UP);   // tax updated to 18%
    }

    BigDecimal refund(List<String> nights, BigDecimal baseRate) {
        BigDecimal total = BigDecimal.ZERO;
        for (String n : nights) {
            total = total.add((n.equals("SAT") || n.equals("SUN")) ? baseRate.multiply(new BigDecimal("1.2")) : baseRate);
        }
        return total.multiply(new BigDecimal("1.12")).setScale(2, RoundingMode.HALF_UP);   // forgotten copy, old 12% tax
    }
}
```

```output
Quote:   401.20
Charged: 401.20
Refund:  380.80
```

The guest was charged 401.20 and refunded 380.80. Three copies of the weekend rule and the tax rate meant three places to update, and one was missed.

The fix is to give the pricing rule one home. `StayPricer` owns the weekend rule and the tax rate; the three screens only ask it for a number. The refund policy (a full refund here) is a separate piece of knowledge, so it stays in the refund method.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.DayOfWeek;
import java.util.Arrays;
import java.util.List;

public class Main {
    public static void main(String[] args) {
        List<DayOfWeek> nights = Arrays.asList(DayOfWeek.FRIDAY, DayOfWeek.SATURDAY, DayOfWeek.SUNDAY);
        BigDecimal rate = new BigDecimal("100");
        StayPricer pricer = new StayPricer(new BigDecimal("0.18"), new BigDecimal("0.20"));
        BookingScreens screens = new BookingScreens(pricer);
        System.out.println("Quote:   " + screens.quote(nights, rate));
        System.out.println("Charged: " + screens.charge(nights, rate));
        System.out.println("Refund:  " + screens.refund(nights, rate));
    }
}

/** Single source of truth for how a stay is priced. */
class StayPricer {
    private final BigDecimal taxRate;
    private final BigDecimal weekendSurcharge;

    StayPricer(BigDecimal taxRate, BigDecimal weekendSurcharge) {
        this.taxRate = taxRate;
        this.weekendSurcharge = weekendSurcharge;
    }

    BigDecimal totalFor(List<DayOfWeek> nights, BigDecimal baseRate) {
        BigDecimal subtotal = BigDecimal.ZERO;
        for (DayOfWeek night : nights) {
            subtotal = subtotal.add(isWeekend(night)
                    ? baseRate.multiply(BigDecimal.ONE.add(weekendSurcharge))
                    : baseRate);
        }
        return subtotal.multiply(BigDecimal.ONE.add(taxRate)).setScale(2, RoundingMode.HALF_UP);
    }

    private boolean isWeekend(DayOfWeek d) {
        return d == DayOfWeek.SATURDAY || d == DayOfWeek.SUNDAY;
    }
}

class BookingScreens {
    private final StayPricer pricer;

    BookingScreens(StayPricer pricer) { this.pricer = pricer; }

    BigDecimal quote(List<DayOfWeek> nights, BigDecimal rate)  { return pricer.totalFor(nights, rate); }
    BigDecimal charge(List<DayOfWeek> nights, BigDecimal rate) { return pricer.totalFor(nights, rate); }
    BigDecimal refund(List<DayOfWeek> nights, BigDecimal rate) { return pricer.totalFor(nights, rate); } // full refund policy
}
```

```output
Quote:   401.20
Charged: 401.20
Refund:  401.20
```

Changing the tax rate is now a one-line edit at the place `StayPricer` is constructed. Using `DayOfWeek` instead of raw strings removes the spelling duplication: the compiler now knows the set of valid days.

> **Interview tip:** When you extract a shared rule, say out loud which pieces you deliberately did *not* merge and why. "Quote and charge share pricing, but the refund policy is separate knowledge because finance may change it independently" shows you understand DRY better than any amount of extraction.

Notice that `quote`, `charge` and `refund` still have identical bodies. That is fine: the duplicated *knowledge* is gone, and the three use cases are free to diverge later.

## Diagram

```mermaid
classDiagram
    class BookingScreens {
        -pricer
        ~quote()
        ~charge()
        ~refund()
    }
    class StayPricer {
        -taxRate
        -weekendSurcharge
        ~totalFor()
        -isWeekend()
    }
    BookingScreens --> StayPricer : asks for price
```

All three screen methods depend on one `StayPricer`, so the weekend rule and the tax rate exist in exactly one class.

## When to use it and when not to

| Apply DRY when | Hold off when |
|---|---|
| The same business rule (tax, discount, eligibility) appears in more than one place | Two blocks look alike but belong to different features that change for different reasons |
| A constant or magic number is repeated | Removing duplication would need a complicated abstraction with flags and modes |
| Several `switch` statements branch on the same type or status | You have only seen the pattern twice and do not yet know its real shape |
| Data definitions are repeated across layers and can be generated from one source | Tests repeat setup for readability; a little repetition in tests is often clearer |
| A bug fix had to be applied in several files | Services owned by different teams share a tiny helper; a shared library would couple their releases |

The trade-off is coupling. Every time you extract shared code, everything that uses it now depends on it and must accept its changes. That is good when the callers truly share a rule, because a fix lands everywhere at once. It is painful when they only shared a shape, because every change for one caller risks breaking the others.

## Real-world usage

- **Java enums with fields and methods**: constants such as `java.util.concurrent.TimeUnit` carry their own conversion behaviour (`toMillis`, `toSeconds`), so conversion logic is not repeated at every call site.
- **`java.util.Properties`**: settings such as a tax rate or timeout are loaded once from a `.properties` file into one typed config object, which is then passed to every class that needs the value.
- **`Comparator.comparing` and `thenComparing`**: a sort key is written once as a key extractor and combined or `reversed()`, instead of hand-writing near-identical `compare` methods for each ordering.
- **Maven `<dependencyManagement>` and BOMs**: dependency versions are declared once in a parent POM or bill of materials, and child modules omit the version.
- **Flyway and Liquibase**: database schema changes live in one ordered set of migration files instead of being re-described by every environment.
- **OpenAPI Generator**: generates client and server stubs from one API specification so the contract is not hand-copied in each language.

## In an LLD interview

DRY rarely appears as a named requirement, but interviewers watch for it in the code you write:

- **Parking lot**: the fee calculation is needed by the exit gate, the display board ("you owe Rs 80") and the receipt. Put it in one `FeeCalculator` or pricing strategy that all three call. A common failure is computing hours and rates inline in the `ExitGate` and again in `Receipt`.
- **Splitwise**: the logic that turns an expense into per-person shares (equal, exact, percentage) should live in split strategies used by both "add expense" and "edit expense". Duplicating the percentage-sum validation in two places is a classic slip.
- **Vending machine or ATM**: the mapping from denominations to values, and the check "is this amount payable with the coins I have", should be defined once, typically in an enum such as `Coin` or `Note`, not repeated across states.

**What to say:** "I'll keep each business rule in a single class so a requirement change touches one place. Here the pricing rule lives in `FeeCalculator`, and both the gate and the receipt call it. I'm not merging the payment and refund flows even though they look similar today, because they change for different reasons. If a third variant of something shows up, that's when I'd extract it."

**Red flags interviewers notice:**

- The same magic number (a rate, a limit, a timeout) appearing in several classes.
- Parallel `switch` statements on the same enum in different classes instead of behaviour on the enum or a strategy.
- A "utility" method with three boolean parameters created to avoid two short, clear methods.
- Claiming DRY means "no two lines may look alike", which signals a surface-level understanding.

## Common mistakes

- **Merging code that only looks the same.** A shipping fee and a loyalty bonus might both be "amount times 0.05" today; tie them together and a change to one breaks the other. Fix: ask whether the two would change for the same reason before extracting.
- **Building a "do everything" helper with boolean flags.** `format(order, true, false, true)` squeezes several rules into one place. Fix: split it into separate, well-named methods that share only the truly common part.
- **Extracting on the first repeat.** Two copies are cheap to fix later; a wrong abstraction is expensive, because people keep bending it instead of removing it. Fix: wait for the rule of three or for a clear statement that the rule is shared.
- **Forgetting non-code duplication.** A rule documented in a wiki page, a comment and the code will drift. Fix: keep the code or a schema as the source and generate or link the rest.
- **Using inheritance to share code.** Pulling common code into a base class creates a rigid hierarchy. Fix: extract a small collaborator object and compose it (see [Inheritance vs Composition](#inheritance-vs-composition-when-to-use-what)).
- **Sharing a library across team boundaries for a ten-line helper.** Now two services must release together. Fix: duplicate small utilities across services and share only contracts.

## Interview questions

**Q: What does DRY actually mean?**
It means each piece of knowledge, such as a business rule or a fact about the system, has one authoritative representation. It is not a rule against similar-looking lines. The test is whether a single change in requirements forces edits in multiple places.

**Q: Can DRY be harmful?**
Yes, when it is applied to incidental duplication. Merging code that changes for different reasons creates coupling, and the shared function slowly grows parameters and conditionals. Many engineers prefer some duplication over the wrong abstraction.

**Q: How does DRY relate to the Single Responsibility Principle?**
They support each other. Once a rule has one home, that home has a clear responsibility, which is what SRP asks for. Both push you to group code by the reason it changes.

**Q: What is an example of DRY in the Java ecosystem?**
Enums with fields and methods keep the behaviour of each constant in one place instead of repeating `switch` blocks. A `java.util.Properties` file loaded into one config object keeps values like rates or URLs in one place. `Comparator.comparing` lets one key definition drive every sort order built from it.

**Q: When would you deliberately accept duplication?**
When two modules are owned by different teams and sharing code would tie their release cycles together, when tests read more clearly with repeated setup, or when I have seen a pattern only twice and do not understand it well enough to name it.

**Q: How do you find duplication in a codebase?**
Look for bug fixes that touched several files, magic numbers, repeated `switch` statements on the same type, and parallel class hierarchies. Tools such as PMD's copy-paste detector find textual copies, but knowledge duplication needs a human to judge.

**Q: Follow-up: your quote and charge methods have identical bodies after the refactor. Isn't that still a DRY violation?**
No. The knowledge, how a stay is priced, now lives only in `StayPricer`. The two methods are separate use cases that happen to delegate the same way today, and they are likely to diverge (a card surcharge at checkout, for example). Merging them would couple use cases that have different owners.

**Q: Follow-up: the same validation rule must run in the browser and on the server. How do you keep it DRY?**
The server remains the authority, because client checks can be bypassed. To avoid two hand-written copies, generate the client rule from a shared schema (for example a JSON Schema or OpenAPI constraints) or call a server validation endpoint. If neither is possible, accept the duplication but cover both with the same set of test cases so drift is caught.

## Practice

A food delivery app shows a delivery fee on the cart screen, charges it at checkout, and pays the rider for the trip. All three currently compute "a base amount plus a per-kilometre amount" inline, and the cart and checkout also waive the fee for orders of Rs 500 or more. Product wants to change the free-delivery threshold next week. Refactor so the customer fee rule has one home, and decide whether the rider payout should share it.

**Hint:** Ask who owns each rule and whether they would change together; the rider payout only looks similar.

<details>
<summary>Show solution</summary>

The customer fee (base, per-km, free threshold) is one piece of knowledge used by two screens, so it moves into `DeliveryFeePolicy`, and both `CartPreview` and `Checkout` delegate to it. The rider payout has the same shape but is owned by rider operations and changes on a different schedule, so it stays a separate `RiderPayout` class. Merging it would mean a free-delivery promotion could accidentally cut rider pay.

```java
import java.util.Arrays;
import java.util.List;

public class Main {
    public static void main(String[] args) {
        DeliveryFeePolicy fees = new DeliveryFeePolicy(20, 8, 500);
        CartPreview preview = new CartPreview(fees);
        Checkout checkout = new Checkout(fees);
        RiderPayout payout = new RiderPayout(15, 6);

        Order small = new Order("ORD-1", 320, 4.5);
        Order big = new Order("ORD-2", 650, 4.5);
        for (Order o : Arrays.asList(small, big)) {
            System.out.println(o.id() + " preview fee:  " + preview.feeShown(o));
            System.out.println(o.id() + " charged fee:  " + checkout.feeCharged(o));
            System.out.println(o.id() + " rider earns:  " + payout.forTrip(o));
        }
    }
}

final class Order {
    private final String id;
    private final int itemTotal;
    private final double distanceKm;
    Order(String id, int itemTotal, double distanceKm) { this.id = id; this.itemTotal = itemTotal; this.distanceKm = distanceKm; }
    String id() { return id; }
    int itemTotal() { return itemTotal; }
    double distanceKm() { return distanceKm; }
}

/** The one home of the customer delivery-fee rule. */
class DeliveryFeePolicy {
    private final int baseFee, perKm, freeAbove;

    DeliveryFeePolicy(int baseFee, int perKm, int freeAbove) {
        this.baseFee = baseFee; this.perKm = perKm; this.freeAbove = freeAbove;
    }

    long feeFor(Order o) {
        if (o.itemTotal() >= freeAbove) return 0;
        return Math.round(baseFee + perKm * o.distanceKm());
    }
}

class CartPreview {
    private final DeliveryFeePolicy fees;
    CartPreview(DeliveryFeePolicy fees) { this.fees = fees; }
    long feeShown(Order o) { return fees.feeFor(o); }
}

class Checkout {
    private final DeliveryFeePolicy fees;
    Checkout(DeliveryFeePolicy fees) { this.fees = fees; }
    long feeCharged(Order o) { return fees.feeFor(o); }
}

/** Looks similar, but is a different rule owned by rider operations. */
class RiderPayout {
    private final int basePay, perKm;
    RiderPayout(int basePay, int perKm) { this.basePay = basePay; this.perKm = perKm; }
    long forTrip(Order o) { return Math.round(basePay + perKm * o.distanceKm()); }
}
```

```output
ORD-1 preview fee:  56
ORD-1 charged fee:  56
ORD-1 rider earns:  42
ORD-2 preview fee:  0
ORD-2 charged fee:  0
ORD-2 rider earns:  42
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Target | Knowledge and rules, not identical text |
| Test | How many places change when one requirement changes? |
| Look-alike code | Different reasons to change means different knowledge; keep apart |
| Danger | Wrong abstraction with mode flags that couples unrelated features |
| Heuristic | Rule of three before extracting |
| Tools | Constants, enums with behaviour, small collaborator classes, config, code generation |
| Boundaries | Across services, share contracts, not helper libraries |
| Pairs with | SRP; limited by KISS, YAGNI and coupling |

## Quiz

```quiz
[
  {"q": "Which situation is a real DRY violation?", "options": ["Two unrelated features both loop over a list", "The same tax rate is hard-coded in the cart, invoice and refund code", "Two test methods have similar setup lines", "A getter in two different classes returns a name"], "answer": 1, "why": "A business fact repeated in several places must be edited everywhere when it changes."},
  {"q": "What is the main risk of applying DRY too early?", "options": ["Slower compilation", "More classes on disk", "Losing type safety", "Coupling unrelated code through a wrong abstraction"], "answer": 3, "why": "Code that only looks similar gets tied together and future changes to one side break the other."},
  {"q": "Which Java feature most directly removes repeated switch statements on a status?", "options": ["An enum whose constants carry fields and methods", "A static import", "A varargs parameter", "A checked exception"], "answer": 0, "why": "Each enum constant can hold its own data and behaviour, so the branching logic lives in one place."},
  {"q": "A customer delivery fee and a rider payout are both 'base plus per-km'. What should you do?", "options": ["Merge them into one method with a boolean flag", "Keep them separate because different teams own and change them", "Put both in a shared base class", "Copy the fee into a constant used by both"], "answer": 1, "why": "Same shape, different knowledge: merging would let a customer promotion change rider pay."},
  {"q": "A SQL CHECK constraint and a Java if-statement both enforce 'age >= 18'. Is this duplication in the DRY sense?", "options": ["No, they are in different languages", "No, because the code does not look alike", "Yes, the same fact is encoded twice and can drift", "Only if the numbers differ"], "answer": 2, "why": "DRY is about knowledge; the same rule expressed in two places is duplication regardless of syntax."}
]
```
