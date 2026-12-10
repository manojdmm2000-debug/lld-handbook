---
title: Design an Online Auction System
importance: Medium
minutes: 27
summary: Build an auction where every bid is checked and recorded atomically, the clock is injected, late bids extend the close, outbid users are notified outside the lock, and the winner is decided exactly once.
---

> **In one line:** An online auction is one tiny contention point (the current highest bid) surrounded by time rules, so the interview is about making "check the increment, then become the leader" a single atomic step and making "the auction is over" depend on an injected clock rather than on whoever happens to call `System.currentTimeMillis()`.

> **Analogy:** It is a room with an auctioneer and a paddle for every bidder. The auctioneer accepts one raised paddle at a time, announces the new price so the previous leader knows they have been beaten, and will not bring the hammer down while hands are still going up. The analogy breaks at "one at a time": in a real room the auctioneer's eyes serialise the bids for free, while on a server two bids can arrive in the same millisecond on two threads, and without a lock both can believe they beat the same price.

"Design an online auction like eBay. Sellers list items with a starting price and an end time. Buyers place bids; each bid must beat the current one. When the auction ends, the highest bidder wins if the reserve was met." The shape of this problem is a **guarded register**: one value (the leading bid) that many threads try to replace, where every replacement must satisfy a rule that depends on the previous value. Around that register sit three time-based rules (not open yet, open, closed), an anti-sniping extension and a notification side effect. Interviewers watch for three things: an atomic read-check-write, testable time, and notifications kept outside the lock.

## Requirements

### Clarifying questions

| Question | Assumption I will state |
|---|---|
| What kind of auction? | English (ascending, open) auction; Dutch and sealed-bid are follow-ups |
| How much must a new bid beat the current one by? | A minimum increment: 5% of the current bid, at least 100.00; pluggable |
| Is there a reserve price? | Yes, hidden from bidders; below it the item goes unsold |
| What happens to bids in the final seconds? | Soft close: a bid in the last 2 minutes pushes the end to 2 minutes after that bid |
| Can the seller bid on their own item? | No; shill bidding is rejected |
| Can bids be retracted? | No in the core design; retraction is a follow-up with rules |
| Who must be told what? | The previous leader on being outbid; everyone watching when the auction closes |
| Payment and shipping? | Out of scope; closing produces a winner, the order flow takes over |
| Concurrency? | Many bidders may hit the same popular auction at the same instant |
| Currency? | One currency; amounts in paise as `long` |

> **Interview tip:** Ask about the closing rule before anything else. "Hard close at a fixed time" and "soft close that extends on late bids" lead to different code paths, and naming anti-sniping unprompted shows you have thought about how real auctions are gamed.

### Functional

- A seller lists an item with a start price, a reserve price, a start time and an end time.
- An auction is `SCHEDULED` before its start, `OPEN` until its end, and then `SOLD` or `UNSOLD`.
- A bid is accepted only when the auction is open, the bidder is not the seller and the amount meets the minimum (the start price for the first bid, the increment rule after that).
- A late bid extends the end time according to the extension policy.
- When the end time passes, the auction closes exactly once and records the result.
- The previous leader is notified when outbid; watchers are notified on close.

### Non-functional

- **Atomicity.** No two bids can both be accepted against the same previous leader.
- **Determinism and testability.** Time comes from an injected `Clock`; tests move it by hand.
- **Fairness.** Bids are ordered by when they acquired the auction's lock; ties at equal amounts go to the earlier bid because the later one fails the increment.
- **Isolation.** A slow or failing notification never blocks or undoes a bid.
- **Scalability.** Contention is per auction; bids on different auctions never wait for each other.

### Out of scope

Payments, escrow, shipping, fraud scoring, search and browsing, user accounts and authentication, and persistence. Proxy bidding is the Practice exercise.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Clock`, `ManualClock` | Source of "now"; the manual one is moved by tests | `now()`, `set(t)` |
| `User` | A bidder or a seller | `toString()` |
| `Item` | What is being sold and who sells it | fields `title`, `seller` |
| `Bid` | Immutable: bidder, amount, time | fields only |
| `AuctionStatus` | `SCHEDULED`, `OPEN`, `SOLD`, `UNSOLD` | enum |
| `IncrementPolicy`, `PercentIncrement` | Minimum amount for the next bid | `minimumNext(current)` |
| `ExtensionPolicy`, `SoftClose` | Whether and how far a late bid moves the end | `newEndTime(bidTime, endTime)` |
| `AuctionListener`, `ConsoleNotifier` | React to outbid and close events | `onOutbid`, `onClosed` |
| `Auction` | Owns the bid history, the status and the end time; validates and records bids under one lock | `placeBid`, `tick`, `highest`, `status` |
| `AuctionHouse` | Facade: creates auctions with policies and listeners, drives closing | `list`, `tickAll` |

**Relationships.** `Auction` *composes* its bid history: the list of `Bid` objects has no meaning outside the auction and is never handed out without copying. `Auction` is *associated* with one `Item`, which in turn references its seller. `Auction` *aggregates* its listeners (they live independently and may watch many auctions) and its two policy objects, which are injected and could be shared between auctions. `AuctionHouse` *composes* the auctions it creates and *depends* on `Clock` only to pass it along.

## Class diagram

```mermaid
classDiagram
    class AuctionHouse {
        -Map~String,Auction~ auctions
        -Clock clock
        +list(Item item, long start, long reserve, long startTime, long endTime) Auction
        +tickAll() void
    }
    class Auction {
        -Item item
        -long startPrice
        -long reservePrice
        -long endTime
        -List~Bid~ history
        -AuctionStatus status
        +placeBid(User bidder, long amount) Bid
        +tick() void
        +highest() Bid
        +status() AuctionStatus
    }
    class Bid {
        +User bidder
        +long amount
        +long at
    }
    class Item {
        +String title
        +User seller
    }
    class User {
        +String name
    }
    class AuctionStatus {
        <<enumeration>>
        SCHEDULED
        OPEN
        SOLD
        UNSOLD
    }
    class IncrementPolicy {
        <<interface>>
        +minimumNext(long current) long
    }
    class PercentIncrement
    class ExtensionPolicy {
        <<interface>>
        +newEndTime(long bidTime, long endTime) long
    }
    class SoftClose {
        -long window
    }
    class AuctionListener {
        <<interface>>
        +onOutbid(Auction a, User loser, Bid newHighest) void
        +onClosed(Auction a) void
    }
    class ConsoleNotifier
    class Clock {
        <<interface>>
        +now() long
    }
    class ManualClock
    AuctionHouse *-- Auction
    AuctionHouse ..> Clock
    Auction *-- Bid
    Auction --> Item
    Auction --> AuctionStatus
    Auction o-- IncrementPolicy
    Auction o-- ExtensionPolicy
    Auction o-- AuctionListener
    Auction --> Clock
    Item --> User
    Bid --> User
    IncrementPolicy <|.. PercentIncrement
    ExtensionPolicy <|.. SoftClose
    AuctionListener <|.. ConsoleNotifier
    Clock <|.. ManualClock
```

## Patterns and why

**State, kept as an enum inside one owner (`AuctionStatus` in `Auction`).** The lifecycle has four states and only two transitions driven by time, so a full State-pattern class hierarchy would be ceremony. What matters is that every transition happens in one private method, `refreshStatus`, which both `placeBid` and `tick` call under the lock before doing anything else. That gives the guarantee interviewers look for: there is no path where a bid lands on an auction that has already been decided. A richer lifecycle (paused, cancelled, relisted) would justify [State](#state) classes.

**Strategy for the rules that vary (`IncrementPolicy`, `ExtensionPolicy`).** Increment tables differ by marketplace (fixed steps, percentage, price bands) and anti-sniping differs by category (hard close for some, soft close for others). Each is a one-method interface injected into `Auction`, so adding a "price band" increment or a "maximum three extensions" rule is a new class and `Auction` stays closed for modification. See [Strategy](#strategy) and the [Open-Closed Principle](#open-closed-principle-ocp).

**Observer for outbid and close events (`AuctionListener`).** The auction should not know whether a user gets an email, a push message or nothing at all. Listeners are registered on the auction and called with the event data. Crucially, they are called *after* the lock is released: the auction captures the previous leader inside the critical section and notifies outside it. A listener that blocks on a slow mail server cannot hold up every other bidder. See [Observer](#observer).

**Dependency injection of time (`Clock`).** Every time rule reads `clock.now()`. Tests and the demo use `ManualClock` and move it explicitly, which makes the anti-sniping extension reproducible to the second. See [Dependency Injection](#dependency-injection-di).

**Pattern deliberately not used: a global auction scheduler thread per auction.** Starting a timer thread for each listing so it can "close itself" wastes threads, races with bids arriving at the deadline, and is hard to test. Instead, status is derived lazily from the clock whenever the auction is touched, and `AuctionHouse.tickAll` gives a single periodic driver for close notifications.

> **Key insight:** The auction never trusts a stored status alone. Every entry point first asks "given the clock, what should my status be now?" under the same lock that guards the bid history. That single rule closes the race between a bid arriving at 10:29:59.999 and the closing job running at 10:30:00.000.

## Key flow

```mermaid
sequenceDiagram
    participant U as Bidder
    participant A as Auction
    participant I as IncrementPolicy
    participant X as ExtensionPolicy
    participant N as AuctionListener
    U->>A: placeBid(Chen, 7500.00)
    A->>A: lock, now = clock.now()
    A->>A: refreshStatus(now) is OPEN
    A->>I: minimumNext(7000.00)
    I-->>A: 7350.00
    A->>A: append Bid, remember previous leader Asha
    A->>X: newEndTime(10:29:30, 10:30:00)
    X-->>A: 10:31:30
    A->>A: endTime = 10:31:30, unlock
    A->>N: onOutbid(Asha, new bid)
    A-->>U: Bid accepted
```

The bidder calls `placeBid`. Inside the lock the auction reads the clock once, refreshes its status, checks the seller rule, asks the increment policy for the minimum, appends the bid and asks the extension policy whether the end should move. It remembers who led before this bid. Only after the lock is released does it call the listeners, so a slow notification never delays the next bidder. A separate `tick` call, driven by the house, moves the auction to `SOLD` or `UNSOLD` once the clock passes the (possibly extended) end time and fires `onClosed` exactly once.

## Code

The scenario lists a camera (start 5000.00, reserve 8000.00, ends 10:30) and a lamp (reserve 3000.00, ends 10:20). It shows a bid before opening, a bid below the increment, a shill bid from the seller, two anti-sniping extensions, an auction that ends below reserve and a bid after close.

```java
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

// ---- Time and money ----
interface Clock { long now(); }                       // seconds since midnight, injected for determinism

final class ManualClock implements Clock {
    private long now;
    ManualClock(long start) { this.now = start; }
    public synchronized long now() { return now; }
    synchronized void set(long t) { now = t; }
}

final class Fmt {
    private Fmt() {}
    static String money(long paise) { return paise / 100 + "." + String.format("%02d", paise % 100); }
    static String time(long s) { return String.format("%02d:%02d:%02d", s / 3600, s / 60 % 60, s % 60); }
    static long hms(int h, int m, int s) { return h * 3600L + m * 60L + s; }
}

// ---- Model ----
final class User {
    final String name;
    User(String name) { this.name = name; }
    @Override public String toString() { return name; }
}

final class Item {
    final String title;
    final User seller;
    Item(String title, User seller) { this.title = title; this.seller = seller; }
}

final class Bid {
    final User bidder;
    final long amount;
    final long at;
    Bid(User bidder, long amount, long at) { this.bidder = bidder; this.amount = amount; this.at = at; }
    @Override public String toString() { return bidder + " " + Fmt.money(amount) + " at " + Fmt.time(at); }
}

enum AuctionStatus { SCHEDULED, OPEN, SOLD, UNSOLD }

// ---- Strategies ----
interface IncrementPolicy { long minimumNext(long currentHighest); }

/** Next bid must beat the current one by max(5%, 100.00). */
final class PercentIncrement implements IncrementPolicy {
    public long minimumNext(long current) { return current + Math.max(current * 5 / 100, 10000); }
}

interface ExtensionPolicy { long newEndTime(long bidTime, long endTime); }

/** Anti-sniping: a bid in the last `window` seconds pushes the end to bidTime + window. */
final class SoftClose implements ExtensionPolicy {
    private final long window;
    SoftClose(long window) { this.window = window; }
    public long newEndTime(long bidTime, long endTime) {
        return endTime - bidTime < window ? bidTime + window : endTime;
    }
}

// ---- Observer ----
interface AuctionListener {
    void onOutbid(Auction a, User loser, Bid newHighest);
    void onClosed(Auction a);
}

final class ConsoleNotifier implements AuctionListener {
    public void onOutbid(Auction a, User loser, Bid b) {
        System.out.println("  notify " + loser + ": outbid on " + a.item().title + " by " + Fmt.money(b.amount));
    }
    public void onClosed(Auction a) {
        System.out.println("  notify all: " + a.item().title + " closed " + a.status()
            + (a.status() == AuctionStatus.SOLD ? " to " + a.highest() : ""));
    }
}

// ---- Auction: owns the bid invariant, one lock per auction ----
final class Auction {
    private final String id;
    private final Item item;
    private final long startPrice, reservePrice, startTime;
    private long endTime;
    private final Clock clock;
    private final IncrementPolicy increments;
    private final ExtensionPolicy extension;
    private final List<AuctionListener> listeners = new CopyOnWriteArrayList<>();
    private final List<Bid> history = new ArrayList<>();
    private AuctionStatus status = AuctionStatus.SCHEDULED;
    private boolean closeAnnounced;

    Auction(String id, Item item, long startPrice, long reservePrice, long startTime, long endTime,
            Clock clock, IncrementPolicy increments, ExtensionPolicy extension) {
        if (startPrice <= 0 || reservePrice < startPrice || endTime <= startTime) throw new IllegalArgumentException("bad auction terms");
        this.id = id; this.item = item; this.startPrice = startPrice; this.reservePrice = reservePrice;
        this.startTime = startTime; this.endTime = endTime; this.clock = clock;
        this.increments = increments; this.extension = extension;
    }

    void addListener(AuctionListener l) { listeners.add(l); }
    Item item() { return item; }
    String id() { return id; }

    Bid placeBid(User bidder, long amount) {
        Bid previous;
        Bid bid;
        synchronized (this) {
            long now = clock.now();
            refreshStatus(now);
            if (status != AuctionStatus.OPEN) throw new IllegalStateException("auction is " + status);
            if (bidder == item.seller) throw new IllegalArgumentException("seller cannot bid");
            previous = history.isEmpty() ? null : history.get(history.size() - 1);
            long minimum = previous == null ? startPrice : increments.minimumNext(previous.amount);
            if (amount < minimum) throw new IllegalArgumentException("minimum bid is " + Fmt.money(minimum));
            bid = new Bid(bidder, amount, now);
            history.add(bid);
            long newEnd = extension.newEndTime(now, endTime);
            if (newEnd != endTime) {
                System.out.println("  anti-sniping: end moved " + Fmt.time(endTime) + " -> " + Fmt.time(newEnd));
                endTime = newEnd;
            }
        }
        // notify outside the lock: a slow listener must not block other bidders
        if (previous != null && previous.bidder != bidder)
            for (AuctionListener l : listeners) l.onOutbid(this, previous.bidder, bid);
        return bid;
    }

    /** Called by the house's scheduler; announces the close exactly once, even if a late bid closed it. */
    void tick() {
        boolean closedNow;
        synchronized (this) {
            refreshStatus(clock.now());
            closedNow = !closeAnnounced && (status == AuctionStatus.SOLD || status == AuctionStatus.UNSOLD);
            if (closedNow) closeAnnounced = true;
        }
        if (closedNow) for (AuctionListener l : listeners) l.onClosed(this);
    }

    private void refreshStatus(long now) {
        if (status == AuctionStatus.SCHEDULED && now >= startTime) status = AuctionStatus.OPEN;
        if (status == AuctionStatus.OPEN && now >= endTime) {
            Bid top = history.isEmpty() ? null : history.get(history.size() - 1);
            status = top != null && top.amount >= reservePrice ? AuctionStatus.SOLD : AuctionStatus.UNSOLD;
        }
    }

    synchronized AuctionStatus status() { return status; }
    synchronized Bid highest() { return history.isEmpty() ? null : history.get(history.size() - 1); }
    synchronized List<Bid> history() { return Collections.unmodifiableList(new ArrayList<>(history)); }
}

// ---- Facade: creates auctions and drives the clock-based closing ----
final class AuctionHouse {
    private final Map<String, Auction> auctions = new LinkedHashMap<>();
    private final Clock clock;
    private final AuctionListener notifier;
    private int seq = 0;
    AuctionHouse(Clock clock, AuctionListener notifier) { this.clock = clock; this.notifier = notifier; }

    synchronized Auction list(Item item, long start, long reserve, long startTime, long endTime) {
        Auction a = new Auction("A" + (++seq), item, start, reserve, startTime, endTime, clock,
                new PercentIncrement(), new SoftClose(120));
        a.addListener(notifier);
        auctions.put(a.id(), a);
        return a;
    }

    void tickAll() { for (Auction a : auctions.values()) a.tick(); }
}

public class Main {
    static void bid(Auction a, User u, long amount) {
        try {
            System.out.println("Accepted " + a.placeBid(u, amount));
        } catch (RuntimeException e) {
            System.out.println("Rejected " + u + " " + Fmt.money(amount) + ": " + e.getMessage());
        }
    }

    public static void main(String[] args) {
        ManualClock clock = new ManualClock(Fmt.hms(9, 55, 0));
        AuctionHouse house = new AuctionHouse(clock, new ConsoleNotifier());
        User sara = new User("Sara"), asha = new User("Asha"), ben = new User("Ben"), chen = new User("Chen");

        Auction camera = house.list(new Item("Leica M3", sara), 500000, 800000, Fmt.hms(10, 0, 0), Fmt.hms(10, 30, 0));
        Auction lamp = house.list(new Item("Brass lamp", sara), 200000, 300000, Fmt.hms(10, 0, 0), Fmt.hms(10, 20, 0));

        bid(camera, asha, 500000);                         // too early: still SCHEDULED
        clock.set(Fmt.hms(10, 1, 0));
        bid(camera, asha, 500000);
        bid(camera, ben, 520000);                          // below 5% increment
        bid(camera, ben, 600000);
        bid(camera, sara, 900000);                         // seller shill bid
        bid(lamp, chen, 210000);
        clock.set(Fmt.hms(10, 12, 0));
        bid(camera, asha, 700000);
        clock.set(Fmt.hms(10, 20, 0));
        house.tickAll();                                   // lamp ends below reserve
        clock.set(Fmt.hms(10, 29, 30));
        bid(camera, chen, 750000);                         // late bid triggers extension
        clock.set(Fmt.hms(10, 31, 0));
        house.tickAll();                                   // still open thanks to the extension
        bid(camera, ben, 820000);
        clock.set(Fmt.hms(10, 33, 0));
        house.tickAll();
        bid(camera, asha, 900000);                         // after close

        System.out.println("-- results --");
        for (Auction a : new Auction[] { camera, lamp }) {
            System.out.println(a.item().title + ": " + a.status() + ", highest " + a.highest() + ", bids " + a.history().size());
        }
    }
}
```

```output
Rejected Asha 5000.00: auction is SCHEDULED
Accepted Asha 5000.00 at 10:01:00
Rejected Ben 5200.00: minimum bid is 5250.00
  notify Asha: outbid on Leica M3 by 6000.00
Accepted Ben 6000.00 at 10:01:00
Rejected Sara 9000.00: seller cannot bid
Accepted Chen 2100.00 at 10:01:00
  notify Ben: outbid on Leica M3 by 7000.00
Accepted Asha 7000.00 at 10:12:00
  notify all: Brass lamp closed UNSOLD
  anti-sniping: end moved 10:30:00 -> 10:31:30
  notify Asha: outbid on Leica M3 by 7500.00
Accepted Chen 7500.00 at 10:29:30
  anti-sniping: end moved 10:31:30 -> 10:33:00
  notify Chen: outbid on Leica M3 by 8200.00
Accepted Ben 8200.00 at 10:31:00
  notify all: Leica M3 closed SOLD to Ben 8200.00 at 10:31:00
Rejected Asha 9000.00: auction is SOLD
-- results --
Leica M3: SOLD, highest Ben 8200.00 at 10:31:00, bids 5
Brass lamp: UNSOLD, highest Chen 2100.00 at 10:01:00, bids 1
```

Read the trace from the bottom up. The camera was due to close at 10:30, yet Ben won at 10:31 because Chen's bid at 10:29:30 pushed the end to 10:31:30 and Ben's bid then pushed it to 10:33:00. The lamp's only bid (2100.00) never reached the 3000.00 reserve, so it closed `UNSOLD` even though it had a highest bid. The notification lines appear *before* the "Accepted" line for each bid because `placeBid` notifies before it returns; they run after the lock is released.

> **Watch out:** Do not close an auction by comparing against the *original* end time anywhere. Once soft close exists, the end time is mutable state guarded by the auction's lock, and a scheduler that cached the original value will close the auction in the middle of a bidding war.

## Concurrency and edge cases

The contention point is the **leading bid**. Placing a bid is a read-check-write: read the current highest, compute the minimum next amount, compare, append. If two threads do that without coordination, both can read 7000.00, both compute a minimum of 7350.00, and both bids (7400.00 and 7500.00) get accepted against the same leader. The history then contains 7500.00 followed by 7400.00, the leader is whichever write landed last, and the outbid notifications are wrong. The design puts the whole sequence inside `synchronized (this)` on the auction, so the check and the write are one step. See [Thread Safety](#thread-safety).

Could an `AtomicReference<Bid>` with compare-and-set replace the lock? For the leading bid alone, yes: read the current bid, validate, `compareAndSet(current, newBid)`, retry on failure. That is lock-free (see [Atomic Operations and CAS](#atomic-operations-and-cas)). But the auction also updates the history and possibly the end time, and those must change together with the leader. Once two fields must move as a unit, a single lock per auction is simpler and still cheap, because contention is per auction, not global.

The demo runs 8 bidder threads, each trying 2,000 bids with unique amounts in steps of 100, against one auction with a fixed increment of 100. Which bids get accepted depends on scheduling, so the program prints only invariants that must hold on every run. It gives the same output every time.

```java
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

final class Bid {
    final String bidder;
    final long amount;
    Bid(String bidder, long amount) { this.bidder = bidder; this.amount = amount; }
}

/** The check "amount beats current + increment" and the write "current = amount" must be one step. */
final class Auction {
    private static final long INCREMENT = 100;
    private final List<Bid> history = new ArrayList<>();
    private final AtomicInteger outbidNotices = new AtomicInteger();

    boolean placeBid(String bidder, long amount) {
        Bid previous;
        synchronized (this) {
            previous = history.isEmpty() ? null : history.get(history.size() - 1);
            long minimum = previous == null ? 100 : previous.amount + INCREMENT;
            if (amount < minimum) return false;
            history.add(new Bid(bidder, amount));
        }
        if (previous != null && !previous.bidder.equals(bidder)) outbidNotices.incrementAndGet(); // outside lock
        return true;
    }

    synchronized List<Bid> history() { return new ArrayList<>(history); }
    int outbidNotices() { return outbidNotices.get(); }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        final Auction auction = new Auction();
        final int bidders = 8, bidsEach = 2_000;
        final AtomicInteger accepted = new AtomicInteger();
        ExecutorService pool = Executors.newFixedThreadPool(bidders);
        final CountDownLatch start = new CountDownLatch(1);

        for (int b = 0; b < bidders; b++) {
            final int id = b;
            pool.submit(() -> {
                start.await();
                // bidder id offers 100 * (id + 1 + 8k): every amount is unique and a multiple of 100
                for (int k = 0; k < bidsEach; k++) {
                    if (auction.placeBid("bidder" + id, 100L * (id + 1 + bidders * k))) accepted.incrementAndGet();
                }
                return null;
            });
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(10, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");

        List<Bid> h = auction.history();
        boolean increasing = true;
        int expectedNotices = 0;
        for (int i = 1; i < h.size(); i++) {
            if (h.get(i).amount < h.get(i - 1).amount + 100) increasing = false;
            if (!h.get(i).bidder.equals(h.get(i - 1).bidder)) expectedNotices++;
        }
        Bid top = h.get(h.size() - 1);
        System.out.println("bids attempted: " + bidders * bidsEach);
        System.out.println("history size matches accepted count: " + (h.size() == accepted.get()));
        System.out.println("every bid beats the previous by the increment: " + increasing);
        System.out.println("one outbid notice per change of leader: " + (expectedNotices == auction.outbidNotices()));
        System.out.println("winner: " + top.bidder + " with " + top.amount);
    }
}
```

```output
bids attempted: 16000
history size matches accepted count: true
every bid beats the previous by the increment: true
one outbid notice per change of leader: true
winner: bidder7 with 1600000
```

The winner is predictable even though the interleaving is not: the single largest amount (bidder7's last bid, 1,600,000) is at least one increment above every other amount, so whenever it arrives it is accepted, and nothing can beat it afterwards. The outbid counter shows the listener ran exactly once per change of leader even though it runs outside the lock.

Edge cases:

- A bid exactly at the end time: rejected, because the status refresh sees `now >= endTime` first.
- A bid in the extension window: accepted, and the end time moves; repeated late bids keep extending (cap the number of extensions if the business wants a guaranteed finish).
- A leader raising their own bid: allowed, but no outbid notice is sent to themselves.
- Highest bid below the reserve: `UNSOLD`; the history is kept for the seller to see.
- No bids at all: `UNSOLD`, `highest()` returns `null`.
- The seller bidding on their own item: rejected. Detecting a seller's second account is fraud tooling, out of scope.
- `tick` called twice after close: `onClosed` fires once, because a flag set under the lock records that the close was announced. The flag also covers a late bid that was the first to see the end time: it closes the auction and is rejected, and the next `tick` still announces the result.

## Follow-ups interviewers ask

**1. "Support proxy (automatic) bidding."** Bidders submit a hidden maximum and the system bids for them in increments. This changes how `Auction` computes the visible price, not the lock or the listeners. It is the Practice exercise.

**2. "Cap anti-sniping at three extensions."** A new `ExtensionPolicy` that counts its own extensions. `Auction` does not change:

```java
final class CappedSoftClose implements ExtensionPolicy {
    private final long window;
    private final int maxExtensions;
    private int used;                       // only called under the auction's lock
    CappedSoftClose(long window, int maxExtensions) { this.window = window; this.maxExtensions = maxExtensions; }
    public long newEndTime(long bidTime, long endTime) {
        if (used >= maxExtensions || endTime - bidTime >= window) return endTime;
        used++;
        return bidTime + window;
    }
}
```

Because it holds state, each auction needs its own instance; say so, since the stateless `SoftClose` could be shared.

**3. "Add a Buy It Now price."** A new method `buyNow(user)` on `Auction` that, under the same lock, checks the status is `OPEN` and no bid has passed the buy-now price, then closes the auction as `SOLD`. It reuses `refreshStatus` and the close notification.

**4. "Sealed-bid auction instead of English."** Bids are hidden until close, and the winner may pay the second-highest price (Vickrey). This is a different `Auction` type with the same `Bid`, `Clock` and listener types. Extract an `AuctionType` interface if both kinds must coexist.

**5. "Millions of watchers on a celebrity auction."** Keep the bid path unchanged and move notifications onto a queue: the listener just enqueues an event, and a separate pool fans it out. The [producer-consumer](#producer-consumer-problem) queue absorbs bursts without slowing bidders.

**6. "Run on several servers."** The per-auction lock becomes a row lock or a conditional update in the database (`UPDATE ... SET amount = ? WHERE id = ? AND amount = ?`), which is compare-and-set at the storage layer. The domain classes and policies stay the same.

## Common mistakes

- **Checking the highest bid and writing the new one in two separate synchronized methods.** Fix: one critical section for read, validate and write.
- **Calling `System.currentTimeMillis()` deep inside the auction.** Fix: inject a `Clock`, so closing and anti-sniping can be tested deterministically.
- **Sending notifications while holding the auction lock.** Fix: capture what to notify inside the lock and notify after releasing it.
- **Closing from a timer that ignores bids arriving at the deadline.** Fix: derive status from the clock under the same lock that accepts bids.
- **Using `double` for prices.** Fix: `long` paise, with the increment rule doing integer arithmetic.
- **Forgetting the reserve price.** Fix: the close step checks the highest bid against the reserve and produces `UNSOLD` otherwise.
- **Storing the "current price" separately from the bid history.** Fix: derive it from the last accepted bid so the two cannot disagree.

## Interview questions

**Q: What is the core contention point in an auction system?**
The leading bid of a single auction. Many threads read it, check that their amount beats it by the increment and then replace it. That read-check-write must be atomic, otherwise two bids can both be accepted against the same leader.

**Q: Why inject a clock instead of calling the system time?**
Every important rule in an auction is about time: opening, closing and soft-close extensions. With an injected clock, a test can place a bid at 10:29:30 and check that the end moves to 10:31:30, with no sleeping and no flakiness. Production passes a clock backed by system time.

**Q: How does anti-sniping work in your design?**
After accepting a bid, the auction asks its `ExtensionPolicy` for a new end time. The soft-close policy returns `bidTime + window` if the bid arrived inside the final window, otherwise the old end. Because it runs inside the same lock, the end time and the bid change together.

**Q: When exactly is the winner decided?**
When the auction is first touched (by a bid or by `tick`) at or after the end time. `refreshStatus` moves it from `OPEN` to `SOLD` if the highest bid meets the reserve, or `UNSOLD` otherwise. Status only moves forward, so the decision happens once.

**Q: Why are notifications sent outside the lock?**
Notifications may be slow or may throw. Inside the lock they would serialise every other bidder behind an email server. The auction records the previous leader inside the lock and notifies afterwards, so the bid is committed regardless of what the listener does.

**Q: Why is the increment rule a strategy?**
Marketplaces use different increment schemes: fixed amounts, percentages, or bands by price. Putting the rule behind `IncrementPolicy` means a new scheme is a new class and the auction's locking code is never touched to support it.

**Q: Follow-up: could you use `AtomicReference` and CAS instead of `synchronized`?**
For the leading bid alone, yes: compare-and-set the new bid against the one you validated, and retry if another thread won. Once the history and the end time must change together with the leader, a lock per auction is simpler and still has no global contention.

**Q: Follow-up: two bids of the same amount arrive at the same moment. Who wins?**
Whichever acquires the auction's lock first is accepted. The second then fails the increment check, because it no longer beats the new leader by the minimum. The tie-break is "first to the lock", which is a defensible definition of "first".

**Q: Follow-up: how would this work across several servers?**
The leading bid lives in a database row, and the accept step is a conditional update that succeeds only if the row still has the amount you validated. That is CAS at the storage layer. The auction's time rules and policies are unchanged.

## Practice

Add **proxy bidding**. Each bidder submits a hidden maximum. The visible price is the lowest amount that keeps the leader ahead: one increment above the second-highest maximum, capped at the leader's own maximum. If two maximums tie, the earlier bidder keeps the lead. A leader raising their own maximum does not move the price. A new maximum must be at least the current price plus one increment.

**Hint:** You only need to store the leader, the leader's maximum and the visible price. A challenger either beats the leader's maximum (and becomes leader at `min(challenger, leaderMax + increment)`) or does not (and the price rises to `min(leaderMax, challenger + increment)`).

<details>
<summary>Show solution</summary>

`ProxyAuction` keeps three fields under one lock. Each new maximum falls into one of four cases: first bid, leader raising their own maximum, challenger too low, or a real challenge that either takes the lead or forces the proxy to defend. The second-highest maximum never needs storing, because the price already encodes it.

```java
/** eBay-style proxy bidding: bidders submit a maximum; the visible price rises only as far as needed. */
final class ProxyAuction {
    private final long startPrice, increment;
    private String leader;
    private long leaderMax, price;

    ProxyAuction(long startPrice, long increment) { this.startPrice = startPrice; this.increment = increment; }

    synchronized String placeMax(String bidder, long max) {
        if (leader == null) {
            if (max < startPrice) throw new IllegalArgumentException("below start price");
            leader = bidder; leaderMax = max; price = startPrice;
        } else if (bidder.equals(leader)) {
            if (max <= leaderMax) throw new IllegalArgumentException("new maximum must exceed your old one");
            leaderMax = max;                                   // price does not move: nobody is pushing it
        } else if (max < price + increment) {
            throw new IllegalArgumentException("must be at least " + fmt(price + increment));
        } else if (max > leaderMax) {
            price = Math.min(max, leaderMax + increment);      // just enough to beat the old leader
            leader = bidder; leaderMax = max;
        } else {
            price = Math.min(leaderMax, max + increment);      // the proxy defends; ties go to the earlier bidder
        }
        return "leader " + leader + " at " + fmt(price);
    }

    static String fmt(long p) { return p / 100 + "." + String.format("%02d", p % 100); }
}

public class Main {
    static void bid(ProxyAuction a, String who, long max) {
        try {
            System.out.println(who + " max " + ProxyAuction.fmt(max) + " -> " + a.placeMax(who, max));
        } catch (IllegalArgumentException e) {
            System.out.println(who + " max " + ProxyAuction.fmt(max) + " rejected: " + e.getMessage());
        }
    }

    public static void main(String[] args) {
        ProxyAuction a = new ProxyAuction(100000, 5000);   // start 1000.00, increment 50.00
        bid(a, "Asha", 300000);
        bid(a, "Ben", 150000);       // Asha's proxy answers at 1550.00
        bid(a, "Ben", 250000);       // still below Asha's hidden max
        bid(a, "Chen", 300000);      // ties Asha's max: earlier bidder keeps the lead
        bid(a, "Asha", 400000);      // raising your own max does not raise the price
        bid(a, "Ben", 420000);       // beats Asha by one increment
        bid(a, "Chen", 400000);      // below current price + increment
    }
}
```

```output
Asha max 3000.00 -> leader Asha at 1000.00
Ben max 1500.00 -> leader Asha at 1550.00
Ben max 2500.00 -> leader Asha at 2550.00
Chen max 3000.00 -> leader Asha at 3000.00
Asha max 4000.00 -> leader Asha at 3000.00
Ben max 4200.00 -> leader Ben at 4050.00
Chen max 4000.00 rejected: must be at least 4100.00
```

Chen's 3000.00 ties Asha's hidden maximum, so Asha keeps the lead at exactly 3000.00. Asha then raises her maximum without moving the price, and Ben finally takes the lead one increment above Asha's 4000.00.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Contention | The leading bid; read, validate and write in one critical section per auction |
| Time | Injected `Clock`; status derived from the clock under the lock |
| Lifecycle | `SCHEDULED` to `OPEN` to `SOLD` or `UNSOLD`, forward only, decided once |
| Increment | `IncrementPolicy` strategy; first bid must meet the start price |
| Anti-sniping | `ExtensionPolicy`; a late bid moves the end, in the same lock |
| Notifications | Observer, called after releasing the lock |
| Reserve | Below reserve means `UNSOLD` even with bids |
| Scale | Per-auction lock locally; conditional update (CAS) in the database |

## Quiz

```quiz
[
  {"q": "Two threads read a leading bid of 7000.00 and both try to bid 7400.00 and 7500.00 with a minimum next bid of 7350.00. What does the per-auction lock guarantee?", "options": ["Both bids are accepted", "Exactly one is accepted first; the other is re-checked against the new leader", "The larger bid always wins regardless of order", "Both are rejected"], "answer": 1, "why": "The read-check-write is one critical section, so the second bid is validated against the bid that just won."},
  {"q": "Why does the auction notify listeners after releasing its lock?", "options": ["Listeners cannot be called inside synchronized code", "To make notifications arrive in random order", "So a slow or failing listener cannot block other bidders or undo a committed bid", "Because the lock is reentrant"], "answer": 2, "why": "The bid is committed under the lock; side effects that may be slow run afterwards."},
  {"q": "Soft close with a 2-minute window: the auction ends at 10:30:00 and a bid arrives at 10:29:30. What is the new end time?", "options": ["10:30:00", "10:32:00", "10:29:30", "10:31:30"], "answer": 3, "why": "A bid inside the window pushes the end to bid time plus the window."},
  {"q": "The highest bid is 7500.00 and the reserve is 8000.00 when the clock passes the end time. What is the result?", "options": ["UNSOLD", "SOLD at 7500.00", "SOLD at 8000.00", "The auction stays OPEN"], "answer": 0, "why": "The reserve is the seller's minimum; below it the item goes unsold."},
  {"q": "What is the main benefit of injecting a Clock into Auction?", "options": ["It makes bids faster", "Time-based rules like closing and extensions can be tested deterministically", "It removes the need for locks", "It lets bidders choose their own time zone"], "answer": 1, "why": "Tests move a manual clock and assert exact outcomes without sleeping."}
]
```
