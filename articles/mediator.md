---
title: Mediator
importance: Medium
minutes: 16
summary: Replace a web of objects talking directly to each other with one mediator that owns the interaction rules.
---

> **In one line:** Mediator puts the rules for how a group of objects interact into one object, so the objects talk to the mediator instead of to each other.

> **Analogy:** Pilots near a busy airport do not negotiate runways with each other plane by plane; they all talk to the control tower, which knows every aircraft and decides who lands next. Remove the tower and every pilot would need to know every other pilot's plan. The analogy breaks down slightly: a tower also has authority, while a software mediator is only a coordinator, and the colleagues still do their own work.

A team chat app starts with users holding references to each other: when Asha posts, her `User` object loops over her contacts and calls `receive()` on each. Then come mute lists, direct messages, "user joined" notices, and moderation. Each rule ends up partly in the sender, partly in the receiver, and with five users there are twenty references to wire up. Adding a moderation bot means teaching every user about it. A chat room that sits in the middle and routes every message is the natural fix, and it is exactly the Mediator pattern.

## The idea

### Intent

The Gang of Four (GoF) intent: define an object that encapsulates how a set of objects interact, promoting loose coupling by keeping objects from referring to each other explicitly, and letting you vary their interaction independently. When many objects (called **colleagues**) refer to each other, you get many-to-many coupling: `n` objects can need up to `n × (n - 1)` directed references. Mediator replaces that mesh with a star. Each colleague knows only the mediator; the mediator knows all colleagues and encodes how they interact.

### Problem signals

- Several objects call each other in both directions, and changing one forces changes in others.
- Interaction rules ("when A changes, B must disable and C must reset") are scattered across the participants.
- You cannot reuse a component elsewhere because it is wired to its specific neighbours.
- Adding a new participant means editing every existing one so it knows about the newcomer.
- UI forms are the classic case: a country dropdown changes the state list, which enables the zip field, which revalidates the submit button.

### Participants

| Participant | Role | In the chat example |
|---|---|---|
| **Mediator** (interface) | Operations colleagues call | `ChatMediator.broadcast()`, `direct()`, `join()` |
| **Concrete mediator** | Holds colleagues and the interaction rules | `ChatRoom` (routing, mutes, join notices) |
| **Colleague** | Does its own job; reports to the mediator instead of calling peers | `Member` |

The mediator does not do the colleagues' work. A `Member` still formats and displays its own messages; the room only decides who should receive what.

> **Key insight:** Mediator does not reduce the total amount of logic; it *moves* the interaction logic out of the participants into one place. You trade many small, hidden couplings for one visible, testable class. That trade is worth it only when the rules are genuinely about the group.

### Variants

- **Classic mediator:** colleagues call specific mediator methods (`broadcast`, `direct`), as in the code below. Clear and type-safe.
- **Notification-style mediator:** colleagues call one generic method, `mediator.notify(this, "countryChanged")`, and the mediator switches on the sender and event. Common in UI forms; flexible but loses type safety.
- **Mediator without an interface:** when there is only ever one mediator, colleagues can hold the concrete class. The GoF note this is fine; add the interface when you need a second mediator or a test double.
- **Request/handler dispatchers:** libraries such as .NET's MediatR route a request object to exactly one registered handler. They share the name and the "callers do not know the receiver" idea, but they do not coordinate a group of peers, so they are closer to a command dispatcher.

### Confusable patterns

- **Mediator vs [Observer](#observer):** an observer subject broadcasts to anyone who subscribed and has no idea what they will do; it does not coordinate. A mediator knows its colleagues and contains the logic for how they affect one another. A mediator is often *implemented* with observer-style callbacks: colleagues notify the mediator, the mediator decides what to do.
- **Mediator vs [Facade](#facade):** a facade gives clients a simpler interface to a subsystem, and the subsystem does not know the facade exists. In a mediator, the colleagues know and call the mediator; communication is two-way.
- **Mediator vs [Chain of Responsibility](#chain-of-responsibility):** a chain passes a request along until someone handles it; a mediator routes deliberately based on rules it owns.
- **Mediator vs an event bus or message broker:** a bus delivers events by topic and holds no domain rules. Put coordination rules on top of it and the component holding those rules is the mediator.

## How it works in code

### Before: every user knows every other user

```java
import java.util.ArrayList;
import java.util.List;

class User {
    final String name;
    private final List<User> contacts = new ArrayList<>();  // every user knows every other user
    private final List<String> muted = new ArrayList<>();
    User(String name) { this.name = name; }

    void addContact(User u) { contacts.add(u); }
    void mute(String who) { muted.add(who); }

    void send(String text) {
        for (User u : contacts) u.receive(name, text);
    }
    void receive(String from, String text) {
        if (muted.contains(from)) return;                    // rule lives inside each user
        System.out.println(name + " got from " + from + ": " + text);
    }
}

public class Main {
    public static void main(String[] args) {
        User a = new User("Asha"), b = new User("Bilal"), c = new User("Chen");
        // n users => n*(n-1) links to wire by hand
        a.addContact(b); a.addContact(c);
        b.addContact(a); b.addContact(c);
        c.addContact(a); c.addContact(b);
        c.mute("Bilal");
        a.send("Lunch at 1?");
        b.send("Sure");
    }
}
```

```output
Bilal got from Asha: Lunch at 1?
Chen got from Asha: Lunch at 1?
Asha got from Bilal: Sure
```

Three users already need six `addContact` calls, and the mute rule lives inside `User.receive()`. Add direct messages and join notices and every user class grows.

### After: users talk only to the room

```java
import java.util.*;

// Mediator: the only object that knows who talks to whom
interface ChatMediator {
    void join(Member m);
    void broadcast(Member from, String text);
    void direct(Member from, String to, String text);
}

class ChatRoom implements ChatMediator {
    private final Map<String, Member> members = new LinkedHashMap<>();
    private final Map<String, Set<String>> mutes = new HashMap<>();

    public void join(Member m) {
        members.values().forEach(other -> other.receive("room", m.name + " joined"));
        members.put(m.name, m);
    }
    void mute(String who, String target) {
        mutes.computeIfAbsent(who, k -> new HashSet<>()).add(target);
    }
    public void broadcast(Member from, String text) {
        for (Member m : members.values()) {
            if (m != from && !isMuted(m.name, from.name)) m.receive(from.name, text);
        }
    }
    public void direct(Member from, String to, String text) {
        Member target = members.get(to);
        if (target == null) from.receive("room", to + " is not here");
        else if (!isMuted(to, from.name)) target.receive(from.name + " (dm)", text);
    }
    private boolean isMuted(String who, String sender) {
        return mutes.getOrDefault(who, Collections.<String>emptySet()).contains(sender);
    }
}

// Colleague: knows only the mediator
class Member {
    final String name;
    private final ChatMediator room;
    Member(String name, ChatMediator room) { this.name = name; this.room = room; room.join(this); }

    void say(String text) { room.broadcast(this, text); }
    void tell(String to, String text) { room.direct(this, to, text); }
    void receive(String from, String text) { System.out.println(name + " <- " + from + ": " + text); }
}

public class Main {
    public static void main(String[] args) {
        ChatRoom room = new ChatRoom();
        Member a = new Member("Asha", room);
        Member b = new Member("Bilal", room);
        Member c = new Member("Chen", room);
        room.mute("Chen", "Bilal");

        a.say("Lunch at 1?");
        b.say("Sure");
        b.tell("Chen", "you coming?");   // muted, dropped by the room
        c.tell("Dev", "hello");
    }
}
```

```output
Asha <- room: Bilal joined
Asha <- room: Chen joined
Bilal <- room: Chen joined
Bilal <- Asha: Lunch at 1?
Chen <- Asha: Lunch at 1?
Asha <- Bilal: Sure
Chen <- room: Dev is not here
```

Join notices, mute filtering, direct messages, and the "not here" reply are all rules inside `ChatRoom`. `Member` has no list of other members at all. A moderation bot would be one more colleague, or one more rule in the room, with no change to `Member`.

> **Interview tip:** Say the numbers out loud. "Five users means up to twenty direct references; with a mediator it is five references to the room." Quantifying the mesh-to-star change is the quickest way to show you understand why the pattern exists.

### Keeping the mediator healthy

The obvious risk is that the mediator becomes a [God object](#avoiding-god-objects) that knows everything. Ways to contain it:

- Keep colleagues responsible for their own behaviour; the mediator only coordinates.
- Split by use case: a `ChatRoom` mediator per room rather than one global mediator.
- Pull complex rules (spam detection, permissions) into separate collaborators that the mediator calls.

> **Watch out:** In the code above `Member`'s constructor calls `room.join(this)`, which lets `this` escape before construction finishes. It is fine in a single-threaded demo, but in production prefer a factory method like `room.addMember("Asha")` that constructs the member and then registers it.

## Diagram

```mermaid
classDiagram
    class ChatMediator {
        <<interface>>
        +join(Member m)
        +broadcast(Member from, String text)
        +direct(Member from, String to, String text)
    }
    class ChatRoom {
        -Map members
        -Map mutes
        ~mute(String who, String target)
    }
    class Member {
        ~String name
        ~say(String text)
        ~tell(String to, String text)
        ~receive(String from, String text)
    }
    ChatMediator <|.. ChatRoom
    Member --> ChatMediator : talks to
    ChatRoom --> Member : delivers to
```

Members point only at the mediator interface, and the room is the only class that holds references to all members.

## When to use it and when not to

| Use Mediator when | Avoid it when |
|---|---|
| Many objects interact in complex, changing ways | Two objects talk in one direction; a direct call is simpler |
| Interaction rules should live in one place for clarity and testing | The mediator would just forward calls with no rules of its own |
| Components should be reusable outside their current neighbours | The mediator is turning into a God object; split it |
| UI widgets depend on each other's state | You only need broadcast without coordination; Observer is lighter |

Concrete trade-off: in the chat example you go from six hand-wired references and a mute rule hidden in `User.receive()` to one `ChatRoom` of about 30 lines. That is a win because muting, direct messages and join notices are rules about the group. It would be a loss if the room started formatting messages or storing each member's profile, logic that belongs to colleagues.

## Real-world usage

- **`javax.swing.ButtonGroup`:** radio buttons do not know each other; the group is told when one is selected and deselects the others. It is a small, exact mediator.
- **Swing dialogs and JavaFX controllers:** a dialog or controller commonly listens to each widget and updates the others (enable the "OK" button when all fields are valid), so widgets stay reusable.
- **`java.util.concurrent.CyclicBarrier`:** worker threads never reference each other; each calls `await()` on the barrier, and the barrier decides when all parties have arrived, runs the optional barrier action, and releases them together. That is mediator-style coordination of threads.
- **MediatR (.NET):** named after the pattern; it routes requests to handlers so callers do not reference them, though it behaves more like a dispatcher than the GoF mediator.
- **Ride-hailing and auction systems:** the matching or auction service sits between riders and drivers, or bidders and sellers, who never contact each other until the mediator pairs them.

## In an LLD interview

- **Elevator system:** an `ElevatorDispatcher` (or `ElevatorController`) sits between floor call panels and elevator cars. Panels report calls to it, it chooses a car by its rules (nearest, direction, maintenance), and cars report arrivals back. Neither panels nor cars reference each other.
- **Chat application / notification service:** a `ChatRoom` or `ChannelManager` owns membership, mutes and direct-message routing, as in the code above.
- **Cab booking:** a `RideMatcher` receives ride requests and driver availability and decides pairings; riders and drivers know only the matcher.
- **Auction or BookMyShow-style seat selection:** a `SeatSelectionSession` coordinates seat widgets, the price summary and the pay button.

**What to say:** "These objects all need to react to each other, so instead of a mesh of references I'll put the interaction rules in a mediator. Each colleague knows only the mediator interface and reports events to it, and the mediator decides who gets notified or what happens next. That keeps colleagues reusable and puts the rules in one class I can unit-test. I'll keep the mediator scoped to one context and leave each colleague's own behaviour inside the colleague so it does not become a God object."

**Red flags interviewers notice:**

- `Elevator` holding a list of `Floor` objects and `Floor` holding a list of `Elevator` objects: the mesh the pattern should remove.
- A single `SystemManager` mediator that ends up holding every rule in the application.
- Calling a simple pub-sub event bus a mediator when it holds no coordination rules.

## Common mistakes

- **The mediator does the colleagues' work**, such as formatting messages or validating fields, and becomes a God object. Fix: keep it to routing and coordination.
- **Colleagues keep direct references to each other "just this once"**, re-creating the mesh. Fix: route every interaction through the mediator.
- **One global mediator for the whole app.** Fix: scope mediators to a context (one room, one form, one elevator bank).
- **Confusing it with an event bus.** Broadcasting events without coordination rules is Observer or pub-sub, not Mediator. Fix: name it accurately.
- **Hard-coding concrete colleague classes in the mediator** when an interface would let you add new participant types. Fix: depend on a colleague interface.
- **Leaking `this` from colleague constructors** to register with the mediator. Fix: register through a factory method after construction.

## Interview questions

**Q: What problem does Mediator solve?**
It removes many-to-many dependencies between a group of objects by routing their interactions through one object. Each colleague depends only on the mediator, which makes colleagues reusable and puts the interaction rules in one testable place.

**Q: How does Mediator differ from Observer?**
Observer is broadcast: a subject notifies subscribers and does not know or care what they do. Mediator is coordination: it knows the participants and decides how a change in one affects the others. Mediators often use observer-style notifications internally.

**Q: How would you design a chat room using Mediator?**
`ChatRoom` is the mediator with `join`, `broadcast`, and `direct` operations and holds members, mutes, and permissions. `Member` objects hold only a reference to the room and call it to send; the room calls `receive` on the right members. Moderation and muting are rules in the room.

**Q: What is the main risk of Mediator?**
The mediator can grow into a God object that knows everything and changes for every feature. Keep colleague behaviour in colleagues, scope mediators to a single context, and extract complex rules into helpers.

**Q: How does Mediator differ from Facade?**
A facade simplifies access to a subsystem for outside clients, and the subsystem classes are unaware of it. A mediator is used by the colleagues themselves, so communication goes both ways. Facade is about simplifying; Mediator is about decoupling peers.

**Q: How do you unit-test colleagues and the mediator?**
Colleagues depend on the mediator interface, so you test a colleague with a fake mediator that records calls. You test the concrete mediator with simple stub colleagues and assert who received what. Neither test needs the full group wired together.

**Q: Follow-up: the elevator dispatcher keeps growing with rules for VIP floors, energy saving and maintenance. What do you do?**
Keep the dispatcher as the coordinator but extract the selection rule into a `CarSelectionStrategy` it calls, and model maintenance as a separate policy object. The mediator then only wires events to decisions. If the building has several elevator banks, use one dispatcher per bank.

**Q: Follow-up: in a distributed system, chat members are on different servers. Is a message broker the mediator?**
The broker itself only moves messages by topic and has no chat rules, so on its own it is infrastructure. The chat service that consumes events, applies mutes and permissions, and publishes deliveries is the mediator. The pattern survives; the transport between colleagues and mediator becomes asynchronous.

**Q: Follow-up: two colleagues report events to the mediator at the same time from different threads. What must you consider?**
The mediator's shared state, such as the member map or mute sets, needs thread-safe structures or synchronized methods. Also beware calling back into colleagues while holding a lock, because a colleague that calls the mediator again can deadlock. Copy the recipient list under the lock and deliver outside it.

## Practice

Design the dispatch part of an elevator system. A building has floor call panels and two cars, A and B. When a call button is pressed, the closest car (ties broken by car id) should go to that floor, and the floor's display must show which car arrived. Floor 5 is under maintenance, so calls from it must be ignored. Panels and cars must never reference each other.

**Hint:** Make `ElevatorDispatcher` the mediator: panels call `hallCall(floor)`, cars call `arrived(car, floor)`, and only the dispatcher knows both lists.

<details>
<summary>Show solution</summary>

`FloorPanel` and `Car` each hold only a `Dispatcher` reference. The selection rule and the maintenance rule live in `ElevatorDispatcher`, so changing how cars are chosen never touches panels or cars.

```java
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

// Mediator: floors and cars never reference each other
interface Dispatcher {
    void register(Car car);
    void hallCall(int floor);
    void arrived(Car car, int floor);
}

class Car {
    final String id;
    int floor;
    private final Dispatcher dispatcher;
    Car(String id, int floor, Dispatcher dispatcher) {
        this.id = id; this.floor = floor; this.dispatcher = dispatcher;
        dispatcher.register(this);
    }
    void moveTo(int target) {
        System.out.println("  " + id + " moves " + floor + " -> " + target);
        floor = target;
        dispatcher.arrived(this, target);
    }
}

class FloorPanel {
    private final int floor;
    private final Dispatcher dispatcher;
    FloorPanel(int floor, Dispatcher dispatcher) { this.floor = floor; this.dispatcher = dispatcher; }
    void pressCall() {
        System.out.println("call button pressed on floor " + floor);
        dispatcher.hallCall(floor);
    }
    void showArrival(String carId) { System.out.println("  floor " + floor + " display: car " + carId + " here"); }
}

class ElevatorDispatcher implements Dispatcher {
    private final List<Car> cars = new ArrayList<>();
    private final List<FloorPanel> panels = new ArrayList<>();
    private final List<Integer> outOfService = new ArrayList<>();

    void addPanel(FloorPanel panel) { panels.add(panel); }
    void closeFloor(int floor) { outOfService.add(floor); }

    public void register(Car car) { cars.add(car); }

    public void hallCall(int floor) {
        if (outOfService.contains(floor)) {
            System.out.println("  floor " + floor + " closed for maintenance, call ignored");
            return;
        }
        cars.stream()
            .min(Comparator.comparingInt((Car c) -> Math.abs(c.floor - floor)).thenComparing(c -> c.id))
            .ifPresent(c -> c.moveTo(floor));
    }

    public void arrived(Car car, int floor) { panels.get(floor).showArrival(car.id); }
}

public class Main {
    public static void main(String[] args) {
        ElevatorDispatcher dispatcher = new ElevatorDispatcher();
        List<FloorPanel> floors = new ArrayList<>();
        for (int f = 0; f <= 9; f++) {
            FloorPanel panel = new FloorPanel(f, dispatcher);
            floors.add(panel);
            dispatcher.addPanel(panel);
        }

        new Car("A", 0, dispatcher);
        new Car("B", 8, dispatcher);
        dispatcher.closeFloor(5);

        floors.get(6).pressCall();   // B is nearer
        floors.get(1).pressCall();   // A is nearer
        floors.get(5).pressCall();   // maintenance rule lives in the mediator
        floors.get(3).pressCall();   // A (at 1) is 2 away, B (at 6) is 3 away
    }
}
```

```output
call button pressed on floor 6
  B moves 8 -> 6
  floor 6 display: car B here
call button pressed on floor 1
  A moves 0 -> 1
  floor 1 display: car A here
call button pressed on floor 5
  floor 5 closed for maintenance, call ignored
call button pressed on floor 3
  A moves 1 -> 3
  floor 3 display: car A here
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Centralize how a group of objects interact |
| Structure | Star (colleagues to mediator) instead of mesh |
| Participants | Mediator, concrete mediator, colleagues |
| Classic uses | Chat rooms, UI forms, `ButtonGroup`, elevator dispatch |
| Risk | Mediator becomes a God object |
| Vs Observer | Coordination vs broadcast |
| Vs Facade | Two-way with peers vs one-way simplification |

## Quiz

```quiz
[
  {"q": "In the Mediator pattern, what do colleagues hold references to?", "options": ["All other colleagues", "Only the mediator", "Nothing at all", "A global registry of every object"], "answer": 1, "why": "Colleagues communicate only through the mediator, removing peer-to-peer links."},
  {"q": "What best distinguishes a mediator from an observer subject?", "options": ["A mediator is always asynchronous", "A mediator cannot hold state", "A mediator only works with UI code", "A mediator knows its participants and owns rules for how they interact"], "answer": 3, "why": "Observer just broadcasts; a mediator coordinates known colleagues."},
  {"q": "What is the most common way a Mediator design goes wrong?", "options": ["The mediator becomes a God object holding everyone's logic", "Colleagues become too small", "It requires multiple inheritance", "It cannot be unit tested"], "answer": 0, "why": "When behaviour that belongs in colleagues moves into the mediator, it grows without bound."},
  {"q": "Which Swing class is a small, exact example of a mediator?", "options": ["JFrame", "SwingUtilities", "ButtonGroup", "JButton"], "answer": 2, "why": "ButtonGroup coordinates radio buttons so selecting one deselects the others, without the buttons knowing each other."},
  {"q": "In an elevator design, where should the rule 'ignore calls from floors under maintenance' live?", "options": ["In every FloorPanel", "In each Car", "In the ElevatorDispatcher mediator", "In the main method"], "answer": 2, "why": "Rules about how panels and cars interact belong to the mediator, so neither colleague changes when the rule does."}
]
```
