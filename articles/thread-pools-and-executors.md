---
title: Thread Pools and Executors
importance: High
minutes: 17
summary: Why reuse threads, how ThreadPoolExecutor's core, max, queue and rejection settings interact, how to size pools, and where Java 21 virtual threads fit.
---

> **In one line:** A thread pool keeps a set of worker threads that take tasks from a queue, and the `Executor` framework separates *what* to run (tasks) from *how* it runs (threads, queueing, scheduling, overload policy).

> **Analogy:** A taxi rank with a fixed fleet. Passengers (tasks) join a queue of limited length; free taxis (worker threads) pick up the next passenger and come back for more, so you never buy a new car per passenger. When the queue is full, the rank manager decides: call in a few spare cars, turn people away, or ask the passenger to drive themselves (that is `CallerRunsPolicy`). Where it breaks down: virtual threads are more like ride-share bikes, so cheap that you give every passenger their own and only limit the scarce thing they all need, such as parking at the destination.

A hotel booking platform generates a PDF invoice when a guest checks out. The first version did `new Thread(() -> renderInvoice(b)).start()` for each checkout. On a conference weekend, 3,000 checkouts in ten minutes created 3,000 threads; memory spiked, the CPU spent its time switching between threads, and the JVM eventually failed with `OutOfMemoryError: unable to create native thread`. Nothing about the invoice code was wrong. The problem was unbounded thread creation, and the fix is a bounded pool with a bounded queue and a clear policy for overload.

## The idea

Creating a platform thread is relatively expensive (an OS thread plus a stack that typically reserves around 1 MB of address space), and running far more runnable threads than cores just adds context switching. A pool reuses a fixed set of workers and queues work for them. It is a [producer-consumer](#producer-consumer-problem) system: callers produce tasks, workers consume them.

### The Executor framework

| Type | Role |
|---|---|
| `Executor` | `execute(Runnable)`: the minimal "run this somehow" |
| `ExecutorService` | Adds `submit` (returns a `Future`), `invokeAll`, `invokeAny`, `shutdown`, `awaitTermination`, and `close()` since Java 19 |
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
| `newVirtualThreadPerTaskExecutor()` (Java 21+) | New virtual thread per task, no pooling | Limit access to scarce resources with a semaphore, not pool size |

For production services, many teams construct `ThreadPoolExecutor` directly so that the queue bound, thread names and rejection policy are explicit.

### Sizing

- **CPU-bound** work: about the number of cores (`Runtime.getRuntime().availableProcessors()`), perhaps plus one.
- **I/O-bound** work: more threads than cores, roughly `cores * (1 + wait time / compute time)`. Measure rather than guess.
- **Bulkheads**: separate pools for separate workloads, so slow report generation cannot starve checkout.
- **Downstream limits**: a pool of 200 threads all calling a database with a 20-connection pool simply queues 180 threads on the connection pool. Size against the narrowest resource.

> **Watch out:** In containers, `availableProcessors()` reflects the container's CPU limit on modern JDKs (container awareness has been on by default since JDK 10 and was backported to 8u191). On old JVMs it reported the host's cores, producing pools many times too large.

### Virtual threads (Java 21+)

Virtual threads (JEP 444, final in Java 21) are lightweight threads scheduled by the JVM onto a small set of carrier platform threads, by default a `ForkJoinPool` sized to the core count. When a virtual thread blocks on I/O, `sleep`, or most `java.util.concurrent` waits, it unmounts and frees its carrier. That makes "one thread per task" practical for hundreds of thousands of concurrent blocking tasks.

Guidelines: do not pool virtual threads; create one per task. They do not make CPU-bound work faster ([Concurrency vs Parallelism](#concurrency-vs-parallelism) explains why). To cap load on a database or API, use a [`Semaphore`](#locks-vs-semaphores) rather than a small pool. In Java 21 to 23, blocking inside a `synchronized` block *pins* the virtual thread to its carrier; JDK 24 (JEP 491) removed that for `synchronized`, though some cases such as native calls still pin. Spring Boot 3.2+ can run request handling on virtual threads with `spring.threads.virtual.enabled=true`. Structured concurrency (`StructuredTaskScope`) is still a preview API in JDK 25, so treat it as an option to mention rather than a default.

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

record Invoice(int hotelBookingId, int nights, int ratePerNight) {}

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

The next program runs 10,000 blocking tasks with Java 21's virtual-thread executor. With a 4-thread platform pool, 10,000 tasks sleeping 50 ms would take over two minutes; with virtual threads they overlap and finish in well under a second on typical hardware.

```java
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.*;

public class Main {
    public static void main(String[] args) throws Exception {
        // Java 21+: one cheap virtual thread per task. Good for blocking I/O-style work.
        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<Integer>> futures = IntStream.range(0, 10_000)
                    .mapToObj(i -> executor.submit(() -> {
                        Thread.sleep(Duration.ofMillis(50));   // simulated remote call
                        return Thread.currentThread().isVirtual() ? 1 : 0;
                    }))
                    .toList();
            int virtualCount = 0;
            for (Future<Integer> f : futures) virtualCount += f.get();
            System.out.println("tasks completed on virtual threads: " + virtualCount);
        } // close() waits for all tasks, then shuts the executor down
    }
}
```

```output
tasks completed on virtual threads: 10000
```

`ExecutorService` implements `AutoCloseable` since Java 19, so the try-with-resources block waits for every task before closing.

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
```

This is the decision path of the invoice pool above: with core and max both 4, a full `ArrayBlockingQueue` goes straight to `CallerRunsPolicy`, which slows the caller instead of creating threads or dropping work.

## When to use it and when not to

| Use | When |
|---|---|
| Bounded `ThreadPoolExecutor` | Server-side background work where overload must be controlled |
| `ScheduledExecutorService` | Periodic jobs such as cache refresh and heartbeats (catch exceptions inside the task) |
| `ForkJoinPool` / parallel streams | CPU-bound divide-and-conquer |
| Virtual thread per task | Many concurrent blocking calls (HTTP, JDBC), request-per-thread servers |
| `CompletableFuture` with an explicit executor | Composing asynchronous steps without blocking |

Trade-offs:

- Small pools protect resources but add queueing latency; large pools reduce queueing but risk memory and contention.
- `CallerRunsPolicy` never loses work but can make a request thread do a slow job; `AbortPolicy` keeps callers fast but needs error handling.
- Avoid pools for a handful of one-off tasks in a small CLI tool; a plain thread is fine.
- Avoid blocking I/O in the common `ForkJoinPool`, which is shared by parallel streams and by `CompletableFuture`'s default async methods.

## Real-world usage

- `java.util.concurrent.ThreadPoolExecutor` sits behind `Executors.newFixedThreadPool`, `newCachedThreadPool` and `newSingleThreadExecutor`, and exposes core size, max size, queue and `RejectedExecutionHandler`.
- Tomcat's connector uses its own thread pool, configured with `maxThreads` (default 200), to handle HTTP requests; Spring Boot exposes it as `server.tomcat.threads.max`.
- Spring's `ThreadPoolTaskExecutor` wraps a `ThreadPoolExecutor` for `@Async` methods, with `corePoolSize`, `maxPoolSize` and `queueCapacity` properties.
- `ForkJoinPool.commonPool()` runs parallel streams and `CompletableFuture.supplyAsync` calls that do not pass an executor.
- `Executors.newVirtualThreadPerTaskExecutor()` (Java 21+) and Spring Boot's `spring.threads.virtual.enabled` move blocking request handling onto virtual threads.

## In an LLD interview

- **Notification service**: separate bounded pools (bulkheads) per channel, so a slow SMS provider cannot starve email; `CallerRunsPolicy` or a dead-letter queue when saturated.
- **Food delivery or cab booking**: the `CheckoutService` fans out price, ETA and coupon calls on an I/O executor (or virtual threads) and combines results with `CompletableFuture`; a scheduled executor expires unpaid orders.
- **Logger or report generator**: an async logger is a single-thread executor writing to disk; nightly reports go to a separate small pool so they never block request handling.

**What to say:** "I won't create threads per request. Invoice rendering goes to a bounded `ThreadPoolExecutor`, four to eight threads because it's CPU-heavy, with a bounded queue of a few hundred and `CallerRunsPolicy`, so overload slows callers instead of exhausting memory. Network-bound calls like the payment gateway run on virtual threads, with a semaphore capping concurrent calls to what the gateway allows. I'll name the threads, check every future so failures aren't lost, and shut the pools down gracefully on exit."

**Red flags interviewers notice:**

- `Executors.newFixedThreadPool` in a server with no mention of its unbounded queue.
- `submit` with ignored futures, or no plan for task failures.
- Blocking calls inside `parallelStream()` or the common pool.
- Pooling virtual threads, or sizing a pool without asking what the work waits on.

## Common mistakes

- **Using `newFixedThreadPool` or `newCachedThreadPool` in a server** without realising one has an unbounded queue and the other unbounded threads. Fix: construct `ThreadPoolExecutor` with explicit bounds.
- **Never calling `get()` on futures**, so task exceptions disappear. Fix: check futures, or attach `exceptionally`/`whenComplete` handlers.
- **Tasks that submit subtasks to the same bounded pool and wait for them**, which deadlocks once all workers wait. Fix: separate pools or non-blocking composition.
- **Not shutting the executor down**, so the JVM never exits, or calling `shutdownNow()` on tasks that ignore interruption. Fix: `shutdown`, `awaitTermination`, then `shutdownNow`, and make tasks respond to interrupts.
- **Pooling virtual threads** or using a tiny virtual-thread "pool" as a concurrency limiter. Fix: one per task plus a `Semaphore`.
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

**Q: What are virtual threads and when should you use them?**
Java 21 virtual threads are cheap JVM-managed threads that unmount from their carrier while blocked. Use one per task for high-concurrency blocking workloads like HTTP handlers or JDBC calls. They do not speed up CPU-bound work, and you limit resource use with semaphores rather than pool size.

**Q: What is the difference between `submit` and `execute`?**
`execute` takes a `Runnable` and returns nothing; uncaught exceptions go to the worker thread's handler. `submit` returns a `Future` and captures any exception, which you only see by calling `get()`.

**Q: What happens if a periodic task in a `ScheduledExecutorService` throws?**
The exception is captured in that task's `ScheduledFuture` and all later executions are suppressed, silently. Wrap the body in try/catch and log, so one bad run does not stop a heartbeat or cache refresh forever.

**Q: Follow-up: you set core 10, max 50, and a `LinkedBlockingQueue` with no capacity. Under load you still see only 10 threads. Why?**
Extra threads beyond core are only created when the queue rejects a task, and an unbounded queue never does. Tasks pile up in the queue while 40 allowed threads never start. Give the queue a capacity, or deliberately use a `SynchronousQueue` if you want threads to grow first.

**Q: Follow-up: after moving to virtual threads, your database starts refusing connections. What happened?**
The old pool of, say, 50 threads was implicitly limiting concurrent queries to 50. With a virtual thread per request, thousands of requests reach the database layer at once. Put an explicit limit back, such as a `Semaphore` or the connection pool's own maximum with a timeout, sized to what the database can handle.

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
| Virtual threads | Java 21+, one per task, limit with semaphores |

## Quiz

```quiz
[
  {"q": "A ThreadPoolExecutor has core 4, max 16 and an unbounded LinkedBlockingQueue. Under heavy load, how many threads run?", "options": ["16", "4", "Unlimited", "0"], "answer": 1, "why": "Extra threads are created only when the queue is full, and an unbounded queue never fills."},
  {"q": "How should virtual threads be used in Java 21+?", "options": ["Pool them in a fixed-size pool", "Use them only for CPU-bound work", "Create one per task and limit scarce resources with a semaphore", "Avoid them with blocking I/O"], "answer": 2, "why": "Virtual threads are cheap to create and are meant to be one per task, especially for blocking work."},
  {"q": "A task submitted with submit() throws an exception. Where does it appear?", "options": ["It crashes the JVM", "It is printed and lost", "It kills the pool", "It is re-thrown, wrapped in ExecutionException, when calling Future.get()"], "answer": 3, "why": "submit captures the exception in the Future, and get() re-throws it wrapped."},
  {"q": "A cache-refresh task scheduled with scheduleAtFixedRate throws once. What happens next?", "options": ["Its future runs are silently cancelled", "It retries immediately", "The executor shuts down", "The exception is logged and the schedule continues"], "answer": 0, "why": "A periodic task that throws has its subsequent executions suppressed; the exception is only visible through its ScheduledFuture."},
  {"q": "Which policy gives back-pressure without dropping tasks when a bounded pool is saturated?", "options": ["DiscardPolicy", "DiscardOldestPolicy", "CallerRunsPolicy", "AbortPolicy"], "answer": 2, "why": "The submitting thread runs the task itself, which slows the producer while keeping the work."}
]
```
