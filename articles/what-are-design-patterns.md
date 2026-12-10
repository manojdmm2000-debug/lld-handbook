---
title: What are Design Patterns?
importance: High
minutes: 15
summary: What a design pattern really is, its four parts, the three classic families, and how to name and apply one in an LLD interview.
---

> **In one line:** A design pattern is a named, reusable solution shape for a design problem that keeps coming back, described in terms of roles and relationships rather than finished code.

> **Analogy:** A design pattern is like a chess opening such as the "Sicilian Defence". It is not a fixed list of moves you replay blindly; it is a named plan with known strengths and weaknesses that players adapt to the position in front of them. Saying "Sicilian" lets two players discuss a whole idea in one word, exactly as "Observer" does for two engineers.

Picture an e-commerce order service. When an order ships, the customer gets an email and an SMS. Next sprint, product wants push notifications; the sprint after, a webhook for a partner warehouse. Every request means opening `OrderService` and adding another call, and the class that should only care about orders now knows about every messaging channel in the company. Thousands of teams have hit exactly this problem, and the shape of the fix has a name: Observer. That name, and the shared understanding behind it, is what a design pattern gives you.

## The idea

A design pattern is not a library, a class you import, or a code template you paste. It is a description of a problem that recurs in object-oriented design, the forces that make it hard, and a general arrangement of classes and interfaces that resolves those forces. You still write the code yourself, adapted to your domain.

The idea was popularised in software by the 1994 book *Design Patterns: Elements of Reusable Object-Oriented Software* by Gamma, Helm, Johnson and Vlissides, often called the "Gang of Four" (GoF). It catalogued 23 patterns. The concept itself was borrowed from the architect Christopher Alexander, whose 1977 book *A Pattern Language* described recurring solutions in building and town design.

### The four parts of a pattern

Every well-described pattern has the same four elements. Knowing them helps you explain a pattern clearly in an interview instead of just reciting a UML picture.

| Part | What it means | Observer example |
|---|---|---|
| Name | A short handle so people can talk about the design | "Observer", closely related to publish-subscribe |
| Problem | The situation and the forces that make it awkward | Many objects must react when one object changes, and the changing object should not know who they are |
| Solution | Roles, responsibilities and collaborations, not concrete code | A subject keeps a list of listeners behind an interface and notifies each one |
| Consequences | What you gain and what it costs | Easy to add listeners; harder to trace the order of side effects; risk of memory leaks if listeners are never removed |

> **Key insight:** The consequences column is the part most candidates skip, and it is the part interviewers care about most. A pattern is a trade, never a free upgrade. If you cannot name what a pattern costs, you have not really chosen it.

### Forces: the hidden heart of a pattern

"Forces" are the competing pressures in a design: the subject should notify listeners, yet must not depend on them; adding a channel should be cheap, yet the order of notifications may matter. A pattern is a balance point between such forces. When the forces are absent (only one listener, never changing), the pattern's costs remain while its benefits vanish, which is why the same pattern can be excellent in one codebase and noise in another.

### The three classic families

| Family | Question it answers | Examples on this site |
|---|---|---|
| Creational | How do I create objects without hard-coding which class to build? | [Factory Method](#factory-method), Builder, Singleton |
| Structural | How do I compose classes and objects into larger structures? | [Adapter](#adapter), [Decorator](#decorator), Facade, Proxy |
| Behavioral | How do objects share responsibility and talk to each other? | [Strategy](#strategy), [Observer](#observer), State, Command |

The GoF book also distinguishes class patterns (relationships fixed at compile time through inheritance, such as Template Method) from object patterns (relationships set up at runtime through composition, such as Strategy). Most patterns are object patterns, which matches the book's own advice to favour composition.

Beyond GoF there are architectural patterns (MVC, Repository, Layered Architecture), concurrency patterns (Producer-Consumer, Thread Pool), enterprise patterns (Unit of Work, Data Mapper) and many domain-specific ones. The same definition applies: a named, recurring problem plus a solution shape plus trade-offs.

### Patterns versus principles versus idioms

A design principle, such as the Open/Closed Principle, is a general rule ("open for extension, closed for modification"). A pattern is one concrete way to honour such principles in a specific situation. An idiom is smaller still and tied to a language, such as Java's try-with-resources. In interviews, explain your choice as "this principle is under pressure, so I applied this pattern".

> **Interview tip:** Introduce a pattern with its problem first and its name second: "The order service must not know every channel, and channels keep growing, so listeners will subscribe to shipping events; that is Observer." The name then confirms your reasoning instead of replacing it.

## How it works in code

Here is the order service before applying any pattern. It works, but the shipping logic is welded to each channel.

```java
// Before: the order service knows every channel that cares about a status change.
class EmailSender { void send(String to, String msg) { System.out.println("EMAIL to " + to + ": " + msg); } }
class SmsSender   { void send(String to, String msg) { System.out.println("SMS to " + to + ": " + msg); } }

class OrderService {
    private final EmailSender email = new EmailSender();
    private final SmsSender sms = new SmsSender();

    void markShipped(String orderId, String customer) {
        System.out.println("Order " + orderId + " shipped");
        email.send(customer, "Your order " + orderId + " is on the way");
        sms.send(customer, "Order " + orderId + " shipped");
        // Adding push notifications means editing this method again.
    }
}

public class Main {
    public static void main(String[] args) {
        new OrderService().markShipped("A-101", "riya");
    }
}
```

```output
Order A-101 shipped
EMAIL to riya: Your order A-101 is on the way
SMS to riya: Order A-101 shipped
```

Now the same behaviour using Observer. `OrderService` plays the *subject* role and `OrderListener` is the *observer* role. The names in your code do not have to contain the word "Observer"; what makes it the pattern is the roles and how they collaborate.

```java
import java.util.ArrayList;
import java.util.List;

// After: Observer pattern. The order service publishes; listeners subscribe.
interface OrderListener { void onShipped(String orderId, String customer); }

class EmailListener implements OrderListener {
    public void onShipped(String id, String c) { System.out.println("EMAIL to " + c + ": order " + id + " is on the way"); }
}
class SmsListener implements OrderListener {
    public void onShipped(String id, String c) { System.out.println("SMS to " + c + ": order " + id + " shipped"); }
}
class PushListener implements OrderListener {
    public void onShipped(String id, String c) { System.out.println("PUSH to " + c + ": track order " + id); }
}

class OrderService {
    private final List<OrderListener> listeners = new ArrayList<>();

    void subscribe(OrderListener l) { listeners.add(l); }

    void markShipped(String orderId, String customer) {
        System.out.println("Order " + orderId + " shipped");
        for (OrderListener l : listeners) l.onShipped(orderId, customer);
    }
}

public class Main {
    public static void main(String[] args) {
        OrderService service = new OrderService();
        service.subscribe(new EmailListener());
        service.subscribe(new SmsListener());
        service.subscribe(new PushListener()); // new channel, no change to OrderService
        service.markShipped("A-101", "riya");
    }
}
```

```output
Order A-101 shipped
EMAIL to riya: order A-101 is on the way
SMS to riya: order A-101 shipped
PUSH to riya: track order A-101
```

Push notifications were added as a new class plus one `subscribe` call. `OrderService` was not edited. That is the pattern's promise. The cost is also visible: reading `markShipped` alone no longer tells you what happens after shipping, because the behaviour is decided by whoever subscribed at startup.

> **Watch out:** This simple version notifies listeners synchronously and in order, so one slow or failing listener (say, an SMS gateway timing out) delays or breaks the others. Real systems catch exceptions per listener or dispatch asynchronously; say so if the interviewer asks about failure.

### Patterns you already use in Java

You have almost certainly used patterns without naming them:

- `java.util.Iterator` is the Iterator pattern.
- `java.io.BufferedReader` wrapping a `FileReader` is Decorator.
- `Arrays.asList` adapts an array to the `List` interface, an Adapter.
- `Comparator` passed to `List.sort` is Strategy.
- `StringBuilder` and `HttpRequest.newBuilder()` follow the Builder idea.

## Diagram

```mermaid
classDiagram
    class OrderService {
        -listeners List
        +subscribe(l)
        +markShipped(orderId, customer)
    }
    class OrderListener {
        <<interface>>
        +onShipped(orderId, customer)
    }
    class EmailListener {
        +onShipped(orderId, customer)
    }
    class SmsListener {
        +onShipped(orderId, customer)
    }
    class PushListener {
        +onShipped(orderId, customer)
    }
    OrderService o-- OrderListener : notifies
    OrderListener <|.. EmailListener
    OrderListener <|.. SmsListener
    OrderListener <|.. PushListener
```

The subject depends only on the listener interface, so new concrete listeners plug in without changing the subject.

## When to use it and when not to

| Reach for a pattern when | Hold back when |
|---|---|
| You can name the specific force hurting you: a growing switch, a class that must not know its callers, many creation variants | You are adding it "because it is good practice" with no concrete problem |
| The variation point is real and already visible in requirements | Only one implementation exists and none is planned |
| Teammates will recognise the name and read the code faster | The pattern adds more classes than the problem has lines |
| You need to explain a design quickly in an interview | A plain function, enum or lambda does the job |

The trade-off to say out loud: patterns usually buy flexibility by adding indirection. In the order example, one interface and three small classes replaced two hard-coded calls; that paid off because a third and fourth channel were already on the roadmap. With one channel forever, the same move would only have made the code harder to follow. See [When NOT to use Design Patterns](#when-not-to-use-design-patterns).

## Real-world usage

- **Iterator:** every `Collection` returns a `java.util.Iterator`, and the enhanced `for` loop works on anything that is `Iterable`.
- **Decorator:** `java.io` stacks wrappers such as `new BufferedReader(new InputStreamReader(in))`, each adding behaviour behind the same abstract type.
- **Strategy:** `List.sort(Comparator)` and `TreeMap(Comparator)` let callers plug in the ordering algorithm.
- **Observer:** `java.beans.PropertyChangeSupport` lets any number of `PropertyChangeListener`s register with a bean and be notified when one of its properties changes.
- **Proxy:** `java.lang.reflect.Proxy.newProxyInstance` creates an object that implements given interfaces and routes every call to an `InvocationHandler`, which is how logging, timing or transaction wrappers are added without touching the real class.
- **Builder:** `java.util.Calendar.Builder` (added in Java 8) sets date, time, time zone and locale step by step and then calls `build()` to produce the `Calendar`.

## In an LLD interview

- **Notification service:** Observer (or publish-subscribe) for "order shipped" events, with one listener per channel, so adding a channel does not touch the order flow.
- **Parking lot:** Strategy for pricing (hourly, flat, weekend) and often Factory for creating the right `ParkingSpot` type.
- **Vending machine or elevator:** State for the machine's modes (idle, has money, dispensing; moving up, idle, doors open), replacing tangled boolean flags.

**What to say:** "A pattern is a named solution shape for a recurring design problem, with known trade-offs. Here, the order service must not depend on every channel and channels keep growing, so I will use Observer: channels subscribe to shipping events. The cost is that the shipping method no longer shows everything that happens next, and a failing listener must not break the others, so I will isolate listener errors."

**Red flags interviewers notice:**

- Listing pattern names in the first five minutes before any requirement is clear.
- Class names like `ConcreteObserverA` copied from a textbook diagram.
- Being unable to state a single cost of the pattern just used.
- Confusing Strategy, State and Command because their diagrams look alike.

## Common mistakes

- **Treating a pattern as code to copy.** Fix: name classes after your domain, not `ConcreteObserverA`.
- **Naming a pattern without stating the problem.** "I used Strategy" is weak. Fix: "fee rules change per payment method and I did not want a switch in checkout, so I used Strategy."
- **Ignoring consequences.** Fix: state at least one cost, such as more types, harder debugging or hidden control flow.
- **Confusing look-alike patterns by structure.** Strategy, State and Command can share a class diagram. Fix: distinguish them by intent.
- **Believing GoF is the complete list.** Fix: Repository, Dependency Injection and Circuit Breaker are patterns too, from other catalogues.
- **Forcing "one class per role" in modern Java.** Fix: a lambda or an `enum` often expresses the same pattern more simply.

## Interview questions

**Q: What is a design pattern, in your own words?**
It is a proven, named solution shape for a design problem that recurs across systems. It describes roles and collaborations, not concrete code, and comes with known trade-offs. I adapt it to the domain rather than copying it.

**Q: What are the categories of GoF patterns?**
Creational patterns control how objects are created, such as Factory Method and Builder. Structural patterns deal with composing objects, such as Adapter and Decorator. Behavioral patterns distribute responsibility and communication, such as Strategy and Observer.

**Q: How is a pattern different from a framework or library?**
A library is code you call and a framework is code that calls you; both are concrete and reusable as-is. A pattern is an idea you implement each time. Frameworks are often built from patterns; a dependency injection container, for example, relies heavily on Factory, Proxy and Template Method, and the JDK's own `java.io` and collections are built from Decorator, Iterator and Strategy.

**Q: Can you name a pattern in the Java standard library?**
`BufferedInputStream` wrapping another `InputStream` is Decorator: it adds buffering while keeping the same interface. `Comparator` is Strategy, and `Iterator` is the Iterator pattern itself.

**Q: Strategy and State have the same class diagram. How do you tell them apart?**
By intent. In Strategy, the client picks an algorithm and the choice usually stays fixed for the call. In State, the object switches its own behaviour object as its internal state changes, often with the states triggering transitions.

**Q: Is using more patterns a sign of better design?**
No. Each pattern adds indirection and should pay for itself by solving a concrete problem. Good designs often contain few patterns, each clearly justified, and plenty of plain code.

**Q: How do lambdas change the way patterns look in modern Java?**
Patterns whose roles have a single method, such as Strategy, Command or Observer, can be implemented with lambdas or method references instead of named classes. The pattern (the roles and collaboration) is unchanged; only the ceremony shrinks.

**Q: Follow-up: one of your Observer listeners throws an exception. What happens, and what would you change?**
In the simple loop shown, the exception propagates out of `markShipped`, so later listeners are never notified and the caller may think shipping failed. Wrap each listener call in its own try-catch and log failures, or dispatch events asynchronously so a failing listener cannot affect the subject or its peers.

**Q: Follow-up: is Observer a memory-leak risk in Java even with garbage collection?**
Yes. The subject's list holds strong references to listeners, so a listener that is never unsubscribed stays alive as long as the subject does. Provide an `unsubscribe` method and call it when the listener's owner is discarded, or scope subscriptions to a lifecycle.

## Practice

A parking lot's ticketing code expects a `TicketPrinter` interface with `print(String ticketText)`. The company has two kinds of printer at its gates: a legacy printer whose SDK class offers `printChars(char[] data, int copies)`, and a new thermal printer with `send(byte[] payload)` that needs the text in upper case. Neither SDK can be modified. Apply a pattern so the ticketing code prints through both printers without knowing which one it has, and describe the pattern by its four parts.

**Hint:** This is Adapter: one small class per SDK that implements `TicketPrinter` and translates the call.

<details>
<summary>Show solution</summary>

Name: Adapter. Problem: client code needs one interface, but the existing classes offer incompatible ones that cannot change. Solution: an adapter per SDK implements `TicketPrinter` and translates `print` into the SDK call. Consequences: the gate code stays clean and new printer brands are one class each; the cost is one extra class per SDK and a translation layer to test.

```java
import java.nio.charset.StandardCharsets;
import java.util.*;

interface TicketPrinter { void print(String ticketText); }

// Third-party SDKs we cannot change.
class LegacyPrinterSdk {
    void printChars(char[] data, int copies) {
        for (int i = 1; i <= copies; i++) System.out.println("LEGACY copy " + i + ": " + new String(data));
    }
}
class ThermalPrinterSdk {
    void send(byte[] payload) { System.out.println("THERMAL " + payload.length + " bytes: " + new String(payload, StandardCharsets.US_ASCII)); }
}

// Adapters: each implements the interface the client expects.
class LegacyPrinterAdapter implements TicketPrinter {
    private final LegacyPrinterSdk sdk;
    LegacyPrinterAdapter(LegacyPrinterSdk sdk) { this.sdk = sdk; }
    public void print(String text) { sdk.printChars(text.toCharArray(), 1); }
}
class ThermalPrinterAdapter implements TicketPrinter {
    private final ThermalPrinterSdk sdk;
    ThermalPrinterAdapter(ThermalPrinterSdk sdk) { this.sdk = sdk; }
    public void print(String text) { sdk.send(text.toUpperCase(Locale.ROOT).getBytes(StandardCharsets.US_ASCII)); }
}

// Client code: knows only TicketPrinter.
class EntryGate {
    private final String gateId; private final TicketPrinter printer; private int next = 1;
    EntryGate(String gateId, TicketPrinter printer) { this.gateId = gateId; this.printer = printer; }
    void issueTicket(String plate) { printer.print("Gate " + gateId + " ticket " + (next++) + " for " + plate); }
}

public class Main {
    public static void main(String[] args) {
        EntryGate north = new EntryGate("N", new LegacyPrinterAdapter(new LegacyPrinterSdk()));
        EntryGate south = new EntryGate("S", new ThermalPrinterAdapter(new ThermalPrinterSdk()));
        north.issueTicket("KA01AB1234");
        south.issueTicket("mh12cd5678");
        north.issueTicket("TN09EF4321");
    }
}
```

```output
LEGACY copy 1: Gate N ticket 1 for KA01AB1234
THERMAL 30 bytes: GATE S TICKET 1 FOR MH12CD5678
LEGACY copy 1: Gate N ticket 2 for TN09EF4321
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Named, recurring problem plus solution shape plus trade-offs |
| Four parts | Name, problem, solution, consequences |
| Forces | Competing pressures the pattern balances |
| Origin | GoF book, 1994, 23 patterns; idea from Christopher Alexander |
| Families | Creational, structural, behavioral |
| Not code | Adapt roles to your domain; names need not mention the pattern |
| Look-alikes | Distinguish by intent, not by diagram |
| Interview phrasing | "This force was hurting, so I used this pattern, at this cost" |

## Quiz

```quiz
[
  {"q": "Which element of a pattern description captures its costs and benefits?", "options": ["Name", "Problem", "Solution", "Consequences"], "answer": 3, "why": "Consequences record the trade-offs of applying the pattern."},
  {"q": "BufferedReader wrapping a FileReader is an example of which pattern?", "options": ["Adapter", "Decorator", "Singleton", "Factory Method"], "answer": 1, "why": "It adds behaviour (buffering) while keeping the same Reader interface."},
  {"q": "Which statement about design patterns is true?", "options": ["They describe roles and collaborations you adapt to your domain", "They are reusable code you import from a library", "Every class should implement at least one pattern", "Only the 23 GoF patterns count as patterns"], "answer": 0, "why": "A pattern is a solution shape, implemented fresh each time."},
  {"q": "Two printer SDKs have incompatible methods, and gate code needs one TicketPrinter interface. Which pattern fits?", "options": ["Observer", "Singleton", "Adapter", "Template Method"], "answer": 2, "why": "Adapter converts an existing interface into the one the client expects without changing either side."},
  {"q": "In the Observer example, a listener is never unsubscribed. What is the likely consequence in Java?", "options": ["A compile error", "The listener stays reachable from the subject and cannot be garbage collected", "The JVM removes it automatically after one event", "Other listeners stop receiving events"], "answer": 1, "why": "The subject's list holds a strong reference, so a forgotten listener leaks for as long as the subject lives."}
]
```
