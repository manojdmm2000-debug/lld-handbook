---
title: Composing Objects Principle
importance: High
minutes: 17
summary: Why building behaviour from small collaborating objects usually beats deep inheritance, how to fix a subclass explosion, and when inheritance is still right.
---

> **In one line:** Build complex behaviour by giving an object small collaborators it delegates to, rather than by stacking subclasses; favour composition over class inheritance.

> **Analogy:** A camera body with interchangeable lenses and flashes is composition: you snap on a zoom lens or a macro lens without buying a new camera. Inheritance is like buying a separate camera for every lens and flash combination. The analogy stretches in one way: a lens mount is a physical standard that rarely changes, while software interfaces need deliberate care to stay that stable.

A music player app starts with one `Player` class. Then product asks for a shuffle mode, so someone writes `ShufflePlayer extends Player`. Then Bluetooth output arrives, giving `BluetoothPlayer` and `BluetoothShufflePlayer`. Then a "most played first" order, then car audio. Every new option multiplies the number of classes, and none of them can switch mode while a song is playing because the behaviour is fixed by the class you instantiated. Composition solves this: the player *has* a play order and *has* an output, and each can be swapped independently.

## The idea

The principle is stated in the Gang of Four book *Design Patterns* (1994): favour object composition over class inheritance. Inheritance is reuse by extending a class, which the book calls **white-box reuse**, because the subclass sees and depends on the parent's internals. Composition is reuse by holding a reference to another object and calling its public interface, called **black-box reuse**, because the internals stay hidden. Joshua Bloch's *Effective Java* repeats the advice as an item of its own and adds the rule of thumb: inheritance is safe within a package you control, or for classes explicitly designed and documented for extension; elsewhere, prefer composition.

| | Inheritance (is-a) | Composition (has-a) |
|---|---|---|
| Relationship fixed at | Compile time | Runtime, can be changed |
| Coupling | Subclass depends on parent's implementation | Depends only on the collaborator's interface |
| Adding a new dimension of variation | Multiplies subclasses (N x M) | Adds one class per option (N + M) |
| Encapsulation | Can break: parent changes leak into children | Preserved |
| Code needed | Less upfront | A few lines of delegation |
| Java examples | `ArrayList extends AbstractList` | `BufferedReader` wraps a `Reader`; `Collections.synchronizedList(list)` |

### Independent dimensions

The key benefit is independence of dimensions. If a player varies by play order (3 options) and by output (3 options), inheritance needs up to 9 concrete classes to cover the combinations. Composition needs 3 + 3 small classes and one player that holds one of each. Add a third dimension, such as volume normalisation on or off, and inheritance doubles again to 18, while composition adds 2. Java has only single class inheritance, so you cannot even mix in two parents' behaviour; you would copy code between branches of the tree, as the "before" example below does.

> **Key insight:** The question to ask is not "is a Bluetooth player a player?" (it is) but "is Bluetooth a *kind* of player, or a *part* the player uses?" If the variation is something the object uses, it belongs in a field, not in the class hierarchy.

### The fragile base class problem

When a subclass overrides some methods of a parent, it silently relies on how the parent's other methods call them. A harmless-looking change in the parent can break every child, and the child can break the parent's invariants. The Java standard library has well-known examples. `java.util.Properties` extends `Hashtable`, so callers can put non-string keys and values into a `Properties` object through inherited `put`, even though its own API is built around strings. `java.util.Stack` extends `Vector`, so you can insert into the middle of a "stack". Both are cases where an is-a relationship was claimed for code reuse, and the inherited public methods leak through.

### Delegation, forwarding and the patterns built on it

Composition comes in a few flavours worth naming. **Forwarding** means the wrapper passes a call straight to the wrapped object. **Delegation**, in the strict sense, means the wrapped object can call back to the wrapper; in everyday Java talk people use the two words loosely. Composition shows up inside many patterns: [Strategy](#strategy) (swap an algorithm), [Decorator](#decorator) (wrap to add behaviour while keeping the same interface), [Bridge](#bridge) (separate two dimensions of variation), State (delegate to the current state object), Composite and Proxy.

In UML terms, the principle covers both [composition](#composition) proper (the part's lifetime is owned by the whole) and aggregation (the part is shared or supplied from outside). The design principle does not care which; it cares that you reuse through a reference and an interface, not through `extends`.

> **Interview tip:** Saying "composition over inheritance" is not enough. Interviewers listen for the reason: inheritance couples a subclass to its parent's implementation and fixes behaviour at compile time, while composition couples only to an interface and can be changed at runtime.

## How it works in code

The inheritance version. Each combination is a class, and the mode is locked once the object is created.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<String> songs = Arrays.asList("Intro", "Monsoon", "Night Drive");
        new Player().play(songs);
        new ReversePlayer().play(songs);
        new BluetoothReversePlayer().play(songs);
        // Want "Bluetooth + in order" or "car + reverse"? Write more subclasses.
    }
}

class Player {
    void play(List<String> songs) {
        for (String s : order(songs)) output(s);
    }
    protected List<String> order(List<String> songs) { return songs; }
    protected void output(String song) { System.out.println("Speaker: " + song); }
}

class ReversePlayer extends Player {
    @Override protected List<String> order(List<String> songs) {
        List<String> copy = new ArrayList<>(songs);
        Collections.reverse(copy);
        return copy;
    }
}

class BluetoothPlayer extends Player {
    @Override protected void output(String song) { System.out.println("Bluetooth: " + song); }
}

class BluetoothReversePlayer extends ReversePlayer {     // duplicates BluetoothPlayer.output
    @Override protected void output(String song) { System.out.println("Bluetooth: " + song); }
}
```

```output
Speaker: Intro
Speaker: Monsoon
Speaker: Night Drive
Speaker: Night Drive
Speaker: Monsoon
Speaker: Intro
Bluetooth: Night Drive
Bluetooth: Monsoon
Bluetooth: Intro
```

`BluetoothReversePlayer` had to copy the Bluetooth output code because it can only extend one parent. A bug fix in Bluetooth output now needs two edits.

The composed version. The player owns a `PlayOrder` and an `AudioOutput`, each behind a small interface. Changing either at runtime is a setter call.

```java
import java.util.*;
import java.util.stream.Collectors;

public class Main {
    public static void main(String[] args) {
        List<String> songs = Arrays.asList("Intro", "Monsoon", "Night Drive");
        Map<String, Integer> plays = new HashMap<>();
        plays.put("Intro", 3); plays.put("Monsoon", 12); plays.put("Night Drive", 7);

        Player player = new Player(new InOrder(), new Speaker());
        player.play(songs);

        player.setOrder(new Reverse());
        player.setOutput(new Bluetooth("Earbuds"));
        player.play(songs);

        player.setOrder(new MostPlayedFirst(plays));      // new option, no new player class
        player.play(songs);
    }
}

interface PlayOrder { List<String> arrange(List<String> songs); }
interface AudioOutput { void emit(String song); }

class InOrder implements PlayOrder {
    public List<String> arrange(List<String> songs) { return songs; }
}
class Reverse implements PlayOrder {
    public List<String> arrange(List<String> songs) {
        List<String> copy = new ArrayList<>(songs);
        Collections.reverse(copy);
        return copy;
    }
}
class MostPlayedFirst implements PlayOrder {
    private final Map<String, Integer> plays;
    MostPlayedFirst(Map<String, Integer> plays) { this.plays = plays; }
    public List<String> arrange(List<String> songs) {
        return songs.stream().sorted(Comparator.comparing((String s) -> plays.get(s)).reversed())
                .collect(Collectors.toList());
    }
}

class Speaker implements AudioOutput {
    public void emit(String song) { System.out.println("Speaker: " + song); }
}
class Bluetooth implements AudioOutput {
    private final String device;
    Bluetooth(String device) { this.device = device; }
    public void emit(String song) { System.out.println("Bluetooth(" + device + "): " + song); }
}

class Player {
    private PlayOrder order;
    private AudioOutput output;

    Player(PlayOrder order, AudioOutput output) { this.order = order; this.output = output; }
    void setOrder(PlayOrder order) { this.order = order; }
    void setOutput(AudioOutput output) { this.output = output; }

    void play(List<String> songs) {
        for (String s : order.arrange(songs)) output.emit(s);
        System.out.println("--");
    }
}
```

```output
Speaker: Intro
Speaker: Monsoon
Speaker: Night Drive
--
Bluetooth(Earbuds): Night Drive
Bluetooth(Earbuds): Monsoon
Bluetooth(Earbuds): Intro
--
Bluetooth(Earbuds): Monsoon
Bluetooth(Earbuds): Night Drive
Bluetooth(Earbuds): Intro
--
```

Adding `MostPlayedFirst` took one class, and it works with every output, including outputs written later. `Player` stays small and is easy to test: pass in a fake output that records what it was given.

### The fragile base class, live

This short program shows why white-box reuse is risky. Both classes try to count how many elements were added. The subclass overrides `addAll` and `add`, not knowing that `HashSet` inherits an `addAll` that calls `add` for each element.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<String> tags = Arrays.asList("jazz", "lofi", "rock");

        CountingHashSet inherited = new CountingHashSet();
        inherited.addAll(tags);
        System.out.println("Subclass counted: " + inherited.addCount);

        CountingSet composed = new CountingSet(new HashSet<>());
        composed.addAll(tags);
        System.out.println("Wrapper counted:  " + composed.addCount());
    }
}

class CountingHashSet extends HashSet<String> {      // white-box reuse
    int addCount = 0;
    @Override public boolean add(String s) { addCount++; return super.add(s); }
    @Override public boolean addAll(Collection<? extends String> c) {
        addCount += c.size();
        return super.addAll(c);                       // inherited addAll calls add() again
    }
}

class CountingSet {                                  // black-box reuse
    private final Set<String> inner;
    private int addCount = 0;
    CountingSet(Set<String> inner) { this.inner = inner; }
    boolean add(String s) { addCount++; return inner.add(s); }
    boolean addAll(Collection<? extends String> c) { addCount += c.size(); return inner.addAll(c); }
    int addCount() { return addCount; }
}
```

```output
Subclass counted: 6
Wrapper counted:  3
```

The subclass double-counts because it depends on an implementation detail of its parent that is not part of the `Set` contract. The wrapper only uses the public interface, so whatever `HashSet` does internally cannot affect its count. Bloch uses the same kind of example in *Effective Java*.

> **Watch out:** Composition is not free of contracts. The wrapper above is not itself a `Set`, so it cannot be passed where a `Set` is expected. To get that, implement the interface and forward every method (a forwarding class), which is exactly how decorators are built.

### Composition without losing polymorphism

Composition does not mean giving up interfaces. `Player` is polymorphic through its collaborators instead of through subclasses. You still use inheritance in the form of **interface implementation** (`Reverse implements PlayOrder`), which is safe because interfaces carry no instance state to break. The thing to avoid is extending *concrete* classes just to reuse their code.

## Diagram

```mermaid
classDiagram
    class Player {
        -order
        -output
        ~play()
        ~setOrder()
        ~setOutput()
    }
    class PlayOrder {
        <<interface>>
        +arrange()
    }
    class AudioOutput {
        <<interface>>
        +emit()
    }
    Player o-- PlayOrder
    Player o-- AudioOutput
    PlayOrder <|.. InOrder
    PlayOrder <|.. Reverse
    PlayOrder <|.. MostPlayedFirst
    AudioOutput <|.. Speaker
    AudioOutput <|.. Bluetooth
```

The player holds one play order and one output; each dimension grows on its own without multiplying classes.

## When to use it and when not to

| Prefer composition when | Inheritance is fine when |
|---|---|
| Behaviour varies along two or more independent dimensions | There is a true, stable is-a relationship and the parent is designed for extension |
| Behaviour must change at runtime | You implement a framework hook class meant to be subclassed, such as `HttpServlet` or `AbstractList` |
| You want to reuse a class you do not own | You model a small, closed family of types, such as an abstract class with a package-private constructor |
| You need to test with fakes | The hierarchy is shallow (one level) and unlikely to grow |

Trade-off: composition needs a little more wiring and a few more types, and the flow is spread over collaborators rather than visible in one class. Reading `Player.play` does not tell you which order runs until you see where the player was built. For one fixed variation that will never change, a simple subclass can be clearer. See [Inheritance vs Composition](#inheritance-vs-composition-when-to-use-what) for a deeper comparison.

## Real-world usage

- **`java.io` streams:** `new BufferedReader(new InputStreamReader(in))` stacks wrappers, each adding one capability (decoding, buffering) to any underlying stream. This is the Decorator pattern built on composition.
- **`Thread` and `Runnable`:** you pass a `Runnable` to `new Thread(task)` instead of subclassing `Thread`; executors (`ExecutorService.submit`) follow the same idea.
- **`ThreadPoolExecutor`:** its behaviour is composed from a `BlockingQueue`, a `ThreadFactory` and a `RejectedExecutionHandler` passed to the constructor, rather than from subclasses for each policy.
- **`Collections.unmodifiableList` and `Collections.synchronizedList`:** wrap any existing list to add read-only or locking behaviour without knowing its concrete class.
- **`Comparator` combinators:** `Comparator.comparing(Song::plays).thenComparing(Song::title)` builds a new comparator from smaller ones.
- **`java.util.logging`:** a `Handler` (`ConsoleHandler`, `FileHandler`) is configured with a `Formatter` (`SimpleFormatter`, `XMLFormatter`) that decides the output format, so destinations and formats vary independently.

## In an LLD interview

The principle appears whenever a class could vary in more than one way.

- **Parking lot:** the `ParkingLot` or `Ticket` holds a `PricingStrategy` (hourly, flat, weekend) instead of subclasses like `WeekendHourlyParkingLot`. Interviewers often follow up with "add a new rate", which should be one new class.
- **Vending machine or elevator:** behaviour depends on the current state, so the machine holds a `State` object and delegates `insertCoin()` to it, rather than subclassing the machine for each mode.
- **Notification service or logger:** channel (email, SMS) and format (plain, template) are separate collaborators, so the sender is built from one of each.

**What to say:** "Here behaviour varies along two independent axes, so I'll model each axis as an interface and inject an implementation, instead of creating a subclass per combination. That keeps the class count additive, lets me switch behaviour at runtime, and lets me test with fakes. I'd still use inheritance where there's a real is-a relationship, such as `Car` and `Bike` as kinds of `Vehicle`, as long as the hierarchy stays shallow."

**Red flags interviewers notice:**

- Class names that are combinations of options, such as `ExpressCodPremiumOrder`.
- Extending a concrete class just to call one of its helper methods.
- Deep hierarchies (three or more levels) of concrete classes with overrides at each level.
- Fields typed with concrete collaborator classes, which defeats the swap.

## Common mistakes

- **Subclassing to reuse a helper method.** Extending a class to get one utility drags in its whole contract; hold an instance or extract the helper into its own class.
- **Composing with concrete types.** A field typed as `Bluetooth` instead of `AudioOutput` loses the flexibility composition promised; type fields with the interface.
- **Forwarding everything.** Wrapping a class and re-exposing all its methods one by one often means you really wanted a smaller interface; expose only what clients need.
- **Calling it composition when it is a god object.** Holding twenty collaborators is not good composition; group related ones into a smaller object or split the class.
- **Ignoring object lifecycle.** If the container creates its parts, decide who closes resources such as streams or connections, and document it.
- **Replacing a clean, shallow is-a with indirection.** A small abstract `Shape` with `Circle` and `Square` does not need strategies; composition is a tool, not a ban on `extends`.

## Interview questions

**Q: What does "favour composition over inheritance" mean?**
It means building behaviour by holding references to other objects and delegating to them, instead of extending classes to reuse code. The relationship is set at runtime, depends only on interfaces, and keeps each piece encapsulated.

**Q: Why does inheritance cause a class explosion?**
Each subclass fixes one choice on each dimension of variation. With two dimensions of three options each, covering combinations can need nine classes, and adding a fourth option on one side adds three more. Composition turns the multiplication into addition.

**Q: What is the fragile base class problem?**
Subclasses depend on how the parent class is implemented, such as which methods call which. A change inside the parent can silently break subclasses that override some of those methods, even though the parent's public behaviour looked unchanged. The double-counting `HashSet` subclass is the classic demonstration.

**Q: What are some Java examples of composition?**
`BufferedReader` wraps any `Reader` and adds buffering, which is the Decorator pattern. `Collections.unmodifiableList(list)` wraps an existing list. `Thread` takes a `Runnable` rather than requiring you to subclass `Thread`.

**Q: When is inheritance still the right choice?**
When there is a genuine is-a relationship that satisfies [Liskov substitution](#liskov-substitution-principle-lsp), and the parent is designed for extension, like abstract framework classes with documented hooks. Small, closed hierarchies (for example an abstract class whose constructor is package-private, so only classes in the same package can extend it) are also a good fit.

**Q: Which design patterns rely on composition?**
Strategy, Decorator, Bridge, State, Composite and Proxy all hold a reference to another object and delegate to it. That is why they can change behaviour at runtime.

**Q: Which JDK classes are commonly cited as inheritance mistakes?**
`Properties extends Hashtable` lets callers store non-string entries through inherited methods. `Stack extends Vector` exposes index-based insertion that breaks stack semantics. In both cases a has-a relationship would have hidden the unwanted methods.

**Q: Follow-up: with composition, how does the wrapper still satisfy code that expects the original type?**
The wrapper implements the same interface and forwards each method to the wrapped instance, adding behaviour where needed. That is the Decorator structure. It only works when the original type is an interface or is designed for it, which is one more reason to program to interfaces.

**Q: Follow-up: doesn't composition make the code harder to follow, since you can't see which implementation runs?**
Yes, that is its main cost. You mitigate it by wiring objects in one obvious place, such as a factory or the composition root in `main`, giving collaborators clear names, and keeping interfaces small. For a single fixed variation, a subclass may honestly be clearer.

## Practice

You are designing the logger for a ride-booking backend. Logs must be written to the console in production and kept in memory in tests, and the format must switch between plain text and JSON without restarting. There is also a minimum level (DEBUG, INFO, ERROR) below which messages are dropped. A teammate proposes `JsonConsoleLogger`, `PlainMemoryLogger` and so on. Design it with composition and show a format switch at runtime.

**Hint:** Two interfaces, one for formatting and one for writing, plus a level field in a single `Logger`.

<details>
<summary>Show solution</summary>

`Logger` holds a `LogFormat`, a `LogSink` and a minimum `Level`. Two formats and two sinks cover four combinations with four small classes, and a third format would add one class, not one subclass per sink. The test sink records lines so assertions need no console capture.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        MemorySink memory = new MemorySink();
        Logger log = new Logger(new PlainFormat(), new ConsoleSink(), Level.INFO);

        log.log(Level.DEBUG, "cache warmed");             // filtered out
        log.log(Level.INFO, "order 42 placed");

        log.setFormat(new JsonFormat());                  // switched at runtime
        log.log(Level.ERROR, "payment declined");

        log.setSink(memory);
        log.setMinimum(Level.DEBUG);
        log.log(Level.DEBUG, "retrying payment");
        System.out.println("In memory: " + memory.lines());
    }
}

enum Level { DEBUG, INFO, ERROR }

interface LogFormat { String format(Level level, String message); }
interface LogSink { void write(String line); }

class PlainFormat implements LogFormat {
    public String format(Level level, String message) { return "[" + level + "] " + message; }
}
class JsonFormat implements LogFormat {
    public String format(Level level, String message) {
        return "{\"level\":\"" + level + "\",\"msg\":\"" + message + "\"}";
    }
}

class ConsoleSink implements LogSink {
    public void write(String line) { System.out.println(line); }
}
class MemorySink implements LogSink {
    private final List<String> lines = new ArrayList<>();
    public void write(String line) { lines.add(line); }
    List<String> lines() { return Collections.unmodifiableList(new ArrayList<>(lines)); }
}

class Logger {
    private LogFormat format;
    private LogSink sink;
    private Level minimum;

    Logger(LogFormat format, LogSink sink, Level minimum) {
        this.format = format; this.sink = sink; this.minimum = minimum;
    }
    void setFormat(LogFormat format) { this.format = format; }
    void setSink(LogSink sink) { this.sink = sink; }
    void setMinimum(Level minimum) { this.minimum = minimum; }

    void log(Level level, String message) {
        if (level.compareTo(minimum) >= 0) sink.write(format.format(level, message));
    }
}
```

```output
[INFO] order 42 placed
{"level":"ERROR","msg":"payment declined"}
In memory: [{"level":"DEBUG","msg":"retrying payment"}]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Rule | Has-a and delegate before is-a and extend |
| Source | Gang of Four, *Design Patterns*; repeated in *Effective Java* |
| Main gain | Independent dimensions: N + M classes, not N x M |
| Runtime | Swap collaborators while running |
| Fragile base class | Subclasses depend on parent internals; wrappers do not |
| Safe inheritance | Implementing interfaces, framework hook classes, small closed hierarchies |
| Patterns | Strategy, Decorator, Bridge, State, Composite, Proxy |

## Quiz

```quiz
[
  {"q": "A notification sender varies by channel (email, SMS) and by format (plain, rich). With composition, how many small classes cover the options?", "options": ["2", "6", "4", "8"], "answer": 2, "why": "Two channel classes plus two format classes, combined at runtime."},
  {"q": "Which JDK class is a known example of inheritance used where composition would be safer?", "options": ["java.util.Properties extending Hashtable", "BufferedReader wrapping a Reader", "ArrayList implementing List", "Thread accepting a Runnable"], "answer": 0, "why": "Inherited Hashtable methods allow non-string entries that Properties is not meant to hold."},
  {"q": "What does composition give that subclassing cannot easily give?", "options": ["Faster method calls", "Fewer interfaces", "Access to private fields of another class", "Changing behaviour at runtime by swapping a collaborator"], "answer": 3, "why": "A subclass's behaviour is fixed at construction, while a composed field can be replaced."},
  {"q": "A HashSet subclass overrides add and addAll to count insertions, and addAll(3 items) reports 6. Why?", "options": ["HashSet stores duplicates", "The inherited addAll calls the overridden add for each element", "addAll is not allowed to be overridden", "The count field is static"], "answer": 1, "why": "The subclass relied on an implementation detail of its parent, the fragile base class problem."},
  {"q": "Which situation is the best fit for plain inheritance?", "options": ["A small, closed Shape hierarchy with Circle and Square", "A player that needs Bluetooth and shuffle in any combination", "Reusing one string helper from a large service class", "Switching a pricing rule at runtime"], "answer": 0, "why": "A closed, stable is-a family is where inheritance stays simple and safe."}
]
```
