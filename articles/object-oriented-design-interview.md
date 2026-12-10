---
title: Object-Oriented Design Interview
importance: High
minutes: 20
summary: What the OOD round tests, how it is graded, which OOP ideas, relationships and patterns actually matter, and how to prepare for the classic problems.
---

> **In one line:** The object-oriented design (OOD) round checks whether you can turn a vague real-world prompt into a small set of classes with clear responsibilities, protected invariants and swappable rules, and then defend every choice out loud.

> **Analogy:** It is like an architect's interview where you are handed "design a small clinic" and a whiteboard. Nobody expects blueprints for the plumbing; they watch whether you ask who uses the building, put the walls in sensible places, and leave room for a second floor. The analogy breaks in one way: an architect rarely has to build a working room in 45 minutes, and in many OOD rounds you are expected to write running code for the core.

You get "Design a parking lot" and 45 minutes. One candidate starts typing `class ParkingLot` at once, writes a 200-line class with a `switch` on vehicle type, and is still debugging at the end. Another asks questions for five minutes, sketches eight classes, puts the two changing rules behind interfaces, codes the core, and answers "what if we add EV charging?" by adding one class. Both know Java equally well. Only the second passes, because the round measures design judgement made visible.

## The idea

### What the round is, and what it is not

An OOD round (also called an LLD or low-level design round) gives you a bounded system such as a parking lot, vending machine, elevator, chess game or expense splitter and asks you to design its classes, their relationships and the key behaviour. Depending on the company you produce a class diagram and signatures, or a runnable core in an IDE.

It differs from its neighbours in what is being optimised:

| Round | Main question | What a strong answer looks like |
|---|---|---|
| Data structures and algorithms | Is this the fastest correct algorithm? | Tight complexity, correct edge cases, one function |
| OOD / LLD | Are the responsibilities in the right places, and can this change safely? | Small cohesive classes, interfaces at the volatile points, readable code |
| System design (HLD) | How does this scale across machines? | Services, storage, caching, queues, trade-offs at scale |

Nothing needs to be clever. An `ArrayList` scan is fine if you say when you would replace it. What fails is a design where a new rule means editing five classes.

### The evaluation signals

Interviewers usually score six things, whether or not their rubric uses these exact words:

1. **Requirement clarification.** Did you find the real scope (gates, vehicle types, payment timing) and state assumptions, or did you guess silently?
2. **Object modelling.** Are the classes the right nouns, with behaviour living next to the data it protects?
3. **Pattern judgement.** Did you use a pattern where a rule varies, and avoid one where it would only add ceremony?
4. **Code quality.** Names, small methods, immutability where it costs nothing, no god class.
5. **Edge cases and concurrency.** Full lot, double exit, two threads on one resource.
6. **Communication.** Did you narrate trade-offs and react well when the interviewer changed the requirements?

[How LLD is evaluated in interviews](#how-lld-is-evaluated-in-interviews) goes deeper.

> **Key insight:** The interviewer cannot read your mind, only your whiteboard and your words. A good decision you did not explain scores the same as no decision. Say "I'm making this an interface because pricing will change" every time.

### The four pillars, as they are used in designs

- **Encapsulation** is about invariants, not getters: "one vehicle per spot" is enforced by `Spot.tryOccupy`, not by callers checking a public flag.
- **Abstraction:** callers depend on what something does (`Notifier.send`), not how.
- **Inheritance** is for genuine "is-a" with shared behaviour, and is overused. Types that differ only in data are an enum.
- **Polymorphism** deletes `switch` statements: the fee rule or move rule is chosen by which object you hold.

### Relationships and the "if the owner dies" test

When you draw arrows, interviewers check that you know which kind you mean:

| Relationship | Meaning | Test | Example |
|---|---|---|---|
| Composition | Owner creates and controls the part's life | If the owner dies, does the part die too? Yes | Parking lot and its floors |
| Aggregation | Owner holds parts that exist independently | If the owner dies, does the part die? No | A team and its players |
| Association | Objects know each other, no ownership | Neither controls the other's life | A ticket and a vehicle |
| Inheritance | Subtype is substitutable for the supertype | Can every subtype honour the parent's contract? | `SmsNotifier` is a `ChannelNotifier` |

### Interface vs abstract class

Use an **interface** for a capability unrelated classes might share (`Notifier`, `PricingStrategy`); it has no state and a class may implement many. Use an **abstract class** when a family shares state or a fixed sequence of steps. They combine well: the interface is the type callers use, the abstract class an optional base. Java 8 added `default` methods to interfaces, which narrowed the gap for behaviour, but interfaces still cannot hold instance fields or constructors.

### SOLID as the grading checklist

Follow-ups test SOLID without naming it. "Add a weekend rate" tests the [Open/Closed Principle (OCP)](#open-closed-principle-ocp); "why does the lot compute fees?" tests Single Responsibility; "can a `Truck` go wherever a `Vehicle` can?" tests Liskov; "why does `Vehicle` have `charge()`?" tests Interface Segregation; "how do you test fees without waiting an hour?" tests Dependency Inversion (inject a `Clock`). Show each principle as a decision with a reason, not a definition.

### The handful of patterns that cover most problems

You do not need all 23 GoF patterns. Five cover most classic problems:

- **[State](#state):** an object whose allowed actions depend on its phase (vending machine: idle, has money, dispensing; ATM: card inserted, authenticated).
- **[Strategy](#strategy):** a rule that varies (pricing, spot allocation, split type, elevator dispatch).
- **Factory:** creating the right subtype from input (pieces from a board setup, vehicles from a type code).
- **Observer:** notify displays or users when something changes (free-spot board, order status).
- **Chain of Responsibility:** a request passed along handlers until one deals with it (ATM note dispensing by denomination, approval chains).

On Singleton: candidates reach for it by reflex ("there is only one lot"). Create one instance at startup and pass it through constructors instead; you keep "only one" without a hidden global that makes tests share state.

> **Interview tip:** When you name a pattern, name the class it lives in and the change it absorbs in the same sentence: "Pricing is a Strategy, `HourlyPricing` implements it, so a weekend rate is a new class." A pattern name on its own earns nothing.

### The classic problems and their shapes

Most prompts are one of a few shapes. Recognise the shape and the skeleton follows:

| Problem | Shape | Core idea |
|---|---|---|
| [Design a Parking Lot](#design-parking-lot) | Resource allocation | Composition hierarchy, Strategy for allocation and pricing, atomic claim |
| [Design a Vending Machine](#design-vending-machine) | State machine | State pattern, inventory, change making |
| [Design an ATM](#design-atm) | State machine plus transactions | Session states, dispense chain, rollback |
| [Design an Elevator System](#design-elevator-system) | Scheduling and simulation | Car states, dispatch Strategy, tick-based loop |
| [Design Chess](#design-chess) | Rules engine on a grid | Piece polymorphism, move validation, check detection |
| [Design Snake and Ladder](#design-snake-and-ladder) | Turn-based game loop | Board jumps, injectable dice, player queue |
| [Design Splitwise](#design-splitwise) | Ledger | Split Strategy, balances, debt simplification |

### How to prepare

Learn one method, such as the seven-step [Framework for the OOD Interview](#framework-for-the-ood-interview), and use it on every problem. Code each classic problem's core in plain Java against a timer, then answer three follow-ups by adding classes rather than editing them. Practise talking while you write, and keep a list of your own recurring mistakes to check before each mock.

## How it works in code

### Before: public data and trusting callers

Two desks share a public spot list, and the second one skips the check.

```java
import java.util.ArrayList;
import java.util.List;

// "Before": the data is public and every caller is trusted to follow the rules.
class Spot {
    public String id;
    public boolean occupied;
    public String plate;
    Spot(String id) { this.id = id; }
}

class EntryDesk {
    List<Spot> spots = new ArrayList<>();
    String park(String plate) {
        for (Spot s : spots) {
            if (!s.occupied) { s.occupied = true; s.plate = plate; return s.id; }
        }
        return "FULL";
    }
}

class ValetDesk {
    // A second team wrote this and forgot the occupied check.
    String parkVip(List<Spot> spots, String plate) {
        Spot s = spots.get(0);
        s.occupied = true;
        s.plate = plate;
        return s.id;
    }
}

public class Main {
    public static void main(String[] args) {
        EntryDesk entry = new EntryDesk();
        entry.spots.add(new Spot("A1"));
        entry.spots.add(new Spot("A2"));

        System.out.println("entry  : KA-01 -> " + entry.park("KA-01"));
        System.out.println("valet  : VIP-9 -> " + new ValetDesk().parkVip(entry.spots, "VIP-9"));
        System.out.println("entry  : KA-02 -> " + entry.park("KA-02"));
        System.out.println("entry  : KA-03 -> " + entry.park("KA-03"));
        System.out.println("A1 now holds " + entry.spots.get(0).plate + "; KA-01 has vanished from the system");
    }
}
```

```output
entry  : KA-01 -> A1
valet  : VIP-9 -> A1
entry  : KA-02 -> A2
entry  : KA-03 -> FULL
A1 now holds VIP-9; KA-01 has vanished from the system
```

No error: car `KA-01` just disappears. Every caller could break the invariant, so one did.

### After: guarded invariants, interface plus abstract class

The spot now owns its rule. Notification shows the interface-versus-abstract-class split: `Notifier` is the type the desk depends on; `ChannelNotifier` holds shared state (a sent counter) and the fixed steps (validate, prefix, deliver, count), leaving only `deliver` to subclasses.

```java
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

// Encapsulation: the spot guards its own invariant ("at most one vehicle").
class Spot {
    private final String id;
    private String plate;                       // null means free
    Spot(String id) { this.id = id; }
    String id() { return id; }
    synchronized boolean tryOccupy(String plate) {
        if (this.plate != null) return false;
        this.plate = plate;
        return true;
    }
    synchronized void release() { plate = null; }
}

// Interface: a capability with no shared code. Anything can be a Notifier.
interface Notifier {
    void send(String to, String message);
}

// Abstract class: shared skeleton and state for a family of notifiers.
abstract class ChannelNotifier implements Notifier {
    private int sent;
    public final void send(String to, String message) {      // fixed steps
        if (to == null || to.isEmpty()) throw new IllegalArgumentException("no recipient");
        deliver(to, "[ParkCo] " + message);
        sent++;
    }
    int sentCount() { return sent; }
    protected abstract void deliver(String to, String text); // the step that varies
}

class SmsNotifier extends ChannelNotifier {
    protected void deliver(String to, String text) { System.out.println("SMS   " + to + ": " + text); }
}

class EmailNotifier extends ChannelNotifier {
    protected void deliver(String to, String text) { System.out.println("EMAIL " + to + ": " + text); }
}

// Composition: the desk owns its spots. Association: it uses a Notifier it was given.
class EntryDesk {
    private final List<Spot> spots = new ArrayList<>();
    private final Notifier notifier;
    EntryDesk(int spotCount, Notifier notifier) {
        for (int i = 1; i <= spotCount; i++) spots.add(new Spot("A" + i));
        this.notifier = notifier;
    }
    List<Spot> spots() { return Collections.unmodifiableList(spots); }
    String park(String plate, String phone) {
        for (Spot s : spots) {
            if (s.tryOccupy(plate)) {
                notifier.send(phone, plate + " parked at " + s.id());
                return s.id();
            }
        }
        notifier.send(phone, "lot full, sorry");
        return "FULL";
    }
}

public class Main {
    public static void main(String[] args) {
        SmsNotifier sms = new SmsNotifier();
        EntryDesk entry = new EntryDesk(2, sms);

        entry.park("KA-01", "+91-90000-00001");
        Spot first = entry.spots().get(0);
        System.out.println("valet tries A1 directly: " + first.tryOccupy("VIP-9"));
        entry.park("KA-02", "+91-90000-00002");
        entry.park("KA-03", "+91-90000-00003");
        System.out.println("SMS sent: " + sms.sentCount());

        Notifier email = new EmailNotifier();
        new EntryDesk(1, email).park("KA-04", "ops@parkco.example");
        try {
            email.send("", "test");
        } catch (IllegalArgumentException e) {
            System.out.println("rejected: " + e.getMessage());
        }
    }
}
```

```output
SMS   +91-90000-00001: [ParkCo] KA-01 parked at A1
valet tries A1 directly: false
SMS   +91-90000-00002: [ParkCo] KA-02 parked at A2
SMS   +91-90000-00003: [ParkCo] lot full, sorry
SMS sent: 3
EMAIL ops@parkco.example: [ParkCo] KA-04 parked at A1
rejected: no recipient
```

The valet's direct attempt now gets `false` instead of silently overwriting a car. `EntryDesk` composes its spots (it creates them and exposes only a read-only view) and is associated with a `Notifier` it was handed, so swapping SMS for email needed no change to the desk. The `final send` in `ChannelNotifier` is Template Method: subclasses cannot skip validation.

> **Watch out:** Returning the internal `List<Spot>` directly would let callers `add` or `remove` spots behind the desk's back. `Collections.unmodifiableList` wraps the list in a read-only view; the spots themselves are still reachable, which is fine here because each spot guards itself.

## Diagram

```mermaid
classDiagram
    class Spot {
        -String id
        -String plate
        ~id() String
        ~tryOccupy(String plate) boolean
        ~release()
    }
    class Notifier {
        <<interface>>
        +send(String to, String message)
    }
    class ChannelNotifier {
        <<abstract>>
        -int sent
        +send(String to, String message)
        ~sentCount() int
        #deliver(String to, String text)
    }
    class SmsNotifier {
        #deliver(String to, String text)
    }
    class EmailNotifier {
        #deliver(String to, String text)
    }
    class EntryDesk {
        -List~Spot~ spots
        -Notifier notifier
        ~spots() List~Spot~
        ~park(String plate, String phone) String
    }
    EntryDesk *-- Spot : owns
    EntryDesk --> Notifier : uses
    Notifier <|.. ChannelNotifier
    ChannelNotifier <|-- SmsNotifier
    ChannelNotifier <|-- EmailNotifier
```

The desk owns its spots (composition) and depends only on the `Notifier` interface; the abstract `ChannelNotifier` sits between the interface and the concrete channels to share the fixed sending steps.

## When to use it and when not to

| Reach for OOD structure when | Keep it simple when |
|---|---|
| A rule is named in the prompt as variable (pricing, dispatch, split type) | There is exactly one rule and no hint it will change |
| An object has a lifecycle with phases (machine states, ATM session) | A boolean flag covers the only two phases |
| Many callers touch the same data and an invariant must hold | Data is read-only or confined to one method |
| The interviewer asks for follow-ups you can absorb with new classes | Time is nearly up and the core does not run yet |

An interface with one implementation costs one extra type: worth it for `PricingStrategy`, not for `SpotIdGenerator`. When in doubt, say "I'd keep this concrete and extract an interface when a second variant appears".

## Real-world usage

- `java.util.List` with `java.util.AbstractList`: the interface is the type everyone codes against; the abstract class is a skeletal implementation a new list completes with a few methods.
- `java.util.Comparator` passed to `Collections.sort` or `TreeMap` is Strategy: the ordering algorithm is fixed, the comparison rule plugged in.
- `java.beans.PropertyChangeSupport` with `PropertyChangeListener` is Observer: listeners are told when a bean property changes.
- `java.time.Clock` (Java 8) lets time be injected; `Clock.fixed(...)` makes time-dependent code deterministic in tests.
- `Collections.unmodifiableList` exposes an internal collection without letting callers change it: encapsulation at the API boundary.

## In an LLD interview

How the six signals show up in three classic problems:

- **Parking lot:** modelling (lot composes floors, floors compose spots), Strategy for allocation and pricing, and concurrency on one method, the atomic spot claim.
- **Vending machine:** pattern judgement. State (idle, has money, dispensing, sold out) should handle "coin inserted while dispensing", not a growing `if` chain.
- **Splitwise:** code quality and edges. Money as `long` cents, a deterministic home for the leftover cent, a Strategy per split type.

**What to say:** "Before I design anything, let me confirm scope: which vehicle types, how many gates, when payment happens. I'll keep entities small and put each rule that might change behind an interface, so new requirements become new classes. Shared mutable state will live inside the object that owns it, behind one method I can make atomic. I'll code the core flow first and then we can extend it."

**Red flags interviewers notice:**

- Coding before asking a single question, or asking questions and then ignoring the answers.
- A `Manager` or `System` class that does everything while the other classes are data holders.
- Patterns named without a reason, or a Singleton for every service.
- No failure path: the demo only shows the happy case.

## Common mistakes

- **Starting with code.** Fix: spend the first five minutes on requirements and say your assumptions aloud.
- **Anemic classes plus one god class.** Fix: move behaviour next to the data it protects; `Spot.tryOccupy`, not `LotManager.occupy(spot)`.
- **Inheritance for type codes** (`Car extends Vehicle` with empty bodies). Fix: an enum until the types differ in behaviour.
- **Pattern stuffing.** Five patterns in a vending machine is a red flag. Fix: one or two patterns, each tied to a named change it absorbs.
- **Ignoring concurrency until asked.** Fix: name the one contention point yourself (a spot, an account balance) and say how you protect it.
- **Hard-wired time and randomness.** Fix: inject `Clock` and a seeded `Random` (or a `Dice` interface) so the demo is deterministic.

## Interview questions

**Q: How is an OOD round different from a system design round?**
OOD is about classes inside one process; system design is about services, storage and scale across machines. A parking lot in OOD is `Spot.tryOccupy`; in system design it is a reservation service with a database.

**Q: When would you choose an abstract class over an interface?**
When implementations share state or fixed steps that subclasses must not skip, as `ChannelNotifier` shares a counter and validation. Without shared state, an interface is better because a class can implement many. Often you use both: interface as the public type, abstract class as an optional base.

**Q: How do you decide between composition and aggregation on a diagram?**
Ask whether the part can exist without the owner. Spots do not exist without their floor (composition); an injected strategy can be shared or replaced (aggregation). If neither owns the other, as with a ticket and a vehicle, it is association.

**Q: Which patterns would you expect to need in most OOD problems?**
Strategy wherever a rule varies and State wherever allowed actions depend on a phase cover most problems; Factory, Observer and Chain of Responsibility come next. Two patterns used well beat five named.

**Q: Why do many interviewers dislike Singleton in OOD answers?**
It creates hidden global state, couples callers to one concrete class, and makes tests interfere with each other. One instance created at startup and passed through constructors gives the same guarantee with explicit dependencies.

**Q: What does encapsulation mean in a design, beyond private fields?**
The object enforces its own invariants. A private field with a public setter for `occupied` is not encapsulated; a `tryOccupy` that checks and sets in one step, refusing when taken, is.

**Q: Follow-up: the interviewer adds a new requirement after you have coded the core. What do you do?**
Restate it, say which class changes and which do not, and make it an addition where possible: a new strategy, a decorator, a new state. If an existing class must change, say why the seam was not enough; that is the extensibility signal being scored.

**Q: Follow-up: you are running out of time and the code does not compile yet. What should you prioritise?**
Get the main flow working end to end with one implementation of each interface, stub the rest with clear comments, and explain them. A running core with named gaps beats a complete but broken design.

## Practice

Model a small library. The library owns its book copies; members exist independently. A loan links one member and one copy. A copy is lent to one member at a time, a member holds at most two loans, and the late-fine rule (5 per day after 14 days) must be replaceable without editing the library class. Show a loan, both refusals and a return with a fine.

**Hint:** Put "only one loan per copy" inside `BookCopy`, "at most two loans" inside `Member`, and the fine behind a `FinePolicy` interface.

<details>
<summary>Show solution</summary>

`Library` creates `BookCopy` objects itself (composition) but only receives `Member` objects as parameters and never stores them, so members live independently, and `Loan` is the association between a member and a copy. Each invariant lives in the class that owns the data, and `lend` checks the copy before touching the member so a failure leaves nothing half-updated. The fine is a Strategy.

```java
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

class BookCopy {                                   // composed: lives and dies with the Library
    private final String barcode;
    private final String title;
    private Loan currentLoan;
    BookCopy(String barcode, String title) { this.barcode = barcode; this.title = title; }
    String barcode() { return barcode; }
    String title() { return title; }
    boolean isAvailable() { return currentLoan == null; }
    void attach(Loan loan) {
        if (currentLoan != null) throw new IllegalStateException(barcode + " is already lent");
        currentLoan = loan;
    }
    void detach() { currentLoan = null; }
}

class Member {                                     // independent: exists outside the Library
    static final int MAX_LOANS = 2;
    private final String name;
    private final List<Loan> loans = new ArrayList<>();
    Member(String name) { this.name = name; }
    String name() { return name; }
    boolean canBorrow() { return loans.size() < MAX_LOANS; }
    void add(Loan loan) { loans.add(loan); }
    void remove(Loan loan) { loans.remove(loan); }
}

final class Loan {                                 // association between a Member and a BookCopy
    final Member member;
    final BookCopy copy;
    final int dueDay;
    Loan(Member member, BookCopy copy, int dueDay) { this.member = member; this.copy = copy; this.dueDay = dueDay; }
}

interface FinePolicy { long fine(Loan loan, int returnDay); }

class PerDayFine implements FinePolicy {
    private final long perDay;
    PerDayFine(long perDay) { this.perDay = perDay; }
    public long fine(Loan loan, int returnDay) { return Math.max(0, returnDay - loan.dueDay) * perDay; }
}

class Library {
    private final Map<String, BookCopy> copies = new LinkedHashMap<>();
    private final FinePolicy finePolicy;
    Library(FinePolicy finePolicy) { this.finePolicy = finePolicy; }
    void addCopy(String barcode, String title) { copies.put(barcode, new BookCopy(barcode, title)); }

    Loan lend(Member m, String barcode, int today) {
        BookCopy copy = copies.get(barcode);
        if (copy == null) throw new IllegalArgumentException("no copy " + barcode);
        if (!m.canBorrow()) throw new IllegalStateException(m.name() + " has reached the loan limit");
        Loan loan = new Loan(m, copy, today + 14);
        copy.attach(loan);                         // throws if already lent, before we touch the member
        m.add(loan);
        return loan;
    }

    long giveBack(Loan loan, int today) {
        loan.copy.detach();
        loan.member.remove(loan);
        return finePolicy.fine(loan, today);
    }
}

public class Main {
    public static void main(String[] args) {
        Library lib = new Library(new PerDayFine(5));
        lib.addCopy("B1", "Clean Architecture");
        lib.addCopy("B2", "Effective Java");
        lib.addCopy("B3", "Refactoring");
        Member asha = new Member("Asha");
        Member ravi = new Member("Ravi");

        Loan l1 = lib.lend(asha, "B1", 1);
        Loan l2 = lib.lend(asha, "B2", 1);
        System.out.println("Asha borrowed " + l1.copy.title() + " and " + l2.copy.title());
        try { lib.lend(asha, "B3", 2); } catch (IllegalStateException e) { System.out.println("refused: " + e.getMessage()); }
        try { lib.lend(ravi, "B1", 2); } catch (IllegalStateException e) { System.out.println("refused: " + e.getMessage()); }

        System.out.println("B1 returned on day 15, fine " + lib.giveBack(l1, 15));
        Loan l3 = lib.lend(ravi, "B1", 16);
        System.out.println("Ravi borrowed " + l3.copy.title() + ", due day " + l3.dueDay);
        System.out.println("B2 returned on day 20, fine " + lib.giveBack(l2, 20));
    }
}
```

```output
Asha borrowed Clean Architecture and Effective Java
refused: Asha has reached the loan limit
refused: B1 is already lent
B1 returned on day 15, fine 0
Ravi borrowed Clean Architecture, due day 30
B2 returned on day 20, fine 25
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| What is tested | Clarify, model, pick patterns, write clean code, handle edges, communicate |
| Encapsulation | The object enforces its own invariant through one method |
| Relationship test | If the owner dies and the part dies too, it is composition |
| Interface vs abstract | Capability with no state vs shared state and fixed steps |
| Core patterns | State, Strategy, Factory, Observer, Chain of Responsibility |
| Singleton | Prefer one instance passed in through constructors |
| SOLID | Show it as decisions with reasons, not definitions |
| Testability | Inject time and randomness so output is deterministic |

## Quiz

```quiz
[
  {"q": "What does the OOD round mainly evaluate?", "options": ["Asymptotic complexity of one algorithm", "Placement of responsibilities and how safely the design absorbs change", "Choice of databases and caches", "Knowledge of framework annotations"], "answer": 1, "why": "OOD is about classes, relationships and extensibility inside one process, not algorithms or distributed scale."},
  {"q": "A Team holds Player objects that existed before the team and remain after it is disbanded. Which relationship is this?", "options": ["Composition", "Inheritance", "Realization", "Aggregation"], "answer": 3, "why": "The parts outlive the owner, which is aggregation."},
  {"q": "Which change best fixes a public boolean occupied field that callers set directly?", "options": ["A tryOccupy method on the spot that checks and sets in one step", "Making the field static", "Adding a comment asking callers to check first", "Moving the field to a manager class"], "answer": 0, "why": "The invariant must be enforced by the object that owns the data."},
  {"q": "The interviewer says pricing will change often. What is the strongest response?", "options": ["Add a switch on pricing mode to the lot class", "Make ParkingLot a Singleton", "Put pricing behind a strategy interface with one class per rule", "Store prices in public static fields"], "answer": 2, "why": "A strategy interface turns each new rule into a new class without editing the lot."},
  {"q": "Why is injecting a Clock a good sign in an OOD answer?", "options": ["Clock is faster than System.currentTimeMillis", "It makes time-dependent logic deterministic and testable", "It is required to use Instant", "It removes the need for any tests"], "answer": 1, "why": "Injected time lets tests and demos control elapsed time exactly."}
]
```
