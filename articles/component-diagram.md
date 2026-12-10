---
title: Component Diagram
importance: Medium
minutes: 16
summary: How component diagrams show modules, provided and required interfaces, and dependencies, and how that maps to interfaces, wiring and modules in Java.
---

> **In one line:** A component diagram shows the major replaceable building blocks of a system, the interfaces each one provides and requires, and how they are wired together.

> **Analogy:** Think of a home theatre: the TV, the soundbar and the streaming stick each hide their electronics inside a case and expose standard sockets such as HDMI. You can replace the soundbar with any other HDMI soundbar without opening the TV. The analogy stretches in one place: physical sockets are fixed by industry standards, while in software you choose who owns each interface, and that choice decides which way the dependency points.

A food delivery app starts as one codebase. Six months later the team wants to swap the in-house wallet for a card payment provider and send WhatsApp messages instead of SMS, without touching order logic. Whether that swap takes an afternoon or a month depends on how the pieces are connected. A component diagram shows that at a glance: the Order component should require a "payment" interface and know nothing about who provides it. If an arrow goes straight from Order to a concrete wallet class, the diagram has already told you why the change will hurt.

## The idea

A **component** is a modular, replaceable part of a system that hides its internals behind interfaces. Depending on scale it can be a package, a Java module (JPMS, the Java Platform Module System added in Java 9), a JAR, a library or a deployable service. The diagram sits between a [class diagram](#class-diagram), which shows classes inside one component, and a deployment diagram, which shows servers, containers and networks.

| Element | Notation | Meaning |
|---|---|---|
| Component | Rectangle with the `<<component>>` stereotype or a small component icon | A replaceable unit with hidden internals |
| Provided interface | "Lollipop": a line ending in a circle | A service this component offers |
| Required interface | "Socket": a line ending in a half circle | A service this component needs from someone else |
| Assembly connector | Lollipop plugged into socket | One component's requirement satisfied by another's provision |
| Dependency | Dashed arrow | One component uses another, interface not shown |
| Port | Small square on the component edge | A named interaction point grouping interfaces |
| Delegation connector | Arrow from a port to an internal part | Which inner class actually serves the port |

### Provided versus required

This pair is the whole point of the diagram.

- **Provided**: "I offer `PaymentApi`." Anyone may call it.
- **Required**: "I need a `PaymentApi` from somebody." The component does not say who.

When every cross-component dependency goes through a required interface, components can be replaced, tested with fakes, and built by different teams. This is the [Dependency Inversion Principle](#dependency-inversion-principle-dip) applied at module level, and the wiring step is [dependency injection](#dependency-injection-di).

> **Key insight:** Who owns the interface decides the direction of the dependency. If `PaymentApi` lives in the Order component and the Payment component implements it, Payment depends on Order's contract and Order depends on nothing. If it lives in Payment, Order depends on Payment. Neither is wrong, but pick deliberately: the stable, high-level side should own the contract.

### Granularity: what counts as a component

Keep every box on a diagram at the same level. "Order", "Payment" and "Notification" belong together; "OrderService class", "Postgres" and "AWS region" do not. A good test: a component is something you could hand to another team, replace with a different implementation, or version separately. A single class rarely passes that test.

### Component, package, module, service

These overlap but are not the same. A **package** is a namespace and offers weak hiding (package-private). A **build module** (Maven or Gradle) controls what is on the compile classpath. (Java 9 and later also add **JPMS modules**, where only `exports`ed packages are visible; on Java 8 the build module is the strongest in-process boundary.) A **service** adds a network boundary and separate deployment. A component diagram can be drawn at any of these levels; it describes logical structure, and a microservice split is only one way to realise it.

### Cycles

If Order requires Payment and Payment requires Order, neither can be built, tested or replaced alone. Break a cycle by making one side publish an event or call a callback interface that the lower-level side defines. Cycle checks are one of the most practical uses of the diagram.

> **Interview tip:** Most LLD problems fit in one component, so do not draw this diagram by default. Draw three to five boxes when the interviewer asks "how would you split this into modules?" or "how do you integrate an external payment provider?"

## How it works in code

First, an Order component that reaches straight into the other components. It works, but look at what it knows.

```java
import java.util.*;

// ---- Payment component internals ----
class WalletPayments {
    final Map<String, Integer> balances = new HashMap<>();
    { balances.put("neha", 500); balances.put("arun", 100); }
}

// ---- Notification component internals ----
class SmsNotifier {
    void sms(String phone, String msg) { System.out.println("  SMS to " + phone + ": " + msg); }
}

// ---- Order component reaches straight into both ----
class OrderService {
    private final Map<String, Integer> menu = new HashMap<>();
    { menu.put("Biryani", 220); menu.put("Raita", 40); menu.put("Kebab", 180); }
    private final WalletPayments wallet = new WalletPayments();   // hard-wired implementation
    private final SmsNotifier sms = new SmsNotifier();            // hard-wired implementation
    private int nextId = 1;

    String placeOrder(String customer, List<String> dishes) {
        int total = dishes.stream().mapToInt(d -> menu.getOrDefault(d, 0)).sum();
        int balance = wallet.balances.getOrDefault(customer, 0);    // touches internal state
        if (balance < total) return customer + ": payment failed for " + total;
        wallet.balances.put(customer, balance - total);
        String id = "ORD-" + nextId++;
        sms.sms(customer, id + " confirmed, total " + total);
        return customer + ": " + id;
    }
}

public class Main {
    public static void main(String[] args) {
        OrderService orders = new OrderService();   // no way to pass a different payment or notifier
        System.out.println(orders.placeOrder("neha", Arrays.asList("Biryani", "Raita")));
        System.out.println(orders.placeOrder("arun", Arrays.asList("Kebab")));
    }
}
```

```output
  SMS to neha: ORD-1 confirmed, total 260
neha: ORD-1
arun: payment failed for 180
```

Drawn as a component diagram, Order has arrows into the *inside* of Payment and Notification. Switching to a card provider means rewriting `placeOrder`, the menu is not a component at all, and a unit test cannot run without a real wallet.

The fixed version gives each component a provided interface. `OrderService` requires three interfaces through its constructor, and a composition root (the single place where the app is wired, such as `main` or a small bootstrap class) plugs implementations in.

```java
import java.util.*;

// ---- provided interfaces: the only types that cross component boundaries ----
interface MenuApi { int priceOf(String dish); }
interface PaymentApi { boolean charge(String customer, int amount); }
interface Notifier { void send(String to, String msg); }
interface OrderApi { String placeOrder(String customer, List<String> dishes); }

// ---- Restaurant component ----
class RestaurantCatalog implements MenuApi {
    private final Map<String, Integer> menu = new HashMap<>();
    { menu.put("Biryani", 220); menu.put("Raita", 40); menu.put("Kebab", 180); }
    public int priceOf(String dish) { return menu.getOrDefault(dish, 0); }
}

// ---- Payment component ----
class WalletPayments implements PaymentApi {
    private final Map<String, Integer> balances = new HashMap<>();
    { balances.put("neha", 500); balances.put("arun", 100); }
    public boolean charge(String customer, int amount) {
        int balance = balances.getOrDefault(customer, 0);
        if (balance < amount) return false;
        balances.put(customer, balance - amount);
        return true;
    }
}

// ---- Notification component: two interchangeable providers ----
class SmsNotifier implements Notifier {
    public void send(String to, String msg) { System.out.println("  SMS to " + to + ": " + msg); }
}
class WhatsAppNotifier implements Notifier {
    public void send(String to, String msg) { System.out.println("  WhatsApp to " + to + ": " + msg); }
}

// ---- Order component: provides OrderApi, requires MenuApi, PaymentApi, Notifier ----
class OrderService implements OrderApi {
    private final MenuApi menu;
    private final PaymentApi payments;
    private final Notifier notifier;
    private int nextId = 1;
    OrderService(MenuApi menu, PaymentApi payments, Notifier notifier) {
        this.menu = menu; this.payments = payments; this.notifier = notifier;
    }
    public String placeOrder(String customer, List<String> dishes) {
        int total = dishes.stream().mapToInt(menu::priceOf).sum();
        if (!payments.charge(customer, total)) return customer + ": payment failed for " + total;
        String id = "ORD-" + nextId++;
        notifier.send(customer, id + " confirmed, total " + total);
        return customer + ": " + id;
    }
}

public class Main {
    public static void main(String[] args) {
        // composition root: the only place that names concrete classes
        OrderApi smsOrders = new OrderService(new RestaurantCatalog(), new WalletPayments(), new SmsNotifier());
        System.out.println(smsOrders.placeOrder("neha", Arrays.asList("Biryani", "Raita")));
        System.out.println(smsOrders.placeOrder("arun", Arrays.asList("Kebab")));

        // swapping a component is a one-line change here, OrderService untouched
        OrderApi waOrders = new OrderService(new RestaurantCatalog(), new WalletPayments(), new WhatsAppNotifier());
        System.out.println(waOrders.placeOrder("neha", Arrays.asList("Kebab")));
    }
}
```

```output
  SMS to neha: ORD-1 confirmed, total 260
neha: ORD-1
arun: payment failed for 180
  WhatsApp to neha: ORD-1 confirmed, total 180
neha: ORD-1
```

The second wiring is a separate application instance with fresh components, which is why its order ID starts at 1 again. `OrderService` never names `WalletPayments`, `SmsNotifier` or `WhatsAppNotifier`; the swap happened entirely in `main`.

> **Watch out:** In a single file everything is visible, so nothing stops a developer from importing `WalletPayments` directly next week. Real boundaries need enforcement: package-private implementation classes, separate build modules (Maven or Gradle) so the implementation JAR is not on the caller's compile classpath, a `module-info.java` that `exports` only the API package if you later move to Java 9 or newer, or an architecture test that fails the build on forbidden imports.

## Diagram

Mermaid has no component diagram type, so this uses a flowchart: each subgraph is a component, the round node is its provided interface, dotted lines join an interface to the class realising it, and solid arrows are required interfaces.

```mermaid
flowchart LR
    subgraph OrderC [Order component]
        OrderApi((OrderApi))
        OS[OrderService]
    end
    subgraph RestC [Restaurant component]
        MenuApi((MenuApi))
        RC[RestaurantCatalog]
    end
    subgraph PayC [Payment component]
        PaymentApi((PaymentApi))
        WP[WalletPayments]
    end
    subgraph NotifC [Notification component]
        NotifierI((Notifier))
        SN[SmsNotifier]
        WA[WhatsAppNotifier]
    end
    OrderApi -.- OS
    MenuApi -.- RC
    PaymentApi -.- WP
    NotifierI -.- SN
    NotifierI -.- WA
    OS --> MenuApi
    OS --> PaymentApi
    OS --> NotifierI
```

The Order component depends only on the three interfaces offered by the other components, never on their concrete classes, and the Notification component offers two interchangeable implementations behind one `Notifier` interface, exactly as in the code.

## When to use it and when not to

| Use a component diagram when | Skip it when |
|---|---|
| The interviewer asks how you would modularise the system | The whole design is ten classes in one package |
| Integrating with external systems such as a payment provider or SMS gateway | You need classes and fields; use a class diagram |
| Planning team ownership or a monolith-to-modules split | You need servers, containers and networks; that is a deployment diagram |
| Checking for cyclic dependencies between modules | Boundaries are obvious and time is short |

Trade-off: clear boundaries make replacement and testing cheap, but every boundary adds interfaces, wiring and some indirection. Draw boundaries where change is likely (payments, notifications, pricing rules, external vendors) and do not wrap every class in its own component.

## Real-world usage

- **`java.util.ServiceLoader`** (available since Java 6, so usable on Java 8) connects required and provided interfaces at run time: a provider JAR lists its implementation class in `META-INF/services/<interface name>`, and the consumer calls `ServiceLoader.load(PaymentApi.class)` without naming the implementation.
- **JPMS `module-info.java`** (Java 9 and later, mentioned here as background) expresses the diagram directly: `requires` names modules you depend on, `exports` publishes API packages, and `provides PaymentApi with WalletPayments` / `uses PaymentApi` declare provided and required services that `java.util.ServiceLoader` connects at run time.
- **JDBC** is a classic component boundary: application code requires `java.sql.Connection` and `java.sql.Driver`, and vendor driver JARs provide them, discovered through `ServiceLoader`.
- **SLF4J** splits a logging API (`slf4j-api`, with `org.slf4j.Logger`) from providers such as Logback; the application compiles against the API and the provider is chosen by what is on the classpath.
- **ArchUnit** lets a JUnit test assert rules such as "classes in `..order..` must not depend on classes in `..payment.internal..`", failing the build on violations.
- **The C4 model** uses "component" diagrams as its third zoom level, inside a container, which is how many teams document service internals today.

## In an LLD interview

- **Food delivery or e-commerce checkout:** `OrderService` requires `PaymentGateway`, `InventoryService` and `NotificationService` interfaces. The interviewer's "now add a second payment provider" is answered by pointing at the payment socket.
- **Notification service:** a `NotificationDispatcher` component requires a `Channel` interface provided by `EmailChannel`, `SmsChannel` and `PushChannel` components, which is how new channels are added without editing the dispatcher.
- **Logger or rate limiter as a library:** the problem itself is a component. You define its provided API (`Logger.log`, `RateLimiter.tryAcquire`) and its required interfaces, such as an `Appender` sink or a `Clock` you can fake in tests.

**What to say:** "I will split this into Order, Payment and Notification components. Order owns the `PaymentGateway` interface it needs, and Payment provides an implementation, so Order does not depend on any vendor. Everything is wired in one composition root, so adding a new provider means a new adapter and one wiring change. In the codebase I would enforce the boundary with package-private implementations or module exports."

**Red flags interviewers notice:**

- Order code calling a vendor SDK class directly.
- Two components that require each other, with no plan to break the cycle.
- Every class drawn as its own component, which shows no sense of boundaries.
- Answering "how would you modularise this?" with a list of microservices and no interfaces.

## Common mistakes

- **Components that are single classes.** A component hides a group of classes behind an interface; merge tiny ones.
- **Wiring to internals**, such as Order to `WalletPayments`. Connect to the provided interface instead.
- **Cycles** between components. Break them with events or a callback interface owned by the lower-level side.
- **Not deciding interface ownership.** Put the interface with the side that should stay stable, usually the consumer's policy, and be consistent.
- **Mixed granularity**, such as one box for a database, one for a class and one for a cloud region. Keep one level per diagram.
- **Equating components with microservices.** Components can live in one process; deployment is a separate decision.
- **No enforcement.** A diagram that the build does not check drifts within weeks; use module exports or architecture tests.

## Interview questions

**Q: What is the difference between a provided and a required interface?**
A provided interface is a service the component offers, drawn as a lollipop. A required interface is a service it needs from some other component, drawn as a socket. Wiring connects a required interface to a matching provided one, which in Java usually means passing an implementation into a constructor.

**Q: How is a component diagram different from a class diagram?**
A class diagram shows individual classes, their fields, methods and relationships. A component diagram works one level up, showing groups of classes as replaceable units and only the interfaces that cross their boundaries. Internals are deliberately hidden.

**Q: How is it different from a deployment diagram?**
A component diagram shows logical building blocks and their interfaces. A deployment diagram shows physical nodes such as servers, containers and devices, and which artifacts run on each. Several components can be deployed together in one process.

**Q: How would you enforce component boundaries in a Java codebase?**
On Java 8, use packages with package-private implementation classes (exposing only an interface and a public factory), or separate Maven or Gradle modules so internals are not on the caller's compile classpath. Architecture tests with ArchUnit can fail the build when one component reaches into another's internals. On Java 9 and later, JPMS modules that `exports` only API packages add compiler-enforced hiding.

**Q: How do you avoid circular dependencies between components?**
Make dependencies point one way, usually from high-level policy toward stable abstractions. When a lower component must notify a higher one, publish an event or call a callback interface defined by the lower component, instead of importing the higher one.

**Q: Where does an external payment provider appear on a component diagram?**
As an external component accessed through an interface you own, such as `PaymentApi`, implemented by an adapter component that talks to the vendor's SDK. This keeps vendor types out of the Order component and lets you switch providers, a standard use of the [Adapter](#adapter) pattern.

**Q: What is a port?**
A port is a named interaction point on a component's boundary that groups related provided and required interfaces, such as a `checkout` port. Delegation connectors then show which internal part handles requests arriving at the port. In interviews, plain lollipops and sockets are usually enough.

**Q: Follow-up: the Payment component must tell Order when a refund settles asynchronously. Does that create a cycle?**
It does if Payment calls `OrderService` directly. Instead, Payment publishes a `RefundSettled` event or calls a `PaymentListener` interface that Payment itself defines, and Order implements it. The compile-time dependency still points from Order to Payment's contracts only.

**Q: Follow-up: why not just make every component a microservice so boundaries are enforced by the network?**
A network boundary does enforce separation, but it adds latency, partial failures, retries, distributed transactions and operational cost. Most of the replaceability benefit comes from interfaces and module rules inside one process. Split into services only when independent deployment or scaling is actually needed.

## Practice

Your food delivery app must start taking card payments through a third-party gateway called PayFast (fictional). Its SDK class `PayFastClient` has `createCharge(cardToken, amountPaise)` returning `"SUCCEEDED"` or `"DECLINED"`, while your Order component expects `PaymentApi.charge(customer, amountRupees)` returning a boolean. Draw a component diagram that keeps PayFast types out of the Order component, then implement it. Show that Order can also be tested with a fake payment component.

**Hint:** add an adapter component that provides `PaymentApi` and requires the vendor SDK, converting rupees to paise and status strings to booleans.

<details>
<summary>Show solution</summary>

The Order component owns and requires `PaymentApi`. A new `PayFastPaymentAdapter` component provides it and is the only code that knows about `PayFastClient`, converting units and results. Because Order only sees the interface, a lambda works as a test double.

```mermaid
flowchart LR
    subgraph OrderC [Order component]
        OS[OrderService]
        PaymentApi((PaymentApi))
    end
    subgraph AdapterC [PayFast adapter component]
        AD[PayFastPaymentAdapter]
    end
    subgraph Vendor [PayFast SDK - external]
        PC[PayFastClient]
    end
    OS --> PaymentApi
    PaymentApi -.- AD
    AD --> PC
```

```java
import java.util.*;

// ---- interface owned by our Order side ----
interface PaymentApi { boolean charge(String customer, int amountRupees); }

// ---- vendor SDK (third-party code we cannot change); amounts in paise ----
class PayFastClient {
    private final Set<String> blockedCards = Collections.singleton("card-arun");
    String createCharge(String cardToken, long amountPaise) {
        if (blockedCards.contains(cardToken)) return "DECLINED";
        System.out.println("  PayFast charged " + amountPaise + " paise on " + cardToken);
        return "SUCCEEDED";
    }
}

// ---- Payment adapter component: provides PaymentApi, requires the vendor SDK ----
class PayFastPaymentAdapter implements PaymentApi {
    private final PayFastClient client;
    private final Map<String, String> cardOf;
    PayFastPaymentAdapter(PayFastClient client, Map<String, String> cardOf) {
        this.client = client; this.cardOf = cardOf;
    }
    public boolean charge(String customer, int amountRupees) {
        String status = client.createCharge(cardOf.get(customer), amountRupees * 100L);
        return status.equals("SUCCEEDED");
    }
}

// ---- Order component: unchanged, depends only on PaymentApi ----
class OrderService {
    private final PaymentApi payments;
    private int nextId = 1;
    OrderService(PaymentApi payments) { this.payments = payments; }
    String placeOrder(String customer, int total) {
        if (!payments.charge(customer, total)) return customer + ": payment failed for " + total;
        return customer + ": ORD-" + nextId++ + " paid " + total;
    }
}

public class Main {
    public static void main(String[] args) {
        Map<String, String> cards = new HashMap<>();
        cards.put("neha", "card-neha");
        cards.put("arun", "card-arun");
        PaymentApi gateway = new PayFastPaymentAdapter(new PayFastClient(), cards);
        OrderService orders = new OrderService(gateway);
        System.out.println(orders.placeOrder("neha", 260));
        System.out.println(orders.placeOrder("arun", 180));

        PaymentApi fake = (customer, amount) -> true;    // test double, no vendor needed
        System.out.println(new OrderService(fake).placeOrder("test-user", 99));
    }
}
```

```output
  PayFast charged 26000 paise on card-neha
neha: ORD-1 paid 260
arun: payment failed for 180
test-user: ORD-1 paid 99
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Component | Replaceable unit hiding internals behind interfaces |
| Lollipop | Provided interface |
| Socket | Required interface |
| Ownership | The side that owns the interface is the one others depend on |
| Wiring | Constructor injection in one composition root |
| Rule | Depend on interfaces, never on another component's internals |
| Cycles | Break with events or callback interfaces |
| Enforcement | Package-private classes, build modules, `ServiceLoader`, ArchUnit |

## Quiz

```quiz
[
  {"q": "In UML component notation, what does a lollipop (line ending in a circle) represent?", "options": ["A required interface", "A provided interface", "A port", "A dependency"], "answer": 1, "why": "The lollipop is an interface the component offers; the socket is one it needs."},
  {"q": "The Order component calls WalletPayments directly. What is the main problem?", "options": ["It cannot compile", "Wallet payments are slow", "Components may never call each other", "Order is coupled to an implementation, so payments cannot be swapped easily"], "answer": 3, "why": "Depending on internals instead of a provided interface removes replaceability."},
  {"q": "Where are components usually wired together in a well-structured Java app?", "options": ["In a composition root such as main or a DI configuration", "Inside each component's constructor using new", "In static initialisers of interfaces", "In the database"], "answer": 0, "why": "A single composition root connects required interfaces to implementations."},
  {"q": "On Java 8, how does java.util.ServiceLoader find implementations of a service interface such as PaymentApi?", "options": ["It scans every class for an annotation", "It reads META-INF/services files named after the interface, which list implementation classes", "It reads module-info.java", "It asks the compiler for all subclasses"], "answer": 1, "why": "A provider JAR ships META-INF/services/<fully qualified interface name> listing implementation class names; ServiceLoader instantiates them with their no-arg constructors."},
  {"q": "Payment needs to notify Order when a refund settles, and Order already depends on Payment. What avoids a cycle?", "options": ["Payment imports OrderService and calls it", "Payment defines a listener interface or publishes an event that Order handles", "Merge Order and Payment into one class", "Make both components microservices"], "answer": 1, "why": "A callback contract owned by Payment keeps every compile-time dependency pointing from Order to Payment."}
]
```
