---
title: Framework for the OOD Interview
importance: High
minutes: 20
summary: A repeatable seven-step, 45-minute method for OOD rounds, with a time budget, what to say at each step, and a coffee machine worked end to end in Java.
---

> **In one line:** A framework turns a vague OOD prompt into seven checkpoints (requirements, entities, relationships, class diagram, patterns, key flows, code) so that every few minutes produces a decision the interviewer can see and redirect.

> **Analogy:** It is a pilot's pre-flight checklist. A skilled pilot could probably remember everything, but the checklist means nothing critical is skipped under pressure, and the co-pilot always knows where they are in it. Where it breaks down: a checklist is strictly linear, while your design steps loop back; finding a new entity while coding is normal, as long as you say so.

An interviewer says "Design a coffee machine" and stops talking. Without a method, candidates either start coding a `switch` on drink names or draw boxes for fifteen minutes and never code. Both fail because the interviewer cannot see the design built in a sensible order, so cannot score or steer it. A framework fixes the order, budgets the clock, and tells you what to say aloud at each step. This article walks through seven steps using one small example, a coffee machine with add-ons and low-stock alerts, from the first question to running Java.

## The idea

### The time budget

For a 45-minute round with roughly 40 usable minutes:

| Step | What you produce | Minutes |
|---|---|---|
| 1. Clarify requirements and scope | Functional, non-functional, out of scope lists | 4–5 |
| 2. Identify entities | Candidate classes from nouns, methods from verbs | 3–4 |
| 3. Relationships and responsibilities | Who owns whom, who does what | 3–4 |
| 4. Class diagram | Boxes, key fields and methods, arrows | 4–5 |
| 5. Choose patterns | 1–3 patterns, each tied to a change it absorbs | 2–3 |
| 6. Key flows | Main use case as a sequence, plus one failure | 3–4 |
| 7. Code, edge cases, extensions | Runnable core, concurrency notes, follow-ups | 15–20 |

If the company runs a pure machine-coding round, compress steps 2 to 6 into five minutes of notes and spend the rest coding. If it is a whiteboard-only round, stretch steps 4 to 6 and write signatures instead of bodies. Either way, keep the order.

> **Key insight:** The order matters more than the minutes. Each step commits to something cheaper to change than the step after it. A wrong assumption fixed in step 1 costs a sentence; the same mistake found in step 7 costs a rewrite.

### Step 1: Clarify requirements and scope

Ask questions that change the design, not trivia. For the coffee machine:

- Which drinks? Espresso and latte to start; the menu must grow without code changes to the machine.
- Add-ons? An extra shot for now; more later (syrup, oat milk).
- Payment? Assume exact money or more is inserted up front; return change; full refund on any failure.
- Inventory? Coffee, milk and water in units; one drink consumes a recipe.
- Concurrency? One dispenser, but a phone app may order too, so inventory must be thread-safe.
- Alerts? Notify staff when an ingredient falls below a threshold.

Then write three short lists. **Functional:** order a drink with add-ons, take payment, give change, refund on failure, track stock, alert on low stock. **Non-functional:** never deduct half a recipe; deterministic and testable; new drinks and add-ons without editing the machine. **Out of scope:** card payments, a UI, recipes with temperatures and timings.

**Say aloud:** "I'll assume payment is inserted before ordering and that any failure refunds fully. Stopping me here is cheap if that's wrong." See [Requirement Clarification](#requirement-clarification) for more question patterns.

### Step 2: Identify entities (noun and verb extraction)

Read your requirement lists and underline nouns: drink, add-on, ingredient, recipe, inventory, payment, change, staff alert, machine. Verbs become methods: order, consume, refill, alert, refund.

Then filter. *Payment* and *change* are just numbers here, so they become `long` values, not classes. *Recipe* is a map from ingredient to units. *Staff alert* is a listener, not a person class. What remains: `Ingredient` (enum), `Beverage` (interface), `BaseDrink`, `ExtraShot`, `Inventory`, `LowStockListener`, `CoffeeMachine`. [Identifying Entities](#identifying-entities) covers the filtering rules in depth.

**Say aloud:** "I'm not making Payment a class yet; it's a number until we need cards or wallets."

### Step 3: Relationships and responsibilities

Give each class one sentence of responsibility. `Inventory` owns stock and guarantees all-or-nothing consumption. `Beverage` knows its name, price and recipe. `CoffeeMachine` coordinates: check payment, ask inventory, return a result. Then relationships: the machine *aggregates* an inventory (it is injected and could be shared with a second dispenser); an `ExtraShot` *wraps* another beverage; the inventory *is associated with* its listeners. Use the "if the owner dies" test from [Identifying Relationships](#identifying-relationships) when you are unsure.

**Say aloud:** "The rule 'never deduct half a recipe' lives in `Inventory`, because that is where the data is."

### Step 4: Class diagram

Draw only what you will defend: classes, the two or three key methods each, and arrows with the right ends. Skip getters and private helpers. The diagram in this article has seven boxes; that is about right for 45 minutes.

### Step 5: Choose patterns with a justification

For each pattern, name the class, the change it absorbs and the principle it serves:

- **[Decorator](#decorator) for add-ons** (`ExtraShot` wraps any `Beverage`). Without it you get a class per combination, or boolean flags in the machine. A new add-on is a new wrapper; the machine is untouched (Open/Closed).
- **[Observer](#observer) for low stock** (`Inventory` notifies `LowStockListener`s). Inventory does not need to know whether alerts go to a screen, an SMS or a log (Dependency Inversion).
- **Facade** (`CoffeeMachine`): one entry point that hides inventory and pricing from the caller.

Also name a pattern you rejected. State looks tempting for a coffee machine, but with payment up front there are no meaningful phases between calls; a [vending machine](#design-vending-machine) that accepts coins one at a time is where State earns its place.

> **Interview tip:** A rejected pattern with a reason ("no State here, because there are no phases between calls") scores as well as an accepted one. It shows judgement rather than a memorised list.

### Step 6: Key flows

Walk the main use case, then one failure:

1. Caller asks `CoffeeMachine.order(drink, paid)`.
2. Machine compares `paid` with `drink.price()`; if short, refund and stop.
3. Machine calls `inventory.tryConsume(drink.recipe())`. Inventory checks every ingredient first, then deducts all of them, under one lock. Listeners fire for anything that dropped below threshold.
4. If consumption failed, refund in full; otherwise serve and return change.

The ordering is deliberate: check money (no side effects) before stock (side effects), so a failure never leaves stock deducted for an unpaid drink.

### Step 7: Code the core, then edge cases and extensions

Code the classes from the diagram in dependency order: enums and value types, then interfaces, then implementations, then the facade, then `main` with a realistic scenario that includes failures. While coding, narrate shortcuts ("single machine, so one lock is fine"). After the core runs, cover concurrency (the `synchronized` `tryConsume`), edge cases (unknown ingredient, zero-price promo drinks, refills during an order) and extensions the interviewer raises.

> **Watch out:** Do not leave concurrency for the interviewer to raise. Name the one shared, mutable thing (here, stock) and how it is protected, even if your demo is single-threaded.

## How it works in code

### Before: coding straight from the prompt

This is what skipping steps 1 to 6 tends to produce. It compiles and even works for the happy path.

```java
import java.util.HashMap;
import java.util.Map;

// "Before": coded straight from the prompt, no clarification, no design.
class CoffeeMachine {
    Map<String, Integer> stock = new HashMap<>();

    String make(String drink, boolean extraShot, int paid) {
        int price;
        if (drink.equals("ESPRESSO")) price = 120;
        else if (drink.equals("LATTE")) price = 180;
        else return "unknown drink";
        if (extraShot) price += 30;
        if (paid < price) return "not enough money";

        // Deducts ingredient by ingredient and bails out half-way.
        int coffee = extraShot ? 2 : 1;
        if (stock.get("COFFEE") < coffee) return "out of coffee";
        stock.put("COFFEE", stock.get("COFFEE") - coffee);
        if (drink.equals("LATTE")) {
            if (stock.get("MILK") < 2) return "out of milk";   // coffee already gone, money kept
            stock.put("MILK", stock.get("MILK") - 2);
        }
        return drink + " served, change " + (paid - price);
    }
}

public class Main {
    public static void main(String[] args) {
        CoffeeMachine m = new CoffeeMachine();
        m.stock.put("COFFEE", 3);
        m.stock.put("MILK", 1);
        System.out.println(m.make("LATTE", true, 250));
        System.out.println("stock after failed latte: " + m.stock);
        System.out.println(m.make("ESPRESSO", false, 120));
        System.out.println(m.make("ESPRESSO", false, 120));
    }
}
```

```output
out of milk
stock after failed latte: {COFFEE=1, MILK=1}
ESPRESSO served, change 0
out of coffee
```

The latte failed for lack of milk, but two units of coffee (one plus the extra shot) were already gone, and the customer got no refund message. Then a valid espresso order fails because the earlier failure ate the coffee. Every new drink or add-on would add another branch to `make`.

### After: the framework applied

Each step's output is visible in the code: the entity list became the types, the relationships became constructor parameters, the Decorator and Observer choices became `ExtraShot` and `LowStockListener`, and the key flow became the three lines of `order`.

```java
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;

// ---- Model ----
enum Ingredient { COFFEE, MILK, WATER }

interface Beverage {
    String name();
    long price();
    Map<Ingredient, Integer> recipe();
}

class BaseDrink implements Beverage {
    private final String name;
    private final long price;
    private final Map<Ingredient, Integer> recipe;
    BaseDrink(String name, long price, Map<Ingredient, Integer> recipe) {
        this.name = name; this.price = price; this.recipe = Collections.unmodifiableMap(new EnumMap<>(recipe));
    }
    public String name() { return name; }
    public long price() { return price; }
    public Map<Ingredient, Integer> recipe() { return recipe; }
}

// ---- Decorator: add-ons wrap any beverage ----
class ExtraShot implements Beverage {
    private final Beverage inner;
    ExtraShot(Beverage inner) { this.inner = inner; }
    public String name() { return inner.name() + " + shot"; }
    public long price() { return inner.price() + 30; }
    public Map<Ingredient, Integer> recipe() {
        Map<Ingredient, Integer> r = new EnumMap<>(inner.recipe());
        r.merge(Ingredient.COFFEE, 1, Integer::sum);
        return r;
    }
}

// ---- Inventory with Observer for low stock ----
interface LowStockListener { void onLowStock(Ingredient ingredient, int left); }

class Inventory {
    private final Map<Ingredient, Integer> stock = new EnumMap<>(Ingredient.class);
    private final List<LowStockListener> listeners = new ArrayList<>();
    private final int threshold;
    Inventory(int threshold) { this.threshold = threshold; }
    synchronized void addListener(LowStockListener l) { listeners.add(l); }
    synchronized void refill(Ingredient i, int units) { stock.merge(i, units, Integer::sum); }

    // All-or-nothing: check every ingredient first, then deduct.
    synchronized boolean tryConsume(Map<Ingredient, Integer> recipe) {
        for (Map.Entry<Ingredient, Integer> e : recipe.entrySet()) {
            if (stock.getOrDefault(e.getKey(), 0) < e.getValue()) return false;
        }
        for (Map.Entry<Ingredient, Integer> e : recipe.entrySet()) {
            int left = stock.get(e.getKey()) - e.getValue();
            stock.put(e.getKey(), left);
            if (left < threshold) for (LowStockListener l : listeners) l.onLowStock(e.getKey(), left);
        }
        return true;
    }
    synchronized String snapshot() { return stock.toString(); }
}

// ---- Facade ----
class CoffeeMachine {
    private final Inventory inventory;
    CoffeeMachine(Inventory inventory) { this.inventory = inventory; }

    String order(Beverage drink, long paid) {
        if (paid < drink.price()) return "REFUND " + paid + ": " + drink.name() + " costs " + drink.price();
        if (!inventory.tryConsume(drink.recipe())) return "REFUND " + paid + ": cannot make " + drink.name();
        return "SERVED " + drink.name() + ", change " + (paid - drink.price());
    }
}

public class Main {
    public static void main(String[] args) {
        Map<Ingredient, Integer> espressoRecipe = new EnumMap<>(Ingredient.class);
        espressoRecipe.put(Ingredient.COFFEE, 1);
        espressoRecipe.put(Ingredient.WATER, 1);
        Map<Ingredient, Integer> latteRecipe = new EnumMap<>(espressoRecipe);
        latteRecipe.put(Ingredient.MILK, 2);
        Beverage espresso = new BaseDrink("Espresso", 120, espressoRecipe);
        Beverage latte = new BaseDrink("Latte", 180, latteRecipe);

        Inventory inventory = new Inventory(2);
        inventory.refill(Ingredient.COFFEE, 3);
        inventory.refill(Ingredient.MILK, 1);
        inventory.refill(Ingredient.WATER, 10);
        inventory.addListener((i, left) -> System.out.println("  ALERT: " + i + " low, " + left + " left"));
        CoffeeMachine machine = new CoffeeMachine(inventory);

        System.out.println(machine.order(new ExtraShot(latte), 250));
        System.out.println("  stock: " + inventory.snapshot());
        System.out.println(machine.order(espresso, 100));
        System.out.println(machine.order(new ExtraShot(espresso), 200));
        System.out.println(machine.order(espresso, 120));
        System.out.println("  stock: " + inventory.snapshot());
    }
}
```

```output
REFUND 250: cannot make Latte + shot
  stock: {COFFEE=3, MILK=1, WATER=10}
REFUND 100: Espresso costs 120
  ALERT: COFFEE low, 1 left
SERVED Espresso + shot, change 50
  ALERT: COFFEE low, 0 left
SERVED Espresso, change 0
  stock: {COFFEE=0, MILK=1, WATER=8}
```

The failed latte now leaves stock untouched, because `tryConsume` checks everything before deducting anything. The extra-shot espresso consumes two coffee units through the decorator, and the alerts fire from inventory without the machine knowing they exist.

## Diagram

```mermaid
classDiagram
    class Ingredient {
        <<enumeration>>
        COFFEE
        MILK
        WATER
    }
    class Beverage {
        <<interface>>
        +name() String
        +price() long
        +recipe() Map
    }
    class BaseDrink {
        -String name
        -long price
        +recipe() Map
    }
    class ExtraShot {
        -Beverage inner
        +price() long
        +recipe() Map
    }
    class LowStockListener {
        <<interface>>
        +onLowStock(Ingredient i, int left)
    }
    class Inventory {
        -Map stock
        -int threshold
        +refill(Ingredient i, int units)
        +tryConsume(Map recipe) boolean
        +addListener(LowStockListener l)
        +snapshot() String
    }
    class CoffeeMachine {
        -Inventory inventory
        +order(Beverage drink, long paid) String
    }
    Beverage <|.. BaseDrink
    Beverage <|.. ExtraShot
    ExtraShot --> Beverage : wraps
    CoffeeMachine o-- Inventory
    CoffeeMachine ..> Beverage : orders
    Inventory --> LowStockListener : notifies
    Inventory ..> Ingredient
```

The machine depends on the `Beverage` interface and an injected `Inventory`; add-ons are decorators that wrap any beverage, and inventory pushes low-stock events to listeners.

## When to use it and when not to

| Follow all seven steps when | Compress or reorder when |
|---|---|
| The prompt is open-ended ("design X") with no spec | You are given a detailed written spec; skip to entities after confirming it |
| The round is 45–60 minutes with discussion | It is a 90-minute machine-coding round: brief notes, then code and tests |
| The interviewer is quiet and lets you lead | The interviewer drives with specific questions; answer them, keep the steps in your head |
| The domain is unfamiliar | It is a problem you know well; still clarify, because the interviewer may change it |

The framework costs about 20 minutes before real code: worth it when scope is ambiguous, not in full when the spec is precise, where it becomes a mental checklist.

## Real-world usage

The steps mirror ordinary engineering practice, and the JDK supplies the building blocks the worked example relies on:

- `java.util.EnumMap` gives a compact, ordered map keyed by an enum, ideal for recipes and stock levels like `Map<Ingredient, Integer>`.
- `Map.merge` (Java 8) expresses "add to the current count or start at this value" in one call, used for refills and decorator recipes.
- `Collections.unmodifiableMap` lets `BaseDrink` hand out its recipe without letting callers edit it.
- `java.util.EventListener` is the JDK's marker interface for listener types, the same Observer idea as `LowStockListener`.
- `java.io.BufferedInputStream` wrapping another `InputStream` is the JDK's best-known Decorator, the same shape as `ExtraShot` wrapping a `Beverage`.

## In an LLD interview

The framework applies to every classic problem; what changes is which step carries the weight:

- **Parking lot:** step 3 (composition of lot, floors, spots) and step 7 (the atomic spot claim) carry most of the score. See [Design a Parking Lot](#design-parking-lot).
- **Vending machine:** step 5 is decisive. The interviewer expects State, and checks that every state handles every event.
- **Elevator:** step 6 matters most. Walk a hall call through dispatch and car movement before coding the scheduler.

**What to say:** "I'll spend about five minutes on requirements, then list entities and relationships, sketch the class diagram, choose patterns, walk the main flow, and code the core. I'll check in with you after the diagram before I write code. If you want me to skip ahead at any point, tell me."

**Red flags interviewers notice:**

- No requirement questions, or the answers ignored in the design.
- Twenty minutes of diagrams and no code in a coding round.
- Patterns chosen before entities exist ("I'll use Factory and Observer") with no change they absorb.
- No failure path in the walk-through or the demo.

## Common mistakes

- **Asking trivia instead of design questions.** "What colour is the machine?" changes nothing. Fix: ask questions whose answers change a class or a relationship.
- **Making every noun a class.** Payment and change as classes add weight with no behaviour. Fix: keep them as values until they gain rules.
- **Choosing patterns before entities.** Fix: patterns come in step 5 and must point at a variation found in steps 1 to 3.
- **Over-drawing the diagram.** Getters, setters and every private field waste minutes. Fix: draw key methods and relationships only.
- **Skipping the failure flow.** Fix: in step 6 always walk one failure, and make `main` exercise it.
- **Never checking in.** Fix: pause after the class diagram and ask "does this match what you had in mind?" before coding.
- **Treating the steps as a waterfall.** Fix: when coding reveals a missing entity, say so, update the diagram, carry on.

## Interview questions

**Q: Why clarify requirements before identifying entities?**
Entities come from requirements. If you assume coin-by-coin payment, you need machine states; if payment is up front, you do not. Clarifying first prevents designing classes for a problem the interviewer did not ask.

**Q: How do you turn nouns into classes without over-modelling?**
Extract all nouns, then keep only those with behaviour or invariants of their own. Nouns that are just numbers or labels become fields, enums or value types. In the coffee machine, payment became a `long` while inventory became a class because it guards the all-or-nothing rule.

**Q: How many patterns should a 45-minute design use?**
Usually one to three, each tied to a specific change: Decorator because add-ons multiply, Observer because alert channels vary. Naming a pattern you rejected, with a reason, is equally valuable. More than that usually signals pattern stuffing.

**Q: What belongs on the class diagram and what does not?**
Classes, their key public methods, important fields, and relationships with the correct arrow ends (composition, aggregation, realization). Getters, setters and private helpers do not. The diagram is a communication tool, not documentation.

**Q: Why walk a sequence flow before coding?**
It finds missing methods and wrong ordering cheaply. In the coffee machine, walking the flow shows that payment must be checked before stock is touched, and that consumption must be all-or-nothing. Finding that in code costs a rewrite.

**Q: How do you decide the order to write code in?**
Bottom-up along dependencies: enums and value types, interfaces, implementations, then the coordinating class, then `main`. That way every class compiles against things that already exist, and you can run something early.

**Q: Follow-up: the interviewer changes a requirement halfway through coding. What do you do with the framework?**
Go back to the earliest step the change touches, say so, and move forward again quickly. A new add-on touches only step 5's decorator; card payments touch step 2 (a new `PaymentMethod` entity) and step 6 (payment before consumption, refund on failure). Naming which steps change shows the design is under control.

**Q: Follow-up: two orders arrive at the same time from the panel and the phone app. Where in the framework is that handled?**
It surfaces in step 1 as a non-functional requirement and is implemented in step 7. The shared mutable state is the stock, so `Inventory.tryConsume` is `synchronized` and checks and deducts in one critical section. The machine itself holds no mutable state, so it needs no lock.

## Practice

Apply the framework to a single cinema screen's seat booking. A customer books one or more seats in one request; the booking is all-or-nothing (if any seat is taken, none are booked). Seats are regular or premium with different prices, and matinee shows get 20% off any pricing rule. Write the requirement lists, entities and patterns in a few lines, then code the core with a `main` that shows a successful booking, a refused overlapping booking that leaves no seat half-booked, and a discounted matinee booking.

**Hint:** Validate every requested seat before assigning any of them, under one lock, and make the matinee discount a decorator over the pricing rule.

<details>
<summary>Show solution</summary>

Requirements: book several seats atomically, price by seat class, discount matinees; out of scope: payment and seat holds with timeouts. Entities: `Seat`, `SeatClass`, `Show`, `Booking`, `PricingRule`. Patterns: Strategy for pricing and a Decorator (`MatineeDiscount`) over it. The key flow validates all seats first and only then assigns them, inside one `synchronized` method, which is the same all-or-nothing idea as `Inventory.tryConsume`.

```java
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

enum SeatClass { REGULAR, PREMIUM }

class Seat {
    private final String id;
    private final SeatClass seatClass;
    private String bookingId;                       // null means free
    Seat(String id, SeatClass seatClass) { this.id = id; this.seatClass = seatClass; }
    String id() { return id; }
    SeatClass seatClass() { return seatClass; }
    boolean isFree() { return bookingId == null; }
    void assign(String bookingId) { this.bookingId = bookingId; }
}

interface PricingRule { long price(Seat seat); }

class ClassBasedPricing implements PricingRule {
    public long price(Seat seat) { return seat.seatClass() == SeatClass.PREMIUM ? 350 : 200; }
}

class MatineeDiscount implements PricingRule {     // decorator over any rule
    private final PricingRule base;
    MatineeDiscount(PricingRule base) { this.base = base; }
    public long price(Seat seat) { return base.price(seat) * 80 / 100; }
}

final class Booking {
    final String id;
    final List<String> seatIds;
    final long total;
    Booking(String id, List<String> seatIds, long total) { this.id = id; this.seatIds = seatIds; this.total = total; }
    @Override public String toString() { return id + " " + seatIds + " total " + total; }
}

class Show {
    private final Map<String, Seat> seats = new LinkedHashMap<>();
    private final PricingRule pricing;
    private int nextId = 1;
    Show(PricingRule pricing) { this.pricing = pricing; }
    void addSeat(String id, SeatClass c) { seats.put(id, new Seat(id, c)); }

    // One lock for the whole show: multi-seat booking must be all-or-nothing.
    synchronized Booking book(List<String> seatIds) {
        List<Seat> wanted = new ArrayList<>();
        for (String id : seatIds) {
            Seat s = seats.get(id);
            if (s == null) throw new IllegalArgumentException("no seat " + id);
            if (!s.isFree()) throw new IllegalStateException("seat " + id + " is taken");
            wanted.add(s);
        }
        String bookingId = "B" + nextId++;
        long total = 0;
        for (Seat s : wanted) { s.assign(bookingId); total += pricing.price(s); }
        return new Booking(bookingId, seatIds, total);
    }

    synchronized long freeSeats() {
        long n = 0;
        for (Seat s : seats.values()) if (s.isFree()) n++;
        return n;
    }
}

public class Main {
    public static void main(String[] args) {
        Show evening = new Show(new ClassBasedPricing());
        Show matinee = new Show(new MatineeDiscount(new ClassBasedPricing()));
        for (Show show : Arrays.asList(evening, matinee)) {
            show.addSeat("A1", SeatClass.REGULAR);
            show.addSeat("A2", SeatClass.REGULAR);
            show.addSeat("P1", SeatClass.PREMIUM);
        }
        System.out.println("evening: " + evening.book(Arrays.asList("A1", "P1")));
        try {
            evening.book(Arrays.asList("A2", "P1"));
        } catch (IllegalStateException e) {
            System.out.println("evening: refused, " + e.getMessage());
        }
        System.out.println("evening free seats: " + evening.freeSeats() + " (A2 was not half-booked)");
        System.out.println("matinee: " + matinee.book(Arrays.asList("A1", "P1")));
    }
}
```

```output
evening: B1 [A1, P1] total 550
evening: refused, seat P1 is taken
evening free seats: 1 (A2 was not half-booked)
matinee: B1 [A1, P1] total 440
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Seven steps | Clarify, entities, relationships, diagram, patterns, flows, code |
| Time budget | About 20 minutes design, 20 minutes code, for a 45-minute round |
| Step 1 output | Functional, non-functional and out-of-scope lists, assumptions said aloud |
| Entities | Nouns with behaviour become classes; plain values stay fields |
| Patterns | One to three, each tied to a named change, plus one rejected |
| Flows | Walk the main case and one failure before coding |
| Code order | Enums and values, interfaces, implementations, facade, main |
| Check-in | Pause after the diagram and ask before coding |

## Quiz

```quiz
[
  {"q": "In the seven-step framework, which step should come immediately before writing code?", "options": ["Identify entities", "Walk the key flows", "Clarify requirements", "Draw the class diagram"], "answer": 1, "why": "Walking the main and failure flows finds missing methods and ordering bugs before you commit to code."},
  {"q": "During noun extraction for a coffee machine, 'change' appears. What is the best modelling choice in the core design?", "options": ["A Change class with getters and setters", "An abstract Money class", "A plain long value returned by order", "A ChangeFactory"], "answer": 2, "why": "A noun without behaviour or invariants stays a value until it gains rules."},
  {"q": "Why did the 'before' coffee machine corrupt its stock?", "options": ["It deducted ingredients one by one and returned early on a shortage", "It used a HashMap", "It did not use a Singleton", "It checked payment before stock"], "answer": 0, "why": "Without an all-or-nothing check, a failure half-way left coffee deducted for an unserved drink."},
  {"q": "Which pattern best handles add-ons such as an extra shot that can stack on any drink?", "options": ["State", "Singleton", "Factory Method", "Decorator"], "answer": 3, "why": "A decorator wraps any beverage and adds price and ingredients without a class per combination."},
  {"q": "You are given a 90-minute machine-coding round with a detailed written spec. How should you use the framework?", "options": ["Skip it entirely and start coding", "Compress the design steps into brief notes and spend most of the time coding", "Spend 45 minutes on UML first", "Only do step 1"], "answer": 1, "why": "The order still helps, but with a precise spec the design steps shrink to a quick checklist."}
]
```
