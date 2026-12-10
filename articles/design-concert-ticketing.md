---
title: Design a Concert Ticketing System
importance: Medium
minutes: 27
summary: Sell a big concert under a demand burst with per-tier inventory counters decremented by CAS, a per-user ticket limit, idempotent purchase requests, expiring holds, and a FIFO waitlist that is offered returned tickets.
---

> **In one line:** Concert ticketing is a counting problem under a stampede: tickets per tier as an atomic counter that can never go negative, a per-user limit checked atomically, one answer per request id however often the app retries, and a waitlist that gets returned tickets in order.

> **Analogy:** A stadium box office on sale day keeps a tally board per section rather than a seat chart, lets each fan buy at most four, writes your order slip number down so a second slip with the same number gets the same answer, and keeps a numbered list of people to call back when an unpaid reservation lapses. Where the analogy breaks: the box office line forms one person at a time, while the online sale sees a million requests in the first second, many of them retries and bots.

"Design Ticketmaster for a stadium concert. 50,000 tickets across a few tiers, a million fans online at 10:00." It sounds like [Design a Movie Ticket Booking System](#design-movie-ticket-booking), and the catalogue is similar, but the **shape is different**. A cinema sells specific seats with moderate, spread-out demand, so the design centres on seat locks. A big concert sells mostly **counts per tier** (general admission floor, stands, VIP) to a demand burst many times larger than supply. The hard parts become: a hot counter that must not oversell, a per-buyer limit, aggressive client retries, and fair redistribution of tickets that come back. A strong answer names those four and puts each in one class.

## Requirements

### Clarifying questions

1. **Assigned seats or tiers?** Tiers with a capacity each (VIP 4,000, GA floor 20,000 and so on). Reserved seating is a follow-up that reuses the movie-booking seat lock.
2. **How many tickets per buyer?** A per-user limit across the whole event, assume 4, counting both held and paid tickets.
3. **How long does a buyer have to pay?** A 10-minute hold; unpaid holds return to the tier.
4. **What happens when a tier sells out?** The buyer can join a FIFO waitlist for that tier. Returned tickets are offered to the head of the waitlist as a new hold.
5. **Do clients retry?** Yes, aggressively: impatient refreshes, mobile networks, gateways. Every purchase request carries a client-generated request id; the same id must always get the same answer.
6. **What about the burst itself?** Admission is controlled by a virtual waiting room in front of the sale that lets users in at a steady rate. Assume the waiting room exists and design the purchase path behind it; building the waiting room is the Practice exercise.
7. **Partial fulfilment?** No. If a fan asks for 3 and 2 are left, they get none and are waitlisted. Simpler and fairer to explain.
8. **Bots?** Limits per user and per payment instrument, plus the waiting room. CAPTCHA and device fingerprinting are out of scope.

> **Interview tip:** State early that this is not the movie problem at larger scale. Saying "tiers are counters, not seats" and "the request id is the idempotency key" in the first five minutes changes where the interviewer pushes.

### Functional

- Define an event with tiers, each with a price and a capacity, and a per-user ticket limit.
- `request(requestId, user, tier, qty)`: hold `qty` tickets in the tier, or waitlist the user if sold out or others are already waiting, or refuse if over the limit or invalid. Same request id, same answer.
- `pay(holdId)`: confirm a live hold; refuse an expired one.
- Expire unpaid holds after 10 minutes, return the tickets to the tier, release the user's quota, and offer the tickets to the waitlist in FIFO order.
- Notify a waitlisted user when tickets are held for them.

### Non-functional

- **Never oversell:** the tickets held plus sold in a tier never exceed its capacity, under any concurrency.
- **Never exceed the per-user limit,** even with parallel requests from the same user.
- **Idempotency:** a retried request never takes extra tickets.
- **Throughput:** the hot path (decrement a tier) must not take a global lock; a CAS on one integer per tier is the target.
- **Fairness:** returned tickets go to the waitlist in order before new arrivals.
- **Testability:** expiry driven by an injected `Clock`.

### Out of scope

Payment provider integration (payment is a status change here), seat maps, resale and transfers, dynamic pricing, bot detection, ticket delivery (QR codes), and multi-region deployment. The waiting room is designed in Practice but kept outside the core service.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Event` | Name, tiers and the per-user limit | fields |
| `Tier` | Price, capacity, and the available count as an `AtomicInteger` with an all-or-nothing CAS decrement | `tryTake`, `giveBack`, `available` |
| `UserQuota` | Tickets used per user, reserved atomically against the limit | `tryReserve`, `release` |
| `Hold` | A user's claim on `qty` tickets of one tier until an expiry; status `HELD`, `CONFIRMED` or `EXPIRED` | fields |
| `PurchaseResult` | Immutable answer to a request: `HELD`, `WAITLISTED`, `LIMIT_EXCEEDED` or `INVALID` | fields |
| `WaitEntry` | A user and quantity waiting for a tier | fields |
| `OfferListener` | Callback fired when a waitlisted user gets a hold | `offered` |
| `TicketingService` | Idempotent requests, holds, payment, expiry sweep and waitlist promotion | `request`, `pay`, `sweepExpired` |

**Relationships.** `Event` **composes** its `Tier`s. `TicketingService` has an **association** with one `Event`, **composes** the `UserQuota`, the request-id map, the holds and the waitlists, and **aggregates** the injected `Clock` and `OfferListener`. A `Hold` has an **association** with its `Tier` so that expiry knows where to return tickets. Note what is absent: no `Ticket` object exists per unit of capacity; until payment a ticket is just a number in a counter.

## Class diagram

```mermaid
classDiagram
    class Event {
        +String name
        +int perUserLimit
        +Map~String,Tier~ tiers
    }
    class Tier {
        +String name
        +long price
        +int capacity
        -AtomicInteger available
        +tryTake(int qty) boolean
        +giveBack(int qty)
        +available() int
    }
    class UserQuota {
        -int limit
        -ConcurrentHashMap~String,Integer~ used
        +tryReserve(String user, int qty) boolean
        +release(String user, int qty)
    }
    class Hold {
        +String id
        +String user
        +int qty
        +Instant expiresAt
        +HoldStatus status
    }
    class HoldStatus {
        <<enumeration>>
        HELD
        CONFIRMED
        EXPIRED
    }
    class PurchaseResult {
        +Outcome outcome
        +Hold hold
        +String detail
    }
    class Outcome {
        <<enumeration>>
        HELD
        WAITLISTED
        LIMIT_EXCEEDED
        INVALID
    }
    class WaitEntry {
        +String user
        +int qty
    }
    class OfferListener {
        <<interface>>
        +offered(Hold hold)
    }
    class TicketingService {
        -Clock clock
        -ConcurrentHashMap~String,PurchaseResult~ byRequestId
        -ConcurrentHashMap~String,Hold~ holds
        -Map~String,Deque~ waitlists
        -Map~String,AtomicInteger~ waiting
        +request(String requestId, String user, String tierName, int qty) PurchaseResult
        +pay(String holdId) Hold
        +sweepExpired()
    }
    Event *-- Tier
    TicketingService --> Event
    TicketingService *-- UserQuota
    TicketingService *-- Hold
    TicketingService *-- WaitEntry : waitlists
    TicketingService ..> PurchaseResult
    TicketingService o-- OfferListener
    Hold --> Tier
    Hold --> HoldStatus
    PurchaseResult --> Outcome
    PurchaseResult --> Hold
```

## Patterns and why

**Atomic counter with compare-and-set, in `Tier.tryTake`.** The available count is an `AtomicInteger`. `tryTake` reads the count, refuses if it is smaller than the quantity, and otherwise tries to swap it for `count - qty`; if another thread changed it first, it reads again. The count can never go below zero, a request for 3 never takes 2, and no thread ever blocks. Under thousands of buyers this beats a lock, and it maps directly to a database conditional update (`available = available - 3 where available >= 3`). See [Atomic Operations and CAS](#atomic-operations-and-cas).

**Idempotency key, in `TicketingService.request`.** Results are stored in a `ConcurrentHashMap` keyed by the client's request id, filled with `computeIfAbsent`. The first call runs the work; any concurrent or later call with the same id gets that same result without running it again. See [Idempotency](#idempotency).

**Observer, in `OfferListener`.** When expiry promotes a waitlisted user, the service does not know how to notify anyone; it calls the listener, which in production sends a push message or email. Adding SMS is a new listener. See [Observer](#observer).

**Compensation, in `attempt`.** The user quota is reserved before the tier counter is touched. If the tier is sold out, the quota reservation is released. Each step either succeeds or is undone by the step that follows its failure, with no lock held across both.

**Deliberately not used: a `Ticket` object per unit of inventory, locked individually.** That is the movie design, and at stadium scale it turns one hot counter into 50,000 rows that every buyer scans and locks. Tickets are materialised only when a hold is paid. Individual seats return only for reserved seating.

> **Key insight:** In a burst, the cost of the design is decided by the hottest write. Make that write a single conditional decrement on one number per tier, and everything else (limits, idempotency, waitlists) can be built around it without ever taking a lock across the whole event.

## Key flow

```mermaid
sequenceDiagram
    actor Fan
    participant Svc as TicketingService
    participant Ids as byRequestId
    participant Q as UserQuota
    participant T as Tier
    Fan->>Svc: request("r3", u2, VIP, 2)
    Svc->>Ids: computeIfAbsent("r3")
    Ids->>Svc: attempt(u2, VIP, 2)
    Svc->>Q: tryReserve(u2, 2)
    Q-->>Svc: true (u2 now 2 of 4)
    Svc->>T: tryTake(2)
    T-->>Svc: true (CAS 2 to 0)
    Svc-->>Ids: HELD H2, expires +10 min
    Ids-->>Fan: HELD H2
    Fan->>Svc: request("r3", u2, VIP, 2)
    Svc->>Ids: computeIfAbsent("r3")
    Ids-->>Fan: HELD H2 (stored, no work)
```

The order is: deduplicate by request id, reserve the user's quota, take from the tier, but only if nobody is waiting for that tier (a lock-free read of a per-tier waiting count). Quota comes first because it is private and cheap to undo, while the tier counter is the shared hot spot; a request refused for the limit never touches inventory. If people are waiting, or the tier cannot supply the quantity, the service takes the waitlist lock, tries the tier once more (tickets may have come back in the meantime), and only then releases the quota and appends the user to the waitlist. The second call with the same id never reaches the quota or the tier.

## Code

One file, the whole design. The scenario: a VIP tier of 4 and a GA tier of 6 with a limit of 4 per user; a retried request; a request over the limit; a sell-out with two fans waitlisted; an invalid quantity; one hold paid and one abandoned; the sweep returning the abandoned tickets and offering one to the waitlist head; a payment on an expired hold; a newcomer who must queue behind the waitlist even though a ticket is free; and the limit applying across tiers.

```java
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

// ---- Inventory: a counter per tier, not a row per ticket ----
class Tier {
    final String name; final long price; final int capacity;
    private final AtomicInteger available;
    Tier(String name, long price, int capacity) {
        this.name = name; this.price = price; this.capacity = capacity; available = new AtomicInteger(capacity);
    }
    /** Lock-free all-or-nothing decrement: never goes below zero. */
    boolean tryTake(int qty) {
        while (true) {
            int left = available.get();
            if (left < qty) return false;
            if (available.compareAndSet(left, left - qty)) return true;
        }
    }
    void giveBack(int qty) { available.addAndGet(qty); }
    int available() { return available.get(); }
}

class Event {
    final String name; final int perUserLimit;
    final Map<String, Tier> tiers = new LinkedHashMap<>();
    Event(String name, int perUserLimit, Tier... ts) {
        this.name = name; this.perUserLimit = perUserLimit;
        for (Tier t : ts) tiers.put(t.name, t);
    }
}

// ---- Per-user limit across all requests of one event ----
class UserQuota {
    private final int limit;
    private final ConcurrentHashMap<String, Integer> used = new ConcurrentHashMap<>();
    UserQuota(int limit) { this.limit = limit; }
    /** Atomically reserves qty for the user, or returns false if it would exceed the limit. */
    boolean tryReserve(String user, int qty) {
        boolean[] ok = {false};
        used.compute(user, (u, v) -> {
            int cur = v == null ? 0 : v;
            if (cur + qty > limit) return v;
            ok[0] = true;
            return cur + qty;
        });
        return ok[0];
    }
    void release(String user, int qty) { used.computeIfPresent(user, (u, v) -> v - qty == 0 ? null : v - qty); }
}

// ---- Holds, results and the waitlist ----
enum HoldStatus { HELD, CONFIRMED, EXPIRED }
enum Outcome { HELD, WAITLISTED, LIMIT_EXCEEDED, INVALID }

class Hold {
    final String id, user; final Tier tier; final int qty; final Instant expiresAt;
    HoldStatus status = HoldStatus.HELD;
    Hold(String id, String user, Tier tier, int qty, Instant expiresAt) {
        this.id = id; this.user = user; this.tier = tier; this.qty = qty; this.expiresAt = expiresAt;
    }
    public String toString() { return id + "(" + user + " " + qty + "x" + tier.name + " " + status + ")"; }
}

final class PurchaseResult {
    final Outcome outcome; final Hold hold; final String detail;
    PurchaseResult(Outcome outcome, Hold hold, String detail) { this.outcome = outcome; this.hold = hold; this.detail = detail; }
    public String toString() { return outcome + (hold != null ? " " + hold.id : "") + (detail.isEmpty() ? "" : " " + detail); }
}

final class WaitEntry {
    final String user; final int qty;
    WaitEntry(String user, int qty) { this.user = user; this.qty = qty; }
    public String toString() { return user + "x" + qty; }
}

interface OfferListener { void offered(Hold hold); }

// ---- Service ----
class TicketingService {
    static final Duration HOLD_TTL = Duration.ofMinutes(10);
    private final Event event;
    private final Clock clock;
    private final UserQuota quota;
    private final OfferListener listener;
    private final ConcurrentHashMap<String, PurchaseResult> byRequestId = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Hold> holds = new ConcurrentHashMap<>();
    private final Map<String, Deque<WaitEntry>> waitlists = new HashMap<>();
    private final Map<String, AtomicInteger> waiting = new HashMap<>();   // queue sizes, written under the waitlist lock
    private final AtomicInteger seq = new AtomicInteger();

    TicketingService(Event event, Clock clock, OfferListener listener) {
        this.event = event; this.clock = clock; this.listener = listener;
        this.quota = new UserQuota(event.perUserLimit);
        for (String t : event.tiers.keySet()) { waitlists.put(t, new ArrayDeque<WaitEntry>()); waiting.put(t, new AtomicInteger()); }
    }

    /** Idempotent: the same requestId always gets the first answer, and runs the work once. */
    PurchaseResult request(String requestId, String user, String tierName, int qty) {
        return byRequestId.computeIfAbsent(requestId, id -> attempt(user, tierName, qty));
    }

    private PurchaseResult attempt(String user, String tierName, int qty) {
        Tier tier = event.tiers.get(tierName);
        if (tier == null || qty <= 0) return new PurchaseResult(Outcome.INVALID, null, "bad tier or quantity");
        if (!quota.tryReserve(user, qty))
            return new PurchaseResult(Outcome.LIMIT_EXCEEDED, null, "max " + event.perUserLimit + " per user");
        if (waiting.get(tierName).get() == 0 && tier.tryTake(qty))   // lock-free while nobody waits
            return new PurchaseResult(Outcome.HELD, newHold(user, tier, qty), "");
        synchronized (waitlists) {                           // same lock as promotion: no lost wake-up
            Deque<WaitEntry> q = waitlists.get(tierName);
            if (q.isEmpty() && tier.tryTake(qty))            // tickets came back while we decided
                return new PurchaseResult(Outcome.HELD, newHold(user, tier, qty), "");
            quota.release(user, qty);                        // waiting does not count against the limit
            q.add(new WaitEntry(user, qty));                 // people waiting: join behind them, never jump
            waiting.get(tierName).incrementAndGet();
            return new PurchaseResult(Outcome.WAITLISTED, null, "position " + q.size());
        }
    }

    private Hold newHold(String user, Tier tier, int qty) {
        Hold h = new Hold("H" + seq.incrementAndGet(), user, tier, qty, clock.instant().plus(HOLD_TTL));
        holds.put(h.id, h);
        return h;
    }

    Hold pay(String holdId) {
        Hold h = holds.get(holdId);
        synchronized (h) {
            if (h.status == HoldStatus.HELD && !clock.instant().isBefore(h.expiresAt)) expire(h);
            if (h.status == HoldStatus.HELD) h.status = HoldStatus.CONFIRMED;   // payment call omitted
            return h;
        }
    }

    /** Called by a scheduler; returns lapsed tickets to the pool and offers them down the waitlist. */
    void sweepExpired() {
        List<Hold> all = new ArrayList<>(holds.values());
        all.sort(Comparator.comparing((Hold x) -> x.expiresAt).thenComparing(x -> x.id));
        for (Hold h : all) {
            synchronized (h) {
                if (h.status == HoldStatus.HELD && !clock.instant().isBefore(h.expiresAt)) expire(h);
            }
        }
    }

    private void expire(Hold h) {                            // caller holds h's lock
        h.status = HoldStatus.EXPIRED;
        h.tier.giveBack(h.qty);
        quota.release(h.user, h.qty);
        promoteWaitlist(h.tier);
    }

    private void promoteWaitlist(Tier tier) {
        synchronized (waitlists) {
            Deque<WaitEntry> q = waitlists.get(tier.name);
            AtomicInteger n = waiting.get(tier.name);
            while (!q.isEmpty()) {
                WaitEntry w = q.peek();
                if (!quota.tryReserve(w.user, w.qty)) { q.poll(); n.decrementAndGet(); continue; } // over limit now: drop
                if (!tier.tryTake(w.qty)) { quota.release(w.user, w.qty); break; } // strict FIFO: head waits
                q.poll(); n.decrementAndGet();
                listener.offered(newHold(w.user, tier, w.qty));
            }
        }
    }

    String waitlist(String tier) { synchronized (waitlists) { return waitlists.get(tier).toString(); } }
}

class MutableClock extends Clock {
    private Instant now;
    MutableClock(Instant start) { now = start; }
    void advance(Duration d) { now = now.plus(d); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

public class Main {
    static TicketingService svc;
    static PurchaseResult req(String rid, String user, String tier, int qty) {
        PurchaseResult r = svc.request(rid, user, tier, qty);
        System.out.println("  " + rid + " " + user + " " + qty + "x" + tier + " -> " + r);
        return r;
    }

    public static void main(String[] args) {
        Tier vip = new Tier("VIP", 5000, 4), ga = new Tier("GA", 1500, 6);
        Event event = new Event("Monsoon Live", 4, vip, ga);
        MutableClock clock = new MutableClock(Instant.parse("2026-06-01T10:00:00Z"));
        List<Hold> offers = new ArrayList<>();
        svc = new TicketingService(event, clock, h -> {
            offers.add(h);
            System.out.println("  notify " + h.user + ": " + h.qty + "x" + h.tier.name + " held for you as " + h.id);
        });

        System.out.println("Sale opens:");
        PurchaseResult a = req("r1", "u1", "VIP", 2);
        req("r1", "u1", "VIP", 2);                      // retried after a timeout: same hold
        req("r2", "u1", "VIP", 3);                      // would make 5 for u1
        PurchaseResult b = req("r3", "u2", "VIP", 2);
        req("r4", "u3", "VIP", 1);                      // sold out
        req("r5", "u4", "VIP", 2);
        req("r6", "u5", "GA", 0);
        System.out.println("  VIP left " + vip.available() + ", waitlist " + svc.waitlist("VIP"));

        System.out.println("u1 pays, u2 walks away:");
        System.out.println("  pay -> " + svc.pay(a.hold.id));
        clock.advance(Duration.ofMinutes(11));
        svc.sweepExpired();
        System.out.println("  pay -> " + svc.pay(b.hold.id));
        System.out.println("  pay -> " + svc.pay(offers.get(0).id));
        System.out.println("  VIP left " + vip.available() + ", waitlist " + svc.waitlist("VIP"));
        req("r7", "u6", "VIP", 1);                      // newcomer: the free ticket is u4's to wait for
        System.out.println("  VIP left " + vip.available() + ", waitlist " + svc.waitlist("VIP"));

        System.out.println("u1 tries GA after VIP:");
        req("r8", "u1", "GA", 2);                       // 2 VIP + 2 GA = 4, allowed
        req("r9", "u1", "GA", 1);                       // fifth ticket
        System.out.println("  GA left " + ga.available());
    }
}
```

```output
Sale opens:
  r1 u1 2xVIP -> HELD H1
  r1 u1 2xVIP -> HELD H1
  r2 u1 3xVIP -> LIMIT_EXCEEDED max 4 per user
  r3 u2 2xVIP -> HELD H2
  r4 u3 1xVIP -> WAITLISTED position 1
  r5 u4 2xVIP -> WAITLISTED position 2
  r6 u5 0xGA -> INVALID bad tier or quantity
  VIP left 0, waitlist [u3x1, u4x2]
u1 pays, u2 walks away:
  pay -> H1(u1 2xVIP CONFIRMED)
  notify u3: 1xVIP held for you as H3
  pay -> H2(u2 2xVIP EXPIRED)
  pay -> H3(u3 1xVIP CONFIRMED)
  VIP left 1, waitlist [u4x2]
  r7 u6 1xVIP -> WAITLISTED position 2
  VIP left 1, waitlist [u4x2, u6x1]
u1 tries GA after VIP:
  r8 u1 2xGA -> HELD H4
  r9 u1 1xGA -> LIMIT_EXCEEDED max 4 per user
  GA left 4
```

The retry of `r1` returns `H1` again without touching the counter. `r2` fails because u1 already holds 2 and asks for 3 more. When the sweep expires `H2`, two VIP tickets return: u3, first in line, wants 1 and gets hold `H3`; u4 wants 2 but only 1 is left, so under strict FIFO u4 stays at the head and the ticket stays available. Paying `H2` afterwards is refused because it is already expired. Newcomer u6 then asks for 1 VIP; a ticket is free, but because someone is waiting the request joins the waitlist behind u4 instead of taking it, so returned tickets go to the waitlist before new arrivals. The last two requests show that the limit is per event, not per tier.

> **Watch out:** Do not count waitlisted tickets against the user's limit, and do not keep quota for expired holds. Both bugs are invisible in a happy-path test and both lock real fans out of a sale they are entitled to.

## Concurrency and edge cases

Three things are contended. **The tier counter**, hit by every buyer: handled by the CAS loop, which never oversells and never blocks. **One user's quota**, hit by parallel requests from the same account (several tabs, a script): `UserQuota.tryReserve` uses `ConcurrentHashMap.compute`, which runs the check-and-add for one key atomically, so two requests cannot both see "2 used" and both add 2. **One request id**, hit by retries: `computeIfAbsent` runs the attempt at most once per id. The waitlist uses a plain lock, but only when a tier is sold out or already has people waiting, and during promotion. The hot path reads the tier's waiting count, an `AtomicInteger` written only under that lock, and takes no lock while it is zero. See [Concurrent Collections](#concurrent-collections).

The demo runs 1,000 fans each asking for 2 tickets from a tier of 500, with every request sent twice in shuffled order on 32 threads, then one user firing 10 parallel requests of 2 against a limit of 4.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class Tier {
    private final AtomicInteger available;
    Tier(int capacity) { available = new AtomicInteger(capacity); }
    boolean tryTake(int qty) {
        while (true) {
            int left = available.get();
            if (left < qty) return false;
            if (available.compareAndSet(left, left - qty)) return true;
        }
    }
    int available() { return available.get(); }
}

class Sale {
    final Tier tier;
    final int limit;
    final ConcurrentHashMap<String, Integer> used = new ConcurrentHashMap<>();
    final ConcurrentHashMap<String, String> answers = new ConcurrentHashMap<>();
    final AtomicInteger ticketsSold = new AtomicInteger();
    Sale(int capacity, int limit) { tier = new Tier(capacity); this.limit = limit; }

    String request(String requestId, String user, int qty) {
        return answers.computeIfAbsent(requestId, id -> {
            boolean[] ok = {false};
            used.compute(user, (u, v) -> {
                int cur = v == null ? 0 : v;
                if (cur + qty > limit) return v;
                ok[0] = true;
                return cur + qty;
            });
            if (!ok[0]) return "LIMIT";
            if (tier.tryTake(qty)) { ticketsSold.addAndGet(qty); return "HELD"; }
            used.computeIfPresent(user, (u, v) -> v - qty == 0 ? null : v - qty);
            return "SOLD_OUT";
        });
    }
}

public class Main {
    static Map<String, Integer> run(Sale sale, List<String[]> calls) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(32);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<String>> fs = new ArrayList<>();
        for (String[] c : calls) {
            fs.add(pool.submit(() -> {
                start.await();
                return sale.request(c[0], c[1], Integer.parseInt(c[2]));
            }));
        }
        start.countDown();
        Map<String, Integer> replies = new TreeMap<>();
        for (Future<String> f : fs) replies.merge(f.get(10, TimeUnit.SECONDS), 1, Integer::sum);
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        return replies;
    }

    public static void main(String[] args) throws Exception {
        // 1000 fans want 2 tickets each from 500; every fan's app sends its request twice.
        Sale sale = new Sale(500, 4);
        List<String[]> calls = new ArrayList<>();
        for (int i = 0; i < 1000; i++)
            for (int copy = 0; copy < 2; copy++) calls.add(new String[]{"req-" + i, "fan" + i, "2"});
        Collections.shuffle(calls, new Random(42));
        Map<String, Integer> replies = run(sale, calls);
        Map<String, Integer> distinct = new TreeMap<>();
        for (String a : sale.answers.values()) distinct.merge(a, 1, Integer::sum);
        System.out.println("1000 fans x 2 tickets, each request sent twice, 500 tickets");
        System.out.println("  replies " + replies);
        System.out.println("  distinct requests " + distinct);
        System.out.println("  sold " + sale.ticketsSold.get() + ", left " + sale.tier.available());

        // One bot fires 10 different requests of 2 tickets at once; the limit is 4.
        Sale bot = new Sale(500, 4);
        List<String[]> botCalls = new ArrayList<>();
        for (int i = 0; i < 10; i++) botCalls.add(new String[]{"bot-req-" + i, "bot", "2"});
        System.out.println("1 user, 10 parallel requests of 2, limit 4");
        System.out.println("  replies " + run(bot, botCalls) + ", sold " + bot.ticketsSold.get());
    }
}
```

```output
1000 fans x 2 tickets, each request sent twice, 500 tickets
  replies {HELD=500, SOLD_OUT=1500}
  distinct requests {HELD=250, SOLD_OUT=750}
  sold 500, left 0
1 user, 10 parallel requests of 2, limit 4
  replies {HELD=2, LIMIT=8}, sold 4
```

Exactly 250 distinct requests are held, 500 tickets, and the duplicates received the same 250 "held" answers, so the 500 held replies cover 250 holds rather than 500. The greedy user gets exactly two of ten requests through. The counts are identical on every run because each invariant is enforced by one atomic operation, not by timing.

Edge cases to mention:

- **Retry with the same request id:** same answer; never more tickets. A *new* id is a new request.
- **Same request id with different parameters:** the stored answer wins. Production systems also store a hash of the parameters and reject a mismatch.
- **Quantity zero, negative or above the limit; unknown tier:** `INVALID` or `LIMIT_EXCEEDED` before touching inventory.
- **Tickets return while a request is deciding to waitlist:** the re-check under the waitlist lock catches it, so no fan joins an empty waitlist while tickets they could take are sitting free.
- **Head of the waitlist wants more than is free:** strict FIFO keeps them at the head of the waitlist, and the leftover tickets stay free for them. A brand-new request does not take those tickets: while the tier's waiting count is non-zero it skips `tryTake`, takes the waitlist lock, re-checks that the queue is still non-empty, and joins the back of the line (u6 in the demo). The cost is the waitlist lock on every request for that tier until its queue drains; once it is empty the path is lock-free again. A request that read a zero count just before someone joined may still take tickets; that is ordinary ordering between concurrent arrivals, not a jump over someone who was already waiting. An alternative is to skip to the next entry that fits, which sells faster but is less fair; state which you chose.
- **Waitlisted user has since bought elsewhere and would exceed the limit:** dropped from the waitlist during promotion.
- **Payment racing the expiry sweep:** both synchronize on the hold and check its status, so exactly one wins.

## Follow-ups interviewers ask

**1. "Reserved seating in the stands."** Keep tiers for general admission; for seated sections, add a section-level seat map with the all-or-nothing seat lock from the movie design. `TicketingService.request` routes by tier type; the quota and idempotency logic do not change.

**2. "Fifty thousand requests per second on one tier."** One atomic integer becomes the hot spot. Split the tier's capacity into N buckets (for example 8 counters of 500) and let a request pick a bucket by hashing the user, falling back to other buckets when one is empty. The sum still never exceeds capacity.

```java
class ShardedTier {
    private final AtomicInteger[] buckets;
    ShardedTier(int capacity, int shards) {
        buckets = new AtomicInteger[shards];
        for (int i = 0; i < shards; i++) buckets[i] = new AtomicInteger(capacity / shards + (i < capacity % shards ? 1 : 0));
    }
    boolean tryTake(String user, int qty) {
        int start = Math.abs(user.hashCode() % buckets.length);
        for (int k = 0; k < buckets.length; k++) {
            AtomicInteger b = buckets[(start + k) % buckets.length];
            for (int left = b.get(); left >= qty; left = b.get())
                if (b.compareAndSet(left, left - qty)) return true;
        }
        return false;   // may refuse a request that two half-empty buckets could have served together
    }
}
```

**3. "Limit per credit card as well as per account."** A second `UserQuota` keyed by payment fingerprint, reserved at payment time. The tier code does not change.

**4. "Presale codes for fan-club members."** Admission rule in front of `request`: a `SaleWindow` strategy that decides whether a user may buy a tier at this instant. The inventory logic is unchanged.

**5. "Run it across many servers."** Each tier counter lives in one place that supports a conditional decrement (a database row or an in-memory store with atomic scripts). Request-id results go to a shared store with a TTL. The waitlist becomes a durable queue per tier.

**6. "Protect the service from the burst."** A virtual waiting room plus a rate limiter in front of `request`. See [Rate Limiter (Token Bucket / Leaky Bucket)](#rate-limiter-token-bucket-leaky-bucket) and the Practice section.

## Common mistakes

- **Modelling 50,000 ticket rows and locking one per purchase.** Every buyer scans and contends on rows. Fix: a counter per tier; materialise tickets at payment.
- **Read-then-write on the counter.** Two threads read 2 and both take 2. Fix: CAS loop or conditional decrement.
- **Taking inventory before checking the user limit.** Tickets vanish briefly or permanently on failure. Fix: reserve quota first, then inventory, and undo the quota if inventory fails.
- **No request id.** A retried request buys twice and burns the user's limit. Fix: client-generated id, stored result.
- **Waitlist that is never told about returned tickets.** Tickets reappear to whoever refreshes fastest. Fix: promotion runs inside expiry and cancellation.
- **Holding a global lock for the whole purchase.** Correct and very slow under a burst. Fix: one atomic operation per invariant.

## Interview questions

**Q: How does concert ticketing differ from movie booking?**
Movies sell specific seats with moderate demand, so the design centres on per-seat locks within a show. A large concert sells counts per tier under a burst far beyond supply, so the design centres on atomic counters, per-user limits, idempotent retries and a waitlist. Reserved seats can reuse the movie design for the sections that need it.

**Q: How do you guarantee a tier is never oversold?**
The available count is decremented with a compare-and-set loop that refuses when the count is below the quantity. Every successful decrement starts from a value at least as large as the quantity, so the count never goes negative. In a database the same guarantee comes from a conditional update.

**Q: How is the per-user limit enforced under parallel requests?**
`ConcurrentHashMap.compute` runs the read-check-write for one user's count atomically, so two parallel requests cannot both see the same used count. The reservation is released if the tier turns out to be sold out, and again when a hold expires.

**Q: What makes a purchase request idempotent?**
The client sends a request id, and the service stores the result per id using `computeIfAbsent`, which runs the work once even when duplicates arrive concurrently. Retries get the stored answer, including its hold id, and take no extra inventory.

**Q: What happens when a hold expires?**
The hold is marked expired under its own lock, the tickets go back to the tier, the user's quota is released, and the waitlist is promoted in FIFO order, creating new holds and notifying those users. Payment for that hold is then refused.

**Q: Follow-up: one tier is so hot that the single atomic counter becomes a bottleneck. What do you do?**
Shard the counter into several buckets with the capacity split among them, and route each request to a bucket by user hash, falling back to the others when it is empty. Contention is divided by the number of buckets. The cost is that a request can be refused while enough tickets exist across two half-empty buckets, which is usually acceptable near sell-out.

**Q: Follow-up: a payment succeeds just as the expiry sweep runs for the same hold. Who wins?**
Both synchronize on the hold and check its status first. If payment enters first, the hold is confirmed and the sweep skips it; if the sweep enters first, payment sees `EXPIRED` and is refused (and any charge is refunded). There is never a confirmed hold whose tickets were also returned.

**Q: Follow-up: how would you stop the first second of the sale from melting the service?**
Put a virtual waiting room in front of it. It admits a fixed batch per tick with short-lived passes, so the purchase service sees a steady, bounded rate.

## Practice

Build the virtual waiting room. Fans who join before the sale opens are placed in a random order (seeded, so tests are repeatable) ahead of anyone who joins after the opening; later arrivals are served in order. Each tick, the room admits a batch of fans and gives each a pass valid for a fixed number of ticks; only fans with a valid pass may buy. Joining twice must not improve a position.

**Hint:** Keep early arrivals in a list until `open()`, shuffle it with an injected `Random`, and push it onto the front of a deque. Store each pass as "expires at tick T" and drop passes whose tick has passed at the start of each tick.

<details>
<summary>Show solution</summary>

Early arrivals are shuffled once at opening, so refreshing at 9:59:59 buys no advantage over arriving at 9:55, but arriving before the opening still beats arriving after it. Passes last two ticks: di and bo are admitted at tick 1 and their passes have lapsed by tick 3. The duplicate join by bo is ignored.

```java
import java.util.*;

class WaitingRoom {
    private final List<String> early = new ArrayList<>();          // arrived before the sale opened
    private final Deque<String> queue = new ArrayDeque<>();
    private final Map<String, Integer> passes = new HashMap<>();  // user -> tick the pass expires
    private final Set<String> seen = new HashSet<>();
    private final int batch, passTicks;
    private final Random random;
    private boolean open;
    private int tick;

    WaitingRoom(int batch, int passTicks, Random random) { this.batch = batch; this.passTicks = passTicks; this.random = random; }

    synchronized String join(String user) {
        if (!seen.add(user)) return user + " already in line";
        if (!open) { early.add(user); return user + " waiting for the sale to open"; }
        queue.add(user);
        return user + " joined at position " + queue.size();
    }

    // Everyone who came early gets a random place ahead of later arrivals: refreshing at 9:59:59 buys nothing.
    synchronized void open() {
        Collections.shuffle(early, random);
        for (int i = early.size() - 1; i >= 0; i--) queue.addFirst(early.get(i));
        early.clear();
        open = true;
    }

    // Called once per tick by a scheduler: admit the next batch, expire unused passes.
    synchronized List<String> tick() {
        tick++;
        passes.values().removeIf(expiry -> expiry < tick);
        List<String> admitted = new ArrayList<>();
        while (admitted.size() < batch && !queue.isEmpty()) {
            String u = queue.poll();
            passes.put(u, tick + passTicks - 1);
            admitted.add(u);
        }
        return admitted;
    }

    synchronized boolean mayBuy(String user) { return passes.containsKey(user); }
}

public class Main {
    public static void main(String[] args) {
        WaitingRoom room = new WaitingRoom(2, 2, new Random(42));
        for (String u : new String[]{"ana", "bo", "cy", "di"}) System.out.println(room.join(u));
        System.out.println(room.join("bo"));
        room.open();
        System.out.println(room.join("eve"));
        System.out.println(room.join("fay"));
        System.out.println("ana may buy before admission? " + room.mayBuy("ana"));
        for (int t = 1; t <= 4; t++) {
            List<String> in = room.tick();
            StringBuilder can = new StringBuilder();
            for (String u : new String[]{"ana", "bo", "cy", "di", "eve", "fay"}) if (room.mayBuy(u)) can.append(u).append(' ');
            System.out.println("tick " + t + " admitted " + in + ", passes valid: " + can.toString().trim());
        }
    }
}
```

```output
ana waiting for the sale to open
bo waiting for the sale to open
cy waiting for the sale to open
di waiting for the sale to open
bo already in line
eve joined at position 5
fay joined at position 6
ana may buy before admission? false
tick 1 admitted [di, bo], passes valid: bo di
tick 2 admitted [ana, cy], passes valid: ana bo cy di
tick 3 admitted [eve, fay], passes valid: ana cy eve fay
tick 4 admitted [], passes valid: eve fay
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Counting under a burst, not seat locking |
| Inventory | `AtomicInteger` per tier, CAS decrement that never goes negative |
| Per-user limit | Atomic `compute` per user; counts held and paid; released on expiry |
| Idempotency | Client request id, `computeIfAbsent`, stored result |
| Order | Dedupe, reserve quota, take inventory only if nobody waits, else waitlist |
| Holds | 10-minute expiry, injected clock, sweep returns tickets |
| Waitlist | FIFO per tier, promoted on return, notified via listener |
| Burst | Waiting room and sharded counters in front of the hot path |

## Quiz

```quiz
[
  {"q": "Why is a tier modelled as a counter rather than 50,000 ticket objects?", "options": ["Counters use less memory but are slower", "Ticket objects cannot be serialized", "General admission tickets are interchangeable, so one atomic decrement replaces scanning and locking rows", "Java cannot hold 50,000 objects"], "answer": 2, "why": "Interchangeable units only need a count, and a single conditional decrement is the cheapest correct hot-path write."},
  {"q": "A client retries request id r9 three times after timeouts. How many holds are created?", "options": ["One", "Three", "Four", "None, retries are rejected"], "answer": 0, "why": "computeIfAbsent runs the attempt once per id and returns the stored result to every retry."},
  {"q": "A user with 2 tickets held sends two parallel requests for 2 more each; the limit is 4. What happens?", "options": ["Both succeed, giving 6", "Both fail", "The service deadlocks", "Exactly one succeeds"], "answer": 3, "why": "compute makes check-and-add atomic for that user, so only one request can raise the count from 2 to 4."},
  {"q": "Why is the user quota reserved before the tier counter is decremented?", "options": ["The tier counter must be checked last for fairness", "Quota is private and cheap to undo, so a request refused for the limit never touches shared inventory", "Java requires it", "It makes the waitlist FIFO"], "answer": 1, "why": "Failing on the private check first avoids taking and returning hot shared inventory."},
  {"q": "Two VIP tickets come back; the waitlist head wants 3 and the next fan wants 1. Under strict FIFO, what happens?", "options": ["The next fan gets 1 ticket", "The head gets 2 of the 3 tickets", "Nobody is promoted; the head keeps its place until 3 are free", "The waitlist is cleared"], "answer": 2, "why": "Strict FIFO does not let later entries jump the head; the trade-off is slower selling, which is a stated design choice."}
]
```
