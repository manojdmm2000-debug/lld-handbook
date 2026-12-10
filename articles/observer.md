---
title: Observer
importance: High
minutes: 16
summary: Let one object broadcast state changes to any number of subscribers without knowing who they are or what they do.
---

> **In one line:** Observer lets a subject keep a list of subscribers behind a common interface and notify all of them when something changes, so the subject never depends on what the subscribers do.

> **Analogy:** A newspaper does not know what its readers do with the morning edition; it just delivers to everyone on the subscription list, and people join or cancel whenever they like. The analogy breaks down on timing: a paper arrives later, while a plain in-process observer is called synchronously, inside the publisher's own method call.

An online store has a "notify me when back in stock" button. The first implementation puts an email call inside `Inventory.restock()`. Then mobile wants a push notification, the data team wants an analytics event, and the recommendations service wants to boost the product. Each request edits the inventory class, which now imports email, push, and analytics code it has no business knowing about. Observer flips the dependency: interested parties subscribe, and inventory just announces.

## The idea

### Intent

Observer defines a **one-to-many dependency**: when the subject's state changes, every registered observer is told. The subject knows only an interface, never concrete classes, so you can add or remove listeners without touching it. The direction of knowledge is the point: the thing that changes knows nothing about the things that react.

### Problem signals

- "When X happens, also do Y" keeps growing, and each Y lives in a different module.
- The class that changes should not depend on the classes that react (inventory should not import the email library).
- Listeners come and go at runtime: a user turns alerts off, a screen closes, a plugin is loaded.
- You catch yourself writing a long list of calls at the end of a method, each to an unrelated service.

### Participants and roles

| Participant | Role | In the stock example |
|---|---|---|
| **Subject** (publisher) | Holds state and the list of observers; offers subscribe/unsubscribe; notifies | `Inventory` |
| **Observer** (interface) | The callback contract | `StockListener.onRestock(sku, available)` |
| **Concrete observers** | React in their own way | `EmailAlert`, `AnalyticsCounter`, a push lambda |
| **Client** | Wires observers to subjects | `main`, or a framework |

### Variants

- **Push vs pull.** In push style the subject sends the data observers need (`onRestock(sku, available)`). In pull style it sends only "I changed" plus a reference, and observers query what they need. Push keeps observers decoupled from the subject's getters; pull avoids sending data nobody wants. A small immutable event object (`BidEvent`, `PropertyChangeEvent`) is the common middle ground.
- **Synchronous vs asynchronous.** Synchronous observers run on the caller's thread, in the same call. Asynchronous delivery hands each event to an executor or queue, so a slow observer cannot block the subject, at the cost of ordering and error-handling complexity.
- **Typed listeners vs generic events.** One interface per event (`StockListener`) is type-safe and explicit. A generic `EventBus` with `publish(Object event)` is flexible but hides who listens to what.
- **Direct Observer vs publish-subscribe.** In classic Observer the subscriber registers with the subject itself. In pub-sub a broker or event bus sits in between, so publishers and subscribers do not know each other at all; across processes this becomes Kafka topics or a message queue.
- **Reactive streams.** Adds back-pressure: the subscriber tells the publisher how many items it can take, as in the Reactive Streams interfaces (libraries such as RxJava on Java 8; the JDK added them as `java.util.concurrent.Flow` in Java 9).

> **Key insight:** Observer trades an explicit call chain for an implicit one. You gain freedom to add reactions without editing the subject, but reading `restock()` no longer tells you that an email gets sent. Budget for logging and clear naming to compensate.

### Confusable patterns

- **Observer vs [Mediator](#mediator):** an observer subject broadcasts to anyone listening and does not coordinate them. A mediator *knows* its colleagues and contains the rules for how they interact ("when the date picker changes, disable the time-slot list"). A mediator often uses observer-style notifications internally, but its purpose is coordination, not broadcast.
- **Observer vs [Chain of Responsibility](#chain-of-responsibility):** Observer notifies *all* listeners; a chain passes a request along until *one* handler deals with it (or each decides whether to continue).
- **Observer vs [Command](#command):** a command is a request object sent to be executed; an observer event is a fact ("stock arrived") announced to whoever cares. Listeners can decide to ignore an event; nobody should ignore a command.

## How it works in code

### Before: the subject calls every consumer directly

```java
class EmailService {
    void send(String to, String msg) { System.out.println("EMAIL to " + to + ": " + msg); }
}

class PushService {
    void push(String user, String msg) { System.out.println("PUSH to " + user + ": " + msg); }
}

class Inventory {
    // Inventory is welded to every consumer of its events
    private final EmailService email = new EmailService();
    private final PushService push = new PushService();
    private int stock = 0;

    void restock(String sku, int qty) {
        stock += qty;
        email.send("asha@example.com", sku + " is back (" + stock + " left)");
        push.push("ravi", sku + " is back");
        // Want analytics too? Edit this class again.
    }
}

public class Main {
    public static void main(String[] args) {
        new Inventory().restock("HEADPHONES-X", 5);
    }
}
```

```output
EMAIL to asha@example.com: HEADPHONES-X is back (5 left)
PUSH to ravi: HEADPHONES-X is back
```

`Inventory` creates and calls `EmailService` and `PushService` itself. It cannot be reused without them, cannot be tested without them, and every new consumer is a change here.

### After: consumers subscribe to the subject

```java
import java.util.ArrayList;
import java.util.List;

// Observer contract
interface StockListener {
    void onRestock(String sku, int available);
}

// Subject: owns the state, knows only the interface
class Inventory {
    private final List<StockListener> listeners = new ArrayList<>();
    private int stock = 0;

    void subscribe(StockListener l) { listeners.add(l); }
    void unsubscribe(StockListener l) { listeners.remove(l); }

    void restock(String sku, int qty) {
        boolean wasEmpty = stock == 0;
        stock += qty;
        if (wasEmpty) {
            // copy so a listener may unsubscribe while we notify
            for (StockListener l : new ArrayList<>(listeners)) {
                l.onRestock(sku, stock);
            }
        }
    }

    void sell(int qty) { stock -= qty; }
}

class EmailAlert implements StockListener {
    private final String to;
    EmailAlert(String to) { this.to = to; }
    public void onRestock(String sku, int available) {
        System.out.println("EMAIL " + to + ": " + sku + " is back (" + available + " left)");
    }
}

class AnalyticsCounter implements StockListener {
    int events = 0;
    public void onRestock(String sku, int available) { events++; }
}

public class Main {
    public static void main(String[] args) {
        Inventory inventory = new Inventory();
        EmailAlert asha = new EmailAlert("asha@example.com");
        AnalyticsCounter analytics = new AnalyticsCounter();

        inventory.subscribe(asha);
        inventory.subscribe(analytics);
        inventory.subscribe((sku, n) -> System.out.println("PUSH ravi: " + sku + " is back"));

        inventory.restock("HEADPHONES-X", 5);   // notifies all three
        inventory.restock("HEADPHONES-X", 3);   // not empty before: no alert

        inventory.sell(8);
        inventory.unsubscribe(asha);
        inventory.restock("HEADPHONES-X", 2);   // asha no longer notified

        System.out.println("analytics events = " + analytics.events);
    }
}
```

```output
EMAIL asha@example.com: HEADPHONES-X is back (5 left)
PUSH ravi: HEADPHONES-X is back
PUSH ravi: HEADPHONES-X is back
analytics events = 2
```

The third restock prints only the push line because `asha` unsubscribed, and the second restock printed nothing because the stock was not empty before it. The rule "only alert on back-in-stock" lives in the subject; *what* to do about it lives in observers.

> **Watch out:** `new ArrayList<>(listeners)` in the notify loop is not decoration. If an observer unsubscribes itself during notification, iterating the live `ArrayList` throws `ConcurrentModificationException`. For subjects used from several threads, use `CopyOnWriteArrayList`, which is designed for "read often, modify rarely" lists like listener registries.

### Design decisions an interviewer may probe

- **Failure isolation:** the loop above lets one observer's exception stop the rest. Production code wraps each call in `try/catch` and logs, as the practice solution below does.
- **Ordering:** most implementations promise no order. If observer B needs A's result, they are not independent, and a pipeline or chain fits better.
- **Memory leaks:** a subject holds strong references to observers. Long-lived subjects with short-lived observers (UI screens) must unsubscribe, or those screens are never garbage-collected. This is the "lapsed listener" problem.
- **Notify after state is consistent:** update fields first, then notify, so observers never see half-applied changes.

> **Interview tip:** When you add Observer in an interview, say in one sentence whether callbacks are synchronous and what happens if one throws. That single sentence signals you have run this in production.

## Diagram

```mermaid
classDiagram
    class Inventory {
        -List~StockListener~ listeners
        -int stock
        ~subscribe(StockListener l)
        ~unsubscribe(StockListener l)
        ~restock(String sku, int qty)
        ~sell(int qty)
    }
    class StockListener {
        <<interface>>
        +onRestock(String sku, int available)
    }
    class EmailAlert {
        -String to
        +onRestock(String sku, int available)
    }
    class AnalyticsCounter {
        ~int events
        +onRestock(String sku, int available)
    }
    Inventory --> "*" StockListener : notifies
    StockListener <|.. EmailAlert
    StockListener <|.. AnalyticsCounter
```

`Inventory` holds a list of `StockListener` references and calls the same method on each; the push notification in `main` is a third implementation written as a lambda.

## When to use it and when not to

| Use Observer when | Avoid it when |
|---|---|
| Several independent parties react to one change | There is exactly one consumer that will not change; a direct call is clearer |
| The publisher must not depend on the consumers' modules | Reactions must run in a strict order with results passed along |
| Subscribers are added and removed at runtime | You need guaranteed delivery across processes; use a durable message broker |
| You want to add reactions without editing the event source | Event cascades (observer updates subject, which notifies again) would be hard to trace |

Trade-off in concrete terms: the inventory class goes from importing three services to importing none, and adding a fourth reaction touches zero existing files. The price is that the behaviour of `restock()` is now spread across every registered listener, which you only see at runtime or by searching for implementations.

## Real-world usage

- `java.beans.PropertyChangeSupport` and `java.beans.PropertyChangeListener` implement Observer for bean properties, carrying a `PropertyChangeEvent` with the old and new values.
- Swing and AWT listener interfaces such as `ActionListener` and `MouseListener` are observers registered on components with `addActionListener` and similar methods.
- `java.util.logging.Logger` notifies every attached `Handler` (console, file, socket) of each published `LogRecord`; handlers are added and removed with `addHandler` and `removeHandler`, and the logger never knows what they do with the record.
- `java.util.prefs.Preferences.addPreferenceChangeListener` registers observers that receive a `PreferenceChangeEvent` whenever a stored preference changes.
- `java.util.Observer` and `java.util.Observable` exist in Java 8 but are a weak foundation (a class you must extend, unspecified notification order); they were deprecated in Java 9.

## In an LLD interview

- **Notification service:** an `OrderService` publishes `OrderPlaced`; `EmailNotifier`, `SmsNotifier`, and `PushNotifier` subscribe. Adding WhatsApp is a new observer, not an edit to order code.
- **Stock or price alerts, auction systems:** a `Stock` or `Auction` subject notifies `Investor` or `Bidder` observers when the price or highest bid changes.
- **Cab booking and food delivery:** a `Ride` or `Order` notifies the rider app, driver app, and ETA tracker on status changes. Combine with [State](#state): the state transition happens, then observers are told.
- **Elevator:** floor displays observe the `Elevator` to show its current floor and direction.

**What to say:** "Order placement shouldn't know about email or SMS, so `OrderService` exposes `subscribe` and holds a list of `OrderListener`s. When an order is placed I update state first, then notify each listener with an immutable `OrderEvent`. I'll catch exceptions per listener so one failing channel doesn't block the others, and in production I'd dispatch to an executor or a queue so a slow SMS gateway doesn't slow checkout."

**Red flags interviewers notice:**

- The subject still holding typed references to `EmailService` and `SmsService` "for convenience".
- No answer to "what if a listener throws or is slow?".
- Using `java.util.Observable` in new code.
- Observers that call back into the subject and trigger another round of notifications.

## Common mistakes

- **Never unsubscribing.** Subjects keep observers alive; forgotten listeners leak memory and keep firing on screens that are already closed. Fix: unsubscribe in the observer's close/dispose path, or tie the subscription to a lifecycle.
- **Letting one observer's exception break the loop.** Fix: wrap each callback in `try/catch` and log, so a bug in analytics does not stop the email.
- **Modifying the listener list while iterating it.** Fix: iterate a snapshot (`new ArrayList<>(listeners)`) or use `CopyOnWriteArrayList`.
- **Notifying before the state is consistent.** Observers read half-updated data. Fix: finish the change, then notify.
- **Doing heavy work inside a synchronous callback.** Sending an email inline turns a fast `restock()` into a slow network call. Fix: queue the work or dispatch to an executor.
- **Observers that update the subject**, causing a notification loop. Fix: make events facts, not triggers, and guard against re-entrant notification.

## Interview questions

**Q: What problem does Observer solve?**
It removes the dependency from the thing that changes to the things that react. The subject depends only on a listener interface, so new reactions are new observer classes and the subject's code stays the same. That keeps modules like inventory free of email or analytics code.

**Q: Push vs pull model: which would you pick?**
Push sends the relevant data with the notification, which keeps observers simple and decoupled from the subject's getters. Pull sends a minimal "changed" signal and lets observers fetch what they need, useful when different observers need different, expensive data. I default to push with a small immutable event object.

**Q: How do you make Observer thread-safe?**
Use a thread-safe listener list such as `CopyOnWriteArrayList`, so registration and notification can happen concurrently without `ConcurrentModificationException`. Decide whether callbacks run on the publisher's thread or are dispatched to an executor. Make the event data immutable so observers on other threads cannot see it change.

**Q: Why was `java.util.Observable` deprecated?**
It is a class, so your subject has to extend it and loses its one superclass slot. Its Javadoc says the event model is too limited, the notification order is unspecified, and state changes do not correspond one-to-one with notifications. It points to `java.beans`, the `java.util.concurrent` data structures, and the `Flow` API instead.

**Q: How is Observer different from Mediator?**
Observer broadcasts a change to whoever subscribed, and the subject has no idea what they will do. Mediator centralizes the interaction rules among a known set of colleagues so they do not refer to each other. A mediator may use observer notifications internally.

**Q: How is Observer different from publish-subscribe through a message broker?**
In Observer the subscriber registers with the subject directly, in the same process, and is usually called synchronously. With a broker such as Kafka, publishers and subscribers only know a topic, delivery is asynchronous, and the broker can persist messages so a subscriber that was down can catch up. The broker adds durability and decoupling in time, at the cost of infrastructure and eventual consistency.

**Q: Follow-up: what happens if an observer is slow?**
In a synchronous implementation it blocks the subject and every observer after it. Fixes include dispatching to an executor, using a queue, or moving to a reactive or broker-based setup with back-pressure. You then have to handle ordering and failure explicitly, because the subject's method returns before observers finish.

**Q: Follow-up: an observer throws an exception halfway through notification. What should happen?**
The subject's state change has already happened and should not be rolled back because a listener failed; listeners react to facts. Catch exceptions per listener, log them, and continue with the rest. If a reaction must be guaranteed, such as sending an invoice, make it durable with an outbox table or a queue and retries rather than relying on an in-memory callback.

**Q: Follow-up: how do you avoid memory leaks when UI screens subscribe to a long-lived model?**
Unsubscribe when the screen closes, ideally in one lifecycle hook so it cannot be forgotten. Some frameworks return a subscription handle (`AutoCloseable` or `Disposable`) that you close. Weak references to listeners are another option, but they can let a listener vanish unexpectedly if nothing else holds it, such as a lambda.

## Practice

Design the bid notification part of an online auction. When a bid higher than the current highest is placed, every subscribed bidder except the one who placed it should see the new amount. A failing listener (an audit service that is down) must not stop other bidders from being notified. Bidders can unsubscribe, and once the auction is closed no bids are accepted and all subscriptions are dropped.

**Hint:** Update the highest bid before notifying, pass an immutable `BidEvent` object, and wrap each callback in `try/catch`.

<details>
<summary>Show solution</summary>

`Auction` is the subject and holds a `CopyOnWriteArrayList` of `AuctionListener`s so subscribe and unsubscribe are safe even during notification. It validates and updates state first, then pushes a `BidEvent` to each listener, isolating failures. `Bidder` filters out its own bids, so that rule lives with the observer that cares about it.

```java
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

final class BidEvent {
    private final String item, bidder;
    private final int amount;
    BidEvent(String item, String bidder, int amount) { this.item = item; this.bidder = bidder; this.amount = amount; }
    String item() { return item; }
    String bidder() { return bidder; }
    int amount() { return amount; }
}

interface AuctionListener {
    void onBid(BidEvent event);
}

class Auction {
    private final String item;
    private final List<AuctionListener> listeners = new CopyOnWriteArrayList<>();
    private int highest = 0;
    private boolean open = true;

    Auction(String item) { this.item = item; }

    void subscribe(AuctionListener l) { listeners.add(l); }
    void unsubscribe(AuctionListener l) { listeners.remove(l); }

    boolean placeBid(String bidder, int amount) {
        if (!open || amount <= highest) return false;
        highest = amount;                      // update state first
        BidEvent event = new BidEvent(item, bidder, amount);
        for (AuctionListener l : listeners) {  // then notify
            try {
                l.onBid(event);
            } catch (RuntimeException e) {
                System.out.println("  [listener failed: " + e.getMessage() + "]");
            }
        }
        return true;
    }

    void close() { open = false; listeners.clear(); }
}

class Bidder implements AuctionListener {
    private final String name;
    Bidder(String name) { this.name = name; }
    String name() { return name; }
    public void onBid(BidEvent e) {
        if (!e.bidder().equals(name)) {
            System.out.println("  " + name + " sees " + e.bidder() + " bid " + e.amount());
        }
    }
}

public class Main {
    public static void main(String[] args) {
        Auction auction = new Auction("Vintage Watch");
        Bidder asha = new Bidder("asha");
        Bidder ravi = new Bidder("ravi");
        Bidder meera = new Bidder("meera");
        auction.subscribe(asha);
        auction.subscribe(ravi);
        auction.subscribe(meera);
        auction.subscribe(e -> { throw new IllegalStateException("audit service down"); });

        System.out.println("asha bids 100: " + auction.placeBid(asha.name(), 100));
        System.out.println("ravi bids 90: " + auction.placeBid(ravi.name(), 90));
        auction.unsubscribe(meera);
        System.out.println("ravi bids 120: " + auction.placeBid(ravi.name(), 120));
        auction.close();
        System.out.println("asha bids 150: " + auction.placeBid(asha.name(), 150));
    }
}
```

```output
  ravi sees asha bid 100
  meera sees asha bid 100
  [listener failed: audit service down]
asha bids 100: true
ravi bids 90: false
  asha sees ravi bid 120
  [listener failed: audit service down]
ravi bids 120: true
asha bids 150: false
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | One-to-many change notification; subject knows only an interface |
| Participants | Subject, observer interface, concrete observers, client |
| Signal | "When X happens also do Y, Z..." growing over time |
| Variants | Push/pull, sync/async, typed listener/event bus, reactive with back-pressure |
| Safety | Snapshot or `CopyOnWriteArrayList`; `try/catch` per listener; notify after state is consistent |
| Leak risk | Unsubscribe short-lived observers |
| JDK | `PropertyChangeListener`, AWT/Swing listeners, logging `Handler`s; avoid `Observable` |
| Vs Mediator | Broadcast vs coordination |

## Quiz

```quiz
[
  {"q": "What does the subject depend on in the Observer pattern?", "options": ["Every concrete observer class", "Only the observer interface", "A database of subscribers", "The client that created it"], "answer": 1, "why": "Depending only on the interface lets you add observers without changing the subject."},
  {"q": "Why iterate over a copy of the listener list when notifying?", "options": ["Copies are faster than ArrayList", "To sort observers by priority", "So an observer can unsubscribe during notification without a ConcurrentModificationException", "Because Java forbids iterating fields"], "answer": 2, "why": "Modifying an ArrayList while iterating it with for-each fails fast."},
  {"q": "Which JDK type has been deprecated since Java 9?", "options": ["java.util.Observable", "java.beans.PropertyChangeListener", "java.util.concurrent.Flow", "java.util.EventListener"], "answer": 0, "why": "Observable was deprecated because its class-based, limited event model and unspecified ordering made it a poor foundation."},
  {"q": "Which JDK class can a subject hold to manage its PropertyChangeListeners and fire events carrying old and new values?", "options": ["java.util.EventObject", "java.beans.PropertyChangeSupport", "java.util.concurrent.Phaser", "java.lang.ref.WeakReference"], "answer": 1, "why": "PropertyChangeSupport keeps the listener list and builds a PropertyChangeEvent with the property name, old value and new value."},
  {"q": "An SMS observer is slow and checkout latency spikes. Which fix best keeps Observer's decoupling?", "options": ["Call the SMS gateway directly from OrderService", "Remove the other observers", "Make OrderService extend Observable", "Dispatch notifications to an executor or queue so the subject returns immediately"], "answer": 3, "why": "Asynchronous delivery stops one slow listener from blocking the publisher and other listeners."}
]
```
