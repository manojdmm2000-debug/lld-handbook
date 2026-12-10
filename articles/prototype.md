---
title: Prototype
importance: Medium
minutes: 16
summary: How Prototype creates new objects by copying configured ones, the shallow vs deep copy trap, and why copy constructors beat clone() in Java.
---

> **In one line:** Prototype creates new objects by copying an existing, fully configured instance instead of building each one from scratch.

> **Analogy:** An office keeps one perfectly filled-in leave form as a master. When you need one, you photocopy the master and change your name and dates, instead of filling every field by hand. The analogy breaks at the trap this article is about: a photocopy is always fully independent paper, while a careless software copy can leave the "copy" and the master secretly sharing the same attached checklist.

A hospital's appointment system has templates such as "cardiology check-up": department, duration, a checklist of tests, and which room is used on which weekday. Building a template involves reading department rules and room schedules, which is slow. When a patient books, staff start from the template and tweak it, maybe adding a fasting lipid test for one patient. The first implementation used `clone()`, and adding a test for one patient added it for every patient and for the template itself. Prototype is the right idea here; the bug is in how the copy was made.

## The idea

Keep a few configured objects, the **prototypes**. When you need a new object of that kind, ask a prototype for a copy, then adjust the copy. The client does not need to know the concrete class or the expensive setup steps; it only needs something that can copy itself.

A **prototype registry** is a common companion: a map from a key ("cardio-checkup", "eye-exam") to a prototype, with a `create(key)` method that returns a fresh copy.

### Shallow vs deep copy

This is the heart of most interview questions on Prototype.

| | Shallow copy | Deep copy |
|---|---|---|
| Primitive fields | Copied | Copied |
| References to immutable objects (`String`, `Integer`, `LocalDate`, immutable value classes) | Reference copied; safe | Reference copied; safe |
| References to mutable objects (`List`, `Map`, arrays, mutable classes) | Reference copied; **shared between copies** | New independent object created |
| Cost | Cheap | Proportional to the object graph |
| Java default | `Object.clone()` | You write it |

A correct prototype copies exactly as deep as needed: every mutable thing the copy may change must be duplicated; immutable things can be shared.

> **Key insight:** "Deep" is not a yes/no setting; it is a per-field decision. For each field ask: is it mutable, and could either the original or the copy change it? Only those fields need duplicating, and the answer has to be re-checked every time someone adds a field.

> **Watch out:** `array.clone()` on a 2D array such as `char[][]` copies only the outer array. The rows are still shared, so you must clone each row as well.

### The problem shape that signals it

- Creating an object is expensive (I/O, heavy computation, many setup steps), but copying one is cheap.
- You have a small number of preset configurations and many slight variations of them.
- Client code must create objects whose concrete class it does not know, only "something like this one".
- Users of the system define new "kinds" at runtime (a template editor), so subclasses per kind are impossible.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Prototype | Declares a copy operation | `Prototype<T>` with `copy()` |
| Concrete prototype | Implements copying of its own state | `AppointmentTemplate` |
| Registry (optional) | Stores named prototypes, returns copies | `TemplateRegistry` |
| Client | Asks for copies and customises them | `Main` |

### Variants

- **`Cloneable` + `clone()`**: the JDK's built-in hook; shallow by default.
- **Copy constructor or static `copyOf(src)`**: explicit, works with `final` fields; the modern default.
- **Prototype registry**: named presets, copies on demand (this article's "after" code).
- **Serialization-based deep copy**: write the object to bytes and read it back. Copies whole graphs, including cycles, but is slow and requires every class to be serializable; acceptable in tests, rarely in hot paths.
- **Immutable "copy with changes"**: for immutable objects there is nothing to protect, so "copying" becomes creating a new object with one field changed (`withDuration(45)` or a builder's `toBuilder()`).

### Prototype vs look-alikes

| Pattern | Relationship to Prototype |
|---|---|
| [Factory Method](#factory-method) / [Abstract Factory](#abstract-factory) | Create by calling constructors; a factory can be *configured* with prototypes and copy them instead |
| [Builder](#builder) | Assembles step by step; a `toBuilder()` copy is the immutable cousin of Prototype |
| [Flyweight](#flyweight) | Shares one instance on purpose; Prototype hands out independent copies |
| [Memento](#memento) | Copies state to restore it later; Prototype copies to create a new object |
| "New instance per lookup" factories (a `Supplier` calling `new`, or a DI container's per-lookup scope) | Run construction again each time; no copying happens |

## How it works in code

### Before: `clone()` with a shallow copy

```java
import java.util.*;

// Before: Object.clone() with the default shallow copy.
class AppointmentTemplate implements Cloneable {
    String department;
    int durationMinutes;
    List<String> checklist = new ArrayList<>();   // mutable, shared by a shallow copy

    @Override public AppointmentTemplate clone() {
        try {
            return (AppointmentTemplate) super.clone();   // copies the reference only
        } catch (CloneNotSupportedException e) {
            throw new AssertionError(e);
        }
    }
}

public class Main {
    public static void main(String[] args) {
        AppointmentTemplate cardioCheckup = new AppointmentTemplate();
        cardioCheckup.department = "Cardiology";
        cardioCheckup.durationMinutes = 30;
        cardioCheckup.checklist.addAll(Arrays.asList("ECG", "Blood pressure"));

        AppointmentTemplate forAnil = cardioCheckup.clone();
        forAnil.checklist.add("Fasting lipid test");   // only meant for Anil

        AppointmentTemplate forPriya = cardioCheckup.clone();

        System.out.println("Anil:     " + forAnil.checklist);
        System.out.println("Priya:    " + forPriya.checklist);
        System.out.println("Template: " + cardioCheckup.checklist);
        System.out.println("Same list object? " + (forAnil.checklist == cardioCheckup.checklist));
    }
}
```

```output
Anil:     [ECG, Blood pressure, Fasting lipid test]
Priya:    [ECG, Blood pressure, Fasting lipid test]
Template: [ECG, Blood pressure, Fasting lipid test]
Same list object? true
```

`super.clone()` copies the field values, and the value of `checklist` is a reference. Every "copy" points at the same `ArrayList`, so a change for Anil leaks to Priya and corrupts the template.

### After: copy constructor plus a registry

```java
import java.util.*;

// Prototype interface: "give me an independent copy of yourself".
interface Prototype<T> { T copy(); }

class AppointmentTemplate implements Prototype<AppointmentTemplate> {
    private final String department;
    private int durationMinutes;
    private final List<String> checklist;
    private final Map<String, String> roomByDay;

    AppointmentTemplate(String department, int durationMinutes,
                        List<String> checklist, Map<String, String> roomByDay) {
        this.department = department;
        this.durationMinutes = durationMinutes;
        this.checklist = new ArrayList<>(checklist);
        this.roomByDay = new HashMap<>(roomByDay);
        System.out.println("  (expensive setup for " + department + ")");
    }

    // Copy constructor: deep-copies every mutable field, skips the expensive setup.
    private AppointmentTemplate(AppointmentTemplate src) {
        this.department = src.department;
        this.durationMinutes = src.durationMinutes;
        this.checklist = new ArrayList<>(src.checklist);
        this.roomByDay = new HashMap<>(src.roomByDay);
    }

    @Override public AppointmentTemplate copy() { return new AppointmentTemplate(this); }

    void addCheck(String item) { checklist.add(item); }
    void setDuration(int m) { durationMinutes = m; }

    @Override public String toString() {
        return department + " " + durationMinutes + "min " + checklist;
    }
}

// Registry of ready-made prototypes, keyed by name.
class TemplateRegistry {
    private final Map<String, AppointmentTemplate> prototypes = new HashMap<>();
    void register(String key, AppointmentTemplate t) { prototypes.put(key, t); }
    AppointmentTemplate create(String key) {
        AppointmentTemplate p = prototypes.get(key);
        if (p == null) throw new IllegalArgumentException("no template " + key);
        return p.copy();
    }
}

public class Main {
    static Map<String, String> rooms(String... dayRoomPairs) {
        Map<String, String> m = new HashMap<>();
        for (int i = 0; i < dayRoomPairs.length; i += 2) m.put(dayRoomPairs[i], dayRoomPairs[i + 1]);
        return m;
    }

    public static void main(String[] args) {
        TemplateRegistry registry = new TemplateRegistry();
        System.out.println("Registering templates:");
        registry.register("cardio-checkup", new AppointmentTemplate("Cardiology", 30,
            Arrays.asList("ECG", "Blood pressure"), rooms("MON", "C-101", "THU", "C-104")));
        registry.register("eye-exam", new AppointmentTemplate("Ophthalmology", 20,
            Arrays.asList("Vision chart"), rooms("TUE", "E-02")));

        AppointmentTemplate anil = registry.create("cardio-checkup");
        anil.addCheck("Fasting lipid test");
        anil.setDuration(45);

        AppointmentTemplate priya = registry.create("cardio-checkup");
        AppointmentTemplate sam = registry.create("eye-exam");

        System.out.println("Anil:  " + anil);
        System.out.println("Priya: " + priya);
        System.out.println("Sam:   " + sam);
        System.out.println("Fresh: " + registry.create("cardio-checkup"));
    }
}
```

```output
Registering templates:
  (expensive setup for Cardiology)
  (expensive setup for Ophthalmology)
Anil:  Cardiology 45min [ECG, Blood pressure, Fasting lipid test]
Priya: Cardiology 30min [ECG, Blood pressure]
Sam:   Ophthalmology 20min [Vision chart]
Fresh: Cardiology 30min [ECG, Blood pressure]
```

What changed:

- The `copy()` method uses a **private copy constructor** that duplicates each mutable collection (`new ArrayList<>(src.checklist)`). `department` is a `String`, which is immutable, so sharing it is fine.
- The copy constructor skips the expensive setup. Notice the "expensive setup" line is printed only twice, at registration, not once per patient.
- Changes to Anil's copy (an extra test, 45 minutes) do not affect Priya, the template, or later copies.
- The registry hides concrete classes: a client asks for `"eye-exam"` and gets an independent object.

### Why not `Cloneable`?

Java's built-in mechanism is `Object.clone()` together with the `Cloneable` marker interface. It works, but it has well-known problems:

- `Cloneable` has no methods; `clone()` is declared `protected` on `Object`, so each class must override it to make it public.
- `super.clone()` is shallow by default and creates the object without running any constructor, so invariants and `final` fields are awkward to handle.
- It throws a checked `CloneNotSupportedException` that callers usually cannot meaningfully handle.

> **Interview tip:** If you mention Prototype in Java, say "I'd implement `copy()` with a copy constructor rather than `Cloneable`" and give one reason (shallow default, no constructor runs). It pre-empts the most common follow-up.

A copy constructor or a static `copyOf` method is clearer, works with `final` fields, and lets you choose depth field by field. Arrays are the exception: `array.clone()` is a fine, idiomatic shallow copy of an array.

## Diagram

```mermaid
classDiagram
    class Prototype {
        <<interface>>
        +copy() Prototype
    }
    class AppointmentTemplate {
        -String department
        -int durationMinutes
        -List checklist
        -Map roomByDay
        +copy() AppointmentTemplate
        +addCheck(item)
        +setDuration(m)
    }
    class TemplateRegistry {
        -Map prototypes
        +register(key, template)
        +create(key) AppointmentTemplate
    }
    class Main
    Prototype <|.. AppointmentTemplate
    TemplateRegistry o-- AppointmentTemplate : stores prototypes
    Main --> TemplateRegistry : create(key)
```

The registry stores configured prototypes and hands out copies, so clients never call the expensive constructor or name concrete classes.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| Construction is expensive and copying is cheap | Objects are cheap to construct from parameters |
| Many objects are small variations of a few presets | Objects hold resources that must not be duplicated (open sockets, file handles, locks) |
| Kinds are defined at runtime, not as classes | The object graph has cycles or shared parts and the copy semantics are unclear |
| The client should not know concrete classes | The objects are immutable: just share one instance |

Trade-offs: every class with mutable state must implement copying correctly, and every new mutable field must be added to the copy logic. That is a silent maintenance burden; forgetting one field reintroduces the shared-state bug. Copying deep graphs can also be slower than expected.

## Real-world usage

- **`Object.clone()` and `java.lang.Cloneable`** are the JDK's built-in hook; `ArrayList.clone()` and `HashMap.clone()` return shallow copies (the elements themselves are shared).
- **Arrays**: `int[].clone()` is the idiomatic way to copy a one-dimensional array; for nested arrays each inner array must be cloned too.
- **Copy constructors and copy factories**: `new ArrayList<>(other)`, `new HashMap<>(other)`, `new TreeMap<>(sortedMap)` (which keeps the comparator), and `Arrays.copyOf(array, length)`.
- **`java.util.Calendar.clone()` and `java.text.DecimalFormat.clone()`**: a configured calendar (time zone, locale, date) or number format (pattern, symbols) is copied and then adjusted, leaving the configured original untouched; cloning a configured `DecimalFormat` per thread is also a common way around its lack of thread safety.
- **Game engines and editors**: "duplicate" in level editors, and AI search in board games, copy a configured object or board state and then modify the copy.

## In an LLD interview

- **Chess / tic-tac-toe with move suggestions**: the advisor tries candidate moves on a *copy* of the board so the real game state is never touched. Deep-copying the 2D grid is the classic trap.
- **Hospital or hotel booking templates**: "deluxe room package" or "cardiology check-up" presets copied per booking and then customised.
- **Document or form builders** (notification templates, invoice templates): user-defined presets created at runtime, where you cannot have a subclass per kind.

**What to say:** "Building a template is expensive and bookings are small variations, so I'll keep configured prototypes in a registry and hand out copies. I'll implement `copy()` with a private copy constructor that duplicates every mutable field (the checklist and the room map) and shares immutable ones like the department name. I'll also reset identity fields like a booking ID on the copy. A unit test mutates a copy and asserts the original is unchanged."

**Red flags interviewers notice:**

- Using `super.clone()` on a class with collection fields and calling it done.
- Not being able to explain shallow versus deep copy with an example.
- Copies that keep the original's database ID or booking reference.
- Confusing "create a new instance per request" with the pattern.

## Common mistakes

- **Relying on `super.clone()` for objects with mutable fields.** Collections, arrays and mutable members end up shared.
- **Deep-copying everything by reflex.** Copying immutable objects wastes time and memory; share them.
- **Forgetting to update `copy()` when adding a field.** A unit test that mutates a copy and asserts the original is unchanged catches this.
- **Copying identity.** A cloned entity that keeps the same database ID or booking reference will collide. Reset identity fields in the copy. See [Value Objects vs Entities](#value-objects-vs-entities).
- **Treating any "new instance per call" factory as the Prototype pattern.** One is "construct again per lookup", the other is "copy a configured instance".
- **Copying objects that own external resources.** Two copies of a connection wrapper both think they own the socket.

## Interview questions

**Q: What is the difference between a shallow and a deep copy?**
A shallow copy duplicates field values, so reference fields in the copy point to the same objects as the original. A deep copy also duplicates the referenced mutable objects so the copy is fully independent. Immutable referenced objects can safely be shared in either case.

**Q: Why do many Java developers avoid `Cloneable`?**
It has no methods, `clone()` is protected on `Object`, the default is shallow, constructors are bypassed, and it throws a checked exception. Copy constructors or static copy factories are explicit, work with `final` fields and make depth a visible decision.

**Q: When is Prototype better than a [Factory Method](#factory-method) or [Builder](#builder)?**
When the configuration of an object is the expensive or variable part, and new kinds appear at runtime. A factory or builder needs to know how to construct each kind; a prototype just copies an already configured example.

**Q: How does a prototype registry work?**
It stores named, configured prototypes, usually in a map. `create(name)` looks up the prototype and returns `prototype.copy()`. Clients depend only on names and the common interface.

**Q: Is a factory that returns a brand-new object on every call (for example a `Supplier<AppointmentTemplate>` calling `new`, or a DI container's "new instance per lookup" scope) an example of this pattern?**
No. It runs construction and setup again every time one is requested. Nothing is copied, so it gives no saving when setup is expensive and no way to start from a runtime-configured example.

**Q: Follow-up: the template holds a reference to a shared `Department` object that itself is mutable. Should `copy()` deep-copy it?**
Usually not. The department is a separate entity that many appointments legitimately refer to, so the copy should point to the same department. Deep-copy what the copy *owns* (its checklist), share what it merely *references*. This is the ownership question behind [Composition](#composition) versus association.

**Q: Follow-up: an object graph has cycles, such as a parent that points to children that point back. How do you deep-copy it?**
Keep an identity map from original objects to their copies while copying. Before copying a node, check the map; if it has already been copied, reuse that copy. This preserves shared references and terminates on cycles, which a naive recursive copy does not.

**Q: Does `clone()` run the constructor?**
No. `Object.clone()` allocates a new object and copies fields directly, without calling any constructor. That is why invariants enforced in constructors are skipped and why `final` fields that need new values cannot be reassigned in `clone()`.

**Q: How do you test a prototype implementation?**
Make a copy, mutate every mutable field of the copy, and assert the original is unchanged. Also assert the copy is equal in content but not the same object (`!=`).

## Practice

A tic-tac-toe game (the same problem appears in chess with a "hint" button) needs a `MoveAdvisor` that, for a given player, tries every free cell and reports a move that wins immediately. It must never disturb the real game: the board's cells and its move history must be exactly as they were. Implement `Board.copy()` and the advisor, and show the advice for both players and the real board afterwards.

**Hint:** `char[][].clone()` is not enough; think about which arrays are shared after it.

<details>
<summary>Show solution</summary>

The private copy constructor clones each row of the grid separately and copies the move history list, so every trial board is independent. The advisor plays on `real.copy()` and throws the copy away. The final print shows the real board still has its original four moves.

```java
import java.util.*;

interface Prototype<T> { T copy(); }

class Board implements Prototype<Board> {
    private final char[][] cells;
    private final List<String> moves;

    Board() {
        cells = new char[3][3];
        for (char[] row : cells) Arrays.fill(row, '.');
        moves = new ArrayList<>();
    }

    private Board(Board src) {                    // deep copy: every row and the history
        cells = new char[3][];
        for (int r = 0; r < 3; r++) cells[r] = src.cells[r].clone();
        moves = new ArrayList<>(src.moves);
    }

    @Override public Board copy() { return new Board(this); }

    boolean isFree(int r, int c) { return cells[r][c] == '.'; }

    void play(char player, int r, int c) {
        if (!isFree(r, c)) throw new IllegalStateException("cell taken");
        cells[r][c] = player;
        moves.add(player + "@" + r + c);
    }

    boolean wins(char p) {
        for (int i = 0; i < 3; i++) {
            if (cells[i][0] == p && cells[i][1] == p && cells[i][2] == p) return true;
            if (cells[0][i] == p && cells[1][i] == p && cells[2][i] == p) return true;
        }
        return (cells[0][0] == p && cells[1][1] == p && cells[2][2] == p)
            || (cells[0][2] == p && cells[1][1] == p && cells[2][0] == p);
    }

    int moveCount() { return moves.size(); }

    @Override public String toString() {
        StringBuilder sb = new StringBuilder();
        for (char[] row : cells) sb.append(new String(row)).append('\n');
        return sb.toString().trim();
    }
}

class MoveAdvisor {
    // Try every free cell on a COPY of the board; the real board is never touched.
    Optional<String> winningMove(Board real, char player) {
        for (int r = 0; r < 3; r++)
            for (int c = 0; c < 3; c++)
                if (real.isFree(r, c)) {
                    Board trial = real.copy();
                    trial.play(player, r, c);
                    if (trial.wins(player)) return Optional.of("row " + r + ", col " + c);
                }
        return Optional.empty();
    }
}

public class Main {
    public static void main(String[] args) {
        Board board = new Board();
        board.play('X', 0, 0);
        board.play('O', 1, 1);
        board.play('X', 0, 1);
        board.play('O', 2, 2);

        MoveAdvisor advisor = new MoveAdvisor();
        System.out.println("Winning move for X: " + advisor.winningMove(board, 'X').orElse("none"));
        System.out.println("Winning move for O: " + advisor.winningMove(board, 'O').orElse("none"));

        System.out.println("Real board after simulations (" + board.moveCount() + " moves):");
        System.out.println(board);
    }
}
```

```output
Winning move for X: row 0, col 2
Winning move for O: none
Real board after simulations (4 moves):
XX.
.O.
..O
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Create objects by copying a configured instance |
| Signal | Expensive setup, many small variations, runtime-defined kinds |
| Core risk | Shallow copy shares mutable state |
| Java advice | Prefer copy constructors over `Cloneable` |
| Immutables | Share them; copy only mutable parts |
| Registry | Map of name to prototype, returns copies |
| Not the same | A per-lookup factory creates, it does not copy |
| Nested arrays | Clone every inner array, not just the outer one |

## Quiz

```quiz
[
  {"q": "A prototype holds a String name and an ArrayList of tags. Which fields must a correct copy duplicate?", "options": ["Both", "Neither", "Only the name", "Only the list"], "answer": 3, "why": "Strings are immutable and safe to share; the mutable list must be copied."},
  {"q": "What does Object.clone() do by default for reference fields?", "options": ["Copies the reference, so both objects share the referenced object", "Recursively clones every object", "Sets them to null", "Throws an exception"], "answer": 0, "why": "The default clone is a field-by-field shallow copy."},
  {"q": "Which situation is the best fit for Prototype?", "options": ["Objects built from two required parameters", "Many appointment templates that differ slightly and are expensive to set up", "A single shared configuration object", "Objects wrapping open network sockets"], "answer": 1, "why": "Prototype shines when copying a configured instance is cheaper than building one."},
  {"q": "You copy a char[][] board with board.clone() and then change a cell in the copy. What happens to the original?", "options": ["Nothing, clone() is deep for arrays", "It throws CloneNotSupportedException", "The original changes too, because the inner row arrays are shared", "The copy becomes read-only"], "answer": 2, "why": "Array clone copies only the outer array of references; the rows are the same objects."},
  {"q": "Which statement about Object.clone() is true?", "options": ["It creates the copy without calling any constructor", "It always produces a deep copy", "It is public on Object", "It works without implementing Cloneable"], "answer": 0, "why": "clone() copies fields directly and bypasses constructors, which is one reason copy constructors are preferred."}
]
```
