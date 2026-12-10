---
title: Logging Design
importance: Medium
minutes: 19
summary: How to design logs that help during incidents: levels, structured events, request context, redaction of sensitive data, logging once and keeping logging cheap.
---

> **In one line:** Logging design decides what events your code records, at which level, with which structured fields and context, so that a stranger can reconstruct what happened to one request without leaking sensitive data.

> **Analogy:** A ship's logbook is written for whoever reads it after something goes wrong: each entry has a time, a position, who was on watch and what happened, in a fixed format, and nobody writes the captain's bank PIN in it. Good application logs follow the same discipline. The analogy breaks on volume: a ship writes a few entries a day, while a busy service writes thousands a second, so cost and filtering become design problems of their own.

An e-commerce support agent gets a complaint: "My checkout failed at 9:14 and I was charged nothing, but the cart is gone." The engineer opens the logs and finds thousands of lines like `Error!!` and `processing...`, no request IDs, a card number in plain text, and the same stack trace printed four times by four layers. The information needed to answer the customer exists somewhere, but the logs were written for the developer who wrote the code on the day they wrote it, not for the person reading them during an incident. Logging design treats logs as a product with a reader.

## The idea

A log line is an **event record**: something happened, at a time, in a context. Designing logging means deciding, once for the codebase, the levels and their meaning, the shape of each event, how context gets attached, what must never appear, and where exceptions are recorded. Libraries make each of these easy; none of them makes the decisions for you.

### Levels with clear meaning

| Level | Use for | Example |
|---|---|---|
| ERROR | A request or job failed and someone may need to act | Payment failed after all retries |
| WARN | Something unexpected but handled; needs attention if frequent | Fell back to cached prices |
| INFO | Key business events and lifecycle milestones | Order placed, service started |
| DEBUG | Detail useful when diagnosing, off in production by default | Pricing rule applied |
| TRACE | Very fine-grained flow | Every loop iteration |

Agree on these meanings as a team. If ERROR fires for routine validation failures, alerts become noise and real errors get ignored. A useful test: "if this line appears at 3 a.m., should someone wake up?" If not, it is not ERROR. A user typing a wrong password is INFO or WARN at most; the authentication service being unreachable is ERROR.

### Structured, event-style logs

Instead of free text (`"User u-7 checked out cart cart-1 with 3 items"`), log an **event name plus key-value fields**: `event=checkout.started cartId=cart-1 items=3`. Usually this is written as JSON, one object per line. Log platforms such as the ELK stack or Grafana Loki can then filter and aggregate on fields ("all `checkout.failed` events for `userId=u-9` today") without fragile text parsing. Stable event names act like an API: dashboards and alerts depend on them, so rename them with the same care as a public method.

> **Key insight:** Write logs for a *query*, not for a human reading top to bottom. If you cannot imagine the filter someone would type to find this line during an incident, the line is probably missing a field or should not exist.

### Context: correlate everything for one request

Set a **request ID** (and user ID, tenant, etc.) once at the entry point and have every log line include it automatically. SLF4J provides `MDC` (Mapped Diagnostic Context), a per-thread map that Logback and Log4j 2 add to every line. Because it is per thread, two things go wrong in practice: pooled threads keep stale values unless you clear them at the end of the request, and work handed to another thread loses the context unless you copy it. Across services, the ID travels in a header; with distributed tracing it is the trace ID in the W3C `traceparent` header. See [Request Context and Context Propagation](#request-context-and-context-propagation).

### Never log secrets or raw personal data

Card numbers, passwords, tokens, OTPs and often emails or phone numbers must be masked or omitted. Make this automatic (a redaction list or typed wrappers in the logging layer), not a matter of every developer remembering. Logging whole objects is the usual leak: a `toString()` on `User` happily prints the email and phone. Treat untrusted input carefully too: the Log4Shell vulnerability (CVE-2021-44228) in Log4j 2 was triggered by logging attacker-controlled strings, and unescaped newlines in user input let attackers forge fake log lines (log injection). Structured encoders escape values, which is one more reason to use them.

> **Watch out:** Personal data in logs is still personal data under privacy laws such as GDPR: it must be protected, retained only as long as needed and deleted on request. Logs are often kept longer and shared more widely than the database, which makes them a common source of leaks.

### Log once, where it is handled

An exception should be logged once, with its stack trace, at the place that finally handles it, which matches the boundary idea in [Exception Handling Design](#exception-handling-design). Inner layers add context by wrapping the exception, not by logging it. Pass the exception object to the logger, not `e.getMessage()`, so the `Caused by:` chain is printed.

### Cost and performance

Logging is I/O on the request path. Three habits keep it cheap. First, do not build messages for disabled levels: use parameterised messages or suppliers, so `toString()` is never called when DEBUG is off. Second, use asynchronous appenders for high throughput, accepting that a crash can lose the last few buffered lines. Third, control volume: sample repetitive success logs, and never log inside hot loops at INFO. Ingestion and storage are billed by volume in most log platforms, so noisy logs are a real cost.

### Logs, metrics and traces

Logs explain individual events, metrics count and alert on trends, traces show where time went across services. "How many checkouts failed per minute?" is a metric; "why did this checkout fail?" is a log; "which service made this checkout slow?" is a trace. Most designs need all three, linked by the trace or request ID; see [Monitoring Hooks](#monitoring-hooks).

## How it works in code

### Before: free text, secrets and duplicate errors

```java
class PaymentClient {
    void charge(String card, long paise) {
        System.out.println("charging card " + card + " amount " + paise);   // full card number
        throw new IllegalStateException("fraud check rejected");
    }
}

class CheckoutService {
    private final PaymentClient payments = new PaymentClient();
    void checkout(String cartId, String card, long paise) {
        try {
            payments.charge(card, paise);
        } catch (IllegalStateException e) {
            System.out.println("Error!! " + e.getMessage());                // logged here...
            throw e;
        }
    }
}

public class Main {
    public static void main(String[] args) {
        CheckoutService service = new CheckoutService();
        try {
            service.checkout("cart-2", "4111111111111111", 7_500_000);
        } catch (IllegalStateException e) {
            System.out.println("checkout failed: " + e.getMessage());       // ...and again here
        }
    }
}
```

```output
charging card 4111111111111111 amount 7500000
Error!! fraud check rejected
checkout failed: fraud check rejected
```

Three lines, and none says which user, request or cart was involved; the card number is in plain text; and the single failure is recorded twice with different wording.

### After: levels, events, context, redaction and an injectable sink

A real project would use SLF4J with Logback or Log4j 2 and a JSON encoder. The tiny logger below shows the design ideas those tools implement. It leaves out timestamps so the output is reproducible; a real appender adds them.

```java
import java.util.*;
import java.util.function.*;

enum Level { DEBUG, INFO, WARN, ERROR }

final class LogContext {                               // like SLF4J's MDC: per-thread fields
    private static final ThreadLocal<Map<String, String>> CTX = ThreadLocal.withInitial(LinkedHashMap::new);
    static void put(String k, String v) { CTX.get().put(k, v); }
    static Map<String, String> snapshot() { return new LinkedHashMap<>(CTX.get()); }
    static void clear() { CTX.remove(); }
}

class StructuredLogger {
    private static final Set<String> SENSITIVE =
            Collections.unmodifiableSet(new HashSet<>(Arrays.asList("card", "email", "password")));
    private final String component; private final Level minLevel; private final Consumer<String> sink;

    StructuredLogger(String component, Level minLevel, Consumer<String> sink) {
        this.component = component; this.minLevel = minLevel; this.sink = sink;
    }
    void info(String event, Object... kv)  { log(Level.INFO, event, null, kv); }
    void debug(String event, Object... kv) { log(Level.DEBUG, event, null, kv); }
    void error(String event, Throwable t, Object... kv) { log(Level.ERROR, event, t, kv); }

    private void log(Level level, String event, Throwable t, Object... kv) {
        if (level.ordinal() < minLevel.ordinal()) return;          // cheap exit for filtered levels
        Map<String, String> fields = new LinkedHashMap<>();
        fields.put("level", level.name());
        fields.put("logger", component);
        fields.put("event", event);
        fields.putAll(LogContext.snapshot());
        for (int i = 0; i + 1 < kv.length; i += 2) {
            String key = String.valueOf(kv[i]);
            fields.put(key, SENSITIVE.contains(key) ? mask(String.valueOf(kv[i + 1])) : String.valueOf(kv[i + 1]));
        }
        if (t != null) fields.put("error", t.getClass().getSimpleName() + ": " + t.getMessage());
        StringJoiner json = new StringJoiner(",", "{", "}");
        fields.forEach((k, v) -> json.add("\"" + k + "\":\"" + v + "\""));
        sink.accept(json.toString());       // a real appender would add the timestamp here
    }
    private static String mask(String v) { return v.length() <= 4 ? "****" : "****" + v.substring(v.length() - 4); }
}

class CheckoutService {
    private final StructuredLogger log;
    CheckoutService(StructuredLogger log) { this.log = log; }

    void checkout(String cartId, int items, long totalPaise, String card) {
        log.info("checkout.started", "cartId", cartId, "items", items, "totalPaise", totalPaise);
        log.debug("checkout.pricing", "rule", "FESTIVE10");
        try {
            if (totalPaise > 5_000_000) throw new IllegalStateException("fraud check rejected");
            log.info("checkout.completed", "cartId", cartId, "card", card);
        } catch (IllegalStateException e) {
            log.error("checkout.failed", e, "cartId", cartId, "card", card);
        }
    }
}

public class Main {
    public static void main(String[] args) {
        StructuredLogger log = new StructuredLogger("checkout", Level.INFO, System.out::println);
        CheckoutService service = new CheckoutService(log);
        String[][] requests = {{"req-101", "u-7"}, {"req-102", "u-9"}};
        long[] totals = {129_900, 7_500_000};
        for (int i = 0; i < requests.length; i++) {
            LogContext.put("requestId", requests[i][0]);              // set once at the entry point
            LogContext.put("userId", requests[i][1]);
            try { service.checkout("cart-" + (i + 1), 3, totals[i], "4111111111111111"); }
            finally { LogContext.clear(); }                           // pooled threads get reused
        }
    }
}
```

```output
{"level":"INFO","logger":"checkout","event":"checkout.started","requestId":"req-101","userId":"u-7","cartId":"cart-1","items":"3","totalPaise":"129900"}
{"level":"INFO","logger":"checkout","event":"checkout.completed","requestId":"req-101","userId":"u-7","cartId":"cart-1","card":"****1111"}
{"level":"INFO","logger":"checkout","event":"checkout.started","requestId":"req-102","userId":"u-9","cartId":"cart-2","items":"3","totalPaise":"7500000"}
{"level":"ERROR","logger":"checkout","event":"checkout.failed","requestId":"req-102","userId":"u-9","cartId":"cart-2","card":"****1111","error":"IllegalStateException: fraud check rejected"}
```

What to notice:

- The DEBUG `checkout.pricing` line is filtered out because the minimum level is INFO, and the check happens before any field map is built.
- `requestId` and `userId` appear on every line, even though `CheckoutService` never passes them. They were set once at the entry point and cleared in `finally`.
- The card number is masked to `****1111` by the logger itself, not by each caller.
- The failure is logged once, at ERROR, with the exception and the business identifiers needed to investigate.
- The sink is a `Consumer<String>`, so tests can capture log lines and assert on them, an application of [Dependency Injection (DI)](#dependency-injection-di).

The demo's JSON building is naive (no escaping of quotes or newlines); real encoders handle that, which also blocks log injection.

### The same ideas with java.util.logging

The JDK ships its own logging API, `java.util.logging` (JUL), so a Java 8 service can apply the same rules with no library at all. JUL has no MDC, so the request ID comes from your own per-thread context (like `LogContext` above) and a custom `Formatter` adds it to every line.

```java
private static final Logger log = Logger.getLogger(CheckoutService.class.getName());

LogContext.put("requestId", requestId);    // usually at the entry point of the request
try {
    log.log(Level.INFO, "checkout.started cartId={0} items={1}",
            new Object[] {cartId, items});   // message formatted only if INFO is enabled
    log.fine(() -> "cart detail: " + describe(cart));   // Java 8 Supplier overload: lambda runs only if FINE is on
    payments.charge(cartId);
} catch (PaymentException e) {
    log.log(Level.SEVERE, "checkout.failed cartId=" + cartId, e);  // Throwable overload keeps the stack trace
} finally {
    LogContext.clear();
}
```

> **Interview tip:** If you mention logging in an LLD answer, mention it as a *cross-cutting concern* handled at boundaries (a filter that sets the request ID, a global exception handler that logs failures once) rather than `log` calls sprinkled in every method. That framing shows design thinking rather than habit.

## Diagram

```mermaid
flowchart LR
    A["Main: LogContext.put requestId, userId"] --> B["CheckoutService calls log.info / log.error"]
    B --> C{"level below minLevel?"}
    C -- yes --> D[Return early, nothing built]
    C -- no --> E["Add level, logger, event"]
    E --> F["Merge LogContext.snapshot()"]
    F --> G["Mask SENSITIVE keys"]
    G --> H["Build JSON with StringJoiner"]
    H --> I["sink.accept(json)"]
    I --> J["finally: LogContext.clear()"]
```

This is the path through `StructuredLogger.log` in the code: the level check exits early, then context, masking and JSON encoding happen before the injected sink writes the line, and `Main` clears the context when the request ends.

## When to use it and when not to

| Log | Do not log |
|---|---|
| Business milestones: order placed, payment captured | Every method entry and exit at INFO |
| Handled failures with identifiers needed to investigate | Secrets, full card numbers, passwords, tokens, OTPs |
| State changes of reliability components (breaker opened, fallback used) | The same exception at every layer |
| Startup configuration (minus secrets) and version | High-frequency counts that should be metrics |
| Security-relevant actions in a separate audit log | Whole domain objects via `toString()` |

Trade-off: more logging means more insight but also cost (storage, ingestion fees, I/O latency) and more noise to wade through. Asynchronous appenders cut latency but may drop lines on a crash or when the buffer is full. Audit logs are a different product: they must be complete and tamper-evident, so they usually go to a separate, append-only destination rather than the debug log stream.

## Real-world usage

- **SLF4J**: the standard logging facade in Java; `MDC` for per-thread context, parameterised `{}` messages, and since SLF4J 2.0 a fluent API (`log.atInfo().addKeyValue(...).log(...)`) for key-value pairs.
- **Logback and Log4j 2**: the common backends. Logback offers `AsyncAppender`; Log4j 2 offers asynchronous loggers built on the LMAX Disruptor and `JsonTemplateLayout` for JSON output. The `logstash-logback-encoder` library is a widely used JSON encoder for Logback.
- **`java.util.logging` (JUL)**: built into the JDK since 1.4, with `Logger`, `Handler` (`ConsoleHandler`, `FileHandler`), `Formatter`, levels from `SEVERE` to `FINEST`, and, since Java 8, `Supplier<String>` overloads for lazily built messages.
- **Micrometer Tracing and OpenTelemetry**: Micrometer Tracing puts `traceId` and `spanId` into the MDC so every log line links to its trace; the OpenTelemetry Java agent can inject `trace_id` and `span_id` into Logback and Log4j MDC the same way.
- **Log4Shell (CVE-2021-44228)**: the December 2021 Log4j 2 vulnerability in which logging an attacker-controlled string triggered JNDI lookups and remote code execution, the clearest lesson that log input is untrusted input.

## In an LLD interview

- **Logger design problem**: the classic "design a logging framework" question expects `Logger`, `Level`, `Appender` (console, file), `Formatter` or layout, level filtering and often a [Chain of Responsibility](#chain-of-responsibility) of handlers by level; bonus points for async appenders and a thread-safe singleton-free design.
- **Payment or ATM**: logging at the transaction boundary with transaction ID and masked card, plus a separate audit trail for money movement that must not be sampled or dropped.
- **Parking lot, elevator or vending machine**: state transitions logged as events (`spot.assigned`, `elevator.door_opened`) with the entity ID, which makes the state machine debuggable without a debugger.

**What to say:** "I'd treat logging as a cross-cutting concern: an entry filter sets a request ID in MDC, and every line is a structured event with a stable name and fields, written as JSON. Levels have agreed meanings, with ERROR reserved for failures someone should act on. Sensitive fields are masked centrally, and exceptions are logged once at the handler with the exception object so the cause chain is kept. Counts and alerts come from metrics, and the trace ID links logs to traces."

Red flags interviewers notice:

- `System.out.println` or `e.printStackTrace()` as the logging strategy.
- Logging full card numbers, passwords or tokens, even "only at DEBUG".
- Catch-log-rethrow at every layer.
- No way to correlate lines belonging to one request.

## Common mistakes

- **String concatenation in log calls**: `log.debug("cart " + cart)` builds the string and calls `toString()` even when DEBUG is off. Fix: placeholders, suppliers or a level guard.
- **Logging and rethrowing**: the same stack trace appears several times and inflates error counts. Fix: wrap with context and log once at the handler.
- **Missing correlation IDs**: lines from concurrent requests interleave and cannot be told apart. Fix: set a request ID in MDC at the entry point.
- **Leaking context across requests**: MDC set on a pooled thread and never cleared attaches one user's ID to the next user's logs. Fix: clear in `finally`.
- **Losing context on async hand-off**: tasks submitted to an executor log without the request ID. Fix: copy the context into the task and restore it on the worker.
- **`e.getMessage()` instead of the exception**: drops the stack trace and the cause chain. Fix: pass `e` as the last argument.
- **Logging whole objects**: `toString()` of `User` or `Order` may include personal data and be huge. Fix: log explicit, safe fields.

## Interview questions

**Q: How do you choose a log level?**
Ask who needs to act. ERROR means a request or job failed and may need attention; WARN means something odd was handled; INFO marks important business or lifecycle events; DEBUG is diagnostic detail normally disabled in production. Consistency across the team matters more than the exact rules.

**Q: What is structured logging and why use it?**
It records each event as named fields, usually JSON, rather than free text. Log tools can then filter, group and aggregate on fields reliably. It also encourages stable event names and consistent IDs, and proper encoders escape values, which prevents log injection.

**Q: How do you trace one request across many log lines and threads?**
Generate or accept a request ID at the entry point, store it in a per-request context such as SLF4J's MDC, and include it automatically in every line. When work moves to other threads or services, propagate it explicitly, by copying the context into tasks or sending it in headers such as `traceparent`.

**Q: How do you stop sensitive data from appearing in logs?**
Centralise redaction in the logging layer with a list of sensitive field names or typed wrappers, avoid logging whole domain objects, and review log statements in code review. Masking such as showing only the last four card digits keeps logs useful without exposing data.

**Q: Why should an exception be logged only once?**
Logging at every layer duplicates stack traces, inflates error metrics and makes incidents harder to read. Inner layers should add context by wrapping the exception; the outermost handler logs it once with full detail.

**Q: Logs or metrics for "number of failed checkouts per minute"?**
Metrics. A counter is cheap, can be aggregated and alerted on directly, and does not depend on parsing text. Logs are better for explaining individual failures once the metric shows something is wrong.

**Q: Follow-up: a request hands work to a thread pool and the worker's log lines have no request ID. Why, and how do you fix it?**
MDC is stored in a thread-local, so the worker thread has its own, empty context. Capture a snapshot (`MDC.getCopyOfContextMap()`) when submitting the task, set it on the worker before running and clear it afterwards, typically in a wrapping executor that decorates every submitted `Runnable` or `Callable`.

**Q: Follow-up: is `log.debug("order {}", order)` free when DEBUG is disabled?**
Almost. Formatting and `toString()` are skipped, but the arguments are still evaluated and a varargs array may be allocated. If computing an argument is expensive, guard with `isDebugEnabled()` (or `isLoggable(Level.FINE)` in `java.util.logging`), or use a `Supplier<String>` overload such as JUL's `log.fine(() -> ...)` so the work happens only when the level is enabled.

**Q: Follow-up: when would you choose an asynchronous appender, and what do you give up?**
When log I/O is measurably adding latency under high throughput, because an async appender moves the write off the request thread into a buffer. You give up a guarantee: on a crash the buffered lines can be lost, and when the buffer is full the appender either blocks or drops events depending on configuration. Audit logs therefore usually stay synchronous or go to a durable queue.

## Practice

In a cab booking service, `BookingController` sets a request ID in the logging context and then hands driver matching to a thread pool. The matching logs come out without the request ID, so support cannot follow a booking end to end. Build a `ContextAwareExecutor` that wraps an `ExecutorService`, captures the caller's context at submit time, installs it on the worker for the duration of the task and clears it afterwards. Show the log line before and after the fix, and prove the worker does not leak the ID into the next task.

**Hint:** Take `LogContext.snapshot()` inside `submit`, not inside the task, then restore it with `try/finally` on the worker.

<details>
<summary>Show solution</summary>

The snapshot must be taken on the submitting thread, because that is where the context lives. The wrapper restores it on the worker and clears it in `finally`, so a later task on the same worker, even one submitted straight to the plain pool, sees an empty map. A single-thread executor makes the order of output deterministic and forces reuse of the same worker thread, which is exactly the situation where leaks happen.

```java
import java.util.*;
import java.util.concurrent.*;

final class LogContext {
    private static final ThreadLocal<Map<String, String>> CTX = ThreadLocal.withInitial(LinkedHashMap::new);
    static void put(String k, String v) { CTX.get().put(k, v); }
    static Map<String, String> snapshot() { return new LinkedHashMap<>(CTX.get()); }
    static void restore(Map<String, String> m) { CTX.get().clear(); CTX.get().putAll(m); }
    static void clear() { CTX.remove(); }
}

class Log {
    static void info(String event) { System.out.println("event=" + event + " ctx=" + LogContext.snapshot()); }
}

class ContextAwareExecutor {
    private final ExecutorService delegate;
    ContextAwareExecutor(ExecutorService delegate) { this.delegate = delegate; }
    Future<?> submit(Runnable task) {
        Map<String, String> captured = LogContext.snapshot();          // on the caller's thread
        return delegate.submit(() -> {
            LogContext.restore(captured);
            try { task.run(); } finally { LogContext.clear(); }         // no leak into the next task
        });
    }
}

class DriverMatcher {
    void match(String rideId) { Log.info("driver.matched rideId=" + rideId + " driver=D-17"); }
}

public class Main {
    public static void main(String[] args) throws Exception {
        ExecutorService pool = Executors.newSingleThreadExecutor();
        DriverMatcher matcher = new DriverMatcher();

        LogContext.put("requestId", "req-501");
        Log.info("booking.received rideId=R-1");
        pool.submit(() -> matcher.match("R-1")).get();                 // plain pool: context lost
        new ContextAwareExecutor(pool).submit(() -> matcher.match("R-1")).get();
        LogContext.clear();

        pool.submit(() -> Log.info("cleanup.job")).get();              // same worker, plain pool: no stale ID
        pool.shutdown();
    }
}
```

```output
event=booking.received rideId=R-1 ctx={requestId=req-501}
event=driver.matched rideId=R-1 driver=D-17 ctx={}
event=driver.matched rideId=R-1 driver=D-17 ctx={requestId=req-501}
event=cleanup.job ctx={}
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Levels | ERROR act, WARN watch, INFO milestones, DEBUG diagnose |
| Format | Stable event name plus key-value fields, usually JSON |
| Context | Request or trace ID set once, added to every line (MDC) |
| Threads | Clear context at request end; copy it into async tasks |
| Secrets | Redact centrally; never log raw card numbers, tokens or whole objects |
| Exceptions | Log once with the exception object, at the handler |
| Performance | Placeholders, level checks, async appenders (may drop on crash) |
| Untrusted input | Log4Shell and log injection: let encoders escape values |

## Quiz

```quiz
[
  {"q": "Why prefer log.debug(\"cart {}\", cart) over log.debug(\"cart \" + cart)?", "options": ["It prints in colour", "It avoids building the string when DEBUG is disabled", "It encrypts the cart", "It logs at a higher level"], "answer": 1, "why": "Placeholders defer formatting until the logger knows the level is enabled."},
  {"q": "A pooled worker thread sets MDC userId but never clears it. What happens?", "options": ["Nothing, MDC is per request automatically", "The JVM throws an exception", "Logs from later requests on that thread may show the wrong user", "The log level changes"], "answer": 2, "why": "MDC is per thread, and pooled threads are reused for other requests."},
  {"q": "Which belongs in a production INFO log?", "options": ["event=order.placed orderId=ORD-9 items=3", "The customer's full card number", "Every method entry and exit", "The user's password hash"], "answer": 0, "why": "A business milestone with identifiers is useful and contains no sensitive data."},
  {"q": "A service catches an exception and calls log.error(\"payment failed: \" + e.getMessage()). What is lost?", "options": ["The log level", "Nothing important", "The request ID in MDC", "The stack trace and the cause chain"], "answer": 3, "why": "Only the message string is logged; passing the exception object lets the logger print the trace and Caused by lines."},
  {"q": "You need to alert when failed payments exceed 50 per minute. What is the best source?", "options": ["Grep the ERROR logs every minute", "A failure counter metric with an alert rule", "A DEBUG log line per payment", "A daily log report"], "answer": 1, "why": "Metrics are cheap to aggregate and alert on; logs explain individual failures afterwards."}
]
```
