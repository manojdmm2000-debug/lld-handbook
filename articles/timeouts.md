---
title: Timeouts
importance: High
minutes: 18
summary: Why every remote call needs a timeout, how to pick values, how to cancel abandoned work, and how deadlines share one time budget across a chain of calls.
---

> **In one line:** A timeout is the maximum time you are willing to wait for an operation, after which you stop waiting, release resources, and take a planned fallback path.

> **Analogy:** You are meeting a friend for dinner and decide "if they are not here by 7:30, I order without them". That is a timeout: you stop waiting and switch to a plan you chose in advance. Where it breaks down: leaving does not stop your friend; they may still turn up and order, which is exactly what abandoned work does in software unless you also cancel it.

A food delivery app shows each restaurant's menu by calling a menu service. One evening a single database node behind that service starts hanging, and requests never return. The app's request threads pile up waiting, the thread pool fills, and soon even the home page, which does not need menus, stops loading. One slow dependency has taken down everything. A timeout on the menu call would have turned "hang forever" into "show the cached menu after 200 ms", and the rest of the app would have kept working.

## The idea

Without a timeout, a call to another process can block indefinitely: the network may drop packets silently, or the other side may be stuck in a lock or a GC pause. Several defaults are infinite; for example, `java.net.HttpURLConnection` has connect and read timeouts of 0, which means wait forever, and a JDBC `Statement` has no query timeout unless you call `setQueryTimeout`. Every remote call, lock acquisition and queue wait that can block should have an explicit limit.

### Kinds of timeouts

| Timeout | What it bounds | Typical scale |
|---|---|---|
| Connect timeout | Establishing a TCP (and TLS) connection | Short, often under a second |
| Read (socket) timeout | Gap between bytes while waiting for a response | Depends on the endpoint |
| Request / call timeout | The whole call end to end | Expected latency plus margin |
| Pool acquisition timeout | Waiting for a free DB connection or thread | Short; waiting long means overload |
| Deadline | Absolute time by which the whole user request must finish | Set once at the edge |

A read timeout alone is not an end-to-end limit: a server that sends one byte every 900 ms never trips a 1 s read timeout but can take minutes to respond. That is why you usually want a connect timeout, a read timeout *and* an overall request timeout.

### Choosing a value

Base it on measurements, not guesses. Start from the dependency's high percentile latency (say p99), add headroom, then check it against what the user can tolerate. A timeout far above the p99 rarely buys success but does hold resources longer during incidents; a timeout below the p50 fails more than half your calls. Remember the arithmetic with retries: three attempts of 800 ms plus backoff waits can exceed a 2 s user budget, so the attempt timeout and the retry count must be chosen together (see [Retry Mechanisms](#retry-mechanisms)).

> **Key insight:** A timeout is less about the slow dependency and more about *protecting the caller's resources*. Threads, connections and memory held by waiting requests are what turn one slow service into a site-wide outage.

### Timeouts versus deadlines

A per-call timeout says "this call may take up to 800 ms". A **deadline** says "this whole request must be done by 10:00:02.000". When a checkout calls three services in sequence, giving each a fixed 1 s timeout allows up to 3 s total, even if the user's app gives up after 1 s. With a deadline, each step gets the smaller of its own cap and the time remaining, and the deadline travels with the request (**deadline propagation**). gRPC builds this in: clients set a deadline, it is sent to the server, and calls made from that server's request context inherit it. Across services, send the remaining budget rather than an absolute time if clocks may disagree.

Measure elapsed time with a monotonic clock (`System.nanoTime()` in Java), not wall-clock time, because the wall clock can jump when NTP corrects it. In code, inject a `Clock` abstraction so tests can control time.

### What to do when it fires

A timeout is not a fix, it is a decision point. Typical responses: return cached or default data, show a partial page, retry once if the operation is idempotent, or fail with a clear error. Equally important, **cancel the work**, otherwise the abandoned task keeps holding a thread or connection, and the server keeps computing an answer nobody will read.

> **Watch out:** For a write, a timeout means "outcome unknown", not "failed". The payment may have gone through and only the response was lost. Before retrying, check status or resend with the same [Idempotency](#idempotency) key.

### Timeouts and threads

Interruption is Java's cancellation mechanism. `Future.cancel(true)` sets the worker's interrupt flag; methods like `Thread.sleep`, `BlockingQueue.take` and `CountDownLatch.await` respond by throwing `InterruptedException`. Classic blocking socket I/O does not, which is why the client underneath must also have its own socket timeouts. Virtual threads (final in Java 21) make blocked threads cheap, but they do not make timeouts unnecessary: the connection, the database session and the user's patience are still finite.

## How it works in code

### Before: no timeout, and one slow dependency starves everything

Two menu requests hang on a dependency that never answers. A home-page task that does not need menus shares the same two-thread pool and cannot even start. (The demo uses a short `get` timeout only to observe the starvation.)

```java
import java.util.concurrent.*;

public class Main {
    public static void main(String[] args) throws Exception {
        ExecutorService sharedPool = Executors.newFixedThreadPool(2);
        CountDownLatch neverAnswers = new CountDownLatch(1);
        CountDownLatch bothStarted = new CountDownLatch(2);

        for (String restaurant : new String[] {"R7", "R9"}) {
            sharedPool.submit(() -> {                       // menu call with no timeout
                bothStarted.countDown();
                neverAnswers.await();                       // the server never replies
                return "menu " + restaurant;
            });
        }
        bothStarted.await();

        Future<String> homePage = sharedPool.submit(() -> "home page rendered");
        try {
            System.out.println(homePage.get(200, TimeUnit.MILLISECONDS));
        } catch (TimeoutException e) {
            System.out.println("home page stuck: both workers are blocked on hung menu calls");
        }
        System.out.println("tasks waiting in queue: " + ((ThreadPoolExecutor) sharedPool).getQueue().size());
        sharedPool.shutdownNow();                           // interrupts the hung workers
        System.out.println("pool terminated: " + sharedPool.awaitTermination(1, TimeUnit.SECONDS));
    }
}
```

```output
home page stuck: both workers are blocked on hung menu calls
tasks waiting in queue: 1
pool terminated: true
```

### After: bound the call, cancel the work, fall back

`Future.get(timeout, unit)` stops waiting after the limit. `cancel(true)` then interrupts the worker so the thread is freed for other requests, and the caller serves the last known menu.

```java
import java.util.*;
import java.util.concurrent.*;

interface MenuClient { List<String> menu(String restaurantId) throws InterruptedException; }

class HangingMenuClient implements MenuClient {     // simulates a server that never answers
    final CountDownLatch never = new CountDownLatch(1);
    volatile boolean interrupted;
    public List<String> menu(String id) throws InterruptedException {
        try { never.await(); return Collections.emptyList(); }
        catch (InterruptedException e) { interrupted = true; throw e; }
    }
}

class FastMenuClient implements MenuClient {
    public List<String> menu(String id) { return Arrays.asList("Paneer Tikka", "Dal Makhani"); }
}

class MenuService {
    private final ExecutorService pool = Executors.newFixedThreadPool(2);
    private final Map<String, List<String>> lastKnown =
            Collections.singletonMap("R7", Collections.singletonList("Paneer Tikka (cached)"));

    List<String> menuWithTimeout(MenuClient client, String id, long timeoutMs) {
        Future<List<String>> f = pool.submit(() -> client.menu(id));
        try {
            return f.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            f.cancel(true);                                  // stop the work, free the thread
            System.out.println("  timed out after " + timeoutMs + "ms, serving cached menu");
            return lastKnown.getOrDefault(id, Collections.<String>emptyList());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("interrupted while waiting for menu", e);
        } catch (ExecutionException e) {
            throw new IllegalStateException("menu fetch failed", e.getCause());
        }
    }
    void shutdown() throws InterruptedException { pool.shutdown(); pool.awaitTermination(1, TimeUnit.SECONDS); }
}

public class Main {
    public static void main(String[] args) throws Exception {
        MenuService service = new MenuService();
        System.out.println("fast  -> " + service.menuWithTimeout(new FastMenuClient(), "R7", 200));

        HangingMenuClient hanging = new HangingMenuClient();
        System.out.println("slow  -> " + service.menuWithTimeout(hanging, "R7", 50));
        System.out.println("fast  -> " + service.menuWithTimeout(new FastMenuClient(), "R9", 200));
        service.shutdown();
        System.out.println("hung worker was interrupted: " + hanging.interrupted);
    }
}
```

```output
fast  -> [Paneer Tikka, Dal Makhani]
  timed out after 50ms, serving cached menu
slow  -> [Paneer Tikka (cached)]
fast  -> [Paneer Tikka, Dal Makhani]
hung worker was interrupted: true
```

Java 8's `CompletableFuture` has no timeout operators of its own. You either block with `get(timeout, unit)` as above, or, to stay non-blocking, schedule a timer on a `ScheduledExecutorService` that completes the future exceptionally with a `TimeoutException` or with a fallback value if it is still pending; the Practice section builds that helper. (Java 9 later added `orTimeout` and `completeOnTimeout`, which do the same thing.) Note that completing the future from a timer does not cancel the underlying work; it only completes the future you are waiting on.

### Sharing one budget with a deadline

Here a checkout passes a `Deadline` object through each step. Each step is allowed the smaller of its own cap and the remaining budget. A fake clock makes the timing exact and repeatable.

```java
import java.util.*;

interface Clock { long nowMs(); }

class FakeClock implements Clock {
    private long now;
    public long nowMs() { return now; }
    void advance(long ms) { now += ms; }
}

class DeadlineExceededException extends RuntimeException {
    DeadlineExceededException(String step) { super("deadline exceeded before " + step); }
}

// A deadline is an absolute point in time; each step gets what is left of the budget.
final class Deadline {
    private final Clock clock; private final long expiresAt;
    private Deadline(Clock clock, long expiresAt) { this.clock = clock; this.expiresAt = expiresAt; }
    static Deadline after(Clock clock, long budgetMs) { return new Deadline(clock, clock.nowMs() + budgetMs); }
    long remainingMs() { return Math.max(0, expiresAt - clock.nowMs()); }
    long timeoutFor(String step, long stepCapMs) {
        long left = remainingMs();
        if (left == 0) throw new DeadlineExceededException(step);
        return Math.min(left, stepCapMs);                 // never wait longer than the caller can
    }
}

class CheckoutFlow {
    private final FakeClock clock;
    private final Map<String, Long> simulatedLatency;
    CheckoutFlow(FakeClock clock, Map<String, Long> latency) { this.clock = clock; this.simulatedLatency = latency; }

    void callStep(Deadline deadline, String step, long capMs) {
        long timeout = deadline.timeoutFor(step, capMs);
        long took = simulatedLatency.get(step);
        if (took > timeout) {
            clock.advance(timeout);
            throw new IllegalStateException(step + " timed out after " + timeout + "ms");
        }
        clock.advance(took);
        System.out.println("  " + step + ": took " + took + "ms (allowed " + timeout + "ms), left " + deadline.remainingMs() + "ms");
    }

    String placeOrder(long budgetMs) {
        Deadline d = Deadline.after(clock, budgetMs);
        try {
            callStep(d, "validateCart", 300);
            callStep(d, "reserveRestaurantSlot", 800);
            callStep(d, "chargePayment", 1_000);
            return "order placed";
        } catch (RuntimeException e) {
            return "failed: " + e.getMessage();
        }
    }
}

public class Main {
    public static void main(String[] args) {
        Map<String, Long> latency = new HashMap<>();
        latency.put("validateCart", 120L);
        latency.put("reserveRestaurantSlot", 700L);
        latency.put("chargePayment", 400L);
        System.out.println("budget 2000ms");
        System.out.println("  => " + new CheckoutFlow(new FakeClock(), latency).placeOrder(2_000));
        System.out.println("budget 1000ms");
        System.out.println("  => " + new CheckoutFlow(new FakeClock(), latency).placeOrder(1_000));
        System.out.println("budget 800ms");
        System.out.println("  => " + new CheckoutFlow(new FakeClock(), latency).placeOrder(800));
    }
}
```

```output
budget 2000ms
  validateCart: took 120ms (allowed 300ms), left 1880ms
  reserveRestaurantSlot: took 700ms (allowed 800ms), left 1180ms
  chargePayment: took 400ms (allowed 1000ms), left 780ms
  => order placed
budget 1000ms
  validateCart: took 120ms (allowed 300ms), left 880ms
  reserveRestaurantSlot: took 700ms (allowed 800ms), left 180ms
  => failed: chargePayment timed out after 180ms
budget 800ms
  validateCart: took 120ms (allowed 300ms), left 680ms
  => failed: reserveRestaurantSlot timed out after 680ms
```

With 1000 ms total, `chargePayment` is allowed only the 180 ms left rather than its usual 1000 ms cap, so the flow fails within the user's budget instead of running past it. In a real system you would also skip a step whose typical latency clearly exceeds what is left, rather than starting work that cannot finish.

> **Interview tip:** When you sketch a service call chain, write the budget on the arrow at the edge ("1 s") and show each hop receiving "what is left". It is a one-line addition that demonstrates you understand deadline propagation, and it naturally leads into the conversation about retries fitting inside the budget.

## Diagram

```mermaid
sequenceDiagram
    participant User
    participant CheckoutFlow
    participant Deadline
    participant Steps as Downstream steps
    User->>CheckoutFlow: placeOrder(1000)
    CheckoutFlow->>Deadline: after(clock, 1000)
    CheckoutFlow->>Deadline: timeoutFor(validateCart, 300)
    Deadline-->>CheckoutFlow: 300
    CheckoutFlow->>Steps: validateCart, ok after 120ms
    CheckoutFlow->>Deadline: timeoutFor(reserveRestaurantSlot, 800)
    Deadline-->>CheckoutFlow: 800
    CheckoutFlow->>Steps: reserveRestaurantSlot, ok after 700ms
    CheckoutFlow->>Deadline: timeoutFor(chargePayment, 1000)
    Deadline-->>CheckoutFlow: 180, the remainder
    CheckoutFlow->>Steps: chargePayment
    Steps--xCheckoutFlow: no reply within 180ms
    CheckoutFlow-->>User: failed within budget
```

Before each step `CheckoutFlow` asks the shared `Deadline` for `timeoutFor(step, cap)`, so the last call receives only what is left of the original budget and the user gets an answer before their own deadline.

## When to use it and when not to

| Always set timeouts on | Be careful with |
|---|---|
| HTTP, gRPC and database calls | Very long jobs (reports, imports): use async jobs with progress checks instead of one huge timeout |
| Lock and semaphore acquisition (`tryLock(timeout, unit)`) | Non-idempotent writes: a timeout does not mean the work did not happen |
| Connection pool checkout | Timeouts tighter than normal latency: they create failures and retries that add load |
| Queue `poll` and `offer` in producer-consumer code | Nested timeouts where inner ones are longer than outer ones |

The key trade-off: short timeouts protect your resources but fail more borderline requests; long timeouts succeed more often but tie up threads during incidents. Combine them with a [Circuit Breaker](#circuit-breaker) so repeated timeouts stop further calls, and with [Monitoring Hooks](#monitoring-hooks) so you can see timeout rates rise before users complain.

## Real-world usage

- **JDK `java.net.HttpURLConnection`**: `setConnectTimeout(ms)` bounds connection setup and `setReadTimeout(ms)` bounds each wait for data; when either fires, the call fails with `java.net.SocketTimeoutException`. Both default to 0, meaning no limit.
- **JDK concurrency**: `Future.get(timeout, unit)`, `ScheduledExecutorService.schedule` (the building block for `CompletableFuture` timers), `Lock.tryLock(time, unit)`, `BlockingQueue.poll(timeout, unit)` and `ExecutorService.awaitTermination` all take explicit limits.
- **JDBC and pools**: `Statement.setQueryTimeout(seconds)` bounds a query, and HikariCP's `connectionTimeout` (30 seconds by default) bounds how long a thread waits for a pooled connection.
- **gRPC Java**: `stub.withDeadlineAfter(300, TimeUnit.MILLISECONDS)` sets a deadline that is sent to the server, and failures surface as `Status.DEADLINE_EXCEEDED`.
- **Resilience4j `TimeLimiter`**: wraps a `CompletableFuture`-returning call with a timeout (`timeoutDuration`) and can cancel the running future (`cancelRunningFuture`).
- **OkHttp**: separate `connectTimeout`, `readTimeout`, `writeTimeout` and an overall `callTimeout`, a good illustration of why one kind of timeout is not enough.

## In an LLD interview

- **Food delivery or cab booking**: the `RestaurantService` or `DriverMatchingService` call from the order flow needs a timeout and a fallback (cached menu, "searching for drivers"), and the `PaymentService` call needs a timeout plus idempotent retry because its outcome becomes unknown.
- **BookMyShow or hotel booking seat hold**: a `SeatLock` acquired with `tryLock(timeout)` or a hold that expires after a few minutes, so an abandoned checkout releases seats. Interviewers often ask "what if the user closes the app mid-payment?"
- **Rate limiter or connection pool design**: a caller waiting for a permit or connection should give up after a bounded time and return a clear "too busy" error rather than queueing forever.

**What to say:** "Every blocking call in this design gets an explicit timeout, chosen from the dependency's p99 latency plus headroom and bounded by the user's budget. The entry point creates a deadline and passes it down, and each hop uses the smaller of its own cap and the remaining time. When a timeout fires I cancel the work and fall back, for example to a cached menu. For writes such as payment, a timeout means unknown outcome, so retries reuse an idempotency key."

Red flags interviewers notice:

- No timeouts anywhere in a design with remote calls, or "the default is fine".
- Inner timeouts longer than outer ones.
- Treating a payment timeout as a definite failure and charging again.
- Waiting on a lock or queue with no limit in a booking or matching flow.

## Common mistakes

- **Relying on defaults**, which are often infinite or very long. Fix: set connect, read and overall timeouts explicitly on every client.
- **Not cancelling after timing out**, leaving the work running and holding a thread or connection. Fix: `cancel(true)` and make workers honour interrupts.
- **Treating a timeout as "the operation failed"**: for a payment it means "unknown outcome". Fix: check status or retry with an idempotency key.
- **Inner timeouts longer than outer ones**: if the gateway gives up at 2 s, a 5 s database timeout behind it only wastes resources. Fix: derive inner timeouts from the propagated deadline.
- **Only setting a connect timeout**, so a server that accepts the connection but never replies still hangs the caller. Fix: add read and request timeouts.
- **Swallowing `InterruptedException`** in worker code, which makes cancellation ineffective. Fix: restore the flag and stop.
- **Measuring with wall-clock time**, which jumps under NTP corrections. Fix: `System.nanoTime()` or an injected monotonic clock.

## Interview questions

**Q: Why does a missing timeout cause cascading failures?**
Each blocked call holds a thread, connection or memory. When a dependency hangs, these pile up until the caller's pools are exhausted, and then unrelated features that share those pools also fail. Timeouts cap how long resources can be held.

**Q: What is the difference between a connect timeout and a read timeout?**
A connect timeout limits how long establishing the connection may take. A read timeout limits the gap while waiting for data on an open connection. You usually need both, plus an overall request limit, because a trickling response never trips a read timeout.

**Q: How do you choose a timeout value?**
Measure the dependency's latency distribution and set the timeout above its high percentile with some headroom, while staying within what the caller can afford, including retries. Revisit it as traffic and latency change, using timeout-rate metrics.

**Q: What is deadline propagation?**
The edge of the system sets a deadline for the request and passes it down. Each service computes its timeout from the remaining time, so downstream work never runs beyond what the original caller will wait for. gRPC supports this natively.

**Q: After a payment call times out, should you retry?**
Not blindly, because the charge may have succeeded and only the response was lost. Either query the payment status first or retry with the same idempotency key so the provider can deduplicate.

**Q: Does Future.cancel(true) always stop the task?**
No. It interrupts the worker thread, which only helps if the task checks the interrupt flag or is blocked in an interruptible method. Classic blocking socket I/O ignores interrupts, so the client needs its own socket timeouts too.

**Q: Follow-up: a scheduled timer completes a CompletableFuture with a TimeoutException. Does that stop the slow work?**
No. It completes that future exceptionally, but the task feeding it keeps running unless you cancel or stop it separately. Calling `cancel(true)` on a `CompletableFuture` does not interrupt the thread computing it either, so cancellation must be designed into the task itself.

**Q: Follow-up: the API gateway times out at 2 s, and the service behind it has a 5 s database timeout. What goes wrong?**
After 2 s the user already has an error, yet the service keeps a thread and a database connection busy for up to 3 more seconds on work nobody will use. Under load that wasted capacity causes more timeouts. Inner timeouts should be shorter than outer ones, ideally derived from a propagated deadline.

**Q: Follow-up: if we simply make the thread pool much bigger, do we still need timeouts?**
Yes. More threads only move the bottleneck: the scarce resources are database connections, sockets, memory for queued requests and the user's patience. Without timeouts, a thousand blocked threads exhaust the connection pool just as surely as fifty, and every request ends up waiting. (The same holds for the cheap virtual threads of newer JDKs.)

## Practice

A cab booking screen shows an ETA from three map providers in parallel. The primary provider must answer within 80 ms or the booking shows "ETA unavailable"; the two secondary providers are optional and should simply be skipped if they miss the window. Write this with Java 8's `CompletableFuture` and a `ScheduledExecutorService` timer, using futures that never complete to model hanging providers, and print what the user sees. Explain why the hanging work still needs separate cancellation.

**Hint:** Write two helpers: one schedules `completeExceptionally(new TimeoutException())` for the required source (then map it with `exceptionally`), the other schedules `complete(marker)` for the optional ones. Cancel the timer when the future completes first.

<details>
<summary>Show solution</summary>

`Timeouts.completeOnTimeout` replaces a missing optional answer with a marker value, while `Timeouts.failAfter` turns a missing required answer into a `TimeoutException` that `exceptionally` maps to a fallback. Both are a few lines over a single daemon `ScheduledExecutorService`: the timer tries to complete the future, which is a no-op if the real answer arrived first, and `whenComplete` cancels the timer so it does not linger. Because `exceptionally` sits after `thenApply`, it receives the timeout wrapped in a `CompletionException`, so the handler unwraps it before checking the type (a common bug: without the unwrap, every timeout is reported as a generic error). Hanging providers are modelled by futures that are never completed, so the output is deterministic. Neither helper stops the provider's own work; in production the HTTP client's request timeout or explicit cancellation has to do that.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.*;

interface EtaProvider { CompletableFuture<Integer> etaMinutes(String rideId); }

final class Answering implements EtaProvider {
    private final int minutes;
    Answering(int minutes) { this.minutes = minutes; }
    public CompletableFuture<Integer> etaMinutes(String rideId) { return CompletableFuture.completedFuture(minutes); }
}
final class Hanging implements EtaProvider {               // a provider that never replies
    public CompletableFuture<Integer> etaMinutes(String rideId) { return new CompletableFuture<>(); }
}

final class Timeouts {                                     // Java 8 has no orTimeout/completeOnTimeout
    private static final ScheduledExecutorService TIMER = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "timeout-timer");
        t.setDaemon(true);                                 // never keeps the JVM alive
        return t;
    });
    private Timeouts() {}

    static <T> CompletableFuture<T> failAfter(CompletableFuture<T> f, long ms) {
        ScheduledFuture<?> timer = TIMER.schedule(
                () -> f.completeExceptionally(new TimeoutException("no reply in " + ms + "ms")), ms, TimeUnit.MILLISECONDS);
        f.whenComplete((v, e) -> timer.cancel(false));
        return f;
    }

    static <T> CompletableFuture<T> completeOnTimeout(CompletableFuture<T> f, T fallback, long ms) {
        ScheduledFuture<?> timer = TIMER.schedule(() -> f.complete(fallback), ms, TimeUnit.MILLISECONDS);
        f.whenComplete((v, e) -> timer.cancel(false));
        return f;
    }
}

class EtaService {
    static final int SKIPPED = -1;
    private final EtaProvider primary; private final List<EtaProvider> optional;
    EtaService(EtaProvider primary, List<EtaProvider> optional) { this.primary = primary; this.optional = optional; }

    // Dependent stages see the failure wrapped in CompletionException.
    private static Throwable unwrap(Throwable e) { return e instanceof CompletionException ? e.getCause() : e; }

    String etaFor(String rideId, long windowMs) {
        CompletableFuture<String> main = Timeouts.failAfter(primary.etaMinutes(rideId), windowMs)
                .thenApply(m -> m + " min")
                .exceptionally(e -> unwrap(e) instanceof TimeoutException ? "ETA unavailable" : "ETA error");
        List<CompletableFuture<Integer>> extras = optional.stream()
                .map(p -> Timeouts.completeOnTimeout(p.etaMinutes(rideId), SKIPPED, windowMs))
                .collect(Collectors.toList());
        List<Integer> seconds = extras.stream().map(CompletableFuture::join)
                .filter(m -> m != SKIPPED).collect(Collectors.toList());
        return main.join() + " | second opinions: " + seconds;
    }
}

public class Main {
    public static void main(String[] args) {
        EtaService healthy = new EtaService(new Answering(6), Arrays.<EtaProvider>asList(new Answering(7), new Hanging()));
        System.out.println("ride A -> " + healthy.etaFor("A", 80));

        EtaService degraded = new EtaService(new Hanging(), Arrays.<EtaProvider>asList(new Answering(5), new Answering(8)));
        System.out.println("ride B -> " + degraded.etaFor("B", 80));
    }
}
```

```output
ride A -> 6 min | second opinions: [7]
ride B -> ETA unavailable | second opinions: [5, 8]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Rule | Every blocking remote call needs an explicit timeout |
| Defaults | Often infinite (`HttpURLConnection` = 0); never trust them |
| Kinds | Connect, read, overall request, pool acquisition |
| Deadline | One budget set at the edge; each step gets the remainder |
| After timeout | Cancel the work, then fall back, fail, or retry if idempotent |
| Unknown outcome | A timed-out write may still have succeeded |
| Sizing | Measured p99 plus headroom, inside the user's budget |
| Nesting | Inner timeouts shorter than outer ones |

## Quiz

```quiz
[
  {"q": "A checkout has a 1000 ms deadline. 850 ms have passed and the payment step has a 600 ms cap. How long should the payment call be allowed?", "options": ["600 ms", "1000 ms", "850 ms", "150 ms"], "answer": 3, "why": "The step gets the smaller of its cap and the remaining budget, which is 150 ms."},
  {"q": "A payment call times out. What is the correct interpretation?", "options": ["The outcome is unknown; the charge may have succeeded", "The charge definitely failed", "The charge definitely succeeded", "The card was declined"], "answer": 0, "why": "A timeout only says the response did not arrive in time, not what happened on the server."},
  {"q": "Why call future.cancel(true) after future.get times out?", "options": ["To make get return a value", "To retry the task automatically", "To interrupt the worker so it stops and frees the thread", "To reset the timeout"], "answer": 2, "why": "Without cancelling, the abandoned task keeps running and holding resources."},
  {"q": "A client has a 1 s read timeout and no overall timeout. The server sends one byte every 900 ms. What happens?", "options": ["The call fails after 1 s", "The call can run far longer than 1 s without timing out", "The connect timeout fires", "The JVM interrupts the thread"], "answer": 1, "why": "A read timeout bounds the gap between bytes, not the total duration, so a trickling response never trips it."},
  {"q": "Which clock should a timeout or deadline implementation use to measure elapsed time in Java?", "options": ["System.currentTimeMillis()", "new Date()", "System.nanoTime() or an injected monotonic clock", "LocalDateTime.now()"], "answer": 2, "why": "Wall-clock time can jump under NTP adjustments; nanoTime is monotonic and meant for measuring intervals."}
]
```
