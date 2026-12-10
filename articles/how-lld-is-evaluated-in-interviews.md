---
title: How LLD is evaluated in interviews
importance: High
minutes: 15
summary: The signals interviewers score in LLD rounds, from requirement gathering to concurrency, and what strong versus weak answers look like for each.
---

> **In one line:** LLD interviews are scored on a rubric of signals, usually requirement clarity, modelling, responsibility assignment, extensibility, correctness and edge cases, code quality, concurrency awareness and communication, not on whether you reproduced a "standard answer".

> **Analogy:** A figure-skating judge does not only check whether you landed the final jump; there are marks for technique, choreography and recovery from a stumble, across the whole routine. An LLD interviewer scores the same way. The analogy breaks in one useful place: unlike skating, you can talk to the judge during the routine, and you should.

Two candidates design a movie ticket booking system. Both end with `Movie`, `Show`, `Seat` and `Booking` classes, and their diagrams look almost the same. One gets a strong hire, the other a no hire. The difference is in what happened around the diagram: the first asked whether seats are held during payment, put the "seat already taken" rule in one place, explained what happens when two people click the same seat, and adapted calmly when asked to add a convenience fee. The second drew the boxes in silence and answered the concurrency question with "I'd add synchronized somewhere". Knowing the rubric lets you show the signals deliberately.

## The idea

Most companies use a written rubric so that different interviewers score consistently. The exact wording varies, but the dimensions are remarkably similar.

### The rubric

| Signal | What the interviewer checks | Strong answer looks like | Weak answer looks like |
|---|---|---|---|
| Requirement clarification | Did you pin down scope and assumptions? | Lists core use cases, asks about holds, cancellations, scale | Starts drawing immediately |
| Entity modelling | Are the nouns and relationships right? | `Show` separate from `Movie`; seat status tracked per show | One `Movie` class with a seat array |
| Responsibility assignment | Does each rule have one home? | Booking rules in one class | Rules scattered across controller, model and `main` |
| Extensibility | Can new requirements slot in? | Pricing behind an interface; new fee is a new class | New fee requires editing five `if` chains |
| Correctness and edge cases | Does it handle invalid input and failure? | Rejects unknown seats, double booking, expired holds | Happy path only |
| Code quality | Is the code readable? | Clear names, small methods, immutable value types | `data`, `temp`, 80-line methods |
| Concurrency | Is shared state safe? | Identifies the check-then-book race and makes it atomic | Ignores it or locks everything blindly |
| Communication | Can you explain and adapt? | Thinks aloud, states trade-offs, takes hints | Silent, defensive, or rigid |

### Signals are cumulative, not binary

An interviewer does not fail you for one missed edge case. They form an overall picture across the hour and usually write evidence for each signal ("asked about seat holds unprompted", "needed a hint for the race"). Showing several strong signals early, such as a crisp requirement list and a clean model, buys goodwill for later imperfections.

> **Key insight:** Interviewers score evidence, not intentions. A rule you thought about but never said or coded earns nothing, so make each signal visible: state the assumption, name the race, show the rejected input in your demo.

### The level changes the bar

For junior roles, a sound model and working code may be enough. For senior roles, interviewers expect you to drive scope, raise concurrency and failure handling yourself, and discuss trade-offs (for example, optimistic versus pessimistic seat locking) without prompting. The same design can be a "hire" for a junior and a "lean no" for a senior if the senior needed every issue pointed out.

### How the hour flows

The round moves through stages, and each one produces signals: clarify requirements, model entities, assign responsibilities, code the core flow, handle edge cases and concurrency, then absorb follow-ups. Running out of time before the code stage removes several signals at once, which is why time management is part of the evaluation even if it is not on the rubric.

### How follow-ups are used

Follow-up questions are the extensibility test. "Add a convenience fee", "support seat holds that expire after five minutes", "two users click the same seat". The interviewer watches how much of your design changes. If the answer is "one new class and one changed line", that is a strong signal. If you need to restructure everything, the original design was too rigid. See [Handling Follow-up Questions](#handling-follow-up-questions).

> **Interview tip:** When a follow-up arrives, say where it plugs in before you write anything: "The fee is a pricing concern, so it becomes a new `PricingPolicy` that wraps the base one; `Show` does not change." That single sentence earns the extensibility signal even before the code.

## How it works in code

The program below is the kind of core an interviewer wants to see for the booking flow. It demonstrates several rubric signals at once: validation of unknown seats, a single place for the "already booked" rule, a pricing [Strategy](#strategy) for the fee follow-up, and an atomic booking operation that stays correct when many threads compete for the same seat.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

enum SeatType { REGULAR, PREMIUM }
final class Seat {
    private final String id;
    private final SeatType type;
    Seat(String id, SeatType type) { this.id = id; this.type = type; }
    String id() { return id; }
    SeatType type() { return type; }
}

final class Booking {
    private final String user, seatId;
    private final int amount;
    Booking(String user, String seatId, int amount) { this.user = user; this.seatId = seatId; this.amount = amount; }
    @Override public String toString() {
        return "Booking[user=" + user + ", seatId=" + seatId + ", amount=" + amount + "]";
    }
}

interface PricingPolicy { int price(Seat seat); }
class BasePricing implements PricingPolicy {
    public int price(Seat s) { return s.type() == SeatType.PREMIUM ? 350 : 200; }
}
class WithConvenienceFee implements PricingPolicy {        // follow-up: one new class
    private final PricingPolicy inner; private final int fee;
    WithConvenienceFee(PricingPolicy inner, int fee) { this.inner = inner; this.fee = fee; }
    public int price(Seat s) { return inner.price(s) + fee; }
}

class Show {
    private final Map<String, Seat> seats = new HashMap<>();
    private final Map<String, Booking> bookings = new HashMap<>();
    private final PricingPolicy pricing;
    Show(List<Seat> layout, PricingPolicy pricing) {
        layout.forEach(s -> seats.put(s.id(), s));
        this.pricing = pricing;
    }

    /** Check and book happen under one lock, so two users cannot get the same seat. */
    synchronized Booking book(String user, String seatId) {
        Seat seat = seats.get(seatId);
        if (seat == null) throw new IllegalArgumentException("Unknown seat " + seatId);
        if (bookings.containsKey(seatId)) throw new IllegalStateException(seatId + " already booked");
        Booking b = new Booking(user, seatId, pricing.price(seat));
        bookings.put(seatId, b);
        return b;
    }
    synchronized int bookedCount() { return bookings.size(); }
}

public class Main {
    public static void main(String[] args) throws Exception {
        List<Seat> layout = Arrays.asList(new Seat("A1", SeatType.REGULAR), new Seat("P1", SeatType.PREMIUM));
        Show show = new Show(layout, new WithConvenienceFee(new BasePricing(), 30));

        System.out.println(show.book("kiran", "P1"));
        for (String seat : Arrays.asList("P1", "Z9")) {
            try { show.book("lata", seat); }
            catch (RuntimeException e) { System.out.println("Rejected: " + e.getMessage()); }
        }

        AtomicInteger wins = new AtomicInteger(), losses = new AtomicInteger();
        ExecutorService pool = Executors.newFixedThreadPool(8);
        List<Future<?>> futures = new ArrayList<>();
        for (int i = 0; i < 50; i++) {
            String user = "user" + i;
            futures.add(pool.submit(() -> {
                try { show.book(user, "A1"); wins.incrementAndGet(); }
                catch (IllegalStateException e) { losses.incrementAndGet(); }
            }));
        }
        for (Future<?> f : futures) f.get();
        pool.shutdown();
        System.out.println("50 users raced for A1: wins=" + wins + ", losses=" + losses);
        System.out.println("Total seats booked: " + show.bookedCount());
    }
}
```

```output
Booking[user=kiran, seatId=P1, amount=380]
Rejected: P1 already booked
Rejected: Unknown seat Z9
50 users raced for A1: wins=1, losses=49
Total seats booked: 2
```

Without `synchronized`, the check (`containsKey`) and the act (`put`) could interleave across threads, and two users could both "win" A1. Saying that out loud, and explaining why the lock is per `Show` rather than global (different shows do not block each other), is the concurrency signal.

> **Watch out:** The in-memory lock only protects one JVM. If the interviewer asks "what if there are two app servers?", the honest answer is that the guarantee must move to the database: a unique constraint on (show, seat) or a row lock. Mention it in one sentence; do not derail into high level design.

The `WithConvenienceFee` class is also worth a second look. It wraps another `PricingPolicy` instead of copying its logic, so a later "festival discount" can wrap the same base. Interviewers notice when a follow-up is absorbed by composition rather than by editing existing classes.

## Diagram

```mermaid
classDiagram
    class Show {
        -seats Map
        -bookings Map
        +book(user, seatId) Booking
        +bookedCount() int
    }
    class Seat {
        +id() String
        +type() SeatType
    }
    class SeatType {
        <<enumeration>>
        REGULAR
        PREMIUM
    }
    class Booking {
        -user String
        -seatId String
        -amount int
        +toString() String
    }
    class PricingPolicy {
        <<interface>>
        +price(seat) int
    }
    class BasePricing
    class WithConvenienceFee {
        -inner PricingPolicy
        -fee int
    }
    Show "1" o-- "many" Seat
    Show "1" *-- "many" Booking
    Show --> PricingPolicy
    Seat --> SeatType
    PricingPolicy <|.. BasePricing
    PricingPolicy <|.. WithConvenienceFee
    WithConvenienceFee --> PricingPolicy
```

`Show` owns the booking rule and its lock, pricing sits behind an interface, and the convenience fee is a policy that wraps another policy.

## When to use it and when not to

Use the rubric to plan your hour, not as a checklist to recite.

| Do | Do not |
|---|---|
| Spend the first 5 to 8 minutes on requirements and say your assumptions | Ask twenty questions and leave no time to design |
| Raise concurrency and failure where shared state exists | Force threading into a problem that is clearly single-user |
| Explain trade-offs in one or two sentences | Lecture on every pattern you know |
| Accept hints and adjust visibly | Defend a weak choice after the interviewer pushes back twice |

The trade-off is breadth versus depth. Touching every signal briefly beats perfecting one and skipping the rest, but each signal should be shown with substance, not name-dropping. Twenty minutes on a flawless class diagram with no code typically scores lower than a decent diagram, a working core and two handled edge cases.

## Real-world usage

The concrete techniques that earn the correctness and concurrency signals are the same ones production systems use:

- **Database unique constraints:** a unique index on (show_id, seat_id) is how booking systems guarantee "one booking per seat" across many application servers.
- **Optimistic locking over JDBC:** keep a `version` column and run `UPDATE ... SET ..., version = version + 1 WHERE id = ? AND version = ?`; if `executeUpdate()` returns 0, another request changed the row first and this one must retry or fail.
- **Pessimistic locking over JDBC:** inside a transaction (`connection.setAutoCommit(false)`), `SELECT ... FOR UPDATE` locks the row until `commit()` or `rollback()`.
- **`ConcurrentHashMap.putIfAbsent`:** an atomic alternative to a `synchronized` method when the whole rule is "insert only if absent".
- **`java.time.Clock`:** injecting a `Clock` (and using `Clock.fixed` in tests) is the standard way to make time-based rules such as hold expiry deterministic and testable.

## In an LLD interview

- **BookMyShow:** the scored moments are the seat-status model per show, the hold-then-confirm flow, and the race when two users pick the same seat.
- **Splitwise:** correctness signals come from validating that exact or percentage splits add up to the expense amount, and from rounding rules for amounts that do not divide evenly.
- **Elevator system:** the modelling signal is separating `Elevator` state from the `Scheduler` decision; the follow-up "add a VIP floor priority" tests whether the scheduler is pluggable.

**What to say:** "Let me start with the use cases and assumptions so we agree on scope. I will then model the entities, place each rule in one class, and code the core flow with its error cases. Where state is shared, such as two users booking one seat, I will make the check and the write atomic and explain the lock scope. When you add requirements, I will show where each one plugs in."

**Red flags interviewers notice:**

- Long silence while drawing, followed by a finished diagram with no reasoning.
- "I would use Singleton and Factory here" with no stated reason.
- A follow-up that forces the candidate to restructure most classes.
- Defending a choice after two hints instead of adjusting.

## Common mistakes

- **Silent design.** Interviewers can only score what they hear. Fix: think aloud about why `Show` or `Booking` exists.
- **Only the happy path.** Fix: reject unknown seats and double bookings, and show the rejections in the demo.
- **Pattern bingo.** Listing Singleton, Factory and Observer without a reason lowers the judgment score. Fix: tie each pattern to a change it absorbs; see [Choosing Design Patterns](#choosing-design-patterns).
- **Global locks without reasoning.** One static lock is correct but serialises everything. Fix: lock per show or per seat, and say why.
- **Rewriting on every follow-up.** Fix: build obvious variation points (pricing, assignment, notification) early.
- **Ignoring time.** Ending with no code in a round that expected code is often a downgrade. Fix: timebox requirements and modelling.

## Interview questions

**Q: What do interviewers evaluate in an LLD round?**
Typically requirement clarification, entity modelling, responsibility assignment, extensibility, correctness and edge cases, code quality, concurrency awareness and communication. The exact rubric varies by company but these themes are common.

**Q: How do follow-up questions affect evaluation?**
They test extensibility and adaptability. A design that absorbs a new requirement with a small, local change scores well; one that needs a large rewrite shows the original abstractions were wrong.

**Q: How much does code quality matter compared with the design?**
In rounds that require code, it matters a lot: names, method size, clear layering and immutability are visible signals. In pure discussion rounds, the model and reasoning dominate, but the signatures you write are still judged.

**Q: How do you show concurrency awareness without overdoing it?**
Identify the shared mutable state and the operation that must be atomic, such as checking and booking a seat, and protect exactly that. Mention the persistence-level equivalent briefly, then move on.

**Q: Does the level of the role change the bar?**
Yes. Senior candidates are expected to drive scoping, raise failure and concurrency issues unprompted, and discuss trade-offs such as optimistic versus pessimistic locking. Junior candidates are judged more on a sound model and correct code.

**Q: What is the fastest way to lose points?**
Starting to design without clarifying requirements, staying silent, and ending without a working core flow. Each removes a whole category of signal.

**Q: How should you respond when the interviewer points out a flaw?**
Acknowledge it, explain the consequence briefly, and fix it in the design or code. Adapting to a hint is itself a positive signal; arguing a weak point repeatedly is one of the clearest negative ones.

**Q: Follow-up: why lock per `Show` instead of using one global lock for all bookings?**
Bookings for different shows never conflict, so a global lock would make unrelated users wait for each other and cap throughput. A per-show lock keeps correctness where conflicts are possible and allows parallelism elsewhere. If one show were extremely hot, you could go further and lock per seat.

**Q: Follow-up: the interviewer adds "seats are held for five minutes during payment". What changes in your design?**
A seat now has a state (free, held, booked) with an expiry time, so `Show` gains `hold()` and `confirm()` methods and checks expiry against an injected `Clock`. Pricing and the `Booking` class are untouched. The race moves from "book" to "hold", and the same atomicity argument applies.

## Practice

Extend the booking example with seat holds. `hold(user, seatId, nowMinute)` reserves a free seat for five minutes; `confirm(user, seatId, nowMinute)` turns the hold into a booking only if the same user holds it and the hold has not expired. An expired hold must make the seat available again to anyone. Use an injectable notion of time so the demo is deterministic, and show a successful confirm, a confirm by the wrong user, and a confirm after expiry.

**Hint:** Store a small immutable `Hold` object (user, expiry minute) per seat, and treat an expired hold as if the seat were free.

<details>
<summary>Show solution</summary>

Time is passed in as a minute number, which plays the role of an injected `Clock`. All rules about holds, owners and expiry live in `Show`, and the methods are `synchronized` for the same reason as `book()`.

```java
import java.util.*;

final class Hold {
    private final String user;
    private final int expiresAt;
    Hold(String user, int expiresAt) { this.user = user; this.expiresAt = expiresAt; }
    String user() { return user; }
    int expiresAt() { return expiresAt; }
}

class Show {
    static final int HOLD_MINUTES = 5;
    private final Set<String> seats;
    private final Map<String, Hold> holds = new HashMap<>();
    private final Map<String, String> booked = new HashMap<>();   // seat -> user

    Show(Set<String> seats) { this.seats = new HashSet<>(seats); }

    synchronized void hold(String user, String seat, int now) {
        if (!seats.contains(seat)) throw new IllegalArgumentException("Unknown seat " + seat);
        if (booked.containsKey(seat)) throw new IllegalStateException(seat + " is booked");
        Hold h = holds.get(seat);
        if (h != null && h.expiresAt() > now) throw new IllegalStateException(seat + " is held by " + h.user());
        holds.put(seat, new Hold(user, now + HOLD_MINUTES));
    }

    synchronized void confirm(String user, String seat, int now) {
        Hold h = holds.get(seat);
        if (h == null || !h.user().equals(user)) throw new IllegalStateException(user + " holds no lock on " + seat);
        if (h.expiresAt() <= now) {
            holds.remove(seat);
            throw new IllegalStateException("hold on " + seat + " expired");
        }
        holds.remove(seat);
        booked.put(seat, user);
    }

    synchronized Map<String, String> bookings() { return new TreeMap<>(booked); }
}

public class Main {
    static void attempt(String label, Runnable r) {
        try { r.run(); System.out.println(label + ": ok"); }
        catch (RuntimeException e) { System.out.println(label + ": " + e.getMessage()); }
    }

    public static void main(String[] args) {
        Show show = new Show(new HashSet<>(Arrays.asList("A1", "A2")));
        attempt("t=0 asha holds A1", () -> show.hold("asha", "A1", 0));
        attempt("t=1 bala holds A1", () -> show.hold("bala", "A1", 1));
        attempt("t=2 bala confirms A1", () -> show.confirm("bala", "A1", 2));
        attempt("t=3 asha confirms A1", () -> show.confirm("asha", "A1", 3));

        attempt("t=10 chen holds A2", () -> show.hold("chen", "A2", 10));
        attempt("t=16 chen confirms A2", () -> show.confirm("chen", "A2", 16));
        attempt("t=17 bala holds A2", () -> show.hold("bala", "A2", 17));
        attempt("t=18 bala confirms A2", () -> show.confirm("bala", "A2", 18));
        System.out.println("Bookings: " + show.bookings());
    }
}
```

```output
t=0 asha holds A1: ok
t=1 bala holds A1: A1 is held by asha
t=2 bala confirms A1: bala holds no lock on A1
t=3 asha confirms A1: ok
t=10 chen holds A2: ok
t=16 chen confirms A2: hold on A2 expired
t=17 bala holds A2: ok
t=18 bala confirms A2: ok
Bookings: {A1=asha, A2=bala}
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Rubric | Requirements, model, responsibilities, extensibility, correctness, quality, concurrency, communication |
| Evidence | Signals count only when said aloud or shown in code |
| Follow-ups | The extensibility test; small change equals strong signal |
| Edge cases | Unknown ids, duplicates, invalid transitions, expiry |
| Concurrency | Find check-then-act, make it atomic, justify lock scope |
| Level | Seniors are expected to drive, not just respond |
| Time | A working core beats a perfect diagram with no code |

## Quiz

```quiz
[
  {"q": "In the booking example, why is book() synchronized on the Show?", "options": ["So Java can print the booking", "To make the seat check and the booking one atomic step", "Because HashMap is slow", "To make the pricing policy faster"], "answer": 1, "why": "The race is between checking availability and recording the booking; one lock makes them atomic."},
  {"q": "An interviewer asks you to add a convenience fee. Which response shows the strongest extensibility signal?", "options": ["Edit every place where a price is computed", "Rewrite the Show class", "Add a fee field to the Seat class", "Wrap the existing PricingPolicy in a new policy class"], "answer": 3, "why": "Adding one class behind an existing interface shows the design absorbs change locally."},
  {"q": "Which behaviour most often lowers the communication score?", "options": ["Designing in silence and only presenting the result", "Stating assumptions before modelling", "Explaining a trade-off in two sentences", "Changing a choice after a good hint"], "answer": 0, "why": "Interviewers can only credit reasoning they hear, so silent work hides your signals."},
  {"q": "The app now runs on three servers. What still guarantees one booking per seat?", "options": ["The synchronized keyword on book()", "A static lock object", "A unique constraint or row lock in the shared database", "Making Booking immutable"], "answer": 2, "why": "A JVM lock protects one process only; the guarantee must live in the shared store."},
  {"q": "Why pass the current time into hold() and confirm() instead of reading the system clock inside them?", "options": ["System time is not available in Java", "It makes expiry rules deterministic and testable", "It is required for synchronized methods", "It makes the methods run faster"], "answer": 1, "why": "Injected time, like a java.time.Clock, lets tests and demos control exactly when a hold expires."}
]
```
