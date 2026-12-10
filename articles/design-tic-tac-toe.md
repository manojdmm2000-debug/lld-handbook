---
title: Design Tic-Tac-Toe
importance: High
minutes: 25
summary: A Tic-Tac-Toe engine for any N×N board with O(1) win detection from row, column and diagonal counters, strict turn validation, draw detection and pluggable player strategies.
---

> **In one line:** Tic-Tac-Toe is small enough that the interviewer is grading structure, not cleverness: one class that owns every rule, a board that only stores cells, an O(1) win check from running counters, and players whose moves come from a swappable strategy.

> **Analogy:** Think of a referee with a scorecard at a game of noughts and crosses. The players only point at squares; the referee checks whose turn it is, refuses taken squares, and after each mark adds one tally to that mark's row, column and diagonal instead of re-reading the whole grid. Where the analogy breaks: a human referee can glance at nine squares for free, while a program on a 1000×1000 board cannot afford to rescan after every move, which is exactly why the tallies matter.

"Design Tic-Tac-Toe. Two players, a 3×3 board, the usual rules. Then make it work for N×N." The shape of the problem is **a rule engine around a tiny data structure**. Anyone can hard-code eight winning lines; the interviewer is watching for three other things. Do the rules live in one place? Is the win check proportional to the move or to the board? Can a human, a bot and a test script play through the same interface? Get those right and every follow-up becomes an addition rather than a rewrite.

## Requirements

### Clarifying questions

1. **Board size?** 3×3 by default, but any N ≥ 3 must work. Assume a square board.
2. **What counts as a win?** A full row, column or either main diagonal of one symbol, so N in a row on an N×N board. "K in a row on a larger board" (Gomoku style) is a follow-up, because it changes the win check.
3. **How many players?** Two, X and O, with X moving first unless configured otherwise. More players are a follow-up.
4. **Who are the players?** Humans at a keyboard, bots, or a test script. Assume moves come from a strategy object so all three are interchangeable.
5. **What happens on an invalid move?** Reject it with a clear reason (off the board, cell taken, not your turn, game over) and let the same player try again. Nothing on the board changes.
6. **Is a draw declared early when no line can be won any more?** Assume no: a draw is declared when the board is full with no winner. Early draw detection is a follow-up.
7. **Is the game played over a network?** Not in the core design, but the move method must be safe if two requests for the same turn arrive at once.
8. **Do we need undo or replay?** Keep a move history so either can be added; undo is the Practice exercise.

> **Interview tip:** Question 2 is the one to ask out loud. "N in a row on N×N" allows the counter trick; "K in a row on N×N" does not. Saying so early shows you know the win check is the algorithmic heart of the problem.

### Functional

- Create a game for an N×N board and two players with different symbols.
- Accept a move (symbol, row, column) and validate it: game still running, correct turn, inside the board, cell free.
- After each valid move, detect a win in O(1) or a draw when the board is full.
- Alternate turns automatically; refuse every move once the game is over.
- Let each player produce moves through a pluggable strategy (scripted, simple bot, human input).
- Render the board as text.

### Non-functional

- **Correctness first:** an invalid move never changes any state; the counters and the board always agree.
- **Performance:** each move is O(1) time; memory is O(N²) for the cells and O(N) for the counters.
- **Testability:** deterministic games without a console, by scripting moves.
- **Extensibility:** new player types and board sizes without editing the rule engine.
- **Thread safety:** a single game can receive concurrent move requests (double taps, two devices) without accepting two moves for one turn.

### Out of scope

Graphics, persistence, matchmaking, timers per move, ratings, chat, and a perfect-play AI (minimax is discussed as a follow-up but not built). Network transport is reduced to "concurrent calls to `play`".

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Game` | The rule engine: turn order, validation, applying a move, deciding win or draw | `play`, `run`, `current`, `status` |
| `Board` | Stores cells and answers questions about them; knows no rules | `inside`, `isFree`, `place`, `isFull`, `render` |
| `WinTracker` | Running sums per row, column and diagonal; reports a completed line in O(1) | `record` |
| `Move` | Immutable value: row, column, symbol | fields, `toString` |
| `Symbol` | X or O, each with a weight of +1 or −1 | `weight` |
| `GameStatus` | `IN_PROGRESS`, `X_WON`, `O_WON`, `DRAW` | enum constants |
| `Player` | A name, a symbol and the strategy that picks its moves | fields |
| `MoveStrategy` | Interface: choose the next cell for a given board | `nextCell` |
| `ScriptedStrategy`, `FirstFreeStrategy` | A replayable script for tests, a trivial bot | `nextCell` |
| `InvalidMoveException` | Carries the reason a move was refused | constructor |

**Relationships.** `Game` **composes** its `Board` and `WinTracker`: they are created in its constructor, never shared, and die with it. `Game` has an **association** with two `Player` objects that are passed in and could play another game afterwards. Each `Player` **aggregates** a `MoveStrategy` supplied from outside. `ScriptedStrategy` and `FirstFreeStrategy` **realize** `MoveStrategy`. `Board` and `WinTracker` **depend** on `Move` only as an argument. Neither `Board` nor `Player` references `Game`, which keeps the rules in one class ([Single Responsibility Principle (SRP)](#single-responsibility-principle-srp)).

## Class diagram

```mermaid
classDiagram
    class Game {
        -Board board
        -WinTracker tracker
        -Player[] players
        -int turn
        -GameStatus status
        -List~Move~ history
        +play(Symbol who, int row, int col) GameStatus
        +run() GameStatus
        +current() Player
        +status() GameStatus
    }
    class Board {
        -int size
        -Symbol[][] cells
        -int filled
        +inside(int r, int c) boolean
        +isFree(int r, int c) boolean
        +place(Move m)
        +isFull() boolean
        +render() String
    }
    class WinTracker {
        -int n
        -int[] rows
        -int[] cols
        -int diag
        -int anti
        +record(Move m) boolean
    }
    class Move {
        +int row
        +int col
        +Symbol symbol
    }
    class Symbol {
        <<enumeration>>
        X
        O
    }
    class GameStatus {
        <<enumeration>>
        IN_PROGRESS
        X_WON
        O_WON
        DRAW
    }
    class Player {
        +String name
        +Symbol symbol
        +MoveStrategy strategy
    }
    class MoveStrategy {
        <<interface>>
        +nextCell(Board board) int[]
    }
    class ScriptedStrategy
    class FirstFreeStrategy
    class InvalidMoveException
    Game *-- Board
    Game *-- WinTracker
    Game --> Player : two
    Game ..> InvalidMoveException : throws
    Game --> GameStatus
    Player o-- MoveStrategy
    MoveStrategy <|.. ScriptedStrategy
    MoveStrategy <|.. FirstFreeStrategy
    Board ..> Move
    WinTracker ..> Move
    Move --> Symbol
```

## Patterns and why

**Strategy, in `MoveStrategy` with `ScriptedStrategy` and `FirstFreeStrategy`.** Where a move comes from is what changes most: console, bot, network. Behind an interface, `Game.run` asks `current().strategy.nextCell(board)` and never knows who answered. Tests use a script, which makes every game in this article deterministic without mocking a keyboard. This serves the **Open/Closed Principle**: a `MinimaxStrategy` is a new class, and the rule engine is untouched. See [Strategy](#strategy).

**A single rule engine, `Game`.** Not a GoF pattern but the decision interviewers weigh most. All validation lives in `Game.play`: game over, turn, bounds, free cell, in that order. `Board` stores cells; `Player` picks moves; neither can bypass the rules because neither can change the board. Put `checkWin` in `Board` and turns in `main`, and the online version must copy the turn logic into a server handler.

**Incremental aggregate, in `WinTracker`.** Instead of scanning the board after each move, keep one integer per row, per column and per diagonal. X adds +1 to every line it touches, O adds −1. A line is complete exactly when its absolute value reaches N, because the only way to reach +N with N cells is N X marks. Pay O(1) per update to get O(1) per query.

**Fail fast, in `InvalidMoveException`.** An invalid move is refused before anything is mutated, with a reason the caller can show. `play` either applies the whole move or nothing. See [Fail Fast Principle](#fail-fast-principle).

**Deliberately not used: State for the game status.** A `GameState` hierarchy (`InProgressState`, `WonState`, `DrawState`) is the reflex answer, but the only behaviour that differs between states is "accept moves or refuse them", which is one `if` at the top of `play`. An enum is clearer. Reach for [State](#state) when each phase has several behaviours, as in a lobby, a timed match or a best-of-three series.

> **Key insight:** The win check is O(1) because a move can only complete a line it is on. At most four lines pass through any cell (its row, its column, and up to two diagonals), so after a move there are at most four counters to look at, whatever the board size.

## Key flow

```mermaid
sequenceDiagram
    participant G as Game
    participant P as Player
    participant S as MoveStrategy
    participant B as Board
    participant W as WinTracker
    G->>G: current()
    G->>P: strategy
    P-->>G: MoveStrategy
    G->>S: nextCell(board)
    S-->>G: (2, 0)
    G->>G: check status and turn
    G->>B: inside(2, 0), isFree(2, 0)
    B-->>G: true, true
    G->>B: place(X at 2,0)
    G->>W: record(X at 2,0)
    W-->>G: true (anti-diagonal is +3)
    G->>G: status = X_WON
```

The engine asks the current player's strategy for a cell, then validates in a fixed order: game running, right turn, on the board, free. Only then does it touch the board and the tracker, which updates the lines through the cell and reports whether any reached ±N. If so the game is won; otherwise a full board means a draw; otherwise the turn passes. A rejected move leaves the turn where it was, so the same player is asked again.

## Code

One file, the whole design. Three games run: a 3×3 game where O's script contains a taken cell and an off-board cell before X wins on the anti-diagonal, a 3×3 draw, and a 4×4 game where O moves first against the first-free bot and wins a column. The last lines show a move after the game ended and a move out of turn.

```java
import java.util.*;

// ---- Model ----
enum Symbol {
    X(1), O(-1);
    final int weight;                       // +1 for X, -1 for O: one counter per line serves both players
    Symbol(int weight) { this.weight = weight; }
}

enum GameStatus { IN_PROGRESS, X_WON, O_WON, DRAW }

final class Move {
    final int row, col;
    final Symbol symbol;
    Move(int row, int col, Symbol symbol) { this.row = row; this.col = col; this.symbol = symbol; }
    public String toString() { return symbol + "@(" + row + "," + col + ")"; }
}

class InvalidMoveException extends RuntimeException {
    InvalidMoveException(String msg) { super(msg); }
}

// ---- Board: cells only, no rules about turns or winning ----
class Board {
    private final int size;
    private final Symbol[][] cells;
    private int filled;
    Board(int size) {
        if (size < 3) throw new IllegalArgumentException("size must be >= 3");
        this.size = size; this.cells = new Symbol[size][size];
    }
    int size() { return size; }
    boolean inside(int r, int c) { return r >= 0 && r < size && c >= 0 && c < size; }
    boolean isFree(int r, int c) { return cells[r][c] == null; }
    void place(Move m) { cells[m.row][m.col] = m.symbol; filled++; }
    boolean isFull() { return filled == size * size; }
    String render() {
        StringBuilder sb = new StringBuilder();
        for (int r = 0; r < size; r++) {
            sb.append("    ");
            for (int c = 0; c < size; c++) sb.append(cells[r][c] == null ? '.' : cells[r][c].name().charAt(0));
            sb.append('\n');
        }
        return sb.toString();
    }
}

// ---- O(1) win detection: running sums per row, column and both diagonals ----
class WinTracker {
    private final int n;
    private final int[] rows, cols;
    private int diag, anti;
    WinTracker(int n) { this.n = n; rows = new int[n]; cols = new int[n]; }

    /** Records the move and returns true if it completes a line. */
    boolean record(Move m) {
        int w = m.symbol.weight;
        rows[m.row] += w;
        cols[m.col] += w;
        if (m.row == m.col) diag += w;
        if (m.row + m.col == n - 1) anti += w;
        return Math.abs(rows[m.row]) == n || Math.abs(cols[m.col]) == n
            || Math.abs(diag) == n || Math.abs(anti) == n;
    }
}

// ---- Players and pluggable move strategies ----
interface MoveStrategy { int[] nextCell(Board board); }

class ScriptedStrategy implements MoveStrategy {
    private final Deque<int[]> script = new ArrayDeque<>();
    ScriptedStrategy(int... rc) { for (int i = 0; i < rc.length; i += 2) script.add(new int[]{rc[i], rc[i + 1]}); }
    public int[] nextCell(Board board) {
        if (script.isEmpty()) throw new IllegalStateException("script exhausted");
        return script.poll();
    }
}

class FirstFreeStrategy implements MoveStrategy {       // a trivial "bot"
    public int[] nextCell(Board b) {
        for (int r = 0; r < b.size(); r++)
            for (int c = 0; c < b.size(); c++)
                if (b.isFree(r, c)) return new int[]{r, c};
        throw new IllegalStateException("board full");
    }
}

class Player {
    final String name;
    final Symbol symbol;
    final MoveStrategy strategy;
    Player(String name, Symbol symbol, MoveStrategy strategy) { this.name = name; this.symbol = symbol; this.strategy = strategy; }
}

// ---- Game: the only class that knows the rules ----
class Game {
    private final Board board;
    private final WinTracker tracker;
    private final Player[] players;
    private int turn;                                   // index into players
    private GameStatus status = GameStatus.IN_PROGRESS;
    private final List<Move> history = new ArrayList<>();

    Game(int size, Player first, Player second) {
        if (first.symbol == second.symbol) throw new IllegalArgumentException("players need different symbols");
        board = new Board(size); tracker = new WinTracker(size);
        players = new Player[]{first, second};
    }

    Player current() { return players[turn]; }
    GameStatus status() { return status; }
    Board board() { return board; }

    /** Validates and applies one move. Every rule lives here. */
    synchronized GameStatus play(Symbol who, int row, int col) {
        if (status != GameStatus.IN_PROGRESS) throw new InvalidMoveException("game is over: " + status);
        if (who != current().symbol) throw new InvalidMoveException("not " + who + "'s turn");
        if (!board.inside(row, col)) throw new InvalidMoveException("(" + row + "," + col + ") is off the board");
        if (!board.isFree(row, col)) throw new InvalidMoveException("(" + row + "," + col + ") is taken");
        Move m = new Move(row, col, who);
        board.place(m);
        history.add(m);
        if (tracker.record(m)) status = who == Symbol.X ? GameStatus.X_WON : GameStatus.O_WON;
        else if (board.isFull()) status = GameStatus.DRAW;
        else turn = 1 - turn;
        return status;
    }

    /** Drives the game by asking each player's strategy; bad moves are reported and retried. */
    GameStatus run() {
        while (status == GameStatus.IN_PROGRESS) {
            Player p = current();
            int[] cell = p.strategy.nextCell(board);
            try {
                play(p.symbol, cell[0], cell[1]);
                System.out.println("  " + p.name + " plays " + history.get(history.size() - 1));
            } catch (InvalidMoveException e) {
                System.out.println("  " + p.name + " rejected: " + e.getMessage());
            }
        }
        return status;
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println("Game 1: 3x3, X wins on the anti-diagonal");
        Game g1 = new Game(3,
            new Player("Asha", Symbol.X, new ScriptedStrategy(1, 1, 0, 2, 2, 0)),
            new Player("Ben", Symbol.O, new ScriptedStrategy(1, 1, 3, 0, 0, 0, 2, 2)));
        System.out.println("  result " + g1.run());
        System.out.print(g1.board().render());
        try { g1.play(Symbol.O, 2, 2); }
        catch (InvalidMoveException e) { System.out.println("  late move rejected: " + e.getMessage()); }

        System.out.println("Game 2: 3x3, nobody wins");
        Game g2 = new Game(3,
            new Player("Asha", Symbol.X, new ScriptedStrategy(0, 0, 0, 2, 1, 0, 1, 2, 2, 1)),
            new Player("Ben", Symbol.O, new ScriptedStrategy(0, 1, 1, 1, 2, 0, 2, 2)));
        System.out.println("  result " + g2.run());
        System.out.print(g2.board().render());

        System.out.println("Game 3: 4x4, O moves first against a first-free bot");
        Game g3 = new Game(4,
            new Player("Chen", Symbol.O, new ScriptedStrategy(1, 3, 0, 0, 2, 3, 3, 3, 0, 3)),
            new Player("Bot", Symbol.X, new FirstFreeStrategy()));
        System.out.println("  result " + g3.run());
        System.out.print(g3.board().render());

        System.out.println("Out-of-turn move");
        Game g4 = new Game(3, new Player("A", Symbol.X, new FirstFreeStrategy()),
                              new Player("B", Symbol.O, new FirstFreeStrategy()));
        try { g4.play(Symbol.O, 0, 0); }
        catch (InvalidMoveException e) { System.out.println("  rejected: " + e.getMessage()); }
    }
}
```

```output
Game 1: 3x3, X wins on the anti-diagonal
  Asha plays X@(1,1)
  Ben rejected: (1,1) is taken
  Ben rejected: (3,0) is off the board
  Ben plays O@(0,0)
  Asha plays X@(0,2)
  Ben plays O@(2,2)
  Asha plays X@(2,0)
  result X_WON
    O.X
    .X.
    X.O
  late move rejected: game is over: X_WON
Game 2: 3x3, nobody wins
  Asha plays X@(0,0)
  Ben plays O@(0,1)
  Asha plays X@(0,2)
  Ben plays O@(1,1)
  Asha plays X@(1,0)
  Ben plays O@(2,0)
  Asha plays X@(1,2)
  Ben plays O@(2,2)
  Asha plays X@(2,1)
  result DRAW
    XOX
    XOX
    OXO
Game 3: 4x4, O moves first against a first-free bot
  Chen plays O@(1,3)
  Bot plays X@(0,0)
  Chen rejected: (0,0) is taken
  Chen plays O@(2,3)
  Bot plays X@(0,1)
  Chen plays O@(3,3)
  Bot plays X@(0,2)
  Chen plays O@(0,3)
  result O_WON
    XXXO
    ...O
    ...O
    ...O
Out-of-turn move
  rejected: not O's turn
```

In game 1 both of Ben's bad moves are refused without consuming his turn, and his third attempt is accepted. X's win on (0,2), (1,1), (2,0) is found through the anti-diagonal counter, which only cells with `row + col == 2` touch. Game 2 fills all nine cells with no line reaching ±3. In game 3 the bot (always the first free cell) heads for the top row, but O, moving first, completes column 3 on its fourth move and so also blocks the bot's row.

> **Watch out:** Check the game status before the turn. If you check turn first, a late move by the loser after a win reports "not your turn", which is technically true but misleading; the honest answer is "game is over".

## Concurrency and edge cases

A local game has no contention. An online game does: the same player taps twice, or has the game open on a phone and a laptop, and two move requests for the same turn arrive together. Without coordination both can pass the "is it X's turn" check before either flips the turn, and X places two marks. The fix is to make check-turn, check-cell, place and switch-turn one atomic step. `Game.play` is `synchronized` for exactly this reason. The lock is per game, so different games never wait for each other, and moves within one game are sequential anyway. See [Thread Safety](#thread-safety).

The demo races eight move requests for X (each on a different free cell) against a fresh game, 500 times.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class OnlineGame {
    private final char[][] cells = new char[3][3];
    private char turn = 'X';
    private int moves;

    // Turn check, cell check, placement and turn switch form one atomic step.
    synchronized boolean play(char who, int r, int c) {
        if (who != turn || cells[r][c] != 0) return false;
        cells[r][c] = who;
        moves++;
        turn = who == 'X' ? 'O' : 'X';
        return true;
    }
    synchronized int moves() { return moves; }
}

public class Main {
    public static void main(String[] args) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(8);
        int trials = 500, exactlyOne = 0, totalAccepted = 0;
        for (int t = 0; t < trials; t++) {
            OnlineGame game = new OnlineGame();
            AtomicInteger accepted = new AtomicInteger();
            CountDownLatch start = new CountDownLatch(1);
            List<Future<?>> fs = new ArrayList<>();
            for (int i = 0; i < 8; i++) {
                final int cell = i;                    // 8 taps from X's devices, each on a different free cell
                fs.add(pool.submit(() -> {
                    start.await();
                    if (game.play('X', cell / 3, cell % 3)) accepted.incrementAndGet();
                    return null;
                }));
            }
            start.countDown();
            for (Future<?> f : fs) f.get(5, TimeUnit.SECONDS);
            if (accepted.get() == 1 && game.moves() == 1) exactlyOne++;
            totalAccepted += accepted.get();
        }
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        System.out.println(trials + " trials, 8 concurrent X moves each");
        System.out.println("  trials with exactly one accepted move: " + exactlyOne);
        System.out.println("  moves accepted in total: " + totalAccepted);
    }
}
```

```output
500 trials, 8 concurrent X moves each
  trials with exactly one accepted move: 500
  moves accepted in total: 500
```

Every trial accepts exactly one move. In a distributed setting the same rule becomes a conditional write: store a move number with the game and accept a move only if it carries the expected number ("move 5 for game 42"), which also makes a retried request idempotent.

Edge cases to mention:

- **Cell taken or off the board:** rejected with a reason; the turn does not pass.
- **Move out of turn:** rejected; checked after "game over" so the message is accurate.
- **Move after a win or draw:** rejected with the final status.
- **Win on the last cell:** must be reported as a win, not a draw. That is why the win check runs before `isFull`.
- **Both diagonals through the centre:** on odd N the centre cell updates both diagonal counters.
- **N = 1 or 2:** refused in the `Board` constructor; a 2×2 game is always won by whoever moves first (any two cells share a line), which is not a game.
- **Same symbol for both players:** refused in the `Game` constructor.

## Follow-ups interviewers ask

**1. "Add a bot that wins when it can and blocks when it must."** A new `MoveStrategy`. It needs to try a cell without committing it, so give it a copy of the board or a read-only `wouldWin(cell, symbol)` query. `Game` does not change.

```java
class WinOrBlockStrategy implements MoveStrategy {
    private final Symbol me;
    private final MoveStrategy fallback;
    WinOrBlockStrategy(Symbol me, MoveStrategy fallback) { this.me = me; this.fallback = fallback; }

    public int[] nextCell(Board board) {
        Symbol them = me == Symbol.X ? Symbol.O : Symbol.X;
        int[] win = completes(board, me);
        if (win != null) return win;
        int[] block = completes(board, them);
        return block != null ? block : fallback.nextCell(board);
    }

    private int[] completes(Board b, Symbol s) {
        for (int r = 0; r < b.size(); r++)
            for (int c = 0; c < b.size(); c++)
                if (b.isFree(r, c) && b.wouldComplete(r, c, s)) return new int[]{r, c};
        return null;
    }
}
```

`Board.wouldComplete` is a new read-only query, O(N) per cell; fine for a bot, while the engine's check stays O(1).

**2. "Perfect play."** A `MinimaxStrategy` with alpha-beta pruning, again a new class. It is exact for 3×3 (the game tree is tiny) and needs a depth limit and a heuristic for larger boards.

**3. "K in a row on an N×N board, like Gomoku."** The counter trick no longer works, because a row can hold K marks that are not contiguous. Replace `WinTracker` with a checker that walks from the last move in the four directions (horizontal, vertical, two diagonals) and counts contiguous marks: O(K) per move. Extract a `WinRule` interface so both implementations plug into `Game`.

**4. "Three players."** Give each symbol its own counter arrays (a sign trick only works for two players), and turn becomes `(turn + 1) % players.length`. `Board` and the strategies do not change.

**5. "Undo and replay."** The `history` list already records every move. Replay is "new game, apply history". Undo pops the last move and reverses its counter updates; see the Practice section. Each move is then a [Command](#command) with an inverse, or you snapshot state as a [Memento](#memento); for this game the inverse is cheaper than a snapshot.

**6. "Play it online."** Keep `Game` as is, add a thin service that maps `gameId` to `Game`, authenticates which symbol a user owns, and calls `play`. The per-game lock already handles double submits; add a move number for idempotent retries.

**7. "Detect a draw early."** A line stays winnable while it holds marks of only one symbol. Count winnable lines and declare a draw at zero; still O(1) per move.

## Common mistakes

- **Scanning the whole board after every move.** O(N²) per move, and the eight-hard-coded-lines version does not generalise. Fix: counters per line, check only the lines through the last move.
- **Rules split across classes.** `Board.place` checks for a free cell, `main` checks turns, `Player` checks bounds. Fix: `Board` stores, `Game` decides; one method validates everything.
- **Checking for a draw before a win.** The last move can complete a line and fill the board at the same time. Fix: win first, then draw.
- **Switching turns on an invalid move.** The player loses their turn for a typo. Fix: switch only after a move is applied.
- **Using the sign trick and then adding a third player.** Two symbols can share one counter; three cannot. Fix: separate counts per symbol when you generalise.

## Interview questions

**Q: How do you detect a win in O(1) per move?**
Keep one counter per row, per column and for each of the two diagonals. X adds +1 to every line through its cell and O adds −1; a line is won when its counter reaches +N or −N. A move touches at most four lines, so the check is constant time regardless of board size.

**Q: Why does the sign trick work?**
A line has N cells. Its sum is +N only if all N cells hold X, and −N only if all hold O; any mix gives an absolute value below N. It relies on there being exactly two symbols.

**Q: Where does move validation live, and in what order?**
In `Game.play`, the only method that can change the board. It checks game over, then turn, then bounds, then that the cell is free, and only then mutates. That ordering gives the most accurate error and guarantees a rejected move changes nothing.

**Q: Why is the player's move source a Strategy?**
Because it is the part that varies: console input, a bot, a network message, a test script. The engine depends on the `MoveStrategy` interface and is identical for all of them, which also makes deterministic tests trivial.

**Q: Why not use the State pattern for in-progress, won and draw?**
The only behaviour that differs is whether moves are accepted, which is one check. State classes would add three types and indirection without removing any code. It becomes worth it when phases have several distinct behaviours.

**Q: Follow-up: two requests for X's move arrive at the same time. What stops X from moving twice?**
The check-turn, place and switch-turn sequence runs under the game's lock, so the second request sees that it is now O's turn and is rejected. Across servers, store a move number and accept a move only if it matches the expected number, which is an atomic conditional update.

**Q: Follow-up: the board is 15×15 and five in a row wins. What changes?**
The counter trick breaks because counts per line do not imply contiguity. Replace the win rule with a scan from the last move in four directions counting contiguous marks, O(K) per move. Extract the rule behind an interface so `Game` keeps the same flow.

**Q: Follow-up: how would you add undo?**
Pop the last move from the history, clear its cell, subtract its weight from the same counters it added to, give the turn back to that player and set the status to in progress. Because every counter update is a pure addition, the inverse is exact and O(1).

## Practice

Add `undo()` to the game. Undo removes the last move, restores the counters exactly, gives the turn back to the player who made that move, and reopens a game that the undone move had finished. Undo on an empty history must be harmless. Show that after undoing a winning move and playing on, replaying the winning cell wins again.

**Hint:** Write one `apply(move, sign)` method that adds `sign × weight` to every line the move touches, and call it with +1 to play and −1 to undo, so the two can never drift apart.

<details>
<summary>Show solution</summary>

`apply` is shared by play and undo, so the counters are always the exact sum of the moves in the history. The undone player gets the turn back, and the status returns to in progress whatever it was. The final line replays the winning move after two undos and wins again, which shows the counters were restored correctly.

```java
import java.util.*;

enum Symbol {
    X(1), O(-1);
    final int weight;
    Symbol(int weight) { this.weight = weight; }
}

final class Move {
    final int row, col;
    final Symbol symbol;
    Move(int row, int col, Symbol symbol) { this.row = row; this.col = col; this.symbol = symbol; }
    public String toString() { return symbol + "@(" + row + "," + col + ")"; }
}

class UndoableGame {
    private final int n;
    private final Symbol[][] cells;
    private final int[] rows, cols;
    private int diag, anti;
    private final Deque<Move> history = new ArrayDeque<>();
    private Symbol turn = Symbol.X;
    private String status = "IN_PROGRESS";

    UndoableGame(int n) { this.n = n; cells = new Symbol[n][n]; rows = new int[n]; cols = new int[n]; }

    private void apply(Move m, int sign) {               // sign +1 applies, -1 reverts
        int w = m.symbol.weight * sign;
        rows[m.row] += w; cols[m.col] += w;
        if (m.row == m.col) diag += w;
        if (m.row + m.col == n - 1) anti += w;
    }

    String play(int r, int c) {
        if (!status.equals("IN_PROGRESS")) return "rejected: game over";
        if (cells[r][c] != null) return "rejected: taken";
        Move m = new Move(r, c, turn);
        cells[r][c] = turn;
        apply(m, +1);
        history.push(m);
        if (Math.abs(rows[r]) == n || Math.abs(cols[c]) == n || Math.abs(diag) == n || Math.abs(anti) == n)
            status = turn + "_WON";
        else if (history.size() == n * n) status = "DRAW";
        else turn = turn == Symbol.X ? Symbol.O : Symbol.X;
        return m + " -> " + status;
    }

    String undo() {
        if (history.isEmpty()) return "nothing to undo";
        Move m = history.pop();
        cells[m.row][m.col] = null;
        apply(m, -1);
        turn = m.symbol;                                  // the undone player moves again
        status = "IN_PROGRESS";                           // a finished game becomes live again
        return "undid " + m + ", " + turn + " to move";
    }
}

public class Main {
    public static void main(String[] args) {
        UndoableGame g = new UndoableGame(3);
        System.out.println(g.undo());
        System.out.println(g.play(0, 0));
        System.out.println(g.play(1, 1));
        System.out.println(g.play(0, 1));
        System.out.println(g.play(2, 2));
        System.out.println(g.play(0, 2));          // X wins the top row
        System.out.println(g.play(2, 0));          // refused, game is over
        System.out.println(g.undo());              // take back the winning move
        System.out.println(g.play(2, 0));          // X plays elsewhere instead
        System.out.println(g.play(0, 2));          // O blocks the top row
        System.out.println(g.undo());
        System.out.println(g.undo());
        System.out.println(g.play(0, 2));          // X replays the win: counters are consistent
    }
}
```

```output
nothing to undo
X@(0,0) -> IN_PROGRESS
O@(1,1) -> IN_PROGRESS
X@(0,1) -> IN_PROGRESS
O@(2,2) -> IN_PROGRESS
X@(0,2) -> X_WON
rejected: game over
undid X@(0,2), X to move
X@(2,0) -> IN_PROGRESS
O@(0,2) -> IN_PROGRESS
undid O@(0,2), O to move
undid X@(2,0), X to move
X@(0,2) -> X_WON
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | One rule engine (`Game`), a dumb `Board`, pluggable players |
| Win check | Counters per row, column, two diagonals; ±N means a win; O(1) |
| Validation order | Game over, turn, bounds, free cell, then mutate |
| Draw | Board full and no win; check win first |
| Players | `MoveStrategy`: script, bot, human, network |
| Concurrency | Per-game lock around check-and-place; move number across servers |
| Generalise | N×N free; K-in-a-row needs a directional scan |
| Not used | State pattern for status; an enum suffices |

## Quiz

```quiz
[
  {"q": "On a 5x5 board using +1 for X and -1 for O, which counter value means O has won that line?", "options": ["0", "5", "-5", "-1"], "answer": 2, "why": "A line of five cells sums to -5 only when all five hold O."},
  {"q": "How many counters can a single move update at most?", "options": ["Four: its row, its column and up to two diagonals", "N, one per cell in the row", "2N + 2, every line on the board", "One"], "answer": 0, "why": "A cell lies on one row, one column and at most the two main diagonals."},
  {"q": "The last free cell completes a row for X. What should the game report?", "options": ["DRAW, because the board is full", "Both a win and a draw", "An error, because the board is full", "X_WON, because the win check runs before the draw check"], "answer": 3, "why": "Checking for a win first prevents a full-board win being misreported as a draw."},
  {"q": "Why does the counter trick fail for five-in-a-row on a 15x15 board?", "options": ["Counters overflow an int", "A row can hold five X marks that are not contiguous", "Diagonals no longer exist", "The board is not square"], "answer": 1, "why": "A count per line says how many marks, not whether they are adjacent; K-in-a-row needs a scan from the last move."},
  {"q": "Where should the 'is it this player's turn?' check live?", "options": ["In Board.place", "In each MoveStrategy", "In Game.play, together with all other move validation", "In the user interface only"], "answer": 2, "why": "Keeping every rule in the one method that mutates the board means no caller can bypass it, including bots and network handlers."}
]
```
