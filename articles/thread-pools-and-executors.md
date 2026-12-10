---
title: Thread Pools and Executors
importance: High
minutes: 17
summary: Why reuse threads, how ThreadPoolExecutor's core, max, queue and rejection settings interact, how to size pools, and how to run blocking I/O work safely in Java 8.
---

> **In one line:** A thread pool keeps a set of worker threads that take tasks from a queue, and the `Executor` framework separates *what* to run (tasks) from *how* it runs (threads, queueing, scheduling, overload policy).

> **Analogy:** A taxi rank with a fixed fleet. Passengers (tasks) join a queue of limited length; free taxis (worker threads) pick up the next passenger and come back for more, so you never buy a new car per passenger. When the queue is full, the rank manager decides: call in a few spare cars, turn people away, or ask the passenger to drive themselves (that is `CallerRunsPolicy`). Where it breaks down: a taxi stuck in traffic is obviously idle, but a thread blocked on a slow network call looks busy to the pool, so blocking work needs its own, larger fleet and a separate limit on the scarce thing every passenger needs, such as parking at the destination.

A hotel booking platform generates a PDF invoice when a guest checks out. The first version did `new Thread(() -> renderInvoice(b)).start()` for each checkout. On a conference weekend, 3,000 checkouts in ten minutes created 3,000 threads; memory spiked, the CPU spent its time switching between threads, and the JVM eventually failed with `OutOfMemoryError: unable to create native thread`. Nothing about the invoice code was wrong. The problem was unbounded thread creation, and the fix is a bounded pool with a bounded queue and a clear policy for overload.

## The idea

Creating a platform thread is relatively expensive (an OS thread plus a stack that typically reserves around 1 MB of address space), and running far more runnable threads than cores just adds context switching. A pool reuses a fixed set of workers and queues work for them. It is a [producer-consumer](#producer-consumer-problem) system: callers produce tasks, workers consume them.

### The Executor framework

| Type | Role |
|---|---|
| `Executor` | `execute(Runnable)`: the minimal "run this somehow" |
| `ExecutorService` | Adds `submit` (returns a `Future`), `invokeAll`, `invokeAny`, `shutdown`, `shutdownNow`, `awaitTermination` |
| `ScheduledExecutorService` | Delayed and periodic tasks (`schedule`, `scheduleAtFixedRate`, `scheduleWithFixedDelay`) |
| `Future` / `CompletableFuture` | Handle to a result; `get()` waits and re-throws task failures as `ExecutionException` |
| `ThreadPoolExecutor` | The configurable implementation behind most factory methods |
| `ForkJoinPool` | Work-stealing pool for divide-and-conquer and parallel streams |

### How `ThreadPoolExecutor` decides

When a task arrives:

1. If fewer than `corePoolSize` threads exist, start a new worker with this task as its first task.
2. Otherwise, try to put it in the **work queue**.
3. If the queue is full and fewer than `maximumPoolSize` threads exist, start an extra worker.
4. Otherwise, call the **RejectedExecutionHandler**.

The order surprises people: extra threads beyond core are created only when the queue is *full*. With an unbounded queue, `maximumPoolSize` is never reached. Threads above the core size are retired after `keepAliveTime` of idleness; core threads stay unless `allowCoreThreadTimeOut(true)` is set.

> **Key insight:** The work queue is where overload hides. A pool of 10 threads with an unbounded queue never rejects anything, so under a traffic spike latency climbs and memory grows silently until something else fails. A bounded queue plus a deliberate rejection policy turns overload into a visible, designed behaviour.

Rejection policies: `AbortPolicy` (default, throws `RejectedExecutionException`), `CallerRunsPolicy` (the submitting thread runs the task, which naturally slows producers), `DiscardPolicy` and `DiscardOldestPolicy` (drop work silently, use with care), or your own handler, for example one that records a metric and returns HTTP 503.

### The factory methods and their traps

| Factory | Configuration | Trap |
|---|---|---|
| `newFixedThreadPool(n)` | n threads, unbounded `LinkedBlockingQueue` | Queue can grow without limit |
| `newCachedThreadPool()` | 0 core, `Integer.MAX_VALUE` max, `SynchronousQueue` | Can create unlimited threads under load |
| `newSingleThreadExecutor()` | 1 thread, unbounded queue | Sequential; queue can grow |
| `newScheduledThreadPool(n)` | Delay queue | An exception thrown by a periodic task silently cancels all its future runs |
| `newWorkStealingPool()` | `ForkJoinPool` with parallelism = available cores | Daemon threads, meant for CPU-bound work; blocking calls starve it |

For production services, many teams construct `ThreadPoolExecutor` directly so that the queue bound, thread names and rejection policy are explicit.

### Sizing

- **CPU-bound** work: about the number of cores (`Runtime.getRuntime().availableProcessors()`), perhaps plus one.
- **I/O-bound** work: more threads than cores, roughly `cores * (1 + wait time / compute time)`. Measure rather than guess.
- **Bulkheads**: separate pools for separate workloads, so slow report generation cannot starve checkout.
- **Downstream limits**: a pool of 200 threads all calling a database with a 20-connection pool simply queues 180 threads on the connection pool. Size against the narrowest resource.

> **Watch out:** In containers, `availableProcessors()` reflects the container's CPU limit on modern JDKs (container awareness has been on by default since JDK 10 and was backported to 8u191). On old JVMs it reported the host's cores, producing pools many times too large.

### Blocking I/O work in Java 8

In Java 8 every pool thread is a platform (OS) thread, and a thread blocked on a socket or JDBC call holds that OS thread for the whole wait. So blocking work gets its **own** pool, sized well above the core count using the wait-to-compute ratio, and kept separate from CPU-bound pools so slow I/O cannot starve them. The pool size then answers "how many calls can be waiting at once", which is a throughput question. A different question, "how many calls may hit this downstream at once", deserves a separate, explicit limit: a [`Semaphore`](#locks-vs-semaphores) in front of the gateway, or the connection pool's own maximum with a timeout. Keeping the two limits apart lets you grow the pool without accidentally flooding the database.

> **Background note:** Newer JDKs (21 and later) add virtual threads, which the JVM schedules onto a few carrier threads and unmounts while they block, making one-thread-per-task cheap. The same rule carries over: they are not pooled, and scarce resources are still capped with a semaphore. Everything in this article's code uses the Java 8 executors.

## How it works in code

First, the pain. One thread per task means thread count scales with load, not with hardware. This version counts how many threads it creates for 2,000 invoices.

```java
import java.util.*;
import java.util.concurrent.atomic.*;

public class Main {
    public static void main(String[] args) throws InterruptedException {
        AtomicInteger threadsCreated = new AtomicInteger();
        AtomicLong totalBilled = new AtomicLong();
        List<Thread> threads = new ArrayList<>();
        for (int id = 1; id <= 2_000; id++) {
            int nights = id % 3 + 1;
            Thread t = new Thread(() -> {
                try { Thread.sleep(20); } catch (InterruptedException e) { return; }  // render PDF
                totalBilled.addAndGet(nights * 2_000L);
            });
            threadsCreated.incrementAndGet();
            threads.add(t);
            t.start();                                   // one OS thread per checkout
        }
        for (Thread t : threads) t.join();
        System.out.println("invoices: 2000, total billed: " + totalBilled.get());
        System.out.println("platform threads created: " + threadsCreated.get());
    }
}
```

```output
invoices: 2000, total billed: 8002000
platform threads created: 2000
```

At 2,000 it survives on a laptop; at a few thousand more, with real 1 MB stacks and real work, it hits the OS thread limit. The fix is a bounded pool. The program below renders 20 invoices on four workers, collects results with `invokeAll`, shows how a task's exception surfaces through its `Future`, and shuts down cleanly. A counting `ThreadFactory` proves only four threads were ever created.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

final class Invoice {
    private final int hotelBookingId, nights, ratePerNight;
    Invoice(int hotelBookingId, int nights, int ratePerNight) {
        this.hotelBookingId = hotelBookingId; this.nights = nights; this.ratePerNight = ratePerNight;
    }
    int hotelBookingId() { return hotelBookingId; }
    int nights() { return nights; }
    int ratePerNight() { return ratePerNight; }
}

public class Main {
    public static void main(String[] args) throws Exception {
        AtomicInteger threadsCreated = new AtomicInteger();
        ThreadFactory namedFactory = r -> new Thread(r, "invoice-worker-" + threadsCreated.incrementAndGet());

        // A bounded pool with a bounded queue and an explicit rejection policy.
        ThreadPoolExecutor pool = new ThreadPoolExecutor(
                4, 4,                                    // core = max = 4 workers
                0L, TimeUnit.MILLISECONDS,
                new ArrayBlockingQueue<>(100),           // at most 100 waiting tasks
                namedFactory,                            // named threads help in thread dumps
                new ThreadPoolExecutor.CallerRunsPolicy()); // back-pressure when full

        List<Callable<Integer>> jobs = new ArrayList<>();
        for (int id = 1; id <= 20; id++) {
            Invoice inv = new Invoice(id, id % 3 + 1, 2_000);
            jobs.add(() -> {
                Thread.sleep(10);                        // pretend to render a PDF
                return inv.nights() * inv.ratePerNight();
            });
        }

        List<Future<Integer>> results = pool.invokeAll(jobs);   // waits for all
        int total = 0;
        for (Future<Integer> f : results) total += f.get();

        // A task that throws: the exception is captured inside the Future.
        Future<Integer> broken = pool.submit(() -> { throw new IllegalStateException("bad booking"); });
        try { broken.get(); }
        catch (ExecutionException e) { System.out.println("failure surfaced via Future: " + e.getCause().getMessage()); }

        pool.shutdown();                                         // stop accepting, finish queued work
        boolean finished = pool.awaitTermination(5, TimeUnit.SECONDS);

        System.out.println("invoices rendered: " + results.size());
        System.out.println("total billed: " + total);
        System.out.println("threads created by the pool: " + threadsCreated.get());
        System.out.println("pool terminated cleanly: " + finished);
    }
}
```

```output
failure surfaced via Future: bad booking
invoices rendered: 20
total billed: 82000
threads created by the pool: 4
pool terminated cleanly: true
```

The output is fixed: the total is the sum of `nights * 2000` for the 20 bookings, and the pool created exactly four workers no matter how many tasks arrived. The failing task did not kill a worker or vanish; its exception was stored in the `Future` and re-thrown, wrapped in `ExecutionException`, by `get()`. With `execute()` instead of `submit()`, the exception would go to the worker thread's uncaught exception handler and the pool would replace that worker.

> **Interview tip:** Say "`submit` swallows exceptions until someone calls `get()`" before the interviewer asks. Fire-and-forget `submit` calls whose futures are never checked are one of the most common sources of silently lost work in production.

The next program is the Java 8 recipe for blocking work. Two hundred payment-gateway calls, each sleeping 20 ms to simulate the network, run on a dedicated I/O pool of 50 named threads. The gateway's contract allows only 20 concurrent calls, so a `Semaphore` with 20 permits guards the call itself, and an atomic "peak" counter records the highest concurrency ever observed.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

public class Main {
    public static void main(String[] args) throws Exception {
        AtomicInteger threadsCreated = new AtomicInteger();
        ThreadFactory ioFactory = r -> new Thread(r, "gateway-io-" + threadsCreated.incrementAndGet());
        ExecutorService ioPool = Executors.newFixedThreadPool(50, ioFactory);   // I/O pool: many waiters
        Semaphore gatewayPermits = new Semaphore(20);                           // downstream contract: 20
        AtomicInteger inFlight = new AtomicInteger();
        AtomicInteger peak = new AtomicInteger();

        List<Future<Boolean>> futures = new ArrayList<>();
        for (int i = 0; i < 200; i++) {
            futures.add(ioPool.submit(() -> {
                gatewayPermits.acquire();
                try {
                    int now = inFlight.incrementAndGet();
                    peak.accumulateAndGet(now, Math::max);
                    Thread.sleep(20);                                           // simulated remote call
                    inFlight.decrementAndGet();
                    return true;
                } finally {
                    gatewayPermits.release();
                }
            }));
        }
        int ok = 0;
        for (Future<Boolean> f : futures) if (f.get()) ok++;

        ioPool.shutdown();
        boolean finished = ioPool.awaitTermination(5, TimeUnit.SECONDS);
        System.out.println("gateway calls completed: " + ok);
        System.out.println("I/O threads created: " + threadsCreated.get());
        System.out.println("peak concurrent gateway calls within limit of 20: " + (peak.get() <= 20));
        System.out.println("pool terminated cleanly: " + finished);
    }
}
```

```output
gateway calls completed: 200
I/O threads created: 50
peak concurrent gateway calls within limit of 20: true
pool terminated cleanly: true
```

Fifty threads can be waiting at once, but never more than 20 of them are inside the gateway call. The two numbers are tuned independently: raise the pool size for throughput, and change the permit count only when the gateway's contract changes. Java 8's `ExecutorService` is not `AutoCloseable`, so the explicit `shutdown` and `awaitTermination` pair is required.

### Shutting down properly

```java
pool.shutdown();                                   // no new tasks; finish queued ones
if (!pool.awaitTermination(30, TimeUnit.SECONDS)) {
    pool.shutdownNow();                            // interrupt running tasks, return queued ones
}
```

Forgetting to shut down a pool of non-daemon threads keeps the JVM alive after `main` returns. `shutdownNow()` only *interrupts*; tasks that ignore interruption keep running.

## Diagram

```mermaid
flowchart LR
    S[invokeAll or submit task] --> C{Workers below corePoolSize 4?}
    C -- yes --> N[namedFactory starts invoice-worker-N]
    C -- no --> Q{ArrayBlockingQueue of 100 has space?}
    Q -- yes --> E[Enqueue task]
    Q -- no --> M{Workers below maximumPoolSize 4?}
    M -- yes --> X[Start extra worker]
    M -- no --> R[CallerRunsPolicy: submitting thread runs it]
    E --> W[Idle worker takes task, result into Future]
    N --> W
    X --> W
```

This is the decision path of the invoice pool above: with core and max both 4, a full `ArrayBlockingQueue` goes straight to `CallerRunsPolicy`, which slows the caller instead of creating threads or dropping work.

## When to use it and when not to

| Use | When |
|---|---|
| Bounded `ThreadPoolExecutor` | Server-side background work where overload must be controlled |
| `ScheduledExecutorService` | Periodic jobs such as cache refresh and heartbeats (catch exceptions inside the task) |
| `ForkJoinPool` / parallel streams | CPU-bound divide-and-conquer |
| Separate I/O pool plus a `Semaphore` | Many concurrent blocking calls (HTTP, JDBC) with a downstream limit |
| `CompletableFuture` with an explicit executor | Composing asynchronous steps without blocking |

Trade-offs:

- Small pools protect resources but add queueing latency; large pools reduce queueing but risk memory and contention.
- `CallerRunsPolicy` never loses work but can make a request thread do a slow job; `AbortPolicy` keeps callers fast but needs error handling.
- Avoid pools for a handful of one-off tasks in a small CLI tool; a plain thread is fine.
- Avoid blocking I/O in the common `ForkJoinPool`, which is shared by parallel streams and by `CompletableFuture`'s default async methods.

## Real-world usage

- `java.util.concurrent.ThreadPoolExecutor` sits behind `Executors.newFixedThreadPool`, `newCachedThreadPool` and `newSingleThreadExecutor`, and exposes core size, max size, queue and `RejectedExecutionHandler`.
- Tomcat's connector uses its own thread pool, configured with `maxThreads` (default 200), to handle HTTP requests, with a bounded accept queue (`acceptCount`) behind it.
- `java.util.concurrent.ScheduledThreadPoolExecutor`, returned by `Executors.newScheduledThreadPool`, runs heartbeats, cache refreshes and timeout checks in JDK-based services.
- `ForkJoinPool.commonPool()` runs parallel streams and `CompletableFuture.supplyAsync` calls that do not pass an executor.
- `java.util.concurrent.Semaphore` is the standard way to cap calls to a scarce downstream (a partner API, a legacy database) independently of how many pool threads exist.

## In an LLD interview

- **Notification service**: separate bounded pools (bulkheads) per channel, so a slow SMS provider cannot starve email; `CallerRunsPolicy` or a dead-letter queue when saturated.
- **Food delivery or cab booking**: the `CheckoutService` fans out price, ETA and coupon calls on a dedicated I/O executor and combines results with `CompletableFuture`; a scheduled executor expires unpaid orders.
- **Logger or report generator**: an async logger is a single-thread executor writing to disk; nightly reports go to a separate small pool so they never block request handling.

**What to say:** "I won't create threads per request. Invoice rendering goes to a bounded `ThreadPoolExecutor`, four to eight threads because it's CPU-heavy, with a bounded queue of a few hundred and `CallerRunsPolicy`, so overload slows callers instead of exhausting memory. Network-bound calls like the payment gateway run on a separate, larger I/O pool, with a semaphore capping concurrent calls to what the gateway allows. I'll name the threads, check every future so failures aren't lost, and shut the pools down gracefully on exit."

**Red flags interviewers notice:**

- `Executors.newFixedThreadPool` in a server with no mention of its unbounded queue.
- `submit` with ignored futures, or no plan for task failures.
- Blocking calls inside `parallelStream()` or the common pool.
- Mixing CPU and blocking I/O work in one pool, or sizing a pool without asking what the work waits on.

## Common mistakes

- **Using `newFixedThreadPool` or `newCachedThreadPool` in a server** without realising one has an unbounded queue and the other unbounded threads. Fix: construct `ThreadPoolExecutor` with explicit bounds.
- **Never calling `get()` on futures**, so task exceptions disappear. Fix: check futures, or attach `exceptionally`/`whenComplete` handlers.
- **Tasks that submit subtasks to the same bounded pool and wait for them**, which deadlocks once all workers wait. Fix: separate pools or non-blocking composition.
- **Not shutting the executor down**, so the JVM never exits, or calling `shutdownNow()` on tasks that ignore interruption. Fix: `shutdown`, `awaitTermination`, then `shutdownNow`, and make tasks respond to interrupts.
- **Using pool size as the only limit on a downstream.** Growing the pool for throughput then silently floods the database or partner API. Fix: size the pool for throughput and put a `Semaphore` (or the connection pool's maximum) in front of the scarce resource.
- **Sharing one pool for fast and slow workloads**, letting slow jobs starve latency-sensitive ones. Fix: bulkhead pools.

## Interview questions

**Q: Why use a thread pool instead of creating threads?**
Pools reuse threads, avoiding creation cost, and bound how many run at once, which protects memory and CPU. They also provide queueing, futures, scheduling and an explicit overload policy.

**Q: In what order does `ThreadPoolExecutor` use core threads, the queue and max threads?**
First it fills core threads, then it queues, and only when the queue is full does it add threads up to the maximum. If that is also exhausted, the rejection handler runs. So with an unbounded queue, the max setting has no effect.

**Q: How do you size a pool?**
For CPU-bound work, about the number of cores. For I/O-bound work, more, based on the ratio of wait to compute time, then validate by load testing. Use separate pools for unrelated workloads, and never exceed what the narrowest downstream resource can serve.

**Q: What does `CallerRunsPolicy` do and why is it useful?**
When the pool and queue are full, the submitting thread runs the task itself. That slows the producer down, giving natural back-pressure without dropping work. The cost is that a request thread may suddenly do a slow job.

**Q: How should a Java 8 service run blocking I/O calls?**
On a dedicated I/O pool sized from the wait-to-compute ratio, separate from CPU-bound pools so slow calls cannot starve them. Each Java 8 pool thread is an OS thread that stays occupied while it waits, so the pool must be larger than the core count. The downstream's capacity is enforced separately with a `Semaphore` or the connection pool's maximum. Newer JDKs add virtual threads for this case, but the semaphore rule stays the same.

**Q: What is the difference between `submit` and `execute`?**
`execute` takes a `Runnable` and returns nothing; uncaught exceptions go to the worker thread's handler. `submit` returns a `Future` and captures any exception, which you only see by calling `get()`.

**Q: What happens if a periodic task in a `ScheduledExecutorService` throws?**
The exception is captured in that task's `ScheduledFuture` and all later executions are suppressed, silently. Wrap the body in try/catch and log, so one bad run does not stop a heartbeat or cache refresh forever.

**Q: Follow-up: you set core 10, max 50, and a `LinkedBlockingQueue` with no capacity. Under load you still see only 10 threads. Why?**
Extra threads beyond core are only created when the queue rejects a task, and an unbounded queue never does. Tasks pile up in the queue while 40 allowed threads never start. Give the queue a capacity, or deliberately use a `SynchronousQueue` if you want threads to grow first.

**Q: Follow-up: after raising the I/O pool from 50 to 1,000 threads, your database starts refusing connections. What happened?**
The old pool of 50 threads was implicitly limiting concurrent queries to 50. With 1,000 threads, up to 1,000 requests reach the database layer at once. Put an explicit limit back, such as a `Semaphore` or the connection pool's own maximum with a timeout, sized to what the database can handle.

## Practice

A movie-ticket service renders ticket PDFs on a `ThreadPoolExecutor` with core size 2, max size 3, an `ArrayBlockingQueue` of capacity 2 and `AbortPolicy`. Write a program that submits six tasks that all block on a latch (so none finish early), and after each submission prints the pool size and queue size, or "rejected". Predict the output first from the four-step decision order, then release the latch and shut down cleanly.

**Hint:** Tasks 1 and 2 start core threads, 3 and 4 queue, 5 starts the extra thread, 6 is rejected.

<details>
<summary>Show solution</summary>

Because every running task waits on the latch, the pool's state after each `execute` depends only on the decision order, not on timing. After the rejection, the latch is released so all accepted tasks finish, and `awaitTermination` with a timeout guarantees the program cannot hang.

```java
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

public class Main {
    public static void main(String[] args) throws InterruptedException {
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger rendered = new AtomicInteger();
        ThreadPoolExecutor ticketPool = new ThreadPoolExecutor(
                2, 3, 30, TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(2),
                new ThreadPoolExecutor.AbortPolicy());

        for (int ticket = 1; ticket <= 6; ticket++) {
            try {
                ticketPool.execute(() -> {
                    try {
                        if (release.await(5, TimeUnit.SECONDS)) rendered.incrementAndGet();
                    } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                });
                System.out.println("ticket " + ticket + ": accepted, pool size=" + ticketPool.getPoolSize()
                        + ", queued=" + ticketPool.getQueue().size());
            } catch (RejectedExecutionException e) {
                System.out.println("ticket " + ticket + ": rejected (pool and queue full)");
            }
        }

        release.countDown();
        ticketPool.shutdown();
        boolean done = ticketPool.awaitTermination(5, TimeUnit.SECONDS);
        System.out.println("rendered: " + rendered.get() + ", terminated: " + done);
    }
}
```

```output
ticket 1: accepted, pool size=1, queued=0
ticket 2: accepted, pool size=2, queued=0
ticket 3: accepted, pool size=2, queued=1
ticket 4: accepted, pool size=2, queued=2
ticket 5: accepted, pool size=3, queued=2
ticket 6: rejected (pool and queue full)
rendered: 5, terminated: true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Purpose | Reuse threads, bound concurrency, queue work |
| Decision order | Core, then queue, then max, then reject |
| Bound the queue | Unbounded queues hide overload and disable max |
| Rejection | Abort by default; CallerRuns for back-pressure |
| Sizing | CPU-bound about cores; I/O-bound more, measured; respect downstream limits |
| Futures | `get()` surfaces task exceptions; unchecked futures lose them |
| Shutdown | shutdown, awaitTermination, then shutdownNow |
| Blocking I/O | Separate, larger I/O pool; cap the downstream with a semaphore |

## Quiz

```quiz
[
  {"q": "A ThreadPoolExecutor has core 4, max 16 and an unbounded LinkedBlockingQueue. Under heavy load, how many threads run?", "options": ["16", "4", "Unlimited", "0"], "answer": 1, "why": "Extra threads are created only when the queue is full, and an unbounded queue never fills."},
  {"q": "A Java 8 I/O pool has 50 threads, but the partner gateway allows only 20 concurrent calls. What is the cleanest fix?", "options": ["Shrink the pool to 20 and share it with CPU work", "Use newCachedThreadPool", "Keep the pool and guard the call with a Semaphore of 20 permits", "Catch the gateway's errors and retry immediately"], "answer": 2, "why": "The pool size controls waiting capacity; a semaphore enforces the downstream limit independently."},
  {"q": "A task submitted with submit() throws an exception. Where does it appear?", "options": ["It crashes the JVM", "It is printed and lost", "It kills the pool", "It is re-thrown, wrapped in ExecutionException, when calling Future.get()"], "answer": 3, "why": "submit captures the exception in the Future, and get() re-throws it wrapped."},
  {"q": "A cache-refresh task scheduled with scheduleAtFixedRate throws once. What happens next?", "options": ["Its future runs are silently cancelled", "It retries immediately", "The executor shuts down", "The exception is logged and the schedule continues"], "answer": 0, "why": "A periodic task that throws has its subsequent executions suppressed; the exception is only visible through its ScheduledFuture."},
  {"q": "Which policy gives back-pressure without dropping tasks when a bounded pool is saturated?", "options": ["DiscardPolicy", "DiscardOldestPolicy", "CallerRunsPolicy", "AbortPolicy"], "answer": 2, "why": "The submitting thread runs the task itself, which slows the producer while keeping the work."}
]
```
