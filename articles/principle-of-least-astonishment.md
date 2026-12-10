---
title: Principle of Least Astonishment
importance: Medium
minutes: 17
summary: How to design names, return values and side effects so code behaves the way a reasonable caller expects, with real JDK surprises to learn from.
---

> **In one line:** A component should behave the way most of its users expect from its name, signature and context, so that nobody is surprised by what it does.

> **Analogy:** In a car, pressing the pedal on the right speeds you up in every model you have ever driven; a car that swapped the pedals would be "documented" in its manual and still cause crashes. Good APIs are like standard controls: you can use them correctly without reading the manual. The analogy breaks down because software has no single global standard, so "expected" always means expected by *your* callers in *your* ecosystem.

A school grades module has a `ReportCard` with a method called `median()`. A teacher's dashboard calls it to show the middle score, then prints the scores in the order the exams were taken. The order is now wrong, because `median()` sorted the internal list in place. A different screen calls `average()` and gets a number higher than the teacher computed by hand, because the method quietly drops the lowest score. Nothing crashed, no test failed, and two people lost an afternoon. The code did what its author intended and not what its callers assumed. The Principle of Least Astonishment (POLA, also called the Principle of Least Surprise) asks authors to close that gap.

## The idea

The principle started in user interface and programming language design, and applies equally to APIs and classes. A method's **name**, **parameters**, **return type** and **documentation** form a promise. Callers build a mental model from that promise, usually without reading the body. Astonishment happens when the behaviour breaks the model. The cost is unusual: surprising code rarely fails loudly. It produces plausible wrong answers that survive testing, because the tests were written by someone holding the same wrong model.

| Source of surprise | Example | Less surprising alternative |
|---|---|---|
| Hidden side effect | A query method that modifies state | Keep queries free of side effects; name mutators clearly |
| Misleading name | `average()` that drops the lowest score | `averageDroppingLowest()` |
| Inconsistent conventions | One method uses 0-based months, another 1-based | Pick one convention everywhere, prefer domain types |
| Odd return for edge cases | Returning `-1`, `null` or `0` without saying so | `Optional`, an exception, or a documented empty value |
| Leaking internals | A getter returns the live internal list | Return an unmodifiable view or copy |
| Asymmetry | `open()` without a matching `close()` | Pair operations; implement `AutoCloseable` |

### Command-query separation

A helpful related idea is **command-query separation** (CQS) from Bertrand Meyer: a method should either change state (a command) or return information (a query), not both. Callers assume queries are safe to call twice, in a log statement, in a debugger watch window or in a test assertion. Queries that mutate are the most common source of astonishment. CQS is a guideline, not a law: `Iterator.next()` and `Queue.poll()` both return a value and change state, and they are fine because the names and the long-established conventions make the change obvious.

> **Key insight:** Surprise is measured against the caller's model, not the author's intent. The fix is almost never "add a comment"; it is to change the name, the signature or the behaviour so that the obvious reading is the correct one.

### The three surfaces callers read

Most surprise can be traced to one of three surfaces. **Names**: verbs should match effects (`get`, `find`, `is` read; `set`, `add`, `remove`, `save` write), and qualifiers should be explicit (`sortInPlace`, `averageDroppingLowest`). **Types**: a `long timeout` invites seconds-versus-milliseconds bugs, while a `Duration` cannot be misread; `Optional<Exam>` says "may be absent" in a way that `Exam` does not. **Conventions**: the Java platform already defines contracts such as `equals`/`hashCode`, `Comparable` consistent with `equals`, `close()` being safe to call twice for many resources, and collection methods that return `boolean` when something changed. Following these lets callers reuse what they already know.

> **Interview tip:** When you name a method in an interview, say why. "I'll call it `findBooking` and return `Optional` because a missing booking is a normal case, and `getBooking` would suggest it always exists" is a small sentence that shows API taste.

### Real surprises in the Java ecosystem

Learning from well-known cases makes the principle concrete:

- `java.util.Date` and `Calendar` use 0-based months, so `Calendar.JANUARY` is `0`. The `java.time` API (Java 8) fixed this with 1-based months and a `Month` enum.
- `Arrays.asList(...)` returns a fixed-size list backed by the array; calling `add` throws `UnsupportedOperationException`.
- `String.replaceAll` treats its first argument as a regular expression, so `"a.b".replaceAll(".", "-")` gives `"---"`, while `replace` works on plain text.
- `java.net.URL.equals` may resolve host names over the network to compare URLs, which is why `URI` is generally preferred as a map key.
- `new BigDecimal(0.1)` captures the binary floating-point value exactly, not 0.1; `BigDecimal.valueOf(0.1)` or `new BigDecimal("0.1")` is what most people want.
- Comparing boxed `Integer` values with `==` compares references. Values from -128 to 127 are cached by default, so `==` happens to work for small numbers and fails for larger ones.

Each of these is documented, yet each has caught countless developers. Documentation does not cancel surprise; design does.

## How it works in code

The surprising version. Read `main` and predict the output before you look.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        ReportCard card = new ReportCard(new ArrayList<>(Arrays.asList(72, 91, 48, 85)));
        System.out.println("Average: " + card.average());
        System.out.println("Median: " + card.median());
        System.out.println("Scores in exam order: " + card.getScores());
        card.getScores().add(100);                       // caller edits internal state
        System.out.println("Scores after caller add: " + card.getScores());
        System.out.println("Index of score 99: " + card.indexOf(99));
    }
}

class ReportCard {
    private final List<Integer> scores;

    ReportCard(List<Integer> scores) { this.scores = scores; }   // keeps caller's list

    double average() {                                   // surprise: drops lowest score
        int sum = 0, min = Integer.MAX_VALUE;
        for (int s : scores) { sum += s; min = Math.min(min, s); }
        return (sum - min) / (double) (scores.size() - 1);
    }

    double median() {                                    // surprise: sorts internal list
        Collections.sort(scores);
        int n = scores.size();
        return n % 2 == 1 ? scores.get(n / 2) : (scores.get(n / 2 - 1) + scores.get(n / 2)) / 2.0;
    }

    List<Integer> getScores() { return scores; }         // surprise: live internal list
    int indexOf(int score) { return scores.indexOf(score); }   // -1 means "absent"
}
```

```output
Average: 82.66666666666667
Median: 78.5
Scores in exam order: [48, 72, 85, 91]
Scores after caller add: [48, 72, 85, 91, 100]
Index of score 99: -1
```

Four surprises in one small class: `average()` silently uses a different formula from the one its name implies, `median()` reorders data as a side effect, `getScores()` hands out the live list so any caller can corrupt the card, and `indexOf` signals absence with a magic number that a caller could use as an index. The constructor adds a fifth: it keeps a reference to the caller's list, so later changes outside the class also leak in.

The same features designed to match expectations: names say what happens, queries do not mutate, the internals are protected, and absence is an `Optional`.

```java
import java.util.*;
import java.util.stream.Collectors;

public class Main {
    public static void main(String[] args) {
        ReportCard card = new ReportCard(Arrays.asList(72, 91, 48, 85));
        System.out.println("Average: " + card.average());
        System.out.println("Average dropping lowest: " + card.averageDroppingLowest());
        System.out.println("Median: " + card.median());
        System.out.println("Scores in exam order: " + card.scores());
        try {
            card.scores().add(100);
        } catch (UnsupportedOperationException e) {
            System.out.println("Cannot modify scores from outside");
        }
        System.out.println("Exam with score 99: " + card.examWithScore(99));
        System.out.println("Exam with score 85: " + card.examWithScore(85));
    }
}

class ReportCard {
    private final List<Integer> scores;

    ReportCard(List<Integer> scores) {
        this.scores = Collections.unmodifiableList(new ArrayList<>(scores));   // defensive, read-only copy
    }

    double average() {
        return scores.stream().mapToInt(Integer::intValue).average().orElse(0);
    }

    double averageDroppingLowest() {
        if (scores.size() < 2) return average();
        int min = Collections.min(scores);
        int sum = scores.stream().mapToInt(Integer::intValue).sum();
        return (sum - min) / (double) (scores.size() - 1);
    }

    double median() {                                    // works on a sorted copy
        List<Integer> sorted = scores.stream().sorted().collect(Collectors.toList());
        int n = sorted.size();
        return n % 2 == 1 ? sorted.get(n / 2) : (sorted.get(n / 2 - 1) + sorted.get(n / 2)) / 2.0;
    }

    List<Integer> scores() { return scores; }            // already unmodifiable

    Optional<Integer> examWithScore(int score) {         // 1-based exam number, or empty
        int i = scores.indexOf(score);
        return i < 0 ? Optional.empty() : Optional.of(i + 1);
    }
}
```

```output
Average: 74.0
Average dropping lowest: 82.66666666666667
Median: 78.5
Scores in exam order: [72, 91, 48, 85]
Cannot modify scores from outside
Exam with score 99: Optional.empty
Exam with score 85: Optional[4]
```

Both versions compile and "work". The difference is that a reader of the second one can predict every line of output from the method names alone. Note that `examWithScore` also changes the meaning from a list index to a 1-based exam number, which is what a teacher means by "exam 4"; the type and name make that explicit.

> **Watch out:** `Collections.unmodifiableList` over a fresh copy gives a read-only list, so callers who try to modify it get an exception instead of silently changing the card. That is a deliberate, loud failure, which is far less astonishing than silent shared state. Do not "fix" it by returning a mutable copy, which lets callers think their edits were saved.

### See the JDK surprises yourself

Running the famous cases once is the quickest way to remember them.

```java
import java.math.BigDecimal;
import java.time.Month;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        System.out.println("Calendar.JANUARY = " + Calendar.JANUARY);
        System.out.println("Month.JANUARY.getValue() = " + Month.JANUARY.getValue());

        System.out.println("\"a.b\".replaceAll(\".\", \"-\") = " + "a.b".replaceAll(".", "-"));
        System.out.println("\"a.b\".replace(\".\", \"-\")    = " + "a.b".replace(".", "-"));

        System.out.println("new BigDecimal(0.1)     = " + new BigDecimal(0.1));
        System.out.println("BigDecimal.valueOf(0.1) = " + BigDecimal.valueOf(0.1));

        List<String> fixed = Arrays.asList("x", "y");
        try {
            fixed.add("z");
        } catch (UnsupportedOperationException e) {
            System.out.println("Arrays.asList(...).add -> UnsupportedOperationException");
        }
        Integer a = 127, b = 127, c = 128, d = 128;
        System.out.println("127 == 127 boxed: " + (a == b) + ", 128 == 128 boxed: " + (c == d));
    }
}
```

```output
Calendar.JANUARY = 0
Month.JANUARY.getValue() = 1
"a.b".replaceAll(".", "-") = ---
"a.b".replace(".", "-")    = a-b
new BigDecimal(0.1)     = 0.1000000000000000055511151231257827021181583404541015625
BigDecimal.valueOf(0.1) = 0.1
Arrays.asList(...).add -> UnsupportedOperationException
127 == 127 boxed: true, 128 == 128 boxed: false
```

The last line depends on the default `Integer` cache range; the lesson is to compare boxed numbers with `equals`, never `==`.

## Diagram

```mermaid
classDiagram
    class ReportCard {
        -scores
        ~average()
        ~averageDroppingLowest()
        ~median()
        ~scores()
        ~examWithScore()
    }
    class Optional {
        +isPresent()
    }
    ReportCard ..> Optional : examWithScore returns
```

The redesigned `ReportCard` keeps an immutable copy of the scores (a fresh `ArrayList` wrapped with `Collections.unmodifiableList` in the constructor), exposes only side-effect-free queries with honest names, and reports a missing exam through `Optional`.

## When to use it and when not to

| Apply it to | Be pragmatic about |
|---|---|
| Public APIs, libraries and shared modules | Private helper methods used in one place |
| Method names, return values and error handling | Following a framework's established conventions even if you dislike them |
| Edge cases: empty, missing, zero, null | Performance-critical code where an in-place operation is intended (name it clearly, for example `sortInPlace`) |
| Defaults: timeouts, encodings, rounding | Domain-specific rules that experts expect even if outsiders find them odd |

"Least surprise" depends on the audience. A behaviour that surprises a newcomer may be exactly what domain experts expect: accountants expect banker's rounding in some contexts, and hotel staff expect a stay of 20 to 23 December to be three nights, not four. So ask "surprising to whom?" and design for your real callers. Following the conventions of your platform (Java's `equals`/`hashCode` contract, `Iterable`, `AutoCloseable`) is one of the cheapest ways to avoid surprises. The trade-off is that honest names can get long; a slightly longer name is cheaper than a debugging session.

## Real-world usage

- **`java.time` (JSR 310, Java 8):** designed to replace `Date` and `Calendar`, with immutable types, 1-based months, the `Month` and `DayOfWeek` enums, and separate types such as `LocalDate` and `Instant` so a date is never confused with a moment.
- **`Collections.unmodifiableList`, `unmodifiableSet`, `unmodifiableMap`:** return read-only views that throw `UnsupportedOperationException` on modification, so a caller's attempted edit fails loudly instead of silently corrupting the owner's state.
- **`Optional` (Java 8):** used by APIs such as `Stream.findFirst()` and `Stream.max()` to make "no result" visible in the return type.
- **`TimeUnit` and `java.time.Duration`:** JDK methods such as `BlockingQueue.poll(long, TimeUnit)` and `ExecutorService.awaitTermination(long, TimeUnit)` make the caller name the unit next to the number, and `Duration` carries the unit inside one value, removing seconds-versus-milliseconds confusion.
- **`Collection.remove` and `Set.add` returning `boolean`:** they tell the caller whether anything actually changed instead of silently ignoring a no-op, the convention the practice solution below follows for `cancel`.

## In an LLD interview

Interviewers rarely ask about POLA by name, but they judge it constantly through your method names and return types.

- **Hotel or cab booking:** `isAvailable(room, date)` must not reserve anything; `book()` should return a `Booking` or throw, not return `false` with no reason. Nights should be computed with checkout exclusive, as hotel staff expect.
- **LRU cache:** does `get(key)` update recency? In an LRU cache it must, and you should say so, because a reader might assume `get` is a pure read. Naming and documenting this is a classic POLA discussion.
- **Library or parking lot:** `getAvailableSpots()` should return a copy or an unmodifiable view so a caller cannot remove a spot from the lot's internal list.

**What to say:** "I want every method to do what its name says and nothing else. Queries like `isAvailable` have no side effects, and commands like `book` either succeed and return the result or fail with a clear exception. When something may be missing I return `Optional`, and I don't hand out internal collections. I also follow Java conventions such as `equals` with `hashCode`, so the classes behave normally in maps and sets."

**Red flags interviewers notice:**

- Getters or `isX()` checks that write to state or the database.
- Methods returning `null` or `-1` for "not found" with no indication in the signature.
- Public getters that return mutable internal lists or maps.
- Raw `int` or `long` parameters for time, money or units.

## Common mistakes

- **Getters with side effects.** A `getX()` that lazily writes to a database or increments a counter breaks the assumption that reading is safe; move the effect into a named command.
- **Returning live internal collections.** Callers will modify them; return a copy or a `Collections.unmodifiableList` view, as covered in [Encapsulation](#encapsulation).
- **Magic return values.** `-1`, `null` or an empty string that means "not found" must be guessed; prefer `Optional` or an exception.
- **Overriding `equals` without `hashCode`.** Objects then behave strangely in `HashMap` and `HashSet`; always override both together (`Objects.equals` and `Objects.hash` keep it short).
- **Inconsistent units or indexes.** Mixing seconds and milliseconds, or 0- and 1-based numbering, across one API invites bugs; use `Duration`, `Month` and named types.
- **Silent clamping or rounding.** If an input is adjusted, say so in the name, return value or an exception, as discussed in [Fail Fast](#fail-fast-principle).
- **Keeping a reference to a caller's mutable argument.** Later edits by the caller change your object; copy defensively in the constructor, as [Immutability](#immutability) explains.

## Interview questions

**Q: What is the Principle of Least Astonishment?**
It says that a component should behave the way its users most likely expect, based on its name, signature and context. Surprising behaviour, even if documented, leads to misuse and hidden bugs.

**Q: How does command-query separation relate to it?**
Command-query separation says a method should either change state or return data, not both. Callers assume queries are safe to call any number of times, so a query with a side effect is a classic surprise.

**Q: What is a real example of astonishing behaviour in Java?**
`Arrays.asList` returns a fixed-size list, so `add` throws `UnsupportedOperationException`. `Calendar` months start at 0. `String.replaceAll` interprets its argument as a regular expression. `java.time` was designed partly to remove such surprises.

**Q: How do you design an API to avoid surprises?**
Use names that describe exactly what happens, avoid hidden side effects, follow platform conventions, choose explicit types for units and absence such as `Duration` and `Optional`, keep operations symmetric, and protect internal state from callers.

**Q: Is "least surprise" objective?**
Not entirely. It depends on who the users are. A good rule is to follow the conventions of the language and domain your callers already know, and to test names by asking a teammate what they expect a method to do.

**Q: How does the principle relate to the Liskov Substitution Principle?**
[LSP](#liskov-substitution-principle-lsp) is a specific case: a subtype that behaves differently from what the base type promised astonishes code written against the base type. Both protect the caller's expectations.

**Q: Why is `Integer a = 128, b = 128; a == b` false while the same code with 127 is true?**
`==` on boxed values compares references. `Integer.valueOf`, used by autoboxing, caches values from -128 to 127 by default, so small values share one object and larger ones do not. Use `equals` or compare primitives.

**Q: Follow-up: `Iterator.next()` returns a value and advances the iterator. Doesn't that break command-query separation?**
Strictly, yes. It is acceptable because the name and a decades-old convention make the state change obvious, so nobody is surprised. POLA is the deeper goal; CQS is one way to reach it, and well-known idioms can override it.

**Q: Follow-up: your LRU cache's `get` changes the order of entries. How do you keep that from astonishing callers?**
Say it in the type's contract and name: the class is an LRU cache, where a read counting as a use is the defining behaviour, and `LinkedHashMap` with access order does exactly this. If some callers need a read that does not affect recency, add an explicit `peek` method rather than a boolean flag.

## Practice

A hotel booking class has three complaints from callers. `isAvailable(date)` reserves the room as a side effect "to prevent races". `nights(checkIn, checkOut)` counts both the check-in and checkout days, so a 20 to 23 December stay is billed as four nights. `cancel(id)` returns nothing and silently ignores unknown IDs. Redesign the `Room` API so each method does what its name promises, and show a booking, a rejected overlapping booking and two cancels.

**Hint:** Separate the pure query from the command, let the booking object compute nights with checkout excluded, and make `cancel` report whether it did anything.

<details>
<summary>Show solution</summary>

`isFreeOn` is a pure query that can be called twice with the same answer. `book` is the only command that changes state, and it fails loudly with the conflicting date. The immutable `Booking` class validates its dates and computes nights the way hotels do, and `cancel` returns `boolean`, following the convention of `Collection.remove`.

```java
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Room room = new Room("204");
        LocalDate dec20 = LocalDate.of(2026, 12, 20);

        System.out.println("Free on Dec 20? " + room.isFreeOn(dec20));
        System.out.println("Free on Dec 20 again? " + room.isFreeOn(dec20));   // query is repeatable

        Booking b = room.book(dec20, dec20.plusDays(3));
        System.out.println("Booked " + b.id() + " for " + b.nights() + " nights");
        System.out.println("Free on Dec 22? " + room.isFreeOn(LocalDate.of(2026, 12, 22)));
        System.out.println("Free on Dec 23 (checkout day)? " + room.isFreeOn(LocalDate.of(2026, 12, 23)));

        try {
            room.book(dec20.plusDays(1), dec20.plusDays(2));
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
        System.out.println("Cancel B-99: " + room.cancel("B-99"));
        System.out.println("Cancel " + b.id() + ": " + room.cancel(b.id()));
    }
}

final class Booking {
    private final String id; private final LocalDate checkIn, checkOut;
    Booking(String id, LocalDate checkIn, LocalDate checkOut) {
        if (!checkOut.isAfter(checkIn)) throw new IllegalArgumentException("checkOut must be after checkIn");
        this.id = id; this.checkIn = checkIn; this.checkOut = checkOut;
    }
    String id() { return id; }
    long nights() { return ChronoUnit.DAYS.between(checkIn, checkOut); }   // checkout day excluded
    boolean covers(LocalDate night) { return !night.isBefore(checkIn) && night.isBefore(checkOut); }
}

class Room {
    private final String number;
    private final Map<String, Booking> bookings = new LinkedHashMap<>();
    private int nextId = 1;

    Room(String number) { this.number = number; }

    boolean isFreeOn(LocalDate night) {                      // pure query
        return bookings.values().stream().noneMatch(b -> b.covers(night));
    }

    Booking book(LocalDate checkIn, LocalDate checkOut) {    // command, fails loudly
        for (LocalDate d = checkIn; d.isBefore(checkOut); d = d.plusDays(1)) {
            if (!isFreeOn(d)) throw new IllegalStateException("room " + number + " taken on " + d);
        }
        Booking booking = new Booking("B-" + nextId++, checkIn, checkOut);
        bookings.put(booking.id(), booking);
        return booking;
    }

    boolean cancel(String bookingId) {                       // tells you if anything happened
        return bookings.remove(bookingId) != null;
    }
}
```

```output
Free on Dec 20? true
Free on Dec 20 again? true
Booked B-1 for 3 nights
Free on Dec 22? false
Free on Dec 23 (checkout day)? true
Rejected: room 204 taken on 2026-12-21
Cancel B-99: false
Cancel B-1: true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Core idea | Behaviour matches what name and signature promise |
| Biggest culprit | Queries with side effects |
| CQS | Commands change state, queries return data |
| Edge cases | `Optional` or exceptions over magic values |
| Internals | Return copies or unmodifiable views; copy inputs |
| Types | `Duration`, `Month`, domain types over raw numbers |
| Conventions | Follow Java and domain norms |
| JDK lessons | 0-based `Calendar` months, `Arrays.asList`, `replaceAll` regex, boxed `==` |

## Quiz

```quiz
[
  {"q": "A method named getTotal() also saves the cart to the database. Which principle does it most directly break?", "options": ["DRY", "YAGNI", "Command-query separation and least astonishment", "Interface segregation"], "answer": 2, "why": "Callers assume a getter is a safe query with no side effects."},
  {"q": "What does \"a.b\".replaceAll(\".\", \"-\") return?", "options": ["\"---\"", "\"a-b\"", "\"a.b\"", "It throws an exception"], "answer": 0, "why": "replaceAll treats the dot as a regex that matches any character."},
  {"q": "Which return type best avoids surprise for a lookup that may find nothing?", "options": ["int with -1 for missing", "Optional", "null", "An empty string"], "answer": 1, "why": "Optional makes absence explicit in the signature, so callers cannot miss it."},
  {"q": "A constructor stores the List it receives directly in a field. What surprise can follow?", "options": ["The class cannot be garbage collected", "The list becomes unmodifiable", "Nothing, since the field is final", "Changes the caller makes to that list later also change the object"], "answer": 3, "why": "final protects the reference, not the list contents; copy the input defensively."},
  {"q": "Which API choice removes the classic seconds-versus-milliseconds bug?", "options": ["Accepting a java.time.Duration", "Accepting a long and documenting the unit", "Accepting an int to keep values small", "Accepting a String like 5s"], "answer": 0, "why": "A Duration carries its unit, so callers cannot pass the wrong one."}
]
```
