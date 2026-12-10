---
title: State
importance: High
minutes: 17
summary: Let an object change its behaviour when its internal state changes by delegating to one class per state instead of switching on a status field.
---

> **In one line:** State moves each state's behaviour into its own class, and the object delegates to its current state, so what an action does (and which state comes next) depends on the state the object is in.

> **Analogy:** A traffic police officer at a junction behaves completely differently depending on which hand signal is up: the same car arriving gets "stop", "go" or "turn only" depending on the current phase, and the officer changes phase on their own schedule. Where it breaks down: the officer holds every rule in one head, while in code each phase is a separate object that knows only its own rules and its successor.

A food-delivery order goes from placed to preparing to out for delivery to delivered, and can be cancelled. But cancelling a placed order is a full refund, cancelling while the food is cooking is a partial refund, and cancelling once the rider has left is not allowed. The first implementation stores a `status` string and repeats a `switch` on it in `advance()`, `cancel()`, `refund()`, and `assignRider()`. Adding a "ready for pickup" status means touching every one of those switches, and nothing stops some code from setting `status = "DELIVERED"` directly. State fixes both problems.

## The idea

### Intent

The Gang of Four (GoF) intent is: allow an object to alter its behaviour when its internal state changes, so that the object appears to change its class. "Appears to change its class" is the important phrase. From the caller's point of view, `order.cancel()` is one method, but it behaves as if the order were a different kind of object in each phase of its life.

An object whose behaviour depends heavily on a mode is really a **finite state machine (FSM)**: a fixed set of states, a set of events (method calls), and transitions that say "in state X, event E leads to state Y". The State pattern is an object-oriented way to implement an FSM: one class per state, one method per event.

### Problem signals

You should reach for State when you see several of these together:

- The same `switch (status)` or `if (status == ...)` ladder appears in several methods.
- Some actions are only legal in some states, and illegal ones must be refused consistently.
- You can draw the behaviour as a state diagram with more than three or four states.
- Bugs come from "impossible" status combinations, such as a refund issued twice or a delivered order being reassigned.
- New states are expected (a "ready for pickup" step, a "disputed" step), and each addition today means editing many methods.

> **Interview tip:** When a problem statement contains a lifecycle (order, booking, ticket, elevator, vending machine), draw the [State Diagram](#state-diagram) first. Each box becomes a class and each arrow becomes a method that returns the target state. Interviewers like seeing the diagram drive the code.

### Participants

| Participant | Role | In the order example |
|---|---|---|
| **Context** | The object clients use; holds the current state and delegates every event to it | `Order` |
| **State** (interface) | Declares one method per event the context accepts | `OrderState.advance()`, `cancel()` |
| **Concrete states** | Implement what each event means in that state and choose the next state | `Placed`, `Preparing`, `OutForDelivery`, `Delivered`, `Cancelled` |
| **Client** | Calls the context's public methods; never sees state classes | the checkout or rider app |

The key move is that **the states decide the transitions.** `Placed.cancel()` returns `Cancelled`; `OutForDelivery.cancel()` refuses and returns itself. The context never asks "what state am I in?"; it just forwards the event and stores whatever comes back.

> **Key insight:** State replaces a conditional over a *mode* with polymorphism over *mode objects*. The switch does not move somewhere else, as it does with [Strategy](#strategy); it disappears, because each state class already knows it is that state.

### Variants

The pattern has a few legitimate shapes, and an expert interviewer may ask you to compare them.

- **States return the next state.** Each event method returns an `OrderState`, and the context assigns it. The context's field stays private and each transition is trivially testable.
- **States call `context.setState(...)`.** Closer to the GoF sample, but the context must expose a setter (ideally package-private).
- **Shared, stateless states.** If states hold no per-object data, one instance of each can be shared by all contexts, or the states can be an `enum` whose constants override methods. This is memory-cheap and thread-safe.
- **Per-context states with data.** `OutForDelivery` might carry a `riderId`, or a `Locked` state might count failed attempts. Then each context gets its own state objects.
- **Table-driven FSM.** A `Map<State, Map<Event, State>>` holds transitions as data. Not the GoF pattern, but right when workflows are configured or states have little behaviour.

### Confusable patterns

- **State vs [Strategy](#strategy):** the class diagrams are nearly identical: a context delegating to an interface. In Strategy the *client* picks the algorithm, it rarely changes during the object's life, and strategies do not know each other. In State the object moves through states over time, and the states know and choose their successors.
- **State vs [Command](#command):** commands represent actions you might queue, log or undo; states represent the mode the object is in when actions arrive. A vending machine might receive `InsertCoin` commands, but whether a coin is accepted depends on its state.
- **State vs [Memento](#memento):** a memento is a saved snapshot of an object's data; a state object is the behaviour for a mode, not a copy of data.

## How it works in code

### Before: a status string and repeated switches

```java
class Order {
    String status = "PLACED";

    void advance() {
        switch (status) {
            case "PLACED":           status = "PREPARING"; break;
            case "PREPARING":        status = "OUT_FOR_DELIVERY"; break;
            case "OUT_FOR_DELIVERY": status = "DELIVERED"; break;
            default: System.out.println("Cannot advance from " + status);
        }
    }

    void cancel() {
        // the same switch again; every new status touches every method
        switch (status) {
            case "PLACED":    status = "CANCELLED"; System.out.println("Full refund"); break;
            case "PREPARING": status = "CANCELLED"; System.out.println("50% refund"); break;
            default: System.out.println("Cannot cancel when " + status);
        }
    }
}

public class Main {
    public static void main(String[] args) {
        Order o = new Order();
        o.advance();
        o.cancel();
        o.status = "DELIVERED"; // nothing stops an illegal jump
        System.out.println("status = " + o.status);
    }
}
```

```output
50% refund
status = DELIVERED
```

Each method has its own copy of the state logic, and the non-private `status` field lets any caller in the package jump to `DELIVERED` without the order ever being prepared.

### After: one class per state

```java
// Each state decides what the actions mean and which state comes next
interface OrderState {
    default OrderState advance(Order o) { o.log("cannot advance from " + name()); return this; }
    default OrderState cancel(Order o)  { o.log("cannot cancel when " + name()); return this; }
    String name();
}

class Placed implements OrderState {
    public OrderState advance(Order o) { o.log("restaurant accepted"); return new Preparing(); }
    public OrderState cancel(Order o)  { o.log("full refund"); return new Cancelled(); }
    public String name() { return "PLACED"; }
}

class Preparing implements OrderState {
    public OrderState advance(Order o) { o.log("rider picked up"); return new OutForDelivery(); }
    public OrderState cancel(Order o)  { o.log("50% refund, food already cooking"); return new Cancelled(); }
    public String name() { return "PREPARING"; }
}

class OutForDelivery implements OrderState {
    public OrderState advance(Order o) { o.log("handed to customer"); return new Delivered(); }
    public String name() { return "OUT_FOR_DELIVERY"; }   // cancel uses the default refusal
}

class Delivered implements OrderState {
    public String name() { return "DELIVERED"; }
}

class Cancelled implements OrderState {
    public String name() { return "CANCELLED"; }
}

// Context: delegates to its current state; no switch statements
class Order {
    private final String id;
    private OrderState state = new Placed();
    Order(String id) { this.id = id; }

    void advance() { state = state.advance(this); }
    void cancel()  { state = state.cancel(this); }
    String status() { return state.name(); }
    void log(String msg) { System.out.println(id + " [" + state.name() + "] " + msg); }
}

public class Main {
    public static void main(String[] args) {
        Order a = new Order("A1");
        a.advance();
        a.advance();
        a.cancel();          // refused: already on the way
        a.advance();
        a.advance();         // refused: already delivered
        System.out.println("A1 final: " + a.status());

        Order b = new Order("B2");
        b.advance();
        b.cancel();
        System.out.println("B2 final: " + b.status());
    }
}
```

```output
A1 [PLACED] restaurant accepted
A1 [PREPARING] rider picked up
A1 [OUT_FOR_DELIVERY] cannot cancel when OUT_FOR_DELIVERY
A1 [OUT_FOR_DELIVERY] handed to customer
A1 [DELIVERED] cannot advance from DELIVERED
A1 final: DELIVERED
B2 [PLACED] restaurant accepted
B2 [PREPARING] 50% refund, food already cooking
B2 final: CANCELLED
```

`OrderState` uses default methods for "not allowed here", so each concrete state overrides only the events that are legal for it. `OutForDelivery` does not mention `cancel()` at all and gets the refusal for free. The status can only change through transitions the states themselves return; there is no setter. Adding "ready for pickup" means one new class and changing the one arrow out of `Preparing`.

> **Watch out:** Default "refuse" methods are convenient but can hide a forgotten override. When you add a new event to the interface, every existing state silently refuses it. Review each state deliberately, and write a test per (state, event) pair for the transitions that matter.

### Enum-based state machine

For small machines whose states carry no data, enum constants with overridden methods are a compact and valid way to apply the pattern. Each constant is a singleton concrete state.

```java
enum Light {
    RED    { Light next() { return GREEN; } },
    GREEN  { Light next() { return YELLOW; } },
    YELLOW { Light next() { return RED; } };
    abstract Light next();
}
```

The enum form also makes persistence easy: `Light.valueOf("GREEN")` rebuilds the state from a stored name.

## Diagram

```mermaid
stateDiagram-v2
    [*] --> Placed
    Placed --> Preparing : advance
    Placed --> Cancelled : cancel with full refund
    Preparing --> OutForDelivery : advance
    Preparing --> Cancelled : cancel with half refund
    OutForDelivery --> Delivered : advance
    Delivered --> [*]
    Cancelled --> [*]
```

Every arrow is a method in a concrete state class of the "after" program that returns the target state; events without an arrow use the default refusal in `OrderState`.

## When to use it and when not to

| Use State when | Avoid it when |
|---|---|
| Behaviour differs per state across several methods | There are two states and one method; an `if` is clearer |
| Illegal transitions must be impossible or refused consistently | Status is just a label for reporting with no behaviour attached |
| The state machine will grow (new states, new events) | Transitions are configured by business users at runtime; a table-driven engine fits better |
| You want each state's rules testable alone | Every state needs to share lots of mutable data; the classes will just pass the context around |

Concrete trade-off: the order example went from one class with two switches to six small types. That pays off at five states and three or more events, not for an `isActive` flag. The lifecycle is also spread across files, so keep the state diagram next to the code.

## Real-world usage

- **Hibernate / Jakarta Persistence entity lifecycle:** an entity is transient (new), managed (persistent), detached, or removed, and what `persist`, `merge` or `remove` do depends on that state. This is a textbook lifecycle state machine, documented in the Hibernate user guide. By contrast, `Thread.State` is only an enum of labels, not the pattern.
- **`java.nio.charset.CharsetDecoder`** follows a documented lifecycle (reset, then one or more `decode` calls, then a final `decode` with end of input, then `flush`), and calling a method out of order throws `IllegalStateException`. The current step is internal state that decides which calls are legal.
- **`java.util.concurrent.FutureTask`** keeps an internal `state` field with values such as `NEW`, `COMPLETING`, `NORMAL`, `CANCELLED` and `INTERRUPTED`, and `cancel()` or `get()` behave differently in each. It is an FSM implemented with int constants and CAS, not with state classes, which is a useful contrast to mention.
- **TCP connections** move through `LISTEN`, `SYN_SENT`, `ESTABLISHED` and other states; the GoF book's original State example was a `TCPConnection`.

## In an LLD interview

State is one of the most frequently applied patterns in machine-coding rounds because so many classic problems contain a lifecycle.

- **Vending machine:** `VendingMachine` is the context; `IdleState`, `HasCoinState`, `DispensingState` and `SoldOutState` implement `insertCoin()`, `selectProduct()` and `refund()`. The idle state refuses a selection without a coin.
- **Elevator:** an `Elevator` delegates to `MovingUp`, `MovingDown`, `Idle` and `DoorsOpen`. The rule "doors cannot open while moving" lives in the moving states' `openDoors()`.
- **BookMyShow / hotel booking:** a `Booking` goes `Pending -> Confirmed -> Cancelled` or `Pending -> Expired`. Seat locks expire only from `Pending`; cancellation refunds differ by state.

**What to say:** "This object has a clear lifecycle and the same operations behave differently in each phase, so I'll model it with the State pattern. I'll draw the state diagram first, then make one class per state that implements every event, returning the next state. The context just holds the current state and delegates, so there are no status switches and no public setter that can skip a transition. If the states carry no data I'll make them an enum; if transitions were configurable by operations staff I'd switch to a transition table instead."

**Red flags interviewers notice:**

- A `status` enum plus `switch` in every method of the vending machine or elevator, after the candidate claimed to "use State".
- A public `setState()` called from the client, which makes the pattern decorative.
- No answer for illegal events: does `dispense()` in the idle state throw, log, or silently do nothing?
- Shared singleton states that store per-machine data such as the inserted amount.

## Common mistakes

- **Keeping the old `switch` alongside the new classes**, so some behaviour lives in states and some in the context. Fix: move every state-dependent branch into the state classes and delete the switch.
- **Exposing a public `setState()`**, which lets callers skip the transition rules. Fix: have states return the next state, or make the setter package-private.
- **Silent no-ops for illegal events.** Ignoring `cancel()` on a delivered order hides bugs. Fix: refuse explicitly by throwing `IllegalStateException` or returning a clear result.
- **States holding per-order data while being shared singletons**, leaking data between orders. Fix: keep shared states stateless and put data in the context or in per-context state instances.
- **Using State for a two-value flag.** `isActive` does not need a class hierarchy. Fix: use a boolean until real behaviour diverges.
- **Forgetting persistence.** Fix: store a stable state name and rebuild the state object on load; never serialize state classes.
- **Ignoring concurrency.** Two threads can both transition from the same state. Fix: synchronize the context's event methods, use `AtomicReference.compareAndSet`, or use optimistic locking in the database.

## Interview questions

**Q: How do you tell State and Strategy apart if the class diagrams are the same?**
Look at who changes the delegate and why. In Strategy the client chooses an algorithm, usually once, and the strategies are unaware of each other. In State the object transitions between states as events happen, and the state objects themselves decide what comes next.

**Q: Who should own the transition logic?**
Usually the concrete states, because each state knows which events are legal and where they lead. A clean form is each event method returning the next state, which the context stores. If transitions are many and data-driven, a transition table in one place is easier to audit.

**Q: How would you implement a vending machine with State?**
States like `Idle`, `HasCoin`, `Dispensing`, and `SoldOut`, each implementing `insertCoin`, `selectItem`, and `refund`. Each method either does the work and returns the next state, or refuses. The machine object only holds the current state, the inserted amount and inventory, and delegates every call.

**Q: Can you use an enum for State in Java?**
Yes. Enum constants can override abstract methods, so each constant is a concrete state, and they are singletons by design. It works well when states carry no per-instance data, and `valueOf` gives you persistence for free.

**Q: How do you persist an object that uses the State pattern?**
Store a stable identifier such as `"PREPARING"` in the database and map it back to a state object when loading. Do not serialize the state classes themselves, because renaming a class would break stored data.

**Q: Follow-up: two threads call `cancel()` and `advance()` on the same order at the same moment. What can go wrong and how do you fix it?**
Both can read the same current state, so the order could be both refunded and dispatched. Make the context's event methods `synchronized`, or hold the state in an `AtomicReference` and retry with `compareAndSet`. In a service backed by a database, use optimistic locking (a version column) so the second update fails and is retried.

**Q: Follow-up: the business now wants operations staff to add new states without a deploy. Does the State pattern still fit?**
Not well, because State encodes transitions in compiled classes. Move to a table-driven FSM where states, events and allowed transitions are data loaded from configuration, and keep code only for the actions attached to transitions. A state-machine library or a workflow engine is a common choice at that scale; in plain Java an `EnumMap<State, EnumMap<Event, State>>` transition table is the first step.

**Q: Follow-up: several states share the same rule, for example "cancel requires manager approval". Where does it go?**
Put it in an abstract base class such as `ActiveState` that those states extend, which models a hierarchical state. Alternatively give the interface a default method and override it only where the rule differs. Do not copy the rule into each state.

## Practice

Model a parking-lot ticket machine at the exit gate. It has three states: `Idle` (no ticket), `AwaitingPayment` (a ticket was scanned and a fee is due), and `Paid` (gate may open). Events are `scanTicket(fee)`, `pay(amount)` and `openGate()`. Partial payments must accumulate; paying in `Idle` must be refused; opening the gate is only allowed in `Paid`, after which the machine returns to `Idle`. Print what happens for one full flow and two illegal actions.

**Hint:** Keep the amount still due inside the `AwaitingPayment` state object, so each scanned ticket gets a fresh state with its own data.

<details>
<summary>Show solution</summary>

`AwaitingPayment` is a per-ticket state that carries the remaining fee, so it is created fresh on each scan; `Idle` and `Paid` are stateless and could be shared. Each event method returns the next state, and the default methods refuse anything not legal in the current state.

```java
interface GateState {
    default GateState scanTicket(int fee) { System.out.println("  refused: cannot scan in " + name()); return this; }
    default GateState pay(int amount)     { System.out.println("  refused: cannot pay in " + name()); return this; }
    default GateState openGate()          { System.out.println("  refused: gate stays shut in " + name()); return this; }
    String name();
}

class Idle implements GateState {
    public GateState scanTicket(int fee) {
        System.out.println("  ticket scanned, fee " + fee);
        return new AwaitingPayment(fee);
    }
    public String name() { return "IDLE"; }
}

class AwaitingPayment implements GateState {
    private final int due;
    AwaitingPayment(int due) { this.due = due; }
    public GateState pay(int amount) {
        int left = due - amount;
        if (left > 0) {
            System.out.println("  paid " + amount + ", still due " + left);
            return new AwaitingPayment(left);
        }
        System.out.println("  paid " + amount + ", change " + (-left));
        return new Paid();
    }
    public String name() { return "AWAITING_PAYMENT(" + due + ")"; }
}

class Paid implements GateState {
    public GateState openGate() { System.out.println("  gate opened"); return new Idle(); }
    public String name() { return "PAID"; }
}

class ExitMachine {
    private GateState state = new Idle();
    void scanTicket(int fee) { act("scan " + fee); state = state.scanTicket(fee); }
    void pay(int amount)     { act("pay " + amount); state = state.pay(amount); }
    void openGate()          { act("open"); state = state.openGate(); }
    private void act(String what) { System.out.println("[" + state.name() + "] " + what); }
}

public class Main {
    public static void main(String[] args) {
        ExitMachine machine = new ExitMachine();
        machine.pay(50);          // illegal: no ticket yet
        machine.scanTicket(120);
        machine.openGate();       // illegal: not paid
        machine.pay(100);
        machine.pay(50);
        machine.openGate();
    }
}
```

```output
[IDLE] pay 50
  refused: cannot pay in IDLE
[IDLE] scan 120
  ticket scanned, fee 120
[AWAITING_PAYMENT(120)] open
  refused: gate stays shut in AWAITING_PAYMENT(120)
[AWAITING_PAYMENT(120)] pay 100
  paid 100, still due 20
[AWAITING_PAYMENT(20)] pay 50
  paid 50, change 30
[PAID] open
  gate opened
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Behaviour changes with internal state; object "appears to change its class" |
| Participants | Context, state interface, concrete states |
| Transitions | Chosen by states, not by the client |
| Signal | Same `switch (status)` in many methods |
| Java shortcut | Enum constants with overridden methods |
| Persistence | Save a state name, rebuild the object |
| Concurrency | Synchronize events or CAS the state reference |
| Vs Strategy | States pick successors; client picks strategies |

## Quiz

```quiz
[
  {"q": "In the State pattern, what usually decides the next state?", "options": ["The client calling the context", "A random selection", "The garbage collector", "The current state object handling the event"], "answer": 3, "why": "Concrete states know which transitions are legal and return or set the successor."},
  {"q": "Which code smell points to the State pattern?", "options": ["The same switch on a status field repeated in many methods", "A class with many constructors", "Two unrelated classes sharing a name", "A method that returns null"], "answer": 0, "why": "Repeated status switches mean state-specific behaviour is scattered and should be grouped per state."},
  {"q": "Why avoid a public setState() on the context?", "options": ["It is slower than a field", "Java forbids setters on contexts", "It lets callers bypass the transition rules", "It breaks the Iterator pattern"], "answer": 2, "why": "The pattern's value is that only legal transitions can change the state."},
  {"q": "A vending machine's HasCoin state stores the inserted amount, and one HasCoin instance is shared by every machine. What happens?", "options": ["Nothing, states are always safe to share", "Amounts from different machines overwrite each other", "The JVM creates a copy per machine automatically", "The compiler rejects the shared instance"], "answer": 1, "why": "Shared state objects must be stateless; per-context data belongs in the context or in per-context state instances."},
  {"q": "Which JDK type is only a status label and not an example of the State pattern?", "options": ["Thread.State", "An enum whose constants override an abstract next() method", "A context delegating to state objects", "A state interface with default refusal methods"], "answer": 0, "why": "Thread.State lists thread statuses but carries no behaviour per state."}
]
```
