---
title: Atomic Operations and CAS
importance: High
minutes: 17
summary: How compare-and-set gives lock-free atomic updates, how Java's atomic classes and LongAdder use it, and the pitfalls such as ABA and multi-variable invariants.
---

> **In one line:** An atomic operation completes as one indivisible step, and compare-and-set (CAS) is the hardware primitive that updates a value only if it still equals what you expected, letting threads coordinate without locks.

> **Analogy:** Editing a shared online spreadsheet cell that says "Seats left: 3". You type "2", but the app only saves your edit if the cell *still says 3*; if someone else already changed it, your save bounces and you look again before retrying. Nobody ever locks the sheet, yet no update is lost. Where it breaks down: the spreadsheet would notice if the cell went 3, then 2, then back to 3, while a plain CAS cannot tell that history apart, which is the ABA problem.

A ride-hailing app broadcasts a ride request to several nearby drivers. Two drivers tap "Accept" within the same millisecond. Exactly one must win, and the other must be told the ride is gone. Taking a lock per ride works, but a ride's status is a single value, and there is a cheaper and elegant tool: "set status to ACCEPTED_BY_A only if it is still REQUESTED". That conditional update, done atomically by the CPU, is compare-and-set, and it is the foundation of almost everything in `java.util.concurrent`.

## The idea

### Compare-and-set

**CAS(location, expected, new)** atomically does: if the current value equals `expected`, store `new` and report success; otherwise change nothing and report failure. Modern CPUs implement it as a single instruction: `LOCK CMPXCHG` on x86, and on ARM either load-linked/store-conditional pairs or, from ARMv8.1, dedicated CAS instructions.

On top of CAS sits the **CAS loop**, also called optimistic concurrency:

1. Read the current value.
2. Compute the new value from it.
3. CAS from the value you read to the new value.
4. If CAS failed, someone else changed it; go back to step 1.

No thread ever blocks; a failed thread just retries.

### Progress guarantees

- **Blocking** (locks): a thread holding the lock can be descheduled and stall everyone else.
- **Lock-free**: some thread always makes progress, though a particular thread might retry many times. CAS loops are lock-free.
- **Wait-free**: every thread finishes in a bounded number of steps. A hardware fetch-and-add, which the JIT uses for `AtomicInteger.incrementAndGet` on x86, behaves this way.

> **Key insight:** Atomics make *one* variable's update indivisible. The moment an invariant spans two values (balance and overdraft flag, min and max of a range, "count below limit" checked then incremented with two calls), separate atomics are not enough. Either fold the state into one immutable object behind an `AtomicReference`, or use a lock. The general rules are in [Thread Safety](#thread-safety).

### Java's toolbox

All in `java.util.concurrent.atomic`:

| Class | Typical use |
|---|---|
| `AtomicInteger`, `AtomicLong` | Counters, ID generators, sequence numbers |
| `AtomicBoolean` | One-time flags ("initialised", "closed") |
| `AtomicReference<V>` | Swap immutable snapshots, small state machines |
| `AtomicIntegerArray` and friends | Per-slot atomic counters |
| `LongAdder`, `LongAccumulator` | High-contention counters and statistics; `sum()` is not an atomic snapshot |
| `AtomicStampedReference` | CAS on a reference plus a version stamp, to defeat ABA |
| `AtomicIntegerFieldUpdater`, `AtomicLongFieldUpdater`, `AtomicReferenceFieldUpdater` | CAS on a `volatile` field of an ordinary class, without allocating an atomic object per instance |

Useful methods: `incrementAndGet`, `getAndAdd`, `compareAndSet`, `updateAndGet(fn)`, `accumulateAndGet(x, fn)`. The functional ones run the CAS loop for you, so the function **must be side-effect free**: it may run several times.

### Memory semantics

`get()` and `set()` on atomic classes have `volatile` semantics, and a successful `compareAndSet` acts as both a volatile read and a volatile write, so updates are visible to other threads ([Memory Visibility](#memory-visibility)). Java 8 also has `lazySet`, a cheaper write that becomes visible to other threads slightly later, and `weakCompareAndSet`, which may fail spuriously; both are for specialists tuning lock-free code (later JDKs added more such modes). Ordinary application code should stick to the default volatile-strength methods.

> **Watch out:** `AtomicReference.compareAndSet` compares with `==`, reference identity, not `equals`. It works with enum constants and with the exact object you read earlier, but `new String("REQUESTED")` or a boxed `Integer` outside the small-value cache will not match an equal value. Model statuses as enums or immutable objects you read from the reference itself.

### Atomics vs locks

| Aspect | Atomic / CAS | Lock |
|---|---|---|
| Scope | One variable per operation | Any number of fields |
| Blocking | Never blocks, retries | Waiting threads park |
| Low contention | Very fast | Fast, slightly more overhead |
| Very high contention | Retries waste CPU; use `LongAdder` | Threads queue; throughput limited but fair-ish |
| Deadlock risk | None | Possible with multiple locks |

### The ABA problem

A CAS checks only the value, not its history. Thread 1 reads `A`; thread 2 changes it to `B` and back to `A`; thread 1's CAS succeeds even though the state changed underneath. With counters this is usually harmless. With pointer-based structures, such as a lock-free stack where a node is popped, reused and pushed back, it can corrupt the structure. Fixes: attach a version (`AtomicStampedReference`), or use immutable nodes that are never reused, which Java's garbage collector makes natural because a node cannot be recycled while any thread still references it.

## How it works in code

First, the pain. A promo code may be redeemed only once in total. The code uses an `AtomicInteger`, but composes two atomic calls into a check-then-act. A barrier forces both threads to pass the check before either increments, the interleaving a real scheduler produces only occasionally.

```java
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

class PromoCode {
    private final int limit;
    private final AtomicInteger redeemed = new AtomicInteger();
    PromoCode(int limit) { this.limit = limit; }

    boolean redeem(Runnable preemptionPoint) {
        if (redeemed.get() < limit) {         // atomic read...
            preemptionPoint.run();            // ...the scheduler switches threads here...
            redeemed.incrementAndGet();       // ...atomic write: but the PAIR is not atomic
            return true;
        }
        return false;
    }
    int redeemed() { return redeemed.get(); }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        PromoCode code = new PromoCode(1);
        CyclicBarrier bothChecked = new CyclicBarrier(2);
        Runnable pause = () -> {
            try { bothChecked.await(2, TimeUnit.SECONDS); } catch (Exception e) { throw new IllegalStateException(e); }
        };
        Thread a = new Thread(() -> code.redeem(pause));
        Thread b = new Thread(() -> code.redeem(pause));
        a.start(); b.start();
        a.join(); b.join();
        System.out.println("limit: 1, redeemed: " + code.redeemed());
    }
}
```

```output
limit: 1, redeemed: 2
```

The fix keeps every update in one atomic step. The program below uses `AtomicLong` for likes, `LongAdder` for very hot view counts, a hand-written CAS loop for "peak viewers" (a running maximum, chosen to show the loop explicitly), and `AtomicReference.compareAndSet` for the ride acceptance race with five concurrent drivers.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

class PostStats {
    private final AtomicLong likes = new AtomicLong();        // simple atomic counter
    private final LongAdder views = new LongAdder();          // striped counter for hot writes
    private final AtomicInteger peakConcurrentViewers = new AtomicInteger();

    void like() { likes.incrementAndGet(); }
    void view() { views.increment(); }

    // A hand-written CAS loop: read, compute, try to swap; retry if someone beat us.
    void reportViewers(int current) {
        while (true) {
            int seen = peakConcurrentViewers.get();
            if (current <= seen) return;                                  // nothing to do
            if (peakConcurrentViewers.compareAndSet(seen, current)) return; // we won
            // else: another thread changed it between get() and CAS; loop and retry
        }
    }
    long likes() { return likes.get(); }
    long views() { return views.sum(); }
    int peak() { return peakConcurrentViewers.get(); }
}

public class Main {
    static final String REQUESTED = "REQUESTED";

    public static void main(String[] args) throws InterruptedException {
        PostStats stats = new PostStats();
        List<Thread> threads = new ArrayList<>();
        for (int t = 0; t < 8; t++) {
            int threadNo = t;
            threads.add(new Thread(() -> {
                for (int i = 0; i < 25_000; i++) {
                    stats.like();
                    stats.view();
                    stats.view();
                    stats.reportViewers(threadNo * 25_000 + i);
                }
            }));
        }
        for (Thread th : threads) th.start();
        for (Thread th : threads) th.join();
        System.out.println("likes: " + stats.likes());
        System.out.println("views: " + stats.views());
        System.out.println("peak viewers: " + stats.peak());

        // Five drivers race to accept one ride; only the first CAS from REQUESTED can win.
        AtomicReference<String> rideStatus = new AtomicReference<>(REQUESTED);
        AtomicInteger winners = new AtomicInteger();
        CountDownLatch go = new CountDownLatch(1);
        List<Thread> drivers = new ArrayList<>();
        for (int d = 1; d <= 5; d++) {
            String accepted = "ACCEPTED_BY_DRIVER_" + d;
            Thread worker = new Thread(() -> {
                try { go.await(2, TimeUnit.SECONDS); } catch (InterruptedException e) { return; }
                if (rideStatus.compareAndSet(REQUESTED, accepted)) winners.incrementAndGet();
            });
            worker.start();
            drivers.add(worker);
        }
        go.countDown();
        for (Thread d : drivers) d.join();
        System.out.println("drivers who won the ride: " + winners.get());
        System.out.println("status is an acceptance: " + rideStatus.get().startsWith("ACCEPTED_BY_DRIVER_"));
    }
}
```

```output
likes: 200000
views: 400000
peak viewers: 199999
drivers who won the ride: 1
status is an acceptance: true
```

All values are exact on every run. The peak is 199,999 because the largest number reported is `7 * 25,000 + 24,999`; the CAS loop guarantees the maximum is never overwritten by a smaller value, whatever the interleaving. Which driver wins varies from run to run, so the program prints only the invariant: exactly one winner. `REQUESTED` is a single constant object, so identity comparison in `compareAndSet` is safe; an enum would be even better in real code.

> **Interview tip:** After writing a CAS loop, mention its one-line equivalent, `peakConcurrentViewers.accumulateAndGet(current, Math::max)`, and say why you can use it: `Math::max` is pure, so re-running it on retry is harmless. That shows you know both the mechanism and the API.

### Why LongAdder

`AtomicLong` makes every thread CAS the same memory location; under heavy contention many attempts fail and the cache line bounces between cores. `LongAdder` keeps a base value plus a set of cells, spreading contending threads across cells, and sums them on read. It is ideal for metrics where writes dominate and an exact instantaneous read is not required. For IDs that must be unique and sequential, or for anything needing compare-and-set, stick with `AtomicLong`.

## Diagram

```mermaid
flowchart TD
    A["seen = peakConcurrentViewers.get()"] --> B{"current <= seen?"}
    B -- yes --> R[return: nothing to update]
    B -- no --> C{"peakConcurrentViewers.compareAndSet(seen, current)"}
    C -- true --> W[return: we won]
    C -- false, another thread changed it --> A
```

This is `PostStats.reportViewers` exactly: read, decide, try to swap, and loop back to re-read when another thread's update made the CAS fail.

## When to use it and when not to

| Use atomics / CAS when | Use a lock when |
|---|---|
| State is a single variable: counter, flag, reference to an immutable snapshot | An invariant spans multiple variables (debit one account, credit another) |
| A state transition must happen once (`REQUESTED` to `ACCEPTED`) | The update involves I/O or long computation |
| Contention is low to moderate, or you can use `LongAdder` | Under extreme contention CAS retries burn CPU and a queueing lock is fairer |
| You must avoid deadlock entirely | The code must be easy for the whole team to read and review |

Trade-offs: CAS code avoids blocking and deadlock but is harder to get right once it grows beyond one variable; a retry loop under heavy contention can waste more CPU than a lock that parks waiters. Use atomics for small, hot, single-variable state and locks for everything else.

## Real-world usage

- `java.util.concurrent.ConcurrentHashMap` (see [Concurrent Collections](#concurrent-collections)) uses CAS to insert into empty bins and to update its size counters, which are striped in the same spirit as `LongAdder`.
- `ConcurrentLinkedQueue` is a CAS-based lock-free queue (the Michael-Scott algorithm, per its Javadoc).
- `ReentrantLock`, `Semaphore` and `CountDownLatch` are built on `AbstractQueuedSynchronizer`, whose `state` field is updated with CAS.
- Micrometer and other metrics libraries commonly back counters with `LongAdder` or `DoubleAdder` so increments stay cheap under heavy contention.
- JPA's `@Version` optimistic locking applies the same compare-then-write idea at the database level: an `UPDATE ... WHERE version = ?` that affects zero rows is a failed CAS.

## In an LLD interview

- **Cab booking**: `Ride.accept(driverId)` as `status.compareAndSet(REQUESTED, ACCEPTED)` gives exactly-one-winner without a lock; losers get "ride already taken".
- **BookMyShow or flash sale**: `SeatHold` or `InventoryCounter.tryReserve(qty)` as a CAS loop that never goes below zero; for multi-seat holds, CAS an immutable seat-set snapshot or use a lock.
- **URL shortener, logger, order system**: an `IdGenerator` with `AtomicLong.incrementAndGet()` for unique sequence numbers; metrics such as requests served use `LongAdder`.

**What to say:** "Ride status is a single field and the only race is who moves it from REQUESTED to ACCEPTED, so I'll hold it in an `AtomicReference` with an enum and use `compareAndSet`; exactly one driver wins, and there's no lock to deadlock on. For counters like views I'll use `LongAdder` because writes are hot and reads are rare. If the invariant ever spans two fields, like a wallet balance plus a hold amount, I'll put both in one immutable object behind the atomic reference or switch to a lock."

**Red flags interviewers notice:**

- `if (x.get() < limit) x.incrementAndGet();` presented as thread-safe.
- Side effects such as logging or sending messages inside `updateAndGet`.
- Two separate atomics for values that must change together.
- Claiming CAS is always faster than locking, with no mention of contention.

## Common mistakes

- **Combining two atomic calls** and assuming the pair is atomic: `if (count.get() < limit) count.incrementAndGet();` can overshoot. Fix: one CAS loop or `updateAndGet` that checks and increments together.
- **Side effects inside the function passed to `updateAndGet`**; it may execute more than once. Fix: compute purely, act after the update returns.
- **Separate atomics for values that must change together**, such as `min` and `max` of a range; readers can see a mix. Fix: one [immutable object](#immutable-objects-in-concurrency) behind an `AtomicReference`.
- **Treating `LongAdder.sum()` as an exact snapshot** while writers are active. Fix: use it for approximate metrics only.
- **Forgetting that `AtomicReference.compareAndSet` compares identity.** Equal but distinct objects will not match. Fix: enums, or the exact reference read earlier.
- **Ignoring ABA** in lock-free structures that reuse nodes. Fix: `AtomicStampedReference` or never reuse nodes.

## Interview questions

**Q: What is compare-and-set?**
An atomic instruction that writes a new value only if the current value equals an expected value, and reports whether it succeeded. Threads use it in a loop: read, compute, CAS, retry on failure. It provides atomic updates without blocking.

**Q: How does `AtomicInteger.incrementAndGet` work?**
Conceptually it reads the value, computes value plus one, and CASes, retrying if another thread changed it. On modern JVMs it is typically compiled to a single atomic fetch-and-add instruction, but the guarantee is the same.

**Q: What is the ABA problem and how do you fix it?**
A CAS succeeds because a value returned to its original state, even though it changed in between. It matters for structures that reuse memory or nodes. Fix it with a version stamp (`AtomicStampedReference`) or by never reusing nodes.

**Q: When is `LongAdder` better than `AtomicLong`?**
When many threads update a counter frequently and reads are rare, such as metrics. It spreads updates over multiple cells to reduce contention. It is not suitable when you need an exact value at a moment or compare-and-set semantics.

**Q: Can you implement a bank transfer with atomics alone?**
Not with two separate `AtomicLong` balances, because debiting one and crediting the other are two operations and readers can see money missing. You would need a lock, or one immutable snapshot of both balances swapped atomically via `AtomicReference`.

**Q: Are atomic operations always faster than locks?**
Under low or moderate contention, usually. Under heavy contention, repeated CAS failures waste CPU and cause cache-line ping-pong, and a lock that parks waiting threads can give better total throughput. Measure hot paths.

**Q: What is the difference between lock-free and wait-free?**
Lock-free means the system as a whole always makes progress: if one thread's CAS fails, it is because another succeeded. Wait-free is stronger: every individual thread completes in a bounded number of steps, with no possibility of retrying forever. Most CAS loops are lock-free but not wait-free.

**Q: Follow-up: two threads call `updateAndGet(x -> { audit.log(x); return x + 1; })`. Why might the audit log show more entries than increments?**
`updateAndGet` is a CAS loop, so when a thread's CAS fails it re-runs the function, logging again. The counter is correct, but the side effect ran on every attempt. Do the update purely, then log the returned value once.

**Q: Follow-up: your flash-sale counter uses `stock.getAndDecrement()` and checks for a negative result afterwards. What is wrong?**
The decrement happens before the check, so under contention stock goes below zero, and every thread that saw a negative must "give back" with another increment, briefly exposing wrong values to readers. Use a CAS loop that reads stock, refuses if it is below the quantity, and only then swaps in the reduced value.

## Practice

A flash sale has 100 units of a phone. Twenty shopper threads each try 50 times to reserve a quantity of 1, 2 or 3 units (thread `t` always asks for `t % 3 + 1`). Implement `InventoryCounter.tryReserve(qty)` as a lock-free CAS loop that never lets stock go negative, and track total units sold with a separate atomic. Print whether stock was ever oversold, whether sold plus remaining equals 100, and whether the remaining stock is too small for any further order.

**Hint:** Inside the loop, read `stock`, return `false` if it is less than `qty`, otherwise `compareAndSet(current, current - qty)` and retry on failure.

<details>
<summary>Show solution</summary>

The CAS only succeeds if nobody changed the stock since it was read, so a reservation can never be based on a stale count. Which shoppers win varies between runs, so the program prints invariants: no overselling, conservation of units, and leftover stock below the smallest failing request. With 2,000 attempts against 100 units, some request must have failed, and a request only fails when fewer than 3 units remain.

```java
import java.util.*;
import java.util.concurrent.atomic.*;

class InventoryCounter {
    private final AtomicInteger stock;
    private final AtomicInteger sold = new AtomicInteger();
    private final AtomicBoolean everNegative = new AtomicBoolean();

    InventoryCounter(int initial) { stock = new AtomicInteger(initial); }

    boolean tryReserve(int qty) {
        while (true) {
            int current = stock.get();
            if (current < qty) return false;                        // not enough: refuse, change nothing
            if (stock.compareAndSet(current, current - qty)) {      // nobody changed it since we read
                if (current - qty < 0) everNegative.set(true);
                sold.addAndGet(qty);
                return true;
            }
            // lost the race: re-read and decide again
        }
    }

    int remaining() { return stock.get(); }
    int sold() { return sold.get(); }
    boolean everNegative() { return everNegative.get(); }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        InventoryCounter phones = new InventoryCounter(100);
        AtomicInteger successfulOrders = new AtomicInteger();
        List<Thread> shoppers = new ArrayList<>();
        for (int t = 0; t < 20; t++) {
            int qty = t % 3 + 1;
            Thread worker = new Thread(() -> {
                for (int i = 0; i < 50; i++) if (phones.tryReserve(qty)) successfulOrders.incrementAndGet();
            });
            worker.start();
            shoppers.add(worker);
        }
        for (Thread s : shoppers) s.join(5_000);

        System.out.println("oversold (stock went negative): " + phones.everNegative());
        System.out.println("sold + remaining == 100: " + (phones.sold() + phones.remaining() == 100));
        System.out.println("remaining too small for any order (< 3): " + (phones.remaining() < 3));
        System.out.println("some orders succeeded: " + (successfulOrders.get() > 0));
    }
}
```

```output
oversold (stock went negative): false
sold + remaining == 100: true
remaining too small for any order (< 3): true
some orders succeeded: true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| CAS | Write new only if current equals expected |
| CAS loop | Read, compute, CAS, retry |
| Lock-free | No blocking, someone always progresses |
| One variable | Atomics protect a single value per operation |
| Identity | AtomicReference CAS compares with ==; use enums |
| LongAdder | Hot counters; sum is not a snapshot |
| ABA | Use a stamp or immutable nodes |
| updateAndGet | Function must be pure; may rerun |

## Quiz

```quiz
[
  {"q": "Two threads run `ref.compareAndSet(REQUESTED, ...)` with the same constant at once. How many can succeed?", "options": ["Both", "Neither", "It depends on thread priority", "Exactly one"], "answer": 3, "why": "After the first CAS changes the value, the second's expected value no longer matches."},
  {"q": "Why must the function passed to updateAndGet be side-effect free?", "options": ["It runs on a different thread", "It may be called multiple times if the CAS fails and retries", "It runs while holding a lock", "Java forbids side effects in lambdas"], "answer": 1, "why": "updateAndGet is a CAS loop, so the function can be re-executed after a failed attempt."},
  {"q": "Which fits a write-heavy request counter read once a minute?", "options": ["LongAdder", "AtomicStampedReference", "volatile long", "ReentrantReadWriteLock"], "answer": 0, "why": "LongAdder spreads contended increments across cells and sums them on read."},
  {"q": "A promo limit check is written as `if (used.get() < 1) used.incrementAndGet();`. With two concurrent threads, what is the maximum value `used` can reach?", "options": ["1", "2", "0", "It throws an exception"], "answer": 1, "why": "Both threads can pass the get() check before either increments, because two atomic calls are not one atomic step."},
  {"q": "`AtomicReference<Integer> ref = new AtomicReference<>(1000); ref.compareAndSet(1000, 2000)` returns false. Why?", "options": ["Integers cannot be stored in AtomicReference", "CAS on references is not supported", "The two boxed 1000 values are different objects and CAS compares identity", "The value was already 2000"], "answer": 2, "why": "Autoboxing 1000 creates distinct Integer objects outside the small-value cache, and compareAndSet uses == not equals."}
]
```
