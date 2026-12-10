---
title: Request Context and Context Propagation
importance: Medium
minutes: 18
summary: How to carry request id, user and tenant through a call stack with explicit parameters, ThreadLocal or a scoped ThreadLocal helper in Java 8, and why thread pools break it.
---

> **In one line:** Request context is the small bundle of per-request facts (request id, user, tenant, locale, deadline) that many layers need; context propagation is how you make that bundle reach every piece of code that handles the request, including code running on other threads.

> **Analogy:** A hospital patient wears a wristband with their name and id. Every nurse, lab and pharmacy reads the band instead of asking the patient to repeat it, and the band is cut off at discharge. Context propagation is making sure the band goes with the blood sample to the lab down the hall, and that no band is left on the bed for the next patient. The analogy breaks in one place: a wristband is visible, while thread-local context is invisible to anyone reading the code.

A payments service gets a request to charge a card. Five layers down, the code that talks to the card network wants to log the request id so support can trace a failed payment, and the fraud check wants the merchant's tier. Adding `requestId, userId, tier` parameters to every method in between clutters dozens of signatures that never use them. So someone stores the context in a `ThreadLocal`, and it works, until the receipt email is sent from a thread pool and the logs show a different customer's request id. This topic covers the three ways to carry context and the traps in each.

## The idea

### What belongs in request context

Request context is metadata about the request, not the request's business payload. Typical contents: a request or correlation id, a trace and span id, the authenticated principal, a tenant id in multi-tenant systems, a locale, and sometimes a deadline. It should be small, immutable, and set once at the edge of the system, usually by a filter or [middleware](#middlewares).

A useful test: if changing the value would change a business decision (the fee, whether a refund is allowed), it is business input and deserves to be a visible parameter. If it only changes what gets logged or traced, it is ambient context.

### Three ways to carry it

| Strategy | How it works | Strengths | Weaknesses |
|---|---|---|---|
| **Explicit parameter** | Pass a `RequestContext` object as an argument | Visible in signatures, trivially testable, works across any thread | Noisy; every layer must forward it |
| **`ThreadLocal`** | Store the context in a per-thread slot; any code on that thread can read it | No signature changes; works with existing libraries | Invisible dependency; must be cleared; does not cross threads automatically |
| **Scoped helper over `ThreadLocal`** | `ContextScope.run(ctx, task)` binds a value for the duration of one call, then restores the previous value | No signature changes; cleanup cannot be forgotten; nesting works | Still a thread-local underneath, so it does not cross threads by itself |

> **Key insight:** Implicit context is a global variable with a per-thread twist. Every method that reads it silently depends on whoever set it. That is acceptable for a request id in a log line and dangerous for anything a rule depends on.

### ThreadLocal in the wild

`ThreadLocal` is how much of the Java ecosystem carries context today:

- SLF4J's `MDC` (Mapped Diagnostic Context), used with Logback and Log4j 2, stores key-value pairs per thread so that log patterns can print `%X{requestId}`; this is the backbone of correlated logs in [Logging Design](#logging-design).
- Security libraries commonly keep the authenticated user in a static "security context holder" backed by a thread-local, so any layer can ask "who is calling?".
- The JDK itself keeps per-thread ambient state: `Thread.currentThread().getContextClassLoader()` is read implicitly by APIs such as `ServiceLoader.load(Class)`, and a new thread copies it from the thread that created it.

These work because traditional thread-per-request servers handle one request on one thread from start to finish. The context is set in a filter at the start, and cleared at the end.

### Why thread pools break it

Two separate problems appear when work moves to an `ExecutorService` (see [Thread Pools and Executors](#thread-pools-and-executors)):

1. **Context does not travel.** A pool thread has its own thread-local slots, so a task submitted from a request thread sees nothing. `InheritableThreadLocal` does not fix this reliably, because values are copied only when a thread is *created*, and pool threads are created once and reused for many requests.
2. **Context leaks.** If a task sets a thread-local and does not remove it, the value stays on that pool thread and the *next* task, for a different request, reads it. With user identity, that is a security bug, not just a logging glitch.

The fix for the first is to **capture** the context when the task is submitted and **restore** it when the task runs, then clean up afterwards. In plain Java you write this once as an `Executor` decorator (the practice solution below does exactly that), and tracing libraries such as OpenTelemetry ship ready-made wrappers. The fix for the second is discipline: always pair `set` with `remove` in `try/finally`.

> **Watch out:** `CompletableFuture.supplyAsync(task)` without an executor argument runs on `ForkJoinPool.commonPool()` (or, when the common pool has parallelism 1, on a new thread per task), which you do not control and cannot wrap. Always pass your own context-propagating executor to async calls that need context.

### A scoped helper: ThreadLocal with guaranteed cleanup

Most leaks come from code that calls `set` and forgets `remove`. You can make that mistake impossible by never exposing `set` at all. A tiny `ContextScope` class keeps the `ThreadLocal` private and offers only `run(ctx, task)`: it remembers the previous value, installs the new one, runs the task, and restores the previous value in `finally`. Nested calls can rebind temporarily, and when the outermost `run` returns, nothing is left on the thread. It is still a thread-local underneath, so it does not travel to pool threads by itself; you still need capture and restore at every thread hop.

Newer JDKs (25 and later) build this idea into the platform as `java.lang.ScopedValue`, with immutable bindings that end when the scope ends. The code in this article sticks to Java 8, where the hand-written helper gives you the same discipline.

### Beyond one process

Inside a process, context lives on threads. Across processes it must be serialized into the outgoing message: an HTTP header such as W3C `traceparent` or a custom `X-Request-Id`, a Kafka record header, or gRPC metadata. The receiving service's edge filter reads the header and sets its own local context. Distributed tracing tools like OpenTelemetry automate both halves.

## How it works in code

### ThreadLocal: the happy path, a missing context, and a leak

```java
import java.util.concurrent.*;

public class Main {
    // Small immutable context object.
    static final class RequestContext {
        private final String requestId, userId;
        RequestContext(String requestId, String userId) { this.requestId = requestId; this.userId = userId; }
        String requestId() { return requestId; }
        String userId() { return userId; }
    }

    static final ThreadLocal<RequestContext> CURRENT = new ThreadLocal<>();

    // Deep in the stack, code reads the context without it being passed in.
    static void log(String msg) {
        RequestContext ctx = CURRENT.get();
        String tag = ctx == null ? "[no-context]" : "[" + ctx.requestId() + " user=" + ctx.userId() + "]";
        System.out.println(tag + " " + msg);
    }

    static void chargeCard(int amount) { log("charging Rs " + amount); }

    // The edge of the system (a filter): set the context, always clear it.
    static void handlePayment(String requestId, String user, int amount) {
        CURRENT.set(new RequestContext(requestId, user));
        try {
            chargeCard(amount);
        } finally {
            CURRENT.remove();
        }
    }

    // Capture the caller's context now, install it on whichever thread runs the task.
    static Runnable withContext(Runnable task) {
        RequestContext captured = CURRENT.get();
        return () -> {
            RequestContext previous = CURRENT.get();
            CURRENT.set(captured);
            try {
                task.run();
            } finally {
                if (previous == null) CURRENT.remove(); else CURRENT.set(previous);
            }
        };
    }

    public static void main(String[] args) throws Exception {
        handlePayment("req-1", "asha", 500);
        log("after the request finished");

        ExecutorService pool = Executors.newSingleThreadExecutor();

        // Problem 1: a ThreadLocal does not follow work onto a pool thread.
        CURRENT.set(new RequestContext("req-2", "ravi"));
        pool.submit(() -> log("sending receipt, plain submit")).get();
        pool.submit(withContext(() -> log("sending receipt, wrapped"))).get();
        CURRENT.remove();

        // Problem 2: a task that forgets remove() leaks into the next task on that thread.
        pool.submit(() -> CURRENT.set(new RequestContext("req-3", "meera"))).get();
        pool.submit(() -> log("refund for a completely different request")).get();

        pool.shutdown();
    }
}
```

```output
[req-1 user=asha] charging Rs 500
[no-context] after the request finished
[no-context] sending receipt, plain submit
[req-2 user=ravi] sending receipt, wrapped
[req-3 user=meera] refund for a completely different request
```

Line by line:

- `req-1` shows the normal case: the edge sets the context, deep code reads it, `finally` clears it, and the next log line correctly shows no context.
- The **plain submit** to the pool shows `[no-context]`: the receipt email would be logged without a request id, and anything relying on the user (such as an authorization check) would fail or, worse, fall back to a default.
- The **wrapped** submit captures `req-2` on the caller's thread and installs it on the pool thread for the duration of the task, then restores the previous state. Putting this in an executor decorator means every task gets it without call sites remembering.
- The **leak**: a task sets `meera`'s context and never removes it. The next unrelated task on that same single pool thread logs as `meera`. In a payments system this could put one customer's id on another's refund.

> **Interview tip:** Notice that `withContext` restores the *previous* value rather than calling `remove()` blindly. If the task happens to run on the submitting thread (a caller-runs rejection policy, or a direct executor), a blind `remove()` would wipe the caller's own context. Mentioning this shows real experience.

### Explicit parameters and a scoped helper

```java
public class Main {
    static final class RequestContext {
        private final String requestId, tier;
        RequestContext(String requestId, String tier) { this.requestId = requestId; this.tier = tier; }
        String requestId() { return requestId; }
        String tier() { return tier; }
    }

    // A scoped binding built on ThreadLocal: there is no public set(), only run().
    static final class ContextScope {
        private static final ThreadLocal<RequestContext> CURRENT = new ThreadLocal<>();

        static void run(RequestContext ctx, Runnable body) {
            RequestContext previous = CURRENT.get();
            CURRENT.set(ctx);
            try {
                body.run();
            } finally {
                if (previous == null) CURRENT.remove(); else CURRENT.set(previous);
            }
        }
        static RequestContext get() {
            RequestContext ctx = CURRENT.get();
            if (ctx == null) throw new IllegalStateException("no request context bound");
            return ctx;
        }
        static boolean isBound() { return CURRENT.get() != null; }
    }

    // Style 1: pass the context explicitly. Visible, testable, a bit noisy.
    static String quoteExplicit(RequestContext ctx, int amount) {
        return ctx.requestId() + " fee=" + fee(ctx.tier(), amount);
    }

    // Style 2: read it from a scope bound higher up the call stack.
    static String quoteScoped(int amount) {
        RequestContext ctx = ContextScope.get();
        return ctx.requestId() + " fee=" + fee(ctx.tier(), amount);
    }

    static int fee(String tier, int amount) {
        return tier.equals("gold") ? amount / 100 : amount * 2 / 100;
    }

    public static void main(String[] args) {
        System.out.println(quoteExplicit(new RequestContext("req-7", "gold"), 10_000));

        ContextScope.run(new RequestContext("req-8", "basic"), () -> {
            System.out.println(quoteScoped(10_000));
            // A nested scope can rebind; the outer value comes back when it ends.
            ContextScope.run(new RequestContext("req-8-retry", "gold"),
                    () -> System.out.println(quoteScoped(5_000)));
            System.out.println(quoteScoped(2_000));
        });

        System.out.println("bound after the scope? " + ContextScope.isBound());
    }
}
```

```output
req-7 fee=100
req-8 fee=200
req-8-retry fee=50
req-8 fee=40
bound after the scope? false
```

The explicit version needs no machinery: the context is just an argument, and a test can pass any context it likes. The scoped version keeps signatures clean like a raw thread-local, but because `ContextScope` exposes no `set`, random code cannot overwrite the value, the nested binding is undone automatically, and after the outer scope ends `isBound()` is false, so there is nothing to leak. Note that the `tier` here drives the fee, so by the test above it really should be an explicit parameter; the scoped version is shown only to compare mechanics.

### Choosing in an interview

A good answer is layered: pass context **explicitly** across component boundaries and into domain logic that makes decisions on it. Use a **thread-local or scoped helper** only for ambient, cross-cutting data like the request id for logs and tracing, set and cleared at the edge. When handing work to another thread, **propagate deliberately** by capture and restore, ideally once in an executor wrapper rather than at every call site.

## Diagram

```mermaid
sequenceDiagram
    participant M as main (request thread)
    participant W as withContext
    participant P as pool thread
    participant L as log
    M->>M: CURRENT.set(req-2)
    M->>W: withContext(task)
    W->>W: captured = CURRENT.get()
    M->>P: submit(wrapped task)
    P->>P: previous = CURRENT.get(), set(captured)
    P->>L: log("sending receipt, wrapped")
    L-->>P: prints [req-2 user=ravi]
    P->>P: finally: remove() or restore previous
    P-->>M: get() returns
    M->>M: CURRENT.remove()
```

The context is set and cleared on the request thread, captured when the task is wrapped, and installed on the pool thread only for the duration of that task.

## When to use it and when not to

| Approach | Use when | Avoid when |
|---|---|---|
| Explicit parameter | The value affects business decisions; code is async or reactive; you want obvious tests | It must pass through dozens of layers that never read it |
| `ThreadLocal` | Ambient data (request id, MDC) in thread-per-request servers; integrating with libraries that expect it | Work hops threads often (async pipelines, reactive streams) without a propagation helper |
| Scoped helper (`ContextScope.run`) | You want thread-local convenience with cleanup and nesting guaranteed by construction | Deep code must change the value mid-request, or work hops threads without an executor wrapper |

Trade-off summary: implicit context removes signature noise but hides a dependency, makes unit tests set up invisible state, and needs propagation code at every thread hop. Explicit context costs a parameter in each signature but never leaks and never goes missing. In heavily asynchronous code, where one request hops many threads through chains of `CompletableFuture` stages, neither thread-locals nor scoped helpers work well without a propagating executor on every hop, and an explicit context parameter is often simpler.

## Real-world usage

- **SLF4J `MDC`**: `MDC.put("requestId", id)` in a filter and `MDC.clear()` in `finally`; Logback and Log4j 2 print it with `%X{requestId}`.
- **JDK `Executors.privilegedCallable`**: wraps a `Callable` so that it runs under the access control context captured when the wrapper was created; the JDK's own capture-and-restore for security context in Java 8.
- **JDK context class loader**: each `Thread` carries a context class loader that APIs such as `ServiceLoader.load(Class)` read implicitly; it is copied at thread creation, so long-lived pool threads can carry a stale one, the same trap as `InheritableThreadLocal`.
- **OpenTelemetry Java `Context`**: holds the current span; `Context.taskWrapping(executorService)` returns an executor that propagates it, and propagators write it into the W3C `traceparent` header.
- **gRPC Java `io.grpc.Context`**: carries deadlines and cancellation across calls, attached to the current thread while a call is handled.

## In an LLD interview

Context rarely is the headline problem, but it shows up as soon as you add logging, auth or async work.

- **Logger / logging framework design:** the interviewer asks how every log line gets a request id without passing it to every method. The answer is an MDC-style per-thread map set by an entry filter, with capture and restore for async tasks.
- **Cab booking or food delivery:** a quote request fans out to fare and ETA lookups in parallel. Those run on an executor, so the trace id and city must be propagated or the logs for one booking are scattered and anonymous.
- **Multi-tenant SaaS or hotel booking chain:** the tenant or hotel id selects the database schema. Storing it in a thread-local is common, but a leak would expose one tenant's data to another, so cleanup is a security requirement.

**What to say:** "I keep business inputs such as the user's tier as explicit parameters so rules stay testable. Cross-cutting data like the request id goes into a small immutable context set at the edge by a filter and cleared in `finally`. Whenever work moves to another thread, I wrap the executor so it captures the context at submit time and restores it around the task. Inside one thread I bind context through a small scoped helper that always restores the previous value, so a forgotten `remove()` cannot happen."

**Red flags interviewers notice:**

- `ThreadLocal.set` with no matching `remove()` in a `finally` block.
- Believing `InheritableThreadLocal` solves thread pools.
- Reading pricing or permission inputs from ambient context deep inside domain code.
- No answer for what happens to context in executor tasks or `CompletableFuture` callbacks.

## Common mistakes

- **No `remove()` in `finally`.** Thread-locals on pooled threads outlive the request. Fix: `set` at the edge, `remove` in `finally`, nowhere else.
- **Assuming `InheritableThreadLocal` handles pools.** It copies only at thread creation; reused pool threads keep whatever they inherited first. Fix: capture and restore per task.
- **Using context for business inputs.** Reading a discount tier from a thread-local deep in pricing code makes the rule invisible and untestable. Fix: pass it explicitly.
- **Storing large or mutable objects.** A whole user entity or a mutable map in context invites accidental sharing and memory bloat, especially across large thread pools. Fix: store small immutable value objects.
- **Forgetting async boundaries.** `CompletableFuture.supplyAsync`, `ExecutorService.submit`, timer tasks and message listeners all run on other threads. Fix: give them a propagating executor, or pass the context explicitly.
- **Restoring incorrectly.** A wrapper that always calls `remove()` breaks nested or caller-runs execution on the same thread. Fix: save the previous value and restore it.

## Interview questions

**Q: What is request context and why not just pass it everywhere?**
It is per-request metadata such as request id, user and tenant. Passing it explicitly is the most transparent option, but it clutters every signature in layers that only forward it. Ambient mechanisms like thread-locals trade that noise for a hidden dependency.

**Q: Why does ThreadLocal context disappear inside an ExecutorService task?**
Each thread has its own thread-local storage, and the pool thread is not the request thread. Unless the context is captured at submit time and installed when the task runs, the task sees no value.

**Q: How can a ThreadLocal leak data between requests?**
Pool threads are reused. If a task sets a value and never removes it, the next task on that thread reads the stale value, which may belong to another user. The fix is `try/finally` with `remove()` and setting context only at controlled entry points.

**Q: Why does InheritableThreadLocal not solve thread pool propagation?**
It copies values from parent to child only when the child thread is constructed. Pool threads are created once and reused, so they carry whatever context existed at creation, not the current request's.

**Q: How does a scoped helper like `ContextScope.run(ctx, task)` differ from calling `ThreadLocal.set` directly?**
The helper keeps the `ThreadLocal` private and binds a value only for the extent of one call: it saves the previous value, sets the new one, runs the task and restores the previous value in `finally`. Callees can read but not overwrite it, nesting works, and nothing is left behind. A raw `ThreadLocal` is mutable from anywhere and lives until someone remembers to remove it. Newer JDKs offer the same idea as `ScopedValue`.

**Q: How does logging use request context?**
SLF4J's MDC stores values like `requestId` per thread, and the log pattern prints them on every line. A filter puts the id at request start and clears it at the end, so all logs for that request can be correlated, even across services if the id is forwarded in a header.

**Q: How does context cross service boundaries?**
It is written into the outgoing message, such as an HTTP header (`traceparent`, `X-Request-Id`), a Kafka record header or gRPC metadata. The receiving service's entry filter reads it and sets its own local context. Thread-local state never crosses a network by itself.

**Q: Follow-up: `fare.thenApply(f -> format(f))` logs the right request id, but `fare.thenApplyAsync(f -> format(f))` logs none. Why?**
`thenApplyAsync` without an executor argument runs the function on `ForkJoinPool.commonPool()`, which is not wrapped, so no context is installed. Plain `thenApply` runs either on the thread that completes `fare` (inside the wrapped task, where context is installed) or, if `fare` is already done, on the calling request thread. The fix is to pass the context-propagating executor to every `...Async` call, for example `thenApplyAsync(fn, contextual)`.

**Q: Follow-up: an async task's log line shows the wrong user, but you do remove() in your filter. What else could cause it?**
The leak may come from a pool task, not the request thread: some task sets context without clearing it, or a wrapper restores incorrectly. Another cause is a callback running on a thread whose context was set by a different request. Check every place that calls `set`, make sure all of them pair it with `remove` or restore, and wrap executors centrally.

## Practice

A cab booking service computes a ride quote by running the fare lookup and the ETA lookup in parallel on a thread pool. Every log line must carry the request id and the city, which are set once when the quote request arrives. Show that a raw pool loses the context, then write a reusable executor wrapper that fixes it for every `CompletableFuture` that uses it. Finally prove that no context is left behind on pool threads after the requests finish.

**Hint:** Implement `Executor` as a decorator: in `execute`, read the context on the calling thread, then submit a runnable that installs it, runs the task, and restores the previous value.

<details>
<summary>Show solution</summary>

`ContextPropagatingExecutor` wraps any `Executor`. Because `CompletableFuture.supplyAsync` calls `execute` on the submitting thread, the capture happens while the request's context is still set. The `finally` block restores the pool thread to its previous state, so a later raw task sees no context.

```java
import java.util.concurrent.*;

public class Main {
    static final class RideContext {
        private final String requestId, city;
        RideContext(String requestId, String city) { this.requestId = requestId; this.city = city; }
        String requestId() { return requestId; }
        String city() { return city; }
    }

    static final ThreadLocal<RideContext> CONTEXT = new ThreadLocal<>();

    static String tag() {
        RideContext c = CONTEXT.get();
        return c == null ? "[none]" : "[" + c.requestId() + " " + c.city() + "]";
    }

    // Deep code: reads ambient context only for tracing.
    static String priceLookup(int km) { return tag() + " fare=" + (km * 12); }
    static String etaLookup(int km) { return tag() + " eta=" + (km * 2) + "min"; }

    // Entry point: set at the edge, fan out, always clear.
    static void quoteRide(String requestId, String city, int km, Executor executor) {
        CONTEXT.set(new RideContext(requestId, city));
        try {
            CompletableFuture<String> fare = CompletableFuture.supplyAsync(() -> priceLookup(km), executor);
            CompletableFuture<String> eta = CompletableFuture.supplyAsync(() -> etaLookup(km), executor);
            System.out.println(fare.join());
            System.out.println(eta.join());
        } finally {
            CONTEXT.remove();
        }
    }

    public static void main(String[] args) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        Executor contextual = new ContextPropagatingExecutor(pool);

        System.out.println("-- raw pool --");
        quoteRide("req-41", "Pune", 8, pool);
        System.out.println("-- context-propagating executor --");
        quoteRide("req-42", "Delhi", 5, contextual);
        quoteRide("req-43", "Goa", 3, contextual);

        String leftover = CompletableFuture.supplyAsync(Main::tag, pool).join();
        System.out.println("pool thread afterwards: " + leftover);
        pool.shutdown();
    }

    // Decorator over any Executor: capture at submit, restore around the task.
    static final class ContextPropagatingExecutor implements Executor {
        private final Executor delegate;
        ContextPropagatingExecutor(Executor delegate) { this.delegate = delegate; }

        public void execute(Runnable task) {
            RideContext captured = CONTEXT.get();
            delegate.execute(() -> {
                RideContext previous = CONTEXT.get();
                CONTEXT.set(captured);
                try { task.run(); }
                finally { if (previous == null) CONTEXT.remove(); else CONTEXT.set(previous); }
            });
        }
    }
}
```

```output
-- raw pool --
[none] fare=96
[none] eta=16min
-- context-propagating executor --
[req-42 Delhi] fare=60
[req-42 Delhi] eta=10min
[req-43 Goa] fare=36
[req-43 Goa] eta=6min
pool thread afterwards: [none]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Three ways | Explicit parameter, `ThreadLocal`, scoped helper over `ThreadLocal` |
| ThreadLocal rule | Set at the edge, `remove()` in `finally` |
| Pools | Context does not travel; capture and restore per task |
| Leak risk | Stale value on a reused thread reaches the next request |
| Inheritable | Copies only at thread creation; unreliable with pools |
| Scoped helper | Save previous, set, run, restore in `finally`; nesting-safe, cannot leak |
| Across services | Serialize into headers (`traceparent`, `X-Request-Id`) |
| Business data | Pass explicitly; keep ambient context for logs and tracing |

## Quiz

```quiz
[
  {"q": "A pool task logs another user's request id. What is the most likely cause?", "options": ["The JVM reordered log statements", "An earlier task on the same pool thread set a ThreadLocal and never removed it", "A scoped helper was used instead of raw ThreadLocal.set", "The logger is not thread safe"], "answer": 1, "why": "Reused pool threads keep thread-local values until they are removed."},
  {"q": "What happens to the context when ContextScope.run(ctx, task) returns?", "options": ["It stays set until remove() is called", "It is copied to all pool threads", "The previous value, or no value, is restored automatically", "It is written to the MDC"], "answer": 2, "why": "The helper saves the previous value and restores it in finally, so the binding lasts only for the run call."},
  {"q": "Which data should most clearly be passed as an explicit parameter instead of ambient context?", "options": ["A pricing tier that changes the fee", "A request id for logs", "A trace span id", "The locale used for log formatting"], "answer": 0, "why": "Inputs that drive business decisions should be visible in signatures so the rule is testable."},
  {"q": "You call CompletableFuture.supplyAsync(task) with no executor argument. Where does the task run?", "options": ["On the calling thread", "On a thread from the most recently created ExecutorService", "On the thread that later calls join()", "On ForkJoinPool.commonPool()"], "answer": 3, "why": "The no-executor overload uses the common pool, which you cannot wrap for context propagation."},
  {"q": "How does a request id reach a downstream microservice?", "options": ["The ThreadLocal is serialized automatically by the JVM", "It is sent in a message header and the receiver's filter sets its own context", "InheritableThreadLocal copies it across the network", "The executor wrapper copies it to the other JVM"], "answer": 1, "why": "In-process context never crosses a network; it must be written into headers or metadata and re-established on the other side."}
]
```
