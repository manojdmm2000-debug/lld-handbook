---
title: YAGNI (You Aren’t Gonna Need It)
importance: High
minutes: 16
summary: Why you should build only what current requirements need, what speculative generality costs, and how YAGNI differs from careless design.
---

> **In one line:** Do not build a feature, option or abstraction until a real requirement needs it; build for today and keep the code easy to change tomorrow.

> **Analogy:** Packing for a weekend trip, you could bring snow boots, a tuxedo and a tent "just in case", and then drag a heavy suitcase everywhere while wearing jeans. Pack for the trip you have and buy what you truly need on the way. The analogy breaks for things you cannot buy later, like a passport: some decisions are irreversible and deserve thought before you leave.

A small shop asks for one inventory feature: when a product's stock falls below its reorder level, put it on a reorder list. The developer imagines the future. Maybe there will be several warehouses, alerts over SMS and Slack, pluggable threshold policies, multiple currencies. Two weeks later the shop has a framework with several interfaces, a configuration object and flags that are always false, and only one code path is ever used. Then the real second request arrives, "group the reorder list by supplier", and it fits none of the guessed extension points. YAGNI is the discipline that would have saved those two weeks.

## The idea

YAGNI comes from Extreme Programming (XP), and Ron Jeffries is the name most associated with it. His point was that a feature you merely predict is not yet a feature you need. It sits next to an XP motto, "do the simplest thing that could possibly work", and it only makes sense together with XP's other practices: refactoring, automated tests and small releases.

### The four costs of a speculative feature

Martin Fowler's well-known essay on YAGNI frames the argument economically. A speculative feature has costs that arrive whether or not the feature is ever used:

| Cost | What it means |
|---|---|
| Cost of build | Time spent now instead of on features users asked for |
| Cost of delay | The real feature ships later because effort went elsewhere |
| Cost of carry | Every later change must read, compile, test and work around the unused code |
| Cost of repair | Guesses are often wrong; the speculative design must be undone when the real need differs |

The last point is the big one. Predictions about future requirements are usually wrong in the details, and the details are what decide the design. An abstraction built from a guess tends to point in the wrong direction, and then it actively resists the real change.

> **Key insight:** Even when you guess the future feature correctly, building it early still costs you the delay and the carry. YAGNI wins in both cases: the guess was wrong, or the guess was right but the work could have been done later with better information.

### YAGNI is about features, not quality

YAGNI is **not** permission to write sloppy code. It is about features and generality, not about quality. You still write clean, tested, well-named code with sensible boundaries. In fact, YAGNI only works when the code is easy to change, because that is what makes "add it later" cheap. Refactoring and good tests are the safety net that lets you say no to speculation. A codebase that is hard to change pushes people towards speculation, because "later" looks frightening.

What YAGNI does not forbid:

- **Choices that are very expensive to reverse later**, such as a public API's shape, a database key strategy, a data format shipped to devices, or a security model.
- **Basic hygiene**: validation, error handling, logging, sensible names.
- **Interfaces that already earn their place**, because there are two real implementations or because a test needs a seam right now.

### Speculative generality

In Fowler's *Refactoring* catalogue, unused abstraction has its own code smell name: **speculative generality**. Its symptoms are abstract classes with one subclass, parameters that every caller passes the same value for, methods named for a use case that does not exist, and hooks nobody calls. The refactorings are the reverse moves: inline the class, remove the parameter, collapse the hierarchy.

> **Watch out:** "We might need it" and "we will need it next sprint" are different. If the second feature is already committed and starting soon, designing for it now is planning, not speculation. YAGNI targets guesses, not the known roadmap.

### How it relates to neighbouring principles

YAGNI decides *what* to build; [KISS](#kiss-keep-it-simple-stupid) decides *how* to build it plainly. The [Open/Closed Principle](#open-closed-principle-ocp) asks for extension points, and YAGNI says to add each one when the first real variation appears. Both meet in the larger question of [Overengineering vs Good Design](#overengineering-vs-good-design).

## How it works in code

Here is the speculative version. It supports alert channels, threshold policies and warehouses, but the shop has one warehouse, one rule and no alert channel beyond the reorder list.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        InventoryConfig config = new InventoryConfig("MAIN", "INR", true, false);
        Inventory inv = new Inventory(config, new FixedThresholdPolicy(),
                Collections.singletonList(new ReorderListChannel()));
        inv.addProduct(new Product("Rice 5kg", 12, 10));
        inv.addProduct(new Product("Olive oil", 4, 6));
        inv.sell("Rice 5kg", 3);
        inv.sell("Olive oil", 1);
        System.out.println("Reorder: " + ReorderListChannel.LIST);
    }
}

final class Product {
    private final String name;
    private final int stock, reorderLevel;
    Product(String name, int stock, int reorderLevel) { this.name = name; this.stock = stock; this.reorderLevel = reorderLevel; }
    String name() { return name; }
    int stock() { return stock; }
    int reorderLevel() { return reorderLevel; }
}

final class InventoryConfig {
    private final String warehouse, currency;
    private final boolean alerts, multiWarehouse;
    InventoryConfig(String warehouse, String currency, boolean alerts, boolean multiWarehouse) {
        this.warehouse = warehouse; this.currency = currency; this.alerts = alerts; this.multiWarehouse = multiWarehouse;
    }
    String warehouse() { return warehouse; }
    String currency() { return currency; }
    boolean alerts() { return alerts; }
    boolean multiWarehouse() { return multiWarehouse; }
}

interface ThresholdPolicy { boolean needsReorder(Product p); }
class FixedThresholdPolicy implements ThresholdPolicy {
    public boolean needsReorder(Product p) { return p.stock() < p.reorderLevel(); }
}

interface AlertChannel { void send(Product p, String warehouse); }
class ReorderListChannel implements AlertChannel {
    static final List<String> LIST = new ArrayList<>();
    public void send(Product p, String warehouse) { LIST.add(p.name()); }
}

class Inventory {
    private final Map<String, Map<String, Product>> byWarehouse = new HashMap<>();
    private final InventoryConfig config;
    private final ThresholdPolicy policy;
    private final List<AlertChannel> channels;

    Inventory(InventoryConfig c, ThresholdPolicy p, List<AlertChannel> ch) {
        config = c; policy = p; channels = ch;
    }

    void addProduct(Product p) {
        byWarehouse.computeIfAbsent(config.warehouse(), w -> new HashMap<>()).put(p.name(), p);
    }

    void sell(String name, int qty) {
        Map<String, Product> stock = byWarehouse.get(config.warehouse());
        Product p = stock.get(name);
        Product updated = new Product(p.name(), p.stock() - qty, p.reorderLevel());
        stock.put(name, updated);
        if (config.alerts() && policy.needsReorder(updated)) {
            for (AlertChannel c : channels) c.send(updated, config.warehouse());
        }
    }
}
```

```output
Reorder: [Rice 5kg, Olive oil]
```

Look at the symptoms: `currency` and `multiWarehouse` are never read, the warehouse map always has one key, the policy interface has one implementation, and the "channel" writes to a static list. Meanwhile something today's requirement does need is missing: nothing stops selling more than is in stock.

Now the version built for the requirement that exists.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Inventory inv = new Inventory();
        inv.addProduct(new Product("Rice 5kg", 12, 10));
        inv.addProduct(new Product("Olive oil", 4, 6));
        inv.sell("Rice 5kg", 3);
        inv.sell("Olive oil", 1);
        System.out.println("Reorder: " + inv.reorderList());
    }
}

class Product {
    private final String name;
    private final int reorderLevel;
    private int stock;

    Product(String name, int stock, int reorderLevel) {
        this.name = name; this.stock = stock; this.reorderLevel = reorderLevel;
    }

    void remove(int qty) {
        if (qty <= 0 || qty > stock) throw new IllegalArgumentException("bad quantity: " + qty);
        stock -= qty;
    }

    boolean belowReorderLevel() { return stock < reorderLevel; }
    String name() { return name; }
}

class Inventory {
    private final Map<String, Product> products = new LinkedHashMap<>();
    private final Set<String> reorderList = new LinkedHashSet<>();

    void addProduct(Product p) { products.put(p.name(), p); }

    void sell(String name, int qty) {
        Product p = products.get(name);
        if (p == null) throw new IllegalArgumentException("unknown product: " + name);
        p.remove(qty);
        if (p.belowReorderLevel()) reorderList.add(name);
    }

    List<String> reorderList() { return Collections.unmodifiableList(new ArrayList<>(reorderList)); }
}
```

```output
Reorder: [Rice 5kg, Olive oil]
```

Same behaviour, noticeably less code, and no dead options. Note what the lean version still has: quantity validation, encapsulated stock, and a set that avoids duplicate entries. Those serve today's requirement, so they are not speculation.

When the "group by supplier" request arrives, adding a `supplier` field and a grouping method to this small model is a ten-minute change. In the speculative version you would first have to work out which of the existing abstractions it belongs to, and the honest answer is none of them.

> **Interview tip:** Interviewers often ask "what if we later need multiple warehouses?" to test exactly this. Do not rush to add it. Say where it would go ("`Inventory` would key stock by warehouse, and `sell` would take a warehouse id") and that the current shape makes that change small.

### Where the line sits

A useful test is to ask: "Which current user story or acceptance criterion needs this?" If you cannot point to one, it is speculation. A second test: "If I add this later, what does it cost?" If the later cost is small (an extra class, a new method), wait. If the later cost is large and irreversible (a public REST contract, a stored data format), think now, but design only the minimal seam rather than the full feature.

## Diagram

```mermaid
classDiagram
    class Inventory {
        -products
        -reorderList
        ~addProduct()
        ~sell()
        ~reorderList()
    }
    class Product {
        -name
        -stock
        -reorderLevel
        ~remove()
        ~belowReorderLevel()
        ~name()
    }
    Inventory "1" o-- "*" Product : holds
```

The lean design is just two classes: `Inventory` holds products and the reorder list, and `Product` guards its own stock; no policy, channel or config types exist until a requirement asks for them.

## When to use it and when not to

| Apply YAGNI to | Think ahead about |
|---|---|
| Optional settings and feature flags no one asked for | Public API contracts that other teams or customers will rely on |
| Extra layers "in case we change databases" | Persistent data formats and primary keys |
| Generic type parameters with one real type | Security and privacy design |
| Plugin systems with one plugin | Concurrency model for shared state |
| Multi-tenant or multi-region support before the first customer | Anything legally or contractually required |

Trade-off: YAGNI assumes refactoring is cheap. In a codebase without tests, or across a boundary you cannot change easily (a mobile app already installed on devices, a library used by other companies), the cost of adding later rises and some foresight becomes reasonable. The answer then is usually a small, deliberate seam, such as a version field in a message format, not the full speculative feature.

## Real-world usage

- **Extreme Programming**: YAGNI is one of XP's core practices, paired with "the simplest thing that could possibly work", refactoring and test-driven development.
- **Martin Fowler's "Yagni" essay** names the cost of build, delay, carry and repair, and is the usual reference when teams argue about speculative features.
- **`java.util.function` in Java 8**: the package ships a fixed set of functional interfaces, with primitive specialisations mainly for `int`, `long` and `double` (none for `float`, `short` or `char`) and none taking more than two arguments; anything else is left for you to declare when you actually need it.
- **`java.util.Optional` in Java 8**: it started with a deliberately small API meant for return values; later JDK releases added methods such as `ifPresentOrElse` and `isEmpty` only after real usage showed the need.
- **Fowler's *Refactoring* catalogue** lists "Speculative Generality" as a code smell, with refactorings such as Collapse Hierarchy and Inline Class to remove it.

## In an LLD interview

- **Parking lot**: build spots, vehicles, tickets and payment for the stated vehicle types. EV charging, valet mode or multi-city lots should be mentioned as extensions, not built, unless asked.
- **Logger**: log levels and one or two appenders (console, file) are core. Async batching, remote shipping and log rotation policies are follow-ups; build them only if the interviewer asks.
- **BookMyShow**: seat locking and booking are essential. Dynamic surge pricing, recommendations or loyalty points are speculative unless listed in the requirements you clarified.

**What to say:** "I'll design for the requirements we agreed on and keep the model easy to extend. For example, I'm not building multi-warehouse support now, but stock is behind `Inventory`, so adding a warehouse key later only touches that class. The one thing I am thinking ahead on is the booking id format, because that's stored and shared with other systems and is hard to change."

**Red flags interviewers notice:**

- Config objects and boolean flags for features nobody mentioned.
- Interfaces with one implementation added "for flexibility" with no testing or variation reason.
- Spending the first half of the interview on extensibility while the core use case still does not work.
- Using "YAGNI" to dodge a requirement that was actually stated, such as concurrency or validation.

## Common mistakes

- **Using YAGNI to skip quality work.** Tests, validation and clear structure are needed now; they are not speculative features. Fix: apply YAGNI to features and generality only.
- **Building config switches for imagined variations.** A boolean such as `multiWarehouse` that is always false is code everyone must reason about. Fix: delete it until a requirement exists.
- **Adding an interface for every class.** An interface with one implementation and no testing need adds a file and a jump. Fix: introduce it when a second implementation or a test seam is real.
- **Ignoring irreversible decisions.** Saying "YAGNI" about a public API's versioning strategy can be very costly later. Fix: separate cheap-to-change decisions from expensive ones and think ahead only about the latter.
- **Keeping speculative code "since it is already written".** Unused code still has a carrying cost. Fix: delete it; version control remembers it.
- **Treating a committed roadmap item as speculation.** If the feature is scheduled next sprint, designing for it is reasonable. Fix: ask how certain and how near the requirement is.

## Interview questions

**Q: What is YAGNI and where does it come from?**
It is the practice of not implementing functionality until it is actually required. It comes from Extreme Programming, alongside practices like refactoring and test-driven development that make later changes cheap.

**Q: Does YAGNI mean you never plan for change?**
No. It means you do not build speculative features. You still keep code modular and tested so it is easy to change, and you think carefully about decisions that are expensive to reverse, such as public contracts or stored data formats.

**Q: How do YAGNI and the Open/Closed Principle fit together?**
OCP suggests extension points, while YAGNI warns against building them too early. A common resolution is to add an extension point when the first real variation appears. Once a second payment method arrives, introduce the interface.

**Q: In an LLD interview, how do you avoid over-building without looking short-sighted?**
Implement the stated requirements cleanly, then say aloud where you would extend if a likely follow-up came, for example "if we add more vehicle types, this enum becomes a strategy". That shows foresight without paying for it in code.

**Q: What are the hidden costs of a speculative feature?**
The time to build it, the delay to real features, the ongoing cost of reading and testing it, and the cost of undoing it when the real requirement differs from the guess. The carry cost is paid on every future change, even if nobody uses the feature.

**Q: How is YAGNI different from KISS?**
YAGNI decides *what* to build: only what is needed. KISS decides *how* to build it: in the plainest way. You can violate KISS while obeying YAGNI by writing a needed feature in a convoluted way.

**Q: What is "speculative generality"?**
It is the code-smell name for abstractions built for futures that never came: abstract classes with one subclass, unused parameters, hooks nobody calls. The fix is to inline or collapse them until a real need appears.

**Q: Follow-up: the interviewer says "we will definitely need multi-currency next quarter". Do you build it now?**
I would design so it is easy to add, for example by using a `Money` type with an amount and currency rather than a bare `double`, because that choice is cheap now and costly to retrofit into stored data. I would not build exchange-rate services or conversion rules until the feature is actually being built.

**Q: Follow-up: is adding an interface just so you can mock a class in tests a YAGNI violation?**
No. Testability is a current need, so the interface has a real, present user: the test. The violation is adding interfaces with no current consumer, neither a second implementation nor a test.

## Practice

A college library wants a borrowing system: a member may hold at most 3 books, a loan lasts 14 days, and returning late costs Rs 5 per day. In the meeting, someone also mentions e-books, multiple branches, reservations and SMS reminders "at some point". Design and implement only what is required now, and show a refused fourth loan, an on-time return and a late return.

**Hint:** Three constants and one class with `issue` and `giveBack` cover every stated rule.

<details>
<summary>Show solution</summary>

`Library` keeps loans per member and enforces the three stated rules with named constants. Dates are passed in rather than read from the clock, which keeps the code testable. E-books, branches, reservations and reminders are left out entirely; each could be added later without rewriting this core.

```java
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.stream.*;

public class Main {
    public static void main(String[] args) {
        Library library = new Library();
        LocalDate june1 = LocalDate.of(2026, 6, 1);
        library.issue("M-7", "Dune", june1);
        library.issue("M-7", "Emma", june1);
        library.issue("M-7", "Ulysses", june1);
        try {
            library.issue("M-7", "Beloved", june1);
        } catch (IllegalStateException e) {
            System.out.println("Refused: " + e.getMessage());
        }
        System.out.println("Fine for Dune:  Rs " + library.giveBack("M-7", "Dune", june1.plusDays(10)));
        System.out.println("Fine for Emma:  Rs " + library.giveBack("M-7", "Emma", june1.plusDays(20)));
        System.out.println("Still on loan: " + library.loansOf("M-7"));
    }
}

final class Loan {
    private final String title;
    private final LocalDate issuedOn;
    Loan(String title, LocalDate issuedOn) { this.title = title; this.issuedOn = issuedOn; }
    String title() { return title; }
    LocalDate issuedOn() { return issuedOn; }
}

class Library {
    private static final int MAX_LOANS = 3;
    private static final int LOAN_DAYS = 14;
    private static final int FINE_PER_DAY = 5;

    private final Map<String, List<Loan>> loansByMember = new HashMap<>();

    void issue(String memberId, String title, LocalDate today) {
        List<Loan> loans = loansByMember.computeIfAbsent(memberId, id -> new ArrayList<>());
        if (loans.size() >= MAX_LOANS) {
            throw new IllegalStateException(memberId + " already has " + MAX_LOANS + " books");
        }
        loans.add(new Loan(title, today));
    }

    long giveBack(String memberId, String title, LocalDate today) {
        List<Loan> loans = loansByMember.getOrDefault(memberId, Collections.<Loan>emptyList());
        Loan loan = loans.stream().filter(l -> l.title().equals(title)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("no such loan: " + title));
        loans.remove(loan);
        long daysLate = ChronoUnit.DAYS.between(loan.issuedOn().plusDays(LOAN_DAYS), today);
        return Math.max(0, daysLate) * FINE_PER_DAY;
    }

    List<String> loansOf(String memberId) {
        return loansByMember.getOrDefault(memberId, Collections.<Loan>emptyList()).stream()
                .map(Loan::title).collect(Collectors.toList());
    }
}
```

```output
Refused: M-7 already has 3 books
Fine for Dune:  Rs 0
Fine for Emma:  Rs 30
Still on loan: [Ulysses]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Rule | Build for real, current requirements |
| Origin | Extreme Programming; Ron Jeffries |
| Four costs | Build, delay, carry, repair |
| Not an excuse for | Missing tests, validation or structure |
| Exception | Irreversible or very expensive-to-change decisions |
| Enabler | Refactoring plus good tests make "later" cheap |
| Smell name | Speculative generality |
| Test question | Which current story needs this? |

## Quiz

```quiz
[
  {"q": "Which is a YAGNI violation?", "options": ["Validating that a sale quantity is positive", "Writing a unit test for the reorder rule", "Adding SMS and Slack alert interfaces when only a reorder list was requested", "Naming a method belowReorderLevel"], "answer": 2, "why": "The alert channels serve an imagined future requirement, not a current one."},
  {"q": "Why does YAGNI depend on refactoring and tests?", "options": ["They make adding features later cheap and safe", "They make code run faster", "They replace the need for requirements", "They are required by the Java compiler"], "answer": 0, "why": "Postponing a feature only pays off if adding it later is low-risk."},
  {"q": "Which decision deserves upfront thought despite YAGNI?", "options": ["A logging helper's method name", "A boolean option nobody asked for", "An internal private method signature", "The shape of a public API used by external customers"], "answer": 3, "why": "Public contracts are expensive to change once others depend on them."},
  {"q": "You guessed a future feature correctly and built it early. Which cost did you still pay?", "options": ["None, a correct guess is free", "The cost of delay and the cost of carry", "Only the cost of repair", "Only compile time"], "answer": 1, "why": "Real features waited, and the unused code was carried through every change until it was needed."},
  {"q": "An interface exists only so a unit test can substitute a fake payment gateway. Under YAGNI it is:", "options": ["Justified, because the test is a current consumer", "A violation, because there is one production implementation", "Speculative generality", "Forbidden by the Open/Closed Principle"], "answer": 0, "why": "YAGNI targets abstractions with no present user; a test seam is a present need."}
]
```
