---
title: Pattern Selection Guidelines
importance: High
minutes: 17
summary: A repeatable method for picking the right design pattern from the problem's symptoms, with a lookup table and a worked music-player example.
---

> **In one line:** Choose a pattern by first naming the force that hurts, such as a growing conditional, tangled creation or tight coupling, and then picking the pattern whose intent removes exactly that force.

> **Analogy:** A good doctor does not open the medicine cabinet and ask "where can I use this antibiotic?"; they examine the symptoms, form a diagnosis, consider rest and water first, and only then prescribe. Pattern selection is the same order of operations: symptom, diagnosis, simplest remedy, then the pattern. The analogy breaks only in that a wrong pattern rarely kills anyone; it just makes every future change slower.

A music player app tracks whether it is stopped, playing or paused using three booleans. Every button handler starts with a nest of `if (playing) ... else if (paused) ...`, and the team keeps finding combinations that should be impossible, like `playing && paused`. Someone suggests Strategy, someone else Command, a third person Observer. All three are real patterns, and all three could be bolted on. Only one of them addresses the actual pain, and picking well is a skill you can learn with a short checklist.

## The idea

### Start from the symptom, not the catalogue

Pattern selection goes wrong when it starts from the catalogue: "I know Observer, where can I use it?" It goes right when it starts from the symptom. The workflow is:

1. **Describe the pain in plain words.** "Behaviour changes with the player's mode" or "We construct the same object in five ways".
2. **Identify what varies and what stays fixed.** Patterns isolate the varying part.
3. **Match the pain to a pattern's intent**, using the table below.
4. **Check the simpler options first:** a plain method, an `enum`, a lambda.
5. **State the consequences** before committing: how many new types, what gets harder.
6. **Confirm with a change scenario.** "If we add a Shuffle mode, which files change?" The answer should be "one new class" or close to it. If not, go back to step 3.

> **Key insight:** "What varies?" is the single most useful question in pattern selection. Strategy isolates a varying algorithm, State varying behaviour per mode, Factory a varying concrete type, Decorator varying extra behaviour, Observer a varying set of listeners. Name the varying thing and the shortlist usually shrinks to one.

### Symptom to pattern lookup

| Symptom you can name | What varies | Candidate pattern |
|---|---|---|
| A switch or if-chain picks an algorithm and keeps growing | The algorithm | [Strategy](#strategy) |
| Behaviour depends on the object's current mode, and modes change each other | Behaviour per state, plus transitions | [State](#state) |
| Many objects must react when one changes, and the source should not know them | The set of listeners | [Observer](#observer) |
| Callers should not know which concrete class gets created | The concrete type | Factory Method or Abstract Factory |
| Constructors with many optional parameters | The combination of fields | Builder |
| An existing class has the wrong interface for your code | The interface shape | Adapter |
| Add responsibilities like logging or caching without subclass explosion | Extra behaviour around a core | Decorator |
| A complex subsystem needs one simple entry point | Nothing; you want to hide detail | Facade |
| Requests need undo, queueing or logging | The action itself | Command |
| A request passes through several optional handlers | Which handler deals with it | Chain of Responsibility |
| An algorithm has a fixed skeleton with a few varying steps | Individual steps | Template Method |
| Treat single items and groups the same way | Leaf versus container | Composite |

### Telling look-alikes apart

Several patterns share almost the same class diagram, so choose by intent:

| Pair | Ask this | Then |
|---|---|---|
| Strategy vs State | Who chooses the behaviour object? | The client chooses: Strategy. The object switches itself as events happen: State |
| Decorator vs Proxy | Is the goal to add behaviour or to control access? | Add: Decorator. Control, lazy load, remote: Proxy |
| Adapter vs Facade | Are you converting one interface, or simplifying many? | Convert: Adapter. Simplify: Facade |
| Factory Method vs Builder | Is the hard part *which* type, or *how* to assemble one? | Which: Factory. How: Builder |
| Observer vs Mediator | Is it one-to-many broadcast, or many-to-many coordination? | Broadcast: Observer. Coordination hub: Mediator |

> **Interview tip:** When two patterns both seem to fit, say so and choose aloud: "This could look like Strategy, but the player changes its own mode after each button, so it is State." Showing that you considered and rejected the look-alike is a stronger signal than picking correctly in silence.

### Signals from requirements

Interview prompts often hint at the pattern. "Support multiple pricing schemes" points to Strategy. "A ticket moves through open, assigned, resolved" points to State. "Notify users when..." points to Observer. "Integrate a third-party SDK" points to Adapter. Treat these as hints to confirm, not rules to obey. This step is covered in more depth in [Choosing Design Patterns](#choosing-design-patterns).

### Combining patterns

Real designs use several patterns, each answering a different force. A music player might use State for modes, Observer to refresh the UI on state changes, and Strategy for shuffle order. The rule is one named force per pattern; if two patterns claim the same force, one of them is decoration.

## How it works in code

Back to the music player. The pain, in plain words: *what a button does depends on the current mode, and buttons change the mode*. That is State, not Strategy (nobody outside picks the behaviour) and not Observer (nobody needs broadcasting).

The flag-based version:

```java
// Before: player behaviour spread across boolean flags.
class MusicPlayer {
    private boolean playing, paused, stopped = true;

    void press(String button) {
        if (button.equals("PLAY")) {
            if (playing) System.out.println("already playing");
            else { playing = true; paused = false; stopped = false; System.out.println("playing"); }
        } else if (button.equals("PAUSE")) {
            if (playing) { playing = false; paused = true; System.out.println("paused"); }
            else System.out.println("nothing to pause");
        } else if (button.equals("STOP")) {
            playing = false; paused = false; stopped = true; System.out.println("stopped");
        }
    }
    String status() { return "playing=" + playing + " paused=" + paused + " stopped=" + stopped; }
}

public class Main {
    public static void main(String[] args) {
        MusicPlayer p = new MusicPlayer();
        for (String b : new String[]{"PAUSE", "PLAY", "PLAY", "PAUSE", "STOP"}) p.press(b);
        System.out.println(p.status());
    }
}
```

```output
nothing to pause
playing
already playing
paused
stopped
playing=false paused=false stopped=true
```

It works for this sequence, but notice two problems. Three booleans allow eight combinations when only three are valid, and nothing prevents an impossible one. And the player cannot tell "resume" from "play from start" without adding yet another flag.

With State, each mode is an object that decides what each button does and which state comes next.

```java
// After: the pain was "behaviour depends on the current mode", so pick State.
interface PlayerState {
    PlayerState play(Player p);
    PlayerState pause(Player p);
    PlayerState stop(Player p);
    String name();
}

class Stopped implements PlayerState {
    public PlayerState play(Player p)  { p.log("playing from start"); return new Playing(); }
    public PlayerState pause(Player p) { p.log("nothing to pause"); return this; }
    public PlayerState stop(Player p)  { p.log("already stopped"); return this; }
    public String name() { return "STOPPED"; }
}

class Playing implements PlayerState {
    public PlayerState play(Player p)  { p.log("already playing"); return this; }
    public PlayerState pause(Player p) { p.log("paused"); return new Paused(); }
    public PlayerState stop(Player p)  { p.log("stopped"); return new Stopped(); }
    public String name() { return "PLAYING"; }
}

class Paused implements PlayerState {
    public PlayerState play(Player p)  { p.log("resumed"); return new Playing(); }
    public PlayerState pause(Player p) { p.log("already paused"); return this; }
    public PlayerState stop(Player p)  { p.log("stopped"); return new Stopped(); }
    public String name() { return "PAUSED"; }
}

class Player {
    private PlayerState state = new Stopped();
    void play()  { state = state.play(this); }
    void pause() { state = state.pause(this); }
    void stop()  { state = state.stop(this); }
    void log(String msg) { System.out.println("[" + state.name() + "] " + msg); }
    String status() { return state.name(); }
}

public class Main {
    public static void main(String[] args) {
        Player p = new Player();
        p.pause(); p.play(); p.play(); p.pause(); p.play(); p.stop();
        System.out.println("final: " + p.status());
    }
}
```

```output
[STOPPED] nothing to pause
[STOPPED] playing from start
[PLAYING] already playing
[PLAYING] paused
[PAUSED] resumed
[PLAYING] stopped
final: STOPPED
```

Now impossible combinations cannot exist, because there is exactly one current state object. Resume is handled naturally by `Paused.play`. Run the change scenario: adding a `Buffering` mode means one new class plus edits only to the states that transition into it, and `Player` itself is untouched.

> **Watch out:** State has a known cost: transitions are spread across the state classes, so no single file shows the whole state machine. For anything beyond a handful of states, keep a state diagram next to the code, or the next developer will struggle to see which button leads where.

### Checking the simpler option

Before writing State classes, ask whether a Java `enum` with a transition method is enough. For three states with trivial actions, an `enum` with a plain `switch` is often perfectly fine and shorter:

```java
enum Mode {
    STOPPED, PLAYING, PAUSED;

    Mode onPause() {
        switch (this) {
            case PLAYING: return PAUSED;
            case STOPPED:
            case PAUSED:  return this;
            default: throw new AssertionError(this);
        }
    }
}
```

The class-per-state version earns its keep when each state has real behaviour, such as starting audio streams or timers, or when states will be added by other developers.

## Diagram

```mermaid
classDiagram
    class Player {
        -state PlayerState
        ~play()
        ~pause()
        ~stop()
        ~log(msg)
        ~status() String
    }
    class PlayerState {
        <<interface>>
        +play(p) PlayerState
        +pause(p) PlayerState
        +stop(p) PlayerState
        +name() String
    }
    class Stopped
    class Playing
    class Paused
    Player --> PlayerState : current
    PlayerState <|.. Stopped
    PlayerState <|.. Playing
    PlayerState <|.. Paused
    Stopped ..> Playing : play
    Playing ..> Paused : pause
    Playing ..> Stopped : stop
    Paused ..> Playing : play
    Paused ..> Stopped : stop
```

`Player` delegates every button to its current `PlayerState`, and each state returns the next one, so the transitions (dashed arrows) live inside the state classes.

## When to use it and when not to

| Use this selection process when | Skip the formal process when |
|---|---|
| Several patterns seem to fit and the team disagrees | The fit is obvious and standard, like an `Iterator` over a custom collection |
| You are in an interview and need to justify a choice aloud | The code is a throwaway prototype |
| The area is a known hotspot for change | The area is tiny and stable |
| You suspect you are reaching for a favourite pattern by habit | You are following an established convention in an existing framework |

The trade-off: the process takes a few minutes of thinking, which is cheap compared with unwinding a wrong abstraction. Picking Strategy for the music player would have looked tidy for a day, then scattered transition logic into every caller; the State choice cost three small classes and removed a whole class of impossible-state bugs.

## Real-world usage

- **Strategy in the JDK:** `ThreadPoolExecutor` takes a `RejectedExecutionHandler`, with built-in policies such as `AbortPolicy` and `CallerRunsPolicy`, so the overload behaviour is pluggable.
- **Behaviour by mode in the JDK:** `java.lang.Thread` reacts to `start()` according to its `Thread.State`: a `NEW` thread starts running, while a thread in any other state throws `IllegalThreadStateException`. `Iterator.remove()` likewise is legal only after `next()`. These are the "behaviour by mode" forces that the State pattern makes explicit when the modes multiply.
- **Adapter:** `java.io.InputStreamReader` adapts a byte-oriented `InputStream` to the character-oriented `Reader` interface.
- **Composite:** `java.awt.Container` is itself a `Component` that holds other components, so a panel and a button can be treated uniformly.
- **Chain of Responsibility:** `ClassLoader` delegation passes a `loadClass` request to the parent loader first, and each loader in the chain either returns the class or lets the next one try.

## In an LLD interview

- **Vending machine:** "behaviour depends on whether money is inserted and the item is selected" is the State force; a growing `if (hasCoin && !dispensing)` is the symptom to name.
- **Elevator system:** the elevator's own modes (idle, moving, doors open) are State, while "which elevator answers a call" is a swappable algorithm, so Strategy; two forces, two patterns.
- **Food delivery:** fee rules are Strategy, order status updates to customer, restaurant and rider apps are Observer, and a third-party maps SDK behind your own interface is Adapter.

**What to say:** "The pain here is that what a button does depends on the player's current mode, and buttons change the mode. That rules out Strategy, because nobody outside picks the behaviour, and Observer, because nothing is broadcast. So I will use State, with one class per mode returning the next mode. If there were only three trivial transitions I would use an enum instead; here each mode has real behaviour, so classes pay off."

**Red flags interviewers notice:**

- Naming a pattern before describing the problem.
- Choosing between Strategy and State by diagram shape rather than by who drives the change.
- Five patterns in a 45-minute design, several solving no stated problem.
- No simpler alternative considered before a class-per-variant design.

## Common mistakes

- **Choosing by structure.** "It has an interface and implementations, so it is Strategy." Fix: choose by intent and by what varies.
- **Pattern first, problem second.** That is the Golden Hammer described in [Anti-Patterns](#anti-patterns). Fix: start from a symptom you can say in plain words.
- **Skipping the simpler-option check.** A three-value `enum` becomes six classes. Fix: try a method, enum or lambda first.
- **Not naming the consequences.** Fix: state the new types and what gets harder before committing.
- **Strategy where the object changes its own mode.** Transitions end up scattered in the client. Fix: use State when the object drives its transitions.
- **Stacking patterns to look thorough.** Fix: one well-justified pattern beats three decorative ones.

## Interview questions

**Q: How do you decide which design pattern to use?**
I describe the pain in plain words, identify what varies, and match that to a pattern's intent. Then I check whether a simpler construct like an enum or lambda is enough, state the costs, and confirm with a change scenario that a likely new requirement touches only one place.

**Q: Strategy and State look the same in UML. How do you choose?**
I ask who picks the behaviour. If the client selects an algorithm and it does not change by itself, it is Strategy. If the object moves between modes in response to events and each mode decides the next one, it is State.

**Q: The requirement says "notify the user when the order is delivered". Which pattern?**
Observer is the natural fit if several independent parties might react, because the order should not know them. If there is only ever one fixed reaction, a direct call to a notification service is simpler, so I would ask how many consumers are expected.

**Q: When would you pick Decorator over inheritance?**
When I need to add combinable responsibilities, such as caching, logging or retries, and subclassing would multiply into one subclass per combination. Decorators can be stacked at runtime in any order, which is how `java.io` streams work.

**Q: How do you avoid over-using patterns while still showing knowledge in an interview?**
I apply a pattern only where I can name the force, and for other areas I mention that a pattern would fit if a stated requirement grew. That shows I know the option without adding speculative complexity.

**Q: Can a design use several patterns together?**
Yes, and most real designs do. A music player might use State for modes, Observer for UI updates and Strategy for shuffle order. The rule is that each pattern addresses its own distinct problem.

**Q: What is a "change scenario" and why use it to validate a pattern choice?**
It is a concrete, likely future requirement, such as "add a Buffering mode", used as a test of the design. If the scenario touches one new class and few edits, the pattern isolates the right thing; if it touches many files, the pattern is aimed at the wrong variation.

**Q: Follow-up: Decorator and Proxy have the same structure. Your wrapper caches results. Which is it?**
It depends on intent and framing. If caching is an added responsibility stacked with others, it reads as Decorator; if the wrapper controls access to an expensive real object and the client should not notice it, it is a caching Proxy. Say which intent you mean, since the code may be identical.

**Q: Follow-up: your State design has twelve states and transitions are hard to follow. What now?**
Make the transitions explicit as data: a transition table (current state plus event gives next state) in one place, or a state machine library, with the per-state classes keeping only behaviour. Pair it with a state diagram. The force is still "behaviour by mode", but the transition logic needs its own home at that size.

## Practice

A food delivery app has three new requirements. Delivery fees differ by distance band and by membership (members pay a flat 15). When an order's status changes, the customer app, the restaurant dashboard and the rider app must all be told, and more consumers are planned. Location data must come from a legacy maps SDK whose method `getDistanceMeters(double lat1, double lon1, double lat2, double lon2)` does not match your `DistanceService.km(from, to)` interface. Name the force and pick a pattern for each, then implement all three in one runnable program.

**Hint:** Fee rules vary by customer type (Strategy), status changes need one-to-many notification (Observer), and the SDK has the wrong interface (Adapter).

<details>
<summary>Show solution</summary>

Each requirement has its own force: a varying algorithm (Strategy for `FeePolicy`), a varying set of listeners (Observer for `StatusListener`), and an incompatible interface (Adapter for the maps SDK). The order flow depends only on the three interfaces, so each can change independently.

```java
import java.util.*;

final class Point {
    private final double lat, lon;
    Point(double lat, double lon) { this.lat = lat; this.lon = lon; }
    double lat() { return lat; }
    double lon() { return lon; }
}

// Adapter: our interface, and the legacy SDK we cannot change.
interface DistanceService { double km(Point from, Point to); }
class LegacyMapsSdk {
    double getDistanceMeters(double lat1, double lon1, double lat2, double lon2) {
        return (Math.abs(lat1 - lat2) + Math.abs(lon1 - lon2)) * 111_000;   // rough grid distance
    }
}
class LegacyMapsAdapter implements DistanceService {
    private final LegacyMapsSdk sdk;
    LegacyMapsAdapter(LegacyMapsSdk sdk) { this.sdk = sdk; }
    public double km(Point a, Point b) { return sdk.getDistanceMeters(a.lat(), a.lon(), b.lat(), b.lon()) / 1000; }
}

// Strategy: fee rules vary by customer type.
interface FeePolicy { int fee(double km); }
class BandFee implements FeePolicy {
    public int fee(double km) { return km <= 3 ? 20 : km <= 7 ? 40 : 60; }
}
class MemberFee implements FeePolicy {
    public int fee(double km) { return 15; }
}

// Observer: many consumers react to status changes.
interface StatusListener { void onStatus(String orderId, String status); }

class Order {
    private final String id; private final List<StatusListener> listeners = new ArrayList<>();
    Order(String id) { this.id = id; }
    void subscribe(StatusListener l) { listeners.add(l); }
    void setStatus(String status) { listeners.forEach(l -> l.onStatus(id, status)); }
}

public class Main {
    public static void main(String[] args) {
        DistanceService maps = new LegacyMapsAdapter(new LegacyMapsSdk());
        Point restaurant = new Point(12.970, 77.590), home = new Point(12.990, 77.610);
        double km = maps.km(restaurant, home);
        System.out.printf("Distance: %.2f km%n", km);
        System.out.println("Regular fee: " + new BandFee().fee(km) + ", member fee: " + new MemberFee().fee(km));

        Order order = new Order("FD-42");
        order.subscribe((id, s) -> System.out.println("Customer app: " + id + " is " + s));
        order.subscribe((id, s) -> System.out.println("Restaurant dashboard: " + id + " -> " + s));
        order.subscribe((id, s) -> { if (s.equals("READY")) System.out.println("Rider app: pick up " + id); });
        order.setStatus("PREPARING");
        order.setStatus("READY");
    }
}
```

```output
Distance: 4.44 km
Regular fee: 40, member fee: 15
Customer app: FD-42 is PREPARING
Restaurant dashboard: FD-42 -> PREPARING
Customer app: FD-42 is READY
Restaurant dashboard: FD-42 -> READY
Rider app: pick up FD-42
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Start point | The symptom, never the catalogue |
| Core question | What varies, and what stays fixed? |
| Growing switch on algorithm | Strategy |
| Behaviour by mode, self-transitions | State |
| One-to-many reaction | Observer |
| Wrong interface | Adapter |
| Simpler first | Method, enum, lambda before a full pattern |
| Confirm | A change scenario should touch one place |

## Quiz

```quiz
[
  {"q": "A support ticket's allowed actions depend on whether it is open, assigned or resolved, and actions move it between those statuses. Which pattern fits best?", "options": ["Strategy", "Observer", "State", "Adapter"], "answer": 2, "why": "Behaviour depends on the current mode and the modes drive their own transitions."},
  {"q": "You must use a third-party SMS SDK whose method names do not match your Notifier interface. Which pattern?", "options": ["Adapter", "Facade", "Builder", "Composite"], "answer": 0, "why": "Adapter converts one existing interface into the one your code expects."},
  {"q": "What should you do right after matching a symptom to a candidate pattern?", "options": ["Implement it immediately", "Check whether a simpler construct like an enum or lambda is enough", "Add a Singleton", "Draw a full UML diagram of the whole system"], "answer": 1, "why": "A simpler language feature may solve the problem with less indirection."},
  {"q": "An elevator has modes (idle, moving, doors open) and a separate rule for which elevator answers a call. Which combination fits?", "options": ["Observer for both", "Singleton for modes, Builder for dispatch", "Adapter for modes, Facade for dispatch", "State for the modes and Strategy for dispatch"], "answer": 3, "why": "Two different forces, behaviour by mode and a swappable selection algorithm, call for two different patterns."},
  {"q": "Which question best separates Strategy from State?", "options": ["Who chooses or changes the behaviour object: the client or the object itself?", "Does the design use an interface?", "How many classes are there?", "Is the code written in Java?"], "answer": 0, "why": "In Strategy the client picks the algorithm; in State the object switches its own behaviour as events occur."}
]
```
