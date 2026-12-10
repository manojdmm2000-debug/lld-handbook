---
title: Realization
importance: Medium
minutes: 15
summary: What realization means in class design, how interfaces and their implementations form it in Java, and why coding to the contract keeps designs open.
---

> **In one line:** Realization is the relationship between a contract (an interface) and a class that fulfils it by implementing every promised operation.

> **Analogy:** A wall socket is a contract: two or three pins, a voltage, a frequency. A kettle, a laptop charger and a lamp all realize it, and the socket never needs to know which one is plugged in. Where the analogy breaks: a socket's contract is enforced by physics, while a Java interface only enforces method signatures; the meaning behind them (what `charge()` must guarantee) still has to be documented and tested.

Think about a payments checkout. On day one it supports cards and UPI, each with its own class and its own method name: `chargeCard`, `collect`. The checkout branches on the concrete type to decide what to call. Then the business adds wallets, and the checkout throws "unknown method" until someone edits it, retests it and redeploys. If every payment option instead promised the same operation, `charge(order, amount)`, the checkout could call that promise and never care which option it holds. A class that keeps such a promise is said to realize it.

## The idea

### Contract and implementation

Realization connects a **specification** to an **implementation**. The specification says what operations exist and what they mean; the implementing class says how. In Java, the specification is almost always an `interface`, and realization is the `implements` keyword.

| Term | Meaning | Java |
|---|---|---|
| Contract / specification | The set of operations promised | `interface PaymentGateway` |
| Realizing class | A class that provides all promised operations | `class UpiGateway implements PaymentGateway` |
| Client | Code that uses the contract only | `Checkout` holding `PaymentGateway` |
| UML symbol | Dashed line with a hollow triangle pointing at the interface | `..|>` in Mermaid |

### Realization versus generalization

How realization differs from [Inheritance](#inheritance) (generalization):

| | Realization | Generalization (inheritance) |
|---|---|---|
| What is shared | A contract (method signatures) | State and implementation |
| Java keyword | `implements` | `extends` |
| How many | A class can implement many interfaces | One superclass only |
| UML line | Dashed, hollow triangle | Solid, hollow triangle |
| Coupling | Low: only the contract | Higher: subclass sees parent internals |

One subtlety: an interface that extends another interface (`interface SortedMap<K,V> extends Map<K,V>`) is generalization between two contracts, not realization. Realization is always "a concrete or abstract class fulfils an interface".

### Default methods do not change the picture

Java 8 added default methods (and static methods) to interfaces, so an interface can now carry some behaviour (later versions also allow private interface methods). Realization is still the right word for `implements`, because the interface remains a contract with no instance fields, and a class can realize many of them. Defaults are best used for convenience methods built on the abstract ones, such as `Comparator.reversed()`.

> **Key insight:** An interface is a promise about behaviour, not only a list of signatures. "`charge` never charges the same order twice" or "`compareTo` is consistent with `equals`" are part of the contract even though the compiler cannot check them. A class that compiles but breaks the promise does not truly realize the interface; that is exactly what the Liskov Substitution Principle warns about.

### Why patterns and principles rest on it

Realization is the backbone of most design patterns. [Strategy](#strategy), Observer, Command and Adapter all start with "define an interface, then have several classes realize it". It is also what makes the [Dependency Inversion Principle (DIP)](#dependency-inversion-principle-dip) possible: high-level code depends on the interface, low-level classes realize it, and the dependency arrow points at the stable contract.

> **Interview tip:** When you introduce an interface in an LLD round, justify it with a concrete variation: "Card, UPI and wallet already exist, and the business mentioned gift cards, so `PaymentGateway` is an interface." An interface with a reason reads as design; an interface without one reads as habit.

### One class, many roles

Because a class may realize several interfaces, each interface can describe one role: `String` is `Comparable<String>`, `CharSequence` and `Serializable`. Clients then depend only on the role they need. A sorting routine needs `Comparable`, not everything `String` can do. Keeping roles small is the point of the [Interface Segregation Principle (ISP)](#interface-segregation-principle-isp).

## How it works in code

### Before: unrelated classes and type checks

```java
// Before: checkout knows every concrete payment class and branches on type.
class CardPayment {
    String chargeCard(String order, int paise) { return "CARD ok " + order + " " + paise; }
}

class UpiPayment {
    String collect(String order, int paise) { return "UPI ok " + order + " " + paise; }
}

class Checkout {
    String pay(Object method, String order, int paise) {
        if (method instanceof CardPayment) return ((CardPayment) method).chargeCard(order, paise);
        if (method instanceof UpiPayment) return ((UpiPayment) method).collect(order, paise);
        throw new IllegalArgumentException("Unknown method: " + method.getClass().getSimpleName());
    }
}

class WalletPayment {
    String debit(String order, int paise) { return "WALLET ok " + order + " " + paise; }
}

public class Main {
    public static void main(String[] args) {
        Checkout checkout = new Checkout();
        System.out.println(checkout.pay(new CardPayment(), "A1", 49900));
        System.out.println(checkout.pay(new UpiPayment(), "A2", 1500));
        try {
            System.out.println(checkout.pay(new WalletPayment(), "A3", 999));
        } catch (IllegalArgumentException e) {
            System.out.println("Failed: " + e.getMessage());
        }
    }
}
```

```output
CARD ok A1 49900
UPI ok A2 1500
Failed: Unknown method: WalletPayment
```

The three payment classes do the same kind of job but share no contract. `Checkout` has to know each one, takes an `Object`, and needs editing for every new option.

### After: one contract, many realizations

```java
import java.util.*;

// The contract. No state, no implementation: just what every gateway promises.
interface PaymentGateway {
    String name();
    PaymentResult charge(String orderId, long amountPaise);
}

final class PaymentResult {               // immutable result value
    private final boolean ok;
    private final String reference;
    PaymentResult(boolean ok, String reference) { this.ok = ok; this.reference = reference; }
    boolean ok() { return ok; }
    String reference() { return reference; }
}

// Realization: each class implements (realizes) the contract.
class CardGateway implements PaymentGateway {
    public String name() { return "CARD"; }
    public PaymentResult charge(String orderId, long amountPaise) {
        return new PaymentResult(true, "CRD-" + orderId);
    }
}

class UpiGateway implements PaymentGateway {
    public String name() { return "UPI"; }
    public PaymentResult charge(String orderId, long amountPaise) {
        boolean ok = amountPaise <= 10_000_000; // per-transaction cap
        return new PaymentResult(ok, ok ? "UPI-" + orderId : "LIMIT");
    }
}

class WalletGateway implements PaymentGateway {
    private long balance;
    WalletGateway(long balance) { this.balance = balance; }
    public String name() { return "WALLET"; }
    public PaymentResult charge(String orderId, long amountPaise) {
        if (amountPaise > balance) return new PaymentResult(false, "INSUFFICIENT");
        balance -= amountPaise;
        return new PaymentResult(true, "WAL-" + orderId);
    }
}

// Checkout depends only on the interface. New gateways need no change here.
class Checkout {
    private final Map<String, PaymentGateway> gateways = new LinkedHashMap<>();
    Checkout(List<PaymentGateway> list) { list.forEach(g -> gateways.put(g.name(), g)); }

    String pay(String method, String orderId, long amountPaise) {
        PaymentResult r = gateways.get(method).charge(orderId, amountPaise);
        return method + " " + orderId + " -> " + (r.ok() ? "paid " : "failed ") + r.reference();
    }
}

public class Main {
    public static void main(String[] args) {
        Checkout checkout = new Checkout(Arrays.asList(
            new CardGateway(), new UpiGateway(), new WalletGateway(2_000)));
        System.out.println(checkout.pay("CARD", "A1", 49_900));
        System.out.println(checkout.pay("UPI", "A2", 1_500));
        System.out.println(checkout.pay("WALLET", "A3", 999));
        System.out.println(checkout.pay("WALLET", "A4", 5_000));
    }
}
```

```output
CARD A1 -> paid CRD-A1
UPI A2 -> paid UPI-A2
WALLET A3 -> paid WAL-A3
WALLET A4 -> failed INSUFFICIENT
```

What changed:

- `PaymentGateway` is the contract. It names the operations and the result type; it holds no state.
- `CardGateway`, `UpiGateway` and `WalletGateway` each realize it with their own rules (UPI cap, wallet balance).
- `Checkout` depends only on `PaymentGateway`. Adding a new gateway means writing one new class and registering it; `Checkout` does not change. That is the [Open/Closed Principle (OCP)](#open-closed-principle-ocp) in action.
- `WalletGateway` keeps its own state (balance). Realization does not restrict how a class is built inside, only what it promises outside.

> **Watch out:** `gateways.get(method)` returns `null` for an unknown method name, so `pay("CASH", ...)` would throw a `NullPointerException`. A production `Checkout` should reject unknown methods explicitly, for example with `Optional.ofNullable(...).orElseThrow(...)` and a clear message.

## Diagram

```mermaid
classDiagram
    class PaymentGateway {
        <<interface>>
        +name() String
        +charge(orderId, amountPaise) PaymentResult
    }
    class PaymentResult {
        -ok boolean
        -reference String
        +ok() boolean
        +reference() String
    }
    class CardGateway
    class UpiGateway
    class WalletGateway {
        -balance long
    }
    class Checkout {
        -gateways Map
        +pay(method, orderId, amountPaise) String
    }
    CardGateway ..|> PaymentGateway
    UpiGateway ..|> PaymentGateway
    WalletGateway ..|> PaymentGateway
    PaymentGateway ..> PaymentResult : returns
    Checkout --> PaymentGateway : uses
```

Three gateways realize the `PaymentGateway` interface (dashed lines with hollow triangles), and `Checkout` is associated only with the interface, never with a concrete gateway.

## When to use it and when not to

| Use realization when | Skip the interface when |
|---|---|
| There are, or soon will be, several interchangeable implementations | There is exactly one implementation and no realistic second one |
| You need to swap implementations in tests (fake gateway, fake clock) | The type is a simple value or data holder, like a small immutable value class |
| A class must play several roles (`Comparable` and `Serializable`) | The "interface" would just mirror every public method of one class |
| Module boundaries: one team defines the contract, others implement it | You are adding it only because "every class should have an interface" |

Trade-offs:

- An extra type for each contract adds indirection; navigating code takes one more hop from the call site to the real logic.
- Contracts are hard to change once many classes realize them. Adding an abstract method breaks every implementer unless you supply a default.
- Interfaces describe signatures, not behaviour. The meaning (for example "charge is idempotent per order") must be documented and tested, or implementations will drift.

## Real-world usage

- **JDBC:** vendors ship classes that realize `java.sql.Driver` and `java.sql.Connection`; since JDBC 4.0, drivers are discovered through `ServiceLoader` from a `META-INF/services/java.sql.Driver` entry.
- **`java.util.ServiceLoader`:** the general JDK mechanism for finding realizations of an interface at runtime, used for plug-in style extension.
- **`AutoCloseable`:** any class that realizes it can be used in try-with-resources, which is why streams, connections and your own resources all close the same way.
- **Collections:** `ArrayList` and `LinkedList` realize `List`; `HashMap` and `TreeMap` realize `Map`, so client code written against the interface can switch implementations.
- **SLF4J:** application code calls the `org.slf4j.Logger` interface, and a backend such as Logback provides the realizing class.

## In an LLD interview

- **Vending machine or ATM:** payment acceptors (`CoinAcceptor`, `CardReader`) realize one `PaymentAcceptor` interface so the machine's flow does not branch on payment type.
- **Notification service:** `EmailSender`, `SmsSender` and `PushSender` realize a `NotificationSender` interface; adding WhatsApp is one new class.
- **Parking lot:** `HourlyPricing` and `FlatPricing` realize `PricingStrategy`, and the exit gate depends only on the interface.

**What to say:** "All payment options do the same job, so I will define a `PaymentGateway` interface with `charge(orderId, amount)` and have card, UPI and wallet realize it. `Checkout` depends only on the interface, so a new gateway is one class and a registration, with no edits to checkout. The interface also documents the behavioural contract, for example that `charge` must be idempotent for the same order."

**Red flags interviewers notice:**

- `instanceof` chains over concrete classes in a client that should depend on an interface.
- `FooService` plus `FooServiceImpl` for every class with no second implementation or test need.
- Fat interfaces whose implementers throw `UnsupportedOperationException`.
- Drawing realization with a solid line, which means inheritance.

## Common mistakes

- **Interface per class by reflex.** `FooService` plus `FooServiceImpl` with no second implementation adds noise. Fix: add the interface when a second implementation or a test seam appears.
- **Bloated interfaces.** Implementers stub methods they cannot support. Fix: split into role interfaces (ISP).
- **Clients that `instanceof`-check the concrete class.** This undoes the point. Fix: move the varying behaviour into the interface.
- **Wrong notation.** A solid line with a hollow triangle is inheritance, a dashed line with an open arrowhead is dependency. Fix: dashed line with a hollow triangle at the interface.
- **State-dependent logic in default methods.** The interface becomes a disguised abstract class. Fix: keep defaults as thin conveniences.
- **Ignoring the behavioural contract.** Fix: document invariants in the interface and run the same contract tests against every implementation.

## Interview questions

**Q: What is realization in UML?**
It is the relationship between a specification, usually an interface, and a class that implements it. It is drawn as a dashed line with a hollow triangle pointing at the interface. In Java it corresponds to `implements`.

**Q: How is realization different from inheritance?**
Inheritance (generalization) passes state and implementation from parent to child through `extends`, and Java allows only one parent class. Realization passes only a contract through `implements`, and a class can realize many interfaces. Realization therefore couples classes far less.

**Q: Why do design patterns rely so heavily on realization?**
Most patterns need a family of interchangeable objects behind one type: strategies, observers, commands, states. An interface gives that common type without tying the implementations to a shared base class. Clients can then be written once against the interface.

**Q: Should every class have an interface?**
No. Introduce an interface when there are multiple implementations, a real need to substitute in tests, or a boundary between modules. A single-implementation interface that mirrors one class doubles the code with no benefit, and modern mocking tools can mock classes directly.

**Q: With default methods, is an interface still a pure contract?**
Mostly. Default methods let you add behaviour built on top of the abstract methods, and they help evolve an interface without breaking implementers. But interfaces still cannot hold instance fields, so the class remains responsible for its data. Use defaults for convenience methods, not core logic.

**Q: Can you give JDK examples of realization?**
`ArrayList` and `LinkedList` realize `List`, `HashMap` and `TreeMap` realize `Map`, and `String` realizes `Comparable` and `CharSequence`. JDBC drivers realize interfaces such as `java.sql.Connection` and `java.sql.Driver`, letting one application work with many databases.

**Q: Does an abstract class that implements an interface count as realization?**
Yes. The abstract class realizes the interface, possibly partially, and its concrete subclasses complete it. A common JDK shape is `List` realized by `AbstractList`, which `ArrayList` extends, giving both a contract and shared code.

**Q: Follow-up: you must add `refund()` to `PaymentGateway`, but twenty gateways already exist. How do you avoid breaking them?**
Add it as a default method that throws or returns "unsupported", then implement it gateway by gateway; or better, put refunds in a separate `Refundable` interface that only capable gateways realize. The second option avoids forcing a promise on gateways that cannot keep it.

**Q: Follow-up: two gateways compile against the interface but one charges twice on retry. Does it still realize the contract?**
Syntactically yes, semantically no. If the contract says `charge` is idempotent per order, the duplicate-charging class violates it and breaks substitutability. The fix is a shared contract test suite that every implementation must pass, plus an idempotency key inside the gateway.

## Practice

An e-commerce checkout sells physical books, digital gift cards and shipped electronics. Some items must be shipped (they have a weight), some are taxable (they have a tax rate), and a gift card is taxable but not shipped. Design small role interfaces that items realize, and a checkout that computes shipping only for shippable items and tax only for taxable ones, without any `instanceof` checks on concrete item classes. Print a per-item breakdown and the grand total.

**Hint:** Use two interfaces, `Shippable` and `Taxable`, plus a base `Item` interface for name and price; let each class realize only the roles it supports, and have the checkout record each item's roles (one map per role) when the item is added.

<details>
<summary>Show solution</summary>

Each class realizes only the contracts it can honour, so no class has to fake a weight or a tax rate. The checkout is written once against the role interfaces. To keep it free of type checks, items are registered with the roles they play, which an LLD interviewer will recognise as interface segregation in practice.

```java
import java.util.*;

interface Item { String name(); int price(); }
interface Shippable { int weightGrams(); }
interface Taxable { int taxPercent(); }

final class Book implements Item, Shippable, Taxable {
    private final String name; private final int price, weightGrams;
    Book(String name, int price, int weightGrams) { this.name = name; this.price = price; this.weightGrams = weightGrams; }
    public String name() { return name; }
    public int price() { return price; }
    public int weightGrams() { return weightGrams; }
    public int taxPercent() { return 5; }
}
final class GiftCard implements Item, Taxable {
    private final String name; private final int price;
    GiftCard(String name, int price) { this.name = name; this.price = price; }
    public String name() { return name; }
    public int price() { return price; }
    public int taxPercent() { return 18; }
}
final class Headphones implements Item, Shippable, Taxable {
    private final String name; private final int price, weightGrams;
    Headphones(String name, int price, int weightGrams) { this.name = name; this.price = price; this.weightGrams = weightGrams; }
    public String name() { return name; }
    public int price() { return price; }
    public int weightGrams() { return weightGrams; }
    public int taxPercent() { return 18; }
}

class Checkout {
    private static final int PER_100G = 10;
    private final List<Item> items = new ArrayList<>();
    private final Map<Item, Shippable> shipping = new HashMap<>();
    private final Map<Item, Taxable> tax = new HashMap<>();

    <T extends Item & Shippable & Taxable> void addShippedTaxable(T item) {
        items.add(item); shipping.put(item, item); tax.put(item, item);
    }
    <T extends Item & Taxable> void addDigitalTaxable(T item) {
        items.add(item); tax.put(item, item);
    }

    int printBill() {
        int grand = 0;
        for (Item i : items) {
            int ship = shipping.containsKey(i) ? (shipping.get(i).weightGrams() + 99) / 100 * PER_100G : 0;
            int taxAmt = tax.containsKey(i) ? i.price() * tax.get(i).taxPercent() / 100 : 0;
            int line = i.price() + ship + taxAmt;
            System.out.printf("%-12s price %5d  ship %3d  tax %4d  = %5d%n", i.name(), i.price(), ship, taxAmt, line);
            grand += line;
        }
        System.out.println("Grand total: " + grand);
        return grand;
    }
}

public class Main {
    public static void main(String[] args) {
        Checkout checkout = new Checkout();
        checkout.addShippedTaxable(new Book("LLD Book", 600, 450));
        checkout.addDigitalTaxable(new GiftCard("Gift Card", 1000));
        checkout.addShippedTaxable(new Headphones("Headphones", 2500, 250));
        checkout.printBill();
    }
}
```

```output
LLD Book     price   600  ship  50  tax   30  =   680
Gift Card    price  1000  ship   0  tax  180  =  1180
Headphones   price  2500  ship  30  tax  450  =  2980
Grand total: 4840
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Meaning | A class fulfils a contract |
| Java | `implements` an interface |
| UML | Dashed line, hollow triangle at the interface |
| vs Inheritance | Shares contract only, many allowed |
| Behavioural contract | Semantics count, not just signatures |
| Benefit | Clients depend on the contract; implementations swap freely |
| Roles | Small interfaces; a class realizes only what it can honour |
| Caution | No interface for single, stable implementations |

## Quiz

```quiz
[
  {"q": "Which Java keyword expresses realization?", "options": ["extends", "implements", "instanceof", "super"], "answer": 1, "why": "A class realizes an interface by implementing it."},
  {"q": "Which UML notation shows realization?", "options": ["Solid line with a hollow triangle", "Solid line with a filled diamond", "Dashed line with a hollow triangle", "Dashed line with an open arrowhead"], "answer": 2, "why": "Realization is a dashed line ending in a hollow triangle pointing at the interface."},
  {"q": "Checkout depends on PaymentGateway, and a new GiftCardGateway is added. What must change in Checkout?", "options": ["Nothing, it already works with any realization", "A new if-branch for GiftCardGateway", "Checkout must extend GiftCardGateway", "PaymentGateway must become an abstract class"], "answer": 0, "why": "Code written against the interface works with any class that realizes it."},
  {"q": "interface SortedMap extends Map. Which relationship is this between the two interfaces?", "options": ["Realization", "Composition", "Dependency", "Generalization"], "answer": 3, "why": "One contract extending another is generalization; realization is a class fulfilling an interface."},
  {"q": "A gateway compiles against PaymentGateway but charges twice on retry, while the contract promises idempotency. What is the best description?", "options": ["It realizes the interface correctly because it compiles", "It violates the behavioural contract and breaks substitutability", "It is an example of aggregation", "It is fine because interfaces only define signatures"], "answer": 1, "why": "Realization means honouring the contract's meaning, not just matching method signatures."}
]
```
