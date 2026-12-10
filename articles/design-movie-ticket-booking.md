---
title: Design a Movie Ticket Booking System
importance: High
minutes: 26
summary: Movies, theatres, screens and shows with all-or-nothing seat locks that expire on an injected clock, pricing by seat type as a Strategy, and a hold-pay-confirm flow that never double-books or charges for lost seats.
---

> **In one line:** Movie booking is a catalogue you can draw in five minutes plus one hard problem, the seat: a short-lived, all-or-nothing lock per show that expires on its own, and a payment step ordered so that nobody is charged for a seat they did not get and no seat is sold twice.

> **Analogy:** At a theatre box office, the clerk puts a "reserved" card on the seats you point at and gives you five minutes to pay. If you walk away, the cards come off and the seats go back on sale; if someone points at a seat with a card on it, the clerk says no. Where the analogy breaks: one clerk sees every seat and works one customer at a time, while an online system has thousands of buyers clicking the same seat map at the same moment.

"Design BookMyShow. Users pick a city, a movie and a show, choose seats on a seat map and pay." The shape of the problem is **a read-heavy catalogue with one write-contended resource**. Movies, theatres, screens and shows are plain entities that interviewers barely probe. The time goes on the seat: two people selecting the same seat, a user who holds seats and never pays, a payment that succeeds after the hold has expired. A strong answer separates the hold from the booking, gives the hold an expiry driven by an injectable clock, and orders the payment step so every failure leaves seats and money consistent.

## Requirements

### Clarifying questions

1. **What does a user book?** One or more specific seats for one show, in one transaction. Assume up to 10 seats per booking.
2. **What if only some of the requested seats are free?** Refuse the whole request: all or nothing. Nobody wants three of the four seats they picked.
3. **How long are seats held while the user pays?** Assume 5 minutes. After that the seats return to sale without anyone running a cleanup.
4. **How is price decided?** By seat type (regular, premium, recliner), with a weekend uplift. Assume pricing rules change often, so they are pluggable.
5. **What if payment succeeds but the hold expired during payment?** Refund and report the booking as expired; never confirm a seat the user no longer holds.
6. **What if payment fails?** Release the seats immediately rather than waiting for the hold to expire.
7. **Can the user press "Pay" twice?** Yes, it happens. The second press must not charge again.
8. **Search and browsing?** Listing shows by city and movie is needed but simple; assume it is a query over the catalogue and keep it out of the core design.

> **Interview tip:** Say "hold, then pay, then confirm" before drawing any class. It shows you know the seat is a two-phase reservation and not a single insert, and it frames every later question about failures.

### Functional

- Model movies, theatres, screens with typed seats, and shows (a movie on a screen at a time).
- Hold a set of seats for a user, all or nothing, with an expiry.
- Price a hold from the seat types and the show date through a pricing strategy.
- Pay for a hold: charge, then convert the hold into a confirmed booking.
- Release seats on payment failure; treat expired holds as lost; refund if the hold expired during payment.
- Make repeated payment of the same booking harmless.

### Non-functional

- **No double booking:** a seat is held by at most one user and booked at most once, under any concurrency.
- **No money without seats:** a user is never left charged for a booking that did not confirm.
- **Low contention:** buyers of different shows never wait for each other.
- **Determinism and testability:** time comes from an injected `java.time.Clock`, so expiry can be tested without sleeping.
- **Extensibility:** new seat types, pricing rules and payment providers without touching the hold logic.

### Out of scope

Search and recommendations, the seat-map UI, coupons and offers, food and beverages, user accounts and authentication, notifications, and real payment provider integration (a fake gateway stands in). Cancellation with refunds is the Practice exercise.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Movie` | Title and running time | fields |
| `Theatre` | A venue with screens | fields |
| `Screen` | A hall with a fixed seat layout | `add` |
| `Seat`, `SeatType` | One physical seat and its category | fields |
| `Show` | One screening: owns the live state of every seat (free, held, booked) and guards it with its own lock | `tryLock`, `isHeldBy`, `confirm`, `release` |
| `SeatLock` | A hold on one seat: user and expiry instant | fields |
| `PricingStrategy` | Interface: price of one seat at one show | `price` |
| `SeatTypePricing` | Base price per seat type plus a weekend uplift | `price` |
| `PaymentGateway` | Port to the payment provider | `charge`, `refund` |
| `Booking`, `BookingStatus` | A user's request for seats at a show and its outcome: `PENDING`, `CONFIRMED`, `FAILED`, `EXPIRED` | fields |
| `BookingService` | Orchestrates hold → pay → confirm, with the injected clock, pricing and gateway | `hold`, `pay` |

**Relationships.** `Theatre` **composes** its `Screen`s, and a `Screen` **composes** its `Seat`s: they have no life outside the building. `Show` has **associations** with one `Movie` and one `Screen`, which are shared by many shows, and it **composes** the per-show seat state: the set of booked seat ids and the map of `SeatLock`s. That is the key modelling decision: a `Seat` is physical and static, while "is seat A2 free?" is a property of a seat **at a show**, so it lives in `Show`. `BookingService` **aggregates** the injected `Clock`, `PricingStrategy` and `PaymentGateway`, and **composes** the `Booking` records it creates. `SeatTypePricing` **realizes** `PricingStrategy`.

## Class diagram

```mermaid
classDiagram
    class Theatre {
        ~String name
        ~List~Screen~ screens
    }
    class Screen {
        ~String name
        ~Map~String,Seat~ seats
        ~add(SeatType type, String ids) Screen
    }
    class Seat {
        ~String id
        ~SeatType type
    }
    class SeatType {
        <<enumeration>>
        REGULAR
        PREMIUM
        RECLINER
    }
    class Movie {
        ~String title
        ~int minutes
    }
    class Show {
        ~String id
        ~LocalDateTime startsAt
        -Set~String~ booked
        -Map~String,SeatLock~ locks
        ~tryLock(List seatIds, String userId, Instant now, Duration ttl) String
        ~isHeldBy(List seatIds, String userId, Instant now) boolean
        ~confirm(List seatIds, String userId, Instant now) boolean
        ~release(List seatIds, String userId)
    }
    class SeatLock {
        ~String userId
        ~Instant expiresAt
    }
    class PricingStrategy {
        <<interface>>
        +price(Show show, Seat seat) long
    }
    class SeatTypePricing
    class PaymentGateway {
        <<interface>>
        +charge(String bookingId, String userId, long amount) boolean
        +refund(String bookingId)
    }
    class Booking {
        ~String id
        ~String userId
        ~List~String~ seats
        ~long amount
        ~BookingStatus status
    }
    class BookingStatus {
        <<enumeration>>
        PENDING
        CONFIRMED
        FAILED
        EXPIRED
    }
    class BookingService {
        -Clock clock
        ~hold(String userId, Show show, String seatIds) Booking
        ~pay(String bookingId) Booking
    }
    Theatre *-- Screen
    Screen *-- Seat
    Seat --> SeatType
    Show --> Movie
    Show --> Screen
    Show *-- SeatLock
    PricingStrategy <|.. SeatTypePricing
    BookingService o-- PricingStrategy
    BookingService o-- PaymentGateway
    BookingService *-- Booking
    Booking --> Show
    Booking --> BookingStatus
```

## Patterns and why

**Strategy, in `PricingStrategy` with `SeatTypePricing`.** Prices change for business reasons all the time. Pricing is a pure function of show and seat, so it sits behind a one-method interface that `BookingService` calls per seat when the hold is created. Adding a matinee discount is a new class or a [Decorator](#decorator) around the existing one, and the hold and payment code does not change (**Open/Closed Principle**). See [Strategy](#strategy).

**Per-aggregate locking, in `Show`.** Not a GoF pattern, but the decision the design stands on. Every seat-state change for one show (`tryLock`, `confirm`, `release`) goes through that show's monitor, and nothing else can change seat state. Buyers at the same show are serialized for microseconds; buyers at different shows never share a lock. This is the **Single Responsibility Principle** applied to consistency: one object owns one invariant ("a seat has at most one live holder and is booked at most once").

**Ports for the outside world: `PaymentGateway` and `Clock`.** Both are injected, so the demo can decline a card, simulate a slow payment and jump six minutes forward without sleeping. See [Dependency Injection (DI)](#dependency-injection-di).

**Lazy expiry.** A `SeatLock` carries its expiry instant, and every check compares it with the clock. Nobody has to delete expired locks for the seats to become available again, so a crashed sweeper cannot keep seats off sale. A cleanup job only frees memory.

**Deliberately not used: State classes for `Booking`.** A booking has four statuses and exactly one operation (`pay`) whose behaviour depends on status, and only `PENDING` allows anything. An enum and one guard clause say that more clearly than four classes. With cancellation, partial refunds and exchanges, a [State](#state) hierarchy would start to pay off.

> **Key insight:** Separate "held" from "booked". A hold is cheap, temporary and owned by one user; a booking is permanent and paid. Every hard question in this problem (abandoned carts, slow payments, double clicks) is answered by how a hold turns into a booking, or fails to.

## Key flow

```mermaid
sequenceDiagram
    actor User
    participant Svc as BookingService
    participant Sh as Show
    participant Pr as PricingStrategy
    participant Pay as PaymentGateway
    User->>Svc: hold("alice", S1, A1, A2)
    Svc->>Sh: tryLock([A1, A2], alice, now, 5 min)
    Sh-->>Svc: null (all locked)
    Svc->>Pr: price(S1, A1), price(S1, A2)
    Svc-->>User: BK1, Rs 700, PENDING
    User->>Svc: pay(BK1)
    Svc->>Sh: isHeldBy([A1, A2], alice, now)
    Sh-->>Svc: true
    Svc->>Pay: charge(BK1, alice, 700)
    Pay-->>Svc: true
    Svc->>Sh: confirm([A1, A2], alice, now)
    Sh-->>Svc: true
    Svc-->>User: BK1 CONFIRMED
```

`tryLock` checks every requested seat and only then locks all of them, inside one synchronized block, so a request gets every seat or changes nothing. `pay` never takes money it cannot honour. It first checks the hold is alive, since charging for lost seats would force a needless refund. It then charges. It then calls `confirm`, which **re-checks** the hold, because time passes during payment, and only then marks the seats booked. If the re-check fails, the booking refunds. If the charge fails, the seats are released at once instead of staying blocked for the rest of the five minutes.

## Code

One file, the whole design. The scenario covers an overlapping hold refused all-or-nothing, an unknown seat, a double click on Pay, an already-booked seat, a hold that expires before payment, a declined card that releases the seat, and a payment slower than the hold that is charged and then refunded. Prices are whole rupees in a `long`.

```java
import java.time.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

// ---- Catalogue ----
enum SeatType { REGULAR, PREMIUM, RECLINER }

final class Seat {
    final String id;
    final SeatType type;
    Seat(String id, SeatType type) { this.id = id; this.type = type; }
}

final class Movie {
    final String title; final int minutes;
    Movie(String title, int minutes) { this.title = title; this.minutes = minutes; }
}

class Screen {
    final String name;
    final Map<String, Seat> seats = new LinkedHashMap<>();
    Screen(String name) { this.name = name; }
    Screen add(SeatType type, String... ids) { for (String id : ids) seats.put(id, new Seat(id, type)); return this; }
}

class Theatre {
    final String name; final List<Screen> screens = new ArrayList<>();
    Theatre(String name, Screen... s) { this.name = name; screens.addAll(Arrays.asList(s)); }
}

// ---- Show: the seat inventory for one screening ----
final class SeatLock {
    final String userId; final Instant expiresAt;
    SeatLock(String userId, Instant expiresAt) { this.userId = userId; this.expiresAt = expiresAt; }
}

class Show {
    final String id; final Movie movie; final Screen screen; final LocalDateTime startsAt;
    private final Set<String> booked = new HashSet<>();
    private final Map<String, SeatLock> locks = new HashMap<>();
    Show(String id, Movie movie, Screen screen, LocalDateTime startsAt) {
        this.id = id; this.movie = movie; this.screen = screen; this.startsAt = startsAt;
    }

    // All-or-nothing: either every requested seat is locked for this user, or none is.
    synchronized String tryLock(List<String> seatIds, String userId, Instant now, Duration ttl) {
        for (String s : seatIds) {
            if (!screen.seats.containsKey(s)) return "no seat " + s;
            if (booked.contains(s)) return s + " already booked";
            SeatLock l = locks.get(s);
            if (l != null && l.expiresAt.isAfter(now) && !l.userId.equals(userId)) return s + " held by someone else";
        }
        for (String s : seatIds) locks.put(s, new SeatLock(userId, now.plus(ttl)));
        return null;
    }

    synchronized boolean isHeldBy(List<String> seatIds, String userId, Instant now) {
        for (String s : seatIds) {
            SeatLock l = locks.get(s);
            if (l == null || !l.userId.equals(userId) || !l.expiresAt.isAfter(now)) return false;
        }
        return true;
    }

    // Turn a still-valid hold into a booking. Re-checks, because time passes during payment.
    synchronized boolean confirm(List<String> seatIds, String userId, Instant now) {
        if (!isHeldBy(seatIds, userId, now)) return false;
        for (String s : seatIds) { locks.remove(s); booked.add(s); }
        return true;
    }

    synchronized void release(List<String> seatIds, String userId) {
        for (String s : seatIds) {
            SeatLock l = locks.get(s);
            if (l != null && l.userId.equals(userId)) locks.remove(s);
        }
    }
}

// ---- Pricing and payment ----
interface PricingStrategy { long price(Show show, Seat seat); }

class SeatTypePricing implements PricingStrategy {
    private final Map<SeatType, Long> base = new EnumMap<>(SeatType.class);
    SeatTypePricing(long regular, long premium, long recliner) {
        base.put(SeatType.REGULAR, regular); base.put(SeatType.PREMIUM, premium); base.put(SeatType.RECLINER, recliner);
    }
    public long price(Show show, Seat seat) {
        long p = base.get(seat.type);
        DayOfWeek d = show.startsAt.getDayOfWeek();
        return (d == DayOfWeek.SATURDAY || d == DayOfWeek.SUNDAY) ? p * 120 / 100 : p;   // weekend +20%
    }
}

interface PaymentGateway {
    boolean charge(String bookingId, String userId, long amount);
    void refund(String bookingId);
}

enum BookingStatus { PENDING, CONFIRMED, FAILED, EXPIRED }

class Booking {
    final String id, userId; final Show show; final List<String> seats; final long amount;
    BookingStatus status = BookingStatus.PENDING;
    Booking(String id, String userId, Show show, List<String> seats, long amount) {
        this.id = id; this.userId = userId; this.show = show; this.seats = seats; this.amount = amount;
    }
    public String toString() { return id + " " + userId + " " + seats + " Rs " + amount + " " + status; }
}

// ---- Service: orchestrates hold -> pay -> confirm ----
class BookingService {
    static final Duration HOLD = Duration.ofMinutes(5);
    private final Clock clock;
    private final PricingStrategy pricing;
    private final PaymentGateway payments;
    private final Map<String, Booking> bookings = new ConcurrentHashMap<>();
    private final AtomicInteger seq = new AtomicInteger();

    BookingService(Clock clock, PricingStrategy pricing, PaymentGateway payments) {
        this.clock = clock; this.pricing = pricing; this.payments = payments;
    }

    // No service-wide lock: each Show guards its own seats, so different shows never contend.
    Booking hold(String userId, Show show, String... seatIds) {
        List<String> seats = Collections.unmodifiableList(Arrays.asList(seatIds));
        String error = show.tryLock(seats, userId, clock.instant(), HOLD);
        if (error != null) throw new IllegalStateException(error);
        long total = 0;
        for (String s : seats) total += pricing.price(show, show.screen.seats.get(s));
        Booking b = new Booking("BK" + seq.incrementAndGet(), userId, show, seats, total);
        bookings.put(b.id, b);
        return b;
    }

    Booking pay(String bookingId) {
        Booking b = bookings.get(bookingId);
        synchronized (b) {
            if (b.status != BookingStatus.PENDING) return b;               // a second click changes nothing
            if (!b.show.isHeldBy(b.seats, b.userId, clock.instant())) {    // never charge for lost seats
                b.status = BookingStatus.EXPIRED;
                return b;
            }
            if (!payments.charge(b.id, b.userId, b.amount)) {
                b.show.release(b.seats, b.userId);
                b.status = BookingStatus.FAILED;
                return b;
            }
            if (!b.show.confirm(b.seats, b.userId, clock.instant())) {     // hold ran out while paying
                payments.refund(b.id);
                b.status = BookingStatus.EXPIRED;
                return b;
            }
            b.status = BookingStatus.CONFIRMED;
            return b;
        }
    }
}

class MutableClock extends Clock {
    private Instant now;
    MutableClock(Instant start) { now = start; }
    void advance(Duration d) { now = now.plus(d); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

class FakeGateway implements PaymentGateway {
    final Set<String> declined = new HashSet<>();
    final Map<String, Duration> slow = new HashMap<>();
    final List<String> ledger = new ArrayList<>();
    private final MutableClock clock;
    FakeGateway(MutableClock clock) { this.clock = clock; }
    public boolean charge(String bookingId, String userId, long amount) {
        if (slow.containsKey(userId)) clock.advance(slow.get(userId));      // the bank page took ages
        if (declined.contains(userId)) { ledger.add("decline " + bookingId); return false; }
        ledger.add("charge " + bookingId + " " + amount);
        return true;
    }
    public void refund(String bookingId) { ledger.add("refund " + bookingId); }
}

public class Main {
    static BookingService service;
    static Booking hold(String user, Show show, String... seats) {
        String what = "  " + user + " holds " + show.id + " " + Arrays.toString(seats);
        try { Booking b = service.hold(user, show, seats); System.out.println(what + " -> " + b); return b; }
        catch (IllegalStateException e) { System.out.println(what + " refused: " + e.getMessage()); return null; }
    }
    static void pay(Booking b) { System.out.println("  pay " + b.id + " -> " + service.pay(b.id)); }

    public static void main(String[] args) {
        Screen audi1 = new Screen("Audi 1")
            .add(SeatType.REGULAR, "C1", "C2", "C3")
            .add(SeatType.PREMIUM, "A1", "A2", "A3")
            .add(SeatType.RECLINER, "R1", "R2");
        Theatre theatre = new Theatre("City Centre", audi1);
        Movie movie = new Movie("The Long Night", 140);
        Show fri = new Show("S1", movie, theatre.screens.get(0), LocalDateTime.of(2026, 3, 6, 19, 0));
        Show sat = new Show("S2", movie, theatre.screens.get(0), LocalDateTime.of(2026, 3, 7, 19, 0));

        MutableClock clock = new MutableClock(Instant.parse("2026-03-05T10:00:00Z"));
        FakeGateway gateway = new FakeGateway(clock);
        gateway.declined.add("dave");
        gateway.slow.put("erin", Duration.ofMinutes(6));
        service = new BookingService(clock, new SeatTypePricing(200, 350, 600), gateway);
        System.out.println("S1 is on " + fri.startsAt.getDayOfWeek() + ", S2 is on " + sat.startsAt.getDayOfWeek());

        System.out.println("Hold, conflict, pay:");
        Booking a = hold("alice", fri, "A1", "A2");
        hold("bob", fri, "A2", "A3");                 // overlaps alice's hold: all-or-nothing refusal
        hold("bob", fri, "Z9");
        pay(a);
        pay(a);                                       // double click: no second charge
        hold("bob", fri, "A2");

        System.out.println("Hold expires before payment:");
        Booking c = hold("carol", sat, "R1");
        clock.advance(Duration.ofMinutes(6));
        pay(c);
        Booking d = hold("dave", sat, "R1");          // carol's lock has lapsed

        System.out.println("Card declined, seat released:");
        pay(d);
        Booking e = hold("erin", sat, "R1", "C3");

        System.out.println("Payment slower than the hold:");
        pay(e);
        hold("frank", sat, "R1", "C3");

        System.out.println("Gateway ledger: " + gateway.ledger);
    }
}
```

```output
S1 is on FRIDAY, S2 is on SATURDAY
Hold, conflict, pay:
  alice holds S1 [A1, A2] -> BK1 alice [A1, A2] Rs 700 PENDING
  bob holds S1 [A2, A3] refused: A2 held by someone else
  bob holds S1 [Z9] refused: no seat Z9
  pay BK1 -> BK1 alice [A1, A2] Rs 700 CONFIRMED
  pay BK1 -> BK1 alice [A1, A2] Rs 700 CONFIRMED
  bob holds S1 [A2] refused: A2 already booked
Hold expires before payment:
  carol holds S2 [R1] -> BK2 carol [R1] Rs 720 PENDING
  pay BK2 -> BK2 carol [R1] Rs 720 EXPIRED
  dave holds S2 [R1] -> BK3 dave [R1] Rs 720 PENDING
Card declined, seat released:
  pay BK3 -> BK3 dave [R1] Rs 720 FAILED
  erin holds S2 [R1, C3] -> BK4 erin [R1, C3] Rs 960 PENDING
Payment slower than the hold:
  pay BK4 -> BK4 erin [R1, C3] Rs 960 EXPIRED
  frank holds S2 [R1, C3] -> BK5 frank [R1, C3] Rs 960 PENDING
Gateway ledger: [charge BK1 700, decline BK3, charge BK4 960, refund BK4]
```

The Saturday show costs 720 for a recliner because `SeatTypePricing` adds 20% at weekends. Carol's booking expires without any charge because `pay` checks the hold first. Dave's decline releases R1 immediately, which is why Erin can hold it. Erin's payment takes six minutes, so the gateway charges her, `confirm` finds the hold lapsed, and the booking refunds: the ledger shows `charge BK4 960` followed by `refund BK4`. Frank can then hold the same seats.

> **Watch out:** Never move seats to "booked" before the charge succeeds, and never charge without re-checking the hold afterwards. The first sells seats for free when payment fails; the second takes money for seats someone else now owns.

## Concurrency and edge cases

The contention point is the seat map of a popular show in the first minute of sales. The rule is: **checking that every requested seat is free and locking them all must be one atomic step**. If the check and the write are separate, two users can both see E7 free and both lock it. In this design the step is `Show.tryLock`, synchronized on the show. The scope matters as much as the atomicity: a global lock in `BookingService` would be correct but would make every show in the country wait for every other show. See [Thread Safety](#thread-safety).

The demo starts 200 users at once who all want the same pair of seats, then 200 users who each want a different pair.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class ShowSeats {
    private final Map<String, String> holder = new HashMap<>();   // seat -> user

    // Check every seat, then take every seat, under one lock per show.
    synchronized boolean tryHold(String user, String... seats) {
        for (String s : seats) if (holder.containsKey(s)) return false;
        for (String s : seats) holder.put(s, user);
        return true;
    }
    synchronized int held() { return holder.size(); }
    synchronized Set<String> owners() { return new TreeSet<>(holder.values()); }
}

public class Main {
    static int race(ShowSeats show, int users, boolean sameSeats) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(16);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger wins = new AtomicInteger();
        List<Future<?>> fs = new ArrayList<>();
        for (int i = 0; i < users; i++) {
            final String user = "u" + i;
            final String[] seats = sameSeats ? new String[]{"E7", "E8"}            // everyone wants the pair
                                             : new String[]{"F" + (2 * i), "F" + (2 * i + 1)};
            fs.add(pool.submit(() -> {
                start.await();
                if (show.tryHold(user, seats)) wins.incrementAndGet();
                return null;
            }));
        }
        start.countDown();
        for (Future<?> f : fs) f.get(5, TimeUnit.SECONDS);
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        return wins.get();
    }

    public static void main(String[] args) throws Exception {
        ShowSeats hot = new ShowSeats();
        int w = race(hot, 200, true);
        System.out.println("200 users grab E7+E8 at once");
        System.out.println("  winners " + w + ", seats held " + hot.held() + ", distinct owners " + hot.owners().size());

        ShowSeats spread = new ShowSeats();
        w = race(spread, 200, false);
        System.out.println("200 users grab 200 different pairs at once");
        System.out.println("  winners " + w + ", seats held " + spread.held());
    }
}
```

```output
200 users grab E7+E8 at once
  winners 1, seats held 2, distinct owners 1
200 users grab 200 different pairs at once
  winners 200, seats held 400
```

Exactly one user gets E7 and E8, and nobody ends up with only one of them. In the second race all 200 succeed, which shows the lock does not cause false conflicts. In a database the same step is a conditional update inside a transaction (set the holder only where the seat is unheld or its hold has lapsed, and require the updated row count to equal the number of seats), or a unique constraint on `(show_id, seat_id)`.

`pay` has a second, smaller race: two clicks on Pay for the same booking. It synchronizes on the booking and returns early if the status is no longer `PENDING`, so only one charge is made. Across servers this becomes an idempotency key (the booking id) passed to the payment provider. See [Idempotency](#idempotency).

Edge cases to mention:

- **Partial overlap** (you want A2 and A3, someone holds A2): the whole request is refused; nothing is locked.
- **Hold expired before payment:** no charge, status `EXPIRED`.
- **Hold expired during payment:** charge succeeded, so refund and mark `EXPIRED`. An alternative is to extend the hold when payment starts; both are valid if stated.
- **Payment declined:** release the seats immediately.
- **Payment provider times out with no answer:** do not release or confirm; query the provider by booking id and resolve. See [Timeouts](#timeouts).
- **Unknown seat id:** refused before any lock is written.
- **Clock skew between servers:** compare expiries against one time source, typically the database clock.

## Follow-ups interviewers ask

**1. "Add dynamic pricing: busier shows cost more."** A new `PricingStrategy` that reads the show's occupancy, or a decorator that multiplies the base price. `Show.tryLock` and `pay` do not change.

```java
class OccupancySurge implements PricingStrategy {
    private final PricingStrategy base;
    private final ToDoubleFunction<Show> occupancy;   // 0.0 to 1.0, supplied by the caller
    OccupancySurge(PricingStrategy base, ToDoubleFunction<Show> occupancy) { this.base = base; this.occupancy = occupancy; }
    public long price(Show show, Seat seat) {
        long p = base.price(show, seat);
        return occupancy.applyAsDouble(show) > 0.8 ? p * 115 / 100 : p;
    }
}
```

**2. "Lock the price at hold time."** Already done: the amount is computed in `hold` and stored on the `Booking`, so a surge during payment does not change it.

**3. "Show a live seat map."** Add a read method on `Show` that returns a snapshot of booked and live-held seats. For scale, serve the map from a cache that may be a second stale; the hold step is still authoritative and rejects stale clicks.

**4. "Support cancellation with a refund policy."** A `CancellationPolicy` strategy keyed by time before the show, and a `cancel` that returns seats to sale. This is the Practice exercise.

**5. "Scale to many servers."** Shows partition naturally: route all requests for one show to one shard and keep its seat state there, or keep seat state in a database and use the conditional update above. Holds can also live in a key-value store with a per-key TTL. Either way, the invariant stays per show.

**6. "How is this different from a concert?"** Movies sell specific seats with moderate demand. A big concert sells counts per tier under a huge burst, needs per-user limits and a waiting room. See [Design a Concert Ticketing System](#design-concert-ticketing).

## Common mistakes

- **Storing availability on `Seat`.** A seat is free at 7 pm and booked at 10 pm. Fix: seat state belongs to the show.
- **Check-then-lock in two steps.** Two users both see the seat free. Fix: check and lock every seat in one atomic step per show.
- **Locking seats one by one and committing as you go.** A failure on the third seat leaves two orphaned locks. Fix: validate all, then write all.
- **Expiry that depends on a cleanup job.** If the job stops, seats stay blocked forever. Fix: store the expiry on the lock and compare it on every read.
- **Booking before charging, or charging without re-checking.** Free seats or charged users without seats. Fix: check hold, charge, re-check and confirm, refund if the re-check fails.
- **A single global lock.** Correct but serializes every show. Fix: lock per show (or per seat row in a database).

## Interview questions

**Q: Why separate a hold from a booking?**
A hold is temporary, owned by one user and free to create; a booking is paid and permanent. Separating them lets the system protect seats while the user pays, release them automatically if the user leaves, and decide exactly when money and seats change hands.

**Q: Where does seat availability live, and why there?**
In `Show`, as a set of booked seat ids and a map of seat locks. Availability is a property of a seat at a specific screening, so storing it on `Seat` would mix static layout with per-show state and make every show share one flag.

**Q: How do you guarantee no double booking?**
Every change to a show's seat state goes through that show's lock, and the check of all requested seats plus the writing of all locks happen in one synchronized step. In a database the equivalent is a conditional update or a unique constraint on show and seat.

**Q: How do expired holds become available again?**
Each lock stores its expiry instant, and every availability check treats a lock whose expiry is not after "now" as absent. A cleanup job can delete old locks, but correctness never depends on it.

**Q: What is the exact order inside `pay`, and why?**
Check the hold is alive, charge, re-check the hold while converting it to a booking, and refund if that re-check fails. The first check avoids pointless charges; the re-check catches holds that expired during payment; the refund keeps money and seats consistent.

**Q: Why is the price computed when the hold is created rather than at payment?**
The user should pay the price they were shown. Storing the amount on the `Booking` at hold time means a pricing change or surge during the five-minute hold cannot change it, and the pricing strategy is consulted exactly once per seat.

**Q: Follow-up: two users select the same seat in the same millisecond. What happens?**
Both requests reach `Show.tryLock`. One enters the monitor first, finds the seat free and locks it; the second then sees a live lock owned by someone else and is refused. Neither sees a half-written state, because the check and the write are inside one synchronized block.

**Q: Follow-up: the payment provider charged the user, but your server crashed before confirming. How do you recover?**
Record the payment attempt with the booking id before calling the provider. On restart, or from a reconciliation job, query the provider by booking id; if charged and the hold is still valid, confirm, otherwise refund. The booking id doubles as the idempotency key, so a retried charge is not taken twice.

**Q: Follow-up: how would you scale to a national release with thousands of shows?**
Partition by show: all seat writes for one show go to one place, either a shard owning that show or rows keyed by show id in a database. The catalogue and seat maps are read-heavy and can be cached; only the hold step needs to be strongly consistent.

## Practice

Add cancellation of confirmed bookings with a refund that depends on how long before the show the user cancels: 100% at 24 hours or more, 50% from 2 to 24 hours, nothing under 2 hours, and refused once the show has started. Cancelling twice must not refund twice. Cancelled seats go back on sale. Time must be testable without waiting.

**Hint:** Put the percentage in a `CancellationPolicy` strategy that takes a `Duration`, compute that duration from an injected `Clock`, and mark the booking cancelled in the same synchronized step that computes the refund.

<details>
<summary>Show solution</summary>

`TieredCancellation` maps the time left to a percentage, and `CancellationService` applies it once per booking. The second cancel of BK1 returns zero because the flag is checked first. The clock moves forward between calls so each tier is exercised, and the last call arrives after the start time and is refused.

```java
import java.time.*;
import java.util.*;

interface CancellationPolicy {
    /** Percentage of the amount refunded when cancelling `before` the show starts. */
    int refundPercent(Duration before);
}

class TieredCancellation implements CancellationPolicy {
    public int refundPercent(Duration before) {
        if (before.compareTo(Duration.ofHours(24)) >= 0) return 100;
        if (before.compareTo(Duration.ofHours(2)) >= 0) return 50;
        return 0;
    }
}

class Booking {
    final String id; final long amount; final LocalDateTime showStart; final List<String> seats;
    boolean cancelled;
    Booking(String id, long amount, LocalDateTime showStart, String... seats) {
        this.id = id; this.amount = amount; this.showStart = showStart; this.seats = Arrays.asList(seats);
    }
}

class CancellationService {
    private final Clock clock;
    private final CancellationPolicy policy;
    private final Set<String> freedSeats = new TreeSet<>();
    CancellationService(Clock clock, CancellationPolicy policy) { this.clock = clock; this.policy = policy; }

    synchronized String cancel(Booking b) {
        if (b.cancelled) return b.id + " already cancelled, refund 0";      // idempotent
        LocalDateTime now = LocalDateTime.now(clock);
        if (!now.isBefore(b.showStart)) return b.id + " refused: show has started";
        Duration before = Duration.between(now, b.showStart);
        long refund = b.amount * policy.refundPercent(before) / 100;
        b.cancelled = true;
        freedSeats.addAll(b.seats);                                        // back on sale
        return b.id + " cancelled " + before.toHours() + "h" + before.toMinutes() % 60 + "m before, refund " + refund + " of " + b.amount;
    }
    synchronized Set<String> freedSeats() { return freedSeats; }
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
    public static void main(String[] args) {
        LocalDateTime show = LocalDateTime.of(2026, 3, 7, 19, 0);
        MutableClock clock = new MutableClock(Instant.parse("2026-03-05T12:00:00Z"));
        CancellationService svc = new CancellationService(clock, new TieredCancellation());
        Booking b1 = new Booking("BK1", 700, show, "A1", "A2");
        Booking b2 = new Booking("BK2", 960, show, "R1", "C3");
        Booking b3 = new Booking("BK3", 400, show, "C1", "C2");
        Booking b4 = new Booking("BK4", 350, show, "A3");

        System.out.println(svc.cancel(b1));           // 55h before: full refund
        System.out.println(svc.cancel(b1));           // retried: no second refund
        clock.advance(Duration.ofHours(49));          // now 2026-03-07 13:00
        System.out.println(svc.cancel(b2));           // 6h before: half
        clock.advance(Duration.ofMinutes(5 * 60 + 30));
        System.out.println(svc.cancel(b3));           // 30 min before: nothing
        clock.advance(Duration.ofHours(1));
        System.out.println(svc.cancel(b4));           // after the start
        System.out.println("seats back on sale " + svc.freedSeats());
    }
}
```

```output
BK1 cancelled 55h0m before, refund 700 of 700
BK1 already cancelled, refund 0
BK2 cancelled 6h0m before, refund 480 of 960
BK3 cancelled 0h30m before, refund 0 of 400
BK4 refused: show has started
seats back on sale [A1, A2, C1, C2, C3, R1]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Simple catalogue plus one contended resource: the seat at a show |
| Seat state | Lives in `Show`, not `Seat`: booked set plus expiring locks |
| Hold | All-or-nothing, one atomic step per show, 5-minute expiry |
| Expiry | Stored on the lock and checked lazily against an injected `Clock` |
| Pay order | Check hold, charge, re-check and confirm, refund on failure |
| Failures | Decline releases at once; expired hold never charged |
| Pricing | `PricingStrategy`, price fixed at hold time |
| Scale | Lock or shard per show; never a global lock |

## Quiz

```quiz
[
  {"q": "A user requests seats A2 and A3; A2 is held by someone else. What should happen?", "options": ["Lock A3 and report A2 as unavailable", "Refuse the whole request and lock nothing", "Queue the user for A2", "Lock both and let payment decide"], "answer": 1, "why": "Seats chosen together are held all or nothing, so a partial overlap changes no state."},
  {"q": "Where should 'is seat E7 free?' be stored?", "options": ["On the Seat object", "On the Screen", "On the Movie", "On the Show"], "answer": 3, "why": "Availability belongs to a seat at a particular screening; the physical seat is shared by many shows."},
  {"q": "The payment succeeded, but the hold expired during payment. What does the design do?", "options": ["Refund and mark the booking expired", "Confirm anyway, since the user paid", "Keep the money and ask the user to pick new seats", "Retry the charge"], "answer": 0, "why": "confirm re-checks the hold; if it has lapsed the seats may belong to someone else, so the charge is refunded."},
  {"q": "Why does the design not need a cleanup job for correctness?", "options": ["Locks are deleted by the payment gateway", "Holds never expire", "Every check compares the lock's expiry with the clock, so expired locks are ignored", "The JVM garbage-collects expired locks"], "answer": 2, "why": "Lazy expiry makes availability correct even if no cleanup ever runs; cleanup only frees memory."},
  {"q": "What is the main cost of a single lock around the whole BookingService?", "options": ["It allows double booking", "Buyers of unrelated shows wait for each other", "It makes pricing incorrect", "It cannot be used with a Clock"], "answer": 1, "why": "A global lock is correct but serializes all shows; locking per show keeps unrelated sales independent."}
]
```
