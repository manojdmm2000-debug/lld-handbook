---
title: Inheritance
importance: High
minutes: 17
summary: How inheritance lets a subclass reuse and specialise a parent, the is-a test it must pass, and the coupling risks that make composition the safer default.
---

> **In one line:** Inheritance lets a class (the subclass) take on the fields and methods of another class (the superclass) and specialise them, expressing an "is-a" relationship.

> **Analogy:** A franchise restaurant inherits the head office's recipe book, kitchen layout and opening checklist, and is allowed to swap a few local dishes. That saves enormous effort, but when head office changes how the fryer procedure works, every franchise that relied on the old steps is affected whether it wanted the change or not. Inheritance gives you the same deal: shared work for free, plus a tight dependency on someone else's internals.

A notifications service has three classes: `EmailNotification`, `SmsNotification` and `PushNotification`. Each one checks that the recipient isn't opted out, trims the message, adds a footer, records an audit entry and then delivers. When legal asks for a quiet-hours check before any notification goes out, someone adds it to email and SMS but forgets push. The three classes were copies of one idea with a different delivery step at the end. Inheritance is one way to write the shared idea once and let each channel supply only what is different.

## The idea

With `class SmsNotification extends Notification`, the subclass:

- inherits all accessible members of `Notification` (private fields still exist inside every subclass object, but the subclass cannot name them),
- can **override** instance methods to change behaviour,
- can add new fields and methods,
- must call a superclass constructor as its first action (implicitly `super()` if you don't write one).

Java allows a class to extend exactly one class (single inheritance), but implement many [interfaces](#interfaces). Every class ultimately extends `java.lang.Object`, which is why every object has `equals`, `hashCode` and `toString`.

| Term | Meaning |
|---|---|
| Superclass / base / parent | The class being extended |
| Subclass / derived / child | The class that extends it |
| Override | Subclass provides its own version of an inherited instance method with the same signature |
| `super` | Reference to the parent's version of a method or constructor |
| `@Override` | Annotation that makes the compiler check you really are overriding |
| Closed hierarchy | A parent with only package-private constructors and `final` subclasses in the same package, so outside code cannot add subclasses |

### The is-a test

Inheritance is correct only when the subclass truly *is a* kind of the parent and can be used anywhere the parent is expected without surprising anyone. That second half is the [Liskov Substitution Principle (LSP)](#liskov-substitution-principle-lsp). An `SmsNotification` is a `Notification`. A `Stack` is not a `Vector`, which is why `java.util.Stack extends Vector` is a famous mistake: it exposes `insertElementAt`, letting callers break stack order. "Is-a" in everyday English is not enough; a square is a rectangle in geometry, but a mutable `Square` that extends a mutable `Rectangle` breaks callers that set width and height independently.

### Overriding rules the compiler enforces

- Same name and parameter types. A different parameter list is an *overload*, not an override, which is why `@Override` matters.
- The return type may be the same or a subtype (a *covariant return*): `Animal create()` can be overridden by `Dog create()`.
- Visibility may widen but not narrow, and the override may not declare broader checked exceptions.
- `static` methods are *hidden*, not overridden, and fields are never overridden either: a subclass field with the same name simply hides the parent's, and which one you read depends on the declared type.
- `final` methods cannot be overridden; `private` methods are not inherited at all, so a same-named method in the subclass is unrelated.

### Construction order

When you write `new SmsNotification("+91")`, Java runs the constructors top-down: `Object`, then `Notification`, then `SmsNotification`. Each level's field initialisers run just before its constructor body. This matters because a parent constructor that calls an overridable method dispatches to the subclass override *before* the subclass fields are set, so the override sees `null` or zero.

> **Watch out:** Never call an overridable method from a constructor. If the parent constructor calls `format()` and `SmsNotification.format()` uses a `maxLength` field, that field is still 0 at that moment. Make such methods `private` or `final`, or move the call out of the constructor.

### Why inheritance is risky

Inheritance is the tightest coupling Java offers. The subclass depends on the parent's implementation, not only its public contract. A change inside the parent, such as which of its own methods it calls, can break subclasses: this is the **fragile base class** problem. The classic case: you extend `HashSet` to count insertions by overriding both `add` and `addAll`. Because `addAll` in the inherited implementation calls `add` for each element, every element is counted twice. Nothing in the public documentation of `addAll` told you that; you depended on an implementation detail.

> **Key insight:** A class that is designed for inheritance must document which of its methods call which overridable methods, and must be tested by writing subclasses. If you are not willing to do that work, make the class `final` and offer extension through composition instead.

That's why many guides say "favour composition over inheritance" and why this site has a full article on [Inheritance vs Composition (when to use what)](#inheritance-vs-composition-when-to-use-what). Inheritance is still the right tool for a genuine type hierarchy with a shared skeleton, especially when you own both sides.

### Closing a hierarchy in Java 8

Java 8 has no keyword that lists the permitted subclasses, but you can get most of the effect. Give the abstract parent only package-private constructors: every subclass constructor must call a parent constructor, so a class in another package cannot extend it. Then make each subclass `final`. The set of subclasses is now exactly what lives in that package, which stops strangers from adding subclasses that break your assumptions. The compiler still cannot use this to prove that an `instanceof` chain covers every case, so put type-specific behaviour in overridden methods rather than type checks. If the variants carry no per-type state, an [enum](#enums) with constant-specific methods is an even tighter closed set. (Newer Java versions add `sealed` classes with `permits`, which state the list explicitly and let the compiler check type switches.)

> **Interview tip:** If you draw a hierarchy in an interview, say whether it is open or closed. "Vehicle types are a closed set for this parking lot, so `Vehicle` gets a package-private constructor and each subclass is final" shows you understand that unrestricted extension is a cost, not a free feature.

## How it works in code

### Before: three near-identical classes

```java
class EmailNotification {
    void send(String to, String msg, boolean optedOut, int hour) {
        if (optedOut) { System.out.println("skip " + to); return; }
        if (hour >= 22 || hour < 7) { System.out.println("quiet hours, skip " + to); return; }
        String body = msg.trim() + " -- Team Acme";
        System.out.println("[audit] email " + to);
        System.out.println("EMAIL to " + to + ": " + body);
    }
}

class SmsNotification {
    void send(String to, String msg, boolean optedOut, int hour) {
        if (optedOut) { System.out.println("skip " + to); return; }
        if (hour >= 22 || hour < 7) { System.out.println("quiet hours, skip " + to); return; }
        String body = msg.trim() + " -- Team Acme";
        System.out.println("[audit] sms " + to);
        System.out.println("SMS to " + to + ": " + body);
    }
}

class PushNotification {
    void send(String to, String msg, boolean optedOut, int hour) {
        if (optedOut) { System.out.println("skip " + to); return; }
        // quiet hours check was forgotten here
        String body = msg.trim() + " -- Team Acme";
        System.out.println("[audit] push " + to);
        System.out.println("PUSH to " + to + ": " + body);
    }
}

public class Main {
    public static void main(String[] args) {
        int hour = 23;
        new EmailNotification().send("a@x.com", " Order shipped ", false, hour);
        new SmsNotification().send("+9100", " Order shipped ", false, hour);
        new PushNotification().send("device-7", " Order shipped ", false, hour);
    }
}
```

```output
quiet hours, skip a@x.com
quiet hours, skip +9100
[audit] push device-7
PUSH to device-7: Order shipped -- Team Acme
```

The push channel fires at 11 pm because the copy drifted.

### After: a base class owns the shared flow

```java
import java.util.*;

abstract class Notification {
    protected final String recipient;

    protected Notification(String recipient) {
        this.recipient = Objects.requireNonNull(recipient);
    }

    public final void send(String msg, boolean optedOut, int hour) {
        if (optedOut) { System.out.println("skip " + recipient); return; }
        if (isQuietHour(hour)) { System.out.println("quiet hours, skip " + recipient); return; }
        String body = format(msg.trim());
        System.out.println("[audit] " + channel() + " " + recipient);
        deliver(body);
    }

    protected boolean isQuietHour(int hour) { return hour >= 22 || hour < 7; }
    protected String format(String msg) { return msg + " -- Team Acme"; }

    protected abstract String channel();
    protected abstract void deliver(String body);
}

class EmailNotification extends Notification {
    EmailNotification(String to) { super(to); }
    @Override protected String channel() { return "email"; }
    @Override protected void deliver(String body) { System.out.println("EMAIL to " + recipient + ": " + body); }
}

class SmsNotification extends Notification {
    SmsNotification(String to) { super(to); }
    @Override protected String channel() { return "sms"; }
    @Override protected String format(String msg) {
        String full = super.format(msg);
        return full.length() > 20 ? full.substring(0, 20) + "..." : full;
    }
    @Override protected void deliver(String body) { System.out.println("SMS to " + recipient + ": " + body); }
}

class UrgentPushNotification extends Notification {
    UrgentPushNotification(String device) { super(device); }
    @Override protected String channel() { return "push"; }
    @Override protected boolean isQuietHour(int hour) { return false; } // security alerts always go
    @Override protected void deliver(String body) { System.out.println("PUSH to " + recipient + ": " + body); }
}

public class Main {
    public static void main(String[] args) {
        List<Notification> all = Arrays.asList(
            new EmailNotification("a@x.com"),
            new SmsNotification("+9100"),
            new UrgentPushNotification("device-7"));
        for (Notification n : all) n.send(" Order shipped ", false, 23);
        System.out.println("---");
        for (Notification n : all) n.send(" Order shipped ", false, 10);
    }
}
```

```output
quiet hours, skip a@x.com
quiet hours, skip +9100
[audit] push device-7
PUSH to device-7: Order shipped -- Team Acme
---
[audit] email a@x.com
EMAIL to a@x.com: Order shipped -- Team Acme
[audit] sms +9100
SMS to +9100: Order shipped -- Tea...
[audit] push device-7
PUSH to device-7: Order shipped -- Team Acme
```

The opt-out and quiet-hours rules live once in `Notification.send`, which is `final` so no subclass can skip them. Subclasses fill in `channel` and `deliver`, and may refine `format` (SMS uses `super.format` and then truncates) or `isQuietHour` (urgent push opts out deliberately and visibly). This shape is the [Template Method](#template-method) pattern. A new channel is a small class, and a new global rule is a one-line change in the parent.

## Diagram

```mermaid
classDiagram
    class Notification {
        <<abstract>>
        #String recipient
        +send(msg, optedOut, hour)
        #isQuietHour(hour) boolean
        #format(msg) String
        #channel() String*
        #deliver(body)*
    }
    class EmailNotification {
        #channel() String
        #deliver(body)
    }
    class SmsNotification {
        #channel() String
        #format(msg) String
        #deliver(body)
    }
    class UrgentPushNotification {
        #channel() String
        #isQuietHour(hour) boolean
        #deliver(body)
    }
    Notification <|-- EmailNotification
    Notification <|-- SmsNotification
    Notification <|-- UrgentPushNotification
```

Each subclass implements the abstract steps (marked `*`) and overrides only the hooks that differ, while the parent keeps the fixed sequence in the final `send`.

## When to use it and when not to

| Use inheritance when | Prefer composition when |
|---|---|
| There is a genuine is-a relationship that passes substitution | You only want to reuse some code |
| Subclasses share a fixed algorithm with varying steps | Behaviour must change at runtime |
| You control both parent and children (same module) | The parent is a third-party class you don't control |
| The hierarchy is shallow (one or two levels) | Variations multiply (channel x priority x locale) |

Trade-off: inheritance gives concise reuse and a clean type hierarchy, but every subclass is welded to the parent's internals. If channels later need to combine (SMS plus urgent), a hierarchy explodes into `UrgentSms`, `UrgentEmail` and so on, while composition (a `QuietHourPolicy` object passed in) scales linearly: three channels plus two policies is five classes, not six combinations.

## Real-world usage

- **`java.util.AbstractList`** is designed for inheritance: implement `get(int)` and `size()` and you inherit iteration, `contains`, `indexOf`, `equals` and more.
- **`java.io.InputStream`** is an abstract class whose subclasses (`FileInputStream`, `ByteArrayInputStream`) must implement `read()`; the bulk `read(byte[], int, int)` has a default built on it.
- **`java.util.AbstractMap`** is another skeleton built for inheritance: implement `entrySet()` and you inherit `get`, `containsKey`, `size`, `equals`, `hashCode` and `toString`; override `put` as well to make the map modifiable.
- **`java.util.Stack extends Vector`** and **`java.util.Properties extends Hashtable`** are standard examples of inheritance used for reuse that exposed unwanted methods; the `Stack` Javadoc recommends `Deque` implementations instead.
- **`java.time.ZoneId`** is a closed hierarchy in Java 8: its constructor is package-private, and its only subclasses, `ZoneOffset` and `ZoneRegion`, are `final` classes in the same package, so application code cannot invent new kinds of zone.

## In an LLD interview

Inheritance appears in most problems, and interviewers check whether you use it only where is-a holds:

- **Parking lot:** `Vehicle` with `Car`, `Bike`, `Truck` and `ParkingSpot` with `CompactSpot`, `LargeSpot`. Good candidates for a shallow, often closed hierarchy. Pricing, by contrast, varies independently and is better as a strategy object.
- **Chess:** abstract `Piece` with `King`, `Queen`, `Rook` and so on, each overriding move validation, while the base class handles shared checks such as "cannot capture your own colour".
- **Logger / notification service:** an abstract `Appender` or `Notification` with a final `send` or `append` method and overridable delivery hooks, as shown above.

**What to say:** "I use inheritance only where the subclass genuinely is a kind of the parent and can be substituted anywhere. The base class owns the invariant steps in a final method and exposes small protected hooks. I keep the hierarchy one level deep, and where behaviour varies along a second axis, such as pricing or retry policy, I switch to composition so I don't get a combinatorial explosion of subclasses."

**Red flags interviewers notice:**

- Hierarchies three or more levels deep, or one subclass per combination of features.
- A subclass that throws `UnsupportedOperationException` for an inherited method.
- Extending a collection class (`extends ArrayList`) to get its methods for free.
- Protected mutable fields that every subclass writes to directly.

## Common mistakes

- **Inheriting for code reuse alone.** Extending `ArrayList` to get `add` for free makes your class an `ArrayList` with all its methods. Fix: hold a list as a private field and expose only what you need.
- **Deep hierarchies.** Four or five levels make it hard to know which version of a method actually runs. Fix: keep it to one or two levels and use composition for further variation.
- **Calling overridable methods from a constructor.** The override runs before the subclass's own fields are initialised. Fix: make those methods `private` or `final`.
- **Forgetting `@Override`.** A typo or wrong parameter type silently creates an overload. Fix: always annotate; the compiler then checks it.
- **Overrides that weaken the contract.** A subclass that throws `UnsupportedOperationException` for an inherited method fails the is-a test. Fix: rethink the hierarchy or split the parent's interface.
- **Protected fields everywhere.** Subclasses reach into state the parent relies on. Fix: keep fields private and expose protected methods.
- **Leaving classes open by accident.** A non-final public class invites subclasses you never designed for. Fix: make it `final`, or give it package-private constructors, unless you intend extension.

## Interview questions

**Q: Why doesn't Java support multiple inheritance of classes?**
To avoid ambiguity when two parents define the same method or state (the diamond problem) and the complexity that brings to object layout and constructors. Java allows multiple inheritance of type through interfaces, and since Java 8 default methods have explicit conflict rules: class methods win, then the most specific interface, otherwise the class must override.

**Q: What is the difference between overriding and overloading?**
Overriding replaces an inherited instance method with the same signature in a subclass and is resolved at runtime by the object's class. Overloading defines several methods with the same name but different parameter lists, resolved at compile time. See [Polymorphism](#polymorphism).

**Q: What is the fragile base class problem?**
Subclasses depend on the parent's internal behaviour, so a seemingly safe change in the parent breaks them. The classic case is a `HashSet` subclass that counts in both `add` and `addAll`, where the inherited `addAll` calls `add` and every element is counted twice. Composition avoids this because the wrapper depends only on the public contract.

**Q: How do you prevent a class or method from being overridden?**
Mark the class `final` to forbid subclassing, or a method `final` to forbid overriding. To allow only a known set of subclasses in Java 8, give the parent package-private constructors and keep the `final` subclasses in the same package.

**Q: Are constructors inherited?**
No. A subclass must declare its own constructors, and each must call a superclass constructor as its first action, either explicitly with `super(...)` or implicitly with `super()`. If the parent has no no-argument constructor, the subclass must call one explicitly.

**Q: Are static methods overridden?**
No, they are hidden. A static method with the same signature in a subclass is chosen by the declared type at compile time, not the runtime object, so it does not behave polymorphically. Fields behave the same way.

**Q: What is a covariant return type?**
An overriding method may return a subtype of the parent method's return type. For example, `Object clone()` can be overridden as `Invoice clone()`, so callers that know they have an `Invoice` don't need to cast.

**Q: Follow-up: a parent constructor calls `init()`, and the subclass override of `init()` prints a field it set in its own constructor. What is printed?**
The default value, `null` or `0`, because the parent constructor runs before the subclass's field initialisers and constructor body, yet dynamic dispatch still calls the subclass override. This is why overridable calls in constructors are a well-known bug source.

**Q: Follow-up: product now wants "urgent" and "digest" variants for every channel. Do you add subclasses?**
No, that creates channel times variant classes, and every new variant multiplies the count. Pull the varying behaviour into separate objects, for example a `DeliveryPolicy` passed to the notification, so each axis varies independently. Keep inheritance for the stable "kind of channel" axis only.

## Practice

Model chess pieces for an LLD round. Create an abstract `Piece` holding a colour that only `Rook`, `Bishop` and `Knight` can extend. A final `canMove(fromCol, fromRow, toCol, toRow)` method must reject moves off the 8x8 board and zero-length moves for every piece, then delegate to an abstract `isLegalShape(dx, dy)` that each piece implements. Ignore blocking pieces. Print a few legal and illegal moves.

**Hint:** Compute `dx` and `dy` as absolute differences in the base class, so subclasses only answer a pure geometry question.

<details>
<summary>Show solution</summary>

The base class owns the rules every piece shares and cannot be bypassed because `canMove` is final. Each subclass is tiny and only expresses its movement shape. The constructor is package-private and every subclass is `final`, so code outside the package cannot add a piece the rest of the engine does not know about.

```java
import java.util.*;

abstract class Piece {
    private final String colour;
    Piece(String colour) { this.colour = colour; }   // package-private: no subclasses from other packages

    final boolean canMove(int fromCol, int fromRow, int toCol, int toRow) {
        if (!onBoard(fromCol, fromRow) || !onBoard(toCol, toRow)) return false;
        int dx = Math.abs(toCol - fromCol);
        int dy = Math.abs(toRow - fromRow);
        if (dx == 0 && dy == 0) return false;
        return isLegalShape(dx, dy);
    }

    protected abstract boolean isLegalShape(int dx, int dy);

    private static boolean onBoard(int col, int row) { return col >= 0 && col < 8 && row >= 0 && row < 8; }

    @Override public String toString() { return colour + " " + getClass().getSimpleName(); }
}

final class Rook extends Piece {
    Rook(String colour) { super(colour); }
    @Override protected boolean isLegalShape(int dx, int dy) { return dx == 0 || dy == 0; }
}

final class Bishop extends Piece {
    Bishop(String colour) { super(colour); }
    @Override protected boolean isLegalShape(int dx, int dy) { return dx == dy; }
}

final class Knight extends Piece {
    Knight(String colour) { super(colour); }
    @Override protected boolean isLegalShape(int dx, int dy) { return dx * dy == 2; }
}

public class Main {
    public static void main(String[] args) {
        List<Piece> pieces = Arrays.asList(new Rook("white"), new Bishop("black"), new Knight("white"));
        int[][] moves = { {0, 0, 0, 5}, {2, 0, 5, 3}, {1, 0, 2, 2}, {3, 3, 3, 3}, {7, 7, 8, 7} };
        for (Piece p : pieces) {
            StringBuilder line = new StringBuilder(p + ":");
            for (int[] m : moves) {
                line.append(' ').append(p.canMove(m[0], m[1], m[2], m[3]) ? "Y" : "n");
            }
            System.out.println(line);
        }
    }
}
```

```output
white Rook: Y n n n n
black Bishop: n Y n n n
white Knight: n n Y n n
```

Columns are the five moves in order: a straight line, a diagonal, an L-shape, a zero-length move and a move off the board. The last two are rejected for every piece by the base class.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Relationship | is-a, must pass substitution |
| Java rule | One superclass, many interfaces |
| Override | Same signature, chosen at runtime, use `@Override` |
| Not overridden | static methods and fields are hidden; private methods are not inherited |
| Constructors | Not inherited; run top-down, `super(...)` first |
| Lock down | `final` method or class, or package-private constructors |
| Main risk | Fragile base class, tight coupling |
| Default stance | Prefer composition unless is-a is genuine |

## Quiz

```quiz
[
  {"q": "Which relationship is the best candidate for inheritance?", "options": ["A Car has an Engine", "An Order uses a PaymentGateway", "A SavingsAccount is an Account and can be used wherever an Account is expected", "A Logger needs a FileWriter"], "answer": 2, "why": "Inheritance models is-a relationships that pass substitution; the others are has-a or uses-a."},
  {"q": "What happens if a constructor calls a method that a subclass overrides?", "options": ["The subclass version runs before the subclass's fields are initialised", "The parent version always runs", "It does not compile", "The JVM throws an error"], "answer": 0, "why": "Dynamic dispatch applies in constructors too, so the override sees default field values."},
  {"q": "Why is java.util.Stack extending Vector considered a design mistake?", "options": ["Vector is too slow", "Stack must be generic", "Vector is final", "Stack inherits methods like insertElementAt that let callers break stack order"], "answer": 3, "why": "Inheriting exposes every parent method, so the subclass cannot enforce last-in-first-out."},
  {"q": "Parent has `static String tag()` returning \"P\"; Child declares its own `static String tag()` returning \"C\". What does `Parent p = new Child(); p.tag()` return?", "options": ["\"C\"", "\"P\"", "It does not compile", "It throws at runtime"], "answer": 1, "why": "Static methods are hidden, not overridden, so the declared type Parent decides which method runs."},
  {"q": "In Java 8, how can an abstract Piece class stop classes in other packages from extending it?", "options": ["Declare the class static", "Give it only package-private constructors", "Make all its methods public", "Annotate it with @Override"], "answer": 1, "why": "Every subclass constructor must call a parent constructor; if none is visible outside the package, no outside class can extend it."}
]
```
