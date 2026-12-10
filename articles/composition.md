---
title: Composition
importance: High
minutes: 15
summary: How composition models strong ownership where parts live and die with the whole, and how to protect those parts in Java code.
---

> **In one line:** Composition is a whole-part relationship with exclusive ownership: the whole creates and controls its parts, and the parts do not outlive it.

> **Analogy:** A house and its rooms: you cannot sell the kitchen on its own, a room belongs to exactly one house, and demolishing the house removes its rooms. Contrast a house and its furniture, which can be moved to another home; that is aggregation. In software the "demolition" is quiet: when nothing references the whole any more, the garbage collector takes the parts with it.

Picture an e-commerce order. It has order lines: two pens at 50 each, one book at 400. Once the order ships, adding a laptop line to it should be impossible. But if `Order` exposes its internal `List<OrderLine>` as a public field, any code holding that list can append a line after shipping, and the invoice total quietly jumps. An order line also means nothing on its own; a "2 pens" line without an order is just noise. This strong ownership, where the whole guards and governs its parts, is composition.

## The idea

### Three promises

Composition is the strongest form of [Association](#association). It says three things at once:

1. **Exclusive ownership.** A part belongs to exactly one whole at a time.
2. **Shared lifecycle.** When the whole is destroyed, its parts go with it. They are not meaningful on their own.
3. **Control.** The whole is responsible for creating, changing and removing parts, so it can enforce rules (invariants) about them.

Compare it with its weaker cousin:

| | [Aggregation](#aggregation) | Composition |
|---|---|---|
| Ownership | None, parts are shared | Exclusive |
| Part lifecycle | Independent | Bound to the whole |
| Who creates parts | Someone else | The whole, usually |
| UML | Hollow diamond | Filled diamond |
| Example | Playlist and Song | Order and OrderLine |

> **Key insight:** The real payoff of composition is not the diamond on the diagram; it is that the whole becomes the only door to its parts. One door means one place to check every rule, such as "no new lines after shipping" or "total must not exceed the credit limit".

### The relationship versus the slogan

Do not confuse composition the relationship with "composition over inheritance", the design advice. The advice says: build behaviour by holding other objects instead of extending classes. Those held objects may be composed parts or simply associated collaborators. That topic is covered in [Inheritance vs Composition (when to use what)](#inheritance-vs-composition-when-to-use-what).

### Composition in Java is a discipline

In Java, there is no keyword for composition and no destructor. The garbage collector frees the parts once nothing references them. So in code, composition is a set of habits:

- create parts inside the whole (or accept values and build parts from them),
- keep the parts in private fields,
- never return a mutable reference to internal collections or mutable parts,
- route every change through methods of the whole that check rules.

> **Watch out:** `Collections.unmodifiableList(lines)` returns a read-only *view*: callers cannot change it, but they will see later changes the whole makes. `Collections.unmodifiableList(new ArrayList<>(lines))` returns an unmodifiable *snapshot*. Both protect the whole; pick based on whether callers should see later updates.

### Aggregate roots

Domain-driven design calls this kind of whole an aggregate root: the only entry point for changes to the objects inside it. Outside code may hold a reference to the root (the `Order`) but never to the internal parts (an `OrderLine`) for the purpose of changing them. Persistence follows the same boundary: you load and save the whole aggregate together.

### Composed parts can be mutable or immutable

Immutable parts (value objects written as final classes with final fields) are the easy case: handing out a read-only list of them is safe. Mutable parts, such as a line whose quantity can change, must never escape. Either expose them through read-only views (an immutable snapshot object for each line) or expose behaviour on the whole (`order.changeQty(sku, 3)`) instead of the part itself.

## How it works in code

### Before: the parts leak

```java
import java.util.*;

final class OrderLine {
    private final String sku;
    private final int qty;
    private final int unitPrice;
    OrderLine(String sku, int qty, int unitPrice) { this.sku = sku; this.qty = qty; this.unitPrice = unitPrice; }
    String sku() { return sku; }
    int qty() { return qty; }
    int unitPrice() { return unitPrice; }
    int total() { return qty * unitPrice; }
}

// Before: the order exposes its internal list, so anyone can change lines.
class Order {
    final List<OrderLine> lines = new ArrayList<>();
    String status = "PLACED";
    int total() { return lines.stream().mapToInt(OrderLine::total).sum(); }
}

public class Main {
    public static void main(String[] args) {
        Order order = new Order();
        order.lines.add(new OrderLine("PEN", 2, 50));
        order.lines.add(new OrderLine("BOOK", 1, 400));
        order.status = "SHIPPED";

        // Some other code keeps a handle and edits after shipping.
        List<OrderLine> leaked = order.lines;
        leaked.add(new OrderLine("LAPTOP", 1, 60000));

        System.out.println("Status: " + order.status);
        System.out.println("Lines: " + order.lines.size() + ", total: " + order.total());
    }
}
```

```output
Status: SHIPPED
Lines: 3, total: 60500
```

The order claims to be shipped, yet it now has three lines and a total of 60500. Nothing prevented the change because the list is public and the reference escaped.

### After: the order owns and guards its lines

```java
import java.util.*;

final class OrderLine {
    private final String sku;
    private final int qty;
    private final int unitPrice;
    OrderLine(String sku, int qty, int unitPrice) { this.sku = sku; this.qty = qty; this.unitPrice = unitPrice; }
    String sku() { return sku; }
    int qty() { return qty; }
    int unitPrice() { return unitPrice; }
    int total() { return qty * unitPrice; }
}

// Composition: Order creates, owns and controls its lines.
class Order {
    private final String id;
    private final List<OrderLine> lines = new ArrayList<>();
    private boolean shipped;

    Order(String id) { this.id = id; }

    void addLine(String sku, int qty, int unitPrice) {
        if (shipped) throw new IllegalStateException("Order " + id + " already shipped");
        if (qty <= 0) throw new IllegalArgumentException("qty must be positive");
        lines.add(new OrderLine(sku, qty, unitPrice)); // part created inside
    }

    void ship() { shipped = true; }
    int total() { return lines.stream().mapToInt(OrderLine::total).sum(); }
    List<OrderLine> lines() {                       // read-only snapshot
        return Collections.unmodifiableList(new ArrayList<>(lines));
    }
}

public class Main {
    public static void main(String[] args) {
        Order order = new Order("ORD-7");
        order.addLine("PEN", 2, 50);
        order.addLine("BOOK", 1, 400);
        order.ship();

        try {
            order.addLine("LAPTOP", 1, 60000);
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        try {
            order.lines().add(new OrderLine("LAPTOP", 1, 60000));
        } catch (UnsupportedOperationException e) {
            System.out.println("Rejected: snapshot is read-only");
        }
        System.out.println("Lines: " + order.lines().size() + ", total: " + order.total());
    }
}
```

```output
Rejected: Order ORD-7 already shipped
Rejected: snapshot is read-only
Lines: 2, total: 500
```

What makes this composition:

- `addLine` takes plain values and constructs the `OrderLine` inside. Callers never build a line and push it in.
- The list is private and `lines()` returns `Collections.unmodifiableList(new ArrayList<>(lines))`, an unmodifiable snapshot, so the internal list cannot leak.
- `OrderLine` is an immutable final class (private final fields, no setters), so even the snapshot's elements cannot be changed. If the part were mutable, you would need to copy it too, or expose only read methods.
- Every rule (not after shipping, quantity positive) lives in the whole, because the whole is the only door.

> **Interview tip:** When you write a getter on a composed whole, say what it returns: "an unmodifiable copy, so callers cannot add lines behind the order's back." Interviewers look for exactly this sentence when they probe encapsulation.

## Diagram

```mermaid
classDiagram
    class Order {
        -id String
        -lines List
        -shipped boolean
        +addLine(sku, qty, unitPrice)
        +ship()
        +total() int
        +lines() List
    }
    class OrderLine {
        -sku String
        -qty int
        -unitPrice int
        +sku() String
        +qty() int
        +unitPrice() int
        +total() int
    }
    Order "1" *-- "*" OrderLine : owns
```

The filled diamond on the `Order` end shows exclusive ownership: each `OrderLine` belongs to exactly one `Order`, is created only by `addLine`, and lives only as long as the order does.

## When to use it and when not to

| Use composition when | Avoid it when |
|---|---|
| The part has no meaning without the whole (line items, rooms in a house, chapters in a manuscript) | The part must be shared across wholes (a product in many carts) |
| The whole must enforce rules across its parts (total limit, no edits after shipping) | The part has its own identity and lifecycle in the domain (a customer, a doctor) |
| You want one clear place to change and validate state | The "parts" are large and loaded separately; holding them all in memory is costly |

Trade-offs:

- Strong encapsulation and easy reasoning, at the cost of extra methods on the whole (`addLine`, `removeLine`, `changeQty`) instead of handing out the list.
- Defensive copies cost a little memory and time. With immutable parts, a cheap unmodifiable view is often enough; a 10,000-line order copied on every read is where you switch to a view or to behaviour methods.
- Large composites can become god objects. Keep the whole focused on the invariants that truly span its parts, and keep unrelated logic elsewhere.

## Real-world usage

- **`ArrayList`:** creates and owns its internal `Object[]` array (`elementData`), never exposes it, and `toArray()` returns a fresh copy.
- **`String`:** owns its internal character storage (a `char[]` in Java 8); methods like `getBytes()` and `toCharArray()` return new arrays, which is how strings stay immutable.
- **`java.time.LocalDateTime`:** is composed of a `LocalDate` and a `LocalTime`, both immutable, so sharing the parts is harmless.
- **`java.util.HashMap`:** creates and owns its internal entry nodes; callers only see them through the map's views, and once the map is unreachable its nodes are too.
- **`ON DELETE CASCADE` in a relational schema:** a foreign key from `order_lines` to `orders` with this clause deletes the lines when their order is deleted, composition expressed in the database that a JDBC repository relies on.

## In an LLD interview

- **Hotel booking:** a `Booking` composes its `BookingLine` items (room nights, breakfast, airport pickup); they cannot exist alone and must obey "no changes after check-in". `Room` and `Guest` are associated, not composed.
- **Chess:** a `Board` composes its 64 `Square`s, created in the board's constructor; `Piece`s sit on squares but are better modelled as associated, because a captured piece leaves the board.
- **Elevator system:** an `Elevator` composes its `Door` and its request queue; they have no meaning without that elevator, and the elevator enforces "do not move with doors open".

**What to say:** "Order lines have no meaning outside their order and belong to exactly one, so this is composition. The order creates lines from values in `addLine`, keeps them private, and returns only a read-only snapshot. That makes `Order` the single place where rules like 'no changes after shipping' are enforced, and it maps to a cascading delete in the database, or cascade delete with orphan removal in an ORM."

**Red flags interviewers notice:**

- A getter that returns the internal `ArrayList` of a supposedly owned collection.
- `addLine(OrderLine line)` storing a mutable object the caller still holds.
- Filled diamonds on every field, including shared things like `Product` or `Customer`.
- Validation of part rules done by callers instead of by the whole.

## Common mistakes

- **Returning the internal list or a mutable part.** This breaks ownership, as the "before" code shows. Fix: return an unmodifiable copy or an unmodifiable view.
- **Accepting a caller-built mutable part** and storing that reference. Fix: build the part from values, or copy what you receive.
- **Composing things that are shared in the domain**, such as a `Product` inside a `Cart`. Fix: aggregate or associate shared things.
- **Drawing filled diamonds for every field** because of the "composition over inheritance" slogan. Fix: use the diamond only for real exclusive ownership.
- **Letting a part sit in two wholes.** Fix: moving a part means removing it from the first whole in the same operation, or creating a new one.
- **Validation in callers instead of the whole.** Fix: put each rule in the whole's mutator methods.

## Interview questions

**Q: What is composition and how is it different from aggregation?**
Composition is whole-part with exclusive ownership and a shared lifecycle; aggregation is whole-part where parts are shared and independent. Delete an order and its lines go; delete a playlist and its songs remain. In UML, composition uses a filled diamond and aggregation a hollow one.

**Q: Java has no destructors, so how does "parts die with the whole" work?**
It is a design rule, not a runtime feature. If only the whole references its parts, then once the whole becomes unreachable the parts do too, and the garbage collector reclaims them together. For persistence, the database expresses it with a cascading foreign key (`ON DELETE CASCADE`), and ORMs offer cascade delete and orphan removal for the same purpose.

**Q: How do you stop composed parts from leaking?**
Keep them private, create them inside the whole, and return unmodifiable or copied views. Prefer immutable parts (final classes with final fields) so that read access is harmless. Expose behaviour (`total()`, `lineCount()`) rather than the raw collection when you can.

**Q: Can a composed part be moved to another whole?**
Yes, but it must be removed from the first whole at the same time, so it never has two owners. In practice it is often simpler to create a new part in the new whole and discard the old one, especially when the parts are small values.

**Q: What does composition have to do with "composition over inheritance"?**
The advice means building behaviour by holding and delegating to other objects instead of extending a class. Those objects may be composed parts or just collaborators. The relationship described here is the strict ownership version.

**Q: Where would you use composition in an LLD problem like a hotel booking system?**
A `Booking` could compose its `BookingLine` items (room nights, add-ons) because they are meaningless outside that booking and must obey its rules, such as no changes after check-in. The `Room` and `Guest` would be associated, not composed, because they exist independently.

**Q: What is the difference between returning an unmodifiable copy and `Collections.unmodifiableList(lines)`?**
`Collections.unmodifiableList(new ArrayList<>(lines))` makes an unmodifiable copy, so the caller sees a frozen snapshot. `Collections.unmodifiableList` wraps the original list, so the caller cannot modify it but does see later changes the owner makes. Both stop callers from adding or removing parts; neither protects mutable elements inside.

**Q: Follow-up: `OrderLine` is now mutable because quantities can change before shipping. How do you keep composition intact?**
Never return the line objects themselves. Add `changeQty(sku, newQty)` on `Order`, which checks the shipping rule, and have `lines()` return immutable snapshot objects built from the internal lines. The mutable class can even be a private nested class so it cannot escape.

**Q: Follow-up: an order with 50,000 lines is copied on every `lines()` call and it shows up in profiling. What now?**
Return an unmodifiable view instead of a copy, or stop exposing the collection and offer targeted queries such as `total()`, `lineCount()` or a paged `lines(from, size)`. The ownership rule stays the same; only the way reads are served changes.

## Practice

Design an `Invoice` for a food delivery platform. An invoice has at most five lines; each line has an item name, a quantity and a unit price, and quantities can be changed until the invoice is finalised. After `finalise()`, nothing may change. Outside code must be able to read the lines but must never get a reference that lets it change a line or the list. Write the classes and a `main()` that changes a quantity, hits the five-line limit, finalises, and shows that changes after finalising and edits through the returned list are rejected.

**Hint:** Keep the mutable line as a private nested class and return immutable snapshot objects from `lines()`, inside an unmodifiable list.

<details>
<summary>Show solution</summary>

The mutable `Line` is a private nested class, so it can never escape `Invoice`. Readers get immutable `LineView` snapshots built on demand, in an unmodifiable list, and every change goes through a method of the whole that checks the finalised flag and the size limit.

```java
import java.util.*;
import java.util.stream.*;

final class LineView {                          // immutable snapshot for readers
    private final String item;
    private final int qty;
    private final int unitPrice;
    LineView(String item, int qty, int unitPrice) { this.item = item; this.qty = qty; this.unitPrice = unitPrice; }
    @Override public String toString() {
        return "LineView[item=" + item + ", qty=" + qty + ", unitPrice=" + unitPrice + "]";
    }
}

class Invoice {
    private static final int MAX_LINES = 5;
    private static final class Line {
        final String item; int qty; final int unitPrice;
        Line(String item, int qty, int unitPrice) { this.item = item; this.qty = qty; this.unitPrice = unitPrice; }
    }
    private final List<Line> lines = new ArrayList<>();
    private boolean finalised;

    void addLine(String item, int qty, int unitPrice) {
        requireOpen();
        if (lines.size() == MAX_LINES) throw new IllegalStateException("max " + MAX_LINES + " lines");
        if (qty <= 0) throw new IllegalArgumentException("qty must be positive");
        lines.add(new Line(item, qty, unitPrice));
    }
    void changeQty(String item, int qty) {
        requireOpen();
        if (qty <= 0) throw new IllegalArgumentException("qty must be positive");
        lines.stream().filter(l -> l.item.equals(item)).findFirst()
            .orElseThrow(() -> new IllegalArgumentException("no line " + item)).qty = qty;
    }
    void finalise() { finalised = true; }
    int total() { return lines.stream().mapToInt(l -> l.qty * l.unitPrice).sum(); }
    List<LineView> lines() {
        return Collections.unmodifiableList(lines.stream()
            .map(l -> new LineView(l.item, l.qty, l.unitPrice))
            .collect(Collectors.toList()));
    }
    private void requireOpen() { if (finalised) throw new IllegalStateException("invoice is finalised"); }
}

public class Main {
    static void attempt(Runnable r) {
        try { r.run(); }
        catch (RuntimeException e) {
            String why = e.getMessage() == null ? "" : ": " + e.getMessage();
            System.out.println("Rejected (" + e.getClass().getSimpleName() + ")" + why);
        }
    }
    public static void main(String[] args) {
        Invoice inv = new Invoice();
        for (String item : Arrays.asList("Dosa", "Idli", "Vada", "Coffee", "Lassi")) inv.addLine(item, 1, 60);
        inv.changeQty("Dosa", 3);
        attempt(() -> inv.addLine("Halwa", 1, 90));
        System.out.println("Total before finalise: " + inv.total());

        inv.finalise();
        attempt(() -> inv.changeQty("Idli", 2));
        attempt(() -> inv.lines().add(new LineView("Free meal", 1, 0)));
        System.out.println("First line: " + inv.lines().get(0) + ", total: " + inv.total());
    }
}
```

```output
Rejected (IllegalStateException): max 5 lines
Total before finalise: 420
Rejected (IllegalStateException): invoice is finalised
Rejected (UnsupportedOperationException)
First line: LineView[item=Dosa, qty=3, unitPrice=60], total: 420
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Meaning | Whole owns parts exclusively |
| Lifecycle | Parts live and die with the whole |
| Creation | The whole builds its parts from values |
| Exposure | Private fields, unmodifiable views or snapshots, immutable parts |
| Mutable parts | Never escape; change them via the whole |
| UML | Filled diamond on the whole's end |
| Benefit | One place to enforce invariants |
| Not the same as | "Composition over inheritance" advice |

## Quiz

```quiz
[
  {"q": "Which pair is best modelled as composition?", "options": ["Cart and Product", "Team and Player", "Course and Student", "Invoice and InvoiceLine"], "answer": 3, "why": "An invoice line has no meaning outside its invoice and belongs to exactly one, which is composition."},
  {"q": "Order.getLines() returns the internal ArrayList directly. What is the main problem?", "options": ["Outside code can bypass the order's rules and change its parts", "It uses too much memory", "Final classes cannot be stored in lists", "It turns the relationship into realization"], "answer": 0, "why": "Leaking the mutable collection breaks the whole's control over its parts."},
  {"q": "How is composition drawn in UML?", "options": ["Dashed arrow with open head", "Hollow diamond on the part", "Filled diamond on the whole", "Hollow triangle on the parent"], "answer": 2, "why": "A filled diamond next to the owning class marks composition."},
  {"q": "A getter returns Collections.unmodifiableList(lines). The owner later adds a line. What does a caller holding the returned list see?", "options": ["An exception on the next read", "The new line, because it is a read-only view of the same list", "The old contents, because it is a copy", "Nothing; the list becomes empty"], "answer": 1, "why": "unmodifiableList wraps the original, so later changes by the owner are visible through it."},
  {"q": "In a relational schema, which setting best expresses that order lines die with their order?", "options": ["An index on order_lines.sku", "A nullable order_id column on order_lines", "A many-to-many join table", "A foreign key from order_lines to orders with ON DELETE CASCADE"], "answer": 3, "why": "The cascading foreign key deletes the lines whenever their order is deleted, tying their lifecycle to the order."}
]
```
