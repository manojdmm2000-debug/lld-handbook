---
title: Separation of Concerns
importance: High
minutes: 15
summary: How to split a system so each part handles one kind of work, such as input, business rules, storage or messaging, and why that makes change safe.
---

> **In one line:** Divide a program into parts that each deal with one concern, such as input handling, business rules, storage or messaging, so that each part can be understood and changed on its own.

> **Analogy:** A restaurant separates the front desk, the kitchen, the cashier and the delivery riders. The chef can change a recipe without retraining the cashier, and a new payment machine does not affect the menu. The analogy breaks a little because people can improvise across roles; in code, a concern that leaks into the wrong module stays there silently until a change breaks it.

A food delivery app has a single `placeOrder` method. It parses the raw request text, checks the restaurant is open, adds up item prices and the delivery fee, writes the order to storage, and builds the SMS sent to the customer. When marketing wants a new SMS wording, the developer edits the same method that calculates money. When the team moves from an in-memory store to a database, the pricing tests break because they were tied to storage. Every change touches everything, so every change is risky. Separation of concerns is the cure.

## The idea

The term was coined by Edsger Dijkstra in his 1974 essay "On the role of scientific thought". He argued that you can think clearly about one aspect of a problem only if you deliberately set the other aspects aside for a while. In code, a **concern** is a distinct area of interest or a distinct reason for the code to exist: presentation, input parsing, business rules, persistence, communication with other systems, logging, security.

The goal is that each concern lives in its own module, and that modules talk to each other through small, clear interfaces. Then a change in one concern stays local, and you can reason about one concern without loading the others into your head.

| Concern | Typical question it answers | Example home |
|---|---|---|
| Input / transport | What did the caller send, in what format? | Controller, request parser |
| Business rules | Is this allowed, and what does it cost? | Domain objects, services |
| Persistence | Where and how is it stored? | [Repository](#repository-pattern) |
| Integration | How do we tell other systems? | Notifier, message publisher |
| Cross-cutting | Logging, security, transactions | Filters, aspects, middleware |

### It works at every scale

- **Method level:** a method that parses and also calculates is two methods waiting to be split.
- **Class level:** this is the territory of the [Single Responsibility Principle](#single-responsibility-principle-srp).
- **Architecture level:** [Layered Architecture](#layered-architecture) and [MVC](#mvc-pattern) separate presentation, logic and data.
- **Platform level:** HTML for structure, CSS for style and JavaScript for behaviour is a classic separation on the web.

### Separation is not isolation

The concerns still cooperate. A coordinating class, often called a service or use case, calls each one in order. What matters is that the coordinator does not contain the details of each concern. It knows *that* the price is computed and the order stored, not *how*. When a coordinator starts doing arithmetic or building message strings, the separation has quietly collapsed.

> **Key insight:** The point of separating concerns is not neatness; it is that a change request maps to one module. A good split is one where you can name, for each likely change, the single class that absorbs it.

### Horizontal and vertical separation

There are two directions to cut. **Horizontal** separation splits by technical concern: parsing, rules, storage, messaging, the layers above. **Vertical** separation splits by business capability: ordering, payments, delivery tracking, each with its own rules and storage. Large systems usually need both: features as vertical slices, and inside each slice a horizontal split. A common mistake is doing only horizontal separation, which leaves every feature's rules mixed together inside one giant "service layer".

### Cross-cutting concerns

Some concerns, such as logging, security checks, metrics and transactions, apply to many classes at once. Copying them into every method mixes them back in. Plain Java gives them their own home through wrapping: a decorator class around a service, a `java.lang.reflect.Proxy` whose handler adds logging or timing to every interface method, or a small filter chain that runs checks before a request reaches its handler. All of these keep the concern outside business code. In an LLD interview, [middleware](#middlewares) or a decorator around a service is a good way to show the same idea without a framework.

> **Watch out:** Concerns leak through data as well as code. If `Menu` returns a pre-formatted "Rs 500.00" string instead of a number, presentation has crept into business rules, and changing currency formatting now means editing pricing code.

## How it works in code

The tangled version: one method, five concerns.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        OrderHandler handler = new OrderHandler();
        System.out.println(handler.placeOrder("cust=Asha;rest=Spice Hub;items=biryani:2,lassi:1"));
        System.out.println(handler.placeOrder("cust=Ravi;rest=Night Owl;items=burger:1"));
    }
}

class OrderHandler {
    private final Map<Integer, String> db = new HashMap<>();
    private int nextId = 1;

    String placeOrder(String raw) {
        Map<String, String> f = new HashMap<>();
        for (String part : raw.split(";")) {
            String[] kv = part.split("=");
            f.put(kv[0], kv[1]);
        }
        if (f.get("rest").equals("Night Owl")) {
            return "ERROR: restaurant closed";
        }
        int total = 0;                                   // whole rupees
        for (String item : f.get("items").split(",")) {
            String[] nq = item.split(":");
            int price = nq[0].equals("biryani") ? 220 : nq[0].equals("lassi") ? 60 : 150;
            total += price * Integer.parseInt(nq[1]);
        }
        total += total < 300 ? 40 : 0;
        int id = nextId++;
        db.put(id, f.get("cust") + "|" + total);
        return "SMS to " + f.get("cust") + ": Order #" + id + " confirmed, pay Rs " + total;
    }
}
```

```output
SMS to Asha: Order #1 confirmed, pay Rs 500
ERROR: restaurant closed
```

To test the delivery-fee rule here you must build a raw request string, and every test also writes to the store and produces an SMS. The rule "fee of 40 below Rs 300" is buried between parsing and storage.

Now the same behaviour with each concern in its own class. `OrderService` only coordinates.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> prices = new HashMap<>();   // whole rupees
        prices.put("biryani", 220);
        prices.put("lassi", 60);
        prices.put("burger", 150);
        Menu menu = new Menu(prices, Collections.singleton("Night Owl"));
        OrderService service = new OrderService(menu, new InMemoryOrderStore(), new SmsNotifier());
        RequestParser parser = new RequestParser();
        System.out.println(service.place(parser.parse("cust=Asha;rest=Spice Hub;items=biryani:2,lassi:1")));
        System.out.println(service.place(parser.parse("cust=Ravi;rest=Night Owl;items=burger:1")));
    }
}

final class OrderRequest {                               // data from the parser
    private final String customer, restaurant;
    private final Map<String, Integer> items;
    OrderRequest(String customer, String restaurant, Map<String, Integer> items) {
        this.customer = customer; this.restaurant = restaurant; this.items = items;
    }
    String customer() { return customer; }
    String restaurant() { return restaurant; }
    Map<String, Integer> items() { return items; }
}

final class Order {
    private final int id;
    private final String customer;
    private final int total;
    Order(int id, String customer, int total) { this.id = id; this.customer = customer; this.total = total; }
    int id() { return id; }
    String customer() { return customer; }
    int total() { return total; }
}

class RequestParser {                                    // concern: input format
    OrderRequest parse(String raw) {
        Map<String, String> f = new HashMap<>();
        for (String part : raw.split(";")) { String[] kv = part.split("="); f.put(kv[0], kv[1]); }
        Map<String, Integer> items = new LinkedHashMap<>();
        for (String it : f.get("items").split(",")) {
            String[] nq = it.split(":"); items.put(nq[0], Integer.parseInt(nq[1]));
        }
        return new OrderRequest(f.get("cust"), f.get("rest"), items);
    }
}

class Menu {                                             // concern: business rules
    private final Map<String, Integer> prices; private final Set<String> closed;
    Menu(Map<String, Integer> prices, Set<String> closed) { this.prices = prices; this.closed = closed; }
    boolean isOpen(String restaurant) { return !closed.contains(restaurant); }
    int totalFor(Map<String, Integer> items) {
        int sum = 0;
        for (Map.Entry<String, Integer> e : items.entrySet()) {
            Integer price = prices.get(e.getKey());
            if (price == null) throw new IllegalArgumentException("not on menu: " + e.getKey());
            sum += price * e.getValue();
        }
        return sum < 300 ? sum + 40 : sum;               // delivery fee below Rs 300
    }
}

class InMemoryOrderStore {                               // concern: persistence
    private final Map<Integer, Order> orders = new HashMap<>(); private int nextId = 1;
    Order save(String customer, int total) {
        Order o = new Order(nextId++, customer, total); orders.put(o.id(), o); return o;
    }
}

class SmsNotifier {                                      // concern: messaging
    String confirmation(Order o) {
        return "SMS to " + o.customer() + ": Order #" + o.id() + " confirmed, pay Rs " + o.total();
    }
}

class OrderService {                                     // coordinates, owns no details
    private final Menu menu; private final InMemoryOrderStore store; private final SmsNotifier sms;
    OrderService(Menu m, InMemoryOrderStore s, SmsNotifier n) { menu = m; store = s; sms = n; }
    String place(OrderRequest req) {
        if (!menu.isOpen(req.restaurant())) return "ERROR: restaurant closed";
        Order order = store.save(req.customer(), menu.totalFor(req.items()));
        return sms.confirmation(order);
    }
}
```

```output
SMS to Asha: Order #1 confirmed, pay Rs 500
ERROR: restaurant closed
```

The output is the same, but the change map is very different. New SMS wording touches only `SmsNotifier`. Switching to a database means a new store class with the same `save` method. Accepting JSON instead of the `key=value` format means a new parser, and `Menu` never notices. Each class can also be tested alone: `Menu.totalFor` needs no parser and no storage.

> **Interview tip:** After splitting, walk the interviewer through a "change map": for each likely follow-up (new channel, new storage, new input format, new fee rule), name the one class that changes. It is the fastest way to prove the separation is real.

The store and notifier are concrete classes here to keep the example short. In a real design you would put `OrderStore` and `Notifier` interfaces in front of them so the service does not depend on the in-memory or SMS details; that step is [Dependency Inversion](#dependency-inversion-principle-dip).

## Diagram

```mermaid
classDiagram
    class RequestParser {
        +parse()
    }
    class OrderRequest {
        -customer
        -restaurant
        -items
        +customer()
        +restaurant()
        +items()
    }
    class OrderService {
        +place()
    }
    class Menu {
        +isOpen()
        +totalFor()
    }
    class InMemoryOrderStore {
        +save()
    }
    class SmsNotifier {
        +confirmation()
    }
    class Order {
        -id
        -customer
        -total
        +id()
        +customer()
        +total()
    }
    RequestParser ..> OrderRequest : creates
    OrderService ..> OrderRequest : reads
    OrderService --> Menu
    OrderService --> InMemoryOrderStore
    OrderService --> SmsNotifier
    InMemoryOrderStore ..> Order : creates
```

The parser turns raw text into an `OrderRequest`; `OrderService` coordinates rules, storage and messaging, each owned by its own class.

## When to use it and when not to

| Separate when | Keep together when |
|---|---|
| Parts change for different reasons or at different speeds | The whole program is a 30-line script that will not grow |
| Different people or teams own different parts | Splitting would make one tiny rule span several files |
| You need to test business rules without I/O | Two pieces always change together and mean one thing |
| You may swap infrastructure (store, channel, format) | The "concern" is a guess with no current second use |

Trade-off: more classes and more wiring, and a reader must follow calls across files. Separation is worth it once a program has real rules and real infrastructure, which is almost always true in an LLD problem. The test of a bad split is the opposite of a good one: if most change requests still touch every module, the boundaries are in the wrong place.

## Real-world usage

- **`java.lang.reflect.Proxy`**: an `InvocationHandler` wraps any interface and can add logging, timing or access checks around every call, keeping that cross-cutting concern out of the implementation class.
- **`java.util.logging`**: application code only calls `logger.info(...)`; where records go and how they look are separate concerns handled by `Handler` and `Formatter` objects configured elsewhere.
- **JDBC (`java.sql`)**: business code works with `Connection` and `PreparedStatement` interfaces, while the wire protocol and database specifics live in the vendor's driver.
- **`java.time.format.DateTimeFormatter`**: dates are stored and computed as `LocalDate` values, and turning them into text for a screen is a separate formatting step.
- **The web platform**: HTML, CSS and JavaScript separate structure, presentation and behaviour.

## In an LLD interview

- **Food delivery**: request parsing in a controller, pricing and availability in `Menu` or a `PricingService`, storage behind an `OrderRepository`, and customer messages behind a `NotificationService`.
- **Parking lot**: the `EntryGate` and `ExitGate` handle the physical flow, `SpotAllocator` decides which spot, `FeeCalculator` prices the stay, and `PaymentProcessor` takes money. Mixing fee logic into the gate is the usual leak.
- **Notification service**: separate template rendering (what the message says), channel delivery (SMS, email, push) and user preferences (which channels a user allows). Each changes for a different reason.

**What to say:** "I'll split this by concern: input handling, business rules, persistence and outbound messaging, with a service that coordinates them but contains no rules itself. That way a new notification channel or a new storage engine touches one class, and I can test pricing without any I/O. Cross-cutting things like logging and auth I'd put in a decorator or filter rather than in every method."

**Red flags interviewers notice:**

- A single `Manager` or `System` class that parses, calculates, stores and prints.
- Business rules inside a controller or a repository query.
- A service method that computes prices or formats strings itself instead of delegating.
- The opposite: a dozen classes for a two-step flow, each with one trivial line.

## Common mistakes

- **Splitting by technical type only.** Folders like `utils`, `helpers` and `managers` group code by shape, not by concern. Fix: name modules after the concern they own, such as `pricing` or `notifications`.
- **Leaking concerns through data.** A rules class that returns formatted text mixes presentation into logic. Fix: return domain values and format at the edge.
- **Fat coordinators.** When the service starts computing prices itself, the separation is gone. Fix: move the calculation into the rules class and keep the service to calls in sequence.
- **Business rules in controllers or SQL.** Rules hidden in request handlers or stored procedures are hard to find and test. Fix: keep rules in plain domain classes the controller and repository both call or serve.
- **Over-slicing.** Ten classes for a two-step task forces readers to reassemble the logic. Fix: merge parts that always change together.
- **Copying cross-cutting code everywhere.** A `log.info` and a permission check at the start of every method. Fix: move them into a filter, interceptor or decorator.

## Interview questions

**Q: What is a concern?**
A concern is a distinct area of responsibility in a program, such as handling input, applying business rules, storing data or sending messages. Separating concerns means each of these lives in its own module with a clear interface.

**Q: How is separation of concerns different from SRP?**
They express the same instinct at different scales. Separation of concerns is the general idea and applies to methods, classes, layers and whole systems. SRP is its specific form at the class level: a class should have one reason to change, tied to one actor.

**Q: What are cross-cutting concerns and how do you handle them?**
They are concerns that span many modules, like logging, authentication, metrics and transactions. You handle them with filters, interceptors, decorators or aspect-oriented programming so business code does not repeat them.

**Q: What are some real examples of separation of concerns?**
MVC separates the view, the controller and the model. Server applications commonly split request handlers, services and repositories. On the web, HTML, CSS and JavaScript separate structure, style and behaviour.

**Q: How do you know you have split too far?**
When reading one feature means opening many tiny classes that each do almost nothing, or when every change still has to touch all of them. Good separation reduces the number of places a change touches; over-separation increases it.

**Q: What is the difference between horizontal and vertical separation?**
Horizontal separation cuts by technical concern, such as presentation, rules and storage. Vertical separation cuts by business capability, such as ordering and payments. Most real systems use vertical slices with a horizontal split inside each.

**Q: In an LLD interview, how would you show this principle?**
Name the concerns early: "parsing, rules, storage, notifications". Put rules in domain classes, storage behind a repository and messaging behind a notifier, with a service that coordinates. Then point out which class changes for each likely follow-up.

**Q: Follow-up: your OrderService still depends on concrete InMemoryOrderStore and SmsNotifier. Is that a problem?**
The concerns are separated, but the service is still coupled to specific implementations, so swapping storage means editing the service's constructor types. Introducing `OrderStore` and `Notifier` interfaces and injecting implementations fixes that. Separation decides where code lives; dependency inversion decides which way the dependencies point.

**Q: Follow-up: where does input validation belong, in the parser or in the domain?**
Both, for different things. The parser checks format, such as a missing field or a non-number quantity. The domain checks business validity, such as a closed restaurant or an item not on the menu. Putting business checks in the parser couples rules to one input format.

## Practice

A school's report-card job reads lines like `Asha,Maths,91`, assigns a letter grade per subject (A from 90, B from 75, C from 40, otherwise F), marks a student as passed only if every subject is at least 40, and prints one summary line per student. Today all of this is one method. The principal wants to change the grade boundaries next term and the IT team wants to switch from CSV to JSON. Split the concerns so each of those changes touches one class.

**Hint:** Look for input format, grading rules, presentation and coordination as four separate homes.

<details>
<summary>Show solution</summary>

`ScoreParser` owns the CSV format, `GradingPolicy` owns the boundaries and pass rule, `ReportCardFormatter` owns the printed layout, and `ReportService` only groups scores by student and calls the others. A JSON input means a new parser; new grade boundaries change only `GradingPolicy`.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<String> csv = Arrays.asList("Asha,Maths,91", "Asha,Physics,78", "Ravi,Maths,55", "Ravi,Physics,38");
        ReportService service = new ReportService(new ScoreParser(), new GradingPolicy(), new ReportCardFormatter());
        service.reportCards(csv).forEach(System.out::println);
    }
}

final class Score {
    private final String student, subject;
    private final int marks;
    Score(String student, String subject, int marks) { this.student = student; this.subject = subject; this.marks = marks; }
    String student() { return student; }
    String subject() { return subject; }
    int marks() { return marks; }
}

class ScoreParser {                                  // concern: input format
    Score parse(String line) {
        String[] p = line.split(",");
        return new Score(p[0], p[1], Integer.parseInt(p[2]));
    }
}

class GradingPolicy {                                // concern: academic rules
    String gradeFor(int marks) {
        if (marks >= 90) return "A";
        if (marks >= 75) return "B";
        if (marks >= 40) return "C";
        return "F";
    }
    boolean passed(List<Score> scores) {
        return scores.stream().allMatch(s -> s.marks() >= 40);
    }
}

class ReportCardFormatter {                          // concern: presentation
    String format(String student, List<Score> scores, GradingPolicy policy) {
        StringBuilder sb = new StringBuilder(student + ":");
        for (Score s : scores) {
            sb.append(" ").append(s.subject()).append("=").append(policy.gradeFor(s.marks()));
        }
        return sb.append(policy.passed(scores) ? " (PASS)" : " (FAIL)").toString();
    }
}

class ReportService {                                // coordinates, owns no details
    private final ScoreParser parser;
    private final GradingPolicy policy;
    private final ReportCardFormatter formatter;

    ReportService(ScoreParser parser, GradingPolicy policy, ReportCardFormatter formatter) {
        this.parser = parser; this.policy = policy; this.formatter = formatter;
    }

    List<String> reportCards(List<String> lines) {
        Map<String, List<Score>> byStudent = new LinkedHashMap<>();
        for (String line : lines) {
            Score s = parser.parse(line);
            byStudent.computeIfAbsent(s.student(), k -> new ArrayList<>()).add(s);
        }
        List<String> cards = new ArrayList<>();
        byStudent.forEach((student, scores) -> cards.add(formatter.format(student, scores, policy)));
        return cards;
    }
}
```

```output
Asha: Maths=A Physics=B (PASS)
Ravi: Maths=C Physics=F (FAIL)
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Origin | Dijkstra, 1974 |
| Concern | One area of interest or one reason for code to exist |
| Main payoff | Changes and tests stay local |
| Coordinator | Calls concerns in order, holds no details |
| Leaks | Through data too, such as formatted strings from rules |
| Cross-cutting | Use filters, decorators, aspects |
| Two directions | Horizontal by technical concern, vertical by business capability |
| Danger | Over-slicing into many trivial classes |

## Quiz

```quiz
[
  {"q": "Which change should touch only one class in a well-separated order system?", "options": ["Changing the SMS wording", "Adding a new feature end to end", "Renaming the project", "Upgrading the Java version"], "answer": 0, "why": "Message formatting is a single concern owned by the notifier."},
  {"q": "Logging, security checks and transactions are examples of:", "options": ["Business rules", "Value objects", "Cross-cutting concerns", "Persistence formats"], "answer": 2, "why": "They apply across many modules and are best handled outside business code."},
  {"q": "What is a sign that separation has gone too far?", "options": ["Rules can be tested without a database", "One small feature is scattered across many trivial classes", "The notifier does not know about pricing", "The service only coordinates"], "answer": 1, "why": "Over-slicing forces readers to reassemble simple logic from fragments."},
  {"q": "Menu.totalFor starts returning the string \"Rs 500.00\" instead of a number. What is the problem?", "options": ["Nothing, strings are more flexible", "It is slower", "Presentation has leaked into the business-rules class", "It breaks the parser"], "answer": 2, "why": "Formatting is a presentation concern; rules should return domain values."},
  {"q": "Where should the check 'item is not on the menu' live?", "options": ["In the business-rules class such as Menu", "In the request parser", "In the SMS notifier", "In the order store"], "answer": 0, "why": "It is a business rule, independent of the input format; the parser only checks format."}
]
```
