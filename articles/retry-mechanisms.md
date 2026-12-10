---
title: Retry Mechanisms
importance: High
minutes: 19
summary: How to design retries with exponential backoff, jitter, attempt limits, time budgets and a clear rule for which errors are worth retrying.
---

> **In one line:** A retry mechanism re-runs a failed operation a limited number of times, waiting longer between attempts, but only for errors that are likely to go away on their own.

> **Analogy:** Calling a busy restaurant to book a table: if the line is engaged you try again in a minute, then in five, and after a few tries you give up and book elsewhere. You do not redial every second, and if they say "we are closed on Mondays" you do not call back at all. The analogy breaks at scale: one caller cannot hurt the restaurant, but ten thousand programs redialling in lockstep can keep a recovering service down.

A ride booking app asks a dispatch service to assign a driver. At 6 p.m. the dispatch service is overloaded and returns `503` for a few seconds. If the app gives up on the first error, riders see "booking failed" for a problem that would have cleared in half a second. If every app instance retries instantly in a tight loop, ten thousand phones hammer an already struggling service and keep it down. A good retry design sits between these two extremes: retry the right errors, a limited number of times, with growing and randomised gaps, inside a deadline the user can live with.

## The idea

A retry policy answers five questions.

| Question | Typical answer |
|---|---|
| Which errors? | Transient ones: timeouts, connection resets, `503`, `429`. Never validation errors (`400`), auth errors (`401`/`403`) or "not found". |
| How many times? | A small maximum, often 3 to 5 attempts in total. |
| How long overall? | A total time budget derived from the caller's deadline. |
| How long to wait between attempts? | Exponential backoff: base, 2x base, 4x base, ... capped at a maximum. |
| How to spread clients out? | Jitter: randomise each wait so clients do not retry in lockstep. |

Terminology trap: "max attempts 4" usually means one original call plus three retries. Libraries differ (Resilience4j's `maxAttempts` counts the first call; some older APIs count only retries), so always say which you mean.

### Exponential backoff

The wait before retry `n` is `base * 2^(n-1)`, capped at `maxDelay`. With base 100 ms and cap 1 s the ceilings are 100, 200, 400, 800, 1000, 1000 ms. Backing off gives the failing dependency room to recover, while the first retry stays fast enough to hide a brief blip. Without a cap, the formula explodes: with base 100 ms the twentieth retry would wait about 14.5 hours.

### Jitter

If a thousand clients all fail at the same moment, plain backoff makes them all retry at exactly 100 ms, then 200 ms, and so on, in synchronised waves (the "thundering herd"). Jitter adds randomness. **Full jitter** picks the wait uniformly between 0 and the backoff ceiling; **equal jitter** keeps half the ceiling and randomises the other half; **decorrelated jitter** bases each wait on the previous one. All of them smear the load over time. AWS's widely cited analysis found full jitter does well on total work done, which is why it is a common default.

> **Key insight:** Backoff protects the *dependency* from one client; jitter protects it from *all clients at once*. You need both, and a cap so neither makes a single request wait forever.

### Retryable versus non-retryable

The most important decision is classification. A `400 pickup outside service area` will fail identically every time, so retrying only wastes time and quota. Make this explicit with exception types (`TransientException` versus `PermanentException`) or a predicate in the policy, not with string matching scattered across call sites. Grey areas need a deliberate decision: a `500` may be a bug (will repeat) or a crash (may not); a timeout on a write may mean it succeeded. If the server sends a `Retry-After` header with a `429` or `503`, it is telling you exactly how long to wait; respect it instead of your own backoff.

### Retries are only safe for idempotent operations

If the first attempt succeeded but its response was lost, a retry runs the operation twice. That is harmless for a read and dangerous for "charge card". Pair retries of writes with [Idempotency](#idempotency) keys that the client generates once and sends on every attempt.

> **Watch out:** A timeout does not mean "it failed"; it means "I don't know". Retrying a non-idempotent write after a timeout is the classic way to double-charge a customer.

### Retry amplification and budgets

Retries multiply. If the app, the API gateway and the booking service each make up to three attempts, one user tap can become 27 calls to the bottom service during the very outage that caused the errors. Two defences: retry at **one layer**, usually the one closest to the failing call, and use a **retry budget** that caps retries to a fraction of normal traffic (for example "retries may add at most 10% extra load"). When the budget is spent, fail fast. A [Circuit Breaker](#circuit-breaker) takes this further by stopping calls entirely once the failure rate is clearly high.

### Time budget, not just attempt count

Users care about total latency, not attempts. Each attempt needs its own [timeout](#timeouts), and the sum of attempts plus waits must fit the caller's deadline. A good retrier checks "is there enough time left for another attempt?" before sleeping. Otherwise you sleep 800 ms only to discover the caller gave up 500 ms ago.

### Where retries live

Synchronous retries in the request path should be short (well under a second or two in total). Longer recovery belongs in asynchronous retries: put the work on a queue, let a consumer retry with longer delays, and move it to a dead-letter queue after the final failure so a human or a repair job can look at it.

## How it works in code

### Before: the naive retry loop

```java
import java.util.*;

class DispatchApi {
    int calls = 0;
    String assignDriver(String rideId) {
        calls++;
        throw new IllegalArgumentException("400 pickup outside service area");
    }
}

public class Main {
    public static void main(String[] args) {
        DispatchApi api = new DispatchApi();
        String result = null;
        for (int i = 0; i < 5 && result == null; i++) {      // fixed count, no wait
            try { result = api.assignDriver("R-1"); }
            catch (Exception e) { System.out.println("retrying after: " + e.getMessage()); }
        }
        System.out.println("calls made: " + api.calls + ", result: " + result);
    }
}
```

```output
retrying after: 400 pickup outside service area
retrying after: 400 pickup outside service area
retrying after: 400 pickup outside service area
retrying after: 400 pickup outside service area
retrying after: 400 pickup outside service area
calls made: 5, result: null
```

It retries an error that can never succeed, never waits, swallows the final error (the caller gets `null`), and in production would turn a short outage into a self-inflicted denial of service.

### After: policy, retrier and an injectable sleeper

The design separates the policy (what and how long), the retrier (the loop) and the waiting (a `Sleeper`). Injecting the `Sleeper` and a seeded `Random` makes the behaviour fully testable: the demo records waits instead of sleeping, and the dispatch API fails according to a fixed script.

```java
import java.util.*;
import java.util.function.*;

class TransientException extends RuntimeException { TransientException(String m) { super(m); } }
class PermanentException extends RuntimeException { PermanentException(String m) { super(m); } }

interface Sleeper { void sleep(long millis); }

class RecordingSleeper implements Sleeper {           // test double: no real waiting
    final List<Long> waits = new ArrayList<>();
    public void sleep(long millis) { waits.add(millis); }
}

final class RetryPolicy {                              // immutable value object
    private final int maxAttempts; private final long baseMs, capMs;
    private final Predicate<Throwable> retryable;
    RetryPolicy(int maxAttempts, long baseMs, long capMs, Predicate<Throwable> retryable) {
        this.maxAttempts = maxAttempts; this.baseMs = baseMs; this.capMs = capMs; this.retryable = retryable;
    }
    int maxAttempts() { return maxAttempts; }
    Predicate<Throwable> retryable() { return retryable; }
    long ceiling(int attempt) { return Math.min(capMs, baseMs * (1L << (attempt - 1))); }
    // Exponential backoff with full jitter: random wait in [0, ceiling].
    long delayFor(int attempt, Random random) { return (long) (random.nextDouble() * (ceiling(attempt) + 1)); }
}

class Retrier {
    private final RetryPolicy policy; private final Sleeper sleeper; private final Random random;
    Retrier(RetryPolicy policy, Sleeper sleeper, Random random) {
        this.policy = policy; this.sleeper = sleeper; this.random = random;
    }
    <T> T call(Supplier<T> action) {
        for (int attempt = 1; ; attempt++) {
            try {
                return action.get();
            } catch (RuntimeException e) {
                boolean canRetry = policy.retryable().test(e) && attempt < policy.maxAttempts();
                System.out.println("  attempt " + attempt + " failed: " + e.getMessage() + (canRetry ? "" : " -> give up"));
                if (!canRetry) throw e;
                sleeper.sleep(policy.delayFor(attempt, random));
            }
        }
    }
}

class ScriptedDispatchApi {                            // fails according to a fixed script
    private final Deque<String> script;
    ScriptedDispatchApi(String... outcomes) { script = new ArrayDeque<>(Arrays.asList(outcomes)); }
    String assignDriver(String rideId) {
        String next = script.isEmpty() ? "ok" : script.poll();
        switch (next) {
            case "503": throw new TransientException("503 dispatch overloaded");
            case "timeout": throw new TransientException("read timed out");
            case "400": throw new PermanentException("400 pickup outside service area");
            default: return "driver-42 for " + rideId;
        }
    }
}

public class Main {
    static void run(String label, ScriptedDispatchApi api) {
        RecordingSleeper sleeper = new RecordingSleeper();
        RetryPolicy policy = new RetryPolicy(4, 100, 1_000, e -> e instanceof TransientException);
        Retrier retrier = new Retrier(policy, sleeper, new Random(7));
        System.out.println(label);
        try {
            System.out.println("  result: " + retrier.call(() -> api.assignDriver("R-1")));
        } catch (RuntimeException e) {
            System.out.println("  error surfaced: " + e.getClass().getSimpleName());
        }
        System.out.println("  waits(ms): " + sleeper.waits);
    }

    public static void main(String[] args) {
        run("Case 1: two transient failures, then success", new ScriptedDispatchApi("503", "timeout", "ok"));
        run("Case 2: permanent error, no retry", new ScriptedDispatchApi("400"));
        run("Case 3: always failing, attempts exhausted", new ScriptedDispatchApi("503", "503", "503", "503"));
        RetryPolicy p = new RetryPolicy(10, 100, 1_000, e -> true);
        StringBuilder ceilings = new StringBuilder();
        for (int a = 1; a <= 6; a++) ceilings.append(p.ceiling(a)).append(" ");
        System.out.println("backoff ceilings: " + ceilings.toString().trim());
    }
}
```

```output
Case 1: two transient failures, then success
  attempt 1 failed: 503 dispatch overloaded
  attempt 2 failed: read timed out
  result: driver-42 for R-1
  waits(ms): [73, 150]
Case 2: permanent error, no retry
  attempt 1 failed: 400 pickup outside service area -> give up
  error surfaced: PermanentException
  waits(ms): []
Case 3: always failing, attempts exhausted
  attempt 1 failed: 503 dispatch overloaded
  attempt 2 failed: 503 dispatch overloaded
  attempt 3 failed: 503 dispatch overloaded
  attempt 4 failed: 503 dispatch overloaded -> give up
  error surfaced: TransientException
  waits(ms): [73, 150, 139]
backoff ceilings: 100 200 400 800 1000 1000
```

Reading the output:

- **Case 1**: two transient failures, waits below the 100 ms and 200 ms ceilings, then success. The caller never sees the errors.
- **Case 2**: a permanent error surfaces immediately with zero waits.
- **Case 3**: four attempts in total, three waits, then the last transient error is rethrown unchanged so the caller can decide what to show.

The waits are identical on every run because the `Random` is seeded. In production you would pass `ThreadLocalRandom.current()` or an unseeded `Random`, and a `Sleeper` that calls `Thread.sleep` (and restores the interrupt flag if interrupted). Swapping backoff formulas is a natural place for the [Strategy](#strategy) pattern.

> **Interview tip:** Say out loud that the sleeper and random source are injected "so the retry logic is testable in milliseconds". Interviewers read this as a sign you have actually maintained retry code, because `Thread.sleep` inside business logic is the first thing that makes test suites slow.

## Diagram

```mermaid
flowchart TD
    A["Retrier.call: action.get()"] --> B{Succeeded?}
    B -- yes --> C[Return result]
    B -- no --> D{"policy.retryable test?"}
    D -- no --> E[Rethrow to caller]
    D -- yes --> F{"attempt less than maxAttempts?"}
    F -- no --> E
    F -- yes --> G["sleeper.sleep(policy.delayFor)"]
    G --> A
```

Each failure inside `Retrier.call` passes two gates, the policy's `retryable` predicate and the attempt limit, before the injected `Sleeper` waits a jittered `delayFor` and the action runs again.

## When to use it and when not to

| Retry when | Do not retry when |
|---|---|
| The error is transient: timeout, connection reset, 503, 429 | The error is deterministic: validation, auth, not found |
| The operation is idempotent, or protected by an idempotency key | The operation has side effects and no deduplication |
| A short delay fits inside the caller's deadline | The caller's deadline is already nearly spent; see [Timeouts](#timeouts) |
| The dependency usually recovers within seconds | The dependency is clearly down; a circuit breaker should stop calls instead |
| Only one layer in the call chain retries | Upstream layers already retry the same call |

Trade-off: retries raise success rate but also raise tail latency and load. Three attempts with 100 ms and 200 ms backoff ceilings can turn a 200 ms call into a 900 ms call in the worst case, and during an outage they add load exactly when the dependency can least afford it. Budgets and circuit breakers keep that under control.

## Real-world usage

- **Resilience4j** `Retry`: configured with `RetryConfig` (`maxAttempts`, `retryOnException`, `retryExceptions`, `ignoreExceptions`) and an `IntervalFunction` such as `IntervalFunction.ofExponentialRandomBackoff` for backoff with jitter. It is commonly combined with its `CircuitBreaker` and `TimeLimiter` modules.
- **JDK `ScheduledExecutorService`**: plain-Java services often schedule the next attempt with `schedule(task, delay, unit)` instead of sleeping, so a waiting retry does not hold a thread; the backoff formula stays the same.
- **Kafka producer**: the `retries` and `retry.backoff.ms` settings retry failed sends; with `enable.idempotence=true` the broker deduplicates retried batches, so retries do not create duplicates.
- **gRPC**: a service config `retryPolicy` declares `maxAttempts`, `initialBackoff`, `maxBackoff`, `backoffMultiplier` and `retryableStatusCodes` (for example `UNAVAILABLE`), so retries are classified by status code rather than by message.
- **AWS SDK for Java 2.x**: retries throttling and transient errors by default using exponential backoff with jitter, with configurable retry modes such as standard and adaptive.

## In an LLD interview

- **Notification service**: the `NotificationDispatcher` retries the SMS or email provider on `TransientException` with backoff, switches to a fallback provider after the budget is spent, and parks the message in a dead-letter store. A unique message ID prevents duplicate sends.
- **Payment flow in food delivery or cab booking**: `PaymentService.charge()` retries a gateway timeout only with the same idempotency key; a decline (`card declined`) is permanent and goes straight back to the user.
- **Rate limiter**: the client side of a rate-limited API handles `429` by honouring `Retry-After`, which is the natural follow-up after you design the limiter itself.

**What to say:** "I'd wrap the outbound call in a `Retrier` configured by a `RetryPolicy`: max three or four attempts, exponential backoff with full jitter and a cap, and a predicate that retries only transient errors such as timeouts, 503 and 429. Writes are retried only with an idempotency key so a lost response can't double-charge. Each attempt has its own timeout and the whole thing respects the caller's deadline. Only this layer retries, and a circuit breaker around it stops retrying when the dependency is clearly down."

Red flags interviewers notice:

- `while (true)` retry loops or retries without any wait.
- Retrying every exception, including `400` and `NullPointerException`.
- Retrying a payment or order creation with no deduplication story.
- No mention of jitter when many clients are involved.

## Common mistakes

- **Retrying everything**, including `400` and `NullPointerException`. Fix: classify errors explicitly with types or a predicate.
- **No jitter**, so all clients retry in synchronised bursts after an outage. Fix: full jitter on every wait.
- **Unbounded attempts or no cap on delay**, so a request hangs for minutes. Fix: a small attempt limit, a delay cap and a total time budget.
- **Retrying non-idempotent writes**, causing double charges or duplicate orders. Fix: idempotency keys or server-side deduplication.
- **Retrying at every layer**, multiplying load on the struggling service. Fix: retry at one layer and use a retry budget.
- **Swallowing the final error**, returning `null` after the last attempt. Fix: rethrow the last exception (or a wrapper with it as the cause).
- **Calling `Thread.sleep` directly inside the logic**, which makes tests slow and flaky. Fix: inject a sleeper or clock.

## Interview questions

**Q: Why use exponential backoff instead of a fixed delay?**
A fixed short delay keeps load high during an outage, and a fixed long delay makes recovery from brief blips slow. Exponential backoff retries quickly at first, then backs off as the failure persists, giving the dependency room to recover. A cap keeps each wait bounded.

**Q: What problem does jitter solve?**
Without it, many clients that failed together retry together, producing waves of traffic that can knock the service down again. Randomising the wait spreads retries over time. Full jitter, a random value between zero and the backoff ceiling, is a common choice.

**Q: How do you decide whether an error is retryable?**
Ask whether the same request could succeed later without any change. Timeouts, connection errors, `503` and `429` usually can; `400`, `401`, `403`, `404` and business rule failures cannot. Encode this in exception types or a predicate in the retry policy, not in string matching.

**Q: Is it safe to retry a payment request?**
Only if the server deduplicates it, typically with an idempotency key the client generates once and sends on every attempt. Otherwise a lost response followed by a retry can charge the customer twice.

**Q: How would you unit test retry logic without waiting?**
Inject the waiting mechanism (a `Sleeper` or clock) and replace it with a fake that records delays. Use a scripted fake dependency that fails a set number of times, and a seeded random source for jitter. Then assert on attempts and recorded waits.

**Q: How do retries interact with timeouts and circuit breakers?**
Each attempt needs its own timeout, and all attempts plus waits must fit in the caller's deadline. A circuit breaker sits around the retried call so that when the dependency is clearly down, calls fail fast instead of being retried pointlessly.

**Q: Follow-up: three services in a chain each make up to three attempts. What happens during an outage of the last one?**
Load multiplies: one user request can become up to 3 x 3 x 3 = 27 calls to the failing service, plus the latency of all those waits stacked up. Retry at one layer only, ideally nearest the failing call, propagate a deadline so upstream layers stop early, and cap retries with a budget.

**Q: Follow-up: the server returns 429 with Retry-After: 2. Your backoff says 200 ms. What do you do?**
Honour the server's hint and wait at least two seconds, because the server knows its own capacity. If two seconds exceeds the caller's remaining deadline, fail now with a clear error instead of sleeping. Never retry sooner than `Retry-After`, or you burn quota and may get blocked.

**Q: Follow-up: should a message queue consumer retry in-process or redeliver?**
Short in-process retries handle blips cheaply, but long waits block the partition or consumer thread. For longer recovery, let the broker redeliver with a delay (or route to a retry topic) and send the message to a dead-letter topic after the final attempt, so one poisoned message does not stall the rest.

## Practice

A food delivery app places orders through a restaurant partner API that is rate limited. On `429` it returns a `retryAfterMs` hint; on `503` it gives no hint. Write a retrier that honours the hint when present, otherwise uses capped exponential backoff (base 200 ms, cap 1 s, no jitter for this exercise), and stops when the next wait would exceed a total time budget of 2 seconds. Use a fake clock so the demo runs instantly and prints the timeline.

**Hint:** Before sleeping, compare `clock.now() + wait` with `start + budget`; let the exception carry the optional hint.

<details>
<summary>Show solution</summary>

`RateLimitedException` carries the server hint, and `delayFor` prefers it over the computed backoff. The `FakeClock` advances time on `sleep`, so the budget check is exact and deterministic. The first order succeeds after waiting 200 ms and then the server's 700 ms; the second gives up because the next wait would cross the 2 s budget.

```java
import java.util.*;
import java.util.function.*;

class RetryableException extends RuntimeException {
    final Long retryAfterMs;                          // null = no server hint
    RetryableException(String msg, Long retryAfterMs) { super(msg); this.retryAfterMs = retryAfterMs; }
}
class RateLimitedException extends RetryableException {
    RateLimitedException(long hint) { super("429 too many requests", hint); }
}
class UnavailableException extends RetryableException {
    UnavailableException() { super("503 unavailable", null); }
}

class FakeClock {
    private long now = 0;
    long now() { return now; }
    void sleep(long ms) { now += ms; }
}

class BudgetRetrier {
    private final FakeClock clock; private final long budgetMs, baseMs = 200, capMs = 1_000;
    BudgetRetrier(FakeClock clock, long budgetMs) { this.clock = clock; this.budgetMs = budgetMs; }

    long delayFor(int attempt, RetryableException e) {
        if (e.retryAfterMs != null) return e.retryAfterMs;   // the server knows best
        return Math.min(capMs, baseMs * (1L << (attempt - 1)));
    }

    <T> T call(Supplier<T> action) {
        long deadline = clock.now() + budgetMs;
        for (int attempt = 1; ; attempt++) {
            try {
                return action.get();
            } catch (RetryableException e) {
                long wait = delayFor(attempt, e);
                if (clock.now() + wait > deadline) {
                    System.out.println("  t=" + clock.now() + " " + e.getMessage() + ", wait " + wait + " exceeds budget -> give up");
                    throw e;
                }
                System.out.println("  t=" + clock.now() + " " + e.getMessage() + ", waiting " + wait);
                clock.sleep(wait);
            }
        }
    }
}

class PartnerApi {
    private final Deque<Supplier<RuntimeException>> script;
    PartnerApi(List<Supplier<RuntimeException>> failures) { script = new ArrayDeque<>(failures); }
    String placeOrder(String id) {
        if (!script.isEmpty()) throw script.poll().get();
        return "accepted " + id;
    }
}

public class Main {
    static void order(String id, List<Supplier<RuntimeException>> failures) {
        FakeClock clock = new FakeClock();
        BudgetRetrier retrier = new BudgetRetrier(clock, 2_000);
        PartnerApi api = new PartnerApi(failures);
        System.out.println(id + ":");
        try {
            String result = retrier.call(() -> api.placeOrder(id));
            System.out.println("  t=" + clock.now() + " " + result);
        } catch (RetryableException e) {
            System.out.println("  failed after " + clock.now() + " ms: " + e.getMessage());
        }
    }

    public static void main(String[] args) {
        order("ORD-1", Arrays.<Supplier<RuntimeException>>asList(UnavailableException::new, () -> new RateLimitedException(700)));
        order("ORD-2", Arrays.<Supplier<RuntimeException>>asList(UnavailableException::new, UnavailableException::new,
                UnavailableException::new, () -> new RateLimitedException(1_500)));
    }
}
```

```output
ORD-1:
  t=0 503 unavailable, waiting 200
  t=200 429 too many requests, waiting 700
  t=900 accepted ORD-1
ORD-2:
  t=0 503 unavailable, waiting 200
  t=200 503 unavailable, waiting 400
  t=600 503 unavailable, waiting 800
  t=1400 429 too many requests, wait 1500 exceeds budget -> give up
  failed after 1400 ms: 429 too many requests
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Retry only transient errors | Timeouts, 503, 429; never 400/401/403/404 |
| Max attempts | Small and explicit; say whether it includes the first call |
| Backoff | `base * 2^(n-1)`, always capped |
| Jitter | Randomise waits to avoid the thundering herd; full jitter is a good default |
| Budget | Attempts plus waits must fit the caller's deadline |
| Side effects | Retry writes only with idempotency keys |
| One layer | Avoid multiplying retries across the call chain; use retry budgets |
| Testing | Inject sleeper or clock and a seeded random |

## Quiz

```quiz
[
  {"q": "With base 100 ms, multiplier 2 and cap 500 ms, what is the backoff ceiling before the 4th retry?", "options": ["400 ms", "800 ms", "500 ms", "100 ms"], "answer": 2, "why": "The uncapped value is 800 ms, but the cap limits it to 500 ms."},
  {"q": "Which response should normally NOT be retried?", "options": ["503 Service Unavailable", "429 Too Many Requests", "Connection reset", "400 Bad Request"], "answer": 3, "why": "A malformed or invalid request will fail the same way every time."},
  {"q": "What is the main purpose of jitter?", "options": ["Spread retries from many clients so they do not arrive together", "Make each retry faster", "Reduce the number of attempts", "Guarantee the request succeeds"], "answer": 0, "why": "Randomised waits prevent synchronised retry storms."},
  {"q": "A create-order call times out. What makes retrying it safe?", "options": ["A longer timeout on the retry", "Sending the same idempotency key so the server can deduplicate", "Adding jitter to the wait", "Retrying exactly once"], "answer": 1, "why": "A timeout may hide a success; only deduplication prevents a duplicate order."},
  {"q": "The gateway, the API and the repository each retry 3 attempts. How many calls can reach the database for one request during an outage?", "options": ["3", "9", "6", "27"], "answer": 3, "why": "Retries multiply across layers: 3 x 3 x 3 = 27, which is why only one layer should retry."}
]
```
