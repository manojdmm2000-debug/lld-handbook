---
title: Controllers, Handlers and Services
importance: High
minutes: 18
summary: What controllers, use-case handlers and services each own, how they call each other, and how to keep each thin, shown with a food-delivery order flow.
---

> **In one line:** A controller translates a transport request into a call, a handler runs exactly one use case from start to finish, and a service holds reusable business logic that several handlers share.

> **Analogy:** In a hospital, the receptionist (controller) checks your form is filled in and routes you, the attending doctor for your case (handler) runs your visit from start to finish, and the lab (service) runs blood tests for any doctor who asks. The receptionist never diagnoses, and the lab never decides your treatment. The analogy breaks a little because real receptionists also handle billing; in code, any extra job given to the controller is exactly the leak you want to avoid.

In a food delivery backend, the "place order" endpoint started as a single 200-line controller method. It parses the JSON body, looks up menu prices, applies the minimum order rule, adds the delivery fee, saves the order and builds the response. Now the same order flow must run from a WhatsApp bot and from a "reorder last meal" button that goes through a message queue. None of them can reuse the logic, because it is welded to HTTP. Splitting the code into controller, handler and service roles turns that one blob into pieces with clear jobs, and makes "place order" callable from anywhere.

## The idea

These three words are used loosely across codebases and frameworks, so it helps to define them by responsibility rather than by naming convention.

| Role | Owns | Typical inputs and outputs | Should not contain |
|---|---|---|---|
| **Controller** | Transport concerns: routing, parsing, format validation, mapping results and errors to responses | HTTP request in, status code and body out | Business rules, database access |
| **Handler** (use-case or command handler) | One use case: load what it needs, apply rules, save, return a result | A command object (`PlaceOrder`) in, a result (`OrderPlaced`) or domain error out | HTTP types, formatting for screens |
| **Service** | Reusable business logic used by several use cases | Domain values in, domain values out | Knowledge of which use case or transport called it |

### Where each name comes from

- **Controller** comes from [MVC](#mvc-pattern). In plain Java it is a class whose methods a front controller (a dispatcher with a route table) calls for routes such as `POST /orders`; in ASP.NET Core it is a `Controller` class.
- **Handler** is overloaded. In Go and many Node frameworks, an HTTP "handler" is what Java calls a controller method. In CQRS-style code (Command Query Responsibility Segregation, separating writes from reads), a **command handler** handles one command such as `PlaceOrder`, and is often dispatched through a mediator; the MediatR library in .NET popularised this. Here "handler" means the use-case kind.
- **Service** is the broadest. The name implies no mechanism at all; a service is simply a class with business methods and constructor-supplied dependencies. Domain-Driven Design distinguishes **application services** (which orchestrate a use case, close to our handler) from **domain services** (stateless domain logic that does not belong to one entity, such as pricing).

> **Interview tip:** Because "handler" and "service" mean different things in different codebases, define your terms in the first minute: "By controller I mean the HTTP adapter, by handler one class per use case, by service shared domain logic." Interviewers reward this because it prevents ten minutes of talking past each other.

### Why one class per use case

Many codebases have only controllers and services, and the service methods are the use cases. That is fine at small scale. Handlers become useful when a service class grows to thirty methods for thirty use cases, each with different dependencies: `OrderService` needs the payment gateway for checkout, the email sender for cancellation, and the rating store for reviews, so every test has to construct all of them. Splitting into one class per use case keeps every class small and each dependency list honest. This is [Single Responsibility](#single-responsibility-principle-srp) applied to use cases. It also gives you a natural place for transaction boundaries: one use case, one transaction.

### The call direction

```text
Controller  ->  Handler  ->  Service(s)
                   |
                   +------->  Repository / store
```

The controller never talks to storage, and services never know about HTTP. A message-queue consumer or CLI can call the same handler the controller does. This is the same dependency rule as [Layered Architecture](#layered-architecture): outer, transport-specific code depends on inner, transport-free code, never the reverse.

### Commands and results as the contract

The handler's input is a **command**: a small immutable object named after the intent (`PlaceOrder`, `CancelBooking`) and containing only plain values. Its output is a **result** or a domain exception. Because neither side mentions HTTP, the handler is equally happy being called by a controller, a Kafka listener, a scheduled job or a test. The controller's job is to translate in both directions: request body to command, result or exception to status code.

> **Key insight:** The test for a good split is not "do I have three folders?" but "can I call the use case with one line from a unit test, with no fake request?". If yes, the controller is thin. If no, logic has leaked into it.

### Errors cross the boundary in two kinds

Shape errors (missing field, a quantity that is not a number) are the controller's problem and map to 400. Business rejections (below minimum order, unknown menu item) come from the handler or service as domain exceptions and usually map to 409 or 422. Keeping the two kinds separate means a business rule is never accidentally implemented as a parsing check, and vice versa.

## How it works in code

All three roles plus a tiny in-memory store:

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> menu = new HashMap<>();
        menu.put("paneer-tikka", 240);
        menu.put("dal-makhani", 180);
        menu.put("naan", 40);
        PricingService pricing = new PricingService(menu);
        OrderStore store = new OrderStore();
        PlaceOrderHandler placeOrder = new PlaceOrderHandler(pricing, store);
        OrderController controller = new OrderController(placeOrder);

        System.out.println(controller.post(body("customer", "c-9", "items", "paneer-tikka:1,naan:3")));
        System.out.println(controller.post(body("customer", "c-9", "items", "dal-makhani:1")));
        System.out.println(controller.post(body("customer", "c-9", "items", "naan:2")));
        System.out.println(controller.post(body("customer", "c-9", "items", "biryani:1")));
        System.out.println(controller.post(body("customer", "c-9", "items", "naan:two")));
        System.out.println(controller.post(body("items", "naan:1")));
    }

    // Builds a request body map from key, value pairs (stands in for parsed JSON).
    static Map<String, String> body(String... kv) {
        Map<String, String> m = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return m;
    }
}

// Controller: speaks the transport's language. Parse, call one handler, map the result.
class OrderController {
    private final PlaceOrderHandler placeOrder;
    OrderController(PlaceOrderHandler placeOrder) { this.placeOrder = placeOrder; }

    String post(Map<String, String> body) {
        String customer = body.get("customer");
        if (customer == null) return "400 customer is required";
        Map<String, Integer> items = new LinkedHashMap<>();
        try {
            for (String part : body.getOrDefault("items", "").split(",")) {
                String[] kv = part.split(":");
                items.put(kv[0], Integer.parseInt(kv[1]));
            }
        } catch (RuntimeException e) {
            return "400 items must look like name:qty";
        }
        try {
            OrderPlaced result = placeOrder.handle(new PlaceOrder(customer, items));
            return "201 order " + result.orderId() + " total Rs " + result.total();
        } catch (OrderRejected e) {
            return "422 " + e.getMessage();
        }
    }
}

// Command and result: small immutable objects with plain values, no HTTP types.
final class PlaceOrder {
    private final String customerId;
    private final Map<String, Integer> items;
    PlaceOrder(String customerId, Map<String, Integer> items) {
        this.customerId = customerId;
        this.items = Collections.unmodifiableMap(new LinkedHashMap<>(items));
    }
    String customerId() { return customerId; }
    Map<String, Integer> items() { return items; }
}
final class OrderPlaced {
    private final String orderId;
    private final int total;
    OrderPlaced(String orderId, int total) { this.orderId = orderId; this.total = total; }
    String orderId() { return orderId; }
    int total() { return total; }
}
class OrderRejected extends RuntimeException { OrderRejected(String m) { super(m); } }

// Handler: exactly one use case, start to finish. Orchestrates services and storage.
class PlaceOrderHandler {
    private static final int MINIMUM_ORDER = 150;
    private final PricingService pricing;
    private final OrderStore store;
    PlaceOrderHandler(PricingService pricing, OrderStore store) { this.pricing = pricing; this.store = store; }

    OrderPlaced handle(PlaceOrder cmd) {
        int subtotal = pricing.subtotal(cmd.items());
        if (subtotal < MINIMUM_ORDER) throw new OrderRejected("minimum order is Rs " + MINIMUM_ORDER);
        int total = subtotal + pricing.deliveryFee(subtotal);
        String id = store.save(cmd.customerId(), total);
        return new OrderPlaced(id, total);
    }
}

// Service: reusable business logic that several handlers can share.
class PricingService {
    private final Map<String, Integer> menu;
    PricingService(Map<String, Integer> menu) { this.menu = menu; }

    int subtotal(Map<String, Integer> items) {
        int sum = 0;
        for (Map.Entry<String, Integer> line : items.entrySet()) {
            Integer price = menu.get(line.getKey());
            if (price == null) throw new OrderRejected("unknown item " + line.getKey());
            sum += price * line.getValue();
        }
        return sum;
    }
    int deliveryFee(int subtotal) { return subtotal >= 300 ? 0 : 30; }
}

class OrderStore {
    private final Map<String, String> rows = new LinkedHashMap<>();
    private int sequence = 100;
    String save(String customerId, int total) {
        String id = "ORD-" + (++sequence);
        rows.put(id, customerId + ":" + total);
        return id;
    }
}
```

```output
201 order ORD-101 total Rs 360
201 order ORD-102 total Rs 210
422 minimum order is Rs 150
422 unknown item biryani
400 items must look like name:qty
400 customer is required
```

What each piece does with the six requests:

- **Controller**: a missing `customer` or a quantity like `two` is a request-shape problem, so the controller answers `400` itself without bothering the handler. For the others it builds a `PlaceOrder` command, which is plain Java with no HTTP in it, and maps `OrderRejected` to `422`.
- **Handler**: `PlaceOrderHandler.handle` is the whole "place order" use case on one screen: price, check minimum, add delivery, save, return. Reading it tells you the business flow without hunting through files.
- **Service**: `PricingService` knows menu prices and delivery fee rules. A future `RepeatLastOrderHandler` or `QuoteCartHandler` reuses it instead of duplicating price logic. Dal makhani alone (180) passes the minimum but pays the 30 delivery fee, while the 360 order ships free.

> **Watch out:** "Unknown item biryani" is thrown by the service, not checked by the controller. It would be tempting to validate menu items in the controller "because it is input", but whether an item exists is business data that changes daily. Only the shape check belongs at the edge.

### The fat controller this replaces

Here written against the JDK's built-in `com.sun.net.httpserver` API, but the shape is the same in any web stack:

```java
class OrderHttpHandler implements HttpHandler {
    public void handle(HttpExchange exchange) throws IOException {
        // 1. read and parse the JSON body  2. look up prices with JDBC  3. check minimum order
        // 4. compute delivery fee  5. insert row  6. write status code and response bytes
        // Every step is here, and none of it is reusable from the queue consumer.
    }
}
```

### A hand-written front controller

Web frameworks hide one more piece: the **front controller** (dispatcher) that maps each route to a controller method and turns domain exceptions into status codes in one place. In plain Java 8 it is a map from `"METHOD /path"` to a function, plus a map from exception type to status:

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        // Composition root: build service, handler and controller by hand, then register routes.
        PlaceOrderHandler placeOrder = new PlaceOrderHandler(new PricingService());
        OrderController orders = new OrderController(placeOrder);

        Dispatcher dispatcher = new Dispatcher();
        dispatcher.route("POST", "/orders", orders::place);
        dispatcher.route("GET", "/health", req -> new Result(200, "ok"));
        dispatcher.onError(OrderRejected.class, 422);          // central error mapping

        System.out.println(dispatcher.dispatch(new Request("POST", "/orders", "naan:5")));
        System.out.println(dispatcher.dispatch(new Request("POST", "/orders", "naan:1")));
        System.out.println(dispatcher.dispatch(new Request("POST", "/orders", "naan:five")));
        System.out.println(dispatcher.dispatch(new Request("GET", "/health", "")));
        System.out.println(dispatcher.dispatch(new Request("DELETE", "/orders", "")));
    }
}

final class Request {
    final String method, path, body;
    Request(String method, String path, String body) { this.method = method; this.path = path; this.body = body; }
}
final class Result {
    final int status; final String body;
    Result(int status, String body) { this.status = status; this.body = body; }
    @Override public String toString() { return status + " " + body; }
}
interface Route { Result handle(Request req); }

// Front controller: route table plus one place that maps exceptions to statuses.
class Dispatcher {
    private final Map<String, Route> routes = new HashMap<>();
    private final Map<Class<? extends RuntimeException>, Integer> errorStatus = new HashMap<>();

    void route(String method, String path, Route r) { routes.put(method + " " + path, r); }
    void onError(Class<? extends RuntimeException> type, int status) { errorStatus.put(type, status); }

    Result dispatch(Request req) {
        Route r = routes.get(req.method + " " + req.path);
        if (r == null) return new Result(404, "no route " + req.method + " " + req.path);
        try {
            return r.handle(req);
        } catch (RuntimeException e) {
            Integer status = errorStatus.get(e.getClass());
            return status == null ? new Result(500, "internal error") : new Result(status, e.getMessage());
        }
    }
}

// Controller: parse the shape, build a command, call one handler. No try/catch for domain errors.
class OrderController {
    private final PlaceOrderHandler placeOrder;
    OrderController(PlaceOrderHandler placeOrder) { this.placeOrder = placeOrder; }

    Result place(Request req) {
        String[] kv = req.body.split(":");
        int qty;
        try { qty = Integer.parseInt(kv[1]); }
        catch (RuntimeException e) { return new Result(400, "body must look like item:qty"); }
        OrderPlaced r = placeOrder.handle(kv[0], qty);
        return new Result(201, "order " + r.orderId + " total Rs " + r.total);
    }
}

final class OrderPlaced {
    final String orderId; final int total;
    OrderPlaced(String orderId, int total) { this.orderId = orderId; this.total = total; }
}
class OrderRejected extends RuntimeException { OrderRejected(String m) { super(m); } }

class PlaceOrderHandler {
    private final PricingService pricing;
    private int sequence = 0;
    PlaceOrderHandler(PricingService pricing) { this.pricing = pricing; }
    OrderPlaced handle(String item, int qty) {
        int subtotal = pricing.price(item) * qty;
        if (subtotal < 150) throw new OrderRejected("minimum order is Rs 150");
        return new OrderPlaced("ORD-" + (++sequence), subtotal + pricing.deliveryFee(subtotal));
    }
}

class PricingService {
    int price(String item) {
        if (!item.equals("naan")) throw new OrderRejected("unknown item " + item);
        return 40;
    }
    int deliveryFee(int subtotal) { return subtotal >= 300 ? 0 : 30; }
}
```

```output
201 order ORD-1 total Rs 230
422 minimum order is Rs 150
400 body must look like item:qty
200 ok
404 no route DELETE /orders
```

The controller no longer catches `OrderRejected`; the dispatcher maps it to 422 for every route, so a new controller cannot forget. In a real server, the JDK's `HttpServer.createContext("/", exchange -> ...)` would read the method, path and body from the `HttpExchange`, call `dispatcher.dispatch`, and write the `Result` back. That glue is the only code that knows about HTTP bytes.

## Diagram

```mermaid
sequenceDiagram
    participant C as OrderController
    participant H as PlaceOrderHandler
    participant P as PricingService
    participant S as OrderStore
    C->>C: parse body, check customer and items shape
    C->>H: handle(PlaceOrder)
    H->>P: subtotal(items)
    P-->>H: 360
    H->>P: deliveryFee(360)
    P-->>H: 0
    H->>S: save(customer, 360)
    S-->>H: ORD-101
    H-->>C: OrderPlaced
    C-->>C: 201 response
```

The controller only parses and maps, the handler sequences the use case, and the service answers pricing questions it could answer for any caller.

## When to use it and when not to

| Situation | Recommendation |
|---|---|
| Small app, a handful of use cases | Controller plus service is enough; service methods are the use cases |
| A service with many unrelated methods and a long constructor | Split into one handler per use case |
| Same use case triggered by HTTP, queue and CLI | Put it in a handler; give each transport its own thin adapter |
| Logic shared by several use cases (pricing, eligibility) | Extract into a service |
| Pure CRUD with no rules | A controller calling a repository is acceptable; do not invent layers for nothing |

Trade-offs: more classes and more objects to wire, and newcomers must learn where things go. Handler-per-use-case can scatter related logic if services are not extracted for shared rules, and teams sometimes end up with near-duplicate handlers. Too many tiny services (`OrderValidatorService`, `OrderTotalService`) can be as hard to navigate as one big one; group by business concept, not by verb.

## Real-world usage

- **JDK `com.sun.net.httpserver.HttpServer`**: `createContext(path, handler)` registers an `HttpHandler` per path, which is a route table in its most minimal form; the handler should parse the `HttpExchange` and delegate to a use-case handler, nothing more.
- **Message-queue consumers** (Kafka, JMS, RabbitMQ): a consumer loop that reads a message is just another thin adapter; it should build the same command and call the same handler as the HTTP controller.
- **Axon Framework** (Java CQRS): methods annotated `@CommandHandler` each handle one command, dispatched through a `CommandGateway`.
- **Command-line tools**: a `main(String[] args)` that parses arguments into a command and calls a handler lets operators run the exact same use case from a terminal or a cron job.
- **ASP.NET Core with MediatR**: controllers send request objects to `IRequestHandler` implementations, one per use case.

## In an LLD interview

This split is the skeleton of almost every "design the backend" answer once you go past entities.

- **BookMyShow / movie booking:** `BookingController` parses show and seat ids; `BookSeatsHandler` locks seats, prices them and creates the booking; `PricingService` and `SeatLockService` are shared with `CancelBookingHandler` and the hold-expiry job.
- **Splitwise:** `ExpenseController` accepts the request; `AddExpenseHandler` validates participants and records the expense; `SplitService` (equal, exact, percentage strategies) and `BalanceService` are shared with `SettleUpHandler`.
- **Library management:** `BorrowBookHandler` and `ReturnBookHandler` both use a `FinePolicy` service; the same handlers serve the web app and a self-service kiosk.

**What to say:** "I will keep controllers as thin adapters: parse and shape-check the input, build a command, call one handler, map the result or domain error to a status code. Each use case gets a handler that orchestrates the flow and owns the transaction. Rules used by several use cases, like pricing, go into services that know nothing about HTTP. That way the same handler works from a REST call, a queue consumer, or a unit test."

**Red flags interviewers notice:**

- One `BookingService` with every method in the system, injected everywhere.
- Controllers that open transactions, call repositories and compute prices.
- `HttpExchange`, raw request maps or HTTP status codes appearing in service signatures.
- Handlers that call other handlers to reuse logic.

## Common mistakes

- **Business rules in the controller.** The minimum order check in a controller is skipped when the queue consumer places an order. Fix: move rules into the handler or a service.
- **Controllers calling repositories for writes.** It bypasses the use case and its checks. Fix: writes always go through a handler; simple reads for a screen may go direct.
- **HTTP types below the controller.** Passing an `HttpExchange` into a service, or returning status codes from it, ties business code to the web and makes tests painful. Fix: map to a command of plain values at the edge.
- **A "service" that is a bag of everything.** `OrderService` with forty methods spanning ordering, refunds, ratings and invoices is a [God object](#avoiding-god-objects) in disguise. Fix: split by use case or by business concept.
- **Handlers calling other handlers.** Chaining use cases creates hidden flows and nested transactions. Fix: share logic through services, or publish an event.
- **Swallowing domain errors in the controller.** Catching every exception and returning 500 hides useful 4xx cases. Fix: map specific domain exceptions to specific statuses in one central place.

## Interview questions

**Q: What is the job of a controller?**
To adapt a transport request to the application: route it, parse and format-validate input, call exactly one use case, and translate the result or error into a response. It should contain no business rules and no storage access.

**Q: How is a use-case handler different from a service?**
A handler implements one use case end to end and is named after it, like `PlaceOrderHandler`. A service holds reusable business logic that many handlers call, like `PricingService`. Handlers orchestrate; services compute and decide.

**Q: Why would you split a big service into handlers?**
A service with many use cases accumulates unrelated dependencies and grows without bound. One handler per use case keeps classes small, makes dependencies obvious, and lets each use case change and be tested independently.

**Q: Where should validation happen?**
Shape and format checks (required field missing, wrong type) in the controller or request DTO. Business validation (minimum order, item exists) in the handler or service, so every entry point gets it.

**Q: How do you reuse the same use case from HTTP and a message queue?**
Put the logic in a handler that takes a plain command object. The HTTP controller and the queue consumer are both thin adapters that build that command and call the handler, and each maps errors in its own way (status code versus retry or dead-letter).

**Q: What does "handler" mean in different ecosystems?**
In Go and Express, a handler is the function that serves an HTTP route, the equivalent of a controller method. In CQRS designs, a command handler processes one command. Always clarify which you mean in an interview.

**Q: Where does the transaction boundary go?**
Usually on the handler's `handle` method, because one use case should commit or roll back as a whole. In plain JDBC the handler opens one `Connection`, calls `setAutoCommit(false)`, passes the connection (or a [Unit of Work](#unit-of-work)) to the code it calls, and commits or rolls back at the end. Controllers should not manage transactions, and services called inside the handler join the same transaction rather than starting their own.

**Q: Follow-up: two handlers both need "check the member is not blocked". Should one call the other?**
No. Extract the check into a service (or a domain method on the member) and call it from both. Handler-to-handler calls create hidden flows, nested transactions and circular dependencies as the system grows.

**Q: Follow-up: is a controller that calls a repository directly always wrong?**
Not always. For a pure read with no rules, like listing a menu, going straight to a repository or query object is a reasonable shortcut that many CQRS designs make deliberately. For writes, or reads that apply rules such as permissions, go through a handler so every entry point enforces them.

## Practice

Design the borrowing flow for a library system. Members borrow and return books through a web API and also through a self-service kiosk that scans "member book" strings. A member who owes Rs 100 or more in fines cannot borrow; late returns cost Rs 10 per day. Both entry points must enforce the same rules, and a book already lent out cannot be lent again. Show the controller, kiosk adapter, handlers and the shared fine service.

**Hint:** Two adapters (HTTP controller and kiosk) build the same `Borrow` command; `BorrowBookHandler` and `ReturnBookHandler` both depend on one `FinePolicy` service.

<details>
<summary>Show solution</summary>

`LibraryController` and `KioskConsole` only translate input and map `Rejected` to their own error format. `BorrowBookHandler` checks the fine block and lends the book; `ReturnBookHandler` takes it back and charges the fine. `FinePolicy` is the shared service, so the Rs 100 block applies no matter which entry point is used.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Library library = new Library(new HashSet<>(Arrays.asList("B1", "B2")));
        FinePolicy fines = new FinePolicy(10, 100);
        BorrowBookHandler borrow = new BorrowBookHandler(library, fines);
        ReturnBookHandler giveBack = new ReturnBookHandler(library, fines);

        LibraryController http = new LibraryController(borrow, giveBack);
        KioskConsole kiosk = new KioskConsole(borrow);

        System.out.println(http.post("/borrow", body("member", "m1", "book", "B1")));
        System.out.println(kiosk.scan("m2 B1"));
        System.out.println(http.post("/return", body("member", "m1", "book", "B1", "daysLate", "12")));
        System.out.println(kiosk.scan("m1 B2"));
        System.out.println(kiosk.scan("m2 B2"));
        System.out.println(http.post("/borrow", body("book", "B2")));
    }

    static Map<String, String> body(String... kv) {
        Map<String, String> m = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return m;
    }
}

// Commands: immutable, plain values only.
final class Borrow {
    private final String memberId, bookId;
    Borrow(String memberId, String bookId) { this.memberId = memberId; this.bookId = bookId; }
    String memberId() { return memberId; }
    String bookId() { return bookId; }
}
final class Return {
    private final String memberId, bookId;
    private final int daysLate;
    Return(String memberId, String bookId, int daysLate) {
        this.memberId = memberId; this.bookId = bookId; this.daysLate = daysLate;
    }
    String memberId() { return memberId; }
    String bookId() { return bookId; }
    int daysLate() { return daysLate; }
}
class Rejected extends RuntimeException { Rejected(String m) { super(m); } }

// Two transports, both thin adapters over the same handlers.
class LibraryController {
    private final BorrowBookHandler borrow; private final ReturnBookHandler giveBack;
    LibraryController(BorrowBookHandler b, ReturnBookHandler r) { borrow = b; giveBack = r; }
    String post(String path, Map<String, String> body) {
        if (body.get("member") == null) return "HTTP 400 member is required";
        if (body.get("book") == null) return "HTTP 400 book is required";
        try {
            switch (path) {
                case "/borrow":
                    return "HTTP 200 " + borrow.handle(new Borrow(body.get("member"), body.get("book")));
                case "/return":
                    return "HTTP 200 " + giveBack.handle(new Return(body.get("member"), body.get("book"),
                            Integer.parseInt(body.getOrDefault("daysLate", "0"))));
                default:
                    return "HTTP 404";
            }
        } catch (NumberFormatException e) { return "HTTP 400 daysLate must be a number"; }
        catch (Rejected e) { return "HTTP 422 " + e.getMessage(); }
    }
}

class KioskConsole {
    private final BorrowBookHandler borrow;
    KioskConsole(BorrowBookHandler borrow) { this.borrow = borrow; }
    String scan(String line) {
        String[] parts = line.split(" ");
        if (parts.length != 2) return "KIOSK beep: scan must be 'member book'";
        try { return "KIOSK ok: " + borrow.handle(new Borrow(parts[0], parts[1])); }
        catch (Rejected e) { return "KIOSK beep: " + e.getMessage(); }
    }
}

// Handlers: one use case each.
class BorrowBookHandler {
    private final Library library; private final FinePolicy fines;
    BorrowBookHandler(Library l, FinePolicy f) { library = l; fines = f; }
    String handle(Borrow cmd) {
        if (fines.isBlocked(cmd.memberId())) throw new Rejected(cmd.memberId() + " owes Rs " + fines.owed(cmd.memberId()));
        library.lend(cmd.bookId(), cmd.memberId());
        return cmd.bookId() + " lent to " + cmd.memberId();
    }
}

class ReturnBookHandler {
    private final Library library; private final FinePolicy fines;
    ReturnBookHandler(Library l, FinePolicy f) { library = l; fines = f; }
    String handle(Return cmd) {
        library.takeBack(cmd.bookId(), cmd.memberId());
        int fine = fines.charge(cmd.memberId(), cmd.daysLate());
        return cmd.bookId() + " returned, fine Rs " + fine;
    }
}

// Service: fine rules shared by both handlers.
class FinePolicy {
    private final int perDay, blockAt;
    private final Map<String, Integer> owed = new HashMap<>();
    FinePolicy(int perDay, int blockAt) { this.perDay = perDay; this.blockAt = blockAt; }
    int charge(String member, int daysLate) {
        int fine = Math.max(0, daysLate) * perDay;
        owed.merge(member, fine, Integer::sum);
        return fine;
    }
    int owed(String member) { return owed.getOrDefault(member, 0); }
    boolean isBlocked(String member) { return owed(member) >= blockAt; }
}

// In-memory store of who holds which book.
class Library {
    private final Map<String, String> holder = new TreeMap<>();
    Library(Set<String> books) { books.forEach(b -> holder.put(b, "")); }
    void lend(String book, String member) {
        if (!holder.containsKey(book)) throw new Rejected("no book " + book);
        if (!holder.get(book).isEmpty()) throw new Rejected(book + " is already lent");
        holder.put(book, member);
    }
    void takeBack(String book, String member) {
        if (!member.equals(holder.get(book))) throw new Rejected(member + " does not hold " + book);
        holder.put(book, "");
    }
}
```

```output
HTTP 200 B1 lent to m1
KIOSK beep: B1 is already lent
HTTP 200 B1 returned, fine Rs 120
KIOSK beep: m1 owes Rs 120
KIOSK ok: B2 lent to m2
HTTP 400 member is required
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Controller | Transport in and out; parse, call, map |
| Handler | One use case, named after it, owns the transaction |
| Service | Shared business logic, transport-agnostic |
| Direction | Controller to handler to services and storage |
| Validation | Format in controller, rules in handler or service |
| Errors | Shape errors 400 at the edge; domain rejections mapped centrally |
| Reuse | Many transports, one handler |
| Smell | Testing a rule requires a fake HTTP request |

## Quiz

```quiz
[
  {"q": "The 'minimum order Rs 150' rule should live in which piece?", "options": ["OrderController", "The JSON parser", "The HTTP router", "PlaceOrderHandler or a service it calls"], "answer": 3, "why": "Business rules belong in the use case or shared services so every entry point enforces them."},
  {"q": "A request arrives with no customer field. Who should reject it?", "options": ["The controller, as a format validation error", "PricingService", "OrderStore", "The delivery fee calculation"], "answer": 0, "why": "Missing or malformed input is a transport-level shape problem handled at the edge."},
  {"q": "Why extract PricingService instead of keeping pricing inside PlaceOrderHandler?", "options": ["Services run faster than handlers", "Other use cases like quoting or reordering need the same pricing logic", "Handlers cannot have private methods", "Controllers need to call it directly"], "answer": 1, "why": "Shared business logic goes in a service so several handlers reuse it without duplication."},
  {"q": "CancelBookingHandler needs the refund calculation that BookSeatsHandler also uses. What is the best design?", "options": ["CancelBookingHandler calls BookSeatsHandler", "Copy the calculation into both handlers", "Extract a RefundPolicy service used by both", "Move the calculation into the controller"], "answer": 2, "why": "Shared rules belong in a service; handler-to-handler calls create hidden flows."},
  {"q": "Where is the most natural transaction boundary for 'place order'?", "options": ["Each repository call separately", "The handler's handle method", "The controller method", "The PricingService"], "answer": 1, "why": "One use case should commit or roll back as a unit, and the handler is the use case."}
]
```
