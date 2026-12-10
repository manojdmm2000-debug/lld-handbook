---
title: Design a Parking Lot
importance: High
minutes: 25
summary: A full parking lot walkthrough in plain Java 8, from requirements and UML to swappable allocation and pricing strategies and a race-free spot claim.
---

> **In one line:** Parking lot is a test of clean entities plus swappable policies, with exactly one atomic contention point: claiming a spot.

> **Analogy:** Think of a cinema with unreserved seating. The building (floors, rows, seats) never changes, the usher's rule for where to send you ("front rows first") and the ticket price can change any week, and the only real fight is two people sitting down in the same seat at the same moment. The analogy breaks where a cinema charges up front; a parking lot only knows the price when you leave.

The interviewer says: "Design a parking lot. It has several floors, different spot sizes, and vehicles of different types. Drivers take a ticket at the entry gate and pay at the exit gate based on how long they stayed." It sounds like a warm-up, but it tests three skills at once: modelling a physical hierarchy with composition, isolating the rules that change (which spot, what price) behind interfaces, and finding the one place where two threads collide. See that shape (stable structure, volatile policies, one race) and you finish with time left for follow-ups.

## Requirements

### Clarifying questions

Ask these early and say each assumption aloud so it can be corrected cheaply.

| Question | Assumption I will make |
|---|---|
| Which vehicle types are there? | Motorcycle, car, truck. More may come later, so types must not be hard-coded in logic. |
| Which spot sizes, and what can park where? | Small, medium, large. A vehicle fits any spot at least its minimum size (a motorcycle may use a medium spot). |
| How many entry and exit gates? | Several of each, working at the same time. This is what makes concurrency real. |
| How is the fee calculated? | Hourly rate per vehicle type, every started hour billed, minimum one hour. |
| When does the driver pay? | At the exit gate, before the barrier opens. Payment method details are out of scope. |
| How is a spot chosen? | Nearest first: lowest floor, then lowest spot number. Must be swappable. |
| Do we need reservations or monthly passes? | Not in the core; I will treat passes as a follow-up. |
| What happens when the lot is full? | The entry gate refuses with a clear reason; no queueing. |
| Is there a display board of free spots? | Nice to have; I will mention it as an Observer extension rather than build it. |

### Functional

- Issue a ticket at an entry gate: pick a free, fitting spot, mark it occupied, record the entry time.
- Reject entry when no fitting spot is free.
- At an exit gate, look up the ticket, compute the fee from entry and exit time, free the spot, return a receipt.
- Reject an unknown ticket or a ticket that has already been used to exit.
- Support several floors, each with a mix of spot sizes.

### Non-functional

- **Correctness under concurrency:** two gates must never put two vehicles in one spot, and one ticket must never exit twice.
- **Extensibility:** new vehicle types, allocation rules and pricing plans without editing the lot class.
- **Testability:** fees must be deterministic in tests, so time comes from an injected `Clock`, never from `Instant.now()` deep inside the code.
- **Low latency at the gate:** finding a spot should be quick; for a few thousand spots a scan is fine, larger lots get per-size free lists.

### Out of scope

Payment gateways and card handling, a persistent database, license plate recognition hardware, reservations, and the UI. I will mention where each would plug in.

## Entities and responsibilities

A quick noun pass over the prompt gives lot, floor, spot, vehicle, ticket, gate, fee. The verbs give park, pick a spot, pay, exit. Nouns that carry rules become interfaces; nouns that only carry data become small immutable classes.

| Class | Responsibility | Key methods |
|---|---|---|
| `VehicleType` (enum) | Lists vehicle kinds and the minimum spot size each needs | `minSize()` |
| `SpotSize` (enum) | Orders spot sizes so "fits" is a comparison | (natural order) |
| `Vehicle` | Immutable plate plus type | `plate()`, `type()` |
| `ParkingSpot` | Owns its occupancy and the only atomic claim | `canFit()`, `isFree()`, `tryOccupy()`, `release()` |
| `ParkingFloor` | Holds an ordered, unmodifiable list of spots | `spots()`, `number()` |
| `Ticket` | Immutable record of who parked where and when | `id()`, `vehicle()`, `spot()`, `entryTime()` |
| `Receipt` | Result of a paid exit | `toString()` |
| `SpotAllocationStrategy` | Orders candidate spots for a vehicle | `candidates()` |
| `PricingStrategy` | Computes a fee for a ticket and an exit time | `fee()` |
| `ParkingLot` | Facade: coordinates allocation, tickets, pricing and the clock | `park()`, `unpark()` |
| `EntryGate` / `ExitGate` | Thin entry points; one object per physical gate | `enter()`, `exit()` |

**Relationships.** `ParkingLot` *composes* its `ParkingFloor`s and each floor composes its `ParkingSpot`s: a spot has no meaning outside its floor, and if the lot is torn down the floors go with it (the "if the owner dies" test from [Composition](#composition)). `ParkingLot` *aggregates* the strategies and the `Clock`: they are created outside, injected through the constructor, and could be shared with another lot. A `Ticket` is an *association* to a `Vehicle` and a `ParkingSpot`: it refers to them but owns neither, and the vehicle certainly outlives the ticket. The gates also hold an association to the lot; many gates share one lot.

> **Key insight:** Put the occupancy flag inside `ParkingSpot` and let only the spot change it. Once "is this spot taken?" and "take it" are one method on one object, the race condition has exactly one home, and you can make that one method atomic.

## Class diagram

```mermaid
classDiagram
    class VehicleType {
        <<enumeration>>
        MOTORCYCLE
        CAR
        TRUCK
        +minSize() SpotSize
    }
    class SpotSize {
        <<enumeration>>
        SMALL
        MEDIUM
        LARGE
    }
    class Vehicle {
        -String plate
        -VehicleType type
        +plate() String
        +type() VehicleType
    }
    class ParkingSpot {
        -String id
        -SpotSize size
        -AtomicReference occupant
        +canFit(Vehicle v) boolean
        +isFree() boolean
        +tryOccupy(Vehicle v) boolean
        +release()
    }
    class ParkingFloor {
        -int number
        +spots() List~ParkingSpot~
    }
    class Ticket {
        -String id
        -Instant entryTime
        +spot() ParkingSpot
        +vehicle() Vehicle
    }
    class Receipt {
        -String ticketId
        -long minutes
        -long fee
    }
    class SpotAllocationStrategy {
        <<interface>>
        +candidates(List floors, Vehicle v) List
    }
    class NearestFirstStrategy {
        +candidates(List floors, Vehicle v) List
    }
    class PricingStrategy {
        <<interface>>
        +fee(Ticket t, Instant exitTime) long
    }
    class HourlyPricing {
        -Map ratePerHour
        +fee(Ticket t, Instant exitTime) long
    }
    class ParkingLot {
        -Map activeTickets
        -Clock clock
        +park(Vehicle v) Ticket
        +unpark(String ticketId) Receipt
    }
    class EntryGate {
        +enter(Vehicle v) Ticket
    }
    class ExitGate {
        +exit(String ticketId) Receipt
    }
    ParkingLot *-- ParkingFloor
    ParkingFloor *-- ParkingSpot
    ParkingLot o-- SpotAllocationStrategy
    ParkingLot o-- PricingStrategy
    SpotAllocationStrategy <|.. NearestFirstStrategy
    PricingStrategy <|.. HourlyPricing
    EntryGate --> ParkingLot
    ExitGate --> ParkingLot
    Ticket --> Vehicle
    Ticket --> ParkingSpot
    Vehicle --> VehicleType
    ParkingSpot --> SpotSize
    ParkingLot ..> Receipt : creates
```

Filled diamonds are composition (structure the lot owns), hollow diamonds are the injected policies, and plain arrows are associations. The injected `Clock` is a `java.time.Clock` field on `ParkingLot`; in the demo a `ManualClock` subclass stands in for it.

## Patterns and why

**Strategy for spot allocation (`SpotAllocationStrategy`, implemented by `NearestFirstStrategy`).** This rule changes often: nearest to the lift, top floor first, best fit so motorcycles do not waste car spots. The strategy only *orders candidates*; it claims nothing. So it stays a pure, testable function, and the atomic claim lives in one place, `ParkingLot.park()`. This serves the [Open/Closed Principle (OCP)](#open-closed-principle-ocp): a new rule is a new class, and `ParkingLot` is not edited. See [Strategy](#strategy).

**Strategy for pricing (`PricingStrategy`, implemented by `HourlyPricing`).** Pricing is the most volatile rule: weekend rates, night caps, passes. `ParkingLot.unpark()` calls `pricing.fee(ticket, now)` and never switches on vehicle type. Pricing rules nest (a cap on an hourly rate, a pass on anything), which invites [Decorator](#decorator), used in the practice exercise. This serves the Single Responsibility Principle: the lot coordinates, the pricing class computes.

**Facade (`ParkingLot`).** Gates only call `park()` and `unpark()`, never floors or strategies. Internals (a free-spot index, a database) can change without the gates noticing, and rules such as "a ticket exits once" have one obvious home.

**Dependency injection of time (`Clock` passed into `ParkingLot`).** Not a GoF pattern, but interviewers notice it. If fee code calls `Instant.now()`, output changes every run and tests need sleeps. Passing a `java.time.Clock` follows the [Dependency Inversion Principle (DIP)](#dependency-inversion-principle-dip) and makes every number below reproducible.

**Deliberately not used: Singleton for `ParkingLot`.** It is tempting ("there is only one lot"), but a [Singleton](#singleton) hides a global, makes tests share state, and breaks the day the company runs two lots. One instance created at startup and passed to the gates gives the same "only one" guarantee with none of the cost.

> **Interview tip:** When you introduce each strategy, immediately name the second implementation you would write ("best-fit allocation", "weekend flat rate"). An interface with only one imaginable implementation looks like ceremony; naming the second one proves the seam is real.

## Key flow

```mermaid
sequenceDiagram
    participant D as Driver
    participant EG as EntryGate
    participant L as ParkingLot
    participant A as NearestFirstStrategy
    participant S as ParkingSpot
    participant XG as ExitGate
    participant P as HourlyPricing
    D->>EG: enter(vehicle)
    EG->>L: park(vehicle)
    L->>A: candidates(floors, vehicle)
    A-->>L: ordered free spots
    L->>S: tryOccupy(vehicle)
    S-->>L: true (CAS won)
    L-->>EG: Ticket(id, spot, entryTime)
    EG-->>D: ticket
    D->>XG: exit(ticketId)
    XG->>L: unpark(ticketId)
    L->>P: fee(ticket, now)
    P-->>L: amount
    L->>S: release()
    L-->>XG: Receipt
    XG-->>D: pay and barrier opens
```

Walk-through: the lot asks the allocation strategy for an ordered list of fitting, free spots. That list is only a *snapshot*; another gate may grab a spot a microsecond later. So the lot calls `tryOccupy` on each candidate until one compare-and-set succeeds; a lost race moves on to the next. Only then does it create the ticket (time from the injected clock) and store it in a concurrent map. On exit, the lot removes the ticket from that map first. `ConcurrentHashMap.remove` is atomic, so of two exits with the same ticket exactly one gets it back. Then pricing runs, the spot is released, and a receipt goes to the gate.

## Code

One file, plain Java 8, no libraries. Money is a `long` in whole currency units; use the smallest unit (paise, cents) in a real system and never `double`.

```java
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

// ---- Model ----
enum SpotSize { SMALL, MEDIUM, LARGE }

enum VehicleType {
    MOTORCYCLE(SpotSize.SMALL), CAR(SpotSize.MEDIUM), TRUCK(SpotSize.LARGE);
    private final SpotSize minSize;
    VehicleType(SpotSize minSize) { this.minSize = minSize; }
    SpotSize minSize() { return minSize; }
}

final class Vehicle {
    private final String plate;
    private final VehicleType type;
    Vehicle(String plate, VehicleType type) { this.plate = plate; this.type = type; }
    String plate() { return plate; }
    VehicleType type() { return type; }
}

class ParkingSpot {
    private final String id;
    private final SpotSize size;
    private final AtomicReference<Vehicle> occupant = new AtomicReference<>();
    ParkingSpot(String id, SpotSize size) { this.id = id; this.size = size; }
    String id() { return id; }
    boolean canFit(Vehicle v) { return size.compareTo(v.type().minSize()) >= 0; }
    boolean isFree() { return occupant.get() == null; }
    boolean tryOccupy(Vehicle v) { return occupant.compareAndSet(null, v); } // the one atomic step
    void release() { occupant.set(null); }
}

class ParkingFloor {
    private final int number;
    private final List<ParkingSpot> spots;
    ParkingFloor(int number, List<ParkingSpot> spots) {
        this.number = number;
        this.spots = Collections.unmodifiableList(new ArrayList<>(spots));
    }
    int number() { return number; }
    List<ParkingSpot> spots() { return spots; }
}

final class Ticket {
    private final String id;
    private final Vehicle vehicle;
    private final ParkingSpot spot;
    private final Instant entryTime;
    Ticket(String id, Vehicle vehicle, ParkingSpot spot, Instant entryTime) {
        this.id = id; this.vehicle = vehicle; this.spot = spot; this.entryTime = entryTime;
    }
    String id() { return id; }
    Vehicle vehicle() { return vehicle; }
    ParkingSpot spot() { return spot; }
    Instant entryTime() { return entryTime; }
}

final class Receipt {
    private final String ticketId;
    private final long minutes;
    private final long fee;
    Receipt(String ticketId, long minutes, long fee) { this.ticketId = ticketId; this.minutes = minutes; this.fee = fee; }
    @Override public String toString() { return ticketId + " " + minutes + " min, fee " + fee; }
}

class ParkingFullException extends RuntimeException {
    ParkingFullException(String msg) { super(msg); }
}

// ---- Strategies ----
interface SpotAllocationStrategy {
    List<ParkingSpot> candidates(List<ParkingFloor> floors, Vehicle vehicle);
}

class NearestFirstStrategy implements SpotAllocationStrategy {
    public List<ParkingSpot> candidates(List<ParkingFloor> floors, Vehicle vehicle) {
        List<ParkingSpot> result = new ArrayList<>();
        for (ParkingFloor floor : floors) {              // floors in order of distance from entry
            for (ParkingSpot spot : floor.spots()) {
                if (spot.canFit(vehicle) && spot.isFree()) result.add(spot);
            }
        }
        return result;
    }
}

interface PricingStrategy {
    long fee(Ticket ticket, Instant exitTime);
}

class HourlyPricing implements PricingStrategy {
    private final Map<VehicleType, Long> ratePerHour;
    HourlyPricing(Map<VehicleType, Long> ratePerHour) { this.ratePerHour = new EnumMap<>(ratePerHour); }
    public long fee(Ticket ticket, Instant exitTime) {
        long minutes = Duration.between(ticket.entryTime(), exitTime).toMinutes();
        long hours = Math.max(1, (minutes + 59) / 60);    // any started hour is billed
        return hours * ratePerHour.get(ticket.vehicle().type());
    }
}

// ---- Lot (facade used by the gates) ----
class ParkingLot {
    private final List<ParkingFloor> floors;
    private final SpotAllocationStrategy allocation;
    private final PricingStrategy pricing;
    private final Clock clock;
    private final Map<String, Ticket> activeTickets = new ConcurrentHashMap<>();
    private final AtomicLong ticketSeq = new AtomicLong();

    ParkingLot(List<ParkingFloor> floors, SpotAllocationStrategy allocation,
               PricingStrategy pricing, Clock clock) {
        this.floors = Collections.unmodifiableList(new ArrayList<>(floors));   // the lot owns its floor list
        this.allocation = allocation; this.pricing = pricing; this.clock = clock;
    }

    Ticket park(Vehicle vehicle) {
        for (ParkingSpot spot : allocation.candidates(floors, vehicle)) {
            if (spot.tryOccupy(vehicle)) {                // lose the race? try the next candidate
                Ticket t = new Ticket("T" + ticketSeq.incrementAndGet(), vehicle, spot, clock.instant());
                activeTickets.put(t.id(), t);
                return t;
            }
        }
        throw new ParkingFullException("no spot for " + vehicle.type() + " " + vehicle.plate());
    }

    Receipt unpark(String ticketId) {
        Ticket t = activeTickets.remove(ticketId);        // atomic: only one exit wins
        if (t == null) throw new IllegalArgumentException("unknown or already used ticket " + ticketId);
        Instant now = clock.instant();
        long fee = pricing.fee(t, now);
        t.spot().release();
        return new Receipt(t.id(), Duration.between(t.entryTime(), now).toMinutes(), fee);
    }
}

// ---- Gates ----
class EntryGate {
    private final String id;
    private final ParkingLot lot;
    EntryGate(String id, ParkingLot lot) { this.id = id; this.lot = lot; }
    Ticket enter(Vehicle v) {
        Ticket t = lot.park(v);
        System.out.println(id + ": " + v.plate() + " -> spot " + t.spot().id() + ", ticket " + t.id());
        return t;
    }
}

class ExitGate {
    private final String id;
    private final ParkingLot lot;
    ExitGate(String id, ParkingLot lot) { this.id = id; this.lot = lot; }
    Receipt exit(String ticketId) {
        Receipt r = lot.unpark(ticketId);
        System.out.println(id + ": paid " + r);
        return r;
    }
}

// ---- Test clock ----
class ManualClock extends Clock {
    private Instant now;
    ManualClock(Instant start) { this.now = start; }
    void advance(Duration d) { now = now.plus(d); }
    public Instant instant() { return now; }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
}

public class Main {
    public static void main(String[] args) {
        ParkingFloor ground = new ParkingFloor(0, Arrays.asList(
                new ParkingSpot("0-S1", SpotSize.SMALL), new ParkingSpot("0-M1", SpotSize.MEDIUM)));
        ParkingFloor first = new ParkingFloor(1, Arrays.asList(
                new ParkingSpot("1-M1", SpotSize.MEDIUM), new ParkingSpot("1-L1", SpotSize.LARGE)));
        Map<VehicleType, Long> rates = new EnumMap<>(VehicleType.class);
        rates.put(VehicleType.MOTORCYCLE, 10L);
        rates.put(VehicleType.CAR, 40L);
        rates.put(VehicleType.TRUCK, 100L);
        ManualClock clock = new ManualClock(Instant.parse("2026-01-05T09:00:00Z"));
        ParkingLot lot = new ParkingLot(Arrays.asList(ground, first),
                new NearestFirstStrategy(), new HourlyPricing(rates), clock);
        EntryGate in = new EntryGate("IN-1", lot);
        ExitGate out = new ExitGate("OUT-1", lot);

        Ticket bike = in.enter(new Vehicle("KA-01-B-7", VehicleType.MOTORCYCLE));
        Ticket car1 = in.enter(new Vehicle("KA-02-C-1", VehicleType.CAR));
        Ticket car2 = in.enter(new Vehicle("KA-03-C-2", VehicleType.CAR));
        Ticket truck = in.enter(new Vehicle("KA-04-T-9", VehicleType.TRUCK));
        try {
            in.enter(new Vehicle("KA-05-C-3", VehicleType.CAR));
        } catch (ParkingFullException e) {
            System.out.println("IN-1: rejected, " + e.getMessage());
        }

        clock.advance(Duration.ofMinutes(45));
        out.exit(bike.id());
        clock.advance(Duration.ofMinutes(90));
        out.exit(car1.id());
        try {
            out.exit(car1.id());
        } catch (IllegalArgumentException e) {
            System.out.println("OUT-1: rejected, " + e.getMessage());
        }
        in.enter(new Vehicle("KA-05-C-3", VehicleType.CAR));  // freed spot is reused
        clock.advance(Duration.ofHours(3));
        out.exit(truck.id());
        out.exit(car2.id());
    }
}
```

```output
IN-1: KA-01-B-7 -> spot 0-S1, ticket T1
IN-1: KA-02-C-1 -> spot 0-M1, ticket T2
IN-1: KA-03-C-2 -> spot 1-M1, ticket T3
IN-1: KA-04-T-9 -> spot 1-L1, ticket T4
IN-1: rejected, no spot for CAR KA-05-C-3
OUT-1: paid T1 45 min, fee 10
OUT-1: paid T2 135 min, fee 120
OUT-1: rejected, unknown or already used ticket T2
IN-1: KA-05-C-3 -> spot 0-M1, ticket T5
OUT-1: paid T4 315 min, fee 600
OUT-1: paid T3 315 min, fee 240
```

Things worth pointing at while you present this: the 45-minute bike stay is billed as one hour (10); the car stayed 135 minutes, so three started hours at 40 gives 120; the second exit with ticket T2 is rejected by the atomic `remove`; and the fifth car, refused while the lot was full, gets spot `0-M1` once it is released, because nearest-first scans from the ground floor again.

## Concurrency and edge cases

There are exactly two contention points, and the design gives each one a single atomic operation:

1. **Two gates want the same spot.** Both call the strategy, both see `0-M1` as free, both try to take it. `ParkingSpot.tryOccupy` is `AtomicReference.compareAndSet(null, vehicle)`, so exactly one succeeds and the loser moves to its next candidate. No lock is held across the scan, so gates never block each other. This is [Atomic Operations and CAS](#atomic-operations-and-cas) applied to the one field that matters.
2. **Two exits with the same ticket.** `activeTickets.remove(id)` on a `ConcurrentHashMap` returns the ticket to one caller only, so the fee is charged once and the spot is released once.

Everything else is either immutable (`Vehicle`, `Ticket`, `Receipt`, the lot's floor list and each floor's spot list) or confined to one call. The demo below sends 50 cars through 8 threads at a lot with 5 spots. All threads scan in the same order, so they collide on `S1` first, which is the worst case for a check-then-act bug.

```java
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

class Spot {
    final String id;
    private final AtomicReference<String> occupant = new AtomicReference<>();
    Spot(String id) { this.id = id; }
    boolean isFree() { return occupant.get() == null; }
    boolean tryOccupy(String plate) { return occupant.compareAndSet(null, plate); }
}

class Lot {
    private final List<Spot> spots = new ArrayList<>();
    Lot(int n) { for (int i = 1; i <= n; i++) spots.add(new Spot("S" + i)); }
    // Every thread scans in the same nearest-first order, so they all collide on S1 first.
    Spot park(String plate) {
        for (Spot s : spots) {
            if (s.isFree() && s.tryOccupy(plate)) return s;
        }
        return null;
    }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        Lot lot = new Lot(5);
        int cars = 50;
        ExecutorService pool = Executors.newFixedThreadPool(8);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger parked = new AtomicInteger(), rejected = new AtomicInteger();
        Set<String> takenSpots = ConcurrentHashMap.newKeySet();
        AtomicInteger doubleBooked = new AtomicInteger();

        for (int i = 0; i < cars; i++) {
            final String plate = "CAR-" + i;
            pool.submit(() -> {
                try {
                    start.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return;
                }
                Spot s = lot.park(plate);
                if (s == null) { rejected.incrementAndGet(); return; }
                parked.incrementAndGet();
                if (!takenSpots.add(s.id)) doubleBooked.incrementAndGet();
            });
        }
        start.countDown();                      // release all threads at once
        pool.shutdown();
        boolean done = pool.awaitTermination(10, TimeUnit.SECONDS);

        System.out.println("finished in time: " + done);
        System.out.println("parked: " + parked.get() + ", rejected: " + rejected.get());
        System.out.println("distinct spots used: " + takenSpots.size());
        System.out.println("double-booked spots: " + doubleBooked.get());
    }
}
```

```output
finished in time: true
parked: 5, rejected: 45
distinct spots used: 5
double-booked spots: 0
```

Every run: five parked, no double booking. Swap the CAS for a plain check-then-set and the same test can start reporting double-booked spots on a multi-core machine.

> **Watch out:** `synchronized` on `park()` also gives the right answer, and is a fine first answer in an interview. Say why you would move off it: one global lock serialises every gate in the building, while per-spot CAS lets gates on different floors work fully in parallel. Do not claim the lock is "wrong"; claim the CAS scales better.

**Edge cases to name:**

- **Lot full for this size but not others:** a truck is refused while small spots are free. The error message names the vehicle type so the gate can show "No space for trucks".
- **Under an hour:** billed as one hour (`Math.max(1, ...)`). Zero-minute stays (driver turns around) still pay the minimum; some lots offer a grace period, which is just another `PricingStrategy` decorator.
- **Exactly on the hour:** 60 minutes is one hour, 61 is two, because of `(minutes + 59) / 60`. Say which rounding you chose.
- **Lost ticket:** not modelled; real lots charge a flat fee found via a plate index.
- **Same vehicle entering twice:** the code allows it (it trusts the gate). Add a `ConcurrentHashMap<String, Ticket>` keyed by plate with `putIfAbsent` if the interviewer wants to forbid it.
- **Daylight saving and clock skew:** use `Instant` (UTC) everywhere and clamp negative durations to zero.
- **Spot under maintenance:** add an out-of-service flag to `ParkingSpot`; the strategy filters it out and `tryOccupy` refuses it.

## Follow-ups interviewers ask

**1. Add EV charging spots.** Add `EV_CHARGING` to the spot model (either a new `SpotSize` or, cleaner, a `Set<Feature>` on `ParkingSpot`) and an `EvFirstStrategy` that ranks charger spots first for electric vehicles and last for everyone else. `ParkingLot`, the gates and pricing do not change. The snippet assumes two small additions to the model, `ParkingSpot.hasCharger()` and `Vehicle.isElectric()`.

```java
class EvFirstStrategy implements SpotAllocationStrategy {
    private final SpotAllocationStrategy fallback = new NearestFirstStrategy();
    public List<ParkingSpot> candidates(List<ParkingFloor> floors, Vehicle v) {
        List<ParkingSpot> all = fallback.candidates(floors, v);
        List<ParkingSpot> ordered = new ArrayList<>();
        for (ParkingSpot s : all) if (s.hasCharger() == v.isElectric()) ordered.add(s);
        for (ParkingSpot s : all) if (s.hasCharger() != v.isElectric()) ordered.add(s);
        return ordered;
    }
}
```

**2. Dynamic pricing (peak hours, weekends).** A new `PeakHourPricing implements PricingStrategy` that reads the entry time and applies a multiplier, or a decorator that wraps `HourlyPricing`. Only the wiring in `main` changes.

**3. Multiple entry gates.** Already supported: gates are cheap objects sharing one `ParkingLot`, made safe by the CAS in `ParkingSpot`. Point at the concurrency demo.

**4. Show free spots per floor on a display board.** Use [Observer](#observer): `ParkingSpot` (or the lot) publishes "occupied/released" events to `SpotListener`s, and a `DisplayBoard` keeps per-floor counters. The allocation and pricing classes do not change.

**5. Very large lots (tens of thousands of spots).** Replace the scan with a free-spot index: one `ConcurrentLinkedDeque<ParkingSpot>` (or a priority queue under a lock, if order matters) per size per floor. This lives behind the same `SpotAllocationStrategy` interface plus a release hook, so gates and pricing are untouched.

**6. Monthly passes.** A `PassAwarePricing` decorator around any pricing rule (see Practice). `ParkingLot` does not know passes exist.

**7. Persist tickets so a restart does not lose them.** Put the `activeTickets` map behind a `TicketRepository` interface with an in-memory and a database implementation. The claim then becomes a conditional update in the database (`UPDATE spot SET vehicle = ? WHERE id = ? AND vehicle IS NULL`), which is the same compare-and-set idea one level down.

## Common mistakes

- **A `switch (vehicleType)` inside `ParkingLot` for fees or fitting.** Fix: put the minimum size on the `VehicleType` enum and fees in a `PricingStrategy`, so the lot never branches on type.
- **Check-then-act on a boolean `occupied` field.** `if (!spot.occupied) spot.occupied = true;` lets two gates take the same spot. Fix: one atomic `tryOccupy` (CAS or a synchronized method on the spot).
- **A deep vehicle class hierarchy with no behaviour** (`Car extends Vehicle`, `Truck extends Vehicle`, each empty). Fix: an enum is enough until types differ in behaviour; promote to classes only then.
- **Calling `Instant.now()` or `System.currentTimeMillis()` inside the fee code.** Fix: inject a `Clock` so fees are testable and demo output is stable.
- **Making `ParkingLot` a Singleton "because there is only one".** Fix: create one instance and pass it in; it is the same guarantee without global state.
- **Using `double` for money.** Fix: `long` in the smallest currency unit, or `BigDecimal` with an explicit rounding mode.
- **Letting the allocation strategy claim the spot.** Then every new strategy must reimplement the atomic claim correctly. Fix: strategies only rank, the lot claims.

## Interview questions

**Q: Why is the vehicle type an enum and not a class hierarchy?**
The types differ only in data here: minimum spot size and hourly rate. An enum with `minSize()` captures that without empty subclasses. If a type gains behaviour later (a truck needing two adjacent spots), I would introduce a class or interface then.

**Q: Where is the race condition in a parking lot, and how do you fix it?**
Between "this spot is free" and "this spot is mine". If those are two steps, two gates can both see the spot as free. I make it one atomic step, `compareAndSet(null, vehicle)` on an `AtomicReference` inside `ParkingSpot`, and the loser simply tries the next candidate.

**Q: Why does the allocation strategy return a list instead of a single spot?**
Its answer is a snapshot that may be stale by the time we act. Ranked candidates let the lot retry the next one after a lost CAS, and keep the strategy a pure ranking function.

**Q: How do you keep fees testable?**
Time comes from an injected `java.time.Clock`. Tests pass a fixed or manually advanced clock, so "parked 135 minutes" is a fact in the test rather than a sleep. Production passes `Clock.systemUTC()`.

**Q: Which relationships are composition and which are aggregation?**
Lot to floor and floor to spot are composition: they are created together and have no life outside the lot. The strategies and the clock are aggregation: built outside, injected, possibly shared. Ticket to vehicle is plain association.

**Q: Follow-up: the business wants motorcycles to prefer small spots and only use car spots when small ones are full. What changes?**
Only the allocation strategy. A `BestFitStrategy` sorts candidates by spot size first and distance second, so the smallest fitting spot wins. `ParkingLot`, pricing and gates stay untouched, which is the Open/Closed Principle doing its job.

**Q: Follow-up: two exit gates scan the same ticket at the same moment. What happens?**
Both call `unpark`, which starts with `activeTickets.remove(id)` on a `ConcurrentHashMap`. Removal is atomic, so one caller gets the ticket and the other gets `null` and is rejected. The fee is charged once and the spot is released once.

**Q: Follow-up: would you use `synchronized` instead of CAS?**
A synchronized `park()` is correct and simple, and a fine start. Its cost is that every gate queues on one lock. Per-spot CAS keeps the claim atomic while gates on different floors proceed in parallel.

**Q: How would a truck that needs two adjacent spots change the design?**
Claiming becomes multi-resource, so a single CAS is no longer enough. I would claim spots in a fixed order (by id) and roll back on failure, or take a per-floor lock for multi-spot claims only. If spots are claimed with locks, the fixed order is what prevents deadlock between two trucks claiming overlapping pairs.

## Practice

Add a monthly pass. A pass is bought for a plate and is valid between two dates, inclusive. Pass holders pay nothing if the pass covers both the entry day and the exit day; otherwise they pay the normal rate for the whole stay. The existing `HourlyPricing` and `ParkingLot` must not be edited, and the pass rule must work on top of any future pricing rule.

**Hint:** Write a `PricingStrategy` that wraps another `PricingStrategy` and consults a `PassRegistry`.

<details>
<summary>Show solution</summary>

`PassAwarePricing` is a decorator: it implements `PricingStrategy`, holds another `PricingStrategy`, and returns 0 only when the registry confirms a valid pass for both days. Because it wraps the interface, it works with hourly, peak or any later rule. Dates are derived in UTC from the ticket instants so the result never depends on the machine's time zone.

```java
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.Map;

final class Ticket {
    final String plate;
    final Instant entry;
    Ticket(String plate, Instant entry) { this.plate = plate; this.entry = entry; }
}

interface PricingStrategy {
    long fee(Ticket ticket, Instant exitTime);
}

class HourlyPricing implements PricingStrategy {
    private final long ratePerHour;
    HourlyPricing(long ratePerHour) { this.ratePerHour = ratePerHour; }
    public long fee(Ticket t, Instant exit) {
        long minutes = Duration.between(t.entry, exit).toMinutes();
        return Math.max(1, (minutes + 59) / 60) * ratePerHour;
    }
}

final class MonthlyPass {
    final LocalDate validFrom, validTo;   // inclusive range
    MonthlyPass(LocalDate validFrom, LocalDate validTo) { this.validFrom = validFrom; this.validTo = validTo; }
    boolean covers(LocalDate day) { return !day.isBefore(validFrom) && !day.isAfter(validTo); }
}

class PassRegistry {
    private final Map<String, MonthlyPass> passes = new HashMap<>();
    void issue(String plate, MonthlyPass pass) { passes.put(plate, pass); }
    boolean hasValidPass(String plate, LocalDate day) {
        MonthlyPass p = passes.get(plate);
        return p != null && p.covers(day);
    }
}

// Decorator: wraps any pricing rule; pass holders pay 0 if the pass covers the entry AND exit day.
class PassAwarePricing implements PricingStrategy {
    private final PricingStrategy base;
    private final PassRegistry registry;
    PassAwarePricing(PricingStrategy base, PassRegistry registry) { this.base = base; this.registry = registry; }
    public long fee(Ticket t, Instant exit) {
        LocalDate in = t.entry.atZone(ZoneOffset.UTC).toLocalDate();
        LocalDate out = exit.atZone(ZoneOffset.UTC).toLocalDate();
        boolean covered = registry.hasValidPass(t.plate, in) && registry.hasValidPass(t.plate, out);
        return covered ? 0 : base.fee(t, exit);
    }
}

public class Main {
    public static void main(String[] args) {
        PassRegistry registry = new PassRegistry();
        registry.issue("KA-01", new MonthlyPass(LocalDate.of(2026, 3, 1), LocalDate.of(2026, 3, 31)));
        PricingStrategy pricing = new PassAwarePricing(new HourlyPricing(40), registry);

        Instant in = Instant.parse("2026-03-10T09:00:00Z");
        Instant out = in.plus(Duration.ofMinutes(150));
        System.out.println("pass holder, in March : " + pricing.fee(new Ticket("KA-01", in), out));
        System.out.println("no pass               : " + pricing.fee(new Ticket("KA-02", in), out));

        Instant lateIn = Instant.parse("2026-03-31T22:00:00Z");
        Instant lateOut = Instant.parse("2026-04-01T01:30:00Z");
        System.out.println("pass expires mid-stay : " + pricing.fee(new Ticket("KA-01", lateIn), lateOut));
    }
}
```

```output
pass holder, in March : 0
no pass               : 120
pass expires mid-stay : 160
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Stable structure (lot, floor, spot) plus volatile policies (allocation, pricing) |
| Composition | Lot owns floors, floors own spots; strategies and clock are injected |
| Contention point | Claiming a spot: one `compareAndSet` in `ParkingSpot.tryOccupy` |
| Double exit | `ConcurrentHashMap.remove(ticketId)` succeeds for one caller only |
| Strategies | Allocation only ranks candidates; the lot does the atomic claim |
| Time | Inject `java.time.Clock`; never call `Instant.now()` in fee code |
| Money | `long` in the smallest unit, never `double` |
| Not used | Singleton: pass one instance instead |

## Quiz

```quiz
[
  {"q": "Two entry gates both see spot 0-M1 as free. What guarantees only one car gets it in the design shown?", "options": ["The allocation strategy returns different lists to each gate", "compareAndSet(null, vehicle) on the spot's AtomicReference", "ConcurrentHashMap holding the active tickets", "The ParkingLot being a Singleton"], "answer": 1, "why": "The claim is a single atomic CAS on the spot; the loser moves to its next candidate."},
  {"q": "Why does SpotAllocationStrategy return candidates instead of claiming a spot itself?", "options": ["Java interfaces cannot modify objects", "It makes the strategy faster", "So the atomic claim lives in one place and every new strategy stays a pure ranking function", "Because floors are immutable"], "answer": 2, "why": "Separating ranking from claiming keeps correctness in ParkingLot and makes strategies trivial to add and test."},
  {"q": "A car parks for 61 minutes at 40 per hour with the HourlyPricing rule shown. What is the fee?", "options": ["80", "40", "41", "60"], "answer": 0, "why": "(61 + 59) / 60 = 2 started hours, so 2 x 40 = 80."},
  {"q": "Which relationship best describes ParkingLot to PricingStrategy?", "options": ["Composition", "Inheritance", "Realization", "Aggregation"], "answer": 3, "why": "The strategy is created outside, injected through the constructor and could be shared, so the lot does not own its lifecycle."},
  {"q": "Why is a Clock injected into ParkingLot?", "options": ["So fees are deterministic in tests and demos", "Because Instant cannot be used in Java 8", "To make ParkingLot thread-safe", "Because the JDK requires it for Duration"], "answer": 0, "why": "Injecting time lets tests control elapsed minutes instead of depending on the real clock."}
]
```
