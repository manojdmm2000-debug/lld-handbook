---
title: Deadlock, Livelock, Starvation
importance: High
minutes: 17
summary: The three liveness failures in concurrent code, the four conditions behind deadlock, and practical fixes such as lock ordering and timeouts.
---

> **In one line:** Deadlock is threads waiting on each other forever, livelock is threads busily reacting to each other without progress, and starvation is one thread never getting a turn while others proceed.

> **Analogy:** Deadlock is a four-way junction where every car has crept forward and is waiting for the car on its right to move: nobody can. Livelock is two people in a corridor who both step left, then both step right, then both step left again, politely and forever. Starvation is the shy customer at a busy bar who never gets served because the bartender always picks whoever shouts loudest. Unlike the junction, threads never get bored and reverse; without a timeout or a design rule, a deadlock in a JVM lasts until restart.

A payments service transfers money between wallets. Transfer code locks the source wallet, then the destination. One afternoon Alice sends money to Bob at the exact moment Bob sends money to Alice. Thread 1 holds Alice's lock and wants Bob's; thread 2 holds Bob's and wants Alice's. Neither will ever let go. CPU usage drops to zero, request threads pile up, and the service stops responding, with no exception and no log line. Interviewers love this scenario because the fix is a design decision, not a library call.

## The idea

### Safety versus liveness

Thread-safety bugs are **safety** failures: something bad happens, such as a lost update. Deadlock, livelock and starvation are **liveness** failures: something good never happens. A system can be perfectly safe, never corrupting a balance, and still be useless because it stops making progress.

| Problem | What threads are doing | CPU | Typical cause |
|---|---|---|---|
| **Deadlock** | Blocked, each waiting for a resource another holds | Idle | Inconsistent lock order |
| **Livelock** | Running, repeatedly backing off or retrying in response to each other | Busy | Symmetric retry without randomness |
| **Starvation** | One thread waits indefinitely while others keep getting the resource | Busy for others | Unfair locks, priorities, greedy readers, long lock holders |

### The four Coffman conditions

A deadlock needs all four of these at once. Break any one and deadlock cannot occur:

1. **Mutual exclusion**: the resource can be held by only one thread.
2. **Hold and wait**: a thread holds one resource while waiting for another.
3. **No preemption**: a resource cannot be forcibly taken away from its holder.
4. **Circular wait**: a cycle of threads exists, each waiting for the next.

Practical fixes map onto these conditions:

- **Global lock ordering** breaks circular wait. Always lock wallets in ascending ID order, whichever way the money flows. This is the most common interview answer, and it generalises to N locks: sort the keys, then lock in that order.
- **Timeouts with `tryLock`** (see [Locks vs Semaphores](#locks-vs-semaphores)) give an effect like preemption: a thread gives up, releases what it holds, and retries later.
- **Acquire everything at once**, or use one coarser lock, breaks hold-and-wait.
- **Avoid nested locks** where possible, and never call unknown code (listeners, callbacks, another service) while holding a lock.
- **Immutable or lock-free data** removes mutual exclusion altogether for that state.

> **Key insight:** Lock ordering is a *global* rule, not a local one. It only works if every code path that takes two of these locks follows the same order. Write it down ("accounts are locked in ascending id"), put it in one helper method, and never take two account locks anywhere else.

### Deadlocks are not only about locks

Any blocking resource can form a cycle:

- **Thread-pool starvation deadlock**: a task in a fixed pool submits a subtask to the *same* pool and blocks on its `Future`. When every worker is waiting, the subtasks never get a thread. See [Thread Pools and Executors](#thread-pools-and-executors).
- **Connection-pool deadlock**: a request holding one database connection asks for a second from the same exhausted pool.
- **Database deadlocks**: two transactions lock rows in opposite orders. Engines such as PostgreSQL and MySQL InnoDB detect the cycle and abort one transaction with an error, so application code must be ready to retry.
- **Self-deadlock**: a thread acquiring a non-reentrant primitive it already holds, such as a binary semaphore, or a thread calling `join()` on itself.

### Livelock

Livelock is the over-polite version of deadlock: two threads each detect a conflict, release, and retry at the same moment, forever. Each thread is running and changing state, so CPU is high and thread dumps look healthy. The fix is **randomised backoff** (jitter) so retries desynchronise, often growing exponentially. Network protocols such as Ethernet's collision handling use the same idea.

### Starvation

Starvation means the system makes progress but one thread does not. Causes include non-fair locks that let newcomers barge ahead, a writer that never gets in because readers always overlap in a [read-write lock](#read-write-locks), a thread that holds a lock for a long time, or a priority scheme where low-priority work never runs. Fixes are fair locks or FIFO queues, bounding how long locks are held, writer-preferring policies, and ageing priorities so waiting work eventually wins.

> **Watch out:** `synchronized` never times out and cannot be interrupted while waiting for the monitor. If your design needs an escape hatch, you need `ReentrantLock.tryLock(timeout, unit)` or `lockInterruptibly()`, not a monitor.

## How it works in code

The first program reproduces the deadlock shape deterministically. Each thread takes its first lock, then a latch ensures both are holding before either tries the second. Instead of `lock()`, which would hang forever, they call `tryLock` with a 200 ms timeout. A second latch makes sure neither releases until both have tried, so both attempts reliably fail and the program reports the circular wait instead of freezing.

```java
import java.util.concurrent.*;
import java.util.concurrent.locks.*;

class Account {
    final String id;
    final ReentrantLock lock = new ReentrantLock();
    Account(String id) { this.id = id; }
}

public class Main {
    // Both threads grab their FIRST lock, wait until the other has too,
    // then try the SECOND lock with a timeout instead of waiting forever.
    static final CountDownLatch bothHoldFirst = new CountDownLatch(2);
    static final CountDownLatch bothTried = new CountDownLatch(2);

    static boolean transfer(Account from, Account to) throws InterruptedException {
        from.lock.lock();
        try {
            bothHoldFirst.countDown();
            bothHoldFirst.await();
            boolean gotSecond = to.lock.tryLock(200, TimeUnit.MILLISECONDS);
            bothTried.countDown();
            bothTried.await();                 // nobody lets go until both have tried
            if (gotSecond) to.lock.unlock();
            return gotSecond;
        } finally {
            from.lock.unlock();
        }
    }

    public static void main(String[] args) throws Exception {
        Account alice = new Account("alice");
        Account bob = new Account("bob");
        boolean[] ok = new boolean[2];

        Thread t1 = new Thread(() -> { try { ok[0] = transfer(alice, bob); } catch (InterruptedException e) {} });
        Thread t2 = new Thread(() -> { try { ok[1] = transfer(bob, alice); } catch (InterruptedException e) {} });
        t1.start(); t2.start();
        t1.join(); t2.join();

        System.out.println("alice->bob got both locks: " + ok[0]);
        System.out.println("bob->alice got both locks: " + ok[1]);
        System.out.println("circular wait detected (would deadlock with plain lock()): " + (!ok[0] && !ok[1]));
    }
}
```

```output
alice->bob got both locks: false
bob->alice got both locks: false
circular wait detected (would deadlock with plain lock()): true
```

With plain `lock()` calls in that position the program would never finish. A thread dump (`jstack <pid>` or `jcmd <pid> Thread.print`) would report "Found one Java-level deadlock" and list the two threads and the locks each holds. `ThreadMXBean.findDeadlockedThreads()` exposes the same detection programmatically, covering both monitors and `ReentrantLock`-style synchronizers.

The fix imposes a global order. Each transfer locks the account with the smaller ID first, regardless of direction. Four threads now run 400,000 transfers in both directions and always finish.

```java
import java.util.*;
import java.util.concurrent.locks.*;

class Account {
    final String id;
    long balance;                                   // guarded by lock
    final ReentrantLock lock = new ReentrantLock();
    Account(String id, long balance) { this.id = id; this.balance = balance; }
}

class TransferService {
    // Fix: every thread locks accounts in the same global order (by id),
    // so a cycle of "I hold X, I want Y" can never form.
    void transfer(Account from, Account to, long amount) {
        Account first  = from.id.compareTo(to.id) < 0 ? from : to;
        Account second = first == from ? to : from;
        first.lock.lock();
        try {
            second.lock.lock();
            try {
                if (from.balance >= amount) {
                    from.balance -= amount;
                    to.balance += amount;
                }
            } finally { second.lock.unlock(); }
        } finally { first.lock.unlock(); }
    }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        Account alice = new Account("alice", 1_000_000);
        Account bob = new Account("bob", 1_000_000);
        TransferService service = new TransferService();

        List<Thread> threads = new ArrayList<>();
        for (int t = 0; t < 4; t++) {
            boolean aliceToBob = t % 2 == 0;            // half go each direction
            threads.add(new Thread(() -> {
                for (int i = 0; i < 100_000; i++) {
                    if (aliceToBob) service.transfer(alice, bob, 1);
                    else            service.transfer(bob, alice, 1);
                }
            }));
        }
        for (Thread th : threads) th.start();
        for (Thread th : threads) th.join();

        System.out.println("all 400000 transfers finished, no deadlock");
        System.out.println("alice: " + alice.balance + ", bob: " + bob.balance);
        System.out.println("money conserved: " + (alice.balance + bob.balance == 2_000_000));
    }
}
```

```output
all 400000 transfers finished, no deadlock
alice: 1000000, bob: 1000000
money conserved: true
```

Equal numbers of transfers flow each way and each account starts with plenty of money, so the balances end where they started, and the sum is always conserved. Ordering by a stable unique key (database ID, account number) is the pattern used in real money-movement code. If two distinct objects could share a key, for example when ordering by `System.identityHashCode`, add a tie-breaker lock taken first in that rare case.

> **Interview tip:** When asked "how do you avoid deadlock here?", answer in three beats: name the cycle ("A holds alice, wants bob; B the reverse"), name the condition you break ("circular wait"), and name the rule ("lock in ascending account id"). That is clearer than listing every technique you know.

A livelock-safe retry with `tryLock` adds jitter:

```java
while (true) {
    if (first.lock.tryLock()) {
        try {
            if (second.lock.tryLock()) {
                try { move(amount); return; } finally { second.lock.unlock(); }
            }
        } finally { first.lock.unlock(); }
    }
    Thread.sleep(ThreadLocalRandom.current().nextInt(1, 10)); // jitter breaks symmetry
}
```

Without the random sleep, two threads can keep winning their first lock, failing on the second, and releasing in lockstep: a livelock.

## Diagram

```mermaid
sequenceDiagram
    participant T1 as Thread 1 transfer(alice, bob)
    participant T2 as Thread 2 transfer(bob, alice)
    participant LA as alice.lock
    participant LB as bob.lock
    T1->>LA: first.lock.lock() (alice sorts first)
    T2->>LA: first.lock.lock() waits, holds nothing
    T1->>LB: second.lock.lock()
    Note over T1: move amount, unlock bob then alice
    LA-->>T2: acquired
    T2->>LB: second.lock.lock()
    Note over T2: move amount, unlock both
```

In `TransferService.transfer`, both directions sort to `alice` first, so the second thread waits while holding nothing, and the hold-and-want cycle from the first program can never form.

## When to use it and when not to

| Technique | Use when | Trade-off |
|---|---|---|
| Global lock ordering | You lock several objects of the same kind (accounts, seats, SKUs) | Needs a stable, unique key for every lockable object, and discipline everywhere |
| `tryLock` with timeout | Order is hard to enforce, or you want to fail fast to the caller | Must handle failure: retry with jitter or return an error |
| Single coarse lock | Operations are rare or short | Serialises unrelated work, lowers throughput |
| Fair locks | Some threads are being starved | Lower throughput than non-fair |
| Lock-free structures | Hot counters, queues, single references | Hard for invariants spanning several variables |

## Real-world usage

- `java.lang.management.ThreadMXBean.findDeadlockedThreads()` detects cycles among monitors and ownable synchronizers such as `ReentrantLock`; health checks and monitoring agents can call it.
- `jstack` and `jcmd <pid> Thread.print` print "Found one Java-level deadlock" with the exact threads and locks, and JConsole (bundled with the JDK) has a "Detect Deadlock" button on its Threads tab.
- `ReentrantLock.tryLock(long, TimeUnit)` and `lockInterruptibly()` are the JDK escape hatches that `synchronized` lacks.
- PostgreSQL and MySQL InnoDB detect transaction deadlocks and abort one transaction with an error, so ORMs and services wrap such operations in retry logic.
- `ForkJoinPool` avoids the classic pool self-deadlock by letting a worker that calls `join()` run other queued tasks while it waits (work stealing).

## In an LLD interview

- **Splitwise or a wallet service**: `TransferService.transfer(from, to)` locks two wallets; the interviewer will ask what happens when A pays B while B pays A. Answer with ordering by wallet ID.
- **BookMyShow**: booking seats S5 and S6 while another user books S6 and S5 is the same cycle over seat locks; sort seat IDs before locking, or lock the whole show.
- **Elevator or traffic-signal controller**: two controllers each holding one shared resource (a shaft segment, a junction) and waiting for the other's is a deadlock; a single coordinator or a fixed acquisition order prevents it. Starvation appears if the scheduler always favours nearby floors.

**What to say:** "Transfers lock two accounts, so I have to rule out the circular wait where A pays B while B pays A. I'll always lock the account with the smaller ID first, inside one helper, so the order is global. If I can't guarantee an order, for example when calling another service, I'll use `tryLock` with a timeout and retry with jitter, which also avoids livelock. For fairness, I'll keep lock hold times short and use a fair queue if some requests are getting starved."

**Red flags interviewers notice:**

- Fixing a deadlock by "adding a bigger timeout" or "retrying" without breaking the cycle.
- Locking in `from` then `to` order and not noticing the reverse transfer.
- Calling external code, such as a payment API, while holding a lock.
- Confusing livelock with deadlock, or starvation with a slow system.

## Common mistakes

- **Ordering locks by `hashCode()`** without a tie-breaker. Two different objects can collide and lock in either order. Fix: order by a unique business key, or add a tie-breaker lock.
- **Calling external code while holding a lock**, such as a listener or a logger that takes its own lock, creating a hidden cycle across classes. Fix: collect what you need, release, then call out.
- **Retrying a failed `tryLock` immediately** in a tight loop, turning a deadlock into a livelock. Fix: random, growing backoff.
- **Assuming `synchronized` will time out.** It never does. Fix: use `ReentrantLock.tryLock(timeout)` where an escape hatch matters.
- **Submitting dependent tasks to the same bounded pool** and blocking on them. When all workers wait, the subtasks never run. Fix: separate pools, `CompletableFuture` composition, or `ForkJoinPool`.
- **Confusing starvation with deadlock.** In starvation the system progresses, just not for one thread. Fix the cause (fairness, hold time), not "the deadlock".

## Interview questions

**Q: What are the four necessary conditions for deadlock?**
Mutual exclusion, hold and wait, no preemption, and circular wait. All four must hold at once, so preventing any one prevents deadlock. Lock ordering targets circular wait, which is usually the easiest.

**Q: How would you prevent deadlock in a bank transfer method?**
Always acquire the two account locks in a global order, for example by account ID, regardless of which is source and which is destination. Alternatively use `tryLock` with a timeout and back off, but ordering is simpler and needs no retries.

**Q: How do livelock and deadlock differ?**
In deadlock threads are blocked and the CPU is idle. In livelock threads are running and changing state in response to each other, but no useful work completes. Randomised backoff usually fixes livelock.

**Q: What causes starvation and how do you fix it?**
A thread never gets a resource because others keep taking it first: non-fair locks, high-priority threads, or a steady stream of readers blocking a writer. Fixes include fair locks or queues, bounding how long locks are held, and writer-preferring policies.

**Q: How do you detect a deadlock in a running Java service?**
Take a thread dump with `jstack` or `jcmd Thread.print`; the JVM reports Java-level deadlocks with the threads and locks involved. Programmatically, `ThreadMXBean.findDeadlockedThreads()` returns the thread IDs and can feed a health check or alert.

**Q: Can a single thread deadlock?**
With non-reentrant primitives, yes: a thread holding a binary semaphore that tries to acquire it again waits forever. A thread joining itself, or waiting on a future that only it can complete, also hangs. Intrinsic locks and `ReentrantLock` are reentrant, so they do not self-deadlock.

**Q: What is a thread-pool starvation deadlock?**
Tasks running in a bounded pool submit subtasks to the same pool and block waiting for their results. Once every worker is blocked, no thread is free to run the subtasks, so nothing completes. Use a separate pool, non-blocking composition with `CompletableFuture`, or `ForkJoinPool`, which runs other tasks while joining.

**Q: Follow-up: your transfer needs to lock three accounts (fee account included). Does ordering still work?**
Yes. Collect the accounts, sort them by ID, remove duplicates, and lock them in that order, releasing in reverse. The rule generalises to any number of locks as long as every path uses the same sort key.

**Q: Follow-up: the database already prevents deadlock, so why care in Java?**
The database detects deadlocks among its own row locks and aborts one transaction; it knows nothing about Java locks, pool slots or futures in your service. A JVM-level cycle just hangs. Also, the database's abort is an error you must handle, usually with an idempotent retry.

## Practice

An e-commerce `InventoryService` must reserve every item in a cart atomically. Each SKU has its own `ReentrantLock`, and carts list SKUs in any order, so naive locking can deadlock. Implement `reserveAll(List<String> skus)` that never deadlocks, then run six shopper threads, each reserving 1,000 carts of the SKUs "pen", "ink" and "pad" in a different permutation. Print the orders reserved, the final stock, and how many threads were still stuck after a timeout.

**Hint:** Sort the SKU names before locking, then lock in that order and unlock in reverse.

<details>
<summary>Show solution</summary>

Sorting the keys gives every thread the same global lock order, so no circular wait can form whatever order the cart lists them in. The shopper threads are daemon threads joined with a timeout, so even a buggy version could not hang the program; it would simply report stuck threads.

```java
import java.util.*;
import java.util.concurrent.atomic.*;
import java.util.concurrent.locks.*;
import java.util.stream.Collectors;

class InventoryService {
    private final Map<String, ReentrantLock> locks = new HashMap<>();
    private final Map<String, Integer> stock = new HashMap<>();   // each entry guarded by its SKU lock

    InventoryService(Map<String, Integer> initial) {
        initial.forEach((sku, qty) -> { stock.put(sku, qty); locks.put(sku, new ReentrantLock()); });
    }

    boolean reserveAll(List<String> skus) {
        List<String> ordered = skus.stream().sorted().distinct().collect(Collectors.toList());   // global order
        ordered.forEach(sku -> locks.get(sku).lock());
        try {
            for (String sku : ordered) if (stock.get(sku) < 1) return false;
            for (String sku : ordered) stock.merge(sku, -1, Integer::sum);
            return true;
        } finally {
            for (int i = ordered.size() - 1; i >= 0; i--) locks.get(ordered.get(i)).unlock();   // reverse order
        }
    }

    Map<String, Integer> stockSnapshot() {
        Map<String, Integer> copy = new TreeMap<>();
        locks.keySet().stream().sorted().forEach(sku -> {
            locks.get(sku).lock();
            try { copy.put(sku, stock.get(sku)); } finally { locks.get(sku).unlock(); }
        });
        return copy;
    }
}

public class Main {
    // Java 8 helper: create and start a daemon thread (does not keep the JVM alive).
    static Thread startDaemon(Runnable task) {
        Thread t = new Thread(task);
        t.setDaemon(true);
        t.start();
        return t;
    }

    public static void main(String[] args) throws InterruptedException {
        Map<String, Integer> initial = new HashMap<>();
        initial.put("pen", 10_000); initial.put("ink", 10_000); initial.put("pad", 10_000);
        InventoryService inventory = new InventoryService(initial);
        List<List<String>> carts = Arrays.asList(
            Arrays.asList("pen", "ink", "pad"), Arrays.asList("pad", "ink", "pen"), Arrays.asList("ink", "pen", "pad"),
            Arrays.asList("pad", "pen", "ink"), Arrays.asList("ink", "pad", "pen"), Arrays.asList("pen", "pad", "ink"));
        AtomicInteger reserved = new AtomicInteger();
        List<Thread> shoppers = new ArrayList<>();
        for (List<String> cart : carts) {
            shoppers.add(startDaemon(() -> {
                for (int i = 0; i < 1_000; i++) if (inventory.reserveAll(cart)) reserved.incrementAndGet();
            }));
        }
        int stuck = 0;
        for (Thread s : shoppers) { s.join(5_000); if (s.isAlive()) stuck++; }
        System.out.println("orders reserved: " + reserved.get());
        System.out.println("final stock: " + inventory.stockSnapshot());
        System.out.println("threads stuck after timeout: " + stuck);
    }
}
```

```output
orders reserved: 6000
final stock: {ink=4000, pad=4000, pen=4000}
threads stuck after timeout: 0
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Deadlock | Blocked cycle, CPU idle |
| Livelock | Busy retrying in lockstep, no progress |
| Starvation | Others progress, one thread never does |
| Coffman | Mutual exclusion, hold and wait, no preemption, circular wait |
| Main fix | Global lock order by stable ID; sort keys for N locks |
| Escape hatch | `tryLock(timeout)` plus jittered retry |
| Not just locks | Pools, connections and DB rows can deadlock too |
| Detection | Thread dump, `findDeadlockedThreads()` |

## Quiz

```quiz
[
  {"q": "Two threads keep acquiring their first lock, failing to get the second, releasing, and retrying at the same instant. This is:", "options": ["Deadlock", "Starvation", "Race condition", "Livelock"], "answer": 3, "why": "Threads are active and responding to each other but never make progress."},
  {"q": "Locking accounts in ascending ID order prevents deadlock by breaking which condition?", "options": ["Mutual exclusion", "Circular wait", "No preemption", "Hold and wait"], "answer": 1, "why": "A consistent global order means no cycle of waiting threads can form."},
  {"q": "Which Java mechanism lets a thread give up waiting for a lock after a time limit?", "options": ["ReentrantLock.tryLock(timeout, unit)", "synchronized block", "Object.notify()", "volatile field"], "answer": 0, "why": "tryLock with a timeout returns false instead of blocking forever, and synchronized has no such option."},
  {"q": "A fixed pool of 4 threads runs 4 tasks, and each blocks on future.get() for a subtask it submitted to the same pool. What happens?", "options": ["The pool grows to 8 threads automatically", "The subtasks run on the caller thread", "Everything hangs: no worker is free to run the subtasks", "The JVM throws a DeadlockException"], "answer": 2, "why": "A fixed pool never grows, and all four workers are blocked waiting, so the queued subtasks never start."},
  {"q": "CPU is high, thread dumps show no blocked threads, and one category of job has not completed in hours while others finish normally. Most likely:", "options": ["Deadlock", "Starvation", "Memory leak", "Livelock between all threads"], "answer": 1, "why": "Others make progress while one kind of work never gets a turn, which is starvation rather than a global stall."}
]
```
