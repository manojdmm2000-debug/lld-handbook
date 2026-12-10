---
title: Commenting Best Practices
importance: Medium
minutes: 17
summary: When comments help and when they hurt, how to write useful Javadoc and why-comments, and what to delete, using EMI and rate-limiter examples.
---

> **In one line:** Good comments explain what the code cannot say for itself (why a decision was made, what a public API promises, which constraint or trap exists) while the code itself, through names and structure, explains what it does.

> **Analogy:** Comments are like the notes a previous owner leaves in a house. "The hot tap is on the left" is useless, because you can see it. "Do not drill above the light switch, the cable runs up the wall" saves you from a shock. The analogy breaks in one way: house notes rarely go stale, while code comments silently become wrong the moment someone changes the code beside them.

A bank's loan module has an EMI (equated monthly instalment) calculator. Above the formula sits a comment saying "calculate EMI", a block of commented-out code from 2019, and a note that says the rate is "per annum" even though the code was changed to take a monthly rate last year. A developer trusts the comment, passes an annual rate, and customers see instalments that are wildly wrong. The comment was worse than no comment: it lied. Commenting well is less about writing more and more about writing the few comments that stay true and carry information the code cannot.

## The idea

### The core rule: code says what, comments say why

If a comment explains *what* a line does, first try to make the code explain itself: rename a variable, extract a method, replace a magic number with a constant (see [Naming Conventions](#naming-conventions) and [Code Readability](#code-readability)). What is left for comments is the knowledge that is not visible in code.

| Worth writing | Better removed or replaced |
|---|---|
| **Why** a non-obvious choice was made ("banks quote yearly; EMI compounds monthly") | **What** the next line does (`i++; // increment i`) |
| **API contracts**: Javadoc for public classes and methods, parameters, units, exceptions | Restating the method name (`/** Gets the rate. */ getRate()`) |
| **Warnings and traps** ("not thread-safe", "formula divides by zero when rate is 0") | Commented-out code (version control remembers it) |
| **References**: a link to the regulation, RFC or ticket behind a rule | Change logs and author names in the file (that is what `git log` and `git blame` are for) |
| **TODO with an owner or ticket** | Vague `// TODO fix this` that lives forever |
| **Intent of a regex or bit trick** that cannot be simplified | Apologies and jokes that will confuse the next reader |

### Three kinds of comment, three audiences

It helps to separate comments by who reads them:

- **API documentation** (Javadoc) is for *callers*. They will not read your method body, so the comment must state the contract: inputs, units, return value, exceptions, thread-safety.
- **Implementation comments** (`//` inside a method) are for *maintainers*. They explain why the code is shaped this way, especially when a "simpler" version would be wrong.
- **Markers** (`TODO`, `FIXME`) are for *the team's backlog*. They are only useful with a ticket or owner, because otherwise nobody is responsible for them.

Mixing these up causes most bad comments. Javadoc that describes the loop inside the method leaks implementation detail to callers; an inline comment that restates the method's contract is in a place callers never see.

### Javadoc for public APIs

Javadoc comments (`/** ... */`) are processed by the `javadoc` tool and shown by IDEs on hover. For anything public, they are the contract. Useful tags:

- `@param` for each parameter, including units and allowed range.
- `@return` for what comes back, especially edge cases (empty, never null).
- `@throws` for each exception a caller should handle or know about.
- `{@code ...}` for inline code, `{@link ...}` for references to other types.
- `@since` for the version that introduced the API, and `@deprecated` (together with the `@Deprecated` annotation) to say what to use instead.
- `{@inheritDoc}` to reuse a supertype's documentation in an override.

The first sentence of a Javadoc comment is special: the tool uses it as the summary in class and method indexes, so make it a complete, standalone description. Since Java 8 the `javadoc` tool runs doclint by default, so malformed HTML, a missing `@param` or `@return`, and broken `{@link}` references are reported instead of silently producing bad pages. Wrap multi-line code examples in `<pre>{@code ... }</pre>` so angle brackets and generics render correctly. (Later JDKs add a dedicated snippet tag and Markdown comments, but plain Javadoc covers everything shown here.)

The JDK's own Javadoc is the model to imitate. `java.util.HashMap`, for example, documents that it is not synchronized and that it makes no guarantee about iteration order, which are exactly the facts a caller cannot infer from method signatures. Private helpers rarely need Javadoc; a good name and a small body, as described in [Function Design](#function-design), usually do the job.

> **Key insight:** The most valuable Javadoc is the part that cannot be read from the signature: units ("rupees", "milliseconds"), allowed ranges ("may be 0"), null behaviour, ordering, thread-safety and which exceptions are thrown. A comment that only rephrases the method name adds nothing; a comment that states a unit can prevent a production incident.

### Comments rot

Code is compiled and tested; comments are neither. When the code changes and the comment does not, the comment becomes misinformation. This is the strongest argument for fewer, higher-value comments: each one is a maintenance obligation. Reviewers should treat a stale comment as a bug. Tooling helps only partly: `javac -Xdoclint` and Checkstyle's Javadoc checks can catch a missing `@param` or a tag that names a parameter that no longer exists, but no tool can tell you that a sentence has become untrue.

> **Watch out:** Commented-out code is the worst kind of rot. It is never compiled, so it drifts out of step with the classes around it, and readers cannot tell whether it is a backup, a planned feature or a mistake. Delete it; if you need it again, `git log -S` will find it.

## How it works in code

The EMI formula is a good test case: the maths is standard, but the units, the edge case and the rounding policy are exactly the kind of knowledge that disappears without comments.

```java
import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;

public class Main {
    public static void main(String[] args) {
        System.out.println(EmiCalculator.monthlyInstalment(new BigDecimal("500000"), new BigDecimal("9.0"), 60));
        System.out.println(EmiCalculator.monthlyInstalment(new BigDecimal("120000"), BigDecimal.ZERO, 12));
        System.out.println(EmiCalculator.monthlyInstalment(new BigDecimal("2000000"), new BigDecimal("8.5"), 240));
    }
}

/**
 * Computes equated monthly instalments (EMI) for fixed-rate loans.
 * Amounts are in rupees; results are rounded half-up to the nearest paisa.
 */
final class EmiCalculator {
    // 16 significant digits for intermediate steps: the monthly rate and (1 + r)^n
    // do not terminate in decimal, so an unbounded divide would throw.
    private static final MathContext MC = MathContext.DECIMAL64;

    private EmiCalculator() {}

    /**
     * Returns the fixed monthly payment that repays {@code principal} in {@code months}
     * instalments at the given annual interest rate.
     *
     * @param principal     amount borrowed in rupees, must be positive
     * @param annualRatePct yearly rate in percent, for example 9.0 for 9%; may be 0
     * @param months        number of instalments, must be positive
     * @throws IllegalArgumentException if principal or months is not positive
     */
    static BigDecimal monthlyInstalment(BigDecimal principal, BigDecimal annualRatePct, int months) {
        if (principal.signum() <= 0 || months <= 0) throw new IllegalArgumentException("principal and months must be positive");

        // Promotional loans can be interest free. The standard formula divides by
        // (1 + r)^n - 1, which is zero when r is zero, so handle that case directly.
        if (annualRatePct.signum() == 0) return roundToPaisa(principal.divide(BigDecimal.valueOf(months), MC));

        BigDecimal r = annualRatePct.divide(BigDecimal.valueOf(1200), MC);   // banks quote yearly; EMI compounds monthly
        BigDecimal growth = BigDecimal.ONE.add(r).pow(months, MC);
        return roundToPaisa(principal.multiply(r).multiply(growth).divide(growth.subtract(BigDecimal.ONE), MC));
    }

    private static BigDecimal roundToPaisa(BigDecimal rupees) { return rupees.setScale(2, RoundingMode.HALF_UP); }
}
```

```output
10379.18
10000.00
17356.46
```

Why each comment is there:

- **The class Javadoc** states units (rupees) and the rounding policy (half-up to the nearest paisa). Neither is visible from the signature, and both matter to any caller reconciling numbers with a statement.
- **The method Javadoc** fixes the contract: `annualRatePct` is a yearly percentage such as `9.0`, it may be zero, and invalid inputs throw `IllegalArgumentException`. This is the comment that would have prevented the bug in the introduction.
- **The `MathContext` comment** explains why the constant exists. `BigDecimal.divide` without a precision throws when the result does not terminate (8.5 / 1200 is `0.0070833...`), so intermediate steps are held to 16 significant digits and only the final result is rounded to paise.
- **The zero-rate comment** explains *why* there is a special case. Without it, a future developer "simplifying" the method would delete the branch, and every interest-free promotional loan would fail with `ArithmeticException: Division undefined`, because the formula becomes zero divided by zero. The second output line, 10000.00 for 120000 over 12 months, comes from that branch.
- **The inline rate comment** captures domain knowledge: rates are quoted per year but compounded per month. Dividing `annualRatePct` by 1200 (12 months times 100 percent) is correct but its reason is not obvious.
- **No comment** on `growth` or `roundToPaisa`. Their names already say what they are.

Money is `BigDecimal` throughout, constructed from strings so `9.0` is exactly 9.0, and the only rounding is the final `setScale(2, RoundingMode.HALF_UP)`. That choice is visible in the code; the precision and rounding policy are not, which is why they get comments.

### The same method, commented badly

```java
// EMI method
// Author: R.K. 12/03/2019, modified S.P. 2021, modified again 2023
static BigDecimal emi(BigDecimal p, BigDecimal r, int n) {
    // BigDecimal emi = p.multiply(r).divide(BigDecimal.valueOf(n));   old formula, do not use
    r = r.divide(BigDecimal.valueOf(1200), MC);  // divide r by 1200
    BigDecimal x = BigDecimal.ONE.add(r).pow(n, MC);  // x is 1 + r to the power n
    return p.multiply(r).multiply(x).divide(x.subtract(BigDecimal.ONE), MC).setScale(2, RoundingMode.HALF_UP);  // return the EMI
}
```

Every comment here either repeats the code, records history that `git log` holds, or keeps dead code alive. And none of them mentions the zero-rate trap, the units or why `MC` exists, the things a reader actually needs.

> **Interview tip:** In a machine coding round you have no time for heavy Javadoc. One-line comments on the two or three non-obvious decisions (why a lock is needed, why a rule exists, what unit a field uses) show judgement. Comments on every getter show the opposite.

## Diagram

```mermaid
flowchart LR
    A[EmiCalculator class] --> A1["Javadoc: units rupees, half-up rounding to paisa"]
    M["MC = DECIMAL64"] --> M1["Why comment: non-terminating division needs a precision"]
    B["monthlyInstalment()"] --> B1["Javadoc: @param units and ranges, @throws"]
    C["annualRatePct is zero branch"] --> C1["Why comment: formula divides by zero"]
    D["r = annualRatePct / 1200"] --> D1["Domain comment: yearly quote, monthly compounding"]
    E["growth, roundToPaisa()"] --> E1[No comment: names say it]
```

Each part of `EmiCalculator` gets the kind of comment that carries information the code cannot, and the parts whose names already explain them get none.

## When to use it and when not to

| Comment generously | Comment sparingly |
|---|---|
| Public APIs and library code, via Javadoc | Private methods with clear names |
| Non-obvious business rules, with a link to the source | Straightforward getters, setters and simple value classes |
| Workarounds for bugs in third-party code, with an issue link | Code that can be made clear by refactoring |
| Concurrency and performance decisions | Tests whose names already describe the scenario |
| Regular expressions and algorithms that are inherently dense | Anything that duplicates version-control history |

Concrete trade-offs: a public library method used by 30 teams justifies a ten-line Javadoc, because one ambiguous unit can cause bugs in all 30. A private helper called once justifies none. Too few comments lose the "why"; too many bury the useful ones and rot. A reasonable target is that a reader never has to ask the author why something is the way it is, and never reads a comment that tells them nothing.

## Real-world usage

- **JDK Javadoc** documents contracts that signatures cannot: `HashMap` states it is not synchronized and unordered, and `Arrays.asList` states that the returned list is fixed-size and backed by the array, so writes go through to the array and `add` throws.
- **JDK-specific tags** `@apiNote`, `@implSpec` and `@implNote` separate advice for callers from requirements for implementers, for example in `java.util.Collection` and `Map` default methods.
- **`@Deprecated` combined with the `@deprecated` Javadoc tag** is how the JDK marks old APIs and points to replacements: `java.util.Date.getYear()` says it is replaced by `Calendar.get(Calendar.YEAR) - 1900`.
- **Checkstyle** offers checks such as `MissingJavadocMethod` and `JavadocMethod`, and `javac -Xdoclint` reports malformed or incomplete doc comments at compile time.
- **`@since` throughout the JDK** tells users which version introduced an API: `Map.getOrDefault` and `Collection.stream()` are both marked `@since 1.8`, so a reader knows at once that they need Java 8.

## In an LLD interview

Comments are rarely asked about directly, but they show up whenever you write code or explain a decision.

- **Rate limiter:** the class comment should say whether it is thread-safe, and the refill logic deserves a why-comment (lazy refill on each call instead of a timer per client). The practice below shows this.
- **LRU cache:** a one-line comment on why a `LinkedHashMap` is created with `accessOrder = true` saves a reviewer from guessing why the third constructor argument is there.
- **Parking lot or payment flow:** units and rounding are the classic traps. A comment such as "fees in paise to avoid floating-point errors" explains a design decision an interviewer may otherwise question.

**What to say:** "I try to make the code say what it does through names and small methods, so comments only explain why. Public interfaces get a short contract: units, nulls, exceptions and thread-safety. Non-obvious choices, like lazy refill in a rate limiter, get a one-line reason so nobody simplifies them away. I avoid commented-out code and history comments because version control holds those."

**Red flags interviewers notice:**

- Comments narrating every line, which suggests the code itself is not clear.
- A shared class with no mention of thread-safety when the design is concurrent.
- Units missing on money or time fields (`int timeout`, `long amount`).
- Large blocks of commented-out alternatives left in the submitted code.

## Common mistakes

- **Narrating the code.** `// loop through accounts` above a `for` loop adds noise. Fix: delete it, or extract a well-named method if the block is unclear.
- **Leaving commented-out code.** Readers cannot tell if it is a backup, a plan or a mistake. Fix: delete it; git keeps history.
- **Stale comments.** Changing behaviour without updating the comment turns documentation into misinformation, as with the "per annum" note. Fix: treat comment updates as part of the change and check them in review.
- **Missing units and edge cases in Javadoc.** `@param rate the rate` is useless. Fix: "annual percentage, for example 9.0; may be 0".
- **Journal comments.** Author, date and change history at the top of a file duplicate `git blame`. Fix: remove them and write good commit messages instead.
- **Orphan TODOs.** `// TODO handle this` with no ticket usually means it will never be handled. Fix: link a ticket or fix it now.
- **Implementation detail in Javadoc.** Describing the internal loop in a public contract locks you into it. Fix: document behaviour, put implementation notes in `//` comments or `@implNote`.

## Interview questions

**Q: When should you write a comment?**
When it adds information the code cannot express: why a decision was made, the contract of a public API, a warning about a trap or constraint, or a reference to an external rule. If the comment only explains what the code does, improve the code instead.

**Q: Why are comments sometimes considered harmful?**
They are not compiled or tested, so they drift out of date as code changes. A wrong comment misleads readers more than no comment. Each comment is therefore a maintenance cost that must be justified.

**Q: What should good Javadoc include?**
A one-sentence summary that stands alone, the meaning and units of each parameter, what is returned including edge cases, and which exceptions are thrown and when. Mention thread-safety, nullability and ordering guarantees when they matter.

**Q: What do you do with commented-out code in a review?**
Ask for it to be removed. Version control preserves it if it is ever needed, while leaving it in place confuses readers about whether it is meant to come back.

**Q: What does a good "why" comment look like?**
"Promotional loans can be interest free; the standard formula divides by (1 + r)^n - 1, which is zero when r is zero." It explains why a special case exists, so nobody removes it as redundant.

**Q: Should tests have comments?**
Mostly no; descriptive test names (see [Unit Testing and Testability](#unit-testing-and-testability)) and the arrange-act-assert layout make intent clear. Comment when the test reproduces a specific bug or relies on a non-obvious setup, ideally with a ticket reference.

**Q: What is the difference between `@apiNote`, `@implSpec` and `@implNote`?**
They are JDK-defined Javadoc tags, enabled with the `-tag` option of the javadoc tool. `@apiNote` gives usage advice to callers, `@implSpec` states what any implementation or override must do, and `@implNote` describes this particular implementation. They let one comment serve callers and implementers without mixing the two.

**Q: Follow-up: a teammate says "good code needs no comments at all". Do you agree?**
Partly. Good code removes the need for "what" comments, but it cannot express why a business rule exists, what units an external API uses, or why an obvious simplification is wrong. Public contracts also need documentation because callers do not read implementations. So the goal is fewer comments, not zero.

**Q: Follow-up: you find a comment that contradicts the code. Which one do you trust?**
Neither, until you check. The code is what runs, so it defines current behaviour, but the comment may record the intended behaviour and point to a bug. Check the tests, the commit history and the requirement, then fix whichever is wrong and make sure the other matches.

## Practice

You are reviewing a token-bucket rate limiter for an API gateway. The current version has no class comment, a `// refill the bucket` line above the refill code, a commented-out `ScheduledExecutorService` timer, and a `tryAcquire(long now)` whose time unit is unknown. Rewrite it with the comments a maintainer and a caller actually need, and remove the rest. Demonstrate it with capacity 3, a refill of 1 token per second, and requests at 0, 0, 0, 0, 500, 1000, 2500 and 2600 ms.

**Hint:** Callers need the unit, the return meaning and the thread-safety; maintainers need to know why refill is lazy.

<details>
<summary>Show solution</summary>

The class comment states the thread-safety contract. The constructor and `tryAcquire` Javadoc give units and meaning, including why time is passed in. The only implementation comment explains the non-obvious design choice of lazy refill, which also explains why the timer code was deleted.

```java
public class Main {
    public static void main(String[] args) {
        TokenBucket bucket = new TokenBucket(3, 1);
        long[] requestTimesMillis = {0, 0, 0, 0, 500, 1000, 2500, 2600};
        for (long t : requestTimesMillis) {
            System.out.println("t=" + t + "ms allowed=" + bucket.tryAcquire(t));
        }
    }
}

/**
 * Token-bucket rate limiter for one client.
 * Not thread-safe: callers sharing an instance across threads must synchronize.
 */
final class TokenBucket {
    private final int capacity;
    private final double tokensPerMilli;
    private double tokens;
    private long lastRefillMillis;

    /**
     * @param capacity        maximum burst size; the bucket starts full
     * @param tokensPerSecond steady refill rate, must be positive
     */
    TokenBucket(int capacity, int tokensPerSecond) {
        this.capacity = capacity;
        this.tokensPerMilli = tokensPerSecond / 1000.0;
        this.tokens = capacity;
    }

    /**
     * Takes one token if available.
     *
     * @param nowMillis current time in milliseconds; passed in rather than read from the
     *                  system clock so that tests are deterministic
     * @return {@code true} if the request may proceed, {@code false} if it must be rejected
     */
    boolean tryAcquire(long nowMillis) {
        refill(nowMillis);
        if (tokens < 1) return false;
        tokens -= 1;
        return true;
    }

    private void refill(long nowMillis) {
        // Refill lazily on each call instead of with a background timer: one bucket per
        // client could mean millions of buckets, and most are idle at any moment.
        double earned = (nowMillis - lastRefillMillis) * tokensPerMilli;
        tokens = Math.min(capacity, tokens + earned);
        lastRefillMillis = nowMillis;
    }
}
```

```output
t=0ms allowed=true
t=0ms allowed=true
t=0ms allowed=true
t=0ms allowed=false
t=500ms allowed=false
t=1000ms allowed=true
t=2500ms allowed=true
t=2600ms allowed=false
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Rule | Code says what, comments say why |
| Audiences | Javadoc for callers, `//` for maintainers, TODO for the backlog |
| Javadoc | Params with units, return, throws, thread-safety |
| Good comments | Why, contracts, warnings, references |
| Delete | Narration, dead code, journals |
| TODO | Only with a ticket or owner |
| Risk | Comments rot; stale ones are bugs |
| First resort | Rename or extract before commenting |

## Quiz

```quiz
[
  {"q": "Which comment adds the most value?", "options": ["// increment counter", "// Author: RK, 2019", "// Rate is quoted yearly but EMI compounds monthly, so convert here", "// return the result"], "answer": 2, "why": "It explains a domain reason that the code alone cannot show."},
  {"q": "What should you do with a block of commented-out old code?", "options": ["Delete it; version control keeps the history", "Keep it in case it is needed", "Move it to the top of the file", "Convert it to Javadoc"], "answer": 0, "why": "Dead code in comments confuses readers and is already preserved in version control."},
  {"q": "Which is the best @param description for annualRatePct?", "options": ["the rate", "yearly rate in percent, for example 9.0 for 9%; may be 0", "double value", "rate parameter for the method"], "answer": 1, "why": "Good Javadoc states meaning, units and allowed values."},
  {"q": "A shared RateLimiter class will be used by many request threads. What is the most important thing its class Javadoc must state?", "options": ["The author and creation date", "How many lines the class has", "The name of the private refill method", "Whether it is thread-safe"], "answer": 3, "why": "Callers cannot infer thread-safety from method signatures, so it belongs in the contract."},
  {"q": "A developer deletes the zero-rate branch in monthlyInstalment as redundant. What happens for a 0% loan with BigDecimal?", "options": ["An ArithmeticException is thrown", "The result is NaN", "The result is the principal divided by months", "The compiler rejects the code"], "answer": 0, "why": "The formula becomes zero divided by zero, and BigDecimal.divide throws ArithmeticException (Division undefined), which is why the why-comment protects that branch."}
]
```
