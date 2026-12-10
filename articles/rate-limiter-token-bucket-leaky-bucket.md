---
title: Rate Limiter (Token Bucket / Leaky Bucket)
importance: High
minutes: 18
summary: Design a thread-safe rate limiter, compare token bucket and leaky bucket behaviour, and make it testable with an injectable clock.
---

> **In one line:** A rate limiter caps how many requests a client may make in a period; token bucket allows controlled bursts, while leaky bucket smooths traffic to a steady outflow.

> **Analogy:** A token bucket is an arcade token jar on your desk that a machine tops up with one token every half-second, never beyond five. Come back after lunch and you can play five games in a row; play nonstop and you are held to the refill pace. A leaky bucket is a funnel with a small hole: you can pour in a little at once, but water only ever leaves at the hole's fixed rate, and anything that overflows the rim is lost. Where the analogies break: neither jar nor funnel cares who pours, while a real limiter keeps a separate bucket per client.

A ride-booking app exposes a "get fare estimate" API. One partner integration has a bug and calls it 500 times a second, slowing the pricing service for every rider. You want each API key limited to, say, 2 requests per second, but a real user opening the app may legitimately fire five calls at once (map, fare, ETA, promotions, surge). A good limiter rejects the runaway partner while letting the human's small burst through. Rate limiting is one of the most common LLD interview problems because it combines algorithm choice, clean interfaces, concurrency and testability in one small class.

## The idea

### Requirements to clarify first

- **Key**: limit per user, per API key, per IP, or global?
- **Rate and burst**: steady rate (2/sec) and how large a burst is allowed (5).
- **Action on limit**: reject immediately (HTTP 429), queue, or delay?
- **Scope**: one process (in-memory) or a cluster (shared store such as Redis)?
- **Accuracy**: is approximate fine, or must the limit never be exceeded (billing, fraud)?

### The algorithms

| Algorithm | How it works | Bursts | Memory per key |
|---|---|---|---|
| **Token bucket** | Bucket holds up to `capacity` tokens; refills at `rate` per second; each request spends one token | Allows bursts up to `capacity` after idle time | Two numbers (tokens, last refill time) |
| **Leaky bucket (meter)** | Bucket has `capacity`; each request adds one unit; it drains at a fixed `rate`; reject if it would overflow | Burst limited to `capacity`, long-run rate capped at drain rate | Two numbers (level, last leak time) |
| **Leaky bucket (queue)** | Requests wait in a FIFO of size `capacity` and are released at a fixed rate | None in the output: perfectly smooth | A queue |
| **Fixed window counter** | Count requests per calendar window (per second, per minute) | Up to 2x the limit across a window boundary | One counter |
| **Sliding window log** | Keep timestamps of recent requests | Exact | One entry per request |
| **Sliding window counter** | Weighted mix of current and previous window counts | Approximate, smooth | Two counters |

The token bucket and the leaky bucket *meter* are mathematically mirror images (one counts permission down, the other counts load up), but they are usually configured differently: token buckets get a large capacity to absorb bursts, leaky buckets a small one to enforce smoothness. The queue form of leaky bucket *delays* requests instead of rejecting them, which suits outbound traffic shaping, such as sending SMS at a carrier-approved pace.

> **Key insight:** Every one of these algorithms has the same concurrency core: "read state, compute, decide, write state" on a few fields. That is a read-modify-write, so it must be atomic per key. Choose the algorithm for the traffic shape; choose the locking for the contention.

### Lazy refill

You do not need a background thread adding tokens. On each request, compute how much time has passed since the last refill and add `elapsed * rate` tokens, capped at capacity. This is O(1), needs no timers, works for millions of idle keys, and is easy to make thread-safe because all the work happens inside one call.

### Design for testability

Rate limiters depend on time. If the code calls `System.nanoTime()` directly, tests must `sleep`, which is slow and flaky. Instead, inject a `Clock` interface: production uses a real monotonic clock, tests use a manual one they advance precisely. This is plain [Dependency Injection](#dependency-injection-di), and swapping algorithms behind a `RateLimiter` interface is the [Strategy](#strategy) pattern.

> **Watch out:** Use a monotonic source (`System.nanoTime()`) for elapsed time in production. Wall-clock time (`System.currentTimeMillis()`, `Instant.now()`) can jump backwards after an NTP correction, producing negative elapsed time and, without a guard, negative tokens or a burst of free ones.

### Concurrency options per bucket

- **`synchronized` method** (or a `ReentrantLock`): simplest; each bucket has its own lock, so different clients never contend.
- **CAS loop**: pack the state into one `AtomicLong` or an immutable object in an `AtomicReference`, compute the new state, and `compareAndSet`. Lock-free, good for very hot single keys. See [Atomic Operations and CAS](#atomic-operations-and-cas).
- **One global lock for all keys**: correct but turns the limiter itself into the bottleneck; avoid.

## How it works in code

First, the pain with the simplest approach. A fixed-window counter allowing 5 requests per second lets a client send 5 at t=900 ms and 5 more at t=1000 ms: 10 requests in 100 ms, double the intended rate.

```java
interface Clock { long nowMillis(); }

class ManualClock implements Clock {
    private long now = 0;
    public long nowMillis() { return now; }
    void advance(long ms) { now += ms; }
}

class FixedWindowLimiter {
    private final int limit; private final long windowMs; private final Clock clock;
    private long currentWindow = -1; private int count;
    FixedWindowLimiter(int limit, long windowMs, Clock clock) { this.limit = limit; this.windowMs = windowMs; this.clock = clock; }

    synchronized boolean tryAcquire() {
        long window = clock.nowMillis() / windowMs;           // calendar window index
        if (window != currentWindow) { currentWindow = window; count = 0; }
        if (count < limit) { count++; return true; }
        return false;
    }
}

public class Main {
    public static void main(String[] args) {
        ManualClock clock = new ManualClock();
        FixedWindowLimiter limiter = new FixedWindowLimiter(5, 1_000, clock);
        clock.advance(900);
        int allowed = 0;
        for (int i = 0; i < 5; i++) if (limiter.tryAcquire()) allowed++;
        clock.advance(100);                                   // t = 1000 ms: a new window starts
        for (int i = 0; i < 5; i++) if (limiter.tryAcquire()) allowed++;
        System.out.println("limit: 5 per second");
        System.out.println("allowed between t=900ms and t=1000ms: " + allowed);
    }
}
```

```output
limit: 5 per second
allowed between t=900ms and t=1000ms: 10
```

The better design puts both bucket algorithms behind one interface, each taking a `Clock`. `tryAcquire()` is `synchronized` because refill-and-spend is a read-modify-write on two fields; see [Thread Safety](#thread-safety). The demo drives time manually, so the output is exact.

```java
import java.util.*;

// Injectable clock so tests (and this demo) control time exactly.
interface Clock { long nowMillis(); }

class ManualClock implements Clock {
    private long now = 0;
    public long nowMillis() { return now; }
    void advance(long ms) { now += ms; }
}

interface RateLimiter { boolean tryAcquire(); }

// Token bucket: refills at a steady rate, allows bursts up to capacity.
class TokenBucket implements RateLimiter {
    private final long capacity; private final double tokensPerMs; private final Clock clock;
    private double tokens; private long lastRefill;
    TokenBucket(long capacity, long tokensPerSecond, Clock clock) {
        this.capacity = capacity; this.tokensPerMs = tokensPerSecond / 1000.0; this.clock = clock;
        this.tokens = capacity; this.lastRefill = clock.nowMillis();
    }
    public synchronized boolean tryAcquire() {
        long now = clock.nowMillis();
        tokens = Math.min(capacity, tokens + (now - lastRefill) * tokensPerMs);  // lazy refill
        lastRefill = now;
        if (tokens >= 1) { tokens -= 1; return true; }
        return false;
    }
}

// Leaky bucket (as a meter): the bucket drains at a fixed rate; a request adds one unit
// of "water" and is rejected if it would overflow. Smooths traffic, no big bursts beyond capacity.
class LeakyBucket implements RateLimiter {
    private final long capacity; private final double leakPerMs; private final Clock clock;
    private double water = 0; private long lastLeak;
    LeakyBucket(long capacity, long leaksPerSecond, Clock clock) {
        this.capacity = capacity; this.leakPerMs = leaksPerSecond / 1000.0; this.clock = clock;
        this.lastLeak = clock.nowMillis();
    }
    public synchronized boolean tryAcquire() {
        long now = clock.nowMillis();
        water = Math.max(0, water - (now - lastLeak) * leakPerMs);
        lastLeak = now;
        if (water + 1 <= capacity) { water += 1; return true; }
        return false;
    }
}

public class Main {
    static void burst(String label, RateLimiter limiter, int requests) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < requests; i++) sb.append(limiter.tryAcquire() ? 'Y' : 'n');
        System.out.println(label + " " + sb);
    }

    public static void main(String[] args) {
        ManualClock clock = new ManualClock();
        RateLimiter token = new TokenBucket(5, 2, clock);   // burst of 5, then 2 per second
        RateLimiter leaky = new LeakyBucket(3, 2, clock);   // holds 3, drains 2 per second

        System.out.println("t=0ms    burst of 8");
        burst("  token:", token, 8);
        burst("  leaky:", leaky, 8);

        clock.advance(500);
        System.out.println("t=500ms  burst of 3");
        burst("  token:", token, 3);
        burst("  leaky:", leaky, 3);

        clock.advance(2_000);
        System.out.println("t=2500ms burst of 8");
        burst("  token:", token, 8);
        burst("  leaky:", leaky, 8);
    }
}
```

```output
t=0ms    burst of 8
  token: YYYYYnnn
  leaky: YYYnnnnn
t=500ms  burst of 3
  token: Ynn
  leaky: Ynn
t=2500ms burst of 8
  token: YYYYnnnn
  leaky: YYYnnnnn
```

Reading the output:

- **t=0**: the token bucket starts full with 5 tokens, so the first 5 of 8 requests pass. The leaky bucket only holds 3, so 3 pass.
- **t=500 ms**: half a second at 2 per second gives each bucket 1 unit of room, so exactly one request passes in each.
- **t=2500 ms**: two seconds of refill gives the token bucket 4 tokens (it was empty, and 4 is under its cap of 5). The leaky bucket drains fully but can only accept 3 because that is its capacity.

Same long-run rate, different burst tolerance: that is the whole difference.

> **Interview tip:** Interviewers often ask "why not refill with a scheduled thread?" Answer: lazy refill is O(1) per request, needs no timers, and scales to millions of mostly idle keys, whereas a refill thread per bucket does not, and a single refill thread must touch every bucket every tick.

### Per-client limiters and concurrency

```java
class RateLimiterRegistry {
    private final ConcurrentHashMap<String, RateLimiter> perKey = new ConcurrentHashMap<>();
    private final Clock clock;
    RateLimiterRegistry(Clock clock) { this.clock = clock; }

    boolean allow(String apiKey) {
        return perKey.computeIfAbsent(apiKey, k -> new TokenBucket(5, 2, clock)).tryAcquire();
    }
}
```

`computeIfAbsent` guarantees one bucket per key even under a race (see [Concurrent Collections](#concurrent-collections)). Each bucket has its own lock, so different clients never contend with each other. Idle keys should be evicted, for example with a Caffeine cache using expire-after-access, or the map grows forever.

In a cluster the state must live in a shared store; a common approach is a Redis Lua script that does refill-and-spend atomically on the server, because Redis runs each script without interleaving other commands.

## Diagram

```mermaid
classDiagram
    class RateLimiter {
        <<interface>>
        +tryAcquire() boolean
    }
    class Clock {
        <<interface>>
        +nowMillis() long
    }
    class TokenBucket {
        -capacity long
        -tokensPerMs double
        -tokens double
        -lastRefill long
        +tryAcquire() boolean
    }
    class LeakyBucket {
        -capacity long
        -leakPerMs double
        -water double
        -lastLeak long
        +tryAcquire() boolean
    }
    class ManualClock {
        -now long
        +nowMillis() long
        ~advance(long ms)
    }
    class RateLimiterRegistry {
        -perKey ConcurrentHashMap
        ~allow(String apiKey) boolean
    }
    RateLimiter <|.. TokenBucket
    RateLimiter <|.. LeakyBucket
    Clock <|.. ManualClock
    TokenBucket --> Clock
    LeakyBucket --> Clock
    RateLimiterRegistry --> RateLimiter : one per apiKey
```

Two interchangeable algorithms sit behind `RateLimiter`, each reading time from an injected `Clock`, and `RateLimiterRegistry` lazily creates one limiter per API key.

## When to use it and when not to

| Choose | When |
|---|---|
| Token bucket | Public APIs where short bursts from real users are normal; most API gateways |
| Leaky bucket (meter) | You want a tight cap on burstiness, e.g. protecting a fragile downstream |
| Leaky bucket (queue) | Outbound shaping where delaying is better than rejecting (SMS, email sends) |
| Fixed window | Simple quotas (1,000 calls per day) where boundary bursts are acceptable |
| Sliding window | Exactness matters and memory per key is affordable |

Trade-offs:

- In-memory limiters are fast, but each instance enforces its own limit, so N servers allow N times the rate unless you route keys consistently or use a shared store.
- A shared store adds a network hop to every request and becomes a dependency: decide whether to fail open (allow) or fail closed (reject) when it is down.
- Floating-point tokens are simple, but integer arithmetic on nanoseconds avoids drift in long-running systems.
- A rate limiter bounds *requests per time*; it does not bound *concurrent* in-flight work. For "at most 10 calls in flight", use a [semaphore](#locks-vs-semaphores) bulkhead as well.

## Real-world usage

- Guava's `com.google.common.util.concurrent.RateLimiter` implements a smooth token-bucket style limiter; `acquire()` blocks until a permit is available, while `tryAcquire()` returns immediately or waits up to a timeout.
- Bucket4j is a Java token-bucket library with back-ends for distributed state such as JCache providers and Redis clients.
- Resilience4j's `RateLimiter` limits calls per refresh period and can make callers wait up to a configured timeout for permission.
- Nginx's `limit_req` module uses a leaky-bucket approach, with a `burst` parameter for queued excess requests.
- HTTP APIs signal limiting with status `429 Too Many Requests` (RFC 6585), often with a `Retry-After` header.

## In an LLD interview

- **Rate limiter (the problem itself)**: expect `RateLimiter` interface, `TokenBucket` and `SlidingWindow` strategies, a `RateLimiterRegistry` keyed by client, an injectable `Clock`, and the thread-safety discussion.
- **API gateway or notification service**: outbound SMS per carrier is a leaky-bucket queue (delay, do not drop); inbound API calls per tenant are a token bucket.
- **Login or OTP service (ATM, banking app)**: "max 5 OTP requests per phone per hour" is a per-key limiter where accuracy matters more than burst tolerance, so a sliding window fits.

**What to say:** "I'll define a `RateLimiter` interface with `tryAcquire()`, and implement a token bucket because user traffic is bursty. Refill is lazy: on each call I compute tokens from the elapsed time, capped at capacity, so there are no timer threads. Refill-and-spend is one read-modify-write, so each bucket is synchronized, and a `ConcurrentHashMap` with `computeIfAbsent` gives one bucket per client, so clients never contend with each other. Time comes from an injected `Clock`, which makes tests deterministic, and across servers I'd move the state to Redis with an atomic script."

**Red flags interviewers notice:**

- A scheduled refill thread per user.
- Refill and spend in two separately synchronized methods, or one global lock for all clients.
- Reading `System.currentTimeMillis()` directly, with tests that sleep.
- Ignoring the multi-server case, or not mentioning idle-key eviction.

## Common mistakes

- **Calling the system clock inside the limiter.** Tests become slow and non-deterministic. Fix: inject a `Clock`; use `System.nanoTime()` behind it in production.
- **Refilling with a background thread per bucket.** It does not scale to millions of keys. Fix: refill lazily on access.
- **Forgetting the `min(capacity, ...)` cap.** An idle client accumulates unlimited tokens and can then flood the system. Fix: always cap.
- **Making refill and spend two separately synchronized steps.** Two threads can spend the same last token. Fix: one atomic method or one CAS over the whole state.
- **One global lock for all clients.** The limiter becomes the bottleneck. Fix: one lock (or CAS) per bucket.
- **Never evicting idle per-key buckets.** A slow memory leak. Fix: expire-after-access cache.

## Interview questions

**Q: What is the difference between token bucket and leaky bucket?**
Token bucket stores permission (tokens) up to a capacity and allows bursts when tokens have accumulated. Leaky bucket stores pending load and drains it at a constant rate, which enforces smooth output. Both cap the long-run rate.

**Q: Why is fixed window inaccurate?**
A client can send the full quota at the end of one window and again at the start of the next, getting double the limit within a short interval. Sliding window or token bucket avoids this.

**Q: How do you make a rate limiter testable?**
Inject a clock abstraction instead of reading system time directly, and give tests a manual clock they can advance. Behaviour becomes deterministic and tests run instantly.

**Q: How do you make it thread-safe?**
The refill-then-spend sequence must be atomic per bucket: a `synchronized` method, a per-bucket lock, or a CAS loop over packed state. Keep one bucket per key in a `ConcurrentHashMap` so different keys do not contend.

**Q: How would you rate-limit across 10 servers?**
Either route each key consistently to one server, or keep bucket state in a shared store like Redis and update it atomically with a Lua script. A hybrid gives each server a local share of the global rate for speed, accepting some inaccuracy.

**Q: What should the API return when a request is limited?**
For HTTP, status 429 Too Many Requests, ideally with a `Retry-After` header computed from when the next token will be available. Internally, return a result object rather than throwing, so callers can decide to queue, degrade or reject.

**Q: How is a rate limiter different from a semaphore-based bulkhead?**
A rate limiter bounds how many requests start per unit of time; permits are not returned. A bulkhead bounds how many are in flight at once; permits return when calls finish. A slow downstream can be overwhelmed by in-flight calls even under a rate limit, so production systems often use both.

**Q: Follow-up: the clock jumps back by 5 seconds after an NTP sync. What does your token bucket do?**
With wall-clock time, elapsed becomes negative, so `tokens + elapsed * rate` subtracts tokens and the client is wrongly rejected until time catches up, or a missing guard leaves state corrupted. Use `System.nanoTime()`, which is monotonic within a JVM, and clamp elapsed at zero as a defensive measure.

**Q: Follow-up: one API key receives 50,000 requests a second and the synchronized bucket is now a hotspot. What do you change?**
Replace the lock with a CAS loop over a single `AtomicLong` that packs tokens and timestamp, or an `AtomicReference` to an immutable state. Under extreme contention, stripe the key into several sub-buckets each holding a share of the rate, accepting slight inaccuracy, or move limiting to the edge in front of the service.

## Practice

Build a `RateLimiterRegistry` for three API clients, each with a token bucket of capacity 50 refilling at 10 tokens per second, using an injected manual clock. With the clock frozen, 12 threads (four per client) each fire 100 requests; print how many each client got. Then advance the clock by one second and repeat the same storm. The counts must be exact on every run, proving refill-and-spend is atomic.

**Hint:** Count successes per client in a `ConcurrentHashMap<String, LongAdder>`, and make the manual clock's field `volatile` so worker threads see the advanced time.

<details>
<summary>Show solution</summary>

With time frozen, exactly the initial 50 tokens per client can be spent, no matter how the 400 attempts per client interleave. After advancing one second, lazy refill adds exactly 10 tokens per bucket. If refill and spend were not atomic, two threads could spend the same token and the counts would exceed 50 and 10.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

interface Clock { long nowMillis(); }

class ManualClock implements Clock {
    private volatile long now = 0;
    public long nowMillis() { return now; }
    void advance(long ms) { now += ms; }               // only the main thread advances
}

class TokenBucket {
    private final long capacity; private final double tokensPerMs; private final Clock clock;
    private double tokens; private long lastRefill;     // guarded by this
    TokenBucket(long capacity, long tokensPerSecond, Clock clock) {
        this.capacity = capacity; this.tokensPerMs = tokensPerSecond / 1000.0; this.clock = clock;
        this.tokens = capacity; this.lastRefill = clock.nowMillis();
    }
    synchronized boolean tryAcquire() {
        long now = clock.nowMillis();
        tokens = Math.min(capacity, tokens + Math.max(0, now - lastRefill) * tokensPerMs);
        lastRefill = now;
        if (tokens >= 1) { tokens -= 1; return true; }
        return false;
    }
}

class RateLimiterRegistry {
    private final ConcurrentHashMap<String, TokenBucket> perKey = new ConcurrentHashMap<>();
    private final Clock clock;
    RateLimiterRegistry(Clock clock) { this.clock = clock; }
    boolean allow(String apiKey) {
        return perKey.computeIfAbsent(apiKey, k -> new TokenBucket(50, 10, clock)).tryAcquire();
    }
}

public class Main {
    static Map<String, Long> storm(RateLimiterRegistry registry, List<String> clients) throws InterruptedException {
        ConcurrentHashMap<String, LongAdder> allowed = new ConcurrentHashMap<>();
        List<Thread> threads = new ArrayList<>();
        for (int t = 0; t < 12; t++) {
            String client = clients.get(t % 3);
            Thread th = new Thread(() -> {
                for (int i = 0; i < 100; i++)
                    if (registry.allow(client)) allowed.computeIfAbsent(client, k -> new LongAdder()).increment();
            });
            th.start();
            threads.add(th);
        }
        for (Thread t : threads) t.join(5_000);
        Map<String, Long> result = new TreeMap<>();
        allowed.forEach((k, v) -> result.put(k, v.sum()));
        return result;
    }

    public static void main(String[] args) throws InterruptedException {
        ManualClock clock = new ManualClock();
        RateLimiterRegistry registry = new RateLimiterRegistry(clock);
        List<String> clients = Arrays.asList("partner-a", "partner-b", "mobile-app");

        System.out.println("t=0s, 400 attempts per client: " + storm(registry, clients));
        clock.advance(1_000);
        System.out.println("t=1s, 400 attempts per client: " + storm(registry, clients));
    }
}
```

```output
t=0s, 400 attempts per client: {mobile-app=50, partner-a=50, partner-b=50}
t=1s, 400 attempts per client: {mobile-app=10, partner-a=10, partner-b=10}
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Token bucket | Bursts up to capacity, refill at rate |
| Leaky bucket | Constant drain, smooth output |
| Fixed window | Simple, 2x burst at boundaries |
| Lazy refill | Compute tokens from elapsed time on each call |
| Testability | Inject a Clock, advance it in tests; nanoTime in production |
| Concurrency | Atomic refill-and-spend per bucket, CHM of buckets |
| Distributed | Shared store with atomic script, or key affinity |
| Not a bulkhead | Rate limits starts per time, semaphore limits in-flight |

## Quiz

```quiz
[
  {"q": "A token bucket has capacity 10 and refills 1 token per second. A client was idle for a minute. How many requests can it send instantly?", "options": ["1", "60", "0", "10"], "answer": 3, "why": "Tokens are capped at the bucket capacity, so at most 10 are available."},
  {"q": "Why inject a Clock into a rate limiter?", "options": ["To make it faster", "To make time controllable in tests", "To make it thread-safe", "To support multiple servers"], "answer": 1, "why": "A manual clock lets tests advance time exactly without sleeping."},
  {"q": "Which algorithm allows up to twice the limit around a boundary?", "options": ["Fixed window counter", "Token bucket", "Leaky bucket", "Sliding window log"], "answer": 0, "why": "Requests at the end of one window and the start of the next are counted separately."},
  {"q": "A bucket has synchronized refill() and synchronized spend() methods, called one after the other by tryAcquire(). What can go wrong?", "options": ["Deadlock between refill and spend", "Nothing, both methods are synchronized", "Two threads can both see one token left and both spend it", "Tokens can exceed capacity"], "answer": 2, "why": "Each step is atomic but the pair is not, so the decision is based on a value another thread can change in between."},
  {"q": "Three servers each run an in-memory limiter of 100 requests per second per client. With round-robin load balancing, roughly what can one client achieve?", "options": ["About 300 per second", "Exactly 100 per second", "About 33 per second", "Unlimited"], "answer": 0, "why": "Each server enforces its own limit independently, so the effective limit multiplies by the number of servers."}
]
```
