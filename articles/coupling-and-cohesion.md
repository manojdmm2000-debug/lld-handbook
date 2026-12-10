---
title: Coupling and Cohesion
importance: High
minutes: 17
summary: What coupling and cohesion mean, their kinds, how to measure them, and how to steer a design toward loose coupling and focused classes.
---

> **In one line:** Coupling is how much one module depends on others; cohesion is how closely the parts inside one module belong together. Good designs aim for low coupling and high cohesion.

> **Analogy:** A well-run kitchen has stations: the grill cook only grills, the pastry chef only bakes, and they talk through a ticket rail rather than walking into each other's stations. Each station is cohesive, and the ticket rail keeps them loosely coupled. Where it breaks down: cooks improvise around a bad ticket, while code breaks when its contract changes, so keep contracts small and stable.

A library system has a `LibraryManager` class that issues books, searches the catalogue, calculates late fines, formats overdue emails and talks to the mail server. To test the fine calculation, a developer must construct a mail client, because the manager creates one in its constructor. When the fine rule changes from "Rs 5 per day" to "first three days free", the edit lands in a class that also contains search and email code, and the reviewer has to check all of it. The class is doing unrelated jobs (low cohesion) and is welded to a concrete collaborator (high coupling). Those two words describe most of what makes a design easy or hard to change.

## The idea

Both terms come from the structured design work of Larry Constantine and colleagues in the 1970s, popularised in the book *Structured Design* by Edward Yourdon and Constantine. Both answer one question: when something changes, how far does the change spread?

| | Coupling | Cohesion |
|---|---|---|
| Looks at | Relationships *between* modules | Relationships *inside* a module |
| Good state | Low (loose) | High (focused) |
| Bad state | Modules know each other's internals or concrete types | A module holds unrelated responsibilities |
| Symptom when bad | Changing A forces changes in B, C, D | Every change touches the same big class |
| Typical fix | Depend on interfaces, pass collaborators in, hide data | Split by responsibility, move behaviour next to its data |

### Kinds of coupling (from worse to better)

- **Content coupling:** one module reaches into another's private data or logic, for example via reflection or by relying on the exact layout of its internal fields.
- **Common coupling:** modules share global mutable state, such as a static map everyone writes to. The dependency is invisible in signatures.
- **External coupling:** modules depend on the same externally imposed format or protocol, such as a file layout or a device interface.
- **Control coupling:** one module passes a flag that tells another *how* to behave, like `process(order, true, false)`. The caller must know the callee's internal branches.
- **Stamp coupling:** passing a whole record when only one field is needed. The callee now depends on the shape of the full record.
- **Data coupling:** passing only the simple data that is required. This is the loosest practical form.

### Kinds of cohesion (from worse to better)

- **Coincidental:** things are together by accident, as in a `Utils` class.
- **Logical:** grouped because they are the same *kind* of thing, such as "all validators", but unrelated in purpose.
- **Temporal:** grouped because they run at the same time, like a `startup()` method that does ten unrelated tasks.
- **Procedural:** grouped because the steps must happen in a certain order, even if they serve different goals.
- **Communicational:** parts work on the same data.
- **Sequential:** the output of one part feeds the next, like a parse-validate-save pipeline for one input.
- **Functional:** every part contributes to one well-defined task. This is the goal.

> **Interview tip:** You rarely need to recite all seven kinds of cohesion. Knowing the two ends (coincidental and functional) and being able to say "this class has logical cohesion because a flag picks one of several unrelated behaviours" shows more understanding than reciting the list.

### Why they move together

Low coupling and high cohesion reinforce each other. When related behaviour sits together, fewer messages need to cross module boundaries, so coupling drops naturally. When a class is a grab-bag, it needs collaborators for every one of its jobs, so its outgoing dependencies grow. In practice you fix both with the same moves: put behaviour next to the data it uses, split classes along their reasons to change, and make the remaining links narrow and explicit.

> **Key insight:** Coupling is not bad in itself; a system with zero coupling does nothing. What hurts is coupling that is *hidden* (globals, static calls), *wide* (knowing many methods or fields), or *to something volatile* (a concrete class that changes often). Aim for few, narrow, explicit dependencies on stable things.

### Coupling in the wider vocabulary

Several neighbouring ideas are really coupling rules in disguise. The [Law of Demeter](#law-of-demeter) limits how many objects a method may know about, which reduces structural coupling. The [Dependency Inversion Principle](#dependency-inversion-principle-dip) says to couple to abstractions rather than concrete details. [Single Responsibility](#single-responsibility-principle-srp) is a cohesion rule at class level. Meilir Page-Jones later generalised coupling as *connascence*: two pieces of code are connascent if changing one requires changing the other, and some forms (agreeing on a name) are much weaker than others (agreeing on the order of positional arguments or on timing).

There is also **temporal coupling** in the runtime sense, where one call must happen before another (`init()` before `use()`). It does not show up in a dependency graph, so it is easy to miss; constructors that fully initialise an object remove it.

## How it works in code

The tangled version. `LibraryManager` mixes catalogue, fines and email, and it builds its own mail client.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        LibraryManager lib = new LibraryManager();
        lib.addBook("Clean Architecture");
        lib.addBook("Domain-Driven Design");
        System.out.println("Search 'domain': " + lib.search("domain"));
        System.out.println("Fine: Rs " + lib.returnBook("Asha", "Clean Architecture", 6));
    }
}

class SmtpMailer {
    void send(String to, String body) { System.out.println("[SMTP] to " + to + ": " + body); }
}

class LibraryManager {
    private final List<String> catalogue = new ArrayList<>();
    private final SmtpMailer mailer = new SmtpMailer();       // hard-wired dependency

    void addBook(String title) { catalogue.add(title); }

    List<String> search(String word) {                        // catalogue concern
        List<String> hits = new ArrayList<>();
        for (String t : catalogue) if (t.toLowerCase().contains(word)) hits.add(t);
        return hits;
    }

    int returnBook(String member, String title, int daysLate) {
        int fine = daysLate * 5;                              // fine concern
        if (fine > 0) {                                       // messaging concern
            mailer.send(member, "You returned '" + title + "' late. Fine: Rs " + fine);
        }
        return fine;
    }
}
```

```output
Search 'domain': [Domain-Driven Design]
[SMTP] to Asha: You returned 'Clean Architecture' late. Fine: Rs 30
Fine: Rs 30
```

Three problems are visible. `search` and `returnBook` share no fields, a sign of low cohesion. The fine rule is a bare expression buried among I/O. And the only way to run `returnBook` without sending a real email is to edit the class, because `new SmtpMailer()` is inside it.

The cohesive, loosely coupled version. Each class has one job, and the desk depends on a `Notifier` interface that is handed to it. The same desk class works with the SMTP adapter in production and with a recording notifier in a test.

```java
import java.util.*;
import java.util.stream.Collectors;

public class Main {
    public static void main(String[] args) {
        Catalogue catalogue = new Catalogue(Arrays.asList("Clean Architecture", "Domain-Driven Design"));
        System.out.println("Search 'domain': " + catalogue.search("domain"));

        ReturnDesk liveDesk = new ReturnDesk(new FinePolicy(5, 3), new SmtpNotifier());
        System.out.println("Fine: Rs " + liveDesk.returnBook("Asha", "Clean Architecture", 6));

        RecordingNotifier recorder = new RecordingNotifier();   // what a unit test would use
        ReturnDesk testDesk = new ReturnDesk(new FinePolicy(5, 3), recorder);
        System.out.println("Fine: Rs " + testDesk.returnBook("Ravi", "Domain-Driven Design", 2));
        System.out.println("Fine: Rs " + testDesk.returnBook("Meera", "Clean Architecture", 4));
        System.out.println("Recorded: " + recorder.sent);
    }
}

class Catalogue {                                    // functional cohesion: searching titles
    private final List<String> titles;
    Catalogue(List<String> titles) { this.titles = Collections.unmodifiableList(new ArrayList<>(titles)); }
    List<String> search(String word) {
        return titles.stream().filter(t -> t.toLowerCase().contains(word))
                .collect(Collectors.toList());
    }
}

class FinePolicy {                                   // functional cohesion: the fine rule
    private final int perDay, graceDays;
    FinePolicy(int perDay, int graceDays) { this.perDay = perDay; this.graceDays = graceDays; }
    int fineFor(int daysLate) { return Math.max(0, daysLate - graceDays) * perDay; }
}

interface Notifier { void notify(String member, String message); }

class SmtpNotifier implements Notifier {             // production adapter
    public void notify(String member, String message) {
        System.out.println("[SMTP] to " + member + ": " + message);
    }
}

class RecordingNotifier implements Notifier {        // test double
    final List<String> sent = new ArrayList<>();
    public void notify(String member, String message) { sent.add(member + ": " + message); }
}

class ReturnDesk {                                   // data coupling + injected abstractions
    private final FinePolicy policy;
    private final Notifier notifier;
    ReturnDesk(FinePolicy policy, Notifier notifier) { this.policy = policy; this.notifier = notifier; }

    int returnBook(String member, String title, int daysLate) {
        int fine = policy.fineFor(daysLate);
        if (fine > 0) notifier.notify(member, "Late return of '" + title + "', fine Rs " + fine);
        return fine;
    }
}
```

```output
Search 'domain': [Domain-Driven Design]
[SMTP] to Asha: Late return of 'Clean Architecture', fine Rs 15
Fine: Rs 15
Fine: Rs 0
Fine: Rs 5
Recorded: [Meera: Late return of 'Clean Architecture', fine Rs 5]
```

The new "three grace days" rule lives in `FinePolicy` alone. The mail server can be swapped for SMS, or for the recording notifier in tests, without touching the desk. Notice that `ReturnDesk` receives plain values (`member`, `title`, `daysLate`) rather than a whole `Member` object it would have to dig into: that is data coupling. `ReturnDesk` still depends on the concrete `FinePolicy`; that is a deliberate choice, because the policy is pure, fast and has no infrastructure, so there is nothing to gain from an interface yet.

> **Watch out:** Introducing an interface does not by itself lower coupling. If `Notifier` had ten methods mirroring every SMTP option, the desk would still be coupled to SMTP concepts, just through an extra file. The interface must be shaped by what the *client* needs, here one `notify` call.

### Measuring it

You can get rough signals from tools. Static analysers report **afferent coupling** (Ca, how many classes depend on this one) and **efferent coupling** (Ce, how many this one depends on). Robert C. Martin combined them into *instability*, I = Ce / (Ca + Ce): a class many others depend on, and which depends on little, is stable and should be abstract. Cohesion metrics such as LCOM ("lack of cohesion of methods", from Chidamber and Kemerer's object-oriented metrics suite) look at whether methods in a class share the same fields. A class where half the methods use one set of fields and half use another is two classes sharing a file. Treat the numbers as prompts, not goals.

A cheaper manual test is the **change scenario**. Pick three likely changes (a new fine rule, SMS instead of email, a new search filter) and count how many classes each one touches. In the tangled version all three land in `LibraryManager`. In the refactored version each lands in exactly one class, and no class receives two of them.

## Diagram

```mermaid
classDiagram
    class ReturnDesk {
        +returnBook()
    }
    class FinePolicy {
        +fineFor()
    }
    class Notifier {
        <<interface>>
        +notify()
    }
    class SmtpNotifier {
        +notify()
    }
    class RecordingNotifier {
        +sent
        +notify()
    }
    class Catalogue {
        +search()
    }
    ReturnDesk --> FinePolicy
    ReturnDesk --> Notifier
    Notifier <|.. SmtpNotifier
    Notifier <|.. RecordingNotifier
```

`ReturnDesk` depends only on a fine policy and the `Notifier` interface, with SMTP and recording implementations plugged in from outside, while `Catalogue` stands alone with its single job.

## When to use it and when not to

| Push for it | Do not overdo it |
|---|---|
| Domain logic that changes often (fines, pricing, discount rules) | Splitting a tiny class into pieces that each have one line |
| Boundaries to infrastructure (mail, database, payment gateway, clock) | Adding interfaces for classes that will never vary or need test doubles |
| Code shared by several teams, where a change ripples into other people's work | Breaking apart things that always change together; that lowers cohesion |
| Classes that are hard to unit test because they build their own collaborators | Chasing metric targets instead of real change scenarios |

Trade-off: loose coupling usually adds indirection (an interface, constructor wiring, maybe an event). It pays off at boundaries and for volatile rules. Inside a small, stable module, direct calls between concrete classes are fine and easier to follow.

## Real-world usage

- **JDBC:** application code is written against `java.sql.Connection`, `PreparedStatement` and `ResultSet` interfaces, and the concrete driver (PostgreSQL, MySQL) is plugged in through `DriverManager` or a `javax.sql.DataSource`. Changing databases does not change the calling code's types.
- **SLF4J:** libraries log through the `org.slf4j.Logger` facade, so they are not coupled to Logback or Log4j 2; the application chooses the binding at deploy time.
- **Package-private access in the JDK:** classes such as `java.util.HashMap.Node` are package-private, so code outside `java.util` cannot depend on how the map stores entries, which blocks content coupling to internals.
- **`java.util.ServiceLoader`:** discovers implementations of an interface at runtime, so the caller is coupled only to the service interface, not to the provider classes.
- **Apache Kafka:** producers and consumers never reference each other; they share only a topic name and a message format, which is external coupling replacing direct calls.
- **`java.beans.PropertyChangeSupport`:** a bean fires a `PropertyChangeEvent` and any number of registered `PropertyChangeListener`s react, so the publisher does not know who listens.

## In an LLD interview

Coupling and cohesion are the language you use to defend almost every class boundary.

- **Parking lot:** a `ParkingLot` class that assigns spots, computes fees and prints tickets has low cohesion. Interviewers like to see a separate `FeeCalculator` (or pricing strategy) and a `SpotAllocator`, so that a new pricing rule does not touch allocation code.
- **Notification service:** the `NotificationService` should depend on a `Channel` interface (email, SMS, push) rather than constructing `SmtpClient` itself. Adding WhatsApp then touches one new class.
- **Splitwise:** balance calculation (`BalanceSheet`) and split rules (`EqualSplit`, `PercentSplit`) should not be mixed into the `Expense` entity's persistence or the UI formatting. A common follow-up is "add a new split type": a cohesive design answers with one new class.

**What to say:** "I want each class to have one clear job, so changes stay in one place: that is high cohesion. Between classes I keep dependencies narrow and explicit, passing collaborators in through the constructor and depending on small interfaces at the boundaries like payment and notifications. That is low coupling, and it is also what lets me unit test the fee logic without a database. I don't add interfaces everywhere, only where something actually varies or touches infrastructure."

**Red flags interviewers notice:**

- A "Manager" or "System" class holding every method in the design.
- `new EmailService()` or static calls to a global `Config` inside business classes.
- Boolean flags that switch a method between unrelated behaviours.
- An interface for every class, including pure value objects, with no reason given.

## Common mistakes

- **Creating collaborators with `new` inside business classes.** It hard-wires the concrete type and blocks substitution; pass them in instead (see [Dependency Injection](#dependency-injection-di)).
- **Global mutable state.** Static maps or singletons that many classes write to create hidden common coupling; give each class the state it needs explicitly, and make shared state immutable where possible.
- **Boolean control flags.** `send(msg, true)` couples the caller to the callee's internal branches; use two well-named methods or a strategy object.
- **"Utils" and "Manager" dumping grounds.** These names often signal coincidental cohesion; move each helper next to the data it works on, or into a class named after its single job.
- **Interfaces that mirror the implementation.** A wide interface copied from one concrete class keeps the coupling; design the interface from the client's point of view.
- **Splitting by layer only.** Ten classes that each touch a feature's data in different layers can be loosely coupled yet weakly cohesive overall; keep feature logic close together, for example by packaging by feature.

## Interview questions

**Q: How would you define coupling and cohesion in one sentence each?**
Coupling is the degree to which one module depends on the internals or concrete types of others. Cohesion is the degree to which the responsibilities inside a module belong together.

**Q: Why do we want low coupling and high cohesion?**
Together they keep changes local. A focused module changes for one reason, and loose links mean that change does not ripple to other modules. They also make unit testing easier because collaborators can be replaced with test doubles.

**Q: What are some ways to reduce coupling?**
Depend on small interfaces rather than concrete classes, inject collaborators through constructors, pass only the data needed, hide internal structure (see [Law of Demeter](#law-of-demeter)), and communicate through events where the caller does not need an immediate answer.

**Q: What are the types of cohesion?**
From weakest to strongest: coincidental, logical, temporal, procedural, communicational, sequential and functional. Functional cohesion, where everything serves one task, is the target.

**Q: Can coupling ever be zero?**
No. Modules that never interact cannot form a system. The aim is necessary, explicit and stable coupling: a few narrow dependencies on things that change rarely.

**Q: How does SRP relate to cohesion?**
[SRP](#single-responsibility-principle-srp) is essentially a rule for high cohesion at the class level: a class should group what changes for the same reason. Following it tends to produce functionally cohesive classes.

**Q: What is the difference between stamp coupling and data coupling?**
Stamp coupling passes a whole structure when the callee uses only part of it, so the callee depends on the structure's shape. Data coupling passes only the values needed. Stamp coupling is not always wrong: passing a small, stable value object can be clearer than five loose parameters.

**Q: Follow-up: you replaced direct calls with an event bus and now nothing imports anything else. Is coupling gone?**
No, it has moved. Publishers and listeners are still coupled on the event name, the payload shape and often the ordering of handlers, but the compiler no longer checks it. That is weaker static coupling and harder-to-see runtime coupling, so it is worth it only when the decoupling buys independent deployment or many optional listeners.

**Q: Follow-up: a class has high LCOM but the team says it is cohesive. Who is right?**
Possibly the team. LCOM counts shared field usage, so a class of pure functions, or one whose methods each use a different field of one concept, can score badly while being focused. Check with change scenarios: if all its methods change for the same business reason, it is cohesive regardless of the metric.

## Practice

A food delivery app has `DeliveryService.fee(Order order, boolean express)`. It reads `AppConfig.FEE_PER_KM` and `AppConfig.BASE_FEE` from a static global map, digs into `order.getCustomer().getAddress().getDistanceKm()`, and uses the boolean to add an express surcharge. During a festival the business wants a zero base fee in one city only, which is impossible because the config is global. Refactor for low coupling and high cohesion, and show both standard and express quotes plus a festive configuration.

**Hint:** Replace the global and the flag with injected fee policies, and pass only the distance.

<details>
<summary>Show solution</summary>

`FeePolicy` is a one-method interface, and the express rule is a decorator around any base policy instead of a flag. `DeliveryQuoter` receives its policies through the constructor (no common coupling) and takes only `distanceKm` (data coupling instead of a chain through `Order`). A festive city simply gets its own quoter.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, FeePolicy> policies = new HashMap<>();
        policies.put("STANDARD", new DistanceFee(20, 8));
        policies.put("EXPRESS", new SurchargedFee(new DistanceFee(20, 8), 40));
        DeliveryQuoter quoter = new DeliveryQuoter(policies);

        System.out.println("Standard, 5 km: Rs " + quoter.quote("STANDARD", 5));
        System.out.println("Express, 5 km:  Rs " + quoter.quote("EXPRESS", 5));

        DeliveryQuoter festive = new DeliveryQuoter(
                Collections.singletonMap("STANDARD", (FeePolicy) new DistanceFee(0, 10)));
        System.out.println("Festive, 5 km:  Rs " + festive.quote("STANDARD", 5));
    }
}

interface FeePolicy { int feeFor(int distanceKm); }

final class DistanceFee implements FeePolicy {
    private final int base, perKm;
    DistanceFee(int base, int perKm) { this.base = base; this.perKm = perKm; }
    public int feeFor(int distanceKm) { return base + perKm * distanceKm; }
}

final class SurchargedFee implements FeePolicy {       // decorator instead of a boolean flag
    private final FeePolicy inner; private final int surcharge;
    SurchargedFee(FeePolicy inner, int surcharge) { this.inner = inner; this.surcharge = surcharge; }
    public int feeFor(int distanceKm) { return inner.feeFor(distanceKm) + surcharge; }
}

class DeliveryQuoter {
    private final Map<String, FeePolicy> policies;     // injected, no global config
    DeliveryQuoter(Map<String, FeePolicy> policies) { this.policies = new HashMap<>(policies); }

    int quote(String speed, int distanceKm) {          // data coupling: only what it needs
        FeePolicy policy = policies.get(speed);
        if (policy == null) throw new IllegalArgumentException("Unknown speed: " + speed);
        return policy.feeFor(distanceKm);
    }
}
```

```output
Standard, 5 km: Rs 60
Express, 5 km:  Rs 100
Festive, 5 km:  Rs 50
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Coupling | Between modules, keep it low, narrow and explicit |
| Cohesion | Inside a module, keep it high |
| Worst coupling | Content and global shared state |
| Best coupling | Data coupling through small, client-shaped interfaces |
| Best cohesion | Functional: one task |
| Metrics | Ca, Ce, instability, LCOM are prompts, not goals |
| Manual test | Count classes touched per likely change |
| Quick fixes | Inject dependencies, move behaviour to its data, split mixed classes |

## Quiz

```quiz
[
  {"q": "A class named Utils contains date formatting, email validation and a retry helper. Its cohesion is best described as:", "options": ["Functional", "Sequential", "Coincidental", "Communicational"], "answer": 2, "why": "The methods share nothing except the file they live in."},
  {"q": "Moving returnBook from LibraryManager into ReturnDesk, which change most directly reduced coupling?", "options": ["Making all its fields public", "Receiving a Notifier interface through the constructor instead of creating SmtpMailer inside", "Adding more methods to it", "Moving it into the same file as Catalogue"], "answer": 1, "why": "Depending on an injected abstraction removes the hard link to a concrete mail client."},
  {"q": "Passing a boolean flag that selects which branch the callee runs is an example of:", "options": ["Data coupling", "Functional cohesion", "Loose coupling", "Control coupling"], "answer": 3, "why": "The caller is steering the callee's internal logic."},
  {"q": "Several classes read and write a public static Map of settings. What kind of coupling is this?", "options": ["Common coupling", "Data coupling", "Stamp coupling", "No coupling, since they never call each other"], "answer": 0, "why": "Shared global mutable state couples every reader to every writer, even without direct calls."},
  {"q": "A team replaces all direct calls with events on a bus. Which statement is most accurate?", "options": ["Coupling is now zero", "Static coupling drops but runtime coupling on event names and payloads remains, and is harder to see", "Cohesion automatically increases", "The compiler now checks the contracts more strictly"], "answer": 1, "why": "Events move coupling from compile-time types to runtime conventions; it does not disappear."}
]
```
