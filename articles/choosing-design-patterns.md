---
title: Choosing Design Patterns
importance: High
minutes: 19
summary: How to pick design patterns from the forces in a problem rather than from memory, with a force-to-pattern table and a movie ticket booking example.
---

> **In one line:** Choosing design patterns means spotting a recurring force in your problem, such as varying behaviour, many listeners or complex construction, and applying the pattern that resolves that force, and only that one.

> **Analogy:** A doctor does not prescribe from a list of favourite medicines; they examine the symptoms first, then pick the treatment that targets them, and they say why. Patterns are the medicines and forces are the symptoms. Where the analogy breaks: in software, "no treatment" (plain code) is very often the right prescription.

You are designing movie ticket booking. Pricing differs on weekends and for premium rows, and the business adds new pricing schemes every quarter. When a booking is confirmed, the user gets an email, the loyalty programme adds points and analytics records the sale, and next month someone will want an SMS too. Two users click the same seat within a second. Weak candidates respond by listing the patterns they know: "Singleton, Factory, Builder, Observer, Strategy." The interviewer asks "why Builder?" and gets silence. Strong candidates work the other way round: they name the force first, and the pattern follows.

## The idea

A design pattern is a named, reusable solution to a recurring design problem (see [what are design patterns](#what-are-design-patterns)). Each pattern exists to resolve a specific **force**: a tension between something that varies and something that should stay stable. If you cannot name the force in your problem, you do not need the pattern.

### Force-to-pattern table

| Force you notice in the requirements | Candidate pattern | Telltale phrase |
|---|---|---|
| One algorithm, several interchangeable variants | [Strategy](#strategy) | "pricing differs by...", "we may add new ways to..." |
| Several parties must react when something happens | [Observer](#observer) | "notify", "also update", "when X happens, Y and Z should..." |
| Behaviour of every operation depends on current state | [State](#state) | "only when", "after it is", lifecycle words |
| The type to create depends on input or config | Simple factory or [Factory Method](#factory-method) | "depending on the type, create..." |
| Many optional parameters when constructing | [Builder](#builder) | "optional", "can also set..." |
| Add responsibilities in layers | [Decorator](#decorator) | "on top of", "plus", "wrap" |
| Integrate an incompatible external API | Adapter | "third-party", "vendor SDK" |
| A request passes through a series of checks | Chain of Responsibility | "validate, then authorise, then..." |
| Undo, queue, retry or log operations | Command | "undo", "retry later", "audit trail" |
| Exactly one shared instance is truly required | [Singleton](#singleton) | rarely genuine; prefer dependency injection |

### A three-step selection process

1. **Find the forces.** Read the clarified requirements and mark phrases that imply variation, reaction, lifecycle or construction complexity.
2. **Match and check fit.** For each force, pick the simplest option that resolves it. Ask: would a plain method, an `if`, or an enum be enough? If yes, skip the pattern.
3. **Justify in one sentence.** "Strategy for pricing, because new schemes arrive every quarter and must not touch booking code." If you cannot write that sentence, drop the pattern.

> **Interview tip:** Rejecting a pattern out loud earns as much credit as using one. "I considered Builder, but `Show` has four required fields and no optional ones, so a constructor is clearer" shows judgement that a list of pattern names never can.

### Confusable pairs interviewers probe

Several patterns have nearly identical class diagrams. What separates them is **intent**, and interviewers like to ask about it.

- **Strategy vs State.** Both delegate to an interface. In Strategy the client picks the algorithm and it rarely changes; in State the object switches its own state object as events happen, and each state decides the next one.
- **Decorator vs Proxy.** Both wrap an object with the same interface. Decorator adds behaviour (a surcharge, compression); Proxy controls access (lazy loading, caching, permission checks).
- **Simple factory vs Factory Method vs Abstract Factory.** A static `PricingStrategy.forDay(day)` method is a simple factory, a useful idiom but not a GoF pattern. Factory Method lets a subclass decide which product to create. Abstract Factory creates families of related objects that must match.
- **Observer vs a message queue.** An in-process observer list is synchronous unless you make it otherwise. A queue (Kafka, RabbitMQ) gives durability and retries across processes. In an interview, design the observer interface and mention the queue as the production version.

### Not every problem is a pattern problem

Seat double-booking is a **concurrency** problem, not a design pattern problem. The fix is an atomic check-and-hold: a lock, a `synchronized` method, or a unique database constraint on (show, seat). Seat search is an algorithm problem. Fare storage is a data problem. Recognising when a pattern does not apply is as important as knowing the patterns; see [when not to use design patterns](#when-not-to-use-design-patterns).

> **Watch out:** Singleton is the pattern most often chosen for the wrong reason ("there is only one `BookingService`"). Having one instance is a wiring decision, which a DI container or `main` already makes. A classic Singleton adds hidden global state and makes tests share data.

### Applying it to movie booking

| Requirement | Force | Decision |
|---|---|---|
| Weekend and premium-row pricing; new schemes each quarter | Interchangeable algorithm | Strategy: `PricingStrategy` |
| Pick pricing by day of the week | Creation depends on input | One static factory method, not a factory hierarchy |
| Email, loyalty, analytics on confirmation; more later | Many reactions to one event | Observer: `BookingListener` |
| Two users click the same seat | Concurrent access | Atomic `hold`, not a pattern |
| A show has a movie, screen, time and pricing | Four required fields, none optional | Plain constructor, not Builder |
| Seat states: free, held, sold | Small fixed lifecycle, little per-state behaviour | Map and set for now; State pattern only if holds gain expiry rules and more transitions |

The last three rows matter most. They show the interviewer that you choose patterns, not collect them.

## How it works in code

### Before: string switches and hard-wired reactions

```java
import java.util.*;

// BEFORE: pricing chosen by a string, reactions hard-coded inside booking.
class BookingService {
    private final Set<String> sold = new HashSet<>();

    String book(String user, List<String> seats, String pricingType) {
        for (String s : seats) if (sold.contains(s)) return user + ": seat " + s + " taken";
        int amount = 0;
        for (String s : seats) {
            int price = s.startsWith("A") ? 300 : 200;
            switch (pricingType) {
                case "WEEKEND": price += 50; break;
                case "STUDENT": price -= 40; break;
                default: break;                       // typos fall through silently
            }
            amount += price;
        }
        sold.addAll(seats);
        System.out.println("  email to " + user + ": " + seats + " for " + amount);
        System.out.println("  loyalty: +" + amount / 10 + " points for " + user);
        return user + " booked " + seats;
    }
}

public class Main {
    public static void main(String[] args) {
        BookingService service = new BookingService();
        System.out.println(service.book("ana", Arrays.asList("A1", "A2"), "WEEKEND"));
        System.out.println(service.book("raj", Arrays.asList("B5"), "WEEKNED"));
        System.out.println(service.book("li", Arrays.asList("A2"), "STUDENT"));
    }
}
```

```output
  email to ana: [A1, A2] for 700
  loyalty: +70 points for ana
ana booked [A1, A2]
  email to raj: [B5] for 200
  loyalty: +20 points for raj
raj booked [B5]
li: seat A2 taken
```

Look at the second request: `"WEEKNED"` is a typo, and Raj was charged the weekday price of 200 on a weekend without any error. Every new pricing scheme edits this `switch`, every new reaction (SMS, analytics) edits `book`, and the email and loyalty calls run inside the booking logic, so one slow email server slows every booking. There is also no hold step: in a real system with threads, the check loop and `sold.addAll` are a check-then-act race, and two users could both pass the check for the same seat.

### After: one pattern per named force

```java
import java.time.DayOfWeek;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

// Strategy: pricing varies and new schemes arrive every quarter.
interface PricingStrategy {
    int price(String seat);
    static PricingStrategy forDay(DayOfWeek day) {           // simple factory, not a hierarchy
        PricingStrategy standard = new StandardPricing();
        return day.getValue() >= 6 ? new WeekendPricing(standard, 50) : standard;
    }
}
class StandardPricing implements PricingStrategy {
    public int price(String seat) { return seat.startsWith("A") ? 300 : 200; }   // row A is premium
}
final class WeekendPricing implements PricingStrategy {       // decorates another strategy
    private final PricingStrategy base;
    private final int surcharge;
    WeekendPricing(PricingStrategy base, int surcharge) { this.base = base; this.surcharge = surcharge; }
    public int price(String seat) { return base.price(seat) + surcharge; }
}

// Observer: several parties react to a confirmed booking, and the list grows.
interface BookingListener { void onBooked(String user, List<String> seats, int amount); }

class Show {
    private final PricingStrategy pricing;
    private final Map<String, String> holds = new HashMap<>();     // seat -> user
    private final Set<String> sold = new HashSet<>();
    private final List<BookingListener> listeners = new CopyOnWriteArrayList<>();
    Show(PricingStrategy pricing) { this.pricing = pricing; }
    void subscribe(BookingListener l) { listeners.add(l); }

    // Concurrency, not a pattern: check-and-hold is atomic.
    synchronized boolean hold(String user, List<String> seats) {
        for (String s : seats) if (sold.contains(s) || holds.containsKey(s)) return false;
        seats.forEach(s -> holds.put(s, user));
        return true;
    }
    void confirm(String user, List<String> seats) {
        int amount = 0;
        synchronized (this) {
            for (String s : seats)
                if (!user.equals(holds.get(s))) throw new IllegalStateException(s + " not held by " + user);
            for (String s : seats) { holds.remove(s); sold.add(s); amount += pricing.price(s); }
        }
        for (BookingListener l : listeners) l.onBooked(user, seats, amount);   // outside the lock
    }
}

public class Main {
    public static void main(String[] args) {
        Show show = new Show(PricingStrategy.forDay(DayOfWeek.SATURDAY));
        show.subscribe((u, seats, amt) -> System.out.println("  email to " + u + ": " + seats + " for " + amt));
        show.subscribe((u, seats, amt) -> System.out.println("  loyalty: +" + amt / 10 + " points for " + u));

        System.out.println("ana holds A1,A2: " + show.hold("ana", Arrays.asList("A1", "A2")));
        System.out.println("raj holds A2,A3: " + show.hold("raj", Arrays.asList("A2", "A3")));
        System.out.println("raj holds B5: " + show.hold("raj", Arrays.asList("B5")));
        show.confirm("ana", Arrays.asList("A1", "A2"));
        show.confirm("raj", Arrays.asList("B5"));
        try {
            show.confirm("li", Arrays.asList("A3"));
        } catch (IllegalStateException e) {
            System.out.println("rejected: " + e.getMessage());
        }
        System.out.println("Tuesday B5 price: " + PricingStrategy.forDay(DayOfWeek.TUESDAY).price("B5"));
    }
}
```

```output
ana holds A1,A2: true
raj holds A2,A3: false
raj holds B5: true
  email to ana: [A1, A2] for 700
  loyalty: +70 points for ana
  email to raj: [B5] for 250
  loyalty: +25 points for raj
rejected: A3 not held by li
Tuesday B5 price: 200
```

Raj's request for A2 and A3 fails as a whole, and nothing is partly held, because `hold` checks every seat before reserving any. Weekend pricing adds 50 per seat, so two premium seats cost 700. A pricing typo is now impossible: the only way to get a strategy is through a type, and `forDay` takes a `DayOfWeek` enum. Adding SMS is one more `subscribe` call; adding a "student Tuesday" scheme is one more `PricingStrategy`. Neither touches `Show`.

> **Key insight:** Each pattern here maps to exactly one sentence of the requirements, and the concurrency fix maps to none. That one-to-one mapping is what interviewers look for. If you have a pattern with no requirement sentence behind it, remove it.

Two production notes worth saying aloud. First, listeners now run after the lock is released, so a slow email server cannot block other users' holds; in production the listener would publish to a queue, so a failed email can be retried without undoing the booking. Second, holds need an expiry (say ten minutes). When that arrives, seats gain real transitions (free, held, expired, sold) with per-state rules, and that is the moment the State pattern starts to earn its cost.

## Diagram

```mermaid
classDiagram
    class Show {
        -PricingStrategy pricing
        -List listeners
        +subscribe(listener)
        +hold(user, seats) boolean
        +confirm(user, seats)
    }
    class PricingStrategy {
        <<interface>>
        +price(seat) int
        +forDay(day)$ PricingStrategy
    }
    class StandardPricing
    class WeekendPricing {
        -PricingStrategy base
        -int surcharge
    }
    class BookingListener {
        <<interface>>
        +onBooked(user, seats, amount)
    }
    Show --> PricingStrategy : prices with
    Show o-- BookingListener : notifies
    PricingStrategy <|.. StandardPricing
    PricingStrategy <|.. WeekendPricing
    WeekendPricing --> PricingStrategy : base
```

`Show` holds one pricing strategy and a list of listeners; `forDay` is the static factory that picks the strategy, and the email and loyalty listeners are lambdas, so they have no named classes.

## When to use it and when not to

| Reach for a pattern when | Stay with plain code when |
|---|---|
| A variant is already required and more are expected | Only one variant exists and none is planned |
| Several unrelated parties react to one event | Exactly one caller needs the result; just call it |
| Each operation behaves differently per lifecycle state | The lifecycle is three states with a simple transition check; use an enum |
| You can name the force in one sentence | The main benefit is "it looks professional" |
| The interviewer's follow-ups target that area | The problem is really about concurrency, data or algorithms |

Each pattern adds types and indirection in exchange for cheap change in one direction. Strategy costs an interface and a class per variant; it pays off at the second variant. Observer costs an interface and makes the flow harder to trace in a debugger, because callers no longer see who reacts; it pays off once reactions are owned by different teams. Pick the wrong one, or one for a change that never comes, and you keep the cost without the benefit. See [pattern selection guidelines](#pattern-selection-guidelines).

## Real-world usage

- **Strategy**: `java.util.Comparator` passed to `List.sort` or `TreeMap`; `java.util.concurrent.ThreadPoolExecutor` with an interchangeable `RejectedExecutionHandler` (`AbortPolicy`, `CallerRunsPolicy`, `DiscardPolicy`).
- **Observer**: in the JDK, `java.beans.PropertyChangeSupport` with `PropertyChangeListener`, and Swing's listener interfaces such as `ActionListener`. `java.util.Observer` and `Observable` also exist in Java 8, but they force you to extend a class and were deprecated in later versions.
- **Builder**: `StringBuilder`, `java.util.stream.Stream.builder()` and `Locale.Builder` (Java 7), for building a value step by step or with many optional parts.
- **Decorator**: `java.io` streams, such as `new BufferedInputStream(new FileInputStream(file))`, and `Collections.unmodifiableList` wrapping another list.
- **Simple factory**: static methods like `Collections.unmodifiableList`, `EnumSet.of` and `Executors.newFixedThreadPool`, which hide the concrete class they return.
- **Chain of Responsibility**: `java.util.logging`, where a `Logger` handles a record with its own handlers and then passes it to its parent logger (unless `setUseParentHandlers(false)`), and `ClassLoader` delegation, where each loader asks its parent before trying itself.

## In an LLD interview

- **Vending machine**: behaviour of `insertCoin` and `select` depends on whether the machine is idle, has money or is sold out, which is the classic State force. Payment methods (cash, card) may add a Strategy.
- **Parking lot**: fee calculation is Strategy; spot allocation (nearest, by size) is another Strategy; "notify the display board when a spot frees up" is Observer. Builder and Singleton are usually not justified.
- **Logger**: log levels passing a message along suggest Chain of Responsibility, output targets (console, file) are Strategy or Observer, and formatting layers are Decorator. A classic trap is making the logger a Singleton when DI would do.

**What to say:** "Let me map patterns to requirements. Pricing changes every quarter, so pricing is a Strategy chosen per show. Confirmation triggers email, loyalty and analytics, and more will come, so that's an Observer, and in production I'd publish to a queue. Double booking is a concurrency issue, so I'll make check-and-hold atomic instead of reaching for a pattern. I considered Builder for `Show`, but every field is required, so a constructor is enough."

**Red flags interviewers notice:**

- Announcing a list of patterns before describing the problem.
- Singleton for every service "because there is only one".
- Claiming a pattern solves concurrency, such as "Observer will prevent double booking".
- Being unable to say what a pattern costs, or when you would remove it.

## Common mistakes

- **Pattern-first design.** Listing patterns, then forcing them in. Fix: write the force sentence first; no sentence, no pattern.
- **Singleton for reachability.** Fix: create one instance in `main` or the DI container and pass it in.
- **Builder for two or three required fields.** Fix: use a constructor (with final fields); keep Builder for many optional parameters.
- **Solving concurrency with a pattern.** Fix: atomic check-and-hold with a lock or a database unique constraint.
- **Full State pattern for a trivial lifecycle.** Fix: an enum plus a transition check until states gain distinct behaviour.
- **Calling observers inside a critical section.** One slow listener then blocks the core operation. Fix: notify after releasing the lock, or publish to a queue.
- **Confusing look-alike patterns.** Calling a wrapper that adds a surcharge a "proxy". Fix: name patterns by intent, not by class shape.

## Interview questions

**Q: How do you decide which design pattern to use?**
Start from the requirements, not the catalogue. Identify forces such as interchangeable algorithms, multiple reactions to one event or lifecycle-dependent behaviour, then pick the simplest option that resolves each force. If you cannot justify it in one sentence tied to a requirement, leave it out.

**Q: Why Strategy for pricing in a movie booking system?**
Pricing has several interchangeable variants (standard, weekend, premium rows, promotions) and new ones are added regularly. Strategy makes each scheme its own class chosen per show, so adding one does not touch booking code, and each scheme can be tested alone.

**Q: Why Observer for post-booking actions?**
Confirmation triggers several independent reactions and the list grows over time. Observer lets `Show` publish one event without knowing who consumes it. In production the same idea usually becomes a message queue or an in-process event bus with its own executor, which add retries and isolation.

**Q: Is Singleton a good choice for a `BookingService`?**
Usually not. You often want exactly one instance, but a DI container or manual wiring in `main` gives you that without global state, and the service stays easy to replace with a fake in tests. A classic Singleton hides dependencies and shares state between tests.

**Q: What pattern prevents double booking?**
None by itself. Double booking is a concurrency problem solved by making check-and-hold atomic, for example with a `synchronized` method, a per-show lock, or a unique database constraint on (show, seat). Patterns organise code; they do not provide atomicity.

**Q: What is the difference between Strategy and State when the class diagrams look the same?**
Intent and who switches. In Strategy the client chooses an algorithm, usually once, and the strategies do not know about each other. In State the context changes its own state object as events occur, and each state decides the transition to the next.

**Q: Follow-up: the interviewer says pricing now depends on both the day and the seat row and a promo code. Does Strategy still work?**
Yes, but the interface needs a richer input: pass a small context such as an immutable `PriceRequest` object with seat, show time and promo code, rather than adding parameters one by one. Combining rules (weekend surcharge plus promo discount) is then done by wrapping strategies, which is the Decorator pattern working alongside Strategy.

**Q: Follow-up: one of your listeners, the email sender, throws an exception. What happens to the booking?**
In the code above the seats are already sold when listeners run, so the booking stands, but the exception would stop later listeners from running. Fix it by catching per listener and logging, or better, by publishing the event to a queue so each consumer retries independently. A related rule: publish the event only after the booking is durably saved (for example after the JDBC transaction commits), so listeners never react to a booking that was rolled back.

**Q: How many patterns should a 45-minute LLD solution use?**
There is no target. Most good solutions use one to three, each clearly justified. Six patterns in a parking lot usually signals pattern-driven design rather than problem-driven design.

## Practice

Design the core of a vending machine. A customer inserts coins, selects a product, and gets the product plus change. Selecting before inserting money must be refused, inserting coins when the machine is sold out must be refused and the coins returned, and the machine becomes sold out when the last item goes. The product manager mentions card payments "maybe next year". Pick the pattern or patterns you would use, justify each in one sentence, name at least one you rejected, and implement the core.

**Hint:** Ask which force shows up in every operation: does `insert` or `select` behave differently depending on what has happened before?

<details>
<summary>Show solution</summary>

Every operation's behaviour depends on the machine's current lifecycle state, so this is the State pattern; in Java an enum whose constants override abstract methods is a compact, idiomatic way to write it, and each state returns the next state. Card payments are only a "maybe", so no payment Strategy yet (YAGNI); Singleton and Builder are rejected because nothing needs global access and the machine has no optional construction parameters.

```java
import java.util.*;

enum MachineState {
    IDLE {
        MachineState insert(VendingMachine m, int coins) { m.addCredit(coins); return HAS_MONEY; }
        MachineState select(VendingMachine m, String item) { m.say("insert money first"); return this; }
    },
    HAS_MONEY {
        MachineState insert(VendingMachine m, int coins) { m.addCredit(coins); return this; }
        MachineState select(VendingMachine m, String item) {
            if (!m.inStock(item)) { m.say(item + " unavailable"); return this; }
            if (m.credit() < m.price(item)) { m.say("need " + (m.price(item) - m.credit()) + " more"); return this; }
            m.dispense(item);
            return m.anyStock() ? IDLE : SOLD_OUT;
        }
    },
    SOLD_OUT {
        MachineState insert(VendingMachine m, int coins) { m.say("sold out, returning " + coins); return this; }
        MachineState select(VendingMachine m, String item) { m.say("sold out"); return this; }
    };
    abstract MachineState insert(VendingMachine m, int coins);
    abstract MachineState select(VendingMachine m, String item);
}

class VendingMachine {
    private final Map<String, Integer> prices = new HashMap<>();
    private final Map<String, Integer> stock = new LinkedHashMap<>();
    private MachineState state = MachineState.IDLE;
    private int credit;

    void load(String item, int price, int count) { prices.put(item, price); stock.put(item, count); }
    void insert(int coins) { state = state.insert(this, coins); report(); }
    void select(String item) { state = state.select(this, item); report(); }

    void addCredit(int coins) { credit += coins; }
    int credit() { return credit; }
    int price(String item) { return prices.get(item); }
    boolean inStock(String item) { return stock.getOrDefault(item, 0) > 0; }
    boolean anyStock() { return stock.values().stream().anyMatch(n -> n > 0); }
    void dispense(String item) {
        stock.merge(item, -1, Integer::sum);
        say("dispensed " + item + ", change " + (credit - price(item)));
        credit = 0;
    }
    void say(String msg) { System.out.println("  " + msg); }
    private void report() { System.out.println("[" + state + ", credit " + credit + "]"); }
}

public class Main {
    public static void main(String[] args) {
        VendingMachine vm = new VendingMachine();
        vm.load("chips", 30, 1);
        vm.load("soda", 45, 1);
        vm.select("chips");
        vm.insert(20);
        vm.select("chips");
        vm.insert(20);
        vm.select("chips");
        vm.insert(50);
        vm.select("soda");
        vm.insert(10);
    }
}
```

```output
  insert money first
[IDLE, credit 0]
[HAS_MONEY, credit 20]
  need 10 more
[HAS_MONEY, credit 20]
[HAS_MONEY, credit 40]
  dispensed chips, change 10
[IDLE, credit 0]
[HAS_MONEY, credit 50]
  dispensed soda, change 5
[SOLD_OUT, credit 0]
  sold out, returning 10
[SOLD_OUT, credit 0]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Direction | Force first, pattern second |
| Strategy | Interchangeable algorithms, such as pricing |
| Observer | Many reactions to one event; a queue in production |
| State | Every operation depends on the lifecycle state |
| Builder | Only with many optional parameters |
| Look-alikes | Strategy vs State, Decorator vs Proxy: name by intent |
| Concurrency | Locks and constraints, not patterns |
| Justify | One sentence tied to a requirement; usually one to three patterns |

## Quiz

```quiz
[
  {"q": "\"When an order ships, notify the customer, update inventory and log analytics, and more consumers will be added.\" Which pattern fits?", "options": ["Builder", "Singleton", "Observer", "Adapter"], "answer": 2, "why": "Several independent parties reacting to one event is the force Observer resolves."},
  {"q": "Two users can click the same seat at once. What is the right fix?", "options": ["Make the check and hold atomic with a lock or a database constraint", "Use the Strategy pattern", "Use a Builder for seats", "Make Show a Singleton"], "answer": 0, "why": "This is a concurrency problem; atomicity, not a pattern, prevents double booking."},
  {"q": "A Show has four required fields and no optional ones. Should you use Builder?", "options": ["Yes, always for domain objects", "Yes, because it has more than three fields", "Only if it is immutable", "No, a plain constructor is clearer"], "answer": 3, "why": "Builder pays off with many optional parameters; with only required ones it adds ceremony."},
  {"q": "A class wraps a PricingStrategy and adds 50 to every price, keeping the same interface. Which pattern is this, by intent?", "options": ["Proxy", "Decorator", "Adapter", "Facade"], "answer": 1, "why": "It adds behaviour while keeping the interface, which is Decorator; a Proxy would control access instead."},
  {"q": "In which case is the State pattern justified rather than an enum with an if check?", "options": ["When each operation behaves differently depending on the current state and states decide the next transition", "Whenever an object has a status field", "When there are exactly two states", "When the object must be a Singleton"], "answer": 0, "why": "State pays off when behaviour, not just a label, varies per state across several operations."}
]
```
