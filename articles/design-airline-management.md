---
title: Design an Airline Management System
importance: Medium
minutes: 27
summary: Flights versus dated flight instances, an aircraft seat map shared across departures, fare classes that carry their own refund rules, all-or-nothing cabin inventory for a party, seat selection as a separate atomic step, and cancellation with time-based refunds.
---

> **In one line:** An airline system separates the schedule (flight AI505 every morning) from the thing actually sold (AI505 on 1 April), and on that dated instance it keeps two counters in step under one lock: seats sold per cabin, sold all-or-nothing for a party, and specific seats claimed one by one.

> **Analogy:** A flight is a timetable line in the airline's brochure; the flight instance is the paper manifest for one morning's departure. The agent first writes "3 passengers, economy" on the manifest if the cabin has room, then, separately, pencils names onto the seat chart. The analogy breaks at the busiest moment: thousands of agents and websites write to the same manifest at once, so "is there room?" and "write it down" must happen as one step or the manifest says 13 passengers in a 12-seat cabin.

"Design an airline management system. Customers search flights, book one or more passengers in a fare class, choose seats, and cancel with a refund that depends on the fare." The shape is **inventory with two levels of granularity**. Selling is per cabin (a fare class sells economy seats, not seat 12C), while seat selection is per seat and can happen later, or never. Compared with [Design a Movie Ticket Booking System](#design-movie-ticket-booking), where the customer picks the seat as the act of buying, an airline sells capacity first and assigns seats second, and the fare bought decides the refund. A strong answer models `Flight` and `FlightInstance` separately, keeps the cabin count and the seat chart consistent under concurrency, and attaches refund rules to fare classes as strategies.

## Requirements

### Clarifying questions

1. **What is sold: a seat or a place in a cabin?** A place in a cabin under a fare class. Seat choice is optional and can come later. Assume two cabins, Business and Economy.
2. **Can one booking hold several passengers?** Yes; a booking (PNR) is one fare class for a party, sold all or nothing. A family of five is never split across "confirmed" and "refused".
3. **Which fare classes?** Economy Saver, Economy Flex and Business Flex, each with a price per passenger and a refund rule.
4. **What are the refund rules?** Saver: 25% back if cancelled 7 or more days before departure, otherwise nothing. Flex: full refund minus 1500.00 per passenger until 2 hours before departure, then 50%.
5. **Can a passenger choose any seat?** Only a free seat in their own cabin. Automatic assignment tries to seat a party in one row.
6. **Does the aircraft vary by date?** Possibly, so the seat map belongs to the aircraft model, and each flight instance references one aircraft.
7. **Is overbooking allowed?** No in the base design; airlines do overbook, so it is a follow-up.
8. **Is crew assignment in scope?** No; it is a separate scheduling problem. Mention where it would attach (the flight instance) and move on.

> **Interview tip:** Say "flight versus flight instance" in the first two minutes. Interviewers use it to check that you can tell a template from the thing that is actually sold, and every later answer (inventory, seats, cancellations) depends on it.

### Functional

- Define flights (number, origin, destination), aircraft with a seat map, and dated flight instances.
- Book a party of passengers in a fare class on a flight instance, all or nothing; return a PNR.
- Refuse when the cabin does not have enough unsold places, or the flight has departed.
- Let a passenger choose a seat: it must exist, be free and be in their cabin.
- Auto-assign seats for a party, keeping it in one row when possible.
- Cancel a booking: compute the refund from its fare class and the time left, release the cabin count and the seats.

### Non-functional

- **No oversell:** cabin sold count never exceeds capacity; no seat has two owners.
- **Consistency:** the cabin count and the seat chart of one instance change under the same lock.
- **Deterministic time:** an injected `Clock` drives refund windows and the departure check.
- **Exact money:** `long` paise.

### Out of scope

Search and routing across connections, payments, check-in and boarding passes, baggage, loyalty miles, crew scheduling, aircraft swaps after sale, partial cancellation of one passenger, time zones (all times are one zone).

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `AirlineSystem` | Facade: books, assigns seats, cancels; owns bookings and the clock | `book`, `chooseSeat`, `autoSeat`, `cancel` |
| `Flight` | Schedule entry: number, origin, destination | fields only |
| `FlightInstance` | One dated departure: aircraft, cabin counts, seat owners; the lock | `sell`, `unsell`, `claimSeat`, `claimTogether`, `freeSeats` |
| `Aircraft` | Model and seat map, shared by many instances | `rows`, `capacity` |
| `Seat` | Immutable seat: row, letter, cabin | fields only |
| `Cabin` | Enum: Business, Economy | |
| `FareClass` | Enum of fare products: cabin, price, refund rule | `cabin`, `fare`, `refunds` |
| `RefundPolicy` | Strategy: refund for a cancellation | `refund` |
| `SaverRefund`, `FlexRefund` | Concrete refund rules | `refund` |
| `Booking` | PNR, instance, fare class, passengers, seats, amount paid, status | fields |
| `BookingStatus` | Enum: Confirmed, Cancelled | |

**Relationships.** A `FlightInstance` has an **association** with its `Flight` and its `Aircraft`: both outlive any one departure and are shared by many instances, which is why the seat map is defined once per aircraft model (a small [Flyweight](#flyweight)). `Aircraft` **composes** its `Seat`s. `AirlineSystem` **composes** the `Booking`s; each `Booking` is **associated** with one `FlightInstance` and one `FareClass`. `FareClass` **aggregates** a stateless `RefundPolicy`: two fare classes use the same `FlexRefund` rule.

## Class diagram

```mermaid
classDiagram
    class AirlineSystem {
        -Map bookings
        -Clock clock
        +book(FlightInstance fi, FareClass fc, List passengers) Booking
        +chooseSeat(String pnr, String passenger, String seatNo)
        +autoSeat(String pnr) Map
        +cancel(String pnr) long
    }
    class Flight {
        +String number
        +String origin
        +String destination
    }
    class FlightInstance {
        +LocalDateTime departure
        -Map sold
        -Map seatOwner
        +sell(Cabin cabin, int n) boolean
        +unsell(Cabin cabin, int n)
        +claimSeat(String seatNo, Cabin cabin, String passenger)
        +claimTogether(Cabin cabin, List passengers) List
        +freeSeats(Collection seatNos)
    }
    class Aircraft {
        +String model
        +List seats
        +capacity(Cabin cabin) int
    }
    class Seat {
        +String number
        +int row
        +char letter
        +Cabin cabin
    }
    class Cabin {
        <<enumeration>>
        BUSINESS
        ECONOMY
    }
    class FareClass {
        <<enumeration>>
        ECONOMY_SAVER
        ECONOMY_FLEX
        BUSINESS_FLEX
        +Cabin cabin
        +long fare
        +RefundPolicy refunds
    }
    class RefundPolicy {
        <<interface>>
        +refund(long paid, int passengers, Duration beforeDeparture) long
    }
    class SaverRefund
    class FlexRefund
    class Booking {
        +String pnr
        +List passengers
        +Map seats
        +long paid
        +BookingStatus status
    }
    class BookingStatus {
        <<enumeration>>
        CONFIRMED
        CANCELLED
    }
    AirlineSystem *-- Booking
    AirlineSystem ..> FlightInstance
    FlightInstance --> Flight
    FlightInstance --> Aircraft
    Aircraft *-- Seat
    Seat --> Cabin
    Booking --> FlightInstance
    Booking --> FareClass
    Booking --> BookingStatus
    FareClass --> Cabin
    FareClass o-- RefundPolicy
    RefundPolicy <|.. SaverRefund
    RefundPolicy <|.. FlexRefund
```

## Patterns and why

**Strategy, in `RefundPolicy`, attached to `FareClass`.** The refund is part of the fare product the customer bought, so each `FareClass` constant carries its policy and `AirlineSystem.cancel` just calls `b.fareClass.refunds.refund(...)`. Adding a "Business Saver" fare with its own rule is one enum constant and at most one class; the cancel flow does not change (**Open/Closed**). See [Strategy](#strategy).

**Template and instance (Flyweight-like sharing), in `Flight`, `Aircraft` and `FlightInstance`.** The schedule and the seat map are defined once and shared by every dated departure; only the mutable state (sold counts, seat owners) lives per instance. That keeps a year of daily departures cheap and puts the per-departure state where the lock is.

**One monitor per departure, in `FlightInstance`.** `sell`, `unsell`, `claimSeat`, `claimTogether` and `freeSeats` are `synchronized` on the instance, so the cabin count and the seat chart can never disagree and a party's places are taken all at once. Contention is per departure: AI505 on 1 April never waits for AI505 on 2 April. See [Thread Safety](#thread-safety).

**Facade, in `AirlineSystem`.** Agents and the website see four operations; time checks, refund lookup and the order of releases on cancellation stay inside. See [Facade](#facade).

**Deliberately not used: the State pattern for `Booking`.** A booking here has two statuses and only one transition (Confirmed to Cancelled), checked in one helper (`live`). State classes would add an interface and two classes to express one `if`. If the lifecycle grows (Held, Ticketed, CheckedIn, Boarded, NoShow), that is the moment to introduce [State](#state).

> **Key insight:** Sell capacity and assign seats as two separate atomic steps on the same per-departure lock. Selling all-or-nothing per cabin is what stops oversell; seat claiming is what stops two people in 12C; neither needs the other to happen at the same time.

## Key flow

```mermaid
sequenceDiagram
    actor Agent
    participant Sys as AirlineSystem
    participant FI as FlightInstance
    participant FC as FareClass
    participant RP as RefundPolicy
    Agent->>Sys: book(AI505 1 Apr, ECONOMY_SAVER, 3 passengers)
    Sys->>FI: sell(ECONOMY, 3)
    FI-->>Sys: true (9 of 12 left)
    Sys-->>Agent: PNR001
    Agent->>Sys: autoSeat(PNR001)
    Sys->>FI: claimTogether(ECONOMY, 3 names)
    FI-->>Sys: 10A, 10B, 10C
    Agent->>Sys: cancel(PNR001) on 28 Mar
    Sys->>FC: refunds
    Sys->>RP: refund(paid, 3, 4 days)
    RP-->>Sys: 0.00
    Sys->>FI: freeSeats(10A, 10B, 10C)
    Sys->>FI: unsell(ECONOMY, 3)
    Sys-->>Agent: refund 0.00
```

Booking takes cabin places first and creates the PNR only if the whole party fits. Seating is a second call that claims seats on the same instance, preferring one row. Cancellation asks the fare class's policy for the refund using the time left before departure from the injected clock, then frees the seats and returns the places to the cabin count.

## Code

One file, the whole design. The scenario covers automatic row seating, seat selection, a seat already taken, a seat in the wrong cabin, a party too large for what is left, a sell-out, flex and saver cancellations at different times, a double cancel, freed seats being resold, a late flex cancellation and a cancel after departure.

```java
import java.time.*;
import java.util.*;

// ---- Static schedule ----
enum Cabin { BUSINESS, ECONOMY }

final class Seat {
    final String number; final int row; final char letter; final Cabin cabin;
    Seat(int row, char letter, Cabin cabin) { this.row = row; this.letter = letter; this.cabin = cabin; this.number = row + "" + letter; }
}

final class Aircraft {
    final String model; final List<Seat> seats = new ArrayList<>();
    Aircraft(String model) { this.model = model; }
    Aircraft rows(int from, int to, String letters, Cabin cabin) {
        for (int r = from; r <= to; r++) for (char c : letters.toCharArray()) seats.add(new Seat(r, c, cabin));
        return this;
    }
    int capacity(Cabin cabin) { int n = 0; for (Seat s : seats) if (s.cabin == cabin) n++; return n; }
}

final class Flight {
    final String number, origin, destination;
    Flight(String number, String origin, String destination) { this.number = number; this.origin = origin; this.destination = destination; }
}

// ---- Refund rules (Strategy) ----
interface RefundPolicy { long refund(long paid, int passengers, Duration beforeDeparture); }

class SaverRefund implements RefundPolicy {          // 25% back if 7+ days out, otherwise nothing
    public long refund(long paid, int pax, Duration before) { return before.toDays() >= 7 ? paid / 4 : 0; }
}

class FlexRefund implements RefundPolicy {           // full refund minus 1500.00 per passenger until 2 hours out
    public long refund(long paid, int pax, Duration before) {
        if (before.toMinutes() < 120) return paid / 2;
        return Math.max(0, paid - 150000L * pax);
    }
}

enum FareClass {
    ECONOMY_SAVER(Cabin.ECONOMY, 450000, new SaverRefund()),
    ECONOMY_FLEX(Cabin.ECONOMY, 620000, new FlexRefund()),
    BUSINESS_FLEX(Cabin.BUSINESS, 1800000, new FlexRefund());
    final Cabin cabin; final long fare; final RefundPolicy refunds;
    FareClass(Cabin cabin, long fare, RefundPolicy refunds) { this.cabin = cabin; this.fare = fare; this.refunds = refunds; }
}

// ---- One dated departure: the contention point ----
class FlightInstance {
    final Flight flight; final LocalDateTime departure; final Aircraft aircraft;
    private final Map<Cabin, Integer> sold = new EnumMap<>(Cabin.class);
    private final Map<String, String> seatOwner = new HashMap<>();   // seat number -> passenger name

    FlightInstance(Flight flight, LocalDateTime departure, Aircraft aircraft) {
        this.flight = flight; this.departure = departure; this.aircraft = aircraft;
        for (Cabin c : Cabin.values()) sold.put(c, 0);
    }
    synchronized boolean sell(Cabin cabin, int n) {                 // all-or-nothing for a party
        if (sold.get(cabin) + n > aircraft.capacity(cabin)) return false;
        sold.put(cabin, sold.get(cabin) + n);
        return true;
    }
    synchronized void unsell(Cabin cabin, int n) { sold.put(cabin, sold.get(cabin) - n); }
    synchronized int left(Cabin cabin) { return aircraft.capacity(cabin) - sold.get(cabin); }

    synchronized void claimSeat(String seatNo, Cabin cabin, String passenger) {
        Seat s = find(seatNo);
        if (s.cabin != cabin) throw new IllegalStateException("seat " + seatNo + " is " + s.cabin + ", ticket is " + cabin);
        if (seatOwner.containsKey(seatNo)) throw new IllegalStateException("seat " + seatNo + " already taken");
        seatOwner.put(seatNo, passenger);
    }
    // Prefer one row with enough free seats for the whole party; otherwise any free seats in the cabin.
    synchronized List<String> claimTogether(Cabin cabin, List<String> passengers) {
        List<Seat> pick = null;
        Map<Integer, List<Seat>> byRow = new TreeMap<>();
        for (Seat s : aircraft.seats)
            if (s.cabin == cabin && !seatOwner.containsKey(s.number)) {
                if (!byRow.containsKey(s.row)) byRow.put(s.row, new ArrayList<Seat>());
                byRow.get(s.row).add(s);
            }
        for (List<Seat> row : byRow.values()) if (row.size() >= passengers.size()) { pick = row; break; }
        if (pick == null) { pick = new ArrayList<>(); for (List<Seat> row : byRow.values()) pick.addAll(row); }
        if (pick.size() < passengers.size()) throw new IllegalStateException("not enough free seats");
        List<String> out = new ArrayList<>();
        for (int i = 0; i < passengers.size(); i++) { seatOwner.put(pick.get(i).number, passengers.get(i)); out.add(pick.get(i).number); }
        return out;
    }
    synchronized void freeSeats(Collection<String> seatNos) { for (String s : seatNos) seatOwner.remove(s); }
    private Seat find(String seatNo) {
        for (Seat s : aircraft.seats) if (s.number.equals(seatNo)) return s;
        throw new IllegalArgumentException("no seat " + seatNo);
    }
}

// ---- Booking ----
enum BookingStatus { CONFIRMED, CANCELLED }

class Booking {
    final String pnr; final FlightInstance instance; final FareClass fareClass; final List<String> passengers; final long paid;
    final Map<String, String> seats = new LinkedHashMap<>();   // passenger -> seat
    BookingStatus status = BookingStatus.CONFIRMED;
    Booking(String pnr, FlightInstance instance, FareClass fareClass, List<String> passengers) {
        this.pnr = pnr; this.instance = instance; this.fareClass = fareClass; this.passengers = passengers;
        this.paid = fareClass.fare * passengers.size();
    }
}

// ---- Facade ----
class AirlineSystem {
    private final Map<String, Booking> bookings = new HashMap<>();
    private final Clock clock;
    private int seq;
    AirlineSystem(Clock clock) { this.clock = clock; }

    synchronized Booking book(FlightInstance fi, FareClass fc, List<String> passengers) {
        if (!LocalDateTime.now(clock).isBefore(fi.departure)) throw new IllegalStateException("flight has departed");
        if (!fi.sell(fc.cabin, passengers.size()))
            throw new IllegalStateException(fc.cabin + " has " + fi.left(fc.cabin) + " left, party of " + passengers.size());
        Booking b = new Booking(String.format("PNR%03d", ++seq), fi, fc, new ArrayList<>(passengers));
        bookings.put(b.pnr, b);
        return b;
    }

    synchronized void chooseSeat(String pnr, String passenger, String seatNo) {
        Booking b = live(pnr);
        if (!b.passengers.contains(passenger)) throw new IllegalArgumentException(passenger + " is not on " + pnr);
        b.instance.claimSeat(seatNo, b.fareClass.cabin, passenger);
        String old = b.seats.put(passenger, seatNo);
        if (old != null) b.instance.freeSeats(Collections.singleton(old));
    }

    synchronized Map<String, String> autoSeat(String pnr) {
        Booking b = live(pnr);
        List<String> unseated = new ArrayList<>();
        for (String p : b.passengers) if (!b.seats.containsKey(p)) unseated.add(p);
        List<String> got = b.instance.claimTogether(b.fareClass.cabin, unseated);
        for (int i = 0; i < unseated.size(); i++) b.seats.put(unseated.get(i), got.get(i));
        return b.seats;
    }

    synchronized long cancel(String pnr) {
        Booking b = live(pnr);
        Duration before = Duration.between(LocalDateTime.now(clock), b.instance.departure);
        if (before.isNegative()) throw new IllegalStateException("flight has departed");
        long refund = b.fareClass.refunds.refund(b.paid, b.passengers.size(), before);
        b.status = BookingStatus.CANCELLED;
        b.instance.freeSeats(b.seats.values());
        b.instance.unsell(b.fareClass.cabin, b.passengers.size());
        return refund;
    }

    private Booking live(String pnr) {
        Booking b = bookings.get(pnr);
        if (b == null) throw new IllegalArgumentException("unknown " + pnr);
        if (b.status != BookingStatus.CONFIRMED) throw new IllegalStateException(pnr + " is " + b.status);
        return b;
    }
}

class MutableClock extends Clock {
    private Instant now;
    MutableClock(String iso) { now = Instant.parse(iso); }
    void set(String iso) { now = Instant.parse(iso); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

public class Main {
    static String fmt(long p) { return String.format("%d.%02d", p / 100, p % 100); }
    interface Step { String run(); }
    static void attempt(String label, Step step) {
        try { System.out.println(label + " -> " + step.run()); }
        catch (RuntimeException e) { System.out.println(label + " -> refused: " + e.getMessage()); }
    }
    static List<String> pax(String... names) { return Arrays.asList(names); }

    public static void main(String[] args) {
        Aircraft mini = new Aircraft("Mini-16").rows(1, 2, "AC", Cabin.BUSINESS).rows(10, 13, "ABC", Cabin.ECONOMY);
        FlightInstance ai505 = new FlightInstance(new Flight("AI505", "BLR", "DEL"),
                LocalDateTime.parse("2026-04-01T06:00"), mini);
        MutableClock clock = new MutableClock("2026-03-01T06:00:00Z");
        AirlineSystem air = new AirlineSystem(clock);
        System.out.println("AI505 " + mini.model + ": business " + mini.capacity(Cabin.BUSINESS) + ", economy " + mini.capacity(Cabin.ECONOMY));

        attempt("book 3 ECONOMY_SAVER", () -> air.book(ai505, FareClass.ECONOMY_SAVER, pax("Asha", "Ravi", "Mira")).pnr);
        attempt("auto-seat PNR001", () -> air.autoSeat("PNR001").toString());
        attempt("book 2 BUSINESS_FLEX", () -> air.book(ai505, FareClass.BUSINESS_FLEX, pax("Ben", "Cara")).pnr);
        attempt("PNR002 Ben picks 1A", () -> { air.chooseSeat("PNR002", "Ben", "1A"); return "ok"; });
        attempt("PNR002 Cara picks 1C", () -> { air.chooseSeat("PNR002", "Cara", "1C"); return "ok"; });
        attempt("book 1 ECONOMY_FLEX", () -> air.book(ai505, FareClass.ECONOMY_FLEX, pax("Dev")).pnr);
        attempt("PNR003 Dev picks 10A", () -> { air.chooseSeat("PNR003", "Dev", "10A"); return "ok"; });
        attempt("PNR003 Dev picks 2A", () -> { air.chooseSeat("PNR003", "Dev", "2A"); return "ok"; });
        attempt("PNR003 Dev picks 11B", () -> { air.chooseSeat("PNR003", "Dev", "11B"); return "ok"; });
        attempt("book 9 ECONOMY_SAVER", () -> air.book(ai505, FareClass.ECONOMY_SAVER,
                pax("E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "E9")).pnr);
        attempt("book 8 ECONOMY_SAVER", () -> air.book(ai505, FareClass.ECONOMY_SAVER,
                pax("E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8")).pnr);
        attempt("auto-seat PNR004", () -> air.autoSeat("PNR004").toString());
        attempt("book 1 ECONOMY_FLEX", () -> air.book(ai505, FareClass.ECONOMY_FLEX, pax("Fay")).pnr);

        attempt("cancel PNR002 (flex, 31 days out)", () -> "refund " + fmt(air.cancel("PNR002")));
        clock.set("2026-03-28T06:00:00Z");
        attempt("cancel PNR001 (saver, 4 days out)", () -> "refund " + fmt(air.cancel("PNR001")));
        attempt("cancel PNR001 again", () -> "refund " + fmt(air.cancel("PNR001")));
        attempt("book 2 ECONOMY_FLEX", () -> air.book(ai505, FareClass.ECONOMY_FLEX, pax("Gil", "Hana")).pnr);
        attempt("auto-seat PNR005", () -> air.autoSeat("PNR005").toString());
        clock.set("2026-04-01T05:00:00Z");
        attempt("cancel PNR003 (flex, 1 hour out)", () -> "refund " + fmt(air.cancel("PNR003")));
        clock.set("2026-04-01T07:00:00Z");
        attempt("cancel PNR005 after departure", () -> "refund " + fmt(air.cancel("PNR005")));
    }
}
```

```output
AI505 Mini-16: business 4, economy 12
book 3 ECONOMY_SAVER -> PNR001
auto-seat PNR001 -> {Asha=10A, Ravi=10B, Mira=10C}
book 2 BUSINESS_FLEX -> PNR002
PNR002 Ben picks 1A -> ok
PNR002 Cara picks 1C -> ok
book 1 ECONOMY_FLEX -> PNR003
PNR003 Dev picks 10A -> refused: seat 10A already taken
PNR003 Dev picks 2A -> refused: seat 2A is BUSINESS, ticket is ECONOMY
PNR003 Dev picks 11B -> ok
book 9 ECONOMY_SAVER -> refused: ECONOMY has 8 left, party of 9
book 8 ECONOMY_SAVER -> PNR004
auto-seat PNR004 -> {E1=11A, E2=11C, E3=12A, E4=12B, E5=12C, E6=13A, E7=13B, E8=13C}
book 1 ECONOMY_FLEX -> refused: ECONOMY has 0 left, party of 1
cancel PNR002 (flex, 31 days out) -> refund 33000.00
cancel PNR001 (saver, 4 days out) -> refund 0.00
cancel PNR001 again -> refused: PNR001 is CANCELLED
book 2 ECONOMY_FLEX -> PNR005
auto-seat PNR005 -> {Gil=10A, Hana=10B}
cancel PNR003 (flex, 1 hour out) -> refund 3100.00
cancel PNR005 after departure -> refused: flight has departed
```

The family of nine is refused because only eight economy places remain, and nothing is half-booked. The party of eight then sells the cabin out, and because no row has eight free seats `claimTogether` falls back to the free seats in seat-map order. PNR002's flex cancellation 31 days out refunds 2 x 18000.00 minus 2 x 1500.00. PNR001's saver cancellation exactly four days out (under the 7-day threshold) refunds nothing, but it releases three places and seats 10A to 10C, which PNR005 then buys and gets seated in row 10. Dev's flex cancellation one hour before departure falls into the 50% band.

> **Watch out:** On cancel, release the seats and the cabin count together under the instance's lock in a real system (here the facade's lock already serialises them). Releasing the count but not the seats lets a new booking be sold with no seat left to assign; releasing seats but not the count leaves an empty seat that can never be sold.

## Concurrency and edge cases

There are two contention points on one flight instance. **Cabin inventory**: many bookings race for the last places, and a party must get all its places or none. **Seat claims**: popular seats (exit rows, front of economy) are clicked by many customers at once. Both are guarded by the instance's monitor: `sell` does "enough left? then add n" as one step, and `claimSeat` does "free? then take" as one step. `AirlineSystem` is also synchronized in this single-process version; with a database it would drop its lock and rely on a conditional update on the instance's cabin row (`sold = sold + n where sold + n <= capacity`) and a unique constraint on (instance, seat).

The demo races 20 bookings for seat 12C, 20 single travellers for 12 economy places, and 6 families of five for the same 12 places.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class FlightInventory {
    private final int capacity;
    private int sold;
    private final Map<String, String> seatOwner = new HashMap<>();
    FlightInventory(int capacity) { this.capacity = capacity; }

    synchronized boolean sell(int party) {              // all-or-nothing
        if (sold + party > capacity) return false;
        sold += party;
        return true;
    }
    synchronized boolean claimSeat(String seat, String pnr) {
        if (seatOwner.containsKey(seat)) return false;
        seatOwner.put(seat, pnr);
        return true;
    }
    synchronized int sold() { return sold; }
    synchronized String owner(String seat) { return seatOwner.get(seat); }
}

public class Main {
    interface Task { boolean attempt(int i); }

    static int race(int threads, Task task) throws InterruptedException {
        AtomicInteger wins = new AtomicInteger();
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        for (int i = 0; i < threads; i++) {
            final int id = i;
            pool.submit(() -> { go.await(); if (task.attempt(id)) wins.incrementAndGet(); return null; });
        }
        go.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        return wins.get();
    }

    public static void main(String[] args) throws InterruptedException {
        FlightInventory seats = new FlightInventory(12);
        int got = race(20, i -> seats.claimSeat("12C", "PNR" + (100 + i)));
        System.out.println("20 bookings click seat 12C at once");
        System.out.println("  winners " + got + ", 12C owned by exactly one PNR: " + (seats.owner("12C") != null));

        FlightInventory singles = new FlightInventory(12);
        int ok = race(20, i -> singles.sell(1));
        System.out.println("20 single travellers, 12 economy seats");
        System.out.println("  confirmed " + ok + ", sold " + singles.sold());

        FlightInventory parties = new FlightInventory(12);
        int groups = race(6, i -> parties.sell(5));
        System.out.println("6 families of 5, 12 economy seats");
        System.out.println("  confirmed " + groups + ", sold " + parties.sold() + " (2 seats stay unsold, no family is split)");
    }
}
```

```output
20 bookings click seat 12C at once
  winners 1, 12C owned by exactly one PNR: true
20 single travellers, 12 economy seats
  confirmed 12, sold 12
6 families of 5, 12 economy seats
  confirmed 2, sold 10 (2 seats stay unsold, no family is split)
```

Exactly one booking owns 12C, exactly 12 singles are confirmed, and exactly two families of five are confirmed, leaving two places unsold rather than splitting a third family. The counts are the same on every run; only which threads win changes. Without the lock, two families could each read "5 sold, room for five more" and both add five, selling 15 places in a 12-seat cabin.

Edge cases to mention:

- **Party larger than what is left:** refused whole; a waitlist is the Practice exercise.
- **Seat in the wrong cabin:** refused by `claimSeat`, which compares the seat's cabin with the fare's cabin.
- **Changing a seat:** the new seat is claimed first and the old one freed after, so a failed change keeps the old seat.
- **No row fits the party:** `claimTogether` falls back to scattered seats rather than failing.
- **Cancel twice:** the second call finds a cancelled booking and is refused, so no second refund.
- **Cancel after departure:** refused using the injected clock.
- **Refund boundaries:** exactly 7 days or exactly 2 hours; state which side gets the better refund and test it.
- **Aircraft swap:** a smaller aircraft after sale means re-seating and possibly offloading; it is out of scope but belongs on the instance.
- **Overbooking:** forbidden here by the `sell` check.

## Follow-ups interviewers ask

**1. "Add a waitlist when the cabin is sold out."** A queue on the cabin inventory, promoted when places are released; `FareClass`, `RefundPolicy` and seat logic do not change. This is the Practice exercise.

**2. "Add a Business Saver fare."** One new enum constant and, if needed, one `RefundPolicy` class. `AirlineSystem.cancel` does not change.

```java
enum FareClass {
    ECONOMY_SAVER(Cabin.ECONOMY, 450000, new SaverRefund()),
    ECONOMY_FLEX(Cabin.ECONOMY, 620000, new FlexRefund()),
    BUSINESS_SAVER(Cabin.BUSINESS, 1200000, new SaverRefund()),   // new product, no flow changes
    BUSINESS_FLEX(Cabin.BUSINESS, 1800000, new FlexRefund());
    final Cabin cabin; final long fare; final RefundPolicy refunds;
    FareClass(Cabin cabin, long fare, RefundPolicy refunds) { this.cabin = cabin; this.fare = fare; this.refunds = refunds; }
}
```

**3. "Allow 5% overbooking in economy."** Change the limit in `FlightInstance.sell` to `capacity * 105 / 100`, behind an `OverbookingPolicy` strategy. Seat claiming keeps the physical limit, so the extra passengers have no seat until someone no-shows, and check-in needs a "denied boarding" flow.

**4. "Dynamic pricing as the cabin fills."** A `PricingStrategy` asked at booking time with the instance's sold ratio; the price is frozen on the `Booking` as `paid`, so refunds use what the customer actually paid.

**5. "Cancel one passenger out of a booking."** Split the booking: remove the passenger, free their seat, `unsell` one place and refund one share. The refund rule needs the per-passenger amount, which `paid / passengers` gives here.

**6. "Assign crew."** A `CrewAssignment` attached to `FlightInstance`, with duty-time rules as a separate validator. The booking side does not change.

**7. "Notify passengers of a schedule change."** An [Observer](#observer) on the flight instance; bookings register their contact and receive the change.

## Common mistakes

- **No flight instance.** Putting seats on `Flight` means every day's departure shares one seat chart. Fix: `Flight` is the schedule, `FlightInstance` is what is sold.
- **Selling seats instead of cabin places.** Forcing seat choice at purchase slows checkout and fragments the cabin. Fix: sell per cabin, assign seats separately.
- **Booking a party one passenger at a time.** A party can end up half confirmed. Fix: `sell(cabin, n)` all or nothing.
- **Count and seat chart under different locks.** They drift apart. Fix: one monitor per flight instance.
- **Refund rules in a big `switch` inside `cancel`.** Fix: a `RefundPolicy` carried by the fare class.
- **Using the wall clock in refund logic.** Fix: inject a `Clock`.

## Interview questions

**Q: Why separate `Flight` from `FlightInstance`?**
A flight number is a schedule that repeats; what a customer buys is a seat on one dated departure with its own inventory, seat chart and possibly its own aircraft. Keeping them apart lets the schedule be shared and keeps mutable state per departure, which is also the right unit for locking.

**Q: Why sell cabin places first and assign seats later?**
That is how airlines sell: fare classes sell capacity, and many customers never choose a seat. Separating the two keeps the purchase fast and lets seat assignment be optimised later (families together, empty middle seats). Each step is still atomic on its own.

**Q: How do you book a family of five without splitting it?**
`sell(cabin, 5)` checks that five places are left and takes all five in one synchronized step, or takes none. A loop of five single bookings could confirm three and refuse two, which nobody wants.

**Q: Where does the refund rule live and why?**
On the fare class, as a `RefundPolicy` strategy. The rule is part of the product the customer bought, so the booking's fare class determines it, and the cancel flow asks it without knowing the details. New fare products add policies without changing the flow.

**Q: Why is the seat map on `Aircraft` and not on the flight instance?**
The layout is the same for every departure flown by that model, so it is defined once and shared; each instance only stores who owns which seat. If an aircraft is swapped, the instance points to a different layout and its owners are re-mapped.

**Q: Follow-up: two customers click seat 12C at the same moment. What happens?**
Both calls reach `FlightInstance.claimSeat`, which is synchronized. The first finds 12C free and records its owner; the second finds it taken and gets an error, so the UI asks it to pick again. With a database, a unique constraint on (instance, seat) gives the same guarantee.

**Q: Follow-up: how would you implement overbooking safely?**
Let `sell` allow a policy-defined margin above capacity while `claimSeat` keeps the physical limit. Passengers without seats get them at check-in as no-shows free seats; if everyone turns up, a denied-boarding flow with compensation runs. The margin is a strategy so it can vary by route and season.

**Q: Follow-up: what changes when this runs on many servers?**
The per-instance lock becomes a database guarantee: a conditional update on the cabin's sold count and a unique constraint on seat ownership, both in the booking transaction. Cancellation must release both in one transaction, and the booking API should take an idempotency key so a retried request does not book twice.

## Practice

Add a waitlist. When a party does not fit in the cabin, it joins a FIFO waitlist (at most 3 entries; beyond that, refuse). A new request may not jump ahead of a non-empty waitlist. When a booking is cancelled, walk the waitlist in order and confirm every party that now fits, skipping parties that are too large so one big family cannot block everyone behind it. Confirmed-from-waitlist passengers are notified.

**Hint:** Keep the waitlist and the sold count under the same lock as `sell`, and do the promotion inside `cancel` before releasing the lock. Notification is a listener callback.

<details>
<summary>Show solution</summary>

`CabinInventory` owns capacity, the confirmed parties and the waitlist, all guarded by its monitor. `promote` walks the queue with an iterator and confirms whatever fits, so a cancelled party of two frees places for a party of one even when a party of three is ahead. The listener is a minimal [Observer](#observer).

```java
import java.util.*;

final class Request {
    final String pnr; final int party;
    Request(String pnr, int party) { this.pnr = pnr; this.party = party; }
    public String toString() { return pnr + "(" + party + ")"; }
}

interface BookingListener { void confirmed(String pnr, int party, boolean fromWaitlist); }

class CabinInventory {
    private final int capacity;
    private int sold;
    private final Map<String, Integer> confirmed = new LinkedHashMap<>();
    private final Deque<Request> waitlist = new ArrayDeque<>();
    private final int maxWaitlist;
    private final BookingListener listener;

    CabinInventory(int capacity, int maxWaitlist, BookingListener listener) {
        this.capacity = capacity; this.maxWaitlist = maxWaitlist; this.listener = listener;
    }

    synchronized String request(String pnr, int party) {
        if (party > capacity) return "rejected: party larger than the cabin";
        if (sold + party <= capacity && waitlist.isEmpty()) {     // no queue jumping past the waitlist
            confirm(pnr, party, false);
            return "confirmed";
        }
        if (waitlist.size() >= maxWaitlist) return "rejected: waitlist full";
        waitlist.addLast(new Request(pnr, party));
        return "waitlisted #" + waitlist.size();
    }

    synchronized void cancel(String pnr) {
        Integer party = confirmed.remove(pnr);
        if (party == null) { waitlist.removeIf(r -> r.pnr.equals(pnr)); return; }
        sold -= party;
        promote();
    }

    // FIFO, but skip a party that does not fit so one big family cannot block everyone behind it.
    private void promote() {
        Iterator<Request> it = waitlist.iterator();
        while (it.hasNext() && sold < capacity) {
            Request r = it.next();
            if (sold + r.party <= capacity) { it.remove(); confirm(r.pnr, r.party, true); }
        }
    }

    private void confirm(String pnr, int party, boolean fromWaitlist) {
        sold += party;
        confirmed.put(pnr, party);
        listener.confirmed(pnr, party, fromWaitlist);
    }

    synchronized String summary() { return "sold " + sold + "/" + capacity + ", waitlist " + waitlist; }
}

public class Main {
    public static void main(String[] args) {
        CabinInventory economy = new CabinInventory(6, 3, (pnr, party, fromWaitlist) -> {
            if (fromWaitlist) System.out.println("    notify " + pnr + ": cleared from waitlist, " + party + " seat(s)");
        });
        String[][] script = {
            {"req", "P1", "4"}, {"req", "P2", "2"}, {"req", "P3", "3"}, {"req", "P4", "1"},
            {"req", "P5", "2"}, {"req", "P6", "1"}, {"cancel", "P2", ""}, {"cancel", "P1", ""}, {"req", "P7", "1"},
        };
        for (String[] s : script) {
            if (s[0].equals("req")) {
                System.out.println("request " + s[1] + " x" + s[2] + " -> " + economy.request(s[1], Integer.parseInt(s[2])));
            } else {
                System.out.println("cancel " + s[1]);
                economy.cancel(s[1]);
            }
            System.out.println("  " + economy.summary());
        }
    }
}
```

```output
request P1 x4 -> confirmed
  sold 4/6, waitlist []
request P2 x2 -> confirmed
  sold 6/6, waitlist []
request P3 x3 -> waitlisted #1
  sold 6/6, waitlist [P3(3)]
request P4 x1 -> waitlisted #2
  sold 6/6, waitlist [P3(3), P4(1)]
request P5 x2 -> waitlisted #3
  sold 6/6, waitlist [P3(3), P4(1), P5(2)]
request P6 x1 -> rejected: waitlist full
  sold 6/6, waitlist [P3(3), P4(1), P5(2)]
cancel P2
    notify P4: cleared from waitlist, 1 seat(s)
  sold 5/6, waitlist [P3(3), P5(2)]
cancel P1
    notify P3: cleared from waitlist, 3 seat(s)
    notify P5: cleared from waitlist, 2 seat(s)
  sold 6/6, waitlist []
request P7 x1 -> waitlisted #1
  sold 6/6, waitlist [P7(1)]
```

Cancelling P2 frees two places: P3 needs three and is skipped, P4 takes one, and P5 needs two with only one left. Cancelling P1 frees four more, enough for P3 and P5. Skipping is a fairness trade-off: a large party can wait while smaller ones overtake it, so real systems add an age limit after which the head of the queue blocks smaller parties.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Flight (schedule) vs FlightInstance (what is sold) |
| Inventory | Cabin places sold all-or-nothing per party |
| Seats | Separate step; free, in the right cabin, one owner |
| Lock | One monitor per flight instance for counts and seats |
| Refunds | `RefundPolicy` carried by the fare class; injected clock |
| Seat map | Defined once per aircraft and shared by instances |
| Cancel | Refund, free seats, return places, together |
| Not used | State for a two-status booking |

## Quiz

```quiz
[
  {"q": "What does a customer actually buy?", "options": ["A Flight", "A place in a cabin on one FlightInstance", "An Aircraft seat for every date", "A Seat object shared by all departures"], "answer": 1, "why": "Inventory belongs to the dated departure; the flight is only the schedule."},
  {"q": "Economy has 8 places left and a party of 9 books. What should happen?", "options": ["8 confirmed, 1 waitlisted silently", "All 9 confirmed, one without a seat", "The whole booking is refused", "The 8 youngest are confirmed"], "answer": 2, "why": "sell(cabin, n) is all-or-nothing so a party is never split."},
  {"q": "Why does each FareClass carry a RefundPolicy?", "options": ["Because the refund rule is part of the product the customer bought", "Enums cannot have fields otherwise", "To make cancellation faster", "Because the aircraft decides refunds"], "answer": 0, "why": "The fare bought determines the refund, and the cancel flow just asks the policy."},
  {"q": "Six families of five race for 12 places with a synchronized sell. How many are confirmed?", "options": ["Between 2 and 6", "3, with one family split", "12 passengers", "Exactly 2"], "answer": 3, "why": "Each sell checks and adds five atomically; a third family would exceed 12."},
  {"q": "Why is the booking status an enum rather than State classes?", "options": ["Java 8 cannot express State", "It has two statuses and one transition, so classes would add types without behaviour", "Enums are thread-safe and classes are not", "Cancelled bookings must be deleted"], "answer": 1, "why": "Introduce State when the lifecycle grows behaviour per phase."}
]
```
