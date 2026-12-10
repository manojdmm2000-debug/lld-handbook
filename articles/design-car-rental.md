---
title: Design a Car Rental System
importance: Medium
minutes: 27
summary: A branch-based car rental with per-vehicle calendars that also track where each car will be, one-way rentals that cannot strand later bookings, enum-guarded rental status, pluggable pricing and late-fee strategies, add-ons and damage charges.
---

> **In one line:** Car rental is hotel booking where the room moves: each vehicle keeps a calendar of holds, every hold also says where the car ends up, and the reservation check "free for these hours, at this branch, without stranding anyone later" runs atomically per vehicle.

> **Analogy:** A rental counter keeps a whiteboard per car: who has it, from when to when, and which counter it comes back to. Before promising a car the clerk checks that the car is free then, will actually be parked here when the customer arrives, and that sending it to another city will not break a booking someone else already holds. The analogy breaks at speed: two clerks reading the same whiteboard at once can both see it empty, which is exactly the race the code has to close.

"Design a car rental system. Customers reserve a car type at a branch for a time window, pick it up, return it, possibly at another branch, and pay for the rental, extras, lateness and damage." The shape is **interval booking plus location**. The overlap part is the same as in [Design a Hotel Management System](#design-hotel-management), but a room never leaves the building, while a car returned to another city is no longer available at the branch it started from. A strong answer adds location to availability, keeps the money rules as swappable policies, and makes "reserve this vehicle" atomic.

## Requirements

### Clarifying questions

1. **Does the customer reserve a specific car or a type?** A type (Economy, SUV, Luxury) at a pickup branch; the system picks a vehicle.
2. **Is rental time counted in days or hours?** Booked in date-times; billed in started 24-hour days, minimum one day.
3. **Can the car be returned to another branch?** Yes, if chosen at reservation time (a one-way rental). A return at an unplanned branch is refused in this version.
4. **How is lateness charged?** 60 minutes grace, then one eighth of the daily rate per started hour, capped at one day's rate per 24 hours.
5. **Which extras?** GPS, child seat and full damage cover, each priced per rental day.
6. **How is damage charged?** Inspected at return; each item has a cost. Full cover waives damage charges.
7. **Can a reservation be cancelled after pickup?** No. Before pickup, yes, free of charge in this version.
8. **Are there several counters and a website?** Yes, so two reservations for the last SUV at a branch can arrive at once.

> **Interview tip:** Ask question 3 early. One-way rentals are what separate this problem from hotel booking, and an interviewer who planned to ask about them will be pleased you raised the location problem yourself.

### Functional

- Register branches and vehicles; each vehicle is parked at a branch.
- Reserve a vehicle type for a time window from a pickup branch to a return branch, with add-ons.
- Refuse when no vehicle of that type is free for the window and located at the pickup branch at its start.
- Refuse a one-way hold on a vehicle that already has later bookings.
- Pick up at the booked branch; return at the booked branch with a time and a damage list; produce an itemised bill.
- Cancel before pickup; free the vehicle's window.

### Non-functional

- **No double booking:** a vehicle's holds never overlap, under concurrency.
- **Correct location:** a vehicle is never promised at a branch where it will not be.
- **Exact money:** `long` paise, integer arithmetic for fees.
- **Extensibility:** new pricing, late-fee and drop-fee rules without changing the reservation flow.

### Out of scope

Payments and deposits, driver licence checks, fuel policy, mileage limits, vehicle maintenance windows, loyalty, multiple currencies and time zones (all times are branch-local). Customers are names.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `RentalService` | Facade: fleet, reservations, pickup, return and billing | `reserve`, `pickUp`, `returnVehicle`, `cancel` |
| `Branch` | A rental location | `id` |
| `Vehicle` | One car: type, current branch, calendar of holds, and the lock that guards them | `tryHold`, `release`, `park` |
| `Hold` | One calendar entry: time range and the branch the car returns to | fields only |
| `VehicleType` | Enum of types with their daily rate | `dailyRate` |
| `TimeRange` | Immutable half-open pickup-to-return window | `overlaps`, `billableDays` |
| `Reservation` | Customer, vehicle, branches, window, add-ons, status | `moveTo`, `status` |
| `RentalStatus` | Enum lifecycle with allowed transitions | `canMoveTo` |
| `AddOn` | Enum of extras priced per day | `perDay` |
| `PricingStrategy`, `DailyPricing` | Strategy for the base rental charge | `rentalCharge` |
| `LateFeePolicy`, `HourlyLateFee` | Strategy for lateness | `lateFee` |
| `DamageItem` | One damage finding with its cost | fields only |

**Relationships.** `RentalService` **aggregates** the fleet of `Vehicle`s (cars exist before and after any service object) and **composes** its `Reservation`s. Each `Vehicle` **composes** its `Hold`s, and a `Hold` has an **association** with the return `Branch`. A `Reservation` is **associated** with one `Vehicle` and two `Branch`es and holds an `EnumSet` of `AddOn`s. `RentalService` depends on the `PricingStrategy` and `LateFeePolicy` interfaces, injected through its constructor ([Dependency Inversion](#dependency-inversion-principle-dip)).

## Class diagram

```mermaid
classDiagram
    class RentalService {
        -List fleet
        -Map reservations
        -PricingStrategy pricing
        -LateFeePolicy lateFees
        ~reserve(String customer, VehicleType type, Branch from, Branch to, TimeRange range, EnumSet addOns) Reservation
        ~pickUp(String id, Branch at)
        ~returnVehicle(String id, Branch at, LocalDateTime when, List damage) List
        ~cancel(String id)
    }
    class Branch {
        ~String id
    }
    class Vehicle {
        ~String plate
        ~VehicleType type
        -Branch parkedAt
        -List calendar
        ~tryHold(TimeRange range, Branch from, Branch to) boolean
        ~release(TimeRange range)
        ~park(Branch b)
    }
    class Hold {
        ~TimeRange range
        ~Branch returnTo
    }
    class VehicleType {
        <<enumeration>>
        ECONOMY
        SUV
        LUXURY
    }
    class TimeRange {
        ~LocalDateTime start
        ~LocalDateTime end
        ~overlaps(TimeRange o) boolean
        ~billableDays() long
    }
    class Reservation {
        ~String id
        ~String customer
        -RentalStatus status
        ~moveTo(RentalStatus next)
    }
    class RentalStatus {
        <<enumeration>>
        RESERVED
        PICKED_UP
        RETURNED
        CANCELLED
        ~canMoveTo(RentalStatus next) boolean
    }
    class AddOn {
        <<enumeration>>
        GPS
        CHILD_SEAT
        FULL_COVER
    }
    class PricingStrategy {
        <<interface>>
        +rentalCharge(VehicleType type, TimeRange booked) long
    }
    class DailyPricing
    class LateFeePolicy {
        <<interface>>
        +lateFee(VehicleType type, Duration late) long
    }
    class HourlyLateFee
    class DamageItem {
        ~String what
        ~long cost
    }
    RentalService o-- Vehicle : fleet
    RentalService *-- Reservation
    RentalService --> PricingStrategy
    RentalService --> LateFeePolicy
    RentalService ..> DamageItem
    Vehicle *-- Hold : calendar
    Vehicle --> VehicleType
    Hold --> TimeRange
    Hold --> Branch : returnTo
    Reservation --> Vehicle
    Reservation --> Branch
    Reservation --> RentalStatus
    Reservation --> AddOn
    PricingStrategy <|.. DailyPricing
    LateFeePolicy <|.. HourlyLateFee
```

## Patterns and why

**Strategy, in `PricingStrategy` and `LateFeePolicy`.** Rental companies change prices and penalties far more often than they change how a car is reserved. `DailyPricing` and `HourlyLateFee` are injected into `RentalService`, which calls them while building the bill and never knows the formulas. A weekly-rate plan or a "first late hour free for members" rule is a new class (**Open/Closed**), and each formula is unit-testable on its own. See [Strategy](#strategy).

**An enum state machine, in `RentalStatus.canMoveTo`.** The lifecycle is short (Reserved, PickedUp, Returned, Cancelled) and the behaviour differences live in `RentalService`, not in the status. A transition table on an [enum](#enums) gives the same safety as full State classes (an illegal move throws one clear message) with a fraction of the code. `Reservation.moveTo` is the only writer of the status.

**Monitor per vehicle, in `Vehicle.tryHold`.** The vehicle owns its calendar, its "where will I be" projection and the lock around both. The check (no overlap, at the right branch, one-way strands nobody) and the insert happen in one `synchronized` method, so they are atomic per car and booking one car never blocks booking another. See [Thread Safety](#thread-safety).

**Facade, in `RentalService`.** Counters and the website call `reserve`, `pickUp`, `returnVehicle` and `cancel`; vehicle selection and billing stay behind it.

**Deliberately not used: full State classes and a Decorator chain for add-ons.** The [State](#state) pattern pays off when each phase has different behaviour for the same actions, as in the hotel reservation; here the status only gates transitions, so an enum is the simpler, honest choice. Add-ons are a flat per-day price, so an `EnumSet` and a loop beat wrapping the price in `GpsDecorator(ChildSeatDecorator(...))`, which would add classes without adding behaviour.

> **Key insight:** Availability for a car is three questions, not one: is it free for the window, will it be at this branch when the window starts, and does a one-way trip leave every later booking with a car at the right branch? Answer all three under the vehicle's lock.

## Key flow

```mermaid
sequenceDiagram
    actor Cust as Customer
    participant Svc as RentalService
    participant V as Vehicle
    participant P as PricingStrategy
    participant L as LateFeePolicy
    Cust->>Svc: reserve(SUV, AIR to AIR, 10th 09:00 to 12th 09:00, GPS)
    Svc->>V: tryHold(range, AIR, AIR)
    V-->>Svc: true (free, parked at AIR, hold stored)
    Svc-->>Cust: C1
    Cust->>Svc: pickUp(C1, AIR)
    Svc->>Svc: status RESERVED to PICKED_UP
    Cust->>Svc: returnVehicle(C1, AIR, 12th 13:30, bumper scratch)
    Svc->>Svc: status PICKED_UP to RETURNED
    Svc->>V: park(AIR)
    Svc->>P: rentalCharge(SUV, booked)
    Svc->>L: lateFee(SUV, 270 min)
    Svc-->>Cust: bill 13000.00
```

`reserve` asks each vehicle of the type to `tryHold`; the vehicle answers using its calendar and its projected location at the window's start. The first that agrees stores the hold and the service creates the reservation. Pickup checks the branch and moves the status; return checks the branch, moves the status, parks the car and builds the bill from the two strategies, the add-ons and the damage list.

## Code

One file, the whole design. The scenario covers a busy SUV, a car at the wrong branch, a one-way rental, a car that will be in another city after that one-way trip, a one-way refused because it would strand a later booking, an invalid window, a cancellation, pickup at the wrong branch, cancelling after pickup, a late return with damage, a covered return, and a double return.

```java
import java.time.*;
import java.util.*;

// ---- Value objects ----
enum VehicleType {
    ECONOMY(180000), SUV(320000), LUXURY(750000);   // daily rate in paise
    final long dailyRate;
    VehicleType(long dailyRate) { this.dailyRate = dailyRate; }
}

enum AddOn {
    GPS(30000), CHILD_SEAT(25000), FULL_COVER(60000);   // per rental day
    final long perDay;
    AddOn(long perDay) { this.perDay = perDay; }
}

enum RentalStatus {
    RESERVED, PICKED_UP, RETURNED, CANCELLED;
    boolean canMoveTo(RentalStatus next) {
        if (this == RESERVED) return next == PICKED_UP || next == CANCELLED;
        if (this == PICKED_UP) return next == RETURNED;
        return false;                                     // RETURNED and CANCELLED are final
    }
}

final class TimeRange {
    final LocalDateTime start, end;
    TimeRange(LocalDateTime start, LocalDateTime end) {
        if (!end.isAfter(start)) throw new IllegalArgumentException("return must be after pickup");
        this.start = start; this.end = end;
    }
    boolean overlaps(TimeRange o) { return start.isBefore(o.end) && o.start.isBefore(end); }
    long billableDays() { long m = Duration.between(start, end).toMinutes(); return Math.max(1, (m + 1439) / 1440); }   // started 24-hour days
    public String toString() { return start.toLocalDate() + " " + start.toLocalTime() + " -> " + end.toLocalDate() + " " + end.toLocalTime(); }
}

final class Branch {
    final String id;
    Branch(String id) { this.id = id; }
    public String toString() { return id; }
}

final class Money { static String fmt(long p) { return String.format("%d.%02d", p / 100, p % 100); } }

// ---- Vehicle: owns its calendar and its lock ----
class Vehicle {
    private static final class Hold {
        final TimeRange range; final Branch returnTo;
        Hold(TimeRange range, Branch returnTo) { this.range = range; this.returnTo = returnTo; }
    }
    final String plate; final VehicleType type;
    private Branch parkedAt;                              // where it is right now
    private final List<Hold> calendar = new ArrayList<>();   // guarded by this

    Vehicle(String plate, VehicleType type, Branch parkedAt) { this.plate = plate; this.type = type; this.parkedAt = parkedAt; }

    // Where will this car be at time t? The return branch of the last hold that ends by t.
    private Branch locationAt(LocalDateTime t) {
        Branch where = parkedAt; LocalDateTime latestEnd = null;
        for (Hold h : calendar)
            if (!h.range.end.isAfter(t) && (latestEnd == null || h.range.end.isAfter(latestEnd))) { latestEnd = h.range.end; where = h.returnTo; }
        return where;
    }

    synchronized boolean tryHold(TimeRange range, Branch from, Branch to) {
        for (Hold h : calendar) if (h.range.overlaps(range)) return false;
        if (locationAt(range.start) != from) return false;
        if (from != to) for (Hold h : calendar) if (h.range.start.isAfter(range.start)) return false;   // one-way strands later bookings
        calendar.add(new Hold(range, to));
        return true;
    }
    synchronized void release(TimeRange range) { calendar.removeIf(h -> h.range == range); }
    synchronized Branch parkedAt() { return parkedAt; }
    synchronized void park(Branch b) { parkedAt = b; }
}

// ---- Strategies ----
interface PricingStrategy { long rentalCharge(VehicleType type, TimeRange booked); }

class DailyPricing implements PricingStrategy {
    public long rentalCharge(VehicleType type, TimeRange booked) { return booked.billableDays() * type.dailyRate; }
}

interface LateFeePolicy { long lateFee(VehicleType type, Duration late); }

// 60 minutes grace, then 1/8 of the daily rate per started hour, never more than a day's rate per 24 hours.
class HourlyLateFee implements LateFeePolicy {
    public long lateFee(VehicleType type, Duration late) {
        if (late.toMinutes() <= 60) return 0;
        long hours = (late.toMinutes() + 59) / 60;
        return (hours / 24) * type.dailyRate + Math.min((hours % 24) * type.dailyRate / 8, type.dailyRate);
    }
}

// ---- Reservation ----
class Reservation {
    final String id, customer; final Vehicle vehicle; final Branch from, to; final TimeRange booked;
    final EnumSet<AddOn> addOns;
    private RentalStatus status = RentalStatus.RESERVED;

    Reservation(String id, String customer, Vehicle vehicle, Branch from, Branch to, TimeRange booked, EnumSet<AddOn> addOns) {
        this.id = id; this.customer = customer; this.vehicle = vehicle; this.from = from; this.to = to; this.booked = booked; this.addOns = addOns;
    }
    synchronized RentalStatus status() { return status; }
    synchronized void moveTo(RentalStatus next) {
        if (!status.canMoveTo(next)) throw new IllegalStateException("cannot go from " + status + " to " + next);
        status = next;
    }
}

final class DamageItem {
    final String what; final long cost;
    DamageItem(String what, long cost) { this.what = what; this.cost = cost; }
}

// ---- Facade ----
class RentalService {
    private final List<Vehicle> fleet = new ArrayList<>();
    private final Map<String, Reservation> reservations = new HashMap<>();
    private final PricingStrategy pricing; private final LateFeePolicy lateFees;
    private int seq;

    RentalService(PricingStrategy pricing, LateFeePolicy lateFees) { this.pricing = pricing; this.lateFees = lateFees; }
    void addVehicle(Vehicle v) { fleet.add(v); }

    Reservation reserve(String customer, VehicleType type, Branch from, Branch to, TimeRange range, EnumSet<AddOn> addOns) {
        for (Vehicle v : fleet) {
            if (v.type == type && v.tryHold(range, from, to)) {
                synchronized (this) {
                    Reservation r = new Reservation("C" + (++seq), customer, v, from, to, range, addOns);
                    reservations.put(r.id, r);
                    return r;
                }
            }
        }
        throw new IllegalStateException("no " + type + " available at " + from + (from == to ? "" : " for a one-way to " + to));
    }

    synchronized Reservation get(String id) { return reservations.get(id); }

    void pickUp(String id, Branch at) {
        Reservation r = get(id);
        if (at != r.from) throw new IllegalStateException("booked for pickup at " + r.from);
        r.moveTo(RentalStatus.PICKED_UP);
    }

    void cancel(String id) {
        Reservation r = get(id);
        r.moveTo(RentalStatus.CANCELLED);
        r.vehicle.release(r.booked);
    }

    List<String> returnVehicle(String id, Branch at, LocalDateTime when, List<DamageItem> damage) {
        Reservation r = get(id);
        if (at != r.to) throw new IllegalStateException("booked for return at " + r.to);
        r.moveTo(RentalStatus.RETURNED);
        r.vehicle.park(at);

        List<String> bill = new ArrayList<>();
        long days = r.booked.billableDays();
        long total = line(bill, days + " days " + r.vehicle.type + " " + r.vehicle.plate, pricing.rentalCharge(r.vehicle.type, r.booked));
        for (AddOn a : r.addOns) total += line(bill, a + " x" + days, a.perDay * days);
        Duration late = when.isAfter(r.booked.end) ? Duration.between(r.booked.end, when) : Duration.ZERO;
        long fee = lateFees.lateFee(r.vehicle.type, late);
        if (fee > 0) total += line(bill, "late " + late.toMinutes() + " min", fee);
        for (DamageItem d : damage) {
            boolean covered = r.addOns.contains(AddOn.FULL_COVER);
            total += line(bill, "damage: " + d.what + (covered ? " (covered)" : ""), covered ? 0 : d.cost);
        }
        line(bill, "TOTAL", total);
        return bill;
    }

    private static long line(List<String> bill, String label, long amount) {
        bill.add(String.format("    %-30s %9s", label, Money.fmt(amount)));
        return amount;
    }
}

public class Main {
    static TimeRange range(String from, String to) { return new TimeRange(LocalDateTime.parse(from), LocalDateTime.parse(to)); }

    interface Step { String run(); }
    static void attempt(String label, Step step) {
        try { System.out.println(label + " -> " + step.run()); }
        catch (RuntimeException e) { System.out.println(label + " -> refused: " + e.getMessage()); }
    }

    public static void main(String[] args) {
        Branch airport = new Branch("BLR-AIR"), city = new Branch("BLR-CITY"), mysuru = new Branch("MYS");
        RentalService svc = new RentalService(new DailyPricing(), new HourlyLateFee());
        svc.addVehicle(new Vehicle("KA01-1111", VehicleType.ECONOMY, airport));
        svc.addVehicle(new Vehicle("KA01-2222", VehicleType.SUV, airport));
        svc.addVehicle(new Vehicle("KA01-3333", VehicleType.SUV, city));
        EnumSet<AddOn> none = EnumSet.noneOf(AddOn.class);

        attempt("Riya SUV AIR->AIR 10th-12th", () -> show(svc.reserve("Riya", VehicleType.SUV, airport, airport,
                range("2026-03-10T09:00", "2026-03-12T09:00"), EnumSet.of(AddOn.GPS))));
        attempt("Sam  SUV AIR->MYS 11th-13th", () -> show(svc.reserve("Sam", VehicleType.SUV, airport, mysuru,
                range("2026-03-11T10:00", "2026-03-13T10:00"), none)));
        attempt("Sam  SUV CITY->MYS 11th-13th", () -> show(svc.reserve("Sam", VehicleType.SUV, city, mysuru,
                range("2026-03-11T10:00", "2026-03-13T10:00"), EnumSet.of(AddOn.FULL_COVER))));
        attempt("Tara SUV CITY->CITY 14th-15th", () -> show(svc.reserve("Tara", VehicleType.SUV, city, city,
                range("2026-03-14T10:00", "2026-03-15T10:00"), none)));
        attempt("Tara SUV MYS->MYS 14th-15th", () -> show(svc.reserve("Tara", VehicleType.SUV, mysuru, mysuru,
                range("2026-03-14T10:00", "2026-03-15T10:00"), none)));
        attempt("Uma  SUV AIR->CITY 5th-7th", () -> show(svc.reserve("Uma", VehicleType.SUV, airport, city,
                range("2026-03-05T09:00", "2026-03-07T09:00"), none)));
        attempt("Uma  SUV AIR->AIR 5th-7th", () -> show(svc.reserve("Uma", VehicleType.SUV, airport, airport,
                range("2026-03-05T09:00", "2026-03-07T09:00"), none)));
        attempt("Vik  ECONOMY 3rd 18:00 -> 3rd 09:00", () -> show(svc.reserve("Vik", VehicleType.ECONOMY, airport, airport,
                range("2026-03-03T18:00", "2026-03-03T09:00"), none)));

        attempt("cancel C4 (Uma)", () -> { svc.cancel("C4"); return svc.get("C4").status().toString(); });
        attempt("pick up C1 at BLR-CITY", () -> { svc.pickUp("C1", city); return "ok"; });
        attempt("pick up C1 at BLR-AIR", () -> { svc.pickUp("C1", airport); return svc.get("C1").status().toString(); });
        attempt("cancel C1", () -> { svc.cancel("C1"); return "ok"; });
        attempt("return C1 at BLR-AIR 12th 13:30, scratched bumper", () -> "bill\n" + String.join("\n",
                svc.returnVehicle("C1", airport, LocalDateTime.parse("2026-03-12T13:30"),
                        Collections.singletonList(new DamageItem("bumper scratch", 400000)))));
        attempt("pick up C2 at BLR-CITY", () -> { svc.pickUp("C2", city); return "ok"; });
        attempt("return C2 at MYS 13th 09:40, dented door", () -> "bill\n" + String.join("\n",
                svc.returnVehicle("C2", mysuru, LocalDateTime.parse("2026-03-13T09:40"),
                        Collections.singletonList(new DamageItem("door dent", 1200000)))));
        attempt("return C2 again", () -> "bill\n" + String.join("\n",
                svc.returnVehicle("C2", mysuru, LocalDateTime.parse("2026-03-13T10:00"), Collections.<DamageItem>emptyList())));
    }

    static String show(Reservation r) { return r.id + " " + r.vehicle.plate + " " + r.from + "->" + r.to + " " + r.booked; }
}
```

```output
Riya SUV AIR->AIR 10th-12th -> C1 KA01-2222 BLR-AIR->BLR-AIR 2026-03-10 09:00 -> 2026-03-12 09:00
Sam  SUV AIR->MYS 11th-13th -> refused: no SUV available at BLR-AIR for a one-way to MYS
Sam  SUV CITY->MYS 11th-13th -> C2 KA01-3333 BLR-CITY->MYS 2026-03-11 10:00 -> 2026-03-13 10:00
Tara SUV CITY->CITY 14th-15th -> refused: no SUV available at BLR-CITY
Tara SUV MYS->MYS 14th-15th -> C3 KA01-3333 MYS->MYS 2026-03-14 10:00 -> 2026-03-15 10:00
Uma  SUV AIR->CITY 5th-7th -> refused: no SUV available at BLR-AIR for a one-way to BLR-CITY
Uma  SUV AIR->AIR 5th-7th -> C4 KA01-2222 BLR-AIR->BLR-AIR 2026-03-05 09:00 -> 2026-03-07 09:00
Vik  ECONOMY 3rd 18:00 -> 3rd 09:00 -> refused: return must be after pickup
cancel C4 (Uma) -> CANCELLED
pick up C1 at BLR-CITY -> refused: booked for pickup at BLR-AIR
pick up C1 at BLR-AIR -> PICKED_UP
cancel C1 -> refused: cannot go from PICKED_UP to CANCELLED
return C1 at BLR-AIR 12th 13:30, scratched bumper -> bill
    2 days SUV KA01-2222             6400.00
    GPS x2                            600.00
    late 270 min                     2000.00
    damage: bumper scratch           4000.00
    TOTAL                           13000.00
pick up C2 at BLR-CITY -> ok
return C2 at MYS 13th 09:40, dented door -> bill
    2 days SUV KA01-3333             6400.00
    FULL_COVER x2                    1200.00
    damage: door dent (covered)         0.00
    TOTAL                            7600.00
return C2 again -> refused: cannot go from RETURNED to RETURNED
```

Sam's airport one-way fails because the only airport SUV is busy and the other SUV is in the city. Tara's city booking on the 14th fails even though nothing overlaps: after Sam's one-way the city SUV will be in Mysuru, which is exactly where her second request finds it. Uma's one-way from the airport on the 5th is refused because KA01-2222 already has Riya's booking on the 10th at the airport; the round trip on the same dates is fine. Riya returns 270 minutes late: five started hours at 400.00 each (one eighth of 3200.00). Sam's dent is waived because he bought full cover.

> **Watch out:** `locationAt` must use the holds' return branches, not only the car's current `parkedAt`. A design that checks only where the car is today happily promises a car in Bengaluru for next week when an earlier one-way booking will have taken it to Mysuru.

## Concurrency and edge cases

The contention point is **one vehicle requested by several customers for overlapping windows**. The check (scan the calendar, project the location, look for later holds) and the write (append the hold) must not interleave with another thread's check, or both customers get a confirmation for the same car. `Vehicle.tryHold` is `synchronized`, so the whole decision is one atomic step per car. `RentalService` creates the reservation only after a successful hold, and `Reservation.moveTo` is synchronized so a pickup and a cancel cannot both win.

The demo first races eight customers for one SUV with mutually overlapping windows, then runs the same check-then-act without a lock, using a `CyclicBarrier` to force both threads past the check before either writes, so the failure shows up on every run instead of once in a thousand.

```java
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.*;

final class TimeRange {
    final LocalDateTime start, end;
    TimeRange(LocalDateTime start, LocalDateTime end) { this.start = start; this.end = end; }
    boolean overlaps(TimeRange o) { return start.isBefore(o.end) && o.start.isBefore(end); }
}

class Vehicle {
    final String plate;
    private final List<TimeRange> calendar = new ArrayList<>();
    Vehicle(String plate) { this.plate = plate; }
    synchronized boolean tryHold(TimeRange r) {
        for (TimeRange h : calendar) if (h.overlaps(r)) return false;
        calendar.add(r);
        return true;
    }
    synchronized int holds() { return calendar.size(); }
}

// Deliberately broken: same logic, no lock. Used only to show what the lock prevents.
class UnsafeVehicle {
    private final List<TimeRange> calendar = Collections.synchronizedList(new ArrayList<TimeRange>());
    boolean tryHold(TimeRange r, CyclicBarrier afterCheck) throws Exception {
        for (TimeRange h : new ArrayList<>(calendar)) if (h.overlaps(r)) return false;
        afterCheck.await(2, TimeUnit.SECONDS);      // force both threads past the check first
        calendar.add(r);
        return true;
    }
    int holds() { return calendar.size(); }
}

public class Main {
    static final LocalDateTime T0 = LocalDateTime.parse("2026-03-10T09:00");

    public static void main(String[] args) throws Exception {
        Vehicle suv = new Vehicle("KA01-2222");
        ExecutorService pool = Executors.newFixedThreadPool(8);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Boolean>> results = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            TimeRange r = new TimeRange(T0.plusHours(i), T0.plusHours(i + 48));   // all overlap each other
            results.add(pool.submit(() -> { go.await(); return suv.tryHold(r); }));
        }
        go.countDown();
        int won = 0;
        for (Future<Boolean> f : results) if (f.get(5, TimeUnit.SECONDS)) won++;
        System.out.println("8 customers, 1 SUV, overlapping 2-day windows");
        System.out.println("  confirmed " + won + ", holds on the car " + suv.holds());

        UnsafeVehicle unsafe = new UnsafeVehicle();
        CyclicBarrier bothChecked = new CyclicBarrier(2);
        TimeRange a = new TimeRange(T0, T0.plusHours(48)), b = new TimeRange(T0.plusHours(1), T0.plusHours(49));
        Future<Boolean> fa = pool.submit(() -> unsafe.tryHold(a, bothChecked));
        Future<Boolean> fb = pool.submit(() -> unsafe.tryHold(b, bothChecked));
        int unsafeWon = (fa.get(5, TimeUnit.SECONDS) ? 1 : 0) + (fb.get(5, TimeUnit.SECONDS) ? 1 : 0);
        System.out.println("Same race without the lock, both threads checked before either wrote");
        System.out.println("  confirmed " + unsafeWon + ", holds on the car " + unsafe.holds() + "  <- double booking");

        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
    }
}
```

```output
8 customers, 1 SUV, overlapping 2-day windows
  confirmed 1, holds on the car 1
Same race without the lock, both threads checked before either wrote
  confirmed 2, holds on the car 2  <- double booking
```

With the lock exactly one customer gets the car. Without it, both threads saw an empty calendar and both wrote: a double booking that a real counter discovers when two customers arrive for the same keys. In a database the same guarantee comes from locking the vehicle's row (`SELECT ... FOR UPDATE`) inside the reservation transaction, or an exclusion constraint on (vehicle, time range).

Edge cases to mention:

- **Return before pickup time, or a zero-length window:** rejected in the `TimeRange` constructor.
- **Back-to-back rentals:** half-open windows let one customer return at 09:00 and the next pick up at 09:00.
- **Previous renter is late:** the next customer's car may not be on the lot; buffer time between holds, or swap to another vehicle of the type at pickup.
- **Early return:** billed for the booked window here; a refund policy for unused days is another strategy.
- **Return at an unplanned branch:** refused in this version; the follow-up turns it into a drop fee and a calendar fix-up.
- **Cancel after pickup, or double return:** refused by `RentalStatus.canMoveTo`.
- **Late by 59 minutes:** inside grace, fee zero; at 61 minutes, two started hours.
- **Damage with full cover:** listed on the bill at zero so the record exists for the fleet team.
- **One-way into the middle of a busy calendar:** refused when any later hold exists, because that hold assumed the car comes back.

## Follow-ups interviewers ask

**1. "Charge a fee for one-way rentals, but waive it when the trip helps rebalance the fleet."** A `DropFeePolicy` strategy plus a decorator for the waiver. `Vehicle` and `RentalService.reserve` do not change. This is the Practice exercise.

**2. "Weekly rates."** A new `PricingStrategy` that charges six days for every full seven. `RentalService` receives it through the constructor; nothing else changes.

```java
class WeeklyCapPricing implements PricingStrategy {
    public long rentalCharge(VehicleType type, TimeRange booked) {
        long days = booked.billableDays();
        long chargedDays = (days / 7) * 6 + days % 7;
        return chargedDays * type.dailyRate;
    }
}
```

**3. "Let the customer return at any branch."** Accept the return, park the car there, charge an unplanned drop fee, and re-plan later holds: each later reservation whose pickup branch no longer matches is moved to another vehicle of its type or flagged for a transfer. That re-planning is the expensive part, which is why most companies require one-way trips to be declared up front.

**4. "Add maintenance blocks."** A maintenance window is just a `Hold` with no customer, returning to the same branch. `tryHold` already refuses overlaps with it.

**5. "Upgrade when the booked type is sold out."** Selection becomes a strategy: try the requested type, then the next type up at the same price. `Vehicle.tryHold` stays the only atomic step.

**6. "Notify the branch when a car is returned late."** An [Observer](#observer) on return events; billing does not change.

## Common mistakes

- **One `available` flag per car.** A car has many future bookings. Fix: a calendar of holds per vehicle.
- **Ignoring location.** Availability checked only by time sends customers to an empty lot. Fix: project the car's branch at the window's start from earlier holds.
- **One-way trips that strand later bookings.** Fix: refuse a one-way hold when the car has any later hold, or re-plan those holds explicitly.
- **Check and hold in separate calls.** Fix: one synchronized `tryHold` per vehicle.
- **Fee formulas inside `returnVehicle`.** Every promotion then edits the core flow. Fix: pricing and late-fee strategies.
- **Status as free-form strings.** Fix: an enum with an explicit transition table and one writer.

## Interview questions

**Q: How is car rental availability different from hotel room availability?**
Both need "no overlapping holds", but a car moves. Its location at the start of a requested window depends on the return branches of earlier holds, and a one-way hold changes where the car is for every later hold. So availability is time plus place, and both must be checked together.

**Q: Why refuse a one-way rental when the car has later bookings?**
Those bookings were accepted on the assumption that the car would be at their pickup branch. Sending it to another city breaks that promise silently. Refusing keeps every accepted reservation valid; the alternative is an explicit re-planning step that moves those later reservations to other cars.

**Q: Why an enum for the rental status instead of the State pattern?**
The statuses only gate which transition is legal; the work for each step lives in the service and does not vary by state. A transition table on the enum is short, readable and still rejects illegal moves in one place. If statuses started to carry different behaviour, State classes would be the next step.

**Q: How do you compute billable days and late fees without floating point?**
Billable days are started 24-hour blocks: `(minutes + 1439) / 1440`, minimum one, so a window of 24 hours and 30 minutes is two days. Late fees use started hours after the grace period, integer paise rates and an explicit cap. Everything is `long`, so the bill is exact and reproducible.

**Q: Why are pricing and late fees strategies rather than methods on `VehicleType`?**
The rules change independently of the vehicle catalogue (promotions, corporate contracts, regional pricing), and the same SUV can be priced differently by contract. Injected strategies let each rule be tested in isolation and swapped without touching the reservation flow.

**Q: Follow-up: two counters try to reserve the last SUV at the same time. What stops a double booking?**
Both requests reach `Vehicle.tryHold` on the same car, which is synchronized. The first thread checks and appends its hold; the second then sees the overlap and returns `false`, so the service tries the next car or reports none available. The demo shows the unlocked version confirming both.

**Q: Follow-up: the previous renter is three hours late and the next customer is at the counter. What does the system do?**
The calendar said the car would be back, but it is not. The service should swap the waiting reservation to another free vehicle of the same type (or better) at that branch, using the same atomic `tryHold`, and charge the late renter under the late-fee policy. Adding a buffer between holds reduces how often this happens.

**Q: Follow-up: how would you scale this to thousands of branches?**
Each vehicle's calendar is independent, so its lock (or database row) is the only coordination needed. Partition by region and keep a per-branch index of free vehicles for search, confirmed with `tryHold`.

## Practice

Add one-way drop fees. The base fee is a per-kilometre rate times the distance between the two branches, zero for a round trip, and a one-way between branches with no listed route is refused. Then add a rebalancing rule: when the destination branch has fewer cars of that type on its lot than its target, the fee is waived, because the customer is doing the company's repositioning for free.

**Hint:** Make `DropFeePolicy` a strategy, and implement the waiver as a decorator that asks the wrapped policy first (so route validation still happens) and then decides whether to return zero.

<details>
<summary>Show solution</summary>

`DistanceDropFee` holds a symmetric distance table. `RebalancingWaiver` wraps any `DropFeePolicy`, calls it first so unknown routes are still refused, then compares the destination's cars on the lot with its target. In the full system, `RentalService.reserve` would add the fee to the reservation's quote and the on-lot counts would come from the fleet. This uses the [Decorator](#decorator) pattern on a strategy.

```java
import java.util.*;

enum VehicleType { ECONOMY, SUV }

interface DropFeePolicy {
    long fee(VehicleType type, String from, String to);   // paise
}

// Base policy: a fee per kilometre between branches, zero for a round trip.
class DistanceDropFee implements DropFeePolicy {
    private final Map<String, Integer> km = new HashMap<>();
    private final long perKm;
    DistanceDropFee(long perKm) { this.perKm = perKm; }
    DistanceDropFee route(String a, String b, int distance) { km.put(a + "|" + b, distance); km.put(b + "|" + a, distance); return this; }
    public long fee(VehicleType type, String from, String to) {
        if (from.equals(to)) return 0;
        Integer d = km.get(from + "|" + to);
        if (d == null) throw new IllegalArgumentException("one-way " + from + "->" + to + " not offered");
        return d * perKm;
    }
}

// Decorator: waive the fee when the trip moves a car to a branch that is short of that type.
class RebalancingWaiver implements DropFeePolicy {
    private final DropFeePolicy inner;
    private final Map<String, Integer> target = new HashMap<>();   // "branch|TYPE" -> cars wanted on the lot
    private final Map<String, Integer> onLot = new HashMap<>();
    RebalancingWaiver(DropFeePolicy inner) { this.inner = inner; }
    void setTarget(String branch, VehicleType t, int n) { target.put(branch + "|" + t, n); }
    void setOnLot(String branch, VehicleType t, int n) { onLot.put(branch + "|" + t, n); }
    public long fee(VehicleType type, String from, String to) {
        long base = inner.fee(type, from, to);        // validates the route first
        String key = to + "|" + type;
        int want = target.containsKey(key) ? target.get(key) : 0;
        int have = onLot.containsKey(key) ? onLot.get(key) : 0;
        return have < want ? 0 : base;
    }
}

public class Main {
    static String fmt(long p) { return String.format("%d.%02d", p / 100, p % 100); }

    public static void main(String[] args) {
        DistanceDropFee distance = new DistanceDropFee(1500)   // 15.00 per km
                .route("BLR-AIR", "MYS", 180).route("BLR-AIR", "BLR-CITY", 35);
        RebalancingWaiver policy = new RebalancingWaiver(distance);
        policy.setTarget("MYS", VehicleType.SUV, 3);
        policy.setOnLot("MYS", VehicleType.SUV, 1);
        policy.setTarget("MYS", VehicleType.ECONOMY, 2);
        policy.setOnLot("MYS", VehicleType.ECONOMY, 4);

        String[][] trips = {
            {"SUV", "BLR-AIR", "BLR-AIR"},
            {"SUV", "BLR-AIR", "MYS"},
            {"ECONOMY", "BLR-AIR", "MYS"},
            {"ECONOMY", "BLR-AIR", "BLR-CITY"},
            {"SUV", "BLR-CITY", "MYS"},
        };
        for (String[] t : trips) {
            String label = String.format("%-8s %s -> %s", t[0], t[1], t[2]);
            try {
                System.out.printf("%-30s drop fee %s%n", label, fmt(policy.fee(VehicleType.valueOf(t[0]), t[1], t[2])));
            } catch (IllegalArgumentException e) {
                System.out.printf("%-30s refused: %s%n", label, e.getMessage());
            }
        }
    }
}
```

```output
SUV      BLR-AIR -> BLR-AIR    drop fee 0.00
SUV      BLR-AIR -> MYS        drop fee 0.00
ECONOMY  BLR-AIR -> MYS        drop fee 2700.00
ECONOMY  BLR-AIR -> BLR-CITY   drop fee 525.00
SUV      BLR-CITY -> MYS       refused: one-way BLR-CITY->MYS not offered
```

Mysuru wants three SUVs and has one, so the SUV one-way is free. It has more Economy cars than it wants, so that trip pays 180 km x 15.00. The city route is short and paid, and the city-to-Mysuru route is not offered, so it is refused before the waiver is consulted.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Interval booking per vehicle, plus location |
| Availability | Free for the window, at the pickup branch then, strands no later hold |
| Atomic step | `Vehicle.tryHold`: check and insert under the car's lock |
| Location | Projected from earlier holds' return branches |
| Lifecycle | Enum with transition table; one writer |
| Money | Strategies for price and late fee; `long` paise |
| Extras | `EnumSet` of per-day add-ons; full cover waives damage |
| Not used | State classes and add-on decorators: no behaviour to vary |

## Quiz

```quiz
[
  {"q": "An SUV at the city branch has a one-way hold to Mysuru on the 11th to 13th. A customer asks for it at the city branch on the 14th. What happens?", "options": ["Refused: on the 14th the car will be in Mysuru", "Accepted: no time overlap", "Accepted, and the car is moved back automatically", "Refused: SUVs cannot be booked twice in a week"], "answer": 0, "why": "The car's location at the start of the window comes from the return branch of the earlier hold."},
  {"q": "Why is a one-way hold refused when the car has a later booking?", "options": ["One-way trips are more expensive", "The later booking assumed the car would come back to its pickup branch", "Two holds cannot exist on one car", "Late fees cannot be computed"], "answer": 1, "why": "Accepting it would silently break an existing reservation's location."},
  {"q": "A car is returned 61 minutes late with a 60-minute grace period. How many hours are charged?", "options": ["0", "1", "61 minutes, pro rata", "2"], "answer": 3, "why": "Past the grace period the fee counts started hours of total lateness, and 61 minutes is two started hours."},
  {"q": "Why does the design use an enum transition table instead of State classes for the rental status?", "options": ["Enums are faster at runtime", "Java 8 does not support the State pattern", "The statuses only gate transitions; behaviour does not vary per state", "State classes cannot be synchronized"], "answer": 2, "why": "State pays off when actions behave differently per phase; here a transition table gives the same safety with less code."},
  {"q": "What does the CyclicBarrier in the unsafe demo show?", "options": ["That synchronized is slow", "That without one atomic check-and-insert both threads can confirm the same car", "That barriers prevent double booking", "That ArrayList is not thread-safe"], "answer": 1, "why": "It forces both threads past the check before either writes, reproducing the race deterministically."}
]
```
