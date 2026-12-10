---
title: Circuit Breaker
importance: High
minutes: 19
summary: How a circuit breaker stops calls to a failing dependency with a closed, open and half-open state machine, and how to tune, test and compose it.
---

> **In one line:** A circuit breaker wraps calls to a dependency, counts failures, and after too many it "opens" to reject calls instantly for a cool-down period before letting a trial call test whether the dependency has recovered.

> **Analogy:** The breaker in your home's fuse box trips when a faulty kettle shorts, cutting power before the wiring catches fire; after fixing the kettle you flip it back on and see whether it holds. A software breaker does the same for a failing service. Where the analogy breaks: an electrical breaker needs a human to reset it, while a software breaker resets itself by sending a few trial calls after a cool-down (the half-open state).

A notification service sends OTP messages through an external SMS gateway. During a gateway outage every send takes two seconds to time out, retries make it six, and the service's thread pool fills with doomed calls. Meanwhile email and push notifications, which share the same pool, also stall. What the service needs is a component that notices "this gateway is down", stops calling it for a while, fails those sends instantly (so they can be queued or routed elsewhere), and then carefully checks whether the gateway is back. That component is a circuit breaker.

## The idea

The breaker is a small [State](#state) machine with three states.

| State | Calls | Moves to | When |
|---|---|---|---|
| **Closed** | Pass through; outcomes are recorded | Open | Failures reach a threshold |
| **Open** | Rejected immediately; the dependency is not called | Half-open | The open duration (cool-down) has passed |
| **Half-open** | A limited number of trial calls pass through | Closed or Open | Trials succeed -> Closed; a trial fails -> Open again |

### Parameters that matter

- **Failure threshold**: consecutive failures (simple) or a failure rate over a sliding window, such as "50% of the last 20 calls" (more robust under mixed traffic).
- **Minimum number of calls**: the window must contain enough calls before the rate means anything; otherwise one failure out of one call is "100%".
- **Window type**: count-based (last N calls) or time-based (calls in the last N seconds). Count-based is simpler; time-based behaves better when traffic varies wildly between day and night.
- **Open duration**: how long to wait before testing again. Too short and you hammer a recovering service; too long and you reject traffic after it is healthy.
- **Half-open permits**: how many trial calls to allow, often one or a handful. Everyone else is still rejected during the trial.
- **What counts as failure**: exceptions and timeouts from the dependency, yes. A `400` caused by bad input, no; it says nothing about the dependency's health. Slow calls can count too: a dependency answering in 5 s is effectively down for a user-facing request.

> **Key insight:** A circuit breaker is a *shared memory of recent failures*. A timeout protects one request; a breaker lets request number 1,000 benefit from what requests 1 to 999 already learned, and skip the wait entirely.

### Why it helps

1. **Protects the caller**: rejected calls cost microseconds, not seconds, so threads and connections stay free.
2. **Protects the dependency**: a struggling service gets breathing room instead of a flood of retries.
3. **Enables fallbacks**: an open breaker is a clear, fast signal to use a cache, a secondary provider, or a queue.
4. **Makes failure visible**: a state change from closed to open is a precise, alertable event.

### Scope: one breaker per what?

A breaker's state is only meaningful for one failure domain. Scope it per dependency, and often per endpoint or per host: if the SMS gateway's "send" endpoint is down but its "status" endpoint is fine, one shared breaker would block both. In multi-tenant systems a breaker per tenant's upstream can stop one tenant's broken integration from blocking others. The opposite mistake, one breaker per request, records nothing useful.

### Relation to neighbouring patterns

- **[Timeouts](#timeouts)** turn hangs into failures the breaker can count; without them, a hung call never registers.
- **[Retry Mechanisms](#retry-mechanisms)** handle short blips; the breaker handles outages and stops retries from amplifying them. An open-circuit rejection must be non-retryable.
- **Bulkheads** limit how many concurrent calls one dependency may use (a separate pool or semaphore), so even before the breaker opens, one slow dependency cannot eat every thread.
- **Fallbacks** decide what to return when the call is rejected or fails.

> **Watch out:** Breakers are local by default: each instance of your service has its own state, so ten pods need ten sets of failures before all of them open. That is usually fine and even desirable (no shared state to fail), but say it out loud if an interviewer asks how fast the fleet reacts.

Michael Nygard's book *Release It!* popularised the pattern for software. In Java, Netflix Hystrix was the well-known early library and has been in maintenance mode since 2018; today Resilience4j is the common choice.

## How it works in code

### Before: every call waits for the full timeout

Without a breaker, each send to the dead gateway costs the full two-second timeout (modelled with a fake clock), and every one reaches the gateway.

```java
class FakeClock { long now; void advance(long ms) { now += ms; } }

class SmsGateway {
    private final FakeClock clock; int calls;
    SmsGateway(FakeClock clock) { this.clock = clock; }
    String send(String to) {
        calls++;
        clock.advance(2_000);                         // waits the full timeout, then fails
        throw new IllegalStateException("gateway timeout after 2000ms");
    }
}

public class Main {
    public static void main(String[] args) {
        FakeClock clock = new FakeClock();
        SmsGateway gateway = new SmsGateway(clock);
        int failed = 0;
        for (int i = 0; i < 8; i++) {
            try { gateway.send("+91-98xxxx0001"); }
            catch (IllegalStateException e) { failed++; }
        }
        System.out.println("failed sends: " + failed);
        System.out.println("gateway calls: " + gateway.calls);
        System.out.println("thread time spent waiting: " + clock.now + "ms");
    }
}
```

```output
failed sends: 8
gateway calls: 8
thread time spent waiting: 16000ms
```

Eight sends burn sixteen seconds of thread time and pile load onto a gateway that is already down. Multiply by thousands of OTP requests and the notification service's pool is gone.

### After: a breaker with an injectable clock

The clock is an interface so tests can move time forward instantly. The script fails three times, sees fast rejections, has one failed trial, and then recovers.

```java
import java.util.function.*;

interface Clock { long nowMs(); }
class FakeClock implements Clock {
    long now; public long nowMs() { return now; } void advance(long ms) { now += ms; }
}

class CircuitOpenException extends RuntimeException {
    CircuitOpenException(long retryInMs) { super("circuit open, retry in " + retryInMs + "ms"); }
}

class CircuitBreaker {
    enum State { CLOSED, OPEN, HALF_OPEN }
    private final int failureThreshold; private final long openMs; private final Clock clock;
    private State state = State.CLOSED;
    private int consecutiveFailures; private long openedAt;

    CircuitBreaker(int failureThreshold, long openMs, Clock clock) {
        this.failureThreshold = failureThreshold; this.openMs = openMs; this.clock = clock;
    }

    // Single-threaded demo; see "Making it production ready" for thread safety.
    <T> T call(Supplier<T> action) {
        if (state == State.OPEN) {
            long waited = clock.nowMs() - openedAt;
            if (waited < openMs) throw new CircuitOpenException(openMs - waited);   // fail fast
            transition(State.HALF_OPEN);                                              // allow one trial
        }
        try {
            T result = action.get();
            onSuccess();
            return result;
        } catch (RuntimeException e) {
            onFailure();
            throw e;
        }
    }
    private void onSuccess() {
        consecutiveFailures = 0;
        if (state == State.HALF_OPEN) transition(State.CLOSED);
    }
    private void onFailure() {
        consecutiveFailures++;
        if (state == State.HALF_OPEN || consecutiveFailures >= failureThreshold) {
            openedAt = clock.nowMs();
            transition(State.OPEN);
        }
    }
    private void transition(State next) {
        System.out.println("    [breaker] " + state + " -> " + next);
        state = next;
    }
    State state() { return state; }
}

class SmsGateway {
    boolean healthy = false; int calls;
    String send(String to) {
        calls++;
        if (!healthy) throw new IllegalStateException("gateway 500");
        return "sent to " + to;
    }
}

public class Main {
    public static void main(String[] args) {
        FakeClock clock = new FakeClock();
        SmsGateway gateway = new SmsGateway();
        CircuitBreaker breaker = new CircuitBreaker(3, 10_000, clock);

        String[] plan = {"t=0", "t=0", "t=0", "t=0", "t=5000", "t=10000 still down", "t=20000 recovered", "t=20000"};
        long[] advance = {0, 0, 0, 0, 5_000, 5_000, 10_000, 0};
        for (int i = 0; i < plan.length; i++) {
            clock.advance(advance[i]);
            if (i == 6) gateway.healthy = true;
            try {
                System.out.println(plan[i] + ": " + breaker.call(() -> gateway.send("+91-98xxxx0001")));
            } catch (RuntimeException e) {
                System.out.println(plan[i] + ": " + e.getMessage() + "  -> queue SMS for later");
            }
        }
        System.out.println("final state " + breaker.state() + ", gateway actually called " + gateway.calls + " times");
    }
}
```

```output
t=0: gateway 500  -> queue SMS for later
t=0: gateway 500  -> queue SMS for later
    [breaker] CLOSED -> OPEN
t=0: gateway 500  -> queue SMS for later
t=0: circuit open, retry in 10000ms  -> queue SMS for later
t=5000: circuit open, retry in 5000ms  -> queue SMS for later
    [breaker] OPEN -> HALF_OPEN
    [breaker] HALF_OPEN -> OPEN
t=10000 still down: gateway 500  -> queue SMS for later
    [breaker] OPEN -> HALF_OPEN
    [breaker] HALF_OPEN -> CLOSED
t=20000 recovered: sent to +91-98xxxx0001
t=20000: sent to +91-98xxxx0001
final state CLOSED, gateway actually called 6 times
```

Walking through it:

- The first three calls reach the gateway and fail; the third hits the threshold and opens the breaker.
- At t=0 and t=5000 calls are rejected without touching the gateway. The message tells the caller how long to wait.
- At t=10000 the cool-down has passed, one trial call goes through, fails, and the breaker re-opens with a fresh timer.
- At t=20000 the trial succeeds and the breaker closes; normal traffic resumes.
- Of eight send attempts, only six reached the gateway. In a real outage with thousands of requests per second, almost all of them are rejected in microseconds.

Note that the breaker moves from open to half-open lazily, on the next call after the cool-down, rather than with a background timer. That is simpler and is also how Resilience4j behaves by default.

### Making it production ready

The demo is single-threaded for clarity. A thread-safe breaker should:

- **Never hold a lock while calling the dependency.** Guard only state reads and transitions, for example with an `AtomicReference<State>` and compare-and-set, or a short `synchronized` block around bookkeeping.
- **Limit half-open trials** with a permit counter, so a burst of requests at the end of the cool-down does not all go through at once.
- **Use a sliding window** of recent outcomes (count-based or time-based) instead of a single consecutive-failures counter, so one success amid many failures does not hide a real problem.
- **Publish state changes** to metrics and logs; an opened breaker is an important operational event. See [Monitoring Hooks](#monitoring-hooks).

Structurally, the breaker is usually applied as a [Decorator](#decorator) or [Proxy](#proxy) around a client interface, so business code keeps calling `smsClient.send(...)` and does not know a breaker exists.

> **Interview tip:** Name the composition order explicitly: "timeout on each attempt, retry around that, circuit breaker around the retries, fallback outermost". Then add that `CircuitOpenException` is classified as non-retryable by any retry layer further out. Some teams put the retry outside the breaker instead (Resilience4j's default annotation order does this) so every attempt is counted; that also works as long as the retry treats the open-circuit rejection as non-retryable. Stating an order and explaining why is one of the most common follow-ups.

## Diagram

```mermaid
stateDiagram-v2
    [*] --> CLOSED
    CLOSED --> CLOSED : onSuccess resets consecutiveFailures
    CLOSED --> OPEN : onFailure reaches failureThreshold
    OPEN --> OPEN : call() throws CircuitOpenException
    OPEN --> HALF_OPEN : next call() after openMs elapsed
    HALF_OPEN --> CLOSED : trial onSuccess
    HALF_OPEN --> OPEN : trial onFailure restarts timer
```

These are exactly the transitions of `CircuitBreaker.State` in the code: `onFailure` opens the breaker at the threshold, `call()` rejects with `CircuitOpenException` until `openMs` has passed, and the single half-open trial decides between closing and re-opening.

## When to use it and when not to

| Use a circuit breaker when | Skip it when |
|---|---|
| Calling remote services that can fail or slow down as a whole | The call is in-process and cannot "go down" |
| A fallback exists: cache, secondary provider, queue for later | There is no fallback and every caller fails anyway; a timeout may be enough |
| Many requests share the same dependency, so one outage can exhaust pools | Traffic is so low that a window never fills enough to decide |
| You want to give a failing dependency room to recover | Failures are per-request (bad input), not systemic |

Trade-offs: during the open period, some requests that would have succeeded are rejected, which is the price of protecting everything else. Thresholds that are too sensitive cause flapping between states; too lenient and the breaker opens only after the damage is done. Breakers also add configuration per dependency that someone must tune with real metrics.

## Real-world usage

- **Resilience4j `CircuitBreaker`**: configured with `CircuitBreakerConfig` (`failureRateThreshold`, `slowCallRateThreshold`, `slowCallDurationThreshold`, `slidingWindowType` of `COUNT_BASED` or `TIME_BASED`, `minimumNumberOfCalls`, `waitDurationInOpenState`, `permittedNumberOfCallsInHalfOpenState`, `recordExceptions` and `ignoreExceptions`). Rejected calls throw `CallNotPermittedException`, and besides the three classic states it has special `DISABLED` and `FORCED_OPEN` states for operations.
- **Resilience4j in plain Java**: no container is needed; `CircuitBreaker.decorateSupplier(breaker, supplier)` wraps any `Supplier`, and `breaker.getEventPublisher().onStateTransition(...)` lets you log or count state changes. Its 1.x line runs on Java 8.
- **Hand-rolled breakers**: many Java 8 services keep a small breaker per dependency, like the one in this article: a state enum, a failure counter or window, and an injected clock, a few dozen lines that are easy to test.
- **Service meshes**: Envoy (used by Istio) calls its connection and pending-request limits "circuit breaking" and adds outlier detection that temporarily ejects failing hosts, the same idea applied per host at the network layer.
- **Netflix Hystrix**: the library that made the pattern mainstream on the JVM, now in maintenance mode; Netflix itself recommends Resilience4j for new projects.

## In an LLD interview

- **Notification service**: each channel provider (`SmsProvider`, `EmailProvider`) is wrapped by its own breaker; when the primary SMS breaker is open, the `NotificationDispatcher` routes to a secondary provider or queues the message.
- **Payment flow in food delivery or BookMyShow**: a breaker per payment gateway lets the `PaymentRouter` fail over to another gateway, and the open state is shown to users as "pay by another method" instead of a 30-second spinner.
- **Cab booking or maps integration**: the ETA or surge-pricing dependency is wrapped so that, when it is down, the app shows a default ETA or base fare rather than blocking booking.

**What to say:** "I'd wrap each external dependency's client in a circuit breaker implemented as a decorator over the same interface. It records failures and slow calls over a sliding window, opens when the failure rate crosses a threshold with a minimum number of calls, rejects instantly while open, and after a cool-down lets a few trial calls through in half-open. Only dependency failures count, not client errors. The breaker sits outside the retry logic, its rejection is non-retryable, and the caller has a fallback such as a secondary provider or a queue."

Red flags interviewers notice:

- One global breaker for all dependencies.
- No fallback: the breaker opens and the user just sees a different error.
- Counting validation errors as failures.
- Retrying `CircuitOpenException` in a loop.

## Common mistakes

- **Counting client errors as failures**: validation errors open the breaker even though the dependency is healthy. Fix: record only dependency errors and timeouts.
- **One breaker for everything**: a shared breaker lets one bad endpoint block unrelated ones. Fix: scope per dependency, often per endpoint.
- **Letting all requests through in half-open**: a recovering service is hit by the full backlog and falls over again. Fix: a small number of permits.
- **Holding a lock around the remote call**, serialising all traffic through the breaker. Fix: lock only the bookkeeping.
- **Using `System.currentTimeMillis()` directly**, which makes the state machine hard to test. Fix: inject a clock.
- **No visibility**: if state changes are not logged or measured, nobody knows the breaker opened. Fix: emit an event and a metric on every transition.
- **Breaker without timeouts**: hung calls never complete, so they are never counted. Fix: always pair with a timeout.

## Interview questions

**Q: What are the three states of a circuit breaker, and how does it move between them?**
Closed lets calls through and records outcomes. Open rejects calls immediately for a cool-down period. Half-open lets a limited number of trial calls through: success closes the breaker, failure re-opens it with a fresh timer.

**Q: How is a circuit breaker different from a retry?**
A retry tries the same request again, hoping a transient error has passed. A circuit breaker stops making requests altogether when the dependency looks unhealthy. They complement each other: retries handle blips, and the breaker handles outages and stops retries from making them worse.

**Q: What should the caller do when the circuit is open?**
Use a fallback: cached data, a default, a secondary provider, or queue the work for later. If none exists, fail fast with a clear error such as `503`, ideally including when to retry.

**Q: Why use a failure rate over a sliding window instead of consecutive failures?**
Under real traffic, successes and failures interleave, so a consecutive counter may keep resetting while half the calls fail. A rate over the last N calls or seconds reflects actual health, and a minimum number of calls avoids opening on tiny samples.

**Q: How would you test a circuit breaker?**
Inject a fake clock and a fake dependency whose success or failure you control. Drive it through the transitions, advance the clock past the open duration, and assert on the state and the number of calls that reached the dependency. No real sleeping is needed.

**Q: Where would you place the breaker in your design?**
Around the client for one dependency, as a decorator or proxy implementing the same interface, so business code is unaware of it. Thresholds belong to that dependency's configuration, not to the business logic.

**Q: Follow-up: 200 requests arrive the instant the cool-down ends. What happens in the half-open state?**
Only the permitted number of trial calls (say one or five) reach the dependency; the rest are still rejected fast. A thread-safe implementation hands out those permits atomically, for example with a compare-and-set or a semaphore, so a race does not let all 200 through and knock the recovering service over again.

**Q: Follow-up: should slow calls open the breaker even if they eventually succeed?**
Often yes. A dependency answering in 5 s holds caller threads as surely as one that fails, so libraries such as Resilience4j let you treat calls slower than a threshold as "slow" and open on a slow-call rate. The threshold should be below the caller's timeout so the breaker reacts before timeouts pile up.

**Q: Follow-up: you run 20 instances of the service. Do they share breaker state?**
Usually not; each instance keeps its own state in memory, which avoids a shared dependency that could itself fail. The fleet therefore reacts slightly more slowly, since each instance must see its own failures, but with real traffic that takes seconds. Shared state is rarely worth its complexity.

## Practice

A food delivery app charges customers through a primary payment gateway and can fail over to a secondary one. Implement a count-based sliding-window breaker for the primary: keep the outcomes of the last 5 calls, require at least 5 recorded calls, and open when 60% or more of them failed. While it is open, the `PaymentRouter` should send payments to the secondary gateway. Drive it with a scripted sequence of primary outcomes and print which gateway handled each payment.

**Hint:** Store outcomes in an `ArrayDeque<Boolean>` capped at 5 and compute the failure rate after each call; clear it when the breaker opens.

<details>
<summary>Show solution</summary>

`WindowBreaker` records each outcome in a fixed-size window and opens when the failure rate reaches the threshold with enough samples. Note that a lone success between failures does not reset it, unlike a consecutive counter. The router asks `allowRequest()` before calling the primary, so rejected payments go straight to the secondary without waiting. Half-open is omitted to keep the exercise focused; the article's breaker shows it.

```java
import java.util.*;

class WindowBreaker {
    private final int size, minCalls; private final double threshold;
    private final ArrayDeque<Boolean> window = new ArrayDeque<>();   // true = failure
    private boolean open;
    WindowBreaker(int size, int minCalls, double threshold) {
        this.size = size; this.minCalls = minCalls; this.threshold = threshold;
    }
    boolean allowRequest() { return !open; }
    void record(boolean failed) {
        if (window.size() == size) window.removeFirst();
        window.addLast(failed);
        long failures = window.stream().filter(f -> f).count();
        double rate = (double) failures / window.size();
        if (window.size() >= minCalls && rate >= threshold) {
            open = true;
            System.out.printf("    [breaker] OPEN at failure rate %.0f%% over last %d calls%n", rate * 100, window.size());
            window.clear();
        }
    }
}

class ScriptedGateway {
    private final String name; private final Deque<Boolean> failures;
    ScriptedGateway(String name, Boolean... script) { this.name = name; failures = new ArrayDeque<>(Arrays.asList(script)); }
    String charge(String orderId) {
        boolean fail = !failures.isEmpty() && failures.poll();
        if (fail) throw new IllegalStateException(name + " 502");
        return name + " charged " + orderId;
    }
}

class PaymentRouter {
    private final ScriptedGateway primary, secondary; private final WindowBreaker breaker;
    PaymentRouter(ScriptedGateway primary, ScriptedGateway secondary, WindowBreaker breaker) {
        this.primary = primary; this.secondary = secondary; this.breaker = breaker;
    }
    String pay(String orderId) {
        if (breaker.allowRequest()) {
            try {
                String r = primary.charge(orderId);
                breaker.record(false);
                return r;
            } catch (IllegalStateException e) {
                breaker.record(true);
                return secondary.charge(orderId) + " (primary failed: " + e.getMessage() + ")";
            }
        }
        return secondary.charge(orderId) + " (primary circuit open)";
    }
}

public class Main {
    public static void main(String[] args) {
        ScriptedGateway primary = new ScriptedGateway("primary", false, true, false, true, true);
        ScriptedGateway secondary = new ScriptedGateway("secondary");
        PaymentRouter router = new PaymentRouter(primary, secondary, new WindowBreaker(5, 5, 0.6));
        for (int i = 1; i <= 8; i++) System.out.println("ORD-" + i + ": " + router.pay("ORD-" + i));
    }
}
```

```output
ORD-1: primary charged ORD-1
ORD-2: secondary charged ORD-2 (primary failed: primary 502)
ORD-3: primary charged ORD-3
ORD-4: secondary charged ORD-4 (primary failed: primary 502)
    [breaker] OPEN at failure rate 60% over last 5 calls
ORD-5: secondary charged ORD-5 (primary failed: primary 502)
ORD-6: secondary charged ORD-6 (primary circuit open)
ORD-7: secondary charged ORD-7 (primary circuit open)
ORD-8: secondary charged ORD-8 (primary circuit open)
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| States | Closed, Open, Half-open |
| Closed -> Open | Failure threshold or failure rate reached, with a minimum number of calls |
| Open -> Half-open | Cool-down elapsed (checked lazily on the next call) |
| Half-open | Few trial calls; success closes, failure re-opens |
| Counts as failure | Dependency errors, timeouts and optionally slow calls; not bad input |
| Scope | One breaker per dependency or endpoint, not global |
| Composition | Timeout inside retry inside breaker; open-circuit rejection is non-retryable |
| Libraries | Resilience4j today; Hystrix is in maintenance mode |

## Quiz

```quiz
[
  {"q": "In the half-open state, what happens if the trial call fails?", "options": ["The breaker closes", "The breaker opens again and restarts the cool-down", "The breaker stays half-open forever", "All queued calls are sent"], "answer": 1, "why": "A failed trial shows the dependency is still unhealthy, so the breaker returns to open."},
  {"q": "Which error should usually NOT count towards opening the breaker?", "options": ["Connection refused", "Read timeout", "400 Bad Request from invalid user input", "500 Internal Server Error"], "answer": 2, "why": "Bad input says nothing about the dependency's health."},
  {"q": "What is the main benefit of rejecting calls while the circuit is open?", "options": ["Callers fail fast and the failing dependency gets time to recover", "Requests are guaranteed to succeed later", "It removes the need for timeouts", "It makes calls idempotent"], "answer": 0, "why": "Fast rejection frees caller resources and stops flooding the struggling service."},
  {"q": "A breaker opens after 50% failures with minimumNumberOfCalls = 10. The first call of the day fails. What happens?", "options": ["The breaker opens because the failure rate is 100%", "The breaker goes half-open", "The call is retried automatically", "Nothing; the window has too few calls to evaluate"], "answer": 3, "why": "The minimum number of calls prevents a decision on a tiny sample."},
  {"q": "How should a retry policy treat a CircuitOpenException?", "options": ["Retry with exponential backoff", "As non-retryable, fail fast or use the fallback", "Retry immediately once", "Retry until the circuit closes"], "answer": 1, "why": "Retrying a rejection only adds load and latency; the open circuit already says the dependency is down."}
]
```
