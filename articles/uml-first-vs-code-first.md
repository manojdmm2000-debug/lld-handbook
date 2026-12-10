---
title: UML First vs Code First
importance: Medium
minutes: 19
summary: When to sketch UML before coding and when to code first in an LLD interview, shown on a hotel booking design and an LRU cache.
---

> **In one line:** "UML first" means agreeing on the design in a diagram before writing code; "code first" means expressing the design straight away in interfaces and classes. Good candidates choose per problem, and usually blend the two.

> **Analogy:** Before building a house you want a floor plan, because moving a wall later is expensive. Before building a cabinet, a carpenter just starts cutting, because the hard part is the joints, not the layout. Where the analogy breaks: in an interview the "plan" can itself be code. A set of interface signatures is a floor plan that cannot drift from the building.

The interviewer says: "Design an LRU cache for a music app that keeps the three most recently played songs in memory." One candidate spends eight minutes on a class diagram with `Cache`, `Node`, `DoublyLinkedList`, `HashMap` and five arrows, and then has fifteen minutes left for the pointer manipulation that is the real difficulty. Another types `interface Cache<K, V> { V get(K key); void put(K key, V value); }` in the first minute, explains the hash map plus linked list idea in two sentences, and spends the rest of the time on correct code and edge cases. For this problem the second approach wins. For a hotel booking system with seven entities, it would lose. Knowing which way to lean is a skill in itself.

## The idea

Both approaches express the same design; they differ in which medium you think in first.

| Aspect | UML first | Code first |
|---|---|---|
| First artefact | A class diagram, maybe a sequence or state sketch | Interfaces, small value classes and method signatures |
| Strength | Shows many entities and relationships at a glance | Precise: types, signatures and edge cases are concrete |
| Feedback | The interviewer can correct structure before code exists | The interviewer can see real behaviour and complexity |
| Risk | Diagram drift, over-drawing, no time left for code | Missing the big picture, tangled ownership, late rework |
| Best for | Many interacting entities: hotel, airline, parking lot, Splitwise | Few classes, hard logic: LRU cache, rate limiter, trie, scheduler |
| Typical round | Design discussion on a whiteboard | Machine coding in an editor |

### The deciding questions

Once requirements are clear (see [requirement clarification](#requirement-clarification)), ask yourself three things:

1. **How many entities are there?** More than four or five that interact favours a quick diagram first.
2. **Where is the difficulty?** If it is in relationships, ownership and multiplicity, diagram. If it is in an algorithm or data structure, code.
3. **What is being graded?** A design discussion values visible structure. A [machine coding round](#lld-vs-machine-coding-round) values working, tested code, and a diagram there is a means, not an output.

> **Interview tip:** Say your choice out loud and why: "This has seven entities and the hard part is ownership, so I'll sketch a quick class diagram, then write signatures." The interviewer then knows what to expect and can redirect you early if they want code sooner.

### The hybrid most strong candidates use: sketch, signatures, code

1. **Sketch** (1 to 5 minutes). Boxes and arrows, or a three-line text list of classes with one-word relationships. Only enough to agree on structure. For an LRU cache this step is one sentence; for a hotel it is a real [class diagram](#class-diagram).
2. **Signatures** (2 to 4 minutes). Write the types and public method signatures. This is "code as a diagram": precise, and it compiles.
3. **Code** (the rest). Fill in the method bodies, starting with the riskiest one, then walk through an example input.

The ratio shifts with the problem. A hotel system might split its time 5, 4 and 30 minutes; an LRU cache might be 0.5, 1 and 35. See [UML for interviews](#uml-for-interviews-time-bound-usage) for detailed time budgets.

### Signatures are a diagram

An interface with method names and types tells the interviewer as much as a box in a class diagram, and it cannot drift from the code because it *is* the code. Small immutable classes make this even stronger: `final class Booking` with four `private final` fields (`id`, `guest`, `room`, `stay`) and one constructor states the fields, their types, that the object is immutable, and (in effect) its associations, in a few lines that an IDE generates for you. (Newer Java versions shorten this to a one-line record.)

> **Key insight:** The questions a diagram settles cheaply are the ones that are expensive to change in code: who owns whom, what is one-to-many, and which side holds the reference. The questions code settles cheaply are the ones a diagram cannot answer at all: complexity, edge cases and exact behaviour. Draw the first kind, code the second.

### What the sketch should decide, and what it should not

A useful interview sketch answers ownership (does `Hotel` own `Room`s, or are they shared?), multiplicity (can one `Booking` cover several rooms?), and direction (does `Room` know its bookings, or does the `Hotel` keep them?). It should not list getters, private helper methods or every field. If you find yourself drawing method parameters for a fourth class, you have moved from sketching into writing code with a marker pen; switch to the editor.

### Keeping the two in step

Whichever you start with, the final answer must be consistent. If the diagram shows `Room` holding a list of `Booking`s but the code stores bookings in `Hotel`, the interviewer will ask which is right. When the code changes a decision, update or annotate the sketch, and say so: "I moved bookings into `Hotel` so availability is checked in one place."

## How it works in code

### UML first, then signatures: hotel booking

For the hotel, a three-minute sketch settled the key choices: `Hotel` owns its `Room`s; `RoomType` is an enum, not a class; a `Booking` links exactly one `Guest` to one `Room` for a `DateRange`; and `Hotel` keeps the bookings, so the availability check lives in one place. With that agreed, the code writes itself, and every type below maps to a box in the diagram further down.

```java
import java.time.LocalDate;
import java.util.*;

enum RoomType { SINGLE, DOUBLE }
final class Guest {
    private final String name;
    Guest(String name) { this.name = name; }
    String name() { return name; }
}
final class Room {
    private final String number; private final RoomType type;
    Room(String number, RoomType type) { this.number = number; this.type = type; }
    String number() { return number; }
    RoomType type() { return type; }
}
final class DateRange {
    private final LocalDate checkIn, checkOut;
    DateRange(LocalDate checkIn, LocalDate checkOut) {
        if (!checkOut.isAfter(checkIn)) throw new IllegalArgumentException("empty stay");
        this.checkIn = checkIn; this.checkOut = checkOut;
    }
    LocalDate checkIn() { return checkIn; }
    LocalDate checkOut() { return checkOut; }
    boolean overlaps(DateRange o) { return checkIn.isBefore(o.checkOut) && o.checkIn.isBefore(checkOut); }
}
final class Booking {
    private final String id; private final Guest guest; private final Room room; private final DateRange stay;
    Booking(String id, Guest guest, Room room, DateRange stay) { this.id = id; this.guest = guest; this.room = room; this.stay = stay; }
    String id() { return id; }
    Guest guest() { return guest; }
    Room room() { return room; }
    DateRange stay() { return stay; }
}

class Hotel {
    private final List<Room> rooms;
    private final List<Booking> bookings = new ArrayList<>();
    private int nextId = 1;
    Hotel(List<Room> rooms) { this.rooms = Collections.unmodifiableList(new ArrayList<>(rooms)); }

    Optional<Booking> book(Guest guest, RoomType type, DateRange stay) {
        for (Room room : rooms) {
            if (room.type() == type && isFree(room, stay)) {
                Booking b = new Booking("B" + nextId++, guest, room, stay);
                bookings.add(b);
                return Optional.of(b);
            }
        }
        return Optional.empty();
    }
    private boolean isFree(Room room, DateRange stay) {
        return bookings.stream().noneMatch(b -> b.room().equals(room) && b.stay().overlaps(stay));
    }
}

public class Main {
    static DateRange june(int from, int to) {
        return new DateRange(LocalDate.of(2026, 6, from), LocalDate.of(2026, 6, to));
    }
    public static void main(String[] args) {
        Hotel hotel = new Hotel(Arrays.asList(new Room("101", RoomType.SINGLE),
                                              new Room("201", RoomType.DOUBLE)));
        show(hotel.book(new Guest("Mei"), RoomType.DOUBLE, june(10, 13)));
        show(hotel.book(new Guest("Omar"), RoomType.DOUBLE, june(12, 14)));
        show(hotel.book(new Guest("Omar"), RoomType.DOUBLE, june(13, 15)));
        show(hotel.book(new Guest("Lea"), RoomType.SINGLE, june(12, 14)));
    }
    static void show(Optional<Booking> result) {
        System.out.println(result.map(b -> b.id() + ": " + b.guest().name() + " in room "
            + b.room().number() + ", " + b.stay().checkIn() + " to " + b.stay().checkOut())
            .orElse("refused: no free room of that type"));
    }
}
```

```output
B1: Mei in room 201, 2026-06-10 to 2026-06-13
refused: no free room of that type
B2: Omar in room 201, 2026-06-13 to 2026-06-15
B3: Lea in room 101, 2026-06-12 to 2026-06-14
```

Omar's first request overlaps Mei's stay, so it is refused; his second starts on the day Mei checks out, which is allowed because ranges are half-open (check-out day is free). Consider what happens without the sketch: a code-first candidate often puts `List<Booking>` inside both `Room` and `Guest`, then has to keep three lists in sync, and discovers it only when cancellation is asked. The diagram exposes that choice in seconds.

### Code first: the LRU cache

Here the structure is two classes and the difficulty is all in the pointers. The idea fits in two sentences: a `HashMap` gives O(1) lookup from key to node, and a doubly linked list keeps nodes in recency order so the least recently used one is evicted from the tail in O(1). Sentinel head and tail nodes remove null checks at the ends. The program also builds the JDK shortcut, `LinkedHashMap` in access order, to show it evicts the same key.

```java
import java.util.*;

class LRUCache<K, V> {
    private static final class Node<K, V> {
        K key; V value; Node<K, V> prev, next;
        Node(K k, V v) { key = k; value = v; }
    }
    private final int capacity;
    private final Map<K, Node<K, V>> index = new HashMap<>();
    private final Node<K, V> head = new Node<>(null, null);   // most recent side
    private final Node<K, V> tail = new Node<>(null, null);   // least recent side

    LRUCache(int capacity) {
        if (capacity <= 0) throw new IllegalArgumentException("capacity must be positive");
        this.capacity = capacity;
        head.next = tail; tail.prev = head;
    }
    V get(K key) {
        Node<K, V> n = index.get(key);
        if (n == null) return null;
        unlink(n); pushFront(n);
        return n.value;
    }
    void put(K key, V value) {
        Node<K, V> n = index.get(key);
        if (n != null) { n.value = value; unlink(n); pushFront(n); return; }
        if (index.size() == capacity) {
            Node<K, V> lru = tail.prev;
            unlink(lru); index.remove(lru.key);
            System.out.println("  evict " + lru.key);
        }
        n = new Node<>(key, value);
        index.put(key, n); pushFront(n);
    }
    private void unlink(Node<K, V> n) { n.prev.next = n.next; n.next.prev = n.prev; }
    private void pushFront(Node<K, V> n) { n.next = head.next; n.prev = head; head.next.prev = n; head.next = n; }
    List<K> order() {
        List<K> keys = new ArrayList<>();
        for (Node<K, V> n = head.next; n != tail; n = n.next) keys.add(n.key);
        return keys;
    }
}

public class Main {
    public static void main(String[] args) {
        LRUCache<String, String> songs = new LRUCache<>(3);
        songs.put("s1", "Blue"); songs.put("s2", "Clocks"); songs.put("s3", "Yellow");
        System.out.println("order " + songs.order());
        System.out.println("get s1 = " + songs.get("s1") + ", order " + songs.order());
        songs.put("s4", "Fix You");
        System.out.println("order " + songs.order());
        songs.put("s3", "Yellow (live)");
        System.out.println("get s2 = " + songs.get("s2") + ", order " + songs.order());

        // JDK shortcut: access-ordered LinkedHashMap, eldest = least recently used.
        Map<String, String> jdk = new LinkedHashMap<String, String>(16, 0.75f, true) {
            protected boolean removeEldestEntry(Map.Entry<String, String> eldest) { return size() > 3; }
        };
        jdk.put("s1", "Blue"); jdk.put("s2", "Clocks"); jdk.put("s3", "Yellow");
        jdk.get("s1"); jdk.put("s4", "Fix You");
        System.out.println("LinkedHashMap keys, oldest first: " + jdk.keySet());
    }
}
```

```output
order [s3, s2, s1]
get s1 = Blue, order [s1, s3, s2]
  evict s2
order [s4, s1, s3]
get s2 = null, order [s3, s4, s1]
LinkedHashMap keys, oldest first: [s3, s1, s4]
```

Reading `s1` moves it to the front, so when `s4` arrives, `s2` is evicted rather than `s1`. Updating `s3` moves it to the front without evicting anything. The `LinkedHashMap` version evicts the same key (`s2`); note it lists keys oldest first, the reverse of `order()`. The `order()` helper exists only to make the demo observable.

> **Watch out:** Interviewers usually want the hand-built version to see the pointer logic, so mention `LinkedHashMap` as the production answer, not as a way to skip the exercise. Ask first: "Would you like me to use `LinkedHashMap`, or build the list myself?"

## Diagram

The sketch that settled the hotel design, matching the first program:

```mermaid
classDiagram
    class Hotel {
        -List rooms
        -List bookings
        +book(guest, type, stay) Optional
        -isFree(room, stay) boolean
    }
    class Room {
        -String number
        -RoomType type
    }
    class RoomType {
        <<enumeration>>
        SINGLE
        DOUBLE
    }
    class Booking {
        -String id
    }
    class Guest {
        -String name
    }
    class DateRange {
        -LocalDate checkIn
        -LocalDate checkOut
        +overlaps(other) boolean
    }
    Hotel "1" *-- "*" Room : owns
    Hotel "1" --> "*" Booking : keeps
    Booking --> "1" Room
    Booking --> "1" Guest
    Booking --> "1" DateRange : stay
    Room --> RoomType
```

The diagram records the decisions that would be costly to change later: the hotel owns rooms, the hotel (not rooms or guests) keeps bookings, and each booking points to exactly one room, guest and date range.

For the LRU cache, the whole structure is this, which is why drawing it first buys little:

```mermaid
classDiagram
    class LRUCache {
        -int capacity
        -Map index
        -Node head
        -Node tail
        +get(key) V
        +put(key, value)
        -unlink(n)
        -pushFront(n)
    }
    class Node {
        +key
        +value
        +Node prev
        +Node next
    }
    LRUCache "1" *-- "*" Node : owns
    Node --> Node : prev and next
```

## When to use it and when not to

| Lean UML first when | Lean code first when |
|---|---|
| Five or more interacting entities | One to three classes with tricky logic |
| Ownership, lifecycle or multiplicity questions dominate | Correctness, complexity and edge cases dominate |
| Whiteboard or design discussion round | Online editor or machine-coding round |
| The interviewer asks for a diagram | The interviewer says "let's see some code" |
| You need agreement before investing in code | The structure is obvious from the problem statement |

The trade-off in minutes: a three-minute sketch on a seven-entity problem typically saves ten or more minutes of rework when an ownership mistake would otherwise surface during coding. The same three minutes on an LRU cache is pure cost, about a tenth of your coding time spent restating what the class header already says.

## Real-world usage

- **Diagrams as code**: teams keep Mermaid diagrams in Markdown files, which GitHub and GitLab render natively, and PlantUML diagrams in the repository, so diagrams are reviewed in pull requests alongside code.
- **IDE-generated diagrams**: IntelliJ IDEA Ultimate can generate a class diagram from existing code, which is the "code first, diagram later" direction used to document or review a module.
- **Contract-first APIs**: OpenAPI specifications and Protocol Buffers `.proto` files are written before implementations and generate code. This is the "signatures first" idea applied across services.
- **Architecture decision records and design docs**: many teams write a short design doc with one or two diagrams before a large feature (the "UML first" instinct), but rarely draw diagrams for a single algorithmic class.
- **Round-trip UML tools**: tools such as Enterprise Architect and Visual Paradigm can generate Java from class models and reverse-engineer models from Java, though full model-driven development is uncommon in everyday product teams.

## In an LLD interview

- **Hotel booking or BookMyShow**: many entities with real ownership questions (show vs screen vs seat, room vs booking). Sketch first; the multiplicity of `Booking` to `Seat` is the decision the interviewer will probe.
- **LRU cache or rate limiter**: one or two classes. Code first; state the data structures in words, write signatures, then implement and trace an example.
- **Parking lot or elevator**: medium size. A 2-minute sketch of `ParkingLot`, `Floor`, `Spot`, `Ticket`, then signatures, then code the allocation and fee logic.

**What to say:** "This has about seven entities and the tricky part is ownership, so I'll spend three minutes on a class diagram to agree the structure, then write the signatures in code, and spend most of the time on booking and availability. If you'd rather see code sooner, I can skip to signatures." For a cache: "The structure is simple, a map plus a doubly linked list, so I'll go straight to code."

**Red flags interviewers notice:**

- A detailed diagram for a single-class problem, with no time left for the logic.
- Coding a multi-entity system with no sketch, then rewriting ownership halfway through.
- A diagram and code that disagree, with no acknowledgement.
- "I always do UML first" as a fixed habit rather than a choice.

## Common mistakes

- **Over-drawing small problems.** A detailed class diagram for an LRU cache leaves too little time for pointer logic. Fix: one sentence of structure, then code.
- **No sketch for big problems.** Coding a hotel system straight away and discovering ownership mistakes late. Fix: three minutes of boxes and arrows first.
- **Fixed personal style.** Fix: decide per problem using the three questions, and say the choice out loud.
- **Diagram and code drift.** Fix: when code changes a decision, update the sketch or say what changed.
- **Implementations before signatures.** The design hides inside method bodies. Fix: write all types and public signatures first, then fill in bodies.
- **Diagramming getters and helpers.** Fix: show ownership, multiplicity and direction only; leave detail to code.
- **Skipping the words.** Fix: say the approach in two sentences before either diagram or code.

## Interview questions

**Q: Should you draw UML or write code first in an LLD interview?**
It depends on where the difficulty lies. With many interacting entities, a quick class diagram first helps agree on structure. With few classes and hard logic, such as an LRU cache, write interfaces and code first. Most strong candidates use the hybrid: a brief sketch, then signatures, then implementation.

**Q: How can code itself act as a design artefact?**
Interfaces, immutable value classes and method signatures describe structure and contracts as clearly as a class diagram, and they cannot drift from the implementation. Writing them first gives the interviewer a precise view of the design while you make progress on real code.

**Q: What should a 3-minute interview sketch decide?**
Ownership, multiplicity and direction of references: who owns whom, what is one-to-many, and which side holds the list. Those are the decisions that are expensive to change once code depends on them. Fields, getters and helper methods are better left to code.

**Q: How would you design an LRU cache with O(1) operations?**
Combine a hash map from key to node with a doubly linked list ordered by recency. `get` finds the node, moves it to the front and returns its value; `put` updates or inserts at the front and, when full, removes the tail node and its map entry. Sentinel head and tail nodes simplify the pointer logic.

**Q: Does Java provide an LRU cache?**
Not as a named class, but `LinkedHashMap` supports access ordering through its three-argument constructor, and overriding `removeEldestEntry` to return true when the size exceeds capacity turns it into an LRU cache. It is not thread-safe; for concurrent production caching, libraries such as Caffeine are common.

**Q: What is the risk of code first on a large domain problem?**
Structural mistakes, such as wrong ownership or missing entities, surface late, when code already depends on them. Fixing them then costs far more time than a three-minute sketch would have. The interviewer also has a harder time following the design through code alone.

**Q: Follow-up: halfway through coding, you realise your diagram was wrong. What do you do?**
Say so, briefly fix the diagram (or annotate it), and explain the reason: "I'm moving bookings from `Room` into `Hotel` so the availability check is in one place." Interviewers value a candidate who notices and corrects a design mid-way; hiding the mismatch looks worse than the mistake.

**Q: Follow-up: how would you make the LRU cache thread-safe?**
The simplest correct option is to make `get` and `put` `synchronized`, since both change the list. For more throughput, shard the cache into several independently locked segments by key hash. A read-write lock does not help, because even `get` writes when it moves a node to the front.

**Q: In a machine coding round, is a diagram ever worth it?**
Yes, briefly, when the problem has several entities, but as a private planning aid or a 2-minute shared sketch, not a deliverable. The graded output is working, readable code, so the diagram should be thrown away the moment the signatures exist.

## Practice

You are asked to build an API rate limiter for a payments service: each client may make at most 3 requests, refilling at 1 request per second, and the limiter must be easy to unit-test. First decide whether to go UML first or code first and justify it in one sentence. Then write the signatures and the implementation, and show a deterministic run where a client is throttled and later allowed again.

**Hint:** The structure is a small bucket class, a map of buckets and a clock; the difficulty is the refill arithmetic, and a fake clock makes the test deterministic.

<details>
<summary>Show solution</summary>

Code first: there are only three small types (a per-client token bucket, the limiter that maps clients to buckets, and a clock), and the risk is in the refill arithmetic, so a diagram adds nothing that the signatures below do not already show. The clock is injected as a `LongSupplier` of milliseconds so tests advance time by hand instead of sleeping; refill uses whole tokens and moves the last-refill time forward only by the time it consumed, so fractional progress is not lost. See [rate limiter](#rate-limiter-token-bucket-leaky-bucket) for the algorithm in depth.

```java
import java.util.*;
import java.util.function.LongSupplier;

class TokenBucket {
    private final int capacity; private final long refillMillis;
    private int tokens; private long lastRefill;
    TokenBucket(int capacity, long refillMillis, long now) {
        this.capacity = capacity; this.refillMillis = refillMillis;
        this.tokens = capacity; this.lastRefill = now;
    }
    boolean tryConsume(long now) {
        long earned = (now - lastRefill) / refillMillis;
        if (earned > 0) {
            tokens = (int) Math.min(capacity, tokens + earned);
            lastRefill += earned * refillMillis;
        }
        if (tokens == 0) return false;
        tokens--;
        return true;
    }
}

class RateLimiter {
    private final Map<String, TokenBucket> buckets = new HashMap<>();
    private final int capacity; private final long refillMillis; private final LongSupplier clock;
    RateLimiter(int capacity, long refillMillis, LongSupplier clock) {
        this.capacity = capacity; this.refillMillis = refillMillis; this.clock = clock;
    }
    synchronized boolean allow(String clientId) {
        long now = clock.getAsLong();
        return buckets.computeIfAbsent(clientId, id -> new TokenBucket(capacity, refillMillis, now))
                      .tryConsume(now);
    }
}

public class Main {
    static long now = 0;                                   // fake clock for the demo
    public static void main(String[] args) {
        RateLimiter limiter = new RateLimiter(3, 1000, () -> now);
        StringBuilder log = new StringBuilder();
        for (int i = 0; i < 4; i++) log.append(limiter.allow("shop-1") ? "Y" : "N");
        System.out.println("t=0ms    shop-1: " + log);
        System.out.println("t=0ms    shop-2: " + (limiter.allow("shop-2") ? "Y" : "N"));
        now = 1500;
        System.out.println("t=1500ms shop-1: " + (limiter.allow("shop-1") ? "Y" : "N")
                           + (limiter.allow("shop-1") ? "Y" : "N"));
        now = 2000;
        System.out.println("t=2000ms shop-1: " + (limiter.allow("shop-1") ? "Y" : "N"));
    }
}
```

```output
t=0ms    shop-1: YYYN
t=0ms    shop-2: Y
t=1500ms shop-1: YN
t=2000ms shop-1: Y
```

At 1500 ms one token has been earned and the leftover 500 ms is kept, so at 2000 ms a second token is ready. Clients have separate buckets, so `shop-2` is unaffected by `shop-1`.

</details>

## Quick revision

| Point | Remember |
|---|---|
| UML first | Many entities; ownership and multiplicity are the difficulty |
| Code first | Few classes; logic and edge cases are the difficulty |
| Hybrid | Sketch, then signatures, then code |
| Sketch decides | Ownership, multiplicity, reference direction; not getters |
| Signatures | Precise, compile, cannot drift, act as a diagram |
| LRU core | HashMap plus doubly linked list with sentinels |
| Library shortcut | `LinkedHashMap` with access order and `removeEldestEntry` |
| Consistency | When code changes a decision, update the sketch and say so |

## Quiz

```quiz
[
  {"q": "Which problem most favours a code-first approach?", "options": ["Airline reservation system", "LRU cache", "Hotel booking system", "Splitwise"], "answer": 1, "why": "An LRU cache has few classes and its difficulty lies in pointer logic, not structure."},
  {"q": "In the LRU cache, why is a doubly linked list used instead of a singly linked one?", "options": ["It uses less memory", "Java has no singly linked list", "It keeps keys sorted", "Removing a node from the middle needs its previous node in O(1)"], "answer": 3, "why": "With prev pointers, any node found through the map can be unlinked in constant time."},
  {"q": "What is the hybrid approach most strong candidates use?", "options": ["Brief sketch, then interface signatures, then implementation", "Full UML for all diagram types, then code", "Code everything, then draw UML at the end", "Only pseudocode"], "answer": 0, "why": "It agrees structure quickly while spending most of the time on real code."},
  {"q": "Which decision is most worth settling in a quick diagram before coding a hotel system?", "options": ["The names of getter methods", "Whether bookings are kept by Hotel, Room or Guest", "The loop style in the availability check", "Which exceptions are checked"], "answer": 1, "why": "Ownership and reference direction are expensive to change once code depends on them."},
  {"q": "An interviewer asks for a thread-safe LRU cache. Why does a read-write lock not help much?", "options": ["Java has no read-write lock", "Reads are never concurrent", "Even get modifies the list by moving the node to the front", "LRU caches cannot be shared"], "answer": 2, "why": "Every get is a write to the recency list, so it needs the exclusive lock anyway."}
]
```
