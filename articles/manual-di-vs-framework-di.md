---
title: Manual DI vs Framework DI
importance: Medium
minutes: 17
summary: Compare wiring objects by hand in a composition root with letting a DI container build the object graph, see how a tiny container works in plain Java 8, and know when each fits.
---

> **In one line:** Manual DI wires the object graph yourself in one place (the composition root), while framework DI lets a container discover, create, and inject objects for you, usually by reading constructors through reflection or generated code.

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

1. Finds components (by scanning the classpath for annotated classes, from explicit binding modules, or from annotations read by a compile-time processor).
2. Works out the dependency graph from constructor parameters.
3. Creates objects in the right order, applies scopes, and injects them.
4. Often adds lifecycle callbacks, configuration properties, profiles per environment, and proxies for transactions or security.

That last point is why large teams adopt a full framework container: wiring by hand is easy, hand-writing transaction proxies and request scopes is not.

### Runtime containers vs compile-time containers

| Aspect | Manual DI | Runtime (reflective) container | Compile-time container |
|---|---|---|---|
| How wiring is found | Your code | Bindings plus constructor reflection, at startup | Annotation processor generates code during the build |
| When wiring errors appear | Compile time | Application startup | Compile time |
| Magic / reflection | None | Reflection, often proxies | Generated plain Java |
| Extra features | Whatever you write | Often a large ecosystem: transactions, web, config, AOP | Lean, focused on DI, fast startup |
| Learning curve | Lowest | Moderate to high | Moderate |

Most Java containers understand the standard `@Inject` annotation from JSR-330 (`javax.inject`), so domain classes can avoid container-specific annotations if portability matters.

### Nuances interviewers probe

**Multiple implementations of one interface.** Manual DI simply passes the one you want. Containers need disambiguation, usually a qualifier annotation such as JSR-330's `@Named` or a "primary" marker on one implementation. If you forget, a runtime container fails at startup with an "ambiguous dependency" error.

**Captive dependencies.** A singleton that receives a prototype at construction keeps that one instance forever, so the "new each time" intent is silently lost. With a container, inject a provider type (JSR-330's `Provider<T>`) and call `get()` when you need a fresh one. In manual DI, inject a `Supplier<T>`.

**Circular dependencies.** With constructor injection, A needs B and B needs A cannot be built by hand at all, which is a useful signal that responsibilities are tangled. A container cannot resolve constructor cycles either; it detects the cycle while building the graph and fails at startup, as the tiny container below does. Some containers can wire setter or field cycles, which only hides the problem.

**Service Locator, the look-alike.** Calling `container.get(PaymentGateway.class)` inside a service looks like DI but is the opposite: the class pulls its dependency from a global, so its constructor lies about what it needs.

> **Interview tip:** In a 45-minute LLD round, always show manual wiring in `main`. It proves you understand the graph, it runs without setup, and you can add one sentence: "in production, a DI container could build this same graph from these constructors."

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

### What a container does: a tiny one in plain Java 8

A DI container is not magic. The core of one fits in about forty lines: a map from interfaces to implementation classes, a map of hand-written factories, a cache that makes every object a singleton, and a recursive `get` that reads the single public constructor by reflection and resolves each parameter type the same way. The domain classes are the same as above; only their constructors are now `public` so reflection can call them, and the repository counts its instances.

```java
import java.lang.reflect.Constructor;
import java.util.*;
import java.util.function.Supplier;

interface BookRepository {
    void markBorrowed(String isbn, String member);
    int borrowedCount();
}

class InMemoryBookRepository implements BookRepository {
    static int instancesCreated = 0;
    private final Map<String, String> borrowedBy = new HashMap<>();
    public InMemoryBookRepository() { instancesCreated++; }
    public void markBorrowed(String isbn, String member) { borrowedBy.put(isbn, member); }
    public int borrowedCount() { return borrowedBy.size(); }
}

interface FinePolicy { int fineFor(int daysLate); }

class LoanService {
    private final BookRepository books;
    private final FinePolicy fines;
    public LoanService(BookRepository books, FinePolicy fines) { this.books = books; this.fines = fines; }
    void lend(String isbn, String member) {
        books.markBorrowed(isbn, member);
        System.out.println(member + " borrowed " + isbn);
    }
    int returnLate(int days) { return fines.fineFor(days); }
}

class ReportService {
    private final BookRepository books;
    public ReportService(BookRepository books) { this.books = books; }
    void print() { System.out.println("books on loan: " + books.borrowedCount()); }
}

class AuditService { public AuditService(MemberService members) {} }   // a deliberate cycle
class MemberService { public MemberService(AuditService audit) {} }

// A tiny DI container: bindings, hand-written providers, a singleton cache and cycle detection.
final class Container {
    private final Map<Class<?>, Class<?>> bindings = new HashMap<>();      // interface -> implementation
    private final Map<Class<?>, Supplier<?>> providers = new HashMap<>();  // type -> factory you wrote
    private final Map<Class<?>, Object> singletons = new HashMap<>();      // one instance per type
    private final List<Class<?>> creating = new ArrayList<>();             // current construction path

    <T> Container bind(Class<T> type, Class<? extends T> impl) { bindings.put(type, impl); return this; }
    <T> Container provide(Class<T> type, Supplier<? extends T> factory) { providers.put(type, factory); return this; }

    <T> T get(Class<T> type) {
        Object existing = singletons.get(type);
        if (existing != null) return type.cast(existing);
        if (creating.contains(type)) throw new IllegalStateException("circular dependency: " + path(type));
        creating.add(type);
        try {
            Supplier<?> provider = providers.get(type);
            Object created = provider != null ? provider.get() : construct(type);
            singletons.put(type, created);
            return type.cast(created);
        } finally {
            creating.remove(creating.size() - 1);
        }
    }

    private Object construct(Class<?> type) {
        Class<?> impl = bindings.containsKey(type) ? bindings.get(type) : type;
        if (impl.isInterface()) throw new IllegalStateException("no binding for " + type.getSimpleName());
        Constructor<?>[] constructors = impl.getConstructors();
        if (constructors.length != 1)
            throw new IllegalStateException(impl.getSimpleName() + " needs exactly one public constructor");
        Class<?>[] parameterTypes = constructors[0].getParameterTypes();
        Object[] args = new Object[parameterTypes.length];
        for (int i = 0; i < args.length; i++) args[i] = get(parameterTypes[i]);   // resolve recursively
        try {
            return constructors[0].newInstance(args);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("cannot create " + impl.getSimpleName(), e);
        }
    }

    private String path(Class<?> repeated) {
        StringBuilder sb = new StringBuilder();
        for (Class<?> c : creating) sb.append(c.getSimpleName()).append(" -> ");
        return sb.append(repeated.getSimpleName()).toString();
    }
}

public class Main {
    public static void main(String[] args) {
        boolean weekendAmnesty = false;                                       // would come from config
        FinePolicy fines = weekendAmnesty ? days -> 0 : days -> days * 5;
        Container container = new Container()
                .bind(BookRepository.class, InMemoryBookRepository.class)     // "use this class"
                .provide(FinePolicy.class, () -> fines);                      // "use this object"

        LoanService loans = container.get(LoanService.class);                 // graph built by reflection
        ReportService reports = container.get(ReportService.class);
        loans.lend("978-0134685991", "kiran");
        loans.lend("978-0201633610", "dana");
        reports.print();
        System.out.println("fine for 3 days late: " + loans.returnLate(3));
        System.out.println("repositories created: " + InMemoryBookRepository.instancesCreated);

        try {
            new Container().get(LoanService.class);                           // forgot the bindings
        } catch (IllegalStateException e) {
            System.out.println("startup failed: " + e.getMessage());
        }
        try {
            new Container().get(AuditService.class);
        } catch (IllegalStateException e) {
            System.out.println("startup failed: " + e.getMessage());
        }
    }
}
```

```output
kiran borrowed 978-0134685991
dana borrowed 978-0201633610
books on loan: 2
fine for 3 days late: 15
repositories created: 1
startup failed: no binding for BookRepository
startup failed: circular dependency: AuditService -> MemberService -> AuditService
```

Three things are worth noticing. First, the two `bind`/`provide` lines are still a composition root, just a shorter one: someone must still decide that `BookRepository` means `InMemoryBookRepository` and which fine policy applies. Second, the container's singleton cache gives both services the same repository without anyone writing "share this", which is exactly why the report is correct and only one repository was created. Third, mistakes now appear when the graph is built at startup ("no binding", "circular dependency") instead of as compile errors: with manual wiring, forgetting an argument to `new LoanService(...)` does not compile at all.

Real framework containers do the same three steps and add more on top: discovering classes by scanning the classpath or reading binding modules, qualifiers for choosing between two implementations, extra scopes such as per-request, lifecycle callbacks, configuration properties, and generated proxies for transactions or security. Compile-time containers go one step further and generate the `new` calls during the build, which turns the startup errors above back into compile errors.

> **Watch out:** A singleton default cuts both ways. A container-managed object that keeps per-request data in a field (a `currentMember`, a running total) is shared by every thread handling requests, and the bug only shows under load.

Note that the domain classes look the same in every version: a constructor taking interfaces. Good DI-friendly design does not depend on who calls the constructor.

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

Trade-off: manual DI is explicit and debuggable but its boilerplate grows with the graph. Framework DI removes that boilerplate but adds startup cost, reflection or code generation, and "where did this object come from?" debugging.

## Real-world usage

- **JDK `java.util.ServiceLoader`:** `ServiceLoader.load(PaymentGateway.class)` finds implementations listed in `META-INF/services` files. It is discovery, not injection, so the clean way to use it is inside the composition root, which then passes the result into constructors.
- **JDBC `DriverManager`:** since JDBC 4.0, drivers on the classpath register themselves through `ServiceLoader`, so application code asks for a `Connection` by URL and never names the driver class, a small, built-in example of "something else picks the implementation".
- **Google Guice:** you subclass `AbstractModule`, declare `bind(...).to(...)` in `configure()`, and call `Guice.createInjector(module)`; `@Provides` methods and `Provider<T>` cover factories and lazy lookups.
- **Dagger 2:** an annotation processor reads `@Inject`, `@Module`/`@Provides`, and `@Component` and generates a class named `Dagger` plus the component name, containing ordinary constructor calls. Hilt, the Android Jetpack library, builds on Dagger.
- **Jakarta CDI** (Contexts and Dependency Injection) is the Jakarta EE standard container, with scopes such as `@ApplicationScoped` and `@RequestScoped`; Quarkus implements CDI with its ArC container and resolves much of the graph at build time.

## In an LLD interview

The question rarely says "compare DI styles". It shows up in where you put the wiring:

- **Parking lot:** `ParkingLotService` needs a `SpotAllocationStrategy`, a `FeeCalculator`, and a `TicketRepository`. The interviewer asks "how would you switch to a nearest-to-exit strategy?" The answer is one line in the composition root, not an edit to the service.
- **Splitwise:** `ExpenseService` and `BalanceService` must share the same `BalanceSheet` store, just like the two library services. A composition root that creates it once and passes it to both shows you thought about lifetimes.
- **Notification service:** channels (`EmailSender`, `SmsSender`) are singletons, while a `RetryContext` per message should be fresh; injecting a `Supplier<RetryContext>` shows you know prototype scope and the captive-dependency trap.

**What to say:** "My classes take their dependencies through constructors and depend on interfaces, so they do not care who builds them. For this interview I will wire them by hand in `main`, which is my composition root; it is the only place that knows concrete classes and decides what is shared. In a large production system I could let a DI container build the same graph, mainly for configuration and lifecycle features, and its usual singleton default matches what I wired here. The domain classes would not change."

**Red flags interviewers notice:**

- `new MySqlTicketRepository()` inside a service constructor, which hides a dependency and fixes its lifetime.
- Calling `container.get(...)` or a static `ServiceRegistry.get(...)` from domain code.
- Sketching field injection (annotated private fields set by a container), which makes the class impossible to construct in a plain test.

## Common mistakes

- **Scattering `new` for services across the codebase** instead of one composition root, which creates duplicate instances and hidden lifetimes, as in the "before" example. Fix: move every service construction to one assembler near `main`.
- **Letting domain classes depend on the container** (calling `container.get(...)` inside a service). That is Service Locator, not DI. Fix: declare the dependency as a constructor parameter.
- **Using field injection because the framework allows it**, which makes classes hard to build in plain unit tests (see [Constructor vs Setter Injection](#constructor-vs-setter-injection)). Fix: constructor injection with `final` fields.
- **Assuming every container-managed object is a new instance.** Most containers default to singleton scope, so mutable state in a component is shared across all requests and threads. Fix: keep components stateless, or use an explicit narrower scope.
- **Injecting a short-lived object into a long-lived one** and expecting a fresh copy each time (captive dependency). Fix: inject a `Provider<T>` or `Supplier<T>` and call it per use.
- **Picking a framework for a 10-class tool** and then fighting its configuration. Fix: start manual; adopt a container when you need its non-wiring features.
- **Unit tests that start the whole container** for logic that a plain constructor call could test in milliseconds. Fix: reserve container tests for wiring and integration.

## Interview questions

**Q: What is a composition root?**
It is the single place near the application entry point where the object graph is built: concrete classes are instantiated, configuration is read, and dependencies are passed into constructors. Everything else depends on abstractions. Keeping it in one place controls lifetimes and makes swapping implementations easy.

**Q: Why might you choose manual DI over a framework container?**
For small services, libraries, CLI tools, or serverless functions where startup time and simplicity matter. Manual DI has no reflection, wiring errors show up at compile time, and the wiring is plain Java anyone can read. The cost is boilerplate as the application grows.

**Q: How does a compile-time container differ from a runtime one?**
A compile-time container (Dagger is the best-known Java example) resolves the dependency graph with an annotation processor during the build and generates plain Java code full of `new` calls, so missing bindings are compile errors and there is no reflection at runtime. A runtime container builds the graph at startup by reflecting over constructors, like the tiny container in this article, so the same mistakes surface only when the application starts.

**Q: How does a reflection-based container decide what to pass to a constructor?**
It picks one constructor (typically the only public one, or the one marked with `@Inject`), reads its parameter types with `getParameterTypes()`, and resolves each type recursively: an explicit binding or factory if one is registered, otherwise the class itself if it is concrete. Created objects go into a cache for singleton scope, and a record of the types currently being created (the `creating` list in the tiny container) detects cycles.

**Q: What default scope do most DI containers use, and why does it matter?**
Singleton: one instance per container. It matters because any mutable field in a container-managed object is shared across all callers and threads, so such objects should be stateless or thread-safe. Prototype and web scopes must be requested explicitly.

**Q: Does using a DI framework change how you write domain classes?**
It should not, much. Domain classes should take dependencies through constructors and depend on interfaces, which works with manual wiring and any framework. Annotations like `@Inject` are metadata; the class should still be constructible with `new` in a test.

**Q: How do you express prototype scope without a framework?**
Inject a factory instead of an instance, usually a `Supplier<T>` or a small factory interface. The consumer calls `get()` each time it needs a fresh object, while the composition root still decides which class is created. This keeps the "new each time" decision out of the consumer.

**Q: Follow-up: what happens if a container-managed singleton gets a prototype-scoped object through its constructor?**
The prototype is created once, when the singleton is built, and that same instance is reused forever, so the prototype scope is effectively lost. This is called a captive dependency. Inject a `Provider<T>` or `Supplier<T>` instead and call it per use.

**Q: Follow-up: two services need each other through their constructors. What do you do?**
Neither manual wiring nor a container can build a constructor cycle; by hand it does not compile, and a container fails at startup. The cycle usually means one class holds responsibilities both need, so extract that shared part into a third class both depend on, or have one side publish an event instead of calling directly. Switching to setter injection to "make it work" hides the design problem.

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
| Runtime container | Reflection over constructors, singleton by default, errors at startup |
| Compile-time container | Generated `new` calls, errors at build time |
| Tiny container | Bindings map + factories + singleton cache + cycle check |
| Anti-pattern | `container.get()` inside services (Service Locator) |
| Domain classes | Same constructors either way |

## Quiz

```quiz
[
  {"q": "In the 'before' library example, why did the report show 0 books on loan?", "options": ["The repository threw an exception", "The loan service never saved anything", "Each service created its own separate repository instance", "Java maps are not thread-safe"], "answer": 2, "why": "Without a composition root, each class decided its own dependency lifetime and they did not share state."},
  {"q": "Which kind of DI container reports missing bindings at compile time?", "options": ["One that generates wiring code with an annotation processor", "One that reflects over constructors at startup", "One that scans the classpath at startup", "A Service Locator"], "answer": 0, "why": "Generating the wiring during the build means an unresolvable dependency fails compilation."},
  {"q": "What scope does the tiny container in this article, like most DI containers, use by default?", "options": ["Prototype", "Singleton", "Request", "Session"], "answer": 1, "why": "Its cache keeps one instance per type, so every consumer shares the same object unless told otherwise."},
  {"q": "A singleton service receives a prototype-scoped Formatter in its constructor. What happens on each call?", "options": ["A new Formatter is created per call", "The container throws at startup", "A new Formatter is created per thread", "The same Formatter instance is reused every time"], "answer": 3, "why": "The prototype is resolved once at construction, so it becomes captive inside the singleton."},
  {"q": "Without any framework, how should OrderService get a fresh Receipt per order while the composition root still chooses the class?", "options": ["Call new Receipt() inside OrderService", "Inject a Supplier<Receipt>", "Make Receipt a static singleton", "Look it up from a global registry"], "answer": 1, "why": "A Supplier keeps the creation decision in the composition root while letting the consumer get a new object each time."}
]
```
