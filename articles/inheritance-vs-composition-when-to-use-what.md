---
title: Inheritance vs Composition (when to use what)
importance: High
minutes: 17
summary: A practical rule set for choosing between extending a class and holding other objects, with the class-explosion problem shown in runnable Java.
---

> **In one line:** Use inheritance for a stable "is-a" relationship where the subclass can stand in for its parent everywhere; use composition ("has-a") to combine and swap behaviour, which is the safer default.

> **Analogy:** Inheritance is like being born into a family business: you get the shop, the recipes and the debts, all at once and for life. Composition is like hiring specialists: an accountant, a chef, a delivery firm, each replaceable when a better one comes along. The analogy is fair to inheritance too: when the family business genuinely fits you, inheriting it is far less work than assembling one from scratch.

A notifications service starts simple: `EmailNotifier` and `SmsNotifier`, both extending a `Notifier` base class. Then product asks for retries on some messages, so you add `RetryingEmailNotifier` and `RetryingSmsNotifier`. Then order updates must go by email and SMS together, and Java allows only one superclass, so you write `EmailAndSmsNotifier` and copy code. Add push notifications and the class count roughly doubles again. Each new feature multiplies classes because inheritance fixes behaviour at compile time, one axis at a time. Composing small objects instead turns that multiplication into addition.

## The idea

### Two ways to reuse behaviour

**Inheritance** (`extends`) creates an "is-a" relationship. The subclass gets the parent's fields and methods and can override some of them. It is decided at compile time and a Java class gets exactly one parent.

**Composition** (holding another object in a field and delegating to it) creates a "has-a" relationship. The object gets behaviour by asking its collaborators to do work. Collaborators can be chosen at runtime and combined freely.

The well-known advice "favour object composition over class inheritance" comes from the 1994 *Design Patterns* book by Gamma, Helm, Johnson and Vlissides. It says favour, not forbid.

| Aspect | Inheritance | Composition |
|---|---|---|
| Relationship | is-a | has-a |
| Binding | Compile time | Runtime, can be swapped |
| Reuse | Of parent's code, all of it | Of collaborators, just what you pick |
| Encapsulation | Weaker: subclass relies on parent internals | Stronger: only the collaborator's public API |
| Combining features | One parent only, combinations multiply classes | Mix any number of parts |
| Boilerplate | Little | Some forwarding methods |
| Risk | Fragile base class, broken substitutability | More small objects to wire |

> **Key insight:** The class explosion comes from encoding several independent axes of variation (channel, retry, logging) in one hierarchy. N options on one axis and M on another need N times M subclasses, but only N plus M composable pieces.

### The fragile base class problem

**Fragile base class** is the classic inheritance problem: a harmless-looking change in a parent breaks subclasses that relied on its internal behaviour. Joshua Bloch's *Effective Java* illustrates it with a subclass of `HashSet` that counts added elements: because `HashSet.addAll` happens to call `add` internally, the count is doubled. The subclass depended on an implementation detail it could not see, and a future JDK could change that detail at any time. The book's fix is a wrapper class that holds a `Set` and forwards to it: composition.

> **Watch out:** Every overridable method that a parent calls on itself is a hidden part of its contract. If you design a class for extension, document those self-calls or make the methods `final`; if you did not design it for extension, make the class `final` or make its constructors private and offer static factories.

### A decision checklist

Choose **inheritance** only if all of these hold:

1. The subclass truly is a kind of the parent in your domain, not just "shares some code with it".
2. It can replace the parent anywhere without surprising callers, which is the [Liskov Substitution Principle (LSP)](#liskov-substitution-principle-lsp).
3. The parent was designed for extension: documented hooks, few overridable methods, or a [Template Method](#template-method) style skeleton.
4. The variation is on one axis and stable.

Otherwise, choose **composition**, often combined with an interface so parts are interchangeable. Patterns such as [Strategy](#strategy), [Decorator](#decorator) and [Bridge](#bridge) are all ways of composing behaviour instead of subclassing for it.

### Inheritance of type versus inheritance of implementation

Implementing an interface is inheritance of *type*: the class promises a contract but inherits no code or state. Extending a class is inheritance of *implementation*. Most of the risks above belong to the second kind. The modern Java default is therefore "inherit types, compose implementations": interfaces for substitutability, fields for reuse.

> **Interview tip:** When an interviewer asks "inheritance or composition?", do not recite the slogan. Name the axes of variation in the problem, check the is-a and substitutability tests aloud, and then choose. "Channel and retry vary independently, so I will compose them" beats "composition is always better".

## How it works in code

### Before: one subclass per combination

```java
// Before: one subclass per combination of channel and behaviour.
abstract class Notifier {
    abstract String send(String user, String msg);
}

class EmailNotifier extends Notifier {
    String send(String user, String msg) { return "email to " + user + ": " + msg; }
}

class SmsNotifier extends Notifier {
    String send(String user, String msg) { return "sms to " + user + ": " + msg; }
}

// Need retries? Subclass again, for each channel.
class RetryingEmailNotifier extends EmailNotifier {
    String send(String user, String msg) { return "[retry x3] " + super.send(user, msg); }
}

class RetryingSmsNotifier extends SmsNotifier {
    String send(String user, String msg) { return "[retry x3] " + super.send(user, msg); }
}

// Email AND SMS? Java has single inheritance, so we copy code.
class EmailAndSmsNotifier extends Notifier {
    String send(String user, String msg) {
        return "email to " + user + ": " + msg + " | sms to " + user + ": " + msg;
    }
}

public class Main {
    public static void main(String[] args) {
        Notifier[] all = {
            new EmailNotifier(), new SmsNotifier(),
            new RetryingEmailNotifier(), new RetryingSmsNotifier(),
            new EmailAndSmsNotifier()
        };
        for (Notifier n : all) System.out.println(n.send("riya", "Order shipped"));
        System.out.println("Classes so far: " + all.length + " (add Push and it roughly doubles)");
    }
}
```

```output
email to riya: Order shipped
sms to riya: Order shipped
[retry x3] email to riya: Order shipped
[retry x3] sms to riya: Order shipped
email to riya: Order shipped | sms to riya: Order shipped
Classes so far: 5 (add Push and it roughly doubles)
```

Two features (channel and retry) are encoded in the class hierarchy, so every combination needs its own class. Multi-channel sends are impossible to express through inheritance alone, which forces the copied code in `EmailAndSmsNotifier`.

### After: compose channels and wrappers

```java
import java.util.*;
import java.util.stream.*;

// Composition: small pieces that plug together at runtime.
interface Channel {
    String deliver(String user, String msg);
}

class Email implements Channel {
    public String deliver(String user, String msg) { return "email to " + user + ": " + msg; }
}

class Sms implements Channel {
    public String deliver(String user, String msg) { return "sms to " + user + ": " + msg; }
}

class Push implements Channel {
    public String deliver(String user, String msg) { return "push to " + user + ": " + msg; }
}

// A wrapper that adds behaviour to any channel, without subclassing it.
class Retrying implements Channel {
    private final Channel inner;
    private final int attempts;
    Retrying(Channel inner, int attempts) { this.inner = inner; this.attempts = attempts; }
    public String deliver(String user, String msg) {
        return "[retry x" + attempts + "] " + inner.deliver(user, msg);
    }
}

// Notifier HAS channels; it is not a kind of channel.
class Notifier {
    private final List<Channel> channels;
    Notifier(List<Channel> channels) {
        this.channels = Collections.unmodifiableList(new ArrayList<>(channels));
    }
    List<String> send(String user, String msg) {
        return channels.stream().map(c -> c.deliver(user, msg)).collect(Collectors.toList());
    }
}

public class Main {
    public static void main(String[] args) {
        Notifier orderUpdates = new Notifier(Arrays.asList(new Email(), new Retrying(new Sms(), 3)));
        Notifier otp = new Notifier(Collections.singletonList(new Retrying(new Sms(), 5)));
        Notifier promo = new Notifier(Collections.singletonList(new Push()));

        orderUpdates.send("riya", "Order shipped").forEach(System.out::println);
        otp.send("riya", "OTP 4821").forEach(System.out::println);
        promo.send("riya", "20% off today").forEach(System.out::println);
        System.out.println("Channel classes: 3, wrappers: 1, combinations: unlimited");
    }
}
```

```output
email to riya: Order shipped
[retry x3] sms to riya: Order shipped
[retry x5] sms to riya: OTP 4821
push to riya: 20% off today
Channel classes: 3, wrappers: 1, combinations: unlimited
```

What changed:

- `Channel` is a small interface; `Email`, `Sms` and `Push` realize it. Inheritance is not gone, it is narrowed to implementing a contract.
- `Retrying` wraps any channel and adds behaviour. That is the Decorator pattern, and it works for channels that do not exist yet.
- `Notifier` has a list of channels instead of being a channel. Each use case picks its own mix at runtime: order updates use email plus retried SMS, OTP uses SMS with five retries.
- Adding WhatsApp means one new `Channel` class. Nothing else changes, and every combination with retries comes for free.

### Where inheritance is the right call

Inheritance remains a good fit when the hierarchy is shallow and the is-a holds firmly:

```java
// A closed family: each truly is a Shape. Java 8 cannot list permitted
// subclasses, so a package-private constructor keeps other packages out.
abstract class Shape {
    Shape() {}
    abstract double area();
}
final class Circle extends Shape {
    private final double r;
    Circle(double r) { this.r = r; }
    double area() { return Math.PI * r * r; }
}
final class Rect extends Shape {
    private final double w, h;
    Rect(double w, double h) { this.w = w; this.h = h; }
    double area() { return w * h; }
}

// A framework base class designed for extension, with documented hooks.
abstract class ReportJob {
    final void run() { load(); render(); }  // fixed skeleton
    protected abstract void load();
    protected abstract void render();
}
```

The JDK uses designed-for-extension bases like `AbstractList`, which you subclass by implementing just `get` and `size`. Exception hierarchies (`IOException` extends `Exception`) are also classic, sensible inheritance. A famous mistake in the other direction is `java.util.Stack` extending `Vector`: a stack is not a vector, yet it inherits methods like `insertElementAt` that break stack behaviour.

## Diagram

```mermaid
classDiagram
    class Notifier {
        -channels List
        ~send(user, msg) List
    }
    class Channel {
        <<interface>>
        +deliver(user, msg) String
    }
    class Email
    class Sms
    class Push
    class Retrying {
        -inner Channel
        -attempts int
        +deliver(user, msg) String
    }
    Notifier o-- "1..*" Channel : has
    Email ..|> Channel
    Sms ..|> Channel
    Push ..|> Channel
    Retrying ..|> Channel
    Retrying --> Channel : wraps
```

`Notifier` is built from `Channel` objects rather than inheriting from one, and `Retrying` both realizes `Channel` and wraps another `Channel`, so any combination is assembled at runtime.

## When to use it and when not to

| Inheritance fits | Composition fits |
|---|---|
| Stable is-a with full substitutability (`IOException` is an `Exception`) | Behaviour varies on several independent axes |
| A base class designed for extension (template method, `AbstractList`) | Behaviour must change at runtime or per configuration |
| Closed, small sets of types (final subclasses, package-private base constructor) | You want to reuse only part of another class |
| Shared state and logic that every subtype really needs | The parent class is from another library or team and may change |

Trade-offs to say out loud:

- Composition costs some forwarding code and more small objects to wire up, sometimes handled by a hand-written composition root or a DI container. In the example that cost was one `Retrying` class with two fields and a constructor.
- Inheritance is less code at first but couples the subclass to the parent's implementation, and that cost grows with every new subclass and every change to the parent.
- Deep hierarchies (more than two or three levels) are hard to reason about; flat compositions are easier to test because each part can be replaced by a fake.

## Real-world usage

- **`java.io` streams:** `new BufferedInputStream(new FileInputStream(file))` adds buffering by wrapping another `InputStream`, the same wrapper idea as `Retrying`.
- **`Collections.unmodifiableList` and `Collections.synchronizedList`:** return wrappers that delegate to the original list and add a behaviour, instead of subclassing `ArrayList`.
- **`java.util.Stack`:** extends `Vector`, a widely cited inheritance mistake; its Javadoc recommends the `Deque` interface (for example `ArrayDeque`) for LIFO stacks.
- **`AbstractList` and `AbstractMap`:** skeletal implementations designed for extension, the JDK's model of inheritance done deliberately.
- **`Thread` and `Runnable`:** passing a `Runnable` (or using an `ExecutorService`) composes the task with a thread, and is generally preferred over subclassing `Thread`.

## In an LLD interview

- **Notification service:** channels and cross-cutting behaviours (retry, rate limiting, logging) are independent axes, so they become composed channels and wrappers, exactly as above.
- **Parking lot:** `Car`, `Bike` and `Truck` as a small closed family of `Vehicle` is reasonable inheritance; pricing (hourly, flat, weekend) is composed in as a strategy rather than `WeekendCarParkingFee extends CarParkingFee`.
- **Chess:** `Piece` subclasses (`King`, `Queen`) are a closed set with genuine is-a; but special abilities that combine (a variant where pieces gain powers) call for composing move rules instead of subclassing each combination.

**What to say:** "Notifications vary by channel and by delivery policy, independently. With inheritance that is a subclass per combination, so I will make `Channel` an interface with one class per channel and add retries as a wrapper that holds another channel. `Notifier` has a list of channels chosen per use case. I would still use inheritance for a small closed family such as vehicle types, where the is-a relationship and substitutability genuinely hold."

**Red flags interviewers notice:**

- Class names that concatenate features: `RetryingLoggedSmsNotifier`.
- Overrides that throw `UnsupportedOperationException`.
- Inheritance used purely to reuse a helper method (`OrderService extends DatabaseUtils`).
- Hierarchies four or more levels deep in a 45-minute design.

## Common mistakes

- **Inheriting to reuse code without an is-a relationship**, like `Stack extends Vector` or `Car extends Engine`. Fix: hold the helper as a field.
- **Overriding a method to throw `UnsupportedOperationException`.** The subclass is not substitutable. Fix: rethink the hierarchy or split the interface.
- **A class per combination of features.** Fix: one class per option on each axis, plus wrappers or strategies.
- **"Never use inheritance."** Forwarding dozens of methods by hand where a small closed hierarchy or abstract base would be clearer is its own mistake. Fix: apply the checklist, not the slogan.
- **Subclassing a class not designed for extension** and depending on its self-calls. Fix: wrap it instead (Bloch's forwarding class).
- **Exposing the composed collaborator publicly**, so callers bypass the wrapper's behaviour. Fix: keep it private and delegate.

## Interview questions

**Q: Why is composition usually preferred over inheritance?**
Composition keeps classes loosely coupled because they only use each other's public API, and it lets you combine and swap behaviour at runtime. Inheritance binds a subclass to the parent's implementation at compile time and allows only one parent, so feature combinations multiply classes. Composition also makes testing easier, since each collaborator can be faked.

**Q: When is inheritance the better choice?**
When there is a true, stable is-a relationship, the subclass can substitute for the parent everywhere, and the parent is designed for extension. Exception hierarchies, small closed type families and template-method base classes are good examples. Keep such hierarchies shallow.

**Q: What is the fragile base class problem?**
A change to a base class's internals breaks subclasses that relied on how it worked, even though its public contract did not change. The `HashSet` counting example from *Effective Java* shows it: `addAll` calls `add` internally, so an overriding subclass counts twice. Composition avoids this by wrapping instead of extending.

**Q: How would you refactor a class explosion caused by inheritance?**
Identify the independent axes of variation, such as channel and retry policy. Turn each axis into an interface with small implementations, then let the main class hold them as fields. Wrappers like Decorator add cross-cutting behaviour; Strategy swaps algorithms.

**Q: Does Java's single inheritance push you toward composition?**
Yes. A class can extend only one class, so mixing behaviours from several sources must use interfaces and composition. Default methods in interfaces help a little but cannot hold state, so stateful behaviour still comes from composed objects.

**Q: Is implementing an interface inheritance?**
It is inheritance of type, called realization, not inheritance of implementation. It carries none of the fragile base class risks, which is why "program to an interface and compose implementations" is the usual recommended combination.

**Q: What does it mean to "design and document for inheritance or else prohibit it"?**
It is advice from *Effective Java*: a class meant to be extended must document which overridable methods it calls on itself and provide safe hooks; any other class should be `final` or have no accessible constructors. It prevents accidental fragile-base-class situations.

**Q: Follow-up: with composition, `Retrying` forwards only `deliver`. What if `Channel` grows to fifteen methods?**
Every wrapper must forward all fifteen, which is tedious and a hint that the interface is too wide. Split it into smaller role interfaces, or provide an abstract forwarding base class that delegates everything so wrappers override only what they change; that is a narrow, deliberate use of inheritance in service of composition.

**Q: Follow-up: identity and equality. Does a wrapped object still equal the original?**
No, by default `new Retrying(sms, 3)` is a different object from `sms`, and `equals` uses identity unless overridden. Code that stores channels in sets or compares them must account for that; it is one of the known costs of wrappers, sometimes called the "self problem" when a wrapped object passes `this` to callbacks and the wrapper is bypassed.

## Practice

A vehicle rental app prices rentals by vehicle type (car, bike) and by optional add-ons (insurance, GPS, child seat) that can be combined freely. A previous design had `InsuredCarRental`, `InsuredGpsCarRental`, `GpsBikeRental` and so on. Redesign it so vehicle types form a small closed hierarchy (where inheritance is fine) and add-ons are composed at runtime. Print the price breakdown for a car with insurance and GPS and for a bike with only insurance, over three days.

**Hint:** Make `Vehicle` an abstract class with a package-private constructor and a final subclass for each type, and make each add-on a `Pricing` wrapper that holds the next `Pricing`.

<details>
<summary>Show solution</summary>

The vehicle family is closed and each type truly is a vehicle, so a shallow hierarchy fits: an abstract `Vehicle` whose package-private constructor stops other packages from adding types (the closest Java 8 gets to a fixed list of subtypes), with final `Car` and `Bike` subclasses. Add-ons vary independently, so each is a small wrapper that adds its own charge and delegates the rest; any combination is built at runtime with no new classes.

```java
import java.util.*;

abstract class Vehicle {
    final String model;
    Vehicle(String model) { this.model = model; }    // package-private: closed family
    abstract int dailyRate();
    abstract String label();
}
final class Car extends Vehicle {
    Car(String model) { super(model); }
    int dailyRate() { return 2000; }
    String label() { return "Car " + model; }
}
final class Bike extends Vehicle {
    Bike(String model) { super(model); }
    int dailyRate() { return 600; }
    String label() { return "Bike " + model; }
}

interface Pricing { int price(int days, List<String> breakdown); }

class BaseRate implements Pricing {
    private final Vehicle vehicle;
    BaseRate(Vehicle vehicle) { this.vehicle = vehicle; }
    public int price(int days, List<String> breakdown) {
        int amount = vehicle.dailyRate() * days;
        breakdown.add(vehicle.label() + " x" + days + " days: " + amount);
        return amount;
    }
}

class AddOn implements Pricing {
    private final Pricing inner; private final String name; private final int perDay;
    AddOn(Pricing inner, String name, int perDay) { this.inner = inner; this.name = name; this.perDay = perDay; }
    public int price(int days, List<String> breakdown) {
        int before = inner.price(days, breakdown);
        breakdown.add(name + ": " + perDay * days);
        return before + perDay * days;
    }
}

public class Main {
    static void quote(String title, Pricing pricing, int days) {
        List<String> lines = new ArrayList<>();
        int total = pricing.price(days, lines);
        System.out.println(title);
        lines.forEach(l -> System.out.println("  " + l));
        System.out.println("  total: " + total);
    }
    public static void main(String[] args) {
        Pricing carDeal = new AddOn(new AddOn(new BaseRate(new Car("Swift")), "Insurance", 300), "GPS", 100);
        Pricing bikeDeal = new AddOn(new BaseRate(new Bike("Activa")), "Insurance", 80);
        quote("Quote 1", carDeal, 3);
        quote("Quote 2", bikeDeal, 3);
    }
}
```

```output
Quote 1
  Car Swift x3 days: 6000
  Insurance: 900
  GPS: 300
  total: 7200
Quote 2
  Bike Activa x3 days: 1800
  Insurance: 240
  total: 2040
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Inheritance | is-a, compile time, one parent, reuses implementation |
| Composition | has-a, runtime, many parts, reuses through delegation |
| Default | Favour composition, not forbid inheritance |
| Inheritance test | True is-a, substitutable (LSP), base designed for extension |
| Explosion maths | N x M subclasses versus N + M composable parts |
| Smell | Class per feature combination, overrides that throw |
| Classic bad case | `Stack extends Vector` |
| Patterns | Strategy, Decorator, Bridge compose instead of subclass |

## Quiz

```quiz
[
  {"q": "Notifications vary by channel and by retry policy. Which design scales best as both grow?", "options": ["A subclass for each channel and retry combination", "One class with a large switch statement", "Channel interface plus a retry wrapper, composed at runtime", "Make Notifier extend every channel"], "answer": 2, "why": "Composing independent pieces adds one class per new option instead of multiplying combinations."},
  {"q": "Which is a well-known misuse of inheritance in the JDK?", "options": ["IOException extends Exception", "java.util.Stack extends Vector", "ArrayList implements List", "AbstractList extended by custom lists"], "answer": 1, "why": "A stack is not a vector, and it inherits operations that break stack behaviour."},
  {"q": "A subclass overrides a parent method only to throw UnsupportedOperationException. What does this most likely indicate?", "options": ["The subclass is not substitutable, so composition fits better", "The parent should be final", "Realization is being used correctly", "The code follows the Open/Closed Principle"], "answer": 0, "why": "Refusing parent behaviour breaks LSP, a strong sign the is-a relationship is false."},
  {"q": "A subclass of HashSet counts elements by overriding add and addAll, and the count comes out doubled. What is the root cause?", "options": ["HashSet is not thread-safe", "Generics erase the element type", "The subclass relied on HashSet's internal self-call from addAll to add", "Sets cannot hold duplicates"], "answer": 2, "why": "This is the fragile base class problem: an unseen implementation detail of the parent changed the subclass's behaviour."},
  {"q": "With 4 channels and 3 independent delivery policies, how many classes does a pure composition design need, compared with one subclass per combination?", "options": ["7 versus 12", "12 versus 7", "4 versus 3", "12 versus 12"], "answer": 0, "why": "Composition needs N + M pieces while per-combination subclassing needs N x M classes."}
]
```
