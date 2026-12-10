---
title: Fail Fast Principle
importance: High
minutes: 17
summary: Why code should detect invalid state at the earliest point and stop loudly, how to do it with guard clauses and validated constructors, and where to stop.
---

> **In one line:** Detect a problem as close as possible to where it is introduced and stop immediately with a clear error, instead of carrying bad data forward.

> **Analogy:** An airline checks your passport at the check-in desk, not at the arrival gate in another country. Being turned away at check-in is annoying but cheap; being turned away after a twelve-hour flight is expensive for everyone. The analogy has a limit: the check-in desk cannot catch every problem, and neither can your constructor, so later layers still need to handle failures gracefully.

A hospital appointment system lets the front desk create an appointment with a missing doctor ID and an end time before the start time. The bad record is saved without complaint. Three days later the overnight reminder job crashes with a `NullPointerException` while formatting an SMS, and it takes down reminders for every other patient too. The stack trace points at the reminder code, which is innocent. The real mistake happened at the front desk, days earlier, and is now hard to trace. If the appointment had refused to be created, the receptionist would have seen an error on the spot and fixed it in seconds.

## The idea

Fail fast means checking assumptions at the boundary where data enters a component, and refusing to continue when they do not hold. The opposite, sometimes called **fail slow** or **fail silently**, means accepting bad input, substituting defaults, swallowing exceptions, and hoping nothing goes wrong later. Jim Shore's 2004 IEEE Software column "Fail Fast" is a commonly cited statement of the idea, but the practice is much older: it is the reason compilers report errors instead of guessing what you meant.

| | Fail fast | Fail slow / silent |
|---|---|---|
| When the error appears | At the point of the mistake | Later, somewhere unrelated |
| Error message | Names the actual problem ("end before start") | A symptom (`NullPointerException` in a formatter) |
| Blast radius | One request rejected | Corrupted data, downstream jobs fail |
| Debugging cost | Low | High; you must trace back in time |
| Risk | Users see more errors early | Users see wrong results, maybe never noticed |

### Where to apply it

- **Constructors and factory methods:** an object should never exist in an invalid state. If the constructor succeeds, every method can trust the fields. This is the heart of [encapsulation](#encapsulation) and [immutability](#immutability).
- **Public method entry (guard clauses):** check arguments at the top and throw before doing any work, so there is no half-finished state to undo.
- **State transitions:** a method that is only legal in some states (shipping an unpaid order, withdrawing from a closed account) should check the state first and throw `IllegalStateException`.
- **Configuration and startup:** missing settings or wiring should stop the application at boot, not on the first customer request.
- **Iteration and concurrency:** detect illegal modification instead of producing undefined results.

> **Key insight:** The deepest form of fail fast is making invalid states unrepresentable. Once the `Appointment` constructor rejects bad data, every piece of code that receives an `Appointment` gets a guarantee for free, and dozens of defensive null checks downstream disappear.

### Which exception to throw

Java has conventions that make failures readable. `IllegalArgumentException` means a caller passed a bad value. `IllegalStateException` means the arguments may be fine but the object is in the wrong state for the call. `NullPointerException` from `Objects.requireNonNull` is the accepted signal for a null that is not allowed, and passing a message makes it name the missing value. `IndexOutOfBoundsException`, thrown by `List.get` or by an explicit range check, covers bad positions. These are unchecked, which fits: they signal programming or input errors that the immediate caller usually cannot recover from, as discussed in [Checked vs Unchecked Exceptions](#checked-vs-unchecked-exceptions).

> **Interview tip:** When you write a constructor in an LLD round, add one or two guard lines such as `if (capacity <= 0) throw new IllegalArgumentException(...)`. It costs ten seconds and signals that you think about invariants without being asked.

### Built-in fail-fast behaviour in Java

- `Objects.requireNonNull(x, "message")` throws immediately with your message.
- The iterators of `ArrayList` and `HashMap` are documented as **fail-fast**: if the collection is structurally modified during iteration (other than through the iterator), they throw `ConcurrentModificationException` on a best-effort basis.
- `Optional.of(null)` throws immediately, and `ConcurrentHashMap` and `Hashtable` reject `null` keys and values at `put` rather than storing something ambiguous.
- A hand-written composition root in `main` that builds every service with `Objects.requireNonNull` on its dependencies stops the application at startup if something is missing, rather than wiring in `null` and failing on the first request.

Failing fast does not mean crashing the whole program. It means the *operation* fails clearly. A web controller can turn the exception into a 400 response, and the server keeps running.

## How it works in code

The fail-slow version. Bad input is accepted and the failure shows up later, in unrelated code.

```java
import java.time.LocalDateTime;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<Appointment> book = new ArrayList<>();
        book.add(new Appointment("P-101", "DR-7",
                LocalDateTime.of(2026, 3, 2, 10, 0), LocalDateTime.of(2026, 3, 2, 10, 30)));
        book.add(new Appointment("P-102", null,
                LocalDateTime.of(2026, 3, 2, 11, 0), LocalDateTime.of(2026, 3, 2, 10, 0)));
        System.out.println("Appointments saved: " + book.size());

        ReminderJob job = new ReminderJob();                       // runs days later
        try {
            for (Appointment a : book) System.out.println(job.sms(a));
        } catch (RuntimeException e) {
            System.out.println("Reminder job crashed: " + e.getClass().getSimpleName());
        }
    }
}

class Appointment {
    final String patientId, doctorId;
    final LocalDateTime start, end;
    Appointment(String patientId, String doctorId, LocalDateTime start, LocalDateTime end) {
        this.patientId = patientId; this.doctorId = doctorId; this.start = start; this.end = end;
    }
}

class ReminderJob {
    String sms(Appointment a) {
        return "Patient " + a.patientId + ": see " + a.doctorId.toUpperCase()
                + " at " + a.start.toLocalTime();
    }
}
```

```output
Appointments saved: 2
Patient P-101: see DR-7 at 10:00
Reminder job crashed: NullPointerException
```

The fail-fast version. The constructor validates everything, so an invalid `Appointment` can never exist and the reminder job can trust its input.

```java
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<Appointment> book = new ArrayList<>();
        book.add(new Appointment("P-101", "DR-7",
                LocalDateTime.of(2026, 3, 2, 10, 0), LocalDateTime.of(2026, 3, 2, 10, 30)));
        tryCreate(book, "P-102", null, 11, 10);
        tryCreate(book, "P-103", "DR-2", 11, 10);
        tryCreate(book, "P-104", "DR-2", 9, 13);
        System.out.println("Appointments saved: " + book.size());
        ReminderJob job = new ReminderJob();
        for (Appointment a : book) System.out.println(job.sms(a));
    }

    static void tryCreate(List<Appointment> book, String p, String d, int startHour, int endHour) {
        try {
            book.add(new Appointment(p, d, LocalDateTime.of(2026, 3, 2, startHour, 0),
                    LocalDateTime.of(2026, 3, 2, endHour, 0)));
        } catch (IllegalArgumentException | NullPointerException e) {
            System.out.println("Rejected " + p + ": " + e.getMessage());   // shown at the front desk
        }
    }
}

final class Appointment {
    private static final Duration MAX_LENGTH = Duration.ofHours(2);
    private final String patientId, doctorId;
    private final LocalDateTime start, end;

    Appointment(String patientId, String doctorId, LocalDateTime start, LocalDateTime end) {
        this.patientId = Objects.requireNonNull(patientId, "patientId is required");
        this.doctorId = Objects.requireNonNull(doctorId, "doctorId is required");
        this.start = Objects.requireNonNull(start, "start is required");
        this.end = Objects.requireNonNull(end, "end is required");
        if (!end.isAfter(start)) throw new IllegalArgumentException("end must be after start");
        if (Duration.between(start, end).compareTo(MAX_LENGTH) > 0)
            throw new IllegalArgumentException("appointment longer than " + MAX_LENGTH.toHours() + "h");
    }

    String patientId() { return patientId; }
    String doctorId() { return doctorId; }
    LocalDateTime start() { return start; }
}

class ReminderJob {
    String sms(Appointment a) {
        return "Patient " + a.patientId() + ": see " + a.doctorId() + " at " + a.start().toLocalTime();
    }
}
```

```output
Rejected P-102: doctorId is required
Rejected P-103: end must be after start
Rejected P-104: appointment longer than 2h
Appointments saved: 1
Patient P-101: see DR-7 at 10:00
```

Each mistake is reported where it was made, with a message that names the problem. The reminder job no longer needs defensive null checks, because the type itself guarantees validity. The class is also `final` with private final fields, so nobody can weaken it through a subclass or change the fields after the constructor has checked them.

> **Watch out:** Validating in the constructor only helps if there is no other way in. Public setters, a no-argument constructor for a framework, or deserialisation that skips the constructor can all create invalid objects. Keep fields final, and re-validate at boundaries such as JSON parsing.

### Fail fast versus fail safe

These are not opposites so much as different layers. **Fail fast** is about detecting errors early inside code. **Fail safe** is about what the system does when something fails: a payment that cannot be confirmed should default to "not charged", a lift door should stop rather than close. A good design fails fast at component boundaries and then handles the failure safely at the edges, for example with a clear error response, a retry, or a [circuit breaker](#circuit-breaker).

Developers also talk about "fail-safe iterators" for concurrent collections. The JDK documentation does not use that term: it calls the iterators of `CopyOnWriteArrayList` *snapshot* iterators and those of `ConcurrentHashMap` *weakly consistent*. Neither throws `ConcurrentModificationException`. The program below shows both behaviours, and one surprise: fail-fast detection is best-effort.

```java
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

public class Main {
    public static void main(String[] args) {
        removeDuringLoop(new ArrayList<>(Arrays.asList("P-101", "P-102", "P-103")), "P-101");
        removeDuringLoop(new ArrayList<>(Arrays.asList("P-101", "P-102", "P-103")), "P-102");
        removeDuringLoop(new CopyOnWriteArrayList<>(Arrays.asList("P-101", "P-102", "P-103")), "P-101");

        List<String> safe = new ArrayList<>(Arrays.asList("P-101", "P-102", "P-103"));
        safe.removeIf(p -> p.equals("P-101"));                // the correct way
        System.out.println("ArrayList with removeIf: " + safe);
    }

    static void removeDuringLoop(List<String> patients, String target) {
        String type = patients.getClass().getSimpleName();
        try {
            for (String p : patients) if (p.equals(target)) patients.remove(p);
            System.out.println(type + " remove " + target + ": no exception, now " + patients);
        } catch (ConcurrentModificationException e) {
            System.out.println(type + " remove " + target + ": ConcurrentModificationException");
        }
    }
}
```

```output
ArrayList remove P-101: ConcurrentModificationException
ArrayList remove P-102: no exception, now [P-101, P-103]
CopyOnWriteArrayList remove P-101: no exception, now [P-102, P-103]
ArrayList with removeIf: [P-102, P-103]
```

Removing the second-to-last element slips through because the loop's `hasNext()` returns `false` before the modification check runs, and `P-103` is never visited. That is exactly why the Javadoc says fail-fast behaviour cannot be guaranteed and should be used only to detect bugs. The snapshot iterator never throws, but it iterates over the old contents.

## Diagram

```mermaid
flowchart TD
    A[Front desk calls new Appointment] --> B{requireNonNull and time checks pass?}
    B -- No --> C[Throw NullPointerException or IllegalArgumentException]
    C --> D[tryCreate prints Rejected with message]
    B -- Yes --> E[Valid Appointment added to book]
    E --> F[ReminderJob.sms trusts the data]
```

Validation inside the `Appointment` constructor stops invalid input at the desk (`tryCreate`), so only valid appointments ever reach `ReminderJob.sms`.

## When to use it and when not to

| Fail fast | Be more tolerant |
|---|---|
| Constructors of domain objects | Parsing large batch files where you want a report of all bad rows, not just the first |
| Public method arguments | Optional features where a sensible default is truly harmless (log the fallback) |
| Application configuration at startup | User-facing forms, where you collect all field errors before responding |
| Internal invariants (impossible states) | Calls to unreliable remote services, where retries and timeouts belong first |

Trade-off: failing fast surfaces more errors to users and operators early. That is uncomfortable but cheap compared with silent corruption. The cost is mostly in writing good messages and handling exceptions at the right layer, which [Exception Handling Design](#exception-handling-design) covers. "Collect all errors" for forms is not the opposite of fail fast: you still reject the request before it changes anything, you just report every problem at once.

## Real-world usage

- **`java.util.Objects`:** `requireNonNull(obj)`, `requireNonNull(obj, message)` and `requireNonNull(obj, messageSupplier)` are standard one-line guards used throughout the JDK itself.
- **`ArrayList` and `HashMap` iterators:** documented as fail-fast, throwing `ConcurrentModificationException` on structural modification during iteration, on a best-effort basis.
- **Guava `Preconditions`:** `checkArgument`, `checkState` and `checkNotNull` throw `IllegalArgumentException`, `IllegalStateException` and `NullPointerException` with formatted messages.
- **`ThreadPoolExecutor` constructor:** throws `IllegalArgumentException` if the core size is negative, the maximum size is not positive or smaller than the core size, or the keep-alive time is negative, and `NullPointerException` for a null queue, thread factory or handler, so a misconfigured pool never starts.
- **`java.time`:** `LocalDate.of(2026, 2, 30)` throws `DateTimeException` at once, while a lenient `Calendar` silently rolls the same date over into March.
- **`Integer.parseInt` and `new BigDecimal(String)`:** throw `NumberFormatException` on malformed text at the parse point instead of returning a default such as 0.

## In an LLD interview

Fail fast shows up in the constructors and command methods of almost every classic problem.

- **ATM or bank:** `Account.withdraw(amount)` checks `amount > 0` and sufficient balance at the top and throws before touching the balance, so no half-done transaction exists. The ATM's state machine should throw `IllegalStateException` if `dispenseCash()` is called before a PIN is verified.
- **Parking lot:** `new ParkingLot(floors, spotsPerFloor)` rejects zero or negative values; `park(vehicle)` rejects a `null` vehicle; `unpark(ticket)` rejects an already-used ticket rather than charging twice.
- **Movie ticket booking (BookMyShow):** `Booking` refuses an empty seat list or seats from another show, and the seat-lock step rejects already locked seats immediately rather than letting payment proceed.

**What to say:** "I validate at the boundaries so invalid objects can never exist: constructors check their invariants and public methods check arguments and state before doing any work. Errors use the standard exceptions, `IllegalArgumentException` for bad input and `IllegalStateException` for a wrong state, with messages that name the value. The controller or service layer catches them and turns them into a clear response, so the operation fails, not the whole system."

**Red flags interviewers notice:**

- Constructors that accept anything, followed by `if (x != null)` checks scattered through every method.
- Methods that return `false` or `null` on invalid input with no reason given.
- Empty `catch` blocks or catching `Exception` just to log and continue.
- Defaults that mask missing data, such as a price of `0` when a product is not found.

## Common mistakes

- **Catching and ignoring exceptions.** An empty `catch` block is the purest form of failing silently; let it propagate or handle it meaningfully.
- **Replacing invalid input with defaults.** Turning a missing doctor ID into `"UNKNOWN"` hides the bug and corrupts reports; reject it instead.
- **Validating deep inside instead of at the boundary.** Checks scattered across many methods are easy to miss; validate once at creation or entry.
- **Vague messages.** `IllegalArgumentException` with no message forces a debugger session; say which value was wrong and why.
- **Lazy configuration loading.** Reading a required property only when the first request arrives turns a deploy problem into a customer problem; load and validate at startup.
- **Relying on `assert` for argument checks.** Java assertions are disabled by default at runtime (they need `-ea`), so they are not a substitute for real validation of public inputs.
- **Changing state before validating.** Debiting one account and then discovering the target is invalid leaves a mess; run every check before the first mutation.

## Interview questions

**Q: What does fail fast mean?**
It means detecting an invalid state or input at the earliest point and stopping that operation with a clear error, instead of continuing with bad data. The error then appears close to its cause, which makes it cheap to diagnose.

**Q: Where in a class should you validate?**
In the constructor or static factory, so that an object can never exist in an invalid state, and at the top of public methods for their arguments and the object's state. After that, internal methods can trust the object's fields.

**Q: What are fail-fast iterators in Java?**
Iterators of collections like `ArrayList` and `HashMap` throw `ConcurrentModificationException` if the collection is structurally modified during iteration by anything other than the iterator itself. The detection is best-effort, so it should be used to find bugs, not relied on for correctness.

**Q: Does fail fast mean the application should crash?**
No. The failing operation stops, but the system handles the exception at a suitable layer, for example by returning an HTTP 400 or showing a form error. Only truly unrecoverable startup errors should stop the process.

**Q: How is fail fast different from fail safe?**
Fail fast is about detecting problems early and loudly. Fail safe is about defaulting to a safe outcome when something does fail. They work together: detect early, then respond safely.

**Q: What tools help write fail-fast checks in Java?**
`Objects.requireNonNull`, explicit `IllegalArgumentException` and `IllegalStateException`, Bean Validation annotations such as `@NotNull` with a validator, and Guava's `Preconditions`. Immutable value classes validate once in their constructor, so every instance is valid.

**Q: When would you choose `IllegalStateException` over `IllegalArgumentException`?**
Use `IllegalArgumentException` when the passed value is wrong regardless of the object's state, such as a negative amount. Use `IllegalStateException` when the value could be fine but the object is not ready, such as withdrawing from a frozen account or calling `next()` on an exhausted iterator.

**Q: Follow-up: removing an element inside a for-each loop over an ArrayList sometimes does not throw. Why?**
The check happens in `next()`, comparing a modification count. If you remove the second-to-last element, the size shrinks so `hasNext()` returns `false` and `next()` is never called again, so the loop ends silently and skips the last element. Use `Iterator.remove()` or `removeIf` instead.

**Q: Follow-up: an import of 100,000 customer rows has 30 bad rows. Should the import fail fast on the first one?**
Usually not for the whole batch. Validate every row, collect the errors, and either reject the batch with a full report or import the good rows and quarantine the bad ones, depending on the business rule. Each row still fails fast individually: no bad row is ever saved.

## Practice

You are building the transfer module of a banking app. A `Transfer` must reject a missing account, a transfer to the same account, a non-positive amount and an amount with more than two decimal places. `Account.withdraw` must refuse to overdraw. The service reads a required `dailyLimit` property, and the app must refuse to start if it is missing. Write it so that every failure is reported with a clear message before any balance changes.

**Hint:** Put value checks in the `Transfer` constructor, state checks in `withdraw`, and config checks in a static factory called at startup.

<details>
<summary>Show solution</summary>

Value rules live in the `Transfer` constructor, so an invalid transfer cannot exist. `TransferConfig.from` runs once at boot and aborts if a required property is missing. `TransferService.execute` checks that the source account matches and the limit, and `Account.withdraw` checks the amount and the balance, all before mutating anything, so a rejected transfer leaves the balance untouched.

```java
import java.math.BigDecimal;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        try {
            TransferConfig.from(props("currency", "INR"));
        } catch (IllegalStateException e) {
            System.out.println("Startup aborted: " + e.getMessage());
        }
        TransferConfig config = TransferConfig.from(props("currency", "INR", "dailyLimit", "50000"));
        Account savings = new Account("AC-1", new BigDecimal("12000.00"));
        TransferService service = new TransferService(config);

        attempt(() -> new Transfer("AC-1", "AC-1", new BigDecimal("100")));
        attempt(() -> new Transfer("AC-1", "AC-2", new BigDecimal("-5")));
        attempt(() -> new Transfer("AC-1", "AC-2", new BigDecimal("10.005")));
        attempt(() -> service.execute(savings, new Transfer("AC-1", "AC-2", new BigDecimal("60000"))));
        attempt(() -> service.execute(savings, new Transfer("AC-1", "AC-2", new BigDecimal("15000"))));
        service.execute(savings, new Transfer("AC-1", "AC-2", new BigDecimal("2500.50")));
        System.out.println("Balance: " + savings.balance());
    }

    static Map<String, String> props(String... keyValues) {         // tiny helper: key, value, key, value
        Map<String, String> m = new HashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) m.put(keyValues[i], keyValues[i + 1]);
        return m;
    }

    static void attempt(Runnable action) {
        try { action.run(); }
        catch (IllegalArgumentException | IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }
    }
}

final class TransferConfig {
    private final String currency; private final BigDecimal dailyLimit;
    private TransferConfig(String currency, BigDecimal dailyLimit) { this.currency = currency; this.dailyLimit = dailyLimit; }
    String currency() { return currency; }
    BigDecimal dailyLimit() { return dailyLimit; }

    static TransferConfig from(Map<String, String> props) {        // validated once, at boot
        String limit = props.get("dailyLimit");
        if (limit == null) throw new IllegalStateException("missing property dailyLimit");
        return new TransferConfig(Objects.requireNonNull(props.get("currency"), "currency"), new BigDecimal(limit));
    }
}

final class Transfer {
    private final String from, to; private final BigDecimal amount;
    Transfer(String from, String to, BigDecimal amount) {             // constructor guards
        Objects.requireNonNull(from, "from"); Objects.requireNonNull(to, "to");
        Objects.requireNonNull(amount, "amount");
        if (from.equals(to)) throw new IllegalArgumentException("cannot transfer to the same account " + from);
        if (amount.signum() <= 0) throw new IllegalArgumentException("amount must be positive, was " + amount);
        if (amount.scale() > 2) throw new IllegalArgumentException("amount has more than 2 decimals: " + amount);
        this.from = from; this.to = to; this.amount = amount;
    }
    String from() { return from; }
    String to() { return to; }
    BigDecimal amount() { return amount; }
}

class Account {
    private final String id;
    private BigDecimal balance;
    Account(String id, BigDecimal balance) { this.id = id; this.balance = balance; }
    String id() { return id; }
    BigDecimal balance() { return balance; }
    void withdraw(BigDecimal amount) {
        if (amount.signum() <= 0) throw new IllegalArgumentException("withdrawal must be positive, was " + amount);
        if (balance.compareTo(amount) < 0)
            throw new IllegalStateException("insufficient funds in " + id + ": balance " + balance + ", needed " + amount);
        balance = balance.subtract(amount);
    }
}

class TransferService {
    private final TransferConfig config;
    TransferService(TransferConfig config) { this.config = config; }
    void execute(Account source, Transfer t) {
        if (!source.id().equals(t.from()))
            throw new IllegalArgumentException("transfer is from " + t.from() + ", not " + source.id());
        if (t.amount().compareTo(config.dailyLimit()) > 0)
            throw new IllegalArgumentException("amount " + t.amount() + " exceeds daily limit " + config.dailyLimit());
        source.withdraw(t.amount());
        System.out.println("Sent " + config.currency() + " " + t.amount() + " to " + t.to());
    }
}
```

```output
Startup aborted: missing property dailyLimit
Rejected: cannot transfer to the same account AC-1
Rejected: amount must be positive, was -5
Rejected: amount has more than 2 decimals: 10.005
Rejected: amount 60000 exceeds daily limit 50000
Rejected: insufficient funds in AC-1: balance 12000.00, needed 15000
Sent INR 2500.50 to AC-2
Balance: 9499.50
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Rule | Detect at the source, stop loudly |
| Best place | Constructors, public method entry, startup config |
| Exceptions | `IllegalArgumentException` for values, `IllegalStateException` for state |
| Message | Name the value and the rule broken |
| JDK examples | `requireNonNull`, fail-fast iterators, `ConcurrentHashMap` rejecting null |
| Iterator caveat | Best-effort only; use `removeIf` or `Iterator.remove` |
| Not the same as | Crashing the whole app |
| Partner idea | Fail safe at the system edge |

## Quiz

```quiz
[
  {"q": "Where is the best place to reject an appointment whose end is before its start?", "options": ["In the reminder job", "In a nightly data-cleanup script", "In the database backup", "In the Appointment constructor"], "answer": 3, "why": "Validating at creation means an invalid object can never exist."},
  {"q": "What does ArrayList's iterator do if the list is structurally modified during iteration by other code?", "options": ["Throws ConcurrentModificationException on a best-effort basis", "Silently skips the new element", "Blocks until modification finishes", "Returns null"], "answer": 0, "why": "ArrayList iterators are documented as fail-fast, but detection is not guaranteed."},
  {"q": "Which is an example of failing silently?", "options": ["Objects.requireNonNull(id, \"id is required\")", "Throwing IllegalStateException when a config value is missing", "Replacing a missing doctor ID with the text UNKNOWN", "Returning HTTP 400 for invalid input"], "answer": 2, "why": "A made-up default hides the error and corrupts downstream data."},
  {"q": "A withdraw call arrives for an account that has been frozen. Which exception fits best?", "options": ["IllegalArgumentException", "IllegalStateException", "UnsupportedOperationException", "ArithmeticException"], "answer": 1, "why": "The amount may be valid; it is the object's state that forbids the operation."},
  {"q": "Why are Java assert statements a poor choice for validating public method arguments?", "options": ["They are disabled by default at runtime", "They only work on primitives", "They throw checked exceptions", "They are deprecated"], "answer": 0, "why": "Without the -ea flag the checks never run, so invalid input passes."}
]
```
