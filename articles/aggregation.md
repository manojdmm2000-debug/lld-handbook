---
title: Aggregation
importance: Medium
minutes: 15
summary: How aggregation models a whole that groups shared, independent parts, how it differs from composition, and how to code it correctly in Java.
---

> **In one line:** Aggregation is a whole-part association where the whole refers to parts it does not own, so the parts can be shared and outlive the whole.

> **Analogy:** A WhatsApp group "aggregates" its members: the group is a whole made of people, the same person can be in many groups, and deleting the group does not delete anyone's account. Compare a body and its heart, where the part cannot outlive the whole; that is composition. The analogy is close, but remember that in software the "people" are shared objects, so a change made through one group is visible from every other group.

Consider a music player. A user creates a "Gym" playlist and a "Drive" playlist, and both contain the song "Thunder". If each playlist creates its own `Song` object when a track is added, the app now has two copies of the same song: two sets of metadata to keep in sync and play counts split across both. Delete the Gym playlist and, if it owned its songs, you might wrongly treat the track as deleted too. A playlist groups songs; it does not own them. That "groups but does not own" relationship is aggregation.

## The idea

Aggregation is a specialised form of [Association](#association). It adds one piece of meaning: there is a whole and there are parts. What it does not add is ownership.

### What makes a relationship aggregation

The parts:

- are usually created somewhere else (a catalogue, a repository, a factory),
- can belong to several wholes at once,
- keep existing after the whole is destroyed.

A useful test: "If I delete the whole, should the parts be deleted too?" If the honest answer is "no, they are still meaningful", it is aggregation.

### Aggregation versus composition

The contrast with [Composition](#composition) is the question interviewers ask most often:

| Question | Aggregation | Composition |
|---|---|---|
| Who creates the part? | Someone else; it is passed in | Usually the whole itself |
| Can the part be shared? | Yes | No, exactly one owner |
| Does the part die with the whole? | No | Yes |
| UML symbol | Hollow diamond on the whole's end | Filled diamond on the whole's end |
| Examples | Playlist and Song, Team and Player, Department and Professor | Order and OrderLine, House and Room, Invoice and InvoiceLine |

> **Key insight:** The difference is about lifecycle and ownership, not about the code shape. Both look like "a field holding a list". What tells them apart is who calls `new`, who is allowed to delete the part, and whether the part may appear in another whole.

### Why it is the "weakest" of the diamonds

Java has no keyword for aggregation. In code it looks like any association that holds a collection. The difference shows up in who constructs the parts, whether the whole exposes methods to add existing objects, and what happens on delete. The UML 2 specification itself says the precise semantics of shared aggregation vary by application area and modeller, which is why some engineers call it "association with a story". In interviews, use it when the whole-part reading genuinely helps, and be ready to explain the lifecycle rule.

> **Interview tip:** If an interviewer asks "aggregation or composition?", answer with the deletion test out loud: "If the playlist is deleted, the songs still exist in the library and other playlists, so this is aggregation." The reasoning earns the point, not the diamond.

### Exclusive but not owned

A tricky middle case: a part that may belong to only one whole at a time but still outlives it. A player is in one team at a time, yet survives the team being disbanded. That is still aggregation (no ownership of lifecycle), with an extra multiplicity rule ("0..1 team per player") that someone must enforce. Because no single team owns the player, that rule usually lives one level up, in a `League` or a service.

## How it works in code

### Before: the playlist creates its own songs

```java
import java.util.*;

class Song {
    final String title;
    int plays;
    Song(String title) { this.title = title; }
}

// Before: the playlist creates its own Song objects, so it "owns" them.
class Playlist {
    final String name;
    final List<Song> songs = new ArrayList<>();
    Playlist(String name) { this.name = name; }
    void add(String title) { songs.add(new Song(title)); }
    void playAll() { songs.forEach(s -> s.plays++); }
}

public class Main {
    public static void main(String[] args) {
        Playlist gym = new Playlist("Gym");
        Playlist drive = new Playlist("Drive");
        gym.add("Thunder");
        drive.add("Thunder");
        gym.playAll();
        drive.playAll();

        Song a = gym.songs.get(0);
        Song b = drive.songs.get(0);
        System.out.println("Same song object in both playlists? " + (a == b));
        System.out.println("Thunder plays (gym copy): " + a.plays);
        System.out.println("Thunder plays (drive copy): " + b.plays);
    }
}
```

```output
Same song object in both playlists? false
Thunder plays (gym copy): 1
Thunder plays (drive copy): 1
```

Because `Playlist.add` takes a title and calls `new Song(...)`, each playlist owns a private copy. That is accidental composition. The catalogue has no single source of truth for a song, and statistics like play counts are wrong.

### After: songs live in a library, playlists only refer to them

```java
import java.util.*;
import java.util.stream.*;

class Song {
    private final String title;
    private int plays;
    Song(String title) { this.title = title; }
    String title() { return title; }
    void play() { plays++; }
    int plays() { return plays; }
}

// The library is the single owner that creates songs.
class Library {
    private final Map<String, Song> songs = new LinkedHashMap<>();
    Song add(String title) { return songs.computeIfAbsent(title, Song::new); }
    Collection<Song> all() { return songs.values(); }
}

// Aggregation: a playlist holds references to songs it did not create.
class Playlist {
    private final String name;
    private final List<Song> songs = new ArrayList<>();
    Playlist(String name) { this.name = name; }
    void add(Song s) { songs.add(s); }
    void remove(Song s) { songs.remove(s); }
    void playAll() { songs.forEach(Song::play); }
    List<String> titles() { return songs.stream().map(Song::title).collect(Collectors.toList()); }
}

public class Main {
    public static void main(String[] args) {
        Library lib = new Library();
        Song thunder = lib.add("Thunder");
        Song river = lib.add("River");

        Playlist gym = new Playlist("Gym");
        Playlist drive = new Playlist("Drive");
        gym.add(thunder);
        drive.add(thunder);
        drive.add(river);

        gym.playAll();
        drive.playAll();
        System.out.println("Thunder plays: " + thunder.plays());

        gym.remove(thunder);
        gym = null; // playlist deleted
        System.out.println("Drive still has: " + drive.titles());
        System.out.println("Library still has: "
            + lib.all().stream().map(Song::title).collect(Collectors.toList()));
    }
}
```

```output
Thunder plays: 2
Drive still has: [Thunder, River]
Library still has: [Thunder, River]
```

What changed:

- `Library` is the owner. It is the only place that creates `Song` objects, and `computeIfAbsent` guarantees one object per title.
- `Playlist.add` takes an existing `Song`. That signature is the clearest code-level signal of aggregation: the part is handed in, not built inside.
- The same `Song` object sits in two playlists, so its play count is correct (2).
- Removing a song from a playlist, or dropping the playlist entirely, has no effect on the song or the library.

Notice that `Library` to `Song` is closer to composition (the library creates and manages songs), while `Playlist` to `Song` is aggregation. One class can be the composed part of one whole and the aggregated part of another. That is normal and worth pointing out in an interview.

> **Watch out:** Sharing cuts both ways. If `Song` had a public `rename()` method, renaming through the Gym playlist would rename the track everywhere. Make shared parts immutable, or let only their owner (`Library`) change them.

## Diagram

```mermaid
classDiagram
    class Library {
        -songs Map
        ~add(title) Song
        ~all() Collection
    }
    class Playlist {
        -name String
        -songs List
        ~add(s)
        ~remove(s)
        ~playAll()
        ~titles() List
    }
    class Song {
        -title String
        -plays int
        ~title() String
        ~play()
        ~plays() int
    }
    Library "1" *-- "*" Song : owns
    Playlist "*" o-- "*" Song : groups
```

The filled diamond shows the library owning its songs, while the hollow diamond shows playlists grouping songs they share and do not own.

## When to use it and when not to

| Use aggregation when | Avoid it when |
|---|---|
| A container groups items that exist on their own (cart and products, team and players) | The parts have no meaning without the whole: that is composition |
| The same part can appear in several wholes | There is no whole-part meaning at all: draw plain association |
| Deleting the group must not delete the members | You need strict invariants over the parts; shared parts can be changed by other wholes behind your back |

Trade-offs:

- Shared parts mean shared mutation. If one playlist renames a song, every playlist sees the new name. Usually that is what you want, but it can surprise people; [Immutability](#immutability) of parts removes that risk.
- The whole cannot fully enforce rules about its parts, because it does not control their lifecycle. A playlist cannot stop the library from removing a song, so it must cope with dangling references or be notified.
- Memory is saved by sharing, which is the same idea taken further by [Flyweight](#flyweight).

## Real-world usage

- **`java.util.logging` handlers:** one `FileHandler` can be added to several `Logger`s with `addHandler`; `removeHandler` only detaches it from that logger and does not close it, because the handler's lifecycle is managed elsewhere.
- **Maven aggregator POMs:** a parent POM's `<modules>` section aggregates modules that remain independent projects; Maven's own documentation calls this "project aggregation".
- **Kubernetes:** a `Service` selects pods by label without owning them, whereas a `ReplicaSet` owns its pods through `ownerReferences`, so deleting it cascades. The two are aggregation and composition side by side.
- **Git branches:** a branch refers to commits it does not own; deleting the branch leaves the commits in place (later garbage collection only removes ones nothing else reaches).

## In an LLD interview

- **E-commerce cart:** `Cart` aggregates `Product`s from the catalogue; clearing the cart must not touch the catalogue. Cart lines with quantity are composed parts of the cart, while the product they point to is aggregated.
- **Food delivery:** a `Restaurant`'s `Menu` groups `MenuItem`s; a "combo" can group the same items again, so the combo aggregates them.
- **Library management:** a `Shelf` or `Collection` groups `Book`s that exist independently and can move between shelves.

**What to say:** "A playlist groups songs but does not own them: songs are created by the library, can sit in several playlists, and survive when a playlist is deleted. So `Playlist` to `Song` is aggregation, with `add(Song existing)` taking an already-built song. The library itself owns the songs, which is closer to composition, and only the library may change or remove them."

**Red flags interviewers notice:**

- `add(String title)` that calls `new Part(...)` inside the "aggregating" class.
- A diamond drawn on the part's end of the line.
- Cascading deletes from a container to shared items, such as clearing a cart deleting products.
- Long debates about aggregation versus association with no lifecycle reasoning.

## Common mistakes

- **Creating parts inside the whole.** `add(String title)` that calls `new` turns aggregation into composition and duplicates data. Fix: accept an existing part.
- **Cascading deletes to shared parts.** Fix: removing a whole only removes references, never the parts.
- **Diamond on the wrong end.** Fix: the diamond always sits next to the whole (Playlist), not the part (Song).
- **Over-debating the notation.** Fix: state your choice and the lifecycle reason, then move on.
- **Exposing the internal list.** Callers can then bypass checks such as duplicates or size limits. Fix: provide `add` and `remove` and return read-only views.
- **Letting any whole mutate shared parts.** Fix: make parts immutable or route changes through their owner.

## Interview questions

**Q: How do you tell aggregation from composition?**
Ask whether the part can exist without the whole and whether it can be shared. If a player can leave a team and join another, that is aggregation. If an order line cannot exist without its order and belongs to exactly one, that is composition.

**Q: How does aggregation look different in Java code from composition?**
In aggregation the part is usually passed into the whole through a constructor or an `add(Part p)` method and created elsewhere. In composition the whole creates the part internally, keeps it private, and does not hand out mutable references. Java has no keyword for either, so the construction and exposure rules carry the meaning.

**Q: Can you give real-world examples of aggregation?**
A department and its professors, a shopping cart and catalogue products, a playlist and songs, a team and players. In each case the part is a meaningful thing on its own and can be associated with other wholes.

**Q: What happens to the parts when the whole is garbage-collected?**
Nothing, as long as something else still references them. In the example, the library keeps the songs alive. If no other references exist, the parts become unreachable and are collected, but that is a memory detail, not a design statement.

**Q: Is aggregation worth drawing in an interview diagram?**
Yes when it clarifies lifecycle, for example to show that deleting a playlist does not delete songs. If it causes confusion, a plain association line with a note is acceptable. What matters is that you can explain who owns what.

**Q: Can the same class be aggregated in one place and composed in another?**
Yes. `Song` is owned by `Library` (composition) and grouped by `Playlist` (aggregation). Relationships describe a pair of classes, not a class on its own, so a part can play different roles with different wholes.

**Q: Follow-up: the library deletes a song that is still in three playlists. What should happen?**
The library is the owner, so it decides, and the playlists must not hold dangling references. Options are to remove the song from playlists too (the library notifies them or a service cleans up), to keep a "removed" status so playlists show it greyed out, or to forbid deletion while references exist. Pick one and state it; silent dangling references are the wrong answer.

**Q: Follow-up: a player may be in at most one team at a time. Is that still aggregation, and who enforces the rule?**
Yes, the player still outlives any team, so there is no ownership. The rule spans several teams, so no single `Team` can enforce it; a `League` or registration service that sees all teams checks it during transfers.

## Practice

Model a sports league. A `League` registers `Player`s and `Team`s. A player can be in at most one team at a time, can transfer between teams, and becomes a free agent if their team is disbanded. Teams have a squad limit. Write the classes and a `main()` showing signing, a rejected signing of a player already in another team, a transfer, a full squad, and a disbanded team whose players remain registered as free agents.

**Hint:** Keep `Team` as an aggregate of existing `Player` references, and put the "one team per player" rule in `League`, which can see every team.

<details>
<summary>Show solution</summary>

`Team` only holds references to players it was given; it never creates or deletes them. `League` owns registration and the cross-team rule, and `disband` removes the team while leaving every player alive as a free agent.

```java
import java.util.*;
import java.util.stream.*;

final class Player {                    // an entity: compared by identity
    private final String name;
    Player(String name) { this.name = name; }
    String name() { return name; }
}

class Team {
    final String name; final int squadLimit;
    private final List<Player> squad = new ArrayList<>();
    Team(String name, int squadLimit) { this.name = name; this.squadLimit = squadLimit; }
    boolean isFull() { return squad.size() >= squadLimit; }
    void add(Player p) { squad.add(p); }
    void remove(Player p) { squad.remove(p); }
    List<Player> squad() { return Collections.unmodifiableList(new ArrayList<>(squad)); }
}

class League {
    private final Map<Player, Team> teamOf = new LinkedHashMap<>();
    private final List<Team> teams = new ArrayList<>();

    Player register(String name) { Player p = new Player(name); teamOf.put(p, null); return p; }
    Team createTeam(String name, int limit) { Team t = new Team(name, limit); teams.add(t); return t; }

    void sign(Player p, Team t) {
        Team current = teamOf.get(p);
        if (current != null) throw new IllegalStateException(p.name() + " already plays for " + current.name);
        if (t.isFull()) throw new IllegalStateException(t.name + " squad is full");
        t.add(p);
        teamOf.put(p, t);
    }
    void transfer(Player p, Team to) {
        Team from = teamOf.get(p);
        if (to.isFull()) throw new IllegalStateException(to.name + " squad is full");
        if (from != null) from.remove(p);
        to.add(p);
        teamOf.put(p, to);
    }
    void disband(Team t) {
        t.squad().forEach(p -> teamOf.put(p, null));
        teams.remove(t);
    }
    List<String> freeAgents() {
        return teamOf.entrySet().stream().filter(e -> e.getValue() == null).map(e -> e.getKey().name()).collect(Collectors.toList());
    }
}

public class Main {
    static void attempt(Runnable r) {
        try { r.run(); } catch (IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }
    }
    static List<String> names(Team t) { return t.squad().stream().map(Player::name).collect(Collectors.toList()); }
    public static void main(String[] args) {
        League league = new League();
        Team tigers = league.createTeam("Tigers", 2), hawks = league.createTeam("Hawks", 2);
        Player ana = league.register("Ana"), ben = league.register("Ben"), cy = league.register("Cy");

        league.sign(ana, tigers);
        league.sign(ben, tigers);
        attempt(() -> league.sign(ana, hawks));
        attempt(() -> league.sign(cy, tigers));

        league.transfer(ben, hawks);
        league.sign(cy, tigers);
        System.out.println("Tigers: " + names(tigers) + ", Hawks: " + names(hawks));

        league.disband(tigers);
        System.out.println("Free agents after Tigers disband: " + league.freeAgents());
    }
}
```

```output
Rejected: Ana already plays for Tigers
Rejected: Tigers squad is full
Tigers: [Ana, Cy], Hawks: [Ben]
Free agents after Tigers disband: [Ana, Cy]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Meaning | Whole-part, without ownership |
| Lifecycle | Parts survive the whole |
| Sharing | A part can belong to many wholes |
| Code signal | `add(Part existing)`, part created elsewhere |
| UML | Hollow diamond on the whole's end |
| Test question | "Delete the whole: should the parts go too?" No means aggregation |
| Cross-whole rules | Enforced one level up (League, service) |
| Shared mutation | Make parts immutable or change them only via their owner |

## Quiz

```quiz
[
  {"q": "A Team holds Player objects. Players can transfer to another team. Which relationship fits best?", "options": ["Composition", "Realization", "Aggregation", "Inheritance"], "answer": 2, "why": "Players are parts of a team but exist independently and can move, which is aggregation."},
  {"q": "Which method signature most strongly suggests aggregation?", "options": ["void addSong(Song existing)", "void addSong(String title) that calls new Song", "static Song create()", "private final Song song = new Song()"], "answer": 0, "why": "Receiving an already-created part signals that the whole does not own its creation."},
  {"q": "In UML, where is the hollow diamond drawn for aggregation?", "options": ["On the part's end", "On the whole's end", "In the middle of the line", "On both ends"], "answer": 1, "why": "The diamond always sits at the whole, the class that groups the parts."},
  {"q": "Clearing a shopping cart deletes products from the catalogue. What went wrong?", "options": ["The cart should use inheritance", "Products should be final classes", "Nothing; this is correct composition", "An aggregation was treated as composition and deletes cascaded to shared parts"], "answer": 3, "why": "Cart products are shared catalogue items, so removing the cart must only drop references."},
  {"q": "'A player may be in at most one team at a time.' Where should this rule live?", "options": ["In a League or service that sees every team", "In each Team's add method only", "In the Player class's constructor", "Nowhere; aggregation cannot express it"], "answer": 0, "why": "The rule spans several wholes, so only a class that sees all teams can enforce it."}
]
```
