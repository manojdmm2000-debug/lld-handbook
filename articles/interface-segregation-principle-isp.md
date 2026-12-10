---
title: Interface Segregation Principle (ISP)
importance: High
minutes: 18
summary: Why clients should not depend on methods they do not use, how to split a fat interface into role interfaces, and how to avoid splitting too far.
---

> **In one line:** No client should be forced to depend on methods it does not use; prefer several small, role-specific interfaces over one large general one.

> **Analogy:** A hotel gives guests a room key, the cleaning staff a floor key and the manager a master key. Nobody carries a key ring for every door just because one exists. The analogy breaks down slightly in code: one object can play many roles at once, like a single key cut to open several doors, and that is fine as long as each holder is only given the role it needs.

A digital library models everything it lends with one `LibraryItem` interface: `checkOut`, `returnToShelf`, `placeHold`, `downloadLink`, `streamUrl`. Printed books cannot be downloaded, e-books are never returned to a shelf, and audio courses only stream. Each class fills the methods it cannot support with `null` or a dummy value. The download portal, which only wants download links, ends up showing "null" for printed books. Worse, every time someone adds a method to `LibraryItem` for the streaming team, the circulation desk code must be recompiled and retested, even though it never streams anything. The interface was built around the data model, not around what each client needs.

## The idea

ISP is the "I" in SOLID. Robert C. Martin wrote it up in the 1990s and tells the story of a consulting job at Xerox: a single large `Job` class was used by every printer function, so a change needed for stapling forced the printing and other unrelated code to be rebuilt and redeployed. The fix was to put a narrow interface in front of the class for each kind of client, while the class itself could stay as it was.

The key shift is to design interfaces **from the client's point of view**. Ask "what does this caller need?" rather than "what can this object do?". An interface is a promise made to a caller, so it should be sized for that caller.

| Term | Meaning |
|---|---|
| Fat interface | An interface with many methods serving different clients |
| Role interface | A small interface describing one role a client needs, like `Downloadable` |
| Header interface | An interface that just mirrors all public methods of one class; usually a smell |
| Client | Any code that calls methods through the interface |
| Interface pollution | Implementers forced to provide methods that make no sense for them |

### Two kinds of pain

A fat interface hurts in two directions, and it helps to name both in an interview.

1. **Implementers suffer.** Classes must provide methods they cannot honour, so they return `null`, do nothing or throw. Those fake methods break the [Liskov Substitution Principle](#liskov-substitution-principle-lsp): a caller holding a `LibraryItem` cannot trust `downloadLink()`.
2. **Clients suffer.** Even if one class honestly implements everything, every client is coupled to every method. A change requested by one client changes the type all the others depend on. In compiled languages this means rebuilds and redeploys; in any language it means more to read, more to mock and more reasons to change.

The second kind is the one people miss. ISP still applies when there is only one implementation: give each client a role interface, even if one class implements all of them. The practice exercise below shows exactly that.

> **Key insight:** ISP is about the dependency arrow from client to interface. The question is not "is this interface big?" but "does any client depend on methods it never calls?".

### Benefits of segregated interfaces

- **Honest types.** A class implements only what it can really do, so there are no dummy methods.
- **Smaller blast radius.** Adding a method to the streaming role does not touch circulation clients.
- **Easier testing.** A fake for a one-method interface is one line, often a lambda.
- **Clearer intent.** A parameter typed `Downloadable` tells the reader exactly what the method will use.
- **Safer access.** A client holding only a `CustomerPanel` cannot call `load()`, so the type system enforces who may do what.

### Combining roles

Segregation does not mean clients can only ever use one role. Java gives you two tools to combine them. Interfaces can extend each other: `interface CirculatingItem extends Lendable, Shelved` serves a client that genuinely needs both. And generic methods can ask for an intersection type, `<T extends Titled & Downloadable>`, which says "give me anything that plays both roles" without inventing a new named interface. The JDK uses interface inheritance this way: `java.nio.channels.ByteChannel` simply extends `ReadableByteChannel` and `WritableByteChannel`.

### ISP versus SRP and cohesion

ISP and the [Single Responsibility Principle](#single-responsibility-principle-srp) are related but not the same. SRP looks at a class and asks who would change it. ISP looks at the boundary and asks who calls it. A class can satisfy SRP (one cohesive concept, such as a vending machine) yet still need several interfaces because customers, operators and auditors use different parts of it. Both principles push towards high [cohesion](#coupling-and-cohesion): methods that are used together belong together.

> **Watch out:** Java 8 `default` methods make it tempting to "fix" a fat interface by adding defaults that throw `UnsupportedOperationException`. That removes the compile errors but keeps the dishonest contract; the implementer still claims a capability it does not have.

## How it works in code

The fat interface and its polluted implementations.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<LibraryItem> items = Arrays.asList(new PrintedBook("Clean Code"),
                new EBook("Effective Java"), new AudioCourse("Systems 101"));
        System.out.println("Download portal:");
        for (LibraryItem i : items) System.out.println("  " + i.title() + " -> " + i.downloadLink());
        System.out.println("Circulation desk:");
        for (LibraryItem i : items) System.out.println("  " + i.title() + " -> " + i.checkOut("M-42"));
    }
}

interface LibraryItem {
    String title();
    String checkOut(String memberId);
    void returnToShelf();
    String downloadLink();
    String streamUrl();
}

class PrintedBook implements LibraryItem {
    private final String title; PrintedBook(String t) { title = t; }
    public String title() { return title; }
    public String checkOut(String m) { return "issued to " + m + ", due in 14 days"; }
    public void returnToShelf() {}
    public String downloadLink() { return null; }                  // cannot download paper
    public String streamUrl() { return null; }
}

class EBook implements LibraryItem {
    private final String title; EBook(String t) { title = t; }
    public String title() { return title; }
    public String checkOut(String m) { return "licence issued to " + m + " for 7 days"; }
    public void returnToShelf() {}                                 // meaningless
    public String downloadLink() { return "https://lib.example/dl/" + title.hashCode(); }
    public String streamUrl() { return null; }
}

class AudioCourse implements LibraryItem {
    private final String title; AudioCourse(String t) { title = t; }
    public String title() { return title; }
    public String checkOut(String m) { return "n/a"; }             // not lendable
    public void returnToShelf() {}
    public String downloadLink() { return null; }
    public String streamUrl() { return "https://lib.example/stream/" + title.length(); }
}
```

```output
Download portal:
  Clean Code -> null
  Effective Java -> https://lib.example/dl/186753339
  Systems 101 -> null
Circulation desk:
  Clean Code -> issued to M-42, due in 14 days
  Effective Java -> licence issued to M-42 for 7 days
  Systems 101 -> n/a
```

Each client now has to guess which items really support the method it calls, and the answers ("null", "n/a") leak straight to users. Here is the segregated design: one small interface per role, and each client asks only for its role.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        PrintedBook book = new PrintedBook("Clean Code");
        EBook ebook = new EBook("Effective Java");
        AudioCourse course = new AudioCourse("Systems 101");

        new CirculationDesk().issueAll(Arrays.asList(book, ebook), "M-42");
        new DownloadPortal().list(Collections.singletonList(ebook));
        new StreamingPlayer().play(course);
        Lendable fake = m -> "fake loan for " + m;                 // one-method role: a lambda is enough
        new CirculationDesk().issueAll(Collections.singletonList(fake), "TEST");
    }
}

interface Titled       { String title(); }
interface Lendable     { String lend(String memberId); }
interface Shelved      { void returnToShelf(); }
interface Downloadable { String downloadLink(); }
interface Streamable   { String streamUrl(); }

class PrintedBook implements Titled, Lendable, Shelved {
    private final String title; PrintedBook(String t) { title = t; }
    public String title() { return title; }
    public String lend(String m) { return title + " issued to " + m + ", due in 14 days"; }
    public void returnToShelf() { System.out.println(title + " back on shelf"); }
}

class EBook implements Titled, Lendable, Downloadable {
    private final String title; EBook(String t) { title = t; }
    public String title() { return title; }
    public String lend(String m) { return title + " licence issued to " + m + " for 7 days"; }
    public String downloadLink() { return "https://lib.example/dl/" + title.replace(' ', '-'); }
}

class AudioCourse implements Titled, Streamable {
    private final String title; AudioCourse(String t) { title = t; }
    public String title() { return title; }
    public String streamUrl() { return "https://lib.example/stream/" + title.replace(' ', '-'); }
}

class CirculationDesk {
    void issueAll(List<? extends Lendable> items, String member) {
        for (Lendable i : items) System.out.println("Desk: " + i.lend(member));
    }
}

class DownloadPortal {
    <T extends Titled & Downloadable> void list(List<T> items) {
        for (T i : items) System.out.println("Portal: " + i.title() + " -> " + i.downloadLink());
    }
}

class StreamingPlayer {
    void play(Streamable s) { System.out.println("Player: opening " + s.streamUrl()); }
}
```

```output
Desk: Clean Code issued to M-42, due in 14 days
Desk: Effective Java licence issued to M-42 for 7 days
Portal: Effective Java -> https://lib.example/dl/Effective-Java
Player: opening https://lib.example/stream/Systems-101
Desk: fake loan for TEST
```

No class has a method it cannot honour, and no client sees methods it does not need. The compiler now prevents passing a printed book to the download portal. The test fake is a lambda because `Lendable` has a single abstract method. `DownloadPortal` uses an intersection type to ask for exactly two roles.

> **Interview tip:** Name role interfaces after the capability the client needs (`Lendable`, `Streamable`), not after the implementer (`EBookOps`). Capability names keep the interface reusable when a new item type, say a board game, turns out to be lendable too.

### Finding the right size

Group methods by **which clients call them together**. If every client that calls `lend` also calls `returnToShelf`, they may belong in one interface. If none do, split them. A good check is to list each client and tick the methods it calls; columns that are always ticked together form one interface. Stop splitting when every client uses all of the methods of each interface it depends on.

## Diagram

```mermaid
classDiagram
    class Titled {
        <<interface>>
        +title()
    }
    class Lendable {
        <<interface>>
        +lend(memberId)
    }
    class Shelved {
        <<interface>>
        +returnToShelf()
    }
    class Downloadable {
        <<interface>>
        +downloadLink()
    }
    class Streamable {
        <<interface>>
        +streamUrl()
    }
    Titled <|.. PrintedBook
    Lendable <|.. PrintedBook
    Shelved <|.. PrintedBook
    Titled <|.. EBook
    Lendable <|.. EBook
    Downloadable <|.. EBook
    Titled <|.. AudioCourse
    Streamable <|.. AudioCourse
    CirculationDesk --> Lendable
    DownloadPortal --> Downloadable
    DownloadPortal --> Titled
    StreamingPlayer --> Streamable
```

Each client depends only on the roles it uses, and each item implements only the roles it truly supports.

## When to use it and when not to

| Split the interface when | Keep it whole when |
|---|---|
| Implementers leave methods empty, return `null` or throw | All implementers support every method and all clients use most of them |
| Different clients use disjoint subsets of methods | Splitting would create interfaces with exactly one client and one implementer and no benefit |
| Changes for one client force rebuilds or retests of others | The interface is one cohesive concept, such as a `Stack` with push, pop and peek |
| You want lambdas or easy fakes in tests | You are deliberately building a convenience entry point, see [Facade](#facade) |
| Some clients must be prevented from calling privileged operations | The extra names would cost more than the coupling they remove |

Trade-off: more interfaces mean more names to learn and more `implements` clauses, and a reader has to look in several places to see everything an object can do. Too fine a split ("one interface per method" everywhere) makes it hard to see what an object is. The sweet spot is usually one interface per kind of client.

## Real-world usage

- **Small JDK roles**: `Runnable`, `Comparable`, `AutoCloseable`, `Readable`, `Flushable` and `Appendable` let a class opt into exactly the capabilities it has.
- **`java.nio.channels`**: `ReadableByteChannel` and `WritableByteChannel` are separate roles; `ByteChannel` extends both for clients that need read and write.
- **`java.util.function`**: every interface has one abstract method, which is what makes them usable as lambdas and method references.
- **AWT `MouseListener`** (used throughout Swing): it has five methods, so `java.awt.event.MouseAdapter` provides empty implementations for clients that care about one or two, a workaround for a wide interface.
- **`java.util.concurrent` executors**: `Executor` has only `execute`, `ExecutorService` adds `submit` and lifecycle methods, and `ScheduledExecutorService` adds scheduling, so a class that just runs tasks can depend on `Executor` alone and be tested with `Runnable::run`.
- **`Iterable`, `Collection`, `NavigableMap`**: code that only loops can accept an `Iterable<T>`, and only clients that need ordered lookups such as `floorKey` depend on `NavigableMap` rather than plain `Map`.

## In an LLD interview

ISP comes up when one entity is used by several actors, which is almost every classic problem.

- **Vending machine:** customers select and pay, operators restock, auditors read the cash collected. One `VendingMachine` class can implement `CustomerPanel`, `Restockable` and `CashReport`, and each actor's class receives only its role.
- **Parking lot:** the entry gate needs `issueTicket`, the exit gate needs `calculateFee` and `pay`, the admin dashboard needs `addFloor` and occupancy reports. A single `ParkingLotService` interface with all of these couples gates to admin features.
- **Library or media systems:** printed books, e-books and audio content support different operations, exactly as in the example above.
- **Logger or notification service:** a `Notifier` that also has `configureTemplates()` and `retryFailed()` forces every sender to see admin operations; split sending from administration.

**What to say:** "The machine is one class, but three different actors use it, so I'll give each actor its own interface: `CustomerPanel` for buying, `Restockable` for operators and `CashReport` for auditing. The customer flow depends only on `CustomerPanel`, so it can't accidentally restock, and changes to auditing don't touch it. I'm not splitting further than one interface per actor, because each of those is used as a unit."

Red flags interviewers notice:

- One giant `XService` interface that every controller and job depends on.
- Implementations returning `null`, doing nothing, or throwing `UnsupportedOperationException` for methods they "don't support".
- A mock in tests that needs a dozen stubs just to exercise one call.
- The opposite extreme: one interface per method with no client reason, which reads as pattern-padding.

## Common mistakes

- **Header interfaces.** Extracting `IOrderService` that mirrors every public method of `OrderService` segregates nothing. Fix: derive interfaces from each client's calls.
- **Splitting by implementer instead of by client.** Interfaces named `EBookOps` and `PrintedBookOps` still force clients to know about types. Fix: name and size interfaces by role.
- **Over-segregation.** Ten single-method interfaces that are always used together add ceremony. Fix: merge methods that every client calls together.
- **Fixing pollution with default methods.** A `default` method that throws hides the same problem. Fix: remove the method from that interface and move it to a role only capable classes implement.
- **Leaking the fat type through a parameter.** A method that takes the big interface but uses one method re-creates the coupling. Fix: type the parameter as the small role.
- **Forgetting the single-implementation case.** "There's only one class, so one interface is fine" ignores client coupling. Fix: still give separate actors separate roles when they use disjoint methods.

## Interview questions

**Q: What does the Interface Segregation Principle state?**
Clients should not be forced to depend on methods they do not use. Instead of one large interface, provide several smaller ones, each shaped around what a particular client needs.

**Q: How does ISP relate to LSP?**
Fat interfaces force implementers to provide methods they cannot support, which they fill with exceptions or empty bodies. Those implementations break the interface's contract, which is an LSP violation. Segregating interfaces removes the temptation.

**Q: What is a role interface, and how is it different from a header interface?**
A role interface describes one role a client relies on, such as `Downloadable` or `Comparable`, and is defined by the caller's needs. A header interface just copies every public method of one class, so it segregates nothing and usually exists only for mocking.

**Q: What is an example of ISP, or its violation, in Java?**
`Runnable`, `AutoCloseable` and the `java.util.function` interfaces are small roles that classes opt into, and `ByteChannel` combines the read and write channel roles. AWT's `MouseListener` is wide enough that the JDK provides `MouseAdapter` so clients can implement only the methods they want.

**Q: Can you take ISP too far?**
Yes. Splitting every method into its own interface without any client needing the separation adds names and wiring without benefit. Split along real client usage, and use interface inheritance or intersection types to combine roles when a client needs several.

**Q: How does ISP help testing?**
A small interface is cheap to fake, often with a lambda. Tests for a client only stub the methods that client actually uses, which keeps setup short and makes the test's intent obvious.

**Q: Follow-up: there is only one class implementing the interface. Does ISP still matter?**
Yes, because ISP is about clients, not implementers. If customers, operators and auditors each use different parts of one class, a single interface couples them all, lets each call the others' operations, and forces them to change together. Separate role interfaces implemented by the same class fix this cheaply.

**Q: Follow-up: you need to add a method to a widely used interface without breaking implementers. Is a `default` method the right tool?**
It is right when there is a sensible default that every implementer can honour, which is how the JDK added `Collection.stream()` and `Iterable.forEach()` in Java 8. It is wrong when the default would throw or do nothing, because that just hides a capability some implementers lack; then the method belongs in a new role interface.

**Q: How do you decide how to split a fat interface?**
List the clients and the methods each calls, then group methods that are always used together. Each group becomes a role interface. Keep groups that every client uses as a unit; split those that are used by disjoint clients.

## Practice

A vending machine is used by three actors: customers buy items, operators restock slots, and auditors read how much cash was collected. Today all three depend on one `VendingMachine` interface with `purchase`, `load` and `cashCollected`, so a customer-facing screen could call `load`. Keep a single `SnackMachine` class, but redesign the interfaces so each actor depends only on what it uses. Show a short run with a restock, a few purchases (including insufficient payment and sold out) and an audit.

**Hint:** One class can implement three role interfaces; inject each actor with the narrow type.

<details>
<summary>Show solution</summary>

`SnackMachine` implements `CustomerPanel`, `Restockable` and `CashReport`. `Customer`, `Operator` and `Auditor` each receive the machine typed as their own role, so the compiler stops a customer from restocking, and a change to the audit report cannot affect the purchase flow. This is ISP with a single implementer: the segregation protects the clients, not the class.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        SnackMachine machine = new SnackMachine();
        Operator operator = new Operator(machine);            // sees only Restockable
        Customer customer = new Customer(machine);            // sees only CustomerPanel
        Auditor auditor = new Auditor(machine);               // sees only CashReport

        operator.restock("A1", "Chips", 30, 2);
        System.out.println(customer.buy("A1", 50));
        System.out.println(customer.buy("A1", 20));
        System.out.println(customer.buy("A1", 30));
        System.out.println(customer.buy("A1", 30));
        System.out.println(auditor.report());
    }
}

interface CustomerPanel { String purchase(String slot, int paidCents); }
interface Restockable   { void load(String slot, String product, int priceCents, int qty); }
interface CashReport    { int cashCollectedCents(); }

class SnackMachine implements CustomerPanel, Restockable, CashReport {
    private static final class Slot {                 // immutable slot state
        private final String product; private final int price, qty;
        Slot(String product, int price, int qty) { this.product = product; this.price = price; this.qty = qty; }
        String product() { return product; }
        int price() { return price; }
        int qty() { return qty; }
    }
    private final Map<String, Slot> slots = new HashMap<>();
    private int cash;

    public void load(String slot, String product, int price, int qty) { slots.put(slot, new Slot(product, price, qty)); }

    public String purchase(String slot, int paid) {
        Slot s = slots.get(slot);
        if (s == null || s.qty() == 0) return "Sold out, refund " + paid;
        if (paid < s.price()) return "Insufficient, refund " + paid;
        slots.put(slot, new Slot(s.product(), s.price(), s.qty() - 1));
        cash += s.price();
        return "Dispensed " + s.product() + ", change " + (paid - s.price());
    }

    public int cashCollectedCents() { return cash; }
}

class Customer {
    private final CustomerPanel panel;
    Customer(CustomerPanel panel) { this.panel = panel; }
    String buy(String slot, int cents) { return "Customer: " + panel.purchase(slot, cents); }
}

class Operator {
    private final Restockable machine;
    Operator(Restockable machine) { this.machine = machine; }
    void restock(String slot, String product, int price, int qty) { machine.load(slot, product, price, qty); }
}

class Auditor {
    private final CashReport report;
    Auditor(CashReport report) { this.report = report; }
    String report() { return "Auditor: collected " + report.cashCollectedCents(); }
}
```

```output
Customer: Dispensed Chips, change 20
Customer: Insufficient, refund 20
Customer: Dispensed Chips, change 0
Customer: Sold out, refund 30
Auditor: collected 60
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Rule | Clients depend only on methods they use |
| Design from | The caller's needs, not the object's abilities |
| Two pains | Dishonest implementers and coupled clients |
| Smells | `null` returns, empty bodies, `UnsupportedOperationException`, huge mocks |
| Tools | Role interfaces, interface inheritance, intersection types |
| One implementer | Still split roles if different actors use different methods |
| JDK roles | `Runnable`, `Comparable`, `AutoCloseable`, `ByteChannel`, functional interfaces |
| Overdone | One interface per method with no client reason |

## Quiz

```quiz
[
  {"q": "An AudioCourse class must implement returnToShelf() and leaves it empty. What does this signal?", "options": ["The interface is too fat for some implementers", "The class needs more fields", "The method should be static", "Nothing, empty methods are good practice"], "answer": 0, "why": "Being forced to implement meaningless methods is the core symptom ISP targets."},
  {"q": "Which interface design best follows ISP for a download portal?", "options": ["LibraryItem with every operation", "IEBookService mirroring all EBook methods", "An abstract class with all methods throwing by default", "Downloadable with downloadLink() used as the portal's parameter type"], "answer": 3, "why": "The portal depends only on the single role it actually uses."},
  {"q": "A single SnackMachine class is used by customers, operators and auditors. What does ISP recommend?", "options": ["Nothing, ISP only applies with several implementers", "One role interface per actor, all implemented by SnackMachine", "Three separate machine classes", "Make all methods static"], "answer": 1, "why": "ISP protects clients from methods they do not use, even when one class implements every role."},
  {"q": "You add a default method to a fat interface that throws UnsupportedOperationException. What is the result?", "options": ["Implementers compile, but the interface still promises a capability some lack", "The interface now follows ISP", "Callers get a compile error when they use the method", "The JVM removes the method for classes that do not override it"], "answer": 0, "why": "Defaults that throw hide the pollution instead of removing it."},
  {"q": "Which JDK type combines two role interfaces through interface inheritance?", "options": ["java.lang.Runnable", "java.util.function.Supplier", "java.nio.channels.ByteChannel", "java.lang.Comparable"], "answer": 2, "why": "ByteChannel extends ReadableByteChannel and WritableByteChannel for clients that need both."}
]
```
