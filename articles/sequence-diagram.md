---
title: Sequence Diagram
importance: High
minutes: 17
summary: How to read and draw UML sequence diagrams: lifelines, sync and async messages, returns, alt/opt/loop/critical fragments, and mapping them to Java.
---

> **In one line:** A sequence diagram shows a single scenario as messages passed between objects over time, with time flowing from top to bottom.

> **Analogy:** A sequence diagram is a relay race filmed from above, with each runner in their own lane. You see who hands the baton to whom and in what order, and whether a runner waits for the baton to come back (a synchronous call) or just throws a note into the next lane and keeps running (an asynchronous message). Unlike a race, one diagram shows only one run; a different outcome, such as a dropped baton, needs its own branch or its own diagram.

A rider taps "Book" in a ride-hailing app. Behind that tap, a ride service asks a matcher for the nearest driver, asks pricing for a fare, and tells the notification service to ping the driver. If no driver is nearby, none of the last two steps should happen. A class diagram can show that these four classes exist, but it cannot show the order of calls, which calls wait for an answer, or the "no driver" branch. A sequence diagram can, and it is the second most useful diagram in an LLD interview after the [class diagram](#class-diagram).

## The idea

Each participant gets a vertical **lifeline**. Messages are horizontal arrows between lifelines, read top to bottom. Most sequence diagrams in interviews show one use case and one or two alternative paths. A participant is usually an *object* (an instance playing a role, written `rides : RideService` in strict UML), not a class; that distinction matters when two instances of the same class take part, such as two `Account` objects in a transfer.

| Element | Notation | Meaning | Java shape |
|---|---|---|---|
| Participant / lifeline | Box at the top with a dashed line down | An object or role taking part | An instance, often a field of the caller |
| Actor | Stick figure at the top | A human or external system starting the flow | The client, controller or test |
| Synchronous message | Solid line, filled arrowhead | Caller waits for the result | Ordinary method call |
| Asynchronous message | Solid line, open arrowhead | Caller does not wait | Enqueue a job, publish an event, `executor.submit()` |
| Return | Dashed line, open arrowhead | Value coming back | `return` value |
| Activation bar | Thin rectangle on a lifeline | That object is busy executing | The method's stack frame |
| Self-message | Arrow that loops back | Object calls its own method | `this.helper()` |
| Create / destroy | Arrow to a new lifeline / an X | Object is instantiated / ends | `new`, or explicit close or release |

### Synchronous versus asynchronous

This distinction is the most important thing a sequence diagram adds. A synchronous message means the caller's activation bar continues only after the return arrow comes back; nothing below it on the caller's lifeline happens until then. An asynchronous message means the caller continues immediately; the receiver does the work later, often on another thread or another service. The return value of an async message, if any, arrives later as a separate message (a callback or an event), never as a dashed return straight under the call.

> **Key insight:** Choosing a filled or open arrowhead is a design decision, not a drawing detail. An open arrowhead promises the caller does not wait, which means the work can fail independently and must be retried, logged or compensated somewhere. If you draw it, be ready to say where that failure goes.

### Combined fragments

Fragments are labelled boxes that add control flow. Each operand can carry a **guard** in square brackets that must be true for it to run.

- `alt` with `else`: if/else, one guard per operand.
- `opt`: an `if` with no else.
- `loop`: repetition, with a guard like `[for each item]` or bounds like `loop(1,3)` for retries.
- `par`: operands that may run concurrently.
- `critical`: a region that must not be interleaved with other traffic; useful for showing a lock or transaction.
- `break`: run this operand and then leave the enclosing fragment, such as aborting checkout on a failed payment.
- `ref`: refer to another sequence diagram, so you can keep each one small.

### How to read one quickly

Start at the top-left actor, follow arrows in order, and at each arrow ask "which method is this, on which class?" Every message should be a method on the receiver's class, and the sender must hold a reference to the receiver through a field, parameter or return value. If the sender cannot reach the receiver, the class diagram is missing an association. If one lifeline sends to every other lifeline, it may be turning into a god object; if a chain of calls goes A to B to C to D just to fetch a value, you may be breaking the [Law of Demeter](#law-of-demeter).

### Sequence diagrams and neighbouring diagrams

A sequence diagram shows one scenario across many objects. A [state diagram](#state-diagram) shows every scenario for one object. An [activity diagram](#activity-diagram) shows the steps and branches of a process without caring which object performs each. A UML communication diagram carries the same information as a sequence diagram but arranges objects spatially with numbered messages; it is rarely used today.

## How it works in code

Here is the ride booking flow. The calls in `requestRide` correspond one to one to the arrows in the diagrams below. Matching and pricing are synchronous because the result is needed before replying to the rider. Notifying the driver is asynchronous: `NotificationService.send` only puts the message in an outbox and returns at once, and the outbox is delivered later, which is what an open arrowhead promises.

```java
import java.util.*;

final class Location {
    private final int x, y;
    Location(int x, int y) { this.x = x; this.y = y; }
    int distanceTo(Location o) { return Math.abs(x - o.x) + Math.abs(y - o.y); }
    @Override public String toString() { return "Location[x=" + x + ", y=" + y + "]"; }
}

final class Driver {
    private final String name;
    private final Location at;
    Driver(String name, Location at) { this.name = name; this.at = at; }
    String name() { return name; }
    Location at() { return at; }
}

class DriverMatcher {
    private final List<Driver> available;
    DriverMatcher(List<Driver> available) { this.available = new ArrayList<>(available); }
    // finds and reserves in one synchronized call, so two requests cannot get the same driver
    synchronized Optional<Driver> findNearest(Location pickup, int maxKm) {
        System.out.println("  Matcher: searching near " + pickup);
        Optional<Driver> best = available.stream()
            .filter(d -> d.at().distanceTo(pickup) <= maxKm)
            .min(Comparator.comparingInt(d -> d.at().distanceTo(pickup)));
        best.ifPresent(available::remove);
        return best;
    }
}

class PricingService {
    int quote(Location from, Location to) {
        int fare = 50 + 12 * from.distanceTo(to);
        System.out.println("  Pricing: fare = " + fare);
        return fare;
    }
}

class NotificationService {
    private final Deque<String> outbox = new ArrayDeque<>();
    void send(Driver d, String rider) {           // async: enqueue and return
        outbox.add(d.name() + " -> new ride for " + rider);
        System.out.println("  Notify: queued for " + d.name());
    }
    void deliverPending() {
        while (!outbox.isEmpty()) System.out.println("Delivered: " + outbox.poll());
    }
}

class RideService {
    private final DriverMatcher matcher;
    private final PricingService pricing;
    private final NotificationService notifier;
    RideService(DriverMatcher m, PricingService p, NotificationService n) {
        matcher = m; pricing = p; notifier = n;
    }
    String requestRide(String rider, Location from, Location to) {
        System.out.println("RideService: request from " + rider);
        Optional<Driver> driver = matcher.findNearest(from, 5);
        if (!driver.isPresent()) return "No driver available";
        int fare = pricing.quote(from, to);
        notifier.send(driver.get(), rider);
        return "Confirmed: " + driver.get().name() + ", fare " + fare;
    }
}

public class Main {
    public static void main(String[] args) {
        DriverMatcher matcher = new DriverMatcher(Arrays.asList(
            new Driver("Kiran", new Location(2, 3)),
            new Driver("Lena", new Location(9, 9))));
        NotificationService notifier = new NotificationService();
        RideService rides = new RideService(matcher, new PricingService(), notifier);
        System.out.println(rides.requestRide("Sam", new Location(1, 1), new Location(6, 4)));
        System.out.println(rides.requestRide("Tara", new Location(0, 0), new Location(3, 3)));
        notifier.deliverPending();
    }
}
```

```output
RideService: request from Sam
  Matcher: searching near Location[x=1, y=1]
  Pricing: fare = 146
  Notify: queued for Kiran
Confirmed: Kiran, fare 146
RideService: request from Tara
  Matcher: searching near Location[x=0, y=0]
No driver available
Delivered: Kiran -> new ride for Sam
```

The printed trace is a textual sequence diagram: indentation shows which object is active. Sam's request runs the full path, and Sam is confirmed *before* Kiran's notification is delivered, which is exactly the async behaviour. Tara's request takes the `else` branch because Kiran is already reserved and Lena is too far away.

> **Watch out:** Notice that `findNearest` both finds and removes the driver, inside one `synchronized` method. If the design had two messages, `findNearest()` then `assign()`, the diagram would show a gap between check and act, and two concurrent requests could grab the same driver. Sequence diagrams make that gap visible; fix it by merging the steps or wrapping them in a `critical` fragment.

## Diagram

The happy path, as the interviewer would first want to see it:

```mermaid
sequenceDiagram
    actor Rider
    participant RS as RideService
    participant DM as DriverMatcher
    participant PS as PricingService
    participant NS as NotificationService
    Rider->>RS: requestRide(rider, from, to)
    activate RS
    RS->>DM: findNearest(from, 5)
    DM-->>RS: Optional of Kiran
    RS->>PS: quote(from, to)
    PS-->>RS: 146
    RS-)NS: send(Kiran, rider)
    RS-->>Rider: Confirmed, fare 146
    deactivate RS
    Note over NS: later
    NS-)NS: deliverPending()
```

It shows synchronous calls to the matcher and pricing, and the driver notification as an asynchronous message with no return arrow; delivery happens later on the notifier's own timeline.

The same flow with the failure branch made explicit using an `alt` fragment:

```mermaid
sequenceDiagram
    actor Rider
    participant RS as RideService
    participant DM as DriverMatcher
    participant PS as PricingService
    participant NS as NotificationService
    Rider->>RS: requestRide(rider, from, to)
    RS->>DM: findNearest(from, 5)
    DM-->>RS: Optional result
    alt driver found
        RS->>PS: quote(from, to)
        PS-->>RS: fare
        RS-)NS: send(driver, rider)
        RS-->>Rider: Confirmed
    else no driver within 5 km
        RS-->>Rider: No driver available
    end
```

The `alt` box makes the guard conditions visible, which is exactly where interviewers ask follow-up questions such as "what if two riders get matched to the same driver?"

## When to use it and when not to

| Use a sequence diagram when | Prefer something else when |
|---|---|
| A flow crosses three or more objects and order matters | You want all states of one object: use a [state diagram](#state-diagram) |
| You need to show who calls whom, to check coupling | The logic is mostly branches inside one method: use an [activity diagram](#activity-diagram) |
| Explaining sync vs async boundaries (queues, callbacks) | The flow is two calls long; just say it |
| Spotting race conditions in check-then-act sequences | You need structure; sequence diagrams do not show fields or inheritance |
| Showing retries, timeouts and failure handling between services | Many independent scenarios need covering; one diagram per scenario gets long |

Trade-off: a sequence diagram shows one scenario well and many scenarios badly. If you need more than two `alt` fragments, split it into separate diagrams or switch to an activity diagram. It is also the most expensive UML diagram to keep current, because any change in call order invalidates it, so keep the maintained ones to the few flows that really matter.

## Real-world usage

- **Mermaid `sequenceDiagram`** renders natively in GitHub and GitLab Markdown, and supports `alt`, `opt`, `loop`, `par`, `critical` and `break` blocks, so teams document API flows in READMEs and design docs.
- **PlantUML** sequence diagrams are widely used in Confluence and Markdown or AsciiDoc docs; their text form makes them reviewable in pull requests.
- **Distributed tracing UIs** such as Jaeger and Zipkin show spans on a timeline per service, which is effectively an automatically generated sequence view of one request.
- **Payment and OAuth documentation**: the OAuth 2.0 specification (RFC 6749) describes its authorization code flow with a message-order diagram, and payment providers routinely document checkout and webhook flows as sequence diagrams.
- **Design reviews** for microservice changes commonly include one sequence diagram showing sync REST calls versus async Kafka or queue events, because that is where failure handling is decided.

## In an LLD interview

After the class diagram, you usually draw one sequence diagram for the riskiest flow:

- **BookMyShow:** `BookingService` asks `SeatInventory` to hold seats, calls `PaymentGateway`, then confirms or releases. The hold must sit inside a `critical` region or be a single atomic `tryHold()`, and the payment failure branch is an `alt`.
- **Cab booking:** as above, match then price then notify, with the notification async. The interviewer will ask what happens if the driver rejects, which becomes a `loop` over the next nearest drivers.
- **ATM withdrawal:** `ATM` to `BankService.debit()` synchronously, then `CashDispenser.dispense()`. The interesting branch is "dispense fails after debit", which needs a compensating `credit()` message.

**What to say:** "Let me walk through the booking flow as a sequence diagram, since order matters here. The service first holds the seats in one atomic call, so two users can't get the same seat. Payment is a synchronous call because we need the result before confirming. On failure, the alt branch releases the hold. The confirmation email is async: we publish it and return to the user without waiting."

**Red flags interviewers notice:**

- Messages between objects that have no association on the class diagram.
- Only the happy path, with no failure branch.
- A check (`isAvailable`) and an act (`book`) as separate messages with no mention of concurrency.
- Async arrows drawn for calls whose result the caller immediately uses.

## Common mistakes

- **Messages to unreachable objects.** Fix: every arrow implies a field, parameter or return value; check the class diagram and add the missing link.
- **Showing every getter call.** Fix: show the calls that matter for the design, such as decisions and side effects.
- **Mixing up returns and callbacks.** Fix: returns are dashed and go back to the caller; a solid arrow back is a new request, which is a different design.
- **Forgetting the failure path.** Fix: put the most likely failure in an `alt` up front; interviewers almost always ask "what if the matcher returns nothing?"
- **Async arrow, sync code.** Fix: if the arrow is open-headed, the code must hand work to a queue, outbox, event or executor and not wait for the result.
- **One giant diagram for the whole system.** Fix: one scenario per diagram, with `ref` for shared sub-flows.
- **Check-then-act drawn without comment.** Fix: merge the two steps into one atomic call or wrap them in `critical`.

## Interview questions

**Q: What is the difference between a synchronous and an asynchronous message in a sequence diagram?**
A synchronous message, drawn with a filled arrowhead, means the caller blocks until the callee returns, like a normal Java method call. An asynchronous message, drawn with an open arrowhead, means the caller continues immediately, like publishing an event or enqueuing a job. Any result of an async message comes back later as a separate message, not as a direct return.

**Q: How do you show an if/else in a sequence diagram?**
Use an `alt` combined fragment with one operand per branch, each labelled with a guard in square brackets. For a branch with no else, use `opt`. For repetition, use `loop` with a guard or bounds.

**Q: How does a sequence diagram help you find design problems?**
It exposes coupling: if one object sends messages to many others, it may be a god object. It reveals missing associations, because a sender needs a reference to its receiver. It also highlights check-then-act gaps, such as finding a driver and assigning them in two separate steps, which can race under concurrency.

**Q: How would you show that seat booking must be done under a lock?**
Wrap the check and the update in a `critical` fragment, or annotate the region with a note such as "under show lock". In code that maps to a `synchronized` block, a `ReentrantLock`, or a database conditional update or row lock.

**Q: Should a sequence diagram show object creation?**
Yes, when creation is a meaningful design point, for example a factory creating a `Ride` object part way through the flow. Draw the message to the new lifeline, which starts at that height instead of at the top.

**Q: When would you draw a sequence diagram in an LLD interview?**
After the class diagram, for the single most important or riskiest flow, such as booking, checkout or matching. It proves your classes collaborate correctly and gives a natural place to discuss failures and concurrency.

**Q: What is the difference between a sequence diagram and an activity diagram?**
A sequence diagram is organised by object: it shows who sends which message to whom, in order, for one scenario. An activity diagram is organised by step: it shows the flow of actions, decisions and parallel branches, often without naming the object responsible. Use sequence for collaboration and coupling, activity for process logic.

**Q: Follow-up: the payment call times out. How do you show the retry and the final failure?**
Put the payment message inside a `loop(1,3)` fragment with a guard such as `[until success or 3 attempts]`, and follow it with an `alt` (or a `break`) for the "all attempts failed" case, which releases the hold and returns an error. Mention that the payment call needs an idempotency key so retries cannot charge twice, which links to [retry mechanisms](#retry-mechanisms).

**Q: Follow-up: you drew the confirmation email as async. What happens if the email service is down?**
The booking still succeeds, because the caller did not wait. The message stays in an outbox or queue and is retried later, and after repeated failures goes to a dead-letter queue or alert. That is the trade-off of async: the user gets a fast response, but you need a separate delivery and retry path.

## Practice

Draw the sequence diagram for booking seats in a movie ticket app. `BookingService` must hold the requested seats in `SeatInventory`, then charge through `PaymentGateway`. If any seat is already held, fail immediately without charging. If payment fails, release the held seats. Draw it in Mermaid with the right fragments, then write runnable Java whose method calls match the arrows exactly.

**Hint:** The hold must be a single atomic step; then you need two nested decisions, one for the hold and one for payment.

<details>
<summary>Show solution</summary>

`tryHold` checks and holds all seats in one `synchronized` call, drawn as a `critical` region, so there is no check-then-act gap. The outer `alt` handles a failed hold, and the inner `alt` releases seats when payment is declined.

```mermaid
sequenceDiagram
    actor User
    participant BS as BookingService
    participant SI as SeatInventory
    participant PG as PaymentGateway
    User->>BS: book(user, seats, amount)
    critical atomic hold
        BS->>SI: tryHold(seats)
        SI-->>BS: true or false
    end
    alt hold failed
        BS-->>User: seats unavailable
    else hold succeeded
        BS->>PG: charge(user, amount)
        PG-->>BS: approved or declined
        alt declined
            BS->>SI: release(seats)
            BS-->>User: payment failed
        else approved
            BS-->>User: booked
        end
    end
```

```java
import java.util.*;

class SeatInventory {
    private final Set<String> held = new HashSet<>();
    synchronized boolean tryHold(List<String> seats) {
        for (String s : seats) if (held.contains(s)) return false;
        held.addAll(seats);
        return true;
    }
    synchronized void release(List<String> seats) { seats.forEach(held::remove); }
    synchronized int heldCount() { return held.size(); }
}

class PaymentGateway {
    boolean charge(String user, int amount) {
        boolean ok = amount <= 500;                 // simple deterministic rule
        System.out.println("  gateway: " + user + " " + amount + (ok ? " approved" : " declined"));
        return ok;
    }
}

class BookingService {
    private final SeatInventory inventory;
    private final PaymentGateway gateway;
    BookingService(SeatInventory inventory, PaymentGateway gateway) {
        this.inventory = inventory; this.gateway = gateway;
    }
    String book(String user, List<String> seats, int amount) {
        if (!inventory.tryHold(seats)) return user + ": seats unavailable";
        if (!gateway.charge(user, amount)) {
            inventory.release(seats);
            return user + ": payment failed, released " + seats;
        }
        return user + ": booked " + seats;
    }
}

public class Main {
    public static void main(String[] args) {
        SeatInventory inventory = new SeatInventory();
        BookingService booking = new BookingService(inventory, new PaymentGateway());
        System.out.println(booking.book("Asha", Arrays.asList("A1", "A2"), 400));
        System.out.println(booking.book("Ben", Arrays.asList("A2", "A3"), 400));
        System.out.println(booking.book("Chen", Arrays.asList("B1", "B2", "B3"), 600));
        System.out.println(booking.book("Dia", Arrays.asList("B1"), 200));
        System.out.println("Seats held: " + inventory.heldCount());
    }
}
```

```output
  gateway: Asha 400 approved
Asha: booked [A1, A2]
Ben: seats unavailable
  gateway: Chen 600 declined
Chen: payment failed, released [B1, B2, B3]
  gateway: Dia 200 approved
Dia: booked [B1]
Seats held: 3
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Axis | Time goes top to bottom; one lifeline per participant object |
| Sync vs async | Filled head waits; open head fires and continues |
| Return | Dashed line back to the caller; async results come later as new messages |
| Fragments | `alt`/`else`, `opt`, `loop`, `par`, `critical`, `break`, `ref` |
| Consistency | Each message is a method on the receiver's class |
| Scope | One scenario per diagram, failure path included |
| Concurrency | Check-then-act gaps become visible; merge or use `critical` |
| Smell | One lifeline sending to everyone suggests a god object |

## Quiz

```quiz
[
  {"q": "Which fragment would you use to show a step that happens only when a coupon is applied, with no else branch?", "options": ["loop", "par", "alt", "opt"], "answer": 3, "why": "opt is an optional region with a single guard and no alternative."},
  {"q": "A dashed line with an open arrowhead from Pricing back to RideService usually means what?", "options": ["Pricing returns a value to RideService", "Pricing calls RideService asynchronously", "Pricing inherits from RideService", "Pricing is destroyed"], "answer": 0, "why": "Dashed arrows going back to the caller are return messages."},
  {"q": "RideService sends a message to NotificationService, but the class diagram has no link between them. What does this suggest?", "options": ["The diagrams are fine as they are", "A field, parameter or other reference is missing from the design", "NotificationService must be a subclass", "The message must be asynchronous"], "answer": 1, "why": "A sender needs a way to reach its receiver, so the structure is missing an association or dependency."},
  {"q": "A diagram shows isSeatFree() then reserveSeat() as two separate messages. What should an interviewer worry about?", "options": ["Too many lifelines", "Missing activation bars", "A check-then-act race between concurrent bookings", "Returns drawn as dashed lines"], "answer": 2, "why": "Another request can reserve the seat between the check and the act unless both happen atomically."},
  {"q": "You draw sendEmail as an asynchronous message. Which code matches it?", "options": ["Putting the email in an outbox or queue and returning immediately", "Calling emailService.send() and using its return value on the next line", "Calling future.get() right after submitting the email task", "Making sendEmail a static method"], "answer": 0, "why": "An open arrowhead means the caller does not wait, so the work must be handed off rather than awaited."}
]
```
