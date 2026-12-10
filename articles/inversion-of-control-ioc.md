---
title: Inversion of Control (IoC)
importance: Medium
minutes: 17
summary: Understand how a framework taking over the control flow and calling your code makes applications simpler, and how DI, callbacks, and events fit in.
---

> **In one line:** Inversion of Control means your code no longer drives the overall flow; a framework or container does, and it calls your code at the right moments.

> **Analogy:** Booking a taxi by phone, you tell the dispatcher where you are and then wait; the dispatcher decides which driver, which route, and calls you when the car arrives. You did not drive, you registered a need and supplied the details. The analogy breaks down because a real dispatcher can be argued with; a framework only calls the hooks it was designed to call, so if it has no hook for your need, you cannot squeeze in.

A bank runs a nightly batch: accrue interest, generate statements, pull foreign-exchange rates. The first version is a `main` method that calls each job in turn, wrapped in hand-written `try/catch`, retry, and logging code. Every new job means copying that boilerplate, and each copy handles failures slightly differently. Some jobs retry, some do not, and one forgets to log. What the team really wants is to write only "what the job does" and let one well-tested runner decide when to call it, how many times to retry, and whom to tell. That shift is Inversion of Control.

## The idea

In ordinary code, **you call the library**: your `main` decides the order, calls `parse()`, calls `save()`, handles errors. With IoC, **the framework calls you**: you plug pieces in, and the framework's control flow invokes them. This is often summarized as the **Hollywood Principle**: "Don't call us, we'll call you."

What is inverted is *who owns the flow of control*: the loop, the ordering, the error handling, and the moment your code runs. Your code becomes a set of answers to questions the framework asks ("what does this job do?", "what should happen on this request?").

### Library vs framework

| Aspect | Library (you are in control) | Framework (control inverted) |
|---|---|---|
| Who owns `main` / the loop | Your code | The framework |
| How your code runs | You call library functions | The framework calls your callbacks, overrides, or registered components |
| Examples | `Math.max`, `String.format`, Jackson's `ObjectMapper` | Servlet containers, DI containers, JUnit, Android activities |
| Cross-cutting concerns (retry, logging, transactions) | You write them each time | The framework applies them uniformly |

The line is not always sharp. `List.sort(comparator)` is a library call that inverts control in miniature: you hand over a callback and the sort decides when to call it. That is why IoC is better treated as a *direction of calls* than as a property of a whole product.

### The forms of IoC

IoC is a broad principle with several concrete mechanisms:

- **Template methods and hooks:** a base class runs the flow and calls your overrides. See [Template Method](#template-method).
- **Callbacks and listeners:** you register a function and the framework calls it when something happens (an [Observer](#observer)-style mechanism).
- **Dependency injection:** a container controls *creating and wiring* your objects instead of your code calling `new`. See [Dependency Injection (DI)](#dependency-injection-di).
- **Lifecycle management:** the container calls `init` and `destroy` style hooks (JSR-250's `@PostConstruct` and `@PreDestroy` annotations, honoured by most Java containers; in plain Java, a `start()`/`stop()` interface like the one in the tiny container below).
- **Event loops and dispatchers:** UI toolkits and servers own the loop and dispatch events to your handlers.
- **Strategy plugged into a fixed algorithm:** `Comparator` into a sort, a `RejectedExecutionHandler` into a thread pool ([Strategy](#strategy)).

So the common term "IoC container" means a container that inverts control over object creation and lifecycle; DI is how it supplies dependencies. Martin Fowler coined the name "Dependency Injection" in 2004 precisely because "Inversion of Control" was too generic to tell you *which* control had been inverted.

> **Key insight:** Do not confuse three similar names. IoC is about *who drives the flow*. DI is one technique where *creation of dependencies* is moved out of a class. The [Dependency Inversion Principle (DIP)](#dependency-inversion-principle-dip) is about *which way source-code dependencies point* (both sides on an abstraction). You can have DI without DIP (injecting a concrete class) and IoC without DI (a JUnit test with no dependencies at all).

### Push vs pull

Within object creation there are two styles. **Dependency lookup** (pull) means the object asks a container: a JNDI lookup, `container.get(...)` called from inside a service, or a Service Locator. **Dependency injection** (push) means the container hands the object what it needs. Both invert control over *creation*, but only push keeps the class ignorant of the container, which is why pull is treated as an anti-pattern in application code.

### Edge cases experts ask about

- **Threads belong to the framework.** A servlet container calls one servlet instance from many request threads, and singleton objects in a DI container are shared the same way. Under IoC you do not choose your thread, so your callbacks must be thread-safe or stateless.
- **Exceptions travel upward into framework code.** The framework must define a failure policy (retry, skip, mark failed, return 500). If it silently swallows exceptions, inverted control turns into invisible failure.
- **Hook timing.** Calling user overrides from a base-class constructor runs subclass code before the subclass's fields are initialized. Frameworks avoid this with separate lifecycle callbacks such as `@PostConstruct`, which run after injection completes.

## How it works in code

### Before: application code owns the whole flow

```java
// Application code owns the whole flow: ordering, error handling, retries, reporting
class InterestJob {
    void run() { System.out.println("interest accrued on 3 accounts"); }
}

class StatementJob {
    private int attempts = 0;
    void run() {
        attempts++;
        if (attempts == 1) throw new IllegalStateException("PDF service busy");
        System.out.println("statements generated");
    }
}

public class Main {
    public static void main(String[] args) {
        InterestJob interest = new InterestJob();
        StatementJob statements = new StatementJob();

        System.out.println("batch start");
        try { interest.run(); } catch (RuntimeException e) { System.out.println("interest failed"); }
        try {
            statements.run();
        } catch (RuntimeException e) {
            System.out.println("statements failed: " + e.getMessage() + ", retrying");
            try { statements.run(); } catch (RuntimeException e2) { System.out.println("gave up"); }
        }
        System.out.println("batch end");
        // Every new job copies this try/retry/log boilerplate into main.
    }
}
```

```output
batch start
interest accrued on 3 accounts
statements failed: PDF service busy, retrying
statements generated
batch end
```

The retry and error handling are written inline for one job. Adding the FX-rates job means writing another `try/catch`, deciding again how many retries, and remembering to log.

### After: a tiny framework owns the flow, jobs plug in

```java
import java.util.ArrayList;
import java.util.List;

// ---- The "framework": owns the control flow ----
interface Job {
    String name();
    void run();
    default int maxAttempts() { return 1; }      // hook with a default
}

interface BatchListener {
    default void onJobDone(String job, int attempts) { }
    default void onJobFailed(String job, String reason) { }
}

final class BatchRunner {
    private final List<Job> jobs = new ArrayList<>();
    private final List<BatchListener> listeners = new ArrayList<>();

    BatchRunner register(Job j) { jobs.add(j); return this; }
    BatchRunner listen(BatchListener l) { listeners.add(l); return this; }

    void start() {                                // the framework calls your code
        System.out.println("batch start (" + jobs.size() + " jobs)");
        for (Job job : jobs) runWithRetry(job);
        System.out.println("batch end");
    }

    private void runWithRetry(Job job) {
        for (int attempt = 1; attempt <= job.maxAttempts(); attempt++) {
            try {
                job.run();
                final int n = attempt;
                listeners.forEach(l -> l.onJobDone(job.name(), n));
                return;
            } catch (RuntimeException e) {
                System.out.println("  " + job.name() + " attempt " + attempt + " failed: " + e.getMessage());
                if (attempt == job.maxAttempts()) listeners.forEach(l -> l.onJobFailed(job.name(), e.getMessage()));
            }
        }
    }
}

// ---- Application code: only the business steps ----
class InterestJob implements Job {
    public String name() { return "interest"; }
    public void run() { System.out.println("  interest accrued on 3 accounts"); }
}

class StatementJob implements Job {
    private int calls = 0;
    public String name() { return "statements"; }
    public int maxAttempts() { return 3; }
    public void run() {
        if (++calls == 1) throw new IllegalStateException("PDF service busy");
        System.out.println("  statements generated");
    }
}

class AuditLog implements BatchListener {
    public void onJobDone(String job, int attempts) { System.out.println("  [audit] " + job + " ok after " + attempts); }
    public void onJobFailed(String job, String reason) { System.out.println("  [audit] " + job + " FAILED: " + reason); }
}

public class Main {
    public static void main(String[] args) {
        Job brokenFeed = new Job() {
            public String name() { return "fx-rates"; }
            public void run() { throw new IllegalStateException("feed down"); }
        };
        new BatchRunner()
            .register(new InterestJob())
            .register(new StatementJob())
            .register(brokenFeed)
            .listen(new AuditLog())
            .start();
    }
}
```

```output
batch start (3 jobs)
  interest accrued on 3 accounts
  [audit] interest ok after 1
  statements attempt 1 failed: PDF service busy
  statements generated
  [audit] statements ok after 2
  fx-rates attempt 1 failed: feed down
  [audit] fx-rates FAILED: feed down
batch end
```

`BatchRunner` is a miniature framework. It decides the order, counts attempts, catches exceptions, and notifies listeners. Job classes contain only business steps and, optionally, override the `maxAttempts()` hook. `AuditLog` is a listener the framework calls; it never calls the runner. The broken FX feed fails gracefully with an audit line, without any `try/catch` in the job.

Notice the direction of calls: `BatchRunner.start()` calls `job.run()` and `listener.onJobDone()`. Application code only *registers*. That is the inversion.

> **Interview tip:** When you draw an engine like this, point at the arrows: every call after registration goes from framework to application. If any arrow goes the other way (a job calling `runner.retry()`), control is no longer inverted.

> **Watch out:** `maxAttempts()` is a hook with a default. If the default were 3, every job would be retried, including non-idempotent ones like "send statement email". Safe defaults matter more in frameworks, because nobody reads them.

### IoC over creation and lifecycle: a tiny container

The batch runner inverts control over *when code runs*. A DI container inverts control over *when objects are created, started and stopped*. The core of one is a registry of factories in plain Java 8: each type is registered with a function that builds it, the container creates each object once (singleton scope), calls `start()` on anything that implements a `Lifecycle` interface, and at shutdown calls `stop()` in reverse order.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;
import java.util.function.Function;

// ---- The "container": a registry of factories that owns creation and lifecycle ----
interface Lifecycle { void start(); void stop(); }

final class Container {
    private final Map<Class<?>, Function<Container, ?>> factories = new HashMap<>();
    private final Map<Class<?>, Object> singletons = new HashMap<>();
    private final Deque<Lifecycle> started = new ArrayDeque<>();

    <T> Container register(Class<T> type, Function<Container, T> factory) {
        factories.put(type, factory);
        return this;
    }

    <T> T get(Class<T> type) {
        Object existing = singletons.get(type);
        if (existing != null) return type.cast(existing);
        Function<Container, ?> factory = factories.get(type);
        if (factory == null) throw new IllegalStateException("nothing registered for " + type.getSimpleName());
        T created = type.cast(factory.apply(this));      // dependencies are created first, inside apply
        singletons.put(type, created);
        if (created instanceof Lifecycle) {               // the container, not the app, calls start()
            Lifecycle component = (Lifecycle) created;
            component.start();
            started.push(component);
        }
        return created;
    }

    void shutdown() {                                     // stop in reverse order of start
        while (!started.isEmpty()) started.pop().stop();
    }
}

// ---- Application code: plain classes with constructors and lifecycle hooks ----
class RateFeed implements Lifecycle {
    public void start() { System.out.println("  RateFeed connected"); }
    public void stop() { System.out.println("  RateFeed disconnected"); }
    BigDecimal usdToInr() { return new BigDecimal("83.00"); }
}

class StatementPrinter implements Lifecycle {
    private final RateFeed rates;
    StatementPrinter(RateFeed rates) { this.rates = rates; }
    public void start() { System.out.println("  StatementPrinter ready"); }
    public void stop() { System.out.println("  StatementPrinter flushed"); }
    String print(String account, BigDecimal usd) {
        return account + ": Rs " + usd.multiply(rates.usdToInr()).setScale(0, RoundingMode.HALF_UP);
    }
}

class NightlyBatch {
    private final StatementPrinter printer;
    NightlyBatch(StatementPrinter printer) { this.printer = printer; }
    void run() { System.out.println("  " + printer.print("ACC-7", new BigDecimal("120.00"))); }
}

public class Main {
    public static void main(String[] args) {
        Container container = new Container()            // composition root: registrations only
                .register(RateFeed.class, c -> new RateFeed())
                .register(StatementPrinter.class, c -> new StatementPrinter(c.get(RateFeed.class)))
                .register(NightlyBatch.class, c -> new NightlyBatch(c.get(StatementPrinter.class)));

        System.out.println("container starting");
        NightlyBatch batch = container.get(NightlyBatch.class);
        System.out.println("application code runs");
        batch.run();
        System.out.println("container stopping");
        container.shutdown();
    }
}
```

```output
container starting
  RateFeed connected
  StatementPrinter ready
application code runs
  ACC-7: Rs 9960
container stopping
  StatementPrinter flushed
  RateFeed disconnected
```

Application code never calls `new`, `start()` or `stop()` on these components. It registers factories and asks for the top-level object; the container decides the creation order (dependencies first), starts each component as soon as it is wired, and stops them in reverse so `StatementPrinter` flushes before the `RateFeed` it uses disconnects. Framework containers do the same with annotations (`@PostConstruct`, `@PreDestroy`) or interfaces instead of explicit registrations, and add classpath scanning, scopes and proxies. The registrations in `main` are still a composition root; see [Manual DI vs Framework DI](#manual-di-vs-framework-di) for a reflection-based variant.

## Diagram

```mermaid
sequenceDiagram
    participant App as Application main
    participant F as BatchRunner framework
    participant J as StatementJob
    participant L as AuditLog
    App->>F: register(job), listen(audit)
    App->>F: start()
    F->>J: run()
    J-->>F: throws PDF service busy
    F->>J: run() retry
    J-->>F: ok
    F->>L: onJobDone(statements, 2)
```

After registration the application steps back, and every later call goes from the framework into application code.

## When to use it and when not to

| Invert control when | Keep control in your code when |
|---|---|
| Many components need the same flow, retries, logging, or transactions | The flow is unique and short; a framework would just hide it |
| You want plug-in points for teams to add behaviour | Debuggability and explicitness matter more than reuse |
| A mature framework already solves the plumbing (web, tests, DI) | The framework's lifecycle fights your needs (unusual threading, startup time) |
| You are building a platform others extend | You are writing a library meant to be called, not to call |

Trade-off: IoC removes duplicated plumbing and makes behaviour uniform, but the flow is harder to follow by reading your own code. Stack traces start in framework code, and "why was this not called?" becomes a configuration question. A useful test: if three or more components would copy the same control-flow boilerplate, inverting it pays off; if only one would, a plain method call is clearer.

## Real-world usage

- **Servlet containers** (Tomcat, Jetty) own the request loop and call `init()`, `service()`, and `destroy()` on your `HttpServlet` subclass; `HttpServlet.service()` in turn dispatches to your `doGet()` or `doPost()`, a template method.
- **JDK `Runtime.addShutdownHook(Thread)`**: you register a thread and the JVM decides when to run it, during an orderly shutdown. A hand-written container can register its own `shutdown()` this way so components are stopped even when the process is asked to exit.
- **JUnit 5 (Jupiter)** discovers methods annotated with `@Test`, creates a fresh test-class instance per test method by default, and calls `@BeforeEach`, the test, and `@AfterEach`. You never write the loop.
- **Swing and JavaFX** own the event dispatch thread and call your `ActionListener` or event handler.
- **`java.util.concurrent.ExecutorService`** owns the worker threads and calls your `Runnable` or `Callable`; `ScheduledExecutorService` also decides *when*.

## In an LLD interview

IoC appears whenever you design the engine and let others supply behaviour:

- **Elevator system:** an `ElevatorController` owns the loop that processes requests and moves cars, and calls a pluggable `SchedulingStrategy` and `ElevatorListener` callbacks (door opened, floor reached). The displays never poll; they are called.
- **Notification service:** a `NotificationDispatcher` owns retries, rate limits, and fallbacks, and calls registered `Channel` implementations. Adding WhatsApp means registering a channel, not editing the retry loop.
- **Logger:** a `Logger` decides filtering and formatting order and calls the `Appender`s you configured, exactly like the `BatchRunner` calling jobs and listeners.

**What to say:** "I'll keep the control flow in one engine class and make everything that varies a callback it invokes. The engine owns ordering, retries, and error handling, so every plug-in gets the same policy for free. Plug-ins only register; they never call back into the engine's loop. This is Inversion of Control, and dependency injection in `main` is how the engine gets its plug-ins."

**Red flags interviewers notice:**

- Saying "IoC and DI are the same thing" without being able to name another form of IoC.
- A "framework" class that exposes its internal loop, so plug-ins call `runner.next()` themselves and control is no longer inverted.
- Listener code that throws and kills the whole engine because no failure policy was defined.

## Common mistakes

- **Equating IoC with DI.** DI is one form of IoC; callbacks, template methods, and event loops are others. Fix: describe IoC as "who owns the flow" and DI as "who creates dependencies".
- **Fighting the framework**, for example starting your own threads or loops inside a container that expects to own them. Fix: use the framework's executor, scheduler, or async support.
- **Putting business logic into framework callbacks** (servlet `service()`, Android `onCreate()`) instead of delegating to plain classes. Fix: keep callbacks thin and test the delegated service with `new` and fakes.
- **Building your own mini-framework too early.** If two jobs share a retry, a helper method is enough. Fix: extract the engine only when the plug-in contract is stable and reused.
- **Hooks with surprising timing**, such as calling user code from a constructor before the object is fully initialized. Fix: run hooks from a separate `start()` or lifecycle method.
- **Swallowing exceptions in the framework** without reporting them. Fix: define and document a failure policy, and notify listeners on failure as `BatchRunner` does.
- **Stateful callbacks in a multithreaded host**, such as a servlet field that stores the current user. Fix: keep per-call data in locals or request-scoped objects.

## Interview questions

**Q: What is Inversion of Control?**
It is a design principle where a framework or container controls the program flow and calls application code at defined points, instead of application code calling everything itself. The application supplies pieces such as callbacks, subclasses, or registered components. It is often summarized as the Hollywood Principle.

**Q: What is the difference between a library and a framework?**
You call a library; a framework calls you. A library gives functions you invoke when you choose, while a framework owns the main flow and invokes your code through hooks. IoC is the defining feature of a framework.

**Q: How are IoC and DI related?**
DI is a specific kind of IoC in which control over creating and supplying dependencies moves from the class to an external injector. Other forms of IoC include template methods, callbacks, and event loops. The term "IoC container" mainly means a container that controls object creation and lifecycle, like the tiny one above.

**Q: How is IoC different from the Dependency Inversion Principle?**
IoC is about control flow: who calls whom and when. DIP is about source-code dependencies: high-level and low-level modules should both depend on abstractions. They often appear together, because a framework calling your code through an interface also satisfies DIP, but each can exist without the other.

**Q: Can you give examples of IoC in Java?**
Servlet containers calling `init` and `service`, JUnit calling `@Test` methods, a DI container creating objects and calling their lifecycle hooks, `List.sort` calling your `Comparator`, and an `ExecutorService` calling your `Runnable`. In each case, you never write the loop or the lifecycle code.

**Q: What are the downsides of IoC?**
Control flow is less visible, so debugging and onboarding take longer. You depend on the framework's lifecycle and conventions, and misconfiguration can mean your code is silently not called. Startup time and memory can also grow with heavy containers.

**Q: How would you keep business logic testable inside an IoC framework?**
Keep framework-facing classes thin: a controller or job class that receives input and delegates to plain domain services. Those services have constructor-injected dependencies and can be tested with `new` and fakes, without starting the container.

**Q: Follow-up: in your `BatchRunner`, what happens if a listener itself throws?**
An exception from `onJobDone` is thrown inside the same `try` as `job.run()`, so the runner counts it as a failed attempt and may run a job that already succeeded a second time; an exception from `onJobFailed` escapes and aborts the remaining jobs. Both let an observer change the outcome it was only meant to watch. The fix is to notify listeners outside the job's `try` and wrap each listener call in its own catch-and-log.

**Q: Follow-up: is service lookup through `container.get()` from inside a service a form of IoC?**
Partially. Creation is still controlled by the container, so control over instantiation is inverted, but the class pulls its dependency and therefore depends on the container. That is dependency lookup, the Service Locator style; constructor injection is preferred because it keeps the class container-agnostic and its needs visible.

## Practice

You are building the request layer of a hotel-booking system. Write a tiny `MiniServer` that owns the dispatch loop: applications register `Handler`s by path and `Middleware` that may short-circuit a request. The server must return 404 for unknown paths, convert any handler exception into a 500 response, and let an auth middleware block guests from booking. Application classes must contain only business logic and never call the loop.

**Hint:** Give `Middleware` a method that returns `Optional<Response>`; an empty result means "carry on".

<details>
<summary>Show solution</summary>

`MiniServer.serve()` stands in for a socket accept loop and is the only place that decides order, routing, and error handling. Handlers and middleware are called by it and never call it, so the same 404 and 500 policy applies to every route, including the lambda that throws.

```java
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

final class Request {
    private final String path, user;
    Request(String path, String user) { this.path = path; this.user = user; }
    String path() { return path; }
    String user() { return user; }
}

final class Response {
    private final int status; private final String body;
    Response(int status, String body) { this.status = status; this.body = body; }
    int status() { return status; }
    String body() { return body; }
}

// ---- Framework: owns the dispatch loop ----
interface Handler { Response handle(Request req); }

interface Middleware {                     // may short-circuit by returning a response
    Optional<Response> before(Request req);
}

final class MiniServer {
    private final Map<String, Handler> routes = new LinkedHashMap<>();
    private final List<Middleware> middleware = new ArrayList<>();

    MiniServer route(String path, Handler h) { routes.put(path, h); return this; }
    MiniServer use(Middleware m) { middleware.add(m); return this; }

    void serve(List<Request> incoming) {   // stands in for a socket accept loop
        for (Request req : incoming) {
            Response res = dispatch(req);
            System.out.println(req.path() + " as " + req.user() + " -> " + res.status() + " " + res.body());
        }
    }

    private Response dispatch(Request req) {
        for (Middleware m : middleware) {
            Optional<Response> stop = m.before(req);
            if (stop.isPresent()) return stop.get();
        }
        Handler h = routes.get(req.path());
        if (h == null) return new Response(404, "no route");
        try {
            return h.handle(req);
        } catch (RuntimeException e) {     // one policy for every handler
            return new Response(500, e.getMessage());
        }
    }
}

// ---- Application code: only business logic ----
class RoomSearchHandler implements Handler {
    public Response handle(Request req) { return new Response(200, "3 rooms free"); }
}

class BookingHandler implements Handler {
    private int nextId = 101;
    public Response handle(Request req) { return new Response(201, "booking #" + nextId++); }
}

class AuthMiddleware implements Middleware {
    public Optional<Response> before(Request req) {
        return req.user().equals("guest") && req.path().equals("/book")
                ? Optional.of(new Response(401, "login required"))
                : Optional.empty();
    }
}

public class Main {
    public static void main(String[] args) {
        MiniServer server = new MiniServer()
                .use(new AuthMiddleware())
                .route("/rooms", new RoomSearchHandler())
                .route("/book", new BookingHandler())
                .route("/invoice", req -> { throw new IllegalStateException("billing down"); });

        server.serve(Arrays.asList(
                new Request("/rooms", "guest"),
                new Request("/book", "guest"),
                new Request("/book", "priya"),
                new Request("/book", "omar"),
                new Request("/invoice", "priya"),
                new Request("/spa", "omar")));
    }
}
```

```output
/rooms as guest -> 200 3 rooms free
/book as guest -> 401 login required
/book as priya -> 201 booking #101
/book as omar -> 201 booking #102
/invoice as priya -> 500 billing down
/spa as omar -> 404 no route
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | The framework owns the flow and calls your code |
| Slogan | Hollywood Principle: "Don't call us, we'll call you" |
| Mechanisms | Template method, callbacks, events, DI, lifecycle hooks |
| Library vs framework | You call it vs it calls you |
| DI | One form of IoC (object creation) |
| IoC vs DIP | Flow of control vs direction of source dependencies |
| Framework duty | Owns threads, ordering, and the failure policy |
| Risk | Hidden flow, harder debugging |

## Quiz

```quiz
[
  {"q": "Which statement captures the Hollywood Principle?", "options": ["Always call the framework first", "Don't call us, we'll call you", "Every class must be public", "Write the main loop yourself"], "answer": 1, "why": "Under IoC the framework calls application code at the right time."},
  {"q": "Which is NOT a mechanism for Inversion of Control?", "options": ["Template method hooks", "Registered callbacks", "Dependency injection by a container", "Calling a static utility method like Math.max"], "answer": 3, "why": "Calling a library function keeps control in your code; nothing is inverted."},
  {"q": "What does JUnit do that makes it an example of IoC?", "options": ["It discovers and calls your test and lifecycle methods", "It requires you to write a main method", "It compiles your code", "It replaces the JVM"], "answer": 0, "why": "JUnit owns the test loop and invokes your annotated methods."},
  {"q": "A servlet stores the logged-in user in an instance field. What goes wrong?", "options": ["Nothing, each request gets a new servlet", "The container calls the same servlet instance from many threads, so users overwrite each other", "The field is reset by @PostConstruct", "The servlet cannot compile"], "answer": 1, "why": "Under IoC the container owns threading, and by default one servlet instance serves concurrent requests."},
  {"q": "Which pair is correctly matched?", "options": ["IoC: direction of source dependencies; DIP: who owns the loop", "DI: always requires a framework", "IoC: who drives the control flow; DIP: both layers depend on abstractions", "DIP: a container calls your lifecycle methods"], "answer": 2, "why": "IoC concerns control flow, while DIP concerns where source-code dependencies point."}
]
```
