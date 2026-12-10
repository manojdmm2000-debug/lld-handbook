---
title: Unit Testing and Testability
importance: High
minutes: 19
summary: How to design classes that are easy to unit test by injecting clocks and collaborators, with framework-free tests that run in main and how they map to a test framework such as JUnit.
---

> **In one line:** A unit test checks one small piece of behaviour in isolation, quickly and deterministically, and testability is the design property that makes that possible, mostly by letting tests control a class's inputs and dependencies.

> **Analogy:** Testing a car's brakes on a rolling road in a workshop is testability: the mechanic controls the speed, the surface and the measurement, and can repeat the test a hundred times. Testing brakes only by driving down a real hill in traffic is what untestable code forces on you. The analogy breaks in one way: a workshop rig costs money, while in code the "rig" is usually just a constructor parameter.

A library charges late fees: 10 rupees per day overdue, capped at 300, and it emails the member when a fee is charged. The first version calls `LocalDate.now()` and `new EmailSender()` inside the method. To test "three days late costs 30" you would have to wait three days, or change the system clock, and every test run would send real emails. So nobody writes the test, and when someone changes the cap to 200 by mistake, members are undercharged for a month. The fix is not a better test framework. It is a design where time and email are passed in, so a test can supply a fixed date and a fake mailbox.

## The idea

### What a "unit" is

A unit is one piece of behaviour, not necessarily one class. Testing `LateFeeService` together with a real `Loan` value object is still a unit test, because both are fast, in-memory and deterministic. What a unit test must not touch is anything slow or uncontrollable: the network, the file system, a database, the real clock, randomness. There are two schools here. The **classicist** style uses real collaborators wherever they are cheap and replaces only the awkward ones. The **mockist** style replaces every collaborator with a mock to isolate a single class. Most teams lean classicist because those tests survive refactoring better.

### What makes a good unit test

A widely used summary is **FIRST**:

| Letter | Meaning | Why it matters |
|---|---|---|
| **F**ast | Milliseconds, not seconds | You run hundreds on every change |
| **I**ndependent | No test depends on another's state or order | Failures point at one cause |
| **R**epeatable | Same result every run, on any machine | No flaky tests from time, randomness or network |
| **S**elf-validating | Pass or fail automatically, no reading logs | Can run in CI without a human |
| **T**imely | Written with or before the code | Testability shapes the design early |

Each test follows **Arrange, Act, Assert**: set up the objects, call the one method under test, check the result. A good test name states the behaviour and the condition ("fee is capped at 300"), so a failure report reads like a broken requirement.

### What makes code testable

Testability comes from design, not from tools. Code is hard to test when it reaches out and grabs things the test cannot control:

| Hard to test | Testable alternative |
|---|---|
| `LocalDate.now()` inside logic | Inject a `java.time.Clock`; tests pass `Clock.fixed(...)` |
| `new EmailSender()` inside a method | Depend on a `Notifier` interface passed through the constructor |
| `static` calls to global singletons | Pass the collaborator in, or wrap the static call behind an interface |
| `Math.random()` or `new Random()` | Inject a `java.util.Random` (seeded in tests) or an `IntSupplier` |
| Logic mixed with I/O | Pure functions for the rules, I/O at the edges |
| Private state with no way to observe results | Return values, or expose behaviour through a public query |

The common thread is [Dependency Injection](#dependency-injection-di): a class receives its collaborators instead of constructing them, so a test can hand it substitutes. It is also [Dependency Inversion](#dependency-inversion-principle-dip): the service depends on a `Notifier` abstraction, not on a concrete email client.

> **Key insight:** If a class is hard to test, the test is telling you something about the design. Hidden dependencies, too many responsibilities and logic tangled with I/O all show up first as painful test setup. Fixing the design to make the test easy usually also makes the class easier to reuse and change.

### Test doubles

A **test double** is any object that stands in for a real dependency in a test. Gerard Meszaros's vocabulary is the standard one:

| Double | What it does | Example |
|---|---|---|
| **Dummy** | Passed but never used | A no-op notifier for a test that never notifies |
| **Stub** | Returns canned answers | A clock that always says 13 March |
| **Fake** | Working but simplified implementation | An in-memory [repository](#repository-pattern) |
| **Spy** | Records how it was called, for later assertions | `FakeNotifier` collecting messages below |
| **Mock** | Pre-programmed with expectations, fails if calls differ | A Mockito mock with `verify(...)` |

Prefer real objects and simple fakes where you can; use mocks for collaborators that are expensive or have side effects, and avoid mocking types you do not own (wrap a third-party client behind your own interface and mock that instead).

> **Watch out:** Asserting on interactions ("`save` was called once with these arguments") couples the test to how the code works, not what it achieves. Use interaction checks for real side effects such as sending a message or charging a card, and state checks (the returned fee, the stored balance) for everything else.

## How it works in code

### Before: untestable by construction

```java
class LateFeeService {
    int settleReturn(Loan loan) {
        long daysLate = ChronoUnit.DAYS.between(loan.dueDate(), LocalDate.now());   // real clock
        int fee = (int) Math.min(Math.max(0, daysLate) * 10, 300);
        if (fee > 0) new EmailSender("smtp.library.org").send(loan.memberId(), "late fee Rs " + fee);
        return fee;
    }
}
```

The result depends on today's date, and every call with a fee sends a real email. There is no seam: no place where a test can slide in a different clock or mailer without editing the class.

### After: dependencies injected, tests in plain Java

The program below has production code, a test double and four tests. It uses a tiny hand-written harness (`test` and `assertEquals`) so it compiles with `javac Main.java`, runs with `java Main`, and needs no libraries.

```java
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        test("no fee when returned on the due date", Main::noFeeOnDueDate);
        test("fee is 10 per late day", Main::feePerLateDay);
        test("fee is capped at 300", Main::feeIsCapped);
        test("member is notified only when a fee is charged", Main::notifiesOnlyWhenCharged);
        System.out.println(passed + " passed, " + failed + " failed");
    }

    // ---------- tests: Arrange, Act, Assert ----------
    static void noFeeOnDueDate() {
        LateFeeService service = new LateFeeService(clockAt("2026-03-10"), new FakeNotifier());
        assertEquals(0, service.settleReturn(new Loan("m-1", LocalDate.parse("2026-03-10"))));
    }
    static void feePerLateDay() {
        LateFeeService service = new LateFeeService(clockAt("2026-03-13"), new FakeNotifier());
        assertEquals(30, service.settleReturn(new Loan("m-1", LocalDate.parse("2026-03-10"))));
    }
    static void feeIsCapped() {
        LateFeeService service = new LateFeeService(clockAt("2026-06-01"), new FakeNotifier());
        assertEquals(300, service.settleReturn(new Loan("m-1", LocalDate.parse("2026-03-10"))));
    }
    static void notifiesOnlyWhenCharged() {
        FakeNotifier notifier = new FakeNotifier();
        LateFeeService onTime = new LateFeeService(clockAt("2026-03-09"), notifier);
        onTime.settleReturn(new Loan("m-1", LocalDate.parse("2026-03-10")));
        LateFeeService late = new LateFeeService(clockAt("2026-03-12"), notifier);
        late.settleReturn(new Loan("m-2", LocalDate.parse("2026-03-10")));
        assertEquals(Collections.singletonList("m-2: late fee Rs 20"), notifier.sent);
    }

    // ---------- a tiny test harness, so this runs without JUnit ----------
    static int passed, failed;
    static void test(String name, Runnable body) {
        try { body.run(); passed++; System.out.println("PASS " + name); }
        catch (AssertionError e) { failed++; System.out.println("FAIL " + name + ": " + e.getMessage()); }
    }
    static void assertEquals(Object expected, Object actual) {
        if (!Objects.equals(expected, actual)) throw new AssertionError("expected " + expected + " but was " + actual);
    }
    static Clock clockAt(String isoDate) {
        return Clock.fixed(LocalDate.parse(isoDate).atStartOfDay(ZoneOffset.UTC).toInstant(), ZoneOffset.UTC);
    }
}

// ---------- production code: dependencies come in through the constructor ----------
final class Loan {
    private final String memberId;
    private final LocalDate dueDate;
    Loan(String memberId, LocalDate dueDate) { this.memberId = memberId; this.dueDate = dueDate; }
    String memberId() { return memberId; }
    LocalDate dueDate() { return dueDate; }
}

interface Notifier { void send(String memberId, String message); }

class LateFeeService {
    static final int FEE_PER_DAY = 10;
    static final int MAX_FEE = 300;
    private final Clock clock;
    private final Notifier notifier;

    LateFeeService(Clock clock, Notifier notifier) { this.clock = clock; this.notifier = notifier; }

    int settleReturn(Loan loan) {
        long daysLate = Math.max(0, ChronoUnit.DAYS.between(loan.dueDate(), LocalDate.now(clock)));
        int fee = (int) Math.min(daysLate * FEE_PER_DAY, MAX_FEE);
        if (fee > 0) notifier.send(loan.memberId(), "late fee Rs " + fee);
        return fee;
    }
}

// ---------- test double: records calls instead of sending email ----------
class FakeNotifier implements Notifier {
    final List<String> sent = new ArrayList<>();
    public void send(String memberId, String message) { sent.add(memberId + ": " + message); }
}
```

```output
PASS no fee when returned on the due date
PASS fee is 10 per late day
PASS fee is capped at 300
PASS member is notified only when a fee is charged
4 passed, 0 failed
```

What made this testable:

- **`Clock` is a constructor parameter.** `LocalDate.now(clock)` reads from it, and `Clock.fixed(...)` pins "today" to any date. Each test chooses the date that exercises its case, including the boundary (returned exactly on the due date) and the cap.
- **`Notifier` is an interface.** Production wires an email or SMS implementation; tests use `FakeNotifier`, a spy that records messages. The fourth test proves the side effect happens only for the late return, by asserting on exactly what was sent.
- **The method returns its result.** `settleReturn` returns the fee, so tests assert on a value instead of scraping logs.
- **Constants are named.** `FEE_PER_DAY` and `MAX_FEE` make the expected values in tests easy to justify.
- **Each test builds its own objects.** No shared mutable state, so tests can run in any order.

> **Interview tip:** In a machine coding round, saying "I pass a `Clock` into the service so I can test time-based rules with `Clock.fixed`" is a one-line signal of senior testing habits. The same applies to rate limiters, parking fees, OTP expiry and hotel check-out times.

### The same tests in a test framework

In a real project you would usually run these tests with a framework such as JUnit, which finds test methods by annotation, creates a fresh test-class instance for each test, and produces reports that build tools and CI understand. This handbook keeps every program framework-free so it runs with nothing but the JDK, and the hand-written harness maps one to one onto what a framework gives you:

| Hand-written here | What a framework such as JUnit provides |
|---|---|
| `test("fee is capped at 300", Main::feeIsCapped)` | A method annotated `@Test`, optionally with `@DisplayName("fee is capped at 300")` |
| `assertEquals(expected, actual)` throwing `AssertionError` | `Assertions.assertEquals(expected, actual)` with a richer failure message |
| A fresh `FakeNotifier` built inside each test | A field initialised in a `@BeforeEach` method (JUnit 4 called it `@Before`) |
| A loop over a table of inputs and expected results | `@ParameterizedTest` with `@CsvSource` |
| An `assertThrows(type, body)` helper (see the practice) | `Assertions.assertThrows(type, executable)` |
| The `passed` and `failed` counters | The framework's runner and its report |

The design work is identical either way: the test is easy because `Clock` and `Notifier` come in through the constructor. A framework only removes the harness boilerplate.

Two more framework-free techniques cover most of what people reach for libraries to do. A **table-driven test** is a loop over cases, and a **hand-written mock** is a small class that knows the call it expects and fails on anything else:

```java
// Table-driven: each row is {return date, expected fee}
String[][] cases = {{"2026-03-10", "0"}, {"2026-03-11", "10"}, {"2026-04-09", "300"}, {"2026-06-01", "300"}};
for (String[] c : cases) {
    LateFeeService service = new LateFeeService(clockAt(c[0]), new FakeNotifier());
    assertEquals(Integer.parseInt(c[1]), service.settleReturn(new Loan("m-1", LocalDate.parse("2026-03-10"))));
}

// A hand-written mock: expects exactly one send with these arguments
class ExpectingNotifier implements Notifier {
    private final String expectedMember, expectedMessage;
    private int calls;
    ExpectingNotifier(String expectedMember, String expectedMessage) {
        this.expectedMember = expectedMember;
        this.expectedMessage = expectedMessage;
    }
    public void send(String memberId, String message) {
        calls++;
        if (!expectedMember.equals(memberId) || !expectedMessage.equals(message))
            throw new AssertionError("unexpected send(" + memberId + ", " + message + ")");
    }
    void verify() {
        if (calls != 1) throw new AssertionError("expected exactly one send but got " + calls);
    }
}
```

Mocking libraries such as Mockito generate this kind of object for you (`mock(...)`, then `verify(...)`), and stub return values with `when(...).thenReturn(...)`. Because `Notifier` has a single method, a Java 8 lambda is also a perfectly good stub or spy: `Notifier spy = (member, msg) -> sent.add(member + ": " + msg);`. A ten-line fake like `FakeNotifier` is often clearer than a generated mock, because the test reads as plain Java and the fake can be reused across many tests.

## Diagram

```mermaid
classDiagram
    class LateFeeService {
        ~FEE_PER_DAY int$
        ~MAX_FEE int$
        ~settleReturn(loan) int
    }
    class Loan {
        -memberId String
        -dueDate LocalDate
    }
    class Notifier {
        <<interface>>
        +send(memberId, message)
    }
    class FakeNotifier {
        ~sent List
        +send(memberId, message)
    }
    class Clock {
        <<abstract>>
    }
    LateFeeService --> Notifier
    LateFeeService --> Clock
    LateFeeService ..> Loan
    Notifier <|.. FakeNotifier
```

The service depends only on the `Notifier` interface and the abstract `Clock`, so tests wire a `FakeNotifier` and `Clock.fixed(...)` while production wires a real notifier and a system clock.

## When to use it and when not to

| Unit test heavily | Prefer other kinds of test |
|---|---|
| Business rules and calculations (fees, pricing, state transitions) | SQL queries and ORM mappings: use integration tests against a real database (for example with Testcontainers) |
| Edge cases and boundaries (zero, cap, due date) | End-to-end flows across services: a few contract or end-to-end tests |
| Bug fixes: write a failing test that reproduces the bug first | Pure wiring and configuration classes with no logic |
| Code you are about to refactor | UI layout details that change often |

Concrete trade-offs: designing for testability added one interface and two constructor parameters to `LateFeeService`. In return, its four tests run in milliseconds and never send email. Do not create an interface for every class "just for tests"; introduce one where a dependency is slow, non-deterministic or has side effects. Over-mocking produces tests that pass while the real integration is broken, so keep a smaller layer of integration tests as well: many unit tests at the base, fewer integration tests, and a handful of end-to-end tests at the top (the "test pyramid").

## Real-world usage

- **`java.time.Clock`** (Java 8) exists largely for testability: `Clock.fixed(...)` and `Clock.offset(...)` let tests control "now", and every `now(Clock)` factory in `java.time` accepts one.
- **JUnit 5** (JUnit Jupiter) provides `@Test`, `@BeforeEach`, `@ParameterizedTest`, `assertThrows` and `@Nested`, and creates a new test class instance for each test method by default so tests do not share fields.
- **Mockito** creates mocks with `mock(...)` or `@Mock`, stubs with `when(...).thenReturn(...)`, and checks interactions with `verify(...)`. Since Mockito 5 (which needs Java 11) the inline mock maker is the default, so final classes can be mocked without extra configuration; on Java 8, Mockito 4 gets the same ability from the `mockito-inline` artifact.
- **`java.util.Random` with a seed** is specified to produce the same sequence for the same seed, so injecting `new Random(42)` makes shuffles, random tie-breaks and simulated failures repeatable in tests.
- **Testcontainers** starts real databases or brokers in Docker for integration tests, covering what unit tests replace with fakes.

## In an LLD interview

Testability is how an interviewer checks whether your design is really decoupled.

- **Rate limiter:** a token bucket that reads `System.currentTimeMillis()` cannot be tested without sleeping. Pass a `Clock` or a time supplier so a test can move time forward by 500 ms and assert exactly how many tokens were refilled.
- **Cab booking:** the fare calculator depends on time of day (night surcharge) and a surge source. Inject both, as in the practice below, so the 22:00 boundary and a 2x surge are each one short test.
- **Parking lot or hotel check-out:** the fee depends on entry and exit times, and payment goes through a gateway. Inject a `Clock` and a `PaymentGateway` interface; tests use a fake gateway that can be told to fail, which exercises the error path without real money.

**What to say:** "I keep business rules in plain classes that receive their dependencies through the constructor: a `Clock` for time, interfaces for payment, notification and storage. That lets me unit test the rules with a fixed clock and in-memory fakes, including boundaries like the exact cut-off time. External systems get a thinner layer of integration tests. If a class is hard to test, I take it as a sign that it has hidden dependencies or too many responsibilities."

**Red flags interviewers notice:**

- `new PaymentGatewayClient()` or `LocalDateTime.now()` called inside domain logic.
- Static singletons (`Database.getInstance()`) used from business classes, leaving no seam for a fake.
- Methods that return `void` and only print results, so there is nothing to assert on.
- "I would test it manually" as the answer to "how would you test this?".

## Common mistakes

- **Calling `now()`, `random()` or `new` on infrastructure inside logic.** These make tests slow or flaky. Fix: inject `Clock`, random generators and collaborators.
- **Testing implementation instead of behaviour.** Verifying every internal mock interaction makes tests break on harmless refactors. Fix: assert on outcomes, and verify interactions only for real side effects.
- **Several behaviours per test.** A test that checks fee calculation, notification and logging at once fails for many reasons. Fix: one behaviour per test, named after it.
- **Shared mutable fixtures.** A static list reused across tests makes results depend on order. Fix: create fresh objects per test (JUnit's default per-method instance helps, but not with `static` fields).
- **No boundary cases.** Testing only "three days late" misses off-by-one bugs. Fix: test just below, at and just above each boundary, such as the due date and the cap.
- **Mocking everything.** Mocking value objects or simple collaborators adds noise. Fix: use the real thing when it is fast and deterministic.
- **Sleeping in tests.** `Thread.sleep(1000)` to wait for time to pass makes suites slow and flaky. Fix: inject time and advance it explicitly.

## Interview questions

**Q: What makes a class hard to unit test?**
Hidden dependencies it creates or reaches for itself: system time, random numbers, network clients, static singletons, and logic mixed with I/O. A test cannot control or observe them, so results become slow, flaky or impossible to check.

**Q: How do you test code that depends on the current time?**
Inject a `java.time.Clock` and read time through it (`LocalDate.now(clock)`). Production passes `Clock.systemDefaultZone()` or `Clock.systemUTC()`; tests pass `Clock.fixed(...)` to pin the date, making the test deterministic.

**Q: What is the difference between a stub, a fake and a mock?**
A stub returns canned answers. A fake is a working lightweight implementation such as an in-memory repository. A mock is set up with expectations about how it will be called and verifies those interactions.

**Q: What is Arrange-Act-Assert?**
A structure for tests: arrange the objects and inputs, act by calling the one behaviour under test, and assert on the outcome. It keeps tests short and makes their intent obvious.

**Q: How does dependency injection improve testability?**
When collaborators are passed in through the constructor rather than created inside, a test can substitute fakes or stubs. This isolates the unit, removes side effects and lets the test control every input.

**Q: What should you unit test and what should you integration test?**
Unit test business logic, calculations and edge cases with fast isolated tests. Integration test the boundaries that unit tests replace with doubles, such as database queries, HTTP clients and serialisation, against real or containerised dependencies.

**Q: Should you test private methods?**
Not directly. Test them through the public behaviour that uses them. If a private method is complex enough that you want to test it alone, it is often a separate responsibility that deserves its own class with a public method.

**Q: Follow-up: your service calls a static `PaymentGateway.charge(...)` from a library you cannot change. How do you make it testable?**
Wrap the static call in your own interface, for example `PaymentPort` with a `charge` method, and an adapter that delegates to the library. The service depends on the interface, and tests use a fake. Mockito's `mockStatic` can mock statics, but wrapping is cleaner and keeps the library out of your domain code.

**Q: Follow-up: a test passes on your laptop but fails in CI at midnight. What is the likely cause and fix?**
The code or test probably reads the real clock or the default time zone, so the date rolls over between the arrange and assert steps, or CI runs in UTC while your laptop does not. Inject a `Clock` with an explicit zone and use `Clock.fixed(...)` in tests so the result no longer depends on when or where the test runs.

## Practice

A cab booking app computes fares as a base of 50 plus 10 per km. Between 22:00 and 06:00 a night multiplier of 1.25 applies, and a surge multiplier per pickup zone comes from a pricing service. The result is rounded down to whole rupees, and negative distances must be rejected. Design `FareCalculator` so it is fully unit testable, and write tests (framework-free) for the day fare, the exact 22:00 boundary, 21:59, a 2x surge zone and the invalid input.

**Hint:** Inject a `Clock` and a one-method `SurgeSource` interface; a lambda is a perfectly good stub.

<details>
<summary>Show solution</summary>

`FareCalculator` takes a `Clock` and a `SurgeSource` through its constructor, so each test pins the time and supplies its own surge stub as a lambda. The boundary tests at 21:59 and 22:00 catch the most common off-by-one bug in time windows, and the small `assertThrows` helper covers the error path. The fare is computed in `BigDecimal`, so rounding down to whole rupees never suffers from binary floating-point error.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.*;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        test("day ride: base plus per km", Main::dayFare);
        test("night surcharge starts exactly at 22:00", Main::nightBoundary);
        test("21:59 is still day rate", Main::justBeforeNight);
        test("surge multiplier from the stub is applied", Main::surgeApplied);
        test("negative distance is rejected", Main::rejectsNegativeDistance);
        System.out.println(passed + " passed, " + failed + " failed");
    }

    // ---------- tests ----------
    static void dayFare() {
        FareCalculator calc = new FareCalculator(clockAt("10:00"), zone -> BigDecimal.ONE);
        assertEquals(150L, calc.fareInRupees("BLR-central", 10));
    }
    static void nightBoundary() {
        FareCalculator calc = new FareCalculator(clockAt("22:00"), zone -> BigDecimal.ONE);
        assertEquals(187L, calc.fareInRupees("BLR-central", 10));
    }
    static void justBeforeNight() {
        FareCalculator calc = new FareCalculator(clockAt("21:59"), zone -> BigDecimal.ONE);
        assertEquals(150L, calc.fareInRupees("BLR-central", 10));
    }
    static void surgeApplied() {
        SurgeSource stub = zone -> zone.equals("airport") ? new BigDecimal("2") : BigDecimal.ONE;
        FareCalculator calc = new FareCalculator(clockAt("10:00"), stub);
        assertEquals(300L, calc.fareInRupees("airport", 10));
    }
    static void rejectsNegativeDistance() {
        FareCalculator calc = new FareCalculator(clockAt("10:00"), zone -> BigDecimal.ONE);
        assertThrows(IllegalArgumentException.class, () -> calc.fareInRupees("BLR-central", -1));
    }

    // ---------- tiny harness ----------
    static int passed, failed;
    static void test(String name, Runnable body) {
        try { body.run(); passed++; System.out.println("PASS " + name); }
        catch (AssertionError e) { failed++; System.out.println("FAIL " + name + ": " + e.getMessage()); }
    }
    static void assertEquals(Object expected, Object actual) {
        if (!Objects.equals(expected, actual)) throw new AssertionError("expected " + expected + " but was " + actual);
    }
    static void assertThrows(Class<? extends Throwable> type, Runnable body) {
        try { body.run(); } catch (Throwable t) { if (type.isInstance(t)) return; throw new AssertionError("wrong exception " + t); }
        throw new AssertionError("expected " + type.getSimpleName());
    }
    static Clock clockAt(String time) {
        Instant instant = LocalDate.parse("2026-03-10").atTime(LocalTime.parse(time)).toInstant(ZoneOffset.UTC);
        return Clock.fixed(instant, ZoneOffset.UTC);
    }
}

// ---------- production code ----------
interface SurgeSource { BigDecimal multiplierFor(String zone); }

class FareCalculator {
    static final int BASE_FARE = 50, PER_KM = 10;
    static final LocalTime NIGHT_START = LocalTime.of(22, 0), NIGHT_END = LocalTime.of(6, 0);
    static final BigDecimal NIGHT_MULTIPLIER = new BigDecimal("1.25");
    private final Clock clock;
    private final SurgeSource surge;

    FareCalculator(Clock clock, SurgeSource surge) { this.clock = clock; this.surge = surge; }

    long fareInRupees(String zone, int distanceKm) {
        if (distanceKm < 0) throw new IllegalArgumentException("distance must not be negative");
        BigDecimal fare = BigDecimal.valueOf(BASE_FARE + PER_KM * distanceKm);
        if (isNight(LocalTime.now(clock))) fare = fare.multiply(NIGHT_MULTIPLIER);
        return fare.multiply(surge.multiplierFor(zone)).setScale(0, RoundingMode.FLOOR).longValueExact();
    }

    private boolean isNight(LocalTime t) { return !t.isBefore(NIGHT_START) || t.isBefore(NIGHT_END); }
}
```

```output
PASS day ride: base plus per km
PASS night surcharge starts exactly at 22:00
PASS 21:59 is still day rate
PASS surge multiplier from the stub is applied
PASS negative distance is rejected
5 passed, 0 failed
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Good tests | FIRST: fast, independent, repeatable, self-validating, timely |
| Structure | Arrange, Act, Assert; one behaviour per test |
| Time | Inject `Clock`; use `Clock.fixed` in tests |
| Collaborators | Constructor injection behind interfaces |
| Doubles | Dummy, stub, fake, spy, mock |
| Boundaries | Test below, at and above each limit |
| Third-party statics | Wrap behind your own interface |
| Frameworks | Same structure; JUnit adds `@Test`, `@BeforeEach`, `@ParameterizedTest`, `assertThrows` |

## Quiz

```quiz
[
  {"q": "A method calls LocalDate.now() directly. What is the most testable fix?", "options": ["Run tests only on specific dates", "Change the operating system clock in tests", "Inject a java.time.Clock and call LocalDate.now(clock)", "Catch the exception from now()"], "answer": 2, "why": "An injected Clock lets tests supply a fixed, deterministic date."},
  {"q": "FakeNotifier records sent messages so a test can check them later. Which kind of test double is it?", "options": ["A dummy", "A spy-style fake", "A production implementation", "A stub that throws"], "answer": 1, "why": "It works like the real interface and records calls for later assertions."},
  {"q": "Which test is most likely to catch an off-by-one error in the late fee?", "options": ["Returning exactly on the due date expects a fee of 0", "Returning 100 days late", "Testing only the email text", "Running the same test twice"], "answer": 0, "why": "Boundary cases like the due date itself expose off-by-one mistakes."},
  {"q": "Your domain service calls a static method on a third-party SDK. What is the cleanest way to make it unit testable?", "options": ["Add Thread.sleep until the SDK responds", "Make the service method static too", "Test it only in production", "Wrap the SDK behind your own interface and inject a fake in tests"], "answer": 3, "why": "Your own interface gives a seam you control, and the SDK stays at the edge in an adapter."},
  {"q": "In JUnit 5, which annotation replaces JUnit 4's @Before?", "options": ["@BeforeAll", "@BeforeEach", "@Setup", "@Init"], "answer": 1, "why": "@BeforeEach runs before every test method; @BeforeAll replaces @BeforeClass and runs once."}
]
```
