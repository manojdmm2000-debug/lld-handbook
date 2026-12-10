---
title: UML for Interviews (time-bound usage)
importance: High
minutes: 18
summary: How much UML to draw in a timed LLD round, which diagrams to pick, what to leave out, and a minute-by-minute budget using a parking lot example.
---

> **In one line:** In an interview, UML is a fast sketching tool: draw the smallest diagram that lets the interviewer agree with your design, then move on to code and trade-offs.

> **Analogy:** It is the napkin sketch an architect draws for a client over coffee: four rooms, where the stairs go, which wall is load-bearing. Nobody expects plumbing details, but the client can say "the kitchen should face the garden" before a single brick is laid. Where the analogy breaks: the interviewer also wants to see you build the house, so the sketch must be cheap enough to leave time for construction.

You have 45 minutes to design a parking lot. A candidate who spends 20 of them drawing a beautiful class diagram with every getter, every multiplicity and four sequence diagrams often runs out of time before writing `park()`. Another candidate draws nothing, starts typing, and ten minutes later the interviewer still does not know whether a ticket belongs to a spot or to a vehicle. Both lose points. The skill being tested is not "knowing UML" but using just enough of it, at the right moment, to make your design visible and to catch wrong assumptions early.

## The idea

Interview UML has different goals from documentation UML. You are not producing a blueprint; you are making your thinking inspectable so the interviewer can steer you before you build on a mistake. Martin Fowler's well-known split of UML uses into *sketch*, *blueprint* and *programming language* is useful here: an interview is purely sketch mode.

| Documentation UML | Interview UML |
|---|---|
| Complete and precise | Correct but minimal |
| Every attribute and method | Only what carries a design decision |
| Several diagram types | One class diagram, at most one behavioural diagram |
| Formal notation, tools | Boxes, arrows, a few symbols, on a whiteboard or in plain text |
| Kept in sync for months | Thrown away after 45 minutes |

### A time budget for a 45-minute round

| Minutes | Activity | UML involved |
|---|---|---|
| 0–5 | [Clarify requirements](#requirement-clarification), confirm scope | A spoken or typed list of actors and features, no diagram |
| 5–12 | Entities and relationships | Class diagram: names, key fields, arrows, multiplicity on the important lines |
| 12–15 | Walk through the main flow | Optional quick sequence or state diagram for the riskiest part |
| 15–38 | Code the core classes and main flow | Update the class diagram only if the design changes |
| 38–45 | Extensions, concurrency, trade-offs | Point at the diagram to show where new classes plug in |

The class diagram should take about five to seven minutes. If you pass ten minutes and are still drawing, stop and start coding. For a 60-minute round, scale the coding block, not the diagram block.

> **Key insight:** The diagram's job is to be *wrong early*. A wrong arrow corrected at minute 9 costs ten seconds; the same mistake found at minute 35 costs a rewrite. That is why you draw before coding, and why you draw so little.

### What to put in the class diagram

- **Boxes** for entities (Vehicle, Spot, Ticket, ParkingLot) and for extension points (an interface such as `FeePolicy`).
- **Fields only when they explain a relationship or a rule**: `Spot.size`, `Ticket.entryHour`.
- **Methods only for behaviour that is the point of the problem**: `park()`, `unpark()`, `fee()`.
- **Arrows with the right kind**: composition for owned parts, plain association for references, hollow triangles for inheritance and interface realisation.
- **Multiplicity on two or three important lines**, not all of them.

### What to leave out

Getters and setters, constructors, `toString`, DTOs, exceptions, logging, persistence classes, and anything a reader would assume. Also leave out every diagram type that does not answer a question you or the interviewer has. A [use case diagram](#use-case-diagram) is rarely worth drawing formally; a spoken list of actors and features does the same job in a third of the time.

### One fact, one owner

The most valuable check a sketch gives you is that each fact is stored in exactly one place. If both `Vehicle.spotId` and `Spot.ticket` record where a car is parked, the diagram shows two arrows for one relationship, and code that updates only one of them will drift. Spotting a doubled arrow on a whiteboard takes seconds; debugging it during the coding phase takes minutes you do not have.

### Which behavioural diagram, if any

Pick at most one, based on where the problem's difficulty lies:

- **Lifecycle with rules** (vending machine, order, elevator, payment): a [state diagram](#state-diagram).
- **Collaboration across several objects** (booking, checkout, ride matching): a [sequence diagram](#sequence-diagram).
- **Rule-heavy flow** (loan approval, return policy): a few nodes of an activity diagram, or simply numbered steps.

If the problem is a single algorithmic class, such as an LRU cache, skip diagrams and go straight to code with a one-sentence description of the structure.

### Text UML is fine

In a shared document or online editor, text is faster than ASCII art:

```text
ParkingLot 1 *-- * Spot
Spot 0..1 --> Vehicle        (parked)
Ticket --> Vehicle, Spot
ParkingLot --> FeePolicy     <<interface>>: HourlyFee
```

Tell the interviewer your notation in one sentence ("star-dash-dash means owns") and they will follow it.

> **Interview tip:** Narrate while you draw. "A lot owns its spots, so that is composition; a ticket only refers to a spot." Each spoken relationship is an invitation for the interviewer to object, which is exactly what you want at minute 8.

## How it works in code

Here is what happens when you start typing with no sketch. The "where is this vehicle?" fact ends up in two places, and the pricing rule is buried in `unpark`.

```java
import java.util.*;

class Vehicle {
    final String plate; String spotId;          // the vehicle remembers its spot...
    Vehicle(String plate) { this.plate = plate; }
}

class Ticket {
    final String id; final Vehicle vehicle; final int entryHour;
    Ticket(String id, Vehicle vehicle, int entryHour) { this.id = id; this.vehicle = vehicle; this.entryHour = entryHour; }
}

class Spot {
    final String id; Ticket ticket;             // ...and the spot remembers its ticket
    Spot(String id) { this.id = id; }
}

class ParkingLot {
    private final List<Spot> spots = Arrays.asList(new Spot("S1"), new Spot("S2"));
    private int counter = 0;

    String park(Vehicle v, int hour) {
        if (v.spotId != null) return v.plate + " is already parked at " + v.spotId;
        for (Spot s : spots) {
            if (s.ticket == null) {
                s.ticket = new Ticket("T" + (++counter), v, hour);
                v.spotId = s.id;
                return v.plate + " -> " + s.id;
            }
        }
        return "lot full";
    }
    int unpark(String spotId, int hour) {
        Spot s = spots.stream().filter(x -> x.id.equals(spotId)).findFirst().get();
        int fee = (hour - s.ticket.entryHour) * 40;  // pricing rule buried here
        s.ticket = null;                             // forgot to clear vehicle.spotId
        return fee;
    }
}

public class Main {
    public static void main(String[] args) {
        ParkingLot lot = new ParkingLot();
        Vehicle bike = new Vehicle("KA01");
        System.out.println(lot.park(bike, 9));
        System.out.println("fee " + lot.unpark("S1", 12));
        System.out.println(lot.park(bike, 13));    // the bike comes back the same day
    }
}
```

```output
KA01 -> S1
fee 120
KA01 is already parked at S1
```

The bike left, yet the lot refuses it because `Vehicle.spotId` was never cleared. There are no spot sizes, and changing the pricing means editing `ParkingLot`. All three problems would have been visible in a 90-second sketch: a doubled arrow between Vehicle and Spot, no `size` on Spot, and no box for pricing.

The version below follows the sketch in the Diagram section. The spot is the single owner of "who is parked here", the ticket refers to both vehicle and spot, and pricing is behind a `FeePolicy` interface.

```java
import java.util.*;

enum SpotSize { SMALL, LARGE }

final class Vehicle {
    private final String plate;
    private final SpotSize needs;
    Vehicle(String plate, SpotSize needs) { this.plate = plate; this.needs = needs; }
    String plate() { return plate; }
    SpotSize needs() { return needs; }
}

class Spot {
    final String id; final SpotSize size; Vehicle parked;
    Spot(String id, SpotSize size) { this.id = id; this.size = size; }
    boolean fits(Vehicle v) { return parked == null && (size == v.needs() || size == SpotSize.LARGE); }
}

final class Ticket {
    private final String id;
    private final Vehicle vehicle;
    private final Spot spot;
    private final int entryHour;
    Ticket(String id, Vehicle vehicle, Spot spot, int entryHour) {
        this.id = id; this.vehicle = vehicle; this.spot = spot; this.entryHour = entryHour;
    }
    String id() { return id; }
    Vehicle vehicle() { return vehicle; }
    Spot spot() { return spot; }
    int entryHour() { return entryHour; }
}

interface FeePolicy { int fee(Ticket ticket, int hours); }

class HourlyFee implements FeePolicy {
    public int fee(Ticket ticket, int hours) { return Math.max(1, hours) * 40; }
}

class ParkingLot {
    private final List<Spot> spots;
    private final FeePolicy policy;
    private final Map<String, Ticket> active = new HashMap<>();
    private int counter = 0;
    ParkingLot(List<Spot> spots, FeePolicy policy) { this.spots = spots; this.policy = policy; }

    Optional<Ticket> park(Vehicle v, int hour) {
        for (Spot s : spots) {
            if (s.fits(v)) {
                s.parked = v;
                Ticket t = new Ticket("T" + (++counter), v, s, hour);
                active.put(t.id(), t);
                return Optional.of(t);
            }
        }
        return Optional.empty();
    }
    int unpark(String ticketId, int hour) {
        Ticket t = active.remove(ticketId);
        if (t == null) throw new IllegalArgumentException("unknown ticket " + ticketId);
        t.spot().parked = null;
        return policy.fee(t, hour - t.entryHour());
    }
}

public class Main {
    public static void main(String[] args) {
        ParkingLot lot = new ParkingLot(Arrays.asList(
            new Spot("S1", SpotSize.SMALL), new Spot("L1", SpotSize.LARGE)), new HourlyFee());
        Vehicle bike = new Vehicle("KA01", SpotSize.SMALL);
        Ticket first = lot.park(bike, 9).get();
        Ticket van = lot.park(new Vehicle("KA02", SpotSize.LARGE), 10).get();
        System.out.println(first.id() + " -> " + first.spot().id + ", " + van.id() + " -> " + van.spot().id);
        System.out.println("Truck parked? " + lot.park(new Vehicle("KA03", SpotSize.LARGE), 10).isPresent());
        System.out.println("Bike pays " + lot.unpark(first.id(), 12));
        System.out.println("Bike back: " + lot.park(bike, 13).map(t -> t.id() + " -> " + t.spot().id).orElse("refused"));
    }
}
```

```output
T1 -> S1, T2 -> L1
Truck parked? false
Bike pays 120
Bike back: T3 -> S1
```

Every box in the diagram exists in the code, and nothing important in the code is missing from the diagram. That one-to-one match is what lets you answer follow-ups in the last five minutes by pointing: "Pricing changes are a new `FeePolicy`; new spot types are a `Spot` subclass that overrides `fits`." `FeePolicy.fee` takes the whole `Ticket`, not just hours, so policies that depend on the spot or vehicle need no interface change.

> **Watch out:** This core is single-threaded. If the interviewer asks about two gates parking at once, `park` has a check-then-act race on `fits` and `parked`. Say so, then fix it with a lock per lot or per floor, or an atomic claim on the spot. Do not redraw the diagram for it; concurrency is a note beside it.

## Diagram

```mermaid
classDiagram
    class ParkingLot {
        ~park(v, hour) Optional
        ~unpark(ticketId, hour) int
    }
    class Spot {
        ~String id
        ~SpotSize size
        ~fits(v) boolean
    }
    class Vehicle {
        -String plate
        -SpotSize needs
    }
    class Ticket {
        -String id
        -int entryHour
    }
    class FeePolicy {
        <<interface>>
        +fee(ticket, hours) int
    }
    class HourlyFee
    ParkingLot "1" *-- "*" Spot
    ParkingLot "1" o-- "*" Ticket : active
    Spot "0..1" --> "0..1" Vehicle : parked
    Ticket --> Vehicle
    Ticket --> Spot
    ParkingLot --> FeePolicy
    FeePolicy <|.. HourlyFee
```

This is the whole interview diagram: six boxes, the key multiplicities, a single arrow recording where a vehicle is parked, and one interface marking where pricing can be extended.

## When to use it and when not to

| Draw more when | Draw less when |
|---|---|
| The interviewer explicitly asks for UML or a design review | It is a machine-coding round graded on running code |
| The domain has many entities and relationships (hotel, airline, library) | The problem is one class with an algorithm (LRU cache, rate limiter) |
| You and the interviewer disagree about ownership or lifecycle | You are behind schedule |
| A lifecycle is the core difficulty | The diagram would just repeat what you are about to type |

Trade-off: every minute on diagrams is a minute not spent on code, concurrency or extensions. The sweet spot is enough UML for the interviewer to catch a wrong assumption before you build on it, and no more.

## Real-world usage

- **Whiteboard and online tools used in interviews:** Excalidraw, Miro and diagrams.net (draw.io) for freehand boxes and arrows; many remote interviews simply use a shared plain-text editor such as CoderPad, where text UML like the block above works best.
- **Mermaid in Markdown:** GitHub, GitLab and many wikis render fenced code blocks tagged `mermaid`, so the same class diagram you type in an interview can live in a pull request or design document.
- **PlantUML** is common in engineering wikis and design docs because diagrams are plain text that can be versioned and reviewed in code review.
- **IDE generation:** IntelliJ IDEA Ultimate can generate class diagrams from existing code, which teams use to explore unfamiliar modules, the reverse of interview sketching.
- **Design reviews and RFCs** at most companies use the same minimal style: one structural diagram plus one sequence diagram for the risky flow, rarely full formal UML.

## In an LLD interview

- **Parking lot:** the class diagram is the main event; the key decisions are spot ownership, the ticket's links, and the `FeePolicy` extension point, as above.
- **Vending machine or elevator:** draw a tiny class diagram (three or four boxes) and spend your diagram time on the state diagram, because illegal transitions are where the interviewer will probe.
- **BookMyShow or hotel booking:** a class diagram for Show, Screen, Seat and Booking, then one sequence diagram for "hold seats, pay, confirm", which is where the concurrency follow-up will come from.
- **LRU cache or rate limiter:** no formal diagram. Say "a `HashMap` to nodes in a doubly linked list" or "a token bucket per user in a `ConcurrentHashMap`" and start coding.

**What to say:** "Let me sketch the main classes in about five minutes so we can agree before I code. I will only show the fields and methods that carry decisions, and multiplicities on the lines that matter. If one flow turns out to be risky, such as two gates claiming the same spot at once, I will add one quick sequence diagram for it. Then I will code `park` and `unpark` and come back to the diagram for extensions."

**Red flags interviewers notice:**

- Fifteen minutes of drawing with no code by minute 20.
- Getters, setters and constructors on the whiteboard.
- Silent drawing, so mistakes surface only when the code is half written.
- Code that silently diverges from the diagram, with classes that were never drawn or boxes that never appear.

## Common mistakes

- **Drawing for 15 or 20 minutes** and rushing the code. Cap the class diagram at roughly seven minutes and say "I'll refine as I code."
- **Including accessors and constructors.** They consume time and hide decisions; leave them implied.
- **Not narrating.** Say each relationship aloud so the interviewer can object early.
- **Every diagram type** to look thorough. One class diagram plus at most one behavioural diagram is the norm.
- **Diverging silently.** If the design changes while coding, update the sketch or say "I'm moving fee calculation into `FeePolicy`."
- **Storing one fact in two places**, like `Vehicle.spotId` plus `Spot.ticket`. Check the sketch for doubled arrows before coding.
- **Agonising over notation.** A clear arrow labelled "owns" beats a perfect filled diamond you hesitated over for a minute.

## Interview questions

**Q: How much time would you spend on UML in a 45-minute LLD round?**
About five to seven minutes on a class diagram after clarifying requirements, plus two or three minutes on one behavioural diagram if the difficulty is a lifecycle or a multi-object flow. The rest goes to code and to discussing extensions and trade-offs.

**Q: What would you include in a class diagram drawn under time pressure?**
Core entities, the interfaces that mark extension points, the fields and methods that express key rules, the relationship type on each line, and multiplicity on the few relationships where it matters. Accessors, DTOs and infrastructure can be assumed.

**Q: When would you skip UML entirely?**
When the problem is essentially one data structure or algorithm, such as an LRU cache or a rate limiter, or when the round is machine coding scored on working code. Even then, a one-line description of the main classes helps the interviewer follow you.

**Q: How do you choose between a sequence diagram and a state diagram as the second diagram?**
Ask where bugs would hide. If the risk is illegal transitions of one object, such as double-capturing a payment, draw a state diagram. If the risk is the order of calls between several objects, such as reserving a seat before charging, draw a sequence diagram.

**Q: How do you use the diagram in the last part of the interview?**
As a map for follow-ups. When asked to add a feature, point to the box you would extend or the interface you would implement, and say what stays unchanged. This shows the design anticipated change without rewriting code on the spot.

**Q: Is it acceptable to use non-standard notation?**
Yes, if you state it once and use it consistently. Interviewers grade the design, not UML syntax. The essentials worth getting right are inheritance versus association, ownership (composition), and multiplicity on key lines.

**Q: What does a good sketch help you catch before coding?**
Facts stored in two places, missing entities (such as pricing with no home), wrong ownership, and cycles between classes. Each of these is a ten-second fix on the whiteboard and a painful refactor in code.

**Q: Follow-up: the interviewer interrupts at minute 6 and says "skip the diagram, just code". What do you do?**
Comply, but keep a three-line text sketch at the top of the file, such as a comment listing the main classes and who owns what. It costs thirty seconds, keeps you consistent while coding, and gives you something to point at during follow-ups.

**Q: Follow-up: halfway through coding you realise `Ticket` should not reference `Spot` directly. What do you do with the diagram?**
Say it out loud, update the one arrow, and explain why ("so tickets survive spot reassignment, I'll store the spot ID instead"). Interviewers value visible course correction; a diagram that no longer matches the code without explanation looks careless.

## Practice

It is minute 38 of your parking lot round, and the interviewer asks: "Add electric-vehicle charging spots. Only EVs may use them, and an EV pays the hourly fee plus 15 per kWh delivered." Using the design above, say in one sentence which boxes you add on the diagram and which stay unchanged, then implement it. Aim to keep `ParkingLot` untouched.

**Hint:** a `Spot` subclass can override `fits`, and a `FeePolicy` can wrap another `FeePolicy`.

<details>
<summary>Show solution</summary>

Add two boxes and one field: `ChargingSpot` extends `Spot` and only fits electric vehicles; `ChargingFee` implements `FeePolicy` by wrapping `HourlyFee` and adding the energy charge from the spot's meter; `Vehicle` gains an `electric` flag. `ParkingLot`, `Ticket` and `FeePolicy` are unchanged, which is the point to make aloud.

```mermaid
classDiagram
    class Spot {
        ~fits(v) boolean
    }
    class ChargingSpot {
        ~fits(v) boolean
        ~deliver(kwh)
        ~takeMeterReading() int
    }
    class FeePolicy {
        <<interface>>
        +fee(ticket, hours) int
    }
    class HourlyFee
    class ChargingFee {
        +fee(ticket, hours) int
    }
    class ParkingLot
    Spot <|-- ChargingSpot
    FeePolicy <|.. HourlyFee
    FeePolicy <|.. ChargingFee
    ChargingFee --> FeePolicy : base
    ParkingLot --> FeePolicy
    ParkingLot "1" *-- "*" Spot
```

```java
import java.util.*;

enum SpotSize { SMALL, LARGE }

final class Vehicle {
    private final String plate;
    private final SpotSize needs;
    private final boolean electric;                                // new field
    Vehicle(String plate, SpotSize needs, boolean electric) {
        this.plate = plate; this.needs = needs; this.electric = electric;
    }
    String plate() { return plate; }
    SpotSize needs() { return needs; }
    boolean electric() { return electric; }
}

class Spot {
    final String id; final SpotSize size; Vehicle parked;
    Spot(String id, SpotSize size) { this.id = id; this.size = size; }
    boolean fits(Vehicle v) { return parked == null && (size == v.needs() || size == SpotSize.LARGE); }
}

class ChargingSpot extends Spot {                                  // new class
    private int kwhDelivered;
    ChargingSpot(String id, SpotSize size) { super(id, size); }
    @Override boolean fits(Vehicle v) { return v.electric() && super.fits(v); }
    void deliver(int kwh) { kwhDelivered += kwh; }
    int takeMeterReading() { int k = kwhDelivered; kwhDelivered = 0; return k; }
}

final class Ticket {
    private final String id;
    private final Vehicle vehicle;
    private final Spot spot;
    private final int entryHour;
    Ticket(String id, Vehicle vehicle, Spot spot, int entryHour) {
        this.id = id; this.vehicle = vehicle; this.spot = spot; this.entryHour = entryHour;
    }
    String id() { return id; }
    Vehicle vehicle() { return vehicle; }
    Spot spot() { return spot; }
    int entryHour() { return entryHour; }
}

interface FeePolicy { int fee(Ticket ticket, int hours); }

class HourlyFee implements FeePolicy {
    public int fee(Ticket ticket, int hours) { return Math.max(1, hours) * 40; }
}

class ChargingFee implements FeePolicy {                           // new class
    private final FeePolicy base; private final int perKwh;
    ChargingFee(FeePolicy base, int perKwh) { this.base = base; this.perKwh = perKwh; }
    public int fee(Ticket t, int hours) {
        int energy = t.spot() instanceof ChargingSpot
            ? ((ChargingSpot) t.spot()).takeMeterReading() * perKwh : 0;
        return base.fee(t, hours) + energy;
    }
}

class ParkingLot {                                                 // unchanged
    private final List<Spot> spots;
    private final FeePolicy policy;
    private final Map<String, Ticket> active = new HashMap<>();
    private int counter = 0;
    ParkingLot(List<Spot> spots, FeePolicy policy) { this.spots = spots; this.policy = policy; }

    Optional<Ticket> park(Vehicle v, int hour) {
        for (Spot s : spots) {
            if (s.fits(v)) {
                s.parked = v;
                Ticket t = new Ticket("T" + (++counter), v, s, hour);
                active.put(t.id(), t);
                return Optional.of(t);
            }
        }
        return Optional.empty();
    }
    int unpark(String ticketId, int hour) {
        Ticket t = active.remove(ticketId);
        if (t == null) throw new IllegalArgumentException("unknown ticket " + ticketId);
        t.spot().parked = null;
        return policy.fee(t, hour - t.entryHour());
    }
}

public class Main {
    public static void main(String[] args) {
        ChargingSpot e1 = new ChargingSpot("E1", SpotSize.SMALL);
        ParkingLot lot = new ParkingLot(Arrays.asList(e1, new Spot("S1", SpotSize.SMALL)),
            new ChargingFee(new HourlyFee(), 15));
        Ticket petrol = lot.park(new Vehicle("KA01", SpotSize.SMALL, false), 9).get();
        Ticket ev = lot.park(new Vehicle("KA09", SpotSize.SMALL, true), 9).get();
        System.out.println(petrol.id() + " -> " + petrol.spot().id + ", " + ev.id() + " -> " + ev.spot().id);
        e1.deliver(20);
        System.out.println("Petrol car pays " + lot.unpark(petrol.id(), 11));
        System.out.println("EV pays " + lot.unpark(ev.id(), 11));
    }
}
```

```output
T1 -> S1, T2 -> E1
Petrol car pays 80
EV pays 380
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Goal | Make the design inspectable and wrong early, not complete |
| Budget | Class diagram 5–7 minutes; stop at 10 |
| Diagrams | One class diagram, at most one behavioural |
| Include | Entities, extension interfaces, key fields and methods, relationship types |
| Exclude | Accessors, constructors, DTOs, infrastructure classes |
| Check | Each fact has one owner; no doubled arrows |
| Narrate | Say each relationship aloud as you draw |
| Reuse | Point at the diagram when answering follow-ups |

## Quiz

```quiz
[
  {"q": "Roughly how long should the class diagram take in a 45-minute LLD round?", "options": ["Under 1 minute", "About 5 to 7 minutes", "About 20 minutes", "The whole interview"], "answer": 1, "why": "A short, focused diagram leaves most of the time for code and discussion."},
  {"q": "The core difficulty is that an order must never ship before payment. Which extra diagram helps most?", "options": ["Component diagram", "Object diagram", "Deployment diagram", "State diagram"], "answer": 3, "why": "A lifecycle with illegal transitions is exactly what a state diagram makes explicit."},
  {"q": "Which item should usually be left out of an interview class diagram?", "options": ["Getters and setters", "An interface marking an extension point", "Composition between a lot and its spots", "Multiplicity on a key relationship"], "answer": 0, "why": "Accessors add length without design information."},
  {"q": "Your sketch shows Vehicle --> Spot (spotId) and Spot --> Ticket --> Vehicle. What should you fix before coding?", "options": ["Add more multiplicities", "Convert all arrows to composition", "The parked-at fact is stored twice; give it a single owner", "Nothing, redundancy makes lookups faster"], "answer": 2, "why": "Two places holding one fact drift apart when only one is updated, as the before code showed."},
  {"q": "You are asked to design an LRU cache in 45 minutes. What is the best use of UML?", "options": ["A full class diagram with every method", "Use case and component diagrams", "A state diagram of the cache", "No formal diagram; describe the HashMap plus doubly linked list in a sentence and code"], "answer": 3, "why": "A single algorithmic class gains little from diagrams; time is better spent on code."}
]
```
