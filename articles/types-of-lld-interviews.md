---
title: Types of LLD Interviews
importance: Medium
minutes: 15
summary: The common formats of LLD interviews, from full system modelling to refactoring existing code, what each one tests, and how to prepare for each.
---

> **In one line:** "LLD interview" covers several formats, such as modelling a whole system, building a single component, timed machine coding, refactoring given code, and concurrency-focused design, and each rewards a slightly different skill.

> **Analogy:** Think of a driving test that could be a written theory exam, a parking manoeuvre, a highway drive or "fix the car's flat tyre". All of them test whether you can drive, yet you would practise very differently for each. LLD formats are the same: one underlying skill, several exams.

Imagine three friends interviewing the same week, all told they have "an LLD round". One is asked to design the classes for a group chat app on a whiteboard. Another is handed 80 lines of existing message-sending code and asked to add a profanity filter without breaking anything. The third must build a thread-safe rate limiter for the chat API that passes a few concurrent tests. They compare notes and realise they prepared for the wrong thing. Knowing which format you will face, or recognising it in the first five minutes, decides how you spend the hour.

## The idea

Companies label rounds differently ("OOD", "LLD", "machine coding", "craft", "code design"), but most fall into a handful of formats.

| Format | What you get | What you produce | Main skill tested |
|---|---|---|---|
| Full system OOD | "Design a chat app / hotel booking / ride booking" | Use cases, class diagram, key flows, some code | Modelling and scoping |
| Single component | "Design an LRU cache / rate limiter / logger" | One or a few classes with complete code | Data structures, API design, edge cases |
| Machine coding | Problem statement, IDE, 60 to 120 minutes | Running program plus demo | Execution speed with clean structure |
| Extend or refactor | Existing code, often messy | Changes that add a feature safely | Reading code, spotting smells, safe refactoring |
| Concurrency-focused | "Make this booking/counter/queue thread-safe" | Correct synchronised code | [Thread Safety](#thread-safety), locking, atomicity |
| Pattern or concept based | "When would you use Observer? Fix this design" | Explanations, small sketches | Vocabulary and judgment |
| Take-home | Days to build a small project | Repository with tests and README | Completeness, tests, polish |

### Full system OOD
The classic. Scope is the main challenge: a chat app could include presence, groups, media, read receipts and search. Clarify, pick three or four core use cases, then model them deeply. Interviewers watch whether you identify entities, assign responsibilities sensibly and handle follow-ups like "add message reactions". See [How to Approach LLD Problems](#how-to-approach-lld-problems).

### Single component
Smaller scope, higher expectation of completeness. For an LRU cache you are expected to get O(1) `get` and `put` right (a hash map plus a doubly linked list) and to handle capacity edge cases such as updating an existing key. API design matters: method names, return types, and what happens on a miss (return `null`, an `Optional`, or throw).

### Machine coding
Covered in depth in [LLD vs Machine Coding Round](#lld-vs-machine-coding-round). The twist is time: the code must run, and you will often be asked to extend it live.

### Extend or refactor
Increasingly common because it mirrors real work. You read unfamiliar code, explain what is wrong with it, and add a requirement. Good candidates refactor just enough to make the change easy, then make the change, instead of rewriting everything.

> **Key insight:** In a refactor round, the first deliverable is not new code but proof that old behaviour still works. Rerun the existing scenarios after the refactor and before the new feature, and say that you are doing it.

### Concurrency-focused
Often a follow-up to another format: "now two users book the last seat at once". You need to find the critical section (the code that must not interleave), choose a mechanism (a lock, an atomic variable, a concurrent collection), and argue it is correct and cannot deadlock.

### Concept and take-home rounds
Concept rounds probe vocabulary and judgment: "what is the difference between aggregation and composition?" or "this class has twelve dependencies, what would you do?". Take-homes give you days, so the bar moves to polish: tests, a README stating assumptions, consistent error handling.

### Recognising the format quickly

| If the prompt contains | It is probably | First move |
|---|---|---|
| A product name ("design BookMyShow") | Full system OOD | Agree on core use cases |
| One utility ("LRU cache", "logger") | Single component | Pin the API and complexity |
| An IDE, a timer, "must run" | Machine coding | Plan, then build a driver |
| Code to read | Extend or refactor | Explain the code back, then refactor safely |
| "Many users at once" | Concurrency | Find shared mutable state |

> **Interview tip:** If the format is unclear, ask one question in the first minute: "Would you like running code, or should I focus on the design discussion?" It costs ten seconds and can save the whole round.

## How it works in code

Here is what an "extend existing code" round looks like for the chat app. The interviewer gives you this sender and asks you to add a rule: messages containing banned words must be masked.

```java
import java.util.*;

class ChatSender {
    List<String> delivered = new ArrayList<>();

    void send(String user, String text) {
        if (text.trim().isEmpty()) { System.out.println("dropped: empty"); return; }
        if (text.length() > 40) { System.out.println("dropped: too long"); return; }
        if (user.equals("spammer")) { System.out.println("dropped: muted user"); return; }
        text = text.trim();
        delivered.add(user + ": " + text);
    }
}

public class Main {
    public static void main(String[] args) {
        ChatSender sender = new ChatSender();
        sender.send("asha", "  hello team  ");
        sender.send("spammer", "buy now");
        sender.send("ravi", "   ");
        System.out.println(sender.delivered);
        // New rule needed: mask banned words. Where does it go, and what order?
    }
}
```

```output
dropped: muted user
dropped: empty
[asha: hello team]
```

Adding one more `if` is tempting, but every rule is hard-wired into `send`, and the order of checks is implicit. A strong answer refactors to a list of message rules (a simple form of [Chain of Responsibility](#chain-of-responsibility)), confirms behaviour is unchanged, then adds the new rule as a new class.

```java
import java.util.*;

final class Message {
    private final String user, text;
    Message(String user, String text) { this.user = user; this.text = text; }
    String user() { return user; }
    String text() { return text; }
}

interface MessageRule {
    /** Returns the possibly changed message, or empty to drop it. */
    Optional<Message> apply(Message m);
}

class NotBlank implements MessageRule {
    public Optional<Message> apply(Message m) { return m.text().trim().isEmpty() ? Optional.empty() : Optional.of(m); }
}
class MaxLength implements MessageRule {
    private final int max; MaxLength(int max) { this.max = max; }
    public Optional<Message> apply(Message m) { return m.text().length() > max ? Optional.empty() : Optional.of(m); }
}
class MutedUsers implements MessageRule {
    private final Set<String> muted; MutedUsers(Set<String> muted) { this.muted = muted; }
    public Optional<Message> apply(Message m) { return muted.contains(m.user()) ? Optional.empty() : Optional.of(m); }
}
class Trim implements MessageRule {
    public Optional<Message> apply(Message m) { return Optional.of(new Message(m.user(), m.text().trim())); }
}
class MaskBannedWords implements MessageRule {   // the new requirement: one new class
    private final Set<String> banned; MaskBannedWords(Set<String> banned) { this.banned = banned; }
    public Optional<Message> apply(Message m) {
        String masked = Arrays.stream(m.text().split(" "))
            .map(w -> banned.contains(w.toLowerCase()) ? stars(w.length()) : w)
            .reduce((a, b) -> a + " " + b).orElse("");
        return Optional.of(new Message(m.user(), masked));
    }
    private static String stars(int n) {
        char[] c = new char[n];
        Arrays.fill(c, '*');
        return new String(c);
    }
}

class ChatSender {
    private final List<MessageRule> rules;
    final List<String> delivered = new ArrayList<>();
    ChatSender(List<MessageRule> rules) { this.rules = rules; }

    void send(String user, String text) {
        Optional<Message> current = Optional.of(new Message(user, text));
        for (MessageRule rule : rules) {
            current = current.flatMap(rule::apply);
            if (!current.isPresent()) { System.out.println("dropped by " + rule.getClass().getSimpleName()); return; }
        }
        delivered.add(current.get().user() + ": " + current.get().text());
    }
}

public class Main {
    public static void main(String[] args) {
        ChatSender sender = new ChatSender(Arrays.asList(
            new NotBlank(), new MaxLength(40), new MutedUsers(Collections.singleton("spammer")),
            new Trim(), new MaskBannedWords(new HashSet<>(Arrays.asList("darn", "heck")))));
        sender.send("asha", "  hello team  ");
        sender.send("spammer", "buy now");
        sender.send("ravi", "   ");
        sender.send("meera", "what the heck is this darn bug");
        System.out.println(sender.delivered);
    }
}
```

```output
dropped by MutedUsers
dropped by NotBlank
[asha: hello team, meera: what the **** is this **** bug]
```

The first three messages are delivered or dropped exactly as before (only the wording of the drop log changed), which is the proof the refactor was safe. The new rule is one class and one list entry. In a single-component round you would instead be judged on the `MessageRule` contract itself; in a full-system round this would be one box among `User`, `Conversation`, `Message` and `DeliveryService`.

> **Watch out:** Rule order is now explicit data, which is good, but it is also a new way to break things. Swapping `NotBlank` and `MutedUsers` is harmless, but moving `Trim` before `MaxLength` would let a message padded to 45 characters through, silently changing behaviour. Say this aloud; interviewers like hearing that you noticed.

## Diagram

```mermaid
classDiagram
    class ChatSender {
        -rules List
        ~delivered List
        +send(user, text)
    }
    class MessageRule {
        <<interface>>
        +apply(m) Optional
    }
    class Message {
        +user() String
        +text() String
    }
    class NotBlank
    class MaxLength
    class MutedUsers
    class Trim
    class MaskBannedWords
    ChatSender --> MessageRule
    MessageRule ..> Message
    MessageRule <|.. NotBlank
    MessageRule <|.. MaxLength
    MessageRule <|.. MutedUsers
    MessageRule <|.. Trim
    MessageRule <|.. MaskBannedWords
```

After the refactor, `ChatSender` runs an ordered list of `MessageRule` objects, and the new masking requirement is just one more implementation.

## When to use it and when not to

How to adjust your approach per format:

| Format | Spend time on | Avoid |
|---|---|---|
| Full system OOD | Scoping, entities, responsibilities, follow-ups | Writing every getter |
| Single component | Correct complexity, API contract, edge cases | Drawing big diagrams |
| Machine coding | Working features, clean layering | Over-abstraction before anything runs |
| Extend or refactor | Understanding code, small safe steps | Rewriting from scratch |
| Concurrency | Critical sections, atomicity, deadlock risk | One global lock without saying why |

The trade-off is how the hour is split, not which skills apply. Preparing only for whiteboard OOD leaves you slow when a timer starts; preparing only for coding leaves you weak at scoping a broad problem such as "design a hotel booking platform". A balanced plan practises one full system, one component and one refactor each week.

## Real-world usage

The single-component prompts mirror real library classes, which makes them good study material:

- **LRU cache:** `java.util.LinkedHashMap` supports access order through its three-argument constructor and evicts when you override `removeEldestEntry`, which is the standard JDK building block for an LRU cache.
- **Rate limiter:** Guava's `com.google.common.util.concurrent.RateLimiter` implements a token-bucket style limiter with `acquire()` and `tryAcquire()`.
- **Logger:** SLF4J separates the `Logger` API from bindings such as Logback, and `java.util.logging` separates `Logger` from `Handler` and `Formatter`, the same split interviewers look for.
- **Rule pipelines like the chat example:** `java.util.function.Predicate.and()` and `Function.andThen()` compose small checks and transformations into one ordered pipeline, the same idea as the `MessageRule` list in plain JDK types.
- **Concurrency rounds:** `ConcurrentHashMap.compute` and `putIfAbsent` give atomic check-and-update on a map, the usual fix for a check-then-act race in a booking or counter problem.

## In an LLD interview

- **BookMyShow (full system):** the work is scoping to "browse shows, pick seats, book, cancel", then modelling `Show`, `Seat`, `Booking` and the seat-hold rule.
- **LRU cache (single component):** the whole interview lives inside one class: the map plus linked-list structure, `get`, `put`, eviction and the "update existing key" case.
- **Rate limiter (concurrency follow-up):** a token bucket is easy single-threaded; the follow-up "many request threads" makes `tryAcquire()` a critical section that must be atomic.

**What to say:** "Before I start, can I confirm the format: do you want a design discussion with diagrams, or working code? If it is working code, I will pin the API first, write the core class with its edge cases, and run a few scenarios. If it is a design discussion, I will agree on the core use cases and model those deeply rather than covering everything thinly."

**Red flags interviewers notice:**

- Drawing users, admins and payments for "design an LRU cache".
- Rewriting the given code from scratch in a refactor round.
- Adding `synchronized` to every method without naming the race it prevents.
- Never confirming the expected output, then delivering the wrong kind.

## Common mistakes

- **Not asking what format it is.** Fix: a one-line question such as "do you want running code or a design discussion?" saves the round.
- **Treating a single-component question like a system.** Fix: pin the API and complexity, and stay inside the component.
- **Rewriting given code from scratch.** Fix: make small behaviour-preserving changes, then add the feature.
- **Forgetting the behaviour check after refactoring.** Fix: rerun the old scenarios first, as the chat example does.
- **Bolting on `synchronized` everywhere when concurrency comes up.** Fix: identify which compound operation must be atomic and protect only that.
- **Under-polishing a take-home.** Fix: include tests, a README with assumptions, and consistent error handling, because the extra time raises the bar.

## Interview questions

**Q: What formats can an LLD interview take?**
The common ones are full system object-oriented design, single component design, timed machine coding, extending or refactoring existing code, concurrency-focused design, concept or pattern questions, and take-home projects.

**Q: How do you handle a full system OOD question with a huge scope?**
Ask about must-have use cases, agree on three or four, state what is out of scope, and design those deeply. Mention extension points for the rest so the interviewer sees you considered them.

**Q: What does an interviewer look for in a refactoring round?**
That you can read unfamiliar code, name the problems precisely, make small behaviour-preserving changes, and then add the feature with minimal edits. Tests or a rerun of existing scenarios show discipline.

**Q: How is a single-component round different from a full system round?**
The scope is narrow, so the bar for completeness is higher. You must get the data structures, complexity, API and edge cases right, often with fully working code.

**Q: How do you prepare for concurrency-focused LLD?**
Practise identifying shared mutable state, check-then-act races and compound operations, and know when to use locks, atomic variables or concurrent collections. Be ready to explain why your solution cannot deadlock.

**Q: Are take-home assignments judged the same way?**
They are judged more strictly on polish: tests, a README with assumptions, consistent naming and error handling, because you had more time.

**Q: Why might an interviewer prefer a refactor round over a fresh design?**
It is closer to daily work, where most code already exists, and it reveals whether a candidate can read code, find smells and change it safely. It is also harder to answer with a memorised design.

**Q: Follow-up: in the LRU cache, why is a doubly linked list needed instead of a singly linked one?**
To remove a node from the middle in O(1) when it is accessed, you need its previous node. A doubly linked node knows its predecessor, so unlinking is constant time; with a singly linked list you would have to walk from the head.

**Q: Follow-up: your refactored chat rules are now called from many threads. Is the design still safe?**
The rules hold only immutable configuration and return new immutable `Message` objects, so they are safe to share. The risk is the `delivered` `ArrayList` in `ChatSender`, which is not thread-safe; replace it with a concurrent queue or guard it with a lock.

## Practice

You are in a single-component round: "Design an LRU cache with a fixed capacity." Implement `get(key)` and `put(key, value)` in O(1) without using `LinkedHashMap`. `get` on a missing key returns -1, `put` on an existing key updates the value and marks it most recently used, and inserting beyond capacity evicts the least recently used entry. Print the cache order after a few operations to prove it works.

**Hint:** Keep a `HashMap` from key to node and a doubly linked list with dummy head and tail nodes; the most recent entry sits next to the head.

<details>
<summary>Show solution</summary>

The map gives O(1) lookup, and the doubly linked list gives O(1) move-to-front and remove-from-back. Dummy head and tail nodes remove every null check at the ends of the list.

```java
import java.util.*;

class LruCache {
    private static final class Node {
        final int key; int value; Node prev, next;
        Node(int key, int value) { this.key = key; this.value = value; }
    }
    private final int capacity;
    private final Map<Integer, Node> index = new HashMap<>();
    private final Node head = new Node(0, 0), tail = new Node(0, 0);

    LruCache(int capacity) {
        if (capacity <= 0) throw new IllegalArgumentException("capacity must be positive");
        this.capacity = capacity;
        head.next = tail; tail.prev = head;
    }

    int get(int key) {
        Node n = index.get(key);
        if (n == null) return -1;
        unlink(n); addFront(n);
        return n.value;
    }

    void put(int key, int value) {
        Node n = index.get(key);
        if (n != null) { n.value = value; unlink(n); addFront(n); return; }
        if (index.size() == capacity) {
            Node lru = tail.prev;
            unlink(lru); index.remove(lru.key);
            System.out.println("evicted " + lru.key);
        }
        n = new Node(key, value);
        index.put(key, n); addFront(n);
    }

    private void unlink(Node n) { n.prev.next = n.next; n.next.prev = n.prev; }
    private void addFront(Node n) { n.next = head.next; n.prev = head; head.next.prev = n; head.next = n; }

    String order() {
        StringJoiner j = new StringJoiner(", ", "[", "]");
        for (Node n = head.next; n != tail; n = n.next) j.add(n.key + "=" + n.value);
        return j.toString();
    }
}

public class Main {
    public static void main(String[] args) {
        LruCache cache = new LruCache(3);
        cache.put(1, 10); cache.put(2, 20); cache.put(3, 30);
        System.out.println("after puts: " + cache.order());
        System.out.println("get 1 -> " + cache.get(1) + ", order " + cache.order());
        cache.put(4, 40);
        System.out.println("get 2 -> " + cache.get(2));
        cache.put(3, 33);
        System.out.println("after update 3: " + cache.order());
    }
}
```

```output
after puts: [3=30, 2=20, 1=10]
get 1 -> 10, order [1=10, 3=30, 2=20]
evicted 2
get 2 -> -1
after update 3: [3=33, 4=40, 1=10]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Full system OOD | Scope first, then entities and flows |
| Single component | Complete, correct, edge cases, complexity |
| Machine coding | Runnable demo under time pressure |
| Refactor round | Preserve behaviour, then extend |
| Concurrency round | Find the critical section, justify the lock |
| Take-home | Tests, README, polish |
| First minute | Ask which format and what output is expected |

## Quiz

```quiz
[
  {"q": "You are given existing code and asked to add a feature. What should you do first?", "options": ["Rewrite it with design patterns", "Understand it and refactor just enough to make the change easy, keeping behaviour the same", "Add the feature as one more if statement and stop", "Ask for a different problem"], "answer": 1, "why": "Refactor rounds reward safe, behaviour-preserving changes that make the new requirement easy to add."},
  {"q": "Which format most strongly expects O(1) operations and edge cases to be exactly right?", "options": ["Full system OOD", "Pattern concept questions", "Take-home README", "Single component design such as an LRU cache"], "answer": 3, "why": "With a narrow scope, the bar for completeness and correctness of the one component is high."},
  {"q": "In the refactored chat sender, how is the banned-word rule added?", "options": ["A new MessageRule class added to the rules list", "A new if statement inside send()", "A subclass of ChatSender", "A static utility called from main"], "answer": 0, "why": "Each rule is its own class, so the new requirement is one class and one list entry."},
  {"q": "Which JDK class can act as an LRU cache with the right constructor flag and an overridden method?", "options": ["TreeMap", "WeakHashMap", "LinkedHashMap", "ConcurrentSkipListMap"], "answer": 2, "why": "LinkedHashMap with accessOrder set to true and removeEldestEntry overridden evicts the least recently used entry."},
  {"q": "A prompt says 'two users may book the last seat at the same moment'. Which format has the round just become?", "options": ["Take-home", "Concurrency-focused design", "Concept question", "Pure UML exercise"], "answer": 1, "why": "Shared mutable state under simultaneous access is the signature of a concurrency-focused round."}
]
```
