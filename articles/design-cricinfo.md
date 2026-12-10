---
title: Design Cricinfo
importance: Medium
minutes: 30
summary: A live cricket scoring system where ball-by-ball events are the only source of truth, the scorecard is a projection rebuilt by replay, commentary is an observer, and T20, ODI and Test rules are swappable strategies.
---

> **In one line:** Cricinfo is an event-sourcing problem in disguise: store every ball as an immutable event, derive the scorecard by folding those events, push each event to observers such as commentary, and keep format rules (overs, bowler quotas, powerplays) in a strategy so T20, ODI and Test share one engine.

> **Analogy:** The official scorer in the pavilion writes every delivery into a scorebook, one small mark per ball. The big scoreboard, the newspaper scorecard and the radio commentary are all read off that book. If the umpire changes a four to leg byes, the scorer corrects the mark and everybody recomputes. Where the analogy breaks: a paper book is read by a few people, while the website has millions of readers polling the same match, so reads must never block the scorer and must never see a half-written ball.

"Design a cricket scoring and commentary system like Cricinfo. Scorers enter each ball; users see live scorecards, commentary and results for T20, ODI and Test matches." The shape of the problem is **an append-only log plus projections**. A mutable `Scorecard` with setters gets stuck the moment the interviewer says "the umpire reversed a decision" or "add a partnership view"; stored events answer both with "replay". The other two things being tested are cricket's rules (legal balls, extras, strike rotation, over limits) and how cleanly you separate the rules that differ by format.

## Requirements

### Clarifying questions

1. **Who enters data?** One official scorer per match enters each delivery; assume a single writer per match, with a backup feed that may resend the same ball.
2. **What does one ball event contain?** Runs off the bat, an extra type (wide, no-ball, bye, leg bye) with its runs, and an optional dismissal. Assume the bowler is set per over and batters by "new batter" events.
3. **Which formats?** T20 (20 overs, 4 per bowler, powerplay overs 1 to 6), ODI (50 overs, 10 per bowler, powerplay 1 to 10) and Test (no over limit, two innings each). Assume the engine must support all three; the demo uses a two-over format to stay short.
4. **What views are needed?** A batting and bowling scorecard, ball-by-ball commentary and the result. Assume more views (partnerships, fall of wickets, wagon wheel) will be requested later.
5. **Can a recorded ball be corrected?** Yes; umpire reviews and scorer mistakes happen. Assume the last ball can be corrected and the score must stay consistent.
6. **How many readers?** Millions per big match, read-only. Assume reads must not block the scorer.
7. **What ends an innings?** All out, overs exhausted, or the chasing side passing the target. Declarations and follow-ons are out of scope.
8. **Which dismissals?** Bowled, caught, lbw, run out (striker only); only the first three are credited to the bowler.

> **Interview tip:** Say "the ball is the event, the scorecard is a projection" in the first five minutes. Every later follow-up (corrections, new views, late subscribers) then has a one-sentence answer.

### Functional

- Start a match with a format and two teams; start innings with two openers.
- Start an over with a bowler; record deliveries; bring in a new batter after a wicket.
- Derive total, wickets, overs, extras, batter figures and bowler figures from the events.
- Enforce format rules: overs per innings, overs per bowler, no consecutive overs, powerplay flag.
- Publish each event to listeners (commentary, live scoreboard).
- Correct the last delivery; compute the result.

### Non-functional

- **Single source of truth:** only events are stored; every number on screen is derivable from them.
- **Consistency for readers:** a reader sees the score after ball *n* or after ball *n+1*, never a mix.
- **Idempotent ingestion:** a resent ball (same sequence number) must not be counted twice.
- **Extensibility:** new formats and new views without editing the scoring engine.
- **Low latency:** a ball should reach readers within a second; reads must not wait for writes.

### Out of scope

Fielder names on catches, run-outs of the non-striker, penalty runs, declarations and follow-ons, the match clock (so a Test here ends in a result or a tie, never a draw), rain rules, player profiles and statistics across matches, persistence and the HTTP layer.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Match` | Holds the format, teams and innings sequence; asks the format how many innings each side bats; sets the target for the last innings; decides when the match is over and the result | `startInnings`, `subscribe`, `over`, `result` |
| `Team`, `Player` | Squad and names | fields only |
| `MatchFormat` | Strategy: overs per innings, bowler quota, powerplay overs, innings per side | `oversPerInnings`, `maxOversPerBowler`, `isPowerplay`, `inningsPerSide` |
| `LimitedOvers`, `TestMatch` | Concrete formats; `LimitedOvers.t20()` and `odi()` are factories | same |
| `Event` | Interface for everything that happens; knows how to apply itself to a scorecard | `applyTo` |
| `OverStarted`, `BatterIn`, `Delivery` | The event types; `Delivery` holds runs, extra, extra runs and dismissal | `applyTo`, `legal` |
| `Innings` | Aggregate: validates commands against the format and current state, appends events, notifies listeners | `startOver`, `bowl`, `newBatter`, `correctLast`, `complete` |
| `Scorecard` | Projection: totals, batter and bowler figures, strike, over summaries; rebuilt by replay | `replay`, `print` |
| `MatchListener`, `Commentary` | Observer: receive each event with the resulting scorecard | `onEvent` |

**Relationships.** `Match` **composes** its `Innings` (an innings has no meaning outside its match) and **aggregates** two `Team` objects that exist before and after it. An `Innings` **composes** its event log and its current `Scorecard`, and has an **association** with the `MatchFormat` strategy it was given. `Delivery`, `OverStarted` and `BatterIn` **realize** `Event`, and `Commentary` **realizes** `MatchListener`. There is deliberately no `Over` container class: an over is the span between two `OverStarted` events, and the per-over totals are a list in the projection.

## Class diagram

```mermaid
classDiagram
    class Match {
        ~MatchFormat format
        ~Team home
        ~Team away
        -List innings
        ~startInnings(Team batting, Player opener1, Player opener2) Innings
        ~subscribe(MatchListener l)
        ~over() boolean
        ~result() String
    }
    class Team {
        ~String name
        ~List squad
    }
    class Player {
        ~String name
    }
    class MatchFormat {
        <<interface>>
        +name() String
        +oversPerInnings() int
        +maxOversPerBowler() int
        +isPowerplay(int overIndex) boolean
        +inningsPerSide() int
    }
    class LimitedOvers {
        ~t20() LimitedOvers$
        ~odi() LimitedOvers$
    }
    class TestMatch
    class Event {
        <<interface>>
        +applyTo(Scorecard s)
    }
    class OverStarted {
        ~Player bowler
    }
    class BatterIn {
        ~Player batter
    }
    class Delivery {
        ~int batRuns
        ~Extra extra
        ~int extraRuns
        ~Dismissal out
        ~legal() boolean
    }
    class Innings {
        ~Team batting
        ~Integer target
        -List log
        -Scorecard card
        ~startOver(Player bowler)
        ~bowl(Delivery d)
        ~newBatter(Player p)
        ~correctLast(Delivery fixed)
        ~complete() boolean
    }
    class Scorecard {
        ~int total
        ~int wickets
        ~int legalBalls
        ~Player striker
        ~replay(List events) Scorecard$
    }
    class MatchListener {
        <<interface>>
        +onEvent(String ballLabel, Event e, Scorecard after)
    }
    class Commentary
    Match *-- Innings
    Match o-- Team
    Team *-- Player
    Match --> MatchFormat
    MatchFormat <|.. LimitedOvers
    MatchFormat <|.. TestMatch
    Innings *-- Event : log
    Innings *-- Scorecard
    Event <|.. OverStarted
    Event <|.. BatterIn
    Event <|.. Delivery
    Event ..> Scorecard : applyTo
    Innings --> MatchListener
    MatchListener <|.. Commentary
```

## Patterns and why

**Event sourcing, in `Event`, `Innings.log` and `Scorecard.replay`.** The log of events is the only state that is written; the scorecard is a fold over it. That makes corrections a replay instead of a hunt for every field a ball touched, makes new views (fall of wickets, partnerships, run rate graphs) new folds over the same log, and gives an audit trail for free. Each event type carries its own `applyTo`, so adding an event (say, `PenaltyRuns`) does not touch the others. This is not a GoF pattern, but it is the core of the answer.

**Strategy, in `MatchFormat` with `LimitedOvers` and `TestMatch`.** The rules that differ between formats are few and well defined: overs per innings, bowler quota, powerplay overs, number of innings. `Innings` asks the strategy for the first three and `Match` asks it for the innings count, instead of either switching on a format name, so a new format (The Hundred with 100-ball innings, or a 10-over league) is a new class or factory, which is the **Open/Closed Principle**. See [Strategy](#strategy).

**Observer, in `MatchListener` and `Commentary`.** Commentary, the live scoreboard and wicket alerts react to the same events but must not be known by `Innings`. Listeners receive the event and the resulting scorecard after the event is committed. See [Observer](#observer).

**Command-side validation in `Innings`.** Commands (`bowl`, `startOver`, `newBatter`) are checked against the current projection and the format before an event is appended, so invalid events never enter the log.

**Deliberately not used: State for the innings phase.** An innings does have phases (between overs, in an over, waiting for a batter, complete), and a State pattern would work. But each phase is already visible in the projection (`bowler == null`, `striker == null`, `complete()`), and the checks are three lines. Separate state classes would duplicate that information and could drift from the log. If phases grew richer (drinks breaks, reviews in progress, rain delays), [State](#state) would earn its place.

> **Key insight:** Because the scorecard is only ever derived, a correction cannot leave it inconsistent: there is nothing to patch, only a log to replay. The same property lets a new view, added mid-match, catch up by replaying history and then follow live events.

## Key flow

```mermaid
sequenceDiagram
    actor Scorer
    participant Inn as Innings
    participant Fmt as MatchFormat
    participant Card as Scorecard
    participant Com as Commentary
    Scorer->>Inn: startOver(Finn)
    Inn->>Fmt: maxOversPerBowler(), isPowerplay(1)
    Inn->>Inn: append(OverStarted)
    Scorer->>Inn: bowl(runs 4)
    Inn->>Inn: complete()? bowler set? striker present?
    Inn->>Card: applyTo(Delivery)
    Inn->>Com: onEvent("1.2", Delivery, card)
    Scorer->>Inn: correctLast(legBye 4)
    Inn->>Card: replay(log)
    Card-->>Inn: rebuilt scorecard
```

The scorer opens over 2 with Finn; the innings checks the bowler against the format's quota and the "no consecutive overs" rule before appending. A delivery is validated against the current projection, appended, applied and published. When the umpire signals leg byes instead of a boundary, `correctLast` swaps the last event and replays the whole log: the total stays at 19 but four runs move from Chetan and from Finn's figures into extras.

## Code

One file, the whole design. The scenario plays a two-over match: a wide, a wicket, a ball refused while no batter is in, a bowler refused for consecutive overs, a correction from four runs to four leg byes, a ball refused after the innings ends, a chase that stops when the target is passed, a full rebuild from the log, the result, and a third innings refused because a limited-overs format has one innings per side.

```java
import java.util.*;

// ---- Teams ----
final class Player {
    final String name;
    Player(String name) { this.name = name; }
}

class Team {
    final String name; final List<Player> squad = new ArrayList<>();
    Team(String name, String... players) { this.name = name; for (String p : players) squad.add(new Player(p)); }
}

// ---- Strategy: format rules ----
interface MatchFormat {
    String name();
    int oversPerInnings();            // 0 = unlimited
    int maxOversPerBowler();          // 0 = unlimited
    boolean isPowerplay(int overIndex);
    int inningsPerSide();             // 1 for T20 and ODI, 2 for Test
}

class LimitedOvers implements MatchFormat {
    private final String name; private final int overs, bowlerCap, powerplayOvers;
    LimitedOvers(String name, int overs, int bowlerCap, int powerplayOvers) {
        this.name = name; this.overs = overs; this.bowlerCap = bowlerCap; this.powerplayOvers = powerplayOvers;
    }
    static LimitedOvers t20() { return new LimitedOvers("T20", 20, 4, 6); }
    static LimitedOvers odi() { return new LimitedOvers("ODI", 50, 10, 10); }
    public String name() { return name; }
    public int oversPerInnings() { return overs; }
    public int maxOversPerBowler() { return bowlerCap; }
    public boolean isPowerplay(int overIndex) { return overIndex < powerplayOvers; }
    public int inningsPerSide() { return 1; }
}

class TestMatch implements MatchFormat {
    public String name() { return "Test"; }
    public int oversPerInnings() { return 0; }
    public int maxOversPerBowler() { return 0; }
    public boolean isPowerplay(int overIndex) { return false; }
    public int inningsPerSide() { return 2; }
}

// ---- Events: the only thing ever stored ----
enum Extra { NONE, WIDE, NO_BALL, BYE, LEG_BYE }
enum Dismissal { BOWLED, CAUGHT, LBW, RUN_OUT }

interface Event { void applyTo(Scorecard s); }

final class OverStarted implements Event {
    final Player bowler;
    OverStarted(Player bowler) { this.bowler = bowler; }
    public void applyTo(Scorecard s) { s.bowler = bowler; s.bowling(bowler); }
}

final class BatterIn implements Event {
    final Player batter;
    BatterIn(Player batter) { this.batter = batter; }
    public void applyTo(Scorecard s) { s.batting(batter); if (s.striker == null) s.striker = batter; else s.nonStriker = batter; }
}

final class Delivery implements Event {
    final int batRuns; final Extra extra; final int extraRuns; final Dismissal out;
    Delivery(int batRuns, Extra extra, int extraRuns, Dismissal out) {
        this.batRuns = batRuns; this.extra = extra; this.extraRuns = extraRuns; this.out = out;
    }
    static Delivery runs(int r) { return new Delivery(r, Extra.NONE, 0, null); }
    static Delivery wide() { return new Delivery(0, Extra.WIDE, 1, null); }
    static Delivery legBye(int r) { return new Delivery(0, Extra.LEG_BYE, r, null); }
    static Delivery wicket(Dismissal d) { return new Delivery(0, Extra.NONE, 0, d); }
    boolean legal() { return extra != Extra.WIDE && extra != Extra.NO_BALL; }

    public void applyTo(Scorecard s) {
        int[] bat = s.batting(s.striker), bowl = s.bowling(s.bowler);
        int penalty = extra == Extra.NO_BALL ? 1 : 0;
        s.total += batRuns + extraRuns + penalty;
        s.extras += extraRuns + penalty;
        if (extra != Extra.WIDE) { bat[0] += batRuns; bat[1]++; }                 // runs, balls faced
        if (extra != Extra.BYE && extra != Extra.LEG_BYE) bowl[1] += batRuns + extraRuns + penalty;
        s.overRuns += batRuns + extraRuns + penalty;
        if (legal()) { s.legalBalls++; bowl[0]++; }
        if (out != null) {
            s.wickets++;
            if (out != Dismissal.RUN_OUT) bowl[2]++;
            s.outs.put(s.striker.name, out.name().toLowerCase() + " b " + s.bowler.name);
            s.striker = null;                                                     // new batter takes strike
        } else if ((extra == Extra.WIDE ? extraRuns - 1 : batRuns + extraRuns) % 2 == 1) {
            s.swapStrike();
        }
        if (legal() && s.legalBalls % 6 == 0) {                                   // over complete
            s.overSummaries.add(s.overRuns); s.overRuns = 0;
            s.lastOverBowler = s.bowler; s.bowler = null; s.swapStrike();
        }
    }
}

// ---- Projection: derived from the events, never edited directly ----
class Scorecard {
    int total, wickets, legalBalls, extras, overRuns;
    Player striker, nonStriker, bowler, lastOverBowler;
    final Map<String, int[]> batters = new LinkedHashMap<>();   // runs, balls
    final Map<String, int[]> bowlers = new LinkedHashMap<>();   // legal balls, runs, wickets
    final Map<String, String> outs = new HashMap<>();
    final List<Integer> overSummaries = new ArrayList<>();

    int[] batting(Player p) { if (!batters.containsKey(p.name)) batters.put(p.name, new int[2]); return batters.get(p.name); }
    int[] bowling(Player p) { if (!bowlers.containsKey(p.name)) bowlers.put(p.name, new int[3]); return bowlers.get(p.name); }
    void swapStrike() { Player t = striker; striker = nonStriker; nonStriker = t; }
    static String overs(int balls) { return balls / 6 + "." + balls % 6; }

    static Scorecard replay(List<Event> events) {
        Scorecard s = new Scorecard();
        for (Event e : events) e.applyTo(s);
        return s;
    }

    void print(String team) {
        System.out.println("  " + team + " " + total + "/" + wickets + " (" + overs(legalBalls) + " ov, extras " + extras + ")");
        for (Map.Entry<String, int[]> b : batters.entrySet()) {
            String how = outs.containsKey(b.getKey()) ? outs.get(b.getKey()) : "not out";
            System.out.println(String.format("    %-7s %-16s %2d (%d)", b.getKey(), how, b.getValue()[0], b.getValue()[1]));
        }
        for (Map.Entry<String, int[]> b : bowlers.entrySet())
            System.out.println(String.format("    %-7s %s-%d-%d", b.getKey(), overs(b.getValue()[0]), b.getValue()[1], b.getValue()[2]));
    }
}

// ---- Observer ----
interface MatchListener { void onEvent(String ballLabel, Event e, Scorecard after); }

class Commentary implements MatchListener {
    public void onEvent(String label, Event e, Scorecard s) {
        if (!(e instanceof Delivery)) return;
        Delivery d = (Delivery) e;
        String what = d.out != null ? "OUT " + d.out : d.extra == Extra.WIDE ? "wide"
                : d.extra == Extra.LEG_BYE ? d.extraRuns + " leg byes" : d.batRuns == 4 ? "FOUR" : d.batRuns == 6 ? "SIX"
                : d.batRuns == 0 ? "no run" : d.batRuns == 1 ? "1 run" : d.batRuns + " runs";
        System.out.println("  " + label + " " + what + "  -> " + s.total + "/" + s.wickets);
    }
}

class ScoringException extends RuntimeException { ScoringException(String m) { super(m); } }

// ---- Aggregate: validates commands, appends events, notifies ----
class Innings {
    final Team batting; final MatchFormat format; final Integer target;
    private final List<Event> log = new ArrayList<>();
    private final List<MatchListener> listeners;
    private Scorecard card = new Scorecard();

    Innings(Team batting, MatchFormat format, Integer target, List<MatchListener> listeners, Player a, Player b) {
        this.batting = batting; this.format = format; this.target = target; this.listeners = listeners;
        append(new BatterIn(a)); append(new BatterIn(b));
    }

    boolean complete() {
        int limit = format.oversPerInnings() * 6;
        return card.wickets == batting.squad.size() - 1 || (limit > 0 && card.legalBalls >= limit)
                || (target != null && card.total >= target);
    }

    void startOver(Player bowler) {
        if (complete()) throw new ScoringException("innings is over");
        if (card.bowler != null) throw new ScoringException("over in progress");
        if (bowler == card.lastOverBowler) throw new ScoringException(bowler.name + " cannot bowl consecutive overs");
        int cap = format.maxOversPerBowler();
        int[] figures = card.bowlers.get(bowler.name);
        if (cap > 0 && figures != null && figures[0] >= cap * 6) throw new ScoringException(bowler.name + " has bowled the maximum " + cap);
        String pp = format.isPowerplay(card.legalBalls / 6) ? " (powerplay)" : "";
        System.out.println("  over " + (card.legalBalls / 6 + 1) + pp + ", " + bowler.name + " to bowl");
        append(new OverStarted(bowler));
    }

    void newBatter(Player p) {
        if (card.striker != null && card.nonStriker != null) throw new ScoringException("no batter is out");
        append(new BatterIn(p));
    }

    void bowl(Delivery d) {
        if (complete()) throw new ScoringException("innings is over");
        if (card.bowler == null) throw new ScoringException("no over in progress");
        if (card.striker == null || card.nonStriker == null) throw new ScoringException("waiting for the new batter");
        append(d);
    }

    // Corrections are a replay with the last delivery swapped out; nothing is patched in place.
    void correctLast(Delivery fixed) {
        if (!(log.get(log.size() - 1) instanceof Delivery)) throw new ScoringException("last event is not a delivery");
        log.set(log.size() - 1, fixed);
        card = Scorecard.replay(log);
        System.out.println("  correction replayed " + log.size() + " events, score now " + card.total + "/" + card.wickets);
    }

    private void append(Event e) {
        String label = card.legalBalls / 6 + "." + (card.legalBalls % 6 + 1);
        log.add(e);
        e.applyTo(card);
        for (MatchListener l : listeners) l.onEvent(label, e, card);
    }

    Scorecard scorecard() { return card; }
    List<Event> log() { return Collections.unmodifiableList(log); }
}

// ---- Match: owns the format, the teams and the innings sequence ----
class Match {
    final MatchFormat format; final Team home, away;
    private final List<MatchListener> listeners = new ArrayList<>();
    private final List<Innings> innings = new ArrayList<>();
    Match(MatchFormat format, Team home, Team away) { this.format = format; this.home = home; this.away = away; }
    void subscribe(MatchListener l) { listeners.add(l); }

    private int totalInnings() { return 2 * format.inningsPerSide(); }   // 2 for T20/ODI, 4 for a Test
    private Team other(Team t) { return t == home ? away : home; }
    private int runs(Team t) { int r = 0; for (Innings i : innings) if (i.batting == t) r += i.scorecard().total; return r; }

    Innings startInnings(Team batting, Player opener1, Player opener2) {
        if (over()) throw new ScoringException("match is over");
        if (!innings.isEmpty() && !current().complete()) throw new ScoringException("current innings still in progress");
        if (!innings.isEmpty() && batting == current().batting) throw new ScoringException("sides alternate (no follow-on)");
        // Only the last innings of the match chases a target: everything the other side scored, minus own earlier runs.
        Integer target = innings.size() == totalInnings() - 1 ? runs(other(batting)) - runs(batting) + 1 : null;
        Innings inn = new Innings(batting, format, target, listeners, opener1, opener2);
        innings.add(inn);
        return inn;
    }
    Innings current() { return innings.get(innings.size() - 1); }

    // Over when every innings is played, or (Test) when the side batting third is all out still behind: an innings defeat.
    boolean over() {
        if (innings.isEmpty() || !current().complete()) return false;
        return innings.size() == totalInnings()
                || (innings.size() == totalInnings() - 1 && runs(current().batting) < runs(other(current().batting)));
    }

    String result() {
        if (!over()) return "in progress";
        Team last = current().batting, rival = other(last);
        int lastRuns = runs(last), rivalRuns = runs(rival);
        if (innings.size() < totalInnings()) return rival.name + " won by an innings and " + (rivalRuns - lastRuns) + " runs";
        if (lastRuns > rivalRuns) return last.name + " won by " + (last.squad.size() - 1 - current().scorecard().wickets) + " wickets";
        if (lastRuns < rivalRuns) return rival.name + " won by " + (rivalRuns - lastRuns) + " runs";
        return "tie";
    }
}

public class Main {
    static void attempt(String what, Runnable r) {
        try { r.run(); } catch (ScoringException e) { System.out.println("  refused " + what + ": " + e.getMessage()); }
    }

    public static void main(String[] args) {
        MatchFormat demo = new LimitedOvers("Two-over demo", 2, 1, 1);
        System.out.println("T20: " + LimitedOvers.t20().oversPerInnings() + " overs, ODI: " + LimitedOvers.odi().oversPerInnings()
                + " overs, Test: unlimited=" + (new TestMatch().oversPerInnings() == 0) + ", innings per side "
                + LimitedOvers.t20().inningsPerSide() + "/" + LimitedOvers.odi().inningsPerSide() + "/" + new TestMatch().inningsPerSide());
        Team lions = new Team("Lions", "Arjun", "Bilal", "Chetan", "Dev");
        Team hawks = new Team("Hawks", "Ewan", "Finn", "Gus", "Hugo");
        final Match match = new Match(demo, lions, hawks);
        match.subscribe(new Commentary());
        List<Player> l = lions.squad, h = hawks.squad;

        System.out.println("== Lions bat, " + demo.name() + " ==");
        final Innings first = match.startInnings(lions, l.get(0), l.get(1));
        first.startOver(h.get(0));
        first.bowl(Delivery.runs(1)); first.bowl(Delivery.runs(4)); first.bowl(Delivery.wide());
        first.bowl(Delivery.runs(0)); first.bowl(Delivery.wicket(Dismissal.BOWLED));
        attempt("ball before new batter", () -> first.bowl(Delivery.runs(1)));
        first.newBatter(l.get(2));
        first.bowl(Delivery.runs(2)); first.bowl(Delivery.runs(6));
        attempt("Ewan again", () -> first.startOver(h.get(0)));
        first.startOver(h.get(1));
        first.bowl(Delivery.runs(1)); first.bowl(Delivery.runs(4));
        first.correctLast(Delivery.legBye(4));
        first.bowl(Delivery.runs(0)); first.bowl(Delivery.runs(2)); first.bowl(Delivery.runs(1)); first.bowl(Delivery.runs(3));
        attempt("a 13th legal ball", () -> first.bowl(Delivery.runs(1)));
        first.scorecard().print("Lions");

        final Innings second = match.startInnings(hawks, h.get(0), h.get(1));
        System.out.println("== Hawks need " + second.target + " ==");
        second.startOver(l.get(3));
        second.bowl(Delivery.runs(6)); second.bowl(Delivery.runs(4)); second.bowl(Delivery.wicket(Dismissal.CAUGHT));
        second.newBatter(h.get(2));
        second.bowl(Delivery.runs(1)); second.bowl(Delivery.runs(1)); second.bowl(Delivery.runs(6));
        second.startOver(l.get(2));
        second.bowl(Delivery.runs(4)); second.bowl(Delivery.runs(6));
        attempt("another ball", () -> second.bowl(Delivery.runs(1)));
        second.scorecard().print("Hawks");

        Scorecard rebuilt = Scorecard.replay(first.log());
        System.out.println("Lions rebuilt from " + first.log().size() + " events: " + rebuilt.total + "/" + rebuilt.wickets);
        System.out.println("Result: " + match.result());
        attempt("a third innings", () -> match.startInnings(lions, l.get(0), l.get(3)));
    }
}
```

```output
T20: 20 overs, ODI: 50 overs, Test: unlimited=true, innings per side 1/1/2
== Lions bat, Two-over demo ==
  over 1 (powerplay), Ewan to bowl
  0.1 1 run  -> 1/0
  0.2 FOUR  -> 5/0
  0.3 wide  -> 6/0
  0.3 no run  -> 6/0
  0.4 OUT BOWLED  -> 6/1
  refused ball before new batter: waiting for the new batter
  0.5 2 runs  -> 8/1
  0.6 SIX  -> 14/1
  refused Ewan again: Ewan cannot bowl consecutive overs
  over 2, Finn to bowl
  1.1 1 run  -> 15/1
  1.2 FOUR  -> 19/1
  correction replayed 14 events, score now 19/1
  1.3 no run  -> 19/1
  1.4 2 runs  -> 21/1
  1.5 1 run  -> 22/1
  1.6 3 runs  -> 25/1
  refused a 13th legal ball: innings is over
  Lions 25/1 (2.0 ov, extras 5)
    Arjun   not out           5 (3)
    Bilal   bowled b Ewan     4 (3)
    Chetan  not out          11 (6)
    Ewan    1.0-14-1
    Finn    1.0-7-0
== Hawks need 26 ==
  over 1 (powerplay), Dev to bowl
  0.1 SIX  -> 6/0
  0.2 FOUR  -> 10/0
  0.3 OUT CAUGHT  -> 10/1
  0.4 1 run  -> 11/1
  0.5 1 run  -> 12/1
  0.6 SIX  -> 18/1
  over 2, Chetan to bowl
  1.1 FOUR  -> 22/1
  1.2 SIX  -> 28/1
  refused another ball: innings is over
  Hawks 28/1 (1.2 ov, extras 0)
    Ewan    caught b Dev     10 (3)
    Finn    not out          11 (3)
    Gus     not out           7 (2)
    Dev     1.0-18-1
    Chetan  0.2-10-0
Lions rebuilt from 18 events: 25/1
Result: Hawks won by 2 wickets
  refused a third innings: match is over
```

Check the projection by hand: Lions scored 14 in the first over (1, 4, a wide, 0, the wicket, 2, 6) and 11 in the second, of which 4 are leg byes, so extras are 5 and Finn's figures show 7 runs conceded, because byes and leg byes are not charged to the bowler. Chetan faced the corrected ball, so he has 6 balls but no runs from it. The rebuild from 18 events (2 openers, 2 overs, 13 deliveries, 1 new batter) gives the same 25/1 as the live projection. Hawks passed the target off the eighth legal ball, so the innings and the match ended there; with `inningsPerSide()` returning 1, `Match` refuses a third innings. With `TestMatch` the same code allows four innings, sets a target only for the fourth, and ends the match early if the side batting third is all out still behind (an innings win).

> **Watch out:** Do not update batter, bowler and team totals in three separate places "for speed". The moment a correction arrives you have to undo all three consistently, and one will be missed. Derive all of them in one `applyTo`, and if replay ever becomes slow, snapshot the projection every over and replay from the last snapshot.

## Concurrency and edge cases

Cricinfo is single-writer, many-reader per match, which is the friendliest concurrency shape there is. The contention points are: two feeds (primary and backup scorer) delivering the same ball, and millions of readers fetching the score while the scorer appends. The design handles them with two ideas from [Immutable Objects in Concurrency](#immutable-objects-in-concurrency):

- **Sequence numbers make ingestion idempotent.** Each ball carries its sequence number; the writer applies ball *n* only if the last applied ball is *n-1*, and ignores anything already applied. Two feeds can race freely.
- **Readers get an immutable snapshot through a `volatile` field.** The writer builds a new snapshot and publishes it with one write. Readers never lock and can never see runs from ball 57 with wickets from ball 56, the torn read you would get from reading several mutable fields one by one.

The demo runs two feeds that each submit the same 120 balls and four readers that check every snapshot they see against precomputed totals.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

// Immutable view handed to readers: never half-updated.
final class Snapshot {
    final int seq, runs, wickets;
    Snapshot(int seq, int runs, int wickets) { this.seq = seq; this.runs = runs; this.wickets = wickets; }
}

class LiveInnings {
    private final List<int[]> log = new ArrayList<>();             // {runs, wicket?1:0}, append-only
    private volatile Snapshot latest = new Snapshot(0, 0, 0);

    // Single writer at a time; ball sequence numbers make a repeated feed message harmless.
    synchronized boolean apply(int seq, int runs, boolean wicket) {
        Snapshot s = latest;
        if (seq <= s.seq) return false;                               // already applied
        if (seq != s.seq + 1) throw new IllegalStateException("gap before ball " + seq);
        log.add(new int[] { runs, wicket ? 1 : 0 });
        latest = new Snapshot(seq, s.runs + runs, s.wickets + (wicket ? 1 : 0));   // publish in one write
        return true;
    }
    Snapshot read() { return latest; }                                // lock-free for readers
}

public class Main {
    public static void main(String[] args) throws Exception {
        final int balls = 120;
        Random rnd = new Random(7);
        final int[] runs = new int[balls + 1];
        final boolean[] out = new boolean[balls + 1];
        final int[] prefixRuns = new int[balls + 1], prefixWkts = new int[balls + 1];
        for (int i = 1; i <= balls; i++) {
            int r = rnd.nextInt(10);
            out[i] = r == 9;
            runs[i] = r >= 7 ? (r == 7 ? 4 : r == 8 ? 6 : 0) : r % 3;
            prefixRuns[i] = prefixRuns[i - 1] + runs[i];
            prefixWkts[i] = prefixWkts[i - 1] + (out[i] ? 1 : 0);
        }

        final LiveInnings innings = new LiveInnings();
        final AtomicInteger applied = new AtomicInteger(), duplicates = new AtomicInteger();
        final AtomicInteger inconsistent = new AtomicInteger(), backwards = new AtomicInteger();
        final CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(6);

        for (int feed = 0; feed < 2; feed++) {                          // primary and backup scorer feeds
            pool.submit(() -> {
                start.await();
                for (int i = 1; i <= balls; i++) {
                    if (innings.apply(i, runs[i], out[i])) applied.incrementAndGet();
                    else duplicates.incrementAndGet();
                }
                return null;
            });
        }
        for (int reader = 0; reader < 4; reader++) {                    // website, app, TV graphics, API
            pool.submit(() -> {
                start.await();
                int lastSeq = 0;
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                while (lastSeq < balls && System.nanoTime() < deadline) {
                    Snapshot s = innings.read();
                    if (s.runs != prefixRuns[s.seq] || s.wickets != prefixWkts[s.seq]) inconsistent.incrementAndGet();
                    if (s.seq < lastSeq) backwards.incrementAndGet();
                    lastSeq = s.seq;
                }
                return null;
            });
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(10, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");

        Snapshot end = innings.read();
        System.out.println("2 feeds x " + balls + " balls: applied " + applied.get() + ", duplicates ignored " + duplicates.get());
        System.out.println("final " + end.runs + "/" + end.wickets + " after ball " + end.seq
                + " (expected " + prefixRuns[balls] + "/" + prefixWkts[balls] + ")");
        System.out.println("readers: inconsistent snapshots " + inconsistent.get() + ", went backwards " + backwards.get());
    }
}
```

```output
2 feeds x 120 balls: applied 120, duplicates ignored 120
final 206/8 after ball 120 (expected 206/8)
readers: inconsistent snapshots 0, went backwards 0
```

All 120 balls were applied exactly once; the other 120 submissions were recognised as duplicates. No reader ever saw a snapshot whose runs and wickets disagreed with its ball number, and none saw the score go backwards. In production the log becomes a durable stream partitioned by match id, and a cache serves the latest snapshot.

Edge cases to mention:

- **Wide and no-ball:** do not count as legal deliveries, so the over continues; the label repeats (0.3, 0.3).
- **Byes and leg byes:** count as legal balls faced by the batter, but are not charged to the bowler.
- **Odd runs including runs off extras:** rotate the strike; the end of an over rotates it again.
- **Wicket on the last ball of an over:** the new batter comes in at the non-striker's end after the over-end swap.
- **Bowler quota and consecutive overs:** checked when the over starts, before any event is written.
- **Correction of an older ball:** same replay; the live commentary already published must be amended by a follow-up event, not silently rewritten.
- **Duplicate or out-of-order feed messages:** ignored if already applied, rejected if they skip a sequence number.

## Follow-ups interviewers ask

**1. "Add The Hundred: 100 balls per innings, 10-ball sets."** A new `MatchFormat` implementation whose limit is expressed in balls. `Innings` asks the format for a ball limit instead of multiplying overs by six, which is a one-line change made once; `Scorecard`, the events and commentary do not change.

**2. "Show partnerships and fall of wickets."** A new projection over the same events. Nothing in `Innings` or the existing scorecard changes; the Practice section implements it.

**3. "Send a push notification on every wicket and every fifty."** A new `MatchListener`:

```java
class MilestoneNotifier implements MatchListener {
    private final Set<String> fiftiesSent = new HashSet<>();
    public void onEvent(String label, Event e, Scorecard s) {
        if (e instanceof Delivery && ((Delivery) e).out != null)
            System.out.println("PUSH wicket at " + label + ": " + s.total + "/" + s.wickets);
        for (Map.Entry<String, int[]> b : s.batters.entrySet())
            if (b.getValue()[0] >= 50 && fiftiesSent.add(b.getKey()))
                System.out.println("PUSH fifty for " + b.getKey());
    }
}
```

**4. "Add follow-on and declarations to Tests."** Two innings per side already work: `Match` asks `inningsPerSide()` how many innings to allow and sets a target only for the last one. What is missing is changing the batting order and ending an innings by choice: `Declared` and `FollowOnEnforced` become events, `Innings.complete()` also checks for a declaration, and `Match` lets the same side bat again after a follow-on (it currently refuses that, since sides must alternate). `Delivery.applyTo` does not change.

**5. "Correct a ball from three overs ago."** Replace the event at its position and replay, or better, append a `Correction(seq, newDelivery)` event and let the projection use the corrected version. The second keeps the log append-only and auditable.

**6. "Ten million readers."** Readers never touch `Innings`. The writer publishes snapshots and events to a stream; edge caches serve the latest snapshot with a short TTL, and clients receive pushes over a long-lived connection.


## Common mistakes

- **A mutable scorecard as the source of truth.** Corrections and new views become painful. Fix: store events, derive the scorecard.
- **Counting wides and no-balls as legal deliveries.** Overs end early and strike rates are wrong. Fix: a `legal()` check on the delivery.
- **Charging byes and leg byes to the bowler.** Fix: only runs off the bat, wides and no-balls go against the bowler.
- **`if (format == T20)` scattered through the engine.** Fix: a `MatchFormat` strategy asked for each rule.
- **Readers reading several mutable fields without a lock.** They see torn scores. Fix: publish an immutable snapshot through one `volatile` reference.
- **No sequence numbers on feed messages.** A resent ball doubles the runs. Fix: idempotent apply by ball sequence.
- **Commentary inside the scoring code.** Every new channel edits `Innings`. Fix: listeners.

## Interview questions

**Q: Why store ball events rather than a scorecard?**
Every number on a scorecard is a function of the balls bowled, so storing balls loses nothing and storing totals loses history. Events make corrections, new views and audits a replay. The scorecard is then a cache that can be thrown away and rebuilt.

**Q: How does a correction work in this design?**
The last event is replaced and the scorecard is rebuilt by replaying the log, so every derived number (total, extras, batter and bowler figures) is right by construction. In production you would append a correction event instead, to keep the log append-only.

**Q: Where do T20, ODI and Test differ, and how is that modelled?**
In overs per innings, bowler quota, powerplay overs and the number of innings per side. All four sit behind the `MatchFormat` strategy: `Innings` asks for the over limit, quota and powerplay, and `Match` asks `inningsPerSide()` (1 for T20 and ODI, 2 for Test) to decide how many innings to allow, which innings chases a target, and when the match is over. The engine never checks a format name.

**Q: Why is there no `Over` class?**
An over is a span of events, started by `OverStarted` and ended by the sixth legal delivery. A container class would duplicate what the log already says and could disagree with it. Per-over totals are part of the projection when a view needs them.

**Q: Which runs are charged to the bowler?**
Runs off the bat, wides and no-balls. Byes and leg byes are extras that count towards the total but not the bowler's figures, and run outs are not credited as the bowler's wickets.

**Q: Follow-up: the backup scorer resends the last ten balls after a network blip. What happens?**
Each ball carries a sequence number, and the writer ignores any sequence it has already applied, so the resent balls change nothing. A gap (ball 58 before 57) is rejected, so the feed must resend in order.

**Q: Follow-up: millions of users read the score while the scorer writes. How do you keep reads fast and consistent?**
The writer publishes an immutable snapshot through a single `volatile` reference after each ball. Readers just read that reference: no lock, no torn values. Behind a cache, the same snapshot serves every reader for a second or so.

**Q: Follow-up: replaying a five-day Test from ball one on every correction is slow. What do you do?**
Snapshot the projection periodically (every over or session) and replay only from the snapshot before the corrected ball. Projections are deterministic folds, so snapshot plus tail replay equals a full replay.

## Practice

Add a **fall of wickets and partnerships** view. For each wicket, show the score and over when it fell and the partnership it ended (runs, balls, the two batters). Also show the unbroken partnership. Extras count towards partnerships; wides do not count as balls. The view must work when added mid-innings by replaying the events so far, with no change to the existing scorecard.

**Hint:** Keep running counters for the current stand and reset them on each wicket; treat the view as one more projection with an `apply(event)` method.

<details>
<summary>Show solution</summary>

`FallOfWickets` is a second projection over a simplified ball event that carries the batters' names, as real feeds do. It keeps the team total, the legal ball count and the current stand, records a line on each wicket, and resets the stand. A late-added projection replays the first six events and then follows the rest live, and ends in the same state as one that saw every event live.

```java
import java.util.*;

final class Ball {
    final String striker, nonStriker; final int runs; final boolean legal; final String out;   // out = dismissed batter or null
    Ball(String striker, String nonStriker, int runs, boolean legal, String out) {
        this.striker = striker; this.nonStriker = nonStriker; this.runs = runs; this.legal = legal; this.out = out;
    }
}

interface Projection { void apply(Ball b); }

// A second read model over the same events. The scorecard projection is untouched.
class FallOfWickets implements Projection {
    private int total, wickets, legalBalls;
    private int standRuns, standBalls;
    private final List<String> fow = new ArrayList<>();
    private final List<String> stands = new ArrayList<>();

    public void apply(Ball b) {
        total += b.runs; standRuns += b.runs;
        if (b.legal) { legalBalls++; standBalls++; }
        if (b.out != null) {
            wickets++;
            fow.add(wickets + "-" + total + " (" + b.out + ", " + legalBalls / 6 + "." + legalBalls % 6 + " ov)");
            stands.add(ordinal(wickets) + " wicket: " + standRuns + " in " + standBalls + " balls, "
                    + b.striker + " & " + b.nonStriker);
            standRuns = 0; standBalls = 0;
        }
    }
    private static String ordinal(int n) { return n == 1 ? "1st" : n == 2 ? "2nd" : n == 3 ? "3rd" : n + "th"; }

    String summary() { return fow + " " + stands + " " + standRuns + "/" + standBalls; }

    void print() {
        System.out.println("Fall of wickets: " + String.join(", ", fow));
        System.out.println("Partnerships:");
        for (String s : stands) System.out.println("  " + s);
        System.out.println("  unbroken: " + standRuns + " in " + standBalls + " balls");
    }
}

public class Main {
    public static void main(String[] args) {
        List<Ball> events = Arrays.asList(
            new Ball("Arjun", "Bilal", 1, true, null),
            new Ball("Bilal", "Arjun", 4, true, null),
            new Ball("Bilal", "Arjun", 1, false, null),     // wide
            new Ball("Bilal", "Arjun", 0, true, null),
            new Ball("Bilal", "Arjun", 0, true, "Bilal"),
            new Ball("Chetan", "Arjun", 2, true, null),
            new Ball("Chetan", "Arjun", 6, true, null),
            new Ball("Arjun", "Chetan", 1, true, null),
            new Ball("Chetan", "Arjun", 4, true, null),
            new Ball("Chetan", "Arjun", 0, true, "Chetan"),
            new Ball("Dev", "Arjun", 2, true, null),
            new Ball("Dev", "Arjun", 1, true, null));

        FallOfWickets live = new FallOfWickets();
        for (Ball b : events) live.apply(b);
        live.print();

        // A projection added mid-match catches up by replaying the log, then follows live events.
        FallOfWickets late = new FallOfWickets();
        for (Ball b : events.subList(0, 6)) late.apply(b);                 // replay history
        for (Ball b : events.subList(6, events.size())) late.apply(b);     // live from here
        System.out.println("late projection agrees: " + late.summary().equals(live.summary()));
    }
}
```

```output
Fall of wickets: 1-6 (Bilal, 0.4 ov), 2-19 (Chetan, 1.3 ov)
Partnerships:
  1st wicket: 6 in 4 balls, Bilal & Arjun
  2nd wicket: 13 in 5 balls, Chetan & Arjun
  unbroken: 3 in 2 balls
late projection agrees: true
```

The first stand is 6 runs in 4 balls because the wide added a run but no ball. Nothing about the main scorecard changed to support this view, which is the practical payoff of event sourcing.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Append-only ball log plus projections |
| Source of truth | Events (`OverStarted`, `BatterIn`, `Delivery`); scorecard is derived |
| Corrections | Replace or append a correction, then replay |
| Format rules | `MatchFormat` strategy: overs, bowler quota, powerplay, innings per side (1 limited-overs, 2 Test) |
| Commentary | Observer on committed events |
| Cricket rules | Wides and no-balls are not legal balls; byes not charged to the bowler; odd runs rotate strike |
| Concurrency | Single writer, idempotent by ball sequence; readers get immutable snapshots via `volatile` |
| Not used | State for innings phases, because the projection already shows the phase |

## Quiz

```quiz
[
  {"q": "The umpire changes a boundary three balls ago to four leg byes. What does an event-sourced design do?", "options": ["Edit the batter's runs and the extras field by hand", "Correct the event and rebuild the scorecard by replay", "Ignore it, since commentary is already published", "Delete the innings and ask the scorer to re-enter it"], "answer": 1, "why": "Every derived number comes from the log, so fixing the event and replaying keeps all of them consistent."},
  {"q": "Which of these deliveries counts as a legal ball in the over?", "options": ["A wide", "A no-ball", "A leg bye", "None of them"], "answer": 2, "why": "Byes and leg byes are legal deliveries; wides and no-balls must be rebowled."},
  {"q": "Where should the rule 'a bowler may bowl at most 4 overs' live?", "options": ["In the T20 implementation of MatchFormat", "In Commentary", "In the Delivery event", "In the Player class"], "answer": 0, "why": "It differs by format, so it belongs to the format strategy that Innings consults before starting an over."},
  {"q": "Why do readers receive an immutable snapshot through a volatile field?", "options": ["Because volatile makes the writer faster", "To let readers modify the score", "To avoid creating objects", "So a reader never sees runs from one ball and wickets from another, without taking a lock"], "answer": 3, "why": "One reference write publishes a consistent object; reading several mutable fields could mix two states."},
  {"q": "The backup feed resends ball 57 after it was already applied. What should happen?", "options": ["Runs are added again", "The match is marked inconsistent", "It is ignored because its sequence number was already applied", "The innings is replayed from the start"], "answer": 2, "why": "Sequence numbers make ingestion idempotent, so duplicates are harmless."}
]
```
