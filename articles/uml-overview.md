---
title: UML Overview
importance: High
minutes: 19
summary: What UML is, its structural and behavioural diagram families, the notation that matters, and which few diagrams earn their place in an LLD round.
---

> **In one line:** UML (Unified Modeling Language) is a standard visual notation for describing the structure and behaviour of a software system, so that people can agree on a design before or alongside writing code.

> **Analogy:** UML is like the symbols on an architect's floor plan. Anyone trained to read plans knows that a thin arc is a door swing and a dashed line is something overhead, so two strangers can discuss a house without walking through it. The analogy breaks down in one place: a building is finished once, while software keeps changing, so a software diagram is only valuable while it still matches the code.

Picture a hospital asking for an appointment booking system. In a forty-five-minute interview you have to explain to someone you have never met which classes exist, who owns what, and what happens when two patients try to book the same 9:00 slot with the same doctor. Saying all of that out loud is slow and easy to misunderstand: "the service has the appointments" could mean it stores them, creates them, or merely looks them up. A box-and-arrow sketch that both of you read the same way settles it in two minutes. UML is the shared vocabulary for those sketches, and knowing a small, precise slice of it is one of the cheapest ways to look organised in an LLD round.

## The idea

UML was created in the mid-1990s at Rational Software, when Grady Booch, James Rumbaugh and Ivar Jacobson merged their competing notations. The Object Management Group (OMG) adopted it as a standard in 1997 and still maintains it; the current version is UML 2.5.1 (2017), and parts of it are also published as ISO/IEC 19505. The specification defines 14 diagram types. You do not need all 14. You need to know that they fall into two families, which members of each family pull their weight, and what the core symbols mean.

### Two families of diagrams

**Structural diagrams** describe what the system *is*: its parts and how they are connected. They show the static shape rather than what happens over time. A class diagram says "an `Appointment` always refers to one `Doctor`", which is true at every moment.

**Behavioural diagrams** describe what the system *does*: interactions, flows and changes over time. A subset of these, the **interaction diagrams** (sequence, communication, timing and interaction overview), focus on messages passed between objects.

| Family | Diagram | Answers the question | LLD interview value |
|---|---|---|---|
| Structural | [Class diagram](#class-diagram) | What types exist and how are they related? | Very high |
| Structural | [Object diagram](#object-diagram) | What does memory look like at one moment? | Low to medium |
| Structural | [Component diagram](#component-diagram) | Which modules exist and what interfaces join them? | Medium (closer to HLD) |
| Structural | Package, deployment, composite structure, profile | Code organisation, servers, internals of a class | Rare |
| Behavioural | [Use case diagram](#use-case-diagram) | Who uses the system and for what? | Medium (scoping) |
| Behavioural | [Sequence diagram](#sequence-diagram) | In what order do objects call each other? | High |
| Behavioural | [Activity diagram](#activity-diagram) | What is the step-by-step flow, with branches? | Medium |
| Behavioural | [State machine diagram](#state-diagram) | What states can one object be in, and what moves it? | High for stateful objects |
| Behavioural | Communication, timing, interaction overview | Variants of interaction views | Rare |

That table adds up to 14: seven structural (class, object, component, package, deployment, composite structure, profile) and seven behavioural (use case, activity, state machine, sequence, communication, timing, interaction overview). Interviewers rarely ask you to list them, but they do notice when a candidate calls a sequence diagram a "flow chart" or confuses an object diagram with a class diagram.

> **Key insight:** Structural diagrams answer "what must always be true?" and behavioural diagrams answer "what happens in this scenario?". If you are unsure which to draw, ask which of those two questions the interviewer is pushing on.

### One model, many views

A class diagram and a sequence diagram of the same system are two projections of one design. The class diagram says `AppointmentService` holds a list of `Appointment`; the sequence diagram shows `book()` calling `Doctor.isFree()` and then `Doctor.block()`. The two views must agree. Every message in a sequence diagram has to be a method on the receiver's class, and the sender has to be able to reach the receiver through a field, a parameter or a return value. When the views disagree, the design has a bug, and you found it without writing code. This cross-check is the most practical reason to draw two diagrams instead of one.

### Three levels of precision

Martin Fowler, in *UML Distilled*, describes three ways people use UML: **as a sketch** (informal, incomplete, for conversation), **as a blueprint** (complete enough that someone else can code from it), and **as a programming language** (Model Driven Architecture, where tools generate code from models). The third mode never became mainstream. Day-to-day engineering, and every interview, uses the first: correct, small and fast. A blueprint-level diagram with every getter listed is a sign of a candidate who does not know what to leave out.

There is a related distinction between **conceptual** and **implementation** perspectives. A conceptual class diagram in the first ten minutes shows domain ideas (Doctor, Slot, Appointment) and their relationships, without types or visibility. An implementation-level diagram later adds method signatures, interfaces and visibility. Saying which one you are drawing helps the interviewer judge it fairly.

### Notation you should recognise instantly

| Symbol | Meaning | Java shape |
|---|---|---|
| Solid line, hollow triangle head | Generalisation (inheritance) | `extends` |
| Dashed line, hollow triangle head | Realisation | `implements` |
| Solid line, plain or open arrow | Association | A stored field |
| Hollow diamond at the owner | Aggregation (shared part, independent lifetime) | Field set from outside |
| Filled diamond at the owner | Composition (owned part, same lifetime) | Part created and kept privately |
| Dashed line, open arrow | Dependency | Parameter, local variable, static call |
| `+` `-` `#` `~` before a member | public, private, protected, package | Access modifiers |
| `<<interface>>`, `<<enumeration>>` | Stereotype: a label that refines the box | `interface`, `enum` |

Multiplicities such as `1`, `0..1`, `*` and `1..*` at the ends of an association say how many objects take part. They matter more than people expect: `Appointment "*" --> "1" Doctor` tells the interviewer that a doctor has many appointments and an appointment has exactly one doctor, which immediately suggests where the "is this slot free?" check should live.

> **Watch out:** UML's own specification says the precise semantics of shared aggregation (the hollow diamond) vary by application area, and practitioners disagree on when to use it. Do not burn interview minutes defending a hollow diamond. Composition (filled diamond) is the one whose meaning is crisp: the part's lifetime is bound to the whole.

### How UML relates to neighbouring ideas

UML is notation, not a method. It does not tell you how to find classes; that is the job of [identifying entities](#identifying-entities) and [identifying relationships](#identifying-relationships). It also is not tied to Java: the same diagram can describe C++, C# or Kotlin code, though some details (Java has no multiple class inheritance, C++ does) change what a valid diagram looks like for a given language. Finally, informal "boxes and arrows" architecture diagrams and the C4 model are popular for high-level design; UML stays most useful at the low level, where its precise symbols for ownership and inheritance pay off.

## How it works in code

The point of UML in LLD is that every box and arrow maps to something concrete in code. Here is a tiny appointment booking program. Read it, then look at the two diagrams below and match each line of the diagram to a line of code.

```java
import java.util.*;

enum SlotStatus { FREE, BOOKED }

class Doctor {
    private final String name;
    private final Map<String, SlotStatus> slots = new LinkedHashMap<>();
    Doctor(String name, String... times) {
        this.name = name;
        for (String t : times) slots.put(t, SlotStatus.FREE);
    }
    String name() { return name; }
    boolean isFree(String time) { return slots.get(time) == SlotStatus.FREE; }
    void block(String time) { slots.put(time, SlotStatus.BOOKED); }
}

class Patient {
    private final String name;
    Patient(String name) { this.name = name; }
    String name() { return name; }
}

final class Appointment {                       // immutable: who, with whom, when
    private final Patient patient; private final Doctor doctor; private final String time;
    Appointment(Patient patient, Doctor doctor, String time) {
        this.patient = patient; this.doctor = doctor; this.time = time;
    }
    Patient patient() { return patient; }
    Doctor doctor() { return doctor; }
    String time() { return time; }
}

class AppointmentService {
    private final List<Appointment> booked = new ArrayList<>();
    Optional<Appointment> book(Patient p, Doctor d, String time) {
        if (!d.isFree(time)) return Optional.empty();
        d.block(time);
        Appointment a = new Appointment(p, d, time);
        booked.add(a);
        return Optional.of(a);
    }
    int count() { return booked.size(); }
}

public class Main {
    public static void main(String[] args) {
        Doctor rao = new Doctor("Dr. Rao", "09:00", "09:30");
        AppointmentService service = new AppointmentService();
        Patient asha = new Patient("Asha"), ben = new Patient("Ben");

        print(service.book(asha, rao, "09:00"), "Asha", "09:00");
        print(service.book(ben, rao, "09:00"), "Ben", "09:00");
        print(service.book(ben, rao, "09:30"), "Ben", "09:30");
        System.out.println("Total appointments: " + service.count());
    }
    static void print(Optional<Appointment> a, String who, String time) {
        System.out.println(who + " @ " + time + " -> "
            + a.map(x -> "booked with " + x.doctor().name()).orElse("slot taken"));
    }
}
```

```output
Asha @ 09:00 -> booked with Dr. Rao
Ben @ 09:00 -> slot taken
Ben @ 09:30 -> booked with Dr. Rao
Total appointments: 2
```

Mapping it to UML:

- Each class becomes a box. `SlotStatus` becomes a box with the `<<enumeration>>` stereotype.
- `Appointment` stores a `Patient` and a `Doctor`, so there are associations from `Appointment` to both, each with multiplicity 1 at the far end.
- `AppointmentService` creates `Appointment` objects and stores them in its private list, the only place they are kept (the caller gets a reference back to read, but the service controls creation and storage). That is composition.
- `book()` receives `Patient` and `Doctor` as parameters but does not store them, so the service *depends on* them rather than being associated with them.
- `Doctor` holds a map of `SlotStatus` values, an association to the enum.

> **Interview tip:** After drawing, point at one arrow and say which line of code it becomes ("this filled diamond is the private `booked` list"). It takes five seconds and proves the diagram is a design, not decoration.

## Diagram

The structural view of the code above:

```mermaid
classDiagram
    class AppointmentService {
        -List booked
        ~book(p, d, time) Optional
        ~count() int
    }
    class Appointment {
        -patient Patient
        -doctor Doctor
        -time String
        ~doctor() Doctor
    }
    class Doctor {
        -name String
        -slots Map
        ~isFree(time) boolean
        ~block(time)
    }
    class Patient {
        -name String
    }
    class SlotStatus {
        <<enumeration>>
        FREE
        BOOKED
    }
    AppointmentService "1" *-- "*" Appointment : creates
    Appointment "*" --> "1" Patient
    Appointment "*" --> "1" Doctor
    Doctor --> SlotStatus
    AppointmentService ..> Patient : uses
    AppointmentService ..> Doctor : uses
```

The class diagram shows the static shape: the service owns its appointments, each appointment points at exactly one patient and one doctor, and the service only borrows patients and doctors as parameters.

The behavioural view of the second call, where Ben asks for a slot that is already taken:

```mermaid
sequenceDiagram
    participant M as Main
    participant S as AppointmentService
    participant D as Doctor
    M->>S: book(ben, rao, "09:00")
    S->>D: isFree("09:00")
    D-->>S: false
    S-->>M: Optional.empty()
```

The sequence diagram shows the same design in motion, and makes it obvious that the "check then block" pair (`isFree` then `block`) would need a lock if two requests ran concurrently.

## When to use it and when not to

| Use UML when | Skip or shrink it when |
|---|---|
| You need agreement on classes and relationships before coding | The problem is a single algorithm (LRU, rate limiter) that code expresses better |
| A flow crosses three or more objects and order matters | You are in a machine-coding round where only running code is graded |
| An object has a lifecycle with rules (orders, payments, tickets) | The diagram would just restate getters and setters |
| You are onboarding someone onto an existing domain model | The design is changing every few minutes; a rough sketch is enough |
| A review needs to spot coupling or ownership problems | Nobody will maintain it and the code is already the clearest description |

Concrete trade-offs:

- **Cost of drift.** A diagram is cheap to change before code exists and expensive to keep in sync after. Teams that keep diagrams as text (Mermaid or PlantUML in the repository) can review them in pull requests, which slows drift; diagrams in a separate drawing tool usually rot within months.
- **Time in an interview.** A class diagram of six to ten classes takes about five minutes. Every extra diagram costs another five that could go to code or trade-offs, so draw a second one only for the riskiest flow or the most stateful object.
- **Precision versus speed.** Full multiplicities and visibility help when someone else will code from the diagram. In a live discussion, add them only where they change a decision.

## Real-world usage

- **Mermaid** diagrams render natively in GitHub and GitLab Markdown, so teams write `classDiagram` and `sequenceDiagram` blocks in READMEs and design docs that live next to the code.
- **PlantUML** turns plain-text descriptions into UML diagrams and is widely embedded in Confluence, IntelliJ IDEA (via plugin) and documentation builds, which makes diagrams diffable in version control.
- **IntelliJ IDEA Ultimate** can generate a class diagram from existing Java packages (Diagrams, Show Diagram), which engineers use to understand unfamiliar code rather than to design new code.
- **Enterprise modelling tools** such as Sparx Enterprise Architect and IBM Rhapsody are used in regulated and embedded domains (automotive, aerospace, defence), where models are formal deliverables and SysML, a UML profile, is common.
- **Design reviews and RFCs** at product companies routinely include one class or sequence diagram of the core change, drawn informally; this is the "UML as sketch" style that interviews mirror.

## In an LLD interview

UML is the medium for nearly every LLD problem, but which diagram earns its time depends on the problem:

- **Parking lot:** a class diagram is the main artefact. Interviewers look at whether `ParkingLot` composes `Floor`s, whether `Spot` has a type hierarchy or a `SpotType` enum, and whether `Ticket` associates with exactly one `Spot` and one `Vehicle`.
- **BookMyShow or hotel booking:** after the class diagram, a sequence diagram of `bookSeats()` shows the hold-then-pay flow and is where the concurrency question ("two users, same seat") lands.
- **Vending machine or elevator:** a [state diagram](#state-diagram) is often worth more than the class diagram, because the core design question is which operations are legal in which state.

**What to say:** "I'll start with a class diagram of the core entities, because that maps straight to code. I'll keep it conceptual first, just names and relationships, then add key methods once we agree on scope. After that I'll draw one sequence diagram for the booking flow, since that's where ordering and concurrency matter. I'll keep both small and make sure every message in the sequence diagram is a method on the class diagram."

**Red flags interviewers notice:**

- Spending fifteen minutes on notation before any class names are agreed.
- Filled diamonds everywhere, showing the candidate does not know when composition actually applies.
- A sequence diagram whose messages do not exist on the class diagram.
- Drawing a use case diagram for a problem whose requirements were already clear.

## Common mistakes

- **Trying to draw every diagram type.** Fix: a class diagram plus one sequence or state diagram covers almost every problem; add more only when asked.
- **Listing every getter and setter.** Fix: show fields and methods that carry design meaning, such as `book()` and `isFree()`; drop trivial accessors.
- **Composition for everything.** Fix: ask "does the part die with the whole?" A `Doctor` exists without any `Appointment`, so that link is an association.
- **Drawing a dependency as an association.** Fix: only a stored field is an association; a parameter or local variable is a dashed dependency.
- **Diagram and code drifting apart.** Fix: rename in both places at once, or keep the diagram as Mermaid text next to the code so changes show up in review.
- **Leaving out multiplicities that matter.** Fix: add `1`, `*` or `0..1` on any association where the count drives a rule, such as one active ticket per vehicle.
- **Treating UML as the goal.** Fix: a slightly informal but clear diagram beats a perfectly notated one that took fifteen minutes.

## Interview questions

**Q: What is the difference between structural and behavioural UML diagrams?**
Structural diagrams describe the static parts of a system and their relationships, such as classes, objects and components, rather than what happens over time (an object diagram freezes one moment of that structure). Behavioural diagrams describe what happens at runtime: interactions, flows and state changes. A class diagram is structural; sequence, activity and state machine diagrams are behavioural.

**Q: Which UML diagrams would you draw in a 45-minute LLD round?**
A class diagram for the core entities and relationships, because it maps directly to code. Then one behavioural diagram for the hardest part: a sequence diagram for a multi-object flow like booking, or a state diagram for an object with a lifecycle like an order. Anything more usually costs time better spent on code and trade-offs.

**Q: How do composition and aggregation differ in UML and in code?**
Both mean "whole has parts". In composition, drawn with a filled diamond, the whole creates and owns the part and the part does not outlive it, as with an order and its line items created inside the order. In aggregation, drawn with a hollow diamond, the part is passed in or shared and can exist independently, as with a team and its players.

**Q: What does a dashed line with a hollow triangle head mean?**
Realisation: a class implements an interface, which is `implements` in Java. A solid line with the same head is generalisation, which is `extends`. A dashed line with an open arrowhead (not a triangle) is a plain dependency.

**Q: How do you keep a class diagram and a sequence diagram consistent?**
Every message in the sequence diagram must be a method that exists on the receiving class, and the sender must be able to reach the receiver through a field, parameter or return value. Running that check takes a minute and often reveals a missing association or a method on the wrong class.

**Q: Is UML still relevant now that agile teams write less documentation?**
Heavy up-front blueprints are rare, but UML as a sketching language is very much alive in design reviews, RFCs and text-based tools like Mermaid and PlantUML. The value is a shared notation that removes ambiguity quickly, not the documentation itself.

**Q: What is the difference between a conceptual and an implementation class diagram?**
A conceptual diagram shows domain concepts and their relationships with no types, visibility or method signatures; it is for agreeing on the model. An implementation diagram adds interfaces, method signatures and visibility, and maps one to one with code. In an interview you usually start conceptual and refine.

**Q: Follow-up: your class diagram shows `Appointment` with a filled diamond to `Doctor`. Is that right?**
No. A filled diamond would mean the doctor is owned by the appointment and dies with it, which is false: doctors exist independently and have many appointments. It should be a plain association from `Appointment` to `Doctor` with multiplicity `*` to `1`. Catching this shows you understand lifetime, not just symbols.

**Q: Follow-up: two patients book the same slot at the same moment. Which diagram exposes that risk, and how would you show the fix?**
The sequence diagram, because it shows `isFree()` and `block()` as two separate messages with a gap between them, a check-then-act race. You would show the fix by wrapping both in a `critical` fragment, or by replacing them with a single atomic `tryBlock()` call, and in code that becomes a lock or a conditional database update.

## Practice

A library wants software where members borrow physical copies of books. A `Book` (title, ISBN) can have several `BookCopy` objects; a `Member` can hold at most two copies at once; a `LibraryService` handles `borrow` and `giveBack`. Decide which one structural diagram you would draw first, draw it in Mermaid with multiplicities, and write a small Java program whose classes match the diagram exactly. Show one borrow being refused because of the two-copy limit.

**Hint:** Ask for each link whether it is a stored field (association), a created-and-owned part (composition) or just a parameter (dependency).

<details>
<summary>Show solution</summary>

A class diagram comes first because the questions are about ownership and counts. `Book` creates and owns its copies (composition, 1 to many). A `Member` holds up to two copies, and a copy is held by at most one member (association, `0..1` to `0..2`). `LibraryService` only receives members and copies as parameters, so it depends on them.

```mermaid
classDiagram
    class Book {
        -title String
        -copies List
        ~addCopy(id) BookCopy
    }
    class BookCopy {
        ~id String
        ~onLoan boolean
    }
    class Member {
        ~name String
        ~loans List
        ~canBorrow() boolean
    }
    class LibraryService {
        ~borrow(m, c) String
        ~giveBack(m, c) String
    }
    Book "1" *-- "*" BookCopy
    Member "0..1" --> "0..2" BookCopy : loans
    LibraryService ..> Member
    LibraryService ..> BookCopy
```

```java
import java.util.*;

class BookCopy {
    final String id;
    boolean onLoan;
    BookCopy(String id) { this.id = id; }
}

class Book {
    private final String title;
    private final List<BookCopy> copies = new ArrayList<>();
    Book(String title) { this.title = title; }
    BookCopy addCopy(String id) {
        BookCopy c = new BookCopy(title + "#" + id);
        copies.add(c);
        return c;
    }
}

class Member {
    static final int MAX_LOANS = 2;
    final String name;
    final List<BookCopy> loans = new ArrayList<>();
    Member(String name) { this.name = name; }
    boolean canBorrow() { return loans.size() < MAX_LOANS; }
}

class LibraryService {
    String borrow(Member m, BookCopy c) {
        if (c.onLoan) return m.name + " cannot borrow " + c.id + ": already on loan";
        if (!m.canBorrow()) return m.name + " cannot borrow " + c.id + ": limit reached";
        c.onLoan = true;
        m.loans.add(c);
        return m.name + " borrowed " + c.id;
    }
    String giveBack(Member m, BookCopy c) {
        if (!m.loans.remove(c)) return m.name + " does not hold " + c.id;
        c.onLoan = false;
        return m.name + " returned " + c.id;
    }
}

public class Main {
    public static void main(String[] args) {
        Book dune = new Book("Dune");
        BookCopy d1 = dune.addCopy("1"), d2 = dune.addCopy("2"), d3 = dune.addCopy("3");
        Member mia = new Member("Mia"), raj = new Member("Raj");
        LibraryService lib = new LibraryService();
        System.out.println(lib.borrow(mia, d1));
        System.out.println(lib.borrow(mia, d2));
        System.out.println(lib.borrow(mia, d3));
        System.out.println(lib.borrow(raj, d1));
        System.out.println(lib.giveBack(mia, d1));
        System.out.println(lib.borrow(raj, d1));
    }
}
```

```output
Mia borrowed Dune#1
Mia borrowed Dune#2
Mia cannot borrow Dune#3: limit reached
Raj cannot borrow Dune#1: already on loan
Mia returned Dune#1
Raj borrowed Dune#1
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| What UML is | OMG standard notation, current version 2.5.1, 14 diagram types |
| Two families | Structural (what it is) and behavioural (what it does) |
| Interview core | Class diagram plus one sequence or state diagram |
| Filled vs hollow diamond | Composition (same lifetime) vs aggregation (shared, independent) |
| Triangles | Solid line is `extends`, dashed line is `implements` |
| Dashed open arrow | Dependency: parameter, local or static use |
| Use it as | A sketch to communicate, not a blueprint to perfect |
| Self-check | Every sequence message must be a method on the class diagram |

## Quiz

```quiz
[
  {"q": "Which of these is a structural UML diagram?", "options": ["Sequence diagram", "Activity diagram", "Class diagram", "State machine diagram"], "answer": 2, "why": "Class diagrams describe static types and relationships; the other three describe behaviour."},
  {"q": "A method takes a Patient as a parameter but never stores it. Which UML relationship fits best?", "options": ["Dependency", "Composition", "Aggregation", "Generalisation"], "answer": 0, "why": "A temporary use through a parameter is a dependency, drawn as a dashed arrow."},
  {"q": "You need to show which operations a vending machine allows when it has no coins inserted versus when it does. Which diagram fits best?", "options": ["Component diagram", "Object diagram", "Use case diagram", "State machine diagram"], "answer": 3, "why": "Legal operations per state of a single object is exactly what a state machine diagram expresses."},
  {"q": "A candidate draws Appointment with a filled diamond pointing to Doctor. What is wrong?", "options": ["Nothing, appointments always contain doctors", "It implies a doctor is owned by and dies with one appointment", "Filled diamonds are only for interfaces", "It should be a dashed triangle"], "answer": 1, "why": "Composition binds the part's lifetime to the whole, but doctors exist independently of any appointment."},
  {"q": "Which statement about UML in modern teams is most accurate?", "options": ["It is mostly used as a lightweight sketch, often written as text like Mermaid or PlantUML", "It is obsolete and never used", "It is mainly used to generate production code automatically", "It is only used for database schemas"], "answer": 0, "why": "Sketch-style UML in text-based tools is the dominant modern usage; model-driven code generation never became mainstream."}
]
```
