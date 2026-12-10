---
title: Design Chess
importance: High
minutes: 28
summary: Model chess as a Board of Squares, a polymorphic Piece hierarchy that knows only its own geometry, and a Game that enforces turns, king safety and checkmate in one place.
---

> **In one line:** Chess tests whether you can split "how a piece moves" (polymorphism in each `Piece`) from "is this move allowed right now" (one rule engine in `Board` and `Game`), and get check detection right without a pile of special cases.

> **Analogy:** Think of a referee and a team of athletes. Each athlete knows what their own body can do (a knight jumps, a bishop runs diagonally), but only the referee decides whether a play is legal in the current match situation, such as "you cannot leave your king exposed". The analogy breaks where real referees judge after the fact; here the `Game` rejects the illegal move before it ever touches the board.

"Design a chess game for two players. Players take turns, the system must reject illegal moves and detect when the game ends." That is the whole prompt, and its shape is clear once you see it: a fixed-size grid, a closed family of pieces that differ only in movement rules, and a referee that validates moves in a strict order. The interviewer is not testing whether you remember en passant; they are testing whether movement rules live in the right classes and whether check detection is one general mechanism rather than a pile of special cases.

## Requirements

### Clarifying questions

| Question | Assumption I will state |
|---|---|
| Two humans on one device, or online play? | Two players, one `Game` object; online play is a follow-up |
| Do we need an AI opponent? | No; the design exposes legal-move generation so an engine can plug in later |
| Which special moves are required: castling, en passant, promotion? | Out of scope for the core; I will show where they fit |
| Must we detect check, checkmate and stalemate? | Yes, all three, because king safety is the heart of legality |
| Draw rules (threefold repetition, fifty-move rule, insufficient material)? | Out of scope; status enum leaves room for them |
| Clocks / time control? | Out of scope; a follow-up |
| How are moves entered? | Algebraic squares such as `e2` to `e4`, not full notation like `Nf3` |
| Do we need undo or move history? | Keep an append-only history; undo is a follow-up |
| Standard 8x8 board only? | Yes, set up by a factory so variants can supply their own start |

### Functional

- Set up the standard starting position.
- Players alternate turns, White first; a player cannot move on the opponent's turn.
- Each piece moves according to its own rule: king, queen, rook, bishop, knight, pawn (single and double step, diagonal capture).
- Sliding pieces (rook, bishop, queen) cannot jump over pieces; nobody can capture their own colour.
- A move that leaves the mover's own king attacked is rejected, which covers pins and moving into check.
- After each move, detect check, checkmate (in check with no legal move) and stalemate (not in check, no legal move).
- After the game ends, every move is rejected.
- Keep the list of moves played.

### Non-functional

- **Correctness over speed.** A brute-force legality check (try, look for attacks, undo) is fine for human play.
- **Extensibility.** Adding a piece type or a variant should mean new classes, not edits to `Game`.
- **Thread safety** at the `Game` level if moves can arrive from two network connections.
- **Testability.** A board can be built in any position, not only the opening.

### Out of scope

Castling, en passant, pawn promotion, repetition and fifty-move draws, clocks, notation parsing, AI, persistence and networking. Say this up front and revisit the special moves in the follow-ups, so they read as choices, not gaps.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Position` | Immutable value object for a square (file, rank); parses `"e4"` | `of(String)`, `file()`, `rank()` |
| `Piece` (abstract) | Colour plus the geometry of one piece type | `canMove(Board, Position, Position)`, `letter()` |
| `King`, `Queen`, `Rook`, `Bishop`, `Knight`, `Pawn` | One movement rule each | `canMove(...)` |
| `Board` | 8x8 grid, path checks, apply/undo, attack and check detection | `isPseudoLegal`, `leavesKingInCheck`, `isInCheck`, `hasAnyLegalMove` |
| `BoardFactory` | Builds the standard starting position | `standard()` |
| `Player` | Name and colour | `name()`, `color()` |
| `Move` | Immutable record of one move, including any captured piece | `toString()` |
| `Game` | Turn order, validation sequence, status transitions, history | `makeMove`, `status`, `sideToMoveInCheck` |
| `Color`, `GameStatus` | Enums for side and outcome | |

**Relationships.** `Game` *composes* its `Board` and its move history: they are created for one game and have no meaning outside it, so if the game dies they die. `Board` *composes* its grid of square slots, and it *aggregates* `Piece` objects: a captured piece leaves the grid but a `Move` still references it, which is why a capture can be undone. `Game` has an *association* with the two `Player` objects, which can outlive the game and play again. `Piece` subclasses only *depend* on `Board`: they receive it as a method parameter to ask "is this square empty?" and never hold a reference. A piece that stored its own position would be a second source of truth for "where is the knight". See [Composition](#composition) and [Aggregation](#aggregation) for the "if the owner dies" test.

> **Key insight:** A piece knows *shape*; the board knows *occupancy*; the game knows *whose turn and what state*. Pins, check and checkmate are not piece rules at all. They are one board-level question: "after this move, is my king attacked?"

## Class diagram

```mermaid
classDiagram
    class Game {
        -Board board
        -Player current
        -GameStatus status
        -List~Move~ history
        ~makeMove(Player player, String fromSq, String toSq) Move
        ~status() GameStatus
        ~sideToMoveInCheck() boolean
        -updateStatus() void
    }
    class Board {
        -Piece[][] grid
        ~at(Position p) Piece
        ~isPathClear(Position from, Position to) boolean
        ~isPseudoLegal(Position from, Position to) boolean
        ~leavesKingInCheck(Position from, Position to) boolean
        ~isInCheck(Color color) boolean
        ~hasAnyLegalMove(Color color) boolean
        ~applyMove(Position from, Position to) Piece
        ~undoMove(Position from, Position to, Piece captured) void
    }
    class BoardFactory {
        ~standard() Board$
    }
    class Piece {
        <<abstract>>
        -Color color
        ~letter() char
        ~canMove(Board board, Position from, Position to) boolean
    }
    class King
    class Queen
    class Rook
    class Bishop
    class Knight
    class Pawn
    class Position {
        -int file
        -int rank
        ~of(String square) Position$
    }
    class Move {
        -Player player
        -Piece piece
        -Position from
        -Position to
        -Piece captured
    }
    class Player {
        -String name
        -Color color
    }
    class Color {
        <<enumeration>>
        WHITE
        BLACK
    }
    class GameStatus {
        <<enumeration>>
        ACTIVE
        WHITE_WINS
        BLACK_WINS
        STALEMATE
    }
    Game *-- Board
    Game *-- Move
    Game --> Player
    Game --> GameStatus
    Board o-- Piece
    BoardFactory ..> Board : creates
    Piece <|-- King
    Piece <|-- Queen
    Piece <|-- Rook
    Piece <|-- Bishop
    Piece <|-- Knight
    Piece <|-- Pawn
    Piece ..> Board : asks occupancy
    Move --> Position
    Player --> Color
```

## Patterns and why

**Polymorphism over a closed hierarchy (Strategy-shaped).** Each `Piece` subclass implements `canMove` in its own way, so `Board.isPseudoLegal` calls `piece.canMove(this, from, to)` without a single `switch` on piece type. Each subclass is effectively a movement [Strategy](#strategy) bound to a colour. It serves the Open/Closed Principle (a fairy piece is a new subclass) and Liskov substitution, because every subclass honours one contract: answer only about shape and path, never mutate the board, never consider king safety.

**Factory for the starting position.** `BoardFactory.standard()` owns the knowledge of where the 32 pieces go. The `Board` constructor creates an empty grid, which is exactly what tests and puzzles need ("place a white king on e1 and a black rook on e8"). This keeps `Board` single-purpose (SRP) and lets a Chess960 variant add its own factory method. See [Factory Method](#factory-method).

**Command-like `Move` objects.** A `Move` captures who moved what, from where, to where, and which piece was taken. Because the captured piece is stored, the same object can reverse the move, which is the basis of undo and replay. This is the [Command](#command) idea in its simplest form: an action turned into data.

**Pattern deliberately not used: State for the game lifecycle.** A `Game` moves through `ACTIVE` and then exactly one terminal outcome. There is no behaviour that differs between states other than "reject everything once it is over", which is one guard clause. A full [State](#state) hierarchy (`ActiveState`, `CheckmateState`, ...) would add four classes to replace one `if`. I would introduce State only if states gained real behaviour, for example a `PAUSED` state with clocks stopped and a "draw offered" state that accepts only accept/decline actions.

> **Interview tip:** Say out loud why the pieces do not check king safety themselves. "If each piece checked for pins, I would duplicate the same simulation six times and still miss discovered checks. One board-level check covers every piece, including ones added later."

## Key flow

```mermaid
sequenceDiagram
    participant P as Player
    participant G as Game
    participant B as Board
    participant Pc as Piece
    P->>G: makeMove(player, "h5", "f7")
    G->>G: guard status is ACTIVE and player is current
    G->>B: at(from)
    B-->>G: Queen (own colour)
    G->>B: isPseudoLegal(from, to)
    B->>Pc: canMove(board, from, to)
    Pc->>B: isPathClear(from, to)
    B-->>Pc: true
    Pc-->>B: true
    B-->>G: true
    G->>B: leavesKingInCheck(from, to)
    B->>B: applyMove, isInCheck(WHITE), undoMove
    B-->>G: false
    G->>B: applyMove(from, to)
    B-->>G: captured pawn
    G->>G: record Move, switch turn
    G->>B: hasAnyLegalMove(BLACK)
    B-->>G: false
    G->>B: isInCheck(BLACK)
    B-->>G: true
    G->>G: status = WHITE_WINS
    G-->>P: Move
```

The validation order is cheapest and most general first: is the game running, is it your turn, is there a piece of your colour on the source square, does the shape fit, and only then the expensive simulation for king safety. The move is applied for real only after every check passes, so a rejected move never leaves the board half-changed. After applying, the game hands the turn over and asks one question about the side now to move: do they have any legal reply? If not, being in check means checkmate and not being in check means stalemate. That single rule replaces any notion of "checkmate detection code" separate from normal legality.

## Code

The program below plays the four-move "scholar's mate" and deliberately tries four illegal things on the way: moving out of turn, moving a pinned pawn, sliding a rook through its own pawn, and moving after the game has ended.

```java
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

// ---- Model ----
enum Color { WHITE, BLACK }

enum GameStatus { ACTIVE, WHITE_WINS, BLACK_WINS, STALEMATE }

final class Position {
    private final int file; // 0..7 = a..h
    private final int rank; // 0..7 = 1..8

    Position(int file, int rank) { this.file = file; this.rank = rank; }
    static Position of(String square) {
        if (square == null || square.length() != 2) throw new IllegalArgumentException("Bad square " + square);
        int f = square.charAt(0) - 'a', r = square.charAt(1) - '1';
        if (f < 0 || f > 7 || r < 0 || r > 7) throw new IllegalArgumentException("Off the board: " + square);
        return new Position(f, r);
    }

    int file() { return file; }
    int rank() { return rank; }
    @Override public boolean equals(Object o) {
        return o instanceof Position && ((Position) o).file == file && ((Position) o).rank == rank;
    }
    @Override public int hashCode() { return file * 8 + rank; }
    @Override public String toString() { return "" + (char) ('a' + file) + (rank + 1); }
}

final class Player {
    private final String name;
    private final Color color;
    Player(String name, Color color) { this.name = name; this.color = color; }
    String name() { return name; }  Color color() { return color; }
}

final class Move {
    private final Player player;
    private final Piece piece;
    private final Position from, to;
    private final Piece captured; // null when nothing was taken

    Move(Player player, Piece piece, Position from, Position to, Piece captured) {
        this.player = player; this.piece = piece; this.from = from; this.to = to; this.captured = captured;
    }
    @Override public String toString() {
        return piece.letter() + " " + from + (captured == null ? "-" : "x") + to;
    }
}

// ---- Pieces: each subclass owns its movement geometry ----
abstract class Piece {
    private final Color color;
    Piece(Color color) { this.color = color; }  Color color() { return color; }
    abstract char letter();
    char symbol() { return color == Color.WHITE ? letter() : Character.toLowerCase(letter()); }
    /** Shape and path rules only. King safety is checked once, by the Board, for every piece. */
    abstract boolean canMove(Board board, Position from, Position to);
}

class King extends Piece {
    King(Color c) { super(c); }  char letter() { return 'K'; }
    boolean canMove(Board b, Position from, Position to) {
        return Math.max(Math.abs(to.file() - from.file()), Math.abs(to.rank() - from.rank())) == 1;
    }
}

class Knight extends Piece {
    Knight(Color c) { super(c); }  char letter() { return 'N'; }
    boolean canMove(Board b, Position from, Position to) {
        int df = Math.abs(to.file() - from.file()), dr = Math.abs(to.rank() - from.rank());
        return df * dr == 2;
    }
}

class Rook extends Piece {
    Rook(Color c) { super(c); }  char letter() { return 'R'; }
    boolean canMove(Board b, Position from, Position to) {
        return (from.file() == to.file() || from.rank() == to.rank()) && b.isPathClear(from, to);
    }
}

class Bishop extends Piece {
    Bishop(Color c) { super(c); }  char letter() { return 'B'; }
    boolean canMove(Board b, Position from, Position to) {
        return Math.abs(to.file() - from.file()) == Math.abs(to.rank() - from.rank()) && b.isPathClear(from, to);
    }
}

class Queen extends Piece {
    Queen(Color c) { super(c); }  char letter() { return 'Q'; }
    boolean canMove(Board b, Position from, Position to) {
        boolean straight = from.file() == to.file() || from.rank() == to.rank();
        boolean diagonal = Math.abs(to.file() - from.file()) == Math.abs(to.rank() - from.rank());
        return (straight || diagonal) && b.isPathClear(from, to);
    }
}

class Pawn extends Piece {
    Pawn(Color c) { super(c); }  char letter() { return 'P'; }
    boolean canMove(Board b, Position from, Position to) {
        int dir = color() == Color.WHITE ? 1 : -1;
        int startRank = color() == Color.WHITE ? 1 : 6;
        int df = to.file() - from.file(), dr = to.rank() - from.rank();
        if (df == 0 && dr == dir) return b.at(to) == null;
        if (df == 0 && dr == 2 * dir && from.rank() == startRank) {
            return b.at(new Position(from.file(), from.rank() + dir)) == null && b.at(to) == null;
        }
        return Math.abs(df) == 1 && dr == dir && b.at(to) != null; // diagonal capture only
    }
}

// ---- Board: squares, geometry helpers, check detection ----
class Board {
    private final Piece[][] grid = new Piece[8][8];
    Piece at(Position p) { return grid[p.file()][p.rank()]; }
    void place(Piece piece, Position p) { grid[p.file()][p.rank()] = piece; }

    boolean isPathClear(Position from, Position to) {
        int sf = Integer.signum(to.file() - from.file()), sr = Integer.signum(to.rank() - from.rank());
        int f = from.file() + sf, r = from.rank() + sr;
        while (f != to.file() || r != to.rank()) {
            if (grid[f][r] != null) return false;
            f += sf; r += sr;
        }
        return true;
    }

    /** Legal ignoring king safety: a piece is there, target is not a friendly piece, the shape fits. */
    boolean isPseudoLegal(Position from, Position to) {
        Piece piece = at(from);
        if (piece == null || from.equals(to)) return false;
        Piece target = at(to);
        if (target != null && target.color() == piece.color()) return false;
        return piece.canMove(this, from, to);
    }

    Piece applyMove(Position from, Position to) {
        Piece captured = at(to);
        place(at(from), to);
        place(null, from);
        return captured;
    }

    void undoMove(Position from, Position to, Piece captured) {
        place(at(to), from);
        place(captured, to);
    }

    boolean isInCheck(Color color) {
        Position king = kingOf(color);
        for (Position p : allSquares()) {
            Piece piece = at(p);
            if (piece != null && piece.color() != color && isPseudoLegal(p, king)) return true;
        }
        return false;
    }

    /** Try the move, look at our own king, then put everything back. */
    boolean leavesKingInCheck(Position from, Position to) {
        Color mover = at(from).color();
        Piece captured = applyMove(from, to);
        boolean inCheck = isInCheck(mover);
        undoMove(from, to, captured);
        return inCheck;
    }

    boolean hasAnyLegalMove(Color color) {
        for (Position from : allSquares()) {
            Piece piece = at(from);
            if (piece == null || piece.color() != color) continue;
            for (Position to : allSquares()) {
                if (isPseudoLegal(from, to) && !leavesKingInCheck(from, to)) return true;
            }
        }
        return false;
    }

    private Position kingOf(Color color) {
        for (Position p : allSquares()) {
            Piece piece = at(p);
            if (piece instanceof King && piece.color() == color) return p;
        }
        throw new IllegalStateException("No " + color + " king on the board");
    }

    private static List<Position> allSquares() {
        List<Position> all = new ArrayList<>(64);
        for (int f = 0; f < 8; f++) for (int r = 0; r < 8; r++) all.add(new Position(f, r));
        return all;
    }

    String render() {
        StringBuilder sb = new StringBuilder();
        for (int r = 7; r >= 0; r--) {
            sb.append(r + 1).append(' ');
            for (int f = 0; f < 8; f++) sb.append(grid[f][r] == null ? '.' : grid[f][r].symbol());
            sb.append('\n');
        }
        return sb.append("  abcdefgh").toString();
    }
}

// ---- Factory: the standard starting position ----
class BoardFactory {
    static Board standard() {
        Board board = new Board();
        setUpSide(board, Color.WHITE, 0, 1);
        setUpSide(board, Color.BLACK, 7, 6);
        return board;
    }
    private static void setUpSide(Board b, Color c, int backRank, int pawnRank) {
        Piece[] back = { new Rook(c), new Knight(c), new Bishop(c), new Queen(c),
                         new King(c), new Bishop(c), new Knight(c), new Rook(c) };
        for (int f = 0; f < 8; f++) {
            b.place(back[f], new Position(f, backRank));
            b.place(new Pawn(c), new Position(f, pawnRank));
        }
    }
}

// ---- Game: turns, validation order, status ----
class Game {
    private final Board board;
    private final Player white, black;
    private final List<Move> history = new ArrayList<>();
    private Player current;
    private GameStatus status = GameStatus.ACTIVE;
    Game(Board board, Player white, Player black) {
        this.board = board; this.white = white; this.black = black; this.current = white;
    }

    synchronized Move makeMove(Player player, String fromSq, String toSq) {
        if (status != GameStatus.ACTIVE) throw new IllegalStateException("game is over: " + status);
        if (player != current) throw new IllegalStateException("not " + player.name() + "'s turn");
        Position from = Position.of(fromSq), to = Position.of(toSq);
        Piece piece = board.at(from);
        if (piece == null || piece.color() != player.color())
            throw new IllegalArgumentException("no " + player.color() + " piece on " + from);
        if (!board.isPseudoLegal(from, to))
            throw new IllegalArgumentException(piece.letter() + " cannot move " + from + "->" + to);
        if (board.leavesKingInCheck(from, to))
            throw new IllegalArgumentException(piece.letter() + " " + from + "->" + to + " leaves own king in check");

        Move move = new Move(player, piece, from, to, board.applyMove(from, to));
        history.add(move);
        current = (player == white) ? black : white;
        updateStatus();
        return move;
    }

    private void updateStatus() {
        Color side = current.color();
        if (board.hasAnyLegalMove(side)) return;
        if (!board.isInCheck(side)) status = GameStatus.STALEMATE;
        else status = side == Color.WHITE ? GameStatus.BLACK_WINS : GameStatus.WHITE_WINS;
    }

    synchronized boolean sideToMoveInCheck() { return board.isInCheck(current.color()); }
    synchronized GameStatus status() { return status; }
    synchronized List<Move> history() { return Collections.unmodifiableList(new ArrayList<>(history)); }
    synchronized String render() { return board.render(); }
}

public class Main {
    static void play(Game game, Player p, String from, String to) {
        try {
            Move m = game.makeMove(p, from, to);
            String note = game.status() != GameStatus.ACTIVE ? "  => " + game.status()
                        : game.sideToMoveInCheck() ? "  (check)" : "";
            System.out.println(p.name() + ": " + m + note);
        } catch (RuntimeException e) {
            System.out.println(p.name() + ": REJECTED " + from + "->" + to + " (" + e.getMessage() + ")");
        }
    }

    public static void main(String[] args) {
        Player alice = new Player("Alice", Color.WHITE);
        Player bob = new Player("Bob", Color.BLACK);
        Game game = new Game(BoardFactory.standard(), alice, bob);

        play(game, bob, "e7", "e5");     // wrong turn
        play(game, alice, "e2", "e4");
        play(game, bob, "e7", "e5");
        play(game, alice, "f1", "c4");
        play(game, bob, "b8", "c6");
        play(game, alice, "d1", "h5");
        play(game, bob, "f7", "f6");     // pinned pawn: would expose the king
        play(game, bob, "a8", "a6");     // rook blocked by its own pawn
        play(game, bob, "g8", "f6");
        play(game, alice, "h5", "f7");   // checkmate
        play(game, bob, "e8", "f7");     // game already over

        System.out.println(game.render());
        System.out.println("Moves played: " + game.history().size() + ", status: " + game.status());
    }
}
```

```output
Bob: REJECTED e7->e5 (not Bob's turn)
Alice: P e2-e4
Bob: P e7-e5
Alice: B f1-c4
Bob: N b8-c6
Alice: Q d1-h5
Bob: REJECTED f7->f6 (P f7->f6 leaves own king in check)
Bob: REJECTED a8->a6 (R cannot move a8->a6)
Bob: N g8-f6
Alice: Q h5xf7  => WHITE_WINS
Bob: REJECTED e8->f7 (game is over: WHITE_WINS)
8 r.bqkb.r
7 pppp.Qpp
6 ..n..n..
5 ....p...
4 ..B.P...
3 ........
2 PPPP.PPP
1 RNB.K.NR
  abcdefgh
Moves played: 7, status: WHITE_WINS
```

`f7->f6` fails because the queen on h5 pins the f7 pawn to the king on e8; the board-level simulation catches it with no pin-specific code. After `Qh5xf7`, `updateStatus` finds Black in check with no legal reply and sets `WHITE_WINS`.

## Concurrency and edge cases

In a local game there is no concurrency: one thread, two humans taking turns. It becomes real when two clients connect to a server, or when one client double-submits a move because a network retry fired. The contention point is the **read-validate-apply sequence inside `makeMove`**. If two requests for White both pass the "is it your turn?" check before either switches the turn, White moves twice. The code makes `makeMove` `synchronized` on the `Game`, so turn check, validation, apply, turn switch and status update happen as one atomic step; the read accessors are synchronized too so they never observe a half-applied move (see [Synchronization](#synchronization)).

Three more points:

- **Lock per game, not global.** Each `Game` is its own monitor, so thousands of games on a server never block each other.
- **Idempotent submission.** Each client move carries the expected ply number; the server applies it only if it equals `history.size()` and answers a retried duplicate with the stored result.
- **`Board` is not thread-safe by design.** `leavesKingInCheck` mutates the grid temporarily, which is safe only inside the `Game` lock. A parallel engine gives each thread its own board copy.

Edge cases the design must handle:

- Moving from an empty square, or a square holding the opponent's piece: rejected before any rule runs.
- Capturing your own piece: rejected generically in `isPseudoLegal`, so no piece class repeats the check.
- Pawn double step through an occupied square, and a pawn "capturing" straight ahead: both rejected by `Pawn.canMove`.
- A pinned piece moving off the pin line: caught by the king-safety simulation.
- The king moving next to the enemy king: the enemy king "attacks" adjacent squares via `King.canMove`, so the simulation rejects it.
- Stalemate versus checkmate: the same "no legal moves" test, distinguished only by `isInCheck`.
- Moves after the game ends: the first guard in `makeMove`.
- Off-board or malformed input like `"z9"`: `Position.of` fails fast with a clear message.

> **Watch out:** A common bug is detecting check only for the piece that just moved. Discovered checks (moving a bishop away to reveal a rook) are attacks by a *different* piece. Scanning all enemy pieces against the king square, as `isInCheck` does, gets this right by construction.

## Follow-ups interviewers ask

**1. "Add pawn promotion."** `Game.makeMove` gains an optional promotion choice; after applying a pawn move that lands on the last rank, the `Board` replaces the pawn with a new `Queen`/`Rook`/`Bishop`/`Knight` of the same colour. `Move` records the promoted-to piece so undo can restore the pawn. The `Piece` subclasses and `isInCheck` do not change.

**2. "Add castling."** Castling needs history: has the king or that rook ever moved? Add a `hasMoved` flag that `Game` sets when it applies a real move (not inside `Board.applyMove`, which the king-safety simulation also calls), or derive it from `history`. Then add a castling check in `Game` that verifies the squares between are empty, the king is not in check, and it does not pass through or land on an attacked square, reusing `isInCheck` on each square. `Rook`, `Bishop` and friends stay untouched.

**3. "Add en passant."** It needs the previous move, which only `Game` knows, so validate it in `Game` rather than widening every piece's `canMove` signature for one special rule.

**4. "Support a variant with a new piece."** This is pure Open-Closed. An Archbishop that moves like a bishop or a knight is a new class composed from existing rules:

```java
class Archbishop extends Piece {
    private final Piece asBishop, asKnight;
    Archbishop(Color c) { super(c); asBishop = new Bishop(c); asKnight = new Knight(c); }
    char letter() { return 'A'; }
    boolean canMove(Board b, Position from, Position to) {
        return asBishop.canMove(b, from, to) || asKnight.canMove(b, from, to);
    }
}
```

`Board`, `Game`, check detection and checkmate detection all work with it immediately; only the factory that sets up the variant board learns its starting square.

**5. "Add undo."** `Move` already stores the captured piece, so undo pops the last move, calls `board.undoMove(from, to, captured)` and hands the turn back. Status must be recomputed, since undoing checkmate reopens the game. This is the Practice exercise below.

**6. "Add chess clocks."** A `ChessClock` per game, switched by `Game` when the turn changes, with an injected time source so tests stay deterministic. Losing on time adds new `GameStatus` values; piece rules are untouched.

> **Key insight:** In every follow-up above, the six piece classes stay closed. Special moves are about *game history and board context*, so they land in `Game` and `Board`, which is exactly where that knowledge lives.

## Common mistakes

- **A giant `switch (pieceType)` in a `validateMove` method.** Fix: put each movement rule in its `Piece` subclass and call it polymorphically.
- **Each piece checking for pins or check itself.** Fix: one board-level "apply, check own king, undo" simulation covers pins, discovered checks and moving into check for every piece.
- **Pieces storing their own position (and the board storing it too).** Fix: the board is the single source of truth for where pieces are; pieces receive positions as arguments.
- **Mutating the board before validation finishes.** Fix: validate fully first; when the simulation must mutate, always undo, and keep it inside the game's lock.
- **Treating checkmate as a separate algorithm.** Fix: checkmate and stalemate are "no legal moves", split by whether the king is in check.
- **Using `int[]` or two loose ints for squares everywhere.** Fix: a small immutable `Position` value object with parsing and bounds checking in one place (see [Value Objects vs Entities](#value-objects-vs-entities)).
- **Forgetting to mention left-out rules.** Fix: list castling, en passant and promotion as out of scope at the start and show where each would go.

## Interview questions

**Q: Why does `Piece.canMove` receive the `Board` instead of each piece holding a board reference?**
A piece needs occupancy only at the moment it validates a move, so passing the board as a parameter keeps the dependency temporary. If pieces held references, every copied or simulated board would need its pieces re-pointed, and an engine searching positions in parallel would share pieces between boards by accident. A parameter keeps pieces stateless apart from colour, which also makes them trivial to test.

**Q: Where does check detection live and why there?**
In `Board.isInCheck` and `Board.leavesKingInCheck`. King safety depends on every piece on the board, not on the moving piece alone, so no single `Piece` subclass has the information. Putting it in the board means one implementation covers pins, discovered checks and king moves, and it automatically includes any piece type added later.

**Q: How do you detect checkmate versus stalemate?**
After a move, ask whether the side to move has any legal move, where legal means pseudo-legal and not leaving its own king attacked. If there is none and the king is in check, it is checkmate; if there is none and the king is not in check, it is stalemate. Both come from the same two methods, so there is no separate mate-finding logic to keep in sync.

**Q: What is the difference between a pseudo-legal and a legal move?**
A pseudo-legal move obeys the piece's shape and path rules and does not capture a friendly piece. A legal move is a pseudo-legal move that also does not leave the mover's own king attacked. Separating them is what lets `isInCheck` reuse `isPseudoLegal` to ask "can any enemy piece reach my king square?".

**Q: Is the brute-force legality check fast enough?**
For a human game, yes: the worst case is a few thousand cheap simulations per move, far below human reaction time. An engine searching millions of positions would generate moves per piece and keep attack maps incrementally, behind the same `Board` methods.

**Q: Follow-up: how would you add castling without editing every piece class?**
Castling is a king-plus-rook move that depends on history and attacked squares, so it belongs in `Game` (or a dedicated `CastlingRule`) rather than in `King.canMove`. Track whether each king and rook has moved, check the squares between are empty, and reuse `isInCheck` style attack checks on the king's start, pass-through and landing squares. Only `Game`, `Board.applyMove` (to move two pieces) and `Move` (to record it) change.

**Q: Follow-up: two clients submit a move for White at the same instant. What happens?**
`makeMove` is synchronized on the `Game`, so the two calls run one after the other. The first passes the turn check and switches the turn to Black; the second then fails "not your turn". With a client-side ply number, the server can recognise the second as a duplicate of the first and return the original result instead of an error.

**Q: Follow-up: how would you support saving and replaying a game?**
Persist the ordered list of `Move` objects, or their algebraic form, plus the starting position. Replay creates a fresh board from the same factory and re-applies each move through `makeMove`, which also re-validates the file. This is cheaper and more robust than serialising the board after every move.

## Practice

Add **undo (takeback)** to a trimmed-down chess model. A player can take back the last move; the moved piece returns to its square, any captured piece reappears, and the turn returns to the player who made the move. Undo with no history must fail clearly. Keep only the king and rook to stay small; the mechanism is the same for every piece.

**Hint:** A `Move` that stores the captured piece (possibly `null`) is all the memory you need; keep moves on a stack.

<details>
<summary>Show solution</summary>

Each `Move` records source, target, the moving piece and the captured piece. `Game` pushes moves onto an `ArrayDeque` used as a stack. `undo()` pops the last move, puts the moving piece back on its source square and the captured piece (or `null`, meaning empty) back on the target, then gives the turn to the colour of the piece that moved. No piece class changes, which is the point.

```java
import java.util.ArrayDeque;
import java.util.Deque;

enum Color { WHITE, BLACK }

abstract class Piece {
    private final Color color;
    Piece(Color color) { this.color = color; }
    Color color() { return color; }
    abstract char letter();
    abstract boolean canMove(Board b, int ff, int fr, int tf, int tr);
}

class Rook extends Piece {
    Rook(Color c) { super(c); }
    char letter() { return 'R'; }
    boolean canMove(Board b, int ff, int fr, int tf, int tr) {
        return (ff == tf || fr == tr) && b.isPathClear(ff, fr, tf, tr);
    }
}

class King extends Piece {
    King(Color c) { super(c); }
    char letter() { return 'K'; }
    boolean canMove(Board b, int ff, int fr, int tf, int tr) {
        return Math.max(Math.abs(tf - ff), Math.abs(tr - fr)) == 1;
    }
}

class Board {
    private final Piece[][] grid = new Piece[8][8];
    Piece at(int f, int r) { return grid[f][r]; }
    void place(Piece p, int f, int r) { grid[f][r] = p; }
    boolean isPathClear(int ff, int fr, int tf, int tr) {
        int sf = Integer.signum(tf - ff), sr = Integer.signum(tr - fr);
        for (int f = ff + sf, r = fr + sr; f != tf || r != tr; f += sf, r += sr)
            if (grid[f][r] != null) return false;
        return true;
    }
}

/** A move remembers everything needed to reverse it, including the captured piece. */
final class Move {
    final int ff, fr, tf, tr;
    final Piece piece, captured;
    Move(int ff, int fr, int tf, int tr, Piece piece, Piece captured) {
        this.ff = ff; this.fr = fr; this.tf = tf; this.tr = tr; this.piece = piece; this.captured = captured;
    }
    static String sq(int f, int r) { return "" + (char) ('a' + f) + (r + 1); }
    @Override public String toString() {
        return piece.letter() + " " + sq(ff, fr) + (captured == null ? "-" : "x") + sq(tf, tr);
    }
}

class Game {
    private final Board board;
    private final Deque<Move> history = new ArrayDeque<>();
    private Color turn = Color.WHITE;

    Game(Board board) { this.board = board; }

    Move move(String from, String to) {
        int ff = from.charAt(0) - 'a', fr = from.charAt(1) - '1';
        int tf = to.charAt(0) - 'a', tr = to.charAt(1) - '1';
        Piece piece = board.at(ff, fr);
        if (piece == null || piece.color() != turn) throw new IllegalArgumentException("no " + turn + " piece on " + from);
        Piece target = board.at(tf, tr);
        if (target != null && target.color() == turn) throw new IllegalArgumentException("own piece on " + to);
        if (!piece.canMove(board, ff, fr, tf, tr)) throw new IllegalArgumentException("illegal " + from + "->" + to);
        board.place(piece, tf, tr);
        board.place(null, ff, fr);
        Move m = new Move(ff, fr, tf, tr, piece, target);
        history.push(m);
        turn = turn == Color.WHITE ? Color.BLACK : Color.WHITE;
        return m;
    }

    Move undo() {
        if (history.isEmpty()) throw new IllegalStateException("nothing to undo");
        Move m = history.pop();
        board.place(m.piece, m.ff, m.fr);
        board.place(m.captured, m.tf, m.tr);   // null puts back an empty square
        turn = m.piece.color();                // the side that moved gets the turn back
        return m;
    }

    Color turn() { return turn; }
    String describe(String sq) {
        Piece p = board.at(sq.charAt(0) - 'a', sq.charAt(1) - '1');
        return sq + "=" + (p == null ? "empty" : p.color() + " " + p.letter());
    }
}

public class Main {
    public static void main(String[] args) {
        Board b = new Board();
        b.place(new King(Color.WHITE), 4, 0);
        b.place(new Rook(Color.WHITE), 0, 0);
        b.place(new King(Color.BLACK), 4, 7);
        b.place(new Rook(Color.BLACK), 0, 7);
        Game g = new Game(b);

        System.out.println("played " + g.move("a1", "a8") + ", turn " + g.turn());
        System.out.println(g.describe("a1") + ", " + g.describe("a8"));
        System.out.println("undid  " + g.undo() + ", turn " + g.turn());
        System.out.println(g.describe("a1") + ", " + g.describe("a8"));
        try {
            g.undo();
        } catch (IllegalStateException e) {
            System.out.println("undo again: " + e.getMessage());
        }
    }
}
```

```output
played R a1xa8, turn BLACK
a1=empty, a8=WHITE R
undid  R a1xa8, turn WHITE
a1=WHITE R, a8=BLACK R
undo again: nothing to undo
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Core split | Piece knows shape, Board knows occupancy and attacks, Game knows turn and status |
| Movement rules | Polymorphic `canMove` in each `Piece` subclass; no type switch |
| Legal move | Pseudo-legal and does not leave own king attacked |
| Check detection | Any enemy piece can pseudo-legally reach the king square |
| Mate vs stalemate | No legal moves; in check means mate, not in check means stalemate |
| Validation order | Status, turn, ownership, shape, king safety, then apply |
| Concurrency | `makeMove` synchronized per game; ply numbers make retries idempotent |
| Left out on purpose | Castling, en passant, promotion; they live in `Game`/`Board`, not in pieces |

## Quiz

```quiz
[
  {"q": "Where should the rule 'you may not leave your own king in check' be implemented?", "options": ["In each Piece subclass's canMove", "Once, at board level, by simulating the move and checking the king", "In the Player class", "In the King class only"], "answer": 1, "why": "King safety depends on all pieces; one board-level simulation covers pins, discovered checks and king moves for every piece type."},
  {"q": "The side to move has no legal moves and is not in check. What is the status?", "options": ["Checkmate", "The game continues", "Stalemate, a draw", "The opponent must pass"], "answer": 2, "why": "No legal moves while not in check is stalemate; the same test with check gives checkmate."},
  {"q": "Why is it a bad idea for each Piece to store its own Position?", "options": ["Positions cannot be compared", "It creates two sources of truth that can drift apart after moves and simulations", "Java does not allow it", "It makes pieces immutable"], "answer": 1, "why": "The board already records where pieces are; a second copy in the piece must be kept in sync on every move, undo and simulated move."},
  {"q": "You add a fairy piece that moves like a bishop or a knight. Which classes must change?", "options": ["Only a new Piece subclass, plus the factory that places it", "Board and Game", "Every existing Piece subclass", "GameStatus"], "answer": 0, "why": "Because Board and Game call canMove polymorphically and check detection is generic, a new subclass is enough (Open-Closed)."},
  {"q": "Two network requests both try to move for White at the same time. What prevents White moving twice?", "options": ["Making Board immutable", "Making Position a value object", "Using an enum for Color", "Making the turn check, validation, apply and turn switch one atomic synchronized step on Game"], "answer": 3, "why": "The race is between checking whose turn it is and switching it; holding the game's lock across the whole sequence closes it."}
]
```
