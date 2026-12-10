---
title: Design a Music Streaming Service
importance: Medium
minutes: 27
summary: A music player with a catalog of songs, albums and playlists, a playback State machine, swappable play-order strategies, repeat modes, tier rules kept as data, and an atomic one-stream-per-account claim.
---

> **In one line:** A music streaming LLD is a small player state machine sitting on a queue whose order is a pluggable strategy, with subscription tiers expressed as data the player consults, not as `if (premium)` checks scattered through the code.

> **Analogy:** Think of a radio DJ booth. The DJ has a crate of records (the catalog), a running order on a clipboard (the queue), a rule for how to pick the next record (in order, or shuffled from the crate), and a station policy that says how many ads to play and whether listeners can phone in requests. Where the analogy breaks: one DJ serves every listener, while a streaming service gives each listener their own booth, and one listener may try to open two booths at once from a phone and a laptop.

"Design a music streaming service like Spotify. Users browse songs, albums and artists, build playlists, and play them with play, pause, skip, shuffle and repeat. Free users have limits; premium users do not." The shape of the problem is **a catalog plus a per-user player**. The catalog is plain entities with simple relationships. The player is where the design lives: its legal actions depend on its state, the order of the next song depends on a mode the user can change at any time, and the free tier changes what is allowed without changing how anything works. A good answer keeps those three axes (state, order, entitlement) in three separate places, so that adding a fourth play order or a third tier touches one class.

## Requirements

### Clarifying questions

1. **Is this the whole service or the player?** The audio delivery (CDN, codecs, buffering) is HLD. Assume the LLD is the catalog model plus the playback logic for one user session.
2. **Which controls?** Play, pause, resume, stop, skip to next, "play next" for one song, shuffle on/off, repeat off/one/all.
3. **What does repeat ONE do when the user presses skip?** It moves on. Repeat ONE only affects a track that ends naturally. This is the most common bug in the problem, so state it.
4. **What do the tiers change?** Free: shuffle-only playback of playlists, no on-demand "play this song now", a limited number of skips, and an ad break every few songs. Premium: everything, no ads. Assume two tiers for now, more later.
5. **How is the skip limit counted?** Per session in the main design (2 skips); a rolling one-hour window is the Practice exercise.
6. **Can a user stream on two devices at once?** No. One active stream per account; the second device must take over explicitly. This is the concurrency point.
7. **Recommendations?** Keep them simple: songs by artists the user has played most, not yet heard. A real recommender is a separate system.
8. **Does shuffle need to be reproducible?** In tests, yes, so the shuffle takes a seed (or an injected `Random`).

> **Interview tip:** Ask question 3 out loud. Interviewers like the repeat-ONE-versus-skip case because it shows whether you separate "the track ended" from "the user asked for the next track". They are different events, and your API should have both.

### Functional

- Model artists, albums, songs and user playlists.
- Load a playlist into a queue and control playback: play, pause, resume, stop, next.
- Support "play next" that jumps one song ahead of the current order.
- Switch play order between sequential and shuffle, and repeat between OFF, ONE and ALL.
- Enforce tier rules: on-demand play, shuffle-off, skip limit and ad breaks.
- Record listening history and recommend a few unheard songs.

### Non-functional

- **Correctness of state:** no "pause" when stopped, no "next" when nothing is loaded; each refusal is explicit.
- **Determinism:** shuffles are seeded so tests and demos are repeatable.
- **Concurrency:** one active stream per account even if several devices press play in the same millisecond; play counters must not lose increments under load.
- **Extensibility:** new play orders, repeat behaviours and tiers without editing the player's state classes.

### Out of scope

Audio decoding, streaming protocols, offline downloads, DRM, royalties accounting, lyrics, social features, search ranking and payments for subscriptions. The catalog is in memory.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Artist`, `Album`, `Song` | Catalog entities; an album owns its track list, a song knows its album and artist | `Album.add`, `Song.artist` |
| `Playlist` | A user's ordered list of references to songs | fields only |
| `User` | Name, current tier and listening history | fields only |
| `SubscriptionTier` | Enum holding each tier's limits as data: skips, on-demand, ad frequency | constants |
| `PlayOrder` | Strategy: given a queue size, return the order of indices | `arrange` |
| `SequentialOrder`, `ShuffleOrder` | The two orders; shuffle uses a seeded `Random` | `arrange` |
| `RepeatMode` | OFF, ONE, ALL | constants |
| `PlaybackQueue` | Songs, current order, cursor and a "play next" list; decides the next song | `load`, `setOrder`, `playNext`, `advance` |
| `PlayerState` | Interface for what each control means in the current state | `play`, `pause`, `stop`, `next`, `trackEnded` |
| `StoppedState`, `PlayingState`, `PausedState` | The three playback states | the controls they allow |
| `Player` | Context: owns the queue and state, checks tier rules, logs | `loadPlaylist`, `playNow`, `setShuffle`, `setRepeat`, `play`, `pause`, `next` |
| `Recommender` | Unheard songs by most-played artists | `recommend` |

**Relationships.** An `Album` **composes** its `Song`s: a track does not exist outside its album in this model, and the song keeps a back-reference to its album, through which it finds its artist. A `Playlist` only **aggregates** songs: deleting a playlist deletes no songs, and one song sits in many playlists. `Player` **composes** its `PlaybackQueue` (one queue per player, created with it) and has an **association** with exactly one current `PlayerState`. `PlaybackQueue` holds a `PlayOrder` it can swap at run time; `ShuffleOrder` and `SequentialOrder` **realize** `PlayOrder`. `User` is associated with one `SubscriptionTier`, and the player reads that tier on every decision rather than copying its values, so an upgrade mid-session takes effect on the next action.

## Class diagram

```mermaid
classDiagram
    class Artist {
        +String name
    }
    class Album {
        +String title
        +add(String id, String title, int seconds) Song
    }
    class Song {
        +String id
        +String title
        +int seconds
        +artist() Artist
    }
    class Playlist {
        +String name
        +List songs
    }
    class User {
        +String name
        +SubscriptionTier tier
        +List history
    }
    class SubscriptionTier {
        <<enumeration>>
        FREE
        PREMIUM
    }
    class PlayOrder {
        <<interface>>
        +arrange(int size) List
    }
    class SequentialOrder
    class ShuffleOrder
    class RepeatMode {
        <<enumeration>>
        OFF
        ONE
        ALL
    }
    class PlaybackQueue {
        +load(List songs)
        +setOrder(PlayOrder o)
        +playNext(Song s)
        +advance(RepeatMode repeat, boolean userSkip) Song
    }
    class PlayerState {
        <<interface>>
        +play(Player p) PlayerState
        +pause(Player p) PlayerState
        +stop(Player p) PlayerState
        +next(Player p) PlayerState
        +trackEnded(Player p) PlayerState
    }
    class StoppedState
    class PlayingState
    class PausedState
    class Player {
        -PlayerState state
        -RepeatMode repeat
        +loadPlaylist(Playlist pl, long seed)
        +playNow(Song s)
        +play()
        +pause()
        +next()
        +trackEnded()
    }
    Album *-- Song
    Album --> Artist
    Playlist o-- Song
    User --> SubscriptionTier
    Player --> User
    Player *-- PlaybackQueue
    Player --> PlayerState : current
    Player --> RepeatMode
    PlayerState <|.. StoppedState
    PlayerState <|.. PlayingState
    PlayerState <|.. PausedState
    PlaybackQueue --> PlayOrder
    PlayOrder <|.. SequentialOrder
    PlayOrder <|.. ShuffleOrder
```

`Recommender` is left out of the diagram; it only reads `User.history` and the albums.

## Patterns and why

**State, in `PlayerState` with `StoppedState`, `PlayingState` and `PausedState`.** Each control is legal in some states only. The interface's default methods refuse and log each user control (`play`, `pause`, `stop`, `next`); the default `trackEnded` silently returns the current state, because it is an event from the audio engine rather than a request, and only `PlayingState` has a track that can end. Each state overrides the controls it accepts and returns the next state. `PlayingState.trackEnded` and `PlayingState.next` both ask the player to start the next song, and fall back to `StoppedState` when the queue is exhausted. A new `BufferingState` (waiting for the network) would be one class plus the transitions into it. See [State](#state).

**Strategy, in `PlayOrder` with `SequentialOrder` and `ShuffleOrder`.** The queue does not know how the order is produced; it asks its `PlayOrder` for an index list at load time, for the unplayed rest of the lap when the user switches order mid-queue, and again at the start of each lap under repeat ALL, which is why a shuffled repeat ALL plays a fresh shuffle each lap. A "smart shuffle" that avoids two songs by the same artist back to back is a new class, not an edit to the queue: the **Open/Closed Principle** in practice. See [Strategy](#strategy).

**Tier rules as data, in `SubscriptionTier`.** Each enum constant carries its limits. The player asks `tier.onDemand`, `tier.skipsPerSession` and `tier.adEvery`, so there is no `if (tier == FREE)` anywhere. Adding a STUDENT tier with 6 skips and no ads is one line. This is not a GoF pattern, but it is the move that keeps tier logic from spreading into every state class.

**Iterator-like cursor, in `PlaybackQueue`.** The queue exposes `advance` rather than its list, so "play next" songs, repeat and laps stay hidden behind one method ([Iterator](#iterator) without the `java.util.Iterator` interface, because `advance` needs the repeat mode and the skip flag as inputs).

**Deliberately not used: Observer for the UI.** A real client would publish "now playing" events to the lock-screen widget, scrobbler and analytics. With one consumer (the log) it would be an interface with one implementation; add [Observer](#observer) when the second listener appears.

> **Key insight:** Keep the three axes apart. State answers "is this control legal right now?", the play order answers "which song comes next?", and the tier answers "is this user allowed to do that at all?". Mix any two and every new mode multiplies the number of branches.

## Key flow

```mermaid
sequenceDiagram
    actor U as Listener
    participant P as Player
    participant S as PlayingState
    participant Q as PlaybackQueue
    participant O as ShuffleOrder
    U->>P: next()
    P->>S: next(player)
    S->>P: trySkip()
    P-->>S: true (1 of 2 used)
    S->>P: startNext(skip=true)
    P->>Q: advance(OFF, true)
    Q-->>P: Paper Boats
    P-->>U: now playing Paper Boats
    U->>P: next()
    P->>S: next(player)
    S->>P: trySkip()
    P-->>S: true (2 of 2 used)
    S->>P: startNext(skip=true)
    Note over P: ad break due for FREE
    P->>Q: advance(OFF, true)
    Q-->>P: Overclock
    U->>P: next()
    P->>S: next(player)
    S->>P: trySkip()
    P-->>U: refused, skip limit reached
```

This is the free-tier skip path. The state decides that `next` is legal while playing; the player, not the state, checks the tier's skip budget, because the budget is a property of the user, not of the playback phase. Only after both checks pass does the queue move. On the third press the budget is spent, the state stays `Playing`, and the current song keeps going. The queue's order came from `ShuffleOrder` at load time and is not consulted again until the lap ends.

## Code

One file, the whole design. The scenario runs a premium listener through refusals, pause/resume, "play next", repeat ONE (natural end versus skip), the end of the queue, and then a free listener hitting every tier rule: forced shuffle, no on-demand play, an ad break and the skip limit.

```java
import java.util.*;

// ---- Catalog ----
class Artist {
    final String name;
    Artist(String name) { this.name = name; }
}

class Album {
    final String title; final Artist artist; final List<Song> songs = new ArrayList<>();
    Album(String title, Artist artist) { this.title = title; this.artist = artist; }
    Song add(String id, String title, int seconds) { Song s = new Song(id, title, this, seconds); songs.add(s); return s; }
}

class Song {
    final String id, title; final Album album; final int seconds;
    Song(String id, String title, Album album, int seconds) { this.id = id; this.title = title; this.album = album; this.seconds = seconds; }
    Artist artist() { return album.artist; }
    public String toString() { return title; }
}

class Playlist {
    final String name; final List<Song> songs = new ArrayList<>();
    Playlist(String name, Song... songs) { this.name = name; this.songs.addAll(Arrays.asList(songs)); }
}

// ---- Subscription tiers: what a user may do, as data ----
enum SubscriptionTier {
    FREE(2, false, 2), PREMIUM(Integer.MAX_VALUE, true, 0);
    final int skipsPerSession; final boolean onDemand; final int adEvery;   // adEvery 0 = no ads
    SubscriptionTier(int skips, boolean onDemand, int adEvery) { this.skipsPerSession = skips; this.onDemand = onDemand; this.adEvery = adEvery; }
}

class User {
    final String name; SubscriptionTier tier;
    final List<Song> history = new ArrayList<>();
    User(String name, SubscriptionTier tier) { this.name = name; this.tier = tier; }
}

// ---- Play order (Strategy) and repeat mode ----
interface PlayOrder { List<Integer> arrange(int size); }

class SequentialOrder implements PlayOrder {
    public List<Integer> arrange(int size) {
        List<Integer> idx = new ArrayList<>();
        for (int i = 0; i < size; i++) idx.add(i);
        return idx;
    }
}

class ShuffleOrder implements PlayOrder {
    private final Random random;
    ShuffleOrder(long seed) { this.random = new Random(seed); }
    public List<Integer> arrange(int size) {
        List<Integer> idx = new SequentialOrder().arrange(size);
        Collections.shuffle(idx, random);
        return idx;
    }
}

enum RepeatMode { OFF, ONE, ALL }

// ---- Queue: the songs, the order they play in, and a cursor ----
class PlaybackQueue {
    private final List<Song> songs = new ArrayList<>();
    private final LinkedList<Song> upNext = new LinkedList<>();   // "play next" jumps the order
    private List<Integer> order = new ArrayList<>();
    private int pos = -1;
    private Song current;
    private PlayOrder playOrder = new SequentialOrder();

    void load(List<Song> list) { songs.clear(); songs.addAll(list); upNext.clear(); order = playOrder.arrange(songs.size()); pos = -1; current = null; }
    // Switching order mid-queue: songs already played this lap keep their place, only the unplayed rest is rearranged
    void setOrder(PlayOrder o) {
        playOrder = o;
        List<Integer> rest = new ArrayList<>(order.subList(pos + 1, order.size()));
        Collections.sort(rest);                                     // playlist order, so sequential means "as listed"
        List<Integer> next = new ArrayList<>(order.subList(0, pos + 1));
        for (int i : o.arrange(rest.size())) next.add(rest.get(i));
        order = next;                                               // pos unchanged: the current song keeps playing
    }
    void playNext(Song s) { upNext.addFirst(s); }
    Song current() { return current; }

    // userSkip: a skip always moves on, even under RepeatMode.ONE
    Song advance(RepeatMode repeat, boolean userSkip) {
        if (current != null && repeat == RepeatMode.ONE && !userSkip) return current;
        if (!upNext.isEmpty()) return current = upNext.removeFirst();
        if (pos + 1 >= order.size()) {
            if (repeat == RepeatMode.OFF || order.isEmpty()) return current = null;
            order = playOrder.arrange(songs.size());               // new lap, reshuffled if shuffling
            pos = -1;
        }
        return current = songs.get(order.get(++pos));
    }
}

// ---- Player states ----
interface PlayerState {
    String name();
    default PlayerState play(Player p) { p.log("refused: already playing"); return this; }
    default PlayerState pause(Player p) { p.log("refused: nothing playing"); return this; }
    default PlayerState stop(Player p) { p.log("refused: already stopped"); return this; }
    default PlayerState next(Player p) { p.log("refused: nothing to skip"); return this; }
    default PlayerState trackEnded(Player p) { return this; }
}

class StoppedState implements PlayerState {
    public String name() { return "Stopped"; }
    public PlayerState play(Player p) { return p.startNext(false) ? new PlayingState() : this; }
}

class PlayingState implements PlayerState {
    public String name() { return "Playing"; }
    public PlayerState pause(Player p) { p.log("paused " + p.queue().current()); return new PausedState(); }
    public PlayerState stop(Player p) { p.log("stopped"); return new StoppedState(); }
    public PlayerState next(Player p) {
        if (!p.trySkip()) return this;
        return p.startNext(true) ? this : new StoppedState();
    }
    public PlayerState trackEnded(Player p) { return p.startNext(false) ? this : new StoppedState(); }
}

class PausedState implements PlayerState {
    public String name() { return "Paused"; }
    public PlayerState play(Player p) { p.log("resumed " + p.queue().current()); return new PlayingState(); }
    public PlayerState stop(Player p) { p.log("stopped"); return new StoppedState(); }
}

// ---- Player: the context ----
class Player {
    private final User user;
    private final PlaybackQueue queue = new PlaybackQueue();
    private PlayerState state = new StoppedState();
    private RepeatMode repeat = RepeatMode.OFF;
    private int skipsUsed, songsSinceAd;

    Player(User user) { this.user = user; }

    public synchronized void loadPlaylist(Playlist pl, long seed) {
        queue.load(pl.songs);
        if (!user.tier.onDemand) queue.setOrder(new ShuffleOrder(seed));   // free tier: shuffle only
        skipsUsed = 0;
        log("loaded '" + pl.name + "' (" + pl.songs.size() + " songs)");
    }
    public synchronized void playNow(Song s) {
        if (!user.tier.onDemand) { log("refused: on-demand play needs PREMIUM"); return; }
        queue.playNext(s);
        state = new StoppedState().play(this);
    }
    public synchronized void setShuffle(boolean on, long seed) {
        if (!on && !user.tier.onDemand) { log("refused: FREE tier cannot turn shuffle off"); return; }
        queue.setOrder(on ? new ShuffleOrder(seed) : new SequentialOrder());
        log("shuffle " + (on ? "on" : "off"));
    }
    public synchronized void setRepeat(RepeatMode m) { repeat = m; log("repeat " + m); }
    public synchronized void play() { state = state.play(this); }
    public synchronized void pause() { state = state.pause(this); }
    public synchronized void stop() { state = state.stop(this); }
    public synchronized void next() { state = state.next(this); }
    public synchronized void trackEnded() { state = state.trackEnded(this); }

    PlaybackQueue queue() { return queue; }

    boolean trySkip() {
        if (skipsUsed >= user.tier.skipsPerSession) { log("refused: skip limit reached for " + user.tier); return false; }
        skipsUsed++;
        return true;
    }

    boolean startNext(boolean skip) {
        if (user.tier.adEvery > 0 && songsSinceAd == user.tier.adEvery) { log("[ad break]"); songsSinceAd = 0; }
        Song s = queue.advance(repeat, skip);
        if (s == null) { log("end of queue"); return false; }
        user.history.add(s);
        songsSinceAd++;
        log("now playing " + s + " - " + s.artist().name);
        return true;
    }

    void log(String msg) { System.out.println("  [" + state.name() + "] " + msg); }
}

// ---- Recommendations: deliberately simple ----
class Recommender {
    List<Song> recommend(User u, Collection<Album> catalog, int n) {
        Map<String, Integer> plays = new HashMap<>();
        for (Song s : u.history) plays.merge(s.artist().name, 1, Integer::sum);
        List<Song> out = new ArrayList<>();
        for (Album a : catalog) for (Song s : a.songs)
            if (!u.history.contains(s) && plays.containsKey(s.artist().name)) out.add(s);
        out.sort(Comparator.comparing((Song s) -> -plays.get(s.artist().name)).thenComparing(s -> s.title));
        return out.subList(0, Math.min(n, out.size()));
    }
}

public class Main {
    public static void main(String[] args) {
        Album dusk = new Album("Dusk", new Artist("Nila"));
        Song s1 = dusk.add("s1", "Low Tide", 210), s2 = dusk.add("s2", "Monsoon", 185),
             s3 = dusk.add("s3", "Paper Boats", 240), s7 = dusk.add("s7", "Lanterns", 200);
        Album grid = new Album("Grid", new Artist("Volt Nine"));
        Song s4 = grid.add("s4", "Overclock", 175), s5 = grid.add("s5", "Neon Rain", 205);
        Song s6 = grid.add("s6", "Signal", 190);
        Playlist mix = new Playlist("Evening Mix", s1, s2, s3, s4, s5);

        System.out.println("== PREMIUM user ==");
        Player p = new Player(new User("asha", SubscriptionTier.PREMIUM));
        System.out.println("> pause");            p.pause();
        System.out.println("> load + play");      p.loadPlaylist(mix, 7); p.play();
        System.out.println("> play");             p.play();
        System.out.println("> pause, play");      p.pause(); p.play();
        System.out.println("> play next Signal"); p.playNow(s6);
        System.out.println("> repeat ONE, track ends twice"); p.setRepeat(RepeatMode.ONE); p.trackEnded(); p.trackEnded();
        System.out.println("> skip");             p.next();
        System.out.println("> repeat OFF, three tracks end"); p.setRepeat(RepeatMode.OFF); p.trackEnded(); p.trackEnded(); p.trackEnded();
        System.out.println("> track ends");       p.trackEnded();
        System.out.println("> next");             p.next();

        System.out.println("== FREE user ==");
        User ravi = new User("ravi", SubscriptionTier.FREE);
        Player f = new Player(ravi);
        System.out.println("> load + play");      f.loadPlaylist(mix, 42); f.play();
        System.out.println("> shuffle off");      f.setShuffle(false, 0);
        System.out.println("> play Signal now");  f.playNow(s6);
        System.out.println("> skip x3");          f.next(); f.next(); f.next();
        System.out.println("> track ends");       f.trackEnded();
        System.out.println("> stop, stop");       f.stop(); f.stop();

        System.out.println("== recommendations for ravi ==");
        System.out.println("  " + new Recommender().recommend(ravi, Arrays.asList(dusk, grid), 3));
    }
}
```

```output
== PREMIUM user ==
> pause
  [Stopped] refused: nothing playing
> load + play
  [Stopped] loaded 'Evening Mix' (5 songs)
  [Stopped] now playing Low Tide - Nila
> play
  [Playing] refused: already playing
> pause, play
  [Playing] paused Low Tide
  [Paused] resumed Low Tide
> play next Signal
  [Playing] now playing Signal - Volt Nine
> repeat ONE, track ends twice
  [Playing] repeat ONE
  [Playing] now playing Signal - Volt Nine
  [Playing] now playing Signal - Volt Nine
> skip
  [Playing] now playing Monsoon - Nila
> repeat OFF, three tracks end
  [Playing] repeat OFF
  [Playing] now playing Paper Boats - Nila
  [Playing] now playing Overclock - Volt Nine
  [Playing] now playing Neon Rain - Volt Nine
> track ends
  [Playing] end of queue
> next
  [Stopped] refused: nothing to skip
== FREE user ==
> load + play
  [Stopped] loaded 'Evening Mix' (5 songs)
  [Stopped] now playing Monsoon - Nila
> shuffle off
  [Playing] refused: FREE tier cannot turn shuffle off
> play Signal now
  [Playing] refused: on-demand play needs PREMIUM
> skip x3
  [Playing] now playing Paper Boats - Nila
  [Playing] [ad break]
  [Playing] now playing Overclock - Volt Nine
  [Playing] refused: skip limit reached for FREE
> track ends
  [Playing] now playing Neon Rain - Volt Nine
> stop, stop
  [Playing] stopped
  [Stopped] refused: already stopped
== recommendations for ravi ==
  [Lanterns, Low Tide, Signal]
```

The premium run shows the two repeat ONE events side by side: two natural track ends replay *Signal*, and the skip moves on to *Monsoon* (the sequential order had already played *Low Tide*). After the last song, `trackEnded` returns `StoppedState`, so the following `next` is refused by the default method. The free run is shuffled with seed 42 and refuses both shuffle-off and on-demand play before any state change. The ad break fires before the third song because `adEvery` is 2, and the third skip is refused while the state stays `Playing`. The recommendation picks unheard songs by the two artists ravi played equally often, ordered by title on the tie.

> **Watch out:** Do not let `PlaybackQueue.advance` treat a skip like a natural end. If both go through one `next()` method, repeat ONE traps the user on one song forever. Pass the cause (`userSkip`) or expose two methods.

## Concurrency and edge cases

A single `Player` is driven by one user, and its public methods are `synchronized`, so a lock-screen button and an in-app button cannot interleave half a transition. The real contention points are across players:

1. **One active stream per account.** The phone, the laptop and the smart speaker may all press play at the same instant. A check-then-set ("is anyone streaming? no, so I am") lets two of them through. The claim must be one atomic step: `ConcurrentHashMap.putIfAbsent(user, device)` returns the existing owner or installs the new one, never both. Release uses `remove(key, value)` so only the owning device can release the stream. See [Atomic Operations and CAS](#atomic-operations-and-cas).
2. **Play counters.** Every play of a popular song increments one counter from thousands of threads. A plain `long++` loses updates; a `synchronized` counter is correct but contended. `LongAdder` spreads increments over cells and sums on read, which fits a counter that is written constantly and read rarely. See [Concurrent Collections](#concurrent-collections).

The demo races four devices 500 times for one account and then counts 80,000 plays from eight threads.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

// One active stream per account, claimed atomically; play counts aggregated without a global lock.
class StreamRegistry {
    private final ConcurrentHashMap<String, String> activeDevice = new ConcurrentHashMap<>();   // user -> device
    private final ConcurrentHashMap<String, LongAdder> plays = new ConcurrentHashMap<>();       // songId -> count

    boolean claim(String user, String device) {
        String owner = activeDevice.putIfAbsent(user, device);
        return owner == null || owner.equals(device);
    }
    void release(String user, String device) { activeDevice.remove(user, device); }   // only the owner can release
    void countPlay(String songId) { plays.computeIfAbsent(songId, k -> new LongAdder()).increment(); }
    long plays(String songId) { LongAdder a = plays.get(songId); return a == null ? 0 : a.sum(); }
}

public class Main {
    public static void main(String[] args) throws Exception {
        StreamRegistry reg = new StreamRegistry();
        String[] devices = {"phone", "laptop", "tv", "car"};
        int rounds = 500, doubleStreams = 0;
        ExecutorService pool = Executors.newFixedThreadPool(devices.length);
        for (int r = 0; r < rounds; r++) {
            CountDownLatch start = new CountDownLatch(1);
            List<Future<Boolean>> results = new ArrayList<>();
            for (String d : devices) results.add(pool.submit(() -> { start.await(); return reg.claim("asha", d); }));
            start.countDown();
            int winners = 0;
            for (Future<Boolean> f : results) if (f.get(5, TimeUnit.SECONDS)) winners++;
            if (winners != 1) doubleStreams++;
            for (String d : devices) reg.release("asha", d);
        }
        System.out.println(devices.length + " devices press play at once, " + rounds + " rounds");
        System.out.println("  rounds with != 1 active stream: " + doubleStreams);

        CountDownLatch go = new CountDownLatch(1);
        for (int t = 0; t < 8; t++) pool.submit(() -> {
            go.await();
            for (int i = 0; i < 10000; i++) reg.countPlay(i % 2 == 0 ? "s1" : "s2");
            return null;
        });
        go.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(10, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        System.out.println("8 threads x 10000 plays");
        System.out.println("  s1=" + reg.plays("s1") + " s2=" + reg.plays("s2") + " total=" + (reg.plays("s1") + reg.plays("s2")));
    }
}
```

```output
4 devices press play at once, 500 rounds
  rounds with != 1 active stream: 0
8 threads x 10000 plays
  s1=40000 s2=40000 total=80000
```

Every round has exactly one winner, and no play is lost. The output is the same on every run because the program prints only invariants (how many rounds broke the rule, totals), not which device won. Taking over the stream from another device is a deliberate operation: replace the owner (`activeDevice.replace(user, oldDevice, newDevice)`) and tell the old device to stop. See [Thread Safety](#thread-safety).

Edge cases to mention:

- **Control in the wrong state:** pause while stopped, skip with nothing loaded, play while playing: refused by default methods, state unchanged.
- **Repeat ONE plus skip:** skip moves on; only a natural end repeats.
- **Repeat ALL with shuffle:** reshuffle at the start of each lap so the second lap is not identical.
- **Empty playlist:** `advance` returns null, the player logs "end of queue" and stays stopped.
- **Song removed from the catalog while queued:** skip it at `advance` time (licensing changes happen); do not fail the whole queue.
- **Tier change mid-session:** the player reads `user.tier` on every action, so an upgrade lifts limits immediately and a downgrade applies from the next action.
- **"Play next" twice:** the most recent request plays first (`addFirst`), which matches how most players behave; state the choice.
- **Shuffle toggled mid-song:** the current song continues and the cursor stays on it; `setOrder` keeps the songs already played this lap in place and rearranges only the unplayed rest, so nothing replays and nothing is dropped.

## Follow-ups interviewers ask

**1. "Add a smart shuffle that never plays the same artist twice in a row."** A new `PlayOrder`. `PlaybackQueue`, the states and the player are unchanged. It needs the songs, so it takes them in its constructor.

```java
class ArtistSpreadShuffle implements PlayOrder {
    private final List<Song> songs;
    private final Random random;
    ArtistSpreadShuffle(List<Song> songs, long seed) { this.songs = songs; this.random = new Random(seed); }
    public List<Integer> arrange(int size) {
        List<Integer> pool = new SequentialOrder().arrange(size);
        Collections.shuffle(pool, random);
        List<Integer> out = new ArrayList<>();
        while (!pool.isEmpty()) {
            int pick = 0;   // first candidate whose artist differs from the last one placed
            for (int i = 0; i < pool.size() && !out.isEmpty(); i++) {
                if (songs.get(pool.get(i)).artist() != songs.get(out.get(out.size() - 1)).artist()) { pick = i; break; }
            }
            out.add(pool.remove(pick));
        }
        return out;
    }
}
```

**2. "Add a STUDENT tier."** One enum constant with its own numbers. No other class changes, which is the payoff of tiers-as-data. If tiers later need behaviour (say, a family plan sharing skips), turn the enum into a `TierPolicy` interface.

**3. "Add podcasts with resume position."** A `Playable` interface implemented by `Song` and `Episode`; the queue holds `Playable`. Resume position is stored per user per episode and read in `startNext`. The states do not change.

**4. "Add crossfade or gapless playback."** That belongs to the audio engine. The player would emit a "next song soon" event a few seconds before the end; the state machine does not need a new state.

**5. "Collaborative playlists edited by several users."** The playlist becomes shared mutable state: guard edits with a version number and reject a stale write, or apply ordered operations (insert at, remove id) instead of replacing the list.

**6. "Offline mode."** A `Downloads` store and a `PlaybackSource` strategy (stream or local file) chosen per song. The queue and states are unaffected; the tier gains an `offline` flag.

**7. "Better recommendations."** Swap `Recommender` for an interface with the simple version as a fallback. The player never calls it, so nothing else changes.

## Common mistakes

- **One `isPlaying` boolean plus flags.** Paused, stopped and buffering become tangled conditions. Fix: an explicit state object per phase.
- **`if (user.isPremium())` in every method.** Each new tier edits every method. Fix: tier limits as data on the tier, read by the player.
- **Shuffling the playlist itself.** The user's playlist order is destroyed. Fix: shuffle a separate index list in the queue.
- **Treating skip and track-end as one event.** Repeat ONE then traps the user. Fix: two events, or a cause flag.
- **Unseeded `Random` in the shuffle.** Tests become flaky. Fix: inject the seed or the `Random`.
- **Check-then-set for the active device.** Two devices stream on one account. Fix: `putIfAbsent` or compare-and-set.
- **A synchronized global play counter.** Correct but a hot lock. Fix: `LongAdder` per song, or batch counts per server and flush.

## Interview questions

**Q: Why use the State pattern for a player with only three states?**
Because each control has different meaning per state and the number of controls grows (seek, buffering, casting). With states as classes, refusals are a default method and each state shows exactly what it allows. With booleans, every new control repeats the same `if` ladder.

**Q: Where does the skip limit belong, in `PlayingState` or in the `Player`?**
In the player (or a policy it holds), because the limit belongs to the user's tier, not to a playback phase. `PlayingState` decides that skipping is a meaningful action now; the player decides whether this user still has skips left.

**Q: How does repeat ALL work with shuffle?**
When the cursor passes the end and repeat is ALL, the queue asks its `PlayOrder` for a fresh arrangement and restarts the cursor. Sequential order produces the same list again; shuffle produces a new permutation, so laps differ.

**Q: Why keep the shuffle order as indices instead of shuffling the songs?**
The playlist is the user's data and must keep its order. Indices also make it cheap to turn shuffle off mid-queue and to support "play next" without copying songs.

**Q: How do you make shuffle testable?**
Inject the randomness: a seed or a `Random` into `ShuffleOrder`. Tests then assert an exact order, and production uses a time-based seed.

**Q: How would you model subscription tiers so a new tier is cheap?**
As data: each tier carries its limits, and the player reads them. If tiers need behaviour beyond numbers, promote them to a policy interface. Either way the state classes never mention tiers.

**Q: Follow-up: two devices press play on the same account at the same moment. What happens?**
Both try to claim the account's active stream with an atomic `putIfAbsent`; exactly one succeeds and the other is told the account is playing elsewhere. Taking over is a separate, explicit compare-and-replace that also notifies the old device.

**Q: Follow-up: a song is played millions of times an hour. How do you count plays?**
Not with a locked counter. Use `LongAdder` in process and periodically flush the deltas to storage, or emit play events to a log and aggregate them offline. The count is eventually consistent, which is fine for charts.

**Q: Follow-up: the user upgrades to premium in the middle of a free session. What changes?**
The player reads `user.tier` on every action, so on-demand play and unlimited skips work from the next action. The current shuffled queue stays as it is until the user turns shuffle off.

## Practice

Replace the per-session skip count with a rolling window: a free user may skip at most 3 times in any 60 minutes. When refused, report how long until the next skip is allowed. Tests must be able to move time forward.

**Hint:** Keep the timestamps of recent skips in a deque, inject a `java.time.Clock`, and drop timestamps older than the window before deciding.

<details>
<summary>Show solution</summary>

`SkipLimiter` stores the instants of allowed skips. Before each decision it removes those that are a full window old; if three remain, the skip is refused and the wait is the time until the oldest one leaves the window. The player would call `limiter.trySkip()` where it now increments `skipsUsed`. A `MutableClock` makes the test deterministic.

```java
import java.time.*;
import java.util.*;

// Free tier: at most N skips in any rolling 60-minute window.
class SkipLimiter {
    private final int maxSkips;
    private final Duration window;
    private final Clock clock;
    private final ArrayDeque<Instant> recent = new ArrayDeque<>();

    SkipLimiter(int maxSkips, Duration window, Clock clock) { this.maxSkips = maxSkips; this.window = window; this.clock = clock; }

    synchronized boolean trySkip() {
        Instant now = clock.instant();
        while (!recent.isEmpty() && !recent.peekFirst().plus(window).isAfter(now)) recent.pollFirst();
        if (recent.size() >= maxSkips) return false;
        recent.addLast(now);
        return true;
    }

    synchronized Duration waitTime() {
        if (recent.size() < maxSkips) return Duration.ZERO;
        return Duration.between(clock.instant(), recent.peekFirst().plus(window));
    }
}

class MutableClock extends Clock {
    private Instant now;
    MutableClock(Instant start) { now = start; }
    void advance(Duration d) { now = now.plus(d); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

public class Main {
    public static void main(String[] args) {
        MutableClock clock = new MutableClock(Instant.parse("2026-05-01T20:00:00Z"));
        SkipLimiter limiter = new SkipLimiter(3, Duration.ofHours(1), clock);
        int[] minutes = {0, 5, 10, 15, 50, 60, 66, 70};
        int last = 0;
        for (int m : minutes) {
            clock.advance(Duration.ofMinutes(m - last));
            last = m;
            boolean ok = limiter.trySkip();
            System.out.println("t+" + m + "m skip " + (ok ? "allowed" : "refused, wait " + limiter.waitTime().toMinutes() + "m"));
        }
    }
}
```

```output
t+0m skip allowed
t+5m skip allowed
t+10m skip allowed
t+15m skip refused, wait 45m
t+50m skip refused, wait 10m
t+60m skip allowed
t+66m skip allowed
t+70m skip allowed
```

At minute 15 the three skips at 0, 5 and 10 are all inside the window, so the wait is 45 minutes. At minute 60 the skip from minute 0 has aged out, freeing one slot; at 66 and 70 the skips from 5 and 10 age out in turn.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Catalog entities plus a per-user player |
| States | Stopped, Playing, Paused; defaults refuse |
| Play order | `PlayOrder` strategy over indices; reshuffle each lap |
| Repeat ONE | Natural end repeats; skip moves on |
| Tiers | Limits as data on `SubscriptionTier`, read on every action |
| Determinism | Seeded shuffle, injected clock for time windows |
| Concurrency | `putIfAbsent` for one stream per account; `LongAdder` for plays |
| Not used | Observer, until a second listener exists |

## Quiz

```quiz
[
  {"q": "Repeat mode is ONE and the user presses next. What should happen?", "options": ["The same song restarts", "The player stops", "The next song in the order plays", "The request is refused"], "answer": 2, "why": "Repeat ONE applies to a natural track end; an explicit skip always moves on."},
  {"q": "Why does PlaybackQueue shuffle a list of indices instead of the playlist?", "options": ["Indices use less memory than songs", "The user's playlist order must not change, and shuffle can be turned off mid-queue", "Collections.shuffle only works on integers", "It makes the State pattern possible"], "answer": 1, "why": "The playlist is user data; the play order is a view over it that the strategy can rebuild at any time."},
  {"q": "Where should the free tier's skip limit be checked?", "options": ["In the player, using limits stored on the user's tier", "In StoppedState", "In ShuffleOrder", "In the Song class"], "answer": 0, "why": "The limit belongs to the user's entitlement, not to a playback phase or to the order strategy."},
  {"q": "Four devices press play on one account at the same instant. Which operation guarantees a single active stream?", "options": ["get() then put() on a HashMap", "A volatile boolean flag", "Collections.synchronizedList of devices", "ConcurrentHashMap.putIfAbsent(user, device)"], "answer": 3, "why": "putIfAbsent checks and installs in one atomic step, so exactly one device becomes the owner."},
  {"q": "Which class changes when you add a smart shuffle that spreads artists apart?", "options": ["PlayingState", "None of the existing ones; you add a new PlayOrder", "PlaybackQueue", "SubscriptionTier"], "answer": 1, "why": "Play order is a strategy, so a new order is a new implementation and existing classes stay closed for modification."}
]
```
