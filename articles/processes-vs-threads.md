---
title: Processes vs Threads
importance: Medium
minutes: 16
summary: How processes and threads differ in memory, isolation, cost and communication, and how that choice affects concurrent design in Java.
---

> **In one line:** A process is an isolated running program with its own memory; a thread is an independent path of execution inside a process that shares that process's memory with its sibling threads.

> **Analogy:** Processes are separate flats in a building: each has its own kitchen and locked door, and to borrow sugar you have to knock and hand it over. Threads are flatmates sharing one kitchen: passing the sugar is instant, but two people reaching for the same pan at once is a problem, and a kitchen fire forces everyone out. Where it breaks down: flats can still share a building's water supply, just as processes can deliberately share a file or memory-mapped region, and then they need coordination too.

A music streaming service runs a recommendation engine and a playback API. When the engine hit a crash in a native audio-analysis library, it took the playback API down with it, because both ran as threads inside the same JVM. After the incident the team split them into separate processes: a crash in one no longer kills the other. Yet inside the playback API they still use many threads, because handling thousands of listeners with a process each would waste memory and make sharing the song cache painful. Knowing where to draw the line between processes and threads is a design decision with real consequences.

## The idea

### The core differences

| Aspect | Process | Thread |
|---|---|---|
| Memory | Own address space (heap, code, globals) | Shares the process heap; has its own stack and registers |
| Isolation | Strong: a crash or memory corruption stays inside | Weak: a native crash, `System.exit` or heap exhaustion affects every thread |
| Creation cost | High: new address space, OS structures, JVM start-up | Lower: a stack and a kernel thread (far lower for Java virtual threads) |
| Context switch | More expensive (address-space switch, TLB effects) | Cheaper |
| Communication | Explicit IPC: pipes, sockets, files, shared memory, message queues | Direct: read and write shared objects |
| Synchronization need | Little; data is not shared by default | Essential for any shared mutable state |
| Security boundary | Yes (separate permissions, sandboxing) | No |

### Key terms

- **Address space**: the range of memory a process can see. Two processes cannot read each other's objects unless they deliberately set up shared memory.
- **IPC (inter-process communication)**: any mechanism that moves data across processes. It requires serialisation, which costs CPU but forces clear contracts.
- **Platform thread**: a `java.lang.Thread` mapped one-to-one onto an operating-system thread, scheduled by the OS. Each reserves a stack, typically around 1 MB of address space by default on 64-bit Linux and macOS (tunable with `-Xss`).
- **Virtual thread** (final since Java 21, JEP 444): a lightweight thread managed by the JVM and mounted on a small pool of platform "carrier" threads. Cheap enough to create millions; see [Thread Pools and Executors](#thread-pools-and-executors). It is still a thread: it shares the heap like any other.

> **Key insight:** Isolation and sharing are the same property seen from two sides. Threads are cheap to coordinate *because* they share memory, and dangerous for the same reason. Processes are safe from each other *because* they share nothing, which is why every exchange between them needs a format and a channel.

### What threads share and what they do not

Threads in one JVM share the heap, static fields, loaded classes, open file descriptors and sockets, and the process's environment. Each thread has its own stack (local variables, call frames), program counter, and `ThreadLocal` values. That is why a local variable is automatically thread-confined while a field of a shared object is not; see [Thread Safety](#thread-safety).

### Failure semantics in Java

- An uncaught exception in one thread ends **that thread** only. Its `UncaughtExceptionHandler` runs (the default prints the stack trace) and other threads continue.
- `System.exit`, `Runtime.halt`, a JVM-fatal error, or a crash in native code ends **the whole process**, every thread included.
- An `OutOfMemoryError` is thrown in whichever thread failed to allocate, but the heap is shared, so a leak in one component starves all of them.
- The JVM exits normally when the last non-daemon thread finishes.

> **Watch out:** "One thread crashed but the service is still up" is not always good news. A worker thread that dies from an uncaught exception may leave a queue unconsumed or a task half done, and nobody notices. Tasks passed to an executor's `submit()` have their exceptions captured in the `Future`, and plain threads need an `UncaughtExceptionHandler` that logs and alerts.

### In Java specifically

One JVM is one OS process. `ProcessBuilder` (and the older `Runtime.exec`) starts child processes, and the returned `Process` object gives the parent the child's three standard streams plus `waitFor()`, `waitFor(timeout, unit)`, `exitValue()`, `isAlive()` and `destroyForcibly()`. Java 8 has no portable API for reading PIDs (a `ProcessHandle` class arrived in Java 9), so in Java 8 code you identify processes by what they print or by the shell's own `$$` and `$PPID`. A child's standard output and error are pipes the parent must drain, or the child can block once the OS pipe buffer fills.

### Real-world shapes

Chrome isolates sites in separate renderer processes. PostgreSQL forks one backend process per client connection, which is why connection poolers like PgBouncer exist. Nginx runs a few worker processes, each handling many connections with an event loop. A typical Java web service running in a servlet container such as Tomcat or Jetty is one process with a pool of request threads. Microservices take process isolation to the network level, with the same trade: isolation and independent deployment, paid for with serialisation and latency. On the threads side, the choice between platform and virtual threads is covered in [Concurrency vs Parallelism](#concurrency-vs-parallelism).

## How it works in code

First, the pain from the opening story. The playback API and the recommender share one JVM. When the recommender's simulated native crash fires, the whole process dies, including the playback thread that was doing nothing wrong. `Runtime.halt` stands in for a segfault in a native library: it ends the process immediately without running shutdown hooks.

```java
import java.util.concurrent.*;

public class Main {
    public static void main(String[] args) throws Exception {
        CountDownLatch servedFirstSong = new CountDownLatch(1);

        Thread playback = new Thread(() -> {
            System.out.println("playback: streaming song 1");
            servedFirstSong.countDown();
            try { Thread.sleep(500); } catch (InterruptedException e) { return; }
            System.out.println("playback: streaming song 2");   // never printed
        });
        Thread recommender = new Thread(() -> {
            try { servedFirstSong.await(2, TimeUnit.SECONDS); } catch (InterruptedException e) { return; }
            System.out.println("recommender: native library crashed");
            Runtime.getRuntime().halt(134);                      // simulates a native crash
        });
        playback.start();
        recommender.start();
        playback.join();
        System.out.println("main: all good");                   // never printed either
    }
}
```

```output
playback: streaming song 1
recommender: native library crashed
```

Next, the two models side by side. Four threads add to one list and increment one static counter; they all see the same objects. Then a child shell process is started. It cannot see the JVM's `PlayCounter.plays`; the parent must pass the value explicitly, here through an environment variable, and read the child's output through a pipe. The child also compares its own PID (`$$`) with its parent's (`$PPID`, which is the JVM), showing that they are two different processes. (This example assumes a Unix-like system with `sh`.)

```java
import java.io.*;
import java.util.*;

class PlayCounter {
    static int plays = 0;   // lives in this JVM's heap
}

public class Main {
    public static void main(String[] args) throws Exception {
        // 1) Threads share the heap: all of them see and change the same object.
        List<String> playlist = Collections.synchronizedList(new ArrayList<>());
        List<Thread> threads = new ArrayList<>();
        for (String song : Arrays.asList("intro", "chorus", "bridge", "outro")) {
            threads.add(new Thread(() -> {
                playlist.add(song);
                synchronized (PlayCounter.class) { PlayCounter.plays++; }
            }));
        }
        for (Thread t : threads) t.start();
        for (Thread t : threads) t.join();
        System.out.println("threads: playlist size = " + playlist.size()
                + ", plays = " + PlayCounter.plays);

        // 2) A child process gets its OWN memory. It cannot read PlayCounter.plays;
        //    we must pass data explicitly (environment, args, pipes, files, sockets).
        ProcessBuilder pb = new ProcessBuilder("sh", "-c",
                "echo child sees PLAYS=$PLAYS; echo child pid differs: $([ $$ != $PPID ] && echo yes)");
        pb.environment().put("PLAYS", String.valueOf(PlayCounter.plays));   // $PPID is the JVM's pid
        pb.redirectErrorStream(true);
        Process child = pb.start();
        try (BufferedReader out = new BufferedReader(new InputStreamReader(child.getInputStream()))) {
            out.lines().forEach(line -> System.out.println("process: " + line));
        }
        System.out.println("process: exit code = " + child.waitFor());

        // 3) Changing our copy afterwards does not affect what the child received.
        PlayCounter.plays = 999;
        System.out.println("parent now has plays = " + PlayCounter.plays + " (child already exited with its own copy)");
    }
}
```

```output
threads: playlist size = 4, plays = 4
process: child sees PLAYS=4
process: child pid differs: yes
process: exit code = 0
parent now has plays = 999 (child already exited with its own copy)
```

Notice the asymmetry. The threads needed a lock (`synchronized (PlayCounter.class)`) because they shared memory. The child process needed none, but communication required explicit plumbing: environment variables in, a stdout pipe out, and an exit code. When the parent later changes its counter to 999, the child's copy is unaffected; processes share nothing by default.

> **Interview tip:** Mention that the parent reads the child's output *before* calling `waitFor()`. If it waited first and the child wrote more than the pipe buffer holds, both would block forever: a cross-process deadlock that looks like a hang.

## Diagram

```mermaid
flowchart TB
    subgraph JVM["Process 1: JVM running Main"]
        Heap[(Shared heap: PlayCounter.plays and playlist)]
        T1[Thread intro] --> Heap
        T2[Thread chorus] --> Heap
        T3[Thread bridge] --> Heap
        T4[Thread outro] --> Heap
        PB[ProcessBuilder in main]
    end
    subgraph Child["Process 2: sh child"]
        Env[Own copy: PLAYS env var]
    end
    PB -->|environment variable PLAYS| Env
    Env -->|stdout pipe and exit code| PB
```

The four threads all write to one heap, while the `sh` child receives only an explicit copy of the data and answers through a pipe and an exit code.

## When to use it and when not to

| Prefer threads when | Prefer processes when |
|---|---|
| Tasks need fast access to shared in-memory data (caches, connection pools) | You need fault isolation: one component crashing must not kill others |
| Tasks are many and short-lived (request handling) | Components use different languages, runtimes or library versions |
| Low-latency communication matters | You need a security boundary or resource limits (containers, cgroups) |
| Memory is constrained | You want independent deployment, restart and scaling |

Trade-offs:

- Threads are cheap and communicate in nanoseconds but share fate and need careful synchronization.
- Processes isolate failures and force clean interfaces but pay for serialisation, IPC latency (microseconds locally, milliseconds over a network) and more memory: every JVM carries its own heap, JIT and class metadata.
- A JVM takes noticeable time to start, so spawning a process per request is rarely acceptable; process-per-component with threads inside is the usual compromise.

## Real-world usage

- `java.lang.ProcessBuilder` starts child processes with control over arguments, environment, working directory and stream redirection; the returned `Process` exposes the child's streams, `waitFor` with a timeout, `exitValue` and `destroyForcibly`.
- `java.lang.Thread.UncaughtExceptionHandler` lets a service log and alert when a thread dies, since one thread's failure does not stop the process.
- PostgreSQL uses a process per connection, which is why poolers such as PgBouncer are common in front of it.
- Chrome's site isolation runs sites in separate renderer processes so a compromised or crashed page cannot reach another site's memory.
- Kubernetes and Docker isolate services as separate processes in containers, with cgroup limits on CPU and memory per container.

## In an LLD interview

- **Notification service**: the SMS, email and push senders can be threads in one service for simplicity, but if one channel uses a flaky native SDK, running it as a separate worker process (or service) protects the others.
- **Logger**: an async `Logger` is a thread inside each process; shipping logs to a central system is IPC, so the format (JSON lines) becomes a contract.
- **Food delivery or cab booking**: the matching engine and the payment component are often separate processes for fault isolation and independent deployment, while each internally uses thread pools for requests.

**What to say:** "Inside one service I'll use threads, because request handlers need fast access to shared caches and connection pools, and I'll make that shared state thread-safe. Where a component is risky or has a different lifecycle, like the payment integration or a native library, I'd put it in its own process so a crash or memory leak can't take down the rest. That costs serialisation and a network hop, so I'd only split where isolation is worth it."

**Red flags interviewers notice:**

- Saying threads have separate heaps, or that static fields are shared across JVMs.
- Proposing a process per request for a high-throughput API.
- Ignoring that one thread's `System.exit` or memory leak kills or starves every thread.
- Not draining a child process's output streams.

## Common mistakes

- **Saying threads have separate heaps.** They share the heap; only stacks are per-thread. Fix: remember "shared heap, private stack".
- **Assuming a static field is shared across JVM processes.** Each process, and each class loader, has its own copy. Fix: share through a database, cache server or IPC.
- **Not reading a child process's output streams.** If the pipe buffer fills, the child blocks forever. Fix: read or redirect stdout and stderr (`redirectOutput`, `inheritIO`).
- **Treating "multi-process" as automatically safe.** Processes sharing a file or database still need coordination. Fix: file locks, transactions, or a single owner.
- **Creating one platform thread per connection** for tens of thousands of connections. Each reserves stack memory. Fix: a bounded pool or non-blocking I/O (on Java 21+, virtual threads are another option).
- **Letting worker threads die silently.** Fix: set an `UncaughtExceptionHandler` or use executors and check futures.

## Interview questions

**Q: What do threads in the same process share, and what is private?**
They share the heap, static fields, open file descriptors and loaded code. Each thread has its own stack (local variables, call frames), program counter and registers, plus `ThreadLocal` values.

**Q: Why is a context switch between processes more expensive than between threads?**
Switching processes changes the address space, which can flush or invalidate address-translation caches (the TLB) and hurts CPU cache locality. Threads in one process share the address space, so the switch saves and restores less state.

**Q: How do processes communicate?**
Through IPC: pipes, sockets (local or network), shared memory segments, memory-mapped files, message queues, or signals. All require agreeing on a data format, since objects cannot be shared directly.

**Q: Why might you run components as separate processes even on one machine?**
For fault isolation, independent restarts and deployments, different runtimes, and security or resource limits. A memory leak or crash in one does not bring down the others.

**Q: How do Java virtual threads fit in?**
They arrived in Java 21, so a Java 8 service does not have them, but interviewers often ask. They are JVM-managed threads multiplexed over a few platform threads. They share the process heap like any thread, so thread-safety rules are unchanged, but they make one-thread-per-task cheap even for very large numbers of blocking tasks.

**Q: If one thread throws an uncaught exception, does the process die?**
In Java, no: that thread terminates and its uncaught exception handler runs, while other threads continue. The JVM exits only when all non-daemon threads have finished, or on `System.exit`, `Runtime.halt` or a fatal error. A native crash kills the whole process.

**Q: What is a daemon thread?**
A thread that does not keep the JVM alive: when only daemon threads remain, the JVM exits and they are stopped abruptly, without running `finally` blocks. They suit background housekeeping, never work that must complete, such as flushing a write.

**Q: Follow-up: the recommender leaks memory and the playback API, in the same JVM, starts throwing OutOfMemoryError. Why, and what would you change?**
The heap is shared, so a leak in one component exhausts memory for every thread, and the error surfaces in whichever thread allocates next. Fix the leak, but structurally, moving the recommender to its own process (or container with a memory limit) confines the damage.

**Q: Follow-up: your Java service spawns a child process that hangs forever only for large inputs. What is the likely cause?**
The child writes more output than the OS pipe buffer holds while the parent is blocked in `waitFor()` without reading. The child blocks on write, the parent blocks on wait. Drain stdout and stderr concurrently (or redirect them to files or `inheritIO`) before waiting.

## Practice

A video platform generates thumbnails with a crash-prone native tool, so it runs each job as a child process supervised by the Java service. Write a `WorkerSupervisor` that runs a worker, and if it dies (non-zero exit), restarts it up to three attempts in total, reporting each attempt's exit code. Simulate the worker with `sh`: it crashes with a segmentation fault while the `ATTEMPT` environment variable is below 3, then succeeds. Print each attempt and the final status, and show that the supervisor itself never crashed.

**Hint:** Pass the attempt number through `ProcessBuilder.environment()`, read the child's output before `waitFor()`, and note that a process killed by signal 11 reports exit code 128 + 11 = 139 to Java on Unix.

<details>
<summary>Show solution</summary>

The supervisor and the worker are separate processes, so each worker crash is just an exit code to the supervisor. It uses a timed `waitFor` so a worker that has closed its output but does not exit is killed instead of blocking the supervisor forever; a worker that hangs while keeping its output open would still block the read, so production code drains the stream on a separate thread. This is the same idea as process supervisors such as systemd restart policies, scaled down.

```java
import java.io.*;
import java.util.concurrent.*;
import java.util.stream.*;

final class AttemptResult {
    private final int attempt;
    private final int exitCode;
    private final String output;
    AttemptResult(int attempt, int exitCode, String output) {
        this.attempt = attempt; this.exitCode = exitCode; this.output = output;
    }
    int attempt() { return attempt; }
    int exitCode() { return exitCode; }
    String output() { return output; }
}

class WorkerSupervisor {
    private final String script;
    private final int maxAttempts;
    WorkerSupervisor(String script, int maxAttempts) { this.script = script; this.maxAttempts = maxAttempts; }

    AttemptResult runOnce(int attempt) throws IOException, InterruptedException {
        ProcessBuilder pb = new ProcessBuilder("sh", "-c", script).redirectErrorStream(true);
        pb.environment().put("ATTEMPT", String.valueOf(attempt));
        Process worker = pb.start();
        String output;
        try (BufferedReader out = new BufferedReader(new InputStreamReader(worker.getInputStream()))) {
            output = out.lines().collect(Collectors.joining(" | "));           // drain before waiting
        }
        if (!worker.waitFor(5, TimeUnit.SECONDS)) { worker.destroyForcibly(); return new AttemptResult(attempt, -1, "timeout"); }
        return new AttemptResult(attempt, worker.exitValue(), output);
    }

    boolean runWithRestarts() throws IOException, InterruptedException {
        for (int attempt = 1; attempt <= maxAttempts; attempt++) {
            AttemptResult r = runOnce(attempt);
            String meaning = r.exitCode() == 0 ? "ok" : r.exitCode() > 128 ? "killed by signal " + (r.exitCode() - 128) : "failed";
            System.out.println("attempt " + r.attempt() + ": exit " + r.exitCode() + " (" + meaning + ") output=[" + r.output() + "]");
            if (r.exitCode() == 0) return true;
        }
        return false;
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        String thumbnailWorker =
            "echo rendering thumbnail; if [ \"$ATTEMPT\" -lt 3 ]; then kill -SEGV $$; fi; echo thumbnail saved";
        WorkerSupervisor supervisor = new WorkerSupervisor(thumbnailWorker, 3);
        boolean done = supervisor.runWithRestarts();
        System.out.println("job succeeded: " + done);
        System.out.println("supervisor still running: true");
    }
}
```

```output
attempt 1: exit 139 (killed by signal 11) output=[rendering thumbnail]
attempt 2: exit 139 (killed by signal 11) output=[rendering thumbnail]
attempt 3: exit 0 (ok) output=[rendering thumbnail | thumbnail saved]
job succeeded: true
supervisor still running: true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Process | Own address space, strong isolation |
| Thread | Shares heap, own stack |
| Cost | Processes heavier to create and switch |
| Communication | Threads: shared memory; processes: IPC with a format |
| Java | One JVM is one process; ProcessBuilder starts children |
| Failure | Uncaught exception ends one thread; exit, halt or native crash ends all |
| Child streams | Drain output before waitFor, or the child can block |
| Virtual threads (Java 21+) | Cheap threads, same sharing rules; not in Java 8 |

## Quiz

```quiz
[
  {"q": "Which of these is private to each Java thread?", "options": ["The heap", "Static fields", "The call stack", "Loaded classes"], "answer": 2, "why": "Each thread has its own stack, while heap and static data are shared."},
  {"q": "Two JVM processes each have `static int count`. One sets it to 5. What does the other see?", "options": ["Its own value, unaffected", "5", "A random value", "An exception"], "answer": 0, "why": "Separate processes have separate address spaces, so they never share static fields."},
  {"q": "What is the main reason to split components into separate processes?", "options": ["Faster communication", "Lower memory use", "No need for serialisation", "Fault isolation"], "answer": 3, "why": "A crash in one process does not take down the others."},
  {"q": "A worker thread in a JVM throws an uncaught NullPointerException. What happens to the other threads?", "options": ["The JVM exits immediately", "They keep running; only that thread ends", "They are all interrupted", "They pause until the exception is handled"], "answer": 1, "why": "An uncaught exception terminates only its own thread after the uncaught exception handler runs."},
  {"q": "A parent calls process.waitFor() before reading a chatty child's stdout, and both hang. Why?", "options": ["waitFor() is not allowed before reading", "The child is a daemon process", "The child blocks writing to a full pipe while the parent waits for it to exit", "Java processes cannot share PIDs"], "answer": 2, "why": "The OS pipe buffer is finite; with nobody reading, the child blocks and never exits."}
]
```
