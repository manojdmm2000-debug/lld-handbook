---
title: Middlewares
importance: Medium
minutes: 18
summary: How middleware pipelines wrap a request handler with cross-cutting steps like logging, auth and rate limiting, built from scratch in Java.
---

> **In one line:** A middleware is a reusable step that sits between the incoming request and the final handler; it can inspect or change the request, stop it early, or act on the response, and many middlewares chain together into a pipeline.

> **Analogy:** Think of airport security before your gate. You pass the ID check, then the bag scanner, then the boarding-pass gate, and any one of them can turn you back before you reach the plane; on the way out of the airport, customs checks you again in reverse order. The pilot (the handler) only flies the plane and never checks passports. The analogy breaks in one way: airport checkpoints are fixed, while a software pipeline can be reordered or scoped to only some routes, and getting that order wrong is the most common bug.

Consider the "send message" endpoint of a chat app. Before it does its real job, it must log the call, check the auth token, and reject users who send too fast. The "list chats" and "upload photo" endpoints need the same three checks. Copying them into every handler means that one day a new endpoint ships without auth. Middleware moves these cross-cutting concerns out of handlers into a pipeline that every request passes through, so the handler only contains its own logic.

## The idea

A **cross-cutting concern** is a need that touches many features but belongs to none of them: logging, authentication, rate limiting, compression, CORS headers, request ids, timing metrics. Middleware is the standard way web stacks deal with them:

| Platform | What it is called |
|---|---|
| JDK built-in HTTP server (`com.sun.net.httpserver`) | `Filter` with `doFilter(exchange, chain)`, attached to an `HttpContext` |
| OkHttp (Java HTTP client) | `Interceptor` with `chain.proceed(request)` for outgoing calls |
| Express (Node.js) | `app.use((req, res, next) => ...)` |
| ASP.NET Core | Middleware delegates registered with `app.Use(...)` |
| Go `net/http` | Functions of the form `func(http.Handler) http.Handler` |

### The three moves

All of them share the same shape: each step receives the request and a reference to "the rest of the chain", usually called `next`. A middleware can do one of three things:

1. **Pass through**, possibly adding information: auth puts the user id on the request, then calls `next`.
2. **Short-circuit**: return a response without calling `next`, for example 401 for a bad token or 429 for too many requests.
3. **Wrap**: do something before calling `next` and something after, like logging the response status or measuring duration.

> **Key insight:** A middleware never knows what comes after it. It only knows "there is a `next`". That single abstraction is what lets you add, remove or reorder steps without touching handlers or other middlewares, and it is why each step can be tested with a stub `next`.

### Which patterns are hiding inside

This is the [Chain of Responsibility](#chain-of-responsibility) pattern with a twist: in classic chain of responsibility one handler usually takes the request and stops, while in a middleware pipeline every step normally runs and passes it on. Because each middleware wraps the next and can act on the way in and on the way out, the structure is also a stack of nested [Decorators](#decorator) around the final handler. In aspect-oriented terms, a wrapping middleware is "around advice" applied to every endpoint.

### Order matters

Middleware runs outside-in on the way in and inside-out on the way out, like layers of an onion. Typical ordering:

1. Request id and logging (outermost, so they see everything, including rejections)
2. Error handling (catch exceptions from inner layers and turn them into responses)
3. Authentication (who are you?)
4. Authorization and rate limiting (are you allowed, and not too often?)
5. The handler

Put rate limiting before auth and you cannot limit per user, because the user is not known yet. Put logging inside auth and rejected requests vanish from logs. Put error handling inside auth and an exception thrown by auth itself escapes as a raw stack trace.

There is one deliberate exception: a cheap IP-based limiter often runs before auth, precisely to protect the auth step (which may hit a database) from floods. So real systems may have two limiters at different depths.

> **Watch out:** "Outermost" means "first registered" in some frameworks and "last registered" in others. In the code below the first middleware in the list is outermost. Always check your framework's rule, and test the assembled pipeline, not only each piece.

### Global versus route-scoped

Not every middleware should wrap every request. A health check does not need auth, and only admin routes need a role check. Mature frameworks let you register middleware globally (all requests), per route group (`/admin/**`) or per handler. The JDK's built-in HTTP server does it by attaching filters to an `HttpContext`, which is bound to one path prefix; Express does it by passing middleware to a specific router. The design rule: put a step as narrowly as it can be while still being impossible to forget.

### Middleware versus service code

Middleware works on the **transport level**: headers, tokens, paths, status codes. It should not know your domain. "Is this token valid?" is middleware; "does this customer have an unpaid invoice?" is a business rule that belongs in a service, as described in [Business Logic Layer](#business-logic-layer-bll). Middleware also commonly feeds data to later steps by attaching it to the request, which is the subject of [Request Context and Context Propagation](#request-context-and-context-propagation).

## How it works in code

A minimal pipeline: two interfaces, a builder that wraps handlers, and three middlewares.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        // The endpoint only knows its own job: send a chat message.
        Handler sendMessage = req -> new Response(200, "sent '" + req.body() + "' as " + req.attr("user"));

        Handler app = Pipeline.of(sendMessage,
                new LoggingMiddleware(),                          // outermost
                new AuthMiddleware(Collections.singletonMap("tok-anu", "anu")),
                new RateLimitMiddleware(2));                      // innermost

        app.handle(new Request("/messages", "tok-anu", "hi"));
        app.handle(new Request("/messages", "bad-token", "hello"));
        app.handle(new Request("/messages", "tok-anu", "how are you"));
        app.handle(new Request("/messages", "tok-anu", "you there?"));
    }
}

class Request {
    private final String path, token, body;
    private final Map<String, String> attributes = new HashMap<>();
    Request(String path, String token, String body) { this.path = path; this.token = token; this.body = body; }
    String path() { return path; }
    String token() { return token; }
    String body() { return body; }
    String attr(String key) { return attributes.get(key); }
    void setAttr(String key, String value) { attributes.put(key, value); }
}

final class Response {
    private final int status;
    private final String body;
    Response(int status, String body) { this.status = status; this.body = body; }
    int status() { return status; }
    String body() { return body; }
}

interface Handler { Response handle(Request req); }

// A middleware gets the request and the rest of the chain. It may act before,
// act after, or return early without calling next.
interface Middleware { Response handle(Request req, Handler next); }

final class Pipeline {
    static Handler of(Handler endpoint, Middleware... middlewares) {
        Handler chain = endpoint;
        for (int i = middlewares.length - 1; i >= 0; i--) {   // wrap from the inside out
            Middleware m = middlewares[i];
            Handler next = chain;
            chain = req -> m.handle(req, next);
        }
        return chain;
    }
}

class LoggingMiddleware implements Middleware {
    public Response handle(Request req, Handler next) {
        System.out.println("-> POST " + req.path() + " body='" + req.body() + "'");
        Response res = next.handle(req);
        System.out.println("<- " + res.status() + " " + res.body());
        return res;
    }
}

class AuthMiddleware implements Middleware {
    private final Map<String, String> tokens;
    AuthMiddleware(Map<String, String> tokens) { this.tokens = tokens; }
    public Response handle(Request req, Handler next) {
        String user = tokens.get(req.token());
        if (user == null) return new Response(401, "unknown token");   // short-circuit
        req.setAttr("user", user);                                     // enrich for later stages
        return next.handle(req);
    }
}

class RateLimitMiddleware implements Middleware {
    private final int maxPerUser;
    private final Map<String, Integer> counts = new HashMap<>();
    RateLimitMiddleware(int maxPerUser) { this.maxPerUser = maxPerUser; }
    public Response handle(Request req, Handler next) {
        int used = counts.merge(req.attr("user"), 1, Integer::sum);
        if (used > maxPerUser) return new Response(429, "slow down, limit is " + maxPerUser);
        return next.handle(req);
    }
}
```

```output
-> POST /messages body='hi'
<- 200 sent 'hi' as anu
-> POST /messages body='hello'
<- 401 unknown token
-> POST /messages body='how are you'
<- 200 sent 'how are you' as anu
-> POST /messages body='you there?'
<- 429 slow down, limit is 2
```

Reading the output:

- Request 1 passes all three middlewares; the logger sees the request going in and the 200 coming out.
- Request 2 fails auth. Auth returns 401 without calling `next`, so neither the rate limiter nor the endpoint runs, yet the logger still records it because it is outermost.
- Request 4 is Anu's third message, so the rate limiter short-circuits with 429.

The design choices:

- **`Pipeline.of` wraps from the inside out.** The last middleware wraps the endpoint first, then each earlier one wraps the result. Calling `app.handle` therefore enters the first middleware listed.
- **Auth enriches the request.** It sets the `user` attribute, which both the rate limiter and the endpoint use. This is a simple form of request context.
- **Each middleware has one job and no knowledge of the others.** You can test `RateLimitMiddleware` with a stub `next` handler and three requests.
- **The endpoint is a one-line lambda.** It cannot forget auth, because auth is not its job.

> **Interview tip:** If you build a pipeline on a whiteboard, say out loud that the `HashMap` counter is a single-threaded simplification. Real servers run requests concurrently, so the limiter needs a `ConcurrentHashMap` with `merge` (which is atomic per key there) or a proper token bucket. Naming this before the interviewer does earns credit.

### The JDK HTTP server version

The JDK ships a small HTTP server (`com.sun.net.httpserver`, available since Java 6) whose `Filter` class is exactly this pattern, and the server builds the chain for you. A non-runnable sketch, because it opens a network port:

```java
import com.sun.net.httpserver.*;
import java.io.IOException;
import java.net.InetSocketAddress;

class RequestTimingFilter extends Filter {
    @Override
    public void doFilter(HttpExchange exchange, Filter.Chain chain) throws IOException {
        long start = System.nanoTime();
        try {
            chain.doFilter(exchange);                     // call the rest of the pipeline
        } finally {
            long micros = (System.nanoTime() - start) / 1_000;
            System.out.println(exchange.getRequestURI() + " took " + micros + " us");
        }
    }
    @Override
    public String description() { return "logs how long each request took"; }
}

class Server {
    static void start(HttpHandler sendMessage) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(8080), 0);
        HttpContext ctx = server.createContext("/messages", sendMessage);   // route-scoped
        ctx.getFilters().add(new RequestTimingFilter());                     // first added = outermost
        server.start();
    }
}
```

The `try/finally` matters: if an inner layer throws, the filter still records timing. Filters run in the order they appear in `getFilters()`, the same "first listed is outermost" rule as `Pipeline.of` above, and because filters hang off a context, they are scoped to that path prefix automatically.

## Diagram

```mermaid
sequenceDiagram
    participant C as Client
    participant L as LoggingMiddleware
    participant A as AuthMiddleware
    participant R as RateLimitMiddleware
    participant H as sendMessage handler
    C->>L: handle(req)
    L->>A: next.handle(req)
    A->>A: setAttr user
    A->>R: next.handle(req)
    R->>H: next.handle(req)
    H-->>R: Response 200
    R-->>A: Response
    A-->>L: Response
    L-->>C: Response, logged
```

Each middleware calls the next one and receives the response on the way back, which is why logging can record the final status even when auth or the rate limiter short-circuits.

## When to use it and when not to

| Use middleware for | Do not use middleware for |
|---|---|
| Concerns that apply to most or all requests: logging, auth, tracing, CORS, compression | Business rules specific to one endpoint (minimum order value, refund eligibility) |
| Rejecting bad requests early and cheaply | Logic that needs the parsed, typed domain objects of a specific handler |
| Adding context (user id, request id, locale) for later steps | Heavy work that slows every request, such as loading a full user profile when most endpoints do not need it |
| Uniform error-to-response mapping | Flow control between business steps; use services for that |

Trade-offs: middleware is implicit. A developer reading the handler does not see that auth happened, and the effective behaviour depends on registration order spread across configuration. Each extra layer also adds a little latency and one more frame to every stack trace. Keep the list short, document the order in one place, and have at least one test that runs a request through the assembled pipeline.

## Real-world usage

- **JDK `com.sun.net.httpserver.Filter`:** each `HttpContext` keeps a list of filters, and `Filter.Chain.doFilter(exchange)` passes the exchange to the next filter and finally to the `HttpHandler`.
- **`java.io` stream stacking:** `new GZIPOutputStream(new BufferedOutputStream(socketOut))` wraps one step around the next, and every byte written passes through each layer in order, the same wrap-the-next idea at the byte level.
- **OkHttp `Interceptor`**: on the client side, each interceptor receives a `Chain` and calls `chain.proceed(request)` to continue, the same three moves applied to outgoing calls.
- **Netty `ChannelPipeline`**: inbound and outbound `ChannelHandler`s form a pipeline around network events.
- **gRPC Java `ServerInterceptor`** wraps server calls for auth, metrics and deadlines.

## In an LLD interview

Middleware shows up whenever the problem has an API surface and the interviewer asks "what about auth, logging and limits?".

- **Rate limiter:** the limiter itself is often designed as a middleware or interceptor in front of the API. Expect questions about where in the chain it sits (before or after auth), what key it limits by, and how its state stays thread-safe.
- **Food delivery or e-commerce API:** a request-id middleware, an auth middleware that attaches the customer, an error middleware that maps exceptions to status codes, and a role check scoped to `/admin` routes. The `OrderService` stays free of HTTP concerns.
- **Logger or notification service:** a logging middleware that adds a correlation id to every log line, so a single order can be traced across services.

**What to say:** "Auth, logging, request ids and rate limiting are cross-cutting, so I will keep them out of the handlers and put them in a middleware pipeline. Each middleware gets the request and a `next` handler; it can enrich the request, short-circuit with an error, or wrap the call. Order matters: logging and error mapping outermost, then auth, then per-user limits. Business rules stay in the services."

**Red flags interviewers notice:**

- Copy-pasting token checks into every controller method.
- A global middleware that knows about orders, invoices or other domain concepts.
- No answer for why rate limiting comes after (or before) auth.
- Shared counters in middleware held in a plain `HashMap` with no thought about concurrency.

## Common mistakes

- **Wrong order.** Rate limiting before authentication makes per-user limits impossible, and logging inside a short-circuiting step leaves gaps. Fix: write the intended order down and test it end to end.
- **Forgetting to call `next`.** A middleware that returns without calling `next` on the success path silently drops requests. Fix: every branch must either call `next` or return a deliberate response.
- **Business logic in middleware.** Checking "user has an unpaid invoice" in a global filter couples every endpoint to billing. Fix: move that rule into the service that needs it.
- **Not handling exceptions.** If an inner step throws and the logging middleware has no `try/finally`, the request is never logged and timing is lost. Fix: wrap `next` calls in `try/finally` and add an error-mapping middleware.
- **Shared mutable state without thread safety.** A `HashMap` counter is fine in a demo but corrupts under concurrent requests. Fix: `ConcurrentHashMap` with atomic `merge`, or an atomic counter per key.
- **Doing expensive work for every request.** A middleware that queries the database on each call slows health checks and static files too. Fix: scope it to the routes that need it, or load lazily.

## Interview questions

**Q: What is middleware and what problem does it solve?**
Middleware is a step in a request pipeline that runs before and after the final handler. It solves cross-cutting concerns like auth, logging and rate limiting once, instead of duplicating them in every handler, so a new endpoint cannot accidentally ship without them.

**Q: How does a middleware stop a request?**
It returns a response without calling `next`. The inner middlewares and the handler never run, and outer middlewares still see the response on the way back, which is why an outer logger records rejections.

**Q: Which design patterns does a middleware pipeline use?**
It is a variant of Chain of Responsibility, because each step decides whether to pass the request along. Because each step wraps the next and can act before and after it, it also behaves like a stack of decorators around the handler.

**Q: Why does middleware order matter, and what is a concrete example?**
Each step only sees what earlier steps produced. A per-user rate limiter needs the user id that auth sets, so it must come after auth. Logging and error mapping should be outermost so that rejected or failed requests are still logged and returned cleanly.

**Q: What is the difference between a middleware around the whole dispatcher and one around a single route's handler?**
A global middleware wraps the routing step itself, so it sees every request, including ones that match no route and end in 404. A route-scoped middleware is attached when the route is registered and runs only after routing has picked that handler, so it can rely on knowing which endpoint is being called and costs nothing for other routes. The practice solution below builds both levels.

**Q: How would you test a middleware?**
Call it directly with a fake request and a stub `next` handler that records whether it was called. Assert on the returned response and on whether `next` ran. Then add one test for the assembled pipeline to verify ordering.

**Q: How do you apply a middleware only to some routes?**
Register it on a route group instead of globally, as with filters attached to one `HttpContext` in the JDK's HTTP server or a sub-router in Express. In a hand-built design, each route stores its own list of local middlewares that wrap only that handler, inside the global chain.

**Q: Follow-up: your logging middleware records timing, but when the handler throws, nothing is logged. Why, and how do you fix it?**
The exception skips the code after `next.handle(...)`, so the "after" half never runs. Put that code in a `finally` block, and place an error-mapping middleware so the exception becomes a proper 500 response instead of escaping the server.

**Q: Follow-up: the rate limiter runs after auth, but attackers flood the login endpoint. What do you change?**
Add a second, cheap limiter keyed by IP address before auth, so floods are rejected before the expensive token or password check runs. Keep the per-user limiter after auth. Two limiters at different depths solve two different problems.

## Practice

You are designing the API layer of a food delivery app. Every request must get a sequential request id that appears in the response, and any exception from a handler must become a clean error response (400 for a bad number, 500 otherwise). The `/admin/refund` route must also require the `ADMIN` role, but `/orders` must not. Unknown paths return 404 and still get a request id. Build a small router with global and route-scoped middleware.

**Hint:** Wrap each route's handler with its local middlewares at registration time, then wrap the route lookup itself with the global middlewares.

<details>
<summary>Show solution</summary>

`Router` keeps two levels of wrapping. Route-scoped middlewares (the role check) wrap only their handler when the route is registered. Global middlewares wrap the dispatch step, so they also cover the 404 case. `ErrorMiddleware` sits inside `RequestIdMiddleware`, so even error responses carry an id.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Router router = new Router(Arrays.<Middleware>asList(new RequestIdMiddleware(), new ErrorMiddleware()));
        router.route("/orders", Collections.<Middleware>emptyList(),
                req -> new Response(200, "order placed for " + req.attr("role")));
        router.route("/admin/refund", Collections.<Middleware>singletonList(new RequireRoleMiddleware("ADMIN")),
                req -> {
                    int amount = Integer.parseInt(req.param());   // may throw
                    return new Response(200, "refunded " + amount);
                });

        print(router.dispatch(new Request("/orders", "CUSTOMER", "")));
        print(router.dispatch(new Request("/admin/refund", "CUSTOMER", "250")));
        print(router.dispatch(new Request("/admin/refund", "ADMIN", "250")));
        print(router.dispatch(new Request("/admin/refund", "ADMIN", "abc")));
        print(router.dispatch(new Request("/menu", "CUSTOMER", "")));
    }
    static void print(Response r) { System.out.println(r.status() + " " + r.body()); }
}

class Request {
    private final String path, role, param;
    private final Map<String, String> attrs = new HashMap<>();
    Request(String path, String role, String param) { this.path = path; this.role = role; this.param = param; attrs.put("role", role); }
    String path() { return path; }
    String param() { return param; }
    String attr(String k) { return attrs.get(k); }
    void setAttr(String k, String v) { attrs.put(k, v); }
}
final class Response {
    private final int status;
    private final String body;
    Response(int status, String body) { this.status = status; this.body = body; }
    int status() { return status; }
    String body() { return body; }
}
interface Handler { Response handle(Request req); }
interface Middleware { Response handle(Request req, Handler next); }

// Global middlewares wrap every route; route middlewares wrap only their route.
class Router {
    private final List<Middleware> global;
    private final Map<String, Handler> routes = new HashMap<>();
    Router(List<Middleware> global) { this.global = global; }

    void route(String path, List<Middleware> local, Handler endpoint) {
        routes.put(path, wrap(endpoint, local));
    }
    Response dispatch(Request req) {
        Handler notFound = r -> new Response(404, "no route " + r.path());
        Handler target = r -> routes.getOrDefault(r.path(), notFound).handle(r);
        return wrap(target, global).handle(req);
    }
    private static Handler wrap(Handler h, List<Middleware> ms) {
        for (int i = ms.size() - 1; i >= 0; i--) {
            Middleware m = ms.get(i); Handler next = h;
            h = req -> m.handle(req, next);
        }
        return h;
    }
}

class RequestIdMiddleware implements Middleware {
    private int counter = 0;
    public Response handle(Request req, Handler next) {
        String id = "req-" + (++counter);
        req.setAttr("requestId", id);
        Response res = next.handle(req);
        return new Response(res.status(), "[" + id + "] " + res.body());
    }
}

class ErrorMiddleware implements Middleware {
    public Response handle(Request req, Handler next) {
        try { return next.handle(req); }
        catch (NumberFormatException e) { return new Response(400, "bad number: " + req.param()); }
        catch (RuntimeException e) { return new Response(500, "internal error"); }
    }
}

class RequireRoleMiddleware implements Middleware {
    private final String role;
    RequireRoleMiddleware(String role) { this.role = role; }
    public Response handle(Request req, Handler next) {
        if (!role.equals(req.attr("role"))) return new Response(403, "needs role " + role);
        return next.handle(req);
    }
}
```

```output
200 [req-1] order placed for CUSTOMER
403 [req-2] needs role ADMIN
200 [req-3] refunded 250
400 [req-4] bad number: abc
404 [req-5] no route /menu
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Purpose | Cross-cutting concerns outside handlers |
| Three moves | Pass through, short-circuit, wrap before and after |
| Patterns | Chain of Responsibility plus Decorator-style wrapping |
| Order | Logging and errors outermost, then auth, limits, handler |
| Scope | Global, per route group, or per handler; as narrow as safely possible |
| Java examples | JDK `HttpServer` `Filter`, OkHttp `Interceptor`, Netty `ChannelPipeline` |
| Keep out | Endpoint-specific business rules |
| Safety | `try/finally` around `next`; thread-safe shared state |

## Quiz

```quiz
[
  {"q": "An auth middleware sees an invalid token. What should it do?", "options": ["Call next and let the handler decide", "Return a 401 response without calling next", "Throw away the request silently", "Log the token and continue"], "answer": 1, "why": "Short-circuiting with an explicit response stops unauthenticated requests before they reach the handler."},
  {"q": "Why should a per-user rate limiter run after authentication?", "options": ["Auth makes requests faster", "Rate limiters cannot see headers", "It needs the user identity that auth adds", "Order does not matter in pipelines"], "answer": 2, "why": "The limiter counts per user, so it depends on the user id set by the auth step."},
  {"q": "Which concern is the worst fit for a global middleware?", "options": ["Checking a minimum order value for checkout", "Adding a request id", "Logging response status", "Compressing responses"], "answer": 0, "why": "Endpoint-specific business rules belong in the service for that use case, not in a global pipeline."},
  {"q": "A timing middleware prints the duration after calling next, but nothing prints when the handler throws. What is the fix?", "options": ["Move the middleware innermost", "Call next twice", "Catch the exception in the handler and return null", "Put the timing code in a finally block around next"], "answer": 3, "why": "Code after next is skipped when an exception propagates; finally guarantees it runs."},
  {"q": "Which Java API is a client-side middleware chain rather than a server-side one?", "options": ["JDK HttpServer Filter", "OkHttp Interceptor", "A Filter on an HttpContext", "gRPC ServerInterceptor"], "answer": 1, "why": "OkHttp interceptors wrap outgoing HTTP calls with chain.proceed(request), while the others wrap incoming requests."}
]
```
