---
title: Interfaces
importance: High
minutes: 15
summary: What Java interfaces are for, how default and static methods work, how to keep interfaces small, and how to resolve default-method conflicts.
---

> **In one line:** An interface is a named contract listing operations a type promises to support, letting unrelated classes be used interchangeably without sharing an implementation.

> **Analogy:** A USB-C port is an interface. Your laptop does not care whether the thing plugged in is a phone, a monitor or a coffee warmer; it only cares that the device speaks the USB-C contract. One device can also support several standards at once (charging, video, data), just as one class can implement several interfaces. Where it breaks down: a physical port can only check the plug's shape, while Java's compiler checks every promised method signature.

A music player app's `Player` class was written against `LocalTrack`, a class that reads MP3 files from disk. Then the product added streaming tracks, podcasts with chapter markers, and radio stations that can't be paused or seeked. Every new source required changes to `Player`, and the radio station had to fake a `seek()` that silently did nothing. The player never cared where audio came from; it cared what the source could *do*. Interfaces let you say exactly that.

## The idea

An interface declares methods without (necessarily) implementing them. A class that `implements` it promises to provide those methods. Callers declare variables and parameters as the interface type and work with any implementation. This is the foundation of [Polymorphism](#polymorphism) between unrelated classes.

What a Java interface can contain:

| Member | Since | Notes |
|---|---|---|
| Abstract methods | Java 1.0 | Implicitly `public abstract` |
| Constants | Java 1.0 | Implicitly `public static final` |
| `default` methods | Java 8 | Have a body; implementations inherit or override them |
| `static` methods | Java 8 | Called on the interface name; not inherited by implementing classes |

In Java 8 every interface method is `public`. Later versions added `private` interface methods and `sealed ... permits`; this playbook's code is Java 8, so helper logic shared by several default methods lives in a package-private helper class instead.

Interfaces cannot have instance fields or constructors. That is the main structural difference from [Abstract Classes](#abstract-classes): an interface describes *what* a type can do, not *what it is made of*. An interface can `extend` several other interfaces, and a class can implement any number of them.

### Design them small: capabilities, not categories

The best interfaces describe one capability: `Comparable`, `Runnable`, `AutoCloseable`, `Iterable`. A class can implement several. A fat interface such as `MediaSource` with `play`, `pause`, `seek`, `download`, `showLyrics` forces every implementer to provide everything, which leads to the radio station's fake `seek()`. Splitting it into `Playable`, `Seekable`, `Downloadable` is the [Interface Segregation Principle (ISP)](#interface-segregation-principle-isp).

> **Key insight:** An interface belongs to its *callers*, not its implementers. Name it after the role the caller needs (`Playable`, `PaymentGateway`, `Clock`) and give it only the methods that caller uses. That is also what makes it easy to fake in tests.

### Functional interfaces

An interface with exactly one abstract method can be implemented with a lambda or method reference. `Runnable`, `Comparator<T>`, `Function<T,R>` and `Predicate<T>` are standard examples. `@FunctionalInterface` asks the compiler to check that rule. Default methods, static methods and abstract methods that match public `Object` methods (like `equals` on `Comparator`) do not count towards the one.

### Default methods: power and limits

Default methods were added in Java 8 mainly so that existing interfaces could grow without breaking every implementer; `Iterable.forEach` and `Collection.stream` were added that way. They are also handy for small conveniences built on the abstract methods, like `nowPlaying()` below. Limits to know:

- A default method cannot override `equals`, `hashCode` or `toString`; that is a compile error, because class methods always win over defaults anyway.
- Defaults cannot hold state; they can reach the object only through other methods of the interface.
- A default added to a widely used interface can silently change behaviour for implementers that happened to have a method with the same signature.

### Default method conflicts

If a class implements two interfaces that both provide a default method with the same signature, the compiler forces the class to override it. Inside the override it can pick one with `InterfaceName.super.method()`. Resolution rules in order: a method declared in the class or a superclass wins over any default; otherwise a more specific interface (a sub-interface) wins over the one it extends; otherwise the class must resolve it explicitly.

> **Watch out:** Adding an abstract method to a published interface breaks every implementer, including classes in other teams' code you cannot see. Adding a default is source-compatible but can create a conflict in a class that already implements another interface with the same default. Treat any interface change as an API change.

### Capability checks are not type switches

Code like `if (source instanceof Seekable)` followed by a cast looks like the type-check smell, but it is different: it checks for an optional *capability interface*, not a concrete class. The JDK does this with the `RandomAccess` marker, which `Collections` algorithms use to choose index-based or iterator-based loops. The smell is `instanceof LocalTrack`, which ties the caller to an implementation.

> **Interview tip:** When you introduce an interface, mention who implements it and who calls it in one breath: "`Player` calls `Playable`; local, streaming and radio sources implement it; only some also implement `Seekable`." It shows the interviewer the dependency direction at a glance.

## How it works in code

### Before: player depends on a concrete class

```java
class LocalTrack {
    final String title;
    int position;
    LocalTrack(String title) { this.title = title; }
    void play() { System.out.println("Playing file " + title); }
    void seek(int sec) { position = sec; System.out.println("Seek " + title + " to " + sec); }
}

class RadioStation extends LocalTrack {
    RadioStation(String name) { super(name); }
    @Override void play() { System.out.println("Tuning in to " + title); }
    @Override void seek(int sec) { /* cannot seek live radio, silently ignore */ }
}

class Player {
    void skipIntro(LocalTrack t) {
        t.play();
        t.seek(30);
        System.out.println("Now at " + t.position + "s of " + t.title);
    }
}

public class Main {
    public static void main(String[] args) {
        Player p = new Player();
        p.skipIntro(new LocalTrack("Blue in Green"));
        p.skipIntro(new RadioStation("Jazz FM"));
    }
}
```

```output
Playing file Blue in Green
Seek Blue in Green to 30
Now at 30s of Blue in Green
Tuning in to Jazz FM
Now at 0s of Jazz FM
```

Radio had to inherit a file-based class to fit the player, and it reports being at "0s" because its `seek` lies.

### After: small capability interfaces

```java
import java.util.*;
import java.util.stream.Collectors;

interface Playable {
    String title();
    void play();
    default String nowPlaying() { return "Now playing: " + title(); }
}

interface Seekable {
    void seekTo(int seconds);
    int position();
}

interface Downloadable {
    default String describe() { return "available offline"; }
}

interface Shareable {
    default String describe() { return "shareable link"; }
}

class LocalTrack implements Playable, Seekable {
    private final String title; private int pos;
    LocalTrack(String title) { this.title = title; }
    public String title() { return title; }
    public void play() { System.out.println("Playing file " + title); }
    public void seekTo(int s) { pos = s; }
    public int position() { return pos; }
}

class StreamTrack implements Playable, Seekable, Downloadable, Shareable {
    private final String title; private int pos;
    StreamTrack(String title) { this.title = title; }
    public String title() { return title; }
    public void play() { System.out.println("Streaming " + title); }
    public void seekTo(int s) { pos = s; }
    public int position() { return pos; }
    @Override public String describe() {          // must resolve the conflict
        return Downloadable.super.describe() + ", " + Shareable.super.describe();
    }
}

class RadioStation implements Playable {
    private final String name;
    RadioStation(String name) { this.name = name; }
    public String title() { return name; }
    public void play() { System.out.println("Tuning in to " + name); }
}

class Player {
    void start(Playable p) {
        p.play();
        if (p instanceof Seekable) {
            Seekable s = (Seekable) p;
            s.seekTo(30);
            System.out.println("Skipped intro, at " + s.position() + "s");
        } else {
            System.out.println("Live source, cannot skip");
        }
        System.out.println(p.nowPlaying());
    }
}

public class Main {
    public static void main(String[] args) {
        Player player = new Player();
        List<Playable> queue = Arrays.asList(new LocalTrack("Blue in Green"), new StreamTrack("So What"), new RadioStation("Jazz FM"));
        for (Playable p : queue) player.start(p);

        System.out.println(new StreamTrack("So What").describe());

        Comparator<Playable> byTitle = Comparator.comparing(Playable::title);
        System.out.println(queue.stream().sorted(byTitle).map(Playable::title).collect(Collectors.toList()));
    }
}
```

```output
Playing file Blue in Green
Skipped intro, at 30s
Now playing: Blue in Green
Streaming So What
Skipped intro, at 30s
Now playing: So What
Tuning in to Jazz FM
Live source, cannot skip
Now playing: Jazz FM
available offline, shareable link
[Blue in Green, Jazz FM, So What]
```

`RadioStation` implements only `Playable`, so it never pretends to seek. `StreamTrack` combines four capabilities and has to resolve the clash between two `describe()` defaults with `X.super.describe()`; delete that override and the class no longer compiles. `Comparator` is a functional interface, so a method reference builds one in a line. `Player` depends only on `Playable` and optionally on `Seekable`, never on a concrete source.

## Diagram

```mermaid
classDiagram
    class Playable {
        <<interface>>
        +title() String
        +play()
        +nowPlaying() String
    }
    class Seekable {
        <<interface>>
        +seekTo(seconds)
        +position() int
    }
    class Downloadable {
        <<interface>>
        +describe() String
    }
    class Shareable {
        <<interface>>
        +describe() String
    }
    class LocalTrack
    class StreamTrack {
        +describe() String
    }
    class RadioStation
    class Player {
        +start(p)
    }
    Playable <|.. LocalTrack
    Seekable <|.. LocalTrack
    Playable <|.. StreamTrack
    Seekable <|.. StreamTrack
    Downloadable <|.. StreamTrack
    Shareable <|.. StreamTrack
    Playable <|.. RadioStation
    Player --> Playable
    Player ..> Seekable : checks capability
```

Each source implements only the capabilities it really has; `StreamTrack` overrides `describe()` to resolve the two defaults, and `Player` depends on `Playable` and checks for `Seekable`.

## When to use it and when not to

| Use an interface when | Prefer something else when |
|---|---|
| Unrelated classes share a capability | Implementations share substantial state and code: an abstract class |
| You need multiple types per class | A fixed set of constants: an [enum](#enums) |
| You want callers decoupled from implementations or need test fakes | There is one implementation and no test or boundary need |
| You want lambdas (one abstract method) | You only need a data holder: a small final value class |

Trade-off: interfaces are cheap to add and expensive to change. Adding an abstract method breaks every implementer; default methods soften this but can create conflicts and hide behaviour in unexpected places. A small, stable interface with one or two methods is far easier to live with than a broad one that changes every sprint.

## Real-world usage

- **`java.lang.AutoCloseable`**: any class implementing it works with try-with-resources, which calls `close()` automatically, whether it is a file stream, a JDBC `Connection` or your own lock wrapper.
- **`java.lang.Iterable`**: implement `iterator()` and your class works in the enhanced `for` loop; `forEach` comes free as a default method added in Java 8.
- **`java.util.RandomAccess`**: a marker interface implemented by `ArrayList` but not `LinkedList`, which some `Collections` algorithms check to pick an efficient loop strategy.
- **`java.util.function`** (`Function`, `Predicate`, `Supplier`, `Consumer`): the functional interfaces behind lambdas and the Streams API.
- **`java.lang.reflect.Proxy`**: `Proxy.newProxyInstance` creates an implementation of any interface at runtime and routes every call to one `InvocationHandler`, which is how plain Java code adds logging, timing or remote calls behind an interface without writing the class by hand.

## In an LLD interview

Interfaces mark every seam in your design:

- **Parking lot:** `PricingStrategy` (hourly, daily, weekend) and `SpotAssignmentStrategy` (nearest, by floor) let the lot change policies without changing `ParkingLot`.
- **LRU cache / rate limiter:** a `Cache<K, V>` or `RateLimiter` interface with `tryAcquire(clientId)` lets you swap token bucket for sliding window, and lets callers be tested with a fake that always allows.
- **Elevator system:** a `SchedulingStrategy` interface (`nextStop(elevator, requests)`) separates the dispatch algorithm from elevator mechanics, which is exactly where interviewers ask "what if we want a different algorithm?".

**What to say:** "I define small interfaces at the points that vary or touch the outside world, named after the role the caller needs. Each interface has one or two methods, so implementations never fake operations. Callers depend only on the interface, which keeps the core stable and gives me test doubles for free. If a capability is optional, I make it a separate interface rather than adding a method some implementers cannot support."

**Red flags interviewers notice:**

- A single interface with ten methods and implementations throwing `UnsupportedOperationException`.
- `FooService` and `FooServiceImpl` pairs everywhere with no second implementation or test use.
- Callers that cast an interface to a concrete class.
- Interfaces named `IFoo` or `FooInterface`, which signals habit rather than design.

## Common mistakes

- **Fat interfaces.** Ten methods that not every implementer can support lead to stub methods. Fix: split into capability interfaces.
- **Header interfaces for every class.** `FooService` plus `FooServiceImpl` with no second implementation adds a file without a seam anyone uses. Fix: extract the interface when a second implementation or a fake is needed.
- **Logic-heavy default methods.** Defaults can't hold fields, so complex ones end up calling many abstract getters. Fix: that is an abstract class in disguise; use one.
- **Constant interfaces.** Implementing an interface just to inherit constants pollutes the type's API. Fix: use a final class with static constants or an enum.
- **Naming after implementations.** `IPlayable` or `PlayableInterface` adds noise. Fix: use a plain capability or role name.
- **Forgetting that adding an abstract method is a breaking change.** Fix: add a default implementation, or introduce a new sub-interface.

## Interview questions

**Q: What is the difference between an interface and an abstract class?**
An interface defines a contract with no instance state and a class may implement many. An abstract class can hold fields and constructors and provide partial implementation, but a class can extend only one. Use interfaces for capabilities, abstract classes for a shared skeleton with state.

**Q: Why were default methods added in Java 8?**
To evolve existing interfaces without breaking implementers. The main driver was adding methods like `forEach`, `stream` and `removeIf` to collection interfaces that countless classes already implemented.

**Q: How do you resolve two default methods with the same signature?**
The implementing class must override the method. Inside it, it can delegate to one or both with `InterfaceA.super.method()`.

**Q: What is a functional interface?**
An interface with exactly one abstract method, which can be implemented by a lambda or method reference. Default and static methods don't count. `@FunctionalInterface` makes the compiler enforce the rule.

**Q: What is a marker interface, and is it still useful?**
An interface with no methods that tags a type, such as `Serializable`, `Cloneable` or `RandomAccess`. Annotations cover many marker uses today, but a marker interface is still a real type, so it can be checked at compile time and used in method signatures.

**Q: Can an interface have private methods?**
Not in Java 8: every interface method is implicitly `public`. To share helper logic between default methods without publishing it, move it to a static method of a package-private helper class in the same package. (Java 9 later added private interface methods for exactly this.)

**Q: Are static interface methods inherited by implementing classes?**
No. You must call them through the interface name, such as `Comparator.naturalOrder()`. This avoids conflicts when a class implements several interfaces with same-named static methods.

**Q: Follow-up: can a default method in an interface override `toString()` or `equals()`?**
No, it is a compile error. Any class already inherits those methods from `Object`, and class methods always win over defaults, so such a default could never run. Put that behaviour in the implementing class or an abstract base class.

**Q: Follow-up: you need to add `pause()` to `Playable`, which 40 classes implement. What are your options?**
Adding an abstract method breaks all 40. You can add a default that does something sensible, accepting that radio stations inherit it; or better, create a separate `Pausable` interface for sources that can really pause, so callers check for that capability. The second keeps contracts honest.

## Practice

Build a cache layer for a food delivery app's restaurant menus. Define a `Cache<K, V>` interface with `Optional<V> get(K key)`, `void put(K key, V value)` and `int size()`. Implement `LruCache` with a fixed capacity that evicts the least recently used entry, and a `CountingCache` that wraps *any* `Cache` and counts hits and misses. The calling code must only use the `Cache` type.

**Hint:** `LinkedHashMap` with `accessOrder = true` and an overridden `removeEldestEntry` gives you LRU in a few lines.

<details>
<summary>Show solution</summary>

`LruCache` and `CountingCache` both implement the same contract, so the counting wrapper can sit in front of any cache, including a future Redis-backed one. The client code depends only on `Cache`.

```java
import java.util.*;

interface Cache<K, V> {
    Optional<V> get(K key);
    void put(K key, V value);
    int size();
}

class LruCache<K, V> implements Cache<K, V> {
    private final Map<K, V> map;

    LruCache(int capacity) {
        this.map = new LinkedHashMap<K, V>(16, 0.75f, true) {   // Java 8: no diamond on anonymous classes
            @Override protected boolean removeEldestEntry(Map.Entry<K, V> eldest) { return size() > capacity; }
        };
    }

    public Optional<V> get(K key) { return Optional.ofNullable(map.get(key)); }
    public void put(K key, V value) { map.put(key, value); }
    public int size() { return map.size(); }
}

class CountingCache<K, V> implements Cache<K, V> {
    private final Cache<K, V> inner;
    private int hits, misses;

    CountingCache(Cache<K, V> inner) { this.inner = inner; }

    public Optional<V> get(K key) {
        Optional<V> v = inner.get(key);
        if (v.isPresent()) hits++; else misses++;
        return v;
    }
    public void put(K key, V value) { inner.put(key, value); }
    public int size() { return inner.size(); }
    String stats() { return "hits=" + hits + " misses=" + misses; }
}

public class Main {
    static String menu(Cache<String, String> cache, String restaurant) {
        return cache.get(restaurant).orElseGet(() -> {
            String loaded = restaurant + "-menu";
            cache.put(restaurant, loaded);
            return loaded + " (loaded)";
        });
    }

    public static void main(String[] args) {
        CountingCache<String, String> cache = new CountingCache<>(new LruCache<>(2));
        for (String r : Arrays.asList("dosa-hut", "pizza-co", "dosa-hut", "wok-n-roll", "pizza-co", "wok-n-roll")) {
            System.out.println(r + " -> " + menu(cache, r));
        }
        System.out.println("size=" + cache.size() + " " + cache.stats());
    }
}
```

```output
dosa-hut -> dosa-hut-menu (loaded)
pizza-co -> pizza-co-menu (loaded)
dosa-hut -> dosa-hut-menu
wok-n-roll -> wok-n-roll-menu (loaded)
pizza-co -> pizza-co-menu (loaded)
wok-n-roll -> wok-n-roll-menu
size=2 hits=2 misses=4
```

Loading `wok-n-roll` evicted `pizza-co`, the least recently used entry, because `dosa-hut` had just been read; reloading `pizza-co` then evicted `dosa-hut`, leaving `wok-n-roll` and `pizza-co` in the cache.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Purpose | A contract of capabilities, many per class |
| No state | No instance fields or constructors |
| Defaults | Java 8, for evolving interfaces; cannot override `Object` methods |
| Conflict | Override and pick with `X.super.m()` |
| Static methods | Called on the interface name, not inherited |
| Functional | One abstract method, works with lambdas |
| Size | Small and role-focused (ISP) |
| Changes | Adding an abstract method breaks implementers |

## Quiz

```quiz
[
  {"q": "In Java 8, which can an interface NOT declare?", "options": ["A default method", "A constant", "A static method", "An instance field that each implementer gets a copy of"], "answer": 3, "why": "Interfaces can only declare constants, never per-instance fields."},
  {"q": "A class implements A and B, which both have default void describe(). What must it do?", "options": ["Nothing; A wins because it is listed first", "Override describe() and optionally call A.super.describe()", "Remove one interface", "Mark describe() final"], "answer": 1, "why": "The compiler rejects ambiguous defaults until the class provides its own override."},
  {"q": "Why give RadioStation only Playable instead of a big MediaSource interface?", "options": ["So it is never forced to fake operations like seek", "Because interfaces must have one method", "To make it faster", "Because Java forbids implementing more than one interface"], "answer": 0, "why": "Small capability interfaces let classes implement only what they can genuinely support."},
  {"q": "An interface declares `default String toString() { return \"x\"; }`. What happens?", "options": ["Implementers print x", "It compiles but is never called", "Compile error", "Only lambdas use it"], "answer": 2, "why": "Default methods may not override public methods of Object, because class methods would always win."},
  {"q": "Interface Discount has `static Discount none()`. A class FlatDiscount implements Discount. Which call compiles?", "options": ["FlatDiscount.none()", "Discount.none()", "new FlatDiscount().none()", "super.none()"], "answer": 1, "why": "Static interface methods are not inherited and must be called through the interface name."}
]
```
