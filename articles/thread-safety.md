---
title: Thread Safety
importance: High
minutes: 17
summary: What it means for a class to be thread-safe, the race conditions that break it, and the four main strategies to achieve it in Java.
---

> **In one line:** A class is thread-safe if it keeps its invariants and behaves correctly when used by many threads at once, in any interleaving, without callers adding any extra coordination.

> **Analogy:** A shared whiteboard in an office with the rule "always write the current stock count". If two people glance at it, both see 5, both sell one item, and both write 4, a sale has vanished. A thread-safe whiteboard comes with a marker that only one person can hold at a time, and you must hold it for the whole glance-compute-write. Where the analogy breaks: people at least see each other's writing instantly, while threads may keep reading a stale cached copy unless the language guarantees visibility.

A bank's mobile app lets a customer pay a bill while a salary credit arrives at the same instant. Both operations read the balance, compute a new number, and write it back. If the two threads interleave badly, one update silently overwrites the other and the bank loses, or invents, money. Nothing crashes and no exception appears; the numbers are just wrong, and only sometimes. That is the hallmark of a thread-safety bug, and it is why interviewers ask you to state which of your LLD classes are shared between threads and how you protect them.

## The idea

### Invariants are what you protect

A class has **invariants**: rules that must always hold, like "balance is never negative" or "booked seats never exceed capacity". Single-threaded code keeps them by running each method start to finish. With threads, methods interleave, so a half-finished update can become visible to another thread or be overwritten. Thread safety is therefore not about individual fields; it is about keeping every invariant true at every point another thread could look.

### The two classic race patterns

A **race condition** is when correctness depends on the timing of threads. Almost every race you will meet in LLD is one of two shapes:

| Pattern | What goes wrong | Example |
|---|---|---|
| **Read-modify-write** | Two threads read the same old value, both write their result, one update is lost | `balance += amount;` or `count++` |
| **Check-then-act** | The condition checked is no longer true when the action runs | `if (seatsLeft > 0) seatsLeft--;` letting two bookings through |

A **data race** is narrower, defined by the Java Memory Model: two threads access the same variable, at least one writes, and the accesses are not ordered by a *happens-before* relationship. Code with a data race can see surprising values. Code can be free of data races and still have a race condition, for example two separately synchronized calls composed into a check-then-act.

### Atomicity, visibility, ordering

A correct design must provide three things:

- **Atomicity**: a compound action happens as one indivisible step from the point of view of other threads.
- **Visibility**: a write by one thread is seen by others. Without it, a thread may keep reading a stale value from a register or cache. See [Memory Visibility](#memory-visibility).
- **Ordering**: the compiler and CPU may reorder instructions; synchronization constrains that reordering so other threads do not observe steps out of order.

`synchronized`, `java.util.concurrent.locks.Lock` and the atomic classes give all three for the actions they guard. `volatile` gives visibility and ordering for a single variable, but no atomicity for compound actions.

> **Key insight:** "Thread-safe" is a claim about a class's *contract*, not a keyword you add. `HashMap` is not thread-safe and `ConcurrentHashMap` is; `StringBuilder` is not and `StringBuffer` is; `SimpleDateFormat` is not and `DateTimeFormatter` is (because it is immutable). Saying which of your classes are shared, and what guards them, is half the answer in an interview.

### Four strategies, in order of preference

1. **Don't share** (thread confinement). Keep state local to a method or owned by a single thread. Local variables, an object created per request, and `ThreadLocal` are naturally safe.
2. **Don't mutate**. Make shared objects immutable, so there is nothing to race on. See [Immutable Objects in Concurrency](#immutable-objects-in-concurrency).
3. **Delegate**. Hand state to a class that is already thread-safe, such as `AtomicLong`, `LongAdder` or `ConcurrentHashMap`. See [Concurrent Collections](#concurrent-collections).
4. **Synchronize**. Guard every access to the mutable state, reads included, with the same lock. See [Synchronization](#synchronization).

The earlier strategies remove the hazard; the later ones manage it. Delegation has a sharp limit: it works only while each operation touches a single thread-safe variable. The moment an invariant spans two variables ("from" and "to" accounts, or balance and a rejected counter), you need a lock or an immutable snapshot swapped atomically.

### Degrees of thread safety

Josh Bloch's classification is a handy vocabulary for documentation and interviews:

- **Immutable**: no synchronization needed at all (`String`, `LocalDate`, records with immutable components).
- **Unconditionally thread-safe**: mutable, but internally synchronized so any use is safe (`ConcurrentHashMap`, `AtomicInteger`).
- **Conditionally thread-safe**: some sequences need external locking. Iterating a `Collections.synchronizedList` requires holding the list's lock, as its Javadoc says.
- **Not thread-safe**: callers must confine or lock (`ArrayList`, `HashMap`).

> **Watch out:** A class whose every method is `synchronized` is only conditionally safe for callers who chain calls. `if (!list.contains(x)) list.add(x)` on a synchronized list still races between the two calls. Expose the compound operation as one method instead.

### Publication and escape

An object is **published** when a reference to it becomes reachable by another thread. Unsafe publication, such as assigning to a plain non-final field that another thread reads, can let that thread see a partially constructed object. Safe ways to publish: a `final` field set in a constructor, a `volatile` field, a static initializer, or handing the object through a thread-safe collection or queue. A related bug is letting `this` **escape** during construction, for example by registering a listener or starting a thread inside the constructor.

## How it works in code

First, the pain. The account below does a check-then-act with no lock. A real scheduler only *sometimes* preempts a thread between the check and the subtraction, which makes the bug hard to reproduce, so this demo injects a `preemptionPoint` that uses a `CyclicBarrier` to force exactly that interleaving every time.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

class UnsafeAccount {
    private long balance;
    UnsafeAccount(long opening) { balance = opening; }

    boolean withdraw(long amount, Runnable preemptionPoint) {
        if (balance < amount) return false;   // check
        preemptionPoint.run();                // the scheduler switches threads here
        balance -= amount;                    // act on a stale decision
        return true;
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
        UnsafeAccount account = new UnsafeAccount(100_000);
        CyclicBarrier bothChecked = new CyclicBarrier(2);
        Runnable pause = () -> {
            try { bothChecked.await(2, TimeUnit.SECONDS); }
            catch (Exception e) { throw new IllegalStateException(e); }
        };
        AtomicInteger approved = new AtomicInteger();
        List<Thread> atms = new ArrayList<>();
        for (int i = 0; i < 2; i++) {
            atms.add(startThread(() -> {
                if (account.withdraw(100_000, pause)) approved.incrementAndGet();
            }));
        }
        for (Thread t : atms) t.join();
        System.out.println("account held: 100000");
        System.out.println("withdrawals approved: " + approved.get());
        System.out.println("cash handed out: " + approved.get() * 100_000L);
    }
}
```

```output
account held: 100000
withdrawals approved: 2
cash handed out: 200000
```

Both ATMs passed the check before either subtracted, so the bank paid out twice what the account held. Note that even the final `balance` here is unreliable: the two unsynchronized `balance -= amount` statements are themselves a read-modify-write data race.

The fix guards all the fields that make up the invariant with the account's own monitor. `synchronized` methods lock `this`, so the check and the act are now one atomic step, and lock release followed by acquire also guarantees the next thread sees the updated balance.

```java
import java.util.*;

// Thread-safe: every read-modify-write of balance happens under the same lock,
// and the invariant (balance >= 0) is checked and updated atomically.
class BankAccount {
    private long balance;          // guarded by "this"
    private long rejected;         // guarded by "this"

    synchronized void deposit(long amount) { balance += amount; }

    synchronized boolean withdraw(long amount) {
        if (balance < amount) { rejected++; return false; }
        balance -= amount;
        return true;
    }

    synchronized long balance() { return balance; }
    synchronized long rejected() { return rejected; }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        BankAccount account = new BankAccount();
        List<Thread> threads = new ArrayList<>();

        // 4 depositors, each deposits 1 rupee 50,000 times
        for (int t = 0; t < 4; t++) {
            threads.add(new Thread(() -> {
                for (int i = 0; i < 50_000; i++) account.deposit(1);
            }));
        }
        for (Thread th : threads) th.start();
        for (Thread th : threads) th.join();
        System.out.println("balance after deposits: " + account.balance());

        // 3 withdrawers race to take 100,000 each from a 200,000 balance.
        // Exactly two can succeed; the third must be rejected.
        threads.clear();
        int[] successes = new int[1];
        Object counterLock = new Object();
        for (int t = 0; t < 3; t++) {
            threads.add(new Thread(() -> {
                if (account.withdraw(100_000)) {
                    synchronized (counterLock) { successes[0]++; }
                }
            }));
        }
        for (Thread th : threads) th.start();
        for (Thread th : threads) th.join();

        System.out.println("successful withdrawals: " + successes[0]);
        System.out.println("rejected withdrawals: " + account.rejected());
        System.out.println("final balance: " + account.balance());
        System.out.println("balance never negative: " + (account.balance() >= 0));
    }
}
```

```output
balance after deposits: 200000
successful withdrawals: 2
rejected withdrawals: 1
final balance: 0
balance never negative: true
```

The output is the same on every run. Exactly two withdrawals succeed because the check and the subtraction happen under one lock, so the third thread always sees the updated balance.

> **Interview tip:** Point out that `balance()` is synchronized too. A read without the lock has no visibility guarantee, and the JLS (section 17.7) even allows a non-volatile `long` write to be seen half-done. Interviewers like candidates who notice that readers need the lock, not just writers.

The success counter uses its *own* lock because it is unrelated state; putting unrelated state under one lock is legal but adds contention. For a pure counter, delegation is simpler:

```java
class LikeCounter {
    private final LongAdder likes = new LongAdder();
    void like() { likes.increment(); }        // atomic, scales under contention
    long count() { return likes.sum(); }
}
```

## Diagram

```mermaid
sequenceDiagram
    participant W1 as Withdrawer 1
    participant W2 as Withdrawer 2
    participant W3 as Withdrawer 3
    participant Acc as BankAccount (lock on this)
    W1->>Acc: withdraw(100000)
    Note over Acc: balance 200000 to 100000
    Acc-->>W1: true
    W2->>Acc: withdraw(100000) waits for lock, then runs
    Note over Acc: balance 100000 to 0
    Acc-->>W2: true
    W3->>Acc: withdraw(100000)
    Note over Acc: balance < amount, rejected++
    Acc-->>W3: false
```

Because `BankAccount.withdraw` holds the monitor for the whole check and update, the three calls are serialised and the third always sees the reduced balance. Which thread is "third" can vary; the totals cannot.

## When to use it and when not to

| Make a class thread-safe when | Skip it when |
|---|---|
| A single instance is shared by request threads (services, caches, registries, a `ParkingLot`) | Objects are created and used inside one request or one method |
| It is a singleton or held in a static field | The class is a DTO passed between layers and never shared |
| It is a library type whose callers you do not control | A higher-level lock already guards every access (document this) |

Trade-offs:

- Locking costs throughput under contention, and one coarse lock serialises every caller. A `ParkingLot` with one lock means gate 3 waits for gate 1 even when they touch different floors.
- Fine-grained locks (one per floor) raise throughput but add deadlock risk when an operation needs two of them.
- Over-synchronizing "just in case" makes code slower and hides which state is truly shared.
- Immutability and confinement cost allocation or design effort, but remove whole classes of bugs. Prefer confine, then immutable, then delegate, then lock.

## Real-world usage

- `java.util.concurrent.ConcurrentHashMap` offers atomic compound operations (`putIfAbsent`, `computeIfAbsent`, `merge`) precisely so callers do not write check-then-act themselves.
- `java.util.concurrent.atomic.LongAdder` is designed for high-contention counters such as metrics, spreading updates across cells and summing on read.
- `java.util.logging.Logger` documents that all its methods are multi-thread safe, which is why one shared `static final Logger` per class is the norm.
- `java.time.format.DateTimeFormatter` is immutable and documented as thread-safe, the modern replacement for sharing a `SimpleDateFormat`, which is not.
- `Collections.synchronizedMap` documents that iteration needs a manual `synchronized (map)` block: an example of conditional thread safety in the JDK.
- The OpenJDK `jcstress` harness is used to test concurrency behaviour of the JDK itself by exploring many interleavings.

## In an LLD interview

- **Parking lot**: one `ParkingLot` instance is shared by all entry gates. `park(vehicle)` does "find a free spot, then occupy it", a check-then-act that must be atomic per spot or per floor.
- **BookMyShow / movie tickets**: `ShowSeatInventory.book(seats, user)` must reserve all requested seats or none. Two users selecting the same seat is the canonical race interviewers ask about.
- **Splitwise or a wallet**: `Wallet.transfer(from, to, amount)` touches two balances; the invariant "total money is conserved" spans both, so atomics on each balance are not enough.

**What to say:** "The `ParkingLot` is a singleton shared by every gate thread, so I treat it as shared mutable state. The invariant is that no spot has two vehicles, and `park()` is a check-then-act, so I make find-and-occupy one atomic operation, either with a lock per floor or by claiming a spot with a compare-and-set. Read-only things like the rate card are immutable, and per-request objects like the ticket being built are confined to one thread, so they need no locking."

**Red flags interviewers notice:**

- Saying "I'll make it thread-safe" without naming the invariant or the lock.
- Putting `synchronized` on writers but not on readers.
- Believing `ConcurrentHashMap` makes every multi-step operation safe.
- Marking a counter `volatile` and calling it done.

## Common mistakes

- **Synchronizing the writer but not the reader.** A reader without the lock may see a stale or half-updated value. Fix: every access to guarded state takes the same lock.
- **Assuming `volatile` makes `count++` safe.** Volatile gives visibility, not atomicity of read-modify-write. Fix: `AtomicInteger`, `LongAdder` or a lock.
- **Composing two thread-safe calls.** `if (!map.containsKey(k)) map.put(k, v)` on a `ConcurrentHashMap` still races. Fix: `putIfAbsent` or `computeIfAbsent`.
- **Different locks for the same invariant.** If `deposit` locks `this` and `withdraw` locks another object, there is no mutual exclusion. Fix: one documented lock per invariant ("guarded by this").
- **Letting `this` escape during construction**, by registering a listener or starting a thread in the constructor. Fix: use a static factory that constructs fully, then registers.
- **Returning internal mutable state** from a synchronized getter. Callers then modify it without the lock. Fix: return an unmodifiable copy or an immutable snapshot.

## Interview questions

**Q: What does "thread-safe" actually mean?**
That the class maintains its invariants and gives correct results when called from multiple threads in any interleaving, with no extra synchronization by the caller. It is part of the class's contract, so it should be documented.

**Q: Why is `count++` not thread-safe?**
It compiles to read, add and write. Two threads can read the same value, both add one, and both write the same result, losing an increment. Use `AtomicInteger`, `LongAdder` or a lock.

**Q: What is the difference between a race condition and a data race?**
A data race is a memory-model term: conflicting accesses to one variable not ordered by happens-before. A race condition is any timing-dependent bug. You can remove all data races by synchronizing every method and still have a race condition if a caller composes two calls into a check-then-act.

**Q: Is a class with only `synchronized` methods always thread-safe?**
Each method is atomic, but a caller doing two calls in sequence can still race between them. And if any method leaks a mutable internal object, others can modify it outside the lock. Compound operations must be exposed as single methods.

**Q: What are the strategies to make a class thread-safe, and which do you prefer?**
Confinement, immutability, delegation to thread-safe types, and explicit locking. Prefer the earlier ones because they remove the hazard instead of managing it; use locks when an invariant spans several mutable fields.

**Q: Is a stateless class thread-safe?**
Yes. A class with no fields, or only final references to thread-safe collaborators, has nothing shared to corrupt; each call uses its own stack. That is why stateless service objects can safely be shared as singletons by every request thread.

**Q: How would you test for thread safety?**
Run many threads against the object, join them, and assert invariants such as totals and no negative balances, repeated many times. Force tricky interleavings with latches or barriers, and use jcstress for low-level cases. Tests can reveal bugs but cannot prove their absence, so reasoning about locks matters more.

**Q: Follow-up: each account in your wallet uses an `AtomicLong` balance. Is `transfer(from, to, amount)` safe?**
No. Each balance update is atomic, but the pair is not: another thread can observe money that has left `from` but not reached `to`, and the overdraft check on `from` is a separate step. Use a lock covering both accounts, acquired in a fixed order to avoid deadlock, or a single atomic reference to an immutable ledger snapshot.

**Q: Follow-up: a teammate says "we only have one CPU in the container, so we don't need locks." What do you reply?**
Preemption can switch threads between any two instructions on one core, so read-modify-write and check-then-act races still happen. The JIT may also reorder or cache values in registers regardless of core count. Locks are about correctness under interleaving, not about core count.

## Practice

Design `ShowSeatInventory` for a movie booking system. `bookAll(List<String> seats, String user)` must reserve every requested seat or none of them: a group of friends never wants half a booking. Run 20 concurrent users: each of five seat pairs (A0-A1, A2-A3 and so on) is requested by four different users. Print how many bookings succeeded and failed, how many seats are booked, and whether every pair ended up with a single owner.

**Hint:** All-or-nothing over several seats is a multi-key check-then-act, so a `ConcurrentHashMap` alone is not enough; guard the whole check-and-reserve with one lock.

<details>
<summary>Show solution</summary>

The lock covers both the "are all seats free?" check and the reservation, so no other user can slip in between. A start latch releases all 20 threads together to maximise contention, and the program prints only totals and invariants, which do not depend on which user won each pair.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

class ShowSeatInventory {
    private final Map<String, String> owners = new HashMap<>();   // guarded by "this"

    synchronized boolean bookAll(List<String> seats, String user) {
        for (String seat : seats) if (owners.containsKey(seat)) return false;   // check all
        for (String seat : seats) owners.put(seat, user);                       // then act
        return true;
    }

    synchronized Map<String, String> snapshot() { return Collections.unmodifiableMap(new HashMap<>(owners)); }
}

public class Main {
    // Java 8 helper: create and start a platform thread.
    static Thread startThread(Runnable task) {
        Thread t = new Thread(task);
        t.start();
        return t;
    }

    public static void main(String[] args) throws Exception {
        ShowSeatInventory inventory = new ShowSeatInventory();
        CountDownLatch startGun = new CountDownLatch(1);
        AtomicInteger ok = new AtomicInteger(), failed = new AtomicInteger();
        List<Thread> users = new ArrayList<>();
        for (int i = 0; i < 20; i++) {
            int pair = i % 5;
            List<String> wanted = Arrays.asList("A" + (2 * pair), "A" + (2 * pair + 1));
            String user = "user-" + i;
            users.add(startThread(() -> {
                try { startGun.await(2, TimeUnit.SECONDS); }
                catch (InterruptedException e) { return; }
                if (inventory.bookAll(wanted, user)) ok.incrementAndGet(); else failed.incrementAndGet();
            }));
        }
        startGun.countDown();
        for (Thread u : users) u.join(5_000);

        Map<String, String> seats = inventory.snapshot();
        boolean pairsIntact = true;
        for (int p = 0; p < 5; p++) {
            pairsIntact &= Objects.equals(seats.get("A" + (2 * p)), seats.get("A" + (2 * p + 1)));
        }
        System.out.println("successful bookings: " + ok.get());
        System.out.println("failed bookings: " + failed.get());
        System.out.println("seats booked: " + seats.size());
        System.out.println("every pair has one owner: " + pairsIntact);
    }
}
```

```output
successful bookings: 5
failed bookings: 15
seats booked: 10
every pair has one owner: true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Invariants hold under any interleaving, no caller coordination |
| Race patterns | Read-modify-write and check-then-act |
| Data race | Conflicting accesses with no happens-before ordering |
| Three properties | Atomicity, visibility, ordering |
| Preferred order | Confine, make immutable, delegate, then lock |
| Volatile | Visibility only, not atomic increments |
| One invariant | One lock guarding all its fields, readers included |
| Stateless | Always thread-safe |

## Quiz

```quiz
[
  {"q": "Two threads run `if (seatsLeft > 0) seatsLeft--;` on a shared field. What kind of race is this?", "options": ["Check-then-act", "Deadlock", "Livelock", "Starvation"], "answer": 0, "why": "The condition can become false between the check and the decrement."},
  {"q": "Which statement about `volatile int hits; hits++;` is true?", "options": ["It is atomic and visible", "It is neither atomic nor visible", "It is visible but not atomic", "It is atomic but not visible"], "answer": 2, "why": "Volatile guarantees other threads see the latest write, but the increment is still separate read, add and write steps."},
  {"q": "Which approach removes the need for locking entirely?", "options": ["Using synchronized getters", "Marking fields volatile", "Using a bigger thread pool", "Making the shared object immutable"], "answer": 3, "why": "If no thread can modify the object after construction, there is nothing to race on."},
  {"q": "A cache uses ConcurrentHashMap and does `if (!map.containsKey(k)) map.put(k, load(k));`. What is the problem?", "options": ["ConcurrentHashMap cannot store null keys, so it throws", "Two threads can both see the key missing and both load and put", "containsKey takes a global lock and deadlocks", "Nothing; each call is thread-safe so the sequence is too"], "answer": 1, "why": "Each call is atomic, but the pair is a check-then-act; computeIfAbsent makes it one atomic step."},
  {"q": "Which class is safe to share across threads without any external locking?", "options": ["DateTimeFormatter", "SimpleDateFormat", "StringBuilder", "ArrayList"], "answer": 0, "why": "DateTimeFormatter is immutable and documented as thread-safe; the others are not."}
]
```
