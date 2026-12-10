---
title: Class Size and Responsibilities
importance: High
minutes: 18
summary: How to judge whether a class is too big by its reasons to change and its cohesion, not its line count, with a school report-card example in Java.
---

> **In one line:** A class should have one clear responsibility, meaning one reason to change, and its size should follow from that; line counts are only a warning signal, while cohesion and reasons to change are the real test.

> **Analogy:** A good class is like a department in a hospital. Radiology takes scans, the pharmacy dispenses drugs, billing sends invoices, and each changes its procedures without retraining the others. A class with too many responsibilities is a single clerk who does all three: every new regulation lands on the same desk, and one mistake in billing delays your X-ray. The analogy breaks on size: a department can be large and still focused, which is exactly why line count is the wrong test.

A school's grading system has a `ReportCard` class. It stores marks, validates them, computes averages, maps averages to letter grades, formats the printable report and emails parents. When the board changes the A grade from 90 to 85, a developer edits `ReportCard`. When the parent portal moves from email to SMS, someone edits `ReportCard` again. When a teacher asks for a new layout, the same file. Three teams now collide in one file, and a change to the email code broke grade calculation last term. The class is not wrong because it is long; it is wrong because it changes for too many unrelated reasons.

## The idea

### Responsibility means "reason to change"

Robert C. Martin's [Single Responsibility Principle](#single-responsibility-principle-srp) is often misquoted as "a class should do one thing". "Do one thing" is advice for functions. For classes his wording is "one reason to change", and in *Clean Architecture* (2017) he sharpened it to "a module should be responsible to one, and only one, actor", where an actor is a group of people who would ask for the change. For the report card:

| Who asks for changes | What they change | Where it should live |
|---|---|---|
| Exam office | Valid mark ranges, how marks are stored | `Gradebook` |
| School board | Grade boundaries, averaging rules | `GradingPolicy` |
| Teachers | Report layout | `ReportCardFormatter` |
| IT / parent portal | Delivery channel: email, SMS, app | `ParentNotifier` implementations |

If these live in one class, any of the four groups can break the others' features. Thinking in actors also answers the common objection "but everything in this class is about report cards". Being about the same noun is not enough; what matters is whether the same people drive the changes.

> **Key insight:** "Responsibility" is about who forces the class to change, not what the class is about. A `ReportCard` class can be entirely "about report cards" and still have four responsibilities, because four different groups will ask you to edit it for four different reasons.

### Cohesion: do the methods use the same fields?

**Cohesion** measures how closely the parts of a class belong together. In a highly cohesive class, most methods use most fields. A quick manual check: draw which methods use which fields. If they split into clusters that never touch each other (formatting methods use `headerTemplate`, delivery uses `smtpHost`, grading uses the marks), each cluster is a separate class waiting to be extracted. This is the practical side of [Coupling and Cohesion](#coupling-and-cohesion).

The formal version of this check is the **LCOM** (Lack of Cohesion of Methods) metric from Chidamber and Kemerer's object-oriented metrics suite. Several variants exist, but the idea is the same: count method pairs that share no fields. A high LCOM is a measurable hint, though like any metric it needs judgement: simple data classes with one getter per field score badly without being a problem.

### Warning signs that a class is too big

- You cannot describe it in one sentence without "and".
- Its name is vague: `ReportManager`, `SchoolService`, `Utils`.
- The constructor takes many dependencies (more than four or five deserves a second look).
- Different methods use disjoint sets of fields.
- Unrelated features keep causing merge conflicts in the same file.
- Tests need elaborate setup unrelated to the behaviour under test, like an SMTP host to check a grade boundary.
- Private methods form a group that could be tested on its own if only it were public.

> **Interview tip:** When you present a class diagram, give each class a one-sentence job description as you draw it: "`GradingPolicy` turns marks into a grade, and nothing else." If you cannot say that sentence, the interviewer will notice before you do. It also makes follow-up changes easy to place: "SMS? That is a new `ParentNotifier`."

### What about too small?

The opposite failure is real. Splitting `GradingPolicy` into `AverageCalculator`, `GradeBoundaryLookup` and `LetterGradeMapper` when they always change together just spreads one idea across three files. If two classes always change in the same commit, consider merging them. A related trap is the **anemic** split: putting data in `ReportCardData` and all behaviour in `ReportCardLogic`. That creates two classes with one responsibility between them, tightly coupled; see [Anemic vs Rich Domain Model](#anemic-vs-rich-domain-model).

### Coordinators and owners

A healthy split usually produces two kinds of classes. **Owners** hold state and the rules about it (`Gradebook` guards mark ranges). **Coordinators** run a use case by calling owners in order (`ReportCardService.publish`). Coordinators are allowed to know many collaborators, but they should contain sequencing, not decisions. When a coordinator gains `if (average >= 85)`, a rule has leaked out of its owner.

## How it works in code

### Before: one class, four reasons to change

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        ReportCard card = new ReportCard("smtp.school.example", "=== %s ===");
        card.addMark("Isha", "Maths", 92);
        card.addMark("Isha", "Science", 81);
        card.addMark("Isha", "English", 74);
        card.emailParents("Isha");
    }
}

// Storage, validation, grading rules, layout and delivery in one class.
class ReportCard {
    private final Map<String, Map<String, Integer>> marks = new LinkedHashMap<>(); // storage
    private final String smtpHost;          // used only by emailParents
    private final String headerTemplate;    // used only by render

    ReportCard(String smtpHost, String headerTemplate) {
        this.smtpHost = smtpHost;
        this.headerTemplate = headerTemplate;
    }

    void addMark(String student, String subject, int value) {
        if (value < 0 || value > 100) throw new IllegalArgumentException("marks must be 0-100");
        marks.computeIfAbsent(student, s -> new LinkedHashMap<>()).put(subject, value);
    }
    double average(String student) {
        return marks.get(student).values().stream().mapToInt(Integer::intValue).average().orElse(0);
    }
    String letter(double avg) {
        if (avg >= 85) return "A";
        if (avg >= 70) return "B";
        return avg >= 55 ? "C" : "D";
    }
    String render(String student) {
        double avg = average(student);
        return String.format(headerTemplate, student) + " " + marks.get(student)
                + String.format(" avg %.1f grade %s", avg, letter(avg));
    }
    void emailParents(String student) {
        System.out.println("SMTP " + smtpHost + " -> parents of " + student + ": " + render(student));
    }
}
```

```output
SMTP smtp.school.example -> parents of Isha: === Isha === {Maths=92, Science=81, English=74} avg 82.3 grade B
```

It works, but look at the field usage: `smtpHost` is used by one method, `headerTemplate` by another, and the grading methods use neither. To unit test `letter(84.9)` you must still invent an SMTP host and a template. Switching to SMS means editing the same class that holds grade boundaries, so a careless change to delivery can break grading.

### After: one responsibility per class

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Gradebook gradebook = new Gradebook();
        gradebook.record("Isha", "Maths", 92);
        gradebook.record("Isha", "Science", 81);
        gradebook.record("Isha", "English", 74);
        gradebook.record("Arjun", "Maths", 58);
        gradebook.record("Arjun", "Science", 66);

        ReportCardService reports = new ReportCardService(
                gradebook, new GradingPolicy(), new ReportCardFormatter(), new ConsoleNotifier());
        reports.publish("Isha");
        reports.publish("Arjun");
    }
}

final class Score {
    private final String subject;
    private final int marks;
    Score(String subject, int marks) { this.subject = subject; this.marks = marks; }
    String getSubject() { return subject; }
    int getMarks() { return marks; }
}

// Reason to change: how marks are stored.
class Gradebook {
    private final Map<String, List<Score>> scoresByStudent = new LinkedHashMap<>();
    void record(String student, String subject, int marks) {
        if (marks < 0 || marks > 100) throw new IllegalArgumentException("marks must be 0-100");
        scoresByStudent.computeIfAbsent(student, s -> new ArrayList<>()).add(new Score(subject, marks));
    }
    List<Score> scoresOf(String student) {
        List<Score> scores = scoresByStudent.getOrDefault(student, Collections.<Score>emptyList());
        return Collections.unmodifiableList(new ArrayList<>(scores));
    }
}

// Reason to change: the school's grading rules.
class GradingPolicy {
    double average(List<Score> scores) {
        return scores.stream().mapToInt(Score::getMarks).average().orElse(0);
    }
    String letterFor(double average) {
        if (average >= 85) return "A";
        if (average >= 70) return "B";
        if (average >= 55) return "C";
        return "D";
    }
}

// Reason to change: the layout of the report.
class ReportCardFormatter {
    String format(String student, List<Score> scores, double average, String letter) {
        StringBuilder sb = new StringBuilder("Report card: " + student + "\n");
        scores.forEach(s -> sb.append(String.format("  %-8s %3d%n", s.getSubject(), s.getMarks())));
        sb.append(String.format("  Average %.1f, grade %s", average, letter));
        return sb.toString();
    }
}

// Reason to change: how parents are contacted.
interface ParentNotifier { void send(String student, String message); }

class ConsoleNotifier implements ParentNotifier {
    public void send(String student, String message) { System.out.println(message); }
}

// Small coordinator: asks the others and passes results along. Holds no rules itself.
class ReportCardService {
    private final Gradebook gradebook;
    private final GradingPolicy policy;
    private final ReportCardFormatter formatter;
    private final ParentNotifier notifier;

    ReportCardService(Gradebook g, GradingPolicy p, ReportCardFormatter f, ParentNotifier n) {
        this.gradebook = g; this.policy = p; this.formatter = f; this.notifier = n;
    }

    void publish(String student) {
        List<Score> scores = gradebook.scoresOf(student);
        double average = policy.average(scores);
        notifier.send(student, formatter.format(student, scores, average, policy.letterFor(average)));
    }
}
```

```output
Report card: Isha
  Maths     92
  Science   81
  English   74
  Average 82.3, grade B
Report card: Arjun
  Maths     58
  Science   66
  Average 62.0, grade C
```

How the split pays off:

- **The board changes grade boundaries?** Edit `GradingPolicy` only. Its tests are a few lines with no email server or template in sight.
- **Switch to SMS?** Add an `SmsNotifier implements ParentNotifier` and wire it in `main`. Apart from that wiring line, no existing class is edited, which is the [Open/Closed Principle](#open-closed-principle-ocp) in action.
- **Cohesion is high.** Every method in `Gradebook` uses `scoresByStudent`; `ReportCardFormatter` only formats. No class has a field that one method uses while its other methods ignore it.
- **The coordinator stays thin.** `ReportCardService` has four dependencies and one short method. It decides the order of steps, not the rules.
- **Defensive copy.** `scoresOf` returns `Collections.unmodifiableList(new ArrayList<>(...))`, a read-only copy, so callers cannot modify the gradebook's internal lists behind its back. A class that owns data should guard it.

> **Watch out:** Splitting moves complexity into wiring. Five classes need constructing and connecting somewhere, here in `main`, in a real app in a [dependency injection](#dependency-injection-di) container. That is a fair price when the pieces change independently, and a pure cost when they do not.

### A practical size heuristic

Many teams treat a few hundred lines as a prompt to review a class. Static analysis tools ship configurable checks: Checkstyle has `FileLength` and `ClassFanOutComplexity`, and PMD has `GodClass`, `TooManyMethods` and `NcssCount`. Treat any such number as a smoke alarm, not a verdict: a 400-line parser with one job can be fine, and a 120-line class with three responsibilities is not.

## Diagram

```mermaid
classDiagram
    class ReportCardService {
        ~publish(student)
    }
    class Gradebook {
        ~record(student, subject, marks)
        ~scoresOf(student) List
    }
    class GradingPolicy {
        ~average(scores) double
        ~letterFor(average) String
    }
    class ReportCardFormatter {
        ~format(student, scores, average, letter) String
    }
    class ParentNotifier {
        <<interface>>
        +send(student, message)
    }
    class ConsoleNotifier
    class Score {
        ~getSubject() String
        ~getMarks() int
    }
    ReportCardService --> Gradebook
    ReportCardService --> GradingPolicy
    ReportCardService --> ReportCardFormatter
    ReportCardService --> ParentNotifier
    ParentNotifier <|.. ConsoleNotifier
    Gradebook --> Score : stores
```

Each class maps to one group of stakeholders, and the service only coordinates them.

## When to use it and when not to

| Split a class when | Keep it together when |
|---|---|
| Different stakeholders request changes to different parts | The parts always change together for the same reason |
| Methods form clusters that use disjoint fields | Every method uses the same core state |
| Tests for one behaviour need setup for another | The class is small and simple, and splitting would only add files |
| The name needs "and" or a vague suffix | You are early in a design and the boundaries are not clear yet; wait for the second change before abstracting |

Trade-off: more classes mean more wiring, more files to open and more names to learn. Fewer classes mean more merge conflicts and wider blast radius per change. The right granularity is the one where each class has a name you can say in a design discussion and everyone knows what it does.

## Real-world usage

- **`java.time`** splits date concepts finely but cohesively: `LocalDate`, `LocalTime`, `ZonedDateTime`, `Duration`, `Period`, and formatting lives separately in `DateTimeFormatter` rather than inside the date classes.
- **JDBC (`java.sql`)** splits one database call across focused types: `Connection` owns the session and transactions, `PreparedStatement` holds one parameterised query, and `ResultSet` walks the rows. None of them tries to do the others' job.
- **`java.util.concurrent` executors** separate concerns that a naive "thread pool" class would mix: `ThreadPoolExecutor` schedules, a `BlockingQueue` holds waiting tasks, a `ThreadFactory` creates threads, and a `RejectedExecutionHandler` decides what happens when the pool is full. Each can be replaced on its own.
- **PMD's `GodClass` rule** flags classes using a combination of complexity, cohesion (TCC) and access to foreign data, a published heuristic rather than a raw line count.
- **The old `java.util.Date`** is the classic counterexample: it mixed an instant, calendar fields and formatting concerns, and most of its methods were deprecated when `Calendar` and later `java.time` took those jobs.

## In an LLD interview

- **Library management:** resist a `Library` class that issues books, calculates fines, sends reminders and searches the catalogue. Split into `Catalog` (search), `LoanService` (issue and return), `FinePolicy` (late fees) and `ReminderNotifier`, each with its own reason to change.
- **Food delivery:** `Cart`, `PricingPolicy` (coupons), `RiderAssigner` (dispatch) and `CustomerNotifier` change for marketing, operations and messaging teams respectively, with an `OrderService` coordinating.
- **Chess:** `Board` owns piece positions, each `Piece` knows its move rules, `Game` coordinates turns and checks for checkmate, and a `MoveParser` handles notation. A single `ChessGame` doing all four is a common failing answer.

**What to say:** "I split classes by reason to change: which stakeholder would ask me to edit it. Each class gets a one-sentence job, owners keep their own state and rules, and a thin service coordinates a use case. Line count is only a hint; I look at whether methods share fields and whether tests need unrelated setup. I also avoid splitting things that always change together."

**Red flags interviewers notice:**

- A `Manager` or `System` class that holds almost every method of the design.
- A service class whose constructor takes eight or more dependencies.
- Data classes with only getters and setters while all rules sit in one giant service.
- Ten one-method classes that always change together, created only to look modular.

## Common mistakes

- **Using line count as the rule.** Splitting a cohesive 300-line algorithm into arbitrary chunks hurts readability. Fix: split along reasons to change.
- **"One method per class" over-splitting.** Classes like `AverageCalculator`, always changed alongside `GradeMapper`, fragment a single concept. Fix: merge classes that share one reason to change.
- **Coordinators that absorb logic.** The thin service slowly gains grading `if`s and formatting tweaks until it is the new big class. Fix: push rules back to their owners.
- **Exposing internal collections.** Returning the live `List` from `Gradebook` lets any caller break its invariants. Fix: return copies or unmodifiable views.
- **Splitting by technical layer only.** `ReportCardData`, `ReportCardLogic` and `ReportCardUtils` slice one responsibility into three coupled pieces. Fix: keep data with the behaviour that guards it.
- **Ignoring constructor growth.** A constructor with eight parameters signals the class coordinates too much. Fix: group related dependencies or split the class, see [Avoiding God Objects](#avoiding-god-objects).

## Interview questions

**Q: How do you decide if a class is too big?**
Look at its reasons to change and its cohesion, not just length. If different stakeholders would ask for changes to different parts, or its methods use disjoint groups of fields, it has more than one responsibility and should be split.

**Q: What does "one reason to change" mean?**
A class should be answerable to one source of change, typically one business role or actor. Grade boundaries, report layout and notification channels change for different reasons and should live in different classes.

**Q: What is cohesion and how do you measure it informally?**
Cohesion is how strongly the members of a class belong together. Informally, check whether most methods use most fields. Clusters of methods that share fields only among themselves indicate a hidden class; LCOM metrics formalize the same idea.

**Q: Can a class be too small?**
Yes. If a concept is spread across several tiny classes that always change together, readers must jump between files to understand one idea. Merge classes that share a single reason to change.

**Q: What is a coordinator or orchestrator class, and what is its risk?**
It calls collaborators in the right order for a use case, like `ReportCardService`. The risk is that rules gradually accumulate in it, turning it into a God object. Keep it limited to sequencing and delegate decisions to the owners.

**Q: How do many constructor parameters relate to class size?**
Each dependency is usually there because of some responsibility. A long constructor list suggests the class coordinates too many concerns. It is a cue to group related dependencies into a smaller collaborator or split the class.

**Q: Is "a class should do one thing" the same as SRP?**
Not quite. "Do one thing" is guidance for functions. SRP for classes is about having one reason to change, or in Martin's later wording, being responsible to one actor. A class can have many methods that all serve one actor.

**Q: Follow-up: two classes you split always change in the same commit. What does that tell you?**
That they probably share a single responsibility and the split was premature. The cost of two files and extra wiring buys nothing if they never vary independently. Merge them, or find the real seam if only parts of each always change together.

**Q: Follow-up: the coordinator now needs pricing, inventory, payments, shipping, loyalty and notifications. Is that a problem?**
Six or more collaborators suggests the use case itself is too broad or that some collaborators belong together. Look for a sub-flow that can become its own collaborator, such as a `CheckoutPricing` that combines pricing and loyalty, or publish an event so notifications and loyalty react independently.

## Practice

A food delivery app has an `OrderManager` with fields for menu prices, coupon codes, a list of riders and an SMS gateway URL. Its methods add items, compute the subtotal, apply coupons, pick the nearest rider and text the customer. Marketing changes coupons weekly, operations changes dispatch rules, and the messaging team is moving from SMS to push. Split it by reason to change, keep a thin coordinator, and place two orders (one with a valid coupon, one with an unknown code).

**Hint:** List who asks for each change first; each name on that list becomes one class, and the coordinator only calls them in order.

<details>
<summary>Show solution</summary>

`Menu` and `Cart` own what is sold and what was picked, `PricingPolicy` owns marketing's coupon rules, `RiderAssigner` owns dispatch, and `CustomerNotifier` hides the channel behind an interface. `OrderService.place` only sequences the steps. A coupon change touches `PricingPolicy` alone; moving to push notifications is a new `CustomerNotifier` implementation.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> prices = new HashMap<>();
        prices.put("Paneer Wrap", 180);
        prices.put("Masala Dosa", 120);
        prices.put("Lassi", 60);
        Menu menu = new Menu(prices);
        Cart cart = new Cart(menu);
        cart.add("Paneer Wrap", 2);
        cart.add("Lassi", 1);

        OrderService orders = new OrderService(
                new PricingPolicy(Collections.singletonMap("SAVE50", 50)),
                new RiderAssigner(Arrays.asList(new Rider("Ravi", 3.2), new Rider("Meena", 1.4))),
                new ConsoleCustomerNotifier());
        orders.place("ORD-1", cart, "SAVE50");
        orders.place("ORD-2", cart, "BOGUS");
    }
}

// Reason to change: what the restaurant sells and at what price.
class Menu {
    private final Map<String, Integer> pricesByItem;
    Menu(Map<String, Integer> pricesByItem) { this.pricesByItem = Collections.unmodifiableMap(new HashMap<>(pricesByItem)); }
    int priceOf(String item) {
        Integer price = pricesByItem.get(item);
        if (price == null) throw new IllegalArgumentException("not on menu: " + item);
        return price;
    }
}

// Reason to change: what the customer picked.
class Cart {
    private final Menu menu;
    private final Map<String, Integer> quantities = new LinkedHashMap<>();
    Cart(Menu menu) { this.menu = menu; }
    void add(String item, int quantity) { menu.priceOf(item); quantities.merge(item, quantity, Integer::sum); }
    int subtotal() {
        return quantities.entrySet().stream().mapToInt(e -> menu.priceOf(e.getKey()) * e.getValue()).sum();
    }
}

// Reason to change: discount rules set by marketing.
class PricingPolicy {
    private final Map<String, Integer> flatDiscountByCoupon;
    PricingPolicy(Map<String, Integer> flatDiscountByCoupon) { this.flatDiscountByCoupon = flatDiscountByCoupon; }
    int totalFor(int subtotal, String coupon) {
        return Math.max(0, subtotal - flatDiscountByCoupon.getOrDefault(coupon, 0));
    }
}

final class Rider {
    private final String name;
    private final double distanceKm;
    Rider(String name, double distanceKm) { this.name = name; this.distanceKm = distanceKm; }
    String getName() { return name; }
    double getDistanceKm() { return distanceKm; }
}

// Reason to change: how the operations team dispatches riders.
class RiderAssigner {
    private final List<Rider> availableRiders;
    RiderAssigner(List<Rider> availableRiders) { this.availableRiders = availableRiders; }
    Rider nearest() { return Collections.min(availableRiders, Comparator.comparingDouble(Rider::getDistanceKm)); }
}

// Reason to change: messaging channel.
interface CustomerNotifier { void notify(String orderId, String message); }

class ConsoleCustomerNotifier implements CustomerNotifier {
    public void notify(String orderId, String message) { System.out.println("[" + orderId + "] " + message); }
}

// Coordinator: sequences the steps of placing an order; owns no rules.
class OrderService {
    private final PricingPolicy pricing;
    private final RiderAssigner riders;
    private final CustomerNotifier notifier;
    OrderService(PricingPolicy pricing, RiderAssigner riders, CustomerNotifier notifier) {
        this.pricing = pricing; this.riders = riders; this.notifier = notifier;
    }
    void place(String orderId, Cart cart, String coupon) {
        int total = pricing.totalFor(cart.subtotal(), coupon);
        Rider rider = riders.nearest();
        notifier.notify(orderId, "total Rs " + total + ", rider " + rider.getName());
    }
}
```

```output
[ORD-1] total Rs 370, rider Meena
[ORD-2] total Rs 420, rider Meena
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Responsibility | One reason to change, one actor |
| Real test | Cohesion and reasons to change, not line count |
| Cohesion check | Do most methods use most fields? (LCOM formalizes it) |
| Smells | "And" in the description, vague name, big constructor |
| Too small | Classes that always change together should merge |
| Coordinators | Sequence work; hold no rules |
| Data owners | Return copies, guard invariants |

## Quiz

```quiz
[
  {"q": "Which observation most strongly suggests a class should be split?", "options": ["It has 250 lines", "Its methods form two groups that use completely different fields", "It has a private helper method", "It implements an interface"], "answer": 1, "why": "Disjoint clusters of fields and methods reveal low cohesion and separate responsibilities."},
  {"q": "In the after design, the school switches from email to SMS. What changes?", "options": ["A new ParentNotifier implementation and wiring", "GradingPolicy", "Gradebook and ReportCardFormatter", "Every class"], "answer": 0, "why": "Delivery is isolated behind ParentNotifier, so only a new implementation is needed."},
  {"q": "What is the main risk of a coordinator class like ReportCardService?", "options": ["It cannot have dependencies", "It must be a singleton", "Business rules slowly accumulate in it until it becomes a God object", "It cannot be tested"], "answer": 2, "why": "Coordinators should only sequence steps; rules belong in the collaborators."},
  {"q": "In Robert C. Martin's later wording, a module should be responsible to what?", "options": ["Exactly one method", "One database table", "At most 200 lines", "One actor, meaning one group of people who request its changes"], "answer": 3, "why": "Clean Architecture restates SRP in terms of actors, the sources of change."},
  {"q": "You split pricing into AverageCalculator and DiscountMapper, and every pricing change edits both. What should you do?", "options": ["Split further into more classes", "Merge them, since they share one reason to change", "Add an interface for each", "Make both static utility classes"], "answer": 1, "why": "Classes that always change together represent one responsibility and gain nothing from separation."}
]
```
