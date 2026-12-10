---
title: Final Keyword
importance: Medium
minutes: 15
summary: What final means on variables, fields, methods and classes, why a final reference is not an immutable object, and how final helps thread safety.
---

> **In one line:** `final` means "this cannot be changed after it is set": a final variable can't be reassigned, a final method can't be overridden, and a final class can't be extended.

> **Analogy:** A `final` reference is like a house address engraved on a brass plate: the plate will always point to the same house, but nothing stops people from repainting the house or rearranging its furniture. If you want the house itself to stay as it is, you need a different rule (immutability), not a better plate.

A school's grading module declares `public static final int[] PASS_MARKS = {35, 40, 50};` for primary, middle and senior classes. The team believes `final` makes it a constant. Then a script for a remedial exam sets `PASS_MARKS[2] = 30` to "temporarily" lower the senior pass mark, and forgets to set it back. Every senior report card generated for the rest of the day is wrong. The `final` keyword did exactly what it promises, and nothing more: it stopped `PASS_MARKS` from pointing to another array, not the array's contents from changing.

## The idea

`final` applies in four places, with a different meaning in each:

| Applied to | Meaning | Example |
|---|---|---|
| Local variable or parameter | Assigned once; cannot be reassigned | `final int total = marks.sum();` |
| Field | Must be assigned exactly once, by the end of construction | `private final String rollNo;` |
| Method | Subclasses cannot override it | `public final boolean passedAll()` |
| Class | Cannot be subclassed | `final class String` |

### Final reference versus immutable object

For a reference type, `final` freezes the *reference*, not the *object*. `final List<Integer> marks = new ArrayList<>()` can still have elements added; it just can't be pointed at a different list. To get an object that can't change, you need [Immutability](#immutability): final fields, no mutators, immutable or defensively copied contents, and unmodifiable collections such as `Collections.unmodifiableList(...)`.

> **Key insight:** `final` is a promise about a *variable*, immutability is a promise about an *object*. A final field holding a mutable `ArrayList` is final but not immutable; a non-final local holding a `String` points to an immutable object. Interviewers love this distinction because most candidates blur it.

### Blank finals and definite assignment

A `final` field without an initialiser is a *blank final*. The compiler checks, using "definite assignment" rules, that every constructor path assigns it exactly once, including paths through `if` and `try`. This is a cheap way to make sure no object is created half-initialised, and it pairs naturally with constructor validation. A `static final` blank field must likewise be assigned exactly once in a static initialiser.

### Compile-time constants

A `static final` field of a primitive type or `String`, initialised with a constant expression, is a *compile-time constant*. The compiler copies its value into every class that uses it, and such constants can be used as `case` labels in `switch`. The flip side: change the value in a library and callers that were not recompiled keep the old one.

### Effectively final

Lambdas, anonymous classes and local classes can only capture local variables that are final or *effectively final* (never reassigned after initialisation). You don't need the keyword, but reassigning the variable anywhere makes the capture fail to compile. The reason is that the lambda receives a *copy* of the value; allowing later reassignment would make the copy silently stale. Similarly, a multi-catch parameter (`catch (IOException | SQLException e)`) is implicitly final.

> **Watch out:** The usual workaround for "variable used in lambda should be final" is wrapping the value in a one-element array or an `AtomicInteger`. That compiles, but it quietly reintroduces shared mutable state, which is exactly what the rule was protecting you from, especially inside parallel streams.

### Final and concurrency

The Java Memory Model gives `final` fields a special guarantee: once a constructor finishes (and `this` hasn't escaped during construction), any thread that obtains a reference to the object sees the correctly initialised values of its final fields, without synchronisation. Non-final fields get no such guarantee when an object is published without synchronisation. That makes objects whose state is entirely in final fields of immutable types safe to share, which `String` and the boxed number types rely on. See [Immutable Objects in Concurrency](#immutable-objects-in-concurrency).

### Final methods and classes in design

- `String`, `Integer`, `LocalDate` and most `java.time` classes are `final`, so nobody can subclass them and break their immutability or security assumptions.
- Making a method `final` protects the algorithm in a [Template Method](#template-method); `private` and `static` methods are effectively non-overridable already.
- *Effective Java*'s advice: design and document for inheritance, or else prohibit it. Making classes `final` by default and opening them deliberately is a sound policy.
- Enums are implicitly final unless a constant has a class body; even then nothing outside the enum can extend it, because enum constructors are private. (Records, added in later Java versions, are implicitly final too.)
- In Java 8 the only middle ground between "open" and `final` is a package-private constructor, which limits subclasses to the same package. (Newer Java versions add a modifier that names the permitted subclasses explicitly.) See [Inheritance](#inheritance).

> **Interview tip:** When you write a domain class in an interview, write `private final` on every field that never changes after construction (IDs, creation time, owner). It takes no time, documents intent, and lets you say "this class is safe to share once constructed" when concurrency comes up.

## How it works in code

### Before: "final" that isn't constant

```java
import java.util.*;

class GradingRules {
    public static final int[] PASS_MARKS = {35, 40, 50};        // primary, middle, senior
    public static final List<String> SUBJECTS = new ArrayList<>(Arrays.asList("Maths", "Science"));
}

public class Main {
    static boolean passed(int level, int mark) { return mark >= GradingRules.PASS_MARKS[level]; }

    public static void main(String[] args) {
        System.out.println("Senior with 45 passed? " + passed(2, 45));

        // remedial exam script "temporarily" changes the rules
        GradingRules.PASS_MARKS[2] = 30;
        GradingRules.SUBJECTS.add("Remedial Art");

        System.out.println("Senior with 45 passed? " + passed(2, 45));
        System.out.println("Subjects: " + GradingRules.SUBJECTS);
    }
}
```

```output
Senior with 45 passed? false
Senior with 45 passed? true
Subjects: [Maths, Science, Remedial Art]
```

Both "constants" changed: `final` only stopped reassignment of the references.

### After: final used correctly at every level

```java
import java.util.*;
import java.util.function.*;

final class GradingRules {
    private static final List<Integer> PASS_MARKS =
            Collections.unmodifiableList(Arrays.asList(35, 40, 50));
    static final List<String> SUBJECTS =
            Collections.unmodifiableList(Arrays.asList("Maths", "Science"));

    private GradingRules() {}                       // no instances
    static int passMark(int level) { return PASS_MARKS.get(level); }
}

class ReportCard {
    private final String rollNo;                    // blank final
    private final int level;
    private final Map<String, Integer> marks;

    ReportCard(String rollNo, int level, Map<String, Integer> marks) {
        if (level < 0 || level > 2) throw new IllegalArgumentException("bad level");
        this.rollNo = rollNo;
        this.level = level;
        this.marks = Collections.unmodifiableMap(new HashMap<>(marks)); // defensive, unmodifiable copy
    }

    public final boolean passedAll() {              // subclasses may not change the rule
        return marks.values().stream().allMatch(m -> m >= GradingRules.passMark(level));
    }

    String rollNo() { return rollNo; }
    Map<String, Integer> marks() { return marks; }
}

class HonoursReportCard extends ReportCard {
    HonoursReportCard(String r, Map<String, Integer> m) { super(r, 2, m); }
    // @Override public boolean passedAll() { return true; }  -> compile error: cannot override final method
}

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> input = new HashMap<>();
        input.put("Maths", 45);
        input.put("Science", 62);
        ReportCard card = new HonoursReportCard("S-17", input);
        input.put("Maths", 10);                      // caller's map changes, card does not
        System.out.println(card.rollNo() + " passed all? " + card.passedAll() + " " + new TreeMap<>(card.marks()));

        try {
            GradingRules.SUBJECTS.add("Remedial Art");
        } catch (UnsupportedOperationException e) {
            System.out.println("Rejected: SUBJECTS is unmodifiable");
        }
        try {
            card.marks().put("Maths", 99);
        } catch (UnsupportedOperationException e) {
            System.out.println("Rejected: marks are unmodifiable");
        }

        int bonus = 5;                               // effectively final
        Function<Integer, Integer> withBonus = m -> m + bonus;
        // bonus = 6;  -> would make the lambda above fail to compile
        System.out.println("Maths with bonus: " + withBonus.apply(card.marks().get("Maths")));
    }
}
```

```output
S-17 passed all? false {Maths=45, Science=62}
Rejected: SUBJECTS is unmodifiable
Rejected: marks are unmodifiable
Maths with bonus: 50
```

`final` fields plus `Collections.unmodifiableList` and an unmodifiable copy of the map (`Collections.unmodifiableMap(new HashMap<>(marks))`) give real constancy. The private constructor and `final class` stop anyone from instantiating or subclassing the rules holder. `passedAll()` is `final`, so the honours subclass can't sneak in a softer rule (45 is below the senior pass mark of 50, so the answer stays `false`). The caller's later `input.put` has no effect because the card copied the map. The lambda captures an effectively final local.

## Diagram

```mermaid
classDiagram
    class GradingRules {
        <<final>>
        -List PASS_MARKS$
        ~List SUBJECTS$
        -GradingRules()
        ~passMark(level) int$
    }
    class ReportCard {
        -String rollNo
        -int level
        -Map marks
        +passedAll() boolean
        ~rollNo() String
        ~marks() Map
    }
    class HonoursReportCard {
        ~HonoursReportCard(r, m)
    }
    ReportCard <|-- HonoursReportCard
    ReportCard ..> GradingRules : passMark(level)
```

`GradingRules` is a final, non-instantiable holder of unmodifiable constants; `ReportCard` keeps all three fields final (with `marks` as an unmodifiable copy) and its `passedAll()` is final, so `HonoursReportCard` can extend the class but not change the rule.

## When to use it and when not to

| Use final | Be careful |
|---|---|
| Fields that should never change after construction (most of them) | Frameworks that proxy by generating subclasses (some DI and AOP containers, Hibernate's lazy-loading proxies) cannot handle final classes or final methods |
| Classes not designed for extension | Libraries where users legitimately need to extend; consider an interface or a package-private constructor |
| Template methods whose algorithm must stay fixed | Mocking final classes in tests needs Mockito's inline mock maker (the default since Mockito 5) |
| Constants (`static final` plus an immutable value) | Arrays and mutable collections behind `final` references |

Trade-off: `final` everywhere on local variables adds visual noise for little gain in short methods; many teams use it consistently on fields and classes and rely on "effectively final" for locals. Final classes also close a door: if a real extension need appears later, you will have to reopen the class, which is a deliberate code change rather than an accident.

## Real-world usage

- **`java.lang.String`, `Integer`, `java.time.LocalDate`** are final classes, which protects their immutability and the security checks that rely on strings (class names, file paths).
- **`java.lang.Math`** and **`java.util.Objects`** are final utility classes with private constructors.
- **`Integer.MAX_VALUE` and `Math.PI`** are `public static final` compile-time constants, so their values are inlined into every class that uses them.
- **`java.lang.reflect.Proxy`** builds proxies only for interfaces, never by subclassing, so it works even when the implementation class is final; subclass-based proxy generators cannot proxy a final class at all and cannot intercept final methods.
- **Hibernate** recommends against final entity classes and final persistent getters, because it generates runtime subclasses as lazy-loading proxies.

## In an LLD interview

`final` is a small keyword that signals design maturity:

- **Parking lot:** `Ticket` with final `ticketId`, `entryTime` and `spotId`; only `exitTime` and `status` change. Saying which fields are final shows you have thought about the entity's lifecycle.
- **Splitwise / payments:** `Money` and `Split` as final classes with final fields, so amounts can be shared between expenses without aliasing bugs.
- **Logger or notification template:** a final `send()` or `log()` method in an abstract base class, so subclasses can't skip filtering, auditing or rate-limit checks.

**What to say:** "I make fields final unless they genuinely change, and classes final unless they're designed for extension. Final references don't make objects immutable, so collections are copied into unmodifiable lists in the constructor. Template methods that enforce rules are final. A side benefit is that objects made only of final fields of immutable types are safe to share between threads after construction."

**Red flags interviewers notice:**

- `public static final` arrays or mutable lists presented as constants.
- Claiming a class is immutable because its fields are final while it exposes a mutable list.
- No `final` anywhere, including on IDs and timestamps.
- Final classes or methods on ORM entities or container-managed services that a framework must proxy by subclassing.

## Common mistakes

- **Thinking `final` makes an object immutable.** It freezes the reference. Fix: use immutable types or unmodifiable copies for the contents.
- **Public static final arrays.** Array elements are always writable. Fix: expose an unmodifiable `List` instead.
- **Storing caller-supplied collections directly in final fields.** The caller can still mutate them. Fix: copy into a new collection and wrap it, e.g. `Collections.unmodifiableList(new ArrayList<>(list))`.
- **Letting `this` escape from the constructor.** The final-field visibility guarantee only holds if no other thread sees the object before construction finishes. Fix: register listeners or start threads after construction.
- **Making ORM entities or subclass-proxied services final.** Proxies need to subclass them. Fix: keep those classes and their proxied methods non-final.
- **Working around effectively-final with mutable holders.** A one-element array inside a lambda brings back shared mutable state. Fix: restructure, for example with a stream reduction.
- **Confusing `final`, `finally` and `finalize`.** Fix: remember they are a modifier, a block and a GC hook (deprecated since Java 9) respectively.

## Interview questions

**Q: What is the difference between `final`, `finally` and `finalize`?**
`final` is a modifier that prevents reassignment, overriding or subclassing. `finally` is a block after `try` that runs whether or not an exception is thrown. `finalize` is an `Object` method the GC may call before reclaiming an object; it is unreliable even in Java 8 and was deprecated in Java 9.

**Q: Does a final `List` field make the list immutable?**
No. It stops the field from pointing to another list, but `add` and `remove` still work. Copy it and wrap it with `Collections.unmodifiableList(new ArrayList<>(list))` for an unmodifiable list, and make the elements immutable too.

**Q: Why is `String` final?**
So no subclass can break its immutability, which the JDK relies on for security (class names, file paths, network hosts), for safe sharing across threads, and for using strings as hash keys and in the string pool.

**Q: What does "effectively final" mean?**
A local variable that is never reassigned after initialisation, even without the `final` keyword. Lambdas and anonymous classes may capture only final or effectively final locals, because they capture a copy of the value.

**Q: Can a final field be assigned in a constructor?**
Yes, that is the normal way to set a blank final field. Every constructor path must assign it exactly once, and the compiler checks this with definite assignment rules.

**Q: How does `final` relate to thread safety?**
The Java Memory Model guarantees that a properly constructed object's final fields are visible to all threads without locks. Objects whose state lives entirely in final fields of immutable types can therefore be shared freely.

**Q: Why might you avoid `final` on a class that a framework proxies?**
Some containers and ORMs add behaviour (transactions, caching, lazy loading) by generating a subclass at runtime and overriding its methods. A final class cannot be proxied that way at all, and final methods are not intercepted, so the added behaviour silently stops working on them. A JDK `java.lang.reflect.Proxy` avoids the issue by proxying an interface instead of the class.

**Q: Follow-up: a library changes `public static final int MAX_STUDENTS = 40` to 45, but an app using it still enforces 40. Why?**
`MAX_STUDENTS` is a compile-time constant, so its value was inlined into the app's bytecode at compile time. Until the app is recompiled against the new library it keeps 40. Values that may change should be exposed through a method or a non-constant field.

**Q: Follow-up: a class has only final fields, but one is a `List` the constructor stored without copying. Is it safe to share between threads?**
No. The final-field guarantee covers the reference and the list's state as of construction, but the caller still holds the same list and can mutate it later, which is a data race. Copy it into an unmodifiable list in the constructor so the object is truly immutable.

## Practice

A cab booking app has a `Ride` class with public mutable fields for rider ID, a list of stops and a fare multiplier, and support scripts have been editing stops after the ride started. Redesign it: make `Ride` a final class with private final fields, store stops as an unmodifiable copy, validate that the surge multiplier is between 1.0 and a `static final` cap of 3.0, and add a method returning a *new* `Ride` with an extra stop. Show that the caller's original list and the old ride are unaffected.

**Hint:** "Changing" a final-field object means returning a new instance built from the old values plus the change.

<details>
<summary>Show solution</summary>

Every field is final and the stops are copied into an unmodifiable list, so a `Ride` can never change after construction. `withStop` returns a new ride, which keeps the original intact and is safe to share across threads.

```java
import java.util.*;

final class Ride {
    static final double MAX_SURGE = 3.0;

    private final String riderId;
    private final List<String> stops;
    private final double surge;

    Ride(String riderId, List<String> stops, double surge) {
        if (surge < 1.0 || surge > MAX_SURGE) throw new IllegalArgumentException("surge out of range: " + surge);
        if (stops.size() < 2) throw new IllegalArgumentException("need pickup and drop");
        this.riderId = riderId;
        this.stops = Collections.unmodifiableList(new ArrayList<>(stops));
        this.surge = surge;
    }

    Ride withStop(String stop) {
        List<String> extended = new ArrayList<>(stops);
        extended.add(stops.size() - 1, stop);   // insert before the drop
        return new Ride(riderId, extended, surge);
    }

    List<String> stops() { return stops; }

    @Override public String toString() { return riderId + " " + stops + " x" + surge; }
}

public class Main {
    public static void main(String[] args) {
        List<String> input = new ArrayList<>(Arrays.asList("Airport", "Hotel"));
        Ride ride = new Ride("R-9", input, 1.5);
        input.add("Casino");                                   // caller mutates its own list
        Ride detour = ride.withStop("Pharmacy");

        System.out.println("original: " + ride);
        System.out.println("detour:   " + detour);
        try {
            ride.stops().add("Bar");
        } catch (UnsupportedOperationException e) {
            System.out.println("Rejected: stops are unmodifiable");
        }
        try {
            new Ride("R-10", Arrays.asList("A", "B"), 4.0);
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }
}
```

```output
original: R-9 [Airport, Hotel] x1.5
detour:   R-9 [Airport, Pharmacy, Hotel] x1.5
Rejected: stops are unmodifiable
Rejected: surge out of range: 4.0
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Variable | No reassignment |
| Field | Assigned exactly once by end of construction (definite assignment) |
| Method | No overriding |
| Class | No subclassing; package-private constructor to limit subclasses to one package |
| Reference vs object | `final` freezes the reference only |
| Constants | Primitive or String `static final` constants are inlined into callers |
| Lambdas | Capture final or effectively final locals |
| JMM | Final fields are safely visible after construction if `this` didn't escape |

## Quiz

```quiz
[
  {"q": "Given `final int[] a = {1, 2};`, which statement compiles?", "options": ["a = new int[3];", "a[0] = 9;", "final a = null;", "None of them"], "answer": 1, "why": "final prevents reassigning a, but array elements remain writable."},
  {"q": "Why might a Hibernate entity class not be declared final?", "options": ["Final classes cannot have fields", "Final classes cannot be serialized", "Hibernate creates subclass proxies for lazy loading", "Final classes are slower"], "answer": 2, "why": "Proxy generation needs to subclass the entity and override its methods."},
  {"q": "A lambda captures local variable count, which is reassigned later in the method. What happens?", "options": ["Compile error: count must be final or effectively final", "The lambda sees the latest value", "The lambda sees the first value", "A runtime exception"], "answer": 0, "why": "Only final or effectively final locals may be captured."},
  {"q": "A class's only fields are `private final List<String> tags` (stored without copying) and `private final int id`. Is the class immutable?", "options": ["Yes, all fields are final", "Yes, because the class is final", "Only if it overrides equals", "No, the list it references can still be changed"], "answer": 3, "why": "final freezes the reference; the list contents remain mutable unless copied into an unmodifiable list."},
  {"q": "Which can be used as a case label in a switch on int?", "options": ["static final int LIMIT = computeLimit();", "static final int LIMIT = 40;", "final Integer LIMIT = 40; (a local)", "static int LIMIT = 40;"], "answer": 1, "why": "case labels need compile-time constants: a final primitive or String initialised with a constant expression."}
]
```
