---
title: Why Design Patterns?
importance: Medium
minutes: 15
summary: The concrete benefits patterns bring, including shared vocabulary, safe change and testability, plus the price you pay for them.
---

> **In one line:** Design patterns are worth learning because they give teams a shared vocabulary and proven ways to keep code easy to change, as long as the flexibility they add is actually needed.

> **Analogy:** Medical terms like "fracture" or "concussion" let two doctors agree on a diagnosis and a standard treatment in seconds, and both know the usual side effects. Patterns do the same for engineers. The analogy also carries the warning: a treatment given without the illness does harm, and so does a pattern applied without the problem it treats.

A payments team starts with three methods at checkout: card, UPI and wallet. The fee logic lives in one `switch`. Then finance adds a "buy now, pay later" option with a minimum fee, marketing wants a festival discount on UPI, and a regulator requires a different card surcharge in one region. Each change edits the same method, every edit risks breaking the other branches, and the test file grows into a wall of cases for one function. Patterns exist because this story repeats everywhere, and someone has already worked out a calmer way to absorb it.

## The idea

People sometimes ask why they should learn patterns at all when they could just "write good code". The honest answer is that patterns are a compressed form of other people's experience. They do not make you a good designer on their own, but they shorten the path.

### The benefits, concretely

| Benefit | What it means in practice |
|---|---|
| Shared vocabulary | Saying "make the fee rule a Strategy" communicates a whole design in a few words, in code review or in an interview |
| Proven trade-offs | The pattern's known consequences warn you about problems before you hit them, such as Observer's hidden control flow |
| Localised change | New behaviour arrives as a new class instead of an edit to tested code, which supports the [Open/Closed Principle (OCP)](#open-closed-principle-ocp) |
| Testability | Small, focused objects behind interfaces can be tested and faked one at a time |
| Faster reading | A reader who spots a familiar shape can guess how the rest of the code behaves |
| Framework literacy | JDK I/O, collections, JDBC and dependency injection containers are built from patterns; knowing them makes those tools less magical |

> **Key insight:** The biggest benefit is not reuse of code but reuse of *thinking*. A pattern carries the problem, the solution and the consequences together, so you inherit the lessons of people who already paid for the mistakes.

### Why interviewers care

In an LLD round, the interviewer wants to see that you can spot the part of a system most likely to change and isolate it. Patterns are the quickest way to show that. When you say "pricing will vary by vehicle type, so I'll put it behind a Strategy interface", you show three things at once: you read the requirements for change, you know a standard tool, and you can name the design so the conversation moves quickly.

They also probe the reverse. Expect a follow-up like "Why not just use an if-else here?" A good answer weighs the cost of the extra types against how many variants exist and how often they change. See [When NOT to use Design Patterns](#when-not-to-use-design-patterns) for that side.

> **Interview tip:** Use the formula "force, pattern, cost": "Fee rules change per method and keep growing (force), so each rule is a Strategy (pattern); the cost is one small class per rule and lookup by key, which is fine for this many variants (cost)."

### The price

Patterns are not free. Most of them add a layer of indirection, usually an interface plus several small classes. That makes extension cheaper but makes the first reading slower, because behaviour is spread across files and decided at wiring time. A rough way to judge value: how often this part changes, multiplied by how painful each change would be without the pattern. When both are low, skip the pattern.

### Benefits are earned over time

A pattern's payoff arrives with the second, third and fourth variant. On the day you introduce it, you pay the full cost and receive almost none of the benefit. That is why experienced engineers often wait for the second or third occurrence of a variation before extracting the pattern (the "rule of three"), and why refactoring toward a pattern is usually wiser than designing it in on day one.

### Patterns as a map of frameworks

Most of what feels like magic in frameworks and in the JDK is a pattern you can name. A wrapper built with `java.lang.reflect.Proxy` adds logging or a transaction around every interface call; `java.util.AbstractList` is a template method that gives you iteration and `indexOf` once you write `get` and `size`; `java.io` streams stack as decorators. Knowing the pattern tells you what can go wrong: when a proxied object calls one of its own methods through `this`, the call never passes through the proxy, so the wrapper's logging or transaction does not run. Pattern literacy turns such surprises into expectations.

## How it works in code

First, the checkout fee logic as a single switch. Note that adding BNPL is impossible without editing `CheckoutService`.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;

// Before: fee logic for every payment method lives in one switch.
class CheckoutService {
    BigDecimal totalWithFee(String method, BigDecimal amount) {
        switch (method) {
            case "CARD":   return amount.add(amount.multiply(new BigDecimal("0.02")));
            case "UPI":    return amount;
            case "WALLET": return amount.add(BigDecimal.ONE);
            default: throw new IllegalArgumentException("Unknown method " + method);
        }
    }
}

public class Main {
    public static void main(String[] args) {
        CheckoutService c = new CheckoutService();
        BigDecimal amount = new BigDecimal("500.00");
        for (String m : new String[]{"CARD", "UPI", "WALLET"}) {
            System.out.println(m + " -> " + c.totalWithFee(m, amount).setScale(2, RoundingMode.HALF_UP));
        }
        try {
            c.totalWithFee("BNPL", amount);
        } catch (IllegalArgumentException e) {
            System.out.println("Error: " + e.getMessage());
        }
    }
}
```

```output
CARD -> 510.00
UPI -> 500.00
WALLET -> 501.00
Error: Unknown method BNPL
```

Now with the [Strategy](#strategy) pattern. Each fee rule becomes an object implementing `FeePolicy`. The checkout service looks up a policy and delegates.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.LinkedHashMap;
import java.util.Map;

// After: Strategy pattern. Each fee rule is its own object.
interface FeePolicy { BigDecimal apply(BigDecimal amount); }

class CardFee implements FeePolicy {
    public BigDecimal apply(BigDecimal a) { return a.add(a.multiply(new BigDecimal("0.02"))); }
}
class UpiFee implements FeePolicy {
    public BigDecimal apply(BigDecimal a) { return a; }
}
class WalletFee implements FeePolicy {
    public BigDecimal apply(BigDecimal a) { return a.add(BigDecimal.ONE); }
}
// Added later without touching CheckoutService:
class BnplFee implements FeePolicy {
    public BigDecimal apply(BigDecimal a) { return a.add(new BigDecimal("10.00").max(a.multiply(new BigDecimal("0.03")))); }
}

class CheckoutService {
    private final Map<String, FeePolicy> policies;
    CheckoutService(Map<String, FeePolicy> policies) { this.policies = policies; }

    BigDecimal totalWithFee(String method, BigDecimal amount) {
        FeePolicy p = policies.get(method);
        if (p == null) throw new IllegalArgumentException("Unknown method " + method);
        return p.apply(amount).setScale(2, RoundingMode.HALF_UP);
    }
}

public class Main {
    public static void main(String[] args) {
        Map<String, FeePolicy> policies = new LinkedHashMap<>();
        policies.put("CARD", new CardFee());
        policies.put("UPI", new UpiFee());
        policies.put("WALLET", new WalletFee());
        policies.put("BNPL", new BnplFee());
        CheckoutService c = new CheckoutService(policies);
        for (String m : policies.keySet()) {
            System.out.println(m + " -> " + c.totalWithFee(m, new BigDecimal("500.00")));
        }
        // Unit-testing one rule in isolation:
        System.out.println("BNPL on 100 = " + new BnplFee().apply(new BigDecimal("100.00")));
    }
}
```

```output
CARD -> 510.00
UPI -> 500.00
WALLET -> 501.00
BNPL -> 515.00
BNPL on 100 = 110.00
```

Three concrete benefits show up in the output:

1. **Change is local.** BNPL was added as one new class and one registration line. `CheckoutService` was not edited, so its existing behaviour cannot have regressed.
2. **Testing is focused.** The last line tests the BNPL rule alone, with no checkout, no map and no other methods involved.
3. **The design has a name.** A reviewer who reads `FeePolicy` and sees it injected recognises Strategy and knows where to add the next rule.

In real Java 8 code you would often express the same Strategy with lambdas, for example `policies.put("UPI", a -> a)`, because `FeePolicy` has one method and is therefore a functional interface. The pattern is the same; only the syntax shrinks. Passing the filled `Map` of policies into the `CheckoutService` constructor from `main` is Strategy wired by [Dependency Injection (DI)](#dependency-injection-di), with no container needed.

> **Watch out:** The "after" version moves the risk rather than removing it: a typo in a registration key ("UPl" instead of "UPI") now fails at runtime. Using an `enum PaymentMethod` as the map key, or an `EnumMap`, turns that mistake back into a compile error.

## Diagram

```mermaid
classDiagram
    class CheckoutService {
        -policies Map
        +totalWithFee(method, amount) double
    }
    class FeePolicy {
        <<interface>>
        +apply(amount) double
    }
    class CardFee
    class UpiFee
    class WalletFee
    class BnplFee
    CheckoutService --> FeePolicy : looks up and delegates
    FeePolicy <|.. CardFee
    FeePolicy <|.. UpiFee
    FeePolicy <|.. WalletFee
    FeePolicy <|.. BnplFee
```

`CheckoutService` knows only the `FeePolicy` interface; each fee rule, including the later `BnplFee`, is a separate class that can be added and tested on its own.

## When to use it and when not to

| Patterns pay off when | Patterns cost more than they give when |
|---|---|
| The same kind of variation has already appeared two or three times | There is one variant and no realistic second one |
| Several developers work on the code and need a shared map | It is a throwaway script or a short spike |
| A change in one branch has broken another before | The logic is tiny and stable, like a tax constant |
| You need to test rules in isolation | The extra types would outnumber the lines of real logic |
| Requirements explicitly mention plug-ins, providers or rules | You are guessing at future needs ([YAGNI (You Aren't Gonna Need It)](#yagni-you-arent-gonna-need-it)) |

In the checkout example the trade was clear: four fee rules, more coming, and a history of one branch breaking another justified four small classes. With only "card" and "UPI" and no roadmap, a two-branch `if` would have been the better design.

## Real-world usage

- **SLF4J:** its name, Simple Logging Facade for Java, states the pattern: one small API in front of interchangeable logging back ends.
- **`java.util.logging`:** a `Logger` passes each `LogRecord` to its own `Handler`s and then on to its parent logger's handlers unless `setUseParentHandlers(false)` is called, a chain-like pipeline where each link decides what to do with the record.
- **`java.lang.reflect.Proxy`:** creates an object that implements given interfaces and forwards each call to an `InvocationHandler`; knowing it is Proxy explains why a call made through `this` inside the real object skips the wrapper.
- **`java.util.AbstractList`:** fixes the skeleton of a list (iteration, `contains`, `indexOf`, `equals`, `hashCode`) while you supply only `get(int)` and `size()`, a Template Method design.
- **`java.util.concurrent.Executor`:** a `Runnable` handed to an executor is a command object, decoupling what to run from how and when it runs.

## In an LLD interview

- **Cab booking:** fare calculation by vehicle type and surge is the classic Strategy moment; the benefit to state is "a new vehicle type is a new class, tested alone".
- **Logger:** Decorator (or chain) for adding timestamps, masking and filtering lets features be combined; Singleton is often proposed but usually unnecessary if the logger is injected.
- **Vending machine:** State removes boolean-flag tangles; the benefit to name is that impossible transitions become impossible to code.

**What to say:** "Fee rules vary per payment method and new ones keep arriving, so I will put each behind a `FeePolicy` interface. That gives me three benefits: adding BNPL does not touch checkout, each rule can be unit tested alone, and anyone reading the code recognises Strategy. The cost is a few small classes and a lookup, which is justified here; with only two stable methods, I would keep an `if`."

**Red flags interviewers notice:**

- "It is best practice" as the only justification for a pattern.
- Claiming a pattern improves performance when it adds indirection.
- Patterns introduced for variations nobody mentioned.
- No ability to say what would make the pattern unnecessary.

## Common mistakes

- **Justifying a pattern with "best practice".** Fix: name a concrete pain such as a growing switch or a hard-to-test class.
- **Learning patterns as UML pictures only.** Fix: learn the problem, forces and consequences; interviewers ask why and when.
- **Applying a pattern on day one** for flexibility nobody asked for. Fix: wait for real variation, then refactor.
- **Hiding simple logic behind interfaces** so a reader opens five files to find a two-line rule. Fix: keep stable logic inline.
- **Ignoring what the language already gives you.** In Java 8, lambdas, method references, enums and default methods often deliver the same benefit with less ceremony. Fix: choose the lightest expression of the pattern.
- **Claiming a pattern "improves performance".** Fix: say it improves maintainability; only a few, like Flyweight or Object Pool, target resource use.

## Interview questions

**Q: Why should a developer learn design patterns?**
They package design experience into named, reusable solutions with known trade-offs. That speeds up both design and communication, because a single name stands for a whole arrangement of classes. They also make frameworks easier to understand since those are built from the same patterns.

**Q: How do patterns help with changing requirements?**
Many patterns isolate the part that varies behind an interface, so a new variant is added as new code rather than an edit to working code. That reduces regression risk and keeps tests focused on one rule at a time.

**Q: What is the main cost of using a design pattern?**
Indirection. You get more types, and the behaviour is decided by wiring rather than visible in one method, so the code takes longer to read and debug. The cost is worth it only when the part really varies.

**Q: The interviewer asks why you used Strategy instead of if-else. What do you say?**
I would point to the number of variants and how often they change, and say that each rule can now be added and tested without touching checkout. I would also say that with only two stable cases an if-else would be fine and I would refactor later if more arrived.

**Q: Do design patterns improve performance?**
Usually not; most add a small amount of indirection. Their goal is maintainability and clarity. A few patterns, such as Flyweight, Object Pool or a caching Proxy, are specifically about memory or resource use.

**Q: How do patterns help in team communication?**
They act as a shared vocabulary. Saying "this is a Decorator around the repository" tells a reviewer what to expect without walking through every class, and it makes design docs shorter and clearer.

**Q: What is the "rule of three" and how does it relate to patterns?**
It suggests waiting until a kind of duplication or variation appears about three times before abstracting it. By then the real shape of the variation is clear, so the pattern fits the actual need instead of a guess.

**Q: Follow-up: you wrap a service in a `java.lang.reflect.Proxy` that opens a transaction around every call. Why does a method called from another method of the same service run without a transaction?**
The transaction logic lives in the proxy's `InvocationHandler`, not in the service. A call from inside the service uses `this`, the real object, not the proxy, so the handler never sees it. Knowing the Proxy pattern makes this behaviour predictable rather than mysterious; the fix is to call through the proxy or move the inner method to another object.

**Q: Follow-up: your Strategy map is keyed by strings and someone registers "UPl" by mistake. How would you prevent it?**
Key the map by an `enum` such as `PaymentMethod`, ideally in an `EnumMap`, so an unknown key cannot compile. You can also validate at startup that every enum constant has a policy, which turns a missing registration into an immediate failure instead of a checkout-time error.

## Practice

A logging library for a payments service keeps gaining requirements: some logs must mask card numbers, some must be prefixed with a request id, and debug lines must be dropped in production. Teams want any combination of these features, and the security team wants to unit test masking on its own. Design it so each feature is added without editing the others and combinations need no new classes. Show two differently configured loggers writing the same lines.

**Hint:** Use Decorator: a `LogSink` interface, one base sink that writes, and one wrapper class per feature that holds the next sink.

<details>
<summary>Show solution</summary>

Each feature is a wrapper around another `LogSink`, so features combine in any order without new classes, and the masking wrapper can be tested with a tiny fake sink. This shows the benefits from the article in action: local change, isolated testing and a design that has a recognisable name.

```java
import java.util.*;

enum Level { DEBUG, INFO, ERROR }

interface LogSink { void write(Level level, String message); }

class ConsoleSink implements LogSink {
    private final String name;
    ConsoleSink(String name) { this.name = name; }
    public void write(Level level, String message) { System.out.println(name + " [" + level + "] " + message); }
}

class MaskCards implements LogSink {
    private final LogSink next;
    MaskCards(LogSink next) { this.next = next; }
    public void write(Level level, String message) {
        next.write(level, message.replaceAll("\\b(\\d{4})\\d{8}(\\d{4})\\b", "$1********$2"));
    }
}

class PrefixRequestId implements LogSink {
    private final LogSink next; private final String requestId;
    PrefixRequestId(LogSink next, String requestId) { this.next = next; this.requestId = requestId; }
    public void write(Level level, String message) { next.write(level, "req=" + requestId + " " + message); }
}

class MinLevel implements LogSink {
    private final LogSink next; private final Level min;
    MinLevel(LogSink next, Level min) { this.next = next; this.min = min; }
    public void write(Level level, String message) { if (level.compareTo(min) >= 0) next.write(level, message); }
}

public class Main {
    static void emit(LogSink log) {
        log.write(Level.DEBUG, "cache warm");
        log.write(Level.INFO, "charging card 4111222233334444");
        log.write(Level.ERROR, "gateway timeout");
    }
    public static void main(String[] args) {
        LogSink prod = new MinLevel(new MaskCards(new PrefixRequestId(new ConsoleSink("prod"), "r-77")), Level.INFO);
        LogSink dev = new PrefixRequestId(new ConsoleSink("dev"), "r-01");
        emit(prod);
        emit(dev);

        List<String> captured = new ArrayList<>();
        new MaskCards((lvl, msg) -> captured.add(msg)).write(Level.INFO, "card 5500111122223333 ok");
        System.out.println("Masking test: " + captured.get(0).equals("card 5500********3333 ok"));
    }
}
```

```output
prod [INFO] req=r-77 charging card 4111********4444
prod [ERROR] req=r-77 gateway timeout
dev [DEBUG] req=r-01 cache warm
dev [INFO] req=r-01 charging card 4111222233334444
dev [ERROR] req=r-01 gateway timeout
Masking test: true
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Core benefit | Shared vocabulary plus proven trade-offs |
| Change | New variant becomes new class, not an edit |
| Testing | Small objects behind interfaces test in isolation |
| Cost | Indirection: more files, slower first read |
| Value rule | Worth it when change is frequent and painful |
| Timing | Benefits grow with each variant; rule of three |
| Interview | Name the force first, then the pattern, then the cost |
| Java 8 features | Lambdas, method references and enums express patterns with less code |

## Quiz

```quiz
[
  {"q": "What is the most commonly cited cost of applying a design pattern?", "options": ["Slower compilation", "Extra indirection that makes code harder to read", "It prevents unit testing", "It forces use of inheritance"], "answer": 1, "why": "Most patterns add interfaces and classes, so behaviour is spread out and harder to trace."},
  {"q": "In the checkout example, why did adding BNPL not risk breaking card fees?", "options": ["Because card fees were cached", "Because BNPL used a different currency", "Because BNPL was a new class and CheckoutService was not edited", "Because the switch had a default branch"], "answer": 2, "why": "Strategy let the new rule arrive as new code, leaving tested code untouched."},
  {"q": "Which situation is the strongest reason to introduce a pattern?", "options": ["The same kind of variation has already appeared several times", "The class is under 20 lines", "You might need flexibility someday", "A blog post recommended it"], "answer": 0, "why": "Repeated, real variation is the evidence that the indirection will pay off."},
  {"q": "A transaction wrapper built with java.lang.reflect.Proxy does not run when one method of the real object calls another of its methods. Which pattern explains why?", "options": ["Singleton", "Builder", "Observer", "Proxy"], "answer": 3, "why": "The wrapper logic lives in the proxy; internal calls go through this, the real object, and bypass it."},
  {"q": "In the logging practice, how is a new 'add hostname' feature added?", "options": ["Edit ConsoleSink and every existing wrapper", "Write one new LogSink wrapper and include it where needed", "Subclass each existing combination", "Add a boolean flag to MaskCards"], "answer": 1, "why": "With Decorator, each feature is one wrapper that composes with all the others."}
]
```
