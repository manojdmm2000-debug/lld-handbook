---
title: Manual DI vs Framework DI
importance: Medium
minutes: 17
summary: Compare wiring objects by hand in a composition root with letting Spring, Guice, or Dagger build the object graph, and know when each fits.
---

> **In one line:** Manual DI wires the object graph yourself in one place (the composition root), while framework DI lets a container such as Spring, Guice, or Dagger discover, create, and inject objects for you.

> **Analogy:** Manual DI is cooking at home from a written recipe: you buy each ingredient, decide what is shared between dishes, and can read every step. Framework DI is a restaurant kitchen with a head chef who reads the order tickets and hands each cook exactly what they need. The analogy breaks down on one point: the kitchen still needs your recipes, just as a container still needs your constructors; it only takes over the shopping and the plating.

A small library-management app has a loan service and a reporting service. Each one does `new BookRepository()` internally. Kiran and Dana borrow books, and the "books on loan" report says zero, because the report is reading a different, empty repository instance. Nothing is wrong with either class in isolation; the bug is that nobody owns the decision "there is one book repository and everyone shares it". Whether you write that decision by hand or let a framework make it, it has to live in one place.

## The idea

[Dependency Injection (DI)](#dependency-injection-di) says classes receive their collaborators instead of building them. Something still has to *create* the collaborators and pass them in. That something is the **injector**, and there are two ways to provide it: write it yourself (manual DI, sometimes called "pure DI" or "poor man's DI") or use a container (framework DI).

### Manual DI and the composition root

The **composition root** is the single place, close to the application's entry point, where concrete classes are instantiated and connected. It is the only code that knows `InMemoryBookRepository` exists; everything else sees interfaces. It reads configuration, picks implementations, and decides **lifetimes** (often called scopes):

- **Singleton scope:** one instance shared by everyone (one repository per application).
- **Prototype / transient scope:** a new instance each time something needs one. In manual DI you express this by injecting a factory such as `Supplier<Receipt>` rather than an instance.
- **Request or session scope** in web apps: one instance per HTTP request or user session.

> **Key insight:** Every application has a composition root whether it admits it or not. Without one, the "root" is scattered across every constructor that calls `new`, and lifetimes are decided by accident, which is exactly the bug in the library example.

### What a container adds beyond wiring

A DI container does the same work automatically, and because it now controls object creation it is an example of [Inversion of Control (IoC)](#inversion-of-control-ioc):

1. Finds components (classpath scanning in Spring, explicit modules in Guice, annotated classes and modules in Dagger).
2. Works out the dependency graph from constructor parameters.
3. Creates objects in the right order, applies scopes, and injects them.
4. Often adds lifecycle callbacks, configuration properties, profiles per environment, and proxies for transactions or security.

That last point is why large teams adopt Spring: wiring by hand is easy, hand-writing `@Transactional` proxies and request scopes is not.

### Runtime containers vs compile-time containers

| Aspect | Manual DI | Spring | Guice | Dagger |
|---|---|---|---|---|
| How wiring is found | Your code | Scanning and annotations or `@Configuration` classes, at runtime | Modules with bindings, at runtime | Annotation processor generates code at compile time |
| When wiring errors appear | Compile time | Application startup | Injector creation (startup) | Compile time |
| Magic / reflection | None | Heavy (reflection, proxies) | Reflection | Generated plain Java |
| Extra features | Whatever you write | Huge ecosystem: transactions, web, config, AOP | Lean, focused on DI | Lean, fast startup; popular on Android |
| Learning curve | Lowest | Highest | Moderate | Moderate |

Spring, Guice, and Dagger all understand the standard `@Inject` annotation from JSR-330 (`javax.inject`, now `jakarta.inject`), so domain classes can avoid framework-specific annotations if portability matters.

### Nuances interviewers probe

**Multiple implementations of one interface.** Manual DI simply passes the one you want. Containers need disambiguation: Spring uses `@Qualifier` or `@Primary`, Guice and Dagger use qualifier annotations such as `@Named`. If you forget, Spring fails at startup with a `NoUniqueBeanDefinitionException`.

**Captive dependencies.** A singleton that receives a prototype at construction keeps that one instance forever, so the "new each time" intent is silently lost. In Spring, inject an `ObjectProvider<T>` (or a JSR-330 `Provider<T>`) and call `getObject()`/`get()` when you need a fresh one. In manual DI, inject a `Supplier<T>`.

**Circular dependencies.** With constructor injection, A needs B and B needs A cannot be built by hand at all, which is a useful signal that responsibilities are tangled. Spring cannot resolve constructor cycles either and throws `BeanCurrentlyInCreationException`; since Spring Boot 2.6, even setter or field cycles are rejected by default unless you set `spring.main.allow-circular-references=true`.

**Service Locator, the look-alike.** Calling `context.getBean(PaymentGateway.class)` inside a service looks like DI but is the opposite: the class pulls its dependency from a global, so its constructor lies about what it needs.

> **Interview tip:** In a 45-minute LLD round, always show manual wiring in `main`. It proves you understand the graph, it runs without setup, and you can add one sentence: "in production, Spring would build this same graph from these constructors."

## How it works in code

### Before: every class news its own dependencies

```java
import java.util.HashMap;
import java.util.Map;

class BookRepository {
    private final Map<String, String> borrowedBy = new HashMap<>();
    void markBorrowed(String isbn, String member) { borrowedBy.put(isbn, member); }
    int borrowedCount() { return borrowedBy.size(); }
}

class LoanService {
    private final BookRepository books = new BookRepository();   // its own private copy
    void lend(String isbn, String member) {
        books.markBorrowed(isbn, member);
        System.out.println(member + " borrowed " + isbn);
    }
}

class ReportService {
    private final BookRepository books = new BookRepository();   // a different copy!
    void print() { System.out.println("books on loan: " + books.borrowedCount()); }
}

public class Main {
    public static void main(String[] args) {
        LoanService loans = new LoanService();
        ReportService reports = new ReportService();
        loans.lend("978-0134685991", "kiran");
        loans.lend("978-0201633610", "dana");
        reports.print();   // wrong: each class "new"-ed its own repository
    }
}
```

```output
kiran borrowed 978-0134685991
dana borrowed 978-0201633610
books on loan: 0
```

The report says 0 books are on loan because `ReportService` has its own private repository. Each class decided the lifetime of its dependency on its own, and they decided differently from what the app needed.

### After: a composition root owns creation and lifetimes

```java
import java.util.HashMap;
import java.util.Map;

interface BookRepository {
    void markBorrowed(String isbn, String member);
    int borrowedCount();
}

class InMemoryBookRepository implements BookRepository {
    private final Map<String, String> borrowedBy = new HashMap<>();
    public void markBorrowed(String isbn, String member) { borrowedBy.put(isbn, member); }
    public int borrowedCount() { return borrowedBy.size(); }
}

interface FinePolicy { int fineFor(int daysLate); }

class LoanService {
    private final BookRepository books;
    private final FinePolicy fines;
    LoanService(BookRepository books, FinePolicy fines) { this.books = books; this.fines = fines; }

    void lend(String isbn, String member) {
        books.markBorrowed(isbn, member);
        System.out.println(member + " borrowed " + isbn);
    }
    int returnLate(int days) { return fines.fineFor(days); }
}

class ReportService {
    private final BookRepository books;
    ReportService(BookRepository books) { this.books = books; }
    void print() { System.out.println("books on loan: " + books.borrowedCount()); }
}

// Composition root: the ONE place that knows concrete classes and lifetimes
final class LibraryApp {
    final LoanService loans;
    final ReportService reports;

    LibraryApp(boolean weekendAmnesty) {
        BookRepository books = new InMemoryBookRepository();          // one shared instance ("singleton scope")
        FinePolicy fines = weekendAmnesty ? days -> 0 : days -> days * 5;  // config picks the implementation
        this.loans = new LoanService(books, fines);
        this.reports = new ReportService(books);
    }
}

public class Main {
    public static void main(String[] args) {
        LibraryApp app = new LibraryApp(false);
        app.loans.lend("978-0134685991", "kiran");
        app.loans.lend("978-0201633610", "dana");
        app.reports.print();
        System.out.println("fine for 3 days late: " + app.loans.returnLate(3));

        LibraryApp amnesty = new LibraryApp(true);
        System.out.println("amnesty fine:         " + amnesty.loans.returnLate(3));
    }
}
```

```output
kiran borrowed 978-0134685991
dana borrowed 978-0201633610
books on loan: 2
fine for 3 days late: 15
amnesty fine:         0
```

`LibraryApp` is the composition root. It creates one repository and hands the same instance to both services, so the report is correct. It also chooses the fine policy from configuration (`weekendAmnesty`), which is where environment- or config-driven decisions belong. `LoanService` and `ReportService` contain no `new` for services at all.

### The same wiring in frameworks (not runnable here)

**Spring**, with annotations and constructor injection:

```java
@Repository
class InMemoryBookRepository implements BookRepository { /* ... */ }

@Service
class LoanService {
    private final BookRepository books;
    private final FinePolicy fines;
    LoanService(BookRepository books, FinePolicy fines) {   // single constructor: no @Autowired needed
        this.books = books;
        this.fines = fines;
    }
}

@Configuration
class FineConfig {
    @Bean
    FinePolicy finePolicy(@Value("${library.weekend-amnesty:false}") boolean amnesty) {
        return amnesty ? days -> 0 : days -> days * 5;
    }
}
```

Spring beans are singleton-scoped by default, so both services get the same repository without you saying so.

> **Watch out:** That default cuts both ways. A Spring bean that keeps per-request data in a field (a `currentMember`, a running total) is shared by every thread handling requests, and the bug only shows under load.

**Guice**, with an explicit module:

```java
class LibraryModule extends AbstractModule {
    @Override protected void configure() {
        bind(BookRepository.class).to(InMemoryBookRepository.class).in(Singleton.class);
    }
}
// Injector injector = Guice.createInjector(new LibraryModule());
// LoanService loans = injector.getInstance(LoanService.class);
```

**Dagger** uses `@Inject` constructors, `@Module` classes with `@Provides` methods, and a `@Component` interface; at compile time it generates a class (for example `DaggerLibraryComponent`) containing ordinary `new` calls, essentially a generated composition root.

Note that the domain classes look the same in all versions: a constructor taking interfaces. Good DI-friendly design does not depend on the framework.

## Diagram

```mermaid
flowchart TB
    M[main] --> CR[Composition root LibraryApp]
    CR -->|creates once| R[InMemoryBookRepository]
    CR -->|chooses from config| F[FinePolicy]
    CR --> L[LoanService]
    CR --> RS[ReportService]
    R -. injected into .-> L
    R -. injected into .-> RS
    F -. injected into .-> L
```

All construction decisions sit in the composition root `LibraryApp`, which shares one repository between the two services and picks the fine policy from configuration.

## When to use it and when not to

| Manual DI fits when | Framework DI fits when |
|---|---|
| The app is small to medium (tens of components), or a library others embed | The app is large with hundreds of components and many teams |
| You want zero magic, fast startup, and compile-time errors | You also need transactions, web, config profiles, and lifecycle management |
| You are in an interview and need to show wiring explicitly | The team already knows the framework and its conventions |
| It is a CLI tool, a serverless function, or a small service where cold start matters | Request and session scopes and proxies would be painful to write by hand |

Trade-off: manual DI is explicit and debuggable but its boilerplate grows with the graph. Framework DI removes that boilerplate but adds startup cost, reflection or code generation, and "where did this bean come from?" debugging.

## Real-world usage

- **Spring Framework:** `AnnotationConfigApplicationContext` (or Spring Boot's `SpringApplication.run`) scans `@Component`/`@Service`/`@Repository` classes and `@Bean` methods in `@Configuration` classes, then injects by constructor. Beans are singleton-scoped unless annotated with `@Scope("prototype")` or a web scope.
- **Google Guice:** you subclass `AbstractModule`, declare `bind(...).to(...)` in `configure()`, and call `Guice.createInjector(module)`; `@Provides` methods and `Provider<T>` cover factories and lazy lookups.
- **Dagger 2:** an annotation processor reads `@Inject`, `@Module`/`@Provides`, and `@Component` and generates a class named `Dagger` plus the component name, containing ordinary constructor calls. Hilt, the Android Jetpack library, builds on Dagger.
- **Jakarta CDI** (Contexts and Dependency Injection) is the Jakarta EE standard container, with scopes such as `@ApplicationScoped` and `@RequestScoped`; Quarkus implements CDI with its ArC container and resolves much of the graph at build time.

## In an LLD interview

The question rarely says "compare DI styles". It shows up in where you put the wiring:

- **Parking lot:** `ParkingLotService` needs a `SpotAllocationStrategy`, a `FeeCalculator`, and a `TicketRepository`. The interviewer asks "how would you switch to a nearest-to-exit strategy?" The answer is one line in the composition root, not an edit to the service.
- **Splitwise:** `ExpenseService` and `BalanceService` must share the same `BalanceSheet` store, just like the two library services. A composition root that creates it once and passes it to both shows you thought about lifetimes.
- **Notification service:** channels (`EmailSender`, `SmsSender`) are singletons, while a `RetryContext` per message should be fresh; injecting a `Supplier<RetryContext>` shows you know prototype scope and the captive-dependency trap.

**What to say:** "My classes take their dependencies through constructors and depend on interfaces, so they do not care who builds them. For this interview I will wire them by hand in `main`, which is my composition root; it is the only place that knows concrete classes and decides what is shared. In production I would let Spring build the same graph, mainly for configuration profiles and transactions, and its default singleton scope matches what I wired here. The domain classes would not change."

**Red flags interviewers notice:**

- `new MySqlTicketRepository()` inside a service constructor, which hides a dependency and fixes its lifetime.
- Calling `ApplicationContext.getBean(...)` or a static `ServiceRegistry.get(...)` from domain code.
- Annotating fields with `@Autowired` in an interview sketch, which makes the class impossible to construct in a plain test.

## Common mistakes

- **Scattering `new` for services across the codebase** instead of one composition root, which creates duplicate instances and hidden lifetimes, as in the "before" example. Fix: move every service construction to one assembler near `main`.
- **Letting domain classes depend on the container** (calling `applicationContext.getBean(...)` inside a service). That is Service Locator, not DI. Fix: declare the dependency as a constructor parameter.
- **Using field injection because the framework allows it**, which makes classes hard to build in plain unit tests (see [Constructor vs Setter Injection](#constructor-vs-setter-injection)). Fix: constructor injection with `final` fields.
- **Assuming every bean is a new instance.** Spring's default scope is singleton, so mutable state in a bean is shared across all requests and threads. Fix: keep beans stateless, or use an explicit narrower scope.
- **Injecting a short-lived object into a long-lived one** and expecting a fresh copy each time (captive dependency). Fix: inject `ObjectProvider<T>`, `Provider<T>`, or `Supplier<T>`.
- **Picking a framework for a 10-class tool** and then fighting its configuration. Fix: start manual; adopt a container when you need its non-wiring features.
- **Unit tests that start the whole container** for logic that a plain constructor call could test in milliseconds. Fix: reserve container tests for wiring and integration.

## Interview questions

**Q: What is a composition root?**
It is the single place near the application entry point where the object graph is built: concrete classes are instantiated, configuration is read, and dependencies are passed into constructors. Everything else depends on abstractions. Keeping it in one place controls lifetimes and makes swapping implementations easy.

**Q: Why might you choose manual DI over Spring?**
For small services, libraries, CLI tools, or serverless functions where startup time and simplicity matter. Manual DI has no reflection, wiring errors show up at compile time, and the wiring is plain Java anyone can read. The cost is boilerplate as the application grows.

**Q: How does Dagger differ from Spring and Guice?**
Dagger resolves the dependency graph at compile time with an annotation processor and generates plain Java code, so missing bindings are compile errors and there is no runtime reflection for wiring. Spring and Guice build the graph at runtime using reflection. Spring also provides a much broader framework beyond DI.

**Q: What is the default bean scope in Spring and why does it matter?**
Singleton: one instance per application context. It matters because any mutable field in a bean is shared across all callers and threads, so beans should be stateless or thread-safe. Prototype and web scopes must be requested explicitly.

**Q: Does using a DI framework change how you write domain classes?**
It should not, much. Domain classes should take dependencies through constructors and depend on interfaces, which works with manual wiring and any framework. Annotations like `@Service` are metadata; the class should still be constructible with `new` in a test.

**Q: How do you express prototype scope without a framework?**
Inject a factory instead of an instance, usually a `Supplier<T>` or a small factory interface. The consumer calls `get()` each time it needs a fresh object, while the composition root still decides which class is created. This keeps the "new each time" decision out of the consumer.

**Q: Follow-up: what happens if a Spring singleton gets a prototype bean through its constructor?**
The prototype is created once, when the singleton is built, and that same instance is reused forever, so the prototype scope is effectively lost. This is called a captive dependency. Inject `ObjectProvider<T>` (or `Provider<T>`) and call it per use, or use a method annotated with `@Lookup`.

**Q: Follow-up: two services need each other through their constructors. What do you do?**
Neither manual wiring nor Spring can build a constructor cycle, and Spring Boot 2.6+ rejects cycles by default. The cycle usually means one class holds responsibilities both need, so extract that shared part into a third class both depend on, or have one side publish an event instead of calling directly. Switching to setter injection to "make it work" hides the design problem.

## Practice

A food-delivery app has an `OrderService` that charges a `PaymentGateway`, sends an SMS through a `Notifier`, and issues a new `Receipt` per order. A `RefundService` must use the *same* gateway instance as `OrderService`. Write a composition root `FoodApp` that wires production implementations, shares the gateway, gives every order a fresh receipt without `OrderService` calling `new Receipt()`, and offers a second constructor so a test can swap in a fake gateway. Show both wirings running.

**Hint:** Singleton means "pass the same reference twice"; prototype means "pass a `Supplier`".

<details>
<summary>Show solution</summary>

`FoodApp` is the only class that names concrete types. The gateway is created once and handed to both services; receipts are produced through `Receipt::new`, so each order gets its own. The overloaded constructor is the test seam: the fake gateway approves the large order that the real one declines, and records the call.

```java
import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;

interface PaymentGateway { boolean charge(String customer, int amountPaise); }
interface Notifier { void send(String customer, String message); }

class CardGateway implements PaymentGateway {
    public boolean charge(String customer, int amountPaise) { return amountPaise <= 500_000; }
}

class FakeGateway implements PaymentGateway {           // test double: records calls, always approves
    final List<String> calls = new ArrayList<>();
    public boolean charge(String customer, int amountPaise) { calls.add(customer + ":" + amountPaise); return true; }
}

class SmsNotifier implements Notifier {
    public void send(String customer, String message) { System.out.println("  sms to " + customer + ": " + message); }
}

// Prototype scope: one fresh Receipt per order, never shared
class Receipt {
    private static int nextNo = 1;
    final int number = nextNo++;
}

class OrderService {
    private final PaymentGateway gateway;
    private final Notifier notifier;
    private final Supplier<Receipt> receipts;            // a factory, not an instance
    OrderService(PaymentGateway gateway, Notifier notifier, Supplier<Receipt> receipts) {
        this.gateway = gateway; this.notifier = notifier; this.receipts = receipts;
    }
    String place(String customer, int amountPaise) {
        if (!gateway.charge(customer, amountPaise)) return customer + " declined";
        Receipt r = receipts.get();
        notifier.send(customer, "order confirmed, receipt #" + r.number);
        return customer + " ok #" + r.number;
    }
}

class RefundService {
    private final PaymentGateway gateway;
    RefundService(PaymentGateway gateway) { this.gateway = gateway; }
    boolean sameGatewayAs(PaymentGateway other) { return gateway == other; }
}

// Composition root: production wiring, plus a seam for tests
final class FoodApp {
    final PaymentGateway gateway;
    final OrderService orders;
    final RefundService refunds;

    FoodApp() { this(new CardGateway()); }
    FoodApp(PaymentGateway gateway) {
        this.gateway = gateway;                          // singleton: shared by both services
        Notifier notifier = new SmsNotifier();
        this.orders = new OrderService(gateway, notifier, Receipt::new);
        this.refunds = new RefundService(gateway);
    }
}

public class Main {
    public static void main(String[] args) {
        FoodApp prod = new FoodApp();
        System.out.println("production:");
        System.out.println("  " + prod.orders.place("asha", 42_000));
        System.out.println("  " + prod.orders.place("ravi", 900_000));
        System.out.println("  " + prod.orders.place("meera", 18_500));
        System.out.println("  gateway shared: " + prod.refunds.sameGatewayAs(prod.gateway));

        FakeGateway fake = new FakeGateway();
        FoodApp test = new FoodApp(fake);
        System.out.println("test wiring:");
        System.out.println("  " + test.orders.place("ravi", 900_000));
        System.out.println("  fake saw " + fake.calls);
    }
}
```

```output
production:
  sms to asha: order confirmed, receipt #1
  asha ok #1
  ravi declined
  sms to meera: order confirmed, receipt #2
  meera ok #2
  gateway shared: true
test wiring:
  sms to ravi: order confirmed, receipt #3
  ravi ok #3
  fake saw [ravi:900000]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Composition root | One place near `main` that creates and wires everything |
| Scopes | Singleton, prototype, request, session |
| Prototype by hand | Inject a `Supplier<T>`, not an instance |
| Spring | Runtime, reflection, singleton by default, big ecosystem |
| Guice | Runtime, explicit `AbstractModule` bindings |
| Dagger | Compile-time generated code, errors at build time |
| Anti-pattern | `getBean()` inside services (Service Locator) |
| Domain classes | Same constructors either way |

## Quiz

```quiz
[
  {"q": "In the 'before' library example, why did the report show 0 books on loan?", "options": ["The repository threw an exception", "The loan service never saved anything", "Each service created its own separate repository instance", "Java maps are not thread-safe"], "answer": 2, "why": "Without a composition root, each class decided its own dependency lifetime and they did not share state."},
  {"q": "Which DI tool reports missing bindings at compile time by generating code?", "options": ["Dagger", "Spring", "Guice", "Jakarta CDI"], "answer": 0, "why": "Dagger's annotation processor builds the graph during compilation."},
  {"q": "What is Spring's default bean scope?", "options": ["Prototype", "Singleton", "Request", "Session"], "answer": 1, "why": "Spring creates one shared instance per application context unless told otherwise."},
  {"q": "A singleton service receives a prototype-scoped Formatter in its constructor. What happens on each call?", "options": ["A new Formatter is created per call", "Spring throws at startup", "A new Formatter is created per thread", "The same Formatter instance is reused every time"], "answer": 3, "why": "The prototype is resolved once at construction, so it becomes captive inside the singleton."},
  {"q": "Without any framework, how should OrderService get a fresh Receipt per order while the composition root still chooses the class?", "options": ["Call new Receipt() inside OrderService", "Inject a Supplier<Receipt>", "Make Receipt a static singleton", "Look it up from a global registry"], "answer": 1, "why": "A Supplier keeps the creation decision in the composition root while letting the consumer get a new object each time."}
]
```
