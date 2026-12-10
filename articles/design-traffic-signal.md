---
title: Design a Traffic Signal System
importance: High
minutes: 27
summary: A tick-driven intersection controller with signal phases as State, swappable fixed and adaptive timing plans, pedestrian requests, emergency preemption and one board that refuses any conflicting green.
---

> **In one line:** A traffic signal tests whether you can separate *what may be shown* from *what should be shown next*: phases form a State machine, timing is a pluggable Strategy, and one class guards the safety rule that two crossing directions are never green together, no matter which code asked.

> **Analogy:** A traffic police officer at a junction follows a routine (north-south go, then stop, then east-west go), stretches or shortens it by looking at the queues, lets pedestrians cross when someone waits at the kerb, and drops everything for an ambulance. Through all of it one rule never bends: both arms never wave two crossing streams through at once. Where the analogy breaks: the officer applies that rule by judgement, while a controller needs it written in exactly one place that every other part of the code must pass through.

"Design the software for a traffic signal at a four-way intersection. It should cycle the lights, handle pedestrian buttons and let emergency vehicles through." The shape of the problem is **a timed state machine with a safety invariant**. Candidates who model each lamp as its own object with its own timer end up with lights that drift out of step. A strong answer models the *phase* of the whole intersection as the state, computes green times with a replaceable plan, drives everything from a `tick()` so the simulation is deterministic, and funnels every lamp change through one checker that fails safe. It is a close cousin of the [elevator system](#design-elevator-system): both are controllers stepping through time, but here safety, not throughput, is the first requirement.

## Requirements

### Clarifying questions

1. **What does the intersection look like?** Four approaches (north, south, east, west) forming two axes. Assume no protected left turns; they are a follow-up.
2. **What counts as a conflict?** Any approach on one axis showing green or yellow while any approach on the other axis is not red. Assume yellow conflicts as much as green.
3. **What is the cycle?** Green, yellow (3 s), all-red clearance (2 s), then the other axis. Assume a one-second tick.
4. **How are green times chosen?** By a timing plan. Assume a fixed plan (10 s and 8 s) and an adaptive plan that grows green with the queue, between a minimum and a maximum, switchable at runtime (peak hours, night).
5. **How do pedestrians cross?** By pressing a button; the request is served as an exclusive walk phase with all vehicle lamps red, inserted at the next clearance. Repeated presses do not queue extra walks.
6. **What does emergency preemption do?** Cut the conflicting green short (but never a yellow or all-red), then hold green for the emergency axis until the vehicle clears, then resume the normal cycle.
7. **What happens if something tries to show a conflicting aspect?** Refuse it, switch every lamp to red (flashing red in the field) and stay there until a technician resumes control.
8. **Real time or simulated?** Simulated with `tick()`. A real deployment calls `tick()` from a scheduler once a second.

> **Interview tip:** Ask question 7 yourself. Interviewers who set this problem want to hear where the "never two greens" rule lives. If the answer is "each phase is careful", the design has no single point to test or certify.

### Functional

- Cycle through green, yellow and all-red for each axis, with green times from the current timing plan.
- Switch timing plans at runtime; the new plan applies from the next green.
- Accept pedestrian requests and serve them with a walk phase while all vehicle lamps are red.
- Preempt for emergency vehicles: shorten the conflicting green, keep clearance intervals, hold the emergency axis green, resume afterwards.
- Allow manual lamp control by a technician, still subject to the safety check.
- Enter a fail-safe all-red state on any safety violation, and resume on command.

### Non-functional

- **Safety first:** the conflict rule is enforced in one place, before any lamp changes, for every source of change.
- **Determinism:** the same sequence of inputs and ticks produces the same lamp history, which makes the controller testable.
- **Responsiveness:** button presses and preemption requests arrive from other threads and must never be lost or corrupt the state.
- **Extensibility:** new phases (left turns, night flashing) and new timing plans without editing the controller.

### Out of scope

Coordinating neighbouring intersections (green waves), the hardware conflict monitor, real detector electronics, pedestrian countdown displays and turn-specific lamps. The queue sensor is an interface faked with a map.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `IntersectionController` | Context: holds the current phase, the clock and inputs; advances on `tick()` | `tick`, `pressPedestrianButton`, `requestPreemption`, `setPlan`, `manualControl`, `resume` |
| `Phase` | Interface: the lamps for this phase, how long it lasts, when it may end early, what follows | `lights`, `duration`, `endEarly`, `next` |
| `GreenPhase`, `YellowPhase`, `AllRedPhase` | The normal cycle for one axis | as above |
| `WalkPhase`, `PreemptPhase` | Pedestrian crossing; emergency hold | as above |
| `ManualPhase`, `FlashingRedPhase` | Technician control; fail-safe after a violation | as above |
| `SignalBoard` | Owns the lamp states and is the only code that changes them; enforces the invariant | `show`, `failSafe`, `aspect` |
| `TimingPlan` | Strategy for green durations | `greenTime` |
| `FixedTimingPlan`, `AdaptiveTimingPlan` | Constant greens; queue-based greens with min and max | `greenTime` |
| `QueueSensor` | Port to the vehicle detectors | `waiting` |
| `Approach`, `Axis`, `Light` | Enums for geometry and lamp colours | `other` |

**Relationships.** `IntersectionController` **composes** its current `Phase` objects (they are created by the controller's transitions and mean nothing outside it) and **aggregates** the `SignalBoard`, `TimingPlan` and `QueueSensor` supplied by the caller: the board wraps hardware that outlives any one controller, and plans are swapped at runtime. Phases **depend on** the controller only through method arguments, reading the plan, sensor and pending inputs. `SignalBoard` **associates** each `Approach` with a `Light`. All phase classes **realize** `Phase`; both plans realize `TimingPlan`.

## Class diagram

```mermaid
classDiagram
    class IntersectionController {
        -SignalBoard board
        -QueueSensor sensor
        -TimingPlan plan
        -Phase phase
        -int elapsed
        -boolean pedestrianWaiting
        -Axis preemptAxis
        ~tick()
        ~pressPedestrianButton()
        ~requestPreemption(Axis axis)
        ~clearPreemption()
        ~setPlan(TimingPlan p)
        ~manualControl(Map lights)
        ~resume()
    }
    class Phase {
        <<interface>>
        +name() String
        +lights() Map
        +walk() boolean
        +duration(IntersectionController c) int
        +endEarly(IntersectionController c) boolean
        +next(IntersectionController c) Phase
    }
    class GreenPhase
    class YellowPhase
    class AllRedPhase
    class WalkPhase
    class PreemptPhase
    class ManualPhase
    class FlashingRedPhase
    class SignalBoard {
        -Map lamps
        -boolean walk
        ~show(Map next, boolean walkOn)
        ~failSafe()
        ~aspect(Axis axis, Light light) Map$
    }
    class TimingPlan {
        <<interface>>
        +greenTime(Axis axis, QueueSensor sensor) int
    }
    class FixedTimingPlan
    class AdaptiveTimingPlan
    class QueueSensor {
        <<interface>>
        +waiting(Axis axis) int
    }
    class Approach {
        <<enumeration>>
        NORTH
        SOUTH
        EAST
        WEST
    }
    class Axis {
        <<enumeration>>
        NS
        EW
    }
    IntersectionController *-- Phase : current
    Phase <|.. GreenPhase
    Phase <|.. YellowPhase
    Phase <|.. AllRedPhase
    Phase <|.. WalkPhase
    Phase <|.. PreemptPhase
    Phase <|.. ManualPhase
    Phase <|.. FlashingRedPhase
    IntersectionController o-- SignalBoard
    IntersectionController o-- TimingPlan
    IntersectionController o-- QueueSensor
    TimingPlan <|.. FixedTimingPlan
    TimingPlan <|.. AdaptiveTimingPlan
    SignalBoard --> Approach
    Approach --> Axis
```

## Patterns and why

**State, in `Phase` and its seven implementations.** Each phase answers four questions: which lamps, how long, may it end early, and what comes next. `GreenPhase.endEarly` returns true when a preemption arrives, while yellow and all-red use the default `false`, so "never cut a clearance interval" is a property of the class, not an `if` in the controller. The controller's `tick()` stays two lines whatever phases exist, which is the **Open/Closed Principle** at work: a protected left-turn phase is a new class. See [State](#state) and [State Diagram](#state-diagram).

**Strategy, in `TimingPlan`.** Fixed and adaptive timing differ only in how a green duration is computed. `GreenPhase.duration` asks the current plan, so `setPlan` at 07:00 changes behaviour from the next green without touching any phase. The plan reads the `QueueSensor` interface, never detector hardware, which serves **Dependency Inversion** and makes the adaptive plan testable with a map. See [Strategy](#strategy).

**A safety kernel, in `SignalBoard.show`.** Not a GoF pattern, but the most important decision. Every lamp change from every source (normal phases, preemption, technician) passes through `show`, which rejects the whole aspect before changing anything. The controller reacts to a rejection in one place, `enter`, by blanking to all-red and entering `FlashingRedPhase`. This is the [Fail Fast Principle](#fail-fast-principle) applied to safety: a bug anywhere becomes a dark-red intersection, never a crash.

**Deliberately not used: Observer for lamp changes.** It is tempting to make each lamp an observer of a central timer and let it switch itself. That spreads the cycle across four objects that can drift, and the safety rule then needs cross-object coordination. One board that sets all lamps at once is simpler and safer. Observers are fine *downstream* (a dashboard, a log), but they must not drive the lamps.

> **Key insight:** Decide transitions at the *end* of a clearance interval, not at the start of the green that precedes it. `AllRedPhase.next` checks preemption and pedestrian requests at the last moment, so a request that arrived during the yellow is still honoured without any phase having to remember it.

## Key flow

```mermaid
sequenceDiagram
    actor EV as Emergency vehicle
    participant Ctl as IntersectionController
    participant Green as GreenPhase
    participant Board as SignalBoard
    EV->>Ctl: requestPreemption(NS)
    Note over Ctl: tick at t=53
    Ctl->>Green: endEarly(ctl)
    Green-->>Ctl: true (preemption pending)
    Ctl->>Green: next(ctl)
    Green-->>Ctl: YellowPhase(EW)
    Ctl->>Board: show(EW yellow, others red)
    Note over Ctl: 3 s yellow, 2 s all-red
    Ctl->>Board: show(NS green, others red)
    Note over Ctl: PreemptPhase(NS) holds
    EV->>Ctl: clearPreemption()
    Ctl->>Board: show(NS yellow, others red)
```

The request arrives while east-west is green. On the next tick `GreenPhase.endEarly` ends the green, and since the emergency axis is the other one, a normal yellow follows. Yellow and all-red run in full, then `AllRedPhase.next` picks `PreemptPhase(NS)`. The hold has no duration; it ends when the request is cleared and leaves through yellow like any green.

## Code

One file, the whole design. The scenario runs 91 one-second ticks: a pedestrian request (pressed twice), a switch to the adaptive plan with long east-west queues, an emergency vehicle on the north-south axis, a technician who tries to set two crossing greens, and a resume after the fault.

```java
import java.util.*;

// ---- Geometry and lamps ----
enum Axis {
    NS, EW;
    Axis other() { return this == NS ? EW : NS; }
}

enum Approach {
    NORTH(Axis.NS), SOUTH(Axis.NS), EAST(Axis.EW), WEST(Axis.EW);
    final Axis axis;
    Approach(Axis axis) { this.axis = axis; }
}

enum Light { RED, YELLOW, GREEN }

// ---- The single place that enforces the safety invariant ----
class SignalBoard {
    private final Map<Approach, Light> lamps = new EnumMap<>(Approach.class);
    private boolean walk;

    SignalBoard() { lamps.putAll(aspect(null, Light.RED)); }

    // Every approach of 'axis' shows 'light'; all others RED. axis == null means all RED.
    static Map<Approach, Light> aspect(Axis axis, Light light) {
        Map<Approach, Light> m = new EnumMap<>(Approach.class);
        for (Approach a : Approach.values()) m.put(a, a.axis == axis ? light : Light.RED);
        return m;
    }

    // Invariant: approaches on different axes are never non-red together,
    // and WALK is lit only when every vehicle lamp is red.
    void show(Map<Approach, Light> next, boolean walkOn) {
        Approach moving = null;
        for (Approach a : Approach.values()) {
            Light l = next.get(a);
            if (l == null) throw new IllegalStateException("no lamp state for " + a);
            if (l == Light.RED) continue;
            if (moving != null && moving.axis != a.axis)
                throw new IllegalStateException("conflicting " + moving + " and " + a + " not red");
            if (moving == null) moving = a;
        }
        if (walkOn && moving != null) throw new IllegalStateException("WALK while " + moving + " not red");
        lamps.clear(); lamps.putAll(next); walk = walkOn;
    }

    void failSafe() { lamps.putAll(aspect(null, Light.RED)); walk = false; }

    String render() {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<Approach, Light> e : lamps.entrySet())
            sb.append(e.getKey().name().charAt(0)).append('=').append(e.getValue().name().charAt(0)).append(' ');
        return sb.append("walk=").append(walk ? "on" : "off").toString();
    }
}

// ---- Timing plans (Strategy) ----
interface QueueSensor { int waiting(Axis axis); }

interface TimingPlan {
    String name();
    int greenTime(Axis axis, QueueSensor sensor);
}

class FixedTimingPlan implements TimingPlan {
    private final int nsGreen, ewGreen;
    FixedTimingPlan(int nsGreen, int ewGreen) { this.nsGreen = nsGreen; this.ewGreen = ewGreen; }
    public String name() { return "fixed " + nsGreen + "/" + ewGreen; }
    public int greenTime(Axis axis, QueueSensor sensor) { return axis == Axis.NS ? nsGreen : ewGreen; }
}

class AdaptiveTimingPlan implements TimingPlan {
    private final int min, max, perVehicle;
    AdaptiveTimingPlan(int min, int max, int perVehicle) { this.min = min; this.max = max; this.perVehicle = perVehicle; }
    public String name() { return "adaptive " + min + ".." + max; }
    public int greenTime(Axis axis, QueueSensor sensor) {
        return Math.min(max, min + perVehicle * sensor.waiting(axis));
    }
}

// ---- Phases (State) ----
interface Phase {
    int FOREVER = Integer.MAX_VALUE;
    String name();
    Map<Approach, Light> lights();
    default boolean walk() { return false; }
    int duration(IntersectionController c);
    default boolean endEarly(IntersectionController c) { return false; }   // yellow, all-red: never cut
    default void onEnter(IntersectionController c) { }
    Phase next(IntersectionController c);
}

class GreenPhase implements Phase {
    private final Axis axis;
    GreenPhase(Axis axis) { this.axis = axis; }
    public String name() { return axis + "_GREEN"; }
    public Map<Approach, Light> lights() { return SignalBoard.aspect(axis, Light.GREEN); }
    public int duration(IntersectionController c) { return c.plan().greenTime(axis, c.sensor()); }
    public boolean endEarly(IntersectionController c) { return c.preemptAxis() != null; }
    public Phase next(IntersectionController c) {
        return c.preemptAxis() == axis ? new PreemptPhase(axis) : new YellowPhase(axis);
    }
}

class YellowPhase implements Phase {
    static final int SECONDS = 3;
    private final Axis axis;
    YellowPhase(Axis axis) { this.axis = axis; }
    public String name() { return axis + "_YELLOW"; }
    public Map<Approach, Light> lights() { return SignalBoard.aspect(axis, Light.YELLOW); }
    public int duration(IntersectionController c) { return SECONDS; }
    public Phase next(IntersectionController c) { return new AllRedPhase(axis.other()); }
}

class AllRedPhase implements Phase {
    static final int SECONDS = 2;
    private final Axis following;
    AllRedPhase(Axis following) { this.following = following; }
    public String name() { return "ALL_RED"; }
    public Map<Approach, Light> lights() { return SignalBoard.aspect(null, Light.RED); }
    public int duration(IntersectionController c) { return SECONDS; }
    public Phase next(IntersectionController c) {        // decided at the last moment, on fresh inputs
        if (c.preemptAxis() != null) return new PreemptPhase(c.preemptAxis());
        if (c.pedestrianWaiting()) return new WalkPhase(following);
        return new GreenPhase(following);
    }
}

class WalkPhase implements Phase {
    static final int SECONDS = 6;
    private final Axis following;
    WalkPhase(Axis following) { this.following = following; }
    public String name() { return "WALK"; }
    public Map<Approach, Light> lights() { return SignalBoard.aspect(null, Light.RED); }
    public boolean walk() { return true; }
    public int duration(IntersectionController c) { return SECONDS; }
    public void onEnter(IntersectionController c) { c.pedestrianServed(); }
    public Phase next(IntersectionController c) {
        return c.preemptAxis() != null ? new PreemptPhase(c.preemptAxis()) : new GreenPhase(following);
    }
}

class PreemptPhase implements Phase {
    private final Axis axis;
    PreemptPhase(Axis axis) { this.axis = axis; }
    public String name() { return axis + "_PREEMPT"; }
    public Map<Approach, Light> lights() { return SignalBoard.aspect(axis, Light.GREEN); }
    public int duration(IntersectionController c) { return FOREVER; }
    public boolean endEarly(IntersectionController c) { return c.preemptAxis() != axis; }
    public Phase next(IntersectionController c) { return new YellowPhase(axis); }
}

class ManualPhase implements Phase {
    private final Map<Approach, Light> lights;
    ManualPhase(Map<Approach, Light> lights) { this.lights = lights; }
    public String name() { return "MANUAL"; }
    public Map<Approach, Light> lights() { return lights; }
    public int duration(IntersectionController c) { return FOREVER; }
    public Phase next(IntersectionController c) { return this; }
}

class FlashingRedPhase implements Phase {
    public String name() { return "FLASHING_RED"; }
    public Map<Approach, Light> lights() { return SignalBoard.aspect(null, Light.RED); }
    public int duration(IntersectionController c) { return FOREVER; }
    public Phase next(IntersectionController c) { return this; }
}

// ---- Context ----
class IntersectionController {
    private final SignalBoard board;
    private final QueueSensor sensor;
    private TimingPlan plan;
    private Phase phase;
    private int now, elapsed, duration;
    private boolean pedestrianWaiting;
    private Axis preemptAxis;

    IntersectionController(SignalBoard board, TimingPlan plan, QueueSensor sensor) {
        this.board = board; this.plan = plan; this.sensor = sensor;
        enter(new GreenPhase(Axis.NS));
    }

    // One tick = one second. The only method that advances phases.
    synchronized void tick() {
        now++; elapsed++;
        if (phase.endEarly(this) || elapsed >= duration) enter(phase.next(this));
    }

    private void enter(Phase p) {
        try {
            board.show(p.lights(), p.walk());
        } catch (IllegalStateException unsafe) {
            log("REJECTED " + p.name() + ": " + unsafe.getMessage());
            board.failSafe();
            p = new FlashingRedPhase();
        }
        phase = p; elapsed = 0;
        duration = p.duration(this);
        p.onEnter(this);
        String d = duration == Phase.FOREVER ? "hold" : duration + "s";
        log(String.format("%-12s %-5s %s", p.name(), d, board.render()));
    }

    // ---- Inputs from buttons, sensors, consoles ----
    synchronized void pressPedestrianButton() {
        log(pedestrianWaiting ? "button pressed again (already queued)" : "pedestrian button pressed");
        pedestrianWaiting = true;
    }
    synchronized void requestPreemption(Axis axis) {
        if (preemptAxis != null) { log("preemption for " + axis + " refused: held by " + preemptAxis); return; }   // first vehicle wins
        log("emergency vehicle approaching on " + axis); preemptAxis = axis;
    }
    synchronized void clearPreemption() { log("emergency vehicle cleared"); preemptAxis = null; }
    synchronized void setPlan(TimingPlan p) { log("timing plan -> " + p.name()); plan = p; }
    synchronized void manualControl(Map<Approach, Light> lights) { log("technician sets lamps manually"); enter(new ManualPhase(lights)); }
    synchronized void resume() { log("technician resumes automatic control"); enter(new AllRedPhase(Axis.NS)); }

    // ---- Read by phases ----
    TimingPlan plan() { return plan; }
    QueueSensor sensor() { return sensor; }
    Axis preemptAxis() { return preemptAxis; }
    boolean pedestrianWaiting() { return pedestrianWaiting; }
    void pedestrianServed() { pedestrianWaiting = false; }

    private void log(String msg) { System.out.println(String.format("t=%3d  ", now) + msg); }
}

public class Main {
    public static void main(String[] args) {
        Map<Axis, Integer> queues = new EnumMap<>(Axis.class);
        queues.put(Axis.NS, 0); queues.put(Axis.EW, 0);
        QueueSensor sensor = axis -> queues.get(axis);

        IntersectionController c =
            new IntersectionController(new SignalBoard(), new FixedTimingPlan(10, 8), sensor);

        Map<Integer, Runnable> script = new HashMap<>();
        script.put(4, c::pressPedestrianButton);
        script.put(6, c::pressPedestrianButton);
        script.put(30, () -> { queues.put(Axis.NS, 2); queues.put(Axis.EW, 9); c.setPlan(new AdaptiveTimingPlan(5, 20, 2)); });
        script.put(52, () -> c.requestPreemption(Axis.NS));
        script.put(66, c::clearPreemption);
        script.put(84, () -> {
            Map<Approach, Light> bad = SignalBoard.aspect(Axis.NS, Light.GREEN);
            bad.put(Approach.EAST, Light.GREEN);
            c.manualControl(bad);
        });
        script.put(88, c::resume);

        for (int t = 1; t <= 91; t++) {
            Runnable event = script.get(t - 1);   // events arrive just before tick t
            if (event != null) event.run();
            c.tick();
        }
    }
}
```

```output
t=  0  NS_GREEN     10s   N=G S=G E=R W=R walk=off
t=  4  pedestrian button pressed
t=  6  button pressed again (already queued)
t= 10  NS_YELLOW    3s    N=Y S=Y E=R W=R walk=off
t= 13  ALL_RED      2s    N=R S=R E=R W=R walk=off
t= 15  WALK         6s    N=R S=R E=R W=R walk=on
t= 21  EW_GREEN     8s    N=R S=R E=G W=G walk=off
t= 29  EW_YELLOW    3s    N=R S=R E=Y W=Y walk=off
t= 30  timing plan -> adaptive 5..20
t= 32  ALL_RED      2s    N=R S=R E=R W=R walk=off
t= 34  NS_GREEN     9s    N=G S=G E=R W=R walk=off
t= 43  NS_YELLOW    3s    N=Y S=Y E=R W=R walk=off
t= 46  ALL_RED      2s    N=R S=R E=R W=R walk=off
t= 48  EW_GREEN     20s   N=R S=R E=G W=G walk=off
t= 52  emergency vehicle approaching on NS
t= 53  EW_YELLOW    3s    N=R S=R E=Y W=Y walk=off
t= 56  ALL_RED      2s    N=R S=R E=R W=R walk=off
t= 58  NS_PREEMPT   hold  N=G S=G E=R W=R walk=off
t= 66  emergency vehicle cleared
t= 67  NS_YELLOW    3s    N=Y S=Y E=R W=R walk=off
t= 70  ALL_RED      2s    N=R S=R E=R W=R walk=off
t= 72  EW_GREEN     20s   N=R S=R E=G W=G walk=off
t= 84  technician sets lamps manually
t= 84  REJECTED MANUAL: conflicting NORTH and EAST not red
t= 84  FLASHING_RED hold  N=R S=R E=R W=R walk=off
t= 88  technician resumes automatic control
t= 88  ALL_RED      2s    N=R S=R E=R W=R walk=off
t= 90  NS_GREEN     9s    N=G S=G E=R W=R walk=off
```

The pedestrian pressed at t=4 and again at t=6; only one walk phase was inserted, at the clearance after north-south green. From t=34 the adaptive plan gave north-south 9 s (5 + 2 x 2 cars) and east-west the 20 s cap (5 + 2 x 9 would be 23). The ambulance at t=52 cut the east-west green after 5 s, but the yellow and all-red still ran in full. After the hold, the cycle resumed with east-west, so the side that was cut short is served first. The technician's conflicting aspect never reached the lamps: the board rejected it and the controller went to flashing red until `resume`.

> **Watch out:** Do not compute the *next* phase when the current one starts. A green that decides at t=48 "after me comes yellow, then all-red, then north-south green" cannot react to a preemption at t=52. Each phase returns its successor only when it ends, using the inputs at that moment.

## Concurrency and edge cases

The controller has one writer of phase state: the tick thread. Inputs come from elsewhere: pedestrian buttons on four corners, a preemption receiver, a technician console. The design keeps the threading rule simple: **inputs only set flags; only `tick()` changes phases and lamps.** In the main code the input methods and `tick()` are `synchronized` on the controller, so a flag set during a tick is seen on the next one. Without that, a button press could be written while `WalkPhase.onEnter` clears the flag, and the press would be lost.

An alternative that avoids blocking the tick thread is to keep inputs in atomics. A button press becomes `compareAndSet(false, true)`, so a thousand presses from four corners produce exactly one request; the tick thread takes it with `getAndSet(false)`. Preemption becomes a compare-and-set from `null` to an axis, so two emergency vehicles on crossing roads cannot both win, and only the owner can clear it. See [Atomic Operations and CAS](#atomic-operations-and-cas).

```java
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

enum Axis { NS, EW }

// Inputs written by many threads, read by the single tick thread.
class ControllerInputs {
    private final AtomicBoolean pedestrianWaiting = new AtomicBoolean();
    private final AtomicReference<Axis> preempt = new AtomicReference<>();

    boolean pressButton() { return pedestrianWaiting.compareAndSet(false, true); }   // true = new request
    boolean takePedestrianRequest() { return pedestrianWaiting.getAndSet(false); }    // tick thread only

    boolean requestPreemption(Axis axis) { return preempt.compareAndSet(null, axis); } // first vehicle wins
    void clearPreemption(Axis axis) { preempt.compareAndSet(axis, null); }
    Axis preemptAxis() { return preempt.get(); }
}

public class Main {
    static int race(int threads, Callable<Integer> action) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger accepted = new AtomicInteger();
        for (int i = 0; i < threads; i++) {
            pool.submit(() -> { start.await(); accepted.addAndGet(action.call()); return null; });
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        return accepted.get();
    }

    public static void main(String[] args) throws Exception {
        ControllerInputs in = new ControllerInputs();

        int newRequests = race(4, () -> {
            int mine = 0;
            for (int i = 0; i < 250; i++) if (in.pressButton()) mine++;
            return mine;
        });
        System.out.println("1000 presses from 4 buttons -> new requests: " + newRequests);
        System.out.println("tick thread serves WALK: " + in.takePedestrianRequest()
            + ", again: " + in.takePedestrianRequest());
        System.out.println("press after service -> new request: " + in.pressButton());

        AtomicInteger turn = new AtomicInteger();
        int winners = race(2, () -> in.requestPreemption(turn.getAndIncrement() % 2 == 0 ? Axis.NS : Axis.EW) ? 1 : 0);
        Axis owner = in.preemptAxis();
        System.out.println("2 emergency vehicles, different axes -> preemptions granted: " + winners);
        in.clearPreemption(owner == Axis.NS ? Axis.EW : Axis.NS);   // the loser cannot clear it
        System.out.println("loser clears -> still held: " + (in.preemptAxis() == owner));
        in.clearPreemption(owner);
        System.out.println("owner clears -> held: " + (in.preemptAxis() != null));
    }
}
```

```output
1000 presses from 4 buttons -> new requests: 1
tick thread serves WALK: true, again: false
press after service -> new request: true
2 emergency vehicles, different axes -> preemptions granted: 1
loser clears -> still held: true
owner clears -> held: false
```

Every run prints the same lines because they report only what the atomics guarantee: one new request however the presses interleave, one preemption granted, and a clear that works only for the owner. Which axis wins does vary, so it is never printed.

Edge cases to mention:

- **Pedestrian presses during the walk phase:** the flag was cleared on entering the walk, so the press queues one more walk for the next cycle. Decide whether that is wanted or should be ignored.
- **Preemption during yellow or all-red:** the clearance finishes; `AllRedPhase.next` then picks the preempt phase.
- **Preemption for the axis that is already green:** the green converts to a hold without any yellow.
- **Preemption cleared before it is served:** `AllRedPhase.next` sees no request and continues the normal cycle.
- **Adaptive plan with empty queues:** the minimum green still applies, so a car arriving just after the switch is not stranded.
- **Plan switched mid-green:** the running green keeps its duration; the new plan applies from the next green.
- **Lamp map missing an approach:** `show` rejects it, because "unknown" must never be treated as red.

## Follow-ups interviewers ask

**1. "Add protected left turns."** A new `LeftTurnPhase(axis)` and a richer conflict table in `SignalBoard.show` (left turns from north conflict with through traffic from south). `GreenPhase` returns the left-turn phase first when a turn detector reports waiting cars. The controller and plans do not change.

**2. "End a green early when nobody is waiting."** Actuated control: the green ends after a few seconds with an empty queue, but never before a minimum green. That is new `endEarly` logic in a green phase, and the Practice exercise.

**3. "Switch to a night mode with flashing yellow on the main road."** A `NightFlashPhase` entered through the usual clearance, and a scheduler that calls `setMode` from an injected clock. The board needs a rule that flashing yellow is allowed only against flashing red.

**4. "Coordinate with the next intersection for a green wave."** Every controller on the corridor runs the same cycle length, and each starts its cycle at its own offset from a shared clock, so a car leaving one green arrives at the next green. That is a new plan whose greens add up to the shared cycle, plus a start offset; phases do not change.

```java
class CoordinatedTimingPlan implements TimingPlan {
    private final int cycle, mainGreen;   // cycle = both greens + two clearances
    CoordinatedTimingPlan(int cycle, int mainGreen) { this.cycle = cycle; this.mainGreen = mainGreen; }
    public String name() { return "coordinated " + cycle + "s"; }
    public int greenTime(Axis axis, QueueSensor sensor) {
        int clearances = 2 * (YellowPhase.SECONDS + AllRedPhase.SECONDS);
        return axis == Axis.EW ? mainGreen : cycle - mainGreen - clearances;   // side road gets the rest
    }
}
```

**5. "Log every lamp change for an audit."** Add a listener to `SignalBoard` that is called after a successful `show`. It observes; it never drives lamps, which keeps the safety kernel the only writer.

**6. "What if the software itself is wrong?"** Real cabinets add an independent hardware conflict monitor that forces flashing red if it ever sees crossing greens. Software checks reduce faults; certification wants an independent second check.

## Common mistakes

- **One timer per lamp.** The four lamps drift and can overlap. Fix: one controller, one clock, one aspect for the whole intersection per phase.
- **Safety checks scattered in each phase.** A new phase can forget them. Fix: one `SignalBoard.show` that every lamp change must pass through.
- **Preemption that jumps straight to green.** Skipping yellow and all-red is how crashes happen. Fix: preemption may cut greens only; clearance intervals always run in full.
- **`Thread.sleep` in the control loop.** Untestable and drifts. Fix: `tick()` driven by a scheduler in production and by a loop in tests.
- **`switch` on a phase enum inside the controller.** Every new phase edits it. Fix: State objects that return their successor.
- **Counting button presses.** A child pressing twenty times gets twenty walks. Fix: a boolean latch cleared when the walk starts.
- **Fail-safe that throws.** An exception from the control loop leaves lamps in whatever state they had. Fix: catch at `enter`, blank to red, and hold.

## Interview questions

**Q: Why is the phase of the intersection the state, and not the colour of each lamp?**
Lamp colours are not independent: the legal combinations are exactly the phases. Modelling the phase makes illegal combinations unrepresentable in normal operation and gives each transition one owner. Individual lamps then become output, written all at once by the board.

**Q: Where is the "no conflicting greens" rule enforced, and why there?**
In `SignalBoard.show`, which every lamp change passes through and which validates the complete aspect before changing anything. One place means one test suite and one piece of code to review for certification. Phases and consoles can have bugs; the board still refuses to show them.

**Q: How do fixed and adaptive timing differ in your design?**
Only in the `TimingPlan` implementation. `GreenPhase` asks the current plan for its duration when it starts; the fixed plan returns constants, the adaptive plan reads the queue sensor and clamps between a minimum and a maximum. Switching plans is a setter call; no phase changes.

**Q: Why must yellow and all-red never be shortened?**
Yellow gives drivers time to stop or clear the junction, and all-red gives the last car time to leave before the crossing stream starts. Cutting either creates exactly the conflict the system exists to prevent. That is why only `GreenPhase` overrides `endEarly`.

**Q: How is the simulation made deterministic?**
Time advances only through `tick()`, inputs are applied at known ticks by a script, and plans read an injected sensor. Nothing calls `Thread.sleep` or the system clock, so the same script always produces the same lamp history.

**Q: Follow-up: two emergency vehicles approach on crossing roads at the same time. What happens?**
The first request wins: a compare-and-set from no preemption to its axis succeeds for one caller only. The second is refused or queued and served after the first clears. Serving both at once would mean two crossing greens, which the board would refuse anyway.

**Q: Follow-up: how do you handle a button press that arrives while the tick thread is changing phase?**
Inputs only set flags under the same lock as `tick()` (or with atomics), and only the tick thread reads and clears them. A press is therefore either seen by the current tick or by the next one, never lost halfway.

**Q: Follow-up: how would you add a left-turn arrow?**
A new phase class and new conflict rules in the board, which now checks movements instead of axes. Green phases decide whether to insert the turn phase based on a turn detector. The controller loop and the timing plans stay as they are.

## Practice

Add **actuated green with gap-out**. A green phase should end early once its axis has had no waiting vehicles for 3 consecutive seconds, but never before a minimum green of 5 seconds, and never later than its maximum green. Print when a green gaps out. Drive the queue from a scripted array so the output is deterministic.

**Hint:** The green phase needs its own counter of consecutive empty seconds, updated in `endEarly`, which the controller calls exactly once per tick.

<details>
<summary>Show solution</summary>

`ActuatedGreenPhase` keeps `emptyFor`, reset whenever the queue is non-zero. `endEarly` returns true only when both the minimum green and the gap have been reached; the maximum is the ordinary duration. The solution is a standalone, reduced program so that the green phase logic stands out: there is no `SignalBoard`, `TimingPlan` or preemption, and `endEarly` takes the elapsed seconds and the sensor instead of the controller. Its `Controller.tick` keeps the same shape as `IntersectionController.tick` (ask `endEarly` once, then switch on an early end or the maximum duration) and adds one line to print the gap-out. In the full design the same feature would be a new phase class plus that one print line; the transition logic in `tick` would not change.

```java
import java.util.*;

enum Axis { NS, EW; Axis other() { return this == NS ? EW : NS; } }

interface QueueSensor { int waiting(Axis axis); }

interface Phase {
    String name();
    int maxDuration();
    default boolean endEarly(int elapsed, QueueSensor sensor) { return false; }
    Phase next();
}

// Actuated green: ends when the queue has been empty for GAP seconds,
// never before MIN_GREEN, never after maxGreen.
class ActuatedGreenPhase implements Phase {
    static final int MIN_GREEN = 5, GAP = 3;
    private final Axis axis;
    private final int maxGreen;
    private int emptyFor;
    ActuatedGreenPhase(Axis axis, int maxGreen) { this.axis = axis; this.maxGreen = maxGreen; }
    public String name() { return axis + "_GREEN"; }
    public int maxDuration() { return maxGreen; }
    public boolean endEarly(int elapsed, QueueSensor sensor) {
        emptyFor = sensor.waiting(axis) == 0 ? emptyFor + 1 : 0;   // called once per tick
        return elapsed >= MIN_GREEN && emptyFor >= GAP;
    }
    public Phase next() { return new FixedPhase(axis + "_YELLOW", 3, new FixedPhase("ALL_RED", 2, new ActuatedGreenPhase(axis.other(), maxGreen))); }
}

class FixedPhase implements Phase {
    private final String name; private final int seconds; private final Phase next;
    FixedPhase(String name, int seconds, Phase next) { this.name = name; this.seconds = seconds; this.next = next; }
    public String name() { return name; }
    public int maxDuration() { return seconds; }
    public Phase next() { return next; }
}

class Controller {
    private final QueueSensor sensor;
    private Phase phase;
    private int now, elapsed;
    Controller(QueueSensor sensor, Phase first) { this.sensor = sensor; enter(first); }
    void tick() {
        now++; elapsed++;
        boolean gapOut = phase.endEarly(elapsed, sensor);
        if (gapOut || elapsed >= phase.maxDuration()) {
            if (gapOut) System.out.println(String.format("t=%3d  gap-out after %ds", now, elapsed));
            enter(phase.next());
        }
    }
    private void enter(Phase p) {
        phase = p; elapsed = 0;
        System.out.println(String.format("t=%3d  %s", now, p.name()));
    }
}

public class Main {
    public static void main(String[] args) {
        // Scripted queues per second: NS drains quickly, EW stays busy.
        int[] ns = {4, 3, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0};
        int[] ew = {6, 6, 7, 7, 8, 8, 8, 8, 8, 8, 8, 7, 6, 5, 4, 3, 2, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0};
        int[] clock = {0};
        QueueSensor sensor = axis -> {
            int[] q = axis == Axis.NS ? ns : ew;
            return clock[0] < q.length ? q[clock[0]] : 0;
        };
        Controller c = new Controller(sensor, new ActuatedGreenPhase(Axis.NS, 12));
        for (int t = 1; t <= 30; t++) { clock[0] = t; c.tick(); }
    }
}
```

```output
t=  0  NS_GREEN
t=  6  gap-out after 6s
t=  6  NS_YELLOW
t=  9  ALL_RED
t= 11  EW_GREEN
t= 23  EW_YELLOW
t= 26  ALL_RED
t= 28  NS_GREEN
```

North-south emptied at t=4, so the gap of 3 empty seconds was reached at t=6, after the 5-second minimum: it gapped out. East-west always had cars, so it ran to its 12-second maximum (max-out) and handed over at t=23.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Timed State machine plus one safety invariant |
| State | One `Phase` per intersection-wide aspect; each returns its successor |
| Strategy | `TimingPlan` computes green times: fixed, adaptive, coordinated |
| Safety | `SignalBoard.show` validates every aspect; violation goes to flashing red |
| Clearance | Yellow and all-red are never cut; only greens end early |
| Inputs | Buttons and preemption set flags; only `tick()` changes phases |
| Time | `tick()` driven; no sleeps, no system clock in the logic |
| Not used | Observers driving lamps; observers only downstream |

## Quiz

```quiz
[
  {"q": "Where should the rule 'never two crossing greens' be enforced?", "options": ["In each phase class", "In one board method that every lamp change passes through", "In the timing plan", "In the pedestrian button handler"], "answer": 1, "why": "One enforcement point covers every source of lamp changes, including future phases and manual control."},
  {"q": "An emergency vehicle requests preemption while the other axis is in yellow. What happens?", "options": ["Yellow is cut and the emergency axis goes green", "Both axes go green", "Yellow and all-red finish, then the emergency axis is held green", "The request is ignored"], "answer": 2, "why": "Clearance intervals are never shortened; the all-red phase picks the preempt phase when it ends."},
  {"q": "Which pattern makes switching from fixed to adaptive timing a one-line change?", "options": ["Strategy", "Observer", "Singleton", "Chain of Responsibility"], "answer": 0, "why": "GreenPhase asks the current TimingPlan for its duration, so swapping the plan object changes behaviour without edits."},
  {"q": "A pedestrian presses the button five times during one green. How many walk phases follow?", "options": ["Five", "None until the timer resets", "Two", "One"], "answer": 3, "why": "The request is a boolean latch, cleared when the walk starts, so repeated presses do not queue extra walks."},
  {"q": "Why does the controller use tick() instead of Thread.sleep?", "options": ["sleep is not available in Java 8", "Ticks make time controllable, so tests and simulations are deterministic", "tick() is faster than real time", "It avoids the need for a SignalBoard"], "answer": 1, "why": "With time as an input, the same script of ticks and events always produces the same lamp history."}
]
```
