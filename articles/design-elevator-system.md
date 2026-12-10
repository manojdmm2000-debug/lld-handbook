---
title: Design an Elevator System
importance: High
minutes: 23
summary: A multi-car elevator system with car states, hall and car calls, a pluggable dispatch strategy, LOOK and a tick-based simulation.
---

> **In one line:** An elevator system is two decisions kept apart: a controller that decides *which car* answers a hall call (a swappable Strategy), and a car that decides *which floor is next* and what it may do right now (LOOK scheduling plus a State machine).

> **Analogy:** Think of a hotel concierge with several drivers. Guests in the lobby ask the concierge for a ride, and the concierge picks the driver who is closest and already heading that way. Once a guest is inside a car, they tell the driver directly where to stop, and the driver plans the route without asking the concierge. Where the analogy breaks: drivers can overtake and turn around anywhere, but an elevator car must finish its sweep in one direction before reversing, and its doors must never open between floors.

"Design an elevator system for a building with N floors and M elevators." The shape of the problem is a **scheduler plus small state machines in simulated time**. People on a floor press up or down (a hall call), people inside a car press a floor (a car call), and something must assign hall calls to cars, move cars, cycle doors and never do anything unsafe. Strong candidates separate the dispatch policy from the car's movement rules, make time explicit with ticks so behaviour is testable, and can explain why a car going up passes a person who wants to go down.

## Requirements

### Clarifying questions

1. **How many floors and cars?** Assume 10 floors (0 to 9) and 2 cars for the demo, with both numbers as constructor parameters.
2. **What request types exist?** Hall calls (a floor plus a desired direction) and car calls (a floor chosen inside a specific car). Both are needed because they are routed differently.
3. **Who decides which car serves a hall call?** A central controller using a pluggable policy. Car calls always go to the car they were pressed in.
4. **What scheduling rule does a car follow?** LOOK: keep moving in the current direction while there are stops ahead, then reverse; rest when there are no stops.
5. **How long does a move or door cycle take?** Model time as ticks: one floor per tick, doors stay open for 2 ticks. Real seconds are irrelevant to the design and make tests flaky.
6. **Capacity and weight?** Out of scope for the core; mention it as a follow-up (a full car skips hall calls).
7. **What safety rules matter?** Doors never open while moving; the door-open button is refused while moving. Requests for floors that do not exist are rejected.
8. **Emergency modes (fire recall, maintenance)?** Follow-ups; the Practice section builds fire recall.
9. **Does a passing car stop for an opposite-direction hall call?** In the core, a car stops at every floor assigned to it; direction-aware stops are a follow-up.

> **Interview tip:** Say early that you will simulate time with a `tick()` method. It answers "how do you test this?" before it is asked and removes `Thread.sleep` from the design.

### Functional

- Accept hall calls (floor, direction) and car calls (car, floor) at any time.
- Assign each hall call to one car using the configured dispatch strategy.
- Move each car one floor per tick toward its next stop using LOOK.
- Open doors on arrival at a stop, keep them open for a fixed number of ticks, then close and continue.
- Hold the doors if a new call arrives for the floor the car is standing at.
- Refuse unsafe or invalid actions: door-open while moving, floors outside the building.

### Non-functional

- **Deterministic and testable:** the same inputs produce the same trace; no wall-clock time.
- **Safety first:** no transition from a moving state to doors open except on arrival.
- **Extensible policies:** a new dispatch algorithm is a new class; the controller and cars do not change.
- **Thread-safe input:** buttons are pressed from many threads while the controller runs its loop.

### Out of scope

Weight sensors, acceleration profiles, door obstruction sensors, destination dispatch, energy optimisation, multiple elevator banks and the motor drive protocol.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `ElevatorController` | Accepts requests, assigns hall calls through the strategy, advances time | `submit`, `tick`, `car` |
| `DispatchStrategy` | Interface: choose a car for a hall call | `choose` |
| `NearestCarStrategy` | Cost = distance, plus a penalty if the car is busy and the call is behind it or in the other direction | `choose` |
| `ElevatorCar` | Floor, direction, stop set, door timer and current state; LOOK next-stop logic | `addStop`, `tick`, `pressOpenDoor`, `nextMove`, `openDoors` |
| `CarState` | Enum of states with per-state behaviour: `IDLE`, `MOVING_UP`, `MOVING_DOWN`, `DOORS_OPEN` | `tick`, `openDoorButton` |
| `Request` | Interface for anything that names a target floor | `floor` |
| `HallCall`, `CarCall` | Immutable request types: floor plus direction, or car id plus floor | fields only |
| `Direction` | Enum `UP`, `DOWN` | none |

**Relationships.** `ElevatorController` **aggregates** its `ElevatorCar` list: cars are created outside and outlive any controller restart. It has an **association** with one injected `DispatchStrategy`. Each `ElevatorCar` **composes** its stop set and door timer and is associated with one current `CarState`. `HallCall` and `CarCall` **realize** `Request`. The states use the car only through method arguments, so one enum constant can serve every car.

## Class diagram

```mermaid
classDiagram
    class ElevatorController {
        -int floors
        -List cars
        -DispatchStrategy strategy
        -Queue inbox
        +submit(Request r)
        +tick()
        +car(int id) ElevatorCar
    }
    class DispatchStrategy {
        <<interface>>
        +choose(List cars, HallCall call, int floors) ElevatorCar
    }
    class NearestCarStrategy {
        -cost(ElevatorCar car, HallCall call, int floors) int
    }
    class ElevatorCar {
        +int id
        -int floor
        -Direction direction
        -CarState state
        -TreeSet stops
        -int doorTimer
        +addStop(int f)
        +tick(int now)
        +pressOpenDoor(int now)
        +isIdle() boolean
        ~stopHere() boolean
        ~moveBy(int delta)
        ~openDoors() CarState
        ~nextMove() CarState
    }
    class CarState {
        <<enumeration>>
        IDLE
        MOVING_UP
        MOVING_DOWN
        DOORS_OPEN
        +tick(ElevatorCar car) CarState
        +openDoorButton(ElevatorCar car) CarState
    }
    class Request {
        <<interface>>
        +floor() int
    }
    class HallCall {
        +int floor
        +Direction direction
    }
    class CarCall {
        +int carId
        +int floor
    }
    class Direction {
        <<enumeration>>
        UP
        DOWN
    }
    ElevatorController o-- ElevatorCar
    ElevatorController --> DispatchStrategy
    DispatchStrategy <|.. NearestCarStrategy
    ElevatorCar --> CarState : current
    ElevatorController ..> Request
    Request <|.. HallCall
    Request <|.. CarCall
    HallCall --> Direction
```

## Patterns and why

**State, in the `CarState` enum.** A tick moves the car in `MOVING_UP`, counts down the door timer in `DOORS_OPEN` and looks for work in `IDLE`. The door-open button opens doors in `IDLE`, holds them in `DOORS_OPEN` and is refused while moving; that safety rule lives in one place, the default `openDoorButton`, which the moving states do not override. The states hold no per-car data, so enum constants with constant-specific bodies are enough. Each `tick` returns the next state, so the car never switches on its status. This serves **Open/Closed** for new states and **Single Responsibility** per state. See [State](#state).

**Strategy, in `DispatchStrategy` and `NearestCarStrategy`.** Which car answers a hall call is the rule most likely to change: nearest car, zoning, morning up-peak, energy saving. The controller calls `strategy.choose(...)` and never looks inside. Swapping the policy is a constructor argument, not an edit, which is the [Open/Closed Principle (OCP)](#open-closed-principle-ocp) and the **Dependency Inversion Principle** (the controller depends on the interface). See [Strategy](#strategy).

**Single-writer event loop, in `ElevatorController`.** Requests arrive on a `ConcurrentLinkedQueue` and only `tick` drains it and touches car state, which keeps the rest of the code lock-free. See [Producer Consumer Problem](#producer-consumer-problem).

**Deliberately not used: Observer for floor displays.** Displays could subscribe to car position events, but with a console trace a direct `log` call is clearer, and Observer would add types without changing any decision. Add it when displays, building management and analytics all need the same events.

> **Key insight:** Keep "which car" and "which floor next" in different classes. The controller's strategy assigns calls across cars; the car's LOOK logic orders its own stops. Mixing them is how candidates end up with a 200-line `Elevator.move()` that nobody can extend.

## Key flow

```mermaid
sequenceDiagram
    actor Person
    participant C as ElevatorController
    participant S as NearestCarStrategy
    participant Car2 as ElevatorCar 2
    participant St as CarState
    Person->>C: submit(HallCall 5 UP)
    Note over C: queued in inbox
    C->>C: tick()
    C->>S: choose(cars, call, floors)
    S-->>C: car 2 (idle, distance 3)
    C->>Car2: addStop(5)
    C->>Car2: tick(now)
    Car2->>St: IDLE.tick(car)
    St-->>Car2: nextMove() returns MOVING_DOWN
    C->>Car2: tick(now) x3
    Car2->>St: MOVING_DOWN.tick(car)
    St-->>Car2: openDoors() returns DOORS_OPEN at 5
    C->>Car2: tick(now) x2
    St-->>Car2: doors close, nextMove() returns IDLE
```

Pressing the button only queues the call. On the next tick the controller drains the queue and asks the strategy for a car: car 2 is idle three floors away, car 1 five away. In the same tick car 2, still `IDLE`, calls `nextMove()`, which returns `MOVING_DOWN`. Each later tick moves it one floor; on arrival `stopHere()` removes the stop and `openDoors()` starts the timer. When it runs out, the doors close and `nextMove()` finds no stops, so the car returns to `IDLE`.

## Code

The complete design in one file. The scenario starts car 1 at floor 0 and car 2 at floor 8, sends a hall call and a car call, tries to open car 1's doors while it is moving, submits a request for a floor that does not exist, and then sends a second wave of requests.

```java
import java.util.*;
import java.util.concurrent.ConcurrentLinkedQueue;

// ---- Requests ----
enum Direction { UP, DOWN }

interface Request { int floor(); }

final class HallCall implements Request {
    final int floor;
    final Direction direction;
    HallCall(int floor, Direction direction) { this.floor = floor; this.direction = direction; }
    public int floor() { return floor; }
    public String toString() { return "hall(" + floor + " " + direction + ")"; }
}

final class CarCall implements Request {
    final int carId;
    final int floor;
    CarCall(int carId, int floor) { this.carId = carId; this.floor = floor; }
    public int floor() { return floor; }
    public String toString() { return "car-call(" + floor + ")"; }
}

// ---- Car states ----
enum CarState {
    IDLE {
        CarState tick(ElevatorCar car) { return car.stopHere() ? car.openDoors() : car.nextMove(); }
        CarState openDoorButton(ElevatorCar car) { return car.openDoors(); }
    },
    MOVING_UP {
        CarState tick(ElevatorCar car) { car.moveBy(1); return car.stopHere() ? car.openDoors() : this; }
    },
    MOVING_DOWN {
        CarState tick(ElevatorCar car) { car.moveBy(-1); return car.stopHere() ? car.openDoors() : this; }
    },
    DOORS_OPEN {
        CarState tick(ElevatorCar car) {
            if (car.stopHere()) return car.openDoors();          // new call for this floor: hold doors
            if (car.countDownDoors() > 0) return this;
            car.log("doors close");
            return car.nextMove();
        }
        CarState openDoorButton(ElevatorCar car) { return car.openDoors(); }
    };

    abstract CarState tick(ElevatorCar car);
    CarState openDoorButton(ElevatorCar car) { car.log("door-open refused while " + this); return this; }
}

// ---- Car ----
class ElevatorCar {
    static final int DOOR_TICKS = 2;
    final int id;
    private int floor;
    private Direction direction = Direction.UP;
    private CarState state = CarState.IDLE;
    private final TreeSet<Integer> stops = new TreeSet<>();
    private int doorTimer;
    private int now;

    ElevatorCar(int id, int floor) { this.id = id; this.floor = floor; }

    int floor() { return floor; }
    Direction direction() { return direction; }
    boolean isIdle() { return state == CarState.IDLE && stops.isEmpty(); }
    void addStop(int f) { stops.add(f); }
    void tick(int now) { this.now = now; state = state.tick(this); }
    void pressOpenDoor(int now) { this.now = now; state = state.openDoorButton(this); }

    // helpers called by the states
    boolean stopHere() { return stops.remove(floor); }
    void moveBy(int delta) { floor += delta; }
    int countDownDoors() { return --doorTimer; }
    CarState openDoors() { doorTimer = DOOR_TICKS; log("doors open at " + floor); return CarState.DOORS_OPEN; }

    // LOOK: keep going while there are stops ahead, otherwise reverse, otherwise rest
    CarState nextMove() {
        if (stops.isEmpty()) return CarState.IDLE;
        boolean above = stops.higher(floor) != null;
        boolean below = stops.lower(floor) != null;
        if (!(direction == Direction.UP ? above : below)) direction = above ? Direction.UP : Direction.DOWN;
        log("heading " + direction + " to " + (direction == Direction.UP ? stops.higher(floor) : stops.lower(floor)));
        return direction == Direction.UP ? CarState.MOVING_UP : CarState.MOVING_DOWN;
    }

    void log(String msg) { System.out.println("t=" + now + " car" + id + "@" + floor + " " + msg); }
}

// ---- Dispatching ----
interface DispatchStrategy { ElevatorCar choose(List<ElevatorCar> cars, HallCall call, int floors); }

class NearestCarStrategy implements DispatchStrategy {
    public ElevatorCar choose(List<ElevatorCar> cars, HallCall call, int floors) {
        ElevatorCar best = null;
        int bestCost = Integer.MAX_VALUE;
        for (ElevatorCar car : cars) {                     // list order breaks ties: lowest id wins
            int cost = cost(car, call, floors);
            if (cost < bestCost) { best = car; bestCost = cost; }
        }
        return best;
    }
    private int cost(ElevatorCar car, HallCall call, int floors) {
        int distance = Math.abs(car.floor() - call.floor);
        if (car.isIdle()) return distance;
        boolean ahead = car.direction() == Direction.UP ? call.floor >= car.floor() : call.floor <= car.floor();
        return ahead && call.direction == car.direction() ? distance : distance + 2 * floors;
    }
}

class ElevatorController {
    private final int floors;
    private final List<ElevatorCar> cars;
    private final DispatchStrategy strategy;
    private final Queue<Request> inbox = new ConcurrentLinkedQueue<>();   // buttons on any thread
    private int now;

    ElevatorController(int floors, List<ElevatorCar> cars, DispatchStrategy strategy) {
        this.floors = floors; this.cars = cars; this.strategy = strategy;
    }

    void submit(Request r) {
        if (r.floor() < 0 || r.floor() >= floors) throw new IllegalArgumentException("no floor " + r.floor());
        inbox.add(r);
    }

    ElevatorCar car(int id) { return cars.get(id - 1); }

    // One tick: drain requests (single writer), then advance every car.
    void tick() {
        now++;
        for (Request r; (r = inbox.poll()) != null; ) {
            ElevatorCar target = r instanceof CarCall ? car(((CarCall) r).carId)
                                                       : strategy.choose(cars, (HallCall) r, floors);
            target.addStop(r.floor());
            System.out.println("t=" + now + " " + r + " -> car" + target.id);
        }
        for (ElevatorCar car : cars) car.tick(now);
    }
    int now() { return now; }
}

public class Main {
    public static void main(String[] args) {
        ElevatorController ctl = new ElevatorController(10,
                Arrays.asList(new ElevatorCar(1, 0), new ElevatorCar(2, 8)), new NearestCarStrategy());

        ctl.submit(new HallCall(5, Direction.UP));
        ctl.submit(new CarCall(1, 3));
        ctl.tick();
        ctl.tick();
        ctl.car(1).pressOpenDoor(ctl.now());          // refused: car 1 is moving
        try {
            ctl.submit(new HallCall(12, Direction.DOWN));
        } catch (IllegalArgumentException e) {
            System.out.println("t=" + ctl.now() + " rejected: " + e.getMessage());
        }
        for (int t = 0; t < 4; t++) ctl.tick();
        ctl.submit(new HallCall(2, Direction.DOWN));
        ctl.submit(new CarCall(2, 9));
        for (int t = 0; t < 9; t++) ctl.tick();
        System.out.println("end: car1@" + ctl.car(1).floor() + " idle=" + ctl.car(1).isIdle()
                + ", car2@" + ctl.car(2).floor() + " idle=" + ctl.car(2).isIdle());
    }
}
```

```output
t=1 hall(5 UP) -> car2
t=1 car-call(3) -> car1
t=1 car1@0 heading UP to 3
t=1 car2@8 heading DOWN to 5
t=2 car1@1 door-open refused while MOVING_UP
t=2 rejected: no floor 12
t=4 car1@3 doors open at 3
t=4 car2@5 doors open at 5
t=6 car1@3 doors close
t=6 car2@5 doors close
t=7 hall(2 DOWN) -> car1
t=7 car-call(9) -> car2
t=7 car1@3 heading DOWN to 2
t=7 car2@5 heading UP to 9
t=8 car1@2 doors open at 2
t=10 car1@2 doors close
t=11 car2@9 doors open at 9
t=13 car2@9 doors close
end: car1@2 idle=true, car2@9 idle=true
```

At `t=2` the door-open button on car 1 is refused because it is `MOVING_UP`, and floor 12 is rejected at `submit` before it reaches any car. Both cars arrive at `t=4` and hold the doors for two ticks. At `t=7` both are idle again, so the hall call for floor 2 goes to car 1, one floor away, rather than car 2, three away.

> **Watch out:** In `nextMove`, check the stops *ahead* in the current direction before reversing. A version that always heads to the nearest stop looks reasonable in a demo but can starve a far floor forever if nearby calls keep arriving. LOOK guarantees every stop is reached within at most two sweeps.

## Concurrency and edge cases

In a real controller, button panels, car keypads and the controller loop run on different threads. Locking every car and letting any thread call `car.addStop(...)` spreads locks everywhere and lets dispatch race with movement: the strategy can read car 2 as idle while another thread moves it.

The design uses a **single writer**. Any thread may call `submit`, which validates and appends to a `ConcurrentLinkedQueue`. Only the controller thread, inside `tick`, drains the queue, runs the strategy and changes car state, so decisions see a consistent snapshot and car code needs no locks. In the demo, four button threads press 25 times each while a dispatcher thread drains a `LinkedBlockingQueue` with a bounded `poll`, using a zone rule (floors 0 to 4 to car 1). No press is lost.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

// Buttons on many threads only enqueue; one dispatcher thread owns all car state.
class Dispatcher implements Runnable {
    private final BlockingQueue<Integer> inbox = new LinkedBlockingQueue<>();
    private final List<TreeSet<Integer>> carStops = Arrays.asList(new TreeSet<Integer>(), new TreeSet<Integer>());
    private final AtomicInteger dispatched = new AtomicInteger();
    private volatile boolean running = true;

    void press(int floor) { inbox.add(floor); }                 // thread-safe, never blocks the caller
    void stop() { running = false; }

    public void run() {
        try {
            while (running || !inbox.isEmpty()) {
                Integer floor = inbox.poll(10, TimeUnit.MILLISECONDS);
                if (floor == null) continue;
                carStops.get(floor < 5 ? 0 : 1).add(floor);       // zone rule: car1 low, car2 high
                dispatched.incrementAndGet();
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
    int dispatched() { return dispatched.get(); }
    List<TreeSet<Integer>> stops() { return carStops; }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        Dispatcher dispatcher = new Dispatcher();
        Thread loop = new Thread(dispatcher, "dispatcher");
        loop.start();

        ExecutorService buttons = Executors.newFixedThreadPool(4);
        for (int b = 0; b < 4; b++) {
            final int offset = b;
            buttons.submit(() -> {
                for (int i = 0; i < 25; i++) dispatcher.press((offset + i) % 10);
            });
        }
        buttons.shutdown();
        if (!buttons.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("buttons timed out");
        dispatcher.stop();
        loop.join(5000);

        System.out.println("presses dispatched: " + dispatcher.dispatched());
        System.out.println("car1 stops: " + dispatcher.stops().get(0));
        System.out.println("car2 stops: " + dispatcher.stops().get(1));
    }
}
```

```output
presses dispatched: 100
car1 stops: [0, 1, 2, 3, 4]
car2 stops: [5, 6, 7, 8, 9]
```

The "drain until empty" condition guarantees every press made before `stop()` is handled, and `join` makes the stop sets safe to read afterwards. See [Concurrent Collections](#concurrent-collections) for why a queue is the right hand-off.

Edge cases to mention:

- **Request for a floor that does not exist:** rejected in `submit` with `IllegalArgumentException`, never queued.
- **Door-open button while moving:** refused by the default `openDoorButton`; only `IDLE` and `DOORS_OPEN` override it.
- **Call for the floor the car is standing at with doors open:** `DOORS_OPEN.tick` sees the stop, removes it and restarts the door timer instead of leaving and coming back.
- **Duplicate presses of the same button:** the stop set is a `TreeSet`, so pressing 5 ten times adds one stop.
- **Two cars equally good:** the strategy keeps the first car in list order, so ties break by lowest id and the result is deterministic.
- **Starvation:** with LOOK, a stop is reached within two sweeps of the building, however many new calls arrive.

## Follow-ups interviewers ask

**1. "Use a different dispatch policy, e.g. zoning for a tall building."** Add a class; nothing else changes.

```java
class ZoneStrategy implements DispatchStrategy {
    private final DispatchStrategy fallback = new NearestCarStrategy();
    public ElevatorCar choose(List<ElevatorCar> cars, HallCall call, int floors) {
        int zoneSize = (floors + cars.size() - 1) / cars.size();
        ElevatorCar owner = cars.get(Math.min(call.floor / zoneSize, cars.size() - 1));
        return owner.isIdle() ? owner : fallback.choose(cars, call, floors);   // help out when the zone car is busy
    }
}
```

`ElevatorController` receives it in the constructor. `ElevatorCar`, `CarState` and the request classes are untouched.

**2. "Add a weight limit."** `ElevatorCar` gets `isFull()` from a sensor and the strategy skips full cars; car calls are still accepted. Controller and states do not change.

**3. "Add fire recall."** Add a `RECALL` state (or a mode) that clears all stops, moves the car to the lobby and parks it with doors open; the controller refuses new hall calls while the alarm is active. The Practice section builds this.

**4. "Stop only for hall calls going my way."** Keep two stop sets per car (up stops and down stops) or store `HallCall` objects instead of floor numbers. `nextMove` and `stopHere` change in `ElevatorCar`; the controller and strategy interface stay the same.

**5. "Destination dispatch."** A new `DestinationCall(from, to)` request and a strategy that groups trips; the cars still receive plain stops.

**6. "Real time instead of ticks."** Keep `tick()` as is and drive it from a `ScheduledExecutorService` at a fixed rate on the controller thread. The tests keep calling `tick()` directly, so they stay deterministic.

**7. "Maintenance mode for one car."** A `MAINTENANCE` constant whose `tick` does nothing, plus an `inService()` check on the car that the strategy uses to skip it. `isIdle()` being false is not enough: `NearestCarStrategy` only adds a penalty for a busy car, so it could still pick it.

## Common mistakes

- **One `Elevator.move()` with nested ifs on direction, doors and requests.** Fix: a `CarState` per phase, each returning the next state, and LOOK in one `nextMove` method.
- **Treating hall calls and car calls the same.** Car calls are then reassigned to other cars. Fix: separate request types; car calls go to their car, hall calls go through the strategy.
- **Nearest-stop-first scheduling.** Far floors starve under load. Fix: LOOK or SCAN, finishing the sweep before reversing.
- **`Thread.sleep` inside the car logic.** Tests become slow and flaky, and output is non-deterministic. Fix: tick-based simulation; drive ticks from a scheduler only at the edge.
- **Hard-coding the dispatch rule in the controller.** Every new policy is an edit to the core class. Fix: a `DispatchStrategy` interface injected through the constructor.
- **Locks on every car, called from button threads.** Dispatch then races with movement. Fix: buttons only enqueue; one controller thread drains the queue and owns car state.
- **Opening doors without a state check.** Fix: make the door-open behaviour a state method with a refusing default for the moving states.

## Interview questions

**Q: Why are hall calls and car calls different request types?**
They carry different information and are routed differently. A hall call has a direction and can be served by any car, so it goes through the dispatch strategy. A car call names the car it was pressed in and must go to that car, whatever the strategy would prefer.

**Q: What is LOOK, and why not just go to the nearest requested floor?**
LOOK keeps the car moving in its current direction while there are stops ahead, then reverses, and stops when there are no requests. Nearest-first can keep a car bouncing between nearby floors while someone at the top waits forever. LOOK bounds the wait to about two sweeps of the building.

**Q: Why is `CarState` an enum rather than a set of classes?**
The states carry no per-car data; floor, stops and the door timer live in `ElevatorCar`. Enum constants with constant-specific methods are then a complete and compact implementation of the State pattern, and one constant can safely serve every car. If a state needed its own data, such as a maintenance ticket id, I would switch that state to a class.

**Q: Why simulate time with ticks?**
The same inputs always produce the same trace, so tests can assert exact positions at exact ticks, and the domain logic has no sleeps. In production a scheduler calls `tick()` at a fixed rate.

**Q: Where does the rule "doors never open while moving" live?**
In `CarState.openDoorButton`, whose default refuses. `IDLE` and `DOORS_OPEN` override it to open or hold the doors; the moving states do not. The only other path to open doors is arrival, inside the moving states' `tick`, when `stopHere()` is true.

**Q: Follow-up: the building wants zoning in the morning and nearest-car in the afternoon. What changes?**
Write a `TimeOfDayStrategy` that delegates to one of two strategies based on an injected clock, or let an operator swap the strategy on the controller. The controller only knows the `DispatchStrategy` interface, so neither option touches the controller's dispatch loop or any car code.

**Q: Follow-up: two people press buttons at the same moment on different floors. Is anything lost or double-assigned?**
No. `submit` only appends to a concurrent queue, which is safe from any thread. The controller thread drains the queue inside `tick` and makes every assignment there, one at a time, so the strategy always sees a consistent view of the cars.

**Q: Follow-up: how would the strategy avoid sending a car that is about to fill up?**
Add load to `ElevatorCar` and make the strategy treat a car above, say, 80 percent of capacity as unavailable for hall calls, or add a large cost. That is a change to the strategy and a new query on the car; the controller and states stay as they are.

## Practice

Add fire recall. When the alarm is triggered, every car clears its pending stops, stops serving passengers, travels to floor 0 (the lobby), opens its doors and parks out of service. While the alarm is active the controller refuses new hall calls. Use explicit modes or states so that each car's tick does something different in normal, recall and parked modes. Print a trace with two cars starting at different floors.

**Hint:** Recall is a state the car enters from any other state; its tick moves down one floor until the lobby, then hands over to a parked state whose tick does nothing.

<details>
<summary>Show solution</summary>

A trimmed-down car keeps the focus on the new behaviour. The alarm switches every car to `RECALL` and clears its stops, and `hallCall` checks the alarm flag first. In the full design, `RECALL` and `PARKED` would be two more `CarState` constants, and the strategy would skip cars in them (a busy car only costs more in `NearestCarStrategy`, so `isIdle()` alone would not exclude it).

```java
import java.util.*;

enum Mode { NORMAL, RECALL, PARKED }

class Car {
    final int id;
    int floor;
    Mode mode = Mode.NORMAL;
    final TreeSet<Integer> stops = new TreeSet<>();
    Car(int id, int floor) { this.id = id; this.floor = floor; }

    void tick(int now) {
        switch (mode) {
            case NORMAL:
                if (stops.isEmpty()) return;
                int target = stops.first();
                floor += Integer.signum(target - floor);
                if (stops.remove(floor)) log(now, "stops for passengers");
                break;
            case RECALL:
                if (floor > 0) { floor--; return; }
                mode = Mode.PARKED;
                log(now, "recalled: doors open at lobby, out of service");
                break;
            case PARKED:
                break;
        }
    }
    void recall(int now) { stops.clear(); mode = Mode.RECALL; log(now, "fire recall, stops cleared"); }
    void log(int now, String msg) { System.out.println("t=" + now + " car" + id + "@" + floor + " " + msg); }
}

class Controller {
    final List<Car> cars;
    boolean fireAlarm;
    int now;
    Controller(List<Car> cars) { this.cars = cars; }

    void hallCall(int floor) {
        if (fireAlarm) { System.out.println("t=" + now + " hall call " + floor + " refused: fire alarm"); return; }
        Car best = cars.get(0);
        for (Car c : cars) if (Math.abs(c.floor - floor) < Math.abs(best.floor - floor)) best = c;
        best.stops.add(floor);
        System.out.println("t=" + now + " hall call " + floor + " -> car" + best.id);
    }
    void triggerFireAlarm() {
        fireAlarm = true;
        for (Car c : cars) c.recall(now);
    }
    void tick() { now++; for (Car c : cars) c.tick(now); }
}

public class Main {
    public static void main(String[] args) {
        Controller ctl = new Controller(Arrays.asList(new Car(1, 2), new Car(2, 6)));
        ctl.hallCall(4);
        ctl.hallCall(9);
        ctl.tick();
        ctl.tick();
        ctl.triggerFireAlarm();
        ctl.hallCall(5);
        for (int i = 0; i < 9; i++) ctl.tick();
        System.out.println("parked: car1@" + ctl.cars.get(0).floor + " " + ctl.cars.get(0).mode
                + ", car2@" + ctl.cars.get(1).floor + " " + ctl.cars.get(1).mode);
    }
}
```

```output
t=0 hall call 4 -> car1
t=0 hall call 9 -> car2
t=2 car1@4 stops for passengers
t=2 car1@4 fire recall, stops cleared
t=2 car2@8 fire recall, stops cleared
t=2 hall call 5 refused: fire alarm
t=7 car1@0 recalled: doors open at lobby, out of service
t=11 car2@0 recalled: doors open at lobby, out of service
parked: car1@0 PARKED, car2@0 PARKED
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Dispatcher plus per-car state machines in simulated time |
| Two decisions | Strategy picks the car; LOOK picks the next floor |
| Requests | Hall call (floor, direction) vs car call (car, floor) |
| Car states | `IDLE`, `MOVING_UP`, `MOVING_DOWN`, `DOORS_OPEN`, each returning the next |
| Safety | Door-open refused by default; only idle and doors-open override |
| Time | `tick()` for determinism; a scheduler drives it in production |
| Concurrency | Buttons enqueue; one controller thread owns car state |
| Not used | Observer for displays until several listeners exist |

## Quiz

```quiz
[
  {"q": "Which class decides which car answers a hall call in this design?", "options": ["ElevatorCar, by comparing itself with other cars", "The DispatchStrategy implementation called by ElevatorController", "CarState.IDLE", "HallCall, through its constructor"], "answer": 1, "why": "The controller delegates the choice to the injected strategy, so the policy can change without touching the controller or the cars."},
  {"q": "A car is moving up at floor 4 with stops at 7 and 2. Under LOOK, what does it do next?", "options": ["Go to 2 first because it is closer", "Pick a stop at random", "Continue up to 7, then reverse to 2", "Stop and wait for the controller"], "answer": 2, "why": "LOOK serves stops ahead in the current direction before reversing, which prevents starvation."},
  {"q": "Why can one CarState enum constant safely serve every car?", "options": ["Enums are always thread-safe for any data", "Each car keeps a copy of the enum", "The JVM clones enum constants per thread", "The states hold no per-car data; floor, stops and timers live in ElevatorCar"], "answer": 3, "why": "Shared state objects are safe only when they are stateless, which these are."},
  {"q": "Which approach keeps dispatch from racing with car movement when buttons are pressed on many threads?", "options": ["Buttons append to a concurrent queue and one controller thread drains it and changes car state", "Every button thread calls car.addStop directly", "Make every field of ElevatorCar volatile", "Call Thread.sleep between button presses"], "answer": 0, "why": "A single writer sees a consistent snapshot of the cars, so assignments and movement never interleave."},
  {"q": "What is the main reason to model time as ticks instead of real seconds?", "options": ["Ticks are faster on modern CPUs", "Elevators in real buildings use ticks", "Deterministic, testable behaviour with no sleeps in the domain logic", "Java has no timer API"], "answer": 2, "why": "Ticks make the same inputs always produce the same trace, and a scheduler can drive them in production."}
]
```
