---
title: Immutability
importance: High
minutes: 15
summary: How to design immutable Java classes, why final fields alone give only shallow immutability, and how immutability removes aliasing and thread-safety bugs.
---

> **In one line:** An immutable object's state cannot change after construction; any "modification" returns a new object, so every reference to the original can trust it forever.

> **Analogy:** A printed and signed receipt is immutable. If the shop made a mistake, it does not rub out the total; it issues a new, corrected receipt, and the original still says exactly what it said, so anyone holding a copy can trust it. A whiteboard is the mutable alternative: convenient, but whatever you read on it may have been changed by the next person who walked past.

A payments service has a mutable `Money` class with an `applyDiscount(percent)` method that changes its amount in place. The pricing engine reads the catalogue price of a ₹1,000 plan, hands that same `Money` object to the checkout for one customer with a 20% coupon, and to another checkout without a coupon. The second customer is charged ₹800. Later a background thread computing tax reads the amount while another thread is halfway through a currency conversion and records a value that never really existed. Neither bug happens if `Money` simply cannot change.

## The idea

An immutable class guarantees that once a constructor finishes, the object's observable state is fixed. Java's standard library is full of them: `String`, `Integer` and the other boxed types, `BigDecimal`, `LocalDate`, `Instant`, `Duration`, `UUID`, and the whole `java.time` API. For collections, Java 8 gives you unmodifiable wrappers (`Collections.unmodifiableList` and friends), which become immutable when they wrap a private copy.

### The recipe

1. Make all fields `private final` ([Final Keyword](#final-keyword)).
2. Provide no setters or other mutators.
3. Prevent subclassing (`final` class, or private constructors with factories), so a subclass can't add mutable state or override behaviour.
4. Validate everything in the constructor, so an invalid object can never exist.
5. **Defensively copy** mutable inputs on the way in and never hand out mutable internals on the way out. `Collections.unmodifiableList(new ArrayList<>(input))` does both jobs: the copy cuts the link to the caller's list, and the wrapper rejects writes from anyone who calls your getter.
6. Return new instances from "change" methods: `plus`, `minus`, `withCurrency`. These are often called *withers*.

> **Key insight:** `final` fields are necessary but not sufficient. Immutability is a property of everything reachable from the object: if any field points to something mutable that someone else can reach, the object is only *shallowly* immutable. The real test is "can any code anywhere observe this object's state changing?".

### Shallow, deep, unmodifiable and read-only

These words get mixed up, and interviewers probe the differences:

| Term | Meaning | Example |
|---|---|---|
| Read-only interface | Your reference offers no mutators, but others may change the object | A `List` returned by `Collections.unmodifiableList(internal)` |
| Unmodifiable | The container rejects changes through any reference | `Collections.unmodifiableList(new ArrayList<>(src))`, where nobody else holds the inner copy |
| Shallowly immutable | Fields never change, but referenced objects might | A final class whose `final List` field holds the caller's `ArrayList` |
| Deeply immutable | Nothing reachable from the object can change | `Money(long, String)`, a final class of Strings and other immutable values |

`Collections.unmodifiableList` is only a view: it accepts `null` elements and shows every later change made through the list it wraps. That is why the copy step matters. (The `List.of` and `List.copyOf` factories added in later Java versions make the copy themselves and also reject `null`.)

### Why it pays off

| Benefit | Why |
|---|---|
| No aliasing bugs | Sharing a reference is safe because nobody can change the object ([Objects](#objects)) |
| Thread safety for free | No writes means no data races; final fields are safely published by the Java Memory Model |
| Safe hash keys | `hashCode` never changes, so the object can't get "lost" inside a `HashMap` |
| Easier reasoning | Invariants checked once in the constructor hold forever |
| Cacheable and shareable | `Integer.valueOf` caches small values; you can safely reuse instances |

> **Watch out:** Immutable objects remove races on the *object*, but not on the *variable* that holds the latest version. If two threads both do `price = price.plus(fee)` on a shared field, one update can be lost. You still need a lock, or an `AtomicReference` with `compareAndSet`, around the reference itself. The practice exercise below shows that pattern. See [Immutable Objects in Concurrency](#immutable-objects-in-concurrency).

### Final fields are only shallowly immutable

A class with `private final` fields and no setters still isn't immutable if a field points to a mutable type like `ArrayList` that the caller also holds: the class will happily keep a list that someone else goes on modifying. Copy in the constructor: `this.items = Collections.unmodifiableList(new ArrayList<>(items));`. The getter can then return that field directly, because the wrapper rejects writes, so the output side is covered too. (Records, added in later Java versions, have exactly the same gap and need the same copy in their constructor.)

### Benign internal mutation

"Immutable" refers to observable state. `String` caches its hash code in a non-final field the first time `hashCode()` is called; that write is invisible to callers and harmless under races, because every thread computes the same value. You can use the same trick for expensive derived values, but only when the computation is deterministic and the field is an `int`-sized primitive (writes to a non-volatile `long` or `double` may tear) or a reference to an immutable object.

### The cost

Every change allocates a new object. On modern JVMs, short-lived allocations are cheap and often optimised away, so this rarely matters. Where it does, such as building a large string in a loop, use a mutable *builder* locally (`StringBuilder`, a [Builder](#builder)) and produce an immutable result at the end. Large immutable collections that change often can use persistent data structures (which share unchanged parts between versions), but in interviews a copy-on-change is almost always acceptable.

> **Interview tip:** Name the immutable types in your design explicitly: "Money, Address, DateRange and every event are immutable; Order and Booking are mutable entities that hold immutable values." That single sentence answers most later questions about thread safety, map keys and aliasing.

## How it works in code

### Before: mutable, shared Money

```java
import java.util.*;

class Money {
    long paise;
    String currency;
    Money(long paise, String currency) { this.paise = paise; this.currency = currency; }
    void applyDiscount(int percent) { paise = paise * (100 - percent) / 100; }
    public String toString() { return currency + " " + paise / 100.0; }
}

class Catalogue {
    private final Map<String, Money> prices = new HashMap<>();
    Catalogue() { prices.put("PRO_PLAN", new Money(100_000, "INR")); }
    Money priceOf(String plan) { return prices.get(plan); }
}

public class Main {
    public static void main(String[] args) {
        Catalogue catalogue = new Catalogue();

        Money forAsha = catalogue.priceOf("PRO_PLAN");
        forAsha.applyDiscount(20);                          // Asha has a coupon
        System.out.println("Asha pays " + forAsha);

        Money forRavi = catalogue.priceOf("PRO_PLAN");      // no coupon
        System.out.println("Ravi pays " + forRavi);
        System.out.println("Catalogue now says " + catalogue.priceOf("PRO_PLAN"));
    }
}
```

```output
Asha pays INR 800.0
Ravi pays INR 800.0
Catalogue now says INR 800.0
```

The discount for one customer rewrote the catalogue price for everyone.

### After: an immutable Money and an immutable payment

```java
import java.util.*;

final class Money {
    private final long paise;
    private final String currency;

    private Money(long paise, String currency) {
        if (paise < 0) throw new IllegalArgumentException("negative amount");
        this.paise = paise;
        this.currency = Objects.requireNonNull(currency);
    }
    static Money inr(long rupees) { return new Money(rupees * 100, "INR"); }

    Money minusPercent(int percent) { return new Money(paise * (100 - percent) / 100, currency); }
    Money plus(Money other) {
        if (!currency.equals(other.currency)) throw new IllegalArgumentException("currency mismatch");
        return new Money(paise + other.paise, currency);
    }

    @Override public boolean equals(Object o) {
        if (!(o instanceof Money)) return false;
        Money m = (Money) o;
        return m.paise == paise && m.currency.equals(currency);
    }
    @Override public int hashCode() { return Objects.hash(paise, currency); }
    @Override public String toString() { return currency + " " + paise / 100.0; }
}

final class Payment {
    private final String id;
    private final Money amount;
    private final List<String> tags;

    Payment(String id, Money amount, List<String> tags) {
        this.id = id;
        this.amount = Objects.requireNonNull(amount);
        // copy, then wrap: deep enough because Strings are immutable
        this.tags = Collections.unmodifiableList(new ArrayList<>(tags));
    }

    String id() { return id; }
    Money amount() { return amount; }
    List<String> tags() { return tags; }          // safe: the wrapper rejects writes

    Payment withTag(String tag) {
        List<String> next = new ArrayList<>(tags);
        next.add(tag);
        return new Payment(id, amount, next);
    }
}

public class Main {
    public static void main(String[] args) {
        Map<String, Money> catalogue = Collections.singletonMap("PRO_PLAN", Money.inr(1000));

        Money asha = catalogue.get("PRO_PLAN").minusPercent(20);
        Money ravi = catalogue.get("PRO_PLAN");
        System.out.println("Asha pays " + asha + ", Ravi pays " + ravi);
        System.out.println("Catalogue still says " + catalogue.get("PRO_PLAN"));

        List<String> tags = new ArrayList<>(Arrays.asList("coupon"));
        Payment p1 = new Payment("PAY-1", asha, tags);
        tags.add("tampered");                    // caller's list changes, payment does not
        Payment p2 = p1.withTag("first-order");
        System.out.println(p1.tags() + " vs " + p2.tags());

        Set<Money> seen = new HashSet<>(Arrays.asList(Money.inr(800), asha));
        System.out.println("Distinct amounts: " + seen.size());
        System.out.println("Total: " + asha.plus(ravi));
    }
}
```

```output
Asha pays INR 800.0, Ravi pays INR 1000.0
Catalogue still says INR 1000.0
[coupon] vs [coupon, first-order]
Distinct amounts: 1
Total: INR 1800.0
```

`Money` has private final fields, no mutators, a private constructor with a factory, and a `final` class. `minusPercent` and `plus` return new objects, so the catalogue price is never touched. `Payment` is a final class with private final fields whose constructor copies the tag list into an unmodifiable list, closing the shallow-immutability gap, and `withTag` returns a modified copy. Because `Money` implements value equality, two separately created ₹800 amounts are one entry in the set. Money is held in paise as a `long`, which avoids `double` rounding errors.

## Diagram

```mermaid
classDiagram
    class Money {
        <<final>>
        -long paise
        -String currency
        -Money(paise, currency)
        +inr(rupees) Money$
        +minusPercent(percent) Money
        +plus(other) Money
        +equals(o) boolean
        +hashCode() int
    }
    class Payment {
        <<final>>
        -String id
        -Money amount
        -List tags
        +id() String
        +amount() Money
        +tags() List
        +withTag(tag) Payment
    }
    Payment --> Money : amount
```

Every method on `Money` and `Payment` that looks like a change returns a new instance; `Payment` holds an immutable `Money` and an unmodifiable copy of its tags, so it is deeply immutable.

## When to use it and when not to

| Make it immutable | Keep it mutable |
|---|---|
| Value types: money, dates, coordinates, IDs | Entities with a lifecycle: an order moving through states |
| Objects shared across threads or caches | Large buffers updated in hot loops |
| Map keys and set members | Builders and accumulators used locally |
| Configuration loaded once | Objects that frameworks populate via setters (some ORMs) |
| Events and messages (they describe the past) | Objects whose identity matters more than their values |

Trade-off: immutability shifts complexity from "who changed this?" to "who holds the latest version?". For entities like a cart, the usual compromise is a mutable entity composed of immutable value objects, with the entity owning the single reference that changes. See [Value Objects vs Entities](#value-objects-vs-entities).

## Real-world usage

- **`java.lang.String`, `java.math.BigDecimal`, `java.time.LocalDate`**: core JDK value types that are immutable, which is why `bigDecimal.add(x)` returns a new value instead of changing the original.
- **`Collections.unmodifiableList`, `unmodifiableSet`, `unmodifiableMap`**: JDK wrappers that throw `UnsupportedOperationException` on mutation; wrapped around a private copy, they give an immutable collection.
- **The `java.time` API** (Java 8): `LocalDate`, `Instant`, `Duration` and friends are all immutable and thread-safe, replacing the mutable `java.util.Date` and `Calendar`; `date.plusDays(1)` returns a new date.
- **Guava's `ImmutableList`, `ImmutableMap`**: immutable collections that predate the JDK factories and are still widely used.
- **`java.util.concurrent.CopyOnWriteArrayList`**: every write creates a new internal array, so readers iterate over an unchanging snapshot without locks, an immutability idea applied inside a concurrent collection.

## In an LLD interview

Immutable value objects are the quiet backbone of good designs:

- **Splitwise / payments:** `Money` and each `Share` are immutable, so one expense's amounts can be reused or displayed anywhere without risk; balances change by replacing values inside a `Ledger` entity.
- **Hotel or cab booking:** `DateRange`, `Location` and `Fare` are immutable values; a `Booking` entity holds them and replaces a whole `DateRange` when dates change.
- **Rate limiter:** the token bucket state can be an immutable object swapped atomically with `AtomicReference.compareAndSet`, giving lock-free thread safety, as in the practice below.

**What to say:** "Value types like Money, DateRange and Location are immutable: final class, private final fields, validation in the constructor, defensive copies and methods that return new instances. That makes them safe as map keys and safe to share between threads. Entities like Booking stay mutable but only hold immutable values, and if several threads update an entity's value I swap the reference atomically or under a lock."

**Red flags interviewers notice:**

- A `Money` or `Price` class with setters, or `double` amounts.
- Calling a class "immutable" because its fields are final while it holds a caller's `ArrayList`.
- Mutable objects used as `HashMap` keys.
- Assuming immutable values make read-modify-write on a shared field thread-safe.

## Common mistakes

- **Final fields holding mutable objects.** A `final Date` or `final List` can still be changed through the reference. Fix: use immutable types (`Instant`, an unmodifiable copy of the list).
- **Forgetting the defensive copy on input.** Storing the caller's `List` lets the caller mutate your object later. Fix: copy in the constructor.
- **Leaking internals on output.** Returning an internal array or `ArrayList` from a getter breaks immutability. Fix: return an unmodifiable copy.
- **Allowing subclasses.** A non-final class can be extended with mutable fields. Fix: make the class `final` or the constructor private.
- **Assuming final fields mean deep immutability.** An object is only as immutable as what its fields point to. Fix: copy mutable components in the constructor.
- **Ignoring the return value of a wither.** `total.add(tax);` on a `BigDecimal` does nothing useful. Fix: `total = total.add(tax);`.
- **Using `double` for money.** Floating point can't represent 0.1 exactly. Fix: use `long` minor units or `BigDecimal`.

## Interview questions

**Q: How do you make a class immutable in Java?**
Make the class final, fields private and final, provide no setters, validate in the constructor, defensively copy mutable inputs and outputs, and return new instances from any modifying operation. In Java 8 you write all of this by hand; the records of later Java versions generate the fields and accessors but still leave the defensive copying to you.

**Q: Why are immutable objects thread-safe?**
Data races need at least one write. Immutable objects are never written after construction, and the Java Memory Model guarantees other threads see correctly initialised final fields. So they can be shared without locks.

**Q: Is `String` really immutable?**
Yes, from the API's point of view: no public method changes its characters. Internally it caches its hash code lazily, which is a benign, invisible mutation. Its immutability is why it is safe as a map key and in the string pool.

**Q: What is the difference between an unmodifiable view and an immutable copy?**
`Collections.unmodifiableList(list)` wraps the original, so changes to the original show through. `Collections.unmodifiableList(new ArrayList<>(list))` copies first, giving an independent unmodifiable list. For immutable objects you want the copy.

**Q: Doesn't immutability create too many objects?**
Usually not a problem: the JVM is optimised for short-lived allocations. For heavy incremental building, use a mutable builder locally and produce an immutable result once.

**Q: Why is `BigDecimal` immutable and what is the classic bug?**
So amounts can be shared safely. The classic bug is calling `total.add(tax);` and ignoring the return value, expecting `total` to change. It doesn't; you must write `total = total.add(tax);`.

**Q: What is the difference between shallow and deep immutability?**
Shallow immutability means the object's own fields never change, but objects they reference might. Deep immutability means nothing reachable from the object can change. Only deeply immutable objects give the full thread-safety and aliasing guarantees.

**Q: Follow-up: two threads run `balance = balance.plus(fee)` on a shared field holding an immutable `Money`. Is this safe?**
No. Each `Money` is safe, but the read-modify-write on the shared field is a race: both threads can read the same old value and one update is lost. Guard the field with a lock, or hold it in an `AtomicReference` and loop on `compareAndSet` until the swap succeeds.

**Q: Follow-up: a final class `Order` copies `items` into an unmodifiable list in its constructor, but `Item` has a `setQty` method. Is `Order` immutable?**
Only shallowly. The list can't change, but each `Item` inside it can, so callers can still alter what the order contains. Make `Item` immutable as well (a final class with final fields), or copy items deeply, to get real immutability.

## Practice

Build a thread-safe rate limiter for an API gateway using an immutable token bucket. Model the bucket as an immutable final class with `tokens`, `capacity`, `refillPerSecond` and `lastRefillSecond`, validated in its constructor, with methods that return new buckets rather than changing fields. A `RateLimiter` holds the current bucket in an `AtomicReference` and swaps it with `compareAndSet`. Show that four threads making 10 requests each at second 0 against a capacity of 25 get exactly 25 approvals, and that tokens come back after time passes.

**Hint:** Inside `tryAcquire`, loop: read the current bucket, compute the refilled and consumed versions, and retry if `compareAndSet` fails because another thread won.

<details>
<summary>Show solution</summary>

The bucket never changes, so a thread can compute the next state from a snapshot without locks. The only shared mutable thing is the `AtomicReference`, and `compareAndSet` guarantees that each approval consumes a token from the latest state, so the count is exact.

```java
import java.util.*;
import java.util.concurrent.atomic.*;

final class Bucket {
    private final int tokens;
    private final int capacity;
    private final int refillPerSecond;
    private final long lastRefillSecond;

    Bucket(int tokens, int capacity, int refillPerSecond, long lastRefillSecond) {
        if (capacity <= 0 || refillPerSecond < 0) throw new IllegalArgumentException("bad bucket config");
        if (tokens < 0 || tokens > capacity) throw new IllegalArgumentException("tokens out of range");
        this.tokens = tokens;
        this.capacity = capacity;
        this.refillPerSecond = refillPerSecond;
        this.lastRefillSecond = lastRefillSecond;
    }

    int tokens() { return tokens; }

    Bucket refilledAt(long nowSecond) {
        long elapsed = Math.max(0, nowSecond - lastRefillSecond);
        int refilled = (int) Math.min(capacity, tokens + elapsed * refillPerSecond);
        return new Bucket(refilled, capacity, refillPerSecond, Math.max(nowSecond, lastRefillSecond));
    }
    Bucket minusOne() { return new Bucket(tokens - 1, capacity, refillPerSecond, lastRefillSecond); }
}

class RateLimiter {
    private final AtomicReference<Bucket> state;

    RateLimiter(int capacity, int refillPerSecond) {
        state = new AtomicReference<>(new Bucket(capacity, capacity, refillPerSecond, 0));
    }

    boolean tryAcquire(long nowSecond) {
        while (true) {
            Bucket current = state.get();
            Bucket refilled = current.refilledAt(nowSecond);
            if (refilled.tokens() == 0) return false;
            if (state.compareAndSet(current, refilled.minusOne())) return true;
        }
    }

    int tokensLeft() { return state.get().tokens(); }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        RateLimiter limiter = new RateLimiter(25, 5);
        AtomicInteger approved = new AtomicInteger();
        List<Thread> clients = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            Thread t = new Thread(() -> {
                for (int j = 0; j < 10; j++) if (limiter.tryAcquire(0)) approved.incrementAndGet();
            });
            clients.add(t);
            t.start();
        }
        for (Thread t : clients) t.join();
        System.out.println("Approved at second 0: " + approved.get() + " of 40");
        System.out.println("Tokens left: " + limiter.tokensLeft());
        System.out.println("Request at second 2 allowed? " + limiter.tryAcquire(2));
        System.out.println("Tokens left after refill and one request: " + limiter.tokensLeft());
        try {
            new Bucket(30, 25, 5, 0);
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }
}
```

```output
Approved at second 0: 25 of 40
Tokens left: 0
Request at second 2 allowed? true
Tokens left after refill and one request: 9
Rejected: tokens out of range
```

`compareAndSet` compares references, not `equals`, which is exactly right here: it succeeds only if no other thread swapped in a new bucket since this thread read it.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Observable state fixed after construction |
| Fields | private final, validated once |
| Class | final, no setters |
| Collections | `Collections.unmodifiableList(new ArrayList<>(x))` in; return it as is |
| Changes | Return new objects (withers); don't ignore the result |
| Final fields | Shallow; copy mutable components in the constructor |
| Shared variable | Still needs a lock or `AtomicReference` for updates |
| Payoff | No aliasing bugs, thread-safe values, safe keys |

## Quiz

```quiz
[
  {"q": "A final class Basket stores the caller's ArrayList in a private final field without copying, and the caller later modifies that list. What happens?", "options": ["The constructor throws an exception", "The basket's items change too, because only the reference was stored", "final fields always deep-copy their values", "It does not compile"], "answer": 1, "why": "final freezes the reference, not the list; copy it in the constructor to cut the link."},
  {"q": "What does `amount.add(tax);` do when amount is a BigDecimal and the result is ignored?", "options": ["Updates amount in place", "Throws UnsupportedOperationException", "Rounds amount", "Nothing useful: it returns a new BigDecimal that is discarded"], "answer": 3, "why": "BigDecimal is immutable, so add returns a new value instead of modifying the original."},
  {"q": "Which is NOT required for an immutable class?", "options": ["Synchronized methods", "final fields", "No setters", "Defensive copies of mutable inputs"], "answer": 0, "why": "Immutable objects need no synchronization because their state never changes."},
  {"q": "Two threads each run `total = total.plus(fee)` on a shared field holding immutable Money. What can go wrong?", "options": ["Nothing, Money is immutable", "Money throws ConcurrentModificationException", "One update can be lost because the read-modify-write on the field is not atomic", "The JVM copies the field per thread"], "answer": 2, "why": "Immutability protects the object, not the shared variable; the reference swap needs a lock or compareAndSet."},
  {"q": "Which statement about `Collections.unmodifiableList(list)` is true?", "options": ["It copies the list first", "It deep-copies every element", "It returns a mutable ArrayList", "It shows later changes made through the original list"], "answer": 3, "why": "It is a read-only view over the original; copy first with new ArrayList<>(list) to get an independent unmodifiable list."}
]
```
