---
title: Design Snake and Ladder
importance: High
minutes: 23
summary: Model Snake and Ladder as a validated Board of jumps, an injectable Dice, a queue of players and a small game loop whose rules (end-of-board, bonus rolls) are pluggable strategies.
---

> **In one line:** Snake and Ladder tests whether you can keep a tiny game simple yet correct: snakes and ladders are one `Jump` concept in a map, randomness sits behind a `Dice` interface so the game is testable, and the board validates itself before anyone plays.

> **Analogy:** It is like a board game box with the rules leaflet split into cards. The board printing is fixed when the box is made (and the factory refuses to print a ladder that lands on a snake's head), the dice can be swapped for loaded "test dice", and house rules such as "you need the exact number to finish" are cards you can replace without reprinting the board.

"Design Snake and Ladder for N players on a configurable board." Interviewers like this prompt because it looks trivial, and that is the trap. The shape of the problem is a short game loop over a small amount of state, so the grading is about restraint and testability: do you invent a `Snake` class and a `Ladder` class with duplicated logic, or notice they are the same thing pointing in different directions? Do you call `Math.random()` inside the game and make every test flaky, or inject dice? Do you validate the board, or let a ladder land on a snake's head and create a loop?

## Requirements

### Clarifying questions

| Question | Assumption I will state |
|---|---|
| Board size? | Configurable; usually 100, the demo uses 30 to keep output short |
| How many players? | Two or more, taking turns in a fixed order |
| Where do tokens start? | On square 1 (some rule sets start "off board" at 0; it only changes the initial value) |
| Must a player roll the exact number to finish? | Yes: an overshooting roll leaves the token where it is. This is a pluggable rule |
| Does a six give an extra roll? | Not in the core; it is the Practice exercise |
| Can two tokens share a square? | Yes, no capturing |
| Can a ladder end on a snake's head, or a jump start on the last square? | No; the board rejects chains and jumps starting on the first or last square |
| How many dice? | One six-sided die, behind an interface so two dice or a custom die can replace it |
| Does the game continue for 2nd and 3rd place? | No, it ends at the first winner (a follow-up) |

### Functional

- Configure the board size and a set of snakes and ladders.
- Validate the board: snakes go down, ladders go up, no jump starts on square 1 or on the last square, no two jumps start on the same square, and no jump ends where another starts.
- Add players; play turns in round-robin order.
- A turn: roll, move, follow at most one jump, check for a win.
- Apply the end-of-board rule (exact roll required).
- Stop at the first winner and reject further turns.
- Report each turn so a UI or log can show it.

### Non-functional

- **Deterministic tests.** Dice must be injectable: a seeded die for simulations, a scripted die for unit tests.
- **Extensible rules.** End-of-board behaviour, bonus rolls and special squares should plug in without editing the loop.
- **Fail fast.** An invalid board is rejected at build time, never discovered mid-game.
- **Small.** No class should exist only to look object-oriented.

### Out of scope

UI, networking, persistence, multiple dice, power-ups, and continuing to rank all players. I mention how each would attach, but the core is a single-process game.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Jump` | One snake or ladder: start square and end square; it is a snake if it goes down | `start()`, `end()`, `isSnake()` |
| `Board` | Immutable size plus a map from start square to `Jump` | `size()`, `jumpAt(int)` |
| `Board.Builder` | Collects snakes and ladders and validates them before building | `snake`, `ladder`, `build()` |
| `Dice` (interface) | Produces the next roll | `roll()` |
| `SeededDice` | `java.util.Random` with a fixed seed; reproducible simulation | `roll()` |
| `EndRule` (interface) | Decides the target square when a roll would pass the end | `target(position, roll, size)` |
| `ExactRollToWin` | Overshoot means stay put | `target(...)` |
| `Player` | Identity (name) only | `name()` |
| `TurnResult` | Immutable report of one turn: roll, from, to, jump, win | `toString()` |
| `Game` | Turn queue, positions, the loop, winner | `playTurn()`, `playUntilWinner(max)` |

**Relationships.** `Game` *composes* its turn queue and position map: they exist only for this game. It *aggregates* `Player` objects (the same players can play the next game) and is *associated* with a `Board`, a `Dice` and an `EndRule` that are passed in through the constructor and could be shared. A shared, immutable `Board` is safe to reuse across many games at once. `Board` *composes* its `Jump` objects; jumps have no life outside the board that validated them. Notice what is *not* here: `Player` does not hold its position. Position is game state, and keeping it in `Game` means one player object can sit in two games without confusion, and the game can be reset by clearing one map. See [Composition](#composition) and [Aggregation](#aggregation).

> **Key insight:** A snake and a ladder are the same object: "if you land on square A, move to square B". Modelling them as one `Jump` stored in a `Map<Integer, Jump>` makes lookup O(1), removes duplicate logic and makes validation (no chains, no collisions) one loop.

## Class diagram

```mermaid
classDiagram
    class Game {
        -Board board
        -Dice dice
        -EndRule endRule
        -Deque~Player~ queue
        -Map~Player,Integer~ positions
        -Player winner
        ~playTurn() TurnResult
        ~playUntilWinner(int maxTurns) List~TurnResult~
        ~winner() Player
    }
    class Board {
        -int size
        -Map~Integer,Jump~ jumps
        ~size() int
        ~jumpAt(int square) Jump
        ~builder(int size) Builder$
    }
    class Builder {
        ~snake(int head, int tail) Builder
        ~ladder(int bottom, int top) Builder
        ~build() Board
    }
    class Jump {
        -int start
        -int end
        ~isSnake() boolean
    }
    class Dice {
        <<interface>>
        +roll() int
    }
    class SeededDice {
        -Random random
        +roll() int
    }
    class EndRule {
        <<interface>>
        +target(int position, int roll, int size) int
    }
    class ExactRollToWin {
        +target(int position, int roll, int size) int
    }
    class Player {
        -String name
    }
    class TurnResult {
        ~Player player
        ~int roll
        ~int from
        ~int to
        ~Jump jump
        ~boolean won
    }
    Game --> Board
    Game --> Dice
    Game --> EndRule
    Game o-- Player
    Game ..> TurnResult : creates
    Board *-- Jump
    Builder ..> Board : builds
    Dice <|.. SeededDice
    EndRule <|.. ExactRollToWin
```

## Patterns and why

**Strategy for dice (`Dice`, `SeededDice`).** The game asks for "the next roll" and does not care where it comes from. `SeededDice` wraps `new Random(seed)`; because `java.util.Random` is specified to produce the same sequence for the same seed, a simulation is reproducible run after run. A scripted die for unit tests is a three-line class. This is the [Dependency Inversion Principle (DIP)](#dependency-inversion-principle-dip) at its most practical: the high-level loop depends on an abstraction, so the low-level randomness can be replaced.

**Strategy for the end-of-board rule (`EndRule`, `ExactRollToWin`).** Rule sets disagree about overshooting: stay put, bounce back by the excess, or simply win. Each is a class implementing `target(position, roll, size)`. `Game.playTurn` stays closed to modification (Open/Closed) when a new house rule arrives. See [Strategy](#strategy).

**Builder with validation (`Board.Builder`).** A board has many optional parts and several cross-cutting invariants (no chains, no collisions, nothing on the first or last square). The builder collects jumps with readable calls (`.ladder(3, 22).snake(17, 4)`), checks each one as it is added, checks the cross-jump rules in `build()`, and only then produces an immutable `Board`. Invalid boards never exist. See [Builder](#builder) and the [Fail Fast Principle](#fail-fast-principle).

**Pattern deliberately not used: separate `Snake` and `Ladder` subclasses with polymorphic `apply()`.** It looks object-oriented, but both would contain the same one line (`return end;`). Polymorphism earns its keep when behaviour differs; here only the direction differs, and that is data. One `Jump` class with `isSnake()` is simpler and still lets the UI draw them differently. Likewise, I would not use State for the game: it has two states (running, finished), and a `winner != null` check expresses that completely.

> **Interview tip:** When you reject a pattern, say why in one sentence. "Snake and Ladder differ only in data, not behaviour, so they are one class" shows more judgement than drawing two subclasses.

## Key flow

```mermaid
sequenceDiagram
    participant C as Caller
    participant G as Game
    participant D as Dice
    participant R as EndRule
    participant B as Board
    C->>G: playTurn()
    G->>G: guard no winner yet
    G->>G: pollFirst player from queue
    G->>D: roll()
    D-->>G: 6
    G->>R: target(26, 6, 30)
    R-->>G: 26 (overshoot, stay)
    G->>B: jumpAt(landed) only if token moved
    B-->>G: Jump or null
    G->>G: update position, check win
    G->>G: addLast player unless won
    G-->>C: TurnResult
```

A turn takes the player at the front of the queue, rolls, asks the `EndRule` where the token lands, and then asks the board whether that square starts a jump. Following a jump is a single lookup, not a loop: because the builder guarantees no jump ends on another jump's start, one hop is always final. If the new square is the last one the player wins and is not re-queued; otherwise they go to the back of the queue. The method returns a `TurnResult` value rather than printing, so the same loop serves a console, a UI or a test.

## Code

The program first shows the builder rejecting a board where a ladder leads straight onto a snake's head, then plays a full three-player game on a 30-square board with a seeded die. Ben reaches square 26 early and has to wait for an exact 4.

```java
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

// ---- Model ----
final class Player {
    private final String name;
    Player(String name) { this.name = name; }
    String name() { return name; }
}

final class Jump {
    private final int start, end;
    Jump(int start, int end) { this.start = start; this.end = end; }
    int start() { return start; }
    int end() { return end; }
    boolean isSnake() { return end < start; }
    @Override public String toString() { return (isSnake() ? "snake " : "ladder ") + start + "->" + end; }
}

// ---- Board (built and validated by its Builder) ----
final class Board {
    private final int size;
    private final Map<Integer, Jump> jumps; // keyed by start square

    private Board(int size, Map<Integer, Jump> jumps) {
        this.size = size;
        this.jumps = Collections.unmodifiableMap(new LinkedHashMap<>(jumps));
    }

    int size() { return size; }
    Jump jumpAt(int square) { return jumps.get(square); }
    int jumpCount() { return jumps.size(); }

    static Builder builder(int size) { return new Builder(size); }

    static final class Builder {
        private final int size;
        private final Map<Integer, Jump> jumps = new LinkedHashMap<>();
        Builder(int size) {
            if (size < 10) throw new IllegalArgumentException("board too small: " + size);
            this.size = size;
        }
        Builder snake(int head, int tail) {
            if (head <= tail) throw new IllegalArgumentException("snake must go down: " + head + "->" + tail);
            return add(new Jump(head, tail));
        }
        Builder ladder(int bottom, int top) {
            if (top <= bottom) throw new IllegalArgumentException("ladder must go up: " + bottom + "->" + top);
            return add(new Jump(bottom, top));
        }
        private Builder add(Jump j) {
            if (j.start() <= 1 || j.start() >= size || j.end() < 1 || j.end() > size)
                throw new IllegalArgumentException(j + " must start in 2.." + (size - 1) + " and end in 1.." + size);
            if (jumps.containsKey(j.start()))
                throw new IllegalArgumentException(j + " collides with " + jumps.get(j.start()));
            jumps.put(j.start(), j);
            return this;
        }
        Board build() {
            for (Jump j : jumps.values()) {
                if (jumps.containsKey(j.end()))
                    throw new IllegalArgumentException(j + " chains into " + jumps.get(j.end()));
            }
            return new Board(size, jumps);
        }
    }
}

// ---- Strategies ----
interface Dice { int roll(); }

class SeededDice implements Dice {
    private final Random random;
    SeededDice(long seed) { this.random = new Random(seed); }
    public int roll() { return random.nextInt(6) + 1; }
}

/** Decides where a token lands when a roll would go past the last square. */
interface EndRule { int target(int position, int roll, int size); }

class ExactRollToWin implements EndRule {
    public int target(int position, int roll, int size) {
        return position + roll > size ? position : position + roll;
    }
}

// ---- Game loop ----
final class TurnResult {
    final Player player;
    final int roll, from, to;
    final Jump jump;   // null when no snake or ladder was hit
    final boolean won;
    TurnResult(Player player, int roll, int from, int to, Jump jump, boolean won) {
        this.player = player; this.roll = roll; this.from = from; this.to = to; this.jump = jump; this.won = won;
    }
    @Override public String toString() {
        String s = String.format("%-5s rolls %d: %2d -> %2d", player.name(), roll, from, to);
        if (jump != null) s += " via " + jump;
        if (from == to) s += " (needs exact roll)";
        return won ? s + "  WINS" : s;
    }
}

class Game {
    private final Board board;
    private final Dice dice;
    private final EndRule endRule;
    private final Deque<Player> queue = new ArrayDeque<>();
    private final Map<Player, Integer> positions = new LinkedHashMap<>();
    private Player winner;

    Game(Board board, Dice dice, EndRule endRule, List<Player> players) {
        if (players.size() < 2) throw new IllegalArgumentException("need at least 2 players");
        this.board = board; this.dice = dice; this.endRule = endRule;
        for (Player p : players) { queue.addLast(p); positions.put(p, 1); }
    }

    TurnResult playTurn() {
        if (winner != null) throw new IllegalStateException("game over, " + winner.name() + " won");
        Player p = queue.pollFirst();
        int from = positions.get(p);
        int roll = dice.roll();
        int landed = endRule.target(from, roll, board.size());
        Jump jump = landed == from ? null : board.jumpAt(landed);
        int to = jump == null ? landed : jump.end();
        positions.put(p, to);
        boolean won = to == board.size();
        if (won) winner = p; else queue.addLast(p);
        return new TurnResult(p, roll, from, to, jump, won);
    }

    List<TurnResult> playUntilWinner(int maxTurns) {
        List<TurnResult> log = new ArrayList<>();
        for (int i = 0; i < maxTurns && winner == null; i++) log.add(playTurn());
        if (winner == null) throw new IllegalStateException("no winner after " + maxTurns + " turns");
        return log;
    }

    Player winner() { return winner; }
}

public class Main {
    public static void main(String[] args) {
        try {
            Board.builder(30).ladder(3, 12).snake(12, 4).build();
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected board: " + e.getMessage());
        }

        Board board = Board.builder(30)
                .ladder(3, 22).ladder(5, 8).ladder(11, 26).ladder(20, 29)
                .snake(17, 4).snake(19, 7).snake(21, 9).snake(27, 1)
                .build();
        System.out.println("Board: " + board.size() + " squares, " + board.jumpCount() + " jumps");

        List<Player> players = new ArrayList<>();
        players.add(new Player("Asha"));
        players.add(new Player("Ben"));
        players.add(new Player("Chen"));
        Game game = new Game(board, new SeededDice(16), new ExactRollToWin(), players);

        for (TurnResult t : game.playUntilWinner(200)) System.out.println(t);
        try {
            game.playTurn();
        } catch (IllegalStateException e) {
            System.out.println("Extra turn: " + e.getMessage());
        }
    }
}
```

```output
Rejected board: ladder 3->12 chains into snake 12->4
Board: 30 squares, 8 jumps
Asha  rolls 4:  1 ->  8 via ladder 5->8
Ben   rolls 5:  1 ->  6
Chen  rolls 4:  1 ->  8 via ladder 5->8
Asha  rolls 5:  8 -> 13
Ben   rolls 2:  6 ->  8
Chen  rolls 5:  8 -> 13
Asha  rolls 6: 13 ->  7 via snake 19->7
Ben   rolls 3:  8 -> 26 via ladder 11->26
Chen  rolls 5: 13 -> 18
Asha  rolls 6:  7 -> 13
Ben   rolls 6: 26 -> 26 (needs exact roll)
Chen  rolls 3: 18 ->  9 via snake 21->9
Asha  rolls 3: 13 -> 16
Ben   rolls 6: 26 -> 26 (needs exact roll)
Chen  rolls 6:  9 -> 15
Asha  rolls 5: 16 ->  9 via snake 21->9
Ben   rolls 4: 26 -> 30  WINS
Extra turn: game over, Ben won
```

Because the die is seeded, this output is identical on every run and every JVM, which is exactly what a regression test needs. Changing `new SeededDice(16)` to a different seed gives a different but equally reproducible game.

## Concurrency and edge cases

A single game is inherently sequential: one token moves at a time, so there is no contention inside `playTurn` in a local game. Concurrency appears at the service level:

- **Many games on one server.** Each `Game` owns its queue and positions, and `Board` is immutable, so a thousand games can share one `Board` instance with no locking at all. This is the payoff of keeping position out of `Board` and `Player` (see [Immutability](#immutability)).
- **Clients pressing "roll" at the same time.** If turns arrive over the network, make `playTurn` take the requesting player and run under the game's lock: check that the player is at the front of the queue, roll, move, re-queue, all as one atomic step. Otherwise two quick requests can both roll for the same player.
- **Shared dice.** `java.util.Random` is thread-safe but contended when shared across threads, and `ThreadLocalRandom` cannot be seeded. Give each game its own `Dice` instance; that keeps games independent and reproducible.
- **Game registry.** Keep active games in a `ConcurrentHashMap<String, Game>`; creating and finishing games then needs no global lock.

Edge cases the design handles or rejects explicitly:

- A ladder ending on a snake's head (or any chain): rejected in `build()` with the two jumps named.
- Two jumps starting on the same square: rejected when the second is added.
- A jump starting on square 1 or on the last square, or pointing off the board: rejected.
- A "snake" that goes up or a "ladder" that goes down: rejected by `snake()` and `ladder()`.
- An overshooting roll: the token stays put and no jump is applied to the square it already occupies.
- Fewer than two players: rejected by the `Game` constructor.
- Calling `playTurn` after someone has won: `IllegalStateException`.
- A game that never ends (a pathological board where an exact roll is unreachable): `playUntilWinner(maxTurns)` stops with an error instead of looping forever.

> **Watch out:** Do not follow jumps in a `while` loop "in case one leads to another". If your board allows chains, a snake-ladder cycle hangs the game. Reject chains when the board is built and a single lookup becomes correct by construction.

## Follow-ups interviewers ask

**1. "Bounce back on overshoot instead of staying put."** Add a new `EndRule`. Nothing else changes, which is Open-Closed in action:

```java
class BounceBack implements EndRule {
    public int target(int position, int roll, int size) {
        int raw = position + roll;
        return raw <= size ? raw : size - (raw - size);   // 28 + 5 on 30 -> 27
    }
}
```

`Game`, `Board` and `Dice` are untouched; the caller passes `new BounceBack()` instead of `new ExactRollToWin()`.

**2. "Use two dice."** A `TwoDice` implementing `Dice` that returns the sum of two rolls. If the rules need the individual faces (doubles give a bonus), return a small `Roll` value object instead of an `int`; that is the one change that would touch `Game`.

**3. "A six gives another roll; three sixes in a row forfeit the turn."** The turn now contains several rolls, so `playTurn` gains an inner loop, or you extract a `TurnPolicy` strategy. `Board`, `Jump` and `Dice` do not change. Worked in the Practice section.

**4. "Keep playing until everyone but one finishes, and print the ranking."** Replace the single `winner` field with a `List<Player> finished` and end when one player remains in the queue. The turn logic is unchanged.

**5. "Add special squares: skip a turn, or swap places with the leader."** Generalise `Jump` into a `Square` effect with `Jump` as one implementation. This is the point at which polymorphism starts to pay, because behaviours now really differ. A sealed set of effects (in Java 17+ you could use a sealed interface) is a good fit; on Java 8 a plain interface with a few implementations works.

**6. "Make it an online game."** Add a `GameService` that maps game ids to `Game` objects, validates "is it this player's turn" under the game's lock and publishes each `TurnResult` to subscribers through an [Observer](#observer)-style listener. The domain classes stay as they are.

## Common mistakes

- **Separate `Snake` and `Ladder` classes with copied code.** Fix: one `Jump(start, end)`; direction is data.
- **Calling `Math.random()` inside the game.** Fix: inject a `Dice`; use a seeded or scripted implementation in tests.
- **Storing position in `Player` or on the `Board`.** Fix: positions are game state, kept in a map owned by `Game`.
- **No board validation, or validation scattered across the game loop.** Fix: validate once in the builder and make `Board` immutable.
- **Hard-coding the exact-roll rule in the loop.** Fix: make it an `EndRule` strategy and state the assumption at the start of the interview.
- **Using an index into a player list with modulo arithmetic and breaking when someone leaves.** Fix: a `Deque<Player>` turn queue: poll from the front, re-add at the back, simply do not re-add finished players.
- **Printing from deep inside `Game`.** Fix: return `TurnResult` values; let the caller decide how to display them.

## Interview questions

**Q: Why model snakes and ladders as one class?**
Both mean "landing on square A moves you to square B"; only the direction differs, and direction can be derived from the two numbers. One `Jump` class removes duplicate logic, stores everything in one map for O(1) lookup, and lets one validation loop check chains and collisions across both kinds.

**Q: How do you make a dice game deterministic for tests?**
Put rolling behind a `Dice` interface and inject it. For simulations use `new Random(seed)`, whose sequence is fixed by its specification for a given seed. For unit tests use a scripted die that returns a given sequence, so a test can say "roll 4, then 6" and assert exact positions.

**Q: What does the board validate, and why at build time?**
Snakes go down and ladders go up, nothing starts on the first or last square or points off the board, no two jumps share a start, and no jump ends where another starts. Checking at build time means an invalid board can never be played, and the game loop can trust the board and stay simple.

**Q: Why use a `Deque` for turn order?**
Taking the player from the front and re-adding them at the back models round-robin directly. Removing a finished player is just "do not re-add", with no index arithmetic to fix up. It also makes features like "skip a turn" or "extra turn" simple queue operations.

**Q: Where does the player's position live and why?**
In a `Map<Player, Integer>` inside `Game`. Position is part of one game's state, not part of a player's identity, and certainly not part of the board's layout. Keeping it in the game lets the board be immutable and shared, and lets the same player join another game.

**Q: Why does `playTurn` return a `TurnResult` instead of printing?**
It keeps the domain free of I/O. The same result can drive a console, a GUI, a network message or a test assertion. It is a small immutable value, which also makes it safe to hand to other threads, such as a broadcaster in an online version.

**Q: Follow-up: how would you support "bounce back" on overshoot?**
Write a `BounceBack` class implementing `EndRule` that reflects the excess off the last square, and pass it to the `Game` constructor. `Game.playTurn` already asks the rule for the target square, so the loop does not change. That is the Open-Closed Principle applied to a house rule.

**Q: Follow-up: two players click "roll" at the same moment in an online version. What goes wrong and how do you fix it?**
Without coordination both requests could read the same front-of-queue player, both roll, and the player moves twice. Make the turn an atomic operation on the game: take the game's lock, verify the requester is the player at the front, roll, move and re-queue, then release. Different games use different locks, so they never block each other.

**Q: Follow-up: is a ladder ending on the last square allowed?**
Yes in this design: it is a legitimate (and lucky) win, and it does not create a chain. What is rejected is a jump *starting* on the last square, because nobody would ever "land" on it without already having won, and a snake there would make winning impossible.

## Practice

Extend the game with a common house rule: rolling a 6 gives the same player another roll, but rolling three 6s in a row cancels the whole turn and returns the token to where it started that turn. The extra roll still respects the exact-roll rule and still follows snakes and ladders. Use a scripted die so the scenario is reproducible.

**Hint:** Remember the position at the start of the turn and count consecutive sixes inside one `playTurn` call.

<details>
<summary>Show solution</summary>

`playTurn` now loops: it keeps rolling while the roll is a 6, applies each move (with the exact-roll check and a single jump lookup), and stops on a non-six or a win. If the third six arrives, the token goes back to `startOfTurn` and the turn ends. The board and dice are unchanged; only the turn policy moved.

```java
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

interface Dice { int roll(); }

class ScriptedDice implements Dice {
    private final int[] values;
    private int next;
    ScriptedDice(int... values) { this.values = values.clone(); }
    public int roll() { return values[next++]; }
}

class Game {
    private static final int MAX_SIXES = 3;
    private final int size;
    private final Map<Integer, Integer> jumps;
    private final Dice dice;
    private final Deque<String> queue = new ArrayDeque<>();
    private final Map<String, Integer> positions = new LinkedHashMap<>();

    Game(int size, Map<Integer, Integer> jumps, Dice dice, String... players) {
        this.size = size; this.jumps = jumps; this.dice = dice;
        for (String p : players) { queue.addLast(p); positions.put(p, 1); }
    }

    /** One full turn: keeps rolling while sixes come up; the third six cancels the whole turn. */
    String playTurn() {
        String player = queue.pollFirst();
        int startOfTurn = positions.get(player);
        int pos = startOfTurn, sixes = 0;
        StringBuilder log = new StringBuilder(player + ":");
        while (true) {
            int roll = dice.roll();
            log.append(' ').append(roll);
            if (roll == 6 && ++sixes == MAX_SIXES) {
                pos = startOfTurn;
                log.append(" -> third six, turn forfeited");
                break;
            }
            if (pos + roll <= size) {
                pos += roll;
                Integer jumpEnd = jumps.get(pos);
                if (jumpEnd != null) pos = jumpEnd;
            }
            if (pos == size || roll != 6) break;
        }
        positions.put(player, pos);
        if (pos != size) queue.addLast(player);
        return log + " | now on " + pos + (pos == size ? " WINS" : "");
    }
}

public class Main {
    public static void main(String[] args) {
        Map<Integer, Integer> jumps = new HashMap<>();
        jumps.put(9, 24);   // ladder
        jumps.put(23, 5);   // snake
        Dice dice = new ScriptedDice(6, 1,   4,   6, 6, 6,   6, 3,   1);
        Game g = new Game(30, jumps, dice, "Asha", "Ben");
        for (int i = 0; i < 5; i++) System.out.println(g.playTurn());
    }
}
```

```output
Asha: 6 1 | now on 8
Ben: 4 | now on 5
Asha: 6 6 6 -> third six, turn forfeited | now on 8
Ben: 6 3 | now on 14
Asha: 1 | now on 24
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Core model | One `Jump(start, end)` in a `Map<Integer, Jump>`; a snake just goes down |
| Validation | Builder rejects chains, collisions, jumps starting on the first/last square, wrong directions |
| Randomness | `Dice` interface; `new Random(seed)` for simulations, scripted dice for tests |
| Turn order | `Deque<Player>`: poll front, add back, do not re-add the winner |
| State | Positions live in `Game`, not in `Player` or `Board` |
| Rules | `EndRule` strategy (exact roll, bounce back) keeps the loop closed |
| Jumps | One lookup per move; no while-loop because chains are impossible |
| Concurrency | Immutable shared `Board`; per-game lock and per-game dice online |

## Quiz

```quiz
[
  {"q": "What is the cleanest way to model snakes and ladders?", "options": ["Abstract Jump with Snake and Ladder subclasses overriding apply()", "Two separate maps with separate lookup code", "One Jump(start, end) class in a map keyed by start square", "A 2D array of the whole board"], "answer": 2, "why": "They differ only in direction, which is data; one class in one map gives O(1) lookup and a single validation loop."},
  {"q": "Why inject a Dice interface instead of calling Math.random() in Game?", "options": ["Math.random() is not thread-safe", "So tests and simulations can control or reproduce the rolls", "Interfaces run faster", "Math.random() cannot return 6"], "answer": 1, "why": "Injected dice make the game deterministic under test: seeded for simulations, scripted for unit tests."},
  {"q": "A ladder from 3 to 12 and a snake from 12 to 4 are added. What should happen?", "options": ["The board build fails because the ladder chains into the snake", "The token follows both jumps in a loop", "Only the snake is kept", "It is allowed; the game follows jumps until none remain"], "answer": 0, "why": "Rejecting chains at build time removes cycles and lets the game follow at most one jump per move."},
  {"q": "With the exact-roll rule, a player on 27 of 30 rolls 5. Where do they end the turn?", "options": ["30, they win", "28, bounced back", "1, back to the start", "27, they stay put"], "answer": 3, "why": "Overshooting under ExactRollToWin leaves the token where it is; bouncing back would be a different EndRule."},
  {"q": "Where should each player's current square be stored?", "options": ["In a field on Player", "In a map owned by Game", "In the Board", "In the Dice"], "answer": 1, "why": "Position is per-game state; keeping it in Game lets Board stay immutable and shared, and lets a Player join other games."}
]
```
