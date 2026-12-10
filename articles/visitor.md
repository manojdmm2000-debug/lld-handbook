---
title: Visitor
importance: Medium
minutes: 17
summary: Add new operations over a fixed set of element types without editing those types, using double dispatch, or a lighter lambda-based `match` method in Java 8.
---

> **In one line:** Visitor moves an operation that differs per element type out of the elements and into a separate visitor class, so you can add new operations without touching the element classes, and the compiler tells you when a type is not handled.

> **Analogy:** A tax inspector visits a bakery, a garage and a clinic. Each business only knows how to "let an inspector in" and show its own books; the inspector brings the rules for each kind of business. Next year a fire-safety inspector visits the same places with completely different rules, and none of the businesses had to change. The analogy breaks when a new kind of business opens: in code, every inspector then has to learn a new rulebook before anyone can visit it.

An online store's cart holds books, electronics, and groceries. Tax differs per type, shipping differs per type, packing labels differ per type, and next month finance wants a "loyalty points" calculation that also differs per type. Putting all of these into each item class bloats it with other teams' concerns; writing an `instanceof` chain in every calculator spreads type checks everywhere and silently ignores any type you forget. Visitor gives each operation its own class and makes the compiler tell you when an item type is not handled.

## The idea

### Intent

Visitor lets you **define a new operation over a family of element types without changing the element classes**. Each operation becomes one visitor class with one method per element type. The elements only know how to "accept" a visitor and hand themselves to the right method.

You use it when you have a **stable set of element types** and a **growing set of operations** on them. Visitor deliberately flips the usual object-oriented trade-off:

| Change you want | Classic OO (methods on elements) | Visitor |
|---|---|---|
| Add a new element **type** | Easy: one new class | Hard: edit every visitor |
| Add a new **operation** | Hard: edit every class | Easy: one new visitor |
| Where per-type logic for one operation lives | Scattered across element classes | Together in one visitor |

This tension is called the **expression problem**: you can usually make new types or new operations cheap, not both. Visitor chooses cheap operations.

### Problem signals

- An `instanceof` chain (or `switch` on a type code) over the same family of types appears in several places.
- The element hierarchy is stable (an abstract syntax tree, a document model, a file tree, a fixed set of product categories), but new analyses keep arriving.
- The operations belong to other concerns (tax, rendering, export, validation) and should not live inside the domain classes.

### Participants and roles

| Participant | Role | In the cart example |
|---|---|---|
| **Element** (interface) | Declares `accept(visitor)` | `Item` |
| **Concrete elements** | Implement `accept` by calling the visitor method for their own type | `Book`, `Electronics`, `Grocery` |
| **Visitor** (interface) | One `visitX` method per concrete element | `ItemVisitor<R>` |
| **Concrete visitors** | One class per operation | `TaxVisitor`, `ShippingVisitor`, `LabelVisitor` |
| **Object structure** | The collection or tree being walked | the cart `List<Item>` |
| **Client** | Picks a visitor and runs it over the structure | `Main.sum(...)` |

### Double dispatch

Java chooses which *overridden* method to run from the runtime type of the receiver (single dispatch), but chooses *overloads* at compile time from the declared types of the arguments. So `visitor.visit(item)` with `item` declared as `Item` cannot pick `visit(Book)` by itself. Visitor solves this with two virtual calls:

1. `item.accept(visitor)` dispatches on the item's runtime type, so `Book.accept` runs.
2. Inside it, `visitor.visitBook(this)` dispatches on the visitor's runtime type, so `TaxVisitor.visitBook` runs. Here `this` is statically a `Book`.

Two virtual calls, two runtime types considered: **double dispatch**.

> **Key insight:** The only job of `accept` is to convert "I am some `Item`" into "I am a `Book`" in a way the compiler can see. Once you understand that, the boilerplate stops looking magical, and you can explain why a language feature that dispatches on runtime type (such as the pattern-matching `switch` over sealed types added in Java 21) can replace it.

### Variants

- **Returning visitor:** `ItemVisitor<R>` with a generic result type, so each operation returns its own result. Stateless and shareable; used below.
- **Void (accumulating) visitor:** methods return `void` and results collect in fields. Simpler signatures, but stateful, so do not reuse or share it.
- **Hierarchical visitor:** extra "before children" and "after children" hooks to track depth or skip subtrees, as in `FileVisitor.preVisitDirectory` and `postVisitDirectory`.
- **Default-action visitor:** a base class routes every method to `defaultAction`, and subclasses override only what they need. Convenient, but it gives up the completeness check.
- **Acyclic visitor:** one small visitor interface per element type, with a type check in `accept`, so adding a type does not touch every visitor, at the cost of a runtime check.
- **Lambda-based `match`:** each element implements `match(onBook, onElectronics, onGrocery)` and calls the one function for its own type, so an operation is three lambdas at the call site instead of a class. Shown below.

**Who traverses?** The object structure (the cart loops), the elements (a directory visits its children), or the visitor itself. Visitor-driven traversal gives each operation control over order and pruning.

### Compared with confusable patterns

- **Visitor vs [Iterator](#iterator):** an iterator decides *traversal order* and hands back elements of one static type; a visitor decides *what to do with each element* by its concrete type. They combine naturally: iterate the cart, visit each item.
- **Visitor vs [Strategy](#strategy):** a strategy is one algorithm behind one method, chosen by the client. A visitor is one operation with a method *per element type*, and the right method is selected by double dispatch.
- **Visitor vs [Composite](#composite):** Composite gives you a tree of uniform nodes; Visitor is the usual way to run many different operations over that tree without bloating the node classes.

## How it works in code

### Before: type checks in every calculator

```java
import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;

interface Item {}
final class Book implements Item {
    private final String title;
    private final BigDecimal price;   // money as BigDecimal, never double
    Book(String title, BigDecimal price) { this.title = title; this.price = price; }
    public String title() { return title; }
    public BigDecimal price() { return price; }
}
final class Electronics implements Item {
    private final String name;
    private final BigDecimal price;
    private final double weightKg;
    Electronics(String name, BigDecimal price, double weightKg) {
        this.name = name; this.price = price; this.weightKg = weightKg;
    }
    public String name() { return name; }
    public BigDecimal price() { return price; }
    public double weightKg() { return weightKg; }
}
final class Grocery implements Item {
    private final String name;
    private final BigDecimal price;
    private final boolean perishable;
    Grocery(String name, BigDecimal price, boolean perishable) {
        this.name = name; this.price = price; this.perishable = perishable;
    }
    public String name() { return name; }
    public BigDecimal price() { return price; }
    public boolean perishable() { return perishable; }
}

class TaxCalculator {
    BigDecimal tax(Item item) {
        // type checks everywhere; forget one and it silently falls through
        if (item instanceof Book) return BigDecimal.ZERO;
        if (item instanceof Electronics) return ((Electronics) item).price().multiply(new BigDecimal("0.18"));
        if (item instanceof Grocery) return ((Grocery) item).price().multiply(new BigDecimal("0.05"));
        return BigDecimal.ZERO;
    }
}
// ShippingCalculator, InvoicePrinter... would each repeat the same if-chain

public class Main {
    public static void main(String[] args) {
        List<Item> cart = Arrays.asList(new Book("Clean Code", new BigDecimal("450")),
                new Electronics("Earbuds", new BigDecimal("2000"), 0.3), new Grocery("Milk", new BigDecimal("60"), true));
        BigDecimal tax = BigDecimal.ZERO;
        for (Item i : cart) tax = tax.add(new TaxCalculator().tax(i));
        System.out.printf("tax = %.2f%n", tax);
    }
}
```

```output
tax = 363.00
```

Each new operation repeats the `instanceof` chain, and the final `return BigDecimal.ZERO` means a new `GiftCard` type is silently taxed at zero.

### After: one visitor per operation

```java
import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;

// Element side: each type has one job here, accept()
interface Item { <R> R accept(ItemVisitor<R> v); }

final class Book implements Item {
    private final String title;
    private final BigDecimal price;
    Book(String title, BigDecimal price) { this.title = title; this.price = price; }
    public String title() { return title; }
    public BigDecimal price() { return price; }
    public <R> R accept(ItemVisitor<R> v) { return v.visitBook(this); }
}
final class Electronics implements Item {
    private final String name;
    private final BigDecimal price;
    private final double weightKg;
    Electronics(String name, BigDecimal price, double weightKg) {
        this.name = name; this.price = price; this.weightKg = weightKg;
    }
    public String name() { return name; }
    public BigDecimal price() { return price; }
    public double weightKg() { return weightKg; }
    public <R> R accept(ItemVisitor<R> v) { return v.visitElectronics(this); }
}
final class Grocery implements Item {
    private final String name;
    private final BigDecimal price;
    private final boolean perishable;
    Grocery(String name, BigDecimal price, boolean perishable) {
        this.name = name; this.price = price; this.perishable = perishable;
    }
    public String name() { return name; }
    public BigDecimal price() { return price; }
    public boolean perishable() { return perishable; }
    public <R> R accept(ItemVisitor<R> v) { return v.visitGrocery(this); }
}

// Visitor side: one class per operation, one method per element type
interface ItemVisitor<R> {
    R visitBook(Book b);
    R visitElectronics(Electronics e);
    R visitGrocery(Grocery g);
}

class TaxVisitor implements ItemVisitor<BigDecimal> {
    public BigDecimal visitBook(Book b) { return BigDecimal.ZERO; }
    public BigDecimal visitElectronics(Electronics e) { return e.price().multiply(new BigDecimal("0.18")); }
    public BigDecimal visitGrocery(Grocery g) { return g.price().multiply(new BigDecimal("0.05")); }
}

class ShippingVisitor implements ItemVisitor<BigDecimal> {
    public BigDecimal visitBook(Book b) { return new BigDecimal("30"); }
    public BigDecimal visitElectronics(Electronics e) {   // 50 base plus 100 per kg
        return new BigDecimal("50").add(BigDecimal.valueOf(e.weightKg()).multiply(new BigDecimal("100")));
    }
    public BigDecimal visitGrocery(Grocery g) { return new BigDecimal(g.perishable() ? "80" : "40"); }
}

class LabelVisitor implements ItemVisitor<String> {
    public String visitBook(Book b) { return "BOOK  " + b.title(); }
    public String visitElectronics(Electronics e) { return "ELEC  " + e.name() + " (fragile)"; }
    public String visitGrocery(Grocery g) { return "FOOD  " + g.name() + (g.perishable() ? " (cold chain)" : ""); }
}

public class Main {
    static BigDecimal sum(List<Item> cart, ItemVisitor<BigDecimal> v) {
        BigDecimal total = BigDecimal.ZERO;
        for (Item i : cart) total = total.add(i.accept(v));   // double dispatch
        return total;
    }

    public static void main(String[] args) {
        List<Item> cart = Arrays.asList(new Book("Clean Code", new BigDecimal("450")),
                new Electronics("Earbuds", new BigDecimal("2000"), 0.3), new Grocery("Milk", new BigDecimal("60"), true));

        System.out.printf("tax      = %.2f%n", sum(cart, new TaxVisitor()));
        System.out.printf("shipping = %.2f%n", sum(cart, new ShippingVisitor()));
        LabelVisitor labels = new LabelVisitor();
        for (Item i : cart) System.out.println(i.accept(labels));
    }
}
```

```output
tax      = 363.00
shipping = 190.00
BOOK  Clean Code
ELEC  Earbuds (fragile)
FOOD  Milk (cold chain)
```

A loyalty-points operation is one new `ItemVisitor<Integer>` class; no item changes. A new `GiftCard` type forces `visitGiftCard` onto the interface, and the compiler flags every visitor that misses it. That compile error is the feature.

The visitors are stateless and return results, so one `TaxVisitor` can be shared across threads with no "reset the total" step.

> **Watch out:** Do not "simplify" by adding a default `visit(Item)` fallback or a base class that returns zero for unknown types. That one convenience method quietly removes the compile-time completeness check, which is the main reason to choose Visitor over an `instanceof` chain.

### Lighter Java 8 alternative: a `match` method with lambdas

When an operation is needed at only one or two call sites, a whole visitor class can feel heavy. Java 8 lambdas allow a compact variant: `Item` declares one `match` method that takes **one function per element type**, and each element calls the function for its own type. The compiler still forces every call site to supply all three cases, because the method has three required parameters.

```java
import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;
import java.util.function.Function;

interface Item {
    <R> R match(Function<Book, R> onBook,
                Function<Electronics, R> onElectronics,
                Function<Grocery, R> onGrocery);
}

final class Book implements Item {
    private final String title;
    private final BigDecimal price;
    Book(String title, BigDecimal price) { this.title = title; this.price = price; }
    BigDecimal price() { return price; }
    public <R> R match(Function<Book, R> b, Function<Electronics, R> e, Function<Grocery, R> g) {
        return b.apply(this);
    }
}

final class Electronics implements Item {
    private final String name;
    private final BigDecimal price;
    Electronics(String name, BigDecimal price) { this.name = name; this.price = price; }
    BigDecimal price() { return price; }
    public <R> R match(Function<Book, R> b, Function<Electronics, R> e, Function<Grocery, R> g) {
        return e.apply(this);
    }
}

final class Grocery implements Item {
    private final String name;
    private final BigDecimal price;
    Grocery(String name, BigDecimal price) { this.name = name; this.price = price; }
    BigDecimal price() { return price; }
    public <R> R match(Function<Book, R> b, Function<Electronics, R> e, Function<Grocery, R> g) {
        return g.apply(this);
    }
}

public class Main {
    public static void main(String[] args) {
        List<Item> cart = Arrays.asList(new Book("Clean Code", new BigDecimal("450")),
                new Electronics("Earbuds", new BigDecimal("2000")), new Grocery("Milk", new BigDecimal("60")));
        BigDecimal tax = BigDecimal.ZERO;
        for (Item i : cart) {
            tax = tax.add(i.<BigDecimal>match(
                    book -> BigDecimal.ZERO,
                    elec -> elec.price().multiply(new BigDecimal("0.18")),
                    food -> food.price().multiply(new BigDecimal("0.05"))));   // leave one out and it will not compile
        }
        System.out.printf("tax = %.2f%n", tax);
    }
}
```

```output
tax = 363.00
```

This is still double dispatch: `match` dispatches on the element's runtime type, and the lambda it calls is the per-type code. Adding a fourth element type adds a fourth parameter, so every call site stops compiling until it handles the new type. Prefer the classic visitor class when an operation is reused in many places, needs a name in logs and tests, or must control traversal; prefer `match` for short, local calculations. (Java 21 goes further with sealed interfaces and an exhaustive pattern-matching `switch`, which removes the need for `accept` or `match` entirely; in Java 8 one of these two forms is the way to get the completeness check.)

> **Interview tip:** If you propose Visitor, mention the lighter options unprompted and say when you would pick each: a lambda `match` for local calculations, and, on newer Java, an exhaustive `switch` over a sealed hierarchy. It shows you know the pattern exists to work around a language limitation, not as a goal in itself.

## Diagram

```mermaid
classDiagram
    class Item {
        <<interface>>
        +accept(ItemVisitor v) R
    }
    class Book {
        +accept(ItemVisitor v) R
    }
    class Electronics {
        +accept(ItemVisitor v) R
    }
    class Grocery {
        +accept(ItemVisitor v) R
    }
    class ItemVisitor {
        <<interface>>
        +visitBook(Book b) R
        +visitElectronics(Electronics e) R
        +visitGrocery(Grocery g) R
    }
    class TaxVisitor
    class ShippingVisitor
    class LabelVisitor
    Item <|.. Book
    Item <|.. Electronics
    Item <|.. Grocery
    ItemVisitor <|.. TaxVisitor
    ItemVisitor <|.. ShippingVisitor
    ItemVisitor <|.. LabelVisitor
    Book ..> ItemVisitor : calls visitBook
```

Two parallel hierarchies: each element's `accept` calls the matching `visitX` method, and each operation is a separate visitor class implementing all three methods.

## When to use it and when not to

| Use Visitor when | Avoid it when |
|---|---|
| Element types are stable and operations keep growing (ASTs, document models, file trees) | New element types are added often; every visitor must change each time |
| Operations belong to separate concerns (tax, export, rendering) owned by different teams | There are one or two operations; a method on each element is clearer |
| You need the compiler to force every type to be handled | The calculation is used at one call site; a lambda-based `match` is lighter |
| You are walking a complex structure and want each operation to control traversal | Visitors would need private element data, forcing you to break encapsulation |

Concrete trade-off: with three item types and five operations, adding a sixth operation costs one class, while adding a fourth item type costs a method in all five visitors. Visitors also couple to every concrete element class, and `accept` adds one hop to every stack trace.

## Real-world usage

- **`java.nio.file.FileVisitor`** and its adapter `SimpleFileVisitor`, used by `Files.walkFileTree`: the walker calls `preVisitDirectory`, `visitFile`, `visitFileFailed` and `postVisitDirectory`, and the return value `FileVisitResult` (`CONTINUE`, `SKIP_SUBTREE`, `TERMINATE`, ...) lets the visitor steer traversal.
- **Annotation processing API:** `javax.lang.model.element.ElementVisitor`, `javax.lang.model.type.TypeVisitor` and `AnnotationValueVisitor`, with adapter families such as `SimpleElementVisitorN` that route unhandled kinds to `defaultAction`.
- **ASM bytecode library:** `ClassVisitor`, `MethodVisitor` and `FieldVisitor`; a `ClassReader` drives a visitor through a class file, and visitors can be chained to transform bytecode.
- **ANTLR** generates a `<Grammar>BaseVisitor` class (when visitor generation is enabled) so you write one visitor per operation over the parse tree.
- **JavaParser** offers `VoidVisitorAdapter` and `GenericVisitorAdapter` to walk Java source ASTs for linting and refactoring tools.

## In an LLD interview

Visitor is rarely the headline of an LLD round, but it is the strongest answer to "now add another calculation over all these types".

- **E-commerce cart or invoice:** fixed item categories with tax, shipping and loyalty points per category. Each calculation is a visitor; the `Cart` only iterates and sums.
- **In-memory file system (Composite + Visitor):** `File` and `Directory` are stable while "total size", "find by extension" and "tree listing" keep arriving. The practice below builds this.
- **Expression evaluator or rule engine:** fixed node types (`Number`, `Add`, `Variable`) with `evaluate`, `print` and `simplify` visitors.

**What to say:** "The item types here are stable but the operations keep growing, so I would not put tax, shipping and points on each item. I'll give each item an `accept(visitor)` method and make each calculation an `ItemVisitor` with one method per item type. Adding a calculation is then a new class, and if we ever add an item type, the compiler forces every visitor to handle it. For a one-off calculation I could instead pass three lambdas to a `match` method on `Item`, which keeps the same compile-time completeness with less ceremony."

**Red flags interviewers notice:**

- Proposing Visitor when new types arrive often (vehicle types that grow every sprint).
- Not explaining why `accept` is needed, or claiming Java picks overloads at runtime.
- Adding a catch-all default visit method and still claiming compile-time safety.

## Common mistakes

- **Using Visitor on an unstable hierarchy.** If types change weekly, every visitor changes weekly. Fix: put methods on the elements until the types settle.
- **Adding a default or fallback `visit(Item)`** that silently handles unknown types. Fix: keep the interface abstract so a new type is a compile error; if you need adapters, keep them out of domain-critical operations.
- **Mutable visitor state reused across runs.** A visitor that accumulates a total in a field gives wrong answers on its second use or when shared between threads. Fix: return values from `visitX`, or create a fresh visitor per run.
- **Exposing every private field so visitors can read it.** Fix: give elements focused accessors and keep invariants inside them.
- **Calling an overloaded `visitor.visit(item)` directly** on an `Item` reference. Fix: go through `item.accept(visitor)` and use distinct names like `visitBook`.
- **Putting business rules in `accept`.** Fix: `accept` is one line that calls the visitor; logic belongs in visitors or element methods.

## Interview questions

**Q: What is double dispatch and why does Visitor need it?**
Java picks overridden methods by the receiver's runtime type but picks overloads by the arguments' compile-time types. Visitor makes two virtual calls, `element.accept(visitor)` and then `visitor.visitX(this)`, so both the element's and the visitor's runtime types determine which code runs.

**Q: What is the main trade-off of Visitor?**
It makes adding operations easy and adding element types hard. Each new element type requires a new method on the visitor interface and on every concrete visitor. Use it when the type hierarchy is stable and operations grow.

**Q: Is there a lighter alternative to a full visitor class in Java 8?**
Yes: give the element interface a `match` method that takes one `Function` per element type, and have each element call the function for its own type. Each call site passes lambdas, and the compiler still insists on every case. It suits short, local calculations; named visitor classes are better for reused operations, testing, and traversal-heavy structures. Newer Java (21+) offers sealed types with an exhaustive `switch`, which goes a step further.

**Q: Why not just put `tax()` on each item?**
That is fine for one core operation. But many unrelated per-type concerns make elements change for many reasons, violating the [Single Responsibility Principle (SRP)](#single-responsibility-principle-srp).

**Q: Where should traversal logic live in a visitor-based design?**
It can live in the object structure, in the elements, or in the visitor. Putting it in the visitor lets each operation choose order, depth tracking and pruning; putting it in the structure keeps visitors small. `FileVisitor` is a hybrid: the walker traverses, but the visitor's `FileVisitResult` can skip subtrees or stop.

**Q: Follow-up: a new `GiftCard` item type arrives. What exactly changes?**
You add a `GiftCard` class with an `accept` that calls `visitGiftCard`, add `visitGiftCard` to `ItemVisitor`, and implement it in every concrete visitor. The compiler lists every visitor you missed. If that happens often, it is evidence the hierarchy is not stable enough for Visitor.

**Q: Follow-up: can two threads share one visitor instance?**
Yes, if the visitor is stateless and returns results, like `TaxVisitor` here. A void visitor that accumulates totals in fields is not safe to share without synchronization and gives wrong results if reused. Prefer returning visitors, or create one per traversal.

**Q: What is an acyclic visitor and why would you use it?**
It uses one small visitor interface per element type, and `accept` checks whether the visitor implements the relevant one. Adding a type then does not touch existing visitors, at the cost of a runtime check and no completeness guarantee.

## Practice

Design part of an in-memory file system for a cloud-drive LLD round. Nodes are `FileNode` (name, size in KB) and `DirectoryNode` (name, children). The interviewer wants three operations without adding methods to the node classes beyond `accept`: total size of a subtree, a list of full paths of files with a given extension, and an indented tree listing. Each operation must be its own class, and directories may be nested to any depth.

**Hint:** Let each visitor recurse into `children()` from its `visitDirectory`, and pass context such as the current path or depth into a fresh child visitor instead of mutating shared fields.

<details>
<summary>Show solution</summary>

The nodes form a Composite; each operation is a returning visitor that drives its own recursion. `FindVisitor` and `TreeVisitor` carry path and depth by creating a new visitor per level, so no state is mutated.

```java
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

interface Node { <R> R accept(NodeVisitor<R> v); }

final class FileNode implements Node {
    private final String name;
    private final long sizeKb;
    FileNode(String name, long sizeKb) { this.name = name; this.sizeKb = sizeKb; }
    public String name() { return name; }
    public long sizeKb() { return sizeKb; }
    public <R> R accept(NodeVisitor<R> v) { return v.visitFile(this); }
}

final class DirectoryNode implements Node {
    private final String name;
    private final List<Node> children;
    DirectoryNode(String name, List<Node> children) { this.name = name; this.children = children; }
    public String name() { return name; }
    public List<Node> children() { return children; }
    public <R> R accept(NodeVisitor<R> v) { return v.visitDirectory(this); }
}

interface NodeVisitor<R> {
    R visitFile(FileNode f);
    R visitDirectory(DirectoryNode d);
}

// Operation 1: total size; the visitor drives recursion into children
class SizeVisitor implements NodeVisitor<Long> {
    public Long visitFile(FileNode f) { return f.sizeKb(); }
    public Long visitDirectory(DirectoryNode d) {
        long total = 0;
        for (Node child : d.children()) total += child.accept(this);
        return total;
    }
}

// Operation 2: find paths by extension; keeps the current path while walking
class FindVisitor implements NodeVisitor<List<String>> {
    private final String extension;
    private final String parentPath;
    FindVisitor(String extension) { this(extension, ""); }
    private FindVisitor(String extension, String parentPath) {
        this.extension = extension;
        this.parentPath = parentPath;
    }
    public List<String> visitFile(FileNode f) {
        return f.name().endsWith(extension)
                ? Collections.singletonList(parentPath + "/" + f.name())
                : Collections.<String>emptyList();
    }
    public List<String> visitDirectory(DirectoryNode d) {
        FindVisitor inside = new FindVisitor(extension, parentPath + "/" + d.name());
        List<String> found = new ArrayList<>();
        for (Node child : d.children()) found.addAll(child.accept(inside));
        return found;
    }
}

// Operation 3: indented tree listing
class TreeVisitor implements NodeVisitor<String> {
    private final int depth;
    TreeVisitor() { this(0); }
    private TreeVisitor(int depth) { this.depth = depth; }
    private static String indent(int depth) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < depth; i++) sb.append("  ");
        return sb.toString();
    }
    public String visitFile(FileNode f) {
        return indent(depth) + f.name() + " (" + f.sizeKb() + " KB)\n";
    }
    public String visitDirectory(DirectoryNode d) {
        StringBuilder sb = new StringBuilder(indent(depth) + d.name() + "/\n");
        TreeVisitor deeper = new TreeVisitor(depth + 1);
        for (Node child : d.children()) sb.append(child.accept(deeper));
        return sb.toString();
    }
}

public class Main {
    public static void main(String[] args) {
        Node root = new DirectoryNode("home", Arrays.<Node>asList(
                new FileNode("notes.txt", 4),
                new DirectoryNode("photos", Arrays.<Node>asList(
                        new FileNode("goa.jpg", 2048),
                        new FileNode("readme.txt", 1))),
                new DirectoryNode("music", Arrays.<Node>asList(
                        new FileNode("song.mp3", 5120)))));

        System.out.print(root.accept(new TreeVisitor()));
        System.out.println("total size: " + root.accept(new SizeVisitor()) + " KB");
        System.out.println("txt files:  " + root.accept(new FindVisitor(".txt")));
    }
}
```

```output
home/
  notes.txt (4 KB)
  photos/
    goa.jpg (2048 KB)
    readme.txt (1 KB)
  music/
    song.mp3 (5120 KB)
total size: 7173 KB
txt files:  [/home/notes.txt, /home/photos/readme.txt]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | New operations over a fixed set of element types |
| Signal | Same `instanceof` chain repeated in many calculators |
| Mechanism | Double dispatch: `accept` then `visitX(this)` |
| Easy to add | Operations (one new visitor class) |
| Hard to add | Element types (edit every visitor) |
| Lighter alternative | `match` method taking one lambda per element type |
| JDK | `FileVisitor` with `Files.walkFileTree`, `ElementVisitor`, `TypeVisitor` |
| Avoid | Default fallbacks that hide unhandled types; stateful shared visitors |

## Quiz

```quiz
[
  {"q": "Visitor makes which kind of change easy?", "options": ["Adding new element types", "Changing the traversal order", "Adding new operations over existing element types", "Removing the accept method"], "answer": 2, "why": "A new operation is a new visitor class; element classes stay unchanged."},
  {"q": "Why does each element implement accept(visitor) instead of the client calling an overloaded visitor.visit(item)?", "options": ["Overloads are chosen from compile-time types, so accept is needed to dispatch on the element's runtime type", "Java forbids passing interfaces as arguments", "It makes the code run faster", "It avoids the need for generics"], "answer": 0, "why": "accept adds the first dispatch on the element's runtime type, giving double dispatch."},
  {"q": "A team adds a default visitItem fallback that returns 0 for unknown types. What do they lose?", "options": ["Double dispatch", "Thread safety", "The compile-time guarantee that every visitor handles every element type", "The ability to return values"], "answer": 2, "why": "With a fallback, a new type compiles fine and is silently mishandled."},
  {"q": "Which JDK API is built on the Visitor pattern?", "options": ["java.util.Comparator", "java.util.Optional", "java.lang.Runnable", "Files.walkFileTree with FileVisitor"], "answer": 3, "why": "walkFileTree calls FileVisitor methods such as visitFile and preVisitDirectory as it walks the tree."},
  {"q": "In Java 8 you need a one-off calculation over Book, Electronics and Grocery at a single call site, and the compiler must force all three cases. What is lightest?", "options": ["A match method on Item that takes one Function per element type", "An instanceof chain with a default branch", "A Service Locator for item calculators", "Reflection to find a method per item"], "answer": 0, "why": "Each element calls the function for its own type, and a call site that omits a case does not compile."}
]
```
