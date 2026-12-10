---
title: Memento
importance: Medium
minutes: 16
summary: Capture an object's internal state as an opaque snapshot so it can be restored later, for undo or checkpoints, without breaking encapsulation.
---

> **In one line:** Memento lets an object produce an opaque snapshot of its own state that others can store and hand back for restoring, without ever seeing or changing what is inside.

> **Analogy:** A coat check gives you a numbered ticket. You keep the ticket and hand it back later, but you cannot see what is on the hanger or swap the coat; only the cloakroom knows what the ticket means. The analogy breaks in one place: a coat-check ticket points at the coat, while a good memento is a frozen copy, so later changes to the live object never leak into it.

A notes app needs undo. The quick version has the UI save `editor.getText()` before each change and call `setText()` to undo. It works until the editor also tracks a cursor position and a font size. The UI does not save those, so after undo the cursor points past the end of the text and the font stays wrong. To fix it, the UI would need getters and setters for every private field, leaking the editor's internals. Memento keeps snapshotting inside the editor, where the knowledge of "what my state is" belongs.

## The idea

### Intent

Memento **captures and externalizes an object's internal state so it can be restored later, without violating encapsulation**. The object that owns the state creates the snapshot and is the only one that can read it. Everyone else just stores it and gives it back.

### Problem signals

- You need undo, rollback, "cancel changes", or checkpoints (game save points, a wizard's back button, a draft form).
- The state to capture is internal and should not be exposed through getters and setters.
- Reversing operations step by step would be hard or impossible, so restoring a whole snapshot is simpler.
- Callers are already saving "some" fields and forgetting others, producing half-restored objects.

### Participants and roles

| Participant | Role | In the editor example |
|---|---|---|
| **Originator** | The object whose state is saved; creates and restores mementos | `Editor` with `save()` and `restore()` |
| **Memento** | An immutable snapshot; opaque to everyone except the originator | `Editor.Snapshot` |
| **Caretaker** | Decides *when* to save and restore, and stores mementos; never looks inside | `History` |

The original pattern describes two interfaces on the memento: a **wide interface** that only the originator can use (read every field) and a **narrow interface** that the caretaker sees (nothing, or just metadata such as a label or timestamp). In Java, a `static` nested class with `private` fields and a `private` constructor gives you exactly this: the enclosing class can read the nested class's private members, while outside code can only hold and pass the object.

> **Key insight:** Memento is an encapsulation pattern first and an undo pattern second. The question it answers is "who is allowed to know what my state consists of?", and the answer is "only me". Undo, checkpoints and drafts are applications of that rule.

### Variants

- **Full snapshot:** copy all state each time. Simplest and always correct, but memory grows with state size times history length.
- **Incremental (diff) memento:** store only what changed since the last snapshot. Cheaper in memory, but restore must replay or apply diffs in order.
- **Immutable-state memento:** if the originator's state is itself an immutable value, the snapshot is just a reference to it. Persistent data structures share unchanged parts, so this is both cheap and safe.
- **Opaque-interface memento:** the caretaker sees a `Memento` interface with no methods (or only a label), and the originator keeps a private implementing class. Useful when the caretaker lives in another package.
- **Persisted memento:** the snapshot is serialized (to JSON, a database row, a file) so it survives restarts. It then needs a version number, because the class it restores into will evolve.
- **Undo/redo history:** the caretaker keeps two stacks; undo moves the current state to the redo stack, and any new action clears redo. The practice exercise builds this.

### Compared with confusable patterns

- **Memento vs [Command](#command):** a command records *an action* and knows how to reverse it; a memento records *a state*. Undo can be built from either, and many editors combine them: each command holds a small memento of what it overwrote.
- **Memento vs [Prototype](#prototype):** a prototype is cloned to *create new objects* that live independently; a memento is a copy kept to *restore the same object* later, and it is deliberately opaque.
- **Memento vs [State](#state):** the State pattern models *behaviour* that changes per mode; a memento is just saved data with no behaviour.
- **Memento vs event sourcing:** event sourcing stores every change as an event and rebuilds state by replaying them; systems often add periodic snapshots (mementos) so replay does not start from zero.

## How it works in code

### Before: the caller snapshots what it can see

```java
import java.util.ArrayDeque;
import java.util.Deque;

class Editor {
    // Fields made public just so outsiders can save and restore them
    public StringBuilder text = new StringBuilder();
    public int cursor = 0;
    public String fontSize = "12pt";

    void type(String s) { text.insert(cursor, s); cursor += s.length(); }
}

public class Main {
    public static void main(String[] args) {
        Editor ed = new Editor();
        Deque<String> undo = new ArrayDeque<>();

        ed.type("Dear team,");
        undo.push(ed.text.toString());   // caller decides what "state" means: only the text
        ed.fontSize = "18pt";
        ed.type(" PARTY!!!");

        ed.text = new StringBuilder(undo.pop());   // restore
        System.out.println("text=" + ed.text + " cursor=" + ed.cursor + " font=" + ed.fontSize);
        // cursor 19 is past the end, font never restored: corrupted state
    }
}
```

```output
text=Dear team, cursor=19 font=18pt
```

The caller saved only the text. After "undo", the cursor is 19 on a 10-character string and the font is still 18pt. And to do even this, the editor had to make its fields public.

### After: the editor snapshots itself

```java
import java.util.ArrayDeque;
import java.util.Deque;

// Originator: the only class that can create or read its snapshots
class Editor {
    private final StringBuilder text = new StringBuilder();
    private int cursor = 0;
    private String fontSize = "12pt";

    void type(String s) { text.insert(cursor, s); cursor += s.length(); }
    void moveCursor(int pos) { cursor = Math.max(0, Math.min(pos, text.length())); }
    void setFontSize(String size) { fontSize = size; }

    // Memento: immutable, opaque to everyone outside Editor
    static final class Snapshot {
        private final String text;
        private final int cursor;
        private final String fontSize;
        private Snapshot(String text, int cursor, String fontSize) {
            this.text = text; this.cursor = cursor; this.fontSize = fontSize;
        }
    }

    Snapshot save() { return new Snapshot(text.toString(), cursor, fontSize); }

    void restore(Snapshot s) {
        text.setLength(0);
        text.append(s.text);
        cursor = s.cursor;
        fontSize = s.fontSize;
    }

    public String toString() { return "text='" + text + "' cursor=" + cursor + " font=" + fontSize; }
}

// Caretaker: stores snapshots, never looks inside them
class History {
    private final Deque<Editor.Snapshot> stack = new ArrayDeque<>();
    private final int limit;
    History(int limit) { this.limit = limit; }

    void checkpoint(Editor e) {
        stack.push(e.save());
        if (stack.size() > limit) stack.removeLast();   // bound memory use
    }
    boolean undo(Editor e) {
        if (stack.isEmpty()) return false;
        e.restore(stack.pop());
        return true;
    }
}

public class Main {
    public static void main(String[] args) {
        Editor ed = new Editor();
        History history = new History(2);

        ed.type("Dear team,");
        history.checkpoint(ed);
        ed.setFontSize("18pt");
        ed.type(" PARTY!!!");
        System.out.println("now:    " + ed);

        history.checkpoint(ed);
        ed.moveCursor(0);
        ed.type("Hi. ");
        System.out.println("now:    " + ed);

        history.undo(ed);
        System.out.println("undo 1: " + ed);
        history.undo(ed);
        System.out.println("undo 2: " + ed);
        System.out.println("undo 3 possible? " + history.undo(ed));
    }
}
```

```output
now:    text='Dear team, PARTY!!!' cursor=19 font=18pt
now:    text='Hi. Dear team, PARTY!!!' cursor=4 font=18pt
undo 1: text='Dear team, PARTY!!!' cursor=19 font=18pt
undo 2: text='Dear team,' cursor=10 font=12pt
undo 3 possible? false
```

Each undo restores text, cursor *and* font together, because the editor decides what a snapshot contains. `History` never reads a field of `Snapshot`; it could not even if it tried, because the fields are private to `Editor`. The `limit` caps how many snapshots are kept so history cannot grow without bound.

Note that `save()` copies the `StringBuilder` into a `String`. Storing the builder itself would make the "snapshot" change every time the user typed.

> **Watch out:** Every mutable object inside the state (a `StringBuilder`, a `List`, a 2D array) must be copied when saving, and usually copied again when restoring, so the live object and the snapshot never share a mutable part. Shallow snapshots are the most common Memento bug, and they pass simple tests.

### Cost and alternatives

Full snapshots are simple but expensive for large state (a 10 MB document copied on every keystroke). Options:

- **Snapshot less often:** at word boundaries or after a pause, not per character.
- **Store diffs** instead of full copies, accepting more complex restore logic.
- **Use immutable state:** a snapshot becomes a reference, and structural sharing keeps copies cheap.
- **Use [Command](#command) undo** when operations have clean inverses.

> **Interview tip:** When asked "how would you implement undo?", name both options and pick one with a reason: "commands if every action is cheaply reversible, mementos if actions are hard to invert or the state is small". Then mention the memory cap. That is the trade-off interviewers want to hear.

## Diagram

```mermaid
classDiagram
    class Editor {
        -StringBuilder text
        -int cursor
        -String fontSize
        +type(String s)
        +moveCursor(int pos)
        +setFontSize(String size)
        +save() Snapshot
        +restore(Snapshot s)
    }
    class Snapshot {
        -String text
        -int cursor
        -String fontSize
    }
    class History {
        -Deque stack
        -int limit
        +checkpoint(Editor e)
        +undo(Editor e) boolean
    }
    Editor ..> Snapshot : creates and reads
    History o-- Snapshot : stores, opaque
    History ..> Editor : asks to save and restore
```

The originator `Editor` is the only class that creates and reads `Snapshot`; the caretaker `History` stores snapshots and calls `save` and `restore` without seeing inside them.

## When to use it and when not to

| Use Memento when | Avoid it when |
|---|---|
| You need undo, rollback, or checkpoints of internal state | State is huge and changes constantly; snapshots become too costly |
| Exposing fields for outside saving would break encapsulation | Operations are easily reversible; Command-based undo is cheaper |
| Restoring a whole state is simpler than reversing steps | The state includes external resources (open sockets, files, a sent email) that copying fields cannot undo |
| Several snapshots must be kept (history, branching) | One "dirty" flag and a reload from the database would do |

Concrete trade-off: a 50-step undo history of a 200 KB document is about 10 MB of full snapshots, while 50 commands might be a few kilobytes. In exchange, snapshot restore is one assignment with no chance of an inverse operation being subtly wrong.

## Real-world usage

- **Swing undo support:** `javax.swing.undo.StateEditable` declares `storeState` and `restoreState`, and `javax.swing.undo.StateEdit` uses them to capture an object's state before and after an edit so `UndoManager` can undo it. The object itself decides what goes into the state table.
- **JDBC savepoints:** `Connection.setSavepoint()` returns an opaque `java.sql.Savepoint`, and `Connection.rollback(savepoint)` restores the transaction to that point. The caller holds a token and never sees the database's internal state.
- **Java serialization:** a `Serializable` class can define private `writeObject` and `readObject` methods to decide exactly which fields go into its serialized form and how they are restored, so the class controls its snapshot while everyone else handles only opaque bytes.
- **Apache Flink checkpoints and savepoints:** the runtime snapshots operator state so a job can resume after failure or be restarted from a savepoint after an upgrade.
- **Editors and games:** undo history in design tools and save points in games store snapshots of document or world state, often as a versioned file.

## In an LLD interview

Memento shows up whenever a problem says "undo", "revert", "draft" or "resume".

- **Text editor or notepad design:** `Editor` is the originator; `UndoManager` holds an undo stack and a redo stack of snapshots. The interviewer often follows up with "make it memory-efficient", which leads to caps, coarse checkpoints or diffs.
- **Board games (chess, tic-tac-toe, snake and ladder):** "undo last move" stores a snapshot of the board and whose turn it is before each move. The board array must be deep-copied.
- **Booking or checkout wizard (hotel booking, BookMyShow):** each step saves a snapshot of the partially filled booking so the user can go back, or so an abandoned draft can be restored.

**What to say:** "For undo I'll let the `Editor` create its own snapshot, because only it knows which fields make up its state. The snapshot is an immutable nested class with private fields, so the `History` class can store it but not read or change it. History keeps an undo stack and a redo stack, capped at, say, 100 entries. If the document is very large, I'd switch to storing commands or diffs instead of full copies."

**Red flags interviewers notice:**

- Adding public getters and setters for every field "so history can save it".
- Shallow-copying a list or array into the snapshot.
- Unbounded history with no thought about memory.
- Forgetting to clear the redo stack after a new action.

## Common mistakes

- **Shallow snapshots.** Saving a reference to a mutable `StringBuilder` or `List` means the snapshot changes when the original does. Fix: copy mutable parts on save, or use immutable types.
- **Public getters on the memento**, letting the caretaker or UI depend on internal state. Fix: private fields in a nested class, or an empty marker interface for the caretaker.
- **Mutable mementos.** If the caretaker can modify a snapshot, restore can produce states the originator never had. Fix: make all memento fields `final`.
- **Unbounded history.** Fix: cap the stack and evict the oldest entries, as `History` does with `limit`.
- **Snapshotting too often**, such as every keystroke on a large document. Fix: checkpoint at meaningful boundaries.
- **Persisting mementos with no version field**, so old snapshots fail to load after the class changes. Fix: store a schema version and migrate on restore.
- **Restoring state that has external side effects** (a charged card, a sent SMS) and assuming they are undone. Fix: model those with compensating actions, not snapshots.

## Interview questions

**Q: What are the three roles in Memento?**
The originator creates snapshots of itself and restores from them, the memento is the immutable snapshot, and the caretaker stores mementos and decides when to save or restore. Only the originator can see inside a memento.

**Q: How does Memento preserve encapsulation?**
The caretaker never needs getters or setters for the originator's fields; it only holds opaque objects. In Java, making the memento a nested class with private fields lets the originator read them while hiding them from everyone else.

**Q: Memento or Command for undo?**
Command-based undo stores operations and reverses them, which is memory-cheap when every operation has a clean inverse. Memento stores state and restores it, which is simpler when operations are hard to reverse. Many real editors combine both.

**Q: How do you keep Memento memory-efficient?**
Cap the history, snapshot at meaningful points rather than every change, store diffs for large state, or keep state immutable so a snapshot is just a reference with shared structure.

**Q: What goes wrong with mutable fields inside a snapshot?**
If the memento holds a reference to the same mutable object the originator keeps changing, the snapshot silently changes too. You must copy mutable parts when saving, and often when restoring, so that later edits do not leak back into the history.

**Q: How do you add redo to a Memento-based undo?**
Keep two stacks. On undo, save the current state onto the redo stack and restore the top of the undo stack; on redo, do the reverse. Any new action pushes onto undo and clears the redo stack, because the old future no longer applies.

**Q: Follow-up: the memento must be saved to disk and loaded after an app upgrade. What changes?**
The memento is no longer just in memory, so it needs a stable serialized format and a version number. On load, the originator checks the version and migrates old fields to the new shape. Encapsulation still holds as long as only the originator writes and reads that format.

**Q: Follow-up: can the caretaker show "Undo: change font" in the menu without breaking encapsulation?**
Yes. Give the memento a narrow, public piece of metadata such as a label or timestamp, while keeping the state itself private to the originator. That matches the original idea of a narrow interface for caretakers and a wide one for the originator.

**Q: Follow-up: two threads edit the same document while history takes snapshots. What could go wrong?**
A snapshot could capture a half-applied change, such as new text with the old cursor. `save()` and every mutating method must be guarded by the same lock, or the state must be immutable so a snapshot is an atomic reference read.

## Practice

Design undo and redo for a tic-tac-toe game in a "board game" LLD round. The `TicTacToe` class owns a 3x3 `char` board and whose turn it is, and must not expose them through setters. A `MoveHistory` class should record every move, support any number of undos and redos, and discard the redo history when a new move is played after an undo. Show that undo restores both the board and the turn.

**Hint:** Snapshot before each move, deep-copy the 2D array (each row is a separate mutable array), and keep two `Deque` stacks in the caretaker.

<details>
<summary>Show solution</summary>

`TicTacToe` is the originator with a nested `Snapshot` whose fields and constructor are private; `MoveHistory` is the caretaker with undo and redo stacks. Each save and restore clones every row, so no snapshot shares an array with the live board.

```java
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Deque;

// Originator: owns the board and the turn, and is the only class that reads snapshots
class TicTacToe {
    private final char[][] board = new char[3][3];
    private char turn = 'X';

    TicTacToe() { for (char[] row : board) Arrays.fill(row, '.'); }

    void play(int r, int c) {
        if (board[r][c] != '.') throw new IllegalStateException("cell taken");
        board[r][c] = turn;
        turn = (turn == 'X') ? 'O' : 'X';
    }

    static final class Snapshot {
        private final char[][] board;
        private final char turn;
        private Snapshot(char[][] board, char turn) { this.board = board; this.turn = turn; }
    }

    Snapshot save() {
        char[][] copy = new char[3][];
        for (int i = 0; i < 3; i++) copy[i] = board[i].clone();   // deep copy: rows are mutable
        return new Snapshot(copy, turn);
    }

    void restore(Snapshot s) {
        for (int i = 0; i < 3; i++) board[i] = s.board[i].clone();
        turn = s.turn;
    }

    String show() {
        StringBuilder sb = new StringBuilder();
        for (char[] row : board) sb.append(new String(row)).append(' ');
        return sb.append("next=").append(turn).toString();
    }
}

// Caretaker: undo and redo stacks of opaque snapshots
class MoveHistory {
    private final Deque<TicTacToe.Snapshot> undo = new ArrayDeque<>();
    private final Deque<TicTacToe.Snapshot> redo = new ArrayDeque<>();

    void play(TicTacToe game, int r, int c) {
        TicTacToe.Snapshot before = game.save();
        game.play(r, c);               // throws on an occupied cell, so nothing is recorded
        undo.push(before);
        redo.clear();                  // a new move invalidates the redo branch
    }
    boolean undo(TicTacToe game) {
        if (undo.isEmpty()) return false;
        redo.push(game.save());
        game.restore(undo.pop());
        return true;
    }
    boolean redo(TicTacToe game) {
        if (redo.isEmpty()) return false;
        undo.push(game.save());
        game.restore(redo.pop());
        return true;
    }
}

public class Main {
    public static void main(String[] args) {
        TicTacToe game = new TicTacToe();
        MoveHistory history = new MoveHistory();

        history.play(game, 1, 1);
        history.play(game, 0, 0);
        history.play(game, 2, 2);
        System.out.println("played : " + game.show());
        history.undo(game);
        history.undo(game);
        System.out.println("undo x2: " + game.show());
        history.redo(game);
        System.out.println("redo   : " + game.show());
        history.play(game, 0, 2);
        System.out.println("new    : " + game.show());
        System.out.println("redo after new move? " + history.redo(game));
    }
}
```

```output
played : O.. .X. ..X next=O
undo x2: ... .X. ... next=O
redo   : O.. .X. ... next=X
new    : O.X .X. ... next=O
redo after new move? false
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Save and restore state without exposing it |
| Roles | Originator, memento, caretaker |
| Encapsulation | Only the originator reads the memento |
| Java trick | Static nested class with private final fields and private constructor |
| Copying | Deep-copy mutable parts on save and restore |
| Memory | Cap history, coarser checkpoints, diffs, or immutable state |
| Redo | Second stack; clear it on every new action |
| Vs Command | State snapshot vs reversible action |

## Quiz

```quiz
[
  {"q": "Which role in Memento stores snapshots but must not read their contents?", "options": ["Originator", "Caretaker", "Memento", "Visitor"], "answer": 1, "why": "The caretaker only holds and returns snapshots; the originator alone interprets them."},
  {"q": "A game's snapshot stores a reference to the live char[][] board. What happens after the next move?", "options": ["Nothing, arrays are immutable", "A compile error", "The snapshot changes too, so undo restores the new board", "The JVM copies the array automatically"], "answer": 2, "why": "Without a deep copy, the snapshot and the live game share the same mutable rows."},
  {"q": "Why might you choose Command-based undo over Memento?", "options": ["Operations are easily reversible and full snapshots would use too much memory", "Command preserves encapsulation and Memento does not", "Memento cannot be used in Java", "Command never needs any saved state"], "answer": 0, "why": "Reversible operations make command undo cheap compared with copying whole states."},
  {"q": "In an undo/redo history, what should happen to the redo stack when the user performs a brand-new action?", "options": ["Push the new action onto it", "Leave it unchanged", "Swap it with the undo stack", "Clear it"], "answer": 3, "why": "A new action creates a new timeline, so the old redo states no longer apply."},
  {"q": "Which JDK API behaves most like a memento token?", "options": ["java.util.Iterator", "java.sql.Savepoint returned by Connection.setSavepoint()", "java.lang.Runnable", "java.util.Comparator"], "answer": 1, "why": "A Savepoint is an opaque marker you hand back to rollback, without seeing the database's internal state."}
]
```
