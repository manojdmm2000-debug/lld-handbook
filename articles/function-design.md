---
title: Function Design
importance: High
minutes: 17
summary: How to design methods that do one thing, take few arguments, avoid flag parameters and hidden side effects, shown by refactoring an inventory restock job.
---

> **In one line:** Good function design means each method does one clear thing at one level of abstraction, takes few well-typed arguments, returns its result instead of hiding it in side effects, and is named for what it does.

> **Analogy:** A well-designed function is like a single appliance in a kitchen: a kettle boils water, a toaster toasts, and you can replace either without rewiring the house. A badly designed one is a "breakfast machine" with a switch on the side that, when flipped, makes it toast instead of boil and also stops it beeping. The analogy stops working at scale: kitchens have a handful of appliances, while code has thousands of functions, so naming them well matters even more than keeping them small.

A grocery warehouse runs a nightly job that reads stock rows, skips bad lines, decides which items need restocking and prints purchase orders. It started as one `process(rows, urgentOnly)` method. Now the buying team wants the same plan as JSON for a dashboard, and a test for "salt with zero stock is always urgent". Neither is possible without copying the method, because parsing, deciding and printing are welded together, and a boolean flag changes the behaviour halfway through. Function design is about cutting work into pieces that can be read, reused and tested one at a time.

## The idea

Most function-level guidance boils down to a handful of rules. None is absolute, but each has a clear reason.

| Rule | Why it helps |
|---|---|
| **Do one thing** | A function you can describe without "and" can be named precisely (see [Naming Conventions](#naming-conventions)) and tested with a few cases |
| **One level of abstraction** | Mixing "plan the restock" with `split(",")` forces readers to switch between big picture and detail |
| **Few parameters** (0 to 3 is comfortable) | Long lists are easy to pass in the wrong order; group related values into an object |
| **No boolean flag arguments** | `process(rows, true)` hides two behaviours behind one name; two named methods are clearer |
| **Command-query separation** | A method either changes state (command) or returns information (query), not both, so reading a value never has surprising effects |
| **Return values, not output parameters** | `List<Order> plan(items)` is clearer than `void plan(items, List<Order> out)` |
| **Prefer pure functions for logic** | Same input, same output, no side effects: trivially testable and safe to reuse |
| **Guard clauses over deep nesting** | Handle invalid cases early and return, so the main path is not buried four indents deep |

### Command-query separation and its honest exceptions

Command-query separation (CQS) comes from Bertrand Meyer's work on the Eiffel language. A query answers a question and leaves the world unchanged; a command changes the world and returns nothing interesting. The payoff is that queries become safe to call anywhere: in a log line, in a debugger watch, twice in a row.

The JDK breaks CQS on purpose in a few places, and knowing them shows maturity. `Iterator.next()` both advances and returns, which is why calling `next()` twice in one loop iteration is a common bug. `Map.put` returns the previous value. `Queue.poll()` removes and returns. These combinations exist because the two halves must happen atomically or because the convenience is overwhelming. In concurrent code, separate "check" and "act" calls are actually wrong: `if (!map.containsKey(k)) map.put(k, v)` races, which is why `ConcurrentHashMap.putIfAbsent` and `computeIfAbsent` combine them.

> **Key insight:** CQS is a default, not a law. Combine a query and a command only when they must be atomic or when the combination is a well-known idiom. Otherwise, a method that both answers and changes things will eventually be called by someone who only wanted the answer.

### Levels of abstraction

Read a well-designed function top to bottom and every line should be the same kind of sentence. `planAll` says "keep items that need restock, turn each into an order". It does not suddenly index into an array. The technique is sometimes called the *stepdown rule*: each function calls the next level of detail, and you only read further down when you care. When you see a blank line followed by a comment like `// now calculate totals` inside a method, that is usually a function waiting to be extracted with the comment as its name.

### Parameters, flags and absence

- **Argument count.** Zero to two parameters are easy to call correctly; three is fine if they are of different types; beyond that, a parameter object (a small immutable class) names the values and gives validation a home.
- **Flags.** A boolean parameter means the function does two things. Replace it with two methods, or with an enum when there are more than two modes (`RenderMode.SUMMARY`, `RenderMode.FULL`), which also reads clearly at the call site.
- **Absence.** Returning `null` puts nothing in the signature to warn callers. Return `Optional<T>` for a single maybe-value, an empty collection for "no results", or throw a specific exception when absence is an error. `Optional` is meant as a return type; using it for fields and parameters is generally discouraged.

> **Interview tip:** When the interviewer says "this method is too long", do not answer with a line count. Say which responsibilities you can see (parse, validate, decide, format), name the function you would extract for each, and point out what becomes testable once you do. That shows you split by purpose, not by size.

### How small is small?

There is no correct line count. A useful test is whether you can extract a meaningful, well-named piece from the function. If you can, the function probably does more than one thing. A 15-line method with one clear purpose is fine; a 15-line method that parses, decides and prints is not.

## How it works in code

### Before: one method, many jobs, a flag

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<String> rows = Arrays.asList("SKU-1,rice 5kg,4,20", "SKU-2,sugar 1kg,30,25",
                                    "bad row", "SKU-3,salt 1kg,0,10", "SKU-4,tea 250g,12,16");
        new Inventory().process(rows, false);
        System.out.println("---");
        new Inventory().process(rows, true);
    }
}

class Inventory {
    // Parses, validates, decides, formats and prints. A flag changes what it does.
    void process(List<String> rows, boolean urgentOnly) {
        for (String r : rows) {
            String[] p = r.split(",");
            if (p.length == 4) {
                int stock = Integer.parseInt(p[2]);
                int min = Integer.parseInt(p[3]);
                if (stock < min) {
                    if (!urgentOnly || stock == 0 || stock < min / 4) {
                        int qty = min * 2 - stock;
                        System.out.println("ORDER " + p[0] + " " + p[1] + " x" + qty
                                + (stock == 0 || stock < min / 4 ? " URGENT" : ""));
                    }
                }
            } else {
                if (!urgentOnly) System.out.println("skip: " + r);
            }
        }
    }
}
```

```output
ORDER SKU-1 rice 5kg x36 URGENT
skip: bad row
ORDER SKU-3 salt 1kg x20 URGENT
ORDER SKU-4 tea 250g x20
---
ORDER SKU-1 rice 5kg x36 URGENT
ORDER SKU-3 salt 1kg x20 URGENT
```

Problems in `process`:

- It parses, validates, decides, computes and prints. To get a JSON report you would need a second copy.
- `urgentOnly` quietly changes two behaviours: which items are ordered and whether bad rows are reported. The urgency condition `stock == 0 || stock < min / 4` is also written twice, so the two copies can drift.
- It returns `void`. The only way to check its result in a test is to capture `System.out`.
- The interesting rule, `min * 2 - stock`, is buried four levels deep with no name.
- A row like `SKU-5,milk,many,8` would crash the whole job with `NumberFormatException`.

### After: small functions with single jobs

```java
import java.util.*;
import java.util.stream.Collectors;

public class Main {
    public static void main(String[] args) {
        List<String> rows = Arrays.asList("SKU-1,rice 5kg,4,20", "SKU-2,sugar 1kg,30,25", "bad row",
                "SKU-3,salt 1kg,0,10", "SKU-4,tea 250g,12,16", "SKU-5,milk 1L,many,8");
        StockFileParser parser = new StockFileParser();
        RestockPlanner planner = new RestockPlanner();

        List<StockItem> items = new ArrayList<>();
        for (String row : rows) {
            Optional<StockItem> item = parser.parse(row);
            if (item.isPresent()) items.add(item.get());
            else System.out.println("skip: " + row);
        }
        planner.planAll(items).forEach(System.out::println);
        System.out.println("---");
        planner.planCriticalOnly(items).forEach(System.out::println);
    }
}

final class StockItem {
    private final String sku, name;
    private final int onHand, reorderLevel;
    StockItem(String sku, String name, int onHand, int reorderLevel) {
        this.sku = sku; this.name = name; this.onHand = onHand; this.reorderLevel = reorderLevel;
    }
    String getSku() { return sku; }
    String getName() { return name; }
    int getOnHand() { return onHand; }
    int getReorderLevel() { return reorderLevel; }

    boolean needsRestock() { return onHand < reorderLevel; }
    boolean isCritical()   { return onHand == 0 || onHand < reorderLevel / 4; }
}

final class PurchaseOrder {
    private final String sku, name;
    private final int quantity;
    private final boolean urgent;
    PurchaseOrder(String sku, String name, int quantity, boolean urgent) {
        this.sku = sku; this.name = name; this.quantity = quantity; this.urgent = urgent;
    }
    boolean isUrgent() { return urgent; }

    @Override public String toString() {
        return "ORDER " + sku + " " + name + " x" + quantity + (urgent ? " URGENT" : "");
    }
}

class StockFileParser {
    private static final int FIELD_COUNT = 4;

    // One job: text in, item out. Returns empty instead of printing or throwing.
    Optional<StockItem> parse(String row) {
        String[] fields = row.split(",");
        if (fields.length != FIELD_COUNT) return Optional.empty();
        try {
            return Optional.of(new StockItem(fields[0], fields[1],
                    Integer.parseInt(fields[2]), Integer.parseInt(fields[3])));
        } catch (NumberFormatException e) {
            return Optional.empty();
        }
    }
}

class RestockPlanner {
    private static final int TARGET_MULTIPLE_OF_REORDER_LEVEL = 2;

    // Two clearly named functions instead of one function with a boolean flag.
    List<PurchaseOrder> planAll(List<StockItem> items) {
        return items.stream().filter(StockItem::needsRestock).map(this::orderFor).collect(Collectors.toList());
    }
    List<PurchaseOrder> planCriticalOnly(List<StockItem> items) {
        return planAll(items).stream().filter(PurchaseOrder::isUrgent).collect(Collectors.toList());
    }

    private PurchaseOrder orderFor(StockItem item) {
        return new PurchaseOrder(item.getSku(), item.getName(), reorderQuantity(item), item.isCritical());
    }

    // Pure: same input, same output, no side effects. Trivial to test.
    static int reorderQuantity(StockItem item) {
        return item.getReorderLevel() * TARGET_MULTIPLE_OF_REORDER_LEVEL - item.getOnHand();
    }
}
```

```output
skip: bad row
skip: SKU-5,milk 1L,many,8
ORDER SKU-1 rice 5kg x36 URGENT
ORDER SKU-3 salt 1kg x20 URGENT
ORDER SKU-4 tea 250g x20
---
ORDER SKU-1 rice 5kg x36 URGENT
ORDER SKU-3 salt 1kg x20 URGENT
```

What changed and why:

- **Parsing is its own function** and returns `Optional<StockItem>` instead of printing or crashing. Both a wrong field count and a non-numeric quantity become "empty", and the caller decides how to report it. `System.out` now appears only in `main`.
- **Rules live on the data.** `needsRestock()` and `isCritical()` are tiny query methods on `StockItem`, so the urgency condition exists once.
- **The flag became two methods.** `planAll` and `planCriticalOnly` read clearly at the call site; nobody has to remember what `true` meant. `planCriticalOnly` reuses `planAll` instead of duplicating the conditions.
- **The calculation is pure and named.** `reorderQuantity` has no side effects and a constant with a meaningful name, so a test is one line (more in [Unit Testing and Testability](#unit-testing-and-testability)): `assertEquals(36, reorderQuantity(new StockItem("S", "rice", 4, 20)))`.
- **Each function has one level of abstraction.** `planAll` speaks in "needs restock" and "order for", not in string splitting.

Bad rows are now reported once by the caller before planning, which is a deliberate improvement: reporting no longer depends on a flag.

> **Watch out:** Catching `NumberFormatException` and returning empty is right here because a bad row is an expected, recoverable input problem. Swallowing exceptions is not a general habit: if the file itself cannot be opened, that is a real failure and should propagate. Decide per case whether absence is normal or exceptional.

### Parameter objects

When a function needs many values that travel together, group them:

```java
// Hard to call correctly: which int is which?
PurchaseOrder order(String sku, String name, int onHand, int reorderLevel, int leadDays, boolean urgent);

// A parameter object names every value and can carry validation and behaviour
PurchaseOrder orderFor(StockItem item, SupplierTerms terms);
```

In Java 8 a parameter object is a small final class with private final fields, and its constructor (`if (onHand < 0) throw ...`) gives validation one home instead of repeating it at every call. An IDE generates the constructor and getters in seconds, so the boilerplate is not an excuse. (Later Java versions add records, which shorten this further.)

## Diagram

```mermaid
flowchart LR
    A[Raw rows] --> B[StockFileParser.parse]
    B -->|Optional empty| C[Caller reports skip]
    B -->|StockItem| D[RestockPlanner.planAll]
    D --> E[needsRestock and isCritical]
    D --> F[orderFor uses reorderQuantity]
    F --> G[PurchaseOrder list]
    G --> H[planCriticalOnly filters urgent]
    G --> I[Caller prints]
```

Data moves through small single-purpose functions, and only the caller at the edge decides how results are displayed.

## When to use it and when not to

| Apply strongly | Relax when |
|---|---|
| Business rules and calculations: make them pure and small | Simple glue code that just calls three things in order |
| Public APIs: few parameters, clear names, no flags | Private helpers used once, where splitting further adds only jumps |
| Code with tests: return values make assertions easy | Performance-critical loops where an extra allocation or call matters and is measured |
| Shared libraries: command-query separation prevents surprises | Well-known idioms that intentionally combine (`Iterator.next()`, `Map.put` returning the old value) |

Trade-off: splitting too far produces "ravioli code", dozens of two-line methods that force readers to jump around to follow one idea. Extract when the piece has a meaningful name and a reason to be reused or tested alone. Small methods are rarely a performance problem in Java: the JIT compiler inlines short, hot methods, so readability usually costs nothing at runtime.

## Real-world usage

- **`java.util.Optional`** was added in Java 8 specifically as a return type for "maybe no result", as in `Stream.findFirst()` and `Stream.max()`.
- **`java.time`** classes such as `LocalDate` are immutable and their methods are pure: `plusDays(1)` returns a new date instead of mutating, so calls can be chained and shared safely.
- **`ConcurrentHashMap.computeIfAbsent`** and `putIfAbsent` deliberately merge query and command so check-then-act is atomic.
- **Enum options instead of flags** appear across the JDK: `Files.write(path, bytes, StandardOpenOption.APPEND)` and `Files.copy(src, dst, StandardCopyOption.REPLACE_EXISTING)` read clearly where a `boolean` would not.
- **`Collections.unmodifiableList`** (and, from Java 10, `List.copyOf`) let a query return data without handing out a way to change internal state.

## In an LLD interview

- **ATM:** keep `planNotes(amount)` as a pure query that works out which notes to give, and `dispense(amount)` as the command that changes the cash inventory. Merging them into `withdraw(amount, preview)` is the classic flag mistake.
- **Parking lot fees:** `FeeCalculator.feeFor(ticket, exitTime)` should be a pure function of its inputs. Interviewers then ask for weekend rates or a new vehicle type, and a pure function with named helpers absorbs that easily.
- **Rate limiter:** `tryAcquire()` intentionally combines check and consume, like `Semaphore.tryAcquire()`, because separate `canAcquire()` and `acquire()` calls race under concurrency. Being able to explain why is a strong signal.

**What to say:** "I keep each method to one job at one level of abstraction. Calculations like fees or splits are pure functions that take inputs and return values, so I can test them directly. I avoid boolean flags by giving each behaviour its own method or an enum, and I separate queries from commands unless they must be atomic. Absence is an `Optional` or an empty list, never `null`."

**Red flags interviewers notice:**

- A method like `processOrder(order, true, false)` with unnamed boolean arguments.
- Getter-style methods that save, send or mutate.
- Business calculations that print instead of returning a value.
- A single 60-line method with comments acting as section headers.

## Common mistakes

- **Boolean flag parameters.** `render(order, true)` gives no clue at the call site. Fix: two methods or an enum argument like `RenderMode.SUMMARY`.
- **Hidden side effects.** A method named `checkStock()` that also reserves items surprises every caller. Fix: name commands as commands (`reserveStock`) and keep queries side-effect free.
- **Long parameter lists of the same type.** `order(int, int, int, int)` invites swapped arguments that compile fine. Fix: use a parameter object.
- **Returning `null` to signal "nothing".** Callers forget to check and crash later. Fix: return `Optional`, an empty list, or throw a specific exception.
- **Deep nesting.** Four nested `if`s hide the main path. Fix: guard clauses that return early.
- **Output parameters.** `void plan(items, List<Order> out)` makes the data flow invisible. Fix: return the list.
- **Mixing levels of abstraction.** A method that calls `planWeek()` and then does `line.substring(3, 7)` makes readers zoom in and out. Fix: push details into named helpers; [Code Readability](#code-readability) covers this at the statement level.

## Interview questions

**Q: What does "a function should do one thing" mean in practice?**
You should be able to describe it in one sentence without "and", and everything inside should be at the same level of abstraction. If you can extract a meaningful, independently nameable piece, the function was doing more than one thing.

**Q: Why are boolean flag arguments discouraged?**
They make one function do two different things and leave the call site unreadable (`process(rows, true)`). Two well-named methods, or an enum parameter, make intent explicit and simplify each implementation.

**Q: What is command-query separation?**
A rule from Bertrand Meyer: a method should either change state and return nothing meaningful (a command) or return a value without side effects (a query). It makes reads safe to call any number of times, including from logs and debuggers.

**Q: How many parameters is too many?**
There is no hard limit, but beyond three readers struggle, especially when several share a type. Group related values into a parameter object (an immutable value class), which also gives them a name and a place for validation.

**Q: Why prefer pure functions for business calculations?**
Pure functions depend only on their inputs and change nothing, so they are deterministic, easy to test, safe to call from multiple threads and easy to reuse. Side effects can then be pushed to the edges of the program.

**Q: What is wrong with returning null?**
Nothing in the signature warns the caller, so a missing check becomes a `NullPointerException` far from the cause. `Optional` for single values, empty collections for lists, or a specific exception communicate absence explicitly.

**Q: Follow-up: CQS says separate queries and commands, yet ConcurrentHashMap offers putIfAbsent. Is that bad design?**
No. Under concurrency, a separate `containsKey` then `put` is a race: two threads can both see "absent" and both insert. Combining check and act into one atomic operation is the correct design there, and the method name makes the combined effect obvious.

**Q: Follow-up: you split a method into ten tiny private methods and a reviewer says it is now harder to read. Who is right?**
Possibly the reviewer. Extraction helps only when each piece has a meaningful name and represents a real step; one-line wrappers that just forward calls add jumps without adding meaning. Inline the helpers that do not earn their name and keep the ones that do.

**Q: Should Optional be used for parameters and fields?**
Generally no. It was designed as a return type to signal a possibly-missing result; as a parameter it forces callers to wrap values and still allows `null` itself to be passed. Use overloads or a nullable parameter with clear documentation instead.

## Practice

An ATM class has `boolean withdraw(int amount, Map<Integer, Integer> notesOut, boolean preview)`. With `preview = true` it only fills `notesOut` with the notes it would give; with `false` it also removes them from the cassette; it returns `false` if the amount cannot be made. Redesign it with proper function design: no flag, no output parameter, a pure query for the plan and a command for dispensing. Show that previewing does not change the cassette and that an impossible amount is refused.

**Hint:** Make `planNotes(amount)` return `Optional<Map<...>>`, and have `dispense(amount)` call it and throw if it is empty.

<details>
<summary>Show solution</summary>

`planNotes` is the query: it computes a greedy note plan from the current cassette and returns it, changing nothing. `dispense` is the command: it reuses the query, throws a descriptive exception when the plan is empty, and only then updates the counts. The flag and the output parameter are both gone, and `notesLeft()` returns a read-only view.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<Integer, Integer> initial = new HashMap<>();
        initial.put(500, 2);
        initial.put(200, 3);
        initial.put(100, 1);
        CashCassette cassette = new CashCassette(initial);
        System.out.println("preview 1300: " + cassette.planNotes(1300).get());
        System.out.println("after preview: " + cassette.notesLeft());

        System.out.println("dispensed: " + cassette.dispense(1300));
        System.out.println("after dispense: " + cassette.notesLeft());

        System.out.println("preview 900: " + cassette.planNotes(900));
        try { cassette.dispense(900); }
        catch (IllegalStateException e) { System.out.println("refused: " + e.getMessage()); }
    }
}

class CashCassette {
    private final NavigableMap<Integer, Integer> notesByDenomination = new TreeMap<>(Comparator.reverseOrder());

    CashCassette(Map<Integer, Integer> initialNotes) { notesByDenomination.putAll(initialNotes); }

    // Query: pure with respect to the cassette; safe to call any number of times.
    Optional<Map<Integer, Integer>> planNotes(int amount) {
        Map<Integer, Integer> plan = new LinkedHashMap<>();
        int remaining = amount;
        for (Map.Entry<Integer, Integer> entry : notesByDenomination.entrySet()) {
            int count = Math.min(remaining / entry.getKey(), entry.getValue());
            if (count > 0) plan.put(entry.getKey(), count);
            remaining -= count * entry.getKey();
        }
        return remaining == 0 ? Optional.of(plan) : Optional.empty();
    }

    // Command: changes state, reuses the query, fails loudly instead of returning false.
    Map<Integer, Integer> dispense(int amount) {
        Map<Integer, Integer> plan = planNotes(amount)
                .orElseThrow(() -> new IllegalStateException("cannot make " + amount + " from " + notesLeft()));
        plan.forEach((note, count) -> notesByDenomination.merge(note, -count, Integer::sum));
        return plan;
    }

    Map<Integer, Integer> notesLeft() { return Collections.unmodifiableMap(notesByDenomination); }
}
```

```output
preview 1300: {500=2, 200=1, 100=1}
after preview: {500=2, 200=3, 100=1}
dispensed: {500=2, 200=1, 100=1}
after dispense: {500=0, 200=2, 100=0}
preview 900: Optional.empty
refused: cannot make 900 from {500=0, 200=2, 100=0}
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Size | One thing, one level of abstraction |
| Parameters | 0 to 3; group the rest into a parameter object |
| Flags | Replace with two methods or an enum |
| CQS | Commands change, queries return; combine only for atomicity |
| Results | Return values, not output parameters or prints |
| Absence | `Optional` or empty list, not `null` |
| Logic | Pure functions, side effects at the edges |
| Over-splitting | Extract only pieces that earn a name |

## Quiz

```quiz
[
  {"q": "Which signature best avoids a flag argument?", "options": ["plan(items, true)", "plan(items, false, true)", "planAll(items) and planCriticalOnly(items)", "plan(items, 1)"], "answer": 2, "why": "Separate, well-named methods make each behaviour explicit at the call site."},
  {"q": "A method named isInStock() also reserves the item. Which principle does it break?", "options": ["Command-query separation", "Liskov substitution", "Open/closed", "Law of Demeter"], "answer": 0, "why": "A query should not change state; reserving belongs in a separately named command."},
  {"q": "What is the main benefit of making reorderQuantity a pure static function?", "options": ["It runs on a separate thread", "It can be tested with one line and reused anywhere without side effects", "It avoids the need for constants", "It prints its own output"], "answer": 1, "why": "Pure functions are deterministic and have no side effects, so they are trivial to test and reuse."},
  {"q": "Two threads run: if (!cache.containsKey(k)) cache.put(k, load(k)). What is the best fix?", "options": ["Rename the variables", "Split it into three smaller methods", "Add a comment explaining the race", "Use an atomic combined operation such as ConcurrentHashMap.computeIfAbsent"], "answer": 3, "why": "Check-then-act across two calls races; an atomic method intentionally combines query and command."},
  {"q": "Which return type best signals 'there may be no matching driver'?", "options": ["Driver, returning null when none", "Optional<Driver>", "boolean plus an output parameter", "Driver, returning a dummy driver"], "answer": 1, "why": "Optional puts possible absence in the signature, so callers cannot forget it."}
]
```
