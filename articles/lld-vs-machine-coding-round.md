---
title: LLD vs Machine Coding Round
importance: High
minutes: 16
summary: How a design-discussion LLD round differs from a timed machine coding round, what each rewards, and how to structure working code in 90 minutes.
---

> **In one line:** An LLD round judges how you model a problem and defend the design in discussion; a machine coding round judges whether you can turn that model into clean, working, demoable code within a fixed time.

> **Analogy:** An LLD round is an architect presenting drawings to a client and answering "what if we add a balcony?". A machine coding round is a timed cooking contest: the judges taste the dish, look at how clean your station is, and then ask you to make a variation with the same ingredients. A beautiful recipe with no food on the plate loses the cooking contest.

Suppose two companies both ask you to "design a library management system". At the first, you spend 45 minutes with an interviewer drawing classes for `Book`, `BookCopy`, `Member` and `Loan`, debating whether fines belong on the loan or a separate policy, and sketching a few method signatures. At the second, you get a problem statement, 90 minutes, an IDE, and a rule that the code must compile and run a demo: issue a book, refuse a loan once a member reaches the limit, return a book late and print the fine. The topic is identical. What you must produce, and how you spend your time, is not.

## The idea

Both rounds test low level design skills, but they weigh them differently.

### The two formats

**LLD (design discussion) round.** Mostly conversation and a whiteboard or shared doc. You clarify requirements, identify entities, draw a class diagram, walk through a flow, and handle follow-ups such as "now add reservations". Code is often partial: key interfaces and one or two methods.

**Machine coding round.** A timed, hands-on exercise (commonly 60 to 120 minutes, sometimes a take-home). You write a complete program, usually in-memory with no database or framework, plus a driver (a `main` method or a command parser) that exercises the features. The interviewer runs it, reads it, then often asks you to extend it live.

| Aspect | LLD discussion round | Machine coding round |
|---|---|---|
| Main output | Class diagram, flows, signatures | Running code plus a demo |
| Time | 45 to 60 minutes, mostly talking | 60 to 120 minutes, mostly typing |
| Completeness | Breadth: cover all use cases on paper | Depth: core use cases must actually work |
| Evaluated on | Modelling, trade-off reasoning, communication | Working features, code quality, structure, extensibility |
| Storage | Mentioned, rarely detailed | In-memory maps behind a repository-like class |
| Failure mode | Vague design that never touches code | Working spaghetti in a single file |
| Follow-ups | "How would you support X?" verbally | "Add X now" in the same code |

### Different risks, same skills

The skills overlap heavily: both need clean entities, rules placed next to their data, and interfaces at real variation points. The difference is which risks you manage. In a discussion round, the risk is being shallow ("there will be a `LibraryService`") or rigid (unable to adapt when the interviewer adds reservations). In a machine coding round, the risk is running out of time with nothing that runs, or finishing with code that works but cannot be extended in the last 15 minutes.

> **Key insight:** Machine coding is LLD with a compiler as a second interviewer. Every vague box on your mental diagram must become a concrete type, and every rule must actually reject bad input.

### A time plan for machine coding

1. **5 to 10 minutes:** read the problem, list must-have features, confirm assumptions (single-threaded? input format? is persistence needed?).
2. **10 minutes:** sketch entities and services in comments or on paper. Decide which behaviour will vary and put it behind an interface.
3. **40 to 60 minutes:** build feature by feature, running the driver after each one. Keep everything compiling.
4. **Last 10 to 15 minutes:** handle invalid inputs, tidy names, and add one extension if time allows.

The guiding rule: a smaller set of working, well-structured features beats a full set that does not compile.

> **Interview tip:** Write the driver early, even with one command. Running it after each feature turns every mistake into a two-minute fix instead of a final-minute disaster, and it gives you a demo script for free.

### What changes in the discussion round

Without a compiler, you are graded on reasoning out loud. Name the entities, say which class owns each rule and why, draw relationships with multiplicities, and walk one sequence ("member requests copy, service checks limit, loan created"). When the interviewer adds a requirement, show where it plugs in. Typing speed is irrelevant; the clarity of your trade-offs is everything. The general rubric is covered in [How LLD is evaluated in interviews](#how-lld-is-evaluated-in-interviews).

## How it works in code

The program below is the shape a machine coding submission usually takes: models, a small in-memory store, a service holding the rules, a pluggable fine policy, and a driver that prints a demo. It is compressed to fit here, but the layering is the point.

```java
import java.util.*;

final class Book {
    final String isbn, title;
    Book(String isbn, String title) { this.isbn = isbn; this.title = title; }
}
final class Member {
    final String id, name;
    Member(String id, String name) { this.id = id; this.name = name; }
}
class Loan {
    final String copyId, memberId; final int issuedDay; Integer returnedDay;
    Loan(String copyId, String memberId, int issuedDay) {
        this.copyId = copyId; this.memberId = memberId; this.issuedDay = issuedDay;
    }
}

interface FinePolicy { int fine(int daysKept); }
class FlatPerDayFine implements FinePolicy {
    private final int freeDays, perDay;
    FlatPerDayFine(int freeDays, int perDay) { this.freeDays = freeDays; this.perDay = perDay; }
    public int fine(int daysKept) { return Math.max(0, daysKept - freeDays) * perDay; }
}

class LibraryStore {                         // in-memory stand-in for a database
    final Map<String, Book> copies = new LinkedHashMap<>();   // copyId -> book
    final Map<String, Member> members = new HashMap<>();
    final Map<String, Loan> activeLoans = new HashMap<>();     // copyId -> loan
}

class LibraryService {
    private static final int MAX_LOANS = 2;
    private final LibraryStore store; private final FinePolicy finePolicy;
    LibraryService(LibraryStore store, FinePolicy finePolicy) { this.store = store; this.finePolicy = finePolicy; }

    void issue(String copyId, String memberId, int day) {
        if (!store.copies.containsKey(copyId)) throw new IllegalArgumentException("No copy " + copyId);
        if (!store.members.containsKey(memberId)) throw new IllegalArgumentException("No member " + memberId);
        if (store.activeLoans.containsKey(copyId)) throw new IllegalStateException(copyId + " already issued");
        long held = store.activeLoans.values().stream().filter(l -> l.memberId.equals(memberId)).count();
        if (held >= MAX_LOANS) throw new IllegalStateException(memberId + " reached limit of " + MAX_LOANS);
        store.activeLoans.put(copyId, new Loan(copyId, memberId, day));
    }

    int returnCopy(String copyId, int day) {
        Loan loan = store.activeLoans.remove(copyId);
        if (loan == null) throw new IllegalStateException(copyId + " is not on loan");
        loan.returnedDay = day;
        return finePolicy.fine(day - loan.issuedDay);
    }
}

public class Main {
    public static void main(String[] args) {
        LibraryStore store = new LibraryStore();
        Book ddd = new Book("978-0321125217", "Domain-Driven Design");
        store.copies.put("C1", ddd); store.copies.put("C2", ddd);
        store.copies.put("C3", new Book("978-0134685991", "Effective Java"));
        store.members.put("M1", new Member("M1", "Neha"));

        LibraryService library = new LibraryService(store, new FlatPerDayFine(14, 5));
        run("issue C1 to M1", () -> library.issue("C1", "M1", 1));
        run("issue C1 to M1 again", () -> library.issue("C1", "M1", 2));
        run("issue C3 to M1", () -> library.issue("C3", "M1", 2));
        run("issue C2 to M1", () -> library.issue("C2", "M1", 3));
        System.out.println("fine for C1 on day 20: " + library.returnCopy("C1", 20));
        run("issue C2 to M1", () -> library.issue("C2", "M1", 20));
        run("return C9", () -> library.returnCopy("C9", 21));
    }

    static void run(String label, Runnable action) {
        try { action.run(); System.out.println(label + ": ok"); }
        catch (RuntimeException e) { System.out.println(label + ": FAILED - " + e.getMessage()); }
    }
}
```

```output
issue C1 to M1: ok
issue C1 to M1 again: FAILED - C1 already issued
issue C3 to M1: ok
issue C2 to M1: FAILED - M1 reached limit of 2
fine for C1 on day 20: 25
issue C2 to M1: ok
return C9: FAILED - C9 is not on loan
```

Notice what a reviewer looks for. The rules (limit, double issue, unknown ids) live in the service, not in `main`. Storage is isolated, so swapping maps for a real repository later would not touch the rules. The fine rule is a [Strategy](#strategy), so "weekend fines are double" is a new class. And the driver demonstrates both happy paths and failures, which proves the validations work.

> **Watch out:** `LibraryStore` exposes its maps as package-private fields to stay short. In a real submission, give it methods such as `findCopy(id)` and `activeLoansOf(memberId)`, so that the service does not depend on the store's internal structure and a later switch to a database does not ripple outward.

In a discussion round on the same problem, you might never write `returnCopy`. Instead you would explain why `Loan` is its own entity rather than a field on `BookCopy` (it carries dates and fines, and history outlives the loan), how reservations would queue members, and whether fines should be computed on return or nightly.

## Diagram

```mermaid
classDiagram
    class Main {
        +main(args)$
        ~run(label, action)$
    }
    class LibraryService {
        -MAX_LOANS int$
        ~issue(copyId, memberId, day)
        ~returnCopy(copyId, day) int
    }
    class LibraryStore {
        ~copies Map
        ~members Map
        ~activeLoans Map
    }
    class FinePolicy {
        <<interface>>
        +fine(daysKept) int
    }
    class FlatPerDayFine
    class Loan
    class Book
    class Member
    Main ..> LibraryService
    LibraryService --> LibraryStore
    LibraryService --> FinePolicy
    FinePolicy <|.. FlatPerDayFine
    LibraryStore o-- Book
    LibraryStore o-- Member
    LibraryStore o-- Loan
```

The typical machine coding layering: a driver calls a service, the service holds the rules and depends on a store and a pluggable policy, and the store keeps the models in memory.

## When to use it and when not to

| Prepare discussion-style when | Prepare machine-coding-style when |
|---|---|
| The company describes the round as "design" or "OOD" | The invite mentions an IDE, a laptop, or a time-boxed coding exercise |
| You are senior and expected to drive trade-offs | The role is product engineering at a company known for such rounds |
| The problem is broad (whole booking platform) | The problem is narrow and executable (splitting expenses, snake and ladder, rate limiter) |

The trade-off is where your minutes go. Polishing diagrams helps a discussion round but costs typing time in machine coding. Over-abstracting in machine coding (five interfaces before any feature works) is a common way to finish with nothing to demo; under-abstracting (one 300-line `Main`) passes the demo but fails the extension request. See [Overengineering vs Good Design](#overengineering-vs-good-design).

## Real-world usage

- **One source file, many classes:** Java allows any number of package-private top-level classes next to one `public class Main` in `Main.java`, so `javac Main.java && java Main` rebuilds the whole submission in seconds, which suits a quick machine coding loop.
- **Immutable value classes:** `final` fields set once in a constructor, with getters and no setters, the same shape as `java.lang.String` and `java.time.LocalDate`. An IDE generates the constructor, getters, `equals` and `hashCode` in seconds, which saves real minutes in a timed round.
- **JDBC DAO classes:** the in-memory store in a machine coding solution plays the same role as a data access object that wraps `java.sql.Connection` and `PreparedStatement`; if the service depends only on methods like `findCopy(id)`, a JDBC-backed version can replace the maps later.
- **`ConcurrentHashMap`:** the usual drop-in for the in-memory store when the problem statement says operations may be concurrent.
- **`java.util.Scanner` or `BufferedReader`:** many problem statements give commands on standard input, so the driver is a small command parser around one of these.

## In an LLD interview

- **Splitwise:** in machine coding you must make `EXPENSE u1 1000 4 u1 u2 u3 u4 EQUAL` actually update balances and print `SHOW`; in a discussion round you would mainly justify `Split` subclasses and how balances are simplified.
- **Snake and ladder:** a favourite machine coding prompt because it is small; reviewers look for a `Board` that owns snakes and ladders, a `Dice` abstraction you can make deterministic, and a game loop outside the entities.
- **Parking lot:** in discussion, the debate is about spot types and pricing strategy; in machine coding, it is commands like `park`, `leave` and `status` working against an in-memory lot.

**What to say:** "Since this is a machine coding round, I will spend about ten minutes listing features and sketching entities, then build the core flow first and keep a driver running after each feature. Rules will live in a service class, storage in an in-memory store I could replace later, and anything the problem says will vary goes behind an interface. If I run short of time, I will make sure what exists works and explain how the rest fits."

**Red flags interviewers notice:**

- Code that does not compile, or that was never run before the demo.
- All logic in `main`, or business rules inside the input parser.
- Time spent setting up a framework, a database or a build file that nobody asked for.
- Being unable to add a small requirement live without rewriting several classes.

## Common mistakes

- **Writing everything in `Main`.** It may pass the demo, but it collapses on the first extension. Fix: separate models, store, service and driver from the start.
- **Starting with a database or framework.** Machine coding rounds almost always expect in-memory storage. Fix: use maps behind a store class and say how you would swap it.
- **Not running the code until the end.** Compile errors found with five minutes left are the classic failure. Fix: run after every feature.
- **No input validation.** Unknown ids, duplicates and limits are cheap to add and often on the checklist. Fix: validate in the service and show failures in the demo.
- **Talking only in patterns in the discussion round.** "I would use Observer" without saying who observes what is not design. Fix: name the classes and the change it absorbs.
- **Skipping clarifying questions in either round.** Fix: confirm threading, input format and must-have features before designing.

## Interview questions

**Q: What is the key difference between an LLD round and a machine coding round?**
The LLD round evaluates your model and reasoning through discussion, with little code. The machine coding round evaluates a complete, running implementation produced under time pressure, along with its structure and how easily it extends.

**Q: How should you structure a machine coding solution?**
Separate models, storage (in-memory repositories), services holding business rules, pluggable policies for expected variations, and a driver that demonstrates features. This layering makes later extension requests quick.

**Q: Should you use design patterns in machine coding?**
Use them where the problem clearly calls for one, such as a pricing or fine strategy, or a state machine for a game turn. Do not add patterns for show; time spent on unused abstractions is time not spent on working features.

**Q: What if you cannot finish all features?**
Prioritise the core flow end to end, keep it runnable, and explain what remains and how it would fit the existing structure. Partial but clean and working usually scores better than complete but broken.

**Q: How do you handle concurrency in machine coding?**
Only if asked. If required, make the shared service or store thread-safe with clear locking or concurrent collections, and say which operations must be atomic, such as checking and issuing a copy.

**Q: What is evaluated after you submit?**
Commonly: does it run, are the required features correct, are edge cases handled, is the code readable and modular, and can you add a new requirement quickly in the same codebase.

**Q: Should you write unit tests in a 90-minute machine coding round?**
Ask what the evaluators expect. If tests are not required, a driver that exercises happy and failure paths gives most of the value in less time. If they are required, test the service rules, not getters, and keep randomness behind an interface so tests are deterministic.

**Q: Follow-up: in the last ten minutes the interviewer asks for weekend fines to be double. How do you add it?**
Write a new `FinePolicy` implementation, for example one that wraps `FlatPerDayFine` and doubles the amount for weekend days, and pass it into `LibraryService`. No rule in the service changes, which demonstrates that the original variation point was chosen well.

**Q: Follow-up: the problem says "issue" may be called from many threads. What exactly breaks in the code above?**
`issue()` checks that a copy is free and then puts a loan, which is a check-then-act race: two threads can both see the copy as free. The fix is to make the check and the write atomic, for example with `activeLoans.putIfAbsent` on a `ConcurrentHashMap` plus a per-member lock for the limit, or a single lock around the whole method.

## Practice

You have 30 minutes to build a tiny parking lot as a machine coding exercise. The lot has a fixed number of numbered slots. Commands arrive as text lines: `park <plate>` takes the lowest free slot, `leave <slot>` frees a slot, and `status` lists occupied slots in order. Unknown commands and parking in a full lot must print an error instead of crashing. Write it with a clear separation between the command parser and the lot's rules.

**Hint:** Use a `TreeMap` for occupied slots and a `TreeSet` of free slot numbers so "lowest free slot" is just `pollFirst()`.

<details>
<summary>Show solution</summary>

`ParkingLot` owns every rule and knows nothing about text commands; `CommandRunner` only parses and prints. That split is what lets an interviewer's live extension (say, "add a `find <plate>` command") touch one place.

```java
import java.util.*;

class ParkingLot {
    private final TreeSet<Integer> free = new TreeSet<>();
    private final TreeMap<Integer, String> occupied = new TreeMap<>();

    ParkingLot(int slots) { for (int i = 1; i <= slots; i++) free.add(i); }

    int park(String plate) {
        if (occupied.containsValue(plate)) throw new IllegalStateException(plate + " is already parked");
        Integer slot = free.pollFirst();
        if (slot == null) throw new IllegalStateException("lot is full");
        occupied.put(slot, plate);
        return slot;
    }

    String leave(int slot) {
        String plate = occupied.remove(slot);
        if (plate == null) throw new IllegalStateException("slot " + slot + " is already free");
        free.add(slot);
        return plate;
    }

    Map<Integer, String> status() { return Collections.unmodifiableMap(occupied); }
}

class CommandRunner {
    private final ParkingLot lot;
    CommandRunner(ParkingLot lot) { this.lot = lot; }

    private static String arg(String[] parts) {
        if (parts.length < 2) throw new IllegalArgumentException(parts[0] + " needs an argument");
        return parts[1];
    }

    void run(String line) {
        String[] parts = line.trim().split("\\s+");
        try {
            switch (parts[0]) {
                case "park":
                    String plate = arg(parts);
                    System.out.println("Parked " + plate + " at slot " + lot.park(plate));
                    break;
                case "leave":
                    int slot = Integer.parseInt(arg(parts));   // NumberFormatException is an IllegalArgumentException
                    System.out.println("Slot " + slot + " freed, " + lot.leave(slot) + " left");
                    break;
                case "status":
                    System.out.println("Status: " + lot.status());
                    break;
                default:
                    System.out.println("Error: unknown command '" + parts[0] + "'");
            }
        } catch (IllegalStateException | IllegalArgumentException e) {
            System.out.println("Error: " + e.getMessage());
        }
    }
}

public class Main {
    public static void main(String[] args) {
        CommandRunner runner = new CommandRunner(new ParkingLot(2));
        List<String> commands = Arrays.asList(
            "park KA01AB1111", "park KA02CD2222", "park KA03EF3333",
            "leave 1", "park KA03EF3333", "leave 1", "leave 1", "status", "fly away");
        for (String c : commands) runner.run(c);
    }
}
```

```output
Parked KA01AB1111 at slot 1
Parked KA02CD2222 at slot 2
Error: lot is full
Slot 1 freed, KA01AB1111 left
Parked KA03EF3333 at slot 1
Slot 1 freed, KA03EF3333 left
Error: slot 1 is already free
Status: {2=KA02CD2222}
Error: unknown command 'fly'
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| LLD round | Model, diagram, trade-offs, communication |
| Machine coding | Working code, demo, structure, extension live |
| Storage | In-memory maps behind a store or repository class |
| Time plan | Clarify, sketch, build and run often, harden at the end |
| Priority | Fewer working features beat many broken ones |
| Patterns | Only where a real variation point exists |
| Driver | Show happy paths and failures |
| Concurrency | Only if asked; watch check-then-act races |

## Quiz

```quiz
[
  {"q": "What is the most important property of a machine coding submission?", "options": ["It uses at least three design patterns", "It compiles, runs and demonstrates the core features", "It connects to a real database", "It has a complete UML diagram"], "answer": 1, "why": "Machine coding rounds first check that the code actually works, then judge its quality."},
  {"q": "Where should the 'max two loans per member' rule live in the library example?", "options": ["In the main method", "In the Book class", "In the FinePolicy", "In LibraryService"], "answer": 3, "why": "Business rules belong in the service or domain layer, not in the driver or unrelated classes."},
  {"q": "Which behaviour hurts most in a machine coding round?", "options": ["Running the program after each feature", "Using HashMaps for storage", "Building several abstractions before any feature works", "Asking whether input comes from a CLI"], "answer": 2, "why": "Early over-abstraction burns time and often leaves nothing runnable to demo."},
  {"q": "In the parking practice, why does ParkingLot not parse text commands?", "options": ["Keeping rules separate from input handling lets each change independently", "Java cannot parse strings inside a class with a TreeMap", "Parsing is always slower inside domain classes", "It is required by the Java language"], "answer": 0, "why": "Separating the parser from the rules means new commands or input formats do not touch the lot's logic."},
  {"q": "LibraryService.issue() checks a copy is free, then stores a loan. Under concurrent calls this is:", "options": ["Safe because HashMap is synchronized", "A deadlock", "A check-then-act race that can issue one copy twice", "Safe because Book objects are immutable"], "answer": 2, "why": "Two threads can both pass the check before either writes, so the check and the write must be made atomic."}
]
```
