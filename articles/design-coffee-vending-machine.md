---
title: Design a Coffee Vending Machine
importance: High
minutes: 28
summary: A coffee vending machine with recipes as data, an ingredient inventory that reserves all or nothing, session and maintenance states, Template Method brewing and low-stock alerts.
---

> **In one line:** A coffee vending machine tests whether you can keep three things apart: *what* a drink needs (recipes as data), *whether* the machine can make it right now (an inventory that reserves every ingredient or none), and *how* it is made (a fixed sequence of brewing steps with variable parts), all inside a small State machine for the customer session.

> **Analogy:** A barista works from a recipe card, checks that there is enough milk and beans for the whole drink before taking your money, sets those aside so the next order cannot use them, and follows the same routine for every coffee (heat water, extract, add milk, pour) while varying one step for tea. When the milk runs low she shouts to the back room once, not on every cup. Where the analogy breaks: the barista improvises if something runs out halfway, while the machine must never start a drink it cannot finish, because it cannot give back half a latte.

"Design a coffee vending machine. It offers several drinks, takes payment, brews the drink, and the operator refills it." This sounds like the [vending machine](#design-vending-machine) problem, but its shape is different. A snack machine sells discrete items from slots, and the hard parts are coins and change. A coffee machine *manufactures* each drink from shared ingredients in continuous quantities, so the hard parts are recipes, a multi-ingredient availability check that cannot be partial, and the brewing process. It also differs from the coffee machine worked through in [Framework for the OOD Interview](#framework-for-the-ood-interview): that version takes payment up front in one call and uses Decorator for add-ons, so it rightly needs no State pattern. Here the customer selects, pays in several coins, may cancel, and the operator can take the machine out of service, so session states earn their place.

## Requirements

### Clarifying questions

1. **Which drinks, and are they fixed?** Espresso, cappuccino, latte and masala tea for now; the operator can add drinks without a code change. Assume recipes are configuration data.
2. **What is an ingredient and how is it measured?** Beans, water, milk, tea and sugar, each in grams or millilitres as an integer. Assume one shared container per ingredient.
3. **How does payment work?** Coins and notes of 10, 20, 50 and 100 inserted one at a time; anything else is returned. Change is returned as an amount; making change from coin tubes is the snack machine's problem and out of scope here.
4. **When are ingredients checked?** On selection (so a sold-out drink cannot even be chosen) and again, as a reservation, the moment payment is complete.
5. **Can the customer cancel?** Yes, at any point before brewing starts; all money is refunded and any reserved ingredients are released.
6. **What happens when an ingredient runs low?** Alert the operator once when it falls below a per-ingredient threshold, and again only after a refill has brought it back above.
7. **Who refills, and when?** An operator, only in a maintenance mode that refuses customers.
8. **Can two drinks be made at once?** This model has one nozzle; larger machines have two sharing the same containers, so the inventory must be safe for concurrent use.

> **Interview tip:** Say early that recipes are data, not subclasses. "A latte is a map from ingredient to quantity plus a brew method" turns a class-explosion trap into a configuration problem and leaves your patterns for the parts that really vary.

### Functional

- Show only drinks whose ingredients are all available; refuse a sold-out selection with the missing ingredient.
- Accept supported coins and notes, track the balance, and return unsupported ones.
- When the balance covers the price, reserve all ingredients atomically, or refund if that fails.
- Brew the selected drink with the steps for its brew method, consume the reserved ingredients, and return change.
- Cancel and refund before brewing, releasing any reservation.
- Enter and leave maintenance; refill ingredients only in maintenance.
- Raise a low-stock alert once per threshold crossing.

### Non-functional

- **No partial drinks:** ingredients are held all or nothing; a failed reservation leaves stock untouched.
- **No lost money:** every path that does not serve a drink refunds the full balance.
- **Extensibility:** a new drink is a new recipe; a new kind of drink-making (cold brew) is one new brew process.
- **Thread safety:** the inventory supports concurrent reservations from several nozzles.
- **Testability:** hardware steps are logged through an injected callback, so the scenario runs anywhere.

### Out of scope

Coin tubes and change making, card payments, cup dispensing and sensors, temperature control, cleaning cycles, remote telemetry and pricing rules such as happy hours.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `CoffeeMachine` | Context: holds state, menu, selection, balance and reservation; customer and operator entry points | `select`, `insert`, `brew`, `cancel`, `maintain`, `refill`, `finishMaintenance` |
| `MachineState` | Interface: what each button means in the current state; defaults refuse | same as above |
| `IdleState`, `SelectingState`, `PaidState`, `BrewingState`, `MaintenanceState` | The phases of a session and of servicing | the actions they allow |
| `Recipe` | Immutable data: name, price, brew method, ingredient quantities | `qty` |
| `Ingredient`, `BrewMethod` | Enums for what is stocked and how drinks are made | values |
| `Inventory` | Stock on hand, reserved amounts, thresholds; all-or-nothing reservations | `missingFor`, `reserve`, `commit`, `release`, `refill` |
| `Reservation` | The quantities held for one paid drink | fields only |
| `LowStockListener` | Callback to the operator when an ingredient crosses its threshold | `lowStock` |
| `BrewProcess` | Template Method: the fixed step order for making any drink | `brew`, `extract`, `addMilk` |
| `EspressoProcess`, `InfusionProcess` | Variable steps: pressure extraction; steeping and simmering | `extract`, `addMilk` |

**Relationships.** `CoffeeMachine` **aggregates** an `Inventory` that is created outside and could be shared by a second nozzle. It **composes** its menu of `Recipe` objects and its map of `BrewProcess` objects by `BrewMethod`, and holds an **association** with its current `MachineState`. `Inventory` **creates** `Reservation` objects and is **associated** with its listeners. `Recipe` refers to a `BrewMethod` value, not to a process object, so recipes stay pure data that could be loaded from a file. `EspressoProcess` and `InfusionProcess` **inherit** from `BrewProcess`, the one place in the design where inheritance is the right tool.

## Class diagram

```mermaid
classDiagram
    class CoffeeMachine {
        -Map menu
        -Map processes
        -Inventory inventory
        -MachineState state
        -Recipe selected
        -Reservation reservation
        -int balance
        +select(String drink)
        +insert(int amount)
        +brew()
        +cancel()
        +maintain()
        +refill(Ingredient i, int qty)
        +finishMaintenance()
    }
    class MachineState {
        <<interface>>
        +name() String
        +select(CoffeeMachine m, String drink) MachineState
        +insert(CoffeeMachine m, int amount) MachineState
        +brew(CoffeeMachine m) MachineState
        +cancel(CoffeeMachine m) MachineState
        +maintain(CoffeeMachine m) MachineState
        +refill(CoffeeMachine m, Ingredient i, int qty) MachineState
        +finishMaintenance(CoffeeMachine m) MachineState
    }
    class IdleState
    class SelectingState
    class PaidState
    class BrewingState
    class MaintenanceState
    class Recipe {
        +String name
        +int price
        +BrewMethod method
        +Map needs
        +qty(Ingredient i) int
    }
    class Inventory {
        -Map onHand
        -Map reserved
        -Map threshold
        +missingFor(Recipe r) Optional
        +reserve(Recipe r) Optional
        +commit(Reservation res)
        +release(Reservation res)
        +refill(Ingredient i, int qty)
    }
    class Reservation {
        +Map held
    }
    class LowStockListener {
        <<interface>>
        +lowStock(Ingredient ingredient, int left)
    }
    class BrewProcess {
        <<abstract>>
        +brew(Recipe r, Consumer log)
        #extract(Recipe r, Consumer log)
        #addMilk(int ml, Consumer log)
    }
    class EspressoProcess
    class InfusionProcess
    class Ingredient {
        <<enumeration>>
        BEANS
        WATER
        MILK
        TEA
        SUGAR
    }
    class BrewMethod {
        <<enumeration>>
        ESPRESSO
        INFUSION
    }
    CoffeeMachine --> MachineState : current
    MachineState <|.. IdleState
    MachineState <|.. SelectingState
    MachineState <|.. PaidState
    MachineState <|.. BrewingState
    MachineState <|.. MaintenanceState
    CoffeeMachine o-- Inventory
    CoffeeMachine *-- Recipe : menu
    CoffeeMachine *-- BrewProcess : processes
    Inventory ..> Reservation : creates
    Inventory --> LowStockListener
    BrewProcess <|-- EspressoProcess
    BrewProcess <|-- InfusionProcess
    Recipe --> BrewMethod
    Recipe ..> Ingredient
```

## Patterns and why

**State, in `MachineState` and its five implementations.** The same button means different things at different times: inserting a coin is refused in `IdleState`, adds to the balance in `SelectingState`, and is refused again in `PaidState`. Each state overrides only the actions it allows; the interface's default methods refuse the rest, so "what can happen now" is readable per class. `MaintenanceState` is where the design shows its value: refilling is legal only there, and customers are refused without a single `if (inMaintenance)` in the machine. This is **Single Responsibility** per state and **Open/Closed** for new states such as a cleaning cycle. See [State](#state).

**Template Method, in `BrewProcess`.** Every drink follows the same skeleton (heat water, extract, add milk if the recipe has any, add sugar if it has any, pour), and the `final` method `brew` fixes that order so no drink can skip a step. `extract` is abstract because pressure extraction and steeping are genuinely different; `addMilk` is a hook with a default (steam) that `InfusionProcess` overrides (simmer). A cold brew is one more subclass. See [Template Method](#template-method).

**Observer, in `LowStockListener`.** The inventory knows when a level crosses a threshold but not who cares: the display, the operator's phone, a telemetry service. It publishes; listeners react. The `alerted` set makes the alert edge-triggered (once per crossing), which is what operators actually want. See [Observer](#observer).

**Recipes as data, in `Recipe`.** Not a GoF pattern, but the decision that keeps the design small. A recipe is an immutable value with a map of quantities and a `BrewMethod`. New drinks need no code, and the inventory can check any drink generically by iterating the map.

**Deliberately not used: Decorator for add-ons, and a subclass per drink.** Decorator is a fine answer when add-ons change price and behaviour independently, as in the framework article. Here an extra shot only changes quantities and price, which is a transformation of data, not of behaviour; the Practice section derives a customised recipe instead. A `Latte extends Coffee` hierarchy is the classic trap: it multiplies classes without adding behaviour, because a latte and a cappuccino differ only in numbers.

> **Key insight:** Separate three questions and give each one owner. *What does the drink need?* `Recipe`. *Can we make it now, and hold what it needs?* `Inventory`. *How is it made?* `BrewProcess`. The `CoffeeMachine` only sequences them: select (check), pay (reserve), brew (process, then commit).

## Key flow

```mermaid
sequenceDiagram
    actor Customer
    participant CM as CoffeeMachine
    participant Sel as SelectingState
    participant Inv as Inventory
    participant Proc as EspressoProcess
    Customer->>CM: select("Latte")
    CM->>Inv: missingFor(latte)
    Inv-->>CM: empty (all available)
    Customer->>CM: insert(100)
    CM->>Sel: insert(cm, 100)
    Sel-->>CM: paid 100 of 110
    Customer->>CM: insert(20)
    CM->>Inv: reserve(latte)
    Inv-->>CM: Reservation (beans, water, milk held)
    Customer->>CM: brew()
    CM->>Proc: brew(latte, log)
    Proc-->>CM: heat, extract, steam, pour
    CM->>Inv: commit(reservation)
    Inv-->>CM: stock updated, listeners told on a crossing
    CM-->>Customer: Latte and change 10
```

The selection check is advisory: it stops the customer paying for a drink that is already sold out. The reservation at full payment is the real guarantee: every ingredient is checked and held in one locked step, so nothing between payment and brewing (a second nozzle, say) can leave the drink half-made. It is committed after the brew; until then a cancel just releases it.

## Code

One file, the whole design. The scenario covers a coin before selection, an unknown drink, an unsupported note, payment in several coins, a cancel after the reservation, a low-stock alert, a sold-out selection, a tea that takes the infusion path, a refill refused outside maintenance, a maintenance session, and a second alert for beans.

```java
import java.util.*;
import java.util.function.Consumer;

// ---- Recipes are data ----
enum Ingredient { BEANS, WATER, MILK, TEA, SUGAR }

enum BrewMethod { ESPRESSO, INFUSION }

final class Recipe {
    final String name;
    final int price;                                  // whole rupees
    final BrewMethod method;
    final Map<Ingredient, Integer> needs;
    Recipe(String name, int price, BrewMethod method, Map<Ingredient, Integer> needs) {
        this.name = name; this.price = price; this.method = method;
        this.needs = Collections.unmodifiableMap(new EnumMap<>(needs));
    }
    int qty(Ingredient i) { return needs.containsKey(i) ? needs.get(i) : 0; }
}

// ---- Inventory: all-or-nothing reservations, low-stock alerts ----
interface LowStockListener { void lowStock(Ingredient ingredient, int left); }

final class Reservation {
    final Map<Ingredient, Integer> held;
    Reservation(Map<Ingredient, Integer> held) { this.held = held; }
}

class Inventory {
    private final Map<Ingredient, Integer> onHand = new EnumMap<>(Ingredient.class);
    private final Map<Ingredient, Integer> reserved = new EnumMap<>(Ingredient.class);
    private final Map<Ingredient, Integer> threshold = new EnumMap<>(Ingredient.class);
    private final Set<Ingredient> alerted = EnumSet.noneOf(Ingredient.class);
    private final List<LowStockListener> listeners = new ArrayList<>();

    void stock(Ingredient i, int qty, int lowMark) { onHand.put(i, qty); reserved.put(i, 0); threshold.put(i, lowMark); }
    void addListener(LowStockListener l) { listeners.add(l); }

    synchronized Optional<Ingredient> missingFor(Recipe r) {
        for (Map.Entry<Ingredient, Integer> e : r.needs.entrySet())
            if (available(e.getKey()) < e.getValue()) return Optional.of(e.getKey());
        return Optional.empty();
    }

    // Check every ingredient first, then hold them all: never a partial hold.
    synchronized Optional<Reservation> reserve(Recipe r) {
        if (missingFor(r).isPresent()) return Optional.empty();
        for (Map.Entry<Ingredient, Integer> e : r.needs.entrySet()) reserved.merge(e.getKey(), e.getValue(), Integer::sum);
        return Optional.of(new Reservation(r.needs));
    }

    synchronized void release(Reservation res) {
        for (Map.Entry<Ingredient, Integer> e : res.held.entrySet()) reserved.merge(e.getKey(), -e.getValue(), Integer::sum);
    }

    synchronized void commit(Reservation res) {
        for (Map.Entry<Ingredient, Integer> e : res.held.entrySet()) {
            Ingredient i = e.getKey();
            reserved.merge(i, -e.getValue(), Integer::sum);
            onHand.merge(i, -e.getValue(), Integer::sum);
            if (onHand.get(i) < threshold.get(i) && alerted.add(i))        // alert once per crossing
                for (LowStockListener l : listeners) l.lowStock(i, onHand.get(i));
        }
    }

    synchronized void refill(Ingredient i, int qty) {
        onHand.merge(i, qty, Integer::sum);
        if (onHand.get(i) >= threshold.get(i)) alerted.remove(i);
    }

    synchronized int available(Ingredient i) { return onHand.get(i) - reserved.get(i); }
}

// ---- Brewing steps: Template Method ----
abstract class BrewProcess {
    final void brew(Recipe r, Consumer<String> log) {
        log.accept("heat " + r.qty(Ingredient.WATER) + "ml water");
        extract(r, log);
        if (r.qty(Ingredient.MILK) > 0) addMilk(r.qty(Ingredient.MILK), log);
        if (r.qty(Ingredient.SUGAR) > 0) log.accept("stir in " + r.qty(Ingredient.SUGAR) + "g sugar");
        log.accept("pour " + r.name);
    }
    protected abstract void extract(Recipe r, Consumer<String> log);
    protected void addMilk(int ml, Consumer<String> log) { log.accept("steam " + ml + "ml milk"); }   // hook
}

class EspressoProcess extends BrewProcess {
    protected void extract(Recipe r, Consumer<String> log) { log.accept("grind " + r.qty(Ingredient.BEANS) + "g beans, extract at 9 bar"); }
}

class InfusionProcess extends BrewProcess {
    protected void extract(Recipe r, Consumer<String> log) { log.accept("steep " + r.qty(Ingredient.TEA) + "g tea for 3 min"); }
    @Override protected void addMilk(int ml, Consumer<String> log) { log.accept("simmer with " + ml + "ml milk"); }
}

// ---- Machine states ----
interface MachineState {
    String name();
    default MachineState select(CoffeeMachine m, String drink) { m.log("refused: cannot select now"); return this; }
    default MachineState insert(CoffeeMachine m, int amount) { m.log("refused: returned " + amount); return this; }
    default MachineState brew(CoffeeMachine m) { m.log("refused: nothing paid for"); return this; }
    default MachineState cancel(CoffeeMachine m) { m.log("refused: nothing to cancel"); return this; }
    default MachineState maintain(CoffeeMachine m) { m.log("refused: customer in progress"); return this; }
    default MachineState refill(CoffeeMachine m, Ingredient i, int qty) { m.log("refused: open maintenance first"); return this; }
    default MachineState finishMaintenance(CoffeeMachine m) { m.log("refused: not in maintenance"); return this; }
}

class IdleState implements MachineState {
    public String name() { return "Idle"; }
    public MachineState select(CoffeeMachine m, String drink) { return m.choose(drink) ? new SelectingState() : this; }
    public MachineState insert(CoffeeMachine m, int amount) { m.log("refused: select a drink first, returned " + amount); return this; }
    public MachineState maintain(CoffeeMachine m) { m.log("maintenance mode"); return new MaintenanceState(); }
}

class SelectingState implements MachineState {
    public String name() { return "Selecting"; }
    public MachineState select(CoffeeMachine m, String drink) { m.choose(drink); return this; }
    public MachineState insert(CoffeeMachine m, int amount) {
        if (m.acceptMoney(amount)) return new PaidState();
        return m.hasSelection() ? this : new IdleState();   // a failed reservation refunded and cleared the selection
    }
    public MachineState cancel(CoffeeMachine m) { m.refundAll(); return new IdleState(); }
}

class PaidState implements MachineState {
    public String name() { return "Paid"; }
    public MachineState brew(CoffeeMachine m) { m.brewSelected(); return new IdleState(); }
    public MachineState cancel(CoffeeMachine m) { m.refundAll(); return new IdleState(); }
}

class BrewingState implements MachineState {
    public String name() { return "Brewing"; }
}

class MaintenanceState implements MachineState {
    public String name() { return "Maintenance"; }
    public MachineState select(CoffeeMachine m, String drink) { m.log("refused: out of service"); return this; }
    public MachineState refill(CoffeeMachine m, Ingredient i, int qty) { m.inventory().refill(i, qty); m.log("refilled " + qty + " " + i); return this; }
    public MachineState finishMaintenance(CoffeeMachine m) { m.log("back in service"); return new IdleState(); }
}

// ---- Context ----
class CoffeeMachine {
    static final Set<Integer> ACCEPTED = new HashSet<>(Arrays.asList(10, 20, 50, 100));
    private final Map<String, Recipe> menu = new LinkedHashMap<>();
    private final Map<BrewMethod, BrewProcess> processes = new EnumMap<>(BrewMethod.class);
    private final Inventory inventory;
    private MachineState state = new IdleState();
    private Recipe selected;
    private Reservation reservation;
    private int balance;

    CoffeeMachine(Inventory inventory, List<Recipe> recipes) {
        this.inventory = inventory;
        for (Recipe r : recipes) menu.put(r.name, r);
        processes.put(BrewMethod.ESPRESSO, new EspressoProcess());
        processes.put(BrewMethod.INFUSION, new InfusionProcess());
    }

    public synchronized void select(String drink) { state = state.select(this, drink); }
    public synchronized void insert(int amount) { state = state.insert(this, amount); }
    public synchronized void brew() { state = state.brew(this); }
    public synchronized void cancel() { state = state.cancel(this); }
    public synchronized void maintain() { state = state.maintain(this); }
    public synchronized void refill(Ingredient i, int qty) { state = state.refill(this, i, qty); }
    public synchronized void finishMaintenance() { state = state.finishMaintenance(this); }

    Inventory inventory() { return inventory; }
    boolean hasSelection() { return selected != null; }

    boolean choose(String drink) {
        Recipe r = menu.get(drink);
        if (r == null) { log("refused: no such drink " + drink); return false; }
        Optional<Ingredient> missing = inventory.missingFor(r);
        if (missing.isPresent()) { log("sold out: " + drink + " (not enough " + missing.get() + ")"); return false; }
        selected = r;
        log("selected " + r.name + ", price " + r.price);
        return true;
    }

    boolean acceptMoney(int amount) {
        if (!ACCEPTED.contains(amount)) { log("refused: " + amount + " not accepted, returned"); return false; }
        balance += amount;
        if (balance < selected.price) { log("paid " + balance + " of " + selected.price); return false; }
        Optional<Reservation> res = inventory.reserve(selected);
        if (!res.isPresent()) { log("ingredients ran out"); refundAll(); return false; }
        reservation = res.get();
        log("paid " + balance + ", ingredients reserved, press brew");
        return true;
    }

    void refundAll() {
        if (reservation != null) { inventory.release(reservation); reservation = null; }
        log("refunded " + balance);
        balance = 0; selected = null;
    }

    void brewSelected() {
        state = new BrewingState();                    // visible to anything asking during the brew
        processes.get(selected.method).brew(selected, step -> log("  " + step));
        inventory.commit(reservation);                 // ingredients are now physically used
        log("served " + selected.name + ", change " + (balance - selected.price));
        balance = 0; selected = null; reservation = null;
    }

    void log(String msg) { System.out.println("  [" + state.name() + "] " + msg); }
}

public class Main {
    static Map<Ingredient, Integer> needs(Object... pairs) {
        Map<Ingredient, Integer> m = new EnumMap<>(Ingredient.class);
        for (int i = 0; i < pairs.length; i += 2) m.put((Ingredient) pairs[i], (Integer) pairs[i + 1]);
        return m;
    }

    public static void main(String[] args) {
        Inventory inv = new Inventory();
        inv.stock(Ingredient.BEANS, 30, 10);
        inv.stock(Ingredient.WATER, 2000, 500);
        inv.stock(Ingredient.MILK, 400, 200);
        inv.stock(Ingredient.TEA, 20, 5);
        inv.stock(Ingredient.SUGAR, 100, 20);
        inv.addListener((i, left) -> System.out.println("  ALERT: " + i + " low, " + left + " left"));

        CoffeeMachine m = new CoffeeMachine(inv, Arrays.asList(
            new Recipe("Espresso", 60, BrewMethod.ESPRESSO, needs(Ingredient.BEANS, 9, Ingredient.WATER, 40)),
            new Recipe("Cappuccino", 90, BrewMethod.ESPRESSO, needs(Ingredient.BEANS, 9, Ingredient.WATER, 40, Ingredient.MILK, 120)),
            new Recipe("Latte", 110, BrewMethod.ESPRESSO, needs(Ingredient.BEANS, 9, Ingredient.WATER, 40, Ingredient.MILK, 180)),
            new Recipe("Masala tea", 50, BrewMethod.INFUSION, needs(Ingredient.TEA, 5, Ingredient.WATER, 120, Ingredient.MILK, 80, Ingredient.SUGAR, 10))));

        System.out.println("> insert 50");              m.insert(50);
        System.out.println("> select Mocha");           m.select("Mocha");
        System.out.println("> select Latte, insert 200, 100, 20");
        m.select("Latte"); m.insert(200); m.insert(100); m.insert(20);
        System.out.println("> brew");                   m.brew();
        System.out.println("> select Cappuccino, insert 100, cancel");
        m.select("Cappuccino"); m.insert(100); m.cancel();
        System.out.println("> Cappuccino again, insert 50, 50, brew");
        m.select("Cappuccino"); m.insert(50); m.insert(50); m.brew();
        System.out.println("> select Latte");           m.select("Latte");
        System.out.println("> Masala tea, insert 50, brew");
        m.select("Masala tea"); m.insert(50); m.brew();
        System.out.println("> refill MILK 600");        m.refill(Ingredient.MILK, 600);
        System.out.println("> maintenance: select, refill, finish");
        m.maintain(); m.select("Espresso"); m.refill(Ingredient.MILK, 600); m.finishMaintenance();
        System.out.println("> Latte, insert 100, 20, brew");
        m.select("Latte"); m.insert(100); m.insert(20); m.brew();
        System.out.println("> select Espresso");        m.select("Espresso");
    }
}
```

```output
> insert 50
  [Idle] refused: select a drink first, returned 50
> select Mocha
  [Idle] refused: no such drink Mocha
> select Latte, insert 200, 100, 20
  [Idle] selected Latte, price 110
  [Selecting] refused: 200 not accepted, returned
  [Selecting] paid 100 of 110
  [Selecting] paid 120, ingredients reserved, press brew
> brew
  [Brewing]   heat 40ml water
  [Brewing]   grind 9g beans, extract at 9 bar
  [Brewing]   steam 180ml milk
  [Brewing]   pour Latte
  [Brewing] served Latte, change 10
> select Cappuccino, insert 100, cancel
  [Idle] selected Cappuccino, price 90
  [Selecting] paid 100, ingredients reserved, press brew
  [Paid] refunded 100
> Cappuccino again, insert 50, 50, brew
  [Idle] selected Cappuccino, price 90
  [Selecting] paid 50 of 90
  [Selecting] paid 100, ingredients reserved, press brew
  [Brewing]   heat 40ml water
  [Brewing]   grind 9g beans, extract at 9 bar
  [Brewing]   steam 120ml milk
  [Brewing]   pour Cappuccino
  ALERT: MILK low, 100 left
  [Brewing] served Cappuccino, change 10
> select Latte
  [Idle] sold out: Latte (not enough MILK)
> Masala tea, insert 50, brew
  [Idle] selected Masala tea, price 50
  [Selecting] paid 50, ingredients reserved, press brew
  [Brewing]   heat 120ml water
  [Brewing]   steep 5g tea for 3 min
  [Brewing]   simmer with 80ml milk
  [Brewing]   stir in 10g sugar
  [Brewing]   pour Masala tea
  [Brewing] served Masala tea, change 0
> refill MILK 600
  [Idle] refused: open maintenance first
> maintenance: select, refill, finish
  [Idle] maintenance mode
  [Maintenance] refused: out of service
  [Maintenance] refilled 600 MILK
  [Maintenance] back in service
> Latte, insert 100, 20, brew
  [Idle] selected Latte, price 110
  [Selecting] paid 100 of 110
  [Selecting] paid 120, ingredients reserved, press brew
  [Brewing]   heat 40ml water
  [Brewing]   grind 9g beans, extract at 9 bar
  [Brewing]   steam 180ml milk
  [Brewing]   pour Latte
  ALERT: BEANS low, 3 left
  [Brewing] served Latte, change 10
> select Espresso
  [Idle] sold out: Espresso (not enough BEANS)
```

The cancelled cappuccino reserved milk and released it, so the next cappuccino still found 220 ml and brought milk down to 100, crossing its 200 ml threshold: one alert. The masala tea took milk to 20 without a second alert, because the alert is per crossing. The latte after the refill crossed the beans threshold, and the final espresso is refused at selection: 3 g of beans cannot make a 9 g shot, so the customer never inserts money for it.

> **Watch out:** Do not decrement stock ingredient by ingredient while checking. A loop that subtracts beans, then water, then discovers there is not enough milk has already taken the beans; now it must undo, and any concurrent reader saw stock that was never really used. Check everything first, then hold everything, inside one lock.

## Concurrency and edge cases

The machine's public methods are `synchronized`, so buttons and the operator panel cannot interleave half a transition. The real contention point is the **inventory**: a machine with two nozzles (or a bank of dispensers on one milk line) runs two sessions at once against the same containers. If each session checked "enough milk?" and then subtracted, both could pass the check for the last 180 ml, which is the check-then-act race from [Thread Safety](#thread-safety). `Inventory.reserve` makes the check of every ingredient and the hold of every ingredient one `synchronized` step.

The demo runs four nozzles ordering ten lattes each against 85 g of beans and 1800 ml of milk. Beans allow nine lattes and milk ten, so exactly nine must succeed, and the refused orders must not have consumed any milk.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

enum Ingredient { BEANS, MILK }

// Shared by several nozzles: reserve is check-all-then-hold-all under one lock.
class Inventory {
    private final Map<Ingredient, Integer> available = new EnumMap<>(Ingredient.class);
    Inventory(int beans, int milk) { available.put(Ingredient.BEANS, beans); available.put(Ingredient.MILK, milk); }

    synchronized boolean reserve(Map<Ingredient, Integer> needs) {
        for (Map.Entry<Ingredient, Integer> e : needs.entrySet())
            if (available.get(e.getKey()) < e.getValue()) return false;     // nothing taken yet
        for (Map.Entry<Ingredient, Integer> e : needs.entrySet())
            available.merge(e.getKey(), -e.getValue(), Integer::sum);
        return true;
    }
    synchronized Map<Ingredient, Integer> snapshot() { return new EnumMap<>(available); }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        Map<Ingredient, Integer> latte = new EnumMap<>(Ingredient.class);
        latte.put(Ingredient.BEANS, 9);
        latte.put(Ingredient.MILK, 180);

        for (int run = 1; run <= 3; run++) {
            Inventory inv = new Inventory(85, 1800);     // beans for 9 lattes, milk for 10
            int nozzles = 4, ordersEach = 10;
            AtomicInteger served = new AtomicInteger(), refused = new AtomicInteger();
            ExecutorService pool = Executors.newFixedThreadPool(nozzles);
            CountDownLatch start = new CountDownLatch(1);
            for (int n = 0; n < nozzles; n++) {
                pool.submit(() -> {
                    start.await();
                    for (int i = 0; i < ordersEach; i++) {
                        if (inv.reserve(latte)) served.incrementAndGet(); else refused.incrementAndGet();
                    }
                    return null;
                });
            }
            start.countDown();
            pool.shutdown();
            if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
            System.out.println("run " + run + ": served " + served + ", refused " + refused + ", left " + inv.snapshot());
        }
    }
}
```

```output
run 1: served 9, refused 31, left {BEANS=4, MILK=180}
run 2: served 9, refused 31, left {BEANS=4, MILK=180}
run 3: served 9, refused 31, left {BEANS=4, MILK=180}
```

Every run prints the same lines. Nine lattes were served and 180 ml of milk is left: the refused orders found too few beans and took nothing. Which nozzle served which latte varies and is not printed.

Edge cases to mention:

- **Selection of a sold-out drink:** refused with the missing ingredient before any money is taken.
- **Stock drops between selection and payment** (second nozzle): the reservation fails and the full balance is refunded.
- **Unsupported coin or note:** returned immediately; the balance does not change.
- **Cancel after full payment:** the reservation is released and the full balance refunded.
- **Refill outside maintenance:** refused, so the operator cannot open containers during a brew.
- **Repeated low-stock crossings:** one alert per crossing; a refill above the threshold re-arms it.
- **Brewing fault halfway:** out of scope here, but the answer is to commit only what was used, refund, and enter maintenance.

## Follow-ups interviewers ask

**1. "Add a new drink, a flat white."** A new `Recipe` in the menu configuration. No class changes; this is why recipes are data.

**2. "Add cold brew, made without heat."** A new `BrewMethod.COLD_STEEP` and a `ColdBrewProcess`. If the fixed skeleton starts with heating, override that step as a hook too, or make `heatWater` a hook with a default. The states and inventory do not change.

**3. "Let customers add an extra shot or choose a sugar level."** Derive a customised `Recipe` from the base one (more beans, more sugar, a higher price) and reserve that. The inventory and states do not change. This is the Practice exercise.

**4. "Accept cards and UPI."** Extract a `PaymentMethod` strategy with `authorize(amount)` and `refund(txnId)`; `SelectingState` asks it instead of counting coins. Card payments authorize the full price at once, so `PaidState` is reached in one step, and a cancel becomes a refund call. Reuse the idempotency rules from [Design an ATM](#design-atm).

**5. "Notify the operator on their phone."** One more `LowStockListener`, registered at startup:

```java
class SmsAlert implements LowStockListener {
    private final java.util.function.BiConsumer<String, String> sms;   // phone, text
    private final String operatorPhone;
    SmsAlert(java.util.function.BiConsumer<String, String> sms, String operatorPhone) {
        this.sms = sms; this.operatorPhone = operatorPhone;
    }
    public void lowStock(Ingredient ingredient, int left) {
        sms.accept(operatorPhone, ingredient + " low at machine 12: " + left + " left");
    }
}
```

The inventory does not change. In production, deliver alerts on another thread so a slow SMS gateway never blocks a reservation.

## Common mistakes

- **One subclass per drink.** Latte, cappuccino and flat white differ only in numbers. Fix: recipes as data, processes as classes.
- **Checking stock ingredient by ingredient and subtracting as you go.** Leaves partial consumption on failure. Fix: check all, then hold all, in one locked step.
- **Reserving at selection.** A customer who walks away holds milk forever. Fix: check at selection, reserve at full payment, release on cancel.
- **Boolean flags instead of states.** `isPaid`, `isBrewing`, `inMaintenance` combine into impossible states. Fix: one `MachineState` object.
- **Alerting on every drink below the threshold.** Operators mute noisy alerts. Fix: edge-triggered alerts, re-armed on refill.
- **Letting `brew` skip steps per drink with `if` chains.** Fix: a `final` template method with hooks for the parts that vary.

## Interview questions

**Q: How does a coffee vending machine differ from a snack vending machine in design?**
A snack machine sells discrete items from slots, so inventory is a count per slot and the difficulty is cash handling. A coffee machine manufactures drinks from shared ingredients, so availability is a multi-ingredient check with continuous quantities, and there is a real process to model. Both use the State pattern for the session.

**Q: Why are recipes data rather than classes?**
Drinks differ in quantities and price, not in behaviour. As immutable `Recipe` values, a new drink is configuration and the inventory can check any drink by iterating its map. Behaviour that really varies, how a drink is brewed, lives in `BrewProcess` subclasses.

**Q: What does all-or-nothing reservation mean, and how is it implemented?**
A drink either gets every ingredient it needs held for it or gets nothing. `Inventory.reserve` first checks every ingredient's available amount, then adds every quantity to `reserved`, inside one `synchronized` method. A failed check returns before anything is changed.

**Q: Why reserve at payment and commit after brewing, rather than subtracting immediately?**
Reserving makes the ingredients unavailable to other orders while the customer decides to press brew or cancel. Committing after the brew reflects what was physically used, and a cancel is a cheap release. Subtracting immediately would need a compensating add on cancel, and stock levels would lie in between.

**Q: Where is Template Method used, and what is the hook?**
`BrewProcess.brew` is the `final` template: heat, extract, optional milk, optional sugar, pour. `extract` is abstract because espresso and tea are made differently. `addMilk` is a hook with a default implementation that `InfusionProcess` overrides to simmer rather than steam.

**Q: Why is State justified here but not in the framework article's coffee machine?**
That machine takes payment in one call, so there are no phases between calls. This one has a multi-step session (select, pay in coins, brew or cancel) and an operator mode, and the meaning of each button depends on the phase. Without State, every method would start with checks of several flags.

**Q: Follow-up: two nozzles share one milk container. What can go wrong and how do you prevent it?**
Both sessions could see enough milk for one more drink and both start it. Making check-and-hold a single atomic operation in `Inventory.reserve` means only one succeeds; the other session refunds. Per-ingredient locks would also work but need a fixed lock order to avoid deadlock, so one inventory lock is simpler.

**Q: Follow-up: how would you avoid alert storms when milk is low?**
Make the alert edge-triggered: raise it when the level crosses below the threshold, remember that it was raised, and re-arm only when a refill brings the level back above. The demo shows one alert for milk even though the masala tea later took it lower.

**Q: Follow-up: a customer wants an extra shot. Decorator or data?**
Data. An extra shot changes bean and water quantities and the price, which is a derived recipe. Decorator would be justified if add-ons changed the brewing behaviour itself, and even then it would wrap the process, not the recipe.

## Practice

Add **customisations**: up to two extra shots (each adds 9 g of beans and 30 ml of water and costs 30 more) and a sugar level of 0 to 3 spoons (5 g each, free). A customised drink must be reserved as a whole, so a latte with an extra shot can be sold out while a plain latte is still available. The base recipe must never change.

**Hint:** Add `Recipe.customize(extraShots, sugarSpoons)` that copies the quantity map, adjusts it, and returns a new immutable `Recipe` with a new name and price. The inventory needs no change.

<details>
<summary>Show solution</summary>

`customize` validates its inputs, copies the base quantities into a new map, adds the extra beans, water and sugar, and builds a new `Recipe`. Because `Recipe` is immutable, the menu's latte is unaffected, which the program checks at the end. The reservation logic is the same all-or-nothing method, so the customised drink is checked as a whole.

```java
import java.util.*;

enum Ingredient { BEANS, WATER, MILK, SUGAR }

final class Recipe {
    static final int SHOT_BEANS = 9, SHOT_WATER = 30, SHOT_PRICE = 30, SPOON_SUGAR = 5, MAX_SPOONS = 3;
    final String name;
    final int price;
    final Map<Ingredient, Integer> needs;

    Recipe(String name, int price, Map<Ingredient, Integer> needs) {
        this.name = name; this.price = price;
        this.needs = Collections.unmodifiableMap(new EnumMap<>(needs));
    }

    // Customisation derives a new recipe; the base recipe is never changed.
    Recipe customize(int extraShots, int sugarSpoons) {
        if (extraShots < 0 || extraShots > 2) throw new IllegalArgumentException("extra shots must be 0..2");
        if (sugarSpoons < 0 || sugarSpoons > MAX_SPOONS) throw new IllegalArgumentException("sugar must be 0.." + MAX_SPOONS + " spoons");
        Map<Ingredient, Integer> n = new EnumMap<>(needs);
        n.merge(Ingredient.BEANS, extraShots * SHOT_BEANS, Integer::sum);
        n.merge(Ingredient.WATER, extraShots * SHOT_WATER, Integer::sum);
        if (sugarSpoons > 0) n.merge(Ingredient.SUGAR, sugarSpoons * SPOON_SUGAR, Integer::sum);
        String label = name + (extraShots > 0 ? " +" + extraShots + (extraShots == 1 ? " shot" : " shots") : "") + (sugarSpoons > 0 ? " +" + sugarSpoons + " sugar" : "");
        return new Recipe(label, price + extraShots * SHOT_PRICE, n);
    }
}

class Inventory {
    private final Map<Ingredient, Integer> available = new EnumMap<>(Ingredient.class);
    void stock(Ingredient i, int qty) { available.put(i, qty); }

    synchronized Optional<Ingredient> reserve(Recipe r) {             // empty = success
        for (Map.Entry<Ingredient, Integer> e : r.needs.entrySet())
            if (available.get(e.getKey()) < e.getValue()) return Optional.of(e.getKey());
        for (Map.Entry<Ingredient, Integer> e : r.needs.entrySet())
            available.merge(e.getKey(), -e.getValue(), Integer::sum);
        return Optional.empty();
    }
    synchronized String levels() { return available.toString(); }
}

public class Main {
    static void order(Inventory inv, Recipe base, int shots, int spoons) {
        try {
            Recipe r = base.customize(shots, spoons);
            Optional<Ingredient> missing = inv.reserve(r);
            System.out.println(missing.isPresent()
                ? "sold out: " + r.name + " (not enough " + missing.get() + ")"
                : "reserved: " + r.name + " for " + r.price + " -> " + r.needs);
        } catch (IllegalArgumentException e) {
            System.out.println("rejected: " + e.getMessage());
        }
    }

    public static void main(String[] args) {
        Inventory inv = new Inventory();
        inv.stock(Ingredient.BEANS, 40); inv.stock(Ingredient.WATER, 1000);
        inv.stock(Ingredient.MILK, 1000); inv.stock(Ingredient.SUGAR, 50);

        Map<Ingredient, Integer> needs = new EnumMap<>(Ingredient.class);
        needs.put(Ingredient.BEANS, 9); needs.put(Ingredient.WATER, 40); needs.put(Ingredient.MILK, 180);
        Recipe latte = new Recipe("Latte", 110, needs);

        order(inv, latte, 2, 1);     // 27g beans
        order(inv, latte, 1, 0);     // needs 18g, only 13g left
        order(inv, latte, 0, 2);     // plain shot still fits
        order(inv, latte, 0, 4);     // invalid customisation
        System.out.println("base recipe unchanged: " + latte.name + " " + latte.price + " " + latte.needs);
        System.out.println("left: " + inv.levels());
    }
}
```

```output
reserved: Latte +2 shots +1 sugar for 170 -> {BEANS=27, WATER=100, MILK=180, SUGAR=5}
sold out: Latte +1 shot (not enough BEANS)
reserved: Latte +2 sugar for 110 -> {BEANS=9, WATER=40, MILK=180, SUGAR=10}
rejected: sugar must be 0..3 spoons
base recipe unchanged: Latte 110 {BEANS=9, WATER=40, MILK=180}
left: {BEANS=4, WATER=860, MILK=640, SUGAR=35}
```

The double-shot latte took 27 g of beans, leaving 13 g. A latte with one extra shot needs 18 g and is refused, but a plain latte with sugar needs 9 g and is served. Four spoons of sugar fail validation before the inventory is touched.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Recipes as data, all-or-nothing inventory, brew template, session states |
| States | Idle, Selecting, Paid, Brewing, Maintenance; defaults refuse |
| Inventory | Check all, then hold all, in one lock; commit after brew, release on cancel |
| Template Method | `final brew`: heat, extract, milk, sugar, pour; `extract` abstract, `addMilk` hook |
| Observer | Low-stock alert once per threshold crossing, re-armed on refill |
| Versus snack machine | Manufactures from shared ingredients; change making is not the focus |
| Not used | Subclass per drink; Decorator for quantity-only add-ons |

## Quiz

```quiz
[
  {"q": "A latte needs beans, water and milk. Beans and water are available but milk is short. What should reserve() do?", "options": ["Hold the beans and water and wait for milk", "Hold everything and let brewing fail", "Hold nothing and report milk as missing", "Subtract the beans and water, then undo"], "answer": 2, "why": "All-or-nothing: check every ingredient first and change nothing if any is short."},
  {"q": "Why does each drink not get its own subclass?", "options": ["Java 8 limits the number of subclasses", "Drinks differ only in quantities and price, which are data", "Template Method forbids subclasses", "Subclasses cannot be stored in a map"], "answer": 1, "why": "Behaviour that does not vary per drink should not be split into classes; a Recipe value captures the differences."},
  {"q": "Milk falls from 220 to 100 (threshold 200), then to 20. How many alerts are raised?", "options": ["One", "Two", "None", "One per drink made"], "answer": 0, "why": "The alert is edge-triggered: raised on crossing below the threshold and re-armed only after a refill."},
  {"q": "In BrewProcess, what is addMilk?", "options": ["The template method", "An abstract step every subclass must implement", "A static helper", "A hook with a default that subclasses may override"], "answer": 3, "why": "addMilk has a steaming default; InfusionProcess overrides it to simmer, while extract is the abstract step."},
  {"q": "Four nozzles order 40 lattes against beans for 9 and milk for 10. How many succeed?", "options": ["10", "9", "Between 9 and 10 depending on timing", "40"], "answer": 1, "why": "Reservation checks every ingredient atomically, so beans limit the total to exactly nine and refused orders consume nothing."}
]
```
