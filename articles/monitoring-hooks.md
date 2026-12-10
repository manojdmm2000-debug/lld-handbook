---
title: Monitoring Hooks
importance: Medium
minutes: 19
summary: How to expose extension points that report attempts, outcomes, latency and state changes to metrics, alerts and tracing without tangling business code.
---

> **In one line:** Monitoring hooks are deliberate extension points where a component announces what just happened (attempt, success, failure, latency, state change) so metrics, alerts and tracing can plug in without the component knowing about them.

> **Analogy:** Modern cars have a standard diagnostic port under the dashboard. The engine reports its readings there, and any mechanic can plug in whatever scanner they own without opening the engine or rewiring it. Monitoring hooks are that port for your component. Where it breaks down: the car's port is read on demand, while a hook pushes every event as it happens, so a slow or broken "scanner" can hurt the engine unless you isolate it.

A movie ticket service works fine in testing. In production, the product manager asks how many bookings fail because shows are sold out, and the on-call engineer asks why the p99 latency doubled last Friday. Nobody can answer, because the booking code only returns `true` or `false`. The tempting fix is to sprinkle `metrics.increment(...)` and `if (failures > 5) pager.alert()` throughout `TicketService`, which soon becomes more monitoring code than booking code, and one day a bug in that monitoring code fails real bookings. Monitoring hooks keep the booking logic clean and still make every important event observable.

## The idea

A hook is an interface the component calls at well-defined moments. Listeners implement it to do whatever they need: increment counters, record timings, raise alerts, start and end trace spans, send audit events. This is the [Observer](#observer) pattern applied to operational visibility, and it is a textbook use of the [Open/Closed Principle (OCP)](#open-closed-principle-ocp): new kinds of monitoring are added as new listeners, not as edits to the component.

### What to emit

Three well-known checklists help decide which events matter:

- **RED** for request-driven services: **R**ate (requests per second), **E**rrors (failures, by reason), **D**uration (latency distribution).
- **USE** for resources such as pools, queues and CPUs: **U**tilisation, **S**aturation (work waiting), **E**rrors.
- **Four golden signals** from Google's SRE book: latency, traffic, errors and saturation.

| Hook event | Typical listener use |
|---|---|
| `onAttempt` | Request rate counter, start a trace span |
| `onSuccess(latency)` | Success counter, latency timer or histogram |
| `onFailure(reason, latency)` | Error counter tagged by reason, alerting |
| `onStateChange(from, to)` | Breaker or pool state gauge, audit log |
| `onQueueDepth(n)` | Saturation gauge |

Emit attempts, not just outcomes: an error *ratio* needs a denominator, and "zero failures" is meaningless if there were also zero attempts because the service is down.

### Metric types and why percentiles are tricky

Listeners usually write to four kinds of meter. A **counter** only goes up (bookings, failures). A **gauge** is a current value that goes up and down (seats left, queue depth). A **timer** or **histogram** records a distribution of durations or sizes. Percentiles such as p99 are the subtle part: a p99 computed inside each instance cannot be averaged across instances to get a fleet p99. Histograms with shared bucket boundaries can be merged, which is why systems like Prometheus compute percentiles from aggregated buckets at query time.

> **Key insight:** Averages hide pain. A booking API with 50 ms average latency can still make 1 in 100 users wait 3 seconds. Record durations as distributions and alert on high percentiles or on the error ratio, which are closer to what users feel.

### Cardinality: the hidden cost of tags

Each distinct combination of metric name and tag values is a separate time series. Tags like `reason=sold_out` or `outcome=success` have a handful of values; tags like `userId` or `bookingId` have millions and can overload the metrics system and its bill. Keep tag values bounded and put high-cardinality identifiers in logs or traces instead (see [Logging Design](#logging-design)).

### Design rules for hooks

- **Fire and forget**: hooks must not change the result of the business operation.
- **Isolate failures**: a bug in one listener must not fail the booking or stop other listeners.
- **Be cheap**: hooks run on the request path; heavy work (network calls) should be buffered and done asynchronously by the listener, with a bounded buffer that drops rather than blocks.
- **Pass facts, not formatting**: give listeners typed data (show, reason, latency) and let each decide how to record it.
- **Inject a clock** so latency is measured in one place and is testable; for real elapsed time use `System.nanoTime()`, not wall-clock time.
- **Default methods** on the hook interface let listeners implement only the events they care about, and let the interface grow without breaking existing listeners.

> **Watch out:** An alert listener that pages on "2 failures in a row" is fine for a demo but noisy in production. Real alerting usually lives in the monitoring system as rules over metrics (error ratio above 5% for 5 minutes), with the component only emitting the facts.

### Hooks, decorators, aspects and auto-instrumentation

There are four ways to add monitoring, and interviewers like candidates who can compare them. A **[Decorator](#decorator)** wraps the component's interface and times each call; it is great for generic calls-and-duration metrics but cannot see inside. An **aspect** or dynamic proxy (in plain Java, a `java.lang.reflect.Proxy` around the interface) does the same generically for many classes at once. **Auto-instrumentation** such as the OpenTelemetry Java agent instruments well-known libraries (HTTP clients, JDBC) with no code at all. **Hooks** are the only option that exposes internal knowledge: the failure reason, a breaker's state transition, a cache eviction. Reusable components should offer hooks; applications often combine all four.

### Push versus pull

Hooks push events into listeners. What happens next differs by back end: Prometheus *pulls* (scrapes) aggregated metrics from an HTTP endpoint at a fixed interval (often 15 to 60 seconds), while StatsD-style or OTLP exporters *push* them. The hook design is the same either way, which is exactly the point of keeping the component vendor-neutral.

## How it works in code

### Before: monitoring tangled into business logic

```java
import java.util.*;

class TicketService {
    private final Map<String, Integer> seats = new HashMap<>(Collections.singletonMap("Dune-7PM", 4));
    int attempts, failures;
    final List<String> analyticsEvents = null;               // misconfigured analytics client

    boolean book(String show, int n) {
        attempts++;                                          // metrics mixed into booking code
        int left = seats.getOrDefault(show, 0);
        if (left < n) {
            failures++;
            if (failures >= 2) System.out.println("  PAGE ON-CALL: failures=" + failures);
            return false;
        }
        seats.put(show, left - n);
        analyticsEvents.add("booked " + show);               // monitoring bug breaks the booking
        return true;
    }
}

public class Main {
    public static void main(String[] args) {
        TicketService service = new TicketService();
        for (int n : new int[] {3, 2, 2}) {
            try {
                System.out.println("book " + n + " -> " + service.book("Dune-7PM", n));
            } catch (NullPointerException e) {
                System.out.println("book " + n + " -> crashed by analytics code");
            }
        }
        System.out.println("attempts=" + service.attempts + " failures=" + service.failures);
    }
}
```

```output
book 3 -> crashed by analytics code
book 2 -> false
  PAGE ON-CALL: failures=2
book 2 -> false
attempts=3 failures=2
```

The first booking took the seats and then crashed in analytics code, so the user saw an error for a booking that actually happened. Later requests are refused because only one seat is left, the crash is invisible in the counters (it is neither a failure nor a success, so `failures=2` are both sold-out), and the alert logic is welded into the service.

### After: a hook interface with isolated listeners

`TicketService` knows only the `BookingHook` interface. Three listeners are plugged in: a metrics recorder, an alert rule, and a deliberately broken analytics hook to show isolation. A fake clock and a fake seat store with scripted latencies keep the numbers deterministic.

```java
import java.util.*;
import java.util.function.Consumer;

interface Clock { long nowMs(); }
class FakeClock implements Clock { long now; public long nowMs() { return now; } void advance(long ms) { now += ms; } }

// The hook: the service announces what happened; it does not know who listens.
interface BookingHook {
    default void onAttempt(String show) {}
    default void onSuccess(String show, int seats, long latencyMs) {}
    default void onFailure(String show, String reason, long latencyMs) {}
}

class MetricsHook implements BookingHook {           // stands in for a Micrometer-backed listener
    final Map<String, Integer> counters = new TreeMap<>();
    final List<Long> latencies = new ArrayList<>();
    private void inc(String name) { counters.merge(name, 1, Integer::sum); }
    public void onAttempt(String show) { inc("booking.attempts"); }
    public void onSuccess(String show, int seats, long ms) { inc("booking.success"); latencies.add(ms); }
    public void onFailure(String show, String reason, long ms) { inc("booking.failure." + reason); latencies.add(ms); }
}

class AlertHook implements BookingHook {
    private int failuresInRow;
    public void onSuccess(String show, int seats, long ms) { failuresInRow = 0; }
    public void onFailure(String show, String reason, long ms) {
        if (++failuresInRow == 2) System.out.println("  ALERT: 2 booking failures in a row (last: " + reason + ")");
    }
}

class BrokenHook implements BookingHook {
    public void onSuccess(String show, int seats, long ms) { throw new NullPointerException("bug in analytics hook"); }
}

interface SeatStore { int seatsLeft(String show); void take(String show, int seats); }

class FakeSeatStore implements SeatStore {          // advances the fake clock to simulate DB latency
    private final FakeClock clock; private final Map<String, Integer> seats = new HashMap<>(Collections.singletonMap("Dune-7PM", 4));
    private final Deque<Long> latencies;
    FakeSeatStore(FakeClock clock, Long... latencies) { this.clock = clock; this.latencies = new ArrayDeque<>(Arrays.asList(latencies)); }
    public int seatsLeft(String show) { clock.advance(latencies.poll()); return seats.getOrDefault(show, -1); }
    public void take(String show, int n) { seats.merge(show, -n, Integer::sum); }
}

class TicketService {
    private final Clock clock; private final SeatStore store; private final List<BookingHook> hooks;
    TicketService(Clock clock, SeatStore store, List<BookingHook> hooks) {
        this.clock = clock; this.store = store; this.hooks = Collections.unmodifiableList(new ArrayList<>(hooks));
    }

    boolean book(String show, int seats) {
        long start = clock.nowMs();
        fire(h -> h.onAttempt(show));
        int left = store.seatsLeft(show);
        String reason = left < 0 ? "unknown_show" : left < seats ? "sold_out" : null;
        long latency = clock.nowMs() - start;
        if (reason != null) { fire(h -> h.onFailure(show, reason, latency)); return false; }
        store.take(show, seats);
        fire(h -> h.onSuccess(show, seats, latency));
        return true;
    }

    private void fire(Consumer<BookingHook> event) {
        for (BookingHook h : hooks) {
            try { event.accept(h); }
            catch (RuntimeException e) {                   // a hook must never break a booking
                System.out.println("  hook " + h.getClass().getSimpleName() + " failed: " + e.getMessage());
            }
        }
    }
}

public class Main {
    public static void main(String[] args) {
        MetricsHook metrics = new MetricsHook();
        FakeClock clock = new FakeClock();
        SeatStore store = new FakeSeatStore(clock, 40L, 25L, 10L, 35L);
        TicketService service = new TicketService(clock, store, Arrays.asList(metrics, new AlertHook(), new BrokenHook()));

        System.out.println("book 3 -> " + service.book("Dune-7PM", 3));
        System.out.println("book 2 -> " + service.book("Dune-7PM", 2));
        System.out.println("book 1 -> " + service.book("Oppenheimer-9PM", 1));
        System.out.println("book 1 -> " + service.book("Dune-7PM", 1));

        System.out.println("counters  = " + metrics.counters);
        System.out.println("latencies = " + metrics.latencies + " ms, max " + Collections.max(metrics.latencies) + " ms");
    }
}
```

```output
  hook BrokenHook failed: bug in analytics hook
book 3 -> true
book 2 -> false
  ALERT: 2 booking failures in a row (last: unknown_show)
book 1 -> false
  hook BrokenHook failed: bug in analytics hook
book 1 -> true
counters  = {booking.attempts=4, booking.failure.sold_out=1, booking.failure.unknown_show=1, booking.success=2}
latencies = [40, 25, 10, 35] ms, max 40 ms
```

What the output shows:

- Bookings succeed and fail as normal even though `BrokenHook` throws on every success. The `fire` method catches and reports listener errors.
- `MetricsHook` produced counters per outcome, with the failure reason as a bounded tag-like suffix, and recorded each call's latency from the injected clock.
- `AlertHook` fired after two failures in a row, and its state reset after the next success. Alert logic lives entirely outside the service.
- Adding a tracing or audit listener tomorrow requires no change to `TicketService`.

### Wiring to the JDK's own monitoring: JMX

Java 8 needs no metrics library to expose these numbers. A listener that is also a standard MBean (JMX) can be read live by JConsole, VisualVM or a JMX-to-Prometheus exporter. The JMX naming rule matters: class `BookingStats` must implement a public interface called `BookingStatsMBean`.

```java
public interface BookingStatsMBean {               // getters become read-only JMX attributes
    long getSuccesses();
    long getFailures();
    long getTotalLatencyMs();
}

public class BookingStats implements BookingHook, BookingStatsMBean {
    private final LongAdder successes = new LongAdder();
    private final LongAdder failures = new LongAdder();
    private final LongAdder latencyMs = new LongAdder();

    public void onSuccess(String show, int seats, long ms) { successes.increment(); latencyMs.add(ms); }
    public void onFailure(String show, String reason, long ms) { failures.increment(); latencyMs.add(ms); }

    public long getSuccesses() { return successes.sum(); }
    public long getFailures() { return failures.sum(); }
    public long getTotalLatencyMs() { return latencyMs.sum(); }
}

// At start-up, in the composition root:
BookingStats stats = new BookingStats();
ManagementFactory.getPlatformMBeanServer()
        .registerMBean(stats, new ObjectName("tickets:type=BookingStats"));
TicketService service = new TicketService(clock, store, Arrays.asList(stats, new AlertHook()));
```

The service stays the same; only the listener changes. Note that `show` is deliberately not used to key any counter, because the number of shows is unbounded; per-reason counters (as in `MetricsHook`) are fine because reasons are a small fixed set.

> **Interview tip:** When an interviewer asks "how would you monitor this?", answer in two parts: what the component *emits* (hook events with reasons and latency) and what *consumes* them (metrics, alerts, traces). Separating the two is the design insight; naming Prometheus or Grafana alone is not.

## Diagram

```mermaid
classDiagram
    class BookingHook {
        <<interface>>
        +onAttempt(show)
        +onSuccess(show, seats, latencyMs)
        +onFailure(show, reason, latencyMs)
    }
    class TicketService {
        +book(show, seats) boolean
        -fire(event)
    }
    class MetricsHook
    class AlertHook
    class BrokenHook
    class Clock {
        <<interface>>
        +nowMs() long
    }
    class FakeClock
    class SeatStore {
        <<interface>>
        +seatsLeft(show) int
        +take(show, seats)
    }
    class FakeSeatStore
    TicketService --> BookingHook : fires events
    TicketService --> Clock : measures latency
    TicketService --> SeatStore : reads and takes seats
    BookingHook <|.. MetricsHook
    BookingHook <|.. AlertHook
    BookingHook <|.. BrokenHook
    Clock <|.. FakeClock
    SeatStore <|.. FakeSeatStore
```

`TicketService` depends only on the `BookingHook`, `Clock` and `SeatStore` interfaces; its private `fire` method calls every listener inside a try/catch, so `MetricsHook`, `AlertHook` and even the faulty `BrokenHook` plug in from outside without affecting bookings.

## When to use it and when not to

| Use hooks when | Keep it simpler when |
|---|---|
| A reusable component (client, pool, breaker, cache, scheduler) has events others must observe | A single small service where a decorator or auto-instrumentation already covers it |
| Internal details like failure reasons or state changes matter | Only call counts and durations are needed |
| Several independent consumers need the same events | The hook would have exactly one listener forever; call the metrics API directly |
| You want monitoring logic testable on its own | Event volume is so high that even a method call per event is too costly; sample instead |

Trade-off: hooks add an interface and a layer of indirection, and synchronous listeners still add latency to the request. In return, business code stays readable, monitoring can evolve independently, and a vendor switch touches one listener class.

## Real-world usage

- **JMX (`java.lang.management`, `javax.management`)**: the JDK's built-in monitoring interface. The platform MBean server already exposes heap, GC, thread and class-loading MBeans, and applications register their own MBeans next to them, readable by JConsole, VisualVM or exporters.
- **Micrometer**: a vendor-neutral metrics facade with `MeterRegistry`, `Counter`, `Gauge`, `Timer` and `DistributionSummary`, exported to back ends such as Prometheus. Its **Observation API** (`Observation`, `ObservationRegistry`, `ObservationHandler`) is a hook mechanism in its own right: code is instrumented once, and handlers turn each observation into metrics, trace spans or logs.
- **OkHttp `EventListener`**: callbacks such as `callStart`, `dnsStart`, `connectStart`, `responseHeadersEnd`, `callEnd` and `callFailed` let you measure every phase of an HTTP call without touching the client.
- **Resilience4j event publishers**: `circuitBreaker.getEventPublisher().onStateTransition(...)` and similar hooks on `Retry` and `RateLimiter` expose internal transitions; the `resilience4j-micrometer` module turns them into metrics.
- **Kafka clients**: `ProducerInterceptor` and `ConsumerInterceptor` are hook interfaces invoked on send, acknowledgement and consume, commonly used for monitoring and tracing.
- **OpenTelemetry**: the Java agent auto-instruments common libraries, and the `Tracer` and `Meter` APIs let your own hooks create spans and metrics in a vendor-neutral way.

## In an LLD interview

- **Rate limiter**: the `RateLimiter` fires `onAllowed(clientTier)` and `onRejected(clientTier)`, so a listener can track rejection ratios per tier and alert when a tier is being throttled heavily, without the token-bucket logic knowing.
- **LRU cache**: `onHit`, `onMiss` and `onEviction` hooks give the hit ratio, the single most important cache metric, and reveal when capacity is too small.
- **Parking lot, elevator or [Circuit Breaker](#circuit-breaker)**: state-change hooks (`onSpotAssigned`, `onElevatorStateChange`, `onStateTransition`) feed occupancy gauges and audit logs; the breaker's open event is a classic alert.

**What to say:** "I'd give the component a small hook interface with default methods, for example `onAttempt`, `onSuccess(latency)` and `onFailure(reason, latency)`, and call registered listeners from one `fire` method that catches listener exceptions. A metrics listener (a JMX MBean in plain Java, or a metrics library's registry) records a counter per bounded failure reason and the call latency, giving rate, errors and duration. Alerting rules live in the monitoring system on top of those metrics, and tracing can be added as another listener. The component never imports a metrics vendor and its results never depend on a listener."

Red flags interviewers notice:

- Metrics or alert calls scattered through business methods.
- Tagging metrics with user, order or booking IDs.
- A listener exception that can fail the business operation.
- Only average latency, with no percentiles or error ratio.

## Common mistakes

- **Letting a listener exception break the operation**: fix by wrapping each listener call and continuing with the rest.
- **High-cardinality tags**: tagging with user ID or order ID explodes storage and query cost. Fix: bounded tags only; put IDs in logs or traces.
- **Slow listeners on the hot path**: an HTTP call to an analytics service inside `onSuccess` adds that latency to every booking. Fix: buffer and send asynchronously with a bounded queue.
- **Measuring with `System.currentTimeMillis()` scattered in business code**: fix by injecting a clock and measuring in one place, with `System.nanoTime()` for real elapsed time.
- **Emitting only successes, or only failures**, so rates cannot be computed. Fix: emit attempts too.
- **Averaging percentiles across instances**: a mean of p99s is not the fleet p99. Fix: aggregate histograms and compute percentiles from the merged buckets.
- **Using logs as metrics**: counting log lines is expensive and fragile. Fix: emit counters and keep logs for explanation.

## Interview questions

**Q: What is a monitoring hook and why not call the metrics library directly?**
It is an interface the component calls at key events, with listeners deciding what to record. It keeps the component independent of any metrics vendor, lets several consumers observe the same events, and makes monitoring testable. Calling the library directly is fine for tiny services but couples code to one tool.

**Q: What metrics would you emit for a booking service?**
Request rate, errors broken down by reason, and latency as a timer or histogram, which is the RED approach. Add saturation signals such as pool usage or queue depth where relevant. Keep tag values to a small fixed set.

**Q: How do you stop a faulty listener from breaking the main flow?**
Wrap each listener call in a try/catch, report the listener's error separately, and continue with the remaining listeners. For slow listeners, hand events to a bounded queue processed asynchronously, dropping events rather than blocking when it is full.

**Q: Which pattern do monitoring hooks resemble?**
The Observer pattern: the subject fires events, and any number of observers react. The difference is purpose: hooks carry operational data and must never affect business results.

**Q: How do you test latency metrics deterministically?**
Inject a clock and replace it with a fake that the test advances by known amounts. Then the recorded durations are exact, and assertions like "latency was 40 ms" are reliable.

**Q: What is metric cardinality and why does it matter?**
It is the number of distinct time series created by a metric name and its tag combinations. Tagging with unbounded values such as user IDs creates millions of series, which overloads the metrics system and raises cost. Use bounded tags like outcome or reason.

**Q: Follow-up: when would you use a decorator instead of hooks for monitoring?**
When you only need generic call counts, errors and durations at the interface boundary, a decorator or an aspect adds them without touching the component at all. Hooks are needed when the interesting information is internal, such as the failure reason, a state transition or a cache eviction, which a wrapper cannot observe.

**Q: Follow-up: each of 10 instances reports its own p99 latency. Can you average them for the fleet p99?**
No. Percentiles are not additive, so the mean of per-instance p99s can be far from the true fleet p99, especially when one instance is slow. Record histograms with shared buckets, aggregate the bucket counts across instances, and compute the percentile from the merged distribution.

**Q: Follow-up: should the component itself decide when to page someone?**
Usually not. The component should emit facts, and alerting rules in the monitoring system decide based on ratios over time windows, such as error rate above 5% for five minutes. That keeps thresholds tunable without redeploying and avoids paging on brief, harmless blips.

## Practice

You are designing an LRU cache for a product catalogue in an e-commerce app. Add a `CacheHook` with `onHit(key)`, `onMiss(key)` and `onEviction(key)` events (all default methods), and implement the cache on top of `LinkedHashMap` in access order. Write a `HitRatioHook` that tracks hits, misses and evictions and reports the hit ratio, and show that a listener throwing an exception does not break `get` or `put`. Use a fixed sequence of lookups so the output is deterministic.

**Hint:** Override `removeEldestEntry` to fire `onEviction`, and route every listener call through one `fire` method with a try/catch.

<details>
<summary>Show solution</summary>

`LruCache` fires hit and miss events from `get` and the eviction event from `removeEldestEntry`, all through `fire`, which isolates listener failures. `HitRatioHook` only counts, so the cache does not know or care how the ratio is reported. With capacity 2, loading `p3` evicts `p2` rather than `p1`, because `p1` was read more recently; that is why the later lookup of `p2` misses while `p1` stays hot.

```java
import java.util.*;
import java.util.function.*;

interface CacheHook {
    default void onHit(String key) {}
    default void onMiss(String key) {}
    default void onEviction(String key) {}
}

class HitRatioHook implements CacheHook {
    int hits, misses, evictions;
    public void onHit(String key) { hits++; }
    public void onMiss(String key) { misses++; }
    public void onEviction(String key) { evictions++; System.out.println("  evicted " + key); }
    String report() {
        return String.format("hits=%d misses=%d evictions=%d hitRatio=%.0f%%",
                hits, misses, evictions, 100.0 * hits / (hits + misses));
    }
}

class FaultyHook implements CacheHook {
    public void onMiss(String key) { throw new IllegalStateException("exporter offline"); }
}

class LruCache {
    private final List<CacheHook> hooks;
    private final LinkedHashMap<String, String> map;

    LruCache(int capacity, List<CacheHook> hooks) {
        this.hooks = Collections.unmodifiableList(new ArrayList<>(hooks));
        this.map = new LinkedHashMap<String, String>(16, 0.75f, true) {          // access order = LRU
            @Override protected boolean removeEldestEntry(Map.Entry<String, String> eldest) {
                boolean evict = size() > capacity;
                if (evict) fire(h -> h.onEviction(eldest.getKey()));
                return evict;
            }
        };
    }
    Optional<String> get(String key) {
        String v = map.get(key);
        if (v == null) fire(h -> h.onMiss(key)); else fire(h -> h.onHit(key));
        return Optional.ofNullable(v);
    }
    void put(String key, String value) { map.put(key, value); }

    private void fire(Consumer<CacheHook> event) {
        for (CacheHook h : hooks) {
            try { event.accept(h); }
            catch (RuntimeException e) { System.out.println("  hook " + h.getClass().getSimpleName() + " failed: " + e.getMessage()); }
        }
    }
}

public class Main {
    public static void main(String[] args) {
        HitRatioHook stats = new HitRatioHook();
        LruCache cache = new LruCache(2, Arrays.asList(stats, new FaultyHook()));
        for (String key : Arrays.asList("p1", "p2", "p1", "p3", "p1", "p2", "p1")) {
            String value = cache.get(key).orElseGet(() -> {
                String loaded = "Product " + key.substring(1);         // pretend DB load
                cache.put(key, loaded);
                return loaded + " (loaded)";
            });
            System.out.println("get " + key + " -> " + value);
        }
        System.out.println(stats.report());
    }
}
```

```output
  hook FaultyHook failed: exporter offline
get p1 -> Product 1 (loaded)
  hook FaultyHook failed: exporter offline
get p2 -> Product 2 (loaded)
get p1 -> Product 1
  hook FaultyHook failed: exporter offline
  evicted p2
get p3 -> Product 3 (loaded)
get p1 -> Product 1
  hook FaultyHook failed: exporter offline
  evicted p3
get p2 -> Product 2 (loaded)
get p1 -> Product 1
hits=3 misses=4 evictions=2 hitRatio=43%
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Purpose | Component announces events; listeners observe (Observer + OCP) |
| What to emit | RED for services, USE for resources; always include attempts |
| Meter types | Counter, gauge, timer or histogram |
| Percentiles | Never average p99s; merge histograms |
| Isolation | Listener failures must never change the business result |
| Cost | Hooks are on the hot path; buffer slow work asynchronously |
| Tags | Low cardinality only; IDs go to logs and traces |
| Real tools | JMX MBeans, Micrometer (Observation API), OkHttp EventListener, Resilience4j events, Kafka interceptors |

## Quiz

```quiz
[
  {"q": "Which tag is safe to put on a booking failures counter?", "options": ["userId", "bookingId", "reason with values like sold_out or unknown_show", "full request URL with query string"], "answer": 2, "why": "A small fixed set of values keeps metric cardinality low."},
  {"q": "A listener throws an exception inside onSuccess. What should the service do?", "options": ["Catch it, report it, and still return the successful booking", "Roll back the booking", "Rethrow it to the caller", "Disable all monitoring"], "answer": 0, "why": "Monitoring must never change the outcome of the business operation."},
  {"q": "Why emit onAttempt in addition to success and failure events?", "options": ["It replaces latency metrics", "It gives the request rate and lets you compute error ratios", "It is required by Java", "It makes bookings faster"], "answer": 1, "why": "Rates and ratios need the total number of attempts as the base."},
  {"q": "Instance A reports p99 = 100 ms and instance B reports p99 = 900 ms. What is the fleet p99?", "options": ["500 ms, their average", "900 ms, their maximum", "100 ms, their minimum", "It cannot be computed from these two numbers alone"], "answer": 3, "why": "Percentiles are not additive; you need the merged distributions (histograms) to compute a fleet percentile."},
  {"q": "You need to know how often a circuit breaker inside an HTTP client changes state. Which approach can see it?", "options": ["A decorator timing calls on the client interface", "A hook or event listener exposed by the breaker", "Counting HTTP 200 responses", "An average latency gauge"], "answer": 1, "why": "State transitions are internal; only a hook or event publisher inside the component can report them."}
]
```
