---
title: How to approach LLD problems
importance: High
minutes: 20
summary: A repeatable seven-step method for 45-minute LLD rounds, with timings, worked end to end on an elevator system.
---

> **In one line:** Approaching an LLD problem well means following a predictable sequence (clarify, model, design behaviour, code, extend) so that every minute of the interview produces a visible design decision the interviewer can review.

> **Analogy:** A good LLD round is like a builder walking a client through a house before pouring concrete: agree on how many rooms, sketch the floor plan, decide where the plumbing runs, then build the core and show which walls can move later. The analogy breaks in one place: in an interview the client keeps adding rooms after the concrete is poured, so your plan must leave room for change rather than lock everything in.

"Design an elevator system." Many candidates hear that and immediately type `class Elevator { int floor; }`. Twenty minutes later they are debugging direction logic while the interviewer wonders whether there are multiple cars, who decides which car answers a call, and whether a "VIP floor" rule could fit. The problem was not lack of skill; it was lack of a method. A fixed sequence of steps turns an open-ended prompt into a structured conversation, and the interviewer grades that conversation as much as the code.

## The idea

LLD interviews test whether you can turn fuzzy requirements into clean, extensible object-oriented code under time pressure. Interviewers rarely expect a complete system. They expect a sound core, clear reasoning about trade-offs, and a design that bends without breaking when they add a requirement. A method gives you all three because each step produces an artefact the next step depends on.

### The seven steps and a time budget

| Step | Goal | Time (45 min) | Visible output |
|---|---|---|---|
| 1. Clarify | Pin down scope, actors, constraints | 3–5 min | In-scope and out-of-scope list |
| 2. Entities | Find the nouns that hold state and rules | 3–4 min | Candidate classes, enums, value types |
| 3. Relationships | Decide ownership, references, hierarchy | 2–3 min | Class diagram sketch |
| 4. Behaviour | Main flows, states, where decisions live | 3–5 min | Method signatures, state or sequence sketch |
| 5. Principles and patterns | Put extension points where change is likely | woven in | One or two interfaces, justified |
| 6. Code | Implement core classes and the main flow | 15–20 min | Running or near-running code |
| 7. Extend and stress | Follow-ups, concurrency, edge cases | 5–8 min | Changes mapped onto the design |

Each step has its own article: [requirement clarification](#requirement-clarification), [identifying entities](#identifying-entities), [identifying relationships](#identifying-relationships), [applying design principles](#applying-design-principles), [choosing design patterns](#choosing-design-patterns) and [handling follow-up questions](#handling-follow-up-questions). This one shows how they fit together on a single problem.

> **Key insight:** The steps are not a waterfall. They are an order of commitment. You commit to scope before entities, to entities before relationships, and to signatures before bodies, because each later decision is cheaper to change than the one before it.

### Why order matters

Each step narrows the search space for the next. Entities come from the agreed requirements, so if you skip clarification you may model a single elevator and discover at minute 25 that there are four. Relationships depend on which entities exist. Method signatures depend on who owns which data. Code is the most expensive thing to change, so it comes last. Candidates who invert the order still do all seven steps; they just do steps 1 to 5 while rewriting code, which is the slowest possible way.

### Talking is part of the work

The interviewer cannot grade a decision you did not say aloud. A strong candidate narrates in short bursts: "I'm making dispatch an interface because the rule for choosing a car is the thing most likely to change." That sentence shows a principle (Open/Closed), a pattern (Strategy) and judgement (only this part is abstracted) in under ten seconds. Silence for three minutes, followed by finished code, shows none of it.

### Depth versus breadth

You will not finish everything. Decide early which flow is the core (for an elevator, accepting calls and moving cars; for a parking lot, park and unpark; for a booking system, holding and confirming a seat) and build that end to end. Peripheral features such as admin screens, reports and authentication are listed as out of scope or mentioned as extensions. Interviewers prefer one flow that works and is clean over five half-flows.

> **Interview tip:** At around minute 12, say "I'm going to start coding the core: `Elevator`, the controller, and the dispatch strategy. I'll leave doors and maintenance as extensions." It signals time awareness and gives the interviewer a cheap moment to redirect you.

### Variants of the round

The method flexes with the format. In a **design discussion** round, steps 1 to 5 dominate and code may be skeletal. In a **machine coding** round (60 to 120 minutes, working code required), compress steps 1 to 5 into ten minutes and spend the rest coding and testing. In a **take-home**, add tests and a README describing assumptions. The order stays the same; only the time split changes. See [LLD vs machine coding round](#lld-vs-machine-coding-round) for the differences.

## How it works in code

### The "before": coding straight from the prompt

This is what a rushed candidate produces. It runs, but it buries the dispatch rule inside `call`, hard-codes two cars, uses nearest-stop-first movement, and allows duplicate stops.

```java
import java.util.*;

// Written straight from the prompt: one class, dispatch and movement tangled together.
class ElevatorSystem {
    int[] floors = {4, 0};                      // two cars, hard-coded
    List<List<Integer>> stops = Arrays.<List<Integer>>asList(new ArrayList<>(), new ArrayList<>());

    void call(int floor) {
        int car = Math.abs(floors[0] - floor) <= Math.abs(floors[1] - floor) ? 0 : 1;
        stops.get(car).add(floor);              // the dispatch rule is buried here
    }

    void tick() {
        for (int car = 0; car < 2; car++) {
            List<Integer> s = stops.get(car);
            if (s.isEmpty()) continue;
            int here = floors[car];
            int next = Collections.min(s, Comparator.comparingInt(f -> Math.abs(f - here)));
            floors[car] += Integer.signum(next - here);   // nearest stop first
            if (s.remove(Integer.valueOf(floors[car])))
                System.out.println("  car " + car + " stops at " + floors[car]);
        }
    }
}

public class Main {
    public static void main(String[] args) {
        ElevatorSystem sys = new ElevatorSystem();
        sys.call(9);
        int[] laterCalls = {3, 5, 3, 5, 3, 5};    // busy floors near car 0
        for (int floor : laterCalls) {
            sys.call(floor);
            sys.tick();
        }
        System.out.println("car 0 at " + sys.floors[0] + ", still waiting: " + sys.stops.get(0));
    }
}
```

```output
  car 0 stops at 3
  car 0 stops at 5
  car 0 stops at 5
  car 0 stops at 3
car 0 at 3, still waiting: [9, 3, 5]
```

The person who called from floor 9 pressed first and is still waiting, because nearby calls keep winning. The list holds a stop for floor 3 while the car is standing at floor 3. And to try a different dispatch rule you would have to edit `call`, the class that also moves cars. None of these bugs is hard; they are what you get when there was no step 4 (behaviour) or step 5 (extension points).

### The "after": the seven steps applied

**Step 1, clarify.** Questions and plausible answers: How many cars and floors? *Two cars, ten floors, should extend.* Directional hall buttons? *Just a floor call for now.* Who chooses the car? *A central controller.* Doors, weight, emergency mode? *Out of scope; mention as extensions.* Real time or simulation? *Discrete ticks.* Restate: "Hall calls, car calls, one dispatcher, one floor per tick, no doors."

**Step 2, entities.** Nouns: elevator, floor, request, button, controller, direction. `Floor` is just an integer in this scope and `Button` has no behaviour beyond creating a call, so neither becomes a class yet. Keep `Elevator`, `ElevatorController`, `Direction` (enum) and a dispatch policy.

**Step 3, relationships.** The controller holds the list of elevators for its whole life (composition) and uses a dispatch strategy through an interface. Each elevator owns its pending stops.

**Step 4, behaviour.** `hallCall(floor)` asks the strategy for a car and adds a stop. `carCall(car, floor)` adds a stop to that car. `step()` moves one floor toward the next stop in the current direction and reverses only when nothing is ahead. That is the LOOK variant of the SCAN scheduling idea, which bounds waiting time.

**Step 5, principles and patterns.** Dispatch is the rule most likely to change (nearest car, least busy, zoning, VIP floors), so it goes behind `DispatchStrategy`: the [Strategy](#strategy) pattern and the Open/Closed Principle. Movement stays inside `Elevator`, so each class has one reason to change.

**Step 6, code.**

```java
import java.util.*;

enum Direction { UP, DOWN, IDLE }

class Elevator {
    private final int id;
    private int floor;
    private Direction direction = Direction.IDLE;
    private final TreeSet<Integer> stops = new TreeSet<>();

    Elevator(int id, int floor) { this.id = id; this.floor = floor; }
    int id() { return id; }
    int floor() { return floor; }
    Direction direction() { return direction; }
    void addStop(int target) { if (target != floor) stops.add(target); }

    // One tick: move one floor toward the next stop, reversing only when nothing is ahead (LOOK).
    void step() {
        if (stops.isEmpty()) { direction = Direction.IDLE; return; }
        if (direction != Direction.DOWN && stops.higher(floor) != null) direction = Direction.UP;
        else if (stops.lower(floor) != null) direction = Direction.DOWN;
        else direction = Direction.UP;
        floor += direction == Direction.UP ? 1 : -1;
        if (stops.remove(floor)) System.out.println("  E" + id + " stops at " + floor);
        if (stops.isEmpty()) direction = Direction.IDLE;
    }
}

interface DispatchStrategy { Elevator choose(List<Elevator> cars, int floor); }

class NearestIdleFirst implements DispatchStrategy {
    public Elevator choose(List<Elevator> cars, int floor) {
        return cars.stream().min(Comparator
            .comparingInt((Elevator e) -> e.direction() == Direction.IDLE ? 0 : 1)
            .thenComparingInt(e -> Math.abs(e.floor() - floor)))
            .orElseThrow(() -> new IllegalStateException("no elevators"));
    }
}

class ElevatorController {
    private final List<Elevator> cars;
    private final DispatchStrategy strategy;
    ElevatorController(List<Elevator> cars, DispatchStrategy strategy) {
        this.cars = cars; this.strategy = strategy;
    }
    void hallCall(int floor) {
        Elevator car = strategy.choose(cars, floor);
        car.addStop(floor);
        System.out.println("Hall call at " + floor + " -> E" + car.id());
    }
    void carCall(int carId, int floor) { cars.get(carId).addStop(floor); }
    void tick(int n) { for (int i = 0; i < n; i++) cars.forEach(Elevator::step); }
    void report() {
        cars.forEach(e -> System.out.println("E" + e.id() + " at " + e.floor() + " " + e.direction()));
    }
}

public class Main {
    public static void main(String[] args) {
        ElevatorController controller = new ElevatorController(
            Arrays.asList(new Elevator(0, 0), new Elevator(1, 8)), new NearestIdleFirst());
        controller.hallCall(6);
        controller.hallCall(2);
        controller.tick(2);
        controller.carCall(0, 5);
        controller.carCall(0, 1);
        controller.carCall(1, 3);
        controller.tick(7);
        controller.report();
    }
}
```

```output
Hall call at 6 -> E1
Hall call at 2 -> E0
  E0 stops at 2
  E1 stops at 6
  E0 stops at 5
  E1 stops at 3
  E0 stops at 1
E0 at 1 IDLE
E1 at 3 IDLE
```

Trace it aloud, as you should in the interview. Car 1 at floor 8 is nearer to 6, car 0 at floor 0 is nearer to 2. After reaching floor 2, car 0 gets inside calls for 5 and 1. It goes up to 5 first and only then reverses to 1, which is LOOK working: it does not flip direction for every new call. A `TreeSet` gives `higher` and `lower` from `NavigableSet` in O(log n), so "is anything ahead of me?" is cheap. Stops are a set, so duplicates are impossible, and `addStop` ignores the floor the car is already on.

> **Watch out:** Name your shortcuts before the interviewer finds them. Here: no locking because the simulation is single-threaded, `cars.get(carId)` assumes valid ids, and printing stands in for a display. Shortcuts you name are accepted; ones they discover cost you.

**Step 7, extend and stress.** Typical follow-ups and where they land:

- **Directional hall buttons:** add an immutable `Request(floor, direction)` value class and let the strategy prefer cars already moving that way.
- **New dispatch rules:** new `DispatchStrategy` implementations; `Elevator` does not change.
- **Doors and maintenance:** give `Elevator` a small [state machine](#state-diagram) (`MOVING`, `DOORS_OPEN`, `MAINTENANCE`) and have strategies skip cars in maintenance.
- **Real concurrent button presses:** keep a single thread driving `tick`, and have button threads put calls on a `BlockingQueue` that the tick thread drains, so `Elevator` stays single-threaded.

## Diagram

```mermaid
classDiagram
    class ElevatorController {
        -List cars
        -DispatchStrategy strategy
        +hallCall(int floor)
        +carCall(int carId, int floor)
        +tick(int n)
        +report()
    }
    class Elevator {
        -int id
        -int floor
        -Direction direction
        -TreeSet stops
        +addStop(int target)
        +step()
    }
    class DispatchStrategy {
        <<interface>>
        +choose(List cars, int floor) Elevator
    }
    class NearestIdleFirst {
        +choose(List cars, int floor) Elevator
    }
    class Direction {
        <<enumeration>>
        UP
        DOWN
        IDLE
    }
    ElevatorController *-- "many" Elevator
    ElevatorController --> DispatchStrategy
    DispatchStrategy <|.. NearestIdleFirst
    Elevator --> Direction
```

The diagram is the step 3 sketch made exact: the controller composes its elevators and depends only on the `DispatchStrategy` interface, so new dispatch rules plug in without touching `Elevator`.

## When to use it and when not to

| Follow the full method when | Compress it when |
|---|---|
| The prompt is open-ended ("design X") | The interviewer hands you a precise spec and class list |
| The domain has several interacting entities | The problem is one algorithmic class, such as an LRU cache |
| You are in a 45–60 minute design discussion | It is a 90-minute machine coding round: clarify in 5 minutes, then code |
| You feel the urge to start typing immediately | You are deep in a follow-up and only need steps 4 to 7 |

Trade-off: the method costs about ten minutes of talk before code. That pays back when it prevents a rewrite at minute 25, which costs far more. The opposite failure is real too: a candidate who spends 25 minutes on steps 1 to 5 has nothing running and cannot prove the design works. If you reach minute 15 without code, cut scope and start.

## Real-world usage

- **Design documents** at many companies use the same skeleton as step 1. The Kubernetes Enhancement Proposal (KEP) template has explicit "Goals" and "Non-Goals" sections, which is the in-scope and out-of-scope list.
- **Elevator scheduling as a named idea:** the Linux kernel calls its block I/O schedulers "elevators" (the code lives in `block/elevator.c`), because disk-head scheduling borrowed the SCAN idea from lifts.
- **`java.util.NavigableSet`** (implemented by `TreeSet` and `ConcurrentSkipListSet`) provides `higher`, `lower`, `ceiling` and `floor`, the exact queries an elevator needs.
- **Strategy for policy:** `java.util.Comparator` and the JDK's pluggable `RejectedExecutionHandler` for `ThreadPoolExecutor` show the same "keep the rule behind an interface" move as `DispatchStrategy`.
- **Walking skeleton:** teams often build a thin end-to-end slice first and widen it later, which is step 6's "one working flow over many half-flows".

## In an LLD interview

The method itself is what is being tested, so it shows up in every problem:

- **Parking lot:** step 1 decides whether there are levels, vehicle sizes and pricing. Step 5 usually puts spot allocation and fee calculation behind interfaces (`SpotAllocationStrategy`, `FeePolicy`).
- **BookMyShow:** step 4 finds the risky flow (two users holding the same seat) and step 7 is where you discuss seat locks with expiry.
- **Splitwise:** step 2 decides that `Expense` and a split rule are separate entities; step 5 makes the split (equal, exact, percentage) a strategy.

**What to say:** "Before I design, I'd like to spend three or four minutes on scope. Then I'll list entities and relationships, sketch the main flow, and start coding the core around minute twelve. I'll put an interface only where I expect change, such as the dispatch rule. At the end I'll walk through a scenario and talk about extensions and concurrency."

**Red flags interviewers notice:**

- Code before any question; the design then gets rewritten when scope surfaces.
- Interfaces for everything, with no stated reason why each might change.
- No scenario traced through the code, so nobody knows whether it works.
- Long silences followed by large unexplained changes.

## Common mistakes

- **Starting to code before agreeing on scope.** Fix: ask three to five scoping questions and restate the scope in one sentence before any class.
- **Turning every noun into a class**, including `Floor` and `Button`. Fix: promote a noun only when it has state or rules in the agreed scope.
- **Hard-coding the rule most likely to change** inside a manager class. Fix: identify the one or two volatile rules and put each behind an interface.
- **Going silent while thinking.** Fix: narrate decisions in one-sentence bursts so the interviewer can correct you cheaply.
- **Never running or tracing the code.** Fix: walk one concrete scenario through it, with real numbers, before you say "done".
- **Spending too long on diagrams.** Fix: a box-and-arrow sketch is enough; the code is the precise version.
- **Treating follow-ups as attacks.** Fix: answer by pointing to the extension point that absorbs the change, then say what you would modify.

## Interview questions

**Q: What is the first thing you do when given an LLD problem?**
Clarify. Ask about actors, core features, scale and explicit non-goals, then restate the agreed scope in one or two sentences. This stops you designing the wrong thing and shows how you handle ambiguity, which is part of the grade.

**Q: How do you decide which parts of the design to make extensible?**
Put abstractions where change is likely or already hinted at, like dispatch policy, pricing, or notification channels. Keep everything else concrete. An interface with one implementation and no plausible second one is cost without benefit.

**Q: How do you know when to stop designing and start coding?**
When the core entities, their relationships and the main method signatures exist and the interviewer has agreed with them. In a 45-minute round that is around minute 12 to 15. If you are past 15, cut scope rather than keep designing.

**Q: What do interviewers evaluate besides correct code?**
Communication, sensible abstractions, adherence to principles like SRP and OCP, edge cases, concurrency awareness, and how gracefully the design absorbs new requirements. A clean partial solution with a clear plan often scores better than a messy complete one.

**Q: Why use LOOK instead of serving the nearest stop first?**
Nearest-first can starve far floors because new nearby calls keep jumping ahead, which the "before" program shows with floor 9. LOOK keeps going in the current direction until nothing is ahead, which bounds waiting time and avoids constant direction changes.

**Q: How do you adapt the method for a 90-minute machine coding round?**
Keep the order but shift time: about five minutes of clarification, five of modelling, then most of the round coding with a driver class or tests that exercise each feature. Working code is mandatory there, so cut breadth early.

**Q: Follow-up: the dispatch rule must change by time of day. What changes in your design?**
Add a composite strategy that holds a morning, daytime and evening strategy and picks one using a `Clock` passed into its constructor. The controller and `Elevator` do not change. Passing the clock in also keeps the strategy testable.

**Q: Follow-up: buttons are now pressed from many threads. How do you keep it safe?**
Keep one thread responsible for `tick` and for mutating elevators, and have button threads put calls onto a `BlockingQueue` that the tick thread drains before each step. That confines state to one thread, so `Elevator` needs no locks. The alternative, locking each car, works but makes dispatch decisions racy across cars.

**Q: Follow-up: you are at minute 30 and the code does not compile. What do you do?**
Say so, cut a feature, and get the core flow running or at least correct on paper. Then trace a scenario aloud. Interviewers value recovery and prioritisation; they do not value a last-minute rush that breaks more.

## Practice

Apply the full method to "Design a parking lot". Assume the interviewer says: one level, small, medium and large spots, a vehicle may use a spot of its size or bigger, tickets on entry, hourly fees that differ by vehicle size, and the allocation rule may change later. Write down your clarifications, entities and extension points, then code the core park and unpark flow and show a scenario where the lot fills and frees a spot. Reject a vehicle that is already inside.

**Hint:** The two rules likely to change are "which spot" and "how much", so each gets its own interface; everything else stays concrete.

<details>
<summary>Show solution</summary>

Entities: `Vehicle` and `Ticket` are values (immutable final classes); `Spot` has state (occupied or free); `ParkingLot` is the entry point that owns spots and active tickets. Allocation and pricing go behind `SpotAllocationStrategy` and `FeePolicy`. The scenario fills the only large spot, rejects a second large vehicle, frees the spot on exit and charges three hours, then admits the waiting van.

```java
import java.util.*;

enum Size { SMALL, MEDIUM, LARGE }

final class Vehicle {
    private final String plate; private final Size size;
    Vehicle(String plate, Size size) { this.plate = plate; this.size = size; }
    String plate() { return plate; }
    Size size() { return size; }
}

class Spot {
    private final String id; private final Size size; private Vehicle parked;
    Spot(String id, Size size) { this.id = id; this.size = size; }
    String id() { return id; }
    boolean fits(Vehicle v) { return parked == null && size.compareTo(v.size()) >= 0; }
    void park(Vehicle v) { parked = v; }
    void free() { parked = null; }
}

final class Ticket {
    private final int number, entryHour; private final Vehicle vehicle; private final Spot spot;
    Ticket(int number, Vehicle vehicle, Spot spot, int entryHour) {
        this.number = number; this.vehicle = vehicle; this.spot = spot; this.entryHour = entryHour;
    }
    int number() { return number; }
    Vehicle vehicle() { return vehicle; }
    Spot spot() { return spot; }
    int entryHour() { return entryHour; }
}

interface SpotAllocationStrategy { Optional<Spot> pick(List<Spot> spots, Vehicle v); }

class FirstFit implements SpotAllocationStrategy {
    public Optional<Spot> pick(List<Spot> spots, Vehicle v) {
        return spots.stream().filter(s -> s.fits(v)).findFirst();
    }
}

interface FeePolicy { int fee(Ticket t, int exitHour); }

class HourlyFee implements FeePolicy {
    private final Map<Size, Integer> ratePerHour;
    HourlyFee(Map<Size, Integer> ratePerHour) { this.ratePerHour = ratePerHour; }
    public int fee(Ticket t, int exitHour) {
        int hours = Math.max(1, exitHour - t.entryHour());
        return hours * ratePerHour.get(t.vehicle().size());
    }
}

class ParkingLot {
    private final List<Spot> spots;
    private final SpotAllocationStrategy allocator;
    private final FeePolicy feePolicy;
    private final Map<String, Ticket> active = new HashMap<>();
    private int nextTicket = 1;

    ParkingLot(List<Spot> spots, SpotAllocationStrategy allocator, FeePolicy feePolicy) {
        this.spots = spots; this.allocator = allocator; this.feePolicy = feePolicy;
    }

    Optional<Ticket> enter(Vehicle v, int hour) {
        if (active.containsKey(v.plate())) throw new IllegalStateException(v.plate() + " already inside");
        Optional<Spot> spot = allocator.pick(spots, v);
        spot.ifPresent(s -> {
            s.park(v);
            active.put(v.plate(), new Ticket(nextTicket++, v, s, hour));
        });
        return spot.map(s -> active.get(v.plate()));
    }

    int exit(String plate, int hour) {
        Ticket t = active.remove(plate);
        if (t == null) throw new NoSuchElementException("no ticket for " + plate);
        t.spot().free();
        return feePolicy.fee(t, hour);
    }
}

public class Main {
    public static void main(String[] args) {
        List<Spot> spots = Arrays.asList(new Spot("A1", Size.SMALL), new Spot("A2", Size.MEDIUM),
                                         new Spot("B1", Size.LARGE));
        Map<Size, Integer> rates = new EnumMap<>(Size.class);
        rates.put(Size.SMALL, 20);
        rates.put(Size.MEDIUM, 30);
        rates.put(Size.LARGE, 50);
        ParkingLot lot = new ParkingLot(spots, new FirstFit(), new HourlyFee(rates));

        Vehicle bike = new Vehicle("KA-01", Size.SMALL);
        Vehicle car = new Vehicle("KA-02", Size.MEDIUM);
        Vehicle bus = new Vehicle("KA-03", Size.LARGE);
        Vehicle van = new Vehicle("KA-04", Size.LARGE);

        for (Vehicle v : Arrays.asList(bike, car, bus, van)) {
            String result = lot.enter(v, 9)
                .map(t -> "ticket " + t.number() + " at " + t.spot().id())
                .orElse("lot full for " + v.size());
            System.out.println(v.plate() + ": " + result);
        }
        System.out.println("KA-03 pays " + lot.exit("KA-03", 12));
        System.out.println("KA-04: " + lot.enter(van, 12).map(t -> "ticket " + t.number()
            + " at " + t.spot().id()).orElse("full"));
        try { lot.enter(car, 13); } catch (IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }
    }
}
```

```output
KA-01: ticket 1 at A1
KA-02: ticket 2 at A2
KA-03: ticket 3 at B1
KA-04: lot full for LARGE
KA-03 pays 150
KA-04: ticket 4 at B1
Rejected: KA-02 already inside
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Sequence | Clarify, entities, relationships, behaviour, principles and patterns, code, extend |
| First move | Ask scoping questions, then restate scope in one sentence |
| Extension points | Only where change is likely: dispatch, pricing, channels |
| Coding start | Around minute 12 to 15 of a 45-minute round |
| Prove it | Trace one concrete scenario through the running code |
| Shortcuts | Name them aloud before the interviewer finds them |
| Follow-ups | Map each onto an existing extension point, then say what changes |
| Machine coding | Same order, far less talk, working code mandatory |

## Quiz

```quiz
[
  {"q": "In the elevator design, which part was placed behind an interface and why?", "options": ["Direction, because enums are rigid", "Dispatch, because the rule for choosing a car is likely to change", "Floor, because buildings vary", "Tick, because time is external"], "answer": 1, "why": "The dispatch policy is the most change-prone rule, so Strategy isolates it."},
  {"q": "What should you do before identifying entities?", "options": ["Write the main method", "Choose design patterns", "Draw a sequence diagram", "Clarify requirements and agree on scope"], "answer": 3, "why": "Entities come from requirements, so the requirements must be pinned down first."},
  {"q": "Why did the 'before' program leave the floor 9 caller waiting?", "options": ["Nearest-stop-first movement let closer calls keep jumping ahead", "The TreeSet rejected floor 9", "Car 1 was chosen instead", "The tick loop ended with an exception"], "answer": 0, "why": "Serving the nearest stop first can starve far requests; LOOK keeps direction to bound waiting."},
  {"q": "It is minute 18 of a 45-minute round and you have not written code. What is the best move?", "options": ["Finish the full UML set first", "Ask for more time", "Cut scope to the core flow and start coding now", "Add more interfaces so the code is easier later"], "answer": 2, "why": "Without running code the design is unproven, so trimming scope and coding the core is the priority."},
  {"q": "Which statement about the seven steps is most accurate?", "options": ["They must be done strictly once each, in order", "They are an order of commitment; follow-ups loop back through them", "Patterns should be chosen before clarifying requirements", "Code should come first so the design can be read from it"], "answer": 1, "why": "Each step commits to cheaper-to-change decisions first, and every new requirement is a small loop of clarify, model, extend."}
]
```
