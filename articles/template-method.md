---
title: Template Method
importance: Medium
minutes: 16
summary: Fix the skeleton of an algorithm in a base class and let subclasses fill in only the steps that vary, using abstract steps and optional hooks.
---

> **In one line:** Template Method defines the fixed order of an algorithm's steps in a base-class method and lets subclasses override only the specific steps that differ.

> **Analogy:** A franchise restaurant hands every outlet the same recipe card: prep, cook, plate, inspect, serve, always in that order, and the inspection step is not optional. Each outlet chooses only the local parts, such as which spice blend or which side dish. The analogy breaks down because a real manager can quietly skip a step, while in Java a `final` template method makes skipping impossible.

A warehouse system imports stock counts from suppliers. One supplier sends CSV with a header row, another sends fixed-width text, and a third sends fixed-width text but treats zero quantities as errors. Each importer was written separately, so each has its own loop, its own validation, its own counting of good and bad rows, and its own summary line. When the business adds "reject negative quantities everywhere", someone has to find and fix every copy, and one gets missed. Template Method keeps the shared flow in one place and lets each format describe only what is different.

## The idea

### Intent

The Gang of Four (GoF) intent: define the skeleton of an algorithm in an operation, deferring some steps to subclasses, so subclasses can redefine certain steps without changing the algorithm's structure. The base class owns a **template method**, normally `final`, that calls a sequence of steps. Some steps are implemented in the base class, some are abstract (subclasses must supply them), and some are **hooks** (subclasses may override them; the base class provides a sensible default).

### Problem signals

- Several classes run the same steps in the same order and differ in one or two steps.
- You keep fixing the same bug in several copies of a loop.
- An invariant step (validation, auditing, closing a resource, releasing a lock) must always run and must not be skippable by a variant.
- You are writing a framework or base class and want to offer "extension points" with a defined lifecycle.

### Participants

| Participant | Role | In the importer example |
|---|---|---|
| **Abstract class** | Defines the template method and the step signatures | `StockImporter` |
| **Template method** | Fixed sequence of steps; `final` so it cannot be reordered | `importLines()` |
| **Primitive (abstract) operations** | Steps every subclass must implement | `parse()`, `formatName()` |
| **Hooks** | Optional overrides with defaults | `hasHeader()`, `isValid()` |
| **Invariant steps** | Private or final steps the base class always runs | `save()` |
| **Concrete classes** | Fill in the varying steps | `CsvStockImporter`, `FixedWidthStockImporter`, `WarehouseFeedImporter` |

This is the "Hollywood principle" in miniature: "don't call us, we'll call you". The base class calls the subclass, not the other way round. The same idea at framework scale is [Inversion of Control (IoC)](#inversion-of-control-ioc).

> **Key insight:** The value of Template Method is not code reuse alone; it is *control of the order*. A helper method also reuses code, but only a final template guarantees that validation runs before saving and that cleanup always happens.

### Variants

- **Classic inheritance form:** abstract base class, `final` template, `protected` steps. This is what the GoF describe and what the code below uses.
- **Hooks as "pre/post" callbacks:** empty methods like `beforeImport()` and `afterImport()` that subclasses may fill. Many frameworks expose lifecycle hooks this way.
- **Callback (functional) form:** the template is a concrete method that takes the varying step as a lambda or interface, for example `importLines(lines, parser)`. A hand-written JDBC helper works like this: its `query(sql, rowMapper)` method owns getting the `Connection`, executing the `PreparedStatement`, closing resources and translating `SQLException`, and you pass a `RowMapper` lambda that turns one `ResultSet` row into an object. This keeps the fixed-skeleton benefit while replacing inheritance with composition, so it sits between Template Method and [Strategy](#strategy).
- **Default-method form:** a Java interface can have a `default` method that calls abstract interface methods. That is a template method without a base class, though it cannot be `final` and cannot hold state.

> **Watch out:** Never call overridable steps from the base class constructor. The base constructor runs before the subclass's field initializers, so an overridden `maxLength()` that reads a subclass field sees `0` or `null`. Call the template from a normal method after construction.

### Confusable patterns

- **Template Method vs [Strategy](#strategy):** Template Method varies *parts* of an algorithm through *inheritance*, fixed at compile time per subclass. Strategy replaces the *whole* algorithm through *composition*, swappable at runtime. A template method can call a strategy for one step to get both.
- **Template Method vs [Factory Method](#factory-method):** a factory method is often one step inside a template method, the step that *creates* an object. Factory Method is about which class gets instantiated; Template Method is about the order of a whole process.
- **Template Method vs [Decorator](#decorator):** both add behaviour around a core step, but Decorator wraps an object at runtime and can be stacked, while Template Method fixes the "around" logic in one base class.

## How it works in code

### Before: the same flow copied per format

```java
import java.util.Arrays;
import java.util.List;

class CsvStockImporter {
    void importLines(List<String> lines) {
        int ok = 0, bad = 0;
        for (String line : lines.subList(1, lines.size())) {     // skip header
            String[] p = line.split(",");
            if (p.length != 2 || Integer.parseInt(p[1].trim()) < 0) { bad++; continue; }
            System.out.println("saved " + p[0].trim() + " x" + p[1].trim());
            ok++;
        }
        System.out.println("CSV done: " + ok + " ok, " + bad + " rejected");
    }
}

class FixedWidthStockImporter {
    // Same loop, same counting, same validation, same summary: copy-pasted
    void importLines(List<String> lines) {
        int ok = 0, bad = 0;
        for (String line : lines) {
            String sku = line.substring(0, 8).trim();
            int qty = Integer.parseInt(line.substring(8).trim());
            if (qty < 0) { bad++; continue; }
            System.out.println("saved " + sku + " x" + qty);
            ok++;
        }
        System.out.println("Fixed-width done: " + ok + " ok, " + bad + " rejected");
    }
}

public class Main {
    public static void main(String[] args) {
        new CsvStockImporter().importLines(Arrays.asList("sku,qty", "PEN-01, 40", "INK-07, -3"));
        new FixedWidthStockImporter().importLines(Arrays.asList("PAD-22     15", "CLIP-9      0"));
    }
}
```

```output
saved PEN-01 x40
CSV done: 1 ok, 1 rejected
saved PAD-22 x15
saved CLIP-9 x0
Fixed-width done: 2 ok, 0 rejected
```

The two classes duplicate the loop, counting, validation, saving, and summary. Each copy will drift: a rule added to one (say, "count malformed rows as rejected") has to be remembered in the other, and there is no single place to add a stricter rule for one supplier.

### After: one skeleton, small overrides

```java
import java.util.Arrays;
import java.util.List;

final class StockRow {
    private final String sku;
    private final int qty;
    StockRow(String sku, int qty) { this.sku = sku; this.qty = qty; }
    String sku() { return sku; }
    int qty() { return qty; }
}

abstract class StockImporter {
    // The template method: fixed skeleton, final so subclasses cannot reorder it
    public final void importLines(List<String> lines) {
        int ok = 0, bad = 0;
        List<String> body = hasHeader() ? lines.subList(1, lines.size()) : lines;
        for (String line : body) {
            StockRow row = parse(line);                 // varying step
            if (row == null || !isValid(row)) { bad++; continue; }
            save(row);
            ok++;
        }
        System.out.println(formatName() + " done: " + ok + " ok, " + bad + " rejected");
    }

    protected abstract StockRow parse(String line);     // must override
    protected abstract String formatName();

    protected boolean hasHeader() { return false; }     // hook: optional override
    protected boolean isValid(StockRow r) { return r.qty() >= 0; }

    private void save(StockRow r) { System.out.println("saved " + r.sku() + " x" + r.qty()); }
}

class CsvStockImporter extends StockImporter {
    protected boolean hasHeader() { return true; }
    protected String formatName() { return "CSV"; }
    protected StockRow parse(String line) {
        String[] p = line.split(",");
        return p.length == 2 ? new StockRow(p[0].trim(), Integer.parseInt(p[1].trim())) : null;
    }
}

class FixedWidthStockImporter extends StockImporter {
    protected String formatName() { return "Fixed-width"; }
    protected StockRow parse(String line) {
        return new StockRow(line.substring(0, 8).trim(), Integer.parseInt(line.substring(8).trim()));
    }
}

class WarehouseFeedImporter extends FixedWidthStockImporter {
    protected String formatName() { return "Warehouse"; }
    protected boolean isValid(StockRow r) { return r.qty() > 0; }   // stricter rule
}

public class Main {
    public static void main(String[] args) {
        new CsvStockImporter().importLines(Arrays.asList("sku,qty", "PEN-01, 40", "INK-07, -3", "broken"));
        new FixedWidthStockImporter().importLines(Arrays.asList("PAD-22     15", "CLIP-9      0"));
        new WarehouseFeedImporter().importLines(Arrays.asList("PAD-22     15", "CLIP-9      0"));
    }
}
```

```output
saved PEN-01 x40
CSV done: 1 ok, 2 rejected
saved PAD-22 x15
saved CLIP-9 x0
Fixed-width done: 2 ok, 0 rejected
saved PAD-22 x15
Warehouse done: 1 ok, 1 rejected
```

The CSV run now reports 2 rejected: the negative quantity and the malformed `broken` row, because `parse()` returns `null` and the skeleton treats that uniformly. `WarehouseFeedImporter` reuses fixed-width parsing and overrides just one hook, `isValid()`, to reject zero. `save()` is `private` and `importLines()` is `final`, so no subclass can skip saving or reorder the steps.

### Abstract step or hook?

- Make a step **abstract** when there is no reasonable default and every subclass must think about it (`parse`).
- Make it a **hook** when most subclasses are happy with the default (`hasHeader()` returning `false`).
- Keep hooks few. Every hook is a promise about the base class's internals that you cannot easily take back.

> **Interview tip:** When you sketch a template method on the whiteboard, write the word `final` and mark steps `protected`. Interviewers often ask "what stops a subclass from skipping validation?", and pointing at those two keywords is the complete answer.

## Diagram

```mermaid
classDiagram
    class StockImporter {
        <<abstract>>
        +importLines(List lines)
        #parse(String line) StockRow
        #formatName() String
        #hasHeader() boolean
        #isValid(StockRow r) boolean
        -save(StockRow r)
    }
    class CsvStockImporter {
        #parse(String line) StockRow
        #formatName() String
        #hasHeader() boolean
    }
    class FixedWidthStockImporter {
        #parse(String line) StockRow
        #formatName() String
    }
    class WarehouseFeedImporter {
        #formatName() String
        #isValid(StockRow r) boolean
    }
    StockImporter <|-- CsvStockImporter
    StockImporter <|-- FixedWidthStockImporter
    FixedWidthStockImporter <|-- WarehouseFeedImporter
```

The base class owns the public skeleton and the private save step, while subclasses override only protected steps and hooks.

## When to use it and when not to

| Use Template Method when | Avoid it when |
|---|---|
| Several variants share a fixed sequence and differ in a few steps | Variants need to be swapped at runtime; use Strategy |
| An invariant step must always run (validation, audit, cleanup) | The steps vary independently in many combinations; inheritance explodes |
| You control the base class and the variants are few | Subclasses would need to override most steps; there is no real shared skeleton |
| You are writing a framework extension point with a clear lifecycle | You cannot make the template `final` and stop overriding of the flow |

Concrete trade-off: it uses inheritance, so subclasses are tightly coupled to the base class, and you get one axis of variation per hierarchy. Two formats times two validation rules already needs four subclasses (`CsvStrict`, `CsvLenient`, `FixedStrict`, `FixedLenient`). At that point move validation into a strategy that the template calls. See [Inheritance vs Composition (when to use what)](#inheritance-vs-composition-when-to-use-what).

## Real-world usage

- **`java.io.InputStream`:** subclasses implement the abstract `read()` for one byte, and the base class's `read(byte[], int, int)` is built on top of it (subclasses usually override it too for speed).
- **`java.util.AbstractList`:** implement `get(int)` and `size()`, and you inherit working `iterator()`, `indexOf()`, `contains()`, `equals()` and `hashCode()`.
- **`javax.swing.JComponent.paint()`:** a fixed painting sequence that calls `paintComponent()`, then `paintBorder()`, then `paintChildren()`; custom components override `paintComponent()` and leave the order alone.
- **`java.util.concurrent.locks.AbstractQueuedSynchronizer`:** implements queuing and blocking, while you override `tryAcquire()` and `tryRelease()` (or the shared variants) to define what "acquire" means. `ReentrantLock` and `Semaphore` are built this way.
- **`java.util.concurrent.ThreadPoolExecutor`:** each worker runs a task through a fixed sequence and calls the empty hook methods `beforeExecute()` and `afterExecute()` around it (plus `terminated()` at shutdown), so a subclass can add timing or logging without touching the run loop.

## In an LLD interview

- **Notification service:** a `NotificationSender` base class with a final `send()` that validates the recipient, formats, enforces length limits, delivers and audits. `EmailSender`, `SmsSender` and `PushSender` override only `deliver()` and formatting hooks.
- **Payment processing (ATM, food delivery checkout):** `PaymentProcessor.pay()` runs validate, authorize, capture, record receipt. `CardPayment` and `UpiPayment` implement `authorize()` and `capture()`; receipt recording cannot be skipped.
- **Report or file exporters (Splitwise statements, library reports):** `export()` fetches data, builds rows, writes a header, writes rows, and closes the file; `CsvExporter` and `PdfExporter` supply the format steps.
- **Board games (chess, snakes and ladders):** a `Game.play()` loop of `initialize()`, then `makeMove()` until `isOver()`, then `printWinner()`.

**What to say:** "All these variants follow the same steps in the same order, and some steps must always run, so I'll put the skeleton in an abstract base class with a final template method. The steps that vary are protected abstract methods, and optional customizations are hooks with defaults. If I later need to mix variations independently or pick one at runtime, I'd move that step into a strategy the template calls instead of adding more subclasses."

**Red flags interviewers notice:**

- A template method that is not `final`, or steps that are `public` so callers can run them out of order.
- Subclasses overriding the template and calling `super` to "patch" the order.
- A hierarchy exploding into combination classes because two independent axes were both put into inheritance.
- Overridable methods called from the base constructor.

## Common mistakes

- **Not making the template method `final`**, so a subclass overrides it and silently skips validation or cleanup. Fix: mark it `final`.
- **Too many hooks.** A base class with ten hooks is hard to reason about and freezes its internals. Fix: keep two or three, and move bigger variations into a strategy.
- **Calling overridable methods from the constructor**, when the subclass's fields are not initialized yet. Fix: run the template from a normal method.
- **Subclasses calling `super` in the wrong order** to "fix" the flow. Fix: if subclasses need to control order, redesign the skeleton or add a hook at that point.
- **Exposing steps as `public`.** Fix: make steps `protected` (or package-private) so clients call only the template method.
- **Deep hierarchies** where a step is overridden at three levels and nobody can tell which version runs. Fix: keep the hierarchy one or two levels deep.

## Interview questions

**Q: What is a hook in Template Method?**
A hook is a step with a default implementation in the base class that subclasses may override. It gives optional customization points, such as `hasHeader()` returning `false` by default. Abstract steps, in contrast, must be implemented by every concrete class.

**Q: Why should the template method be `final`?**
The value of the pattern is that the order of steps and the invariant steps are guaranteed. If a subclass can override the template itself, it can skip validation, saving, or cleanup. Making it `final` enforces the skeleton.

**Q: When would you choose Strategy over Template Method?**
When the variation must be chosen at runtime, when there are several independent axes of variation, or when you want to avoid inheritance coupling. Strategy also makes the varying part easy to test alone. Template Method is fine for a small, stable family with one axis of variation.

**Q: Can you name Template Method uses in the JDK?**
`AbstractList` builds most list operations on `get()` and `size()`. `InputStream` builds bulk reads on the abstract single-byte `read()`. `AbstractQueuedSynchronizer` calls your `tryAcquire()` and `tryRelease()` from its fixed queuing algorithm.

**Q: How is Template Method related to Inversion of Control?**
The base class calls the subclass's methods at the right time, so control flows from the general code to the specific code. Frameworks apply the same principle at a larger scale, calling your controllers, tests, or jobs at points of their lifecycle.

**Q: Can you implement Template Method without inheritance?**
Yes, with the callback form: the template is a concrete method that takes the varying steps as functional interfaces. A JDBC helper whose `query(sql, rowMapper)` method owns connection handling and takes a `RowMapper` lambda per row is the standard example. You keep the fixed skeleton and gain runtime flexibility, at the cost of the steps no longer having access to protected state.

**Q: Follow-up: a subclass overrides `maxLength()` to return a field set in its constructor, but the base constructor calls `send()`. What happens?**
The base constructor runs before the subclass's fields are assigned, so `maxLength()` returns `0` and the code may throw or truncate everything. This is why overridable methods must not be called during construction. Move the call out of the constructor.

**Q: Follow-up: now you need CSV and fixed-width formats, each with strict and lenient validation. How do you avoid four subclasses?**
Keep the format as the inheritance axis and turn validation into a `RowValidator` strategy passed to the importer's constructor. The template calls `validator.isValid(row)` at the same point it used to call the hook. That gives two subclasses plus two small validators instead of four combination classes.

**Q: Follow-up: is a Java interface with a `default` method that calls abstract methods a template method?**
Structurally yes, and it is useful for small cases. But a default method cannot be `final`, so implementers can override the skeleton, and interfaces cannot hold the state that many templates need. Use an abstract class when the guarantee of order matters.

## Practice

Design the notification module of an e-commerce app. Every notification must reject an empty recipient, format the message, enforce a channel-specific length limit, deliver it, and record an audit line, always in that order. Email adds a greeting and signature; SMS is limited to 30 characters and truncates with `...`. Show one email, one long SMS and one rejected SMS, then print the audit log.

**Hint:** Make `send()` final, keep the audit write inside it, and expose `format()` and `maxLength()` as hooks with defaults.

<details>
<summary>Show solution</summary>

`NotificationSender.send()` is the final template. `channel()` and `deliver()` are abstract because every channel must define them; `format()` and `maxLength()` are hooks. The audit line is written by the base class, so no channel can forget it.

```java
import java.util.ArrayList;
import java.util.List;

abstract class NotificationSender {
    private final List<String> auditLog;
    NotificationSender(List<String> auditLog) { this.auditLog = auditLog; }

    // Template method: validate -> format -> trim -> deliver -> audit
    public final boolean send(String userId, String message) {
        if (userId == null || userId.trim().isEmpty()) {
            auditLog.add(channel() + " REJECTED: no recipient");
            return false;
        }
        String body = format(message);
        if (body.length() > maxLength()) {
            body = body.substring(0, maxLength() - 3) + "...";
        }
        deliver(userId, body);
        auditLog.add(channel() + " SENT to " + userId);
        return true;
    }

    protected abstract String channel();
    protected abstract void deliver(String userId, String body);

    protected String format(String message) { return message; }   // hook
    protected int maxLength() { return 200; }                      // hook
}

class EmailSender extends NotificationSender {
    EmailSender(List<String> log) { super(log); }
    protected String channel() { return "EMAIL"; }
    protected String format(String m) { return "Hi there,\n  " + m + "\n  - Team ShopKart"; }
    protected void deliver(String userId, String body) {
        System.out.println("email to " + userId + ":\n  " + body);
    }
}

class SmsSender extends NotificationSender {
    SmsSender(List<String> log) { super(log); }
    protected String channel() { return "SMS"; }
    protected int maxLength() { return 30; }
    protected void deliver(String userId, String body) {
        System.out.println("sms to " + userId + ": " + body);
    }
}

public class Main {
    public static void main(String[] args) {
        List<String> audit = new ArrayList<>();
        NotificationSender email = new EmailSender(audit);
        NotificationSender sms = new SmsSender(audit);

        email.send("u-17", "Your order #4411 has shipped.");
        sms.send("u-17", "Order #4411 shipped, arriving Friday by 6pm.");
        sms.send(" ", "This should never go out.");

        System.out.println("audit:");
        audit.forEach(line -> System.out.println("  " + line));
    }
}
```

```output
email to u-17:
  Hi there,
  Your order #4411 has shipped.
  - Team ShopKart
sms to u-17: Order #4411 shipped, arrivi...
audit:
  EMAIL SENT to u-17
  SMS SENT to u-17
  SMS REJECTED: no recipient
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Fixed skeleton, variable steps |
| Mechanism | Inheritance; template method is `final` |
| Steps | Abstract (must) vs hook (may) |
| Visibility | Steps `protected`, template `public` |
| Constructor | Never call overridable steps from it |
| JDK | `AbstractList`, `InputStream`, `AbstractQueuedSynchronizer` |
| Callback form | JDBC helper `query(sql, rowMapper)` with a lambda per row |
| Vs Strategy | Parts via inheritance vs whole via composition |

## Quiz

```quiz
[
  {"q": "What is the main reason to mark the template method final?", "options": ["It makes the method faster", "So subclasses cannot change the order of steps or skip invariant steps", "Java requires abstract classes to have final methods", "To allow multiple inheritance"], "answer": 1, "why": "The pattern exists to guarantee the skeleton, which a subclass override would break."},
  {"q": "A step with a default implementation that subclasses may override is called a...", "options": ["primitive operation", "factory", "hook", "visitor"], "answer": 2, "why": "Hooks are optional extension points with defaults; abstract steps are mandatory."},
  {"q": "Which JDK class lets you get a working list by implementing just get() and size()?", "options": ["java.util.AbstractList", "java.util.ArrayList", "java.util.Collections", "java.util.Iterator"], "answer": 0, "why": "AbstractList builds the other list operations on those two primitives."},
  {"q": "You need three file formats, each with two validation policies chosen per customer at runtime. What is the best design?", "options": ["Six subclasses of the importer", "One template method per format plus a validation strategy passed in", "Make every step public so callers pick the order", "Copy the import loop into each format class"], "answer": 1, "why": "Use inheritance for one axis and composition for the axis that varies independently or at runtime."},
  {"q": "A base class constructor calls an overridable step that reads a subclass field. What does the step see?", "options": ["The value assigned in the subclass constructor", "A compile error", "The field's default value, such as 0 or null", "The value from the previous object"], "answer": 2, "why": "Subclass field initializers and constructor bodies run after the base constructor finishes."}
]
```
