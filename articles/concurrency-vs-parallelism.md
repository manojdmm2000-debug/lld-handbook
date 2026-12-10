---
title: Concurrency vs Parallelism
importance: Medium
minutes: 16
summary: Learn the difference between structuring work as overlapping tasks and executing work simultaneously on many cores, and when each one helps.
---

> **In one line:** Concurrency is about *dealing with* many things at once (how the program is structured); parallelism is about *doing* many things at once (how it is executed on multiple cores).

> **Analogy:** One chef with four pans on the stove is concurrent: she flips one omelette while the rice boils and the sauce reduces, but she only has two hands. Four chefs each cooking their own dish are parallel. The analogy breaks down slightly in one place: a real chef chooses when to switch pans, while a thread can be switched out by the OS between any two instructions, which is why races appear even with "one chef".

A food delivery backend handles thousands of open orders. Each order spends most of its life waiting: for the restaurant to accept, for the kitchen, for a rider. If the server processed one order start-to-finish before touching the next, customers would wait for strangers' biryani to be cooked. The fix is not necessarily more CPUs; it is letting the system make progress on many orders whose lifetimes overlap. Separately, when the finance team runs a nightly job that sums two million bills, the work is pure computation, and splitting it across eight cores really does make it several times faster. Those are two different problems, and the words for them are concurrency and parallelism.

## The idea

### Two properties, not two techniques

**Concurrency** is a property of how a program is *structured*: it is made of independent tasks whose lifetimes overlap. They may take turns on a single core (interleaving), or they may run on many cores. The point is that the program can make progress on task B while task A is waiting.

**Parallelism** is a property of how a program is *executed*: two or more computations are literally happening at the same instant on different hardware (cores, CPUs, machines).

Because one is about structure and the other about execution, you can have either without the other:

| Situation | Concurrent? | Parallel? | Example |
|---|---|---|---|
| One thread runs one task to completion, then the next | No | No | A simple batch script |
| One thread interleaves many tasks | Yes | No | Node.js event loop, a Swing event dispatch thread, a Netty event loop serving many channels |
| Many cores executing slices of one computation | Not really (one logical task) | Yes | `Arrays.stream(bigArray).parallel().sum()`, SIMD instructions |
| Many threads handling many requests on many cores | Yes | Yes | A Java web server (Tomcat, Jetty) using its worker thread pool under load |

> **Key insight:** You *design* for concurrency; the hardware and scheduler *may* give you parallelism. Code that is correct only when tasks never overlap in real time is broken, because you rarely control how many cores the scheduler actually uses.

### I/O-bound versus CPU-bound

The kind of work decides which tool helps.

- **I/O-bound work** spends its time waiting on network, disk, a database or another service. Concurrency is the win here: while one task waits, the CPU serves others. Ten slow API calls issued concurrently finish in roughly the time of the slowest call, even on one core.
- **CPU-bound work** spends its time computing: hashing, compressing, pricing, image resizing. Only parallelism makes it faster, and only up to the number of cores. Running 64 CPU-bound threads on 8 cores adds context switches, not speed.

A useful sizing rule for a pool doing blocking I/O comes from Brian Goetz: threads ≈ cores × (1 + wait time / compute time). For pure CPU work the ratio is near zero, so threads ≈ cores. See [Thread Pools and Executors](#thread-pools-and-executors) for how that maps onto `ExecutorService`.

### Interleaving, preemption and the scheduler

**Interleaving** means the scheduler switches between tasks so each gets turns. There are two flavours:

- **Cooperative**: a task gives up control voluntarily, at an `await`, a callback boundary or a blocking call. Event loops and coroutines work this way.
- **Preemptive**: the OS can stop a thread between any two machine instructions. Java threads are preemptively scheduled by the operating system.

Preemption is why a race needs no parallelism. If thread A reads a counter, is preempted, and thread B increments the same counter, A's later write erases B's update. One core is enough to lose data. See [Thread Safety](#thread-safety).

### Doing I/O concurrency in Java 8

Every Java 8 `Thread` is an operating-system thread with its own stack (typically 512 KB to 1 MB reserved), so "one thread per waiting task" stops scaling somewhere in the thousands. Java 8 gives three ways to get lots of I/O concurrency anyway:

- **A bigger, bounded I/O pool.** Size an `ExecutorService` with the Goetz formula above; if tasks wait 95% of the time, a pool of about 20 threads per core keeps the CPU busy. Keep it separate from any CPU-bound pool.
- **`CompletableFuture` composition.** `supplyAsync(call, ioPool)` for each downstream call, then `thenCombine` or `allOf` to merge results, so the caller is not blocked while the calls overlap.
- **Non-blocking I/O.** A `java.nio.channels.Selector` lets one thread watch thousands of sockets and handle whichever is ready, the event-loop model that Netty builds on.

None of these adds parallelism: CPU-bound work is still limited by the core count, however many threads wait. Later JDKs (Project Loom) added JVM-managed lightweight threads to make thread-per-request cheap again; the Java 8 tools above solve the same problem with pools and callbacks.

> **Interview tip:** When an interviewer asks "would more threads speed this up?", answer with the workload type. Waiting-heavy: yes, up to the limit of what the downstream system can take. Compute-heavy: no, the core count is the limit, and extra threads only add context switches.

### Limits on speed-up

**Amdahl's law** says that if a fraction *s* of the work must run serially, the best possible speed-up with unlimited cores is 1 / *s*. With 10% serial work the ceiling is 10x. In practice you hit lower ceilings first: contention on shared locks, cache lines bouncing between cores (false sharing), memory bandwidth, and the cost of splitting and merging. **Gustafson's law** is the optimistic counterpart: if the problem grows with the machine, a larger total amount of work gets done in the same time.

### Where it sits next to neighbouring ideas

- **Asynchrony** is about not blocking the caller (a `CompletableFuture`, a callback). It is a way to express concurrency, not a synonym for parallelism.
- **Multiprocessing** gives parallelism with isolated memory; threads share memory. See [Processes vs Threads](#processes-vs-threads).
- The moment your design is concurrent, shared mutable state becomes a hazard, and the moment it is parallel, each core's caches add [Memory Visibility](#memory-visibility) problems on top.

## How it works in code

The program below shows both ideas side by side. First, a tiny round-robin loop on **one** thread interleaves the stages of two orders. This is concurrency with zero parallelism: the output alternates because the tasks take turns, not because two cores are working. Second, a CPU-bound sum over two million values runs sequentially and then with a parallel stream, which splits the array across the common `ForkJoinPool` and combines partial sums.

```java
import java.util.*;
import java.util.stream.*;

// A task that advances one small step each time it is given the CPU.
interface Step { boolean runOneStep(); }   // returns true when finished

class OrderTask implements Step {
    private final String orderId;
    private final List<String> stages;
    private int next = 0;
    OrderTask(String orderId, List<String> stages) { this.orderId = orderId; this.stages = stages; }
    public boolean runOneStep() {
        System.out.println(orderId + " -> " + stages.get(next));
        next++;
        return next == stages.size();
    }
}

// One thread, many tasks: concurrency without parallelism (like an event loop).
class RoundRobinLoop {
    private final Deque<Step> ready = new ArrayDeque<>();
    void submit(Step s) { ready.add(s); }
    void run() {
        while (!ready.isEmpty()) {
            Step s = ready.poll();
            if (!s.runOneStep()) ready.add(s);   // not done: go to the back of the line
        }
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println("== Concurrency: two orders interleaved on ONE thread ==");
        RoundRobinLoop loop = new RoundRobinLoop();
        loop.submit(new OrderTask("order-A", Arrays.asList("accept", "cook", "dispatch")));
        loop.submit(new OrderTask("order-B", Arrays.asList("accept", "cook", "dispatch")));
        loop.run();

        System.out.println("== Parallelism: one big sum split across cores ==");
        long[] billsInPaise = LongStream.rangeClosed(1, 2_000_000).toArray();
        long sequential = Arrays.stream(billsInPaise).sum();
        long parallel = Arrays.stream(billsInPaise).parallel().sum();
        System.out.println("sequential total = " + sequential);
        System.out.println("parallel total   = " + parallel);
        System.out.println("same answer: " + (sequential == parallel));
    }
}
```

```output
== Concurrency: two orders interleaved on ONE thread ==
order-A -> accept
order-B -> accept
order-A -> cook
order-B -> cook
order-A -> dispatch
order-B -> dispatch
== Parallelism: one big sum split across cores ==
sequential total = 2000001000000
parallel total   = 2000001000000
same answer: true
```

The interleaved output is fully deterministic because a single thread decides the order. Real thread schedulers make no such promise, which is why multithreaded programs need [Synchronization](#synchronization). The parallel sum gives the same answer because addition of `long` values is associative and each chunk is independent: nothing is shared while summing.

> **Watch out:** The parallel result is only equal here because the reduction is associative and side-effect free. Summing `double` values in parallel can give a slightly different answer from the sequential sum, because floating-point addition is not associative and the chunks are combined in a different grouping.

A short fragment showing the same concurrency idea with threads instead of a hand-written loop:

```java
ExecutorService io = Executors.newFixedThreadPool(16);   // I/O pool, larger than the core count
try {
    io.submit(() -> trackOrder("order-A"));   // spends most time waiting on network
    io.submit(() -> trackOrder("order-B"));   // makes progress while A waits
} finally {
    io.shutdown();                            // accept no new tasks
    io.awaitTermination(1, TimeUnit.MINUTES); // wait for both tasks to finish
}
```

Whether those two tasks also run in parallel depends on the hardware and the scheduler, not on your code.

## Diagram

```mermaid
classDiagram
    class Step {
        <<interface>>
        +runOneStep() boolean
    }
    class OrderTask {
        -orderId String
        -stages List
        -next int
        +runOneStep() boolean
    }
    class RoundRobinLoop {
        -ready Deque
        ~submit(Step s)
        ~run()
    }
    class Main {
        +main(String[] args)$
    }
    Step <|.. OrderTask
    RoundRobinLoop o-- Step : ready queue
    Main --> RoundRobinLoop : concurrency on one thread
    Main ..> LongStream : parallel().sum() on ForkJoinPool
```

`RoundRobinLoop` gives concurrency by cycling `Step` tasks on one thread, while `Main` gets parallelism separately by handing the sum to a parallel stream.

## When to use it and when not to

| Use concurrency when | Use parallelism when |
|---|---|
| Tasks spend time waiting (HTTP calls, DB queries, user input) | Work is CPU-bound and splits into independent chunks |
| You need responsiveness: a UI thread must not freeze | The data set is large enough to beat the overhead of splitting (often 10,000+ cheap elements) |
| You serve many independent clients | Chunks do not share mutable state and the combine step is cheap |

Trade-offs to keep in mind:

- Concurrency adds design cost: shared state, ordering, cancellation, error propagation. If a single-threaded design meets the latency target, it is easier to reason about and test.
- Parallel streams on tiny collections are often *slower* than sequential ones because forking and joining has a fixed cost.
- Parallel streams share the JVM-wide common `ForkJoinPool` (default parallelism is cores minus one). Running blocking I/O inside them starves every other parallel stream in the process.
- Adding threads to CPU-bound work beyond the core count gives no speed-up, only context-switch overhead and more memory.
- A larger I/O pool reduces waiting, but each thread costs stack memory, and it does not remove the need for synchronization, timeouts or back-pressure on the downstream system you are calling.

## Real-world usage

- `java.util.stream` parallel streams and `Arrays.parallelSort` split CPU-bound work across `ForkJoinPool.commonPool()`.
- `ThreadPoolExecutor` (behind `Executors.newFixedThreadPool`) is how Java 8 servers bound concurrency: web servers such as Tomcat and Jetty hand each request to a worker from a fixed-size pool.
- `java.nio.channels.Selector` lets one thread multiplex thousands of sockets. Netty, which underlies many Java network servers, builds on it: each channel lives on a single event-loop thread, and parallelism comes from having several event loops.
- `CompletableFuture.supplyAsync(...).thenCombine(...)` expresses concurrent calls to several downstream services and merges their results without blocking the caller.
- Swing and JavaFX require all UI updates on one thread (the event dispatch thread and the JavaFX Application Thread), a deliberate single-threaded concurrency model.

## In an LLD interview

- **Food delivery / cab booking**: fetching ETA, surge price and driver list for a booking are independent I/O calls. Issuing them concurrently in a `BookingService` cuts latency to the slowest call. Saying "this is I/O-bound, so I would issue the calls concurrently with `CompletableFuture` on an I/O executor, not add CPU cores" shows judgement.
- **Notification service**: sending email, SMS and push for one event is concurrent fan-out; the `NotificationDispatcher` should not wait for SMS before starting email.
- **Logger or report generator**: compressing or aggregating large log files is CPU-bound, so a pool sized to the core count (or a parallel stream) is the right shape.

**What to say:** "I'll first classify each operation as I/O-bound or CPU-bound. The booking flow is mostly waiting on other services, so I'll make those calls concurrently with `CompletableFuture` on a dedicated I/O pool, and I don't need more cores for that. The nightly settlement job is CPU-bound, so I'll split it into independent chunks and run them in parallel on a pool sized to the core count. Either way, anything shared between tasks has to be thread-safe, because concurrency alone can cause races."

**Red flags interviewers notice:**

- Using "concurrent" and "parallel" interchangeably, or claiming single-threaded code cannot race.
- Proposing a thread per request with platform threads for 100,000 connections without discussing memory.
- Reaching for `parallelStream()` around blocking HTTP calls.
- Claiming that more threads than cores make CPU-heavy code faster.

## Common mistakes

- **Saying concurrency means simultaneous execution.** It means lifetimes overlap; simultaneity is optional. Fix: define it as structure and parallelism as execution.
- **Assuming one core or one thread rules out races.** Preemption or an interleaved callback can suspend a task halfway through an update. Fix: protect shared state whenever tasks overlap.
- **Side effects inside a parallel stream**, such as `list.add(x)` on an `ArrayList`. That is a data race. Fix: use `collect(Collectors.toList())` and keep the lambda pure.
- **Parallelising I/O-bound work with a CPU-sized pool.** Eight platform threads waiting on a slow API still finish only eight calls at a time. Fix: more concurrency (a larger I/O pool or async calls), with a limit to protect the downstream.
- **Expecting linear speed-up.** Serial sections, shared locks, memory bandwidth and merge steps all cap gains. Fix: measure, and apply Amdahl's law before promising numbers.
- **Blocking in the common pool.** A `join()` on a slow future inside a parallel stream ties up a shared worker. Fix: run blocking work on a dedicated executor.

## Interview questions

**Q: Can you have concurrency without parallelism?**
Yes. A single-threaded event loop such as Node.js, or a GUI dispatch thread, interleaves many tasks on one core. Each task makes progress over time even though only one runs at any instant.

**Q: Can you have parallelism without concurrency?**
In a loose sense yes: data parallelism, like SIMD instructions or a parallel sum, executes one logical operation on many cores at once. There are not multiple independent tasks, just one computation split up.

**Q: A service is slow because it calls three downstream APIs one after another. Do you need more cores?**
Usually not. The work is I/O-bound, so issuing the three calls concurrently, for example with `CompletableFuture.supplyAsync` on an I/O executor, cuts latency to roughly the slowest call. More cores help CPU-bound work, not waiting.

**Q: What limits the speed-up from parallelism?**
Amdahl's law: the serial portion caps the maximum gain at 1 divided by the serial fraction. Contention on shared locks, false sharing of cache lines, memory bandwidth and the cost of splitting and merging also reduce real speed-ups.

**Q: Why are races possible even with just one CPU core?**
Because the OS preempts threads between instructions. If thread A reads a counter, is preempted, and thread B increments it, A's later write overwrites B's update. Interleaving is enough; parallelism is not required.

**Q: Does creating more threads than cores give you more parallelism?**
No. At most one thread per core executes at any instant, so CPU-bound work is limited by the core count however many threads exist. Extra threads help only when they spend time blocked, because then other threads can use the idle cores; for pure computation they add context switches and memory.

**Q: When would you avoid a parallel stream?**
On small collections, when the operation blocks on I/O, when elements must be processed in order with side effects, or inside a server where the shared common pool is already busy with other requests.

**Q: Follow-up: your parallel stream gives a different total each run when summing doubles. Is that a race?**
Not necessarily. Floating-point addition is not associative, so combining chunks in a different grouping can change the last few digits. If the lambda touches no shared mutable state, it is a rounding effect; use `BigDecimal` or a compensated sum if exact results matter.

**Q: Follow-up: you grew a blocking service's I/O pool from 8 to 200 threads and throughput did not improve. What would you check?**
Whether the real bottleneck is a fixed downstream limit, such as a 10-connection database pool, which throttles any number of threads. Also whether the work is actually CPU-bound, whether a shared `synchronized` section serialises the calls, and whether the extra threads' memory and context switching are now costing more than they save.

## Practice

A cab booking app must show the cheapest quote from three providers. Each provider call takes about 200 ms of network waiting. Write a `QuoteAggregator` that calls all three concurrently on a thread pool and returns the cheapest quote. Prove in the output that the calls really overlapped, without printing any timings, so the output stays deterministic.

**Hint:** Make each simulated provider call wait on a `CountDownLatch(3)` with a timeout; it can only be released if all three calls are in flight at once.

<details>
<summary>Show solution</summary>

Each provider task counts down a shared latch and then waits for it. If the calls ran one after another, the first would time out, so `allInFlightTogether` being true proves the overlap. `invokeAll` returns futures in submission order, so the printed list is stable.

```java
import java.util.*;
import java.util.concurrent.*;

final class Quote {
    private final String provider;
    private final int fareInRupees;
    Quote(String provider, int fareInRupees) { this.provider = provider; this.fareInRupees = fareInRupees; }
    String provider() { return provider; }
    int fareInRupees() { return fareInRupees; }
    @Override public String toString() { return provider + " Rs " + fareInRupees; }
}

class QuoteAggregator {
    private final CountDownLatch inFlight = new CountDownLatch(3);
    private volatile boolean allInFlightTogether = true;

    private Quote callProvider(String provider, int fare) throws InterruptedException {
        inFlight.countDown();                                  // "request sent"
        if (!inFlight.await(2, TimeUnit.SECONDS)) allInFlightTogether = false;
        Thread.sleep(200);                                     // simulated network wait
        return new Quote(provider, fare);
    }

    Quote cheapest() throws Exception {
        List<Callable<Quote>> calls = Arrays.<Callable<Quote>>asList(
            () -> callProvider("CityCabs", 240),
            () -> callProvider("ZoomRide", 215),
            () -> callProvider("MetroTaxi", 260));
        ExecutorService io = Executors.newFixedThreadPool(3);   // one thread per in-flight call
        try {
            List<Quote> quotes = new ArrayList<>();
            for (Future<Quote> f : io.invokeAll(calls, 5, TimeUnit.SECONDS)) quotes.add(f.get());
            System.out.println("quotes: " + quotes);
            return quotes.stream().min(Comparator.comparingInt(Quote::fareInRupees)).get();
        } finally {
            io.shutdown();
        }
    }

    boolean callsOverlapped() { return allInFlightTogether; }
}

public class Main {
    public static void main(String[] args) throws Exception {
        QuoteAggregator aggregator = new QuoteAggregator();
        Quote best = aggregator.cheapest();
        System.out.println("cheapest: " + best);
        System.out.println("all 3 calls in flight at once: " + aggregator.callsOverlapped());
    }
}
```

```output
quotes: [CityCabs Rs 240, ZoomRide Rs 215, MetroTaxi Rs 260]
cheapest: ZoomRide Rs 215
all 3 calls in flight at once: true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Concurrency | Structure: overlapping tasks, may interleave on one core |
| Parallelism | Execution: simultaneous work on multiple cores |
| I/O-bound | Gains from concurrency (async calls, larger I/O pools, NIO) |
| CPU-bound | Gains from parallelism, up to the core count |
| Amdahl's law | Max speed-up is 1 / serial fraction |
| Parallel streams | Common ForkJoinPool; no blocking, no shared side effects |
| Thread count | Beyond the core count helps only tasks that block |
| Races | Possible with interleaving alone, no second core needed |

## Quiz

```quiz
[
  {"q": "A Node.js server handling many requests on one thread is an example of:", "options": ["Parallelism without concurrency", "Concurrency without parallelism", "Neither", "Both concurrency and parallelism"], "answer": 1, "why": "Tasks overlap in time by taking turns on a single thread, but nothing runs simultaneously."},
  {"q": "Which workload benefits most from adding CPU cores?", "options": ["Calling five slow REST APIs", "Waiting for user input", "Reading rows from a remote database", "Hashing a large file in independent chunks"], "answer": 3, "why": "Hashing independent chunks is CPU-bound and splittable, so parallel execution shortens it."},
  {"q": "If 20% of a job must run serially, the best possible speed-up with unlimited cores is:", "options": ["5x", "20x", "Unlimited", "2x"], "answer": 0, "why": "By Amdahl's law the maximum speed-up is 1 divided by the serial fraction, which is 1 / 0.2 = 5."},
  {"q": "A team moves an image-resizing service (pure CPU work) from a fixed pool of 8 threads to a pool of 200 threads on an 8-core box. What happens to throughput?", "options": ["It rises roughly 25x", "It stays about the same, or drops slightly", "It drops to zero", "It doubles because threads share cores"], "answer": 1, "why": "Only 8 threads can execute at once, so CPU-bound throughput is still bounded by 8 cores; the extra threads add context switching."},
  {"q": "Two threads on a single-core machine both run count++ on a shared int. Which is true?", "options": ["Updates can be lost because a thread can be preempted mid-update", "No race is possible with one core", "The JVM serialises ++ automatically on one core", "Only volatile fields can lose updates"], "answer": 0, "why": "count++ is read-modify-write, and preemption between the read and the write lets another thread's update be overwritten."}
]
```
