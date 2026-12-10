---
title: Synchronization
importance: High
minutes: 16
summary: How Java's synchronized keyword, monitors and wait/notify provide mutual exclusion and visibility, and how to choose what to lock and for how long.
---

> **In one line:** Synchronization is coordinating threads so that only one at a time runs a critical section, so that changes made inside it are visible to the next thread that enters, and so that threads can wait for a condition without spinning.

> **Analogy:** A single-occupancy fitting room with one key on a hook. Whoever takes the key goes in; everyone else queues outside, and when the key goes back on the hook the next person sees the room exactly as it was left. If the room is not ready yet, you hand the key back and sit on the bench until an attendant calls "room ready", then you queue for the key again. That bench is `wait()`, the call is `notifyAll()`. The analogy breaks in one way: the queue for a Java monitor is not first come, first served.

A movie ticket app opens bookings for a blockbuster at midnight. Eight booking agents, threads serving different users, try to grab overlapping seats in the same second. The rule is simple: a seat goes to exactly one person, and the hall never sells more than its capacity. Without coordination, two agents can both see seat S12 as free and both confirm it. And before midnight, agents must wait without burning CPU in a busy loop. Synchronization turns "check the seat is free, then mark it booked" into one indivisible step, and lets threads sleep until "sales are open" becomes true.

## The idea

### Critical sections and monitors

A **critical section** is code that reads or writes shared mutable state and must not be run by two threads at once. Java gives every object an intrinsic lock, also called a **monitor**. The `synchronized` keyword acquires that monitor on entry and releases it on exit, including when an exception is thrown, so you can never "forget to unlock".

| Form | Lock used | Typical use |
|---|---|---|
| `synchronized void book()` | `this` | Simple classes where all state is guarded by the instance |
| `static synchronized void next()` | The `Class` object | Guarding static state |
| `synchronized (lock) { ... }` | Any object you choose | Narrower critical sections, private lock objects |

### What `synchronized` guarantees

- **Mutual exclusion**: only one thread holds a given monitor at a time. Two threads locking *different* objects do not exclude each other at all.
- **Visibility and ordering**: an unlock of a monitor *happens-before* every subsequent lock of the same monitor. Everything the first thread wrote before unlocking is visible to the next thread after it locks. This is a Java Memory Model rule, covered in [Memory Visibility](#memory-visibility).
- **Reentrancy**: a thread that holds a monitor can enter another `synchronized` block on the same object without blocking itself. The JVM keeps a hold count and releases the monitor when it reaches zero.

> **Key insight:** Visibility is tied to the *same* monitor. If a writer locks `a` and a reader locks `b`, there is no happens-before edge between them and the reader may see stale data. "Synchronize all access with the same lock" is the whole rule.

### Condition waiting: wait, notify, notifyAll

Mutual exclusion answers "only one at a time". Many designs also need "wait until something is true": a consumer waiting for an item, an agent waiting for sales to open. Monitors support that through `wait()`, `notify()` and `notifyAll()`:

1. A thread holding the monitor checks a condition. If it is false, it calls `wait()`.
2. `wait()` atomically releases the monitor and parks the thread in the monitor's **wait set**.
3. Another thread changes the state under the same monitor and calls `notifyAll()`.
4. Waiters move from the wait set to compete for the monitor again. Each re-acquires it before `wait()` returns, then re-checks the condition.

The re-check must be a `while` loop, not an `if`. The JVM permits **spurious wake-ups**, and between the notify and re-acquiring the monitor, another thread may have consumed the state. Calling `wait()` or `notify()` without holding the monitor throws `IllegalMonitorStateException`.

`notify()` wakes one arbitrary waiter; `notifyAll()` wakes them all. Use `notify()` only when every waiter waits for the same condition and any one of them can make progress. Otherwise the woken thread may be the wrong kind, go back to waiting, and leave the right thread asleep forever.

> **Watch out:** `Thread.sleep()` inside a `synchronized` block keeps the monitor. `wait()` releases it. Confusing the two is a classic cause of a system that "freezes" while one thread naps holding the key.

### Thread states around a monitor

A thread trying to enter a monitor held by someone else is in state `BLOCKED`. A thread inside `wait()` is `WAITING` (or `TIMED_WAITING` with a timeout). After a notify it does not run immediately: it must win the monitor again, so it passes through `BLOCKED` first. Thread dumps (`jstack`, `jcmd <pid> Thread.print`) show these states and which monitor each thread holds or wants, which is how deadlocks are diagnosed.

### Beyond the keyword

`java.util.concurrent` offers richer synchronizers: `ReentrantLock` with `Condition` objects (timeouts, interruptible waits, fairness, several wait sets per lock), `Semaphore`, `CountDownLatch`, `CyclicBarrier` and `Phaser`. They solve the same two problems, exclusion and waiting, with more control. See [Locks vs Semaphores](#locks-vs-semaphores) and, for the classic wait/notify use case, the [Producer Consumer Problem](#producer-consumer-problem).

### How expensive is synchronized?

Less than its reputation suggests when there is no contention. In Java 8, HotSpot uses several tricks: **biased locking** (on by default in Java 8) lets the first thread to lock an object re-enter it almost for free; **thin locks** use a single compare-and-swap when a second thread takes an uncontended monitor; and only under real contention is the monitor **inflated** to a heavyweight OS-backed lock that parks threads. The JIT can also remove locks entirely (**lock elision**) when escape analysis proves an object never leaves one thread, and merge adjacent `synchronized` blocks on the same object (**lock coarsening**). The real cost of `synchronized` is contention: many threads queuing for one monitor. Shorten critical sections or split locks before blaming the keyword.

## How it works in code

The problem version, described: `Show.book()` with no lock checks `bookedSeats.size() < capacity && !bookedSeats.contains(seatId)` and then calls `bookedSeats.add(seatId)`. Two agents interleave between the check and the add and both get the seat. Worse, `HashSet` itself is not thread-safe, so concurrent `add` calls can corrupt its internal table. And an agent that wants to wait for midnight would spin in `while (!open) {}`, burning a core and, without `volatile` or a lock, possibly never seeing `open` become true.

The fixed `Show` below guards everything with one private lock. `book()` makes check-then-act atomic; `awaitOpen()` and `openSales()` use the same lock's wait set to hold agents until sales open.

```java
import java.util.*;

class Show {
    private final int capacity;
    private final Object lock = new Object();                  // private lock object
    private final Set<String> bookedSeats = new HashSet<>();   // guarded by lock
    private int rejectedRequests = 0;                          // guarded by lock
    private int rejectedWhileClosed = 0;                       // guarded by lock
    private boolean salesOpen = false;                         // guarded by lock

    Show(int capacity) { this.capacity = capacity; }

    void awaitOpen() throws InterruptedException {
        synchronized (lock) {
            while (!salesOpen) lock.wait();    // releases lock while waiting; re-checks on wake
        }
    }

    void openSales() {
        synchronized (lock) { salesOpen = true; lock.notifyAll(); }
    }

    // Check-then-act must be ONE atomic step, so both live inside the same block.
    boolean book(String seatId) {
        synchronized (lock) {
            if (!salesOpen) { rejectedWhileClosed++; return false; }
            if (bookedSeats.size() >= capacity || bookedSeats.contains(seatId)) {
                rejectedRequests++;
                return false;
            }
            bookedSeats.add(seatId);
            return true;
        }
    }

    int booked()         { synchronized (lock) { return bookedSeats.size(); } }
    int rejected()       { synchronized (lock) { return rejectedRequests; } }
    int earlyAttempts()  { synchronized (lock) { return rejectedWhileClosed; } }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        Show show = new Show(80);    // 80 seats
        List<Thread> agents = new ArrayList<>();

        // 8 agents; agent k tries seats S(10k)..S(10k+24), so neighbours overlap
        for (int a = 0; a < 8; a++) {
            int offset = a * 10;
            agents.add(new Thread(() -> {
                try { show.awaitOpen(); } catch (InterruptedException e) { return; }
                for (int i = 0; i < 25; i++) show.book("S" + (offset + i));
            }, "agent-" + a));
        }
        for (Thread t : agents) t.start();
        show.openSales();                      // midnight
        for (Thread t : agents) t.join(5_000);

        int attempts = 8 * 25;
        System.out.println("attempts: " + attempts);
        System.out.println("seats booked: " + show.booked());
        System.out.println("requests rejected: " + show.rejected());
        System.out.println("attempts before sales opened: " + show.earlyAttempts());
        System.out.println("booked + rejected == attempts: "
                + (show.booked() + show.rejected() == attempts));
    }
}
```

```output
attempts: 200
seats booked: 80
requests rejected: 120
attempts before sales opened: 0
booked + rejected == attempts: true
```

The output is identical every run. There are 95 distinct seat IDs requested but only 80 seats, so exactly 80 bookings succeed and the other 120 requests are rejected. *Which* agent wins which seat varies, but the invariants do not. `awaitOpen()` guarantees no agent books before `openSales()`, whether an agent reaches the wait before or after the call: if `salesOpen` is already true, the `while` loop never waits.

> **Interview tip:** Explain why the lock is a private object rather than `this`. If you lock `this`, any outside code holding a reference to the `Show` can `synchronized (show)` and accidentally block your methods, or create a deadlock you cannot see in your class. A private final lock keeps the locking policy an implementation detail.

### Keep critical sections small

```java
void confirm(String seatId, String user) {
    Ticket ticket;
    synchronized (lock) {                 // only shared-state work here
        if (!reserved.remove(seatId)) return;
        ticket = new Ticket(seatId, user);
        sold.add(ticket);
    }
    emailService.send(user, ticket);      // slow I/O outside the lock
}
```

Holding a lock during network calls or disk writes makes every other thread wait for that I/O. Calling unknown code, such as listeners or callbacks, while locked is a common route to deadlock, because that code may take other locks in an order you do not control.

## Diagram

```mermaid
classDiagram
    class Show {
        -capacity int
        -lock Object
        -bookedSeats Set
        -rejectedRequests int
        -rejectedWhileClosed int
        -salesOpen boolean
        ~awaitOpen()
        ~openSales()
        ~book(String seatId) boolean
        ~booked() int
        ~rejected() int
        ~earlyAttempts() int
    }
    class Main {
        +main(String[] args)$
    }
    Main --> Show : 8 agent threads call awaitOpen() then book()
    Main --> Show : main thread calls openSales()
    note for Show "every method synchronizes on lock, awaitOpen waits in a while loop, openSales calls notifyAll"
```

All mutable state in `Show` (the `bookedSeats` set, the two rejection counters and `salesOpen`) is guarded by the single private `lock`, which serves both as the mutual-exclusion monitor for `book()` and as the wait set for `awaitOpen()`.

## When to use it and when not to

| Use `synchronized` when | Prefer something else when |
|---|---|
| A few fields form one invariant and operations are short | A single counter or reference: use atomics ([Atomic Operations and CAS](#atomic-operations-and-cas)) |
| You want simple, exception-safe locking with no `finally` boilerplate | You need `tryLock` with timeout, interruptible lock waits, or several condition queues: use `ReentrantLock` |
| Contention is low to moderate | Reads vastly outnumber writes: consider a [Read-Write Lock](#read-write-locks) |
| You need a simple "wait until" on one condition | Data is a map or queue: use a concurrent collection or `BlockingQueue` instead of hand-rolled wait/notify |

Trade-offs: one lock is easy to reason about but serialises all callers, so a hall with 80 seats and one lock is fine, while a stadium with 80,000 seats and thousands of concurrent users may need per-section locks. More locks means more throughput and more deadlock risk.

## Real-world usage

- `java.util.Vector`, `Hashtable` and `StringBuffer` use `synchronized` methods; this is why they are thread-safe but slower than their unsynchronized replacements.
- `Collections.synchronizedList` and `synchronizedMap` wrap a collection with a monitor and document that callers must `synchronized (list)` while iterating.
- `Object.wait/notifyAll` underpins classic monitor-style code; modern JDK classes such as `ArrayBlockingQueue` use the explicit equivalent, a `ReentrantLock` with `notEmpty` and `notFull` `Condition` objects.
- `jstack` and `jcmd <pid> Thread.print` show `BLOCKED (on object monitor)` and "waiting to lock" lines, and report Java-level deadlocks found among monitors.
- HotSpot in Java 8 optimises uncontended monitors with biased and thin locking, and elides locks on objects that never escape a thread, which is why a `StringBuffer` used only inside one method often costs little more than a `StringBuilder` once the JIT has compiled it.

## In an LLD interview

- **BookMyShow / movie tickets**: `Show.book(seatId)` or `ShowSeatInventory.hold(seats)` must be a single critical section; interviewers will ask exactly "what if two users click the same seat?"
- **Elevator system**: the `ElevatorController` keeps a request queue; idle elevator threads `wait()` until a request arrives and the dispatcher calls `notifyAll()` (or uses a `Condition`).
- **Logger**: a synchronous `FileLogger.log()` must synchronize writes so lines from different threads do not interleave mid-line; keep formatting outside the lock and only the write inside.

**What to say:** "The seat map is shared, and booking is check-then-act, so I'll put the check and the update in one synchronized block on a private lock. I'll keep the critical section to the in-memory update and send the confirmation email after releasing the lock. For waiting, such as an elevator idling until a request arrives, I'll use wait in a while loop with notifyAll, or a `Condition` if I need separate wait queues. All reads of the guarded state go through the same lock so they see the latest writes."

**Red flags interviewers notice:**

- Locking only the write path and reading shared state without the lock.
- `if (...) wait();` instead of a `while` loop.
- Doing I/O, payment calls or listener callbacks inside the synchronized block.
- Synchronizing on a field that gets reassigned, or on a string literal.

## Common mistakes

- **Synchronizing on a value that changes**, such as `synchronized (seats)` and then reassigning `seats = new HashSet<>()`. Threads end up locking different objects. Fix: lock a `private final` object.
- **Synchronizing on interned strings or boxed integers** (`synchronized ("lock")`, an `Integer`). Unrelated code may share the same object. Fix: `private final Object lock = new Object()`.
- **Calling `wait()` inside an `if`.** Threads can wake spuriously or find the condition already consumed. Fix: always `while (!condition) lock.wait();`.
- **Using `notify()` with mixed waiters.** The one woken may be the wrong kind, and everyone stalls. Fix: `notifyAll()`, or separate `Condition` objects.
- **Doing slow I/O or calling external listeners while holding the lock.** Fix: copy what you need inside the lock, act on it outside.
- **Assuming an instance `synchronized` method protects static fields.** It locks `this`, not the class. Fix: guard static state with a static lock or `static synchronized`.

## Interview questions

**Q: What two guarantees does `synchronized` give?**
Mutual exclusion, so only one thread executes the guarded code per monitor, and visibility, because unlocking a monitor happens-before the next lock of that same monitor. Without the second, a thread could see stale values even if no two threads overlapped.

**Q: What is the difference between a synchronized method and a synchronized block?**
A synchronized instance method locks `this` for the whole method. A block lets you choose the lock object and keep the critical section as small as possible. Blocks with a private lock object are usually preferred in library code.

**Q: Why must `wait()` be called in a loop?**
Because the condition may not hold when the thread wakes: spurious wake-ups are allowed, and another thread may have consumed the state between the notify and re-acquiring the monitor. The loop re-checks the condition each time.

**Q: What happens if you call `wait()` without holding the monitor?**
It throws `IllegalMonitorStateException`. Waiting and notifying are only meaningful while holding the lock that guards the condition, because the check and the wait must be atomic with respect to the notifier.

**Q: What is the difference between `sleep()` and `wait()`?**
`sleep()` pauses the thread for a time and keeps any monitors it holds. `wait()` must be called while holding a monitor, releases it, and returns after a notify, a timeout or an interrupt, re-acquiring the monitor first. `sleep()` is a static method on `Thread`; `wait()` is defined on `Object`.

**Q: Is `synchronized` reentrant, and why does that matter?**
Yes. A thread holding the monitor can call another synchronized method on the same object. Without reentrancy, a subclass overriding a synchronized method and calling `super` would deadlock on itself.

**Q: When would you pick `ReentrantLock` over `synchronized`?**
When you need `tryLock` with a timeout to back off from deadlocks, interruptible lock acquisition, a fairness policy, or multiple `Condition` objects, for example separate "not full" and "not empty" queues. Otherwise `synchronized` is simpler and performs comparably.

**Q: Follow-up: a thread was woken by `notifyAll()`. Can it run immediately?**
No. It first moves to the entry set and must re-acquire the monitor, competing with other woken threads and new arrivals. Only after re-acquiring does `wait()` return, and by then the condition may have changed again, which is why the loop matters.

**Q: Follow-up: two classes each synchronize on their own instance, and a method of A calls B while holding A's lock. What can go wrong?**
If another thread holds B's lock and calls into A, each thread waits for the other's monitor: a deadlock. The fix is to avoid calling out while holding a lock, or to impose a global lock ordering. See [Deadlock, Livelock, Starvation](#deadlock-livelock-starvation).

## Practice

A bank branch issues numbered tokens, and customers (threads) may arrive at the counter in any order. Build a `TokenCounter` where `serve(int token, Runnable work)` blocks until it is that token's turn, runs the work, then lets the next token go. Start five customer threads in reverse order (token 5 first) and show they are still served 1, 2, 3, 4, 5.

**Hint:** Keep a `nowServing` field guarded by a lock; each thread waits in a `while (nowServing != token)` loop, and must use `notifyAll()` because only one specific waiter can proceed.

<details>
<summary>Show solution</summary>

Each customer waits on the counter's monitor until `nowServing` equals its token. After its work it increments `nowServing` and wakes everyone; the threads whose turn it is not simply re-check and go back to waiting. With `notify()` the single woken thread could be the wrong one and the program could stall, which is why the code uses `notifyAll()`. The timeout on `wait(2_000)` is only a safety net: after a timeout the loop simply re-checks `nowServing`.

```java
import java.util.*;

class TokenCounter {
    private final Object lock = new Object();
    private int nowServing = 1;                 // guarded by lock

    void serve(int token, Runnable work) throws InterruptedException {
        synchronized (lock) {
            while (nowServing != token) lock.wait(2_000);
            work.run();                         // printing is short, fine inside the lock
            nowServing++;
            lock.notifyAll();
        }
    }
}

public class Main {
    // Java 8 helper: create and start a platform thread.
    static Thread startThread(Runnable task) {
        Thread t = new Thread(task);
        t.start();
        return t;
    }

    public static void main(String[] args) throws InterruptedException {
        TokenCounter counter = new TokenCounter();
        List<Thread> customers = new ArrayList<>();
        for (int token = 5; token >= 1; token--) {          // arrive in reverse order
            int t = token;
            customers.add(startThread(() -> {
                try {
                    counter.serve(t, () -> System.out.println("serving token " + t));
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }));
        }
        for (Thread c : customers) c.join(5_000);
        System.out.println("all customers served in token order");
    }
}
```

```output
serving token 1
serving token 2
serving token 3
serving token 4
serving token 5
all customers served in token order
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Monitor | Every object has one; `synchronized` acquires it |
| Guarantees | Mutual exclusion plus happens-before visibility, same monitor only |
| Reentrant | Same thread can re-enter; hold count tracked |
| Private lock | Prevents outside code locking your object |
| wait/notify | Hold the monitor; wait in a `while` loop; prefer `notifyAll` |
| sleep vs wait | sleep keeps the lock, wait releases it |
| Keep it short | No I/O or callbacks inside the lock |
| Cost | Cheap when uncontended (biased and thin locks); contention is what hurts |

## Quiz

```quiz
[
  {"q": "Which lock does a `static synchronized` method acquire?", "options": ["The instance `this`", "A hidden global JVM lock", "The Class object for that class", "No lock, static methods are always safe"], "answer": 2, "why": "Static synchronized methods lock the Class object, so they guard static state."},
  {"q": "Why is `synchronized (\"seatLock\")` a bad idea?", "options": ["Strings cannot be locked", "String literals are interned, so unrelated code may lock the same object", "It locks the whole JVM", "It is not reentrant"], "answer": 1, "why": "Interned literals are shared across the JVM, inviting accidental contention or deadlock."},
  {"q": "A consumer does `if (queue.isEmpty()) wait(); take();`. What is the bug?", "options": ["wait() must be in a while loop", "wait() must be called outside synchronized", "notify() should be used instead of wait()", "Nothing, this is correct"], "answer": 0, "why": "After waking, the queue may still be empty due to spurious wake-ups or another consumer, so the condition must be re-checked."},
  {"q": "A writer updates a field inside synchronized(lockA) and a reader reads it inside synchronized(lockB). What is guaranteed?", "options": ["The reader always sees the latest value", "Nothing about visibility; there is no happens-before between different monitors", "The JVM merges the two locks", "The reader throws IllegalMonitorStateException"], "answer": 1, "why": "Happens-before from unlock to lock only applies to the same monitor."},
  {"q": "Thread T calls Thread.sleep(1000) inside a synchronized block on lock L. During that second, what can other threads do with L?", "options": ["Enter freely, because sleeping releases L", "Enter only if they call notify first", "Nothing; they block, because sleep keeps the monitor", "Enter after 500 ms"], "answer": 2, "why": "Unlike wait(), sleep() does not release any monitors the thread holds."}
]
```
