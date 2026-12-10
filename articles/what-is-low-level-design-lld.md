---
title: What is Low Level Design (LLD)?
importance: High
minutes: 17
summary: What low level design means, what decisions it covers, and how a food delivery order flow turns from tangled code into clear classes.
---

> **In one line:** Low level design is the step where you decide the classes, their responsibilities, how they talk to each other, and the rules they enforce, so a feature can be written, tested and changed safely.

> **Analogy:** If high level design is the architect's site plan (which buildings, where the roads and water lines go), low level design is the floor plan of one building: which room is the kitchen, where the doors open, which walls carry load. The analogy breaks down in one place: walls are expensive to move, while good LLD is judged precisely by how cheaply you can move things later.

Picture a food delivery app. A customer picks dishes from a restaurant, the restaurant accepts, a rider is assigned, and the order moves through "placed", "preparing", "picked up" and "delivered". A first version often lives in one long method that reads maps of strings, checks status with `if` chains, and calculates the bill inline. It works for the demo. Then the product team asks for a packaging fee, a "cancel before preparing" rule and a new way to assign riders, and every change risks breaking the rest. Low level design is the discipline of shaping that code before it hardens.

## The idea

Low level design (LLD) sits between "what boxes and services does the system have" and "the actual lines of code". It works at the scale of a single service, module or library, and it answers concrete questions about that code.

### The decisions LLD makes

- **Entities:** which real-world things become classes (`Order`, `MenuItem`, `Rider`), and which are just values (a price, a quantity)?
- **Responsibilities:** which class owns which rule? Who calculates the total? Who decides whether an order can be cancelled?
- **Relationships:** does an `Order` own its lines ([Composition](#composition)) or merely refer to a `Restaurant` ([Association](#association))?
- **Interfaces and variation points:** where will behaviour vary, so that it should sit behind an interface (for example, a rider assignment policy)?
- **State and invariants:** what are the valid states and transitions, and where is each invariant (a rule that must always hold, such as "total is never negative") enforced?
- **Data structures and algorithms:** a list, a map keyed by id, a priority queue of riders by distance?
- **Errors and concurrency:** what happens on invalid input, and what if two threads touch the same object at once?

The output is usually a class diagram, one or two sequence diagrams for the main flows, method signatures, and, in interviews, working code.

| Level | Typical question | Artifacts |
|---|---|---|
| Requirements | What must the feature do? | Use cases, constraints |
| High level design | Which services, databases, queues? | Component diagram, data flow |
| Low level design | Which classes, methods, states, patterns? | Class diagram, sequence diagram, code |
| Implementation | How is each method written? | Source code, tests |

The boundary between levels is not a wall. Choosing a priority queue for rider lookup is an LLD decision, yet it is driven by an HLD fact (how many riders a city has). The difference from HLD is explained in depth in [LLD vs HLD](#lld-vs-hld).

### What good LLD looks like

A good low level design has a few recognisable properties:

1. **Each class has one clear reason to change.** Pricing rules live in one place, status rules in another.
2. **Invalid states are hard to reach.** You cannot mark an order delivered before it was picked up, because the class refuses. The type system and constructors do part of this work for free.
3. **Variation points are explicit.** If rider assignment is likely to change, it is an interface, not a hard-coded loop inside `Order`.
4. **It is testable.** Collaborators can be swapped in a unit test without a database or network.
5. **Names carry meaning.** A reader can guess what `order.cancel()` does without opening it.

> **Key insight:** LLD is mostly about deciding where each rule lives. Once every rule has exactly one home, most other qualities (testability, safe change, readable code) follow on their own.

### The toolbox

LLD is mostly built from object-oriented tools: [Encapsulation](#encapsulation) to protect rules behind methods, interfaces to isolate variation, and principles such as SOLID to keep classes small and focused. Design patterns like [Strategy](#strategy) are named solutions you reach for once you have spotted a specific kind of change; they are tools, not goals. Functional techniques (immutable value objects, pure functions, streams) belong in the toolbox too, especially for calculations.

### Terms interviewers expect you to use precisely

| Term | Meaning in LLD |
|---|---|
| Responsibility | A piece of knowledge or a decision a class owns |
| Invariant | A condition that must hold after every public method call |
| Variation point | A place where behaviour is expected to differ or change |
| Coupling | How much one class depends on the details of another |
| Cohesion | How closely the parts inside one class belong together |
| Contract | The promise a method or interface makes: inputs, outputs, errors |

> **Interview tip:** Before drawing any class, say the use cases out loud ("customer places order, restaurant accepts, rider picks up, customer cancels before preparing"). Interviewers grade whether your classes follow from requirements, and saying them first proves it.

### What LLD is not

It is not choosing between Kafka and RabbitMQ, sizing a database cluster, or drawing load balancers; that is high level design. It is also not "write any code that passes": a machine coding round asks for working code, but the evaluator still reads it for the LLD qualities above. And it is not pattern collection. A design with five patterns and muddled ownership is worse than a design with none and clear ownership.

## How it works in code

First, the "everything in one place" version. Order data is a map of strings, the total is computed inline, and status is a free-form string anyone can overwrite.

```java
import java.util.*;

public class Main {
    static Map<String, Object> order = new HashMap<>();

    static void placeOrder(String restaurant, Map<String, Integer> items, Map<String, Integer> prices) {
        int total = 0;
        for (Map.Entry<String, Integer> e : items.entrySet()) total += prices.get(e.getKey()) * e.getValue();
        if (total < 200) total += 30; // small order fee, buried here
        order.put("restaurant", restaurant);
        order.put("total", total);
        order.put("status", "PLACED");
    }

    public static void main(String[] args) {
        Map<String, Integer> prices = new HashMap<>();
        prices.put("Paneer Roll", 120);
        prices.put("Lassi", 60);
        placeOrder("Spice Hub", Collections.singletonMap("Paneer Roll", 1), prices);
        System.out.println("Total: " + order.get("total"));
        order.put("status", "DELIVERED");   // nothing stops skipping states
        order.put("status", "PREPARING");   // or going backwards
        System.out.println("Status: " + order.get("status"));
        order.put("totl", 0);               // a typo silently adds a new key
        System.out.println("Keys: " + new TreeSet<>(order.keySet()));
    }
}
```

```output
Total: 150
Status: PREPARING
Keys: [restaurant, status, total, totl]
```

Nothing here is a syntax error, yet the design lets anyone put the order into nonsense states. The compiler cannot help because everything is an `Object` in a map.

Now the same feature after a short LLD pass. Pricing, state rules and rider assignment each have a home, and the assignment policy is an interface because the business has already said it will change.

```java
import java.util.*;

enum OrderStatus { PLACED, PREPARING, PICKED_UP, DELIVERED, CANCELLED }

final class MenuItem {
    private final String name;
    private final int price;
    MenuItem(String name, int price) { this.name = name; this.price = price; }
    String name() { return name; }
    int price() { return price; }
}

final class OrderLine {
    private final MenuItem item;
    private final int qty;
    OrderLine(MenuItem item, int qty) { this.item = item; this.qty = qty; }
    int amount() { return item.price() * qty; }
}

final class Rider {
    private final String name;
    private final int distanceMeters;
    Rider(String name, int distanceMeters) { this.name = name; this.distanceMeters = distanceMeters; }
    String name() { return name; }
    int distanceMeters() { return distanceMeters; }
}

interface RiderAssigner { Rider assign(List<Rider> available); }

class NearestRiderAssigner implements RiderAssigner {
    public Rider assign(List<Rider> available) {
        return available.stream().min(Comparator.comparingInt(Rider::distanceMeters))
                .orElseThrow(() -> new IllegalStateException("No rider available"));
    }
}

class Order {
    private static final int SMALL_ORDER_LIMIT = 200, SMALL_ORDER_FEE = 30;
    private final List<OrderLine> lines = new ArrayList<>();
    private OrderStatus status = OrderStatus.PLACED;
    private Rider rider;

    void add(MenuItem item, int qty) {
        if (qty <= 0) throw new IllegalArgumentException("Quantity must be positive");
        if (status != OrderStatus.PLACED) throw new IllegalStateException("Order locked");
        lines.add(new OrderLine(item, qty));
    }
    int total() {
        int sum = lines.stream().mapToInt(OrderLine::amount).sum();
        return sum < SMALL_ORDER_LIMIT ? sum + SMALL_ORDER_FEE : sum;
    }
    void startPreparing() { move(OrderStatus.PLACED, OrderStatus.PREPARING); }
    void pickUp(Rider r) {
        Objects.requireNonNull(r, "rider");
        move(OrderStatus.PREPARING, OrderStatus.PICKED_UP);
        rider = r;
    }
    void deliver() { move(OrderStatus.PICKED_UP, OrderStatus.DELIVERED); }
    void cancel() { move(OrderStatus.PLACED, OrderStatus.CANCELLED); }

    private void move(OrderStatus from, OrderStatus to) {
        if (status != from) throw new IllegalStateException(status + " -> " + to + " not allowed");
        status = to;
    }
    OrderStatus status() { return status; }
    Rider rider() { return rider; }
}

public class Main {
    public static void main(String[] args) {
        Order order = new Order();
        order.add(new MenuItem("Paneer Roll", 120), 1);
        System.out.println("Total: " + order.total());

        try { order.deliver(); } catch (IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }

        RiderAssigner assigner = new NearestRiderAssigner();
        order.startPreparing();
        order.pickUp(assigner.assign(Arrays.asList(new Rider("Asha", 900), new Rider("Ravi", 400))));
        order.deliver();
        System.out.println("Status: " + order.status() + ", rider: " + order.rider().name());

        try { order.cancel(); } catch (IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }
    }
}
```

```output
Total: 150
Rejected: PLACED -> DELIVERED not allowed
Status: DELIVERED, rider: Ravi
Rejected: DELIVERED -> CANCELLED not allowed
```

The code is longer, but each new requirement now has an obvious place to go. A packaging fee changes `total()`. A "least busy rider" policy is a new `RiderAssigner`. A new state is an enum value plus one transition method. That is what LLD buys you: changes become local.

> **Watch out:** The private `move(from, to)` helper is what makes the transitions safe. If you later add a public `setStatus()` "for convenience", every guarantee above disappears in one line.

## Diagram

```mermaid
classDiagram
    class Order {
        -status OrderStatus
        ~add(item, qty)
        ~total() int
        ~startPreparing()
        ~pickUp(rider)
        ~deliver()
        ~cancel()
    }
    class OrderStatus {
        <<enumeration>>
        PLACED
        PREPARING
        PICKED_UP
        DELIVERED
        CANCELLED
    }
    class OrderLine {
        ~amount() int
    }
    class MenuItem
    class Rider
    class RiderAssigner {
        <<interface>>
        +assign(available) Rider
    }
    class NearestRiderAssigner
    Order "1" *-- "many" OrderLine
    Order --> OrderStatus
    OrderLine --> MenuItem
    Order --> Rider
    RiderAssigner <|.. NearestRiderAssigner
    RiderAssigner ..> Rider
```

The order owns its lines and its status, refers to a rider, and rider selection is a swappable policy behind an interface.

## When to use it and when not to

| Invest in LLD when | Keep it light when |
|---|---|
| The code will live for months and be changed by several people | It is a one-off script or a throwaway prototype |
| Business rules are many and likely to change (pricing, states, permissions) | The logic is a straight data transformation with no rules |
| You need unit tests around rules | A single function of 30 lines covers the whole feature |
| Several variants of a behaviour already exist or are planned | Variation is speculative ("we might need X someday") |

The trade-off is upfront time and a few extra types against cheaper changes later. In the example, seven small types replaced one map, and in return a fee change touches one method instead of a hunt through the codebase. Over-designing is a real cost too: each needless interface is one more file to read and one more indirection to debug. See [YAGNI (You Aren't Gonna Need It)](#yagni-you-arent-gonna-need-it).

## Real-world usage

- **Java Collections Framework:** `List`, `Set` and `Map` are interfaces with several implementations (`ArrayList`, `LinkedList`, `HashMap`, `TreeMap`), a textbook separation of contract from implementation that lets callers switch data structures without rewriting code.
- **JDBC:** application code talks to `java.sql.Connection`, `PreparedStatement` and `ResultSet` interfaces, while each database vendor ships the implementing driver.
- **`java.util.concurrent.ExecutorService`:** separates "submit a task" from "how tasks are scheduled on threads", so the pool policy can change without touching callers.
- **`java.time`:** `LocalDate`, `Instant` and `Duration` are immutable value classes with static factories such as `LocalDate.of(...)`, a deliberate design choice made after the mutable `java.util.Date` caused years of bugs.
- **`java.util.logging`:** a `Logger` hands records to pluggable `Handler` subclasses (`ConsoleHandler`, `FileHandler`) that each use a `Formatter`, so where and how log lines are written can change without touching the code that logs.

## In an LLD interview

Almost every classic problem is an LLD exercise in disguise:

- **Parking lot:** the core decisions are whether `ParkingSpot` or `ParkingFloor` decides fit for a vehicle size, and whether pricing is a `PricingStrategy` interface because hourly and flat rates both exist.
- **Elevator system:** the key LLD choice is separating the `Elevator` (state: moving up, idle, doors open) from the `Scheduler` that picks which elevator answers a request.
- **Splitwise:** the interesting part is where split rules live (`EqualSplit`, `ExactSplit`, `PercentSplit`) and which class validates that shares add up to the expense total.

**What to say:** "Before I draw anything, let me list the main use cases and the entities they mention. Then I will assign each rule to the class that has the data for it, keep state transitions inside the entity, and put an interface only where the requirements say behaviour will vary. I will finish with the main flow as working code and show how one new requirement changes only one class."

**Red flags interviewers notice:**

- Jumping to a class diagram, or naming patterns, before clarifying requirements.
- One `Manager` or `Service` class containing every rule while entities are bags of getters and setters.
- Talking about sharding, caches and load balancers when the question is class design.
- Public setters for status fields, which shows the candidate has not thought about invariants.

## Common mistakes

- **Starting with patterns instead of requirements.** Naming "Factory, Observer, Singleton" before listing entities leads to a design that solves the wrong problem. Fix: list use cases and entities first, then look for variation.
- **Anemic classes plus one giant service.** Making `Order` a bag of getters and putting every rule in `OrderService` recreates the map-of-strings version with more files. Fix: move each rule next to the data it uses.
- **Exposing setters for state.** A public `setStatus()` lets callers skip transitions. Fix: expose intent-revealing methods like `deliver()` and keep the transition check private.
- **Ignoring invalid inputs.** Negative quantities, missing items and duplicate actions are part of the design. Fix: decide in each method what is rejected and with which exception.
- **Interfaces for everything.** An interface with one implementation and no expected variation is noise. Fix: add one where change is likely or a test needs a seam.
- **Confusing LLD with HLD.** Fix: when asked for class design, stay inside one service unless the interviewer widens the scope.

## Interview questions

**Q: What is low level design, in your own words?**
It is the design of a single module or service at the level of classes, interfaces, methods, data structures and their interactions. It decides who owns each rule and how behaviour can vary, so that the code is correct, readable and easy to extend.

**Q: What are the usual outputs of an LLD exercise?**
A list of entities and use cases, a class diagram with relationships, one or two sequence diagrams for the core flows, and the key method signatures. In most interviews you also write runnable code for the main flow.

**Q: How do you decide which class owns a rule?**
Put the rule next to the data it needs. The total depends on order lines, so `Order` computes it; the transition rules depend on the current status, so the order guards them. A rule that needs data from many places is a hint for a separate policy class.

**Q: Where do design patterns fit in LLD?**
They are known solutions to recurring design problems, used once you have identified a specific kind of change, such as interchangeable algorithms (Strategy) or state-dependent behaviour (State). They follow from the requirements, not the other way round.

**Q: How do you know a low level design is good?**
New requirements touch few classes, invalid states are rejected by the model itself, each class can be described in one sentence, and the core logic can be unit tested without infrastructure.

**Q: Is LLD only about object-oriented programming?**
No. OOP is the most common vocabulary in interviews, but LLD also covers data structures, error handling, concurrency and module boundaries. Functional styles can express the same decisions, especially for stateless calculations.

**Q: What is an invariant, and where should it be enforced?**
An invariant is a condition that must hold whenever an object is observed from outside, such as "an order cannot be delivered without a rider". Enforce it inside the class that owns the data, in constructors and in every public method that changes state, so no caller can break it.

**Q: Follow-up: your `Order` class is now 600 lines. What do you do?**
Look for clusters of fields and methods that change for different reasons. Pricing might move to a `PriceCalculator`, rider assignment is already a policy, and payment may become its own entity. The goal is cohesion, not an arbitrary line limit.

**Q: Follow-up: two threads call `deliver()` and `cancel()` on the same order at the same time. Is that an LLD concern?**
Yes. LLD decides the concurrency contract of each class. Here the simplest answer is to make the transition methods `synchronized` or guard `move()` with a lock so only one transition wins; in a database-backed system you would use optimistic locking with a version column instead.

## Practice

Design the core of a library lending module. A `Member` may borrow at most two books at a time, a `BookCopy` can be on loan to only one member, and returning a copy makes it available again. Write the classes so that these rules cannot be broken from outside, and show a short `main()` that exercises a successful loan, a rejected third loan, a rejected double loan of the same copy, and a return.

**Hint:** Put the "max two" rule in `Member` and the "one borrower" rule in `BookCopy`; let a small `Library` class coordinate both.

<details>
<summary>Show solution</summary>

Each rule sits with the data it needs: the member knows its loans, the copy knows whether it is lent. `Library.lend()` checks both before changing anything, so a rejected request leaves no half-updated state.

```java
import java.util.*;
import java.util.stream.Collectors;

class BookCopy {
    private final String id;
    private Member borrower;
    BookCopy(String id) { this.id = id; }
    String id() { return id; }
    boolean isAvailable() { return borrower == null; }
    void lendTo(Member m) {
        if (!isAvailable()) throw new IllegalStateException(id + " already lent to " + borrower.name());
        borrower = m;
    }
    void markReturned() { borrower = null; }
}

class Member {
    static final int MAX_LOANS = 2;
    private final String name;
    private final List<BookCopy> loans = new ArrayList<>();
    Member(String name) { this.name = name; }
    String name() { return name; }
    boolean canBorrow() { return loans.size() < MAX_LOANS; }
    void addLoan(BookCopy c) { loans.add(c); }
    boolean removeLoan(BookCopy c) { return loans.remove(c); }
    List<String> loanIds() { return loans.stream().map(BookCopy::id).collect(Collectors.toList()); }
}

class Library {
    void lend(BookCopy copy, Member member) {
        if (!member.canBorrow()) throw new IllegalStateException(member.name() + " has reached the limit");
        copy.lendTo(member);
        member.addLoan(copy);
    }
    void giveBack(BookCopy copy, Member member) {
        if (!member.removeLoan(copy)) throw new IllegalStateException(copy.id() + " is not on loan to " + member.name());
        copy.markReturned();
    }
}

public class Main {
    static void attempt(Runnable r) {
        try { r.run(); } catch (IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }
    }
    public static void main(String[] args) {
        Library lib = new Library();
        Member meera = new Member("Meera"), arjun = new Member("Arjun");
        BookCopy b1 = new BookCopy("B1"), b2 = new BookCopy("B2"), b3 = new BookCopy("B3");

        lib.lend(b1, meera);
        lib.lend(b2, meera);
        System.out.println("Meera has " + meera.loanIds());
        attempt(() -> lib.lend(b3, meera));
        attempt(() -> lib.lend(b1, arjun));

        lib.giveBack(b1, meera);
        lib.lend(b1, arjun);
        System.out.println("Meera has " + meera.loanIds() + ", Arjun has " + arjun.loanIds());
    }
}
```

```output
Meera has [B1, B2]
Rejected: Meera has reached the limit
Rejected: B1 already lent to Meera
Meera has [B2], Arjun has [B1]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Scope | One service or module: classes, methods, states, data structures |
| Core questions | Entities, responsibilities, relationships, variation points, invariants |
| Outputs | Class diagram, sequence diagram, signatures, working code |
| Good sign | A new requirement changes one or two classes |
| Guard rules | Intent methods (`deliver()`) instead of raw setters |
| Patterns | Follow from expected change, never the starting point |
| Concurrency | Part of each class's contract, decided at design time |
| Risk | Over-design is as costly as under-design |

## Quiz

```quiz
[
  {"q": "Which question belongs to low level design rather than high level design?", "options": ["How many database replicas do we need?", "Which class decides whether an order can be cancelled?", "Should we use a message queue between services?", "Which cloud region hosts the service?"], "answer": 1, "why": "Assigning a business rule to a class is a class-level decision, which is the heart of LLD."},
  {"q": "Why is a public setStatus(String) method a design smell for an Order?", "options": ["Strings are slow", "Setters cannot be unit tested", "Java does not allow setters on entities", "It lets callers skip or reverse state transitions"], "answer": 3, "why": "The class can no longer enforce its own transition rules if anyone can write any status."},
  {"q": "In the food delivery example, why is RiderAssigner an interface?", "options": ["Rider selection is a known variation point the business expects to change", "Every class should have an interface", "Interfaces run faster than classes", "Final classes cannot implement interfaces"], "answer": 0, "why": "An interface earns its place where behaviour is expected to vary, so new policies plug in without editing Order."},
  {"q": "A candidate's design has OrderService with 40 methods and Order with only getters and setters. What is the main problem?", "options": ["Too few interfaces", "Rules are far from the data they protect, so invariants are easy to break", "Services should never exist", "Getters are deprecated in modern Java"], "answer": 1, "why": "An anemic entity plus a god service lets any caller bypass rules, which is the same weakness as the map-of-strings version."},
  {"q": "Which is the best first step when given 'Design a parking lot' in an LLD round?", "options": ["Draw the Singleton ParkingLot class", "Choose a database for spot data", "Clarify use cases and list the entities they mention", "Write the pricing algorithm"], "answer": 2, "why": "Classes should follow from requirements; clarifying use cases first is what interviewers look for."}
]
```
