---
title: Design a Hotel Management System
importance: Medium
minutes: 27
summary: Rooms booked by date range with a half-open overlap check under a per-room lock, a Reservation state machine from Booked to CheckedOut, an itemised bill with add-on charges and tax, and cancellation fees as a swappable policy.
---

> **In one line:** A hotel system is a calendar problem wearing a lifecycle: the core is "no two active reservations for one room may overlap", checked and written atomically per room, and everything else (check-in, extras, billing, cancellation fees) hangs off a small Reservation state machine.

> **Analogy:** Picture the front desk's big paper planner, one row per room and one column per night. A booking is a pencil bar across a row, and the clerk only draws it after looking along that row to see the nights are blank. When a guest cancels, the bar is erased and the cancellation terms printed on the confirmation decide what they pay. The analogy breaks with two clerks at once: on paper they see each other, while two threads both see blank nights and both draw unless one waits.

"Design a hotel management system. Guests search for a room type for some dates, book it, check in, charge things to the room, and check out with a bill. They can also cancel." The shape of the problem is **interval booking plus a lifecycle**. Unlike [Design a Movie Ticket Booking System](#design-movie-ticket-booking), where a seat is sold for one show, a room is sold for a range of nights and carries many future reservations, so availability is an interval-overlap question. The interviewer wants a correct overlap rule (checkout day free for the next guest), a reservation that refuses actions invalid in its state, and a booking path two concurrent guests cannot both win.

## Requirements

### Clarifying questions

1. **Does the guest book a specific room or a room type?** A room type; the system picks a free room of that type. Assume three types: Standard, Deluxe, Suite, each with a nightly rate.
2. **How are dates counted?** By nights. A stay from the 10th to the 13th is three nights, and the room is free again for someone arriving on the 13th. Assume a half-open range `[checkIn, checkOut)`.
3. **Can a guest check in early or after the stay is over?** No. Check-in is allowed from the check-in date up to the night before checkout.
4. **What can be charged to the room?** Any add-on (minibar, room service, spa) while the guest is checked in, and nothing after checkout.
5. **How is the bill computed?** Nights times the nightly rate, plus add-ons, plus 12% tax on the total, rounded to the paisa. Money is `long` paise.
6. **What cancellation policies exist?** Flexible (free until two days before check-in, otherwise the first night) and Non-refundable (the whole room charge). The policy is chosen at booking time and can differ per reservation.
7. **Is overbooking allowed?** No. Real hotels overbook a few percent on purpose; we treat that as a follow-up.
8. **How many front desks and channels?** Several at once (desk, website, partner sites), so two bookings for the last room can arrive together.

> **Interview tip:** Say the half-open interval out loud and draw it. "Asha leaves on the 13th, Ben arrives on the 13th, both are fine" is the test case that catches `<=` versus `<` in half of all overlap checks.

### Functional

- Add rooms with a type; search how many rooms of a type are free for a date range.
- Book a room type for a date range with a cancellation policy; get a reservation id.
- Refuse a booking when no room of that type is free for every night of the range.
- Check in (on or after the check-in date), add charges while checked in, check out with an itemised invoice.
- Cancel a booked reservation, apply its policy's fee, and free the room's nights.
- Refuse any action that does not fit the reservation's current state.

### Non-functional

- **No double booking:** two active reservations of one room never overlap, even under concurrent requests.
- **Deterministic time:** "today" comes from an injected `Clock`, so check-in rules and cancellation fees are testable.
- **Exact money:** `long` paise, one explicit rounding step for tax.
- **Extensibility:** new cancellation policies, rate plans and room types without touching the booking flow.

### Out of scope

Payments and deposits, guest profiles and loyalty, housekeeping, room upgrades, group bookings, channel manager sync, multiple hotels and time zones. The guest is a name.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Hotel` | Facade: owns rooms and reservations, picks a room, reads the clock | `book`, `available`, `checkIn`, `addCharge`, `checkOut`, `cancel` |
| `Room` | One physical room and its held date ranges; the atomic overlap check lives here | `tryHold`, `isFree`, `release` |
| `RoomType` | Enum of types with their nightly rate | `nightlyRate` |
| `DateRange` | Immutable half-open range of nights | `nights`, `overlaps` |
| `Reservation` | Context of the lifecycle: guest, room, range, policy, extras, invoice | `checkIn`, `addCharge`, `checkOut`, `cancel`, `buildInvoice` |
| `ReservationState` | Interface: what each action means now; defaults refuse | `checkIn`, `addCharge`, `checkOut`, `cancel` |
| `BookedState`, `CheckedInState`, `CheckedOutState`, `CancelledState` | The four phases | the actions they allow |
| `CancellationPolicy` | Strategy: fee kept on cancellation | `fee` |
| `FlexiblePolicy`, `NonRefundablePolicy` | Concrete policies | `fee` |
| `Charge` | Immutable add-on line | fields only |
| `Invoice` | Itemised bill with subtotal, tax and total | `line` |

**Relationships.** `Hotel` **composes** its `Room`s and its `Reservation`s; neither exists outside the hotel. A `Reservation` has an **association** with one `Room` (the room outlives any one stay) and with its `CancellationPolicy`, which is shared by many reservations, and it **composes** its `Charge` list and its `Invoice`. `Reservation` holds exactly one current `ReservationState`. `DateRange` and `Charge` are immutable [value objects](#value-objects-vs-entities).

## Class diagram

```mermaid
classDiagram
    class Hotel {
        -Map rooms
        -Map reservations
        -Clock clock
        +book(String guest, RoomType type, DateRange range, CancellationPolicy policy) Reservation
        +available(RoomType type, DateRange range) int
        +checkIn(String id)
        +addCharge(String id, String item, long amount)
        +checkOut(String id) Invoice
        +cancel(String id) long
    }
    class Room {
        +String number
        +RoomType type
        -List held
        +tryHold(DateRange range) boolean
        +isFree(DateRange range) boolean
        +release(DateRange range)
    }
    class RoomType {
        <<enumeration>>
        STANDARD
        DELUXE
        SUITE
    }
    class DateRange {
        +LocalDate checkIn
        +LocalDate checkOut
        +nights() long
        +overlaps(DateRange o) boolean
    }
    class Reservation {
        +String id
        +String guest
        -ReservationState state
        +checkIn(LocalDate today)
        +addCharge(Charge c)
        +checkOut() Invoice
        +cancel(LocalDate today) long
        +roomCharge() long
    }
    class ReservationState {
        <<interface>>
        +checkIn(Reservation r, LocalDate today) ReservationState
        +addCharge(Reservation r, Charge c) ReservationState
        +checkOut(Reservation r) ReservationState
        +cancel(Reservation r, LocalDate today) ReservationState
    }
    class BookedState
    class CheckedInState
    class CheckedOutState
    class CancelledState
    class CancellationPolicy {
        <<interface>>
        +fee(Reservation r, LocalDate today) long
    }
    class FlexiblePolicy
    class NonRefundablePolicy
    class Charge {
        +String item
        +long amount
    }
    class Invoice {
        +long subtotal
        +long tax
        +long total
    }
    Hotel *-- Room
    Hotel *-- Reservation
    Room --> RoomType
    Room ..> DateRange
    Reservation --> Room
    Reservation --> DateRange
    Reservation --> ReservationState : current
    Reservation --> CancellationPolicy
    Reservation *-- Charge
    Reservation *-- Invoice
    ReservationState <|.. BookedState
    ReservationState <|.. CheckedInState
    ReservationState <|.. CheckedOutState
    ReservationState <|.. CancelledState
    CancellationPolicy <|.. FlexiblePolicy
    CancellationPolicy <|.. NonRefundablePolicy
```

## Patterns and why

**State, in `ReservationState` with `BookedState`, `CheckedInState`, `CheckedOutState` and `CancelledState`.** The same four actions mean different things over a stay: adding a minibar charge is normal when checked in and nonsense after checkout; cancelling is allowed only before arrival. The interface's default methods throw a uniform "cannot X when Y", so each state overrides only what it allows and the terminal states are one line each. Adding a `NoShowState` later is a new class plus one transition, not a new `if` in every method (**Open/Closed**). See [State](#state).

**Strategy, in `CancellationPolicy`.** The fee rule varies per reservation (rate plans differ in what they promise), changes with marketing whims, and must be testable without a full booking flow. `BookedState.cancel` asks the policy for a fee and does not know which policy it holds. This is **Dependency Inversion**: the lifecycle depends on the abstraction, the commercial rule plugs in. See [Strategy](#strategy).

**Monitor per room, in `Room.tryHold`.** Not a GoF pattern but the decision that makes the system correct. The room is the natural unit of contention, so it owns both its held ranges and the lock that protects them. Booking room 201 never blocks booking room 301.

**Facade, in `Hotel`.** Front desk and website call one object; room choice and the clock stay inside. See [Facade](#facade).

**Deliberately not used: a per-night inventory table.** Large systems keep a free-room count per type per night, which makes search fast but is a second structure to keep in step with the rooms. With a few hundred rooms, scanning each room's held ranges is cheap and leaves one source of truth.

> **Key insight:** The overlap check and the insert must be one atomic step, and the lock should be on the thing that can be double-booked: the room, not the hotel and not the reservation.

## Key flow

```mermaid
sequenceDiagram
    actor Guest
    participant H as Hotel
    participant R201 as Room
    participant Res as Reservation
    participant St as ReservationState
    Guest->>H: book("Asha", DELUXE, 10th..13th, Flexible)
    H->>R201: tryHold(10th..13th)
    R201-->>H: true (no overlap, range stored)
    H->>Res: new Reservation("R1", room 201)
    H-->>Guest: R1
    Guest->>H: checkIn("R1") on the 10th
    H->>Res: checkIn(today)
    Res->>St: BookedState.checkIn
    St-->>Res: CheckedInState
    Guest->>H: addCharge("R1", minibar, 850.00)
    H->>Res: addCharge(Charge minibar)
    Res->>St: CheckedInState.addCharge
    St-->>Res: CheckedInState (charge in extras)
    Guest->>H: addCharge("R1", room service, 1200.00)
    H->>Res: addCharge(Charge room service)
    Res->>St: CheckedInState.addCharge
    St-->>Res: CheckedInState (charge in extras)
    Guest->>H: checkOut("R1") on the 13th
    H->>Res: checkOut()
    Res->>St: CheckedInState.checkOut
    St->>Res: buildInvoice()
    St-->>Res: CheckedOutState
    H-->>Guest: Invoice 20776.00
```

`Hotel.book` walks the rooms of the requested type and asks each to `tryHold` the range. The first room whose held ranges do not overlap stores the range under its own lock and returns `true`; only then is a reservation id issued, so failed attempts burn no ids. Check-in and checkout go through the current state, which returns the next state or throws a refusal; the invoice is built at checkout from the room charge and the extras.

## Code

One file, the whole design. The scenario covers an overlapping booking that is refused, a back-to-back booking on the checkout day, an invalid range, free and paid cancellations, a cancelled room becoming bookable again, a check-in one day early, a charge before check-in, an itemised checkout and actions after checkout.

```java
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

// ---- Value objects ----
enum RoomType {
    STANDARD(350000), DELUXE(550000), SUITE(900000);   // nightly rate in paise
    final long nightlyRate;
    RoomType(long nightlyRate) { this.nightlyRate = nightlyRate; }
}

final class DateRange {
    final LocalDate checkIn, checkOut;   // half-open [checkIn, checkOut): checkout day is free again
    DateRange(LocalDate checkIn, LocalDate checkOut) {
        if (!checkOut.isAfter(checkIn)) throw new IllegalArgumentException("check-out must be after check-in");
        this.checkIn = checkIn; this.checkOut = checkOut;
    }
    long nights() { return ChronoUnit.DAYS.between(checkIn, checkOut); }
    boolean overlaps(DateRange o) { return checkIn.isBefore(o.checkOut) && o.checkIn.isBefore(checkOut); }
    public String toString() { return checkIn + ".." + checkOut; }
}

final class Charge {
    final String item; final long amount;
    Charge(String item, long amount) { this.item = item; this.amount = amount; }
}

final class Money {
    static String fmt(long paise) { return String.format("%d.%02d", paise / 100, paise % 100); }
}

final class Invoice {
    final List<String> lines = new ArrayList<>();
    long subtotal, tax, total;
    void line(String label, long amount) { lines.add(String.format("    %-26s %10s", label, Money.fmt(amount))); }
}

// ---- Room: the one place where overlap is checked ----
class Room {
    final String number; final RoomType type;
    private final List<DateRange> held = new ArrayList<>();   // guarded by this
    Room(String number, RoomType type) { this.number = number; this.type = type; }

    synchronized boolean tryHold(DateRange range) {
        for (DateRange h : held) if (h.overlaps(range)) return false;
        held.add(range);
        return true;
    }
    synchronized boolean isFree(DateRange range) {
        for (DateRange h : held) if (h.overlaps(range)) return false;
        return true;
    }
    synchronized void release(DateRange range) { held.remove(range); }   // identity match
}

// ---- Cancellation policies (Strategy) ----
interface CancellationPolicy {
    String name();
    long fee(Reservation r, LocalDate today);   // amount the hotel keeps
}

class FlexiblePolicy implements CancellationPolicy {
    public String name() { return "Flexible"; }
    public long fee(Reservation r, LocalDate today) {
        long daysBefore = ChronoUnit.DAYS.between(today, r.range.checkIn);
        return daysBefore >= 2 ? 0 : r.room.type.nightlyRate;   // late: first night
    }
}

class NonRefundablePolicy implements CancellationPolicy {
    public String name() { return "NonRefundable"; }
    public long fee(Reservation r, LocalDate today) { return r.roomCharge(); }
}

// ---- Reservation lifecycle (State) ----
interface ReservationState {
    String name();
    default ReservationState checkIn(Reservation r, LocalDate today) { throw refuse("check in"); }
    default ReservationState addCharge(Reservation r, Charge c) { throw refuse("add a charge"); }
    default ReservationState checkOut(Reservation r) { throw refuse("check out"); }
    default ReservationState cancel(Reservation r, LocalDate today) { throw refuse("cancel"); }
    default IllegalStateException refuse(String action) {
        return new IllegalStateException("cannot " + action + " when " + name());
    }
}

class BookedState implements ReservationState {
    public String name() { return "Booked"; }
    public ReservationState checkIn(Reservation r, LocalDate today) {
        if (today.isBefore(r.range.checkIn)) throw new IllegalStateException("too early, check-in is " + r.range.checkIn);
        if (!today.isBefore(r.range.checkOut)) throw new IllegalStateException("stay already over");
        return new CheckedInState();
    }
    public ReservationState cancel(Reservation r, LocalDate today) {
        r.cancellationFee = r.policy.fee(r, today);
        r.room.release(r.range);
        return new CancelledState();
    }
}

class CheckedInState implements ReservationState {
    public String name() { return "CheckedIn"; }
    public ReservationState addCharge(Reservation r, Charge c) { r.extras.add(c); return this; }
    public ReservationState checkOut(Reservation r) { r.invoice = r.buildInvoice(); return new CheckedOutState(); }
}

class CheckedOutState implements ReservationState { public String name() { return "CheckedOut"; } }
class CancelledState implements ReservationState { public String name() { return "Cancelled"; } }

class Reservation {
    static final long TAX_PERCENT = 12;
    final String id, guest; final Room room; final DateRange range; final CancellationPolicy policy;
    final List<Charge> extras = new ArrayList<>();
    long cancellationFee; Invoice invoice;
    private ReservationState state = new BookedState();

    Reservation(String id, String guest, Room room, DateRange range, CancellationPolicy policy) {
        this.id = id; this.guest = guest; this.room = room; this.range = range; this.policy = policy;
    }
    synchronized void checkIn(LocalDate today) { state = state.checkIn(this, today); }
    synchronized void addCharge(Charge c) { state = state.addCharge(this, c); }
    synchronized Invoice checkOut() { state = state.checkOut(this); return invoice; }
    synchronized long cancel(LocalDate today) { state = state.cancel(this, today); return cancellationFee; }
    synchronized String status() { return state.name(); }

    long roomCharge() { return range.nights() * room.type.nightlyRate; }
    Invoice buildInvoice() {
        Invoice inv = new Invoice();
        inv.line(range.nights() + " nights " + room.type + " " + room.number, roomCharge());
        inv.subtotal = roomCharge();
        for (Charge c : extras) { inv.line(c.item, c.amount); inv.subtotal += c.amount; }
        inv.tax = (inv.subtotal * TAX_PERCENT + 50) / 100;   // rounded to the paisa
        inv.total = inv.subtotal + inv.tax;
        inv.line("tax " + TAX_PERCENT + "%", inv.tax);
        inv.line("TOTAL", inv.total);
        return inv;
    }
}

// ---- Facade ----
class Hotel {
    private final Map<RoomType, List<Room>> rooms = new EnumMap<>(RoomType.class);
    private final Map<String, Reservation> reservations = new HashMap<>();
    private final Clock clock;
    private final AtomicInteger seq = new AtomicInteger();
    Hotel(Clock clock) { this.clock = clock; for (RoomType t : RoomType.values()) rooms.put(t, new ArrayList<Room>()); }

    void addRoom(String number, RoomType type) { rooms.get(type).add(new Room(number, type)); }
    LocalDate today() { return LocalDate.now(clock); }

    int available(RoomType type, DateRange range) {
        int n = 0;
        for (Room r : rooms.get(type)) if (r.isFree(range)) n++;
        return n;
    }

    Reservation book(String guest, RoomType type, DateRange range, CancellationPolicy policy) {
        if (range.checkIn.isBefore(today())) throw new IllegalArgumentException("check-in is in the past");
        for (Room room : rooms.get(type)) {
            if (room.tryHold(range)) {                       // atomic per room
                Reservation r = new Reservation("R" + seq.incrementAndGet(), guest, room, range, policy);
                synchronized (reservations) { reservations.put(r.id, r); }
                return r;
            }
        }
        throw new IllegalStateException("no " + type + " free for " + range);
    }

    Reservation get(String id) {
        synchronized (reservations) {
            Reservation r = reservations.get(id);
            if (r == null) throw new IllegalArgumentException("unknown reservation " + id);
            return r;
        }
    }
    void checkIn(String id) { get(id).checkIn(today()); }
    void addCharge(String id, String item, long amount) { get(id).addCharge(new Charge(item, amount)); }
    Invoice checkOut(String id) { return get(id).checkOut(); }
    long cancel(String id) { return get(id).cancel(today()); }
}

class MutableClock extends Clock {
    private Instant now;
    MutableClock(String isoDate) { now = Instant.parse(isoDate + "T10:00:00Z"); }
    void setDate(String isoDate) { now = Instant.parse(isoDate + "T10:00:00Z"); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

public class Main {
    static DateRange stay(String in, String out) { return new DateRange(LocalDate.parse(in), LocalDate.parse(out)); }

    interface Step { String run(); }
    static void attempt(String label, Step step) {
        try { System.out.println(label + " -> " + step.run()); }
        catch (RuntimeException e) { System.out.println(label + " -> refused: " + e.getMessage()); }
    }

    public static void main(String[] args) {
        MutableClock clock = new MutableClock("2026-03-01");
        Hotel hotel = new Hotel(clock);
        hotel.addRoom("101", RoomType.STANDARD); hotel.addRoom("102", RoomType.STANDARD);
        hotel.addRoom("201", RoomType.DELUXE);   hotel.addRoom("301", RoomType.SUITE);
        CancellationPolicy flexible = new FlexiblePolicy(), nonRefundable = new NonRefundablePolicy();

        System.out.println("== today " + hotel.today());
        attempt("Asha DELUXE 03-10..03-13", () -> describe(hotel.book("Asha", RoomType.DELUXE, stay("2026-03-10", "2026-03-13"), flexible)));
        attempt("Ben  DELUXE 03-12..03-14", () -> describe(hotel.book("Ben", RoomType.DELUXE, stay("2026-03-12", "2026-03-14"), flexible)));
        attempt("Ben  DELUXE 03-13..03-15", () -> describe(hotel.book("Ben", RoomType.DELUXE, stay("2026-03-13", "2026-03-15"), flexible)));
        attempt("Chen SUITE  03-10..03-12", () -> describe(hotel.book("Chen", RoomType.SUITE, stay("2026-03-10", "2026-03-12"), nonRefundable)));
        attempt("Dev  STANDARD 03-05..03-05", () -> describe(hotel.book("Dev", RoomType.STANDARD, stay("2026-03-05", "2026-03-05"), flexible)));
        System.out.println("free DELUXE 03-12..03-13: " + hotel.available(RoomType.DELUXE, stay("2026-03-12", "2026-03-13"))
                + ", free STANDARD: " + hotel.available(RoomType.STANDARD, stay("2026-03-12", "2026-03-13")));

        attempt("cancel R2 (Flexible, 12 days ahead)", () -> "fee " + Money.fmt(hotel.cancel("R2")));
        attempt("cancel R3 (NonRefundable)", () -> "fee " + Money.fmt(hotel.cancel("R3")));
        attempt("cancel R3 again", () -> "fee " + Money.fmt(hotel.cancel("R3")));
        attempt("Ben  DELUXE 03-13..03-14", () -> describe(hotel.book("Ben", RoomType.DELUXE, stay("2026-03-13", "2026-03-14"), flexible)));

        clock.setDate("2026-03-09");
        System.out.println("== today " + hotel.today());
        attempt("check in R1", () -> { hotel.checkIn("R1"); return hotel.get("R1").status(); });
        attempt("minibar on R1", () -> { hotel.addCharge("R1", "minibar", 85000); return "added"; });

        clock.setDate("2026-03-10");
        System.out.println("== today " + hotel.today());
        attempt("check in R1", () -> { hotel.checkIn("R1"); return hotel.get("R1").status(); });
        attempt("minibar on R1", () -> { hotel.addCharge("R1", "minibar", 85000); return "added"; });
        attempt("room service on R1", () -> { hotel.addCharge("R1", "room service", 120000); return "added"; });
        attempt("Dev STANDARD 03-11..03-13", () -> describe(hotel.book("Dev", RoomType.STANDARD, stay("2026-03-11", "2026-03-13"), flexible)));
        attempt("cancel R5 (Flexible, 1 day ahead)", () -> "fee " + Money.fmt(hotel.cancel("R5")));

        clock.setDate("2026-03-13");
        System.out.println("== today " + hotel.today());
        attempt("check out R1", () -> {
            Invoice inv = hotel.checkOut("R1");
            return "invoice\n" + String.join("\n", inv.lines);
        });
        attempt("spa on R1", () -> { hotel.addCharge("R1", "spa", 300000); return "added"; });
        attempt("cancel R1", () -> "fee " + Money.fmt(hotel.cancel("R1")));
    }

    static String describe(Reservation r) { return r.id + " room " + r.room.number + " " + r.range + " (" + r.policy.name() + ")"; }
}
```

```output
== today 2026-03-01
Asha DELUXE 03-10..03-13 -> R1 room 201 2026-03-10..2026-03-13 (Flexible)
Ben  DELUXE 03-12..03-14 -> refused: no DELUXE free for 2026-03-12..2026-03-14
Ben  DELUXE 03-13..03-15 -> R2 room 201 2026-03-13..2026-03-15 (Flexible)
Chen SUITE  03-10..03-12 -> R3 room 301 2026-03-10..2026-03-12 (NonRefundable)
Dev  STANDARD 03-05..03-05 -> refused: check-out must be after check-in
free DELUXE 03-12..03-13: 0, free STANDARD: 2
cancel R2 (Flexible, 12 days ahead) -> fee 0.00
cancel R3 (NonRefundable) -> fee 18000.00
cancel R3 again -> refused: cannot cancel when Cancelled
Ben  DELUXE 03-13..03-14 -> R4 room 201 2026-03-13..2026-03-14 (Flexible)
== today 2026-03-09
check in R1 -> refused: too early, check-in is 2026-03-10
minibar on R1 -> refused: cannot add a charge when Booked
== today 2026-03-10
check in R1 -> CheckedIn
minibar on R1 -> added
room service on R1 -> added
Dev STANDARD 03-11..03-13 -> R5 room 101 2026-03-11..2026-03-13 (Flexible)
cancel R5 (Flexible, 1 day ahead) -> fee 3500.00
== today 2026-03-13
check out R1 -> invoice
    3 nights DELUXE 201          16500.00
    minibar                        850.00
    room service                  1200.00
    tax 12%                       2226.00
    TOTAL                        20776.00
spa on R1 -> refused: cannot add a charge when CheckedOut
cancel R1 -> refused: cannot cancel when CheckedOut
```

Ben's first request (12th to 14th) overlaps Asha's nights of the 12th, so it fails, while 13th to 15th succeeds on the same room because Asha's checkout day is free. Cancelling R2 twelve days ahead under the Flexible policy costs nothing and releases the 13th and 14th, which is why Ben's later request gets room 201 again. Chen's non-refundable suite keeps the full two nights (2 x 9000.00). Dev cancels one day before arrival, inside the two-day window, so the Flexible policy keeps the first night. Tax is one rounding step on the subtotal (`+ 50` rounds half-up).

> **Watch out:** Store the held range in the room before issuing a reservation id, and release exactly that range on cancel. A version that keeps a `boolean occupied` per room, or that frees "the room" rather than "these nights", either blocks all future guests or frees nights that belong to someone else.

## Concurrency and edge cases

The contention point is **the last free room of a type for overlapping nights**. The website and the front desk both call `book`; without coordination both threads read "no overlap", both append their range, and the room is double-booked. `Room.tryHold` is `synchronized`, so the scan and the append happen as one step per room (see [Thread Safety](#thread-safety)). Different rooms have different locks, so the only waiting happens between requests that really compete for one room. `Reservation` methods are synchronized too, so a checkout and a late minibar charge cannot interleave half-way through building the invoice. In a database this becomes an exclusion constraint on (room, date range) or a row lock on the room.

The demo races 12 guests for 2 suites on the same nights, 12 guests for 12 different single nights on one room, and 12 guests for staggered two-night stays on one room, then checks that no room holds overlapping ranges.

```java
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

final class DateRange {
    final LocalDate in, out;
    DateRange(LocalDate in, LocalDate out) { this.in = in; this.out = out; }
    boolean overlaps(DateRange o) { return in.isBefore(o.out) && o.in.isBefore(out); }
}

class Room {
    final String number;
    private final List<DateRange> held = new ArrayList<>();
    Room(String number) { this.number = number; }
    // Check-then-insert as one atomic step, locked per room (not per hotel).
    synchronized boolean tryHold(DateRange r) {
        for (DateRange h : held) if (h.overlaps(r)) return false;
        held.add(r);
        return true;
    }
    synchronized List<DateRange> snapshot() { return new ArrayList<>(held); }
}

public class Main {
    static int race(List<Room> rooms, List<DateRange> requests) throws InterruptedException {
        AtomicInteger booked = new AtomicInteger();
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(requests.size());
        for (DateRange req : requests) {
            pool.submit(() -> {
                start.await();
                for (Room room : rooms) if (room.tryHold(req)) { booked.incrementAndGet(); break; }
                return null;
            });
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        return booked.get();
    }

    static int overlappingPairs(List<Room> rooms) {
        int bad = 0;
        for (Room room : rooms) {
            List<DateRange> h = room.snapshot();
            for (int i = 0; i < h.size(); i++)
                for (int j = i + 1; j < h.size(); j++) if (h.get(i).overlaps(h.get(j))) bad++;
        }
        return bad;
    }

    public static void main(String[] args) throws InterruptedException {
        LocalDate d = LocalDate.parse("2026-03-10");

        List<Room> suites = Arrays.asList(new Room("301"), new Room("302"));
        List<DateRange> same = new ArrayList<>();
        for (int i = 0; i < 12; i++) same.add(new DateRange(d, d.plusDays(2)));
        System.out.println("12 guests want a suite for the same 2 nights, 2 suites exist");
        System.out.println("  booked " + race(suites, same) + ", overlapping pairs " + overlappingPairs(suites));

        List<Room> one = Collections.singletonList(new Room("201"));
        List<DateRange> nights = new ArrayList<>();
        for (int i = 0; i < 12; i++) nights.add(new DateRange(d.plusDays(i), d.plusDays(i + 1)));
        System.out.println("12 guests want room 201 for 12 different single nights");
        System.out.println("  booked " + race(one, nights) + ", overlapping pairs " + overlappingPairs(one));

        List<Room> staggered = Collections.singletonList(new Room("202"));
        List<DateRange> chain = new ArrayList<>();
        for (int i = 0; i < 12; i++) chain.add(new DateRange(d.plusDays(i), d.plusDays(i + 2)));
        int n = race(staggered, chain);
        System.out.println("12 guests want room 202 for 2-night stays starting on consecutive days");
        System.out.println("  booked between 4 and 6? " + (n >= 4 && n <= 6) + ", overlapping pairs " + overlappingPairs(staggered));
    }
}
```

```output
12 guests want a suite for the same 2 nights, 2 suites exist
  booked 2, overlapping pairs 0
12 guests want room 201 for 12 different single nights
  booked 12, overlapping pairs 0
12 guests want room 202 for 2-night stays starting on consecutive days
  booked between 4 and 6? true, overlapping pairs 0
```

Exactly two guests win the suites. Non-overlapping nights all succeed, so the lock does not serialise people who were never in conflict. The staggered case is the honest one: who wins depends on arrival order (between 4 and 6 of the 12 two-night stays fit, depending on which ones land first), so the program prints the range rather than a number, and the invariant (zero overlapping pairs) holds on every run.

Edge cases to mention:

- **Back-to-back stays:** half-open ranges make checkout day free; `overlaps` uses strict `isBefore` on both sides.
- **Zero-night or reversed range:** rejected in the `DateRange` constructor, before any room is touched.
- **Check-in date in the past:** rejected at booking using the injected clock.
- **Early check-in or arriving after the stay ended:** refused by `BookedState.checkIn`.
- **Charge after checkout:** refused by the state; late minibar findings become a separate post-stay invoice in real hotels.
- **Cancelling twice:** the second call hits `CancelledState` and is refused, so the fee is never charged twice.
- **Cancelling exactly two days before:** free under Flexible; state the boundary and test it.
- **Tax rounding:** once on the subtotal, never per line.

## Follow-ups interviewers ask

**1. "Price weekends and long stays differently."** Replace the fixed `nights x rate` in `Reservation.roomCharge` with a `RatePlan` strategy chosen at booking. Nothing else changes; this is the Practice exercise.

**2. "Handle no-shows."** Add a `NoShowState` and a daily job that moves every `BookedState` reservation whose check-in date has passed into it, charging the first night and releasing the remaining nights. Only `BookedState` gains a transition; nothing else changes.

**3. "Allow 5% overbooking for Deluxe."** Move the capacity decision out of the "first free room" loop: booking assigns a *type* allocation counted per night, and a specific room is assigned at check-in. The overbooking limit becomes a policy object consulted under the same lock as the count.

**4. "Add a new cancellation policy: free until 7 days, then 50%."** One new class; `BookedState`, `Hotel` and the other policies are untouched.

```java
class SemiFlexiblePolicy implements CancellationPolicy {
    public String name() { return "SemiFlexible"; }
    public long fee(Reservation r, LocalDate today) {
        long daysBefore = ChronoUnit.DAYS.between(today, r.range.checkIn);
        return daysBefore >= 7 ? 0 : r.roomCharge() / 2;
    }
}
```

**5. "Notify housekeeping when a guest checks out."** An [Observer](#observer): `Reservation` publishes a `checkedOut` event after the state change, and a housekeeping listener queues the room. States stay unaware of listeners.

**6. "Room upgrade at check-in."** `CheckedInState.moveTo(Room other)` holds the new room's range first, then releases the old one, so the guest is never roomless.

**7. "Search should be fast across 2,000 rooms."** Index each room's ranges in a `TreeMap` keyed by start date, so the overlap check is a `floorEntry` plus `ceilingEntry` instead of a scan.

## Common mistakes

- **Closed intervals.** Treating checkout day as occupied blocks every back-to-back stay. Fix: half-open `[checkIn, checkOut)` and strict comparisons.
- **A single `isAvailable` flag on the room.** A room has many future bookings; a flag can represent only one. Fix: a list (or tree) of held ranges per room.
- **Check, then book, in two calls.** `if (room.isFree(r)) room.add(r)` from the caller races. Fix: one `tryHold` that checks and inserts under the room's lock.
- **Locking the whole hotel.** Correct but serialises every booking in the building. Fix: lock per room.
- **Status as a string with `if` chains in every method.** Fix: State objects whose defaults refuse, so a new phase is a new class.
- **Hard-coding the cancellation rule in `cancel`.** Fix: a `CancellationPolicy` chosen at booking and stored on the reservation, so changing the rules later does not rewrite old bookings' terms.

## Interview questions

**Q: How do you decide whether two stays conflict?**
With half-open ranges `[in, out)` two stays overlap exactly when `a.in < b.out` and `b.in < a.out`. Checkout day is therefore free for the next arrival. Testing the back-to-back case explicitly is the quickest way to show the boundary is right.

**Q: Where does the lock live, and why there?**
On the `Room`, around the check-and-insert of its held ranges. The room is the thing that can be double-booked, so its lock serialises exactly the conflicting requests and nothing else. A hotel-wide lock would be correct but would queue unrelated bookings behind each other.

**Q: Why model the reservation lifecycle as State objects?**
The valid actions change sharply between phases, and the invalid ones must be refused consistently. With State, each phase lists only what it allows and the defaults refuse; adding no-show or early checkout is a new class rather than edits scattered across every method.

**Q: Why is the cancellation policy stored on the reservation instead of read from hotel settings at cancel time?**
The policy is part of what the guest bought. If the hotel tightens its rules next month, a booking made under the old terms must still be cancelled under them. Storing the strategy object (or its id) on the reservation freezes the terms at booking time.

**Q: How do you keep the bill exact?**
All amounts are `long` paise and tax is computed once on the subtotal with explicit half-up rounding. Floating point leaks rounding errors onto the invoice, and per-line rounding makes the lines disagree with the total.

**Q: Follow-up: the same room is booked from the website and the front desk at the same instant. What happens?**
Both calls reach `Room.tryHold`, which is synchronized. The first thread scans, finds no overlap and appends its range; the second then scans, sees that range and returns `false`, so `Hotel.book` moves on to the next room of the type or reports none free. In a database the same guarantee comes from an exclusion constraint or a row lock on the room.

**Q: Follow-up: how would you support overbooking?**
Separate selling from room assignment: count sold rooms per type per night against capacity times an overbooking factor, and assign physical rooms at check-in. The limit is a policy, and walked guests (those who arrive to no room) need a compensation flow, which is why many interviewers accept "out of scope, but here is where it plugs in".

**Q: Follow-up: how would you make check-in rules testable?**
Inject a `java.time.Clock` and derive "today" from it. Tests set the clock to the day before arrival, the arrival day and checkout day, and assert each answer without depending on the machine's date.

## Practice

Add rate plans. A plain plan charges the nightly rate for every night. A seasonal plan adds 25% for Friday and Saturday nights (a night is named by the date you go to sleep) and then takes 10% off the whole stay when it is 7 nights or longer. The plans must be composable so marketing can mix rules without new classes for every combination.

**Hint:** Make `RatePlan` a strategy, and build the seasonal plan by wrapping a base plan in small decorators that each adjust the total.

<details>
<summary>Show solution</summary>

`FlatRate` is the base strategy, and `WeekendSurcharge` and `LongStayDiscount` each wrap another `RatePlan`, so the order of wrapping is the order the rules apply: surcharge first, then the discount on the surcharged total. This is the [Decorator](#decorator) pattern applied to a strategy. `Reservation.roomCharge` would call `ratePlan.price(type, checkIn, checkOut)` instead of multiplying.

```java
import java.time.*;
import java.util.*;

enum RoomType {
    STANDARD(350000), DELUXE(550000);
    final long nightlyRate;   // paise
    RoomType(long r) { nightlyRate = r; }
}

interface RatePlan {
    String name();
    long price(RoomType type, LocalDate checkIn, LocalDate checkOut);
}

// Flat: every night costs the base rate.
class FlatRate implements RatePlan {
    public String name() { return "Flat"; }
    public long price(RoomType type, LocalDate in, LocalDate out) {
        long total = 0;
        for (LocalDate n = in; n.isBefore(out); n = n.plusDays(1)) total += type.nightlyRate;
        return total;
    }
}

// Friday and Saturday nights cost 25% more. A night is named by the date you go to sleep.
class WeekendSurcharge implements RatePlan {
    private final RatePlan base;
    WeekendSurcharge(RatePlan base) { this.base = base; }
    public String name() { return base.name() + "+Weekend"; }
    public long price(RoomType type, LocalDate in, LocalDate out) {
        long total = base.price(type, in, out);
        for (LocalDate n = in; n.isBefore(out); n = n.plusDays(1)) {
            DayOfWeek d = n.getDayOfWeek();
            if (d == DayOfWeek.FRIDAY || d == DayOfWeek.SATURDAY) total += type.nightlyRate * 25 / 100;
        }
        return total;
    }
}

// 10% off the whole stay from the 7th night, applied after any surcharge.
class LongStayDiscount implements RatePlan {
    private final RatePlan base;
    LongStayDiscount(RatePlan base) { this.base = base; }
    public String name() { return base.name() + "+LongStay"; }
    public long price(RoomType type, LocalDate in, LocalDate out) {
        long total = base.price(type, in, out);
        long nights = Duration.between(in.atStartOfDay(), out.atStartOfDay()).toDays();
        return nights >= 7 ? total - total / 10 : total;
    }
}

public class Main {
    static String fmt(long p) { return String.format("%d.%02d", p / 100, p % 100); }

    public static void main(String[] args) {
        RatePlan flat = new FlatRate();
        RatePlan seasonal = new LongStayDiscount(new WeekendSurcharge(flat));
        LocalDate mon = LocalDate.parse("2026-03-09");   // a Monday
        String[][] stays = {
            {"Mon-Thu, 3 nights", "2026-03-09", "2026-03-12"},
            {"Thu-Sun, 3 nights", "2026-03-12", "2026-03-15"},
            {"Mon-Mon, 7 nights", "2026-03-09", "2026-03-16"},
        };
        System.out.println("2026-03-09 is a " + mon.getDayOfWeek());
        for (String[] s : stays) {
            LocalDate in = LocalDate.parse(s[1]), out = LocalDate.parse(s[2]);
            System.out.printf("%-18s %-8s %s=%10s  %s=%10s%n", s[0], RoomType.DELUXE,
                    flat.name(), fmt(flat.price(RoomType.DELUXE, in, out)),
                    seasonal.name(), fmt(seasonal.price(RoomType.DELUXE, in, out)));
        }
    }
}
```

```output
2026-03-09 is a MONDAY
Mon-Thu, 3 nights  DELUXE   Flat=  16500.00  Flat+Weekend+LongStay=  16500.00
Thu-Sun, 3 nights  DELUXE   Flat=  16500.00  Flat+Weekend+LongStay=  19250.00
Mon-Mon, 7 nights  DELUXE   Flat=  38500.00  Flat+Weekend+LongStay=  37125.00
```

Thursday to Sunday includes Friday and Saturday nights (+2 x 1375.00); the seven-night stay gets that surcharge and then 10% off 41250.00.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Interval booking per room plus a reservation lifecycle |
| Overlap | Half-open `[in, out)`; `a.in < b.out && b.in < a.out` |
| Atomic step | `Room.tryHold`: scan and insert under the room's lock |
| Lifecycle | Booked, CheckedIn, CheckedOut, Cancelled; defaults refuse |
| Cancellation | Strategy stored on the reservation at booking time |
| Billing | `long` paise, extras while checked in, one tax rounding |
| Time | Injected `Clock` for check-in and fee rules |
| Not used | Per-night inventory table, until search is the hot path |

## Quiz

```quiz
[
  {"q": "Asha stays 10th to 13th. Which new stay in the same room is allowed with half-open ranges?", "options": ["12th to 14th", "11th to 12th", "13th to 15th", "9th to 11th"], "answer": 2, "why": "Asha's range excludes the 13th, so a stay starting on the 13th does not overlap."},
  {"q": "Where should the lock that prevents double booking live?", "options": ["On the Room, around check-and-insert of its held ranges", "On each Reservation", "On the CancellationPolicy", "Nowhere; use a volatile flag"], "answer": 0, "why": "The room is what can be double-booked, so its lock serialises exactly the conflicting requests."},
  {"q": "A guest tries to add a spa charge after checkout. Which class refuses it?", "options": ["Hotel, with an if on a status string", "Invoice", "Room", "CheckedOutState, through the interface's default method"], "answer": 3, "why": "The terminal state does not override addCharge, so the refusing default applies."},
  {"q": "Why is the cancellation policy stored on each reservation?", "options": ["To save memory", "So the terms the guest bought are applied even if hotel rules change later", "Because Strategy objects cannot be shared", "So the room can be released earlier"], "answer": 1, "why": "Terms are part of the contract made at booking time."},
  {"q": "Twelve guests race for two suites on the same nights with a synchronized tryHold per room. How many bookings succeed?", "options": ["Between 2 and 12 depending on timing", "1", "Exactly 2", "0, because of deadlock"], "answer": 2, "why": "Each room's check-and-insert is atomic, so each suite accepts exactly one of the overlapping requests."}
]
```
