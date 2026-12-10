---
title: Decorator
importance: High
minutes: 16
summary: How Decorator adds behaviour by wrapping an object in another with the same interface, why order matters, and how it compares to Proxy and Adapter.
---

> **In one line:** Decorator adds responsibilities to an object at runtime by wrapping it in another object that has the same interface, so features can be stacked in any combination.

> **Analogy:** Dressing for winter: a shirt, then a sweater, then a jacket, then a raincoat. Each layer adds one property (warmth, wind protection, waterproofing), you are still "a person wearing clothes" from the outside, and you pick the layers per day. Where it breaks down: with clothes the order is obvious, but with decorators the order can change the result (a toll added before a surge is multiplied by it), and nothing in the type system tells you which order is right.

A cab booking app calculates fares from a base price per kilometre, then applies optional charges: surge pricing, a night surcharge, road tolls, an airport pickup fee. The first version had one `FareCalculator` with a boolean flag and an `if` for every charge. The order of the charges was hidden inside the method, the flags stayed set on a shared object, so the next rider was charged surge too, and every new charge meant editing the same method. Decorator turns each charge into its own small object that wraps the fare beneath it.

## The idea

There is a **component** interface (`Fare`). One **concrete component** does the core job (`BaseFare`). Each **decorator** implements the same interface and holds a reference to another component. Its methods call the wrapped component and add something before or after: multiply, add a fee, log, compress, encrypt.

Because a decorator is itself a component, you can wrap a decorator in another decorator. The client builds the stack it needs and then uses it exactly like the plain component.

```java
Fare f = new NightCharge(new Surge(new BaseFare(), 1.5));
```

### The problem shape that signals it

- You have a core behaviour plus **optional, combinable extras**.
- Subclassing would need a class for every combination (`SurgeNightFare`, `SurgeTollFare`, ...).
- A class has grown boolean flags that switch features on and off.
- Extras should be added or removed at runtime, per object, not for the whole class.
- You cannot or do not want to modify the core class.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Component | The shared interface | `Fare` |
| Concrete component | The core object being decorated | `BaseFare` |
| Base decorator | Holds a component and implements the interface | `FareDecorator` |
| Concrete decorators | Add one responsibility each | `Surge`, `NightCharge`, `Toll`, `AirportPickup` |

### Decorator vs its look-alikes

| Pattern | Interface | Purpose | Who builds the wrapping |
|---|---|---|---|
| Decorator | Same as the wrapped object | Add behaviour; stackable | Usually the client composes the stack |
| [Proxy](#proxy) | Same | Control access (lazy, remote, security, caching) | Usually created by infrastructure; client often unaware |
| [Adapter](#adapter) | Different | Make an incompatible interface fit | Integration code |
| [Composite](#composite) | Same | Treat a group like one item; many children | Tree-building code |

### Variants

- **Abstract base decorator** (as in the example): holds the inner component; for large interfaces it forwards every method by default so concrete decorators override only what they change, like `FilterInputStream` does.
- **Decorator that adds methods** ("semi-transparent"): `BufferedReader` adds `readLine()` on top of `Reader`. Clients that want the new method must know the concrete type, which weakens the "use it like the plain component" promise.
- **Functional decorators**: when the component is a functional interface, a decorator is a higher-order function, for example `Function.andThen`, or a method that takes a `Supplier` and returns a retrying `Supplier`.
- **Generated decorators**: `java.lang.reflect.Proxy` (and container frameworks that generate wrapper classes) can wrap objects with cross-cutting behaviour (transactions, metrics) without hand-written classes. The mechanism is called a proxy, but adding behaviour this way is decorator intent.

> **Key insight:** A decorator *is-a* component and *has-a* component at the same time. The is-a lets clients ignore the wrapping; the has-a lets wrappers stack. Remove either half and you get either an adapter-like wrapper or a plain subclass.

Decorator and Proxy can have identical code. The distinction is intent: a decorator enriches what the object does; a proxy controls whether, when or how the real object is reached.

## How it works in code

### Before: flags and an if-chain

```java
import java.math.BigDecimal;
import java.math.RoundingMode;

// Before: one calculator with a flag per optional charge. Money is BigDecimal, never double.
class FareCalculator {
    boolean surge, night, toll, airportPickup;
    BigDecimal surgeMultiplier = BigDecimal.ONE;

    BigDecimal fare(double km) {
        BigDecimal f = BigDecimal.valueOf(50).add(BigDecimal.valueOf(km).multiply(BigDecimal.valueOf(12)));  // base
        if (surge) f = f.multiply(surgeMultiplier);
        if (night) f = f.add(f.multiply(new BigDecimal("0.20")));
        if (toll) f = f.add(BigDecimal.valueOf(75));
        if (airportPickup) f = f.add(BigDecimal.valueOf(150));
        return f.setScale(2, RoundingMode.HALF_UP);
        // Order matters (surge before or after night?) and is buried here.
        // Every new charge edits this method and adds another flag.
    }
}

public class Main {
    public static void main(String[] args) {
        FareCalculator calc = new FareCalculator();
        System.out.println("Plain 10 km:        " + calc.fare(10));

        calc.surge = true; calc.surgeMultiplier = new BigDecimal("1.5");
        calc.night = true;
        System.out.println("Surge + night 10 km: " + calc.fare(10));

        // The same object is now "stuck" with surge and night for the next ride
        // unless someone remembers to reset every flag.
        System.out.println("Next rider, 10 km:   " + calc.fare(10));
    }
}
```

```output
Plain 10 km:        170.00
Surge + night 10 km: 306.00
Next rider, 10 km:   306.00
```

The third line is a real bug: the calculator is a shared object with sticky flags, so the next rider pays surge and night charges. The method also hides a business rule, the order of the charges, in a sequence of `if`s.

### After: one decorator per charge

```java
import java.math.BigDecimal;

// Component. Money is BigDecimal, never double; km is a distance, so double is fine.
interface Fare {
    BigDecimal amount(double km);
    String breakdown();
}

// Concrete component
class BaseFare implements Fare {
    public BigDecimal amount(double km) {
        return BigDecimal.valueOf(50).add(BigDecimal.valueOf(km).multiply(BigDecimal.valueOf(12)));
    }
    public String breakdown() { return "base"; }
}

// Base decorator: holds a Fare and IS a Fare.
abstract class FareDecorator implements Fare {
    protected final Fare inner;
    FareDecorator(Fare inner) { this.inner = inner; }
}

class Surge extends FareDecorator {
    private final BigDecimal multiplier;
    Surge(Fare inner, double multiplier) { super(inner); this.multiplier = BigDecimal.valueOf(multiplier); }
    public BigDecimal amount(double km) { return inner.amount(km).multiply(multiplier); }
    public String breakdown() { return inner.breakdown() + " x surge " + multiplier; }
}

class NightCharge extends FareDecorator {
    NightCharge(Fare inner) { super(inner); }
    public BigDecimal amount(double km) { return inner.amount(km).multiply(new BigDecimal("1.20")); }
    public String breakdown() { return inner.breakdown() + " + night 20%"; }
}

class Toll extends FareDecorator {
    private final long toll;                       // whole rupees
    Toll(Fare inner, long toll) { super(inner); this.toll = toll; }
    public BigDecimal amount(double km) { return inner.amount(km).add(BigDecimal.valueOf(toll)); }
    public String breakdown() { return inner.breakdown() + " + toll " + toll; }
}

// Added later; no existing class changed.
class AirportPickup extends FareDecorator {
    AirportPickup(Fare inner) { super(inner); }
    public BigDecimal amount(double km) { return inner.amount(km).add(BigDecimal.valueOf(150)); }
    public String breakdown() { return inner.breakdown() + " + airport 150"; }
}

public class Main {
    static void show(String label, Fare f) {
        System.out.printf("%-18s %7.2f  (%s)%n", label, f.amount(10), f.breakdown());
    }

    public static void main(String[] args) {
        Fare plain = new BaseFare();
        Fare surgeNight = new NightCharge(new Surge(new BaseFare(), 1.5));
        Fare airportRun = new Toll(new AirportPickup(new BaseFare()), 75);
        // Order is explicit: here the toll is added BEFORE the surge multiplies.
        Fare tollThenSurge = new Surge(new Toll(new BaseFare(), 75), 1.5);

        show("Plain", plain);
        show("Surge + night", surgeNight);
        show("Airport + toll", airportRun);
        show("Toll then surge", tollThenSurge);
        show("Plain again", plain);   // unaffected by the other rides
    }
}
```

```output
Plain               170.00  (base)
Surge + night       306.00  (base x surge 1.5 + night 20%)
Airport + toll      395.00  (base + airport 150 + toll 75)
Toll then surge     367.50  (base + toll 75 x surge 1.5)
Plain again         170.00  (base)
```

What changed:

- Each charge is a small class with one job, honouring the [Single Responsibility Principle (SRP)](#single-responsibility-principle-srp).
- Each ride builds its own stack, so there is no shared mutable state between riders.
- **Order is explicit and visible.** "Toll then surge" gives 367.50, while surge then toll would give 170 x 1.5 + 75 = 330.00; the nesting in the code says which one you get. In a real product, that ordering is a business rule you would centralise in one place that assembles the stack.
- `breakdown()` shows a second operation passing through every layer, which is useful for receipts.
- `AirportPickup` was added without editing any existing class.

> **Watch out:** `NightCharge` and `Surge` multiply whatever they wrap, so moving one line in the stack changes the price. If order is a business rule ("percentages first, flat fees last"), assemble the stack in one `FareFactory` instead of letting every caller nest constructors.

> **Interview tip:** When you propose decorators, show the construction line (`new NightCharge(new Surge(new BaseFare(), 1.5))`) and immediately say who builds it. "A factory builds the stack from the ride's attributes" closes the most common follow-up about order and duplication.

## Diagram

```mermaid
classDiagram
    class Fare {
        <<interface>>
        +amount(km) BigDecimal
        +breakdown() String
    }
    class BaseFare {
        +amount(km) BigDecimal
    }
    class FareDecorator {
        <<abstract>>
        #Fare inner
    }
    class Surge {
        +amount(km) BigDecimal
    }
    class NightCharge {
        +amount(km) BigDecimal
    }
    class Toll {
        +amount(km) BigDecimal
    }
    class AirportPickup {
        +amount(km) BigDecimal
    }
    Fare <|.. BaseFare
    Fare <|.. FareDecorator
    FareDecorator o-- Fare : wraps
    FareDecorator <|-- Surge
    FareDecorator <|-- NightCharge
    FareDecorator <|-- Toll
    FareDecorator <|-- AirportPickup
```

Every decorator both is a `Fare` and has a `Fare`, which is what allows wrappers to be stacked around the base fare in any order.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| Optional features combine freely | There is one fixed combination: just write it |
| Features vary per object at runtime | Order-dependent rules are complex and easy to get wrong when callers build stacks |
| You cannot modify the core class | Clients need to check the concrete type (`instanceof BaseFare` fails on a wrapped object) |
| You want to follow the Open/Closed Principle (OCP) for new features | The interface is huge, so every decorator must forward dozens of methods |

Trade-offs: many small objects and deep wrapping can make debugging harder, because a stack trace passes through every layer. Object identity changes: the decorated object is not `==` the original, and `equals` may not behave as expected. Large interfaces make decorators tedious, because each one must forward every method, which is why base decorator classes that forward by default exist.

## Real-world usage

- **`java.io` streams** are the textbook case: `new DataInputStream(new BufferedInputStream(new FileInputStream(file)))`. `FilterInputStream` and `FilterOutputStream` are the base decorators; `GZIPInputStream` adds decompression the same way.
- **`java.util.Collections`**: `unmodifiableList(list)`, `synchronizedList(list)` and `checkedList(list, type)` return wrappers with the same `List` interface that add read-only enforcement, locking or runtime type checks.
- **`java.util.zip.CheckedInputStream`** wraps any `InputStream` and updates a `Checksum` such as `CRC32` as bytes pass through, so a caller reading a file also gets its checksum without a second pass.
- **Resilience4j**: `Decorators.ofSupplier(call).withCircuitBreaker(cb).withRetry(retry).decorate()` stacks fault-tolerance behaviour around a call, and the order of `with...` calls matters exactly as in this article.
- **`java.util.function`**: `Function.andThen` and `compose` build a new function that wraps another, a functional form of decoration.

## In an LLD interview

- **Cab booking / food delivery pricing**: base fare or base price wrapped by surge, night, toll, packaging fee or discount decorators.
- **Pizza or coffee ordering, vending machine add-ons**: the classic "base item plus toppings" question, where each topping adds cost and description.
- **Notification service, logger, chat app**: wrapping a sender with retry, rate limiting, profanity filtering or audit logging, where the order of wrappers changes what gets logged or blocked.

**What to say:** "Each surcharge is optional and they combine freely, so instead of flags I'll make each one a decorator around `Fare`. Every decorator is a `Fare` and holds a `Fare`, so a ride's price is a stack built per ride, with no shared mutable flags. Because multiplication and addition don't commute, a `FareFactory` builds the stack in one agreed order. New charges are new classes, with no edits to existing ones."

**Red flags interviewers notice:**

- A decorator that does not implement the same interface as what it wraps.
- Letting every caller build stacks by hand when the order is a business rule.
- Per-request state stored in shared decorator instances.
- Confusing Decorator with inheritance ("I'll subclass `BaseFare` for surge").

## Common mistakes

- **Breaking the interface contract.** A decorator that changes the meaning of a method (a "toll" decorator that silently halves the fare) surprises callers who rely on the component contract.
- **Forgetting to forward a method.** If the interface grows and a decorator does not delegate the new method, behaviour silently skips the inner layers.
- **Letting order be accidental.** If the order changes the result, encode it in one factory or builder rather than at every call site.
- **Using decorators to fix a design that needs a real model.** Twenty decorators for pricing might be better as a list of pricing rules applied by one engine.
- **Relying on the concrete type** after decoration, such as casting to `BaseFare`, which fails once the object is wrapped.
- **Mutable shared decorators.** A decorator should usually hold only its configuration and the inner reference, not per-call state.

## Interview questions

**Q: Why use Decorator instead of subclassing?**
Subclassing fixes the combination of features at compile time and needs a subclass for each combination. Decorators combine at runtime, per object, in any order, with one class per feature.

**Q: How do Decorator and Proxy differ if the code looks the same?**
The intent differs. A decorator adds behaviour and is usually composed by the client, often in stacks. A proxy controls access to the real object (lazy creation, security, remoting, caching) and is usually provided by infrastructure so the client does not know it is there.

**Q: How do Java I/O streams use the Decorator pattern?**
`InputStream` is the component; `FileInputStream` is a concrete component. `FilterInputStream` is the base decorator, and `BufferedInputStream`, `DataInputStream` and `GZIPInputStream` are concrete decorators that add buffering, typed reads and decompression while still being `InputStream`s.

**Q: Does the order of decorators matter?**
Often yes. Compressing then encrypting is not the same as encrypting then compressing, and adding a toll before a surge multiplier changes the fare. Make the order a deliberate decision in one place.

**Q: What does `Collections.unmodifiableList` have to do with Decorator?**
It returns a wrapper that implements `List` and forwards reads to the original list but throws on writes. It adds a restriction without changing the interface, and changes to the underlying list are still visible through it.

**Q: Follow-up: in a chat app, should the audit-log decorator go outside or inside the rate limiter?**
It depends on the requirement, and that is the point to say aloud. Outside, it records every attempt including blocked ones, which suits abuse investigations; inside, it records only messages that were actually sent, which suits billing. Write the order down as a decision, not an accident.

**Q: Follow-up: a decorated `List` from `Collections.synchronizedList` is iterated by two threads. Is iteration safe?**
No. Each individual method call is synchronized, but iteration is a sequence of calls. The Javadoc requires callers to hold the list's lock manually (`synchronized (list) { for (...) }`) while iterating. A decorator can only make single calls atomic, not multi-call workflows.

**Q: How would you remove a decorator from the middle of a stack at runtime?**
Decorators usually hold a `final` inner reference, so you rebuild the stack without that layer, typically through the same factory that built it. If layers must be toggled often, a list of rules or a [Chain of Responsibility](#chain-of-responsibility) where each handler can be enabled is a better fit than nested wrappers.

**Q: What is the drawback of decorating an interface with many methods?**
Each decorator must implement every method, mostly by forwarding. A base decorator class that forwards all methods by default reduces this, so concrete decorators override only what they change.

## Practice

A chat app sends messages through a `SocketSender`. Product wants three optional layers: a profanity filter that masks banned words, a per-user rate limit (two messages here), and an audit log. Security wants the audit to include blocked attempts; finance wants an audit of only delivered messages. Build both stacks from the same decorator classes and show, for three messages from one user, what each stack delivers and records.

**Hint:** The same three classes in a different nesting order give different audit behaviour.

<details>
<summary>Show solution</summary>

Each layer is a decorator over `MessageSender`. Stack A puts `AuditLog` outermost, so it sees the "blocked" status returned by the limiter; stack B puts the limiter outside the audit, so blocked messages never reach the audit. The filter, limiter and logger know nothing about each other.

```java
import java.util.*;

// Component
interface MessageSender {
    String send(String user, String text);     // returns a delivery status
}

// Concrete component
class SocketSender implements MessageSender {
    public String send(String user, String text) { return "delivered '" + text + "'"; }
}

// Base decorator: is a MessageSender and has a MessageSender
abstract class SenderDecorator implements MessageSender {
    protected final MessageSender inner;
    SenderDecorator(MessageSender inner) { this.inner = inner; }
}

class ProfanityFilter extends SenderDecorator {
    private final Set<String> banned;
    ProfanityFilter(MessageSender inner, Set<String> banned) { super(inner); this.banned = banned; }
    @Override public String send(String user, String text) {
        StringBuilder clean = new StringBuilder();
        for (String word : text.split(" "))
            clean.append(clean.length() == 0 ? "" : " ").append(banned.contains(word.toLowerCase()) ? "***" : word);
        return inner.send(user, clean.toString());
    }
}

class RateLimiter extends SenderDecorator {
    private final int maxPerUser;
    private final Map<String, Integer> sent = new HashMap<>();
    RateLimiter(MessageSender inner, int maxPerUser) { super(inner); this.maxPerUser = maxPerUser; }
    @Override public String send(String user, String text) {
        int n = sent.merge(user, 1, Integer::sum);
        return n > maxPerUser ? "blocked: rate limit" : inner.send(user, text);
    }
}

class AuditLog extends SenderDecorator {
    final List<String> entries = new ArrayList<>();
    AuditLog(MessageSender inner) { super(inner); }
    @Override public String send(String user, String text) {
        String status = inner.send(user, text);
        entries.add(user + " -> " + status);
        return status;
    }
}

public class Main {
    public static void main(String[] args) {
        Set<String> banned = new HashSet<>(Arrays.asList("darn", "heck"));

        // Audit OUTSIDE the limiter: blocked attempts are recorded too.
        AuditLog outerAudit = new AuditLog(new RateLimiter(new ProfanityFilter(new SocketSender(), banned), 2));
        // Audit INSIDE the limiter: only messages that passed the limit are recorded.
        AuditLog innerAudit = new AuditLog(new ProfanityFilter(new SocketSender(), banned));
        MessageSender limitedThenAudit = new RateLimiter(innerAudit, 2);

        for (String msg : Arrays.asList("hi team", "what the heck", "darn it, third try")) {
            System.out.println("A: " + outerAudit.send("ravi", msg));
            System.out.println("B: " + limitedThenAudit.send("ravi", msg));
        }
        System.out.println("Audit A entries: " + outerAudit.entries.size() + " " + outerAudit.entries);
        System.out.println("Audit B entries: " + innerAudit.entries.size());
    }
}
```

```output
A: delivered 'hi team'
B: delivered 'hi team'
A: delivered 'what the ***'
B: delivered 'what the ***'
A: blocked: rate limit
B: blocked: rate limit
Audit A entries: 3 [ravi -> delivered 'hi team', ravi -> delivered 'what the ***', ravi -> blocked: rate limit]
Audit B entries: 2
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Add responsibilities dynamically by wrapping |
| Key property | Decorator is-a component and has-a component |
| Benefit | One class per feature, any combination at runtime |
| Watch out | Order dependence, forwarding every method, identity changes |
| JDK | `java.io` filter streams, `Collections.unmodifiableList` |
| vs Proxy | Same shape; proxy controls access, decorator adds behaviour |
| vs Adapter | Adapter changes the interface |
| Order | A business rule; build stacks in one factory |

## Quiz

```quiz
[
  {"q": "Which JDK class is a base decorator in java.io?", "options": ["FileInputStream", "ByteArrayInputStream", "InputStreamReader", "FilterInputStream"], "answer": 3, "why": "FilterInputStream holds another InputStream and is the parent of BufferedInputStream and DataInputStream."},
  {"q": "A Fare is built as new Surge(new Toll(new BaseFare(), 75), 1.5). What happens to the toll?", "options": ["It is multiplied by the surge factor", "It is ignored", "It is added after the surge", "It replaces the base fare"], "answer": 0, "why": "The outer Surge multiplies everything the inner layers return, including the toll."},
  {"q": "What is the main reason to prefer Decorator over subclasses for optional features?", "options": ["It is always faster", "Features can be combined per object at runtime without a class per combination", "It removes the need for interfaces", "It guarantees thread safety"], "answer": 1, "why": "Stacking wrappers avoids an explosion of combination subclasses."},
  {"q": "BufferedReader adds readLine() to Reader. What does that mean for clients?", "options": ["Nothing; all Readers have readLine()", "BufferedReader is an Adapter, not a Decorator", "readLine() is inherited from InputStream", "Clients must hold a BufferedReader reference to call readLine()"], "answer": 3, "why": "A decorator that adds methods is only usable through its concrete type for those extras."},
  {"q": "Two threads iterate a list returned by Collections.synchronizedList. What is required?", "options": ["Nothing, the wrapper synchronizes everything", "Manually synchronizing on the list for the whole iteration", "Wrapping it again with unmodifiableList", "Using a second synchronizedList wrapper"], "answer": 1, "why": "The decorator makes each call atomic, but iteration spans many calls and needs the caller to hold the lock."}
]
```
