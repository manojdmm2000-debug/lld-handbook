---
title: Object Diagram
importance: Low
minutes: 17
summary: What object diagrams show, how instances, slots and links differ from classes and associations, and how a runtime snapshot exposes sharing bugs.
---

> **In one line:** An object diagram is a snapshot of specific objects in memory at one moment: which instances exist, what values their fields hold, and which other instances they point to.

> **Analogy:** A class diagram is the floor plan of an apartment block; an object diagram is a photo of flat 4B on a Tuesday evening, showing who is actually home and which sofa is in which room. The photo is concrete and convincing, but it is one moment, so it cannot prove the plan works for every family that might move in.

You are designing group chat for a messaging app. Your class diagram says `Group` has many `User` members and many `Message` objects, and a `Message` has a sender. The interviewer asks: "If Asha is in two groups and changes her display name, does it update in both?" and "Is a message ID unique across the app or only inside a group?" The class diagram cannot answer either question, because it describes types, not instances. Drawing three users, two groups and their messages as concrete boxes answers both in seconds. That drawing is an object diagram.

## The idea

A [class diagram](#class-diagram) is the rulebook; an object diagram is one legal position on the board. It uses the same shapes with a few changes:

| Class diagram | Object diagram |
|---|---|
| Class box named `User` | Instance box named `asha : User`, underlined in strict UML |
| Attribute `handle : String` | Slot with a value `handle = "asha"` |
| Association with multiplicity `*` | Link between two specific instances, no multiplicity |
| Describes all possible states | Shows exactly one state |
| Operations listed | Operations omitted; behaviour belongs to the class |

### Notation details

The instance name format is `objectName : ClassName`. Either part may be left out: `: Message` is an anonymous message, and `asha` alone is allowed when the type is obvious. Slots are written `field = value`. A link may carry the association's name or role, such as `sender`, but never a multiplicity, because a link always joins exactly two objects. In UML 2 an object box is formally an *instance specification*, which is why tools sometimes use that term.

### Validity: every snapshot must obey the class diagram

Each link must be an instance of some association, and the number of links must respect its multiplicity at that moment. If the class diagram says a `Message` has exactly one sender, a snapshot with a message linked to two users is invalid. If it says a `Group` has `1..*` members, a group with zero members is invalid, which raises a real question: what happens when the last member leaves?

> **Key insight:** The most valuable thing an object diagram shows is identity. Two arrows into one box means one shared object; two boxes with equal values means two copies. Most aliasing bugs, and the whole debate of [value objects versus entities](#value-objects-vs-entities), come down to this difference.

### What object diagrams are good at

- **Sharing versus copying.** Shared mutable objects propagate changes to every holder; copies drift apart. Drawing the boxes shows which you built.
- **Checking multiplicity with real data.** Draw the edge cases: an empty cart, a user in zero groups, a tree with one node.
- **Explaining linked structures.** Trees in the [Composite](#composite) pattern, doubly linked lists, graphs and cycles are far easier to follow as concrete instances than as a self-association with `0..1` at each end.
- **Test fixtures.** An object diagram is a picture of the "given" part of a test: exactly the objects you construct before the action.

### Neighbouring diagrams

An object diagram is static, like a class diagram, but at instance level. A [sequence diagram](#sequence-diagram) also shows instances (its lifelines are objects), but over time. A useful combination is "before" and "after" object diagrams around one operation, which shows what a method mutates without drawing every call.

> **Interview tip:** Do not offer an object diagram as a deliverable. Reach for it when the interviewer asks a "which object" question, or when you need to walk through an LRU cache or a tree after a few operations.

## How it works in code

The first version lets a group create its own `User` when someone joins. It looks harmless until Asha renames herself.

```java
import java.util.*;

class User {
    final String handle;
    String displayName;
    User(String handle) { this.handle = handle; this.displayName = handle; }
}

class Group {
    final String name;
    final List<User> members = new ArrayList<>();
    Group(String name) { this.name = name; }
    void join(String handle) { members.add(new User(handle)); }   // a fresh copy every time
    User member(String handle) {
        return members.stream().filter(u -> u.handle.equals(handle)).findFirst().get();
    }
}

public class Main {
    public static void main(String[] args) {
        Group trip = new Group("goa-trip"), work = new Group("standup");
        trip.join("asha"); trip.join("dev");
        work.join("asha"); work.join("lin");

        trip.member("asha").displayName = "Asha K";   // Asha renames herself

        for (Group g : Arrays.asList(trip, work))
            System.out.println(g.name + " shows: " + g.member("asha").displayName);
        System.out.println("same object? " + (trip.member("asha") == work.member("asha")));
    }
}
```

```output
goa-trip shows: Asha K
standup shows: asha
same object? false
```

An object diagram of this state has two `asha : User` boxes, one per group, and the bug is visible before anyone runs the code. `User` is an entity: it has an identity (the handle) and mutable state, so there should be exactly one instance per identity.

The fixed version adds a `UserDirectory` that returns the same `User` for a handle, and a shared `MessageIds` sequence so that message IDs are unique across groups instead of restarting at 1 in each group.

```java
import java.util.*;

class User {
    final String handle;
    private String displayName;
    User(String handle) { this.handle = handle; this.displayName = handle; }
    void rename(String name) { displayName = name; }
    String displayName() { return displayName; }
}

class UserDirectory {
    private final Map<String, User> byHandle = new HashMap<>();
    User get(String handle) { return byHandle.computeIfAbsent(handle, User::new); }
}

class MessageIds {
    private long last = 0;
    long next() { return ++last; }
}

final class Message {
    private final long id;
    private final User sender;
    private final String text;
    Message(long id, User sender, String text) { this.id = id; this.sender = sender; this.text = text; }
    long id() { return id; }
    User sender() { return sender; }
    String text() { return text; }
}

class Group {
    final String name;
    final List<User> members = new ArrayList<>();
    final List<Message> messages = new ArrayList<>();
    private final MessageIds ids;
    Group(String name, MessageIds ids) { this.name = name; this.ids = ids; }
    void join(User u) { members.add(u); }
    void post(User u, String text) {
        if (!members.contains(u)) throw new IllegalStateException(u.handle + " is not a member");
        messages.add(new Message(ids.next(), u, text));
    }
}

public class Main {
    public static void main(String[] args) {
        UserDirectory users = new UserDirectory();
        MessageIds ids = new MessageIds();
        Group trip = new Group("goa-trip", ids), work = new Group("standup", ids);
        trip.join(users.get("asha")); trip.join(users.get("dev"));
        work.join(users.get("asha")); work.join(users.get("lin"));
        trip.post(users.get("asha"), "Tickets booked");
        trip.post(users.get("dev"), "Nice!");
        work.post(users.get("lin"), "Deploy at 5");
        users.get("asha").rename("Asha K");

        // print the snapshot as a textual object diagram
        for (Group g : Arrays.asList(trip, work)) {
            System.out.println(g.name + " : Group");
            for (User u : g.members)
                System.out.println("  member -> " + u.handle + " : User {displayName=\"" + u.displayName() + "\"}");
            for (Message m : g.messages)
                System.out.println("  m" + m.id() + " : Message {text=\"" + m.text() + "\"} sender -> " + m.sender().handle);
        }
        System.out.println("same object? " + (trip.members.get(0) == work.members.get(0)));
    }
}
```

```output
goa-trip : Group
  member -> asha : User {displayName="Asha K"}
  member -> dev : User {displayName="dev"}
  m1 : Message {text="Tickets booked"} sender -> asha
  m2 : Message {text="Nice!"} sender -> dev
standup : Group
  member -> asha : User {displayName="Asha K"}
  member -> lin : User {displayName="lin"}
  m3 : Message {text="Deploy at 5"} sender -> lin
same object? true
```

The printout is a textual object diagram: each instance, its slot values and its links. The rename now shows in both groups because both hold a reference to one object, and IDs run 1, 2, 3 across groups, which replies and search need.

> **Watch out:** `==` checks identity (same object) and `equals` checks equality (same value). An object diagram is about identity. If you override `equals` on `User` to compare handles, the buggy version would report the two Ashas as "equal" while they still drift apart. Equality hides the aliasing problem; it does not fix it.

## Diagram

The class view of the fixed design:

```mermaid
classDiagram
    class Group {
        ~String name
        ~join(u)
        ~post(u, text)
    }
    class User {
        ~String handle
        ~rename(name)
        ~displayName()
    }
    class Message {
        -long id
        -String text
    }
    class UserDirectory {
        ~get(handle)
    }
    class MessageIds {
        ~next()
    }
    Group "*" o-- "*" User : members
    Group "1" *-- "*" Message : messages
    Message "*" --> "1" User : sender
    Group --> MessageIds : ids
    UserDirectory "1" --> "*" User : byHandle
```

Mermaid has no object diagram type, so the snapshot the program printed is drawn as a flowchart whose boxes use `name : Class` labels with slot values.

```mermaid
flowchart LR
    trip["trip : Group - name = goa-trip"]
    work["work : Group - name = standup"]
    asha["asha : User - displayName = Asha K"]
    dev["dev : User"]
    lin["lin : User"]
    m1["m1 : Message - text = Tickets booked"]
    m2["m2 : Message - text = Nice!"]
    m3["m3 : Message - text = Deploy at 5"]
    trip --> asha
    trip --> dev
    work --> asha
    work --> lin
    trip --> m1
    trip --> m2
    work --> m3
    m1 -. sender .-> asha
    m2 -. sender .-> dev
    m3 -. sender .-> lin
```

The class diagram fixes the rules; the snapshot shows one `asha` box with two incoming membership links and three messages with distinct IDs, matching the program output line for line.

## When to use it and when not to

| Use an object diagram when | Skip it when |
|---|---|
| Explaining shared versus copied objects | The class diagram already makes instance structure obvious |
| Walking through a linked or recursive structure after a few operations | You would need more than about ten objects to make the point |
| Checking multiplicities against edge-case data | Behaviour over time matters more; use a sequence diagram |
| Designing test fixtures or explaining a bug report | Time is short and nobody asked a "which object" question |

Trade-off: object diagrams are concrete and therefore persuasive, but they show one state. A design that looks fine in one snapshot can break in another, so use them to illustrate and to find counterexamples, not to prove correctness.

## Real-world usage

- **Debuggers** show object diagrams live. IntelliJ IDEA's Variables view labels each object with an ID such as `User@1234`; two fields showing the same ID are the same instance.
- **Heap dump analysers** such as Eclipse Memory Analyzer (MAT) and VisualVM let you browse instances and their outgoing and incoming references, which is how memory leaks caused by unexpected sharing are found.
- **Identity Map** (a pattern from Fowler's *Patterns of Enterprise Application Architecture*): a persistence layer, whether a hand-written JDBC repository with a `Map<Long, Customer>` cache or an ORM such as Hibernate inside one session, keeps at most one object per database row, the same "one box per identity" rule that `UserDirectory` enforces.
- **Jackson** serialises shared references as repeated copies by default; `@JsonIdentityInfo` writes the object once and refers to it by ID afterwards, preserving the snapshot's shape.
- **PlantUML** supports object diagrams directly with `object asha` blocks, field values and links; Mermaid does not, so teams fall back to flowcharts.

## In an LLD interview

- **LRU cache:** after you explain the `HashMap` plus doubly linked list design, the interviewer often asks what the list looks like after a sequence of `put` and `get` calls. Drawing the node instances with `prev` and `next` links is an object diagram, and it is where off-by-one eviction bugs are caught.
- **Splitwise:** a snapshot of `User` and `Balance` objects after three expenses shows whether balances are stored per pair or derived, and whether two groups share the same `User` instance.
- **Chess or parking lot:** a snapshot of the `Board` with a few `Piece` objects on `Cell`s, or a `ParkingFloor` with `Vehicle`s in `Spot`s, checks that a piece or vehicle is linked to exactly one location.

**What to say:** "Let me draw a quick snapshot to answer that. Here are the two groups and the users; both groups point to the same Asha object, because users are entities and the directory hands out one instance per handle. So a rename shows everywhere. Message IDs come from one shared sequence, so they are unique across groups, which replies and search need."

**Red flags interviewers notice:**

- Boxes labelled with class names only and no values, so it is really a class diagram.
- Multiplicities on links, which shows the candidate confuses links and associations.
- Two boxes for one entity without noticing that this means two copies.
- A sprawling snapshot with twenty objects when four would make the point.

## Common mistakes

- **Drawing classes and calling it an object diagram.** Every box must be a specific instance with slot values.
- **Multiplicities on links.** A link joins exactly two objects; put multiplicity on the association in the class diagram.
- **Listing methods in instance boxes.** Objects share their class's operations; show only values.
- **Duplicating an entity box** for convenience, which hides sharing, the very thing object diagrams reveal. Draw one box and several arrows.
- **Links the class diagram does not permit**, such as a message with two senders. Check each link against an association.
- **Only the happy snapshot.** Also draw the edge case: an empty group, a full cache, a tree with one node.
- **Overriding `equals` and assuming that fixes copies.** Equal copies still diverge when mutated; share the instance or make it immutable.

## Interview questions

**Q: How is an object diagram different from a class diagram?**
A class diagram shows types, their attributes and the associations that may exist between them. An object diagram shows particular instances, the actual values of their fields, and the specific links between them at one moment. The object diagram must be a valid instance of the class diagram.

**Q: What is a link?**
A link is an instance of an association: a concrete reference from one object to another, such as `trip` holding a reference to `asha`. In Java a link is a field or collection element pointing to that object.

**Q: When would you draw an object diagram in an interview?**
Rarely as a standalone deliverable. It answers a specific question, such as whether two orders share one address object, or walks through a data structure like an LRU cache after a few operations.

**Q: How do object diagrams relate to value objects and entities?**
For an entity, every reference to the same identity should point to one object, as with the single `asha` box. For an immutable value object such as `Money(100, INR)`, sharing or copying makes no observable difference, because equality is by value and nothing can mutate it. The diagram makes that distinction visible.

**Q: Can an object diagram reveal a bug?**
Yes. A snapshot of the first chat version shows two `asha` boxes, so a rename cannot propagate. A snapshot with two messages both labelled `m1` would reveal per-group IDs, which break replies that refer to a message globally.

**Q: How do you show a cycle, such as a doubly linked list?**
Draw each node once and draw both `prev` and `next` links as separate labelled arrows. Cycles are fine in object diagrams; what matters is that each node appears exactly once.

**Q: Is an object diagram the same as a sequence diagram's lifelines?**
Both show instances, but a sequence diagram shows messages exchanged over time and omits slot values and links. An object diagram freezes one moment and shows structure and values. Two object diagrams before and after an operation can complement a sequence diagram.

**Q: Follow-up: if `User` were an immutable value class (all fields final) and the group stored its own copy, would the rename bug go away?**
The divergence goes away only because renaming becomes impossible in place; you would create a new `User` and have to replace every copy, which is the same problem in a different form. The real fix is to decide whether `User` is an entity, then hold one instance per identity or hold only the handle and look up the current user when needed.

**Q: Follow-up: the `MessageIds` sequence is shared by groups on different threads. Is the snapshot still valid?**
No. `++last` is not atomic, so two threads can read the same value and produce duplicate IDs, giving a snapshot with two `m4` boxes. Use an `AtomicLong` with `incrementAndGet()`, or a database sequence, so every snapshot obeys the "unique ID" rule.

## Practice

You are explaining an LRU cache in an interview. It uses a `HashMap<Integer, Node>` plus a doubly linked list with sentinel `head` and `tail` nodes, most recently used at the front. With capacity 3, run `put(1)`, `put(2)`, `put(3)`, `get(1)`, `put(4)`. Draw the object diagram of the cache after these calls, including every `prev` and `next` link, and write Java that prints the same snapshot.

**Hint:** `get(1)` moves node 1 to the front, so the least recently used node at the moment of `put(4)` is node 2.

<details>
<summary>Show solution</summary>

After the three puts the list is 3, 2, 1. `get(1)` moves 1 to the front, giving 1, 3, 2. `put(4)` evicts node 2 from the tail end and removes key 2 from the map, then adds 4 at the front, giving 4, 1, 3.

```mermaid
flowchart LR
    head["head : Node"]
    n4["n4 : Node - key = 4"]
    n1["n1 : Node - key = 1"]
    n3["n3 : Node - key = 3"]
    tail["tail : Node"]
    head -- next --> n4
    n4 -- next --> n1
    n1 -- next --> n3
    n3 -- next --> tail
    n4 -. prev .-> head
    n1 -. prev .-> n4
    n3 -. prev .-> n1
    tail -. prev .-> n3
```

```java
import java.util.*;

class Node {
    final int key; String value;
    Node prev, next;
    Node(int key, String value) { this.key = key; this.value = value; }
}

class LruCache {
    private final int capacity;
    private final Map<Integer, Node> index = new HashMap<>();
    private final Node head = new Node(-1, "HEAD"), tail = new Node(-1, "TAIL");
    LruCache(int capacity) { this.capacity = capacity; head.next = tail; tail.prev = head; }

    String get(int key) {
        Node n = index.get(key);
        if (n == null) return null;
        unlink(n); addFront(n);
        return n.value;
    }
    void put(int key, String value) {
        Node n = index.get(key);
        if (n != null) { n.value = value; unlink(n); addFront(n); return; }
        if (index.size() == capacity) { Node lru = tail.prev; unlink(lru); index.remove(lru.key); }
        n = new Node(key, value);
        index.put(key, n); addFront(n);
    }
    private void unlink(Node n) { n.prev.next = n.next; n.next.prev = n.prev; }
    private void addFront(Node n) { n.next = head.next; n.prev = head; head.next.prev = n; head.next = n; }

    void printSnapshot() {
        System.out.println("index : HashMap keys=" + new TreeSet<>(index.keySet()));
        for (Node n = head.next; n != tail; n = n.next)
            System.out.println("  n" + n.key + " : Node {key=" + n.key + ", value=" + n.value
                + "} prev -> " + label(n.prev) + ", next -> " + label(n.next));
    }
    private String label(Node n) { return n == head ? "head" : n == tail ? "tail" : "n" + n.key; }
}

public class Main {
    public static void main(String[] args) {
        LruCache cache = new LruCache(3);
        cache.put(1, "one"); cache.put(2, "two"); cache.put(3, "three");
        cache.get(1);
        cache.put(4, "four");
        cache.printSnapshot();
        System.out.println("get(2) = " + cache.get(2));
    }
}
```

```output
index : HashMap keys=[1, 3, 4]
  n4 : Node {key=4, value=four} prev -> head, next -> n1
  n1 : Node {key=1, value=one} prev -> n4, next -> n3
  n3 : Node {key=3, value=three} prev -> n1, next -> tail
get(2) = null
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| What it shows | Instances, slot values and links at one moment |
| Naming | `objectName : ClassName`, underlined in strict UML |
| Link | An instance of an association, never a multiplicity |
| No operations | Only values appear in instance boxes |
| Identity | Two arrows into one box is sharing; two equal boxes are copies |
| Validity | Every snapshot must obey the class diagram's multiplicities |
| Best use | Aliasing questions, linked structures, test fixtures |
| Interview weight | Low; use it to answer a specific question |

## Quiz

```quiz
[
  {"q": "How is an instance box labelled in an object diagram?", "options": ["ClassName only", "<<instance>> ClassName", "objectName : ClassName", "ClassName : objectName"], "answer": 2, "why": "UML writes the object name, a colon, then its class, underlined in strict notation."},
  {"q": "Which of these never appears in an object diagram?", "options": ["Multiplicity on a link", "Slot values", "Links between instances", "Anonymous objects"], "answer": 0, "why": "A link joins exactly two objects, so multiplicity belongs only to associations."},
  {"q": "A snapshot shows two separate asha : User boxes with identical values, one per group. What does that tell you?", "options": ["Asha is shared correctly", "The diagram is invalid UML", "There are two copies, so a change to one will not show in the other", "Asha is composed by both groups, which is required"], "answer": 2, "why": "Separate boxes are separate instances, so mutable state can drift apart."},
  {"q": "An LRU cache of capacity 2 runs put(1), put(2), get(1), put(3). Which keys remain?", "options": ["1 and 2", "1 and 3", "2 and 3", "Only 3"], "answer": 1, "why": "get(1) makes 2 the least recently used, so put(3) evicts 2."},
  {"q": "Overriding equals on User to compare handles fixes the duplicate-user bug. True or false, and why?", "options": ["True, equal objects behave as one", "True, HashMap then merges them", "False, equals only affects collections of Strings", "False, the two instances are still separate and their state can still diverge"], "answer": 3, "why": "Equality is a comparison; it does not make two objects share state."}
]
```
