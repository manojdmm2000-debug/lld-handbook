---
title: Checked vs Unchecked Exceptions
importance: Medium
minutes: 17
summary: What separates checked from unchecked exceptions in Java, how to choose between them, and how to handle checked exceptions in lambdas and interfaces.
---

> **In one line:** A checked exception must be declared or caught, so the compiler forces callers to think about it; an unchecked exception does not, and is meant for bugs or failures the caller cannot sensibly handle.

> **Analogy:** A checked exception is like a clause in a flat lease that says "if the boiler fails, the tenant must call this number", which you have to initial before you can sign. An unchecked exception is like the building collapsing: nobody writes a clause for it, because no tenant can do anything sensible about it. Where it breaks down: the lease is enforced forever, but Java checks the clause only at compile time; at runtime the JVM treats both kinds exactly the same.

A library app fetches the catalog of each branch from a remote service. When the East branch is offline, the app should quietly fall back to yesterday's cached list. When a developer creates a loan for zero days, the app should blow up in testing so the bug gets fixed. Both are "exceptions", but they ask for opposite treatment: one is a situation the caller should plan for, the other is a mistake the caller should never make. Java gives you two kinds of exception to express exactly that difference, and choosing badly between them shapes every method signature in the codebase.

## The idea

Every throwable in Java is either checked or unchecked:

- **Checked**: `Exception` and its subclasses, except the `RuntimeException` branch. If a method can throw one, it must declare it with `throws`, and every caller must catch it or declare it in turn. The compiler enforces this rule, sometimes called "catch or specify".
- **Unchecked**: `RuntimeException` and its subclasses, plus `Error` and its subclasses. No declaration is required. `IllegalArgumentException`, `IllegalStateException` and `NullPointerException` are typical.

| Aspect | Checked | Unchecked |
|---|---|---|
| Base class | `Exception` (not `RuntimeException`) | `RuntimeException` or `Error` |
| Compiler check | Must be caught or declared | No check |
| Intended for | Recoverable conditions outside the program's control | Programming errors, broken invariants, unrecoverable states |
| JDK examples | `IOException`, `InterruptedException`, `SQLException`, `TimeoutException` | `IllegalArgumentException`, `ArithmeticException`, `UncheckedIOException` |
| Part of the API? | Yes, it is in the method signature | Only by documentation (`@throws` in Javadoc) |

`Throwable` itself and any direct subclass you write of it are checked too, but nobody should extend `Throwable` directly.

### A compile-time feature only

The checking lives in `javac`, not in the JVM. The bytecode records `throws` clauses as metadata, and the verifier does not enforce them. That is why Kotlin and Scala code can throw `IOException` into Java callers without declaring it, and why the generic "sneaky throw" trick works. Interviewers sometimes ask this to see whether you understand that checked exceptions are a language rule, not a runtime safety net.

> **Key insight:** "Checked" is about *who must make a decision*, not about severity. A checked exception says "the direct caller is expected to choose what to do". An unchecked one says "most callers cannot do anything useful; let it travel to a boundary".

### The classic guideline

Joshua Bloch's *Effective Java* puts it as: use checked exceptions for recoverable conditions and runtime exceptions for programming errors. A missing file the user chose is recoverable: ask for another one. Passing a negative quantity is a bug: fix the caller. `Error` subclasses such as `OutOfMemoryError` and `StackOverflowError` signal that the JVM itself is in trouble; application code should not throw or catch them.

### Why many teams prefer unchecked anyway

Checked exceptions have real costs:

- **They leak implementation detail.** A repository interface that `throws SQLException` cannot be implemented cleanly by a REST client or an in-memory fake.
- **They propagate through layers that cannot handle them**, forcing `throws` clauses on methods that only pass the problem along.
- **They do not fit functional interfaces.** `Function`, `Supplier` and `Consumer` declare no checked exceptions, so a lambda that calls a checked method will not compile.
- **They tempt people to swallow.** An annoyed developer writes `catch (IOException e) {}` just to make the compiler quiet.

That is why many data-access libraries translate `SQLException` into their own unchecked exception hierarchy, why JPA's `PersistenceException` extends `RuntimeException`, and why Kotlin and Scala have no checked exceptions at all. The modern middle ground: use checked exceptions sparingly, at narrow boundaries where a direct caller really must decide, and unchecked exceptions everywhere else. This fits the broader [Exception Handling Design](#exception-handling-design) advice of translating errors at layer boundaries.

### Rules that come up in follow-ups

- **Overriding**: an overriding method may declare fewer or narrower checked exceptions than the method it overrides, never broader or new ones. It may throw any unchecked exception. This is the [Liskov Substitution Principle](#liskov-substitution-principle-lsp) enforced by the compiler: a caller written against the parent must not meet a checked failure it was never told about.
- **Multi-catch** (`catch (IOException | TimeoutException e)`) handles several types with one block; the variable is implicitly final.
- **Precise rethrow**: since Java 7, if you `catch (Exception e)` and rethrow `e` unchanged, the compiler knows only the checked types the `try` body can actually throw, so the method need not declare `throws Exception`.
- **`InterruptedException`** is checked on purpose: blocking methods use it to support cancellation. By the time it is thrown, the thread's interrupt flag has already been cleared, so either rethrow it or call `Thread.currentThread().interrupt()` before giving up.

> **Watch out:** Catching `Exception` to "handle the checked one" also catches every `RuntimeException`, including `NullPointerException` from your own bug. If a block throws `IOException`, catch `IOException`, not `Exception`.

## How it works in code

### Before: `throws Exception` everywhere

When an interface declares `throws Exception`, every caller is forced into `catch (Exception e)`, and that broad catch hides bugs as if they were outages.

```java
import java.util.*;

interface CatalogSource {
    List<String> titles(String branch) throws Exception;   // says nothing useful
}

class RemoteCatalog implements CatalogSource {
    public List<String> titles(String branch) throws Exception {
        if (branch.equals("EAST")) throw new Exception("EAST offline");
        if (branch.trim().isEmpty()) throw new IllegalArgumentException("blank branch id"); // a bug
        return Arrays.asList(branch + ":Dune", branch + ":Emma");
    }
}

class LibraryService {
    private final CatalogSource source = new RemoteCatalog();
    private final List<String> cached = Collections.singletonList("(cached list)");

    List<String> titlesFor(String branch) {
        try {
            return source.titles(branch);
        } catch (Exception e) {            // forced to catch everything
            return cached;                 // outage and bug look identical
        }
    }
}

public class Main {
    public static void main(String[] args) {
        LibraryService library = new LibraryService();
        System.out.println("WEST  -> " + library.titlesFor("WEST"));
        System.out.println("EAST  -> " + library.titlesFor("EAST"));
        System.out.println("blank -> " + library.titlesFor(" "));
    }
}
```

```output
WEST  -> [WEST:Dune, WEST:Emma]
EAST  -> [(cached list)]
blank -> [(cached list)]
```

The blank branch id is a programming error, yet the user silently gets a cached list and no test ever fails.

### After: checked for the recoverable case, unchecked for bugs

The program below uses a specific checked exception for an offline branch (the caller has a fallback), an unchecked one for a bad loan length (a bug), and shows how to carry a checked exception out of a lambda.

```java
import java.util.*;
import java.util.stream.*;

// Checked: the caller can reasonably recover (use a cached copy, try later).
class CatalogUnavailableException extends Exception {
    final String branch;
    CatalogUnavailableException(String branch) { super("Catalog for " + branch + " is offline"); this.branch = branch; }
}

class CatalogClient {
    private final Set<String> offline = Collections.singleton("EAST");
    List<String> fetchTitles(String branch) throws CatalogUnavailableException {
        if (branch.trim().isEmpty()) throw new IllegalArgumentException("blank branch id");
        if (offline.contains(branch)) throw new CatalogUnavailableException(branch);
        return Arrays.asList(branch + ":Dune", branch + ":Emma");
    }
}

final class Loan {
    private final String title;
    private final int days;
    Loan(String title, int days) {
        // Unchecked: a bad argument is a bug in the caller, not a situation to recover from.
        if (days < 1 || days > 28) throw new IllegalArgumentException("days must be 1..28, got " + days);
        this.title = title;
        this.days = days;
    }
    String title() { return title; }
    int days() { return days; }
}

class LibraryService {
    private final CatalogClient client = new CatalogClient();
    private final Map<String, List<String>> cache =
            Collections.singletonMap("EAST", Collections.singletonList("EAST:Dune (cached)"));

    List<String> titlesFor(String branch) {
        try {
            return client.fetchTitles(branch);
        } catch (CatalogUnavailableException e) {      // compiler forced a decision
            System.out.println("  fallback: " + e.getMessage());
            return cache.getOrDefault(e.branch, Collections.<String>emptyList());
        }
    }

    // Lambdas cannot throw checked exceptions, so wrap with the cause attached.
    List<String> allTitlesStrict(List<String> branches) {
        return branches.stream().flatMap(b -> {
            try { return client.fetchTitles(b).stream(); }
            catch (CatalogUnavailableException e) { throw new IllegalStateException("strict load failed", e); }
        }).collect(Collectors.toList());
    }
}

public class Main {
    public static void main(String[] args) {
        LibraryService library = new LibraryService();
        System.out.println("WEST -> " + library.titlesFor("WEST"));
        System.out.println("EAST -> " + library.titlesFor("EAST"));

        try {
            library.allTitlesStrict(Arrays.asList("WEST", "EAST"));
        } catch (IllegalStateException e) {
            System.out.println("strict: " + e.getMessage() + " <- " + e.getCause().getMessage());
        }

        for (Runnable bug : Arrays.<Runnable>asList(() -> library.titlesFor(" "), () -> new Loan("Dune", 0))) {
            try { bug.run(); }
            catch (IllegalArgumentException e) { System.out.println("bug caught in test: " + e.getMessage()); }
        }
    }
}
```

```output
WEST -> [WEST:Dune, WEST:Emma]
  fallback: Catalog for EAST is offline
EAST -> [EAST:Dune (cached)]
strict: strict load failed <- Catalog for EAST is offline
bug caught in test: blank branch id
bug caught in test: days must be 1..28, got 0
```

Points worth noticing:

- `titlesFor` could not compile without handling `CatalogUnavailableException`, so the fallback decision is made deliberately, in the one place that owns the cache. Because it catches only that type, the blank-branch bug escapes instead of being disguised as an outage.
- `Loan`, an immutable final class, validates in its constructor before assigning any field and throws `IllegalArgumentException`. Nobody should catch this in production code; it shows up in a unit test and the caller gets fixed. This is the [Fail Fast Principle](#fail-fast-principle) in action.
- Inside `flatMap`, the checked exception is wrapped in an unchecked one with the original as its cause. For the most common case the JDK has a ready-made wrapper, `java.io.UncheckedIOException`.

### Converting at the boundary

A common design is "checked inside the adapter, unchecked outside it":

```java
class HttpCatalogRepository implements CatalogRepository {
    public List<String> titles(String branch) {          // no throws clause in the interface
        try {
            return http.get("/branches/" + branch + "/titles");
        } catch (IOException e) {
            throw new CatalogAccessException("Could not load " + branch, e);  // unchecked
        }
    }
}
```

The [interface](#interfaces) stays clean, every implementation can honour it, and code that can genuinely recover catches `CatalogAccessException` explicitly.

> **Interview tip:** If asked "checked or unchecked?" for a custom exception, answer with a question about the caller: "Can the *immediate* caller do something different when this happens? If yes and forgetting would be a real defect, checked. Otherwise unchecked, documented with `@throws`."

## Diagram

```mermaid
classDiagram
    class Throwable
    class Exception
    class Error
    class RuntimeException
    class IOException
    class UncheckedIOException
    class CatalogUnavailableException
    class IllegalArgumentException
    class IllegalStateException
    class OutOfMemoryError
    Throwable <|-- Exception
    Throwable <|-- Error
    Exception <|-- RuntimeException
    Exception <|-- IOException
    Exception <|-- CatalogUnavailableException
    RuntimeException <|-- IllegalArgumentException
    RuntimeException <|-- IllegalStateException
    RuntimeException <|-- UncheckedIOException
    Error <|-- OutOfMemoryError
```

Everything under `Exception` is checked except the `RuntimeException` branch; `RuntimeException` and `Error` subclasses are unchecked, and the program's `IllegalStateException` wrapper and `UncheckedIOException` both sit on the unchecked side.

## When to use it and when not to

| Choose checked when | Choose unchecked when |
|---|---|
| The direct caller has a realistic recovery (fallback, retry, ask the user) | The error means a bug: bad argument, broken invariant, illegal state |
| The failure is part of the method's contract, like `InterruptedException` on a blocking call | The exception would have to pass through many layers that cannot handle it |
| You are writing a small, low-level API whose users must not ignore the case | The code is called from lambdas and streams |
| The set of callers is small and known | You are defining an interface that several implementations (DB, HTTP, memory) will share |

Concrete trade-off: a checked `CatalogUnavailableException` costs a `throws` clause on every method between the client and the handler. If that is one hop, it is cheap documentation; if it is five hops through services that cannot help, convert to unchecked at the first boundary.

## Real-world usage

- **JDK I/O**: `IOException` is checked, while `Files.lines` and `BufferedReader.lines` return streams that report read failures as unchecked `UncheckedIOException`, because a stream pipeline cannot throw checked exceptions.
- **JDK concurrency**: `Future.get()` throws checked `InterruptedException`, `ExecutionException` and (with a timeout) `TimeoutException`, while `CompletableFuture.join()` throws the unchecked `CompletionException`, designed for chaining in lambdas.
- **JDK collections and functions**: `java.util.function` interfaces declare no checked exceptions, and the JDK's own unchecked types (`IllegalArgumentException`, `IllegalStateException`, `NoSuchElementException` from `Optional.get()`) signal caller bugs throughout the standard library.
- **JPA and Hibernate**: `jakarta.persistence.PersistenceException` and Hibernate's `HibernateException` are both unchecked, so entity code is not littered with `throws` clauses.
- **JDBC**: `SQLException` remains checked, the classic example of a checked type that most teams wrap at the repository boundary.

## In an LLD interview

- **Notification service**: the SMS or email vendor SDK throws a checked exception. The `NotificationSender` interface should not declare it; the adapter translates it into an unchecked `NotificationFailedException` with a `retryable` flag that the retry layer reads.
- **Library management or parking lot**: constructor validation (`Loan` with zero days, `ParkingSpot` with negative number) throws `IllegalArgumentException`, while "book not available" is a business outcome, often a result value rather than any exception.
- **Producer-consumer or thread pool designs**: `BlockingQueue.take()` throws `InterruptedException`; interviewers watch whether your worker loop exits cleanly and preserves the interrupt flag.

**What to say:** "I keep checked exceptions for the rare case where the direct caller must make a decision and forgetting would be a bug, such as a client method whose caller has a fallback. Everywhere else I use unchecked exceptions, especially across interfaces with several implementations and inside streams. Adapters around SDKs or JDBC catch the checked type and translate it into an unchecked domain exception with the cause attached. Bugs like invalid arguments are always unchecked and never caught as if they were recoverable."

Red flags interviewers notice:

- `throws Exception` on an interface method.
- An empty `catch (InterruptedException e) {}` in a worker loop.
- Wrapping with `new RuntimeException(e.getMessage())`, which loses the stack trace.
- Claiming the JVM enforces checked exceptions at runtime.

## Common mistakes

- **`throws Exception` on everything**: it forces callers to catch everything and tells them nothing. Fix: declare the specific types.
- **Wrapping without the cause**: `throw new RuntimeException(e.getMessage())` drops the stack trace. Fix: `new RuntimeException("context", e)`.
- **Empty catch to quieten the compiler**: `catch (IOException e) {}` is a leading cause of silent data loss. Fix: translate or propagate.
- **Swallowing `InterruptedException`**: the flag was already cleared when it was thrown, so catching it and doing nothing loses the interrupt and breaks cancellation. Fix: rethrow it, or call `Thread.currentThread().interrupt()` and stop.
- **Checked exceptions in shared interfaces**: `interface PaymentGateway { void pay() throws SQLException; }` leaks one implementation's details into all of them. Fix: translate in the adapter.
- **Catching `RuntimeException` broadly to "be safe"**: hides bugs such as `NullPointerException` behind a generic message. Fix: catch only types you can handle; let a top-level handler deal with the rest.
- **Catching `Error`**: trying to recover from `OutOfMemoryError` usually makes things worse. Fix: let it terminate the request or process and fix the root cause.

## Interview questions

**Q: What is the difference between checked and unchecked exceptions in Java?**
Checked exceptions extend `Exception` but not `RuntimeException`, and the compiler requires them to be caught or declared. Unchecked exceptions extend `RuntimeException` or `Error` and need no declaration. The difference is enforced only at compile time; the JVM treats them the same way at runtime.

**Q: When would you create a custom checked exception?**
When the immediate caller can and should recover, and forgetting to handle the case would be a real defect. An example is a client method where "resource offline" has a clear fallback. If most callers would just rethrow it, make it unchecked instead.

**Q: How do you call a method that throws a checked exception inside a stream lambda?**
Standard functional interfaces cannot throw checked exceptions, so wrap the call in a `try/catch` inside the lambda and rethrow an unchecked exception with the original as the cause. `UncheckedIOException` exists for the `IOException` case. If the wrapping gets noisy, a plain loop is often clearer.

**Q: Why do repositories usually translate SQLException into an unchecked exception?**
`SQLException` is checked and its error codes are vendor-specific, so it would spread through every DAO signature and couple services to JDBC. A small unchecked hierarchy of your own, such as `DataAccessFailure` with a `DuplicateKey` subclass, is portable across databases, and callers catch the subclass only when they care.

**Q: How should you handle InterruptedException?**
Either declare it and let it propagate, or, if you must catch it, restore the flag with `Thread.currentThread().interrupt()` and stop the work. Swallowing it breaks cancellation for executors, because `shutdownNow()` relies on interrupts.

**Q: Can an overriding method throw a new checked exception?**
No. It may declare the same, narrower, or fewer checked exceptions than the overridden method, but not broader or additional ones; it can throw any unchecked exception. Otherwise code written against the parent type would meet a checked failure it was never told to handle.

**Q: Follow-up: does the JVM enforce checked exceptions?**
No, only the Java compiler does. The `throws` clause is stored as metadata in the class file but the JVM does not verify it, which is why Kotlin code or a generic "sneaky throw" helper can throw a checked exception without declaring it. Callers in Java then cannot even catch it by name unless the compiler believes the `try` body can throw it.

**Q: Follow-up: you catch Exception and rethrow it unchanged. What must the method declare?**
Since Java 7, precise rethrow means the method only needs to declare the checked exceptions the `try` body can actually throw, as long as the catch parameter is effectively final. So if the body throws only `IOException`, `throws IOException` is enough. Assigning a new value to `e` disables this.

**Q: Are checked exceptions a good idea?**
They are a trade-off. They document recoverable failures and force a decision, but they add noise, leak implementation details and clash with lambdas. A reasonable stance is to use them rarely, at narrow boundaries, and translate to unchecked exceptions elsewhere.

## Practice

You are building the SMS channel of a notification service. The vendor SDK method `send(phone, text)` throws a checked `VendorException` (with a flag saying whether it is temporary) and may also throw `InterruptedException` while waiting on its rate limiter. Design a `NotificationSender` interface with no `throws` clause, an adapter that translates vendor failures into an unchecked `NotificationFailedException` carrying a `retryable` flag, and correct interrupt handling. Then send to a list of phones with a stream and report which failed.

**Hint:** Translate in the adapter with the cause attached, and on `InterruptedException` restore the flag before throwing.

<details>
<summary>Show solution</summary>

The adapter is the only class that knows about `VendorException`. It turns the vendor's flag into `retryable`, keeps the cause, and for an interrupt calls `Thread.currentThread().interrupt()` so code further up can still see the cancellation. Because the interface throws nothing checked, the stream in `Main` compiles without any wrapping.

```java
import java.util.*;
import java.util.stream.*;

class VendorException extends Exception {
    final boolean temporary;
    VendorException(String msg, boolean temporary) { super(msg); this.temporary = temporary; }
}

class VendorSmsSdk {                                 // third-party code we cannot change
    void send(String phone, String text) throws VendorException, InterruptedException {
        switch (phone) {
            case "+100": throw new VendorException("throttled", true);
            case "+200": throw new VendorException("invalid number", false);
            case "+300": throw new InterruptedException("rate limiter wait interrupted");
            default: break;
        }
    }
}

class NotificationFailedException extends RuntimeException {
    final boolean retryable;
    NotificationFailedException(String msg, boolean retryable, Throwable cause) {
        super(msg, cause); this.retryable = retryable;
    }
}

interface NotificationSender {
    void send(String to, String text);               // no checked exceptions leak out
}

class SmsSender implements NotificationSender {
    private final VendorSmsSdk sdk = new VendorSmsSdk();
    public void send(String to, String text) {
        try {
            sdk.send(to, text);
        } catch (VendorException e) {
            throw new NotificationFailedException("SMS to " + to + " failed", e.temporary, e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();       // keep the cancellation visible
            throw new NotificationFailedException("SMS to " + to + " cancelled", false, e);
        }
    }
}

public class Main {
    public static void main(String[] args) {
        NotificationSender sender = new SmsSender();
        List<String> report = Stream.of("+999", "+100", "+200", "+300").map(phone -> {
            try {
                sender.send(phone, "Your order shipped");
                return phone + " sent";
            } catch (NotificationFailedException e) {
                return phone + " " + e.getMessage() + " (retryable=" + e.retryable
                        + ", cause=" + e.getCause().getMessage() + ")";
            }
        }).collect(Collectors.toList());
        report.forEach(System.out::println);
        System.out.println("interrupt flag preserved: " + Thread.interrupted());
    }
}
```

```output
+999 sent
+100 SMS to +100 failed (retryable=true, cause=throttled)
+200 SMS to +200 failed (retryable=false, cause=invalid number)
+300 SMS to +300 cancelled (retryable=false, cause=rate limiter wait interrupted)
interrupt flag preserved: true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Checked | `Exception` but not `RuntimeException`; compiler enforced |
| Unchecked | `RuntimeException` and `Error`; no declaration needed |
| Enforcement | Compile time only; the JVM does not check |
| Guideline | Direct caller can recover -> checked; bug -> unchecked |
| Lambdas | Functional interfaces cannot throw checked; wrap with cause |
| Overriding | May narrow checked exceptions, never widen |
| Interrupts | Rethrow or call `Thread.currentThread().interrupt()` |
| Libraries | JPA `PersistenceException` and `UncheckedIOException` are unchecked |

## Quiz

```quiz
[
  {"q": "Which of these is a checked exception?", "options": ["IllegalStateException", "NullPointerException", "IOException", "UncheckedIOException"], "answer": 2, "why": "IOException extends Exception directly, not RuntimeException; UncheckedIOException is its unchecked wrapper."},
  {"q": "A constructor receives a negative quantity. What should it throw?", "options": ["IllegalArgumentException", "A custom checked exception", "IOException", "Nothing; set quantity to zero"], "answer": 0, "why": "An invalid argument is a programming error, so an unchecked exception that fails fast is appropriate."},
  {"q": "Why won't list.stream().map(x -> readFile(x)) compile when readFile throws IOException?", "options": ["Streams cannot call methods", "IOException is final", "map requires a static method", "Function.apply does not declare checked exceptions"], "answer": 3, "why": "The lambda must match Function.apply, which has no throws clause."},
  {"q": "A parent method declares `throws IOException`. Which override compiles?", "options": ["One that declares throws Exception", "One that declares throws FileNotFoundException", "One that declares throws SQLException", "One that declares throws IOException, TimeoutException"], "answer": 1, "why": "FileNotFoundException is a subclass of IOException, so it narrows the contract; the others widen it or add new checked types."},
  {"q": "A worker catches InterruptedException from queue.take(). What is the correct minimal handling if it cannot rethrow?", "options": ["Call Thread.currentThread().interrupt() and exit the loop", "Ignore it and keep looping", "Log it and keep looping", "Throw an Error"], "answer": 0, "why": "The interrupt flag is cleared when the exception is thrown, so restore it and stop, letting the executor's cancellation work."}
]
```
