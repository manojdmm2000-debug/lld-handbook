---
title: KISS (Keep It Simple, Stupid)
importance: High
minutes: 15
summary: How to choose the simplest design that meets today’s requirements, recognise accidental complexity, and defend simple code in an interview.
---

> **In one line:** Prefer the simplest solution that correctly meets the requirements, because simple code is easier to read, test, debug and change.

> **Analogy:** A good kitchen knife beats a forty-function gadget for nearly every cooking task: you can see how it works, anyone can use it, and nothing breaks inside it. The analogy breaks at scale: a restaurant that slices ten thousand onions a day really does need a machine, just as some software problems genuinely need more machinery.

A movie ticket app needs to price a seat: recliners cost more, matinee shows are cheaper, and students get a discount. A developer, worried that "rules might get complicated later", builds a tiny rule engine with prioritised predicates, a registry and a reduce step. It works, but when the cinema asks "why did this recliner ticket cost 250?", nobody can answer without a debugger. Three `if` statements would have done the same job and explained themselves. KISS is the habit of reaching for those three `if` statements first, and adding machinery only when a real requirement pays for it.

## The idea

The phrase is usually credited to Kelly Johnson, an aircraft engineer at Lockheed's Skunk Works, who wanted jets that an ordinary mechanic could repair in the field with basic tools. In software it means the same thing: design so that an ordinary teammate, on a bad day, can understand and fix the code.

### Essential versus accidental complexity

It helps to separate two kinds of complexity, a distinction from Fred Brooks's essay "No Silver Bullet" (1986):

| Term | Meaning | Example |
|---|---|---|
| Essential complexity | Comes from the problem itself; you cannot remove it | Tax rules really do differ by region |
| Accidental complexity | Added by our solution; it can be removed | A plugin framework for three fixed discount rules |
| Simple | Few concepts, few interleaved parts, obvious flow | A method with three clear conditions |
| Easy | Familiar to you right now | Copying a pattern you used last week, even if it is heavy |
| Clever | Short or surprising, needs a puzzle-solver to read | Nested ternaries inside a stream reduce |

KISS targets accidental complexity. Essential complexity cannot be wished away; the job is to express it as plainly as possible. A tax module for twenty countries will have twenty sets of rules, and the simple version is the one where each country's rules are easy to find, not the one that pretends they are all the same.

### Simple is not easy, short or naive

Rich Hickey's talk "Simple Made Easy" draws a useful line: *simple* is about how many things are tangled together, while *easy* is about how close something is to what you already know. A heavy framework can be easy for a team that uses it daily and still be far from simple. A short line of code can be clever and still be hard to read.

Simple also does not mean naive. A simple design still validates input, handles errors and has clear names. It just avoids moving parts that the problem does not ask for.

> **Key insight:** The measure of simplicity is how many concepts a reader must hold in their head to predict what the code will do. Fewer files, fewer indirections and visible ordering usually beat fewer lines.

### Signs a design is not simple

- You need a diagram to explain a feature that has two cases.
- A reader has to jump through four files to find one rule.
- Configuration, reflection or generics appear where a plain method call would work.
- Behaviour depends on ordering hidden in priority numbers, annotations or registration order.
- The explanation starts with "it is flexible, so later we could...".

### Relation to neighbouring principles

[YAGNI](#yagni-you-arent-gonna-need-it) removes things you do not need yet; KISS keeps what you do need plain. [DRY](#dry-dont-repeat-yourself) can push against KISS when removing a repeat needs a complex abstraction; in that case two clear copies may be the simpler design. The [Principle of Least Astonishment](#principle-of-least-astonishment) is close kin: simple code rarely surprises its readers.

## How it works in code

First, the "flexible" version. Every rule is an object in a list, sorted by priority, and the final price is produced by folding the rules over the base price.

```java
import java.util.*;
import java.util.function.*;

public class Main {
    public static void main(String[] args) {
        PricingEngine engine = new PricingEngine();
        engine.register(new Rule(10, t -> t.seat().equals("RECLINER"), p -> p + 150));
        engine.register(new Rule(20, Ticket::matinee, p -> p * 80 / 100));
        engine.register(new Rule(30, Ticket::student, p -> p - 30));
        engine.register(new Rule(40, t -> true, p -> Math.max(p, 100)));

        System.out.println(engine.price(new Ticket("REGULAR", false, false), 200));
        System.out.println(engine.price(new Ticket("RECLINER", true, true), 200));
        System.out.println(engine.price(new Ticket("REGULAR", true, true), 120));
    }
}

final class Ticket {
    private final String seat;
    private final boolean matinee, student;
    Ticket(String seat, boolean matinee, boolean student) { this.seat = seat; this.matinee = matinee; this.student = student; }
    String seat() { return seat; }
    boolean matinee() { return matinee; }
    boolean student() { return student; }
}

final class Rule {
    private final int priority;
    private final Predicate<Ticket> when;
    private final LongUnaryOperator apply;
    Rule(int priority, Predicate<Ticket> when, LongUnaryOperator apply) {
        this.priority = priority; this.when = when; this.apply = apply;
    }
    int priority() { return priority; }
    Predicate<Ticket> when() { return when; }
    LongUnaryOperator apply() { return apply; }
}

class PricingEngine {
    private final List<Rule> rules = new ArrayList<>();

    void register(Rule r) {
        rules.add(r);
        rules.sort(Comparator.comparingInt(Rule::priority));
    }

    long price(Ticket t, long base) {          // whole rupees
        return rules.stream()
                .filter(r -> r.when().test(t))
                .map(Rule::apply)
                .reduce(LongUnaryOperator.identity(), LongUnaryOperator::andThen)
                .applyAsLong(base);
    }
}
```

```output
200
250
100
```

Nothing here is wrong, but the order of rules matters (surcharge before discount, floor last) and that order is hidden in priority numbers. Swap 20 and 10 and recliner matinee tickets change price silently. The fourth rule, a minimum price, is easy to miss because it looks like every other rule. Here is the same behaviour written plainly.

```java
public class Main {
    public static void main(String[] args) {
        TicketPricer pricer = new TicketPricer();
        System.out.println(pricer.price(new Ticket(Seat.REGULAR, false, false), 200));
        System.out.println(pricer.price(new Ticket(Seat.RECLINER, true, true), 200));
        System.out.println(pricer.price(new Ticket(Seat.REGULAR, true, true), 120));
    }
}

enum Seat { REGULAR, RECLINER }

final class Ticket {
    private final Seat seat;
    private final boolean matinee, student;
    Ticket(Seat seat, boolean matinee, boolean student) { this.seat = seat; this.matinee = matinee; this.student = student; }
    Seat seat() { return seat; }
    boolean matinee() { return matinee; }
    boolean student() { return student; }
}

class TicketPricer {
    // all amounts in whole rupees
    private static final long RECLINER_SURCHARGE = 150;
    private static final long MATINEE_PERCENT = 80;
    private static final long STUDENT_DISCOUNT = 30;
    private static final long MINIMUM_PRICE = 100;

    long price(Ticket ticket, long basePrice) {
        long price = basePrice;
        if (ticket.seat() == Seat.RECLINER) {
            price += RECLINER_SURCHARGE;
        }
        if (ticket.matinee()) {
            price = price * MATINEE_PERCENT / 100;
        }
        if (ticket.student()) {
            price -= STUDENT_DISCOUNT;
        }
        return Math.max(price, MINIMUM_PRICE);
    }
}
```

```output
200
250
100
```

The output is identical. The second version reads top to bottom in the order the rules apply, names every number, and can be explained to a product manager line by line. A unit test failure points at one line. The `Seat` enum also removes the string comparison that a typo could break.

> **Interview tip:** If you choose the plain version, say what would make you change your mind: "If the cinema needs dozens of rules edited weekly by non-developers, I'd move to a rule table or engine." That turns "simple" from a shortcut into a reasoned decision.

### Simplicity at the design level

KISS applies to class design, not just methods. In an LLD interview, a parking lot with three vehicle types rarely needs an abstract factory, a visitor and an event bus. A clean `ParkingLot`, `Floor`, `Spot` and `Ticket` model with one pricing strategy usually scores better, because the interviewer can see that the core works and that you know where extension points belong. Add a pattern when a requirement asks for the flexibility it provides, as discussed in [Overengineering vs Good Design](#overengineering-vs-good-design).

> **Watch out:** KISS is not permission to skip what the problem needs. In concurrent code the simplest-looking version (an unsynchronised counter, a check-then-act on a map) is often the broken one. Simple means no unnecessary parts, not fewer necessary ones.

## Diagram

```mermaid
classDiagram
    class TicketPricer {
        -RECLINER_SURCHARGE$
        -MATINEE_PERCENT$
        -STUDENT_DISCOUNT$
        -MINIMUM_PRICE$
        ~price()
    }
    class Ticket {
        -seat
        -matinee
        -student
        ~seat()
        ~matinee()
        ~student()
    }
    class Seat {
        <<enumeration>>
        REGULAR
        RECLINER
    }
    TicketPricer ..> Ticket : prices
    Ticket --> Seat
```

The simple design is one pricer with named constants reading a plain immutable `Ticket` class; there is no registry, priority or rule object to trace.

## When to use it and when not to

| KISS fits well | Be careful |
|---|---|
| Most business logic: pricing, validation, workflows with a few cases | Hot paths where measured performance needs a smarter algorithm or data structure |
| Interview designs where clarity is being judged | Requirements that explicitly demand pluggability, such as third-party plugins |
| Prototypes and early product versions | Security code, where "simple" shortcuts such as hand-rolled crypto are dangerous |
| Code many people will maintain | Concurrency, where the simplest-looking code is often unsafe |

The trade-off: a simple design may need to be reworked when requirements grow. That is usually cheaper than carrying an unused framework from day one, because simple code is the easiest code to refactor. The danger sign in the other direction is a plain method that has grown to forty `if` statements; at that point the simplest design is a table or [Strategy](#strategy), and refusing to add one is no longer KISS.

## Real-world usage

- **Lambdas and `java.util.function`** (Java 8) replace a five-line anonymous inner class with one expression for single-method callbacks such as a `Comparator` or `Runnable`.
- **`Comparator.comparing(...).thenComparing(...)`** (Java 8) states a sort order in one readable line instead of a hand-written `compare` method full of branches.
- **`Map.getOrDefault`, `computeIfAbsent` and `merge`** (Java 8) replace check-then-put boilerplate for counters and grouping with a single call.
- **`Files.readAllLines` and `Files.write`** (`java.nio.file`, Java 7) read or write a whole small text file in one call instead of manual reader and stream handling.
- **try-with-resources** (Java 7) closes files and connections automatically, replacing nested `finally` blocks that were easy to get wrong.

## In an LLD interview

- **Parking lot**: pricing for three vehicle types and hourly rates fits in one `FeeCalculator` or a small enum-based table. A rules engine or plugin system for it is a classic over-build.
- **Elevator system**: start with a clear scheduling rule (serve requests in the current direction, then reverse) inside one `ElevatorController`. Mention smarter dispatch only as a follow-up.
- **Rate limiter**: a fixed-window or token-bucket counter per user in a map is a complete answer for a single node. Reach for distributed counters only when the interviewer adds multiple servers.

**What to say:** "I'll start with the simplest model that covers the stated requirements and get the main flow working end to end. Where I can see a likely change, like new vehicle types, I'll put a single seam such as an interface for pricing, but I won't build the variations until they're asked for. If you add a requirement that the simple version can't meet, I'll show where it plugs in."

**Red flags interviewers notice:**

- Four patterns in the first ten minutes before a single use case works.
- Generic type parameters, factories or registries with exactly one implementation.
- An explanation that needs "it's flexible so later we could..." more than once.
- The opposite extreme: one giant class with all logic inline, defended as "keeping it simple".

## Common mistakes

- **Confusing simple with short.** A one-line stream with three nested ternaries is shorter than five `if` statements but harder to read. Fix: prefer the version a new teammate can explain aloud.
- **Confusing simple with familiar.** Reaching for the same heavy layered template on every task is easy for you, not simple for the reader. Fix: size the structure to the problem.
- **Skipping necessary parts in the name of KISS.** Leaving out input validation or error handling is a bug, not simplicity. Fix: list the real requirements, including failure cases, before simplifying.
- **Hiding order-dependent logic.** Priorities, annotations or configuration that control execution order make behaviour invisible at the call site. Fix: make the order visible in straight-line code.
- **Generalising after one use case.** Making a class generic over `T` when only `Ticket` will ever pass through adds noise. Fix: use the concrete type until a second one appears.
- **Never revisiting a simple design.** A plain method that grows to dozens of branches is no longer simple. Fix: refactor to a table or strategy when the branches start changing independently.

## Interview questions

**Q: What is the difference between essential and accidental complexity?**
Essential complexity comes from the problem domain, like real business rules that have many cases. Accidental complexity is introduced by the solution, like extra layers, indirection or frameworks the problem does not need. KISS asks you to remove the accidental kind and represent the essential kind as clearly as possible.

**Q: Does KISS conflict with design patterns?**
Not inherently. A pattern is simple when it matches a real force in the problem, for example Strategy when pricing really varies by customer type. It is complexity when applied "just in case". The pattern should make the code easier to explain, not harder.

**Q: How would you show KISS in an LLD interview?**
Start with the core entities and the main use case working end to end, with clear names and few classes. Then mention where you would add an extension point if a stated requirement grew, rather than building it upfront. Interviewers value a design you can explain in two minutes.

**Q: Is a shorter solution always simpler?**
No. Simplicity is about how many concepts a reader must hold in their head. Dense code with clever tricks can be very short and still hard to understand, while slightly longer code with obvious steps is simpler.

**Q: What is the difference between simple and easy?**
Easy means familiar or close at hand; simple means few parts tangled together. A framework your team knows well may be easy but add many hidden interactions. KISS asks for simple, even when the easy option is more comfortable.

**Q: When does a simple solution stop being enough?**
When a real requirement cannot be met without growing it, such as rules that change daily and must be edited without a deploy, or a measured performance problem. At that point you add the smallest mechanism that solves the new need.

**Q: How does KISS relate to YAGNI?**
YAGNI says do not build features before they are needed; KISS says build what you do need in the plainest way. Following YAGNI removes speculative parts, and KISS keeps the remaining parts easy to read.

**Q: Follow-up: the interviewer says your if-based pricer will not scale to 50 rules. How do you respond?**
Agree that at 50 frequently changing rules the plain method stops being simple, and show the next step: a table of rules or one Strategy per pricing dimension, chosen by the type of change expected. Point out that the current code is easy to refactor into that shape precisely because it is plain and well tested.

**Q: Follow-up: is a single synchronized method on a shared counter "simpler" than an AtomicLong?**
Both are simple to read and both are correct; the choice is about contention and clarity of intent. What is not acceptable is the simplest-looking unsynchronised `count++`, which loses updates under concurrency. KISS never overrides correctness.

## Practice

A hospital appointment service must send one reminder per appointment. Use SMS if the patient has a phone number, otherwise email, and send nothing if the appointment starts in less than 60 minutes or the patient has no contact details. A teammate proposes a channel registry, a handler chain and a YAML file of rules. Write the simplest correct design and print what would be sent for four sample appointments.

**Hint:** Four rules in a fixed order are best expressed as four checks in that order.

<details>
<summary>Show solution</summary>

One small class with guard clauses covers every rule, keeps the priority (phone before email) visible, and returns `Optional.empty()` when no reminder applies. A chain or registry would only be worth it if channels were added often or configured at runtime, which the requirements do not say.

```java
import java.util.Arrays;
import java.util.List;
import java.util.Optional;

public class Main {
    public static void main(String[] args) {
        ReminderPlanner planner = new ReminderPlanner();
        List<Appointment> today = Arrays.asList(
                new Appointment("A-1", "Asha", "98450 11111", "asha@mail.test", 180),
                new Appointment("A-2", "Ben", null, "ben@mail.test", 240),
                new Appointment("A-3", "Chen", "98450 33333", null, 45),
                new Appointment("A-4", "Dev", null, null, 300));
        for (Appointment a : today) {
            System.out.println(a.id() + " -> " + planner.plan(a).orElse("no reminder"));
        }
    }
}

final class Appointment {
    private final String id, patient, phone, email;
    private final int minutesUntilStart;
    Appointment(String id, String patient, String phone, String email, int minutesUntilStart) {
        this.id = id; this.patient = patient; this.phone = phone; this.email = email;
        this.minutesUntilStart = minutesUntilStart;
    }
    String id() { return id; }
    String patient() { return patient; }
    String phone() { return phone; }
    String email() { return email; }
    int minutesUntilStart() { return minutesUntilStart; }
}

class ReminderPlanner {
    private static final int MIN_NOTICE_MINUTES = 60;

    Optional<String> plan(Appointment a) {
        if (a.minutesUntilStart() < MIN_NOTICE_MINUTES) {
            return Optional.empty();                       // too late to be useful
        }
        if (a.phone() != null) {
            return Optional.of("SMS to " + a.phone() + " for " + a.patient());
        }
        if (a.email() != null) {
            return Optional.of("Email to " + a.email() + " for " + a.patient());
        }
        return Optional.empty();                           // no way to reach the patient
    }
}
```

```output
A-1 -> SMS to 98450 11111 for Asha
A-2 -> Email to ben@mail.test for Ben
A-3 -> no reminder
A-4 -> no reminder
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Goal | Least accidental complexity that still meets requirements |
| Essential complexity | Cannot be removed; express it plainly |
| Simple is not | Short, clever, familiar or incomplete |
| Red flag | "It is flexible so that later we could..." |
| Order-dependent logic | Keep it visible in the code, not in priorities or config |
| Interview move | Core flow working first, name the seam you would add later |
| Limits | Never trade correctness, security or thread safety for simplicity |

## Quiz

```quiz
[
  {"q": "Which is an example of accidental complexity?", "options": ["Different tax rates for different countries", "A plugin registry for three fixed discount rules", "Validating that a seat number exists", "Handling a payment failure"], "answer": 1, "why": "The registry is added by the solution, not demanded by the problem."},
  {"q": "A teammate replaces five readable if statements with one nested-ternary stream. Under KISS this is:", "options": ["Better because it is shorter", "Better because streams are faster", "Required by functional programming", "Usually worse because it is harder to read"], "answer": 3, "why": "KISS measures how easily a reader understands code, not its length."},
  {"q": "When is it reasonable to add a rule engine for ticket pricing?", "options": ["When non-developers must change many rules often without a deploy", "As soon as there are two rules", "When the team wants to learn a new library", "Never, rule engines always violate KISS"], "answer": 0, "why": "A real requirement for runtime-editable rules makes the engine essential rather than accidental."},
  {"q": "What made the priority-based PricingEngine harder to reason about than the plain TicketPricer?", "options": ["It used lambdas", "The order rules apply in was hidden in priority numbers", "It produced different results", "It could not be unit tested"], "answer": 1, "why": "Both gave the same output, but the plain version shows the order directly in the code."},
  {"q": "A candidate leaves out thread safety in a shared rate-limiter counter, citing KISS. This is:", "options": ["Good KISS practice", "Fine for an interview", "A misuse: KISS removes unnecessary parts, never necessary ones", "Required by YAGNI"], "answer": 2, "why": "Correctness under concurrency is a real requirement, so dropping it is a bug, not simplicity."}
]
```
