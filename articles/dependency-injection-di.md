---
title: Dependency Injection (DI)
importance: High
minutes: 16
summary: Give objects their collaborators from outside instead of letting them create them, so code is testable, swappable, and honest about its needs.
---

> **In one line:** Dependency Injection means an object receives the collaborators it needs (through its constructor, a setter, or a method parameter) instead of creating or looking them up itself.

> **Analogy:** A restaurant chef does not grow vegetables or forge knives; the kitchen manager supplies them, and the chef only says "I need a sharp knife and fresh tomatoes". On a cooking show the same chef works with a borrowed kit and nothing about the cooking changes. The analogy breaks slightly because a real chef can complain about a bad knife at runtime, while in good DI the "kit" is checked once, when the chef is hired (the object is constructed).

A hotel booking service sends a confirmation email after each booking. The developer writes `private final SmtpEmailSender email = new SmtpEmailSender();` inside the service. It works in production, but the unit test for `book()` now opens a real SMTP connection, fails on the CI machine without network, and spams a real inbox when it does connect. Switching to an SMS provider for one region means editing the booking class. The service has hidden a decision ("which email sender?") that it should never have made. Dependency injection moves that decision out.

## The idea

### Intent and terminology

DI separates **using** a collaborator from **choosing and building** it. The class states what it needs, ideally as interfaces, and something outside supplies concrete objects.

| Term | Meaning | In the hotel example |
|---|---|---|
| **Dependency** (service) | An object another object needs to do its job | `Notifier`, `IdGenerator` |
| **Client** (consumer) | The object that uses the dependency | `BookingService` |
| **Injector** (assembler, container) | Creates objects and passes dependencies in | `main` (the composition root), or a DI container |
| **Composition root** | The single place near the app's entry point where the object graph is wired | `Main.main` |
| **Injection point** | Where the dependency enters: constructor, setter, method, or field | the `BookingService` constructor |

There are three ways for an object to get a dependency:

| Approach | Example | Problem |
|---|---|---|
| **Create it** | `new SmtpEmailSender()` inside the class | Hard-wired; cannot swap or fake |
| **Look it up** (Service Locator) | `Registry.get(EmailSender.class)` | Hidden dependency; a global that tests must configure |
| **Receive it** (DI) | `BookingService(Notifier notifier)` | None of the above; the need is visible in the signature |

### Problem signals

- `new` of an I/O-heavy class (database client, HTTP client, mail sender) inside business logic.
- Calls to `LocalDateTime.now()`, `UUID.randomUUID()` or `Math.random()` inside logic you want to test deterministically.
- Static calls to singletons (`PaymentGateway.getInstance()`) that tests cannot replace.
- Tests that need a network, a database, or a specific time of day to pass.
- Changing a vendor (SMTP to SMS, Stripe to Razorpay) means editing business classes.

### Variants: forms of injection

- **Constructor injection:** dependencies are constructor parameters stored in `final` fields. The default for required dependencies, because the object can never exist without them.
- **Setter injection:** dependencies are set after construction. Suits optional dependencies with a safe default.
- **Method (parameter) injection:** the dependency is passed to the one method that needs it, for example `report.render(Clock clock)`. Good when it varies per call.
- **Field injection** (framework only: the container writes a private field by reflection, usually marked with an annotation): convenient, but hides dependencies, blocks `final`, and makes the class unusable without the container. Avoid it in new production code.

[Constructor vs Setter Injection](#constructor-vs-setter-injection) compares the first two in depth, and [Manual DI vs Framework DI](#manual-di-vs-framework-di) covers who does the wiring.

### Relation to neighbouring concepts

- **[Dependency Inversion Principle (DIP)](#dependency-inversion-principle-dip)** is a *design principle*: high-level code should depend on abstractions, not concrete low-level classes. DI is a *technique* for supplying the implementations. You can inject a concrete class (DI without DIP), and you can follow DIP with a hand-written factory (DIP without DI). They work best together.
- **[Inversion of Control (IoC)](#inversion-of-control-ioc)** is the broader idea that something outside your code controls part of the flow. DI is one form of IoC: control over *creating dependencies* is inverted.
- **Service Locator** is the main alternative. It also decouples from concrete classes, but the class pulls dependencies from a registry, so its needs are hidden.
- **Factory:** inject a factory (or a `Supplier<T>`) when the client must create many instances at runtime, such as one parser per uploaded file.

> **Key insight:** DI does not remove the decision about which implementation to use; it moves that decision to one place, the composition root. Business classes become pure "users" of collaborators, and the wiring code becomes the only place that knows about SMTP, Postgres or the system clock.

## How it works in code

### Before: the service builds its own collaborators

```java
class SmtpEmailSender {
    SmtpEmailSender() { System.out.println("[connecting to smtp.hotel-mail.example:587]"); }
    void send(String to, String body) { System.out.println("SMTP -> " + to + ": " + body); }
}

class BookingService {
    // The service builds its own collaborators: hidden, fixed, untestable
    private final SmtpEmailSender email = new SmtpEmailSender();
    private int nextId = 100;

    String book(String guest, String room) {
        String id = "BK" + (nextId++);
        email.send(guest, "Room " + room + " confirmed, ref " + id);
        return id;
    }
}

public class Main {
    public static void main(String[] args) {
        // Even a unit test of book() would open a real SMTP connection
        BookingService service = new BookingService();
        System.out.println("booked " + service.book("nina@example.com", "204"));
    }
}
```

```output
[connecting to smtp.hotel-mail.example:587]
SMTP -> nina@example.com: Room 204 confirmed, ref BK100
booked BK100
```

The first line of output is the problem: merely constructing the service connects to a mail server. There is no way to run `book()` without that side effect, and ID generation is locked inside the class too.

### After: collaborators are injected

```java
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

// Abstractions the service depends on
interface Notifier {
    void send(String to, String body);
}

interface IdGenerator {
    String next();
}

class SmtpNotifier implements Notifier {
    public void send(String to, String body) { System.out.println("SMTP -> " + to + ": " + body); }
}

class SequentialIds implements IdGenerator {
    private int n = 100;
    public String next() { return "BK" + (n++); }
}

// Dependencies come in through the constructor; the class never calls "new" on them
class BookingService {
    private final Notifier notifier;
    private final IdGenerator ids;

    BookingService(Notifier notifier, IdGenerator ids) {
        this.notifier = notifier;
        this.ids = ids;
    }

    String book(String guest, String room) {
        String id = ids.next();
        notifier.send(guest, "Room " + room + " confirmed, ref " + id);
        return id;
    }
}

// Test double: no network, fully predictable
class RecordingNotifier implements Notifier {
    final List<String> sent = new ArrayList<>();
    public void send(String to, String body) { sent.add(to + "|" + body); }
}

public class Main {
    public static void main(String[] args) {
        // Production wiring: main is the composition root
        BookingService prod = new BookingService(new SmtpNotifier(), new SequentialIds());
        System.out.println("booked " + prod.book("nina@example.com", "204"));

        // Test wiring: same class, different collaborators
        RecordingNotifier fake = new RecordingNotifier();
        BookingService underTest = new BookingService(fake, () -> "TEST-1");
        String id = underTest.book("qa@example.com", "101");
        System.out.println("test id ok?      " + id.equals("TEST-1"));
        System.out.println("test message ok? " + fake.sent.equals(Collections.singletonList("qa@example.com|Room 101 confirmed, ref TEST-1")));
    }
}
```

```output
SMTP -> nina@example.com: Room 204 confirmed, ref BK100
booked BK100
test id ok?      true
test message ok? true
```

The same `BookingService` runs in production with SMTP and in a test with a recording fake and a lambda ID generator. The test is deterministic, needs no network, and checks exactly what message would be sent. The constructor signature now documents everything the service depends on.

> **Watch out:** Injecting the container itself (a `Container`, a `Registry`) and calling `get(...)` inside methods is a Service Locator wearing a DI costume. The constructor then says "I need everything", which tells readers and tests nothing.

### What to inject, what to just create

Not every `new` is a problem. Inject things that are:

- **Services with side effects or I/O:** databases, HTTP clients, email, queues, file systems.
- **Sources of non-determinism:** clocks (`java.time.Clock`), random generators, ID generators.
- **Policies that vary:** pricing rules, retry policies (often a [Strategy](#strategy)).

Just create **values and data structures**: `new ArrayList<>()`, `new Money(100, "INR")`, a `StringBuilder`. Injecting those adds ceremony with no benefit.

> **Interview tip:** Inject `java.time.Clock` instead of calling `LocalDateTime.now()` whenever time affects a rule (late fees, surge windows, booking cut-offs). The `Clock` Javadoc itself recommends passing a clock to code that needs the current instant, and `Clock.fixed(...)` makes such tests one line.

## Diagram

```mermaid
classDiagram
    class BookingService {
        -Notifier notifier
        -IdGenerator ids
        ~BookingService(Notifier notifier, IdGenerator ids)
        ~book(String guest, String room) String
    }
    class Notifier {
        <<interface>>
        +send(String to, String body)
    }
    class IdGenerator {
        <<interface>>
        +next() String
    }
    class SmtpNotifier
    class RecordingNotifier
    class SequentialIds
    class Main
    BookingService --> Notifier
    BookingService --> IdGenerator
    Notifier <|.. SmtpNotifier
    Notifier <|.. RecordingNotifier
    IdGenerator <|.. SequentialIds
    Main ..> BookingService : creates and injects
```

The service depends only on two interfaces, and the composition root (`Main`) chooses whether real or fake implementations are plugged in.

## When to use it and when not to

| Use DI when | Do not bother when |
|---|---|
| A collaborator does I/O or has side effects | The object is a value, collection, or simple data holder |
| You want fast, isolated unit tests with fakes | The code is a tiny script that will never be tested or changed |
| Implementations differ by environment (dev, test, prod) or region | There will only ever be one implementation and it is pure and cheap |
| The class's needs should be visible in its API | Injecting would create long constructor lists of trivial helpers |

Concrete trade-off: DI adds an interface and a wiring line per collaborator, and readers must look at the composition root to know which implementation runs. In return, a test that needed a mail server and 2 seconds now needs nothing and runs in microseconds. DI also exposes uncomfortable truths, such as a class with nine constructor parameters; that is a design signal (too many responsibilities), not a DI problem.

## Real-world usage

- **The JDK itself:** `ThreadPoolExecutor` receives its `BlockingQueue`, `ThreadFactory` and `RejectedExecutionHandler` through its constructor, and `Thread` receives its `Runnable`. These are textbook constructor injection: the class defines the role, the caller picks the implementation.
- **Google Guice:** bindings are declared in an `AbstractModule`, an `Injector` is created with `Guice.createInjector(...)`, and injection points are marked with `@Inject`.
- **Dagger:** compile-time DI; an annotation processor generates the wiring from `@Component` and `@Module`/`@Provides` declarations, so missing bindings fail the build. Widely used on Android.
- **Jakarta CDI** in Jakarta EE servers, using `@Inject` plus scopes such as `@ApplicationScoped` and `@RequestScoped`. The `@Inject`, `@Named`, `@Singleton` and `Provider` types come from JSR-330, now the `jakarta.inject` package.
- **`java.time.Clock`** in the JDK is designed to be injected so time-dependent code can be tested with `Clock.fixed` or `Clock.offset`.

## In an LLD interview

DI is rarely asked as "explain DI"; it is judged by how you wire your classes in every problem.

- **Notification service:** `NotificationService` takes a `List<NotificationChannel>` (email, SMS, push) in its constructor. Adding WhatsApp is a new channel class and one wiring change.
- **Parking lot or cab booking:** `ParkingService` receives a `PricingStrategy`, a `SlotAllocator` and a `Clock`, so the interviewer's "now add weekend pricing" or "test the overnight fee" are trivial.
- **Food delivery or BookMyShow checkout:** `OrderService` receives a `PaymentGateway` interface; production wires a real adapter and tests wire a fake that approves or declines. The practice below builds this.

**What to say:** "Each service will receive its collaborators through the constructor, typed as interfaces: the payment gateway, the notifier and a clock. `main`, the composition root, is the only place that picks concrete classes. That keeps the domain classes free of vendor details and lets me unit-test every rule with fakes and a fixed clock. Values like `Money` or lists I'll just create directly."

**Red flags interviewers notice:**

- `new StripeGateway()` or `RedisCache.getInstance()` inside business classes.
- `LocalDateTime.now()` buried inside a fee or expiry rule with no way to test it.
- Saying "I'd use a DI framework" as the whole answer, without being able to wire the graph by hand.
- Every class taking the same giant `AppContext` object.

## Common mistakes

- **Injecting a concrete class everywhere** and calling it DI. Fix: depend on an interface wherever you need to substitute a fake or a second vendor.
- **Field injection with a framework**, which hides dependencies and prevents `final` fields. Fix: constructor injection, which every container also supports.
- **Service Locator disguised as DI:** injecting the container or a registry and pulling dependencies inside methods. Fix: inject the specific collaborators.
- **Doing work in constructors** of injected services (opening connections), so wiring the graph has side effects. Fix: connect lazily or in an explicit `start()` step.
- **Injecting everything**, including value objects and pure utility functions. Fix: inject only I/O, non-determinism, and varying policies.
- **Accepting huge constructors** instead of treating them as a hint to split the class (see [Single Responsibility Principle (SRP)](#single-responsibility-principle-srp)). Fix: split by responsibility or group collaborators behind a facade.
- **Wiring scattered across the codebase**, with `new` of services in many places. Fix: one composition root.

## Interview questions

**Q: What is dependency injection, in one sentence?**
It is supplying an object's collaborators from outside, through its constructor, a setter, or a method parameter, rather than letting the object create or look them up itself.

**Q: How is DI different from the Dependency Inversion Principle?**
DIP is a design rule: depend on abstractions, not concretions. DI is a technique for providing the concrete implementations of those abstractions from outside. DI is the most common way to apply DIP, but they are separate ideas.

**Q: Why is DI good for testing?**
A test can pass in fakes or mocks instead of real databases, mail servers, or clocks. Tests then run fast, deterministically and offline, and can assert exactly what the class asked its collaborators to do.

**Q: What is wrong with a Service Locator?**
Dependencies are fetched from a global registry inside methods, so the class's needs are hidden from its signature. Tests must configure the global, and a missing registration fails only when that method runs, not when the object is built.

**Q: Do you need a framework to do DI?**
No. Passing dependencies into constructors from `main` is DI. Frameworks automate wiring, manage lifetimes such as singleton or request scope, and add configuration profiles, which pays off in large applications.

**Q: What is a composition root?**
It is the one place, near the application's entry point, where the whole object graph is assembled and concrete classes are chosen. Keeping wiring there means business classes never reference concrete infrastructure, and swapping an implementation is a one-line change.

**Q: What does a long constructor parameter list tell you?**
Usually that the class has too many responsibilities. DI did not cause the problem; it made it visible. Split the class, or group related collaborators behind one abstraction.

**Q: Follow-up: the service needs a new object per call, such as a fresh report builder. How do you inject that?**
Inject a factory rather than an instance: a `Supplier<ReportBuilder>`, a custom factory interface, or a container's provider type such as JSR-330's `Provider<T>`. The class still does not know the concrete type, but can ask for a new one whenever it needs it.

**Q: Follow-up: a singleton service needs a request-scoped dependency such as the current user. What goes wrong and how do you fix it?**
If the request-scoped object is injected directly into the singleton at startup, every request sees the same stale instance. Inject a provider and resolve it per call, or let the framework inject a scoped proxy, or simply pass the current user as a method parameter.

## Practice

Design the `OrderService` of a food delivery app. Placing an order must reject orders after the kitchen closes at 23:00, charge the user through a `PaymentGateway`, and send a confirmation through a `Notifier` only when payment succeeds. Show with deterministic checks (no test framework, just `main`) that an evening order is placed and notified once, a declined card is rejected, and a 23:30 order is rejected, without any real payment, network, or dependence on the current time.

**Hint:** Make the clock a constructor dependency (`java.time.Clock`) alongside the gateway and notifier, and use `Clock.fixed` plus small fakes in `main`.

<details>
<summary>Show solution</summary>

`OrderService` receives all three collaborators through its constructor and never calls `new` on infrastructure or reads the system time. `main` acts as the test composition root, wiring fakes and fixed clocks for each scenario.

```java
import java.time.Clock;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

interface PaymentGateway { boolean charge(String userId, int amountRupees); }
interface Notifier { void notify(String userId, String message); }

// The service declares every collaborator in its constructor; it never calls new on them
class OrderService {
    private static final LocalTime KITCHEN_CLOSES = LocalTime.of(23, 0);
    private final PaymentGateway payments;
    private final Notifier notifier;
    private final Clock clock;

    OrderService(PaymentGateway payments, Notifier notifier, Clock clock) {
        this.payments = payments;
        this.notifier = notifier;
        this.clock = clock;
    }

    String placeOrder(String userId, int amount) {
        if (LocalTime.now(clock).isAfter(KITCHEN_CLOSES)) return "REJECTED: kitchen closed";
        if (!payments.charge(userId, amount)) return "REJECTED: payment declined";
        notifier.notify(userId, "Order of Rs " + amount + " confirmed");
        return "PLACED";
    }
}

// Test doubles
class FakeGateway implements PaymentGateway {
    private final boolean approve;
    FakeGateway(boolean approve) { this.approve = approve; }
    public boolean charge(String userId, int amount) { return approve; }
}

class RecordingNotifier implements Notifier {
    final List<String> messages = new ArrayList<>();
    public void notify(String userId, String message) { messages.add(userId + ": " + message); }
}

public class Main {
    static Clock at(String time) {
        return Clock.fixed(Instant.parse("2026-12-10T" + time + ":00Z"), ZoneId.of("UTC"));
    }

    static void check(String name, boolean ok) { System.out.println((ok ? "PASS " : "FAIL ") + name); }

    public static void main(String[] args) {
        RecordingNotifier inbox = new RecordingNotifier();

        OrderService evening = new OrderService(new FakeGateway(true), inbox, at("20:00"));
        check("order placed in the evening", evening.placeOrder("u1", 450).equals("PLACED"));
        check("user notified once", inbox.messages.equals(Collections.singletonList("u1: Order of Rs 450 confirmed")));

        OrderService declined = new OrderService(new FakeGateway(false), inbox, at("20:00"));
        check("declined card rejected", declined.placeOrder("u2", 300).equals("REJECTED: payment declined"));

        OrderService lateNight = new OrderService(new FakeGateway(true), inbox, at("23:30"));
        check("late order rejected", lateNight.placeOrder("u3", 200).equals("REJECTED: kitchen closed"));
        check("no extra notifications", inbox.messages.size() == 1);
    }
}
```

```output
PASS order placed in the evening
PASS user notified once
PASS declined card rejected
PASS late order rejected
PASS no extra notifications
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Receive collaborators, do not create or look them up |
| Default form | Constructor injection into `final` fields |
| Main benefit | Swappable implementations and testable code |
| Composition root | One place where concrete classes are chosen and wired |
| DI vs DIP | Technique vs principle |
| DI vs IoC | DI is one kind of IoC |
| Anti-patterns | Service Locator, field injection, injecting the container |
| Inject | I/O, clocks, randomness, varying policies; not values |

## Quiz

```quiz
[
  {"q": "Which statement best describes dependency injection?", "options": ["A class creates its collaborators with new in its constructor", "A class pulls collaborators from a global registry", "A class receives its collaborators from outside", "A class inherits its collaborators from a superclass"], "answer": 2, "why": "DI means the object is given its dependencies rather than building or fetching them."},
  {"q": "Which of these is the weakest reason to inject a dependency?", "options": ["It is a plain ArrayList used internally", "It sends emails", "It reads the current time", "It talks to a database"], "answer": 0, "why": "Simple data structures have no side effects or variation and can just be created."},
  {"q": "What is the relationship between DI and IoC?", "options": ["They are unrelated", "DI is one specific form of Inversion of Control", "IoC is one specific form of DI", "DI is the opposite of IoC"], "answer": 1, "why": "DI inverts control over creating dependencies, which is one kind of IoC."},
  {"q": "A service's constructor takes the whole DI container and calls container.get(...) inside methods. What is this?", "options": ["Constructor injection done right", "Method injection", "Setter injection", "A Service Locator hidden behind DI"], "answer": 3, "why": "The class still pulls dependencies from a registry, so its real needs are hidden."},
  {"q": "How should a late-fee rule get the current time so it can be tested deterministically?", "options": ["Call LocalDateTime.now() directly", "Receive a java.time.Clock and test with Clock.fixed", "Read System.currentTimeMillis() in a static helper", "Use a static mutable field holding the time"], "answer": 1, "why": "An injected Clock lets tests pin the time without touching global state."}
]
```
