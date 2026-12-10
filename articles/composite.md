---
title: Composite
importance: High
minutes: 16
summary: How Composite lets clients treat single objects and nested groups the same way, with a shopping-cart bundle example and the safety vs transparency trade-off.
---

> **In one line:** Composite arranges objects into a tree and gives single items and groups the same interface, so client code can treat one item and a whole nested group uniformly.

> **Analogy:** An army order travels the same way at every level: the general tells divisions, each division tells its brigades, each brigade tells its soldiers, and only soldiers actually march. Nobody in the chain needs to know whether they are talking to one soldier or ten thousand. Where it breaks down: a real chain of command has fixed levels, while a Composite tree can nest any node type to any depth, including a group inside a group of the same kind.

An e-commerce cart holds products, but marketing also sells bundles: a "starter kit" with a discount that contains an accessories pack, which itself contains a case and a charger. The cart's total method checks `instanceof Product` and `instanceof Bundle`, recurses into bundles by hand, and throws on anything it does not recognise. When gift cards arrive, the cart breaks at runtime, and the same type checks are copied into the order summary, the tax calculator and the invoice printer. Composite moves the "how do I price myself" question into each item.

## The idea

You define one **component** interface for everything that can appear in the tree. **Leaves** implement it directly (a product). **Composites** implement it too, but also hold a list of child components and implement each operation by delegating to their children and combining the results (a bundle sums its children and applies a discount). Because a composite's children are components, composites can contain other composites to any depth.

The client calls `price()` on whatever it has. It never asks "is this a bundle?".

### The problem shape that signals it

- The domain is naturally a **part-whole hierarchy**: folders and files, bundles and products, departments and employees, menus and menu items, UI containers and widgets.
- Client code is full of `instanceof` checks between "single" and "group" types.
- Operations on a group are an aggregation of the same operation on its members (sum, count, render, search).
- Nesting depth is not fixed.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Component | Common interface for leaves and composites | `CartItem` |
| Leaf | An item with no children; does the real work | `Product`, `GiftCard` |
| Composite | Holds children; implements operations by delegating to them | `Bundle` |
| Client | Works only through the component interface | `Cart` |

### Transparency vs safety

The classic design question is where to declare child-management methods like `add` and `remove`.

| Option | Where `add()` lives | Benefit | Cost |
|---|---|---|---|
| Transparent | On the component interface | Client treats every node identically | Leaves must reject `add()` at runtime |
| Safe | Only on the composite class | The compiler stops you adding to a leaf | Client must know it has a composite to add children |

The example uses the safe form: `add` exists only on `Bundle`. Most modern Java code prefers safety, because building the tree usually happens in code that knows what it is building, while the uniform operations (`price`, `print`) are what the rest of the system needs.

> **Key insight:** The recursion moves from the client into the structure. Each node answers "what is my price?" about itself, and a composite answers it by asking its children the same question. That is why adding a new leaf type never touches the client or the composite.

### Variants

- **Safe vs transparent** child management, as above.
- **Parent references**: nodes know their parent, which makes "path to root" or bubbling events easy but means `add` and `remove` must keep both directions consistent.
- **Cached aggregates**: a composite stores its computed total and invalidates it (and its ancestors') on change; useful for large, read-heavy trees.
- **Immutable composite**: children are fixed at construction (`Collections.unmodifiableList(new ArrayList<>(children))`), so trees can be shared freely across threads; "changes" build a new path from the changed node to the root.
- **Closed set of node types**: when operations live outside the nodes, you want to guarantee that only `File` and `Directory` exist. Java 8 cannot seal an interface, so the usual trick is an abstract class with a package-private constructor, which stops code in other packages from adding node kinds. (Java 17 added `sealed` types for exactly this.)

### Composite vs neighbours

Composite pairs naturally with [Iterator](#iterator) (walk the tree), [Visitor](#visitor) (add new operations over the tree without changing node classes) and [Decorator](#decorator), which is structurally a composite with exactly one child. [Chain of Responsibility](#chain-of-responsibility) often runs along the parent links of a composite, as when a UI event bubbles from a button up through its containers.

## How it works in code

### Before: the cart knows every type

```java
import java.util.*;

// Before: the cart must know about every kind of thing it can hold.
// Money is held as whole paise in a long, never as double.
class Product {
    final String name; final long paise;
    Product(String name, long paise) { this.name = name; this.paise = paise; }
}

class Bundle {
    final String name; final int discountPct;
    final List<Object> contents = new ArrayList<>();   // Products or Bundles
    Bundle(String name, int discountPct) { this.name = name; this.discountPct = discountPct; }
}

class Cart {
    final List<Object> lines = new ArrayList<>();

    long total() {
        long sum = 0;
        for (Object o : lines) sum += priceOf(o);
        return sum;
    }

    private long priceOf(Object o) {
        if (o instanceof Product) return ((Product) o).paise;
        if (o instanceof Bundle) {
            Bundle b = (Bundle) o;
            long s = 0;
            for (Object inner : b.contents) s += priceOf(inner);
            return s * (100 - b.discountPct) / 100;
        }
        throw new IllegalArgumentException("unknown cart line: " + o);
    }
}

public class Main {
    public static void main(String[] args) {
        Bundle kit = new Bundle("Starter kit", 10);
        kit.contents.add(new Product("Phone case", 500_00));
        kit.contents.add(new Product("Charger", 1500_00));

        Cart cart = new Cart();
        cart.lines.add(new Product("Phone", 20000_00));
        cart.lines.add(kit);
        long t = cart.total();
        System.out.println("Total: Rs " + t / 100 + "." + String.format("%02d", t % 100));

        cart.lines.add("Gift card 1000");   // compiles; fails only at runtime
        try {
            cart.total();
        } catch (IllegalArgumentException e) {
            System.out.println("Error: " + e.getMessage());
        }
    }
}
```

```output
Total: Rs 21800.00
Error: unknown cart line: Gift card 1000
```

The list is typed as `List<Object>`, the recursion lives in the cart, and a new item type fails only at runtime. Every other feature that walks the cart needs its own copy of these checks.

### After: one interface for leaves and groups

```java
import java.util.*;

// Component: what the cart sees, for single items and groups alike.
interface CartItem {
    String name();
    long price();                        // whole paise, never double
    void print(String indent);

    static String rupees(long paise) { return "Rs " + paise / 100 + "." + String.format("%02d", paise % 100); }
}

// Leaf
final class Product implements CartItem {
    private final String name;
    private final long price;
    Product(String name, long price) { this.name = name; this.price = price; }
    public String name() { return name; }
    public long price() { return price; }
    public void print(String indent) { System.out.println(indent + name + "  " + CartItem.rupees(price)); }
}

// Leaf added later: the cart does not change.
final class GiftCard implements CartItem {
    private final long value;
    GiftCard(long value) { this.value = value; }
    public String name() { return "Gift card"; }
    public long price() { return value; }
    public void print(String indent) { System.out.println(indent + name() + "  " + CartItem.rupees(value)); }
}

// Composite: holds children of the SAME component type.
class Bundle implements CartItem {
    private final String name;
    private final int discountPct;
    private final List<CartItem> children = new ArrayList<>();

    Bundle(String name, int discountPct) { this.name = name; this.discountPct = discountPct; }

    Bundle add(CartItem item) { children.add(item); return this; }

    public String name() { return name; }

    public long price() {
        long sum = 0;
        for (CartItem c : children) sum += c.price();   // recursion happens here
        return sum * (100 - discountPct) / 100;          // integer paise, rounds down
    }

    public void print(String indent) {
        System.out.println(indent + name + " (-" + discountPct + "%)  " + CartItem.rupees(price()));
        for (CartItem c : children) c.print(indent + "  ");
    }
}

class Cart {
    private final List<CartItem> lines = new ArrayList<>();
    void add(CartItem item) { lines.add(item); }
    long total() { return lines.stream().mapToLong(CartItem::price).sum(); }
    void print() { lines.forEach(l -> l.print("")); }
}

public class Main {
    public static void main(String[] args) {
        Bundle accessories = new Bundle("Accessories", 0)
            .add(new Product("Phone case", 500_00))
            .add(new Product("Charger", 1500_00));
        Bundle kit = new Bundle("Starter kit", 10)
            .add(accessories)                          // bundle inside a bundle
            .add(new Product("Screen guard", 300_00));

        Cart cart = new Cart();
        cart.add(new Product("Phone", 20000_00));
        cart.add(kit);
        cart.add(new GiftCard(1000_00));
        cart.print();
        System.out.println("Total: " + CartItem.rupees(cart.total()));
    }
}
```

```output
Phone  Rs 20000.00
Starter kit (-10%)  Rs 2070.00
  Accessories (-0%)  Rs 2000.00
    Phone case  Rs 500.00
    Charger  Rs 1500.00
  Screen guard  Rs 300.00
Gift card  Rs 1000.00
Total: Rs 23070.00
```

What changed:

- `CartItem` is the component. `Product` and `GiftCard` are leaves; `Bundle` is the composite.
- `Bundle.price()` sums its children's prices and applies its discount. The recursion is in the structure, not in the client.
- A bundle can contain a bundle (`Accessories` inside `Starter kit`) with no extra code.
- `GiftCard` was added without touching `Cart` or `Bundle`.
- `print` shows a second operation using the same tree walk, with indentation for depth.

> **Watch out:** `price()` returns whole paise in a `long`, and the discount uses integer arithmetic that rounds down, so every total is exact. With `double`, repeated percentage discounts produce rounding drift that shows up as a one-paisa mismatch between the cart and the invoice; `BigDecimal` with an explicit rounding mode is the other safe choice.

> **Interview tip:** When you draw a Composite, say where `add()` lives and why. "Only on `Bundle`, so the compiler stops anyone adding children to a product" answers the transparency-versus-safety question before it is asked.

## Diagram

```mermaid
classDiagram
    class CartItem {
        <<interface>>
        +name() String
        +price() long
        +print(indent)
    }
    class Product {
        +price() long
    }
    class GiftCard {
        +price() long
    }
    class Bundle {
        -List children
        -int discountPct
        +add(item) Bundle
        +price() long
    }
    class Cart {
        +total() long
    }
    CartItem <|.. Product
    CartItem <|.. GiftCard
    CartItem <|.. Bundle
    Bundle o-- CartItem : children
    Cart --> CartItem
```

A bundle is a cart item that also contains cart items, which is what lets the tree nest to any depth while the cart sees one type.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| The data is a genuine tree of parts and wholes | The structure is flat: a list is enough |
| Clients should not care whether they hold one item or a group | Leaves and groups need very different operations |
| Group operations aggregate member operations | You need strict rules about which types can nest in which (the uniform interface makes that hard to express) |
| Nesting depth varies | The tree is huge and per-node objects are too costly (consider [Flyweight](#flyweight) for shared leaf state) |

Trade-offs: the uniform interface makes the design general, which also means it is harder to restrict. "A bundle may not contain another discount bundle" needs runtime checks. Deep trees make recursive operations proportionally slow, so cache aggregated values if they are read often and change rarely.

## Real-world usage

- **AWT and Swing**: `java.awt.Container` extends `java.awt.Component` and holds child components, so a panel of buttons and nested panels is laid out and painted through the same `Component` API. Swing's `JComponent` extends `Container`.
- **JavaFX**: `Parent` extends `Node` and has child nodes; layouts such as `VBox` and `GridPane` are composites in the scene graph.
- **Jackson**: `JsonNode` is the component; `ObjectNode` and `ArrayNode` are containers of `JsonNode`s, and value nodes such as `TextNode` are leaves.
- **XML DOM (`org.w3c.dom`)**: every element, text and comment is a `Node`; an `Element` holds a `NodeList` of child nodes while `Text` nodes are leaves, so `getTextContent()` works on a single text node or a whole subtree.
- **File trees**: `java.nio.file.Files.walkFileTree` with a `FileVisitor` walks directories and files uniformly, the Composite-plus-Visitor idea applied to the real file system.

## In an LLD interview

- **Design a file system** (a very common LLD question): `Entry` with `File` and `Directory`; size, search and delete are recursive; cycle and duplicate-name checks live in `Directory.add`.
- **Food delivery or restaurant menu**: `MenuComponent` with `MenuItem` leaves and `Menu` or `Combo` composites, where a combo's price is its items' prices minus a discount.
- **Splitwise or org charts**: a group of groups for expense totals, or departments containing teams and employees for headcount and salary roll-ups.

**What to say:** "Menus contain items and other menus, and I want price and render to work the same at any level, so I'll use Composite. `MenuComponent` is the interface; `MenuItem` is a leaf and `Combo` holds a list of `MenuComponent`s and sums them. I'll keep `add` only on `Combo` so leaves can't get children, reject cycles on `add`, and return an unmodifiable view of the children."

**Red flags interviewers notice:**

- Client code that still branches with `instanceof` on leaf and group.
- A composite whose children list is typed as the concrete leaf, so groups cannot nest.
- No thought about cycles or duplicate names when the tree is built from user input.
- Exposing the mutable children list directly.

## Common mistakes

- **Keeping `instanceof` checks in the client** after introducing the interface. The point is that the client does not branch on type.
- **Putting child-management methods on leaves** that silently do nothing. If you use the transparent form, throw `UnsupportedOperationException` so misuse is visible.
- **Allowing cycles.** Adding a bundle to itself (directly or through a child) makes `price()` recurse forever. Check on `add` if the tree is built from user input.
- **Exposing the mutable children list** from the composite. Return an unmodifiable view so callers cannot bypass validation in `add`.
- **Parent pointers without discipline.** If nodes know their parent, `add` and `remove` must keep both directions consistent.
- **Forcing Composite onto non-tree data.** A graph with shared children or cross-links needs different handling.

## Interview questions

**Q: What does Composite let the client do?**
Treat a single object and a group of objects through the same interface. The client calls `price()` or `render()` on a node without knowing or caring whether it is a leaf or a subtree.

**Q: Where would you put `add` and `remove`, and why?**
On the composite only (safe design) if you want the compiler to prevent adding children to leaves; on the component interface (transparent design) if every node must be handled identically. In Java, the safe design is usually preferred because tree-building code knows the concrete type.

**Q: How do you model a file system with Composite?**
An `Entry` interface with `name()` and `size()`. `File` is a leaf returning its own size; `Directory` holds a list of entries and returns the sum of their sizes. Operations like search or delete become recursive through the directory.

**Q: How do Composite and [Visitor](#visitor) work together?**
Composite gives the tree structure and a way to traverse it. Visitor lets you add new operations over that tree (tax report, export, validation) without adding methods to every node class.

**Q: What is a JDK example of Composite?**
In AWT, `Container` is a subclass of `Component` that holds other components. Painting and layout work on any component, and a container delegates them to its children.

**Q: Follow-up: how do you prevent a directory from being moved inside its own subdirectory?**
On `add`, reject the child if it is the target itself or if it already contains the target somewhere below it. With parent pointers you can instead walk up from the target to the root and check whether the child appears on that path, which is cheaper for wide trees.

**Q: Follow-up: the cart total is read on every page view but bundles change rarely. How do you avoid recomputing the whole tree?**
Cache the aggregate in each composite and invalidate it on change. With parent pointers, a change in a leaf marks its ancestors dirty, and the next `price()` call recomputes only the dirty path. With immutable composites the cached value can simply be computed once at construction.

**Q: Is Decorator a special case of Composite?**
Structurally they are similar: both are objects that implement the component interface and hold another component. A decorator holds exactly one and adds behaviour; a composite holds many and aggregates. The intent differs, so they are counted as separate patterns.

**Q: What is the risk of very deep or large composite trees?**
Recursive operations can be slow and, in extreme depth, overflow the stack. Mitigations include caching aggregates in composites, iterative traversal with an explicit stack, and sharing immutable leaf data.

## Practice

Design an in-memory file system for an LLD round. Directories contain files and other directories; you need the total size of any directory, a search that lists the full paths of all files with a given extension, and protection against two classic bugs: putting a directory inside its own descendant, and two children with the same name. Callers must not be able to change a directory's children except through `add`.

**Hint:** One interface for files and directories; directories implement each operation by asking their children.

<details>
<summary>Show solution</summary>

`Entry` is the component with `File` (leaf, an immutable final class) and `Directory` (composite). Both classes are `final`; Java 8 cannot stop someone else implementing `Entry`, so the design relies on keeping the interface package-private in real code. `size()` and `collect()` recurse through the children; `add` rejects cycles by searching the child's subtree for the target, and rejects duplicate names using `putIfAbsent`. `children()` returns an unmodifiable view, so the attempt to `clear()` it fails.

```java
import java.util.*;

// Component: the only node kinds are File and Directory (both final).
interface Entry {
    String name();
    long size();
    void collect(String path, String extension, List<String> out);
}

// Leaf
final class File implements Entry {
    private final String name;
    private final long size;
    File(String name, long size) { this.name = name; this.size = size; }
    public String name() { return name; }
    public long size() { return size; }
    public void collect(String path, String ext, List<String> out) {
        if (name.endsWith(ext)) out.add(path + name + " (" + size + " B)");
    }
}

// Composite
final class Directory implements Entry {
    private final String name;
    private final Map<String, Entry> children = new LinkedHashMap<>();

    Directory(String name) { this.name = name; }

    Directory add(Entry child) {
        if (child == this || (child instanceof Directory && ((Directory) child).contains(this)))
            throw new IllegalArgumentException("cycle: " + child.name() + " cannot go inside " + name);
        if (children.putIfAbsent(child.name(), child) != null)
            throw new IllegalArgumentException("duplicate name: " + child.name());
        return this;
    }

    private boolean contains(Entry target) {
        for (Entry e : children.values())
            if (e == target || (e instanceof Directory && ((Directory) e).contains(target))) return true;
        return false;
    }

    Collection<Entry> children() { return Collections.unmodifiableCollection(children.values()); }

    public String name() { return name; }

    public long size() {
        long total = 0;
        for (Entry e : children.values()) total += e.size();      // recursion lives here
        return total;
    }

    public void collect(String path, String ext, List<String> out) {
        for (Entry e : children.values()) e.collect(path + name + "/", ext, out);
    }
}

public class Main {
    public static void main(String[] args) {
        Directory root = new Directory("root");
        Directory photos = new Directory("photos");
        Directory trip = new Directory("goa-trip");
        Directory docs = new Directory("docs");

        trip.add(new File("beach.jpg", 2_400)).add(new File("notes.txt", 120));
        photos.add(trip).add(new File("profile.jpg", 800));
        docs.add(new File("resume.pdf", 1_500)).add(new File("todo.txt", 60));
        root.add(photos).add(docs);

        System.out.println("root size:   " + root.size() + " B");
        System.out.println("photos size: " + photos.size() + " B");

        List<String> jpgs = new ArrayList<>();
        root.collect("", ".jpg", jpgs);
        System.out.println("*.jpg: " + jpgs);

        for (Runnable bad : Arrays.<Runnable>asList(
                () -> trip.add(root),                         // ancestor inside descendant
                () -> docs.add(new File("todo.txt", 10)),
                () -> photos.children().clear())) {
            try { bad.run(); }
            catch (RuntimeException e) { System.out.println("Rejected: " + e.getClass().getSimpleName()
                    + (e.getMessage() != null ? " - " + e.getMessage() : "")); }
        }
    }
}
```

```output
root size:   4880 B
photos size: 3320 B
*.jpg: [root/photos/goa-trip/beach.jpg (2400 B), root/photos/profile.jpg (800 B)]
Rejected: IllegalArgumentException - cycle: root cannot go inside goa-trip
Rejected: IllegalArgumentException - duplicate name: todo.txt
Rejected: UnsupportedOperationException
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Treat individual objects and groups uniformly in a tree |
| Roles | Component, leaf, composite, client |
| Recursion | Lives in the composite's operations, not the client |
| Child methods | Safe (composite only) vs transparent (on component) |
| Watch for | Cycles, exposed mutable children, leftover `instanceof` |
| Real uses | AWT `Container`/`Component`, JavaFX `Parent`/`Node` |
| Friends | Iterator, Visitor, Decorator |
| Real uses beyond UI | Jackson `JsonNode` tree, XML DOM `Node`/`Element` |

## Quiz

```quiz
[
  {"q": "In Composite, how does a composite usually implement an operation like price()?", "options": ["By returning a constant", "By asking the client for the value", "By delegating to its children and combining their results", "By using instanceof on each child"], "answer": 2, "why": "The composite aggregates the same operation over its children."},
  {"q": "What does the safe form of Composite trade away?", "options": ["Fully uniform treatment of leaves and composites for child management", "Recursion", "The component interface", "Nesting of composites"], "answer": 0, "why": "With add() only on the composite, the client must know it has a composite to add children."},
  {"q": "Which bug can occur if a bundle is added to itself?", "options": ["A compile error", "Infinite recursion when computing the price", "The discount is ignored", "The bundle becomes a leaf"], "answer": 1, "why": "A cycle makes the recursive aggregation never terminate."},
  {"q": "A menu system must support combos inside combos. Which declaration lets that nest?", "options": ["Combo holds a List of MenuItem", "Combo holds a List of MenuComponent", "Combo extends MenuItem and holds nothing", "Combo holds a Map of String to Double"], "answer": 1, "why": "Children must be typed as the component interface so composites can contain composites."},
  {"q": "Which library type is a Composite?", "options": ["Jackson ObjectNode, which holds JsonNode children and is itself a JsonNode", "java.lang.String", "java.util.Optional", "java.util.concurrent.Semaphore"], "answer": 0, "why": "ObjectNode is a container node that is used through the same JsonNode interface as its children."}
]
```
