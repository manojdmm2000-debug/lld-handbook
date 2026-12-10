---
title: Design a Ride Sharing Service
importance: Medium
minutes: 28
summary: A ride-hailing core with a ride lifecycle as State, nearest-driver matching as a Strategy, fares as a Strategy wrapped by a surge Decorator with the quote locked at request time, and an atomic driver claim that survives races with cancellation.
---

> **In one line:** Ride sharing is a ride state machine plus a market of scarce drivers: the interview checks that each transition is legal and atomic, that matching and pricing are swappable policies, and that two riders can never get the same driver.

> **Analogy:** Think of a taxi rank with a dispatcher. Passengers queue with a destination, the dispatcher calls the nearest free cab of the right size, the passenger reads out a code to the driver so nobody gets into the wrong car, and the meter runs from pickup to drop. When the queue is long and the rank is empty, the dispatcher quotes a higher price, and a passenger who was quoted keeps that price. Where the analogy breaks: a real rank has one dispatcher shouting names one at a time, while an app matches thousands of requests in parallel against drivers who move.

"Design the backend for a ride-hailing app like Uber, Lyft or Ola. A rider requests a ride, the system finds a nearby driver, the driver picks the rider up, drives to the destination, and the rider pays. Riders and drivers can cancel." The shape of the problem is **a lifecycle (REQUESTED, ACCEPTED, STARTED, COMPLETED, CANCELLED) and two policies (who gets matched, how much it costs) around one atomic claim**. Most candidates draw the entities quickly. The answers that stand out make cancellation rules explicit per state, put surge into the pricing chain rather than into `if` statements, lock the quoted price at request time, and show what happens when a match races with a cancel.

## Requirements

### Clarifying questions

1. **Which vehicle types?** BIKE and SEDAN in this version; matching only considers drivers of the requested type. More types are data.
2. **How is a driver chosen?** Nearest free driver of the right type within 3 km of the pickup, ties by driver id. Ratings, ETA by road and acceptance rates are follow-ups.
3. **Does the driver get to accept or decline?** Here the system assigns directly and the driver may cancel afterwards, which sends the ride back to matching without that driver. An offer-and-accept flow is the same shape as the food delivery practice.
4. **What can be cancelled, and at what cost?** Rider: free while REQUESTED, Rs 50 once a driver is on the way, not after the trip starts. Driver: allowed while ACCEPTED, the ride is re-matched. The grace-period version is the Practice exercise.
5. **How is the trip started safely?** The rider has a 4-digit OTP; the driver must enter it to start. Wrong OTP is refused.
6. **How is the fare computed?** Base + per km + per minute with a minimum, in integer paise, multiplied by a surge percentage. Distance and time come from the trip at completion.
7. **How does surge work, and when is it fixed?** Computed at request time from local supply (free drivers of the type within 3 km) and demand (waiting requests nearby plus this one): 2x if no supply or demand at least twice supply, 1.5x if demand exceeds supply, else 1x. The rider is charged the multiplier they were quoted.
8. **What if nobody is nearby?** The ride waits in REQUESTED; when any trip ends, waiting rides are re-matched oldest first.

> **Interview tip:** Say "the surge multiplier is locked when the rider confirms" early. It is a product rule with a design consequence (the ride stores its pricing object), and it heads off a whole branch of follow-up questions about prices changing mid-trip.

### Functional

- Register drivers with a vehicle type and location.
- Request a ride; compute the surge quote; match the nearest suitable driver or wait.
- Driver cancel: release the driver, re-match excluding them.
- Start the trip only with the correct OTP; complete it with distance and duration and compute the fare.
- Rider cancel with a fee that depends on the state.
- When a driver becomes free, serve waiting rides oldest first.

### Non-functional

- **No double assignment:** a driver is on at most one ride, even when two requests match them at the same instant.
- **No stuck drivers:** if a ride is cancelled while being matched, the driver is released.
- **Money:** long paise; surge applied as an integer percentage.
- **Determinism:** OTPs from a seeded `Random` in tests; tie-breaking by id.
- **Extensibility:** new matching rules, fare components and states without editing the existing ones.

### Out of scope

Maps, routing and ETAs, live location streaming, payments and payouts, ratings, ride pooling, scheduled rides, geospatial indexing (follow-up) and fraud checks. Locations are points on a metre grid with straight-line distance, and driver locations are not updated after a trip.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Location` | A point in metres with straight-line distance | `distanceTo` |
| `Rider` | The person requesting | fields only |
| `Driver` | Vehicle type, location and an atomic on-trip flag | `tryClaim`, `release`, `isFree` |
| `Ride` | Context: pickup, type, locked pricing, OTP, assigned driver, current state | `accept`, `start`, `complete`, `riderCancel`, `driverCancel` |
| `RideState` | Interface: what each event means in the current state; defaults refuse | same events |
| `RequestedState`, `AcceptedState`, `StartedState`, `CompletedState`, `CancelledState` | The lifecycle; each returns the next state | the events they allow |
| `MatchingStrategy` | Strategy: rank candidate drivers for a ride | `rank` |
| `NearestDriverStrategy` | Free drivers of the right type within a radius, nearest first | `rank` |
| `FareStrategy` | Strategy: fare from distance and duration | `fare` |
| `StandardFare` | Base, per km, per minute, minimum | `fare` |
| `SurgeFare` | Decorator: multiplies another `FareStrategy` by a percentage | `fare` |
| `RideService` | Computes surge, creates rides, claims drivers, keeps the waiting list | `request`, `match`, `serveWaiting` |

**Relationships.** `RideService` **aggregates** the drivers (drivers exist independently of the service object) and **owns** the waiting list. It **depends on** the `MatchingStrategy` and `FareStrategy` interfaces, injected in the constructor ([Dependency Inversion](#dependency-inversion-principle-dip)). A `Ride` has an **association** with one `Rider`, at most one current `Driver`, and one current `RideState`; it **holds** the `FareStrategy` it was quoted with, so the price rule travels with the ride. `SurgeFare` **wraps** another `FareStrategy` (a Decorator is both a realization and a composition). `VehicleType` is a small enum left out of the diagram.

## Class diagram

```mermaid
classDiagram
    class Location {
        ~int x
        ~int y
        ~distanceTo(Location o) long
    }
    class Rider {
        ~String name
    }
    class Driver {
        ~String id
        ~Location location
        ~tryClaim() boolean
        ~release()
        ~isFree() boolean
    }
    class Ride {
        ~String id
        ~String otp
        ~FareStrategy pricing
        -RideState state
        ~accept(Driver d) boolean
        ~start(String otp)
        ~complete(long metres, int minutes)
        ~riderCancel()
        ~driverCancel()
    }
    class RideState {
        <<interface>>
        +accept(Ride r, Driver d) RideState
        +start(Ride r, String otp) RideState
        +complete(Ride r, long metres, int minutes) RideState
        +riderCancel(Ride r) RideState
        +driverCancel(Ride r) RideState
    }
    class RequestedState
    class AcceptedState
    class StartedState
    class CompletedState
    class CancelledState
    class MatchingStrategy {
        <<interface>>
        +rank(Ride ride, Collection drivers, Set exclude) List
    }
    class NearestDriverStrategy
    class FareStrategy {
        <<interface>>
        +fare(long metres, int minutes) long
    }
    class StandardFare
    class SurgeFare {
        ~int percent
    }
    class RideService {
        ~request(Rider rider, Location pickup, VehicleType type) Ride
        ~match(Ride ride) boolean
        ~serveWaiting()
    }
    Ride --> Rider
    Ride --> Driver : assigned
    Ride --> RideState : current
    Ride --> FareStrategy : quoted
    Ride --> Location : pickup
    Driver --> Location
    RideState <|.. RequestedState
    RideState <|.. AcceptedState
    RideState <|.. StartedState
    RideState <|.. CompletedState
    RideState <|.. CancelledState
    MatchingStrategy <|.. NearestDriverStrategy
    FareStrategy <|.. StandardFare
    FareStrategy <|.. SurgeFare
    SurgeFare o-- FareStrategy : wraps
    RideService o-- Driver
    RideService --> MatchingStrategy
    RideService --> FareStrategy
```

## Patterns and why

**State, in `RideState` and its five implementations.** The same event means different things by phase: a rider cancel is free in `RequestedState`, costs a fee in `AcceptedState`, and is refused in `StartedState`. A driver cancel in `AcceptedState` returns `RequestedState`, which is the only backward arrow in the machine. Defaults refuse, so terminal states are empty classes. Adding `DriverArrivedState` (for a waiting-time charge) is one class and two changed transitions. See [State](#state).

**Strategy, in `MatchingStrategy` and `FareStrategy`.** Matching only ranks; `RideService.match` claims. Pricing only computes. Each can be replaced (ratings-weighted matching, a flat airport fare) without touching rides or states: the **Open/Closed Principle**. See [Strategy](#strategy).

**Decorator, in `SurgeFare`.** Surge is a multiplier on whatever fare rule is in force, so it wraps a `FareStrategy` instead of being a field inside `StandardFare`. Tolls, airport fees or a promo discount stack the same way, each in one class. See [Decorator](#decorator).

**Locked quote.** The ride stores the `SurgeFare` created at request time. When R3 is matched later, after supply has recovered, it is still charged the 2x it was quoted. This is a product rule expressed as an object reference, not as a timestamp lookup.

**Deliberately not used: Observer for notifications.** A production system would publish ride events to rider and driver apps. Here logging is the only consumer; add [Observer](#observer) the way the food delivery design does when real listeners exist.

> **Key insight:** The driver claim and the ride transition are two separate atomic steps, and the code orders them deliberately: claim the driver first, then try to accept the ride, and give the driver back if the ride was cancelled in between. Any other order either double-books a driver or strands one on a dead ride.

## Key flow

```mermaid
sequenceDiagram
    actor Rd as Rider
    participant S as RideService
    participant M as NearestDriverStrategy
    participant D as Driver
    participant R as Ride
    participant St as AcceptedState
    Rd->>S: request(pickup, SEDAN)
    S->>S: supply 2, demand 1, surge 100%
    S->>M: rank(ride, drivers, declined)
    M-->>S: D1 (500 m), D2 (2121 m)
    S->>D: tryClaim() on D1
    D-->>S: true
    S->>R: accept(D1)
    R-->>S: true, now ACCEPTED
    Note over R: D1 cancels
    R->>St: driverCancel(ride)
    St->>D: release(), add D1 to declined
    St-->>R: RequestedState
    S->>M: rank(ride, drivers, declined)
    M-->>S: D2
    S->>D: tryClaim() on D2
    S->>R: accept(D2)
```

The service computes the surge quote before matching, so the price the rider sees does not depend on who is matched. Ranking skips the bike that is closer than D1, because the type filter runs first. When D1 cancels, `AcceptedState` releases D1 and records it in the ride's declined set, so the re-match cannot offer the same driver again.

## Code

One file. The scenario covers type filtering, a driver cancel with re-match, a wrong OTP, a refused mid-trip cancel, a refused double completion, a surge zone with one driver and three riders (two wait), a driver handed to the oldest waiting ride, a free cancel while waiting, the locked 2x quote, and a late cancellation fee.

```java
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

// ---- Model ----
final class Location {
    final int x, y;   // metres on a city grid
    Location(int x, int y) { this.x = x; this.y = y; }
    long distanceTo(Location o) { return Math.round(Math.hypot(x - o.x, y - o.y)); }
}

enum VehicleType { BIKE, SEDAN }

class Rider {
    final String name;
    Rider(String name) { this.name = name; }
}

class Driver {
    final String id; final VehicleType type; Location location;
    private final AtomicBoolean onTrip = new AtomicBoolean(false);
    Driver(String id, VehicleType type, Location location) { this.id = id; this.type = type; this.location = location; }
    boolean isFree() { return !onTrip.get(); }
    boolean tryClaim() { return onTrip.compareAndSet(false, true); }   // the contention point
    void release() { onTrip.set(false); }
}

// ---- Fare: Strategy plus a surge Decorator ----
interface FareStrategy { long fare(long metres, int minutes); }

class StandardFare implements FareStrategy {
    private final long base, perKm, perMinute, minimum;   // paise
    StandardFare(long base, long perKm, long perMinute, long minimum) { this.base = base; this.perKm = perKm; this.perMinute = perMinute; this.minimum = minimum; }
    public long fare(long metres, int minutes) { return Math.max(minimum, base + perKm * metres / 1000 + perMinute * minutes); }
}

class SurgeFare implements FareStrategy {
    private final FareStrategy inner; final int percent;
    SurgeFare(FareStrategy inner, int percent) { this.inner = inner; this.percent = percent; }
    public long fare(long metres, int minutes) { return inner.fare(metres, minutes) * percent / 100; }
}

// ---- Matching Strategy ----
interface MatchingStrategy { List<Driver> rank(Ride ride, Collection<Driver> drivers, Set<String> exclude); }

class NearestDriverStrategy implements MatchingStrategy {
    private final long radius;
    NearestDriverStrategy(long radius) { this.radius = radius; }
    public List<Driver> rank(Ride ride, Collection<Driver> drivers, Set<String> exclude) {
        List<Driver> out = new ArrayList<>();
        for (Driver d : drivers)
            if (d.isFree() && d.type == ride.type && !exclude.contains(d.id) && d.location.distanceTo(ride.pickup) <= radius) out.add(d);
        out.sort(Comparator.comparingLong((Driver d) -> d.location.distanceTo(ride.pickup)).thenComparing(d -> d.id));
        return out;
    }
}

// ---- Ride lifecycle: State ----
interface RideState {
    String name();
    default RideState accept(Ride r, Driver d) { r.log("refused: cannot accept in " + name()); return this; }
    default RideState start(Ride r, String otp) { r.log("refused: cannot start in " + name()); return this; }
    default RideState complete(Ride r, long metres, int minutes) { r.log("refused: cannot complete in " + name()); return this; }
    default RideState riderCancel(Ride r) { r.log("refused: cannot cancel in " + name()); return this; }
    default RideState driverCancel(Ride r) { r.log("refused: driver cannot cancel in " + name()); return this; }
}

class RequestedState implements RideState {
    public String name() { return "REQUESTED"; }
    public RideState accept(Ride r, Driver d) { r.driver = d; r.log(d.id + " accepted, " + d.location.distanceTo(r.pickup) + " m away"); return new AcceptedState(); }
    public RideState riderCancel(Ride r) { r.log("cancelled by rider, fee Rs 0"); return new CancelledState(); }
}

class AcceptedState implements RideState {
    static final long LATE_CANCEL_FEE = 5000;
    public String name() { return "ACCEPTED"; }
    public RideState start(Ride r, String otp) {
        if (!r.otp.equals(otp)) { r.log("refused: wrong OTP"); return this; }
        r.log("trip started"); return new StartedState();
    }
    public RideState riderCancel(Ride r) {
        r.log("cancelled by rider, fee " + RideService.rupees(LATE_CANCEL_FEE));
        r.driver.release();
        return new CancelledState();
    }
    public RideState driverCancel(Ride r) {
        r.log(r.driver.id + " cancelled, back to matching");
        r.declined.add(r.driver.id);
        r.driver.release(); r.driver = null;
        return new RequestedState();
    }
}

class StartedState implements RideState {
    public String name() { return "STARTED"; }
    public RideState complete(Ride r, long metres, int minutes) {
        long fare = r.pricing.fare(metres, minutes);
        r.log("completed " + metres + " m, " + minutes + " min, fare " + RideService.rupees(fare));
        r.driver.release();
        return new CompletedState();
    }
}

class CompletedState implements RideState { public String name() { return "COMPLETED"; } }
class CancelledState implements RideState { public String name() { return "CANCELLED"; } }

class Ride {
    final String id; final Rider rider; final Location pickup; final VehicleType type;
    final FareStrategy pricing;               // quote locked at request time
    final String otp;
    // written under this ride's lock (driverCancel), read under the service's lock (match): needs a concurrent set
    final Set<String> declined = Collections.newSetFromMap(new ConcurrentHashMap<String, Boolean>());
    Driver driver;
    private RideState state = new RequestedState();

    Ride(String id, Rider rider, Location pickup, VehicleType type, FareStrategy pricing, String otp) {
        this.id = id; this.rider = rider; this.pickup = pickup; this.type = type; this.pricing = pricing; this.otp = otp;
    }
    synchronized String state() { return state.name(); }
    synchronized boolean accept(Driver d) { RideState before = state; state = state.accept(this, d); return state != before; }
    synchronized void start(String otp) { state = state.start(this, otp); }
    synchronized void complete(long metres, int minutes) { state = state.complete(this, metres, minutes); }
    synchronized void riderCancel() { state = state.riderCancel(this); }
    synchronized void driverCancel() { state = state.driverCancel(this); }
    void log(String msg) { System.out.println("  " + id + " [" + state.name() + "] " + msg); }
}

// ---- Service: surge, matching, waiting rides ----
class RideService {
    private final List<Driver> drivers = new ArrayList<>();
    private final MatchingStrategy matching;
    private final FareStrategy baseFare;
    private final List<Ride> waiting = new ArrayList<>();
    private final Random otpRandom = new Random(7);
    private final long surgeRadius;
    private int seq;

    RideService(MatchingStrategy matching, FareStrategy baseFare, long surgeRadius) { this.matching = matching; this.baseFare = baseFare; this.surgeRadius = surgeRadius; }
    void addDriver(Driver d) { drivers.add(d); }

    synchronized Ride request(Rider rider, Location pickup, VehicleType type) {
        int supply = 0, demand = 1;
        for (Driver d : drivers) if (d.isFree() && d.type == type && d.location.distanceTo(pickup) <= surgeRadius) supply++;
        for (Ride w : waiting) if (w.type == type && w.pickup.distanceTo(pickup) <= surgeRadius) demand++;
        int pct = supply == 0 || demand >= 2 * supply ? 200 : demand > supply ? 150 : 100;
        Ride ride = new Ride("R" + (++seq), rider, pickup, type, new SurgeFare(baseFare, pct), String.format("%04d", otpRandom.nextInt(10000)));
        System.out.println("  " + ride.id + " " + rider.name + " wants a " + type + ", supply " + supply + ", demand " + demand + ", surge " + pct + "%");
        if (!match(ride)) { waiting.add(ride); ride.log("no driver nearby, waiting"); }
        return ride;
    }

    synchronized boolean match(Ride ride) {
        for (Driver d : matching.rank(ride, drivers, ride.declined)) {
            if (!d.tryClaim()) continue;          // another ride got this driver first: try the next one
            if (ride.accept(d)) return true;
            d.release();                          // ride was cancelled meanwhile: give the driver back
            return false;
        }
        return false;
    }

    // Called after a trip ends or a ride is cancelled: hand freed drivers to waiting rides, oldest first.
    synchronized void serveWaiting() {
        Iterator<Ride> it = waiting.iterator();
        while (it.hasNext()) {
            Ride r = it.next();
            if (!r.state().equals("REQUESTED")) it.remove();
            else if (match(r)) it.remove();
        }
    }

    static String rupees(long paise) { return String.format("Rs %d.%02d", paise / 100, paise % 100); }
}

public class Main {
    public static void main(String[] args) {
        RideService svc = new RideService(new NearestDriverStrategy(3000), new StandardFare(5000, 1200, 150, 8000), 3000);
        svc.addDriver(new Driver("D1", VehicleType.SEDAN, new Location(500, 0)));
        svc.addDriver(new Driver("D2", VehicleType.SEDAN, new Location(1500, 1500)));
        svc.addDriver(new Driver("D3", VehicleType.BIKE, new Location(200, 100)));
        svc.addDriver(new Driver("D4", VehicleType.SEDAN, new Location(10000, 500)));

        System.out.println("> downtown: nila requests a sedan");
        Ride r1 = svc.request(new Rider("nila"), new Location(0, 0), VehicleType.SEDAN);
        System.out.println("> D1 cancels; rematch");
        r1.driverCancel();
        svc.match(r1);
        System.out.println("> start with a wrong OTP, then the right one");
        r1.start("0000");
        r1.start(r1.otp);
        System.out.println("> nila tries to cancel mid-trip, then the trip ends");
        r1.riderCancel();
        r1.complete(10000, 25);
        r1.complete(10000, 25);

        System.out.println("> stadium: three riders, one sedan nearby");
        Ride r2 = svc.request(new Rider("omar"), new Location(10000, 0), VehicleType.SEDAN);
        Ride r3 = svc.request(new Rider("lena"), new Location(10200, 0), VehicleType.SEDAN);
        Ride r4 = svc.request(new Rider("ivan"), new Location(10100, 100), VehicleType.SEDAN);
        System.out.println("> omar's trip ends; D4 is handed to the oldest waiting ride");
        r2.start(r2.otp);
        r2.complete(4000, 12);
        svc.serveWaiting();
        System.out.println("> ivan gives up; lena rides at her locked surge quote");
        r4.riderCancel();
        r3.start(r3.otp);
        r3.complete(4000, 12);
        System.out.println("> a late cancellation");
        Ride r5 = svc.request(new Rider("nila"), new Location(0, 0), VehicleType.SEDAN);
        r5.riderCancel();
        System.out.println("  states: " + r1.state() + " " + r2.state() + " " + r3.state() + " " + r4.state() + " " + r5.state());
    }
}
```

```output
> downtown: nila requests a sedan
  R1 nila wants a SEDAN, supply 2, demand 1, surge 100%
  R1 [REQUESTED] D1 accepted, 500 m away
> D1 cancels; rematch
  R1 [ACCEPTED] D1 cancelled, back to matching
  R1 [REQUESTED] D2 accepted, 2121 m away
> start with a wrong OTP, then the right one
  R1 [ACCEPTED] refused: wrong OTP
  R1 [ACCEPTED] trip started
> nila tries to cancel mid-trip, then the trip ends
  R1 [STARTED] refused: cannot cancel in STARTED
  R1 [STARTED] completed 10000 m, 25 min, fare Rs 207.50
  R1 [COMPLETED] refused: cannot complete in COMPLETED
> stadium: three riders, one sedan nearby
  R2 omar wants a SEDAN, supply 1, demand 1, surge 100%
  R2 [REQUESTED] D4 accepted, 500 m away
  R3 lena wants a SEDAN, supply 0, demand 1, surge 200%
  R3 [REQUESTED] no driver nearby, waiting
  R4 ivan wants a SEDAN, supply 0, demand 2, surge 200%
  R4 [REQUESTED] no driver nearby, waiting
> omar's trip ends; D4 is handed to the oldest waiting ride
  R2 [ACCEPTED] trip started
  R2 [STARTED] completed 4000 m, 12 min, fare Rs 116.00
  R3 [REQUESTED] D4 accepted, 539 m away
> ivan gives up; lena rides at her locked surge quote
  R4 [REQUESTED] cancelled by rider, fee Rs 0
  R3 [ACCEPTED] trip started
  R3 [STARTED] completed 4000 m, 12 min, fare Rs 232.00
> a late cancellation
  R5 nila wants a SEDAN, supply 2, demand 1, surge 100%
  R5 [REQUESTED] D1 accepted, 500 m away
  R5 [ACCEPTED] cancelled by rider, fee Rs 50.00
  states: COMPLETED COMPLETED COMPLETED CANCELLED CANCELLED
```

R1's fare is Rs 50 base + 10 km at Rs 12 + 25 minutes at Rs 1.50 = Rs 207.50. At the stadium, R2 takes the only sedan, so R3 sees zero supply (2x) and R4 sees zero supply and a demand of two, the waiting R3 plus itself (2x). When R2 completes, `serveWaiting` gives D4 to R3, the oldest waiting ride. R3 pays Rs 232.00, twice R2's fare for the same trip, because its quote was locked at request time. R4 cancels free because it never left REQUESTED; R5 pays the flat fee because a driver was already on the way.

> **Watch out:** Never mark a driver busy by setting a field after you have chosen them ("if free then busy = true"). Two requests can both read "free". The claim must be a single compare-and-set, and the code that wins it is responsible for releasing it on every path that does not end in an accepted ride.

## Concurrency and edge cases

Two contention points matter:

1. **Two rides, one driver.** Both rank the same nearest driver. `Driver.tryClaim` is `AtomicBoolean.compareAndSet(false, true)`, so exactly one wins; the loser continues down its ranked list. See [Atomic Operations and CAS](#atomic-operations-and-cas).
2. **Match versus cancel.** The rider cancels while the service is matching. The service has already claimed the driver when `Ride.accept` finds the ride CANCELLED and returns false; the service then releases the driver. `Ride`'s methods are `synchronized`, so a cancel and an accept on the same ride are ordered, never interleaved.

The demo runs 2,000 trials of each race.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

class Driver {
    final AtomicBoolean onTrip = new AtomicBoolean();
    boolean tryClaim() { return onTrip.compareAndSet(false, true); }
    void release() { onTrip.set(false); }
}

class Ride {
    private String state = "REQUESTED";
    private Driver driver;
    synchronized boolean accept(Driver d) {
        if (!state.equals("REQUESTED")) return false;
        state = "ACCEPTED"; driver = d; return true;
    }
    synchronized void riderCancel() {
        if (state.equals("ACCEPTED")) driver.release();
        if (state.equals("REQUESTED") || state.equals("ACCEPTED")) state = "CANCELLED";
    }
    synchronized String state() { return state; }
}

public class Main {
    // Same order as RideService.match: claim the driver, then accept; undo the claim if the ride is gone.
    static boolean match(Ride ride, Driver d) {
        if (!d.tryClaim()) return false;
        if (ride.accept(d)) return true;
        d.release();
        return false;
    }

    public static void main(String[] args) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        int trials = 2000, broken = 0;
        for (int t = 0; t < trials; t++) {
            Driver d = new Driver();
            Ride a = new Ride(), b = new Ride();
            CountDownLatch go = new CountDownLatch(1);
            Future<Boolean> fa = pool.submit(() -> { go.await(); return match(a, d); });
            Future<Boolean> fb = pool.submit(() -> { go.await(); return match(b, d); });
            go.countDown();
            boolean wa = fa.get(5, TimeUnit.SECONDS), wb = fb.get(5, TimeUnit.SECONDS);
            if (wa == wb) broken++;                                   // both or neither got the driver
        }
        System.out.println("two riders, one driver, " + trials + " trials");
        System.out.println("  trials without exactly one winner: " + broken);

        int leaked = 0, cancelled = 0;
        for (int t = 0; t < trials; t++) {
            Driver d = new Driver();
            Ride r = new Ride();
            CountDownLatch go = new CountDownLatch(1);
            Future<Boolean> m = pool.submit(() -> { go.await(); return match(r, d); });
            Future<?> c = pool.submit(() -> { go.await(); r.riderCancel(); return null; });
            go.countDown();
            m.get(5, TimeUnit.SECONDS); c.get(5, TimeUnit.SECONDS);
            if (d.onTrip.get()) leaked++;                              // driver stuck on a cancelled ride
            if (r.state().equals("CANCELLED")) cancelled++;
        }
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        System.out.println("match races rider cancel, " + trials + " trials");
        System.out.println("  rides ending CANCELLED: " + cancelled + ", drivers left stuck on them: " + leaked);
    }
}
```

```output
two riders, one driver, 2000 trials
  trials without exactly one winner: 0
match races rider cancel, 2000 trials
  rides ending CANCELLED: 2000, drivers left stuck on them: 0
```

Each trial of the first race has exactly one winner. In the second, every ride ends cancelled (cancel is legal from both REQUESTED and ACCEPTED), and whichever order the threads ran in, the driver is free afterwards: either the cancel released them from an accepted ride, or the matcher released them after `accept` was refused. Reversing the order (accept the ride, then claim the driver) would let two rides be accepted with one driver. See [Thread Safety](#thread-safety).

`RideService.request`, `match` and `serveWaiting` are `synchronized` in the main program, which is simple and correct for one process; at scale you partition by city cell and rely on the per-driver compare-and-set, which is already the real guard. Two locks are in play, the service's and each ride's, so state shared between them must not rely on either one: the ride's `declined` set is written by `driverCancel` under the ride's lock and read by `match` under the service's lock, which is why it is a concurrent set (`Collections.newSetFromMap(new ConcurrentHashMap<>())`) rather than a plain `HashSet`.

Edge cases to mention:

- **No driver within the radius:** the ride waits; it is re-matched when a trip ends, oldest first.
- **Driver cancels:** back to REQUESTED, re-match excluding that driver; no fee for the rider.
- **Wrong OTP:** refused, the ride stays ACCEPTED; real systems also limit attempts.
- **Double completion (retry from the driver app):** refused by `CompletedState`; with a network API, make completion idempotent by ride id. See [Idempotency](#idempotency).
- **Rider cancels while waiting:** free; `serveWaiting` drops non-REQUESTED rides from the list.
- **Surge changes after the quote:** the ride keeps its quoted multiplier.
- **Wrong vehicle type nearby:** filtered before distance, so a nearby bike never serves a sedan request.
- **Driver goes offline while assigned:** treat as a driver cancel after a heartbeat timeout.

## Follow-ups interviewers ask

**1. "Prefer highly rated drivers within the radius."** A new `MatchingStrategy`; `RideService` and the states do not change.

```java
class RatedNearbyStrategy implements MatchingStrategy {
    private final long radius;
    private final Map<String, Integer> ratingTimesTen;   // 47 means 4.7
    RatedNearbyStrategy(long radius, Map<String, Integer> ratingTimesTen) { this.radius = radius; this.ratingTimesTen = ratingTimesTen; }
    public List<Driver> rank(Ride ride, Collection<Driver> drivers, Set<String> exclude) {
        List<Driver> out = new ArrayList<>();
        for (Driver d : drivers)
            if (d.isFree() && d.type == ride.type && !exclude.contains(d.id) && d.location.distanceTo(ride.pickup) <= radius) out.add(d);
        out.sort(Comparator.comparingInt((Driver d) -> -ratingTimesTen.getOrDefault(d.id, 40))
                .thenComparingLong(d -> d.location.distanceTo(ride.pickup)));
        return out;
    }
}
```

**2. "Add an airport fee and promo codes."** More decorators: `new PromoFare(new AirportFee(new SurgeFare(standard, 150), 10000), 20)`. No existing class changes.

**3. "Charge for waiting time after the driver arrives."** Add `DriverArrivedState` between ACCEPTED and STARTED; it records the arrival time from an injected clock, and the fare adds waiting minutes. Only the states touching that arrow change.

**4. "Ride pooling."** A ride becomes a trip with several riders; the driver's boolean becomes a seat counter claimed with a compare-and-set loop, and the fare splits by distance shared. A big change, so say it is a different aggregate, not a flag on `Ride`.

**5. "Find nearby drivers fast in a city of 50,000 drivers."** Replace the linear scan with a spatial index (a grid of cells or a geohash) maintained as drivers report locations. `MatchingStrategy` asks the index for candidates; the claim stays the same.

**6. "Scheduled rides."** A `ScheduledState` before REQUESTED, plus a scheduler that moves rides into matching some minutes before pickup.

**7. "Make surge smoother."** Replace the step function with a `SurgePolicy` interface (demand, supply to percent) and cap it. `RideService` calls the policy; the rest is unchanged.

## Common mistakes

- **A `status` string with setters.** Illegal transitions, such as cancelling a started trip, slip through. Fix: State objects with refusing defaults.
- **Check-then-set on driver availability.** Two rides share a driver. Fix: compare-and-set claim.
- **Accepting the ride before claiming the driver.** A lost claim leaves an ACCEPTED ride with no driver. Fix: claim first, accept second, release on failure.
- **Recomputing surge at completion.** The rider pays a price they never saw. Fix: store the quoted pricing on the ride.
- **Surge as a field inside the fare class.** Every new fee edits that class. Fix: decorators around a `FareStrategy`.
- **`double` for money and fares.** Fix: long paise and integer percentages.
- **Re-matching to the driver who just cancelled.** Fix: keep a per-ride declined set.

## Interview questions

**Q: Why use the State pattern for a ride?**
Because cancellation, start and completion each mean something different per phase, and the backward arrow (driver cancel returns to REQUESTED) is easy to get wrong with flags. Each state class shows exactly which events it accepts, and defaults refuse everything else.

**Q: Why is surge a Decorator rather than part of `StandardFare`?**
Surge multiplies whatever fare rule applies, including future ones (airport flat fares, rentals). As a wrapper it composes with them and with other add-ons, and `StandardFare` stays focused on distance and time.

**Q: When is the price fixed, and how does the code enforce it?**
At request time. The service builds a `SurgeFare` with the current multiplier and stores it on the ride; completion uses that object. A later change in supply cannot alter the fare of a ride already quoted.

**Q: What does the matching strategy do, and what does it deliberately not do?**
It filters (type, radius, not declined, free) and ranks by distance. It does not claim drivers. Claiming is done once, in the service, with compare-and-set, so no strategy can break the one-ride-per-driver rule.

**Q: How do you prevent a rider from getting into the wrong car?**
The ride holds an OTP that only the rider sees; `AcceptedState.start` refuses a wrong code. It also prevents a driver from starting a trip, and the meter, before the rider is in the car.

**Q: Follow-up: two riders request at the same moment and the same driver is nearest to both. What happens?**
Both call `tryClaim` on that driver; compare-and-set lets exactly one through. The other continues to its next-ranked driver, or waits if none is left. The demo confirms no trial ever has zero or two winners.

**Q: Follow-up: the rider cancels while the system is in the middle of matching. Can the driver get stuck?**
No. The service claims the driver, then calls `Ride.accept`, which is synchronized and refuses if the ride is already cancelled; the service then releases the driver. If the cancel comes after the accept, `AcceptedState.riderCancel` releases the driver.

**Q: Follow-up: how would matching scale to a large city?**
Index drivers by location cell, look up the pickup's cell and its neighbours, and rank only those. Partition the service by city region so each partition handles its own requests; the per-driver atomic claim remains the correctness guard across partitions.

**Q: How should the fee for a rider cancellation be decided?**
By the state the ride is in when the cancel commits, plus time rules: free before acceptance and within a short grace period, a flat fee after that, free again if the driver is late beyond the promised ETA. Inject a clock so the rules are testable.

## Practice

Replace the flat late-cancellation fee with a fairer rule. A rider cancel is free while REQUESTED and within 2 minutes of acceptance, costs Rs 50 after that, and is free again if the driver has not arrived by the ETA promised at acceptance (6 minutes here). A second cancel is refused. Tests must be able to move time.

**Hint:** Record the acceptance instant and the promised arrival instant from an injected `java.time.Clock`, and put the fee rule in its own `CancellationPolicy` so the ride only asks "what fee, now?".

<details>
<summary>Show solution</summary>

`CancellationPolicy` is a pure function of three instants, so it is easy to test on its own. `CancellableRide` records the instants when it is accepted and asks the policy at cancel time. In the full design, `AcceptedState.riderCancel` would call the policy instead of using the constant.

```java
import java.time.*;

// Rider cancellation fee: free before acceptance and within a grace period after it,
// a flat fee after that, and free again if the driver is late beyond the promised ETA.
class CancellationPolicy {
    private final Duration grace;
    private final long feePaise;
    CancellationPolicy(Duration grace, long feePaise) { this.grace = grace; this.feePaise = feePaise; }

    long fee(Instant acceptedAt, Instant promisedArrival, Instant now) {
        if (acceptedAt == null) return 0;                                    // still REQUESTED
        if (now.isBefore(acceptedAt.plus(grace))) return 0;                  // changed their mind quickly
        if (now.isAfter(promisedArrival)) return 0;                          // driver is late: not the rider's fault
        return feePaise;
    }
}

class CancellableRide {
    private final Clock clock;
    private final CancellationPolicy policy;
    private Instant acceptedAt, promisedArrival;
    private String state = "REQUESTED";
    CancellableRide(Clock clock, CancellationPolicy policy) { this.clock = clock; this.policy = policy; }

    synchronized void accept(Duration eta) {
        acceptedAt = clock.instant();
        promisedArrival = acceptedAt.plus(eta);
        state = "ACCEPTED";
    }
    synchronized String cancel() {
        if (!state.equals("REQUESTED") && !state.equals("ACCEPTED")) return "refused in " + state;
        long fee = policy.fee(acceptedAt, promisedArrival, clock.instant());
        state = "CANCELLED";
        return String.format("cancelled, fee Rs %d.%02d", fee / 100, fee % 100);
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

public class Main {
    static String scenario(String label, long minutesAfterAccept, boolean accept) {
        MutableClock clock = new MutableClock(Instant.parse("2026-08-14T18:00:00Z"));
        CancellableRide ride = new CancellableRide(clock, new CancellationPolicy(Duration.ofMinutes(2), 5000));
        if (accept) ride.accept(Duration.ofMinutes(6));
        clock.advance(Duration.ofMinutes(minutesAfterAccept));
        String first = ride.cancel();
        return label + ": " + first + " | again: " + ride.cancel();
    }

    public static void main(String[] args) {
        System.out.println(scenario("before acceptance", 3, false));
        System.out.println(scenario("1 min after accept", 1, true));
        System.out.println(scenario("4 min after accept", 4, true));
        System.out.println(scenario("9 min, driver late", 9, true));
    }
}
```

```output
before acceptance: cancelled, fee Rs 0.00 | again: refused in CANCELLED
1 min after accept: cancelled, fee Rs 0.00 | again: refused in CANCELLED
4 min after accept: cancelled, fee Rs 50.00 | again: refused in CANCELLED
9 min, driver late: cancelled, fee Rs 0.00 | again: refused in CANCELLED
```

The four scenarios cover each branch of the rule: never accepted, inside the grace period, the fee window, and a late driver. Every second cancel is refused by the terminal state.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Ride lifecycle plus matching and pricing policies around one atomic claim |
| States | REQUESTED, ACCEPTED, STARTED, COMPLETED, CANCELLED; driver cancel goes back to REQUESTED |
| Matching | Strategy filters and ranks; the service claims with compare-and-set |
| Pricing | `FareStrategy` wrapped by `SurgeFare`; quote locked on the ride |
| Claim order | Claim driver, accept ride, release driver if the accept fails |
| Waiting | No driver nearby: wait, re-match oldest first when a trip ends |
| Safety | OTP to start; declined set on re-match |
| Money | Long paise, integer surge percent |

## Quiz

```quiz
[
  {"q": "A driver cancels after accepting. What state does the ride move to in this design?", "options": ["CANCELLED", "COMPLETED", "REQUESTED, and it is re-matched without that driver", "STARTED"], "answer": 2, "why": "A driver cancel is the one backward transition; the ride returns to matching and the driver is added to its declined set."},
  {"q": "Why does each Ride keep the FareStrategy it was created with?", "options": ["So the surge multiplier quoted at request time is the one charged", "Because strategies cannot be shared", "To make Ride serializable", "So drivers can choose their own fares"], "answer": 0, "why": "Locking the quote is a product rule; storing the pricing object on the ride enforces it without timestamps."},
  {"q": "In what order should matching claim the driver and accept the ride?", "options": ["Accept the ride, then set the driver busy", "Either order is safe if both are synchronized", "Accept the ride, then claim the driver with compare-and-set", "Claim the driver with compare-and-set, accept the ride, release the driver if the accept fails"], "answer": 3, "why": "Claim-first means a lost claim changes nothing, and a refused accept (ride cancelled) hands the driver back."},
  {"q": "Which pattern fits surge pricing best here?", "options": ["Singleton", "Decorator around a FareStrategy", "Observer on the Ride", "A boolean flag in StandardFare"], "answer": 1, "why": "Surge multiplies whatever fare rule applies, and stacking further fees works the same way."},
  {"q": "Two riders request at once and both rank driver D1 first. How many get D1?", "options": ["Exactly one; the other tries its next driver or waits", "Both, until one cancels", "Neither, because of the conflict", "It depends on the thread pool size"], "answer": 0, "why": "compareAndSet on the driver's on-trip flag lets exactly one claim succeed."}
]
```
