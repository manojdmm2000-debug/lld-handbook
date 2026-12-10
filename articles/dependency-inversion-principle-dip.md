---
title: Dependency Inversion Principle (DIP)
importance: High
minutes: 16
summary: Why business logic should depend on abstractions it owns, not on databases and SDKs, and how DIP differs from dependency injection and IoC.
---

> **In one line:** High-level policy should not depend on low-level details; both should depend on abstractions, and those abstractions should be owned by the policy side.

> **Analogy:** A country defines the shape of its wall sockets, and appliance makers build plugs to fit. The government does not redesign the electrical code each time a new kettle brand appears; the brands adapt to the standard. The analogy breaks down in one place: in code the "standard" should be written by the business that uses it, not by a neutral third party, and it should be phrased in that business's own vocabulary.

A chat app's `ChatService` sends a message by creating a `MySqlMessageStore` and a `FirebasePushClient` inside its constructor. The business rules (who may message whom, how long messages may be, when to notify) are only twenty lines, but you cannot run them without a MySQL server and Firebase credentials. Unit tests are slow and flaky. When the company moves message storage to Cassandra, the developer edits `ChatService`, the class with the rules, because the rules are physically tied to the storage code. The most important code in the app depends on the least stable code. DIP flips that arrow.

## The idea

DIP is the "D" in SOLID. Robert C. Martin described it in a 1996 C++ Report article, and it has two parts:

1. High-level modules should not depend on low-level modules. Both should depend on abstractions.
2. Abstractions should not depend on details. Details should depend on abstractions.

"High-level" means the policy: business rules, use cases, the reason the software exists. "Low-level" means mechanisms: databases, HTTP clients, file systems, vendor SDKs. In a naive design the dependency arrow points from rules to mechanisms, so a change in a mechanism can break the rules.

### What exactly is inverted

There are two arrows in any call: the **flow of control** (who calls whom at runtime) and the **source-code dependency** (who imports whom at compile time). Without DIP they point the same way: `ChatService` calls MySQL and imports MySQL. DIP inserts an interface owned by the policy, such as `MessageStore.save(Message)`, and the mechanism implements it. At runtime `ChatService` still calls the database code, but at compile time the database adapter imports the business layer's interface. The source-code arrow now points *against* the flow of control. That reversal is the "inversion".

> **Key insight:** Putting an interface in front of a class is not enough. DIP is about **ownership**: the interface belongs to the module that uses it and is shaped by that module's needs. An interface that lives in the MySQL package and exposes `executeSql` still makes the core depend on MySQL.

### DIP, DI and IoC are different things

These three are confused in almost every interview, so it pays to be precise.

| Term | What it is | Relation to DIP |
|---|---|---|
| DIP | A design principle about the direction of source-code dependencies | The goal |
| Dependency Injection (DI) | Passing collaborators in from outside, usually through the constructor | A technique that makes DIP practical |
| Inversion of Control (IoC) | A framework calls your code and manages object creation and lifecycle | A broader idea; a DI container is one kind of IoC container, and it performs DI |
| Port | An interface owned by the core describing what it needs | The abstraction in DIP |
| Adapter | An implementation of a port for a specific technology | The detail in DIP |

You can do DI without DIP: constructor-injecting a concrete `MySqlMessageStore` still couples you to MySQL. You can do DIP without any framework: just pass implementations to constructors in `main`, which is what the examples below do. See [Dependency Injection](#dependency-injection-di) and [Inversion of Control](#inversion-of-control-ioc) for those techniques in depth.

### Designing a good port

A port should be phrased in the core's language. `save(Message)` is a business operation; `insert(String table, Map<String,Object> row)` is MySQL's operation wearing an interface. Good ports:

- Use domain types (`Message`, `Money`, `OrderId`), not vendor types (`ResultSet`, an SDK's `ChargeRequest`).
- Expose only what the core needs, which is [Interface Segregation](#interface-segregation-principle-isp) applied at the boundary.
- Report failures in domain terms (a `PaymentResult` or a domain exception), not vendor exceptions.

If replacing the vendor would force you to change the port's signature, the abstraction is leaking the detail it was meant to hide.

> **Watch out:** "Depend on abstractions" does not mean "depend on interfaces for everything". `String`, `List`, `LocalDate` and your own value objects are stable; wrapping them in interfaces adds indirection and no protection. Apply DIP where things are volatile: I/O, vendors, frameworks and other teams' modules.

### DIP at architecture scale

Hexagonal architecture (ports and adapters) and Clean Architecture are DIP applied to a whole application: the domain sits at the centre, defines ports, and every database, web framework and message broker is an adapter pointing inward. This is also what distinguishes [Layered Architecture](#layered-architecture) done well from the naive version where the domain layer imports the persistence layer.

## How it works in code

The high-level class creates and depends on concrete details.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        ChatService chat = new ChatService();              // no way to choose storage or push
        System.out.println(chat.send("asha", "ravi", "Lunch at 1?"));
        System.out.println(chat.send("asha", "ravi", ""));
    }
}

class MySqlMessageStore {
    MySqlMessageStore() { System.out.println("[connecting to mysql://prod-db:3306]"); }
    void insert(String from, String to, String text) {
        System.out.println("[SQL] INSERT INTO messages VALUES('" + from + "','" + to + "','" + text + "')");
    }
}

class FirebasePushClient {
    FirebasePushClient() { System.out.println("[loading firebase credentials]"); }
    void push(String user, String body) { System.out.println("[FCM] -> " + user + ": " + body); }
}

class ChatService {
    private final MySqlMessageStore store = new MySqlMessageStore();     // policy depends on detail
    private final FirebasePushClient push = new FirebasePushClient();

    String send(String from, String to, String text) {
        if (text.trim().isEmpty()) return "rejected: empty message";
        store.insert(from, to, text);
        push.push(to, from + ": " + text);
        return "sent";
    }
}
```

```output
[connecting to mysql://prod-db:3306]
[loading firebase credentials]
[SQL] INSERT INTO messages VALUES('asha','ravi','Lunch at 1?')
[FCM] -> ravi: asha: Lunch at 1?
sent
rejected: empty message
```

Even the "rejected" path needed a database connection and credentials, because they were created up front. Now the inverted version. `ChatService` declares the two ports it needs; adapters implement them; `main` wires everything.

```java
import java.util.*;
import java.util.stream.Collectors;

public class Main {
    public static void main(String[] args) {
        InMemoryMessageStore store = new InMemoryMessageStore();
        RecordingNotifier notifier = new RecordingNotifier();
        ChatService chat = new ChatService(store, notifier, 200);

        System.out.println(chat.send("asha", "ravi", "Lunch at 1?"));
        System.out.println(chat.send("asha", "ravi", ""));
        System.out.println(chat.send("ravi", "asha", "Sure"));
        System.out.println("Stored: " + store.all());
        System.out.println("Notified: " + notifier.sent);
    }
}

// ---- owned by the business core ----
final class Message {                                         // immutable value object
    private final String from, to, text;
    Message(String from, String to, String text) { this.from = from; this.to = to; this.text = text; }
    String from() { return from; }
    String to() { return to; }
    String text() { return text; }
}

interface MessageStore { void save(Message m); }               // port
interface Notifier { void notify(String user, String body); }    // port

class ChatService {
    private final MessageStore store; private final Notifier notifier; private final int maxLength;

    ChatService(MessageStore store, Notifier notifier, int maxLength) {
        this.store = store; this.notifier = notifier; this.maxLength = maxLength;
    }

    String send(String from, String to, String text) {
        if (text.trim().isEmpty()) return "rejected: empty message";
        if (text.length() > maxLength) return "rejected: too long";
        Message m = new Message(from, to, text);
        store.save(m);
        notifier.notify(to, from + ": " + text);
        return "sent";
    }
}

// ---- details, depend on the core's ports ----
class InMemoryMessageStore implements MessageStore {
    private final List<Message> messages = new ArrayList<>();
    public void save(Message m) { messages.add(m); }
    List<String> all() { return messages.stream().map(m -> m.from() + ">" + m.to()).collect(Collectors.toList()); }
}

class RecordingNotifier implements Notifier {
    final List<String> sent = new ArrayList<>();
    public void notify(String user, String body) { sent.add(user); }
}
// A MySqlMessageStore or FirebaseNotifier would implement the same ports in production.
```

```output
sent
rejected: empty message
sent
Stored: [asha>ravi, ravi>asha]
Notified: [ravi, asha]
```

The business rules now run with no database or network. Moving to Cassandra means writing `CassandraMessageStore implements MessageStore`; `ChatService` does not change and does not even recompile. The port is named after what the core needs (`save` a `Message`), not after what MySQL offers (`insert` a row).

> **Interview tip:** When you draw an interface on the whiteboard, say which side owns it: "`MessageStore` lives in the chat core; the MySQL adapter depends on it." That single sentence separates DIP from "I added an interface".

### Where the ports live

In a real project the interfaces sit in the core package or module (for example `chat.core`), and the adapters live in an outer module (`chat.infra.mysql`) that depends on the core. Maven modules or Gradle subprojects can enforce this: the core module has no dependency on the infrastructure module, so a forbidden import fails the build. Tools like ArchUnit can check the same rule in a test for a single-module project.

### Who creates the objects

Something still has to know about every concrete class: the composition root. In the example it is `main`; in a larger application it may be a small factory class, or a DI container that builds objects and injects them by interface type. The composition root is the one place allowed to depend on everything, and keeping `new MySqlMessageStore()` out of business classes is what makes the rest of the code clean.

## Diagram

```mermaid
classDiagram
    class ChatService {
        -maxLength
        +send(from, to, text)
    }
    class MessageStore {
        <<interface>>
        +save(m)
    }
    class Notifier {
        <<interface>>
        +notify(user, body)
    }
    class Message {
        +from()
        +to()
        +text()
    }
    class InMemoryMessageStore {
        +save(m)
        +all()
    }
    class RecordingNotifier {
        ~sent
        +notify(user, body)
    }
    ChatService --> MessageStore
    ChatService --> Notifier
    ChatService ..> Message
    MessageStore <|.. InMemoryMessageStore
    Notifier <|.. RecordingNotifier
```

The chat service depends only on the ports it owns; storage and notification implementations point inward by implementing them, and a MySQL or Firebase adapter would plug in the same way.

## When to use it and when not to

| Apply DIP for | Skip or defer for |
|---|---|
| Databases, message queues, payment gateways, email and push providers | Stable standard library types such as `String`, `List`, `LocalDate` |
| Anything slow, non-deterministic or external that tests must replace (clocks, random, network) | Small scripts and one-off tools |
| Code expected to outlive a vendor or framework choice | Pure value objects and simple domain classes inside the core |
| Boundaries between teams or modules | A detail with one implementation, no test need and no expected change |

Trade-off: each port is another interface, another adapter and another wiring step, and readers must jump through the interface to find the real code. Over-abstracting stable code adds indirection without value. Applied at the volatile edges, the payoff is concrete: millisecond unit tests, vendor swaps that touch one adapter, and a core that compiles without any infrastructure jar on the classpath.

## Real-world usage

- **JDBC**: application code depends on `javax.sql.DataSource` and `java.sql.Connection` interfaces; each database vendor's driver implements them.
- **SLF4J**: libraries log through the `org.slf4j.Logger` API, and the application chooses the backend (Logback, Log4j 2 and others) at deployment time.
- **`java.util.ServiceLoader`**: high-level code asks for implementations of an interface and never names a provider class; providers are listed in `META-INF/services` files of whatever jars are on the classpath.
- **`java.util.concurrent.Executor`**: code that submits work depends only on the `Executor` interface; whether tasks run on a thread pool, a single background thread or the caller's thread is decided by whoever wires it.
- **`java.time.Clock`**: passing a `Clock` instead of calling `Instant.now()` lets business code depend on an abstraction of time, and tests supply `Clock.fixed(...)`.
- **Hexagonal architecture**: ports-and-adapters services apply DIP to the whole application, keeping frameworks at the edges.

## In an LLD interview

DIP is what makes your design testable and lets you answer "what if we switch vendors?" without redrawing the diagram.

- **Food delivery or BookMyShow:** `OrderService` or `BookingService` depends on a `PaymentGateway` port, not on a specific gateway SDK. A follow-up like "add a second payment provider" becomes one new adapter.
- **Notification service:** `NotificationService` depends on `NotificationChannel` (or separate `EmailSender`, `SmsSender` ports); Twilio or SES are adapters behind them.
- **Rate limiter or LRU cache:** inject a `Clock` or `TimeSource` port so token refill and expiry can be tested deterministically, and inject a storage port if the follow-up is "make it distributed with Redis".
- **Parking lot:** the `ParkingLot` core should not call a payment terminal or a display board directly; ports like `PaymentProcessor` and `DisplayBoard` keep hardware at the edge.

**What to say:** "The booking logic is the high-level policy, so it shouldn't know which payment provider or database we use. I'll define `PaymentGateway` and `BookingRepository` interfaces in the booking module, in business terms, and write adapters for the real providers. Everything is wired through constructors, so in tests I pass fakes, and switching providers is a new adapter with no change to `BookingService`."

Red flags interviewers notice:

- `new StripeClient()` or `new MySqlDao()` inside a service constructor or method.
- Interfaces whose methods mirror a vendor API (`executeQuery`, `createChargeRequest`) instead of business operations.
- Calling DI "dependency inversion" and being unable to say what is inverted.
- Interfaces for every class, including value objects and stable utilities.

## Common mistakes

- **Interfaces owned by the detail.** If `MessageStore` lives in the MySQL package, the core still depends on that package. Fix: move the port into the core, next to the code that uses it.
- **Injecting concretes.** Constructor injection of `MySqlMessageStore` is DI but not DIP. Fix: type the parameter as the port.
- **Leaky ports.** Signatures with vendor types such as `ResultSet` or an SDK's request class drag the detail into the core. Fix: translate in the adapter, expose domain types only.
- **Service locator calls inside the core.** `Registry.get(MessageStore.class)` hides dependencies and makes tests depend on global state. Fix: pass collaborators through the constructor.
- **An interface for everything.** Abstracting stable, in-process classes with one implementation rarely pays off. Fix: keep DIP for volatile edges.
- **Hidden time and randomness.** `LocalDateTime.now()` inside business logic is a concrete dependency on the system clock. Fix: inject `Clock` or a small `TimeSource` port.

## Interview questions

**Q: What does the Dependency Inversion Principle state?**
High-level modules should not depend on low-level modules; both should depend on abstractions. Abstractions should not depend on details; details should depend on abstractions. In practice, business code defines interfaces for what it needs and infrastructure implements them.

**Q: What exactly is inverted?**
The direction of the source-code dependency relative to the flow of control. Without DIP, business code calls and imports the database class. With DIP, business code still calls the database at runtime, but the database adapter imports the business layer's interface.

**Q: What is the difference between DIP, DI and IoC?**
DIP is a principle about which way dependencies point. DI is a technique for supplying an object's collaborators from outside. IoC is the broader idea of a framework controlling program flow and object creation; a DI container is an IoC container that performs DI, while a hand-written composition root in `main` gives you DI with no container at all.

**Q: Who should own the abstraction?**
The high-level module that uses it. The interface should be phrased in the business's terms and live in the business module, so changing vendors only means writing a new adapter, not changing the interface.

**Q: How does DIP help testing?**
Business logic can be tested with in-memory or recording implementations of its ports, so tests run fast, need no network or database, and give deterministic results. Injecting a `Clock` gives the same benefit for time-dependent rules.

**Q: Follow-up: you injected a `MySqlMessageStore` through the constructor. Is that DIP?**
No. It is dependency injection, which helps with wiring, but the service still depends on a concrete MySQL class and would change if storage changed. Typing the parameter as a core-owned `MessageStore` port is what makes it DIP.

**Q: Follow-up: the new vendor's API is asynchronous and returns a future. Does your port have to change?**
Possibly, and that is a design decision, not a failure. If the core genuinely needs to handle asynchrony, the port can return a domain-level `CompletableFuture<PaymentResult>`; if not, the adapter can wait for the result and keep the port synchronous. Either way the port stays in business terms and only the adapter knows the vendor.

**Q: Where does `new` for concrete classes belong?**
In the composition root: `main`, a configuration class or the DI container. That one place depends on everything; every other class depends only on abstractions, which keeps business code free of infrastructure imports.

**Q: What are some real examples of DIP?**
JDBC, where code depends on `Connection` and `DataSource` and vendors provide drivers. SLF4J, where libraries depend on a logging API and applications choose the backend. `Executor`, where code submits tasks to an interface and the wiring decides the threading.

## Practice

A food delivery app's `OrderService` calls a third-party payment SDK directly: it builds the SDK's request, passes amounts in paise and reads a string status from a map. Redesign it so the order logic depends only on a `PaymentGateway` port in business terms. Write an adapter for the vendor SDK and a fake for tests, and show the same `OrderService` working with both, including a rejected zero-amount order and a failed payment.

**Hint:** The adapter is the only class that knows about paise and the vendor's status strings.

<details>
<summary>Show solution</summary>

`PaymentGateway` and `PaymentResult` live with `OrderService` and speak in rupees (as `BigDecimal`, never `double`) and success or failure. `AcmePayAdapter` translates to the vendor's API (paise, idempotency key, status map), and `FakeGateway` lets tests force a failure without any network. The order logic never changed between the two wirings, and the vendor's quirks are confined to one class.

```java
import java.math.BigDecimal;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        // production-style wiring: core port -> adapter -> vendor SDK
        OrderService live = new OrderService(new AcmePayAdapter(new AcmePaySdk()));
        System.out.println(live.placeOrder("ORD-1", new BigDecimal("349.50")));
        System.out.println(live.placeOrder("ORD-2", BigDecimal.ZERO));

        // test-style wiring: same core, fake port, no vendor at all
        FakeGateway fake = new FakeGateway(false);
        OrderService test = new OrderService(fake);
        System.out.println(test.placeOrder("ORD-3", new BigDecimal("120.00")));
        System.out.println("Fake saw: " + fake.charged);
    }
}

// ---- core: owns the port, speaks business language ----
final class PaymentResult {
    private final boolean ok; private final String reference;
    PaymentResult(boolean ok, String reference) { this.ok = ok; this.reference = reference; }
    boolean ok() { return ok; }
    String reference() { return reference; }
}

interface PaymentGateway { PaymentResult charge(String orderId, BigDecimal rupees); }

class OrderService {
    private final PaymentGateway gateway;
    OrderService(PaymentGateway gateway) { this.gateway = gateway; }

    String placeOrder(String orderId, BigDecimal amount) {
        if (amount.signum() <= 0) return orderId + ": rejected, nothing to pay";
        PaymentResult r = gateway.charge(orderId, amount);
        return orderId + (r.ok() ? ": confirmed, ref " + r.reference() : ": payment failed, order not placed");
    }
}

// ---- infrastructure: depends on the core's port ----
class AcmePaySdk {                                       // pretend third-party API, not ours to change
    Map<String, String> createCharge(long paise, String idempotencyKey) {
        Map<String, String> response = new HashMap<>();
        response.put("status", "succeeded");
        response.put("id", "acme_" + idempotencyKey + "_" + paise);
        return response;
    }
}

class AcmePayAdapter implements PaymentGateway {          // translates domain terms to vendor terms
    private final AcmePaySdk sdk;
    AcmePayAdapter(AcmePaySdk sdk) { this.sdk = sdk; }
    public PaymentResult charge(String orderId, BigDecimal rupees) {
        long paise = rupees.movePointRight(2).longValueExact();   // throws if there are fractions of a paisa
        Map<String, String> res = sdk.createCharge(paise, orderId);
        return new PaymentResult("succeeded".equals(res.get("status")), res.get("id"));
    }
}

class FakeGateway implements PaymentGateway {
    private final boolean succeed; final List<String> charged = new ArrayList<>();
    FakeGateway(boolean succeed) { this.succeed = succeed; }
    public PaymentResult charge(String orderId, BigDecimal rupees) {
        charged.add(orderId + "=" + rupees);
        return new PaymentResult(succeed, succeed ? "fake-1" : null);
    }
}
```

```output
ORD-1: confirmed, ref acme_ORD-1_34950
ORD-2: rejected, nothing to pay
ORD-3: payment failed, order not placed
Fake saw: [ORD-3=120.00]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Rule | Policy and details both depend on abstractions |
| Inversion | Source dependency points from detail to policy, against the call direction |
| Ownership | The interface belongs to, and is phrased by, the high-level side |
| DIP vs DI vs IoC | Principle vs technique vs framework-controlled flow |
| Composition root | The one place that does `new` on concrete adapters |
| Apply at | Volatile edges: DB, network, vendors, clock |
| Smell | Ports that mirror a vendor API or take vendor types |

## Quiz

```quiz
[
  {"q": "ChatService receives a MySqlMessageStore through its constructor. Which statement is true?", "options": ["This fully satisfies DIP", "This is dependency injection but still depends on a concrete detail", "This is the Interface Segregation Principle", "This is a service locator"], "answer": 1, "why": "Injection alone does not invert the dependency if the type is still the concrete MySQL class."},
  {"q": "Where should the MessageStore interface live?", "options": ["In the MySQL adapter package", "In a shared utils package", "In a vendor SDK", "In the business core that uses it"], "answer": 3, "why": "The high-level module owns the abstraction so details depend on it."},
  {"q": "With DIP applied, which arrow points from the database adapter to the business core?", "options": ["The source-code dependency (import)", "The runtime flow of control", "Both arrows", "Neither arrow"], "answer": 0, "why": "At runtime the core still calls the adapter, but at compile time the adapter depends on the core's interface."},
  {"q": "A port method is declared as executeQuery(String sql) returning ResultSet. What is wrong?", "options": ["Nothing, it is an interface", "It should be a static method", "It leaks the persistence detail into the core's abstraction", "It violates the Liskov Substitution Principle"], "answer": 2, "why": "Ports should use business operations and domain types, not vendor or SQL concepts."},
  {"q": "A rate limiter calls System.currentTimeMillis() inside its refill logic. Which DIP-style change makes it deterministic to test?", "options": ["Make the method synchronized", "Inject a Clock or TimeSource abstraction", "Use a static utility for time", "Mark the class final"], "answer": 1, "why": "Time is a concrete external dependency; injecting it lets tests supply a fixed clock."}
]
```
