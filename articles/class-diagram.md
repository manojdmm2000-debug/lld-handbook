---
title: Class Diagram
importance: High
minutes: 17
summary: How to read and draw UML class diagrams: the six relationship arrows, multiplicity, navigability, and how each element maps to Java code.
---

> **In one line:** A class diagram is a static picture of a system's types (classes, interfaces, enums), their important fields and methods, and the relationships between them.

> **Analogy:** A class diagram is like a family tree combined with a company org chart. It tells you who descends from whom (inheritance), who reports to or works with whom (associations), and which departments disappear if the company closes (composition). Like an org chart, it says nothing about what anyone does on a given Tuesday; for that you need a behavioural diagram.

Suppose you are designing a shopping cart for an e-commerce site. The interviewer asks: does a cart item survive if the cart is deleted? Is a discount stored on the cart or passed in at checkout? Can a customer pay by UPI today and by card tomorrow without changing the cart? Every one of those questions is answered by a single arrow in a class diagram. That is why it is the diagram you will draw in almost every LLD interview, and why the arrows deserve more care than the boxes.

## The idea

A class diagram is made of **classifiers** (boxes) and **relationships** (lines). Each box has up to three compartments: the name, the attributes (fields) and the operations (methods). Stereotypes in guillemets, such as `<<interface>>`, `<<abstract>>` or `<<enumeration>>`, mark special kinds of types. You can suppress the lower compartments entirely: a box with only a name is perfectly valid UML and is often the right level of detail early in an interview.

### Members and visibility

A member line follows the pattern `visibility name : Type` for fields and `visibility name(params) : ReturnType` for methods. Mermaid, the tool used on this site, accepts the type before the name for fields and after the parentheses for methods, which is fine for sketches.

| Prefix | Meaning | Java keyword |
|---|---|---|
| `+` | public | `public` |
| `-` | private | `private` |
| `#` | protected | `protected` |
| `~` | package | no modifier |
| underlined (Mermaid `$`) | static | `static` |
| italic (Mermaid `*`) | abstract | `abstract` |

Note that Java's protected also grants package access, while UML's `#` means only "visible to subclasses". In practice nobody minds, but it is a nice detail if an interviewer probes notation.

### The six relationships

These are the heart of the diagram. Ordered roughly from weakest to strongest coupling:

| Relationship | Notation | Meaning | Java shape |
|---|---|---|---|
| [Dependency](#dependency) | dashed line, open arrow | "uses for a moment" | parameter, local variable, return type, static call |
| [Association](#association) | solid line, optional arrow | "knows about" | a field holding a reference |
| [Aggregation](#aggregation) | hollow diamond at the whole | "has, but shares" | field holding objects created elsewhere |
| [Composition](#composition) | filled diamond at the whole | "owns, same lifetime" | whole creates the part; part never escapes |
| Generalisation | solid line, hollow triangle at parent | "is a" | `extends` |
| [Realization](#realization) | dashed line, hollow triangle at interface | "can do" | `implements` |

Aggregation and composition are special kinds of association, so they also imply a stored field. Generalisation and realisation are not about references at all; they are about type compatibility.

> **Key insight:** The diamond goes on the whole and the triangle goes on the parent. Both symbols sit on the "bigger" side of the line. If you remember only that, you will never draw them backwards.

### Multiplicity

Numbers at the ends of a line say how many objects take part: `1`, `0..1`, `*` (zero or more, same as `0..*`), `1..*` (one or more), or a range like `0..2`. The number nearest a class says how many of *that* class relate to one object on the other side. `Order "1" *-- "1..*" OrderLine` reads as "one order owns one or more lines, and each line belongs to exactly one order". Multiplicity answers interview questions like "can an order have no items?" before anyone writes a line of code, and it becomes code directly: `1` is a required constructor argument, `0..1` is a nullable field or an `Optional` getter, `*` is a collection.

### Navigability and role names

An arrowhead on an association means only one side holds a reference. `CartItem --> Product` says an item knows its product, but a product does not know which carts it is in. Default to one-directional associations: each bidirectional link needs code to keep both ends in sync, and is a classic source of bugs. A **role name** at the end of a line (such as `owner` on the `Cart` to `Customer` link) names the field and makes the diagram read like English.

### Detail levels

Early in an interview, draw a **conceptual** diagram: class names, relationships, multiplicities, no types. Once the model is agreed, refine the core classes into an **implementation** view with key method signatures and interfaces. You rarely need the implementation view for every class, only for the ones that hold the interesting rules.

> **Interview tip:** Narrate the diagram as sentences while you draw ("a cart belongs to one customer and owns many items"). Interviewers correct a sentence faster than they correct an arrow, and it makes your intent clear even if a symbol is slightly off.

## How it works in code

Here is a cart that uses every relationship except aggregation. The comments tie each line to its arrow in the diagram below.

```java
import java.util.*;
import java.util.stream.Collectors;

interface PaymentMethod {
    String pay(long amount);   // whole rupees: never double for money
}

class UpiPayment implements PaymentMethod {
    private final String vpa;
    UpiPayment(String vpa) { this.vpa = vpa; }
    public String pay(long amount) { return "UPI " + vpa + " charged " + amount; }
}

class Product {
    private final String sku;
    private final long price;
    Product(String sku, long price) { this.sku = sku; this.price = price; }
    String sku() { return sku; }
    long price() { return price; }
}

class CartItem {
    private final Product product;   // association: product lives on its own
    private final int quantity;
    CartItem(Product product, int quantity) { this.product = product; this.quantity = quantity; }
    long subtotal() { return product.price() * quantity; }
    String describe() { return product.sku() + " x" + quantity; }
}

class Customer {
    private final String name;
    Customer(String name) { this.name = name; }
    String name() { return name; }
}

abstract class Discount {
    abstract long apply(long total);
}

class FlatDiscount extends Discount {
    private final long off;
    FlatDiscount(long off) { this.off = off; }
    long apply(long total) { return Math.max(0, total - off); }
}

class Cart {
    private final Customer owner;                           // association
    private final List<CartItem> items = new ArrayList<>(); // composition
    Cart(Customer owner) { this.owner = owner; }
    void add(Product p, int qty) { items.add(new CartItem(p, qty)); } // cart creates its items
    long total() { return items.stream().mapToLong(CartItem::subtotal).sum(); }
    // dependency: Discount and PaymentMethod are only used as parameters
    String checkout(Discount discount, PaymentMethod method) {
        if (items.isEmpty()) return owner.name() + ": cart is empty, nothing to pay";
        long payable = discount.apply(total());
        return owner.name() + " " + items.stream().map(CartItem::describe).collect(Collectors.toList())
            + " -> " + method.pay(payable);
    }
}

public class Main {
    public static void main(String[] args) {
        Product mug = new Product("MUG-01", 250);
        Product tea = new Product("TEA-500", 400);
        Cart cart = new Cart(new Customer("Riya"));
        cart.add(mug, 2);
        cart.add(tea, 1);
        System.out.println("Total before discount: " + cart.total());
        System.out.println(cart.checkout(new FlatDiscount(100), new UpiPayment("riya@bank")));
        Cart empty = new Cart(new Customer("Om"));
        System.out.println(empty.checkout(new FlatDiscount(100), new UpiPayment("om@bank")));
    }
}
```

```output
Total before discount: 900
Riya [MUG-01 x2, TEA-500 x1] -> UPI riya@bank charged 800
Om: cart is empty, nothing to pay
```

Notice the composition test: `Cart.add` takes a `Product` and a quantity, not a ready-made `CartItem`. Only the cart can create items, and the list never leaves the class. If `add` accepted a `CartItem` built by a caller who might keep a reference, the honest arrow would be aggregation.

Notice also that a new cart starts with zero items, so the multiplicity on the `CartItem` end is `*`, not `1..*`. The "at least one item" rule applies only at checkout, which is a behavioural rule enforced by the `isEmpty()` guard rather than a structural one. Getting this distinction right is exactly the kind of precision that a class diagram forces.

> **Watch out:** A diagram can only claim what the code guarantees. If you draw `1..*` but the constructor allows an empty list, the diagram is lying; either change the multiplicity or make the constructor require an item.

## Diagram

```mermaid
classDiagram
    class Cart {
        -Customer owner
        -List items
        +add(p, qty)
        +total() long
        +checkout(d, m) String
    }
    class CartItem {
        -Product product
        -int quantity
        +subtotal() long
        +describe() String
    }
    class Product {
        -String sku
        -long price
    }
    class Customer {
        -String name
    }
    class Discount {
        <<abstract>>
        +apply(total) long*
    }
    class FlatDiscount {
        -long off
        +apply(total) long
    }
    class PaymentMethod {
        <<interface>>
        +pay(amount) String
    }
    class UpiPayment {
        -String vpa
        +pay(amount) String
    }
    Cart "1" *-- "*" CartItem : owns
    CartItem "*" --> "1" Product
    Cart "*" --> "1" Customer : owner
    Discount <|-- FlatDiscount
    PaymentMethod <|.. UpiPayment
    Cart ..> Discount : uses
    Cart ..> PaymentMethod : uses
```

The diagram shows a cart that owns its items, items that point at shared products, and checkout depending on swappable discount and payment abstractions.

Reading it aloud the way an interviewer would: "A cart belongs to one customer and owns zero or more items. Each item refers to exactly one product, and many items can refer to the same product. Checkout uses a discount, which is abstract with a flat implementation, and a payment method, which is an interface implemented by UPI." That paragraph is the design; the diagram is just a faster way to say it.

## When to use it and when not to

| Use a class diagram when | Be careful when |
|---|---|
| Starting any object-oriented LLD problem | The problem is mainly an algorithm; a diagram of one class says little |
| You need to discuss ownership and lifetimes | You are tempted to include every DTO and helper; draw only the domain core |
| Comparing two designs (inheritance vs composition) | The model changes rapidly; keep it conceptual until it settles |
| Explaining extension points (interfaces, abstract classes) | You start designing database tables; that is an ER diagram, not a class diagram |
| Reviewing coupling: who knows about whom | You need ordering or timing; use a [sequence diagram](#sequence-diagram) |

The trade-off is detail versus speed. A diagram with names, relationships and multiplicities takes three to five minutes and captures most decisions. Adding every field and method doubles the time and rarely changes the discussion. A good rule: show members only where they carry a rule (`checkout`, `apply`) or define a relationship.

## Real-world usage

- **IntelliJ IDEA Ultimate** generates class diagrams from existing Java code (right-click a package, Diagrams, Show Diagram), which teams use to map unfamiliar modules before refactoring.
- **Mermaid `classDiagram`** blocks render directly in GitHub and GitLab Markdown, so design docs and READMEs can carry diagrams that are reviewed in pull requests like code.
- **PlantUML** class diagrams are common in Confluence pages and AsciiDoc or Markdown documentation pipelines; because the source is text, they diff cleanly.
- **Relational schema design**: teams often sketch the class diagram before writing JDBC tables and queries, because a one-to-many association becomes a foreign key column and composition maps naturally to `ON DELETE CASCADE` on the child table.
- **Eclipse Modeling Framework (EMF)** uses Ecore models, which are essentially class diagrams, to generate Java code; it is the best-known surviving example of model-driven development in the Java world.

## In an LLD interview

The class diagram is the central artefact in almost every LLD problem. Where its arrows carry the design:

- **Parking lot:** `ParkingLot *-- Floor *-- Spot` is composition (spots do not exist without their floor), while `Ticket --> Vehicle` is association. Whether `Spot` uses subclasses or a `SpotType` enum is a generalisation decision interviewers like to debate.
- **Splitwise:** `Group o-- User` is aggregation (users exist outside any group), `Expense "1" *-- "1..*" Split` is composition, and `SplitStrategy` is an interface realised by `EqualSplit`, `ExactSplit` and `PercentSplit`.
- **Library management:** `Book "1" *-- "1..*" BookCopy` versus `Member "1" --> "0..*" Loan` shows whether the candidate separates the title from the physical copy, the single most common modelling error in that problem.

**What to say:** "Let me sketch the core classes and their relationships first, without fields. The cart owns its items, so that's composition; items point at shared products, so that's a plain one-way association. Payment is an interface because we expect more methods later, and checkout only takes it as a parameter, so the cart depends on it rather than storing it. Once you're happy with this, I'll add the key methods to the classes that hold the rules."

**Red flags interviewers notice:**

- Inheritance used for roles that change at runtime, such as `Customer extends User` and `Driver extends User` when one person can be both.
- Every relationship drawn as a filled diamond, or no diamonds or multiplicities at all.
- A class diagram listing getters and setters but no method that enforces a rule.
- Bidirectional arrows everywhere with no explanation of who keeps them in sync.

## Common mistakes

- **Inheritance arrow backwards.** Fix: the hollow triangle sits on the parent, `Discount <|-- FlatDiscount`, never on the child.
- **Composition for a shared part.** Fix: a `Product` appears in many carts, so `CartItem --> Product` is association; ask "does the part die with the whole?"
- **Same field drawn twice,** as an attribute and as an association line. Fix: pick one convention, usually the line, and stick to it.
- **Missing or wrong multiplicity.** Fix: add numbers on every important link and check them against constructors; an empty-cart-capable class is `*`, not `1..*`.
- **Bidirectional by default.** Fix: make associations one-way unless a use case truly needs navigation both ways, and then say which side maintains the link.
- **Stateless "process" classes,** such as a `CheckoutProcess` with no fields. Fix: make it a method on the class that owns the data, or a clearly named service.
- **Framework types in the domain diagram.** Fix: show your own `CartRepository` interface instead of a persistence library's types, keeping the model technology-neutral.

## Interview questions

**Q: How do you decide between aggregation and composition?**
Ask who creates the part and whether it can outlive the whole. If the whole creates it internally and nobody else holds a reference, as with `Cart` and `CartItem`, it is composition. If the part is passed in from outside or shared, as with a `Team` and the `Player` objects it references, it is aggregation.

**Q: What is the difference between an association and a dependency?**
An association is a lasting structural link, usually a field. A dependency is a temporary use, such as a method parameter, a local variable or a static call. In the cart, `Customer` is an association because it is stored; `PaymentMethod` is a dependency because it is only passed to `checkout`.

**Q: How do you show an interface and an abstract class in a class diagram?**
Use the `<<interface>>` stereotype for interfaces and connect implementers with a dashed line and hollow triangle. Abstract classes get an `<<abstract>>` stereotype or an italic name, abstract methods are italic (Mermaid uses a trailing `*`), and subclasses connect with a solid line and hollow triangle.

**Q: What does multiplicity `0..1` on an association tell you about the code?**
The reference may be absent, so the field can be null and a getter should return `Optional`. Code using the relationship must handle the empty case, for example a `Ride` with no `Driver` assigned yet. Pointing this out shows you read multiplicity as a contract, not decoration.

**Q: Should a class diagram include getters and setters?**
Usually not. They add length without design information. Include methods that express behaviour or rules, such as `total()` or `checkout()`, and fields that matter for relationships or invariants.

**Q: What does navigability mean, and why prefer one-way associations?**
Navigability, shown by an arrowhead, says which side holds a reference. One-way links mean only one class changes when the relationship changes. Two-way links need both sides updated together, which adds code and creates room for inconsistency, so use them only when a real query needs both directions.

**Q: How would you show that a class depends on an infrastructure type like a JDBC `Connection`?**
Keep the infrastructure out of the domain diagram. Draw a `CartRepository` interface that the domain depends on, and if needed show the JDBC-backed implementation (for example `JdbcCartRepository`) in a separate infrastructure view. That reflects the [Dependency Inversion Principle](#dependency-inversion-principle-dip).

**Q: Follow-up: your diagram shows `Cart "1" *-- "1..*" CartItem`, but a new cart is empty. What do you change?**
Either the multiplicity or the code must change, because they disagree. The usual answer is to make it `*` and enforce "at least one item" as a checkout rule, since an empty cart is a legitimate state. If the domain forbids empty carts, the constructor must take the first item.

**Q: Follow-up: a user can be both a rider and a driver. You drew `Rider extends User` and `Driver extends User`. What is wrong, and how do you redraw it?**
Inheritance fixes an object's type at creation, so one person cannot be both, and switching roles means creating a new object. Redraw it as composition or association: `User` has zero or one `RiderProfile` and zero or one `DriverProfile`. This is the classic [inheritance vs composition](#inheritance-vs-composition-when-to-use-what) trade-off made visible.

## Practice

Draw the class diagram for the order part of a food delivery app. A `Customer` places an `Order` at one `Restaurant`. The order owns its `OrderItem`s, each referring to a shared `MenuItem`. A `DeliveryPartner` is assigned later, so the order may have none yet. Delivery fee calculation must be swappable (flat fee now, distance-based later). Draw it in Mermaid with multiplicities, then write Java whose classes match the diagram one to one.

**Hint:** "Assigned later" is a multiplicity clue, and "swappable" is an interface clue.

<details>
<summary>Show solution</summary>

The order composes its items, associates with exactly one customer and one restaurant, and has a `0..1` association to a delivery partner, so the getter returns `Optional`. The fee rule is an interface realised by `FlatFee` (a flat fee, waived when the subtotal reaches 500), and `Order` only depends on it as a parameter of `total`.

```mermaid
classDiagram
    class Order {
        -Customer customer
        -Restaurant restaurant
        -List items
        -DeliveryPartner partner
        +addItem(m, qty)
        +assign(p)
        +partner() Optional
        +total(rule) int
        +summary(rule) String
    }
    class OrderItem {
        -MenuItem menuItem
        -int qty
        +cost() int
    }
    class MenuItem {
        -String name
        -int price
    }
    class Customer
    class Restaurant
    class DeliveryPartner
    class FeeRule {
        <<interface>>
        +fee(subtotal) int
    }
    class FlatFee
    Order "1" *-- "*" OrderItem
    OrderItem "*" --> "1" MenuItem
    Order "*" --> "1" Customer
    Order "*" --> "1" Restaurant
    Order "*" --> "0..1" DeliveryPartner
    FeeRule <|.. FlatFee
    Order ..> FeeRule
```

```java
import java.util.*;

class Customer {
    private final String name;
    Customer(String name) { this.name = name; }
    String name() { return name; }
}

class Restaurant {
    private final String name;
    Restaurant(String name) { this.name = name; }
    String name() { return name; }
}

class DeliveryPartner {
    private final String name;
    DeliveryPartner(String name) { this.name = name; }
    String name() { return name; }
}

class MenuItem {
    private final String name;
    private final int price;
    MenuItem(String name, int price) { this.name = name; this.price = price; }
    int price() { return price; }
}

class OrderItem {
    private final MenuItem menuItem;
    private final int qty;
    OrderItem(MenuItem menuItem, int qty) { this.menuItem = menuItem; this.qty = qty; }
    int cost() { return menuItem.price() * qty; }
}

interface FeeRule { int fee(int subtotal); }

class FlatFee implements FeeRule {
    private final int amount;
    FlatFee(int amount) { this.amount = amount; }
    public int fee(int subtotal) { return subtotal >= 500 ? 0 : amount; }
}

class Order {
    private final Customer customer;
    private final Restaurant restaurant;
    private final List<OrderItem> items = new ArrayList<>();
    private DeliveryPartner partner;
    Order(Customer customer, Restaurant restaurant) {
        this.customer = customer; this.restaurant = restaurant;
    }
    void addItem(MenuItem m, int qty) { items.add(new OrderItem(m, qty)); }
    void assign(DeliveryPartner p) { partner = p; }
    Optional<DeliveryPartner> partner() { return Optional.ofNullable(partner); }
    int total(FeeRule rule) {
        int subtotal = items.stream().mapToInt(OrderItem::cost).sum();
        return subtotal + rule.fee(subtotal);
    }
    String summary(FeeRule rule) {
        return customer.name() + " @ " + restaurant.name() + ": total " + total(rule)
            + ", partner " + partner().map(DeliveryPartner::name).orElse("not assigned");
    }
}

public class Main {
    public static void main(String[] args) {
        MenuItem dosa = new MenuItem("Dosa", 120), coffee = new MenuItem("Coffee", 60);
        FeeRule flat = new FlatFee(40);
        Order small = new Order(new Customer("Anu"), new Restaurant("Udupi Corner"));
        small.addItem(dosa, 1);
        small.addItem(coffee, 2);
        System.out.println(small.summary(flat));
        small.assign(new DeliveryPartner("Ravi"));
        System.out.println(small.summary(flat));
        Order big = new Order(new Customer("Dev"), new Restaurant("Udupi Corner"));
        big.addItem(dosa, 4);
        System.out.println(big.summary(flat));
    }
}
```

```output
Anu @ Udupi Corner: total 280, partner not assigned
Anu @ Udupi Corner: total 280, partner Ravi
Dev @ Udupi Corner: total 520, partner not assigned
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Box compartments | Name, attributes, operations; lower two can be omitted |
| Visibility | `+` public, `-` private, `#` protected, `~` package |
| Weak to strong | Dependency, association, aggregation, composition |
| Triangles | Solid line is `extends`, dashed is `implements`; head on the parent |
| Diamonds | On the whole; filled owns, hollow shares |
| Multiplicity | `1` required, `0..1` optional, `*` collection; must match the code |
| Navigability | Default to one-way arrows |
| Scope | Domain core only; skip accessors, DTOs and framework types |

## Quiz

```quiz
[
  {"q": "Which arrow represents a class implementing an interface?", "options": ["Solid line with hollow triangle", "Dashed line with hollow triangle", "Solid line with filled diamond", "Dashed line with open arrow"], "answer": 1, "why": "Realisation is a dashed line ending in a hollow triangle at the interface."},
  {"q": "Order and OrderLine: the order creates its lines and they are deleted with it. What is the relationship?", "options": ["Dependency", "Association", "Aggregation", "Composition"], "answer": 3, "why": "The whole creates and owns the part with the same lifetime, which is composition."},
  {"q": "A Ride has a driver field that stays null until a match is found. Which multiplicity belongs at the Driver end?", "options": ["0..1", "1", "1..*", "*"], "answer": 0, "why": "The reference may be absent, and there is never more than one driver per ride."},
  {"q": "Checkout(Discount d) uses a discount but Cart never stores it. How should Cart to Discount be drawn?", "options": ["Composition", "Association", "Dependency", "Generalisation"], "answer": 2, "why": "A parameter-only use is a temporary dependency, drawn as a dashed arrow."},
  {"q": "Where does the hollow triangle go in Discount and FlatDiscount?", "options": ["On FlatDiscount", "On Discount", "On both ends", "Triangles are only for interfaces"], "answer": 1, "why": "The triangle points at the parent type, which is Discount."}
]
```
