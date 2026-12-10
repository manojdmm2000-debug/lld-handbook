---
title: State Diagram
importance: High
minutes: 17
summary: How UML state machine diagrams model a lifecycle with states, events, guards and final states, and how to turn one into a safe transition table in Java.
---

> **In one line:** A state diagram (UML state machine diagram) shows the states one object can be in, the events that move it between them, and, by omission, which moves are not allowed.

> **Analogy:** A board game's rule card for a single piece: from "in jail" you may only roll doubles or pay to get out, and from "finished" you can do nothing at all. The card does not describe how a whole turn is played, only what this one piece may do from each position. Where it breaks down: a real piece does not care who asks, while a software object often has guards that depend on who sends the event and with what data.

A card payment at an online store is not a single "paid / not paid" flag. It is created, then authorized by the bank, then captured when the order ships, and perhaps refunded weeks later. It can also be declined at authorization or voided before capture. A bug that lets a payment be captured twice when a client retries, or captured before the bank ever authorized it, costs real money and trust. The set of legal moves is small and strict, and a state diagram is the one picture that shows all of them at once.

## The idea

A state machine describes the **lifecycle of a single object**, or of a subsystem treated as one. It answers three questions: which state is it in now, which events can it react to here, and where does each event take it?

| Element | Notation | Meaning |
|---|---|---|
| State | Rounded rectangle | A condition the object stays in until something happens, such as `AUTHORIZED` |
| Initial pseudostate | Filled circle | Where a new object starts |
| Final state | Bullseye | The lifecycle has ended; no more transitions |
| Transition | Arrow labelled `event [guard] / action` | On this event, if the guard holds, run the action and move |
| Self-transition | Arrow back to the same state | Leave and re-enter the same state, running exit and entry actions |
| Internal transition | `event / action` written inside the state | Handle the event without leaving the state |
| Composite state | State containing a nested machine | Group substates that share transitions |
| Entry / exit action | `entry / ...`, `exit / ...` inside a state | Run whenever the state is entered or left |

### Transition labels

The full form is `event [guard] / action`, and each part is optional.

- **Event**: what happened, such as `capture`, `timeout`, or a time event like `after(15 min)`.
- **Guard**: a boolean condition in square brackets, such as `[amount <= authorized]`. If it is false, the transition does not fire and the object stays put.
- **Action**: a short, quick side effect performed during the move, such as `/ notifyCustomer`.

A transition with no event is a *completion transition*: it fires as soon as the state's own work finishes. Guards on transitions that leave the same state for the same event must not overlap, or the machine becomes non-deterministic.

### The missing arrows matter most

The most important information in a state diagram is often what is *not* drawn. If no `CAPTURE` arrow leaves `CREATED`, capturing an unauthorized payment is illegal. Your code must decide what to do with such events: throw, return a domain error, or ignore and log. Pick one deliberately and say it out loud in the interview.

> **Key insight:** A state diagram turns "remember to check the status" into structure. If transitions live in one table, an illegal move is impossible by construction instead of prevented by an `if` that someone has to remember in every method.

### Composite and orthogonal states

When the same event leaves many states, nest them. A music player's `On` state can contain `Playing` and `Paused`, with one `powerOff` arrow leaving the whole `On` box. A *history* pseudostate (a circled H) lets the machine return to the substate it was last in. When two aspects change independently, such as payment status and shipping status of an order, use *orthogonal regions* (a composite state split by a dashed line) or simply two separate machines. Folding them into one list produces state explosion: `PAID_SHIPPED`, `PAID_NOT_SHIPPED`, `UNPAID_SHIPPED` and so on.

### State diagram versus activity diagram

An [activity diagram](#activity-diagram) shows a *process* moving through steps. A state diagram shows an *object* waiting in states for events. "Check fine, then check limit, then issue" is an activity. "A book copy is Available, OnLoan or Lost" is a state machine. If your nodes are verbs, you have an activity diagram; if they are adjectives or past participles, a state diagram.

## How it works in code

Here is the payment written the usual way, with status strings and a check in each method. Each check was written by someone thinking about one case.

```java
class Payment {
    private final String id;
    private String status = "CREATED";
    private int charged = 0;
    Payment(String id) { this.id = id; }

    void authorize() { if (status.equals("CREATED")) status = "AUTHORIZED"; }
    void capture(int amount) {
        if (!status.equals("REFUNDED")) {      // the only check someone remembered
            charged += amount;
            status = "CAPTURED";
        }
    }
    void refund() { if (status.equals("CAPTURED")) { charged = 0; status = "REFUNDED"; } }
    String summary() { return id + " " + status + ", charged " + charged; }
}

public class Main {
    public static void main(String[] args) {
        Payment p1 = new Payment("PAY-1");
        p1.authorize();
        p1.capture(500);
        p1.capture(500);          // a retried request
        System.out.println(p1.summary());

        Payment p2 = new Payment("PAY-2");
        p2.capture(300);          // never authorized by the bank
        System.out.println(p2.summary());
    }
}
```

```output
PAY-1 CAPTURED, charged 1000
PAY-2 CAPTURED, charged 300
```

A retry charged the customer twice, and a payment the bank never authorized was captured. Neither bug is visible by reading one method; you have to mentally run every method against every status.

The fixed version makes the diagram the code. States and events are enums, and an `EnumMap` holds one entry per arrow. `fire` looks up the arrow and throws if it does not exist.

```java
import java.util.*;

enum PaymentState { CREATED, AUTHORIZED, CAPTURED, REFUNDED, FAILED, CANCELLED }

enum PaymentEvent { AUTHORIZE, DECLINE, CAPTURE, VOID, REFUND }

class Payment {
    private static final Map<PaymentState, Map<PaymentEvent, PaymentState>> TRANSITIONS =
        new EnumMap<>(PaymentState.class);
    private static void allow(PaymentState from, PaymentEvent event, PaymentState to) {
        TRANSITIONS.computeIfAbsent(from, k -> new EnumMap<>(PaymentEvent.class)).put(event, to);
    }
    static {
        allow(PaymentState.CREATED, PaymentEvent.AUTHORIZE, PaymentState.AUTHORIZED);
        allow(PaymentState.CREATED, PaymentEvent.DECLINE, PaymentState.FAILED);
        allow(PaymentState.AUTHORIZED, PaymentEvent.CAPTURE, PaymentState.CAPTURED);
        allow(PaymentState.AUTHORIZED, PaymentEvent.VOID, PaymentState.CANCELLED);
        allow(PaymentState.CAPTURED, PaymentEvent.REFUND, PaymentState.REFUNDED);
        // REFUNDED, FAILED and CANCELLED are final: no outgoing transitions
    }

    private final String id;
    private PaymentState state = PaymentState.CREATED;
    Payment(String id) { this.id = id; }

    synchronized void fire(PaymentEvent event) {
        PaymentState next = TRANSITIONS.getOrDefault(state, Collections.<PaymentEvent, PaymentState>emptyMap()).get(event);
        if (next == null)
            throw new IllegalStateException(id + ": " + event + " not allowed in " + state);
        System.out.println(id + ": " + state + " --" + event + "--> " + next);
        state = next;
    }
    synchronized boolean isFinal() { return TRANSITIONS.getOrDefault(state, Collections.<PaymentEvent, PaymentState>emptyMap()).isEmpty(); }
    synchronized PaymentState state() { return state; }
}

public class Main {
    static void tryFire(Payment p, PaymentEvent e) {
        try { p.fire(e); } catch (IllegalStateException ex) { System.out.println("  rejected: " + ex.getMessage()); }
    }
    public static void main(String[] args) {
        Payment p1 = new Payment("PAY-1");
        tryFire(p1, PaymentEvent.AUTHORIZE);
        tryFire(p1, PaymentEvent.CAPTURE);
        tryFire(p1, PaymentEvent.CAPTURE);   // retried request: no double charge
        tryFire(p1, PaymentEvent.REFUND);
        System.out.println("PAY-1 final? " + p1.isFinal());

        Payment p2 = new Payment("PAY-2");
        tryFire(p2, PaymentEvent.CAPTURE);   // cannot capture before authorizing
        tryFire(p2, PaymentEvent.DECLINE);
        System.out.println("PAY-2 ends in " + p2.state() + ", final? " + p2.isFinal());
    }
}
```

```output
PAY-1: CREATED --AUTHORIZE--> AUTHORIZED
PAY-1: AUTHORIZED --CAPTURE--> CAPTURED
  rejected: PAY-1: CAPTURE not allowed in CAPTURED
PAY-1: CAPTURED --REFUND--> REFUNDED
PAY-1 final? true
  rejected: PAY-2: CAPTURE not allowed in CREATED
PAY-2: CREATED --DECLINE--> FAILED
PAY-2 ends in FAILED, final? true
```

The second `CAPTURE` is rejected because no arrow labelled `CAPTURE` leaves `CAPTURED`. `fire` is `synchronized` so the read-check-write is atomic: two threads cannot both see `AUTHORIZED` and both capture. In a real payment service, a retried capture should usually return the earlier result rather than an error, which is the job of an idempotency key; see [idempotency](#idempotency).

> **Watch out:** `synchronized` protects one object in one JVM. If two service instances load the same payment row, you need the database to enforce the transition, for example `UPDATE payment SET state = 'CAPTURED' WHERE id = ? AND state = 'AUTHORIZED'` followed by checking that one row changed.

### Table, switch, or State pattern?

A `switch` on the current state inside each method works for tiny machines but scatters the rules. A table is best when states differ only in which events they accept and where they go. When each state has substantially different *behaviour*, such as a vending machine that computes change only while dispensing, the [State pattern](#state) puts that behaviour in one class per state. Dedicated state machine libraries add persistence, hierarchical states and listeners for complex cases, but an `EnumMap` table covers most interview-sized machines.

> **Interview tip:** Say which implementation you chose and why in one sentence: "The states only differ in allowed events, so a transition table is enough; if they gain behaviour, I would move to the State pattern."

## Diagram

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> AUTHORIZED : AUTHORIZE
    CREATED --> FAILED : DECLINE
    AUTHORIZED --> CAPTURED : CAPTURE
    AUTHORIZED --> CANCELLED : VOID
    CAPTURED --> REFUNDED : REFUND
    FAILED --> [*]
    CANCELLED --> [*]
    REFUNDED --> [*]
```

Each arrow is exactly one entry in `TRANSITIONS`, labelled with the `PaymentEvent` that fires it; any event not drawn from the current state is rejected, and the three states with no outgoing arrows are the final states that `isFinal()` reports.

## When to use it and when not to

| Use a state diagram when | Skip it when |
|---|---|
| An object has a lifecycle with rules: orders, tickets, payments, bookings | The object has one or two flags with no ordering rules |
| Illegal transitions are costly bugs, such as double charges | The interesting part is cross-object collaboration; use a [sequence diagram](#sequence-diagram) |
| The problem is literally a machine: vending machine, elevator, traffic light | The flow is a one-shot process with branches; use an activity diagram |
| You need to discuss what happens on unexpected or repeated events | States would multiply because independent aspects are mixed; split the machines |

Trade-off: state machines make legal behaviour explicit and testable, but every new state means touching the table and its tests. Past about ten states, use composite states or split concerns, for example payment state separate from shipping state.

## Real-world usage

- **`java.lang.Thread.State`** is an enum of a thread's lifecycle: `NEW`, `RUNNABLE`, `BLOCKED`, `WAITING`, `TIMED_WAITING`, `TERMINATED`. The Javadoc describes which events move a thread between them.
- **`java.util.concurrent.FutureTask`** keeps its lifecycle in a private state field with values `NEW`, `COMPLETING`, `NORMAL`, `EXCEPTIONAL`, `CANCELLED`, `INTERRUPTING` and `INTERRUPTED`, and moves between them with compare-and-set, so `cancel` after completion simply returns `false` instead of corrupting the result.
- **Payment providers** expose explicit lifecycles. Stripe's `PaymentIntent` moves through statuses such as `requires_payment_method`, `requires_confirmation`, `requires_action`, `processing`, `requires_capture`, `succeeded` and `canceled`.
- **TCP** is specified as a state machine in RFC 793 (now superseded by RFC 9293), with states such as `LISTEN`, `SYN-SENT`, `ESTABLISHED`, `FIN-WAIT-1` and `TIME-WAIT`.
- **AWS Step Functions** calls its workflow definitions "state machines", written in the Amazon States Language.
- **Persistence:** with plain JDBC, store the state as `state.name()` in a `VARCHAR` column and read it back with `PaymentState.valueOf(rs.getString("state"))`, so reordering enum constants does not corrupt stored data as storing `ordinal()` would.

## In an LLD interview

- **Vending machine:** the classic State pattern problem. States such as `Idle`, `HasMoney`, `Dispensing` and `OutOfStock` decide what `insertCoin` and `selectItem` do, and the interviewer checks that `selectItem` in `Idle` is rejected.
- **Elevator:** each `Elevator` has `IDLE`, `MOVING_UP`, `MOVING_DOWN` and `DOORS_OPEN`; the rule "doors never open while moving" is a missing arrow, and the scheduler only sends requests the current state accepts.
- **BookMyShow or hotel booking:** a `Seat` or `Room` moves `AVAILABLE` to `HELD` to `BOOKED`, with a timeout transition back to `AVAILABLE`. The hold timeout and the concurrent-hold question both live on this diagram.

**What to say:** "The payment's lifecycle has strict rules, so I will model it as a state machine. States are an enum, and every legal transition is one entry in a transition table, so an illegal move such as capturing before authorization throws instead of silently succeeding. The transition method is atomic, and in the database I enforce it with a conditional update on the current state. If states later need different behaviour, I can move to the State pattern without changing the diagram."

**Red flags interviewers notice:**

- States named as actions ("Capturing", "Refund") rather than conditions.
- Status checks spread across five service methods with `if (status == ...)`.
- No answer to "what happens if the same event arrives twice?"
- One giant enum mixing independent concerns, such as `PAID_AND_SHIPPED`.

## Common mistakes

- **Naming states as actions.** Use adjectives or past participles: `CAPTURED`, not `Capture`.
- **No final states.** Mark them, so everyone knows when an object is done and can be archived.
- **One machine for independent dimensions.** Split payment and shipping into separate machines or orthogonal regions to avoid state explosion.
- **Silently ignoring illegal events.** Decide with the team to throw, return an error, or treat exact repeats as idempotent no-ops, and do it consistently.
- **Scattered transitions.** Centralise them in one table or one State class per state, so the code reads like the diagram.
- **Forgetting concurrency.** Make check-and-move atomic in memory and in the database.
- **Persisting enums by ordinal.** Store the name, or adding a state in the middle silently remaps old rows.

## Interview questions

**Q: What is the difference between a state diagram and an activity diagram?**
A state diagram models one object's states and the events that move it; the object waits in a state until an event arrives. An activity diagram models a process flowing through actions and decisions. A payment's lifecycle is a state diagram; the steps of approving a loan are an activity diagram.

**Q: What does a guard on a transition mean?**
It is a boolean condition in square brackets that must be true for the transition to fire when its event occurs. For example `refund [amount <= captured]` allows refunds only up to the captured amount. If the guard is false, the object stays in its current state.

**Q: How would you implement a state diagram in Java?**
For simple lifecycles, an enum for states and events plus an `EnumMap` transition table, as in the payment example. For states with distinct behaviour, the State pattern with one class per state. Either way, keep all transitions in one place so they match the diagram.

**Q: What is the difference between a self-transition and an internal transition?**
A self-transition leaves the state and re-enters it, so exit and entry actions run, and any timer started on entry restarts. An internal transition handles the event inside the state without leaving it, so no entry or exit actions run. Adding an item to an open cart is usually an internal transition.

**Q: What are composite states used for?**
They group substates that share transitions. A music player's `On` state contains `Playing` and `Paused`, and one `powerOff` arrow leaves the whole `On` state instead of one arrow per substate. This keeps diagrams small as the machine grows.

**Q: How should a system handle an event that is not valid in the current state?**
Make it an explicit, consistent decision. Commonly you throw an `IllegalStateException` or return a domain error so the caller can react. For retries, an exact repeat of the event that produced the current state may be treated as a harmless no-op. It must never change state silently.

**Q: Follow-up: two threads call `fire(CAPTURE)` on the same payment at the same moment. What can go wrong and how do you stop it?**
Without synchronisation both can read `AUTHORIZED`, both pass the check and both capture, which is a double charge. Make the read-check-write atomic with a `synchronized` method or a lock in memory. Across service instances, use a conditional database update on the current state or optimistic locking with a version column.

**Q: Follow-up: the business now wants partial refunds. How does your diagram change?**
Add a `PARTIALLY_REFUNDED` state. From `CAPTURED`, `REFUND [amount < remaining]` goes to `PARTIALLY_REFUNDED` and `REFUND [amount == remaining]` goes to `REFUNDED`; the same pair of guarded arrows leaves `PARTIALLY_REFUNDED`. The guards need the amount, so the table maps to a small transition object with a guard predicate rather than straight to a state.

**Q: How do you test a state machine?**
Test every drawn arrow once, and test that every undrawn event is rejected in every state, which is easy to loop over with `PaymentState.values()` and `PaymentEvent.values()`. Also test that final states accept nothing.

## Practice

Design the lifecycle of a cinema `Seat` for a BookMyShow-style system. A seat starts `AVAILABLE`. A user can `hold` it, which moves it to `HELD`. Only the user who holds it can `confirm`, which moves it to `BOOKED`. If the hold expires, a `timeout` returns it to `AVAILABLE`. A booked seat can be cancelled by its owner, which makes it available again. Draw the state diagram with guards, then implement it so that illegal events throw.

**Hint:** `confirm` and `cancel` need a guard on who is asking, so store the holder on the seat and check it in the transition.

<details>
<summary>Show solution</summary>

Three states and four events. `confirm` and `cancel` are guarded by `user == holder`; `timeout` exists only from `HELD`, so a booked seat can never time out. Every method checks its source state and guard before moving, and is synchronized so two users cannot hold the same seat at once.

```mermaid
stateDiagram-v2
    [*] --> AVAILABLE
    AVAILABLE --> HELD : hold(user) / holder = user
    HELD --> BOOKED : confirm(user) [user == holder]
    HELD --> AVAILABLE : timeout / holder = null
    BOOKED --> AVAILABLE : cancel(user) [user == holder] / holder = null
```

```java
enum SeatState { AVAILABLE, HELD, BOOKED }

class Seat {
    private final String number;
    private SeatState state = SeatState.AVAILABLE;
    private String holder;                       // set only while HELD or BOOKED

    Seat(String number) { this.number = number; }

    synchronized void hold(String user) {
        require(state == SeatState.AVAILABLE, "hold");
        holder = user;
        move(SeatState.HELD, "hold by " + user);
    }
    synchronized void confirm(String user) {
        require(state == SeatState.HELD && user.equals(holder), "confirm by " + user);  // guard
        move(SeatState.BOOKED, "confirm by " + user);
    }
    synchronized void timeout() {
        require(state == SeatState.HELD, "timeout");
        holder = null;                           // action: release the hold
        move(SeatState.AVAILABLE, "timeout");
    }
    synchronized void cancel(String user) {
        require(state == SeatState.BOOKED && user.equals(holder), "cancel by " + user);
        holder = null;
        move(SeatState.AVAILABLE, "cancel by " + user);
    }

    private void require(boolean ok, String what) {
        if (!ok) throw new IllegalStateException(number + ": " + what + " not allowed in " + state);
    }
    private void move(SeatState next, String why) {
        System.out.println(number + ": " + state + " --" + why + "--> " + next);
        state = next;
    }
}

public class Main {
    static void attempt(Runnable r) {
        try { r.run(); } catch (IllegalStateException e) { System.out.println("  rejected: " + e.getMessage()); }
    }
    public static void main(String[] args) {
        Seat a7 = new Seat("A7");
        attempt(() -> a7.hold("ravi"));
        attempt(() -> a7.hold("meera"));        // already held
        attempt(() -> a7.confirm("meera"));     // guard fails: not the holder
        attempt(a7::timeout);
        attempt(() -> a7.hold("meera"));
        attempt(() -> a7.confirm("meera"));
        attempt(a7::timeout);                   // booked seats do not time out
        attempt(() -> a7.cancel("meera"));
    }
}
```

```output
A7: AVAILABLE --hold by ravi--> HELD
  rejected: A7: hold not allowed in HELD
  rejected: A7: confirm by meera not allowed in HELD
A7: HELD --timeout--> AVAILABLE
A7: AVAILABLE --hold by meera--> HELD
A7: HELD --confirm by meera--> BOOKED
  rejected: A7: timeout not allowed in BOOKED
A7: BOOKED --cancel by meera--> AVAILABLE
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Scope | One object's lifecycle |
| Transition label | `event [guard] / action`, each part optional |
| Missing arrow | That event is illegal in that state |
| Final state | No outgoing transitions; lifecycle done |
| Self vs internal | Self-transition re-runs exit and entry; internal does not |
| Implementation | `EnumMap` table for simple, State pattern for rich behaviour |
| Illegal events | Decide: throw, error, or idempotent no-op |
| Concurrency | Make check-and-move atomic, in memory and in the database |

## Quiz

```quiz
[
  {"q": "In the payment diagram, what should happen when CAPTURE arrives in state CREATED?", "options": ["Move to CAPTURED", "Move to AUTHORIZED first, then CAPTURED", "Reject it, because no such transition exists", "Move to FAILED"], "answer": 2, "why": "Only drawn transitions are legal; there is no CAPTURE arrow from CREATED."},
  {"q": "Which is the best name for a state?", "options": ["Shipped", "Ship order", "ShipOrderHandler", "shipping()"], "answer": 0, "why": "States describe a condition the object is in, usually an adjective or past participle."},
  {"q": "When is the State pattern preferable to an enum transition table?", "options": ["When there are only two states", "When states never change", "When transitions have no events", "When each state has substantially different behaviour"], "answer": 3, "why": "Per-state classes pay off when behaviour, not just the set of allowed events, differs per state."},
  {"q": "An order enum has PAID_SHIPPED, PAID_NOT_SHIPPED, UNPAID_SHIPPED and UNPAID_NOT_SHIPPED. What is the better model?", "options": ["Add more combined states as needed", "Two independent machines or orthogonal regions: payment and shipping", "A single boolean field", "An activity diagram"], "answer": 1, "why": "Independent dimensions multiply when combined; separate machines keep each small."},
  {"q": "A seat in HELD receives a self-transition on 'extendHold'. Which actions run?", "options": ["The exit and entry actions of HELD, restarting any entry timer", "None, the state does not change", "Only the guard", "Only the final state's actions"], "answer": 0, "why": "A self-transition leaves and re-enters the state; an internal transition would run no exit or entry actions."}
]
```
