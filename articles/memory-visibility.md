---
title: Memory Visibility
importance: High
minutes: 17
summary: Why one thread may not see another's writes, how the Java Memory Model's happens-before rules fix it, and when volatile is and is not enough.
---

> **In one line:** Memory visibility is whether a write made by one thread is guaranteed to be seen by another; in Java it is guaranteed only when a happens-before relationship links the write and the read.

> **Analogy:** Each thread works from its own printed copy of a shared team wiki page. Edits go to the central page eventually, but nobody is obliged to reprint their copy, so a colleague can work for hours from an outdated printout. A happens-before edge is a rule like "whenever someone rings the bell, everyone who hears it reprints the page before continuing": `volatile` writes, lock releases and `join()` are the bells. Where it breaks down: real CPUs and JIT compilers do not only keep stale copies, they can also reorder the edits, so you might see the second change before the first.

A school's grading system has a background job that syncs marks to the parent portal. An admin clicks "Stop sync" and the UI thread sets `stopRequested = true`. The sync thread checks that flag in a loop, yet it keeps running for hours. No lock was involved, no exception was thrown, and on the developer's laptop it stopped fine. The flag was a plain `boolean`, and the JIT compiler was allowed to read it once, keep it in a register and turn the loop into `while (true)`. That is a visibility bug, and understanding it is what separates "I use synchronized" from actually knowing why concurrent code is correct.

## The idea

### Why writes can be invisible

Three layers can delay or reorder what other threads observe:

- **CPU caches and store buffers**: each core writes to its own store buffer first; other cores see the value later.
- **Compiler and JIT optimisations**: a field read inside a loop can be hoisted out of it if the compiler sees no synchronization; independent statements can be reordered.
- **CPU reordering**: processors may execute or commit memory operations out of program order, more aggressively on ARM than on x86.

Single-threaded code never notices, because every optimisation preserves the result *for that thread* ("as-if-serial" semantics). Other threads get no promise unless you create one.

### The Java Memory Model and happens-before

The Java Memory Model (JMM, JLS chapter 17, revised by JSR-133 in Java 5) defines **happens-before (HB)**: if action A happens-before action B, then A's effects, and everything before A in its thread, are visible to B. The main HB rules:

| Rule | Meaning |
|---|---|
| Program order | Within one thread, each action HB the next |
| Monitor lock | Unlocking a monitor HB every later lock of the same monitor |
| Volatile | A write to a volatile field HB every later read of that field |
| Thread start | `t.start()` HB every action in thread `t` |
| Thread termination | Every action in `t` HB another thread returning from `t.join()` or seeing `t.isAlive()` return false |
| Interruption | `t.interrupt()` HB the point where `t` detects the interrupt |
| Final fields | Constructor writes to final fields are visible once construction completes (without `this` escape) |
| Library guarantees | Putting into a concurrent collection HB taking out; `countDown()` HB return from `await()`; task completion HB `Future.get()` returning |
| Transitivity | If A HB B and B HB C, then A HB C |

> **Key insight:** Happens-before is about *pairs* of actions in *different* threads that touch the *same* synchronization point: the same monitor, the same volatile field, the same thread object, the same queue. A writer that locks `a` and a reader that locks `b` are not connected, and neither are a volatile write to `x` and a volatile read of `y`.

### Data races

A **data race** is two accesses to the same variable from different threads, at least one a write, not ordered by HB. Programs with data races can see stale values, values out of order and, for non-volatile `long` and `double`, even torn 64-bit values (JLS 17.7). The JMM's central promise is **DRF-SC**: a program with no data races behaves as if all actions ran in some single interleaved order (sequential consistency). Write race-free code and you can reason about it simply; allow a race and almost any ordering is legal.

### What volatile does and does not do

`volatile` gives **visibility** (a read sees the latest write in the synchronization order) and **ordering** (writes before a volatile write cannot be moved after it; reads after a volatile read cannot be moved before it). That makes it right for:

- stop and status flags written by one thread and read by others,
- publishing an immutable object: write its fields, then write the reference to a volatile field ("safe publication"),
- the field in double-checked locking ([Thread-safe Singleton (Memory Model & Safe Publication)](#thread-safe-singleton-concurrency)).

It does **not** make compound actions atomic. `volatile int count; count++` still loses updates; use [atomics](#atomic-operations-and-cas) or a lock.

> **Watch out:** "It works on my laptop" proves nothing about visibility. x86 has a comparatively strong hardware memory model, while ARM servers such as AWS Graviton and Apple silicon reorder more, and the JIT can hoist or reorder on any CPU. A missing `volatile` can pass every test and fail in production after a JVM upgrade changes what gets compiled.

### Neighbouring ideas

Visibility is one of the three properties of [Thread Safety](#thread-safety), alongside atomicity and ordering. Locks via [Synchronization](#synchronization) give all three; `volatile` gives two; immutability with final fields sidesteps the question for read-only data ([Immutable Objects in Concurrency](#immutable-objects-in-concurrency)).

## How it works in code

The broken version is not shown as a runnable program, because whether it hangs depends on the JVM version, the CPU and the loop body; that unpredictability is exactly why the JMM calls it undefined. In outline:

```java
class SyncJob implements Runnable {
    private boolean stopRequested;          // plain field: no visibility guarantee
    public void run() { while (!stopRequested) { syncBatch(); } }
    void stop() { stopRequested = true; }
}
```

On HotSpot, if the JIT can prove the loop body never writes the field and contains no synchronization, it may read `stopRequested` once and loop forever. Adding a `println` inside the loop often "fixes" it by accident, because the print takes a lock; relying on that is a bug waiting for a refactor.

The fixed version below marks the flag `volatile`, and also shows safe publication: plain writes to `marks` followed by a volatile write to `ready`. A reader that sees `ready == true` is guaranteed to see the array contents, through the volatile rule plus program order and transitivity.

```java
class SyncJob implements Runnable {
    // volatile: a write by one thread is visible to every later read by another.
    private volatile boolean stopRequested = false;
    private long batchesSynced = 0;          // only touched by the worker thread

    public void run() {
        while (!stopRequested) {             // re-reads the field from memory each time
            batchesSynced++;
            Thread.yield();                  // be polite to other threads while spinning
        }
    }
    void stop() { stopRequested = true; }
    long batches() { return batchesSynced; } // safe to read after join()
}

class GradeReport {
    private int[] marks;                     // plain field
    private volatile boolean ready = false;  // the "publication" flag

    void publish() {
        marks = new int[] {78, 91, 64};      // (1) plain writes
        ready = true;                        // (2) volatile write: (1) happens-before readers that see true
    }
    int totalIfReady() {
        if (!ready) return -1;               // volatile read
        int sum = 0;
        for (int m : marks) sum += m;        // guaranteed to see the array written in (1)
        return sum;
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        SyncJob job = new SyncJob();
        Thread worker = new Thread(job);
        worker.start();
        Thread.sleep(100);
        job.stop();
        boolean stopped = waitFor(worker, 2_000);
        System.out.println("worker saw the stop flag and exited: " + stopped);
        System.out.println("worker did some work: " + (job.batches() > 0));

        GradeReport report = new GradeReport();
        int[] seen = new int[1];
        Thread reader = new Thread(() -> {
            int total;
            while ((total = report.totalIfReady()) == -1) Thread.yield(); // spin on volatile flag
            seen[0] = total;
        });
        reader.start();
        Thread.sleep(50);
        report.publish();
        boolean readerDone = waitFor(reader, 2_000);
        System.out.println("reader noticed publication: " + readerDone);
        System.out.println("reader saw total marks: " + seen[0]);
    }

    static boolean waitFor(Thread t, long ms) throws InterruptedException {
        t.join(ms);
        return !t.isAlive();
    }
}
```

```output
worker saw the stop flag and exited: true
worker did some work: true
reader noticed publication: true
reader saw total marks: 233
```

The output is the same every run. The worker's iteration count varies, so the program prints only whether it did some work. Reading `batchesSynced` and `seen[0]` from `main` after the thread has terminated is safe because `isAlive()` returning `false`, like `join()` returning, creates a happens-before edge with everything that thread did. Note what the code does *not* rely on: the `Thread.sleep` calls only make the demo realistic; sleeping creates no happens-before edge.

> **Interview tip:** When explaining safe publication, name the chain: "the array writes come before the volatile write in program order; the volatile write happens-before the volatile read that sees `true`; the array reads come after that read in program order; transitivity connects them." Interviewers probing the JMM want that chain, not just "volatile makes it visible".

### Choosing the right tool

```java
volatile boolean shutdown;                         // single flag, one writer: volatile
AtomicLong processed = new AtomicLong();           // shared counter: atomic
private final Object lock = new Object();          // several fields with an invariant: lock
volatile PriceList current = PriceList.empty();    // immutable snapshot: volatile reference
```

## Diagram

```mermaid
sequenceDiagram
    participant W as main thread (writer)
    participant G as GradeReport
    participant R as reader thread
    R->>G: totalIfReady() reads ready = false, returns -1
    W->>G: publish() writes marks = new int[] (plain)
    W->>G: publish() writes ready = true (volatile)
    R->>G: totalIfReady() reads ready = true (volatile read)
    Note over W,R: volatile write happens-before the read that sees it
    R->>G: sums marks, guaranteed 78 + 91 + 64 = 233
```

`GradeReport.publish()` makes its plain write to `marks` before the volatile write to `ready`, so the reader's `totalIfReady()` that sees `ready == true` also sees the complete array.

## When to use it and when not to

| Mechanism | Use when | Not enough when |
|---|---|---|
| `volatile` | Flags, one-writer status fields, publishing immutable snapshots | Read-modify-write or invariants across several fields |
| Atomics | Single-variable counters and CAS state transitions | Multi-variable invariants |
| `synchronized` / `Lock` | Several fields must change together; check-then-act | Extremely hot paths where lock contention dominates |
| Concurrent collections, latches, futures | Handing data between threads | You keep mutating the objects after handing them over |
| Immutability plus final fields | Read-mostly shared data | Frequent large updates |

Trade-offs: `volatile` reads are cheap on x86 (an ordinary load; the cost is mostly on volatile writes) and somewhat more expensive on ARM, but either way far cheaper than contended locks. Their limitation is scope: one variable, no atomic compound actions. Locks cost more but cover any number of fields.

## Real-world usage

- `java.util.concurrent` documents "memory consistency effects" for its classes; for example, actions before putting an object into a `BlockingQueue` or `ConcurrentHashMap` happen-before actions after another thread retrieves it.
- `java.util.concurrent.atomic` classes give volatile semantics for `get`/`set`, and `lazySet` offers a cheaper write whose visibility may be slightly delayed; field updaters such as `AtomicIntegerFieldUpdater` apply the same semantics to a `volatile` field of an ordinary class.
- `java.util.concurrent.FutureTask` guarantees that actions in the task happen-before `get()` returns, so results can be plain fields.
- `Thread.interrupt()` is the JDK's built-in visible cancellation signal, and blocking methods such as `sleep`, `wait` and `BlockingQueue.take` respond to it with `InterruptedException`.
- The OpenJDK `jcstress` harness tests memory-model behaviour, including outcomes that only appear on weaker hardware such as ARM.

## In an LLD interview

- **Notification service or logger**: a background `DispatcherWorker` loop needs a shutdown signal; a `volatile boolean running` (or interruption) is the minimum, and saying why a plain boolean fails earns credit.
- **Rate limiter, pricing or feature flags**: reloading config publishes a new immutable `RateLimitConfig` through a `volatile` field or `AtomicReference`, so request threads see it without locking.
- **Elevator or parking lot status display**: a display thread reads the current floor or free-spot count; if writers update several related fields, a volatile per field is not enough and you need a lock or one immutable snapshot.

**What to say:** "Anything one thread writes and another reads needs a happens-before edge, or the reader may never see it. For the worker's stop flag I'll use `volatile`, or better, interruption, since it also wakes a blocked worker. For config reloads I'll build an immutable object and publish it through a volatile reference. Counters get atomics, and anything with an invariant across fields gets a lock, with readers taking the same lock as writers."

**Red flags interviewers notice:**

- A plain boolean stop flag shared between threads.
- Saying `volatile` makes `count++` safe.
- Locking writes but reading the same state without the lock.
- Using `Thread.sleep` to "make sure" another thread sees a value.

## Common mistakes

- **Using a plain boolean as a stop flag between threads.** It may never be seen. Fix: `volatile`, an `AtomicBoolean`, or interruption.
- **Believing `volatile` makes `x++` or `if (x == 0) x = 1` atomic.** Fix: atomics or a lock.
- **Synchronizing the writer but reading without the same lock**, so there is no HB edge for the reader. Fix: readers take the same lock, or the field is volatile.
- **Concluding code is correct because it works on x86.** ARM and the JIT reorder more. Fix: reason with happens-before, test with jcstress for low-level code.
- **Publishing a mutable object through a volatile reference and mutating it afterwards.** Only writes before the volatile write are covered. Fix: publish immutable objects, or guard later changes.
- **Using `Thread.sleep` as a synchronization tool.** Sleeping has no happens-before semantics. Fix: `join`, latches, futures or volatile.

## Interview questions

**Q: What is happens-before?**
A JMM relation guaranteeing that if A happens-before B, then A's effects and everything before it in its thread are visible to B. It comes from program order, locks, volatile, thread start and join, interruption, final fields and library handoffs, and it is transitive.

**Q: Why might a thread never see a plain boolean flag change?**
Without a happens-before edge, the JIT may hoist the read out of the loop and CPUs may keep values in caches or buffers. The reading thread can legally keep using the stale value forever. Making the field `volatile` forbids that.

**Q: What does `volatile` guarantee?**
Every read sees the most recent write to that field in the synchronization order, and it prevents earlier writes from moving past a volatile write and later reads from moving before a volatile read. It does not make compound operations atomic.

**Q: Does `synchronized` provide visibility, or only mutual exclusion?**
Both. Releasing a monitor happens-before any later acquisition of the same monitor, so all writes inside the earlier block are visible in the later one. That is why readers must also lock, not just writers.

**Q: What is a data race in the JMM?**
Two accesses to the same variable from different threads, at least one a write, not ordered by happens-before. A correctly synchronized program has no data races, and the JMM then guarantees it behaves as if sequentially consistent.

**Q: Is it safe to read results that a thread wrote after calling `join()`?**
Yes. All actions of a thread happen-before another thread's successful return from `join()` on it. The same holds for `Future.get()` on an executor task, so task results can live in plain fields or arrays.

**Q: Can a non-volatile `long` be read half-updated?**
Yes, in principle. JLS 17.7 allows a non-volatile 64-bit write to be treated as two 32-bit writes, so a racing reader could see a mix of old and new halves. Most 64-bit JVMs write longs atomically in practice, but declaring the field `volatile` (or using `AtomicLong`) is what the specification guarantees.

**Q: Follow-up: a teammate adds `System.out.println` inside the polling loop and the stop-flag bug disappears. Is it fixed?**
No. `println` synchronizes internally on the stream, which in practice stops the JIT from hoisting the read, but the JMM still gives no happens-before between the writer of the flag and the reader. Remove the print, or change the JVM, and the bug can return. Make the flag `volatile` or use interruption.

**Q: Follow-up: a worker blocks in `queue.take()` and you set a volatile `running = false`. Why does it not stop, and what do you do?**
The worker never returns to the loop condition, because it is parked inside `take()` waiting for an item. Visibility is fine; the thread just is not looking. Interrupt the thread so `take()` throws `InterruptedException`, or put a poison pill on the queue, and keep the volatile flag for loops that are not blocked.

## Practice

An order-analytics job splits a day's orders across four worker threads. Each worker writes its partial revenue into its own slot of a plain `long[]` (no volatile, no locks), and a background `ProgressReporter` thread runs until told to stop. Write the job so that main reads correct totals, first by joining raw threads and then by collecting results through an `ExecutorService` and futures, and stops the reporter cleanly. For each step, state which happens-before rule makes it correct.

**Hint:** `join()` and `Future.get()` both create happens-before edges from the worker's actions; the reporter's stop flag must be `volatile`.

<details>
<summary>Show solution</summary>

Each worker writes only its own array slot, so workers never race with each other, and main reads the slots only after `join()`, which orders all of a worker's writes before main's reads (thread termination rule). The executor version needs no shared array at all: task completion happens-before `Future.get()` returns. The reporter loop reads a volatile flag, so main's write to it is guaranteed to become visible.

```java
import java.util.*;
import java.util.concurrent.*;

class ProgressReporter implements Runnable {
    private volatile boolean running = true;         // volatile rule: stop() becomes visible
    private long ticks = 0;                          // only touched by the reporter thread
    public void run() { while (running) { ticks++; Thread.yield(); } }
    void stop() { running = false; }
    long ticks() { return ticks; }                   // read only after join()
}

public class Main {
    static long revenueFor(int worker) {             // deterministic fake orders
        long sum = 0;
        for (int order = worker; order < 10_000; order += 4) sum += 100 + order % 50;
        return sum;
    }

    public static void main(String[] args) throws Exception {
        ProgressReporter reporter = new ProgressReporter();
        Thread reporterThread = new Thread(reporter);
        reporterThread.start();

        // 1) Raw threads + plain array + join(): thread termination rule.
        long[] partial = new long[4];
        List<Thread> workers = new ArrayList<>();
        for (int w = 0; w < 4; w++) {
            int slot = w;
            Thread worker = new Thread(() -> partial[slot] = revenueFor(slot));
            worker.start();
            workers.add(worker);
        }
        for (Thread t : workers) t.join(5_000);
        long viaJoin = Arrays.stream(partial).sum();

        // 2) Executor + futures: task completion happens-before Future.get().
        long viaFutures = 0;
        ExecutorService pool = Executors.newFixedThreadPool(4);
        try {
            List<Future<Long>> futures = new ArrayList<>();
            for (int w = 0; w < 4; w++) { int slot = w; futures.add(pool.submit(() -> revenueFor(slot))); }
            for (Future<Long> f : futures) viaFutures += f.get(5, TimeUnit.SECONDS);
        } finally {
            pool.shutdown();                         // Java 8 executors are not AutoCloseable
        }

        // 3) Volatile flag, then join() before reading the reporter's plain field.
        reporter.stop();
        reporterThread.join(2_000);

        System.out.println("revenue via join: " + viaJoin);
        System.out.println("revenue via futures: " + viaFutures);
        System.out.println("both agree: " + (viaJoin == viaFutures));
        System.out.println("reporter stopped: " + !reporterThread.isAlive());
        System.out.println("reporter ran: " + (reporter.ticks() > 0));
    }
}
```

```output
revenue via join: 1245000
revenue via futures: 1245000
both agree: true
reporter stopped: true
reporter ran: true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Problem | Caches, JIT and CPU reordering hide or reorder writes |
| Happens-before | The only visibility guarantee; same sync point on both sides |
| Volatile | Visibility and ordering, not atomicity |
| Locks | Same monitor for writer and reader |
| Start, join, futures | Create HB edges with the thread or task |
| Safe publication | Write data, then volatile reference; never mutate after |
| DRF-SC | No data races means sequentially consistent behaviour |
| x86 | Working there proves nothing |

## Quiz

```quiz
[
  {"q": "A writer sets plain field `data = 42` then volatile `ready = true`. A reader sees `ready == true`. What does it see in `data`?", "options": ["Possibly 0", "42, guaranteed", "Undefined, may throw", "Only if it also locks"], "answer": 1, "why": "The volatile write happens-before the read that sees it, carrying the earlier plain write with it."},
  {"q": "Which does NOT create a happens-before edge?", "options": ["Thread.start()", "Thread.join()", "Thread.sleep()", "Unlock followed by lock of the same monitor"], "answer": 2, "why": "Sleeping has no synchronization semantics in the Java Memory Model."},
  {"q": "Which problem does volatile fail to solve?", "options": ["Lost updates from count++", "A stale stop flag", "Publishing an immutable object", "Reordering around a status flag"], "answer": 0, "why": "Volatile gives visibility and ordering but count++ is still a non-atomic read-modify-write."},
  {"q": "Thread A writes x = 1 then a volatile write v1 = true. Thread B reads volatile v2 (a different field), then x. What does the JMM guarantee about B's read of x?", "options": ["It sees 1", "It sees 1 only on x86", "It sees 0", "Nothing; there is no happens-before between different volatile fields"], "answer": 3, "why": "The volatile rule links a write and a later read of the same field; v1 and v2 are unrelated."},
  {"q": "A worker writes results into a plain int[] and exits. Main calls worker.join() and then reads the array. Is that safe?", "options": ["Yes: the thread's actions happen-before join() returns", "No, the array must be volatile", "Only if the array is final", "Only on a single-core machine"], "answer": 0, "why": "The thread termination rule makes everything the worker did visible after a successful join."}
]
```
