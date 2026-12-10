---
title: Factory Method
importance: High
minutes: 16
summary: How Factory Method lets a class run a fixed workflow while subclasses decide which concrete object to create, and how it differs from a simple factory.
---

> **In one line:** Factory Method defines an overridable method for creating an object, so a base class can run a workflow on that object while subclasses decide its concrete type.

> **Analogy:** A franchise restaurant hands every branch the same operations manual: take the order, cook, plate, serve, bill. The manual has one blank line, "main dish supplier", that each branch fills in locally, so the Mumbai branch and the Berlin branch run identical service with different ingredients. The analogy stretches a little: in code the branch is a subclass, so you choose the supplier by choosing which branch to open, not by changing a setting later.

A food delivery app started with bike riders. Then it added cars for large catering orders and drones for short hops in one suburb. The dispatch code now has a `switch` on a mode string that builds a courier, plus range rules for drones, plus a default branch that throws. Every new courier type means editing that method and the three other places that have a similar `switch`. The workflow around the courier (validate, create, compute ETA, format a message) never changes; only "which courier" does. Factory Method isolates exactly that one varying decision.

## The idea

The pattern has a **creator** class that contains real logic and, somewhere in that logic, needs a new object. Instead of calling `new ConcreteThing()`, it calls its own method, say `createCourier()`. Subclasses override that method to return the concrete type they want. The creator only talks to the **product** through an interface.

Think of it as [Template Method](#template-method) applied to object creation: the base class owns the steps, and one step is "make the thing".

### The problem shape that signals it

- A class has a stable algorithm that needs to create a collaborator, but the concrete collaborator varies.
- You see `switch`/`if` chains on a type code that pick a class to instantiate, often duplicated in several methods.
- A framework wants users to plug in their own object type without editing framework code.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Product | Interface for the created objects | `Courier` |
| Concrete product | A real implementation | `BikeCourier`, `DroneCourier` |
| Creator | Declares the factory method, uses its result | `DeliveryService` |
| Concrete creator | Overrides the factory method | `BikeDeliveryService`, `DroneDeliveryService` |

### Three things all called "factory"

People mix these up constantly, and interviewers like to check.

| Name | What it is | Example |
|---|---|---|
| Static factory method | A static method that returns an instance, instead of a public constructor. Not a GoF pattern. | `Collections.singletonList(x)`, `Integer.valueOf(int)`, `Optional.of(x)` |
| Simple factory | One class with a method that switches on a parameter and returns the right subtype | `CourierFactory.create("bike")` |
| Factory Method (GoF) | An overridable creation method in a class hierarchy; subclasses choose the product | `Collection.iterator()` |

The simple factory centralises the `switch`, which is often enough. Factory Method removes the `switch` entirely by moving the decision into subclass types. For families of related products created together, see [Abstract Factory](#abstract-factory).

> **Interview tip:** If the interviewer says "use a factory", ask yourself (or them) whether one `switch` in one place is enough. Saying "a simple factory is fine here; I'd move to Factory Method if the workflow around the object needs to vary by type too" shows you choose patterns by need, not by name.

### Variants

- **Abstract factory method.** The creator declares `createCourier()` abstract, so every concrete creator must decide. Use it when there is no sensible default.
- **Default factory method.** The creator returns a reasonable product and subclasses override only when they differ. Common in frameworks that want zero-configuration behaviour.
- **Parameterised factory method.** `createCourier(OrderSize size)`: one creator can produce several products, and subclasses can override the mapping for some parameters.
- **Function-based (composition) form.** The creator receives a `Supplier<Courier>` or a factory interface such as `ThreadFactory` in its constructor. Same intent, no subclass per product, and the choice can change at runtime.

### Factory Method vs its neighbours

| Pattern | Who decides the concrete type | How many products | Key difference |
|---|---|---|---|
| Factory Method | A subclass, by overriding one method | One | Creation is a step inside a larger workflow |
| [Abstract Factory](#abstract-factory) | A factory object passed in | A matching family | Often *implemented* with several factory methods |
| [Template Method](#template-method) | A subclass | Not about creation | Factory Method is Template Method where the varying step is "create" |
| [Builder](#builder) | The client, step by step | One complex object | About assembling many parts, not choosing a subtype |
| [Strategy](#strategy) | The client injects it | One behaviour | The injected `Supplier` form is really a Strategy for creation |

> **Key insight:** The point is not hiding `new`. The point is that the creator *uses* the product in a fixed workflow and stays ignorant of its concrete class. If the creator does nothing with the product except return it, you probably want a simple or static factory instead.

## How it works in code

### Before: dispatch knows every courier

```java
// Before: the order flow knows every courier type and how to build it.
class BikeCourier {
    String deliver(String order, int km) { return "Bike rider takes " + order + " (" + (10 + km * 3) + " min)"; }
}

class CarCourier {
    String deliver(String order, int km) { return "Car driver takes " + order + " (" + (15 + km * 2) + " min)"; }
}

class DroneCourier {
    String deliver(String order, int km) { return "Drone flies " + order + " (" + (5 + km) + " min)"; }
}

class DeliveryService {
    String dispatch(String mode, String order, int km) {
        // Every new courier type means editing this method (and every other
        // method that has a similar switch).
        switch (mode) {
            case "bike":  return new BikeCourier().deliver(order, km);
            case "car":   return new CarCourier().deliver(order, km);
            case "drone":
                if (km > 5) throw new IllegalArgumentException("drone range exceeded");
                return new DroneCourier().deliver(order, km);
            default: throw new IllegalArgumentException("unknown mode " + mode);
        }
    }
}

public class Main {
    public static void main(String[] args) {
        DeliveryService service = new DeliveryService();
        System.out.println(service.dispatch("bike", "Order#11", 4));
        System.out.println(service.dispatch("drone", "Order#12", 3));
        try {
            service.dispatch("scooter", "Order#13", 2);
        } catch (IllegalArgumentException e) {
            System.out.println("Failed: " + e.getMessage());
        }
    }
}
```

```output
Bike rider takes Order#11 (22 min)
Drone flies Order#12 (8 min)
Failed: unknown mode scooter
```

The dispatch method mixes three concerns: picking a class, applying type-specific rules (drone range), and the delivery workflow. Adding a scooter means opening this method again, which breaks the [Open/Closed Principle (OCP)](#open-closed-principle-ocp).

### After: subclasses decide which courier

```java
import java.util.Arrays;
import java.util.List;

// Product
interface Courier {
    int minutesFor(int km);
    String name();
}

// Concrete products
class BikeCourier implements Courier {
    public int minutesFor(int km) { return 10 + km * 3; }
    public String name() { return "Bike rider"; }
}

class DroneCourier implements Courier {
    public int minutesFor(int km) { return 5 + km; }
    public String name() { return "Drone"; }
}

// Creator: owns the delivery workflow, defers ONE decision to subclasses.
abstract class DeliveryService {
    protected abstract Courier createCourier();       // the factory method

    public final String dispatch(String order, int km) {
        validate(km);
        Courier courier = createCourier();
        return courier.name() + " takes " + order + " (" + courier.minutesFor(km) + " min)";
    }

    protected void validate(int km) {
        if (km <= 0) throw new IllegalArgumentException("distance must be positive");
    }
}

// Concrete creators
class BikeDeliveryService extends DeliveryService {
    protected Courier createCourier() { return new BikeCourier(); }
}

class DroneDeliveryService extends DeliveryService {
    protected Courier createCourier() { return new DroneCourier(); }

    @Override protected void validate(int km) {
        super.validate(km);
        if (km > 5) throw new IllegalArgumentException("drone range exceeded");
    }
}

// Added later without touching DeliveryService or the other creators.
class ScooterDeliveryService extends DeliveryService {
    protected Courier createCourier() {
        return new Courier() {
            public int minutesFor(int km) { return 8 + km * 2; }
            public String name() { return "Scooter rider"; }
        };
    }
}

public class Main {
    public static void main(String[] args) {
        List<DeliveryService> services = Arrays.asList(
            new BikeDeliveryService(), new DroneDeliveryService(), new ScooterDeliveryService());

        int n = 21;
        for (DeliveryService s : services) {
            System.out.println(s.dispatch("Order#" + n++, 4));
        }
        try {
            new DroneDeliveryService().dispatch("Order#24", 9);
        } catch (IllegalArgumentException e) {
            System.out.println("Failed: " + e.getMessage());
        }
    }
}
```

```output
Bike rider takes Order#21 (22 min)
Drone takes Order#22 (9 min)
Scooter rider takes Order#23 (16 min)
Failed: drone range exceeded
```

What changed:

- `DeliveryService.dispatch` is `final` and contains the workflow once. It never mentions a concrete courier.
- `createCourier()` is the factory method. It is `protected` because it is an extension point for subclasses, not public API.
- Type-specific rules moved to the subclass that owns them (`DroneDeliveryService.validate`).
- `ScooterDeliveryService` was added without editing any existing class.

> **Watch out:** Do not call `createCourier()` from `DeliveryService`'s constructor. Java runs the subclass override before the subclass's own fields are assigned, so any field the override relies on is still `null` or `0`.

The factory method does not have to be abstract. A creator can provide a sensible default (say, a bike) and let subclasses override it only when needed.

### A parameterised variant

Sometimes the factory method takes an argument, such as `createCourier(OrderSize size)`, and a subclass maps sizes to types. That is still Factory Method as long as the method is overridable and the base class uses the product through its interface.

## Diagram

```mermaid
classDiagram
    class Courier {
        <<interface>>
        +minutesFor(km) int
        +name() String
    }
    class BikeCourier
    class DroneCourier
    class DeliveryService {
        <<abstract>>
        +dispatch(order, km) String
        #createCourier() Courier
    }
    class BikeDeliveryService {
        #createCourier() Courier
    }
    class DroneDeliveryService {
        #createCourier() Courier
    }
    class ScooterDeliveryService {
        #createCourier() Courier
    }
    Courier <|.. BikeCourier
    Courier <|.. DroneCourier
    DeliveryService <|-- BikeDeliveryService
    DeliveryService <|-- DroneDeliveryService
    DeliveryService <|-- ScooterDeliveryService
    DeliveryService ..> Courier : uses
    BikeDeliveryService ..> BikeCourier : creates
    DroneDeliveryService ..> DroneCourier : creates
```

The diagram shows two parallel hierarchies: creators on one side, products on the other, with each concrete creator producing its matching concrete product (`ScooterDeliveryService` returns an anonymous `Courier`, so it has no named product class).

## When to use it and when not to

| Use it when | Prefer something else when |
|---|---|
| A base class has a fixed workflow and one varying object to create | You just need to hide a constructor: use a static factory method |
| You build a framework and want users to supply their own product type | A single `switch` in one place is clear enough: use a simple factory |
| Each product type carries its own rules that belong next to its creator | The concrete type is chosen at runtime from config: inject a factory object or a `Supplier` |
| You want to add types without touching existing classes | You need a whole matching set of products: use [Abstract Factory](#abstract-factory) |

Trade-off: Factory Method uses inheritance, so it can produce one creator subclass per product. If the creator subclasses differ only in which `new` they call, passing a `Supplier<Courier>` into a single `DeliveryService` is lighter and easier to combine at runtime.

## Real-world usage

- **`java.util.Collection.iterator()`**: each collection (`ArrayList`, `HashSet`, `ArrayDeque`) returns its own `Iterator`, and the enhanced `for` loop uses only the interface. See [Iterator](#iterator).
- **`java.util.AbstractList`** implements `iterator()` and `listIterator()` once and asks subclasses only for `get(int)` and `size()`: template workflow plus factory step.
- **`java.net.URLStreamHandler.openConnection(URL)`** is a protected abstract method; each protocol handler subclass returns its own `URLConnection` subtype.
- **`java.util.concurrent.ThreadFactory.newThread(Runnable)`** is the composition form: a `ThreadPoolExecutor` runs a fixed pooling workflow and delegates "make a thread" to the factory you pass in.
- **`java.nio.charset.Charset.newEncoder()` / `newDecoder()`** are abstract methods: each concrete charset subclass returns its own `CharsetEncoder` and `CharsetDecoder`, while `Charset.encode` and `decode` run the shared workflow on top of them.

## In an LLD interview

- **Notification service.** A `Notifier` workflow (validate, truncate, deliver, audit) with `createChannel()` overridden by email, SMS and push notifiers. This is the cleanest place to show the pattern.
- **Parking lot.** A `ParkingSpotFactory` or `createSpot(VehicleType)` when building floors; usually a simple factory, and you can say why that is enough.
- **Logger.** `LoggerFactory`-style creation of appenders: the logging workflow is fixed, the destination (console, file) varies.

**What to say:** "The delivery workflow is the same for every courier, but the courier itself varies. I'll put the workflow in an abstract `DeliveryService` with a protected `createCourier()` method, and each subclass returns its own courier. Adding a new courier type is a new subclass with no edits to existing code. If the variations are only the `new` call, I'd simplify to injecting a `Supplier<Courier>`."

**Red flags interviewers notice:**

- Calling `CourierFactory.create(String type)` with a `switch` "the Factory Method pattern".
- A factory that returns the concrete type (`BikeCourier`) instead of the interface.
- One creator subclass per product when the subclasses contain nothing but a `new`.
- Unable to say what is gained over calling `new` directly.

## Common mistakes

- **Calling any static `create()` method "Factory Method".** Static factories cannot be overridden; the GoF pattern relies on subclass overriding.
- **Making the creator depend on concrete products anyway.** If `dispatch()` casts the result to `DroneCourier`, the abstraction is gone.
- **Leaving the `switch` in place and adding the method around it.** Then you have the cost of the pattern and none of the benefit.
- **Exposing the factory method as public.** Clients start calling it directly and bypass the workflow it was meant to serve.
- **Calling the factory method from the creator's constructor.** The subclass override runs before the subclass's own fields are initialised, so it may see nulls.
- **Creating a subclass explosion.** Ten creator subclasses that each contain one line suggest a `Supplier` or registry would be simpler.

## Interview questions

**Q: What is the difference between a simple factory and Factory Method?**
A simple factory is one object or method with a conditional that returns different subtypes. Factory Method is an overridable method in a creator class; the choice of product is made by which creator subclass you instantiate. The first centralises the conditional; the second replaces it with polymorphism.

**Q: Why is `Collection.iterator()` an example of Factory Method?**
`Collection` declares `iterator()` and code written against `Collection` uses the returned `Iterator` without knowing its class. Each concrete collection overrides it to return its own iterator implementation. The client logic is fixed; the product type varies by subclass.

**Q: How does Factory Method support the Open/Closed Principle?**
New product types arrive as new creator and product classes. The creator's workflow, and every existing subclass, stays untouched. You extend by adding code rather than editing it.

**Q: When would you choose Factory Method over Abstract Factory?**
When there is one product type to vary. Abstract Factory is for a family of products that must be created together and match each other, such as a charger, refunder and verifier from the same payment provider.

**Q: Can you implement Factory Method without inheritance?**
The classic form uses subclassing. In modern Java the same intent is often met by passing a creation function, such as a `Supplier<Courier>`, to the workflow class. That is composition instead of inheritance and avoids one subclass per product.

**Q: Follow-up: your creator has a field `region` set in the subclass constructor, and `createCourier()` reads it. The base constructor calls `createCourier()`. What happens?**
The base constructor runs first, so the override executes while `region` still holds `null`. The courier is built with missing data, or a `NullPointerException` is thrown. Fix it by calling the factory method lazily, inside the workflow method, never during construction.

**Q: Follow-up: product types are read from a config file at runtime. Is Factory Method still the right shape?**
Not by itself, because the concrete creator subclass is chosen at compile time. Use a registry that maps a config key to a `Supplier<Courier>` (or to creator instances), so the selection is data-driven. The workflow class still depends only on the `Courier` interface.

**Q: How do you unit test a creator class that uses Factory Method?**
Create a small test subclass whose `createCourier()` returns a fake courier with predictable behaviour, then call the workflow and assert on the result. This is one reason the pattern exists in frameworks: the overridable method is a built-in seam for tests.

**Q: Is `Integer.valueOf(int)` a Factory Method?**
It is a static factory method: it replaces a constructor and can return cached instances. It is not the GoF Factory Method pattern because it is static and cannot be overridden by a subclass.

## Practice

A restaurant booking app sends confirmations by email, SMS or push, depending on each guest's preference. Every channel goes through the same steps: reject a blank recipient, truncate the text to the channel's length limit, deliver, and record an audit entry. Design it so a new channel can be added without editing the shared workflow, and show three guests receiving the same message through different channels plus the audit count of one notifier.

**Hint:** Put the four steps in a `final` method of an abstract creator and make "which channel" the single overridable step.

<details>
<summary>Show solution</summary>

`Notifier.notify` is the fixed workflow; `createChannel()` is the factory method. The channel product carries its own `maxLength()`, so truncation rules stay with the type that owns them. `PushNotifier` was added without touching any existing class.

```java
import java.util.*;

// Product
interface Channel {
    int maxLength();
    String deliver(String recipient, String text);
}

class EmailChannel implements Channel {
    public int maxLength() { return 500; }
    public String deliver(String to, String text) { return "EMAIL to " + to + ": " + text; }
}

class SmsChannel implements Channel {
    public int maxLength() { return 20; }
    public String deliver(String to, String text) { return "SMS to " + to + ": " + text; }
}

// Creator: the notification workflow is fixed; only the channel varies.
abstract class Notifier {
    private final List<String> auditLog = new ArrayList<>();

    protected abstract Channel createChannel();          // factory method

    public final String notify(String recipient, String message) {
        if (recipient.trim().isEmpty()) throw new IllegalArgumentException("no recipient");
        Channel channel = createChannel();
        String text = message.length() > channel.maxLength()
                ? message.substring(0, channel.maxLength() - 3) + "..."
                : message;
        String receipt = channel.deliver(recipient, text);
        auditLog.add(receipt);
        return receipt;
    }

    public int sentCount() { return auditLog.size(); }
}

class EmailNotifier extends Notifier {
    protected Channel createChannel() { return new EmailChannel(); }
}

class SmsNotifier extends Notifier {
    protected Channel createChannel() { return new SmsChannel(); }
}

// Added later: no change to Notifier, EmailNotifier or SmsNotifier.
class PushNotifier extends Notifier {
    protected Channel createChannel() {
        return new Channel() {
            public int maxLength() { return 40; }
            public String deliver(String to, String text) { return "PUSH to device of " + to + ": " + text; }
        };
    }
}

public class Main {
    public static void main(String[] args) {
        String message = "Your table for 2 at 8 pm is confirmed";
        Map<String, Notifier> byPreference = new LinkedHashMap<>();
        byPreference.put("asha@example.com", new EmailNotifier());
        byPreference.put("+91-98000-00001", new SmsNotifier());
        byPreference.put("ravi", new PushNotifier());

        byPreference.forEach((to, notifier) -> System.out.println(notifier.notify(to, message)));

        Notifier sms = byPreference.get("+91-98000-00001");
        sms.notify("+91-98000-00002", "OTP 4821");
        System.out.println("SMS notifier sent " + sms.sentCount() + " messages");
    }
}
```

```output
EMAIL to asha@example.com: Your table for 2 at 8 pm is confirmed
SMS to +91-98000-00001: Your table for 2 ...
PUSH to device of ravi: Your table for 2 at 8 pm is confirmed
SMS notifier sent 2 messages
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Let subclasses decide which concrete product to create |
| Shape | Creator workflow calls its own overridable `createX()` |
| Roles | Product, concrete product, creator, concrete creator |
| Static factory | Not the GoF pattern; just a named alternative to a constructor |
| JDK example | `Collection.iterator()` |
| Avoid | Calling the factory method in the creator's constructor |
| Lighter alternative | Inject a `Supplier` or a factory object |
| vs Abstract Factory | One product vs a matching family |

## Quiz

```quiz
[
  {"q": "What makes a method a GoF Factory Method rather than a static factory?", "options": ["It returns an interface type", "It is overridable, so subclasses choose the product", "It caches instances", "It takes a type parameter"], "answer": 1, "why": "Factory Method relies on subclass overriding; static methods cannot be overridden."},
  {"q": "Which JDK method is a classic Factory Method example?", "options": ["Collection.iterator()", "Math.max()", "String.length()", "System.exit()"], "answer": 0, "why": "Each collection overrides iterator() to return its own Iterator implementation."},
  {"q": "Why should a creator avoid calling its factory method from its constructor?", "options": ["It causes a compile error", "Factory methods must be static", "The subclass override may run before the subclass's fields are initialised", "It prevents garbage collection"], "answer": 2, "why": "Overridden methods called during superclass construction see uninitialised subclass state."},
  {"q": "A PaymentProcessor has a fixed charge workflow, and only the gateway client it creates differs between Stripe and Razorpay subclasses. Which pattern is this?", "options": ["Builder", "Singleton", "Adapter", "Factory Method"], "answer": 3, "why": "A fixed workflow in a base class with one overridable creation step is exactly Factory Method."},
  {"q": "Each of your eight creator subclasses only contains `return new X();`. What is the best refactor?", "options": ["Inject a Supplier of the product into a single workflow class", "Merge them into a Singleton", "Make the factory method static", "Add a ninth subclass for the default case"], "answer": 0, "why": "When subclasses differ only in the constructor call, a Supplier gives the same flexibility without the class explosion."}
]
```
