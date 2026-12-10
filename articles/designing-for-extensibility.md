---
title: Designing for Extensibility
importance: High
minutes: 18
summary: Find the parts of a design likely to change, give them stable extension points and contracts, and avoid speculative flexibility you will never use.
---

> **In one line:** Designing for extensibility means separating a stable core from the parts likely to change and giving those parts explicit extension points, so new requirements become new code rather than edits to tested code.

> **Analogy:** A house wired with standard wall sockets is extensible: anyone can plug in a lamp, a heater, or a device that did not exist when the house was built, and the wiring never changes. The socket is the contract (voltage, shape, a fuse that trips on overload). The analogy breaks down because real sockets took decades to standardize, while your extension points are guesses, so add them only where appliances are sure to come.

An e-commerce cart applies discounts: a 10% coupon, a flat member discount, buy-three-pay-two on books. The first version hard-codes all three inside `Cart.total()`. Next quarter marketing wants a festival sale, then "first order free shipping", then partner discounts that a different team owns. Each request is an edit to the cart's most critical method, deployed with fingers crossed, and the partner team cannot ship without the cart team's review. The cart was never designed to be extended; every change is surgery.

## The idea

Extensibility is not "make everything pluggable". It is a deliberate choice about **where** change is expected and **how** it will be added. The process:

1. **Find the axes of change.** Ask "what will the business add next?" Discount rules, payment methods, notification channels, and export formats change often. The checkout's core arithmetic does not.
2. **Draw a boundary.** Separate the **stable core** (orchestration, invariants) from **variation points** (the parts that differ per rule, region, or customer).
3. **Give each variation point a contract**: a narrow interface plus the data it receives. Keep that data read-only so extensions cannot corrupt the core.
4. **Decide how extensions are found**: passed in by the composition root, registered in a registry, discovered by `ServiceLoader`, or selected by configuration.
5. **Plan for the contract evolving**: default methods, versioned data objects, and additive changes only.

### Terminology

- **Extension point** (also seam, hook, or plug-in point): a place where the core deliberately calls code it does not own.
- **Contract**: the interface, the data passed in, the result expected back, and the rules (ordering, threading, failure) that both sides rely on.
- **Stable core**: the code that coordinates extensions and protects invariants, such as "a total is never negative".
- **Published interface**: an interface implemented by code you cannot change, such as another team's plugin. Changing it is a breaking change, so it deserves more care than an internal one.

### Mechanisms

| Tool | Use it for | Example |
|---|---|---|
| Interface + composition | Swappable or stackable behaviour | `DiscountRule`, a [Strategy](#strategy) |
| Hooks / template steps | Small customizations of a fixed flow | `beforeCheckout()` hook |
| Events / listeners | Reactions that should not affect the core's result | "order placed" → email, analytics ([Observer](#observer)) |
| Decorators | Adding behaviour around an existing component | caching, logging, retry ([Decorator](#decorator)) |
| Registries / plugins | Extensions added without editing the core's code | format exporters, payment providers |
| Configuration | Changing behaviour without a new build | which rules are on, thresholds |

The concrete techniques for keeping a module closed to edits are covered in [Open for Extension, Closed for Modification](#open-for-extension-closed-for-modification); this article is about deciding *where* to put extension points and how to keep them healthy.

### Which dimension should be open?

Every design makes one kind of change cheap and another expensive. An interface like `DiscountRule` makes **adding new types** cheap (write another rule) but **adding new operations** expensive (a new method touches every rule). A closed set of types makes the opposite trade: new operations are cheap, and adding a type is rare and visible. In Java 8 the tools for that are an `enum` (a fixed set of constants you `switch` over, or give abstract methods) and [Visitor](#visitor), where adding a type adds a `visit` method that every existing visitor must implement, so the compiler lists the places to update. (Newer Java versions add `sealed` interfaces and pattern-matching `switch` for the same purpose; this handbook's code stays on Java 8.) Pick based on which list grows: if marketing invents rules weekly, open the types; if the rule set is fixed but reports about rules keep multiplying, close the types.

> **Key insight:** Closing something on purpose is part of designing for extensibility. An `enum` or a `final` class tells future readers "variation is not expected here", which is as valuable as an interface saying "variation is expected here".

### Balancing against YAGNI

Every extension point costs something: an interface to maintain, indirection for readers, a contract you cannot easily change. [YAGNI (You Aren't Gonna Need It)](#yagni-you-arent-gonna-need-it) warns against building flexibility for imagined requirements. A good rule of thumb:

- **First time:** write it directly.
- **Second variant:** notice the shape.
- **Third variant, or a clear roadmap item:** extract the extension point.

> **Interview tip:** Justify each interface with the requirement that demands it: "the prompt says several vehicle types and pricing changes by city, so pricing is my extension point". Interfaces added "for flexibility" with no named variation read as over-engineering.

## How it works in code

### Before: rules hard-wired into the core

```java
import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;

final class Line {
    private final String sku, category;
    private final int qty;
    private final BigDecimal unitPrice;
    Line(String sku, String category, int qty, String unitPrice) {
        this.sku = sku; this.category = category; this.qty = qty; this.unitPrice = new BigDecimal(unitPrice);
    }
    String sku() { return sku; }
    String category() { return category; }
    int qty() { return qty; }
    BigDecimal unitPrice() { return unitPrice; }
}

class Cart {
    // Pricing rules are hard-wired into the core class.
    BigDecimal total(List<Line> lines, String coupon, boolean isMember) {
        BigDecimal subtotal = BigDecimal.ZERO;
        for (Line l : lines) subtotal = subtotal.add(l.unitPrice().multiply(BigDecimal.valueOf(l.qty())));
        BigDecimal discount = BigDecimal.ZERO;
        if ("SAVE10".equals(coupon)) discount = discount.add(subtotal.multiply(new BigDecimal("0.10")));
        if (isMember) discount = discount.add(new BigDecimal("50"));
        for (Line l : lines) {
            if (l.category().equals("books") && l.qty() >= 3) discount = discount.add(l.unitPrice()); // buy 3 pay 2
        }
        // Next quarter marketing wants "festival sale" and "first order" rules...
        return subtotal.subtract(discount);
    }
}

public class Main {
    public static void main(String[] args) {
        List<Line> lines = Arrays.asList(new Line("NOVEL-1", "books", 3, "300"), new Line("MUG-2", "home", 1, "400"));
        System.out.printf("total = %.2f%n", new Cart().total(lines, "SAVE10", true));
    }
}
```

```output
total = 820.00
```

The cart knows every coupon code and promotion. Partner teams must edit it, and every promotion tweak re-tests checkout.

### After: a stable engine with a discount extension point

```java
import java.math.BigDecimal;
import java.util.*;
import java.util.stream.Collectors;

final class Line {
    private final String sku, category;
    private final int qty;
    private final BigDecimal unitPrice;
    Line(String sku, String category, int qty, String unitPrice) {
        this.sku = sku; this.category = category; this.qty = qty; this.unitPrice = new BigDecimal(unitPrice);
    }
    String sku() { return sku; }
    String category() { return category; }
    int qty() { return qty; }
    BigDecimal unitPrice() { return unitPrice; }
    BigDecimal amount() { return unitPrice.multiply(BigDecimal.valueOf(qty)); }
}

// Stable, read-only view handed to extensions (they cannot mutate the cart)
final class CartView {
    private final List<Line> lines;
    private final String coupon;
    private final boolean member;
    CartView(List<Line> lines, String coupon, boolean member) {
        this.lines = Collections.unmodifiableList(new ArrayList<>(lines));
        this.coupon = coupon; this.member = member;
    }
    List<Line> lines() { return lines; }
    String coupon() { return coupon; }
    boolean member() { return member; }
    BigDecimal subtotal() { return lines.stream().map(Line::amount).reduce(BigDecimal.ZERO, BigDecimal::add); }
}

final class Discount {
    private final String label;
    private final BigDecimal amount;
    Discount(String label, BigDecimal amount) { this.label = label; this.amount = amount; }
    String label() { return label; }
    BigDecimal amount() { return amount; }
}

// Extension point. order() was added in v2 as a default method, so v1 rules still compile.
interface DiscountRule {
    Optional<Discount> apply(CartView cart);
    default int order() { return 100; }
}

class CouponRule implements DiscountRule {
    private final String code; private final BigDecimal pct;
    CouponRule(String code, String pct) { this.code = code; this.pct = new BigDecimal(pct); }
    public Optional<Discount> apply(CartView c) {
        return code.equals(c.coupon()) ? Optional.of(new Discount(code, c.subtotal().multiply(pct))) : Optional.empty();
    }
    public int order() { return 10; }
}

class MemberRule implements DiscountRule {
    public Optional<Discount> apply(CartView c) {
        return c.member() ? Optional.of(new Discount("member", new BigDecimal("50"))) : Optional.empty();
    }
}

class BuyThreePayTwo implements DiscountRule {
    private final String category;
    BuyThreePayTwo(String category) { this.category = category; }
    public Optional<Discount> apply(CartView c) {
        BigDecimal off = c.lines().stream().filter(l -> l.category().equals(category))
                      .map(l -> l.unitPrice().multiply(BigDecimal.valueOf(l.qty() / 3)))   // one free per 3
                      .reduce(BigDecimal.ZERO, BigDecimal::add);
        return off.signum() > 0 ? Optional.of(new Discount("3-for-2 " + category, off)) : Optional.empty();
    }
}

// Stable core: never edited when marketing invents a rule
final class PricingEngine {
    private final List<DiscountRule> rules;
    PricingEngine(List<DiscountRule> rules) {
        this.rules = rules.stream().sorted(Comparator.comparingInt(DiscountRule::order)).collect(Collectors.toList());
    }
    BigDecimal total(CartView cart) {
        BigDecimal total = cart.subtotal();
        for (DiscountRule r : rules) {
            Optional<Discount> d = r.apply(cart);
            if (d.isPresent()) {
                System.out.printf("  - %-14s %8.2f%n", d.get().label(), d.get().amount());
                total = total.subtract(d.get().amount());
            }
        }
        return total.max(BigDecimal.ZERO);                 // invariant: never negative
    }
}

public class Main {
    public static void main(String[] args) {
        CartView cart = new CartView(Arrays.asList(new Line("NOVEL-1", "books", 3, "300"),
                new Line("MUG-2", "home", 1, "400")), "SAVE10", true);

        PricingEngine engine = new PricingEngine(Arrays.asList(
                new MemberRule(), new BuyThreePayTwo("books"), new CouponRule("SAVE10", "0.10")));
        System.out.printf("total = %.2f%n", engine.total(cart));

        // New requirement: a festival rule, added without touching PricingEngine or Cart
        DiscountRule festival = c -> c.subtotal().compareTo(new BigDecimal("1000")) > 0
                ? Optional.of(new Discount("festival", new BigDecimal("100"))) : Optional.empty();
        PricingEngine festive = new PricingEngine(Arrays.asList(new MemberRule(), festival));
        System.out.printf("festive total = %.2f%n", festive.total(cart));
    }
}
```

```output
  - SAVE10           130.00
  - member            50.00
  - 3-for-2 books    300.00
total = 820.00
  - member            50.00
  - festival         100.00
festive total = 1150.00
```

What makes this extensible:

- **`PricingEngine` is the stable core.** It sums, applies rules in order, and floors at zero. It never changes for a new promotion.
- **`DiscountRule` is the extension point.** Each rule returns an optional `Discount`, so rules are independent and stackable.
- **`CartView` is a read-only contract.** Rules see an immutable final class (private final fields, an unmodifiable copy of the lines, no setters) and cannot mutate the cart.
- **The contract evolved safely.** `order()` was added later as a `default` method, so rules written before it existed still compile and get a sensible default (100). Only rules that care, like `CouponRule`, override it.
- **New behaviour is new code.** The festival rule is a lambda added in the composition root; neither the engine nor the existing rules changed.

### Keeping extension contracts healthy

- **Small interfaces.** One or two methods are easy to implement and hard to misuse. This is the [Interface Segregation Principle (ISP)](#interface-segregation-principle-isp) applied to plugins.
- **Pass data, not the world.** Give extensions an immutable view of what they need, not a reference to the whole service.
- **Additive evolution.** Add methods with defaults, add fields to data objects, never change the meaning of existing ones.
- **Defined failure behaviour.** Decide what happens if an extension throws: skip it and log, or fail the whole operation.
- **Ordering rules.** If extensions interact (discounts stacking), make the order explicit, as `order()` does, rather than relying on registration order.

> **Watch out:** In this engine the coupon is a percentage of the *subtotal*, so its value does not depend on order. If marketing later wants "10% off the price after other discounts", order changes the result, and every existing rule's position becomes part of the contract. Write that decision down before the second team ships a rule.

## Diagram

```mermaid
classDiagram
    class PricingEngine {
        -List rules
        +total(CartView cart) BigDecimal
    }
    class DiscountRule {
        <<interface>>
        +apply(CartView cart) Optional
        +order() int
    }
    class CartView {
        +lines() List
        +coupon() String
        +member() boolean
        +subtotal() BigDecimal
    }
    class Discount {
        +label() String
        +amount() BigDecimal
    }
    class CouponRule
    class MemberRule
    class BuyThreePayTwo
    PricingEngine --> DiscountRule : applies in order
    PricingEngine ..> CartView : reads
    DiscountRule ..> CartView : reads
    DiscountRule ..> Discount : returns
    DiscountRule <|.. CouponRule
    DiscountRule <|.. MemberRule
    DiscountRule <|.. BuyThreePayTwo
```

The engine and the rules meet only at the `DiscountRule` interface, the read-only `CartView` going in, and the `Discount` value coming out, so rules can be added without touching the engine.

## When to use it and when not to

| Invest in extension points when | Keep it simple when |
|---|---|
| Requirements list several variants of the same thing | There is one variant and no roadmap for more |
| Other teams or customers must add behaviour without your code review | The code is a prototype or a one-off script |
| The core is risky to edit (checkout, payments, billing) | The "core" is ten lines that are cheap to change |
| You publish a library or platform | Indirection would make a simple flow hard to follow |

Trade-off: an extension point is a promise. Once others implement your interface, changing it is a breaking change for them. Fewer, well-chosen extension points beat many speculative ones.

## Real-world usage

- **Default methods in the JDK itself:** Java 8 added `Collection.stream()`, `Iterable.forEach()`, and `Map.getOrDefault()` as `default` methods, so millions of existing implementations kept compiling. This is the same move as `DiscountRule.order()`.
- **`java.util.ServiceLoader` and JDBC drivers:** since JDBC 4.0, a driver JAR lists its `java.sql.Driver` implementation in `META-INF/services/java.sql.Driver`, and `DriverManager` discovers it through `ServiceLoader`. Adding a database means adding a JAR, not editing `DriverManager`.
- **`java.util.logging` handlers and formatters:** a `Logger` sends each `LogRecord` to whatever `Handler` objects are attached (console, file, socket, or a custom one), and each handler delegates layout to a `Formatter`. New destinations and formats are new classes; `Logger` is never edited.
- **JUnit 5 extension model:** third parties implement interfaces such as `BeforeEachCallback` or `ParameterResolver` and register with `@ExtendWith`; this is how libraries such as Mockito plug into the test lifecycle.

## In an LLD interview

Most LLD prompts contain an explicit "it should be easy to add..." clause. That sentence tells you where the extension point goes:

- **Parking lot:** "support new vehicle types and pricing models" means a `PricingPolicy` interface used by a stable `ParkingFeeCalculator`.
- **Notification service:** "add channels later" means a `Channel` interface with a defined failure policy (which channels are mandatory, which are best effort), as in the practice below.
- **Vending machine or ATM:** "support new payment methods" means a `PaymentMethod` interface; the state machine of the vending flow is the stable core, not an extension point.

**What to say:** "The requirements say pricing and payment methods will change, so those become interfaces with small, read-only inputs; the order flow is my stable core and I am deliberately not making it pluggable. Extensions return results that the core validates, so a buggy rule cannot break invariants. If I need to grow the interface later, I will add `default` methods so existing implementations keep working."

**Red flags interviewers notice:**

- An interface for every class, including ones with a single obvious implementation such as `TicketIdGenerator`.
- Extensions that receive the whole mutable `ParkingLot` and can change spot counts.
- No answer to "what happens if one plugin throws?" or "in what order do discounts apply?".

## Common mistakes

- **Extension points everywhere**, including places that will never vary, which makes the code abstract and hard to read. Fix: tie each interface to a named requirement.
- **Leaky contracts** that hand extensions the whole mutable service, so a plugin can break invariants the core depends on. Fix: pass an immutable view and take back a value.
- **Breaking changes to published interfaces**, such as adding an abstract method. Fix: add `default` methods, or introduce a new versioned interface alongside the old one.
- **Implicit ordering**, where results depend on registration order nobody documented. Fix: make order part of the contract, as `order()` does.
- **No failure policy**, so one buggy plugin crashes the whole checkout. Fix: decide per extension point whether failures abort or are isolated and logged.
- **Opening the wrong dimension**, for example an open type hierarchy when the real churn is new operations. Fix: ask which list grows, types or operations.

## Interview questions

**Q: How do you decide where to add extension points?**
I look at the requirements and the domain for axes of change: things described as "types of", "kinds of", or "for now only". Payment methods, discount rules, and notification channels are typical. I keep the orchestration as a stable core and extract an interface only at those points.

**Q: How do you evolve an extension interface without breaking existing implementations?**
Add new methods as `default` methods with sensible behaviour, add optional fields to the data objects passed in, and never change the meaning of existing methods. If a truly incompatible change is needed, introduce a new interface version alongside the old one.

**Q: How do you stop extensions from corrupting core state?**
Pass them immutable views or value objects with exactly the data they need, and let them return results the core applies, instead of handing them the mutable service. The core then validates or bounds those results, as the pricing engine does by flooring at zero.

**Q: How does extensibility relate to YAGNI?**
They pull in opposite directions, so you balance them. Build the extension point when there is evidence of variation, such as several variants in the requirements or a known roadmap, not for imagined futures. Writing code in small, decoupled units keeps it cheap to add the extension point later.

**Q: What should happen if a plugin throws an exception?**
It depends on the domain, but it must be decided explicitly. For optional reactions like analytics, catch, log, and continue. For rules that affect correctness, such as pricing or an OTP message, fail the operation clearly rather than silently ignoring the rule.

**Q: When would you deliberately make a hierarchy closed?**
When the set of variants is part of the domain and should be handled exhaustively, such as payment results `Approved`, `Declined`, and `Pending`. In Java 8 I model that as an `enum`, or as a small hierarchy with a Visitor so that adding a variant forces every visitor to change and the compiler lists them. That makes new operations easy while keeping new types rare and visible. Newer Java adds `sealed` interfaces with exhaustive `switch` for the same goal.

**Q: Follow-up: two discount rules both claim to be "best price wins". How does your engine handle conflicts?**
Stacking in `order()` sequence is only one policy. If rules can be exclusive, the contract needs to say so, for example by adding a `default boolean exclusive()` and having the engine pick the largest exclusive discount instead of summing. The key is that conflict resolution lives in the core, not inside individual rules that cannot see each other.

**Q: Follow-up: a partner's rule is slow and calls a remote service. What changes?**
The contract should state whether extensions may block. If they may, the core needs a timeout and a fallback (skip the rule, or use a cached result), and ideally rules receive all the data they need up front so they do not call out at all. Performance and threading expectations are part of an extension contract, not an afterthought.

## Practice

A cab-booking app sends notifications through email, SMS, and a push channel owned by a partner team. Design a `NotificationService` where channels are plug-ins: each channel decides whether it supports a message (SMS only for urgent ones), and the service returns a report of what was sent and what failed. Email is mandatory, so its failure must abort; other channels are best effort and must not break delivery. The partner's channel was written before the "mandatory" concept existed and must compile unchanged.

**Hint:** Add `required()` to the interface as a `default` method returning `false`, and put the try/catch in the core, not in each channel.

<details>
<summary>Show solution</summary>

`NotificationService` is the stable core: it filters with `supports`, applies one failure policy, and returns an immutable `DeliveryReport`. `PartnerPushChannel` never mentions `required()`, so it inherits the best-effort default; its timeout is recorded and delivery continues. A failing mandatory email channel turns into a clear exception instead of a silent gap.

```java
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

// Read-only data handed to every channel
final class Message {
    private final String userId, text;
    private final boolean urgent;
    Message(String userId, String text, boolean urgent) { this.userId = userId; this.text = text; this.urgent = urgent; }
    String userId() { return userId; }
    String text() { return text; }
    boolean urgent() { return urgent; }
}

// Extension point. required() was added in v2 as a default, so v1 channels still compile.
interface Channel {
    String name();
    boolean supports(Message m);
    void send(Message m);
    default boolean required() { return false; }
}

final class DeliveryReport {
    private final List<String> sent, failed;
    DeliveryReport(List<String> sent, List<String> failed) {
        this.sent = Collections.unmodifiableList(new ArrayList<>(sent));
        this.failed = Collections.unmodifiableList(new ArrayList<>(failed));
    }
    List<String> sent() { return sent; }
    List<String> failed() { return failed; }
    boolean ok() { return failed.isEmpty(); }
    @Override public String toString() { return "DeliveryReport[sent=" + sent + ", failed=" + failed + "]"; }
}

// Stable core: selection, failure policy, reporting. Never edited for a new channel.
final class NotificationService {
    private final List<Channel> channels;
    NotificationService(List<Channel> channels) { this.channels = Collections.unmodifiableList(new ArrayList<>(channels)); }

    DeliveryReport notify(Message m) {
        List<String> sent = new ArrayList<>(), failed = new ArrayList<>();
        for (Channel c : channels) {
            if (!c.supports(m)) continue;
            try {
                c.send(m);
                sent.add(c.name());
            } catch (RuntimeException e) {
                if (c.required()) throw new IllegalStateException(c.name() + " is required: " + e.getMessage(), e);
                failed.add(c.name() + " (" + e.getMessage() + ")");   // optional: isolate and continue
            }
        }
        return new DeliveryReport(sent, failed);   // the report copies both lists
    }
}

class EmailChannel implements Channel {
    public String name() { return "email"; }
    public boolean supports(Message m) { return true; }
    public void send(Message m) { System.out.println("  email -> " + m.userId() + ": " + m.text()); }
    public boolean required() { return true; }
}

class SmsChannel implements Channel {
    public String name() { return "sms"; }
    public boolean supports(Message m) { return m.urgent(); }
    public void send(Message m) { System.out.println("  sms   -> " + m.userId() + ": " + m.text()); }
}

// A v1 plugin written by another team: it does not know required() exists
class PartnerPushChannel implements Channel {
    private final boolean up;
    PartnerPushChannel(boolean up) { this.up = up; }
    public String name() { return "push"; }
    public boolean supports(Message m) { return true; }
    public void send(Message m) {
        if (!up) throw new IllegalStateException("push gateway timeout");
        System.out.println("  push  -> " + m.userId() + ": " + m.text());
    }
}

public class Main {
    public static void main(String[] args) {
        NotificationService service = new NotificationService(Arrays.asList(
                new EmailChannel(), new SmsChannel(), new PartnerPushChannel(false)));

        System.out.println("ride booked:");
        System.out.println("  " + service.notify(new Message("u42", "Driver arriving in 4 min", true)));

        System.out.println("weekly summary:");
        System.out.println("  " + service.notify(new Message("u42", "You saved 120 this week", false)));

        Channel brokenEmail = new EmailChannel() {
            public void send(Message m) { throw new IllegalStateException("SMTP down"); }
        };
        try {
            new NotificationService(Collections.<Channel>singletonList(brokenEmail)).notify(new Message("u7", "OTP 4821", true));
        } catch (IllegalStateException e) {
            System.out.println("otp: " + e.getMessage());
        }
    }
}
```

```output
ride booked:
  email -> u42: Driver arriving in 4 min
  sms   -> u42: Driver arriving in 4 min
  DeliveryReport[sent=[email, sms], failed=[push (push gateway timeout)]]
weekly summary:
  email -> u42: You saved 120 this week
  DeliveryReport[sent=[email], failed=[push (push gateway timeout)]]
otp: email is required: SMTP down
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Goal | New requirement = new code, not edits to the core |
| Step 1 | Find the real axes of change in the requirements |
| Contract | Small interface, immutable input, value returned |
| Evolution | Default methods, additive changes only |
| Mechanisms | Strategy, hooks, events, decorators, registries, config |
| Open which side | Interfaces open types; enum/Visitor opens operations |
| Balance | Rule of three; respect YAGNI |
| Safety | Explicit ordering and failure policy in the core |

## Quiz

```quiz
[
  {"q": "What is the first step in designing for extensibility?", "options": ["Make every class implement an interface", "Use a DI framework", "Identify which parts of the system are likely to vary", "Convert all methods to static"], "answer": 2, "why": "Extension points should be placed where change is actually expected."},
  {"q": "How can you add a method to a published Java interface without breaking existing implementers?", "options": ["Add it as a default method", "Add it as an abstract method", "Rename the interface", "Make the interface a class"], "answer": 0, "why": "Default methods give old implementations a working behaviour automatically, as Java 8 did with Collection.stream()."},
  {"q": "Why pass extensions a read-only CartView instead of the Cart itself?", "options": ["Final classes are faster than interfaces", "So extensions cannot mutate or corrupt core state", "Because interfaces cannot take classes as parameters", "To avoid using Optional"], "answer": 1, "why": "Immutable inputs keep the core's invariants under the core's control."},
  {"q": "Payment results are always Approved, Declined, or Pending, but new reports over them are added monthly. Which design fits best?", "options": ["An open PaymentResult interface with a new method per report", "A plugin registry discovered by ServiceLoader", "A String status field checked with equals", "An enum (or a Visitor over a fixed hierarchy), so each new report is a new operation"], "answer": 3, "why": "When types are fixed and operations grow, a closed hierarchy makes new operations cheap and compiler-checked."},
  {"q": "In the notification practice, the partner push channel fails. What should a well-designed core do?", "options": ["Abort the whole notification because any failure is fatal", "Record the failure and continue, because the channel is best effort", "Retry forever until it succeeds", "Remove the channel from the list permanently"], "answer": 1, "why": "The core applies the contract's failure policy: optional channels are isolated, required ones abort."}
]
```
