---
title: Handling Follow-up Questions
importance: High
minutes: 21
summary: How to handle LLD follow-up questions on extensions, edge cases, concurrency and scale by mapping each onto your design, using a chess game.
---

> **In one line:** Handling follow-up questions means treating each "what if..." from the interviewer as a small new requirement, finding where it lands in your existing design, and explaining the change and its trade-offs calmly and concretely.

> **Analogy:** A follow-up is like a building inspector asking "where would a lift go?" in a house you just designed. If you planned a stairwell with space beside it, you point at it and explain in a minute; if not, you calmly say which wall has to move. Where the analogy breaks: the interviewer is not hoping you fail. They are deliberately pushing until they find the edge of your design, so reaching that edge is expected, and how you respond is what is graded.

You have built a working chess game in the interview: pieces, a board, a game that alternates turns and rejects illegal moves. With ten minutes left the interviewer asks, "How would you add undo?" Then, "What about a new piece that moves like a knight or a bishop?" Then, "Two players on different devices, and the network retries requests. What changes?" These questions are where the final score is often decided. They test whether your design was really extensible or just happened to fit the first requirements, and whether you can reason about change under pressure without rewriting everything.

## The idea

Follow-ups fall into a few predictable categories. Recognising the category tells you what the interviewer is probing and where to look in your design.

| Category | Example for chess | What it probes | Where it usually lands |
|---|---|---|---|
| New variant | Add a new piece type | Open/Closed, polymorphism | New subclass or strategy |
| New feature | Undo, move history, replay | Separation of state and operations | [Command](#command) or [Memento](#memento) |
| Edge case | Castling, en passant, stalemate | Completeness, validation design | Rule objects, compound moves |
| Concurrency | Two players, retried requests | Thread safety, ordering, idempotency | Lock or single writer, version numbers |
| Scale and persistence | Thousands of games, resume later | Data model, statelessness | Repository, serialisable state |
| Non-functional | Clocks, cheating detection, audit | Hooks, testability | Observer, injected clock |

### A five-step answer pattern

1. **Restate** the requirement in one line, and ask one clarifying question if it is ambiguous. ("Undo one move or any number? Can a player undo the opponent's move?")
2. **Locate** where it lands: point to the class or interface it affects.
3. **Describe the change**: new classes, changed methods, and what stays the same.
4. **State the trade-off** or limitation of your approach.
5. **Offer to code it** if time permits, or write the key method signature.

Keep each answer to a minute or two. A short, structured answer that names the exact touch points beats a long improvised one, and leaves time for the next question.

> **Interview tip:** Say "what stays the same" explicitly. "`Board` and `Game` don't change; only a new `Archbishop` class is added" is the sentence that proves your design is open for extension. Interviewers listen for it.

### Good designs make follow-ups cheap

If a follow-up forces you to rewrite core classes, that tells the interviewer something about the original design, not just about the question. The cheapest follow-ups land on an extension point you already created: an abstract class, an interface, a stored history. That is why [applying design principles](#applying-design-principles) during the main design pays off in the final ten minutes. You cannot predict every follow-up, but the categories above are so common that a design with a polymorphic core, a recorded history and one place where state changes will handle most of them.

### When the design does not support it

Be honest. "My current design hard-codes two-player turn order in `Game`; to support a three-player variant I would extract a `TurnPolicy`." Naming the refactoring precisely is a strong answer. Defending a weak spot or pretending it is fine is a weak one. Interviewers are scoring your reasoning about change, and an admitted, well-scoped refactoring shows exactly that.

> **Watch out:** Do not start editing core classes the moment a follow-up arrives. Rewriting `Board` for undo, then rewriting it again for castling, burns time and usually breaks what worked. Locate first, describe second, code last.

### Scope questions and "out of scope" answers

Some follow-ups move toward high-level design: "What if there are a million concurrent games?" Answer the LLD part (games are independent, so state is per game and can be partitioned by game id; the `Game` class needs no shared mutable state) and name the HLD part in one sentence (a game service sharded by game id, state in a database or cache). Saying "that's out of scope" with no LLD answer loses credit; drifting into load balancers for five minutes wastes it. See [LLD vs HLD](#lld-vs-hld).

### A realistic final ten minutes

Here is how a strong candidate handles the follow-up phase of a 45-minute chess round, using the "after" design in the next section.

- **Interviewer:** "How would you add undo?"
  **Candidate:** "One move, or any number? ... Any number, got it. That's already supported: each `Move` records the captured piece, `Game` keeps a history stack, and `Board.revert` reverses a move. Redo would be a second stack that `undo` pushes onto and any new move clears. The cost is memory per move, which is tiny here." (45 seconds)
- **Interviewer:** "Add an Archbishop, which moves like a knight or a bishop."
  **Candidate:** "That's a new `Piece` subclass whose `canMove` is knight-jump or clear diagonal. `Board` and `Game` don't change. If we get many hybrid pieces, I'd extract movement rules into small composable objects rather than subclass further. Want me to write it?" (Writes six lines.)
- **Interviewer:** "Two devices, and the mobile client retries on timeout. What breaks?"
  **Candidate:** "Two things: concurrent moves on one game, and duplicates from retries. The server holds one authoritative `Game`; `move` is synchronized, or each game is processed by one thread. Each request carries the move number it expects, and the game rejects a mismatch, so a retried move is applied at most once. The trade-off is that the client must handle a 'stale' response by reloading the state."
- **Interviewer:** "And castling?"
  **Candidate:** "My `canMove(board, from, to)` is not enough, because castling depends on history (has the king or that rook moved?) and moves two pieces. I'd pass a `MoveContext` with history access, and let `Move` carry an optional secondary move so `apply` and `revert` still work. That's a real change to the `Piece` signature, so I'd do it before adding more pieces."

Notice the shape: each answer is short, names classes, says what stays the same, and gives one trade-off. The last answer admits a limit and names the refactoring.

## How it works in code

### Before: a design that makes every follow-up a rewrite

```java
// BEFORE: pieces are chars, all rules live in one switch, a move overwrites the target square.
class Game {
    private final char[][] board = new char[8][8];     // [file][rank]; 0 = empty; upper case = white
    private boolean whiteToMove = true;

    void put(String sq, char piece) { board[sq.charAt(0) - 'a'][sq.charAt(1) - '1'] = piece; }

    String move(String from, String to) {
        int ff = from.charAt(0) - 'a', fr = from.charAt(1) - '1';
        int tf = to.charAt(0) - 'a', tr = to.charAt(1) - '1';
        char p = board[ff][fr];
        if (p == 0 || Character.isUpperCase(p) != whiteToMove) return "Illegal: not your piece on " + from;
        boolean ok;
        switch (Character.toUpperCase(p)) {
            case 'R': ok = ff == tf || fr == tr; break;                  // path check forgotten
            case 'N': ok = Math.abs(ff - tf) * Math.abs(fr - tr) == 2; break;
            default:  ok = false;                                        // every new piece edits this switch
        }
        if (!ok) return "Illegal: " + p + " cannot go " + from + "-" + to;
        boolean capture = board[tf][tr] != 0;
        board[tf][tr] = p; board[ff][fr] = 0;                  // captured piece is lost for good
        whiteToMove = !whiteToMove;
        return p + from + (capture ? "x" : "-") + to;
    }
}

public class Main {
    public static void main(String[] args) {
        Game g = new Game();
        g.put("a1", 'R'); g.put("c1", 'A'); g.put("a7", 'n');
        System.out.println(g.move("a1", "a8"));
        System.out.println(g.move("a7", "b5"));
        System.out.println(g.move("c1", "a3"));
    }
}
```

```output
Ra1-a8
na7-b5
Illegal: A cannot go c1-a3
```

The rook jumped straight over the knight on a7, because the path check lives in one `switch` arm and was forgotten. The Archbishop is rejected because the switch does not know it, so adding any piece means editing `move`. And undo is impossible without a rewrite: there is no history, and a capture overwrites the captured piece. Concurrency is not even discussable, because there is no notion of a move number. Every follow-up from the last section would require changing this class.

### After: extension points where follow-ups land

Pieces are polymorphic, so a new piece is a new subclass. Every move is recorded as a `Move` holding enough to reverse it, so undo is built in. `move` takes the expected move number, so retries and stale requests are rejected.

```java
import java.util.*;

enum Color { WHITE, BLACK }
final class Pos {                                               // value object: file 0..7 = a..h, rank 0..7 = 1..8
    private final int file, rank;
    Pos(int file, int rank) { this.file = file; this.rank = rank; }
    static Pos of(String s) { return new Pos(s.charAt(0) - 'a', s.charAt(1) - '1'); }
    int file() { return file; }
    int rank() { return rank; }
    @Override public boolean equals(Object o) {                 // needed: Pos is a HashMap key
        if (!(o instanceof Pos)) return false;
        Pos p = (Pos) o;
        return p.file == file && p.rank == rank;
    }
    @Override public int hashCode() { return 8 * file + rank; }
    @Override public String toString() { return "" + (char) ('a' + file) + (rank + 1); }
}

abstract class Piece {
    final Color color; Piece(Color c) { color = c; }
    abstract boolean canMove(Board b, Pos from, Pos to);
    abstract String symbol();
    static boolean straight(Pos f, Pos t) { return f.file() == t.file() || f.rank() == t.rank(); }
    static boolean diagonal(Pos f, Pos t) { return Math.abs(f.file() - t.file()) == Math.abs(f.rank() - t.rank()); }
    static boolean knightJump(Pos f, Pos t) { return Math.abs(f.file() - t.file()) * Math.abs(f.rank() - t.rank()) == 2; }
}
class Rook extends Piece {
    Rook(Color c) { super(c); }
    boolean canMove(Board b, Pos f, Pos t) { return straight(f, t) && b.pathClear(f, t); }
    String symbol() { return "R"; }
}
class Knight extends Piece {
    Knight(Color c) { super(c); }
    boolean canMove(Board b, Pos f, Pos t) { return knightJump(f, t); }
    String symbol() { return "N"; }
}
class Archbishop extends Piece {                                // follow-up: added, nothing else edited
    Archbishop(Color c) { super(c); }
    boolean canMove(Board b, Pos f, Pos t) { return knightJump(f, t) || (diagonal(f, t) && b.pathClear(f, t)); }
    String symbol() { return "A"; }
}

final class Move {                                              // immutable, enough to undo
    private final Pos from, to; private final Piece moved, captured;
    Move(Pos from, Pos to, Piece moved, Piece captured) { this.from = from; this.to = to; this.moved = moved; this.captured = captured; }
    Pos from() { return from; }
    Pos to() { return to; }
    Piece moved() { return moved; }
    Piece captured() { return captured; }
}

class Board {
    private final Map<Pos, Piece> squares = new HashMap<>();
    void put(String p, Piece piece) { squares.put(Pos.of(p), piece); }
    Piece at(Pos p) { return squares.get(p); }
    boolean pathClear(Pos f, Pos t) {
        int sf = Integer.signum(t.file() - f.file()), sr = Integer.signum(t.rank() - f.rank());
        for (Pos p = new Pos(f.file() + sf, f.rank() + sr); !p.equals(t); p = new Pos(p.file() + sf, p.rank() + sr))
            if (squares.containsKey(p)) return false;
        return true;
    }
    void apply(Move m) { squares.remove(m.from()); squares.put(m.to(), m.moved()); }
    void revert(Move m) {
        squares.put(m.from(), m.moved());
        if (m.captured() != null) squares.put(m.to(), m.captured()); else squares.remove(m.to());
    }
}

class Game {
    private final Board board; private Color turn = Color.WHITE;
    private final Deque<Move> history = new ArrayDeque<>();
    Game(Board b) { board = b; }

    synchronized String move(int expectedMove, String from, String to) {
        if (expectedMove != history.size()) return "Rejected: expected move " + expectedMove + ", game is at " + history.size();
        Pos f = Pos.of(from), t = Pos.of(to);
        Piece p = board.at(f), target = board.at(t);
        if (p == null || p.color != turn) return "Illegal: no " + turn + " piece on " + f;
        if (target != null && target.color == turn) return "Illegal: own piece on " + t;
        if (!p.canMove(board, f, t)) return "Illegal: " + p.symbol() + " cannot go " + f + "-" + t;
        Move m = new Move(f, t, p, target);
        board.apply(m); history.push(m);
        turn = turn == Color.WHITE ? Color.BLACK : Color.WHITE;
        return p.symbol() + f + (target != null ? "x" : "-") + t;
    }
    synchronized String undo() {
        if (history.isEmpty()) return "Nothing to undo";
        Move m = history.pop(); board.revert(m); turn = m.moved().color;
        return "Undid " + m.from() + "-" + m.to() + ", " + turn + " to move";
    }
}

public class Main {
    public static void main(String[] args) {
        Board b = new Board();
        b.put("a1", new Rook(Color.WHITE)); b.put("c1", new Archbishop(Color.WHITE));
        b.put("a7", new Knight(Color.BLACK)); b.put("h8", new Rook(Color.BLACK));
        Game g = new Game(b);
        System.out.println(g.move(0, "a1", "a8"));
        System.out.println(g.move(0, "a1", "a6"));
        System.out.println(g.move(0, "a1", "a6"));             // client retry of the same request
        System.out.println(g.move(1, "a7", "b5"));
        System.out.println(g.move(2, "c1", "a3"));
        System.out.println(g.move(3, "b5", "a3"));
        System.out.println(g.undo());
        System.out.println(g.move(3, "h8", "h1"));
        System.out.println(g.move(4, "a3", "b5"));
    }
}
```

```output
Illegal: R cannot go a1-a8
Ra1-a6
Rejected: expected move 0, game is at 1
Na7-b5
Ac1-a3
Nb5xa3
Undid b5-a3, BLACK to move
Rh8-h1
Aa3xb5
```

The rook can no longer jump the knight, because path checking lives in the rook's own rule. The retried request is rejected instead of being applied twice. The Archbishop moves diagonally from c1 to a3; Black's knight captures it; undo puts the Archbishop back (the `Move` stored it), and two moves later it captures that knight with a knight-style jump. The output uses simplified move notation, not full standard algebraic notation.

> **Key insight:** Three of the four follow-ups were answered by structure, not by new code in `Game`: a polymorphic `Piece` (new variants), a stored reversible `Move` (undo), and one synchronized entry point with a version number (concurrency and retries). If you build those three things into any turn-based or stateful design, most follow-ups become one-minute answers.

## Diagram

```mermaid
classDiagram
    class Game {
        -Color turn
        -Deque history
        +move(expectedMove, from, to) String
        +undo() String
    }
    class Board {
        -Map squares
        +at(pos) Piece
        +pathClear(from, to) boolean
        +apply(move)
        +revert(move)
    }
    class Piece {
        <<abstract>>
        +Color color
        +canMove(board, from, to) boolean
        +symbol() String
    }
    class Rook
    class Knight
    class Archbishop
    class Move {
        -Pos from
        -Pos to
        -Piece moved
        -Piece captured
    }
    Game --> Board
    Game "1" *-- "*" Move : history
    Board "1" o-- "*" Piece : squares
    Piece <|-- Rook
    Piece <|-- Knight
    Piece <|-- Archbishop
    Move --> Piece : moved, captured
```

The three extension points are visible: `Piece` subclasses for new variants, `Move` objects in the game's history for undo, and `Game.move` as the single entry point where ordering and version checks live.

## When to use it and when not to

| Answer in depth when | Keep it brief when |
|---|---|
| The follow-up targets the core of the problem (move validation, undo) | It is about infrastructure outside LLD scope (load balancers, sharding) |
| A short code change would demonstrate it convincingly | Time is almost up; give the design in words |
| It reveals a weakness you can fix with a named refactoring | It is a quick check, such as "is this thread-safe?" |
| The interviewer keeps drilling into the same area | You have already answered the essence; avoid rambling |

Preparing extension points during the main design costs a few minutes up front, maybe an abstract class and a history list, and saves far more at the end. Skipping them gets you to working code faster but turns each follow-up into a rewrite. A sensible middle: build the extension points for the categories that almost always come up (variants, undo or history, concurrency) and leave the rest for when they are asked.

## Real-world usage

- **Optimistic locking with version numbers**: with plain JDBC, `UPDATE game SET board = ?, version = version + 1 WHERE id = ? AND version = ?` changes zero rows when another client got there first; checking that `executeUpdate()` returned 1 is the same idea as the expected move number above. ORMs automate exactly this check.
- **HTTP conditional requests**: `ETag` with `If-Match` lets a server reject an update made against a stale version with `412 Precondition Failed`, which is how many REST APIs handle concurrent edits.
- **Idempotency keys**: payment APIs such as Stripe accept an `Idempotency-Key` header so a retried request returns the original result instead of charging twice.
- **Undo stacks**: Swing's `javax.swing.undo.UndoManager` stores `UndoableEdit` objects with `undo()` and `redo()`, a Command-style history like `Move` here.
- **Event sourcing**: systems that store every change as an event (for example with Axon Framework or a Kafka topic) can rebuild, audit and replay state, which is the "move history" follow-up taken to its conclusion.

## In an LLD interview

- **Parking lot**: classic follow-ups are "add EV charging spots" (a new spot type and a fit rule), "two gates issue a ticket for the last spot" (an atomic claim on the spot), and "change pricing at night" (a pricing strategy). The class you point to is `ParkingLot.park` and the `Spot` it claims.
- **Elevator**: "add express elevators" lands on the dispatching strategy; "what if a request arrives while moving" probes the request queue and state machine of `Elevator`.
- **BookMyShow**: "seat holds expire after ten minutes" lands on a hold with an expiry time and a cleanup job; "two users pick the same seat" is the atomic hold; "add a refund" is a new state in the booking lifecycle.

**What to say:** "Let me check I've got this right: you want undo for any number of moves. That lands on `Move` and the game's history: `Move` already stores the captured piece, so undo pops it and calls `Board.revert`. `Piece` and `Board`'s public methods don't change. The cost is one object per move, which is negligible, and redo would be a second stack. Shall I write `undo`?"

**Red flags interviewers notice:**

- Rewriting core classes for each follow-up instead of locating the change.
- Vague answers ("I'd use a pattern") with no class names.
- Defensiveness about a weakness, or claiming the design already handles something it does not.
- "Just add `synchronized`" with no explanation of what race it prevents or how retries are handled.

## Common mistakes

- **Rewriting before locating.** Fix: name the class or interface the change lands on before touching code.
- **Vague answers.** "I'd use Command." Fix: name the classes that change, the ones that stay the same, and one method signature.
- **Getting defensive.** Fix: acknowledge the limit and propose the smallest specific refactoring.
- **Skipping clarification.** "Undo" might mean one move or unlimited moves, own moves or both players'. Fix: ask one question, then answer.
- **Shallow concurrency answers.** Fix: say what race is prevented (two moves applied at once), what ordering is guaranteed (one move at a time per game), and how duplicates are handled (expected version number).
- **Running long.** Fix: aim for one to two minutes per answer; the interviewer has more questions queued.
- **Drifting into HLD.** Fix: answer the LLD part first, then mention the system-level piece in one sentence.

## Interview questions

**Q: How do you approach a follow-up question you did not anticipate?**
Restate it and clarify scope, then look for the class or interface it naturally belongs to. If an extension point exists, describe the new code there; if not, name the refactoring needed. Finish with a trade-off and offer to code the key method.

**Q: How would you implement undo in a game or editor design?**
Represent each operation as an object that stores enough information to reverse it, such as a `Move` with its captured piece, and push it onto a history stack. Undo pops and reverses it; redo uses a second stack that is cleared on any new operation. For large or complex state, storing snapshots ([Memento](#memento)) can be simpler than writing reverse logic, at the cost of memory.

**Q: How do you add a new piece type without modifying existing code?**
Make `Piece` an abstract class or interface with a polymorphic `canMove`, then add a subclass. `Board` and `Game` only call the abstract method, so they do not change. If many pieces share movement fragments, compose them from reusable move rules instead of deepening the inheritance tree.

**Q: How do you make a turn-based game safe for remote players?**
Keep one authoritative game state on the server and process moves for a game one at a time, with a lock or a single-threaded executor per game. Include the expected move number in each request and reject mismatches; this blocks out-of-order moves and makes retried requests harmless, which is [idempotency](#idempotency) through versioning.

**Q: What if a follow-up exposes a real flaw in your design?**
Say so plainly, explain why the current structure does not support it, and describe the smallest refactoring that would, such as extracting an interface or adding a context parameter. Interviewers value clear reasoning about change more than a design that pretends to be perfect.

**Q: Why does castling challenge the simple `canMove(board, from, to)` design?**
Castling depends on history (neither the king nor that rook has moved), on the king not passing through attacked squares, and it moves two pieces at once. The piece needs extra context, and `Move` needs to carry a secondary movement so `apply` and `revert` handle compound moves.

**Q: Follow-up: the expected move number rejects a retry. How does the client know whether its original request succeeded?**
The rejection should include the current move number and ideally the last applied move, so the client can compare and see that its move is already in. A cleaner alternative is a client-generated request id that the server remembers per game: a repeated id returns the stored original result instead of an error, which is how idempotency keys work in payment APIs.

**Q: Follow-up: with `synchronized` on `move`, is `undo` safe while another thread calls `move`?**
Yes, because both methods synchronize on the same `Game` instance, so they never interleave and the history and board stay consistent. It would not be safe if `Board` were shared between games or modified from outside `Game`; keeping all mutation behind `Game`'s methods is what makes a single lock enough.

**Q: How do you handle a follow-up that is really a high-level design question?**
Answer the LLD part first: for a million concurrent games, each `Game` is independent with no shared mutable state, so games can be partitioned by id. Then name the system part in one sentence, such as a game service sharded by game id with state in a store. Do not refuse it, and do not spend five minutes on infrastructure.

## Practice

You designed a parking lot: `ParkingLot` holds a list of `Spot`s, each with a `SpotType` (compact or large), and `park(plate, vehicleType)` returns the first spot that fits. The interviewer asks two follow-ups: "Add EV charging spots that only electric cars may use, and electric cars may also use normal spots", and "Two entry gates call `park` at the same moment for the last free spot. What happens?" Answer each using the five-step pattern, then code both changes and show, deterministically, that many concurrent arrivals never get more tickets than there are spots.

**Hint:** The EV change lands on the "does this vehicle fit this spot" rule; the race lands on how a spot is claimed, so make the claim itself atomic.

<details>
<summary>Show solution</summary>

EV support is a new `SpotType` constant and a new `VehicleType` constant plus one new branch in the single `fits` rule; `ParkingLot` and `Spot` are unchanged. The race happens because "is the spot free?" and "take it" are two steps; making the claim a compare-and-set on an `AtomicReference` means exactly one gate wins each spot, without a global lock. Fifty concurrent arrivals compete for three spots, and the program prints only totals, which are deterministic. See [atomic operations and CAS](#atomic-operations-and-cas).

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

enum SpotType { COMPACT, LARGE, EV }
enum VehicleType { CAR, TRUCK, ELECTRIC_CAR }

class Spot {
    final String id; final SpotType type;
    private final AtomicReference<String> occupant = new AtomicReference<>();
    Spot(String id, SpotType type) { this.id = id; this.type = type; }
    boolean tryClaim(String plate) { return occupant.compareAndSet(null, plate); }   // atomic
}

class ParkingLot {
    private final List<Spot> spots;
    ParkingLot(List<Spot> spots) { this.spots = Collections.unmodifiableList(new ArrayList<>(spots)); }

    static boolean fits(VehicleType v, SpotType s) {
        switch (v) {
            case CAR:          return s == SpotType.COMPACT || s == SpotType.LARGE;
            case TRUCK:        return s == SpotType.LARGE;
            case ELECTRIC_CAR: return true;                  // follow-up 1: EV spots plus normal ones
            default:           throw new IllegalArgumentException("unknown vehicle " + v);
        }
    }
    Optional<Spot> park(String plate, VehicleType v) {
        for (Spot s : spots)
            if (fits(v, s.type) && s.tryClaim(plate)) return Optional.of(s);
        return Optional.empty();
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        ParkingLot small = new ParkingLot(Arrays.asList(new Spot("E1", SpotType.EV), new Spot("C1", SpotType.COMPACT)));
        System.out.println("car   -> " + small.park("KA-01", VehicleType.CAR).map(s -> s.id).orElse("full"));
        System.out.println("car   -> " + small.park("KA-02", VehicleType.CAR).map(s -> s.id).orElse("full"));
        System.out.println("ev    -> " + small.park("KA-03", VehicleType.ELECTRIC_CAR).map(s -> s.id).orElse("full"));

        // Follow-up 2: 50 cars arrive at once for 3 spots.
        ParkingLot lot = new ParkingLot(Arrays.asList(new Spot("C1", SpotType.COMPACT),
            new Spot("C2", SpotType.COMPACT), new Spot("L1", SpotType.LARGE)));
        AtomicInteger tickets = new AtomicInteger();
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService gates = Executors.newFixedThreadPool(8);
        for (int i = 0; i < 50; i++) {
            String plate = "CAR-" + i;
            gates.submit(() -> {
                start.await();
                if (lot.park(plate, VehicleType.CAR).isPresent()) tickets.incrementAndGet();
                return null;
            });
        }
        start.countDown();
        gates.shutdown();                                    // no new tasks; wait for the queued ones
        gates.awaitTermination(10, TimeUnit.SECONDS);
        System.out.println("tickets issued for 3 spots: " + tickets.get());
    }
}
```

```output
car   -> C1
car   -> full
ev    -> E1
tickets issued for 3 spots: 3
```

A plain car skips the EV spot, so the second car finds the lot full, while the electric car may use the EV spot. With the atomic claim, exactly three of the fifty concurrent arrivals get a ticket. `shutdown()` followed by `awaitTermination(...)` waits for all submitted tasks to finish before the total is printed, so the count is always complete.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Treat follow-ups as | Small new requirements |
| Answer pattern | Restate, locate, change, trade-off, offer code |
| Say explicitly | Which classes change and which stay the same |
| Variants | New subclass or strategy behind an existing abstraction |
| Undo | Reversible operations on a history stack; snapshots if reversing is hard |
| Concurrency | One writer per aggregate, expected version numbers, atomic claims |
| Weak spots | Admit them and name the smallest refactoring |
| Length | One to two minutes per answer; HLD in one sentence |

## Quiz

```quiz
[
  {"q": "What should be the first step when answering a follow-up?", "options": ["Rewrite the core classes", "Restate it and clarify ambiguous scope", "Add a design pattern immediately", "Say it is out of scope"], "answer": 1, "why": "Restating and clarifying ensures you solve the right variation before changing anything."},
  {"q": "In the chess design, why does undo need the captured piece in the Move object?", "options": ["To print the score", "To decide whose turn it is next", "To restore the piece on the destination square when reverting", "To validate the next move"], "answer": 2, "why": "Reverting a capture must put the captured piece back where it was."},
  {"q": "A mobile client retries a move after a timeout, but the first request had succeeded. What stops the move being applied twice?", "options": ["Including an expected move number and rejecting mismatches", "Making Piece abstract", "Using a HashMap for the board", "Adding more Piece subclasses"], "answer": 0, "why": "The retry carries a stale move number, so the game rejects it instead of applying it again."},
  {"q": "Two parking gates call park() for the last spot at the same moment. Which fix prevents two tickets for one spot?", "options": ["Make SpotType an enum", "Check isFree() twice before assigning", "Make the claim atomic, for example compareAndSet on the spot's occupant", "Add a new Spot subclass"], "answer": 2, "why": "The bug is a check-then-act race; an atomic claim lets exactly one gate win."},
  {"q": "The interviewer asks about a million concurrent games. What is the best response?", "options": ["Refuse: it is HLD and out of scope", "Spend most of the remaining time on load balancers", "Rewrite Game as a Singleton", "Note that games share no mutable state so they partition by game id, then name the service-level approach in one sentence"], "answer": 3, "why": "Answer the LLD part concretely and mention the HLD part briefly without drifting."}
]
```
