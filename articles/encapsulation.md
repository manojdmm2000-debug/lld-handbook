---
title: Encapsulation
importance: High
minutes: 16
summary: How encapsulation keeps data and its rules together, why getters and setters are not enough, and how to design a class that cannot reach a bad state.
---

> **In one line:** Encapsulation means an object keeps its data and the rules for changing that data together, and exposes operations instead of its internal representation.

> **Analogy:** A bank teller window is encapsulation. You cannot walk into the vault and count out your own cash; you ask the teller for a withdrawal, and the teller checks your balance, your ID and the daily limit before handing anything over. The vault's layout can be completely rebuilt without customers noticing, because they only ever deal with the window.

An e-commerce cart class exposes `getItems()` returning its internal `ArrayList`. The checkout page adds items through `cart.getItems().add(...)`, a promo widget changes quantities by editing list entries, and the mobile API removes items by index. Then the business adds a rule: no more than 5 units of any discounted item per order. There is no method to put the check in, because the cart never sees the changes; it only lends out its list. Every caller has to be found and patched, and the next new caller will forget. Encapsulation is the discipline that gives the cart a chance to say no.

## The idea

Encapsulation has two halves that work together:

1. **Bundling**: put the data and the code that operates on it in the same class.
2. **Hiding**: prevent outside code from reaching the data directly, so the class's methods are the only path to change it.

The payoff is that the class can guarantee its **invariants** (rules that must always hold) and can change its internal representation without breaking callers. If the cart later stores items in a `LinkedHashMap` instead of a list, nobody outside should notice.

[Access Modifiers](#access-modifiers) are the language mechanism; encapsulation is the design goal. You can have every field `private` and still have zero encapsulation, if you add a public getter and setter for each one.

| Weak encapsulation | Strong encapsulation |
|---|---|
| `getItems()` returns the live list | `lines()` returns a read-only snapshot |
| `setTotal(long)` | `total()` computed from items, never set |
| Caller checks the rule, then mutates | Object checks the rule inside its own method |
| Representation leaks into callers | Representation can change freely |
| "Ask for data, decide, write back" | "Tell the object what you want" |

### Tell, don't ask

A practical heuristic: instead of asking an object for its data and making a decision on its behalf, tell it what you want and let it decide. `cart.add(sku, qty)` is better than `if (cart.getItems().size() < 50) cart.getItems().add(...)`, because the rule lives in exactly one place. It pairs naturally with the [Law of Demeter](#law-of-demeter), which warns against reaching through one object to manipulate another.

> **Key insight:** The test for encapsulation is not "are the fields private?" but "can any sequence of public method calls put this object into an invalid state?" If the answer is yes, the class is not encapsulated, whatever its modifiers say.

### The three leaks

Most encapsulation failures come through one of three doors:

- **Mutators that accept anything.** `setQuantity(int)` with no check lets callers write -3. Replace generic setters with intention-named operations (`add`, `increaseQuantity`) that validate.
- **Outgoing references.** Returning a live internal collection, array or mutable object lets the caller edit state without going through any method. Return an unmodifiable copy or view, or immutable elements.
- **Incoming references.** Storing a caller's `List` or `Date` directly in a field means the caller still holds a handle to your state and can change it later. Copy mutable arguments on the way in, as well as on the way out.

> **Watch out:** `Collections.unmodifiableList(list)` is a read-only *view*: callers cannot change it, but they will see later changes the owner makes. `Collections.unmodifiableList(new ArrayList<>(list))` is an independent unmodifiable *snapshot*, because the view wraps a fresh copy nobody else holds. Pick the plain view for live read access, the wrapped copy when the caller may hold the result while the object keeps changing.

### Encapsulation versus abstraction

They are related but not the same. [Abstraction](#abstraction) is about choosing *what* to expose: a simple model of a complicated thing. Encapsulation is about *protecting* what is behind that model. A payment gateway interface is an abstraction; the fact that the gateway's retry counters can't be touched from outside is encapsulation. You can have one without the other: a class with a clumsy API can still guard its invariants perfectly, and a beautiful interface can be implemented by a class whose state leaks everywhere.

### Encapsulation at bigger scales

The same idea applies above the class. A package can encapsulate its helper classes by keeping them package-private; a module encapsulates internal packages by not exporting them; a service encapsulates its database by letting other services talk only to its API. In domain-driven design, an *aggregate* such as an `Order` encapsulates its `OrderLine`s: outside code must go through the order to add a line, so order-wide rules like "maximum 20 lines" or "no changes after payment" have a single enforcement point. That is the pattern used in the code below.

### Encapsulation and concurrency

A well-encapsulated class is also the only reasonable place to make state thread-safe. If every change goes through three methods, you can make those methods `synchronized` (or guard them with one lock) and the class is safe. If callers mutate a shared list directly, there is no single place to put the lock, and every caller has to remember to take it. [Thread Safety](#thread-safety) almost always starts with encapsulation.

> **Interview tip:** When an interviewer asks "how would you make this thread-safe?", a strong first sentence is "first I make sure all mutation goes through the class's own methods." It shows you understand that locking cannot be bolted onto leaky state.

## How it works in code

### Before: the cart lends out its internals

```java
import java.util.*;

class Line {
    String sku; int qty; long unitPrice; boolean discounted;
    Line(String sku, int qty, long unitPrice, boolean discounted) {
        this.sku = sku; this.qty = qty; this.unitPrice = unitPrice; this.discounted = discounted;
    }
}

class Cart {
    private List<Line> items = new ArrayList<>();
    private long total;
    public List<Line> getItems() { return items; }
    public long getTotal() { return total; }
    public void setTotal(long total) { this.total = total; }
}

public class Main {
    public static void main(String[] args) {
        Cart cart = new Cart();
        cart.getItems().add(new Line("TSHIRT", 2, 499, true));
        cart.setTotal(998);

        // promo widget bumps quantity directly, ignoring the 5-unit limit,
        // and nobody updates the stored total
        cart.getItems().get(0).qty = 9;
        // another caller adds a line with a negative quantity
        cart.getItems().add(new Line("MUG", -3, 250, false));

        System.out.println("Lines: " + cart.getItems().size());
        System.out.println("TSHIRT qty: " + cart.getItems().get(0).qty);
        System.out.println("Stored total: " + cart.getTotal());
    }
}
```

```output
Lines: 2
TSHIRT qty: 9
Stored total: 998
```

The fields are `private`, yet the cart has no control: quantity rules are bypassed, a negative quantity sneaks in, and the stored total is stale.

### After: the cart owns its rules

```java
import java.util.*;

final class CartLine {
    private final String sku;
    private final int qty;
    private final long unitPrice;
    private final boolean discounted;

    CartLine(String sku, int qty, long unitPrice, boolean discounted) {
        this.sku = sku; this.qty = qty; this.unitPrice = unitPrice; this.discounted = discounted;
    }
    int qty() { return qty; }
    long subtotal() { return qty * unitPrice; }

    @Override public String toString() {
        return "CartLine[sku=" + sku + ", qty=" + qty + ", unitPrice=" + unitPrice + ", discounted=" + discounted + "]";
    }
}

class Cart {
    private static final int DISCOUNT_LIMIT = 5;
    private final Map<String, CartLine> lines = new LinkedHashMap<>();

    public void add(String sku, int qty, long unitPrice, boolean discounted) {
        if (qty <= 0) throw new IllegalArgumentException("Quantity must be positive");
        CartLine existing = lines.get(sku);
        int newQty = (existing == null ? 0 : existing.qty()) + qty;
        if (discounted && newQty > DISCOUNT_LIMIT) {
            throw new IllegalStateException(sku + ": max " + DISCOUNT_LIMIT + " discounted units");
        }
        lines.put(sku, new CartLine(sku, newQty, unitPrice, discounted));
    }

    public void remove(String sku) { lines.remove(sku); }

    public long total() {
        return lines.values().stream().mapToLong(CartLine::subtotal).sum();
    }

    public List<CartLine> lines() { return Collections.unmodifiableList(new ArrayList<>(lines.values())); }
}

public class Main {
    public static void main(String[] args) {
        Cart cart = new Cart();
        cart.add("TSHIRT", 2, 499, true);
        cart.add("MUG", 1, 250, false);

        try {
            cart.add("TSHIRT", 7, 499, true);
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        try {
            cart.add("MUG", -3, 250, false);
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        try {
            cart.lines().clear();
        } catch (UnsupportedOperationException e) {
            System.out.println("Rejected: lines() is read-only");
        }

        System.out.println("Total before: " + cart.total());
        cart.add("TSHIRT", 1, 499, true);
        System.out.println("Lines: " + cart.lines());
        System.out.println("Total: " + cart.total());
    }
}
```

```output
Rejected: TSHIRT: max 5 discounted units
Rejected: Quantity must be positive
Rejected: lines() is read-only
Total before: 1248
Lines: [CartLine[sku=TSHIRT, qty=3, unitPrice=499, discounted=true], CartLine[sku=MUG, qty=1, unitPrice=250, discounted=false]]
Total: 1747
```

The total is no longer stored, so it can never go stale. Lines are immutable `CartLine` objects (final fields, no setters), so nobody can edit a quantity behind the cart's back. `lines()` returns an unmodifiable view over a fresh copy, a read-only snapshot. And because callers only see `add`, `remove`, `total` and `lines`, the choice of a `LinkedHashMap` keyed by SKU instead of a list is invisible to them and could change again without touching any caller. Notice that the "max 5" rule is written exactly once; a batch importer, a REST endpoint and a promo widget all hit the same check.

## Diagram

```mermaid
sequenceDiagram
    participant UI as Checkout UI
    participant C as Cart
    participant M as lines map
    UI->>C: add(TSHIRT, 7, 499, true)
    C->>M: get(TSHIRT)
    M-->>C: CartLine qty 2
    C-->>UI: IllegalStateException max 5
    UI->>C: total()
    C->>M: sum CartLine.subtotal()
    C-->>UI: 1248
    UI->>C: lines()
    C-->>UI: unmodifiable snapshot
```

Every request goes through the `Cart`, which consults its private map, enforces the limit before anything changes, and only ever hands out an unmodifiable snapshot.

## When to use it and when not to

| Encapsulate strongly when | Lighter touch is fine when |
|---|---|
| The object has invariants (limits, states, totals) | It is a plain data carrier such as a DTO |
| Many callers mutate it | It is a local helper used in one method |
| The representation is likely to change | It is a configuration bag read once at startup |
| It is a core domain object (cart, order, account) | It is generated code mirroring an external schema |
| It will be shared between threads | It is confined to one thread and one method |

Trade-off: strong encapsulation means writing intention-revealing methods instead of generic setters, which takes more upfront thought, and it sometimes means copying collections, which costs a little memory and time. For typical domain objects with tens of elements that cost is negligible; for a collection of a million rows read in a hot loop, return a view or expose query methods (`contains`, `count`) instead of copying.

## Real-world usage

- **`java.util.ArrayList`** hides its backing array and grows it inside `add`; callers can never observe a list whose `size()` disagrees with its contents.
- **`java.util.Collections.unmodifiableList`**, `unmodifiableMap` and `unmodifiableSet` exist precisely so classes can expose collections without exposing mutation; wrapping a fresh copy turns the live view into a snapshot.
- **`java.util.concurrent.atomic.AtomicInteger`** encapsulates its value and the low-level compare-and-set logic behind methods like `incrementAndGet`, so callers never touch the raw field.
- **`java.lang.StringBuilder`** keeps its internal buffer private and resizes it transparently, which is why `toString()` returns a new `String` rather than sharing the buffer.
- **`java.util.Date` versus `java.time.LocalDate`:** `Date` has setters, so a class that stores a caller's `Date` must copy it to stay safe; Java 8's immutable `LocalDate` removes that whole class of leak, which is one reason it replaced `Date` in new code.

## In an LLD interview

Encapsulation is graded in almost every problem, usually silently:

- **BookMyShow:** a `Show` owns its seat map. `holdSeats(user, seats)` and `confirm(holdId)` are the only ways to change seat state, so the rule "a seat cannot be booked unless it was held by the same user and the hold has not expired" lives in one place.
- **Splitwise:** a `Group` or `Ledger` owns balances. Callers add an `Expense`; they never set a balance directly, which keeps the invariant "all balances sum to zero".
- **Elevator system:** an `Elevator` owns its request queue and direction. The dispatcher calls `addRequest(floor)`; it does not reach in and reorder the queue.

**What to say:** "Each class exposes operations named after the business action, not setters. Fields are private, derived values like totals are computed, and collections are returned as unmodifiable copies. That gives each rule exactly one place to live, so when a requirement such as a per-item limit arrives I change one method. It also gives me one place to add locking if the object is shared."

**Red flags interviewers notice:**

- `getItems().add(...)` or `getSeats().get(i).setStatus(...)` chains in service code.
- A stored `total` or `balance` updated by several different callers.
- Validation in a controller or `Main` instead of in the object that owns the data.
- Generating a getter and setter for every field by reflex.

## Common mistakes

- **Equating encapsulation with private fields.** Private fields plus public setters for all of them is still fully exposed state. Fix: expose operations, not setters.
- **Returning mutable internals.** `return items;` hands out the keys. Fix: return `Collections.unmodifiableList(new ArrayList<>(items))` or `Collections.unmodifiableList(items)`.
- **Storing values that can be derived.** A stored `total` must be kept in sync by every mutator. Fix: compute it, and cache only if profiling proves it necessary.
- **Accepting mutable inputs without copying.** If a constructor stores the caller's `List` directly, the caller can still change it later. Fix: copy on the way in too.
- **Validation in the controller instead of the object.** Checking "max 5 units" in a REST handler means the batch importer skips it. Fix: put the rule in the class that owns the data.
- **Leaking through `toString` or exceptions.** Logging an object whose `toString` prints a full card number undoes hiding at the worst possible place. Fix: mask sensitive fields in `toString`.
- **Unmodifiable wrapper around mutable elements.** An unmodifiable list of mutable `Line` objects still lets callers change each line. Fix: make the elements immutable, as `CartLine` is.

## Interview questions

**Q: How is encapsulation different from data hiding?**
Data hiding, usually via `private`, is one technique. Encapsulation is the broader idea of bundling data with the behaviour that protects it, so the object stays valid. You can hide data and still fail at encapsulation if setters let callers write any value.

**Q: Are getters and setters encapsulation?**
Getters for values callers truly need are fine. Setters for every field usually are not, because they move the decision-making out of the object. Prefer operations named after intent, such as `applyCoupon` or `cancel`, which can enforce rules.

**Q: How do you return a collection without breaking encapsulation?**
Return an unmodifiable copy (`Collections.unmodifiableList(new ArrayList<>(items))`) or view (`Collections.unmodifiableList(items)`), or expose specific query methods like `contains(sku)`. A copy is safer if the caller might hold it while the object keeps changing, and the elements themselves should be immutable.

**Q: What is "tell, don't ask"?**
A guideline to tell an object to do something rather than querying its state and deciding for it. It keeps rules inside the object that owns the data and reduces duplication across callers.

**Q: How does encapsulation help when requirements change?**
Because the rule and the data live in one class, a new rule like a per-item limit is added in one method. And because the representation is hidden, you can change storage, caching or computation without touching any caller.

**Q: How is encapsulation different from abstraction?**
Abstraction decides what a type shows the world, a simplified model. Encapsulation protects the state behind that model so it cannot be corrupted. An interface is a tool for abstraction; private fields with validating methods are a tool for encapsulation.

**Q: Can encapsulation hurt?**
Overdone, it can lead to classes with dozens of narrow methods that callers can't compose, or to copying large collections on every read. The fix is to encapsulate invariants that matter, not every trivial field, and to offer query methods for large data.

**Q: Follow-up: you return `Collections.unmodifiableList(lines)` but callers report that the list they saved earlier "changed by itself". Why?**
An unmodifiable list is a view over the live internal list, so later changes by the owner show through. If callers keep the result around, return `Collections.unmodifiableList(new ArrayList<>(lines))` instead, which is an independent snapshot. Choose based on whether live visibility is a feature or a surprise.

**Q: Follow-up: the cart is now shared by two threads (web and mobile session). What changes?**
Because all mutation already goes through `add` and `remove`, you can make those methods, `total` and `lines` `synchronized` (`lines()` must build its copy while holding the lock), or guard them with one private lock, and the class becomes thread-safe. Returning copies matters even more now, since a caller iterating a live view could hit a `ConcurrentModificationException`. Without encapsulation there would be no single place to lock.

## Practice

Design a `Show` class for a movie booking system. It has a fixed set of seat IDs (for example A1 to A4). Users can `hold(user, seat)` a free seat, `confirm(user, seat)` only a seat they hold, and `release(user, seat)` their own hold. Nobody outside the class may change seat state directly, and `availableSeats()` must not let callers modify the internal map. Show a double hold being rejected and a confirm by the wrong user being rejected.

**Hint:** Store an enum status plus the holder per seat in private maps; every public method checks the current status and holder before changing anything.

<details>
<summary>Show solution</summary>

The seat map is private and only three intention-named methods can change it, so the rules about who may confirm or release a seat are enforced in one place. `availableSeats` returns a fresh unmodifiable list.

```java
import java.util.*;
import java.util.stream.Collectors;

enum SeatStatus { FREE, HELD, BOOKED }

class Show {
    private final Map<String, SeatStatus> status = new LinkedHashMap<>();
    private final Map<String, String> holder = new HashMap<>();

    Show(List<String> seatIds) {
        for (String id : seatIds) status.put(id, SeatStatus.FREE);
    }

    public void hold(String user, String seat) {
        require(seat, SeatStatus.FREE);
        status.put(seat, SeatStatus.HELD);
        holder.put(seat, user);
    }

    public void confirm(String user, String seat) {
        require(seat, SeatStatus.HELD);
        requireHolder(user, seat);
        status.put(seat, SeatStatus.BOOKED);
    }

    public void release(String user, String seat) {
        require(seat, SeatStatus.HELD);
        requireHolder(user, seat);
        status.put(seat, SeatStatus.FREE);
        holder.remove(seat);
    }

    public List<String> availableSeats() {
        return status.entrySet().stream()
                .filter(e -> e.getValue() == SeatStatus.FREE)
                .map(Map.Entry::getKey)
                .collect(Collectors.collectingAndThen(Collectors.toList(), Collections::unmodifiableList));
    }

    private void require(String seat, SeatStatus expected) {
        SeatStatus actual = status.get(seat);
        if (actual == null) throw new IllegalArgumentException("No seat " + seat);
        if (actual != expected) throw new IllegalStateException(seat + " is " + actual);
    }

    private void requireHolder(String user, String seat) {
        if (!user.equals(holder.get(seat))) throw new IllegalStateException(seat + " is not held by " + user);
    }
}

public class Main {
    static void attempt(String label, Runnable action) {
        try {
            action.run();
            System.out.println(label + ": ok");
        } catch (RuntimeException e) {
            System.out.println(label + ": rejected (" + e.getMessage() + ")");
        }
    }

    public static void main(String[] args) {
        Show show = new Show(Arrays.asList("A1", "A2", "A3", "A4"));
        attempt("asha holds A1", () -> show.hold("asha", "A1"));
        attempt("ravi holds A1", () -> show.hold("ravi", "A1"));
        attempt("ravi confirms A1", () -> show.confirm("ravi", "A1"));
        attempt("asha confirms A1", () -> show.confirm("asha", "A1"));
        attempt("ravi holds A2", () -> show.hold("ravi", "A2"));
        attempt("ravi releases A2", () -> show.release("ravi", "A2"));
        attempt("edit available list", () -> show.availableSeats().clear());
        System.out.println("Available: " + show.availableSeats());
    }
}
```

```output
asha holds A1: ok
ravi holds A1: rejected (A1 is HELD)
ravi confirms A1: rejected (A1 is not held by ravi)
asha confirms A1: ok
ravi holds A2: ok
ravi releases A2: ok
edit available list: rejected (null)
Available: [A2, A3, A4]
```

The `null` in the last rejection is the message of the `UnsupportedOperationException` thrown by the unmodifiable list that `availableSeats()` returns.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Data plus the rules that guard it, in one place |
| Real test | No sequence of public calls can create an invalid state |
| Mechanism | Access modifiers enforce it; design achieves it |
| Getters | Return copies or views, never live internals |
| Setters | Replace with intent-named operations |
| Derived values | Compute, don't store |
| Inputs | Copy mutable arguments on the way in |
| Concurrency | One entry point per change means one place to lock |

## Quiz

```quiz
[
  {"q": "A class has only private fields but a public setter for each. How encapsulated is it?", "options": ["Fully encapsulated", "Barely encapsulated: callers can still set any state", "Immutable", "Thread-safe"], "answer": 1, "why": "Setters let any caller write any value, so the class cannot protect its invariants."},
  {"q": "What is the safest way for a Cart to expose its lines to a caller that keeps them for later?", "options": ["Return the internal ArrayList", "Make the list field public", "Return Collections.unmodifiableList(new ArrayList<>(lines))", "Return the list wrapped in an Optional"], "answer": 2, "why": "An unmodifiable copy prevents changes to the cart and does not change under the caller later."},
  {"q": "Why compute total() instead of storing a total field?", "options": ["It cannot drift out of sync with the lines", "It is required by the Java compiler", "It always uses less CPU", "It makes the class serializable"], "answer": 0, "why": "Derived state stored separately must be kept in sync by every mutator; computing it removes that burden."},
  {"q": "A constructor stores the caller's ArrayList directly in a private final field. What is the problem?", "options": ["final fields cannot hold lists", "Nothing, final makes it safe", "It will not compile", "The caller can still modify the list and bypass the object's rules"], "answer": 3, "why": "final only fixes the reference; the caller still holds the same mutable list, so the object must copy it on the way in."},
  {"q": "An Order returns Collections.unmodifiableList(lines) where each line is a mutable object with setQty. What can a caller still do?", "options": ["Add new lines", "Change the quantity of an existing line", "Remove lines", "Nothing at all"], "answer": 1, "why": "The wrapper blocks structural changes to the list, but the elements themselves are still mutable."}
]
```
