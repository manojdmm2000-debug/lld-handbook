---
title: Flyweight
importance: Medium
minutes: 17
summary: How Flyweight saves memory by sharing immutable intrinsic state across many objects, with a map-pin example and JDK caches like Integer.valueOf.
---

> **In one line:** Flyweight saves memory when you have huge numbers of similar objects by sharing their common, immutable part and passing the varying part in from outside.

> **Analogy:** A printing press with movable type has one metal block for the letter "e", reused thousands of times across a page; where each "e" appears is decided by the page layout, not stored on the block. The block is the flyweight (intrinsic shape), the position is extrinsic. Where it breaks: a physical block can only be in one place at once, whereas a software flyweight can be referenced from thousands of places at the same moment.

A food delivery app shows restaurants as pins on a map. In a big city at low zoom that is 30,000 pins on screen. Each pin object stored its own copy of a decoded 4 KB icon bitmap and a colour, even though there are only three cuisine icons. That is about 117 MB of identical pictures, and low-end phones kill the app. The location and name genuinely differ per pin; the icon does not. Flyweight separates the two and shares the icon.

## The idea

Split each object's state in two:

- **Intrinsic state**: the part that is the same across many objects and does not depend on context. Here, the cuisine's icon bitmap and colour. This becomes the **flyweight**, which must be **immutable** because many objects share it.
- **Extrinsic state**: the part that varies per use. Here, the pin's coordinates and restaurant name. This stays with the caller (a small context object or plain data) and is passed into the flyweight's methods when needed.

A **flyweight factory** makes sure each distinct intrinsic value exists only once: ask it for "Pizza" twice and you get the same object.

| | Intrinsic state | Extrinsic state |
|---|---|---|
| Shared? | Yes, across many objects | No, unique per object or per call |
| Mutable? | Must be immutable | Can change |
| Stored in | The flyweight | The context or the caller |
| Example | Icon bitmap, colour, font glyph | Coordinates, label, position in the text |

### The problem shape that signals it

- The application creates a **very large number** of objects (tens of thousands or more).
- Memory is the bottleneck, and profiling shows most of it is duplicated data.
- Most of each object's state can be made extrinsic, leaving a small set of distinct intrinsic values.
- The application does not depend on object identity for the shared part.

If there are only a few hundred objects, Flyweight is not worth the complexity.

> **Key insight:** Flyweight is really a modelling exercise: you are discovering that "pin" was two concepts glued together, a style (few, shared) and a placement (many, unique). Once you split them, sharing the style is trivial. The hard part in an interview is drawing that line correctly.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Flyweight | Holds intrinsic state; operations take extrinsic state as parameters | `PinStyle` |
| Flyweight factory | Creates and caches flyweights by key | `PinStyleFactory` |
| Context | Holds extrinsic state plus a reference to a flyweight | `RestaurantPin` |
| Client | Gets flyweights from the factory, never with `new` | `Main` |

### Variants

- **Factory with a map** (this article): flyweights created lazily on first request and cached by key.
- **Fixed set via enum**: when the intrinsic values are known at compile time, an enum *is* the flyweight factory, with zero code.
- **Interning / canonicalisation**: `String.intern()` and Guava's `Interner` return one canonical instance for equal values; with a weak interner, unused instances can be garbage-collected.
- **Shared and unshared flyweights**: the GoF version allows some objects to implement the flyweight interface without being shared (for example, a composite row of glyphs), so clients treat them uniformly.
- **Value caches in factories**: `Integer.valueOf` and `Boolean.valueOf` cache common values behind a static factory method, so callers get sharing without knowing it.

### Flyweight vs look-alikes

| Pattern | Instances | Mutability | Use |
|---|---|---|---|
| Flyweight | One per distinct intrinsic value | Immutable | Shared by many contexts at once |
| [Singleton](#singleton) | Exactly one | Either | One per process |
| [Object Pool](#object-pool) | A bounded set | Mutable | Borrowed exclusively, returned |
| [Prototype](#prototype) | A new copy each time | Either | Opposite intent: independent copies |
| Cache | One per key, evictable | Usually immutable values | Avoid recomputation, not primarily memory |

Flyweights often appear as the leaves of a [Composite](#composite), such as glyphs inside rows and pages of a document.

## How it works in code

### Before: every pin carries its own icon

```java
import java.util.*;

// Before: every map pin carries its own copy of the icon and style.
class RestaurantPin {
    final double lat, lng;          // unique per pin
    final String name;              // unique per pin
    final String cuisine;
    final byte[] iconBitmap;        // same picture for every pin of a cuisine
    final String colorHex;

    RestaurantPin(String name, double lat, double lng, String cuisine) {
        this.name = name; this.lat = lat; this.lng = lng; this.cuisine = cuisine;
        this.iconBitmap = new byte[4096];          // "decode" a 4 KB icon
        this.colorHex = cuisine.equals("Pizza") ? "#E53935" : "#43A047";
    }
}

public class Main {
    public static void main(String[] args) {
        String[] cuisines = {"Pizza", "Biryani", "Sushi"};
        List<RestaurantPin> pins = new ArrayList<>();
        for (int i = 0; i < 30_000; i++) {
            pins.add(new RestaurantPin("R" + i, 12.9 + i * 1e-5, 77.5 + i * 1e-5, cuisines[i % 3]));
        }
        Set<byte[]> distinctIcons = Collections.newSetFromMap(new IdentityHashMap<>());
        for (RestaurantPin p : pins) distinctIcons.add(p.iconBitmap);

        long iconBytes = distinctIcons.size() * 4096L;
        System.out.println("Pins: " + pins.size());
        System.out.println("Icon arrays allocated: " + distinctIcons.size());
        System.out.println("Icon memory: " + iconBytes / (1024 * 1024) + " MB (approx)");
    }
}
```

```output
Pins: 30000
Icon arrays allocated: 30000
Icon memory: 117 MB (approx)
```

There are 30,000 icon arrays in memory, but only three distinct pictures. The number is the icon data alone, computed as arrays times 4,096 bytes; object headers and the other fields add more.

### After: three shared styles

```java
import java.util.*;

// Flyweight: intrinsic (shared, immutable) state only.
final class PinStyle {
    private final String cuisine;
    private final byte[] iconBitmap;
    private final String colorHex;

    PinStyle(String cuisine, String colorHex) {
        this.cuisine = cuisine;
        this.colorHex = colorHex;
        this.iconBitmap = new byte[4096];          // decoded once per cuisine
    }

    // Extrinsic state (where, what label) is passed in, never stored here.
    String draw(String label, double lat, double lng) {
        return String.format("%s %s pin '%s' at (%.4f, %.4f)", colorHex, cuisine, label, lat, lng);
    }
}

// Flyweight factory: hands out the shared instance for a key.
class PinStyleFactory {
    private final Map<String, PinStyle> cache = new HashMap<>();
    PinStyle get(String cuisine) {
        return cache.computeIfAbsent(cuisine,
            c -> new PinStyle(c, c.equals("Pizza") ? "#E53935" : "#43A047"));
    }
    int created() { return cache.size(); }
}

// Context: the per-pin data plus a reference to the shared style.
final class RestaurantPin {
    private final String name;
    private final double lat, lng;
    private final PinStyle style;
    RestaurantPin(String name, double lat, double lng, PinStyle style) {
        this.name = name; this.lat = lat; this.lng = lng; this.style = style;
    }
    PinStyle style() { return style; }
    String render() { return style.draw(name, lat, lng); }
}

public class Main {
    public static void main(String[] args) {
        PinStyleFactory styles = new PinStyleFactory();
        String[] cuisines = {"Pizza", "Biryani", "Sushi"};
        List<RestaurantPin> pins = new ArrayList<>();
        for (int i = 0; i < 30_000; i++) {
            String c = cuisines[i % 3];
            pins.add(new RestaurantPin("R" + i, 12.9 + i * 1e-5, 77.5 + i * 1e-5, styles.get(c)));
        }

        System.out.println(pins.get(0).render());
        System.out.println(pins.get(29_999).render());
        System.out.println("Pins: " + pins.size());
        System.out.println("PinStyle objects (and icon arrays): " + styles.created());
        System.out.println("Icon memory: " + styles.created() * 4096 / 1024 + " KB");
        System.out.println("Pins 0 and 3 share a style? " + (pins.get(0).style() == pins.get(3).style()));
    }
}
```

```output
#E53935 Pizza pin 'R0' at (12.9000, 77.5000)
#43A047 Sushi pin 'R29999' at (13.2000, 77.8000)
Pins: 30000
PinStyle objects (and icon arrays): 3
Icon memory: 12 KB
Pins 0 and 3 share a style? true
```

What changed:

- `PinStyle` is the flyweight. Its fields are `final` and private, and it never stores a pin's location or name. `draw` receives those as parameters.
- `PinStyleFactory.get` uses `computeIfAbsent` so each cuisine's style is created once and reused.
- `RestaurantPin` is now a small immutable class: coordinates, name, and one reference.
- Icon memory dropped from about 117 MB to 12 KB. The pins themselves still exist, but each is a few dozen bytes instead of over 4 KB.

> **Watch out:** `byte[]` inside `PinStyle` is private and never exposed, which is what keeps the flyweight immutable. If a getter returned that array, any caller could overwrite the icon for every pin of that cuisine. Return a copy or expose only operations.

> **Interview tip:** Quote the arithmetic. "30,000 pins times 4 KB is about 117 MB; with three shared styles it is 12 KB" turns a vague "saves memory" into a decision the interviewer can check.

The factory in this demo is single-threaded. If flyweights are requested from many threads, use a `ConcurrentHashMap` so two threads do not create two copies of the same style. See [Concurrent Collections](#concurrent-collections).

## Diagram

```mermaid
classDiagram
    class PinStyleFactory {
        -Map cache
        +get(cuisine) PinStyle
    }
    class PinStyle {
        -String cuisine
        -bytes iconBitmap
        -String colorHex
        +draw(label, lat, lng) String
    }
    class RestaurantPin {
        -String name
        -double lat
        -double lng
        -PinStyle style
        +render() String
    }
    PinStyleFactory o-- PinStyle : caches one per cuisine
    RestaurantPin --> PinStyle : shares
```

Thousands of pins hold their own coordinates but point at one of a handful of shared, immutable styles that the factory hands out.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| Object counts are very large and memory is a measured problem | Object counts are small; the saving is negligible |
| Most state can be extracted and passed in | Most state is unique per object |
| The shared part can be immutable | The shared part needs per-object mutation |
| Identity of the shared part does not matter | Code relies on `==` or on per-object locks of the shared part |

Trade-offs: memory is traded for complexity and sometimes CPU. Extrinsic state must be computed or passed on every call, which spreads data across two places and makes the code harder to read. The factory's cache can also become a memory leak if keys are unbounded (for example, caching a style per restaurant instead of per cuisine).

## Real-world usage

- **`Integer.valueOf(int)`** returns cached instances for -128 to 127 (the upper bound can be raised with `-XX:AutoBoxCacheMax`); `Short`, `Byte`, `Long` and `Character` have similar caches, and `Boolean.valueOf` returns the two shared constants. Autoboxing uses these methods.
- **String interning**: string literals and `String.intern()` share one instance per distinct value; the G1 collector can additionally deduplicate the backing arrays of equal strings with `-XX:+UseStringDeduplication`.
- **Guava `Interners`**: `Interners.newWeakInterner()` canonicalises equal objects so duplicates can be dropped, a reusable flyweight factory.
- **Enums** with no mutable state are flyweights: a fixed set of shared instances used from everywhere.
- **Text rendering and game engines**: fonts share glyph outlines per character and font; games share one mesh and texture per tree or tile type across thousands of placed instances.

## In an LLD interview

- **Chess or board games**: one `PieceType` per kind and colour (12 in chess) shared across every board in every game; the board stores which type sits on which square.
- **BookMyShow / theatre seat maps**: tens of thousands of seats share a few `SeatCategory` objects (price tier, icon, amenities) while row, number and status are per seat.
- **Text editor or map apps**: glyphs per font and character, or map-pin styles per category, as in this article.

**What to say:** "Each piece has data that's the same for every white rook, like its symbol and value, and data that's unique, like its square. I'll make `PieceType` an immutable flyweight, at most twelve of them, created through a thread-safe factory, and the board just stores references by square. A thousand games then cost twelve piece objects plus a thousand small boards. I'd only bother because we expect many concurrent games; for one game it's just an enum."

**Red flags interviewers notice:**

- A "flyweight" that stores position or other per-use data.
- Mutable shared state, or a getter that leaks a shared mutable array.
- A factory keyed on high-cardinality values (per seat ID), so nothing is actually shared.
- Applying it without any numbers to show memory is a problem.

## Common mistakes

- **Making the flyweight mutable.** One pin changing "its" colour changes every pin of that cuisine.
- **Storing extrinsic state in the flyweight** "for convenience", which silently turns shared objects into per-object ones or causes wrong data to appear.
- **Creating flyweights with `new` instead of through the factory**, which defeats sharing.
- **Unbounded factory caches** keyed by values with high cardinality. The cache then holds more objects than the original design.
- **Comparing cached wrappers with `==`.** It works for small `Integer` values because of the cache and fails for larger ones. Always use `equals`.
- **Using Flyweight before measuring.** Memory optimisation without profiling data often adds complexity where it is not needed. See [KISS (Keep It Simple, Stupid)](#kiss-keep-it-simple-stupid).

## Interview questions

**Q: What are intrinsic and extrinsic state?**
Intrinsic state is shared, context-independent data stored inside the flyweight and must be immutable. Extrinsic state depends on context, differs per use, and is kept by the client or a context object and passed into the flyweight's methods.

**Q: Why must flyweights be immutable?**
Many contexts reference the same flyweight object. If one context could change it, the change would appear in every other context, which is almost always a bug. Immutability also makes sharing across threads safe.

**Q: Why is `Integer.valueOf(127) == Integer.valueOf(127)` true but the same check with 128 usually false?**
`Integer.valueOf` returns shared cached instances for -128 to 127 by default, so both calls return the same object. Outside that range it typically creates new objects, so `==` compares two different references. Use `equals` for value comparison.

**Q: How is Flyweight different from [Singleton](#singleton)?**
Singleton has exactly one instance of a class. Flyweight has one instance per distinct intrinsic value, so there may be many flyweights of the same class, each shared by many contexts.

**Q: How is Flyweight different from an [Object Pool](#object-pool)?**
Flyweights are shared simultaneously by many users and are immutable. Pooled objects are borrowed exclusively by one user at a time, are often mutable, and must be returned and reset.

**Q: Follow-up: the flyweight factory is called from 50 request threads. What can go wrong and how do you fix it?**
With a plain `HashMap`, two threads can both miss and create two instances for the same key, and concurrent writes can corrupt the map. Use `ConcurrentHashMap.computeIfAbsent`, which creates at most one value per key. Because flyweights are immutable, sharing them across threads afterwards needs no further locking.

**Q: Follow-up: one restaurant wants a custom pin colour. Do you mutate its flyweight?**
No; that would recolour every pin of that cuisine. Either make the colour extrinsic for all pins, or create a separate flyweight keyed by the new combination (cuisine plus colour). Check that the number of distinct keys stays small, or sharing stops paying off.

**Q: Can a flyweight cache cause a memory leak?**
Yes, if keys are unbounded, such as one entry per user or per request, because the factory holds strong references forever. Bound the key space by design, or use weak references (for example a weak interner) so unused flyweights can be collected.

**Q: How would you design a text editor's character storage with Flyweight?**
Make a glyph flyweight per character and font combination, holding shape data. Each position in the document stores only a reference to the glyph plus its position and any per-character formatting, which are extrinsic.

## Practice

A chess server hosts 1,000 concurrent games. Each piece needs a symbol, a colour and a material value, and each board needs to know which piece sits on which square, support moves and captures, and compute material for a side. Design the model so that the number of piece objects does not grow with the number of games, the factory is safe to call from many threads, and moves in one game never affect another. Show the piece-object count and two boards after a few moves.

**Hint:** Split "what a white rook is" from "where this white rook stands".

<details>
<summary>Show solution</summary>

`PieceType` is the immutable flyweight (intrinsic: kind, colour, symbol, value), and `PieceTypes.of` is a `ConcurrentHashMap`-backed factory, so only 12 objects exist. Each `Game` keeps the extrinsic state, an 8x8 array of references. Moves change only that game's array, which is why game 0 and game 1 show different fourth ranks while sharing the same rook object.

```java
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

enum Color { WHITE, BLACK }
enum Kind { KING, QUEEN, ROOK, BISHOP, KNIGHT, PAWN }

// Flyweight: intrinsic, immutable data shared by every game on the server.
final class PieceType {
    private final Kind kind;
    private final Color color;
    private final char symbol;
    private final int value;

    PieceType(Kind kind, Color color) {
        this.kind = kind;
        this.color = color;
        char c = letterOf(kind);
        this.symbol = color == Color.WHITE ? Character.toUpperCase(c) : c;
        this.value = pointsOf(kind);
    }
    private static char letterOf(Kind kind) {
        switch (kind) {
            case KING:   return 'k';
            case QUEEN:  return 'q';
            case ROOK:   return 'r';
            case BISHOP: return 'b';
            case KNIGHT: return 'n';
            default:     return 'p';
        }
    }
    private static int pointsOf(Kind kind) {
        switch (kind) {
            case KING:   return 0;
            case QUEEN:  return 9;
            case ROOK:   return 5;
            case BISHOP:
            case KNIGHT: return 3;
            default:     return 1;
        }
    }
    char symbol() { return symbol; }
    int value() { return value; }
    Color color() { return color; }
}

// Thread-safe factory: at most one PieceType per (kind, color).
final class PieceTypes {
    private static final Map<String, PieceType> CACHE = new ConcurrentHashMap<>();
    static PieceType of(Kind k, Color c) { return CACHE.computeIfAbsent(k + "_" + c, key -> new PieceType(k, c)); }
    static int created() { return CACHE.size(); }
}

// Extrinsic state lives in each game's board: which type sits on which square.
final class Game {
    private final PieceType[][] board = new PieceType[8][8];
    private static final Kind[] BACK = {Kind.ROOK, Kind.KNIGHT, Kind.BISHOP, Kind.QUEEN,
                                        Kind.KING, Kind.BISHOP, Kind.KNIGHT, Kind.ROOK};
    Game() {
        for (int f = 0; f < 8; f++) {
            board[0][f] = PieceTypes.of(BACK[f], Color.WHITE);
            board[1][f] = PieceTypes.of(Kind.PAWN, Color.WHITE);
            board[6][f] = PieceTypes.of(Kind.PAWN, Color.BLACK);
            board[7][f] = PieceTypes.of(BACK[f], Color.BLACK);
        }
    }
    void move(int fromRank, int fromFile, int toRank, int toFile) {
        board[toRank][toFile] = board[fromRank][fromFile];
        board[fromRank][fromFile] = null;
    }
    int material(Color c) {
        int sum = 0;
        for (PieceType[] rank : board) for (PieceType p : rank) if (p != null && p.color() == c) sum += p.value();
        return sum;
    }
    int pieceCount() { int n = 0; for (PieceType[] r : board) for (PieceType p : r) if (p != null) n++; return n; }
    String rank(int r) {
        StringBuilder sb = new StringBuilder();
        for (PieceType p : board[r]) sb.append(p == null ? '.' : p.symbol());
        return sb.toString();
    }
    PieceType at(int r, int f) { return board[r][f]; }
}

public class Main {
    public static void main(String[] args) {
        List<Game> games = new ArrayList<>();
        for (int i = 0; i < 1_000; i++) games.add(new Game());

        games.get(0).move(1, 4, 3, 4);          // e2-e4 in game 0 only
        games.get(1).move(6, 3, 4, 3);          // ...d7-d5 in game 1 only
        games.get(1).move(1, 4, 3, 4);
        games.get(1).move(4, 3, 3, 4);          // black pawn captures on e4

        int placements = games.stream().mapToInt(Game::pieceCount).sum();
        System.out.println("Games: " + games.size() + ", pieces on boards: " + placements);
        System.out.println("PieceType objects created: " + PieceTypes.created());
        System.out.println("Game 0 rank 4: " + games.get(0).rank(3));
        System.out.println("Game 1 rank 4: " + games.get(1).rank(3) + ", white material " + games.get(1).material(Color.WHITE));
        System.out.println("Same white rook object in games 0 and 999? " + (games.get(0).at(0, 0) == games.get(999).at(0, 0)));
    }
}
```

```output
Games: 1000, pieces on boards: 31999
PieceType objects created: 12
Game 0 rank 4: ....P...
Game 1 rank 4: ....p..., white material 38
Same white rook object in games 0 and 999? true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Share common state among very many objects to save memory |
| Intrinsic | Shared, immutable, stored in the flyweight |
| Extrinsic | Varies per use, passed in by the caller |
| Factory | One instance per key; use a concurrent map across threads |
| JDK | `Integer.valueOf` cache, string interning, `Boolean.valueOf` |
| Pitfall | `==` on cached wrappers; mutable flyweights |
| Use only | When counts are huge and memory is measured |
| Fixed set | An enum is the simplest flyweight factory |

## Quiz

```quiz
[
  {"q": "In the map-pin example, which data is extrinsic?", "options": ["The icon bitmap", "The cuisine colour", "The pin's coordinates and restaurant name", "The cuisine name stored in the style"], "answer": 2, "why": "Coordinates and names differ for every pin and are passed in rather than shared."},
  {"q": "Why must a flyweight be immutable?", "options": ["Because it is shared, so a change would affect every context using it", "Because the JVM requires it", "To allow garbage collection", "So it can be serialized"], "answer": 0, "why": "Shared mutable state would leak changes across all users of the flyweight."},
  {"q": "Which JDK method demonstrates Flyweight?", "options": ["new Integer(5)", "Integer.parseInt(\"5\")", "Math.abs(5)", "Integer.valueOf(5)"], "answer": 3, "why": "Integer.valueOf returns cached shared instances for small values."},
  {"q": "A flyweight factory is keyed by seat ID in a 50,000-seat stadium. What is wrong?", "options": ["Nothing, it shares perfectly", "Seat IDs are unique, so nothing is shared and the cache only adds overhead", "Seat IDs cannot be map keys", "Flyweights must be keyed by integers"], "answer": 1, "why": "Sharing only pays when many contexts map to few keys; per-seat keys create one flyweight per seat."},
  {"q": "Why can immutable flyweights be shared across threads without locks?", "options": ["Their state never changes after construction, so there is nothing to race on", "The JVM locks them automatically", "They are stored in thread-local memory", "Flyweights are always enums"], "answer": 0, "why": "Safely published immutable objects can be read concurrently with no synchronization."}
]
```
