---
title: Design a Food Delivery Service
importance: Medium
minutes: 26
summary: A food delivery order flow with a single-restaurant cart, an order lifecycle whose states carry their own cancellation rules, nearest-available agent assignment as a Strategy, tracking through Observers, and an atomic agent claim.
---

> **In one line:** Food delivery is an order state machine with three parties watching it, and the design is judged on two things: whether each state owns its rules (who may move it, what a cancellation refunds) and whether one delivery agent can ever be handed two orders at once.

> **Analogy:** Picture the pass in a busy restaurant kitchen. Tickets move along a rail from "ordered" to "cooking" to "ready", a board shows every waiter where each ticket is, and when a plate is ready the nearest free runner grabs it. A ticket cannot jump from "ordered" to "ready", and a dish already plated cannot be un-cooked. Where the analogy breaks: the runners are not in the room. They are spread across a city, they are offered jobs over a network, and two tickets can call the same runner in the same instant.

"Design a food delivery app like Swiggy, Zomato or DoorDash. Customers browse restaurants, add dishes to a cart, place an order, track it, and sometimes cancel. Delivery partners pick orders up from the restaurant." The shape of the problem is **a lifecycle with observers and one scarce resource**. The lifecycle (placed, accepted, preparing, ready, picked up, delivered, cancelled) is the backbone; customers, restaurants and dispatch all react to its transitions. The scarce resource is the delivery agent. A solid answer gives the lifecycle explicit legal transitions, attaches the cancellation rules to the states rather than to a long `if` in a service, makes agent choice a swappable policy, and makes the claim on an agent atomic.

## Requirements

### Clarifying questions

1. **Can one cart hold dishes from two restaurants?** No. One order, one kitchen, one pickup. Adding from a second restaurant is refused (real apps offer to clear the cart).
2. **Which order states?** PLACED, ACCEPTED (restaurant confirmed), PREPARING, READY, PICKED_UP, DELIVERED, and CANCELLED. Assume restaurants move it to PREPARING and READY, agents to PICKED_UP and DELIVERED.
3. **What can the customer cancel, and what is refunded?** Full refund before cooking starts (PLACED, ACCEPTED), half once PREPARING, no cancellation from READY onward. State these numbers; the point is where the rule lives.
4. **When is the agent assigned?** On ACCEPTED, so the agent travels while the food cooks. If nobody is free, the order waits in a queue and is assigned as soon as an agent is released.
5. **How do we pick the agent?** Nearest free agent to the restaurant, distance in city blocks; ties broken by id for determinism. Other policies are follow-ups.
6. **Who gets notified?** The customer on every transition; dispatch reacts to ACCEPTED, DELIVERED and CANCELLED. Restaurant dashboards are a third listener.
7. **Money?** Integer paise. A flat delivery fee of Rs 40. Taxes, surge fees and tips are follow-ups.
8. **Concurrency?** Many restaurants accept orders at the same moment, all near the same few agents. An agent must never be assigned two orders.

> **Interview tip:** When you list states, also list who is allowed to trigger each transition. It shows you have thought about the three apps (customer, restaurant, agent) that share one order, and it is where most interviewers take the next question.

### Functional

- Browse restaurants and menus; mark items unavailable and restaurants closed.
- Build a cart from one restaurant; refuse other restaurants and unavailable items.
- Place an order with a subtotal and delivery fee.
- Move the order through legal transitions only; refuse skips such as ACCEPTED to READY.
- Assign the nearest free agent on acceptance; queue the order if none is free; release the agent on delivery or cancellation and serve the queue.
- Cancel with a refund that depends on the state the order was in.
- Notify the customer of every transition.

### Non-functional

- **Consistency:** a transition is a single check-and-set, so a concurrent cancel and "ready" cannot both succeed.
- **No double assignment:** one agent, at most one active order (in this version).
- **Determinism:** ties in agent choice broken by id; demos print invariants.
- **Extensibility:** new assignment policies, new listeners and new states without editing the existing ones.

### Out of scope

Search and ranking, payments gateway integration, ETAs and routing, ratings, promotions, batching several orders per agent (a follow-up), restaurant onboarding and real maps. Locations are grid points.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Location` | A grid point with a city-block distance | `distanceTo` |
| `Restaurant`, `MenuItem` | A kitchen with its menu, open flag and item availability | `item` |
| `Cart` | Lines from exactly one restaurant; validates availability | `add`, `subtotal` |
| `Order` | One placed order: amounts, current status, assigned agent, listeners | `moveTo`, `assign`, `subscribe` |
| `OrderStatus` | Enum State: each constant lists its legal next states and its refund percent | `next`, `refundPercent` |
| `OrderListener` | Observer interface for transitions | `onStatus` |
| `CustomerApp` | Listener that sends tracking updates | `onStatus` |
| `DispatchService` | Listener that assigns agents on ACCEPTED, frees them at the end and serves the waiting queue | `onStatus`, `tryAssign` |
| `DeliveryAgent` | An agent with a location and an atomic busy flag | `tryClaim`, `release` |
| `AssignmentStrategy` | Strategy: rank candidate agents for an order | `rank` |
| `NearestAvailableStrategy` | Free agents sorted by distance to the restaurant, then id | `rank` |
| `FoodApp` | Facade for the customer: place and cancel | `place`, `cancel` |

**Relationships.** A `Restaurant` **composes** its `MenuItem`s. A `Cart` **aggregates** menu items (the items outlive any cart) and is associated with one restaurant. An `Order` copies the amounts it needs from the cart at placement, so later price changes do not alter a placed order; it keeps an **association** to its restaurant and, once assigned, to one `DeliveryAgent`. `Order` holds a list of `OrderListener`s it does not own. `DispatchService` **aggregates** the agent pool and **depends on** an `AssignmentStrategy` interface ([Dependency Inversion](#dependency-inversion-principle-dip)). `CustomerApp` and `DispatchService` **realize** `OrderListener`.

## Class diagram

```mermaid
classDiagram
    class Location {
        ~int x
        ~int y
        ~distanceTo(Location o) int
    }
    class Restaurant {
        ~String name
        ~boolean open
        ~item(String name, long paise) MenuItem
    }
    class MenuItem {
        ~String name
        ~long pricePaise
        ~boolean available
    }
    class Cart {
        ~add(Restaurant r, MenuItem item, int qty) boolean
        ~subtotal() long
    }
    class Order {
        ~String id
        ~long subtotal
        ~long deliveryFee
        -OrderStatus status
        -DeliveryAgent agent
        ~moveTo(OrderStatus to) OrderStatus
        ~assign(DeliveryAgent a)
        ~subscribe(OrderListener l)
    }
    class OrderStatus {
        <<enumeration>>
        PLACED
        ACCEPTED
        PREPARING
        READY
        PICKED_UP
        DELIVERED
        CANCELLED
        ~next() Set
        ~refundPercent() int
    }
    class OrderListener {
        <<interface>>
        +onStatus(Order o, OrderStatus from, OrderStatus to)
    }
    class CustomerApp
    class DispatchService {
        -Deque waiting
        ~tryAssign(Order o) boolean
    }
    class DeliveryAgent {
        ~String id
        ~tryClaim() boolean
        ~release()
    }
    class AssignmentStrategy {
        <<interface>>
        +rank(Order order, List agents) List
    }
    class NearestAvailableStrategy
    class FoodApp {
        ~place(String customer, Cart cart) Order
        ~cancel(Order o)
    }
    Restaurant *-- MenuItem
    Restaurant --> Location
    Cart o-- MenuItem
    Cart --> Restaurant
    Order --> Restaurant
    Order --> OrderStatus : current
    Order --> DeliveryAgent : assigned
    Order o-- OrderListener
    OrderListener <|.. CustomerApp
    OrderListener <|.. DispatchService
    DispatchService o-- DeliveryAgent
    DispatchService --> AssignmentStrategy
    AssignmentStrategy <|.. NearestAvailableStrategy
    FoodApp ..> Order : creates
```

## Patterns and why

**State, as an enum, in `OrderStatus`.** Each constant overrides `next()` with its legal exits and, where cancelling is still possible, `refundPercent()`. `Order.moveTo` asks the current constant whether the target is allowed, and nothing else in the code knows the transition table. An enum works here because the states hold no per-order data and their behaviour is small (a set and a number); the ATM article uses one class per state because its states run real logic. Both are the [State](#state) pattern; pick the lighter form when states are mostly rules.

**Observer, in `OrderListener` with `CustomerApp` and `DispatchService`.** The order does not know who cares about it. Tracking, dispatch and (later) restaurant dashboards, analytics or a refund processor subscribe. Dispatch reacting to ACCEPTED is what keeps assignment out of `Order`, so `Order` keeps a **Single Responsibility**. Listeners are called after the lock is released, so a slow notifier cannot block the next transition. See [Observer](#observer).

**Strategy, in `AssignmentStrategy` with `NearestAvailableStrategy`.** The policy only ranks; the dispatcher does the claiming. Because ranking is separate from claiming, a strategy cannot cause double assignment, whatever it does, and a new policy (fairness, ratings, batching) is a new class. That is the **Open/Closed Principle**. See [Strategy](#strategy).

**Facade, in `FoodApp`.** The customer-facing operations (place, cancel) hide the cart checks, order creation, listener wiring and refund rule. It is thin on purpose.

**Deliberately not used: one class per state.** Seven state classes with mostly empty methods would add noise without adding behaviour. If PREPARING later needs per-order data (a kitchen timer, partial readiness), promote that state to a class; the enum makes that change local.

> **Key insight:** The refund is computed from the state the order *actually left*, which `moveTo` returns from inside its lock. Reading the status first and cancelling second lets the kitchen move the order to PREPARING in between, and the customer gets a full refund for food that is already cooking.

## Key flow

```mermaid
sequenceDiagram
    actor R as Restaurant
    participant O as Order
    participant C as CustomerApp
    participant D as DispatchService
    participant S as NearestAvailableStrategy
    participant A as DeliveryAgent
    R->>O: moveTo(ACCEPTED)
    O->>O: PLACED.next() contains ACCEPTED
    O->>C: onStatus(PLACED, ACCEPTED)
    O->>D: onStatus(PLACED, ACCEPTED)
    D->>S: rank(order, agents)
    S-->>D: A1 (2 blocks), A2 (13 blocks)
    D->>A: tryClaim() on A1
    A-->>D: true
    D->>O: assign(A1)
    Note over D: if every claim fails, the order joins the waiting queue
```

The restaurant's accept is just a transition. The order validates it against the current state, commits it, and only then notifies listeners in subscription order. Dispatch ranks free agents and tries to claim them one by one: losing a race on A1 to another order is not an error, it simply moves to A2. When an order is delivered or cancelled, the same listener releases the agent and drains the waiting queue.

## Code

One file. The scenario covers a cart refused for mixing restaurants and for an unavailable item, three accepted orders with only two agents (one waits), a free cancellation that releases an agent to the waiting order, an illegal skip, a refused cancellation after pickup, a 50% refund while cooking, a double cancel and a closed restaurant.

```java
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

// ---- Model ----
final class Location {
    final int x, y;
    Location(int x, int y) { this.x = x; this.y = y; }
    int distanceTo(Location o) { return Math.abs(x - o.x) + Math.abs(y - o.y); }   // city blocks
}

class MenuItem {
    final String name; final long pricePaise; boolean available = true;
    MenuItem(String name, long pricePaise) { this.name = name; this.pricePaise = pricePaise; }
}

class Restaurant {
    final String name; final Location location; boolean open = true;
    final Map<String, MenuItem> menu = new LinkedHashMap<>();
    Restaurant(String name, Location location) { this.name = name; this.location = location; }
    MenuItem item(String name, long paise) { MenuItem m = new MenuItem(name, paise); menu.put(name, m); return m; }
}

class Cart {
    private Restaurant restaurant;
    private final Map<MenuItem, Integer> lines = new LinkedHashMap<>();
    boolean add(Restaurant r, MenuItem item, int qty) {
        if (restaurant != null && restaurant != r) { System.out.println("  cart refused: cart holds items from " + restaurant.name); return false; }
        if (!item.available) { System.out.println("  cart refused: " + item.name + " is unavailable"); return false; }
        restaurant = r;
        lines.merge(item, qty, Integer::sum);
        return true;
    }
    Restaurant restaurant() { return restaurant; }
    Map<MenuItem, Integer> lines() { return lines; }
    long subtotal() { long s = 0; for (Map.Entry<MenuItem, Integer> e : lines.entrySet()) s += e.getKey().pricePaise * e.getValue(); return s; }
}

// ---- Order lifecycle: State as an enum, each constant knows its exits and its cancellation rule ----
enum OrderStatus {
    PLACED     { Set<OrderStatus> next() { return EnumSet.of(ACCEPTED, CANCELLED); }  int refundPercent() { return 100; } },
    ACCEPTED   { Set<OrderStatus> next() { return EnumSet.of(PREPARING, CANCELLED); } int refundPercent() { return 100; } },
    PREPARING  { Set<OrderStatus> next() { return EnumSet.of(READY, CANCELLED); }     int refundPercent() { return 50; } },
    READY      { Set<OrderStatus> next() { return EnumSet.of(PICKED_UP); } },
    PICKED_UP  { Set<OrderStatus> next() { return EnumSet.of(DELIVERED); } },
    DELIVERED  { Set<OrderStatus> next() { return EnumSet.noneOf(OrderStatus.class); } },
    CANCELLED  { Set<OrderStatus> next() { return EnumSet.noneOf(OrderStatus.class); } };

    abstract Set<OrderStatus> next();
    int refundPercent() { return 0; }   // only reachable states with a CANCELLED exit override this
}

interface OrderListener { void onStatus(Order order, OrderStatus from, OrderStatus to); }

class Order {
    final String id; final String customer; final Restaurant restaurant;
    final long subtotal, deliveryFee;
    private OrderStatus status = OrderStatus.PLACED;
    private DeliveryAgent agent;
    private final List<OrderListener> listeners = new ArrayList<>();

    Order(String id, String customer, Cart cart, long deliveryFee) {
        this.id = id; this.customer = customer; this.restaurant = cart.restaurant();
        this.subtotal = cart.subtotal(); this.deliveryFee = deliveryFee;
    }
    void subscribe(OrderListener l) { listeners.add(l); }
    synchronized OrderStatus status() { return status; }
    synchronized DeliveryAgent agent() { return agent; }
    synchronized void assign(DeliveryAgent a) { agent = a; }
    long total() { return subtotal + deliveryFee; }

    // Returns the state we left, or null if the transition is illegal. Check and set are one step.
    OrderStatus moveTo(OrderStatus to) {
        OrderStatus from;
        synchronized (this) {
            if (!status.next().contains(to)) { System.out.println("  " + id + " refused: " + status + " -> " + to); return null; }
            from = status;
            status = to;
        }
        for (OrderListener l : listeners) l.onStatus(this, from, to);   // notify outside the lock
        return from;
    }
}

// ---- Delivery agents and assignment Strategy ----
class DeliveryAgent {
    final String id; final Location location;
    private final AtomicBoolean busy = new AtomicBoolean(false);
    DeliveryAgent(String id, Location location) { this.id = id; this.location = location; }
    boolean isFree() { return !busy.get(); }
    boolean tryClaim() { return busy.compareAndSet(false, true); }   // the one contention point
    void release() { busy.set(false); }
}

interface AssignmentStrategy { List<DeliveryAgent> rank(Order order, List<DeliveryAgent> agents); }

class NearestAvailableStrategy implements AssignmentStrategy {
    public List<DeliveryAgent> rank(Order order, List<DeliveryAgent> agents) {
        List<DeliveryAgent> free = new ArrayList<>();
        for (DeliveryAgent a : agents) if (a.isFree()) free.add(a);
        Location r = order.restaurant.location;
        free.sort(Comparator.comparingInt((DeliveryAgent a) -> a.location.distanceTo(r)).thenComparing(a -> a.id));
        return free;
    }
}

// ---- Dispatch: an observer that assigns on ACCEPTED and frees agents at the end ----
class DispatchService implements OrderListener {
    private final List<DeliveryAgent> agents;
    private final AssignmentStrategy strategy;
    private final Deque<Order> waiting = new ArrayDeque<>();
    DispatchService(List<DeliveryAgent> agents, AssignmentStrategy strategy) { this.agents = agents; this.strategy = strategy; }

    boolean tryAssign(Order o) {
        for (DeliveryAgent a : strategy.rank(o, agents)) {
            if (a.tryClaim()) { o.assign(a); System.out.println("  " + o.id + " assigned to " + a.id); return true; }
        }
        return false;
    }

    public void onStatus(Order o, OrderStatus from, OrderStatus to) {
        if (to == OrderStatus.ACCEPTED) {
            synchronized (waiting) {   // try and enqueue under one lock, so a release cannot slip in between
                if (!tryAssign(o)) { waiting.addLast(o); System.out.println("  " + o.id + " waiting for an agent"); }
            }
        }
        if (to == OrderStatus.CANCELLED) { synchronized (waiting) { waiting.remove(o); } }   // a cancelled order must not take an agent later
        if ((to == OrderStatus.DELIVERED || to == OrderStatus.CANCELLED) && o.agent() != null) {
            System.out.println("  " + o.agent().id + " is free again");
            o.agent().release();
            synchronized (waiting) {
                while (!waiting.isEmpty() && tryAssign(waiting.peekFirst())) waiting.pollFirst();
            }
        }
    }
}

class CustomerApp implements OrderListener {
    public void onStatus(Order o, OrderStatus from, OrderStatus to) {
        System.out.println("  [notify " + o.customer + "] " + o.id + " " + from + " -> " + to);
    }
}

// ---- Facade ----
class FoodApp {
    static final long DELIVERY_FEE = 4000;
    private final List<OrderListener> listeners;
    private int seq;
    FoodApp(OrderListener... listeners) { this.listeners = Arrays.asList(listeners); }

    Order place(String customer, Cart cart) {
        Restaurant r = cart.restaurant();
        if (r == null) { System.out.println("  place refused: empty cart"); return null; }
        if (!r.open) { System.out.println("  place refused: " + r.name + " is closed"); return null; }
        Order o = new Order("O" + (++seq), customer, cart, DELIVERY_FEE);
        for (OrderListener l : listeners) o.subscribe(l);
        System.out.println("  " + o.id + " placed at " + r.name + ", total " + rupees(o.total()));
        return o;
    }

    // The refund depends on the state the order actually left, read atomically by moveTo.
    void cancel(Order o) {
        OrderStatus from = o.moveTo(OrderStatus.CANCELLED);
        if (from == null) return;
        int pct = from.refundPercent();
        System.out.println("  " + o.id + " refund " + rupees(o.total() * pct / 100) + " (" + pct + "% in " + from + ")");
    }

    static String rupees(long paise) { return String.format("Rs %d.%02d", paise / 100, paise % 100); }
}

public class Main {
    public static void main(String[] args) {
        Restaurant tandoor = new Restaurant("Tandoor Town", new Location(0, 0));
        MenuItem tikka = tandoor.item("Paneer Tikka", 24000), naan = tandoor.item("Butter Naan", 4500);
        MenuItem biryani = tandoor.item("Biryani", 30000);
        Restaurant sushi = new Restaurant("Sushi Bay", new Location(8, 8));
        MenuItem roll = sushi.item("Salmon Roll", 52000);

        List<DeliveryAgent> agents = Arrays.asList(new DeliveryAgent("A1", new Location(1, 1)), new DeliveryAgent("A2", new Location(6, 7)));
        FoodApp app = new FoodApp(new CustomerApp(), new DispatchService(agents, new NearestAvailableStrategy()));

        System.out.println("> meera fills a cart");
        Cart c1 = new Cart();
        c1.add(tandoor, tikka, 2); c1.add(tandoor, naan, 3);
        c1.add(sushi, roll, 1);
        biryani.available = false;
        c1.add(tandoor, biryani, 1);
        Order o1 = app.place("meera", c1);

        System.out.println("> restaurants accept three orders");
        o1.moveTo(OrderStatus.ACCEPTED);
        Cart c2 = new Cart(); c2.add(sushi, roll, 2);
        Order o2 = app.place("kabir", c2);
        o2.moveTo(OrderStatus.ACCEPTED);
        Cart c3 = new Cart(); c3.add(tandoor, naan, 4);
        Order o3 = app.place("zoya", c3);
        o3.moveTo(OrderStatus.ACCEPTED);

        System.out.println("> kabir cancels before cooking starts");
        app.cancel(o2);

        System.out.println("> O1 skips a step, then runs to delivery");
        o1.moveTo(OrderStatus.READY);
        o1.moveTo(OrderStatus.PREPARING); o1.moveTo(OrderStatus.READY); o1.moveTo(OrderStatus.PICKED_UP);
        app.cancel(o1);
        o1.moveTo(OrderStatus.DELIVERED);

        System.out.println("> zoya cancels while the food is cooking");
        o3.moveTo(OrderStatus.PREPARING);
        app.cancel(o3);
        app.cancel(o3);

        System.out.println("> ordering from a closed restaurant");
        sushi.open = false;
        Cart c4 = new Cart(); c4.add(sushi, roll, 1);
        app.place("meera", c4);
    }
}
```

```output
> meera fills a cart
  cart refused: cart holds items from Tandoor Town
  cart refused: Biryani is unavailable
  O1 placed at Tandoor Town, total Rs 655.00
> restaurants accept three orders
  [notify meera] O1 PLACED -> ACCEPTED
  O1 assigned to A1
  O2 placed at Sushi Bay, total Rs 1080.00
  [notify kabir] O2 PLACED -> ACCEPTED
  O2 assigned to A2
  O3 placed at Tandoor Town, total Rs 220.00
  [notify zoya] O3 PLACED -> ACCEPTED
  O3 waiting for an agent
> kabir cancels before cooking starts
  [notify kabir] O2 ACCEPTED -> CANCELLED
  A2 is free again
  O3 assigned to A2
  O2 refund Rs 1080.00 (100% in ACCEPTED)
> O1 skips a step, then runs to delivery
  O1 refused: ACCEPTED -> READY
  [notify meera] O1 ACCEPTED -> PREPARING
  [notify meera] O1 PREPARING -> READY
  [notify meera] O1 READY -> PICKED_UP
  O1 refused: PICKED_UP -> CANCELLED
  [notify meera] O1 PICKED_UP -> DELIVERED
  A1 is free again
> zoya cancels while the food is cooking
  [notify zoya] O3 ACCEPTED -> PREPARING
  [notify zoya] O3 PREPARING -> CANCELLED
  A2 is free again
  O3 refund Rs 110.00 (50% in PREPARING)
  O3 refused: CANCELLED -> CANCELLED
> ordering from a closed restaurant
  place refused: Sushi Bay is closed
```

Order O3 waits because both agents are busy; kabir's cancellation of O2 frees A2, and the dispatcher hands A2 to O3 before the refund line is printed, because listeners run inside `moveTo`. The refusal `ACCEPTED -> READY` comes from the enum, not from a check in the scenario. Meera's cancel after pickup is refused because PICKED_UP has no exit to CANCELLED, which is the "no cancellation from READY onward" rule expressed as a missing arrow. Zoya's refund is 50% of Rs 220 because the order left PREPARING; her second cancel is refused by the terminal state.

> **Watch out:** Do not compute the refund from `order.status()` read before the cancel. Use the state the transition left, returned atomically. Otherwise a kitchen update that lands between the read and the cancel changes what the customer should be refunded.

## Concurrency and edge cases

Contention points:

1. **The agent.** Many orders are accepted at once, and the nearest agent is nearest for all of them. Ranking reads a snapshot of who is free; the claim is `AtomicBoolean.compareAndSet(false, true)`, so exactly one order wins each agent and the losers move to the next candidate. A ranked list can be stale; that is fine, because the claim re-checks. See [Atomic Operations and CAS](#atomic-operations-and-cas).
2. **The order itself.** The customer cancels while the restaurant marks it ready. `moveTo` checks and sets under the order's lock, so one transition wins and the other is refused against the new state.
3. **The waiting queue.** Releases from several deliveries can drain it at once; the queue is guarded by its own lock, and each waiting order is still claimed through `tryClaim`.

The demo runs 300 rounds of eight orders accepted together against five free agents.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

class Agent {
    final String id; final int distance;            // distance to the restaurant, all orders from one kitchen
    final AtomicBoolean busy = new AtomicBoolean();
    final AtomicInteger claims = new AtomicInteger();
    Agent(String id, int distance) { this.id = id; this.distance = distance; }
    boolean tryClaim() {
        if (!busy.compareAndSet(false, true)) return false;
        claims.incrementAndGet();
        return true;
    }
}

public class Main {
    // Rank free agents by distance, then claim the first one we can; a lost race just moves to the next.
    static Agent assign(List<Agent> agents) {
        List<Agent> ranked = new ArrayList<>();
        for (Agent a : agents) if (!a.busy.get()) ranked.add(a);
        ranked.sort(Comparator.comparingInt((Agent a) -> a.distance).thenComparing(a -> a.id));
        for (Agent a : ranked) if (a.tryClaim()) return a;
        return null;
    }

    public static void main(String[] args) throws Exception {
        int rounds = 300, orders = 8;
        int badRounds = 0, wrongCount = 0;
        ExecutorService pool = Executors.newFixedThreadPool(orders);
        for (int r = 0; r < rounds; r++) {
            List<Agent> agents = new ArrayList<>();
            for (int i = 1; i <= 5; i++) agents.add(new Agent("A" + i, i));
            CountDownLatch start = new CountDownLatch(1);
            List<Future<Agent>> results = new ArrayList<>();
            for (int o = 0; o < orders; o++) results.add(pool.submit(() -> { start.await(); return assign(agents); }));
            start.countDown();
            int assigned = 0, waiting = 0;
            for (Future<Agent> f : results) { if (f.get(5, TimeUnit.SECONDS) != null) assigned++; else waiting++; }
            for (Agent a : agents) if (a.claims.get() > 1) badRounds++;
            if (assigned != 5 || waiting != 3) wrongCount++;
        }
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        System.out.println(rounds + " rounds: 8 orders accepted at once, 5 free agents");
        System.out.println("  rounds not ending with 5 assigned and 3 waiting: " + wrongCount);
        System.out.println("  agents given two orders: " + badRounds);
    }
}
```

```output
300 rounds: 8 orders accepted at once, 5 free agents
  rounds not ending with 5 assigned and 3 waiting: 0
  agents given two orders: 0
```

In every round five orders get agents, three wait, and no agent is claimed twice. The program prints only invariants, so the output is stable from run to run even though which order gets which agent varies. A check-then-set version (`if (!busy) busy = true`) would intermittently show agents with two orders. See [Thread Safety](#thread-safety).

Edge cases to mention:

- **Cart from two restaurants:** refused; real apps ask to clear the cart.
- **Item becomes unavailable after it is in the cart:** check again at placement and at acceptance; the restaurant can also reject a PLACED order (PLACED to CANCELLED, full refund).
- **No agent free:** the order waits; it is served first-in, first-out when an agent is released.
- **Agent's phone dies after pickup:** the order is stuck in PICKED_UP; operations need a manual reassign transition with an audit trail.
- **Duplicate "place order" taps:** give placement an idempotency key from the client so a retry returns the same order. See [Idempotency](#idempotency).
- **Cancel during handover:** the lock on the order decides; whichever transition commits first wins.
- **Restaurant closes with accepted orders:** let them finish; only new placements are refused.
- **Refund rounding:** integer paise; 50% of an odd amount rounds down, so state the rounding rule.

## Follow-ups interviewers ask

**1. "Prefer agents who have done fewer deliveries today."** A new `AssignmentStrategy`. `DispatchService`, `Order` and `OrderStatus` are unchanged.

```java
class FairNearbyStrategy implements AssignmentStrategy {
    private final Map<String, Integer> deliveriesToday;
    private final int radius;
    FairNearbyStrategy(Map<String, Integer> deliveriesToday, int radius) { this.deliveriesToday = deliveriesToday; this.radius = radius; }
    public List<DeliveryAgent> rank(Order order, List<DeliveryAgent> agents) {
        List<DeliveryAgent> near = new ArrayList<>();
        for (DeliveryAgent a : agents)
            if (a.isFree() && a.location.distanceTo(order.restaurant.location) <= radius) near.add(a);
        near.sort(Comparator.comparingInt((DeliveryAgent a) -> deliveriesToday.getOrDefault(a.id, 0)).thenComparing(a -> a.id));
        return near;
    }
}
```

**2. "Agents can decline an offer."** Assignment becomes offer-and-accept with a timeout; decliners are skipped for that order. Only `DispatchService` changes. The Practice section builds it.

**3. "Batch two orders from the same restaurant onto one agent."** Replace the agent's boolean with a capacity counter (`AtomicInteger` with a compare-and-set loop up to 2), and add a strategy that ranks agents already heading to that restaurant first.

**4. "Add a restaurant dashboard and SMS notifications."** New `OrderListener`s subscribed at placement. Nothing else changes.

**5. "Add a 'delayed' state when the kitchen is late."** One enum constant and two arrows (PREPARING to DELAYED, DELAYED to READY). Because cancellation is in the table, you decide right there whether a delayed order may be cancelled for free.

**6. "Coupons and surge fees."** A `PricingPolicy` applied at placement, producing an immutable price breakdown stored on the order. The lifecycle does not change.

**7. "Scale dispatch across a city."** Partition agents by area (a grid of cells), rank only the restaurant's cell and its neighbours, and keep the claim atomic per agent. The interfaces stay the same.

## Common mistakes

- **Status as a free-form string or setter.** Any code can set any state. Fix: a transition table and one `moveTo`.
- **Cancellation rules in a big `if` in the service.** Every new state edits it. Fix: the refund rule lives on the state.
- **Refund from a status read before the cancel.** A race refunds the wrong amount. Fix: use the state returned by the atomic transition.
- **Picking an agent and then marking it busy in two steps.** Two orders take the same agent. Fix: compare-and-set claim, and move on if it fails.
- **Assignment inside `Order`.** The order now knows about agents, distance and queues. Fix: a dispatch listener with a strategy.
- **Notifying listeners while holding the order lock.** A slow SMS gateway blocks the kitchen. Fix: commit under the lock, notify after.
- **`double` for prices.** Fix: long paise.

## Interview questions

**Q: Why model the order lifecycle as State rather than a status field with setters?**
Because the legal transitions are the business rules: no READY before PREPARING, no cancel after pickup. With a transition table, the rules sit in one place and illegal moves are refused uniformly. With setters, every caller must remember them.

**Q: Why is `OrderStatus` an enum and not seven classes?**
The states carry no per-order data and their behaviour is a set of exits and a refund percent, which fits constant-specific methods. Separate classes pay off when states run real logic, as in an ATM session. Promoting one state to a class later is a local change.

**Q: Where does the cancellation policy live, and why there?**
On the states: `refundPercent()` on each constant, and "not cancellable" is simply the absence of a CANCELLED exit. Adding or reordering states then updates the policy in the same edit, instead of in a separate `switch` that drifts out of date.

**Q: How does dispatch get triggered without `Order` knowing about agents?**
Dispatch is an `OrderListener`. It reacts to ACCEPTED by ranking and claiming an agent, and to DELIVERED or CANCELLED by releasing the agent and serving the waiting queue. `Order` only publishes transitions.

**Q: What does the assignment strategy do, and what does it not do?**
It ranks candidates for an order. It does not claim them. Keeping claiming in the dispatcher means no strategy can break the one-order-per-agent invariant, however it ranks.

**Q: Follow-up: two restaurants accept orders at the same moment and both pick agent A1. What happens?**
Both call `tryClaim` on A1; the compare-and-set lets exactly one win. The loser moves to its next candidate, or joins the waiting queue if none is left. Nobody is assigned twice.

**Q: Follow-up: the customer cancels at the exact moment the kitchen marks the order ready. What is refunded?**
Both transitions go through `moveTo`, which checks and sets under the order's lock. If the cancel commits first from PREPARING, the refund is 50% and the READY move is refused. If READY commits first, the cancel is refused. The refund is always computed from the state the cancel actually left.

**Q: Follow-up: no agent is free for ten minutes. What does the system do?**
The order waits in the dispatcher's queue in arrival order. Each release drains the queue as far as free agents allow. A real system would also widen the search radius over time and notify the customer of the delay.

**Q: How would you prevent duplicate orders when the customer taps "place order" twice?**
The client sends an idempotency key with the placement; the service stores key to order id and returns the existing order on a repeat. The key is created once per checkout, not per tap.

## Practice

Agents now receive offers instead of being assigned. Offer the order to the best-ranked free agent, hold that agent while the offer is open, and on a decline or timeout release the hold and offer it to the next one. An agent who declined an order is never offered that order again. If nobody accepts, the order waits and is retried later.

**Hint:** Keep a map from order id to the set of agents who declined it, exclude them when ranking, and use the same compare-and-set claim to hold an agent while you wait for the answer.

<details>
<summary>Show solution</summary>

The `AgentResponder` stands in for the agent's phone and is scripted, so the test is deterministic. The hold is the busy flag: while A1 considers O1, no other order can be offered A1. A decline releases the hold and records the agent in the order's decline set.

```java
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

class Agent {
    final String id; final int distance;
    final AtomicBoolean busy = new AtomicBoolean();
    Agent(String id, int distance) { this.id = id; this.distance = distance; }
}

// The agent's phone: accepts, declines, or never answers (timeout). Scripted for the test.
interface AgentResponder { String respond(Agent agent, String orderId); }

class OfferDispatcher {
    private final List<Agent> agents;
    private final AgentResponder responder;
    private final Map<String, Set<String>> declined = new HashMap<>();   // orderId -> agents who said no
    OfferDispatcher(List<Agent> agents, AgentResponder responder) { this.agents = agents; this.responder = responder; }

    Agent offer(String orderId) {
        Set<String> skip = declined.computeIfAbsent(orderId, k -> new HashSet<>());
        List<Agent> ranked = new ArrayList<>();
        for (Agent a : agents) if (!a.busy.get() && !skip.contains(a.id)) ranked.add(a);
        ranked.sort(Comparator.comparingInt((Agent a) -> a.distance).thenComparing(a -> a.id));
        for (Agent a : ranked) {
            if (!a.busy.compareAndSet(false, true)) continue;      // hold the agent while the offer is open
            String answer = responder.respond(a, orderId);
            if (answer.equals("accept")) { System.out.println("  " + orderId + ": " + a.id + " accepted"); return a; }
            a.busy.set(false);                                      // release the hold
            skip.add(a.id);
            System.out.println("  " + orderId + ": " + a.id + " " + answer + ", trying next");
        }
        System.out.println("  " + orderId + ": no agent accepted, order waits");
        return null;
    }
}

public class Main {
    public static void main(String[] args) {
        List<Agent> agents = Arrays.asList(new Agent("A1", 1), new Agent("A2", 2), new Agent("A3", 4));
        Map<String, String> script = new HashMap<>();
        script.put("O1/A1", "declined"); script.put("O1/A2", "timed out");
        script.put("O2/A1", "declined"); script.put("O2/A2", "declined");
        AgentResponder phone = (a, o) -> script.getOrDefault(o + "/" + a.id, "accept");
        OfferDispatcher d = new OfferDispatcher(agents, phone);

        System.out.println("> O1");
        d.offer("O1");
        System.out.println("> O2");
        d.offer("O2");
        System.out.println("> O2 retried, decliners are not asked again");
        d.offer("O2");
        System.out.println("> A3 delivers O1, O2 retried");
        agents.get(2).busy.set(false);
        d.offer("O2");
    }
}
```

```output
> O1
  O1: A1 declined, trying next
  O1: A2 timed out, trying next
  O1: A3 accepted
> O2
  O2: A1 declined, trying next
  O2: A2 declined, trying next
  O2: no agent accepted, order waits
> O2 retried, decliners are not asked again
  O2: no agent accepted, order waits
> A3 delivers O1, O2 retried
  O2: A3 accepted
```

O1 goes to A3 after one decline and one timeout. O2 is declined by both near agents while A3 is busy, so it waits; the retry does not ask A1 and A2 again. When A3 is free, O2 is offered to A3 and accepted.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Order lifecycle with observers plus one scarce resource |
| States | PLACED, ACCEPTED, PREPARING, READY, PICKED_UP, DELIVERED, CANCELLED |
| Transitions | One `moveTo` checks the current state's exits under a lock |
| Cancellation | Refund percent on the state; no CANCELLED exit means no cancel |
| Assignment | Strategy ranks, dispatcher claims with compare-and-set |
| Observers | Customer tracking and dispatch react to transitions |
| Waiting | No free agent: queue, drain on release |
| Money | Long paise; refunds from the state actually left |

## Quiz

```quiz
[
  {"q": "Where should the rule 'no cancellation after the food is ready' live?", "options": ["In the CustomerApp listener", "In the transition table: READY and later states have no CANCELLED exit", "In NearestAvailableStrategy", "In the Cart"], "answer": 1, "why": "Cancellation is a transition; keeping it in the state table means adding states updates the rule in the same place."},
  {"q": "Two orders are accepted at once and both rank agent A1 first. What guarantees A1 gets only one?", "options": ["Sorting agents by id", "A volatile list of agents", "Calling the strategy inside a synchronized block", "compareAndSet(false, true) on A1's busy flag"], "answer": 3, "why": "The claim is a single atomic step; the losing order sees false and moves to its next candidate."},
  {"q": "Why does cancel() compute the refund from the value moveTo returns?", "options": ["The returned value is the state the order actually left, read atomically", "It is faster than calling status()", "Enums cannot be read twice", "Listeners change the status after notification"], "answer": 0, "why": "Reading the status separately leaves a window in which the kitchen can move the order and change the correct refund."},
  {"q": "What is the AssignmentStrategy's job in this design?", "options": ["Claim the agent and assign the order", "Move the order to PICKED_UP", "Rank candidate agents; the dispatcher does the claiming", "Notify the customer"], "answer": 2, "why": "Separating ranking from claiming means no ranking policy can break the one-order-per-agent invariant."},
  {"q": "No agent is free when an order is accepted. What does DispatchService do?", "options": ["Cancels the order with a full refund", "Queues the order and assigns it when a delivery or cancellation releases an agent", "Assigns the nearest busy agent anyway", "Throws an exception to the restaurant"], "answer": 1, "why": "Release events drive the waiting queue, so orders are served in arrival order as agents free up."}
]
```
