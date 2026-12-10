---
title: Constructor vs Setter Injection
importance: Medium
minutes: 16
summary: Use constructor injection for required dependencies and setter injection only for optional ones, and understand why field injection is discouraged.
---

> **In one line:** Constructor injection passes dependencies when the object is created, so it can never exist without them; setter injection sets them afterwards, which suits optional dependencies but allows half-built objects.

> **Analogy:** Buying a car with the engine already fitted is constructor injection: you cannot drive off the lot without one. Roof racks and seat covers are added later, if at all, and the car works fine without them; that is setter injection. The analogy breaks if you imagine a dealer selling a car with an empty engine bay and a promise to fit it "before first use", which is exactly what setter-injected required dependencies do.

A hospital's appointment service needs a slot repository to reserve time slots, and can optionally send SMS reminders if the clinic has paid for that feature. The first version uses setters for both. One day a new code path creates the service and forgets to call `setRepo()`. It compiles, deploys, and crashes with a `NullPointerException` the first time a patient tries to book. The type system could have caught that, if the repository had been a constructor parameter. Choosing the right injection style is about making the illegal state impossible to construct.

## The idea

Both styles are forms of [Dependency Injection (DI)](#dependency-injection-di). They differ in *when* the dependency arrives and *whether it can be missing*. The widely used rule of thumb, which the documentation of the major Java DI containers also recommends, is: **constructors for mandatory dependencies, setters for optional ones**.

### Terminology

- **Required (mandatory) dependency:** the object cannot do its main job without it, such as a repository for a booking service.
- **Optional dependency:** a feature works better with it but has a sensible default, such as reminders, metrics, or an audit log.
- **Half-built object:** an instance that exists but is missing a required collaborator; it fails later, far from where it was created.
- **Null Object:** a do-nothing implementation used as a default so a field is never `null`.

### The comparison

| Aspect | Constructor injection | Setter injection |
|---|---|---|
| When set | At creation | Any time after creation |
| Can the object exist without it? | No | Yes (half-built objects) |
| `final` fields / immutability | Yes | No |
| Missing dependency detected | At construction, by the compiler or a null check | At first use, often as `NullPointerException` |
| Changeable later | No (by design) | Yes |
| Circular dependencies | Cannot be wired directly; the cycle fails loudly | Can be wired, which hides a design smell |
| Thread-safe publication | `final` fields are safely visible once the constructor finishes | Needs extra care if set after the object is shared |
| Many dependencies | Visible as a long parameter list | Hidden across many setters |

> **Key insight:** The choice is not about style but about which states your object is allowed to be in. Constructor injection makes "service without a repository" unrepresentable; setter injection makes it a valid, compilable, broken object.

### Variants and close relatives

- **Constructor with a null check:** `Objects.requireNonNull(repo, "repo")` turns a missing dependency into an immediate, named failure.
- **Setter with a default:** the field starts as a Null Object (a no-op lambda) and the setter replaces it, so no method needs an `if (x != null)` check.
- **Method (parameter) injection:** the dependency is passed to the one method that uses it. Good when it changes per call, like the current user.
- **Field injection:** a framework sets a private field by reflection, usually one marked with an injection annotation. It looks tidy but hides dependencies from the API, prevents `final`, makes plain unit tests need reflection or a container, and hides "too many dependencies" because a tenth field costs nothing visually. Keep it, if at all, for test classes or framework glue.
- **Builder for configuration:** when a class has many *configuration values* (not services), a [Builder](#builder) or an immutable settings object is better than either long constructors or many setters.

### Relation to neighbouring ideas

Constructor injection is the injection form that best supports [Immutability](#immutability): all collaborators are `final` and fixed for the object's lifetime. A long constructor is a [Single Responsibility Principle (SRP)](#single-responsibility-principle-srp) warning, not an injection problem. And whichever style you use, *who* calls the constructor or setter is the subject of [Manual DI vs Framework DI](#manual-di-vs-framework-di).

## How it works in code

### Before: everything through setters

```java
interface SlotRepository { boolean reserve(String doctor, String slot); }

class InMemorySlots implements SlotRepository {
    public boolean reserve(String doctor, String slot) { return true; }
}

// Everything is setter-injected, so an object can exist half-built
class AppointmentService {
    private SlotRepository repo;
    void setRepo(SlotRepository repo) { this.repo = repo; }

    String book(String patient, String doctor, String slot) {
        return repo.reserve(doctor, slot) ? patient + " booked with " + doctor + " at " + slot : "slot taken";
    }
}

public class Main {
    public static void main(String[] args) {
        AppointmentService ok = new AppointmentService();
        ok.setRepo(new InMemorySlots());
        System.out.println(ok.book("Ravi", "Dr. Iyer", "10:30"));

        AppointmentService forgotten = new AppointmentService(); // compiles fine
        try {
            forgotten.book("Mona", "Dr. Iyer", "11:00");
        } catch (NullPointerException e) {
            System.out.println("NPE at runtime: " + e.getMessage());
        }
    }
}
```

```output
Ravi booked with Dr. Iyer at 10:30
NPE at runtime: Cannot invoke "SlotRepository.reserve(String, String)" because "this.repo" is null
```

The second service is a valid Java object that cannot do its job, and nothing warned us until a patient tried to book. (The detailed message comes from helpful `NullPointerException` messages, on by default since JDK 15.)

### After: required through the constructor, optional through a setter

```java
import java.util.HashSet;
import java.util.Objects;
import java.util.Set;

interface SlotRepository { boolean reserve(String doctor, String slot); }
interface ReminderSender { void remind(String patient, String text); }

class InMemorySlots implements SlotRepository {
    private final Set<String> taken = new HashSet<>();
    public boolean reserve(String doctor, String slot) { return taken.add(doctor + "@" + slot); }
}

class SmsReminder implements ReminderSender {
    public void remind(String patient, String text) { System.out.println("SMS " + patient + ": " + text); }
}

class AppointmentService {
    // Mandatory: constructor, final, checked once
    private final SlotRepository repo;
    // Optional: setter, with a safe default so it is never null
    private ReminderSender reminders = (p, t) -> { };

    AppointmentService(SlotRepository repo) {
        this.repo = Objects.requireNonNull(repo, "repo");
    }

    void setReminderSender(ReminderSender reminders) {
        this.reminders = Objects.requireNonNull(reminders, "reminders");
    }

    String book(String patient, String doctor, String slot) {
        if (!repo.reserve(doctor, slot)) return patient + ": slot " + slot + " taken";
        reminders.remind(patient, "see " + doctor + " at " + slot);
        return patient + " booked with " + doctor + " at " + slot;
    }
}

public class Main {
    public static void main(String[] args) {
        AppointmentService clinic = new AppointmentService(new InMemorySlots());
        System.out.println(clinic.book("Ravi", "Dr. Iyer", "10:30"));   // works without reminders

        clinic.setReminderSender(new SmsReminder());                   // optional feature switched on later
        System.out.println(clinic.book("Mona", "Dr. Iyer", "11:00"));
        System.out.println(clinic.book("Joe", "Dr. Iyer", "11:00"));

        try {
            new AppointmentService(null);
        } catch (NullPointerException e) {
            System.out.println("fails at construction: " + e.getMessage());
        }
    }
}
```

```output
Ravi booked with Dr. Iyer at 10:30
SMS Mona: see Dr. Iyer at 11:00
Mona booked with Dr. Iyer at 11:00
Joe: slot 11:00 taken
fails at construction: repo
```

The repository is `final` and checked with `Objects.requireNonNull` at construction, so `new AppointmentService(null)` fails immediately with a clear message, not later in some unrelated request. The reminder sender is optional, so it gets a **no-op default** (a lambda that does nothing). The field is never `null`, so `book()` needs no defensive checks, and turning reminders on later is one setter call.

> **Watch out:** A setter that accepts `null` to mean "turn the feature off" quietly reintroduces the null checks you were avoiding. Reject `null` in the setter and let callers pass the no-op implementation explicitly if they want to disable the feature.

### Handling many dependencies

If a constructor grows past four or five parameters, do not switch to setters to hide it. Instead:

- Ask whether the class has more than one responsibility and split it.
- Group collaborators that always travel together behind one interface (a facade).
- For many configuration values, pass one immutable settings object or use a builder.

### Setter injection's legitimate uses

- **Optional features** with a safe default, as above.
- **Reconfiguration at runtime**, such as swapping a pricing strategy on a feature flag, though a strategy registry is often cleaner.
- **Framework constraints**, like classes that need a no-argument constructor for some serialization or legacy bean tools.

> **Interview tip:** If an interviewer asks "constructor or setter?", answer with the rule and the reason in one breath: "Constructor for anything the class cannot work without, because then an invalid object cannot exist; setter only for optional collaborators, always with a default."

## Diagram

```mermaid
classDiagram
    class AppointmentService {
        -SlotRepository repo
        -ReminderSender reminders
        ~AppointmentService(SlotRepository repo)
        ~setReminderSender(ReminderSender reminders)
        ~book(String patient, String doctor, String slot) String
    }
    class SlotRepository {
        <<interface>>
        +reserve(String doctor, String slot) boolean
    }
    class ReminderSender {
        <<interface>>
        +remind(String patient, String text)
    }
    class InMemorySlots
    class SmsReminder
    SlotRepository <|.. InMemorySlots
    ReminderSender <|.. SmsReminder
    AppointmentService --> SlotRepository : required, constructor
    AppointmentService --> ReminderSender : optional, setter
```

The required repository arrives through the constructor and the optional reminder sender through a setter, which replaces a do-nothing default.

## When to use it and when not to

| Prefer constructor injection when | Prefer setter injection when |
|---|---|
| The object cannot work without the dependency | The dependency is genuinely optional |
| You want immutability and safe publication via `final` | There is a sensible default (no-op, in-memory) |
| You want tests to construct the object in one line | The dependency must change after construction |
| You want circular dependencies to fail loudly | A framework requires a no-argument constructor |

Concrete trade-off: with constructor injection, a test writes `new AppointmentService(fakeRepo)` and is done; with setters it must remember every `setX` call, and forgetting one only shows up as an NPE in the middle of the test. In exchange, constructors make long dependency lists painfully visible and refuse to wire cycles, both of which are useful signals to rethink the design rather than reasons to switch styles.

## Real-world usage

- **JDK `ThreadPoolExecutor`:** what the pool needs to exist (core and max size, `BlockingQueue`, optionally a `ThreadFactory` and `RejectedExecutionHandler`) goes through the constructor, while tunables can be changed later through setters such as `setCorePoolSize`, `setMaximumPoolSize` and `setRejectedExecutionHandler`.
- **JDK `java.util.logging.Logger`:** a logger works with no handlers of its own (records flow to its parent's handlers), and `addHandler`, `setFilter` and `setLevel` attach optional behaviour after creation: setter-style injection for optional collaborators.
- **Google Guice:** supports constructor, method and field injection via `@Inject`; `@Inject(optional = true)` is allowed on methods and fields but not on constructors, matching the "constructors are for required dependencies" rule.
- **Hand-written composition roots:** in plain Java 8 services, `main` calls the constructors directly, so a missing required argument is a compile error, the strongest form of "constructor = required".
- **Jakarta CDI** offers the same three forms: a bean constructor annotated with `@Inject`, initializer methods, and injected fields.

## In an LLD interview

Injection style appears in every class you sketch, and interviewers notice it in the constructor signatures you write.

- **Parking lot:** `ParkingService(SlotAllocator allocator, PricingPolicy pricing)` takes required collaborators in the constructor; an optional `DisplayBoard` for showing free slots can be set later with a no-op default.
- **Cab booking:** `RideBookingService` needs a `DriverMatcher` and a `FareCalculator` to function, but a `PromoEngine` is optional per city. The practice below builds this.
- **Logger or notification service:** the log `Formatter` and `Sink` are required; a `MetricsRecorder` or `AuditTrail` is optional and defaults to a Null Object.

**What to say:** "Anything this service cannot work without goes in the constructor as a `final` field with a null check, so an invalid service cannot even be created. Optional features like promos get a setter, but the field starts with a no-op implementation, so the code never checks for null. If the constructor grows beyond four or five parameters, I'll take that as a sign to split the class rather than move things to setters."

**Red flags interviewers notice:**

- Required collaborators set through setters, with no validation.
- `if (notifier != null)` checks sprinkled through business methods.
- Moving parameters into setters "to make the constructor shorter".
- Using setter or field injection to make a circular dependency "work".

## Common mistakes

- **Making required dependencies setter-injected**, so objects can exist in an invalid state and fail later with `NullPointerException`. Fix: move them to the constructor and make them `final`.
- **Optional setter dependencies with no default**, forcing null checks everywhere. Fix: initialize the field with a no-op implementation.
- **Not validating constructor arguments.** Fix: one `Objects.requireNonNull(x, "x")` per parameter turns a mysterious later failure into an immediate, named one.
- **Hiding a bloated class by moving parameters to setters.** Fix: split the class by responsibility or group collaborators.
- **Mixing styles randomly** across a codebase, so readers cannot tell which dependencies are required. Fix: adopt the rule "constructor = required, setter = optional" everywhere.
- **Using setter injection to break a circular dependency.** Fix: remove the cycle by extracting the shared logic into a third class, or by having one side publish an event.
- **Calling setters after the object is shared between threads** without synchronization. Fix: wire everything before publishing the object, or make the field `volatile` if it must change at runtime.

## Interview questions

**Q: Which injection style would you use by default and why?**
Constructor injection, because the object is fully valid as soon as it exists, dependencies can be `final`, and required collaborators are visible in the signature. Missing dependencies are caught at construction time, and plain unit tests are trivial to write.

**Q: When is setter injection the right choice?**
For optional dependencies that have a sensible default, or when a dependency must be replaceable after construction. Pair it with a no-op or default implementation so the field is never null.

**Q: Why is field injection discouraged?**
It hides dependencies from the class's API, prevents `final` fields, and makes the class hard to construct without a framework or reflection. It also hides when a class has accumulated too many dependencies.

**Q: How does constructor injection affect circular dependencies?**
With constructor injection, A needing B and B needing A cannot be constructed, so the cycle fails loudly: by hand it cannot even be written, and a DI container reports a circular-reference error at startup. Setter or field injection lets the container create both and patch them up, which hides the cycle. The real fix is usually to extract the shared logic into a third class.

**Q: A class has eight constructor parameters. What do you do?**
Treat it as a design smell. Check whether the class does several jobs and split it, or whether some parameters always go together and belong behind one abstraction. Do not move them to setters just to shorten the constructor.

**Q: Does a DI container need an annotation on the constructor?**
It depends on the container. Some do not when the class has exactly one constructor, because there is no ambiguity about which to call; others, such as Guice and Dagger, require `@Inject` on any constructor that takes arguments. With several constructors you must always mark or configure the one to use. A hand-written reflective container follows the same rule: take the single public constructor and resolve each parameter by type (see [Manual DI vs Framework DI](#manual-di-vs-framework-di)).

**Q: Why do `final` fields matter beyond immutability?**
The Java Memory Model guarantees that once a constructor finishes, other threads that see the object also see the correct values of its `final` fields, as long as `this` did not escape during construction. Setter-injected fields have no such guarantee, so an object shared before its setters run can be seen half-wired.

**Q: Follow-up: the optional dependency must be switched at runtime by a feature flag. Is a setter still right?**
It can be, but make the field `volatile` (or otherwise safely published) so other threads see the change, and keep the no-op default. Often a cleaner design is a constructor-injected `Supplier<PromoEngine>` or a strategy registry that reads the flag on each call, so the service itself stays immutable.

**Q: Follow-up: a framework requires a no-argument constructor. How do you keep required dependencies safe?**
Use setters but validate before first use, for example in an `init()` method the container calls after setting properties (JSR-250's `@PostConstruct` annotation is a common form), and fail fast if anything required is missing. Better still, check whether the framework can call a constructor with arguments, since most modern ones can.

## Practice

You are designing a cab-booking `RideBookingService`. It cannot work without a `DriverMatcher` (finds the nearest driver for a pickup area) and a `FareCalculator` (fare from kilometres). Some cities run promotions through a `PromoEngine`, but most do not. Write the service so a missing required collaborator fails at construction with a clear message, the service works with no promo engine wired, and the promo engine can be switched on later without any `null` checks in `book()`.

**Hint:** Two constructor parameters checked with `Objects.requireNonNull`, and one setter-injected field that starts as a lambda returning zero discount.

<details>
<summary>Show solution</summary>

Required collaborators are constructor-injected `final` fields; the optional promo engine starts as a Null Object and is replaced through a setter that rejects `null`. The fare calculator is a lambda because it is a single-method interface.

```java
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;

interface DriverMatcher { String nearestDriver(String pickup); }
interface FareCalculator { int fare(int km); }
interface PromoEngine { int discount(String rider, int fare); }

class MapDriverMatcher implements DriverMatcher {
    private final Map<String, String> byArea;
    MapDriverMatcher(Map<String, String> byArea) { this.byArea = byArea; }
    public String nearestDriver(String pickup) { return byArea.getOrDefault(pickup, "none"); }
}

class FlatPromo implements PromoEngine {
    public int discount(String rider, int fare) { return rider.startsWith("new") ? 50 : 0; }
}

class RideBookingService {
    // Null Object default: "no promo" is a real behaviour, not a null
    private static final PromoEngine NO_PROMO = (rider, fare) -> 0;

    private final DriverMatcher matcher;   // required
    private final FareCalculator fares;    // required
    private PromoEngine promos = NO_PROMO; // optional

    RideBookingService(DriverMatcher matcher, FareCalculator fares) {
        this.matcher = Objects.requireNonNull(matcher, "matcher is required");
        this.fares = Objects.requireNonNull(fares, "fares is required");
    }

    void setPromoEngine(PromoEngine promos) {
        this.promos = Objects.requireNonNull(promos, "promos must not be null");
    }

    String book(String rider, String pickup, int km) {
        String driver = matcher.nearestDriver(pickup);
        int fare = fares.fare(km);
        int pay = fare - promos.discount(rider, fare);
        return rider + " -> driver " + driver + ", pays " + pay;
    }
}

public class Main {
    public static void main(String[] args) {
        Map<String, String> driversByArea = new HashMap<>();
        driversByArea.put("MG Road", "D7");
        driversByArea.put("Airport", "D2");
        DriverMatcher matcher = new MapDriverMatcher(driversByArea);
        RideBookingService service = new RideBookingService(matcher, km -> 40 + km * 12);

        System.out.println(service.book("newRiya", "MG Road", 10));   // no promo wired yet
        service.setPromoEngine(new FlatPromo());                        // optional feature on
        System.out.println(service.book("newRiya", "MG Road", 10));
        System.out.println(service.book("arun", "Airport", 25));

        try {
            new RideBookingService(matcher, null);
        } catch (NullPointerException e) {
            System.out.println("construction failed: " + e.getMessage());
        }
    }
}
```

```output
newRiya -> driver D7, pays 160
newRiya -> driver D7, pays 110
arun -> driver D2, pays 340
construction failed: fares is required
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Required dependency | Constructor, `final`, `requireNonNull` |
| Optional dependency | Setter with a no-op (Null Object) default |
| Field injection | Avoid in production classes |
| Failure timing | Constructor fails at creation; setter fails at first use |
| Circular deps | Constructor injection exposes them; fix the design |
| Long constructor | Split the class, do not hide it in setters |
| Threads | `final` fields are safely published; setters need care |

## Quiz

```quiz
[
  {"q": "Why is constructor injection preferred for required dependencies?", "options": ["It is faster at runtime", "The object cannot exist without its dependencies, and fields can be final", "It allows dependencies to change after creation", "It works only with a DI framework"], "answer": 1, "why": "Requiring dependencies at construction prevents half-built objects and supports immutability."},
  {"q": "What is a good way to handle an optional setter-injected dependency?", "options": ["Check for null in every method", "Throw an exception if it is not set", "Make it public", "Give it a no-op default implementation"], "answer": 3, "why": "A no-op default means the field is never null and no defensive checks are needed."},
  {"q": "A class has nine constructor parameters. What is the best response?", "options": ["Look for multiple responsibilities and split the class", "Switch to field injection", "Move them all to setters", "Make all dependencies static"], "answer": 0, "why": "A long constructor is a signal the class does too much; hiding it does not fix that."},
  {"q": "Two classes registered in a DI container depend on each other through their constructors. What happens?", "options": ["The container silently injects null into one of them", "Wiring fails at startup because the cycle cannot be resolved", "The container converts one to setter injection automatically", "Both objects are created twice"], "answer": 1, "why": "Neither object can be constructed first, so the container reports a circular dependency instead of creating a half-built object."},
  {"q": "Where is Guice's @Inject(optional = true) NOT allowed?", "options": ["On fields", "On methods", "On constructors", "It is allowed everywhere"], "answer": 2, "why": "Optional injection makes no sense for a constructor, which must be called with all its arguments."}
]
```
