---
title: Exception Handling Design
importance: High
minutes: 20
summary: How to design exception types, translate errors across layers, and handle them in one place so failures stay meaningful.
---

> **In one line:** Exception handling design decides which errors your code throws, what they carry, where they are translated, and the single place where each one finally becomes a response.

> **Analogy:** Think of an incident report in a hospital. The nurse who sees the problem writes down exactly what happened and attaches the evidence; each department head rewrites the summary in their own terms but keeps the original report stapled to the back; only the front desk decides what to tell the patient. The analogy breaks in one place: a real report travels slowly through every desk, while an exception skips every stack frame that does not catch it, instantly.

A hotel booking API returns `null` whenever anything goes wrong. One day guests start complaining that the "Deluxe is full" message appears even though rooms are free. The on-call engineer finds nothing in the logs, because the real error, a missing row in the inventory table, was caught by a `catch (Exception e)` and thrown away. The code did handle the exception; it just handled it in a way that destroyed every clue. Good exception design is about keeping the meaning of a failure intact from where it happens to where someone can act on it.

## The idea

An exception is a signal that a method could not do what its name promises. `book()` that cannot book, `load()` that cannot load. Designing exception handling means answering four questions once, for the whole codebase, instead of improvising at every `try` block.

1. **What types exist?** A small hierarchy of domain exceptions (for example `BookingException` with a few subtypes) tells callers what went wrong in business terms, not in database or HTTP terms.
2. **What does each carry?** A message for humans, fields for code (`roomType`, `orderId`, an error code), and the original **cause**, so the stack trace chain survives.
3. **Where are they translated?** At layer boundaries, low-level exceptions (`SQLException`, a vendor SDK error) are wrapped into domain exceptions. This keeps upper layers independent of infrastructure, the same goal as [Layered Architecture](#layered-architecture).
4. **Where are they handled?** At one boundary per entry point: a controller, a message consumer, a scheduled job runner. That is where an exception becomes an HTTP status, a retry, a dead-letter message, or a log line.

### Three categories of failure

| Category | Example | Who caused it | Typical handling |
|---|---|---|---|
| Programming error | null argument, index out of range, broken invariant | the calling code | fail fast, fix the bug, alert |
| Business rule | room sold out, insufficient balance | the user or the data | clear message, offer an alternative |
| Infrastructure | DB down, network timeout, disk full | the environment | retry, fall back, or return 503 |

Each category deserves a different reaction. A sold-out room should never page an engineer, and a database outage should never be shown to the guest as "invalid input". In HTTP terms, programming errors and infrastructure failures become 5xx, while business rules become 4xx (409 Conflict, 422 Unprocessable Content).

> **Key insight:** Design exception types around how the *handler* will react, not around where the error was *detected*. If two failures always get the same response, they rarely need two classes; if one needs a different status code or a retry, it needs its own type or field.

### Throw, translate, or let it propagate

At every `catch` you have exactly three honest options:

- **Handle** it: you can actually recover (use a cached value, pick another room, return a response).
- **Translate** it: rethrow as an exception that fits your layer's vocabulary, passing the original as the cause. This is called *exception translation*; keeping the original as the cause is *exception chaining*.
- **Let it propagate**: do not catch it at all. This is the right answer far more often than beginners think.

"Catch, log, and rethrow" is a fourth, dishonest option, because the same failure then appears in the logs once per layer it passes through, each with a slightly different message. Log once, at the boundary that handles it.

### What a good exception carries

A good exception answers "what failed, for which entity, and why" without the reader opening the code. Concretely: a message with context (`"Inventory lookup failed for PENTHOUSE"`, not `"error"`), typed fields the handler can use (`roomType`, a stable error code such as `ROOM_SOLD_OUT` that clients can switch on), and the cause. Stable codes matter for public APIs because message text changes and gets translated; codes do not.

> **Watch out:** `throw new BookingSystemException(e.getMessage())` compiles and looks reasonable, but it discards the original stack trace. Always use the constructor that takes the cause: `new BookingSystemException("context", e)`. Logging frameworks print the whole `Caused by:` chain only if you kept it.

### Exceptions versus return values

Exceptions are not the only way to report failure (whether to make them checked is its own decision, covered in [Checked vs Unchecked Exceptions](#checked-vs-unchecked-exceptions)). For an expected "nothing found", `Optional<Room>` is clearer than throwing. For outcomes that the immediate caller must always branch on, a result type makes failure visible in the signature. Java 8 cannot seal a hierarchy, but an abstract class with a private constructor can only be extended by its own nested classes, which closes it just as well. Add a `fold` method that takes one function per outcome, and the compiler forces every caller to say what happens in each case (newer Java versions express the same idea with sealed interfaces, records and an exhaustive `switch`):

```java
abstract class BookingResult {
    private BookingResult() {}                       // only the nested classes below can extend it
    abstract <R> R fold(Function<Booked, R> onBooked, Function<SoldOut, R> onSoldOut);

    static final class Booked extends BookingResult {
        final String bookingId;
        Booked(String bookingId) { this.bookingId = bookingId; }
        <R> R fold(Function<Booked, R> onBooked, Function<SoldOut, R> onSoldOut) { return onBooked.apply(this); }
    }
    static final class SoldOut extends BookingResult {
        final String roomType; final List<String> alternatives;
        SoldOut(String roomType, List<String> alternatives) { this.roomType = roomType; this.alternatives = alternatives; }
        <R> R fold(Function<Booked, R> onBooked, Function<SoldOut, R> onSoldOut) { return onSoldOut.apply(this); }
    }
}

String render(BookingResult r) {
    return r.fold(b -> "201 " + b.bookingId,
                  s -> "409 try " + s.alternatives);   // forgetting a case does not compile
}
```

A practical rule: use result types or `Optional` for outcomes the direct caller handles, and exceptions for failures that must travel several layers or that nobody nearby can fix.

### Cleanup and exception safety

When a method fails halfway, what state does it leave behind? C++ developers name the levels: the **basic guarantee** (no leaks, invariants hold), the **strong guarantee** (all-or-nothing: state is as if the call never happened), and **no-throw**. Java developers rarely use the names, but interviewers like the idea. Release resources with try-with-resources so every path closes them; if both the body and `close()` throw, Java attaches the close failure to the main exception as a *suppressed* exception (`getSuppressed()`), so neither is lost. For the strong guarantee, validate and compute before mutating, or undo the mutation in the catch.

```java
try (Connection conn = dataSource.getConnection();
     PreparedStatement stmt = conn.prepareStatement(SQL)) {
    return mapRows(stmt.executeQuery());
} // closed in reverse order, even if mapRows throws
```

Two more traps: a `return` inside `finally` silently discards any exception thrown in the `try`, and throwing from `finally` replaces the original exception. Keep `finally` blocks to cleanup only.

### Cost and the uncaught case

Creating an exception captures a stack trace, which is the expensive part; throwing itself is cheap. That is why exceptions for control flow in hot loops hurt. (`Throwable` has a protected constructor with a `writableStackTrace` flag for rare, pre-allocated cases, but most code should not need it.) Finally, every thread needs a last line of defence: an exception that escapes `run()` goes to the thread's `UncaughtExceptionHandler`, and a task submitted to an `ExecutorService` with `submit()` keeps its exception inside the `Future` until someone calls `get()`, which is a common source of silently lost failures.

## How it works in code

### Before: every failure looks the same

```java
import java.util.*;

class RoomInventory {
    private final Map<String, Integer> free = new HashMap<>();
    { free.put("DELUXE", 0); free.put("STANDARD", 3); }
    int freeRooms(String type) {
        Integer n = free.get(type);
        if (n == null) throw new IllegalStateException("db: no row for " + type);
        return n;
    }
}

class BookingService {
    private final RoomInventory inventory = new RoomInventory();

    // Problem version: every failure looks the same to the caller.
    String book(String guest, String roomType) {
        try {
            if (inventory.freeRooms(roomType) == 0) return null;   // full? or error?
            return "BK-" + guest + "-" + roomType;
        } catch (Exception e) {
            return null;                                          // cause thrown away
        }
    }
}

public class Main {
    public static void main(String[] args) {
        BookingService service = new BookingService();
        for (String type : Arrays.asList("STANDARD", "DELUXE", "PENTHOUSE")) {
            String id = service.book("asha", type);
            System.out.println(type + " -> " + (id == null ? "booking failed (why?)" : id));
        }
    }
}
```

```output
STANDARD -> BK-asha-STANDARD
DELUXE -> booking failed (why?)
PENTHOUSE -> booking failed (why?)
```

The caller cannot tell "sold out" from "database broken". Both are `null`, nothing is logged, and the inventory error is gone forever.

### After: domain exceptions, translation, and one handling boundary

```java
import java.util.*;

// Domain exceptions: one base type, specific subtypes, each carries useful data.
abstract class BookingException extends RuntimeException {
    private final String code;
    BookingException(String code, String msg, Throwable cause) { super(msg, cause); this.code = code; }
    String code() { return code; }
}
class RoomUnavailableException extends BookingException {
    final String roomType;
    RoomUnavailableException(String roomType) {
        super("ROOM_SOLD_OUT", "No " + roomType + " rooms left", null);
        this.roomType = roomType;
    }
}
class BookingSystemException extends BookingException {
    BookingSystemException(String msg, Throwable cause) { super("BOOKING_UNAVAILABLE", msg, cause); }
}

// Infrastructure exception: belongs to the data layer, never leaves the service.
class InventoryDbException extends RuntimeException {
    InventoryDbException(String msg) { super(msg); }
}

class RoomInventory {
    private final Map<String, Integer> free = new HashMap<>();
    { free.put("DELUXE", 0); free.put("STANDARD", 3); }
    int freeRooms(String type) {
        Integer n = free.get(type);
        if (n == null) throw new InventoryDbException("no row for room type " + type);
        return n;
    }
}

class BookingService {
    private final RoomInventory inventory = new RoomInventory();

    String book(String guest, String roomType) {
        Objects.requireNonNull(guest, "guest");             // programming error: fail fast
        int free;
        try {
            free = inventory.freeRooms(roomType);
        } catch (InventoryDbException e) {                   // translate, keep the cause
            throw new BookingSystemException("Inventory lookup failed for " + roomType, e);
        }
        if (free == 0) throw new RoomUnavailableException(roomType);
        return "BK-" + guest + "-" + roomType;
    }
}

// Boundary: the one place that turns exceptions into responses and logs.
class BookingController {
    private final BookingService service = new BookingService();

    String handle(String guest, String roomType) {
        try {
            return "201 " + service.book(guest, roomType);
        } catch (RoomUnavailableException e) {
            return "409 " + e.code() + ": " + e.getMessage() + " (offer waitlist for " + e.roomType + ")";
        } catch (BookingException e) {
            System.out.println("  [log] " + e.getMessage() + " | cause: " + e.getCause().getMessage());
            return "503 " + e.code() + ": please try again shortly";
        }
    }
}

public class Main {
    public static void main(String[] args) {
        BookingController controller = new BookingController();
        for (String type : Arrays.asList("STANDARD", "DELUXE", "PENTHOUSE")) {
            System.out.println(type + " -> " + controller.handle("asha", type));
        }
        try {
            controller.handle(null, "STANDARD");
        } catch (NullPointerException e) {
            System.out.println("bug surfaces, not hidden: " + e.getMessage());
        }
    }
}
```

```output
STANDARD -> 201 BK-asha-STANDARD
DELUXE -> 409 ROOM_SOLD_OUT: No DELUXE rooms left (offer waitlist for DELUXE)
  [log] Inventory lookup failed for PENTHOUSE | cause: no row for room type PENTHOUSE
PENTHOUSE -> 503 BOOKING_UNAVAILABLE: please try again shortly
bug surfaces, not hidden: guest
```

What changed:

- `RoomUnavailableException` carries a field (`roomType`) and a stable code (`ROOM_SOLD_OUT`) the controller uses to build a helpful response.
- `InventoryDbException` is translated into `BookingSystemException` at the service boundary, with the cause kept, so the log still shows the root problem.
- `Objects.requireNonNull` makes a programming mistake fail immediately, in line with the [Fail Fast Principle](#fail-fast-principle). The controller deliberately does not catch it: a bug is not a 409 or a 503, and in a real server a global handler would log it as a 500.
- Only `BookingController` decides status codes and logging. The service stays free of HTTP concerns, matching the split described in [Controllers, Handlers and Services](#controllers-handlers-and-services).

> **Interview tip:** When you write the controller's catch blocks on the whiteboard, order them from most specific to most general and say why: Java rejects a catch for a subclass placed after its superclass as unreachable code, and the specific handler is where the useful response lives.

## Diagram

```mermaid
classDiagram
    class RuntimeException
    class BookingException {
        +code() String
    }
    class RoomUnavailableException {
        +roomType String
    }
    class BookingSystemException
    class InventoryDbException
    class BookingController {
        +handle(guest, roomType) String
    }
    class BookingService {
        +book(guest, roomType) String
    }
    class RoomInventory {
        +freeRooms(type) int
    }
    RuntimeException <|-- BookingException
    RuntimeException <|-- InventoryDbException
    BookingException <|-- RoomUnavailableException
    BookingException <|-- BookingSystemException
    BookingController --> BookingService : calls
    BookingService --> RoomInventory : calls
    RoomInventory ..> InventoryDbException : throws
    BookingService ..> BookingException : throws
```

The inventory throws an infrastructure exception, the service translates it into one small domain hierarchy, and the controller is the single place that maps each subtype to a response.

## When to use it and when not to

| Use exceptions when | Prefer something else when |
|---|---|
| The method cannot fulfil its contract (cannot book, cannot load) | The "failure" is a normal, frequent outcome, such as a lookup that often finds nothing; return `Optional` |
| The caller that can react is several layers away | The direct caller always branches on the outcome; a closed result type with `fold` is clearer |
| You need the stack trace and cause chain for debugging | You are in a hot loop where creating thousands of exceptions per second (each capturing a stack trace) would hurt |
| A bug or broken invariant must stop the operation now | Validating a form where you want all errors at once; return a list of violations |

Trade-offs: a rich hierarchy is expressive but grows out of control, so keep it shallow. Result types make failure explicit in the signature but add ceremony at every call site and carry no stack trace. A single global handler keeps responses consistent but can become a dumping ground; split it by module when it grows.

## Real-world usage

- **JDBC (`java.sql`)**: since JDBC 4.0, drivers throw typed subclasses of `SQLException` such as `SQLIntegrityConstraintViolationException`, `SQLTransientConnectionException` and `SQLTimeoutException`, so a repository can translate "duplicate key" into a business exception and "connection lost" into a retryable system exception by type instead of parsing messages.
- **`java.util.concurrent`**: `Future.get()` wraps a task's failure in `ExecutionException`, and `CompletableFuture.join()` uses `CompletionException`, both keeping the original as the cause: a textbook example of translation at a boundary (here, the thread boundary).
- **Jakarta REST (JAX-RS)**: an `ExceptionMapper<E>` registered as a provider converts a given exception type into a `Response`, the same idea as the controller above.
- **JDK**: try-with-resources with suppressed exceptions (`Throwable.addSuppressed`, `getSuppressed`), `UncheckedIOException` as a standard wrapper for `IOException`, and `Thread.setDefaultUncaughtExceptionHandler` as the last-resort handler.
- **gRPC Java**: services report failures as `StatusRuntimeException` carrying a `Status` code (`NOT_FOUND`, `UNAVAILABLE`), showing how stable error codes cross process boundaries.

## In an LLD interview

- **Hotel or movie booking (BookMyShow)**: `SeatUnavailableException` or a `SoldOut` result from `BookingService.book()`, translated from repository errors, and a controller or facade that maps it to "choose another seat". Interviewers often ask what happens when two users pick the same seat: the loser gets a business exception, not a 500.
- **ATM or wallet (Splitwise payments)**: `InsufficientFundsException` versus `BankNetworkException`; the second must leave the balance untouched (strong guarantee) and may be retried, the first must not.
- **Vending machine or parking lot**: invalid state transitions (`dispense()` before payment) throw `IllegalStateException`, a programming error, while "slot empty" or "lot full" are business outcomes that return a message to the user.

**What to say:** "I'll keep a small exception hierarchy per module, split by how the caller reacts: business-rule exceptions that carry a code and the data needed for a helpful message, and a system exception that wraps infrastructure failures with the cause attached. Repositories and clients translate their low-level errors at the boundary so the service never sees `SQLException`. Exactly one place, the controller or the facade, maps exceptions to responses and logs system failures once. Programming errors fail fast and are not caught as business errors."

Red flags interviewers notice:

- `catch (Exception e) { return null; }` or an empty catch anywhere in the design.
- Throwing `SQLException` or an HTTP client exception out of a domain service interface.
- Business logic decided by parsing exception messages instead of using types or codes.
- No answer to "what state is the system in after this throws halfway?"

## Common mistakes

- **Swallowing**: `catch (Exception e) {}` or returning `null` hides the failure and the cause. Fix: handle it for real, or let it propagate; if you truly must ignore something, comment why.
- **Losing the cause**: `throw new BookingException(e.getMessage())` drops the original stack trace. Fix: pass `e` to the constructor.
- **Catching too broadly**: `catch (Exception e)` also catches `NullPointerException` and other bugs, turning programming errors into fake business errors. Fix: catch the specific types you can handle.
- **Logging at every layer**: catch-log-rethrow produces the same stack trace three or four times. Fix: log once, where it is handled; see [Logging Design](#logging-design).
- **Leaking infrastructure types**: letting `SQLException` reach the controller ties your API to your driver. Fix: translate in the repository or adapter.
- **Exceptions for control flow**: throwing to exit a loop or to signal "not found" in a hot path is slow and hard to read. Fix: return `Optional` or a result type.
- **Half-applied changes**: debiting an account and then failing to record the transaction leaves corrupt state. Fix: validate first, mutate last, or compensate in the catch (or use a transaction).

## Interview questions

**Q: Where should exceptions be handled in a layered application?**
At the outermost boundary that can turn them into something meaningful: a controller, a message listener or a scheduled job runner. Inner layers should either recover locally or translate and propagate. This keeps status codes, user messages and logging in one place.

**Q: Why wrap a low-level exception instead of letting it propagate?**
Wrapping translates the error into the vocabulary of the current layer, so callers do not depend on infrastructure classes. Passing the original as the cause keeps the full diagnostic chain in the logs. It also lets you swap the database or SDK without changing upper layers.

**Q: How do you design a custom exception hierarchy?**
Start with one base exception per bounded area, such as `BookingException`, then add subtypes only when a handler needs to react differently. Give each subtype the data needed to react, such as an ID, a stable error code or a retry hint. Keep it shallow; two levels is usually enough.

**Q: What is wrong with returning error codes or null instead of throwing?**
Callers can silently ignore them, and the reason for the failure is lost. Nulls also spread and cause a `NullPointerException` far from the real problem. For expected "absent" results `Optional` is fine; for real failures, exceptions or explicit result types are clearer.

**Q: When would you choose a closed result type over an exception?**
When the outcome is expected and the direct caller must always handle it, such as "booked" versus "sold out with alternatives". With a private-constructor base class and a `fold` method taking one function per case, the compiler checks that every case is handled. Exceptions remain better for failures that travel several layers or that nobody nearby can fix.

**Q: What happens if both the try block and close() throw in try-with-resources?**
The exception from the try block propagates, and the one from `close()` is attached to it as a suppressed exception, available through `getSuppressed()`. With a hand-written `finally` that calls `close()`, the close failure would instead replace the original, which is why try-with-resources is preferred.

**Q: Follow-up: what happens to an exception thrown inside a task submitted to an ExecutorService?**
With `submit()`, the exception is captured in the returned `Future` and only resurfaces, wrapped in `ExecutionException`, when someone calls `get()`. If nobody calls `get()`, the failure is silently lost. With `execute()`, it reaches the worker thread's `UncaughtExceptionHandler` instead, so either always inspect futures or wrap tasks with your own handling.

**Q: Follow-up: your service debits a wallet and then the ledger write fails. How do you keep state consistent?**
Aim for the strong guarantee: either do both or neither. Within one database, use a transaction so the debit rolls back. Without one, validate everything first, perform the risky step before the irreversible one, or catch the failure and apply a compensating credit before rethrowing a translated exception.

**Q: Should business rule violations be exceptions?**
It depends on how the caller uses them. If the violation aborts the operation and must travel up several layers, an exception like `RoomUnavailableException` works well. If it is a routine branch that the immediate caller always checks, a result object is simpler and cheaper.

## Practice

Design the error handling for an ATM withdrawal. `AtmService.withdraw(accountId, amount)` must distinguish three cases: insufficient balance (tell the user), the bank's core system being unreachable (show "service unavailable" and log), and a cash dispenser jam after the balance was debited. In the jam case the customer must not lose money, so the debit has to be undone before the error reaches the screen. Only the `AtmScreen` class may decide what text the user sees.

**Hint:** Debit first, then dispense inside a try; on a jam, credit back and translate into a system exception with the jam as the cause.

<details>
<summary>Show solution</summary>

`InsufficientFundsException` is a business exception the screen shows directly. Core-banking and dispenser failures are translated into `AtmSystemException` with the cause kept. The service gives the strong guarantee for the jam by reversing the debit before rethrowing, so the final balance proves no money was lost.

```java
import java.util.*;

abstract class AtmException extends RuntimeException {
    AtmException(String msg, Throwable cause) { super(msg, cause); }
}
class InsufficientFundsException extends AtmException {
    final int balance;
    InsufficientFundsException(int balance) { super("Insufficient funds", null); this.balance = balance; }
}
class AtmSystemException extends AtmException {
    AtmSystemException(String msg, Throwable cause) { super(msg, cause); }
}
class CoreBankingDownException extends RuntimeException {
    CoreBankingDownException() { super("core banking timeout"); }
}
class DispenserJamException extends RuntimeException {
    DispenserJamException() { super("dispenser jam at cassette 2"); }
}

class Accounts {
    final Map<String, Integer> balances = new HashMap<>();
    { balances.put("A1", 500); balances.put("A2", 100); balances.put("A3", 900); }
    void debit(String id, int amt) {
        if (id.equals("A3")) throw new CoreBankingDownException();
        int bal = balances.get(id);
        if (bal < amt) throw new InsufficientFundsException(bal);
        balances.put(id, bal - amt);
    }
    void credit(String id, int amt) { balances.merge(id, amt, Integer::sum); }
}

class Dispenser {
    private int calls = 0;
    void dispense(int amt) { if (++calls == 2) throw new DispenserJamException(); }
}

class AtmService {
    final Accounts accounts = new Accounts();
    private final Dispenser dispenser = new Dispenser();

    void withdraw(String id, int amt) {
        try {
            accounts.debit(id, amt);
        } catch (CoreBankingDownException e) {
            throw new AtmSystemException("Could not reach bank for " + id, e);
        }
        try {
            dispenser.dispense(amt);
        } catch (DispenserJamException e) {
            accounts.credit(id, amt);                      // undo: strong guarantee
            throw new AtmSystemException("Dispense failed, debit reversed for " + id, e);
        }
    }
}

class AtmScreen {
    private final AtmService service = new AtmService();
    String withdraw(String id, int amt) {
        try {
            service.withdraw(id, amt);
            return "Take your cash: " + amt;
        } catch (InsufficientFundsException e) {
            return "Insufficient funds (balance " + e.balance + ")";
        } catch (AtmSystemException e) {
            System.out.println("  [log] " + e.getMessage() + " <- " + e.getCause().getMessage());
            return "Service unavailable, no money was taken";
        }
    }
    int balance(String id) { return service.accounts.balances.get(id); }
}

public class Main {
    public static void main(String[] args) {
        AtmScreen atm = new AtmScreen();
        System.out.println("A1 200 -> " + atm.withdraw("A1", 200));
        System.out.println("A1 100 -> " + atm.withdraw("A1", 100));
        System.out.println("A2 300 -> " + atm.withdraw("A2", 300));
        System.out.println("A3 50  -> " + atm.withdraw("A3", 50));
        System.out.println("A1 balance = " + atm.balance("A1"));
    }
}
```

```output
A1 200 -> Take your cash: 200
  [log] Dispense failed, debit reversed for A1 <- dispenser jam at cassette 2
A1 100 -> Service unavailable, no money was taken
A2 300 -> Insufficient funds (balance 100)
  [log] Could not reach bank for A3 <- core banking timeout
A3 50  -> Service unavailable, no money was taken
A1 balance = 300
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Three honest choices at a catch | Handle, translate with cause, or do not catch |
| Exception categories | Programming error, business rule, infrastructure |
| Design types by | How the handler reacts, not where the error was detected |
| Translation | Wrap low-level errors at layer boundaries, keep the cause |
| Handling boundary | One place maps exceptions to responses (a controller, or a JAX-RS `ExceptionMapper`) |
| Logging | Log once, where it is handled |
| Cleanup | try-with-resources; close failures become suppressed exceptions |
| Expected outcomes | `Optional` or a closed result type (`fold`) instead of throwing |

## Quiz

```quiz
[
  {"q": "A repository catches SQLException. What is usually the best action?", "options": ["Return null", "Log it and rethrow the same exception", "Wrap it in a domain exception with the SQLException as the cause", "Print the stack trace and continue"], "answer": 2, "why": "Translation keeps upper layers independent of the database while preserving the root cause."},
  {"q": "Which failure should normally be shown to the end user with a specific, helpful message?", "options": ["A sold-out room", "A NullPointerException", "A database connection timeout", "An out-of-memory error"], "answer": 0, "why": "Business rule outcomes are expected and the user can act on them; the others are internal problems."},
  {"q": "A method has `return 1;` inside its finally block, and the try block throws an exception. What does the caller see?", "options": ["The exception", "The exception with 1 attached as suppressed", "The value 1; the exception is silently discarded", "A compile error"], "answer": 2, "why": "A return in finally completes the method normally and discards the pending exception, which is why finally should only clean up."},
  {"q": "A task submitted with ExecutorService.submit() throws, and nobody calls get() on the Future. What happens?", "options": ["The JVM exits", "The exception is stored in the Future and never surfaces", "The UncaughtExceptionHandler always logs it", "The task is retried automatically"], "answer": 1, "why": "submit() captures the exception in the Future; it is only rethrown as ExecutionException by get()."},
  {"q": "When should two business failures get separate exception subclasses?", "options": ["Whenever they are detected in different classes", "Always, one class per error message", "Never; one exception class is enough", "When the handler must react to them differently"], "answer": 3, "why": "Exception types exist for the handler's benefit, so split them only when the reaction differs."}
]
```
