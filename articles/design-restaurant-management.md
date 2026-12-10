---
title: Design a Restaurant Management System
importance: Medium
minutes: 28
summary: A restaurant system with table reservations that never overlap, a menu built as a Composite, kitchen tickets that move through Placed, Preparing, Ready and Served as a State machine, waiters notified through Observer, and a bill with tax, tip and an exact split in paise.
---

> **In one line:** A restaurant system is three small designs joined by an order: a reservation book that must never give one table to two parties, a kitchen ticket whose status can only move forward one legal step at a time, and a bill whose split always adds up to the last paisa.

> **Analogy:** The host has a book with one column per table and pencils in each party for a two-hour block. The waiter writes an order on a slip, the slip goes onto the kitchen rail, a cook takes it down and starts it, puts the plates under the heat lamp and rings the bell, and the waiter for that table carries them out. At the end the waiter adds up the slips, adds tax and tip, and divides it among the diners. Where the analogy breaks: on a real rail a cook physically takes the slip, so two cooks cannot both start it; in software, "taking the slip" has to be made atomic on purpose.

"Design a restaurant management system: table reservations, ordering, the kitchen, and billing." The shape of the problem is **three loosely coupled workflows sharing an order**. Reservations are an interval-scheduling problem with a contention point (two hosts, one table, same evening). The kitchen is a state machine with several actors (waiter places, chef prepares, waiter serves) and a notification when food is ready. Billing is arithmetic, but money arithmetic, where rounding and splitting are where candidates lose marks. Interviewers usually let you pick the depth; a good answer sketches all three, then goes deep on the ticket lifecycle and the reservation race.

## Requirements

### Clarifying questions

1. **How long does a reservation hold a table?** A fixed two-hour slot from the booking time. Back-to-back bookings (one ends at 21:00, the next starts at 21:00) are allowed.
2. **How is a table chosen?** The smallest free table that seats the party, so large tables stay available for large parties. Assume the policy may change.
3. **Can tables be combined for big parties?** Not in the base design; a party too big for any single table is refused. Combining is a follow-up.
4. **What are the ticket states?** Placed, Preparing, Ready, Served, plus Cancelled. Each moves only to the next one; cancellation is allowed only while Placed.
5. **Who moves a ticket?** A chef claims a Placed ticket and later marks it Ready; the waiter marks it Served. Two chefs must not both claim the same ticket.
6. **Who is notified, and when?** The waiter responsible for the table is told when the order is Ready; a kitchen display shows every change.
7. **What is on the bill?** Item totals, tax at 5% of the subtotal, and an optional tip as a percentage of the subtotal. Money is `long` paise; percentages round half up.
8. **How is the bill split?** Equally by default, with leftover paise going to the first payers so the shares add up exactly. Split by items is a follow-up.
9. **Is the menu flat?** No, it has sections (Starters, Mains, Drinks) and could have sub-sections; items need a lookup by name.

> **Interview tip:** Say early that you will model money as integer paise and the ticket lifecycle as an explicit state machine. Those two choices pre-empt the two most common probing questions ("what about rounding?" and "what stops a waiter serving food that has not been cooked?").

### Functional

- Reserve a table for a party at a time; refuse if no suitable table is free for the whole slot.
- Show the menu by section and look up items by name.
- Place an order for a table, creating a kitchen ticket.
- Move a ticket forward one step at a time; refuse skipped or repeated steps; cancel only before preparation starts.
- Notify the table's waiter when an order is Ready; show every change on a kitchen display.
- Produce a bill with subtotal, tax, tip and total, and split it equally among diners.

### Non-functional

- **No double booking:** one table, one party, per overlapping interval, even with several hosts booking at once.
- **No double claim:** a ticket is started by exactly one chef.
- **Exact money:** shares add up to the total; no floating point.
- **Extensibility:** new table-assignment policies, new listeners (an SMS to the guest, a metrics counter) and new menu sections without changing existing classes.

### Out of scope

Payment processing, inventory of ingredients, staff scheduling, delivery and takeaway (see [Design a Food Delivery Service](#design-food-delivery)), discounts and loyalty, and persistence.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Table` | Immutable id and seat count | fields only |
| `Reservation` | A party, a table and a two-hour interval | `overlaps` |
| `ReservationBook` | Finds free tables for an interval and books one atomically | `reserve` |
| `TableAssignmentStrategy` | Picks a table from the free ones for a party | `choose` |
| `SmallestFitStrategy` | Smallest table that seats the party | `choose` |
| `MenuComponent` | Composite interface for items and sections | `print`, `find` |
| `MenuItem`, `MenuSection` | Leaf with a price; container of components | `print`, `find`, `add` |
| `Order` | Immutable record of what a table ordered: id, table and an unmodifiable list of items | none (data only) |
| `OrderItem` | One menu item and its quantity | `total` |
| `KitchenTicket` | Holds an order's status; moves it forward under a lock; notifies listeners | `advance`, `cancel` |
| `TicketStatus` | Enum State: each constant knows its only next status and whether it can be cancelled | `next`, `cancellable` |
| `TicketListener` | Observer interface for status changes | `statusChanged` |
| `Waiter` | Listener that reacts to Ready orders for its tables | `statusChanged` |
| `Kitchen` | Creates tickets with ids and shares the listener list | `place`, `subscribe` |
| `Bill` | Subtotal, tax, tip, total and equal split in paise | `total`, `splitEqually` |

**Relationships.** `ReservationBook` **aggregates** the `Table`s (they exist independently of the book) and **composes** its `Reservation`s; it holds a `TableAssignmentStrategy` injected through the constructor. Each `Reservation` has an **association** with one `Table`. `MenuSection` **composes** child `MenuComponent`s, which is the Composite. An `Order` **composes** its `OrderItem`s, and each `OrderItem` is **associated** with a `MenuItem`. A `KitchenTicket` **composes** its `Order` and has an **association** with the shared listener list. `Waiter` **realizes** `TicketListener`. `Bill` **depends** on orders only while computing.

## Class diagram

```mermaid
classDiagram
    class Table {
        +String id
        +int seats
    }
    class Reservation {
        +String guest
        +int partySize
        +LocalDateTime start
        +LocalDateTime end
        +overlaps(LocalDateTime s, LocalDateTime e) boolean
    }
    class ReservationBook {
        -List tables
        -List reservations
        +reserve(String guest, int partySize, LocalDateTime start) Optional
    }
    class TableAssignmentStrategy {
        <<interface>>
        +choose(List free, int partySize) Optional
    }
    class SmallestFitStrategy
    class MenuComponent {
        <<interface>>
        +print(String indent)
        +find(String name) Optional
    }
    class MenuItem {
        +String name
        +long price
    }
    class MenuSection {
        +String name
        +add(MenuComponent c) MenuSection
    }
    class Order {
        +int id
        +String tableId
        +List items
    }
    class OrderItem {
        +int qty
        +total() long
    }
    class KitchenTicket {
        -TicketStatus status
        +advance(TicketStatus expected, String by) String
        +cancel(String by) String
    }
    class TicketStatus {
        <<enumeration>>
        PLACED
        PREPARING
        READY
        SERVED
        CANCELLED
        +next() TicketStatus
        +cancellable() boolean
    }
    class TicketListener {
        <<interface>>
        +statusChanged(KitchenTicket t, TicketStatus from, TicketStatus to)
    }
    class Waiter
    class Kitchen {
        +place(String tableId, List items) KitchenTicket
        +subscribe(TicketListener l)
    }
    class Bill {
        +long subtotal
        +long tax
        +long tip
        +total() long
        +splitEqually(int ways)
    }
    ReservationBook o-- Table
    ReservationBook *-- Reservation
    ReservationBook --> TableAssignmentStrategy
    TableAssignmentStrategy <|.. SmallestFitStrategy
    Reservation --> Table
    MenuComponent <|.. MenuItem
    MenuComponent <|.. MenuSection
    MenuSection *-- MenuComponent : children
    Order *-- OrderItem
    OrderItem --> MenuItem
    Kitchen ..> KitchenTicket : creates
    KitchenTicket *-- Order
    KitchenTicket --> TicketStatus
    KitchenTicket --> TicketListener : notifies
    TicketListener <|.. Waiter
    Bill ..> Order
```

## Patterns and why

**State, in `TicketStatus`.** Each enum constant overrides `next()` to name the single status it may move to, and `PLACED` alone overrides `cancellable()`. `KitchenTicket.advance(expected, by)` accepts a move only when `status.next() == expected`, so skipping (Placed straight to Served), repeating (a second chef claiming a Preparing ticket) and moving backwards are all refused by one comparison. Passing the expected target, rather than calling a bare `advance()`, matters: a waiter who taps "served" twice should be refused, not silently push the ticket through two states. Constant-specific methods on an enum are Java's most compact form of the State pattern; when states need their own fields or collaborators, graduate to a class per state. See [State](#state).

**Observer, in `TicketListener`, `Waiter` and the kitchen display.** A status change matters to different people for different reasons: the waiter for that table cares about Ready, the display cares about everything, a future guest-SMS listener cares about Ready for takeaway orders. `KitchenTicket` calls every listener after releasing its lock and does not know what they do. New reactions are new listeners, which is the **Open/Closed Principle**. See [Observer](#observer).

**Composite, in `MenuComponent`, `MenuItem` and `MenuSection`.** Printing a menu and finding an item by name both recurse the same way over sections and items, and a section can contain sub-sections ("Mains / Vegetarian") with no change in code. The client calls `menu.find("Dal Makhani")` without knowing the depth. See [Composite](#composite).

**Strategy, in `TableAssignmentStrategy`.** Smallest-fit is one policy; "prefer window tables", "keep the six-seater for walk-ins" and "combine two tables" are others. `ReservationBook` computes the free tables and lets the strategy choose. See [Strategy](#strategy).

**Deliberately not used: a separate State class per ticket status.** Five classes with mostly "refuse" methods would add bulk for a strictly linear lifecycle. The enum keeps all transitions visible in eight lines, and `KitchenTicket` still has one place where transitions are enforced.

> **Key insight:** The ticket lock covers only "read status, check the transition, write status". Listeners run after it is released. That keeps two chefs from claiming the same ticket while letting a slow notification (a printer, a pager) never block the kitchen.

## Key flow

```mermaid
sequenceDiagram
    actor Arjun as Chef Arjun
    actor Bina as Chef Bina
    participant TK as KitchenTicket
    participant TS as TicketStatus
    participant W as Waiter
    Arjun->>TK: advance(PREPARING, "chef Arjun")
    TK->>TS: PLACED.next()
    TS-->>TK: PREPARING
    TK-->>Arjun: ok
    Bina->>TK: advance(PREPARING, "chef Bina")
    TK->>TS: PREPARING.next()
    TS-->>TK: READY
    TK-->>Bina: refused
    Arjun->>TK: advance(READY, "chef Arjun")
    TK->>W: statusChanged(ticket, PREPARING, READY)
    W-->>W: pick up order 1 for T2
    TK-->>Arjun: ok
```

Both chefs ask for the same move. Arjun's call finds `PLACED`, whose only next status is `PREPARING`, and succeeds. Bina's call finds `PREPARING`, whose next status is `READY`, not the `PREPARING` she asked for, so it is refused. When Arjun marks the order Ready, the change is published to every listener; Sam's `Waiter` listener filters by table and reacts.

## Code

One file, the whole design. The scenario books six parties (one gets a table freed at exactly 21:00, two are refused), prints the menu through the Composite, looks up a missing item, runs one ticket through its lifecycle with a duplicate claim, a skipped step and a late cancellation, cancels a second ticket in time, and bills the first table with tax, tip and a three-way split.

```java
import java.time.*;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

// ---- Tables and reservations ----
final class Table {
    final String id; final int seats;
    Table(String id, int seats) { this.id = id; this.seats = seats; }
}

final class Reservation {
    static final Duration SLOT = Duration.ofHours(2);
    final String guest; final int partySize; final Table table; final LocalDateTime start, end;
    Reservation(String guest, int partySize, Table table, LocalDateTime start) {
        this.guest = guest; this.partySize = partySize; this.table = table;
        this.start = start; this.end = start.plus(SLOT);
    }
    boolean overlaps(LocalDateTime s, LocalDateTime e) { return start.isBefore(e) && s.isBefore(end); }
}

interface TableAssignmentStrategy { Optional<Table> choose(List<Table> free, int partySize); }

class SmallestFitStrategy implements TableAssignmentStrategy {
    public Optional<Table> choose(List<Table> free, int partySize) {
        Table best = null;
        for (Table t : free) if (t.seats >= partySize && (best == null || t.seats < best.seats)) best = t;
        return Optional.ofNullable(best);
    }
}

class ReservationBook {
    private final List<Table> tables;
    private final TableAssignmentStrategy strategy;
    private final List<Reservation> reservations = new ArrayList<>();
    ReservationBook(List<Table> tables, TableAssignmentStrategy strategy) { this.tables = tables; this.strategy = strategy; }

    // Find free tables and book one in a single critical section.
    synchronized Optional<Reservation> reserve(String guest, int partySize, LocalDateTime start) {
        LocalDateTime end = start.plus(Reservation.SLOT);
        List<Table> free = new ArrayList<>();
        for (Table t : tables) {
            boolean busy = false;
            for (Reservation r : reservations) if (r.table == t && r.overlaps(start, end)) { busy = true; break; }
            if (!busy) free.add(t);
        }
        Optional<Table> chosen = strategy.choose(free, partySize);
        if (!chosen.isPresent()) return Optional.empty();
        Reservation r = new Reservation(guest, partySize, chosen.get(), start);
        reservations.add(r);
        return Optional.of(r);
    }
}

// ---- Menu (Composite) ----
interface MenuComponent {
    void print(String indent);
    Optional<MenuItem> find(String name);
}

final class MenuItem implements MenuComponent {
    final String name; final long price;   // paise
    MenuItem(String name, long price) { this.name = name; this.price = price; }
    public void print(String indent) { System.out.println(indent + name + "  " + Bill.rupees(price)); }
    public Optional<MenuItem> find(String n) { return name.equalsIgnoreCase(n) ? Optional.of(this) : Optional.<MenuItem>empty(); }
}

class MenuSection implements MenuComponent {
    final String name;
    private final List<MenuComponent> children = new ArrayList<>();
    MenuSection(String name) { this.name = name; }
    MenuSection add(MenuComponent c) { children.add(c); return this; }
    public void print(String indent) {
        System.out.println(indent + name);
        for (MenuComponent c : children) c.print(indent + "  ");
    }
    public Optional<MenuItem> find(String n) {
        for (MenuComponent c : children) { Optional<MenuItem> hit = c.find(n); if (hit.isPresent()) return hit; }
        return Optional.empty();
    }
}

// ---- Orders and the kitchen ticket (State) ----
final class OrderItem {
    final MenuItem item; final int qty;
    OrderItem(MenuItem item, int qty) { this.item = item; this.qty = qty; }
    long total() { return item.price * qty; }
}

final class Order {
    final int id; final String tableId; final List<OrderItem> items;
    Order(int id, String tableId, List<OrderItem> items) {
        this.id = id; this.tableId = tableId; this.items = Collections.unmodifiableList(new ArrayList<>(items));
    }
}

enum TicketStatus {
    PLACED    { TicketStatus next() { return PREPARING; } boolean cancellable() { return true; } },
    PREPARING { TicketStatus next() { return READY; } },
    READY     { TicketStatus next() { return SERVED; } },
    SERVED    { TicketStatus next() { return null; } },
    CANCELLED { TicketStatus next() { return null; } };
    abstract TicketStatus next();   // the only forward move from this state, or null
    boolean cancellable() { return false; }
}

interface TicketListener { void statusChanged(KitchenTicket t, TicketStatus from, TicketStatus to); }

class KitchenTicket {
    final Order order;
    private TicketStatus status = TicketStatus.PLACED;

    private final List<TicketListener> listeners;
    KitchenTicket(Order order, List<TicketListener> listeners) { this.order = order; this.listeners = listeners; }

    // Moves only to status.next(); "expected" makes each call say which step it means.
    String advance(TicketStatus expected, String by) {
        TicketStatus from;
        synchronized (this) {
            from = status;
            if (from.next() != expected) return "refused: order " + order.id + " is " + from + ", cannot go to " + expected;
            status = expected;
        }
        for (TicketListener l : listeners) l.statusChanged(this, from, expected);
        return "ok: order " + order.id + " " + from + " -> " + expected + " by " + by;
    }

    String cancel(String by) {
        TicketStatus from;
        synchronized (this) {
            from = status;
            if (!from.cancellable()) return "refused: order " + order.id + " is " + from + ", too late to cancel";
            status = TicketStatus.CANCELLED;
        }
        for (TicketListener l : listeners) l.statusChanged(this, from, TicketStatus.CANCELLED);
        return "ok: order " + order.id + " cancelled by " + by;
    }
    synchronized TicketStatus status() { return status; }
}

class Kitchen {
    private final List<TicketListener> listeners = new CopyOnWriteArrayList<>();
    private int nextOrderId = 1;
    void subscribe(TicketListener l) { listeners.add(l); }
    synchronized KitchenTicket place(String tableId, List<OrderItem> items) {
        return new KitchenTicket(new Order(nextOrderId++, tableId, items), listeners);
    }
}

class Waiter implements TicketListener {
    final String name; private final Set<String> tables;
    Waiter(String name, String... tables) { this.name = name; this.tables = new HashSet<>(Arrays.asList(tables)); }
    public void statusChanged(KitchenTicket t, TicketStatus from, TicketStatus to) {
        if (to == TicketStatus.READY && tables.contains(t.order.tableId))
            System.out.println("  [" + name + "] pick up order " + t.order.id + " for " + t.order.tableId);
    }
}

// ---- Billing ----
class Bill {
    static final int TAX_PERCENT = 5;
    final long subtotal, tax, tip;
    Bill(List<Order> orders, int tipPercent) {
        long s = 0;
        for (Order o : orders) for (OrderItem i : o.items) s += i.total();
        subtotal = s;
        tax = percentRounded(s, TAX_PERCENT);
        tip = percentRounded(s, tipPercent);
    }
    long total() { return subtotal + tax + tip; }
    // Equal shares; leftover paise go to the first payers so shares sum exactly to the total.
    long[] splitEqually(int ways) {
        long[] shares = new long[ways];
        long base = total() / ways, rest = total() % ways;
        for (int i = 0; i < ways; i++) shares[i] = base + (i < rest ? 1 : 0);
        return shares;
    }
    static long percentRounded(long amount, int percent) { return (amount * percent + 50) / 100; }   // half-up
    static String rupees(long p) { return String.format("Rs %d.%02d", p / 100, p % 100); }
}

public class Main {
    public static void main(String[] args) {
        List<Table> tables = Arrays.asList(new Table("T1", 2), new Table("T2", 4), new Table("T3", 4), new Table("T4", 6));
        ReservationBook book = new ReservationBook(tables, new SmallestFitStrategy());
        LocalDateTime seven = LocalDateTime.parse("2026-12-12T19:00");
        Object[][] requests = { {"Mehta", 4, seven}, {"Rao", 3, seven}, {"Iyer", 4, seven.plusHours(1)},
            {"Khan", 5, seven.plusMinutes(30)}, {"Das", 4, seven.plusHours(2)}, {"Bose", 8, seven} };
        for (Object[] q : requests) {
            Optional<Reservation> r = book.reserve((String) q[0], (Integer) q[1], (LocalDateTime) q[2]);
            System.out.println("reserve " + q[0] + " x" + q[1] + " at " + ((LocalDateTime) q[2]).toLocalTime() + ": "
                + (r.isPresent() ? r.get().table.id + " until " + r.get().end.toLocalTime() : "no table free"));
        }

        MenuSection menu = new MenuSection("Menu")
            .add(new MenuSection("Starters").add(new MenuItem("Paneer Tikka", 28000)).add(new MenuItem("Tomato Soup", 15000)))
            .add(new MenuSection("Mains").add(new MenuItem("Dal Makhani", 32000)).add(new MenuItem("Butter Naan", 6000)))
            .add(new MenuSection("Drinks").add(new MenuItem("Lime Soda", 9000)));
        menu.print("");

        Kitchen kitchen = new Kitchen();
        kitchen.subscribe(new Waiter("Sam", "T2", "T3"));
        kitchen.subscribe(new Waiter("Lea", "T1", "T4"));
        kitchen.subscribe((t, from, to) -> System.out.println("  [display] order " + t.order.id + " " + to));

        String[][] lines = { {"Paneer Tikka", "1"}, {"Dal Makhani", "2"}, {"Butter Naan", "4"}, {"Lime Soda", "4"} };
        List<OrderItem> items = new ArrayList<>();
        for (String[] l : lines) items.add(new OrderItem(menu.find(l[0]).get(), Integer.parseInt(l[1])));
        System.out.println("lookup 'Biryani': " + (menu.find("Biryani").isPresent() ? "found" : "not on the menu"));

        KitchenTicket t1 = kitchen.place("T2", items);
        KitchenTicket t2 = kitchen.place("T3", Arrays.asList(new OrderItem(menu.find("Tomato Soup").get(), 3)));
        System.out.println(t1.advance(TicketStatus.PREPARING, "chef Arjun"));
        System.out.println(t1.advance(TicketStatus.PREPARING, "chef Bina"));
        System.out.println(t1.advance(TicketStatus.SERVED, "Sam"));
        System.out.println(t1.advance(TicketStatus.READY, "chef Arjun"));
        System.out.println(t1.advance(TicketStatus.SERVED, "Sam"));
        System.out.println(t2.cancel("Sam"));
        System.out.println(t1.cancel("Sam"));

        Bill bill = new Bill(Collections.singletonList(t1.order), 10);
        System.out.println("bill T2: subtotal " + Bill.rupees(bill.subtotal) + ", tax " + Bill.rupees(bill.tax)
            + ", tip " + Bill.rupees(bill.tip) + ", total " + Bill.rupees(bill.total()));
        long[] shares = bill.splitEqually(3);
        StringBuilder sb = new StringBuilder("split 3 ways:");
        long check = 0;
        for (long s : shares) { sb.append(' ').append(Bill.rupees(s)); check += s; }
        System.out.println(sb + " (sum " + Bill.rupees(check) + ")");
    }
}
```

```output
reserve Mehta x4 at 19:00: T2 until 21:00
reserve Rao x3 at 19:00: T3 until 21:00
reserve Iyer x4 at 20:00: T4 until 22:00
reserve Khan x5 at 19:30: no table free
reserve Das x4 at 21:00: T2 until 23:00
reserve Bose x8 at 19:00: no table free
Menu
  Starters
    Paneer Tikka  Rs 280.00
    Tomato Soup  Rs 150.00
  Mains
    Dal Makhani  Rs 320.00
    Butter Naan  Rs 60.00
  Drinks
    Lime Soda  Rs 90.00
lookup 'Biryani': not on the menu
  [display] order 1 PREPARING
ok: order 1 PLACED -> PREPARING by chef Arjun
refused: order 1 is PREPARING, cannot go to PREPARING
refused: order 1 is PREPARING, cannot go to SERVED
  [Sam] pick up order 1 for T2
  [display] order 1 READY
ok: order 1 PREPARING -> READY by chef Arjun
  [display] order 1 SERVED
ok: order 1 READY -> SERVED by Sam
  [display] order 2 CANCELLED
ok: order 2 cancelled by Sam
refused: order 1 is SERVED, too late to cancel
bill T2: subtotal Rs 1520.00, tax Rs 76.00, tip Rs 152.00, total Rs 1748.00
split 3 ways: Rs 582.67 Rs 582.67 Rs 582.66 (sum Rs 1748.00)
```

Khan's party of five at 19:30 is refused because T4, the only table that seats five, is booked from 20:00 for Iyer and the two-hour slots overlap. Das gets T2 at 21:00 because Mehta's slot ends at exactly 21:00 and intervals are half-open. On the bill, 1748.00 does not divide by three, so the first two diners pay one paisa more and the shares add up exactly.

> **Watch out:** Listener output appears *before* the "ok" line for each move, because listeners run inside `advance`, after the lock is released but before it returns. If a listener throws, the status change has already happened; catch and log listener exceptions in production so one broken pager does not break the chef's screen.

## Concurrency and edge cases

There are two contention points. **The same table at the same time:** two hosts booking parties of four at 19:00 both see T2 free. "Compute free tables, choose one, record the reservation" must be one atomic step; here it is a `synchronized` method on `ReservationBook`, which is simple and fine at restaurant scale (a few bookings a minute). Per-table locks would only help if bookings were frequent. **The same ticket from two chefs:** "if Placed then Preparing" is a check-then-act, made atomic by the ticket's monitor in the main code. For a single field transition, a compare-and-set on an `AtomicInteger` or `AtomicReference` is the lock-free equivalent. See [Atomic Operations and CAS](#atomic-operations-and-cas) and [Thread Safety](#thread-safety).

The demo has six hosts booking a party of four for the same slot (three tables fit), and four chefs sweeping the same 50 tickets with a CAS claim.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class SlotBook {
    private final Map<String, Integer> seats = new LinkedHashMap<>();
    private final Set<String> booked = new HashSet<>();   // table ids booked for this one slot
    SlotBook() { seats.put("T1", 2); seats.put("T2", 4); seats.put("T3", 4); seats.put("T4", 6); }
    // Choosing a free table and booking it is one atomic step.
    synchronized String reserve(int party) {
        String best = null;
        for (Map.Entry<String, Integer> e : seats.entrySet())
            if (!booked.contains(e.getKey()) && e.getValue() >= party && (best == null || e.getValue() < seats.get(best)))
                best = e.getKey();
        if (best != null) booked.add(best);
        return best;
    }
}

class Ticket {
    private final AtomicInteger state = new AtomicInteger(0);   // 0 PLACED, 1 PREPARING
    // Compare-and-set: only one chef can move PLACED to PREPARING.
    boolean claim() { return state.compareAndSet(0, 1); }
}

public class Main {
    static void runAll(List<Runnable> tasks) throws InterruptedException {
        ExecutorService pool = Executors.newFixedThreadPool(tasks.size());
        CountDownLatch start = new CountDownLatch(1);
        for (Runnable r : tasks) pool.submit(() -> { start.await(); r.run(); return null; });
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
    }

    public static void main(String[] args) throws InterruptedException {
        SlotBook book = new SlotBook();
        Map<String, Integer> tableBookings = new ConcurrentHashMap<>();
        AtomicInteger refused = new AtomicInteger();
        List<Runnable> hosts = new ArrayList<>();
        for (int i = 0; i < 6; i++) hosts.add(() -> {
            String t = book.reserve(4);
            if (t == null) refused.incrementAndGet(); else tableBookings.merge(t, 1, Integer::sum);
        });
        runAll(hosts);
        System.out.println("6 hosts book a party of 4 at 19:00");
        System.out.println("  bookings per table " + new TreeMap<>(tableBookings) + ", refused " + refused);

        List<Ticket> tickets = new ArrayList<>();
        for (int i = 0; i < 50; i++) tickets.add(new Ticket());
        AtomicInteger claims = new AtomicInteger(), lost = new AtomicInteger();
        List<Runnable> chefs = new ArrayList<>();
        for (int c = 0; c < 4; c++) chefs.add(() -> {
            for (Ticket t : tickets) if (t.claim()) claims.incrementAndGet(); else lost.incrementAndGet();
        });
        runAll(chefs);
        System.out.println("4 chefs grab from the same 50 tickets");
        System.out.println("  tickets claimed " + claims + ", attempts that lost the race " + lost);
    }
}
```

```output
6 hosts book a party of 4 at 19:00
  bookings per table {T2=1, T3=1, T4=1}, refused 3
4 chefs grab from the same 50 tickets
  tickets claimed 50, attempts that lost the race 150
```

Each of T2, T3 and T4 is booked exactly once and three hosts are refused. Every ticket is claimed exactly once: 50 wins and 150 losing attempts out of 200, on every run. Without the lock, two hosts could both pick T2; without the CAS, two chefs could both start the same dish.

Edge cases to mention:

- **Back-to-back reservations:** half-open intervals let a 21:00 booking follow a 19:00 one on the same table.
- **Party larger than every table:** refused cleanly; combining tables is a follow-up.
- **Walk-ins:** treat as a reservation starting now; the same overlap rule protects booked tables.
- **Skipped or repeated step:** `advance` names the expected target, so Placed-to-Served and double claims are refused.
- **Cancellation after cooking starts:** refused; the waiter needs a manager override, which is a separate, audited path.
- **Item not on the menu:** `find` returns empty and the order is never created.
- **Tax rounding:** computed once on the subtotal, half up, not per line, so it does not drift with the number of items.
- **Uneven split:** leftover paise go to the first diners; shares always sum to the total.
- **Late bill changes:** a dish sent back after the bill is printed needs a new bill version, not an edit of the printed one.

## Follow-ups interviewers ask

**1. "Keep the six-seater for walk-ins until 30 minutes before."** A new `TableAssignmentStrategy` that keeps large tables away from smaller parties. The sketch below has the size rule only; the 30-minute window also needs the booking's start time, so `choose` gains a `start` parameter, a one-line change at its single call site in `ReservationBook`.

```java
class ProtectLargeTablesStrategy implements TableAssignmentStrategy {
    private final TableAssignmentStrategy inner = new SmallestFitStrategy();
    private final int protectAtSeats;
    ProtectLargeTablesStrategy(int protectAtSeats) { this.protectAtSeats = protectAtSeats; }
    public Optional<Table> choose(List<Table> free, int partySize) {
        List<Table> allowed = new ArrayList<>();
        for (Table t : free) if (t.seats < protectAtSeats || partySize >= protectAtSeats) allowed.add(t);
        return inner.choose(allowed, partySize);
    }
}
```

**2. "Split the bill by what each diner ate."** A different split calculation over item lines, with shared dishes divided equally and tax and tip allocated in proportion. `Bill` gains a method or a `SplitStrategy`; tickets and reservations are untouched. This is the Practice exercise.

**3. "Fire courses separately: starters now, mains when the table is ready."** One order produces several tickets, one per course, each with its own `TicketStatus`. The `Kitchen` holds mains tickets until the waiter fires them. `TicketStatus` gains a `HELD` state before `PLACED`.

**4. "Send different dishes to different stations (grill, tandoor, bar)."** Split each order into station tickets; a station listener only shows its tickets. The order is Ready when all its station tickets are Ready, which is a small aggregate over tickets.

**5. "Combine tables for a party of ten."** The assignment strategy returns a set of adjacent tables instead of one; `Reservation` holds a list of tables, and the overlap check runs over each. Adjacency is data on `Table`.

**6. "Add a no-show policy."** A scheduled check 15 minutes after the reservation start releases the table if the party has not been seated. The release takes the same `ReservationBook` lock.

**7. "Track ingredient stock and mark dishes unavailable."** Each `MenuItem` gets a recipe; placing an order reserves ingredients all-or-nothing, and a listener on low stock hides affected items. This is the same all-or-nothing reservation a coffee vending machine does for its ingredients.

## Common mistakes

- **Status as a free-form setter.** Anyone can set Served on an uncooked order. Fix: an enum State with one legal next step, enforced in `advance`.
- **`advance()` with no expected target.** A double tap moves the ticket two steps. Fix: callers say which transition they mean.
- **Checking table availability and booking in two separate calls.** Two hosts book the same table. Fix: compute free tables and record the booking in one critical section.
- **Inclusive interval ends.** A 21:00 booking is refused after a 19:00 to 21:00 one. Fix: half-open intervals, `start < otherEnd && otherStart < end`.
- **`double` for money and per-line tax rounding.** Totals off by a paisa or more. Fix: `long` paise, tax once on the subtotal, explicit rounding.
- **Equal split by plain division.** 1748.00 / 3 loses a paisa. Fix: distribute the remainder deterministically. The same discipline is central to [Design Splitwise](#design-splitwise).
- **Calling the waiter's pager while holding the ticket lock.** A slow device stalls the kitchen. Fix: notify after releasing the lock.

## Interview questions

**Q: How do you stop a waiter from serving an order that has not been cooked?**
The ticket's status is an enum State where each status names its only legal next step. `advance(SERVED, ...)` succeeds only if the current status is `READY`; from `PREPARING` it is refused. All transitions go through one method that enforces this.

**Q: Why does `advance` take the expected target status?**
It makes repeated or stale requests harmless: they are refused rather than pushing the ticket further. Two chefs both asking for `PREPARING` get one success and one refusal, and a double tap on "served" does nothing.

**Q: How do you prevent two hosts booking the same table?**
Finding the free tables for the interval, choosing one and recording the reservation happen in one critical section on the reservation book. The second host sees the first booking and gets a different table or a refusal.

**Q: Why are the reservation intervals half-open?**
So a booking that ends at 21:00 and one that starts at 21:00 do not overlap. The test `start < otherEnd && otherStart < end` captures exactly that, with no off-by-one minute adjustments.

**Q: Where does the Composite pattern help in this design?**
In the menu. Sections contain items and other sections, and printing or finding an item recurses the same way at every level. Adding a sub-section such as "Mains / Vegetarian" needs no code change.

**Q: How do you split 1748.00 three ways without losing a paisa?**
Work in paise: 174800 divided by 3 is 58266 with remainder 2. Give the first two diners one extra paisa each. The shares are 58267, 58267 and 58266, which add up exactly.

**Q: Follow-up: how would you notify a guest by SMS when their takeaway order is ready?**
Add a listener that filters for `READY` on takeaway orders and sends the message. `KitchenTicket` and the other listeners are not touched, and the SMS is sent after the ticket lock is released.

**Q: Follow-up: the kitchen has separate stations. How does the design change?**
Split an order into one ticket per station, each with the same status machine, and have each station display listen only to its tickets. The order becomes Ready when every station ticket is Ready, which is a small aggregate check, not a change to `TicketStatus`.

**Q: Follow-up: when would you replace the enum with a class per state?**
When states need their own data or collaborators, such as a `Preparing` state with a timer and an assigned station, or when transitions depend on context beyond the current status. Until then, the enum keeps the whole lifecycle readable in one place.

## Practice

Implement split-by-items. Each bill line belongs to one diner or is shared by everyone. Shared lines are divided equally among all diners, with leftover paise going to the first diners. Tax and tip are then allocated in proportion to each diner's food total, and the shares must add up exactly to the bill total.

**Hint:** First compute each diner's food total in paise. Then use the largest remainder method: give each diner `floor(total * food / foodTotal)`, and hand the leftover paise one at a time to the diners with the largest remainders.

<details>
<summary>Show solution</summary>

The splitter does two exact allocations in a row: shared dishes by equal division with a remainder, and the whole bill by largest remainder over food totals. Sorting with a stable sort keeps the diner order for ties, so the result is deterministic.

```java
import java.util.*;

final class Line {
    final String item; final long price; final String diner;   // diner == null means shared by everyone
    Line(String item, long price, String diner) { this.item = item; this.price = price; this.diner = diner; }
}

class ItemSplitter {
    // Returns diner -> amount in paise. Shares always add up to the bill total.
    static Map<String, Long> split(List<Line> lines, List<String> diners, long billTotal) {
        Map<String, Long> food = new LinkedHashMap<>();
        for (String d : diners) food.put(d, 0L);
        for (Line l : lines) {
            if (l.diner != null) { food.merge(l.diner, l.price, Long::sum); continue; }
            long base = l.price / diners.size(), rest = l.price % diners.size();
            for (int i = 0; i < diners.size(); i++) food.merge(diners.get(i), base + (i < rest ? 1 : 0), Long::sum);
        }
        long foodTotal = 0;
        for (long v : food.values()) foodTotal += v;

        // Largest remainder: floor each proportional share, then hand out leftover paise by biggest fraction.
        Map<String, Long> share = new LinkedHashMap<>();
        Map<String, Long> fraction = new HashMap<>();
        long assigned = 0;
        for (String d : diners) {
            long num = billTotal * food.get(d);
            share.put(d, num / foodTotal);
            fraction.put(d, num % foodTotal);
            assigned += num / foodTotal;
        }
        List<String> order = new ArrayList<>(diners);
        order.sort((a, b) -> Long.compare(fraction.get(b), fraction.get(a)));   // stable: ties keep diner order
        for (int i = 0; i < billTotal - assigned; i++) share.merge(order.get(i), 1L, Long::sum);
        return share;
    }
}

public class Main {
    static String rupees(long p) { return String.format("Rs %d.%02d", p / 100, p % 100); }

    public static void main(String[] args) {
        List<String> diners = Arrays.asList("Anil", "Bela", "Chris");
        List<Line> lines = Arrays.asList(
            new Line("Paneer Tikka", 28000, null),
            new Line("Dal Makhani", 32000, "Anil"),
            new Line("Dal Makhani", 32000, "Bela"),
            new Line("Butter Naan x4", 24000, null),
            new Line("Lime Soda", 9000, "Anil"),
            new Line("Lime Soda", 9000, "Bela"),
            new Line("Lime Soda", 9000, "Chris"),
            new Line("Lime Soda", 9000, "Chris"));
        long subtotal = 0;
        for (Line l : lines) subtotal += l.price;
        long tax = (subtotal * 5 + 50) / 100, tip = (subtotal * 10 + 50) / 100;
        long total = subtotal + tax + tip;
        System.out.println("subtotal " + rupees(subtotal) + ", tax " + rupees(tax) + ", tip " + rupees(tip) + ", total " + rupees(total));

        Map<String, Long> shares = ItemSplitter.split(lines, diners, total);
        long sum = 0;
        for (Map.Entry<String, Long> e : shares.entrySet()) {
            System.out.println("  " + e.getKey() + " pays " + rupees(e.getValue()));
            sum += e.getValue();
        }
        System.out.println("  sum " + rupees(sum) + (sum == total ? " matches the bill" : " DOES NOT MATCH"));
    }
}
```

```output
subtotal Rs 1520.00, tax Rs 76.00, tip Rs 152.00, total Rs 1748.00
  Anil pays Rs 670.84
  Bela pays Rs 670.83
  Chris pays Rs 406.33
  sum Rs 1748.00 matches the bill
```

Anil and Bela each had a Dal Makhani and a soda plus a third of the shared dishes; Anil also picked up the leftover paisa from the shared Paneer Tikka, so his food total is one paisa higher and he pays one paisa more after tax and tip. Chris had two sodas and his share of the shared dishes. The three shares add up to the bill total exactly.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Reservations, kitchen tickets and billing joined by an order |
| Reservations | Two-hour half-open slots; free tables computed and booked atomically |
| Table choice | `TableAssignmentStrategy`; smallest fit by default |
| Ticket lifecycle | Enum State; `advance(expected)` allows only the one next step |
| Cancellation | Only while Placed |
| Notifications | `TicketListener` observers, called after the lock is released |
| Menu | Composite of sections and items; recursive print and find |
| Money | `long` paise, tax on subtotal half up, remainder paise to first payers |

## Quiz

```quiz
[
  {"q": "A ticket is PREPARING. A waiter calls advance(SERVED). What happens?", "options": ["The ticket becomes SERVED", "It is refused, because PREPARING can only move to READY", "The ticket goes to READY and then SERVED", "The ticket is cancelled"], "answer": 1, "why": "Each status names exactly one legal next step, and advance checks the requested target against it."},
  {"q": "T2 is booked 19:00 to 21:00. A party of four asks for T2 at 21:00. With half-open intervals, what happens?", "options": ["Refused, the slots touch", "Booked only if T3 is also full", "Booked, because the intervals do not overlap", "Booked from 21:01"], "answer": 2, "why": "start < otherEnd && otherStart < end is false when one ends exactly when the other starts."},
  {"q": "Why are ticket listeners called after the ticket's lock is released?", "options": ["So a slow listener cannot block other chefs and waiters working on that ticket", "Listeners are not allowed to read the status", "Java forbids method calls inside synchronized blocks", "To make the notification order random"], "answer": 0, "why": "The lock protects only the status transition; notifications may talk to slow devices and must not extend the critical section."},
  {"q": "A bill of 1748.00 is split three ways. Which shares are correct?", "options": ["582.67 each", "582.66 each", "582.66, 582.66, 582.68", "582.67, 582.67, 582.66"], "answer": 3, "why": "174800 paise / 3 is 58266 remainder 2, so two diners pay one extra paisa and the shares sum exactly."},
  {"q": "Which pattern lets the menu contain sections inside sections with the same print and find code?", "options": ["Strategy", "Observer", "Composite", "State"], "answer": 2, "why": "MenuSection and MenuItem share the MenuComponent interface, so operations recurse uniformly over the tree."}
]
```
