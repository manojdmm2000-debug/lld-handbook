---
title: Abstraction
importance: High
minutes: 15
summary: How abstraction exposes only what callers need, how to pick the right level of detail, and how it keeps payment-style integrations swappable in Java.
---

> **In one line:** Abstraction is modelling something by its essential behaviour and hiding the details callers don't need, so they can depend on *what* it does rather than *how*.

> **Analogy:** A wall socket is an abstraction over the power grid. Your kettle only knows "230 volts, this plug shape"; it does not care whether the electricity came from coal, wind or a solar panel on the roof. The analogy also shows the limits: during a blackout the abstraction "leaks", and a good design (like a UPS) plans for that outcome instead of pretending it cannot happen.

A food-ordering checkout supports card payments through one provider and UPI through another. The checkout method knows that the card provider wants amounts in paise with a tokenised card, that UPI wants a VPA string and a polling loop, and that both return different error codes. When finance adds a wallet provider, the checkout method grows a third branch, and a change to the card provider's error codes breaks checkout tests that have nothing to do with cards. The checkout never needed to know any of this. It only needed one question answered: "did we collect this amount, and what is the reference?"

## The idea

Abstraction is choosing a simplified model that captures what matters for a particular caller and leaves out the rest. A `List` in Java is an abstraction: you call `add` and `get` without knowing whether it is backed by an array or linked nodes. A method named `calculateFare` is an abstraction too: the caller reads one line instead of forty.

In design terms, abstraction answers: *what is the smallest, most stable set of operations this caller needs?* That set becomes a contract, usually an [interface](#interfaces) or an [abstract class](#abstract-classes), and everything else becomes an implementation detail.

| Concept | Focus | Question it answers |
|---|---|---|
| Abstraction | What to expose | What does the caller need to know? |
| [Encapsulation](#encapsulation) | What to protect | How do we stop callers breaking the internals? |
| Implementation | How it works | What code actually runs? |

### Kinds of abstraction

- **Data abstraction**: a type defined by its operations, not its representation. A `Money` type offers `plus` and `times`; whether it stores paise as a `long` or a `BigDecimal` is hidden. Computer science calls this an *abstract data type*.
- **Procedural abstraction**: a named method hides a sequence of steps. `checkout.placeOrder(...)` hides validation, charging and confirmation.
- **Type (behavioural) abstraction**: an interface describes a capability that several classes provide differently, as `PaymentMethod` does below. This is the kind that enables [Polymorphism](#polymorphism).
- **Module abstraction**: a package or service exposes a small API and hides many classes behind it.

### Levels of abstraction

Good code reads at one level at a time. A checkout method that says `validate`, `charge`, `confirm` reads at the business level. If the next line computes an HMAC signature, the reader is suddenly dropped three levels down. Keeping each method at a single level of abstraction is one of the most practical readability habits you can show in an interview.

> **Key insight:** The caller defines the abstraction, not the implementation. Design `PaymentMethod` by asking "what does checkout need?" rather than "what can Stripe do?". An interface shaped by one vendor's SDK is just that vendor with an extra file, and the next vendor will not fit.

### Leaky abstractions

No abstraction is perfect. If callers must know that `charge` might take 30 seconds for UPI, or that a timeout does not mean failure, the abstraction leaks. The fix is to model those realities in the contract (for example a `PENDING` status, or a documented exception) rather than pretend they don't exist. A well-known example is an ORM that hides SQL but still forces you to understand lazy loading to avoid the N+1 query problem.

> **Watch out:** A boolean return like `boolean charge(...)` is the most common leak in payment and notification designs. Real outcomes are usually three or more (success, failure, pending, retryable). Collapsing them forces callers to guess, and guessing produces double charges.

### How abstract is abstract enough?

Two symptoms tell you the level is wrong. If implementations have to *fake* parts of the contract (a wallet throwing `UnsupportedOperationException` from `refundToCard`), the abstraction is too specific; split it, as the [Interface Segregation Principle](#interface-segregation-principle-isp) suggests. If callers keep checking `instanceof` and casting to concrete classes, the abstraction is too vague; it is missing an operation the caller needs. Aim for the narrowest contract that lets the caller finish its job without knowing who is on the other side.

> **Interview tip:** When you introduce an interface in an interview, say why in one sentence: "Checkout depends on `PaymentMethod` so that adding a provider is a new class, and so I can test checkout with a fake." Interviewers mark abstractions without a stated reason as over-engineering.

## How it works in code

### Before: checkout knows every provider's details

```java
public class Main {
    static String checkout(String method, long rupees, String instrument) {
        if (method.equals("CARD")) {
            long paise = rupees * 100;
            String token = "tok_" + instrument.substring(instrument.length() - 4);
            int code = paise > 500_000 ? 51 : 0; // provider-specific code
            if (code == 51) return "FAILED: card code 51";
            return "PAID card ref C-" + token;
        } else if (method.equals("UPI")) {
            if (!instrument.contains("@")) return "FAILED: bad VPA";
            int polls = 0;
            while (polls < 3) polls++; // pretend polling
            return "PAID upi ref U-" + instrument.split("@")[0] + " after " + polls + " polls";
        }
        return "FAILED: unsupported " + method;
    }

    public static void main(String[] args) {
        System.out.println(checkout("CARD", 450, "4111111111111111"));
        System.out.println(checkout("CARD", 9000, "4111111111111111"));
        System.out.println(checkout("UPI", 450, "asha@okbank"));
        System.out.println(checkout("WALLET", 450, "W-77"));
    }
}
```

```output
PAID card ref C-tok_1111
FAILED: card code 51
PAID upi ref U-asha after 3 polls
FAILED: unsupported WALLET
```

Unit conversion, tokenising, polling and error codes are all mixed into checkout, and every new provider edits this method.

### After: checkout depends on a payment abstraction

```java
import java.util.*;

enum PaymentStatus { PAID, FAILED, PENDING }

final class PaymentResult {
    private final PaymentStatus status;
    private final String reference, reason;
    PaymentResult(PaymentStatus status, String reference, String reason) {
        this.status = status; this.reference = reference; this.reason = reason;
    }
    PaymentStatus status() { return status; }
    String reference() { return reference; }
    String reason() { return reason; }
}

interface PaymentMethod {
    PaymentResult charge(long rupees);
}

class CardPayment implements PaymentMethod {
    private final String cardNumber;
    CardPayment(String cardNumber) { this.cardNumber = cardNumber; }
    public PaymentResult charge(long rupees) {
        long paise = rupees * 100;
        if (paise > 500_000) return new PaymentResult(PaymentStatus.FAILED, null, "limit exceeded");
        return new PaymentResult(PaymentStatus.PAID, "C-tok_" + last4(), null);
    }
    private String last4() { return cardNumber.substring(cardNumber.length() - 4); }
}

class UpiPayment implements PaymentMethod {
    private final String vpa;
    UpiPayment(String vpa) { this.vpa = vpa; }
    public PaymentResult charge(long rupees) {
        if (!vpa.contains("@")) return new PaymentResult(PaymentStatus.FAILED, null, "bad VPA");
        if (rupees > 2000) return new PaymentResult(PaymentStatus.PENDING, "U-" + handle(), "awaiting approval");
        return new PaymentResult(PaymentStatus.PAID, "U-" + handle(), null);
    }
    private String handle() { return vpa.split("@")[0]; }
}

class WalletPayment implements PaymentMethod {
    private long balance;
    WalletPayment(long balance) { this.balance = balance; }
    public PaymentResult charge(long rupees) {
        if (rupees > balance) return new PaymentResult(PaymentStatus.FAILED, null, "insufficient wallet");
        balance -= rupees;
        return new PaymentResult(PaymentStatus.PAID, "W-" + balance, null);
    }
}

class Checkout {
    String placeOrder(String orderId, long rupees, PaymentMethod method) {
        PaymentResult r = method.charge(rupees);
        switch (r.status()) {
            case PAID:    return orderId + " confirmed, ref " + r.reference();
            case PENDING: return orderId + " on hold, ref " + r.reference() + " (" + r.reason() + ")";
            case FAILED:  return orderId + " failed: " + r.reason();
            default:      throw new IllegalStateException("Unhandled status " + r.status());
        }
    }
}

public class Main {
    public static void main(String[] args) {
        Checkout checkout = new Checkout();
        List<PaymentMethod> methods = Arrays.asList(
            new CardPayment("4111111111111111"),
            new UpiPayment("asha@okbank"),
            new WalletPayment(300));
        int n = 1;
        for (PaymentMethod m : methods) {
            System.out.println(checkout.placeOrder("ORD-" + n++, 450, m));
        }
        System.out.println(checkout.placeOrder("ORD-4", 9000, new CardPayment("4111111111111111")));
        System.out.println(checkout.placeOrder("ORD-5", 2500, new UpiPayment("ravi@okbank")));
    }
}
```

```output
ORD-1 confirmed, ref C-tok_1111
ORD-2 confirmed, ref U-asha
ORD-3 failed: insufficient wallet
ORD-4 failed: limit exceeded
ORD-5 on hold, ref U-ravi (awaiting approval)
```

`Checkout` now reads at the business level: charge, then react to one of three outcomes. Paise conversion, tokens and VPAs live in the classes that care about them. A new provider is a new class, and `Checkout` is untouched. Notice that `PENDING` is part of the contract, so the abstraction does not leak UPI's asynchronous nature as a surprise. The `switch` over the `PaymentStatus` enum handles every constant and ends with a `default` that throws. Java 8 cannot check enum switches for completeness at compile time, so if a fourth status is added later, this method fails loudly the first time it meets it instead of silently returning nothing useful, which is the reminder you want.

## Diagram

```mermaid
classDiagram
    class Checkout {
        ~placeOrder(orderId, rupees, method) String
    }
    class PaymentMethod {
        <<interface>>
        +charge(rupees) PaymentResult
    }
    class PaymentResult {
        <<immutable>>
        ~status() PaymentStatus
        ~reference() String
        ~reason() String
    }
    class PaymentStatus {
        <<enumeration>>
        PAID
        FAILED
        PENDING
    }
    class CardPayment {
        -String cardNumber
        +charge(rupees) PaymentResult
    }
    class UpiPayment {
        -String vpa
        +charge(rupees) PaymentResult
    }
    class WalletPayment {
        -long balance
        +charge(rupees) PaymentResult
    }
    Checkout --> PaymentMethod
    PaymentMethod ..> PaymentResult
    PaymentResult --> PaymentStatus
    PaymentMethod <|.. CardPayment
    PaymentMethod <|.. UpiPayment
    PaymentMethod <|.. WalletPayment
```

`Checkout` depends only on the `PaymentMethod` abstraction and the `PaymentResult` it returns; the concrete providers and their private details sit behind it.

## When to use it and when not to

| Introduce an abstraction when | Hold off when |
|---|---|
| You have, or clearly will have, multiple implementations | There is one implementation and no realistic second |
| Callers should not change when a vendor changes | The "abstraction" would just mirror one vendor's API |
| You need a test double for slow or external systems | The code is a small script or a one-off |
| Details would drag callers down several levels | Hiding the detail would hide something callers must handle |

Trade-off: every abstraction adds indirection (one more file, one more jump in the IDE), and a wrong one is worse than none, because callers get shaped around it and it is expensive to change later. A common rule is to wait for the second concrete case before extracting, unless the boundary is obviously external (payments, storage, messaging, clocks), where a test double alone justifies it. See [YAGNI](#yagni-you-arent-gonna-need-it).

## Real-world usage

- **JDBC** (`java.sql.Connection`, `PreparedStatement`, `ResultSet`) lets the same code talk to PostgreSQL or MySQL; each vendor's driver supplies the implementation.
- **`java.util.concurrent.ExecutorService`** lets you `submit` tasks without choosing threads or queues; `Executors.newFixedThreadPool`, `newCachedThreadPool` and `newSingleThreadExecutor` are interchangeable behind it.
- **`java.nio.file.FileSystem` and `Path`** abstract over storage; the JDK ships a zip file system provider, so the same `Files` calls can read inside a `.zip` archive.
- **SLF4J** gives application code one logging API (`org.slf4j.Logger`), while Logback or Log4j 2 does the actual writing.
- **`javax.sql.DataSource`** hides whether `getConnection()` opens a fresh connection or borrows one from a pool, so data-access code does not change when a connection pool is introduced.

## In an LLD interview

Abstraction is how you show the interviewer where your design can flex:

- **Payment / food delivery:** `PaymentMethod` or `PaymentGateway` behind the order service, with result types that model pending and failure, exactly as above.
- **Notification service:** a `NotificationChannel` interface with `EmailChannel`, `SmsChannel` and `PushChannel`; the service picks channels by user preference and falls back on failure without knowing any provider details.
- **Parking lot:** a `PricingStrategy` or `FeeCalculator` abstraction lets hourly, flat and weekend pricing vary without touching `ParkingLot` or `Ticket`.

**What to say:** "I put an interface at each boundary that is likely to vary or that talks to the outside world, such as payments and notifications. The interface is named in the caller's language and its result type models every real outcome, including pending. Concrete providers hide their own formats and error codes. That keeps the core logic stable and lets me test it with fakes."

**Red flags interviewers notice:**

- An interface for every class "just in case", with exactly one implementation each.
- Interfaces named after vendors (`StripeService`) instead of capabilities.
- `instanceof` checks on the abstraction in calling code.
- Methods that mix business steps with low-level formatting in the same block.

## Common mistakes

- **Abstracting one vendor's API.** An interface with `createStripeIntent()` is not an abstraction over payments. Fix: name operations after what the caller needs (`charge`, `refund`).
- **Hiding information callers need.** If a payment can be pending, returning only `boolean success` forces callers to guess. Fix: return a result type that models every outcome.
- **Mixing levels in one method.** Business steps next to byte-level formatting makes code hard to read. Fix: extract the low-level steps into well-named private methods or collaborators.
- **Interface for every class.** `UserServiceImpl` implementing `UserService` with no second implementation and no test need is ceremony. Fix: introduce the interface when a second implementation or a test double appears.
- **Leaking implementation types.** Returning `ArrayList` or a provider's SDK exception from an abstract method ties callers to the implementation. Fix: return `List` and translate vendor exceptions into your own.
- **Confusing abstraction with abstract classes.** An abstract class is one tool. Fix: remember a well-named method or module boundary is also abstraction.

## Interview questions

**Q: What is the difference between abstraction and encapsulation?**
Abstraction decides what a caller sees: the essential operations of a concept. Encapsulation protects what is behind that view so callers cannot break it. A `PaymentMethod` interface is abstraction; private fields and validation inside `WalletPayment` are encapsulation.

**Q: How do you achieve abstraction in Java?**
With interfaces and abstract classes for type-level contracts, and with well-named methods and packages for finer and coarser levels. The key is that callers depend on the contract, not the concrete class.

**Q: What is a leaky abstraction, and what is a classic example?**
One where callers still need to know implementation details to use it correctly. An ORM that hides SQL but forces you to understand lazy loading to avoid N+1 queries is a classic example. Good design surfaces such realities in the contract instead of hiding them.

**Q: How do you choose the right level of abstraction?**
Start from what the caller is trying to do and name the operations in its language. If implementations have to fake parts of the contract, it is too specific; if callers keep casting to concrete types, it is too vague.

**Q: Does abstraction help testing?**
Yes. Code that depends on `PaymentMethod` can be tested with a simple fake implementation that returns fixed results, without network calls. This is a direct link to the [Dependency Inversion Principle (DIP)](#dependency-inversion-principle-dip).

**Q: When is abstraction premature?**
When there is one implementation, no external boundary and no testing need. Extract the abstraction once a second case appears; by then you know what really varies.

**Q: Is an abstract class required for abstraction?**
No. Abstraction is a design idea; abstract classes and interfaces are only two ways to express it. A static method `Fare.calculate(...)` that hides forty lines of rules is also an abstraction, as is a package that exposes three public classes and hides twenty.

**Q: Follow-up: a new provider's `charge` can only answer asynchronously through a webhook. Does your abstraction survive?**
It does if the contract already includes a `PENDING` outcome and a reference the caller can use later; the new class returns `PENDING` and a separate component handles the webhook and updates the order. If the contract only had `PAID` or `FAILED`, it has to change, which is why modelling real outcomes up front matters.

**Q: Follow-up: callers have started writing `if (method instanceof UpiPayment)` to show a QR code. What does that tell you?**
The abstraction is missing something the caller genuinely needs, so callers are reaching around it. Add it to the contract in neutral terms, for example a `nextAction()` that may return "show QR" or "redirect", or a separate small interface for methods that need user action. The goal is that checkout never names a concrete provider.

## Practice

Build the core of a notification service. Define a `NotificationChannel` abstraction with a `send(userId, text)` operation that returns a result with one of `SENT`, `FAILED` or `RATE_LIMITED`. Implement `EmailChannel`, `SmsChannel` (which fails for messages longer than 20 characters) and `PushChannel` (which is rate-limited after two sends). Write a `Notifier` that tries a user's channels in priority order and stops at the first `SENT`, printing what happened, without ever naming a concrete channel class.

**Hint:** Give `Notifier` a `List<NotificationChannel>` and loop; the result object carries the channel name so logs stay readable.

<details>
<summary>Show solution</summary>

`Notifier` depends only on `NotificationChannel` and the `Delivery` result, so a new channel such as WhatsApp is a new class with no change to the fallback logic. Each channel keeps its own limits private.

```java
import java.util.*;

enum DeliveryStatus { SENT, FAILED, RATE_LIMITED }

final class Delivery {
    private final String channel;
    private final DeliveryStatus status;
    Delivery(String channel, DeliveryStatus status) { this.channel = channel; this.status = status; }
    String channel() { return channel; }
    DeliveryStatus status() { return status; }
}

interface NotificationChannel {
    Delivery send(String userId, String text);
}

class EmailChannel implements NotificationChannel {
    public Delivery send(String userId, String text) {
        return new Delivery("email", DeliveryStatus.SENT);
    }
}

class SmsChannel implements NotificationChannel {
    public Delivery send(String userId, String text) {
        return new Delivery("sms", text.length() > 20 ? DeliveryStatus.FAILED : DeliveryStatus.SENT);
    }
}

class PushChannel implements NotificationChannel {
    private int sentCount;
    public Delivery send(String userId, String text) {
        if (sentCount >= 2) return new Delivery("push", DeliveryStatus.RATE_LIMITED);
        sentCount++;
        return new Delivery("push", DeliveryStatus.SENT);
    }
}

class Notifier {
    private final List<NotificationChannel> channels;
    Notifier(List<NotificationChannel> channelsInPriority) { this.channels = new ArrayList<>(channelsInPriority); }

    String notify(String userId, String text) {
        List<String> attempts = new ArrayList<>();
        for (NotificationChannel channel : channels) {
            Delivery d = channel.send(userId, text);
            attempts.add(d.channel() + "=" + d.status());
            if (d.status() == DeliveryStatus.SENT) break;
        }
        return userId + " " + attempts;
    }
}

public class Main {
    public static void main(String[] args) {
        Notifier notifier = new Notifier(Arrays.asList(new PushChannel(), new SmsChannel(), new EmailChannel()));
        System.out.println(notifier.notify("u1", "Order picked up"));
        System.out.println(notifier.notify("u1", "Driver arriving"));
        System.out.println(notifier.notify("u1", "Short note"));
        System.out.println(notifier.notify("u1", "Your order has been delivered, enjoy"));
    }
}
```

```output
u1 [push=SENT]
u1 [push=SENT]
u1 [push=RATE_LIMITED, sms=SENT]
u1 [push=RATE_LIMITED, sms=FAILED, email=SENT]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Expose the essentials, hide the details |
| Versus encapsulation | What to show vs how to protect |
| Tools | Interfaces, abstract classes, methods, packages, modules |
| Who shapes it | The caller's needs, not the vendor's API |
| Good contract | Models real outcomes, including pending and failure |
| Leaks | Details callers must know anyway; `instanceof` in callers |
| Readability | One level of abstraction per method |
| Timing | Usually after the second concrete case, or at external boundaries |

## Quiz

```quiz
[
  {"q": "Which best describes abstraction?", "options": ["Making all fields private", "Exposing only the essential operations a caller needs", "Inheriting from a base class", "Using the final keyword"], "answer": 1, "why": "Abstraction is about what is exposed; private fields are an encapsulation technique."},
  {"q": "A payment interface returns only boolean success, but UPI payments can stay pending for minutes. What is the problem?", "options": ["The interface is too abstract to compile", "Booleans are slow", "The abstraction leaks because callers cannot tell pending from failed", "It violates access modifiers"], "answer": 2, "why": "The contract hides a reality callers must handle, so they end up depending on implementation details."},
  {"q": "Which standard Java API is a classic abstraction over many databases?", "options": ["JDBC", "java.lang.Math", "StringBuilder", "java.util.Random"], "answer": 0, "why": "JDBC interfaces let the same code use different databases through vendor drivers."},
  {"q": "A WalletPayment class must implement refundToCard() from the shared interface and throws UnsupportedOperationException. What does this suggest?", "options": ["The wallet class is buggy", "The abstraction is too specific and should be split", "The interface should become an abstract class", "Wallets should extend CardPayment"], "answer": 1, "why": "When implementations must fake parts of a contract, the contract bundles capabilities that not every implementer has."},
  {"q": "Checkout code contains `if (m instanceof UpiPayment) showQr();`. What is the best fix?", "options": ["Add a neutral operation such as nextAction() to the abstraction", "Make UpiPayment a subclass of Checkout", "Catch ClassCastException", "Remove the PaymentMethod interface"], "answer": 0, "why": "instanceof in callers means the abstraction lacks something they need; adding it in neutral terms keeps checkout provider-agnostic."}
]
```
