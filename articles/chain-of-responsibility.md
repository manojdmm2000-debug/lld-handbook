---
title: Chain of Responsibility
importance: High
minutes: 16
summary: Pass a request along a linked line of handlers so each can handle it, reject it, or forward it, without the sender knowing who acts.
---

> **In one line:** Chain of Responsibility links handlers in a sequence and sends a request to the first one; each handler either deals with it or passes it to the next, so the sender never needs to know which handler will act.

> **Analogy:** Calling customer support: the first-line agent solves what they can, escalates the rest to a specialist, who escalates to an engineer if needed. You only ever dial one number. The analogy breaks down because real agents remember who handled your last call; good chain handlers decide using only the request in front of them.

A company's expense tool routes claims for approval. A team lead can approve up to 1,000, a manager up to 10,000, a director up to 50,000, and anything above that is out of policy. Claims over 500 also need a receipt. The first version is one method with nested `if`s. Then finance adds a fraud check, a region adds a VP level, and a pilot team wants the manager step skipped. Every change edits the same method. Chain of Responsibility turns each rule into a separate handler you can reorder, add, or remove by changing how the chain is assembled.

## The idea

### Intent

Avoid coupling the sender of a request to its receiver by giving more than one object a chance to handle it. The handlers are linked; the request enters at the head and travels until someone takes responsibility. Each handler has a reference to the **next** handler and, when a request arrives, decides to:

1. **Handle it and stop** (the team lead approves 800),
2. **Reject it and stop** (no receipt),
3. or **pass it on** (too big for me).

### Problem signals

- A request may be handled by one of several objects, and which one depends on runtime data such as an amount, a severity, or a user role.
- The set or order of checks changes per deployment, tenant, or feature flag.
- You see a long `if / else if` ladder where each branch is a self-contained rule.
- Cross-cutting pre-processing (authentication, validation, logging, rate limiting) has to run before the real work, and teams want to plug steps in and out.

### Participants and roles

| Participant | Role | In the expense example |
|---|---|---|
| **Handler** (abstract) | Declares `handle()`, holds the `next` link, supplies the fallback | `Handler` |
| **Concrete handlers** | Each owns one rule or one level of authority | `ReceiptCheck`, `Approver("Manager", 10_000)` |
| **Client** | Builds the chain and sends requests to its head | `main`, or configuration |
| **Request** | The data being passed along | `Expense` |

### Variants

- **Classic (first handler wins):** the request travels until one handler takes it. Approval ladders, UI event bubbling, and support-ticket escalation work this way.
- **Pipeline (every handler may act):** each handler does its part and calls `next`, and any of them may short-circuit. HTTP filter chains and middleware work this way: authentication, logging, rate limiting, then the real handler. See [Middlewares](#middlewares) for the web-layer version.
- **Linked handlers vs a list:** handlers can hold a `next` reference (as below), or a dispatcher can loop over a `List<Handler>` and stop at the first that returns "handled". The list form makes reordering and inspection easier and avoids deep recursion; the linked form lets each handler run code *after* the rest of the chain returns, which pipelines need for timing or cleanup.
- **Explicit chain object:** the handler receives a chain parameter (for example `interface Chain { Response proceed(Request r); }`) and calls `chain.proceed(...)` to continue, so handlers do not store `next` at all and can be shared between chains. Most HTTP filter and interceptor APIs use this shape.

> **Key insight:** the value is not the linked list; it is that each rule becomes independently testable and the *composition* of rules becomes configuration. Adding a VP level should be a one-line change to chain assembly, not a code change to any handler.

### Confusable patterns

- **Chain of Responsibility vs [Decorator](#decorator):** both wrap and forward. A decorator always forwards and *adds behaviour* around the same interface; a chain handler may *stop* the request and is about deciding who handles it.
- **Chain of Responsibility vs [Observer](#observer):** an observer subject notifies every subscriber; a chain usually stops at the first handler that takes the request.
- **Chain of Responsibility vs [Command](#command):** the object travelling down the chain is often a command; the chain decides who executes or approves it.
- **Chain of Responsibility vs [Strategy](#strategy):** with Strategy the client picks exactly one algorithm up front; with a chain the request itself finds its handler at runtime by being offered to each in turn.

## How it works in code

### Before: every rule in one method

```java
final class Expense {
    private final String employee;
    private final long amount;   // whole currency units; never double for money
    private final boolean hasReceipt;
    Expense(String employee, long amount, boolean hasReceipt) {
        this.employee = employee; this.amount = amount; this.hasReceipt = hasReceipt;
    }
    String employee() { return employee; }
    long amount() { return amount; }
    boolean hasReceipt() { return hasReceipt; }
}

class ExpenseApprover {
    // One method owns every rule and every threshold.
    String approve(Expense e) {
        if (e.amount() > 500 && !e.hasReceipt()) {
            return "REJECTED: receipt required";
        }
        if (e.amount() <= 1_000) {
            return "Approved by Team Lead";
        } else if (e.amount() <= 10_000) {
            return "Approved by Manager";
        } else if (e.amount() <= 50_000) {
            return "Approved by Director";
        } else {
            return "REJECTED: over policy limit";
        }
    }
}

public class Main {
    public static void main(String[] args) {
        ExpenseApprover approver = new ExpenseApprover();
        System.out.println(approver.approve(new Expense("meera", 800, true)));
        System.out.println(approver.approve(new Expense("arun", 42_000, true)));
        System.out.println(approver.approve(new Expense("li", 900, false)));
    }
}
```

```output
Approved by Team Lead
Approved by Director
REJECTED: receipt required
```

All thresholds live together, so adding a VP level or a fraud check means editing and retesting this method. You also cannot reuse the receipt rule in another flow, and a tenant that wants to skip the manager step needs a flag threaded through the whole ladder.

### After: each rule is a handler

```java
final class Expense {
    private final String employee;
    private final long amount;   // whole currency units; never double for money
    private final boolean hasReceipt;
    Expense(String employee, long amount, boolean hasReceipt) {
        this.employee = employee; this.amount = amount; this.hasReceipt = hasReceipt;
    }
    String employee() { return employee; }
    long amount() { return amount; }
    boolean hasReceipt() { return hasReceipt; }
}

// Handler: decides to handle the request or pass it on
abstract class Handler {
    private Handler next;

    Handler then(Handler next) {   // fluent chain building
        this.next = next;
        return next;
    }

    String handle(Expense e) {
        return next == null ? "REJECTED: nobody can approve " + e.amount() : next.handle(e);
    }
}

class ReceiptCheck extends Handler {
    String handle(Expense e) {
        if (e.amount() > 500 && !e.hasReceipt()) return "REJECTED: receipt required";
        return super.handle(e);            // passes it on
    }
}

class Approver extends Handler {
    private final String role;
    private final long limit;
    Approver(String role, long limit) { this.role = role; this.limit = limit; }

    String handle(Expense e) {
        if (e.amount() <= limit) return "Approved by " + role;   // handles and stops
        System.out.println("  " + role + " (limit " + limit + ") passes it up");
        return super.handle(e);
    }
}

public class Main {
    public static void main(String[] args) {
        Handler chain = new ReceiptCheck();
        chain.then(new Approver("Team Lead", 1_000))
             .then(new Approver("Manager", 10_000))
             .then(new Approver("Director", 50_000));

        Expense[] claims = {
            new Expense("meera", 800, true),
            new Expense("arun", 42_000, true),
            new Expense("li", 900, false),
            new Expense("sam", 75_000, true)
        };
        for (Expense e : claims) {
            System.out.println(e.employee() + " " + e.amount() + ":");
            System.out.println("  => " + chain.handle(e));
        }
    }
}
```

```output
meera 800:
  => Approved by Team Lead
arun 42000:
  Team Lead (limit 1000) passes it up
  Manager (limit 10000) passes it up
  => Approved by Director
li 900:
  => REJECTED: receipt required
sam 75000:
  Team Lead (limit 1000) passes it up
  Manager (limit 10000) passes it up
  Director (limit 50000) passes it up
  => REJECTED: nobody can approve 75000
```

`ReceiptCheck` is a filter: it rejects or passes on. Each `Approver` either approves within its limit or forwards. The fallback in the base `Handler.handle` ("nobody can approve") means a request never silently disappears off the end of the chain.

To add a VP level you write nothing new; you insert `new Approver("VP", 100_000)` into the chain. To add a fraud check you write one class and place it where it belongs. The `then()` method returns the handler it was given, which is what lets the chain be built fluently.

> **Watch out:** order is part of the behaviour. If `ReceiptCheck` were placed after the team lead, an 800 claim without a receipt would be approved before the check ever ran. Assemble the chain in one place and write a test per ordering rule.

> **Interview tip:** Always say out loud what happens when no handler accepts the request. A fallback (reject, default handler, or exception) is the first thing interviewers check.

## Diagram

```mermaid
flowchart LR
    C[Client main] --> R[ReceiptCheck]
    R -->|over 500 and no receipt| X[REJECTED receipt required]
    R -->|super.handle| T[Approver Team Lead 1000]
    T -->|super.handle| M[Approver Manager 10000]
    M -->|super.handle| D[Approver Director 50000]
    D -->|super.handle, next is null| F[Handler fallback REJECTED]
    T -->|amount within limit| OK[Approved by role]
    M -->|amount within limit| OK
    D -->|amount within limit| OK
```

The request enters at `ReceiptCheck` and moves right through each `Approver` until one approves or a check rejects it; the base-class fallback at the end guarantees an answer.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| The handler is chosen by runtime data and the candidates are ordered | There is always exactly one handler; call it directly |
| Rules are independent and you want to add, remove, or reorder them | Handlers depend heavily on each other's results; a workflow with an explicit context object is clearer |
| You need request pre-processing (auth, validation, logging) as pluggable steps | Every handler must see the event regardless; that is Observer |
| Different tenants need different chains | The decision is a simple key lookup; a `Map` from key to handler is O(1) and clearer |

Trade-off in concrete terms: the ten-line ladder becomes an abstract class plus two handler classes and an assembly block. You gain reorderable, separately tested rules and per-tenant chains built from config. You lose the single place that shows the whole decision, so log which handler acted and keep assembly in one factory.

## Real-world usage

- **`ClassLoader` delegation:** `loadClass` first asks the parent loader, and only if the parent cannot find the class does the loader call its own `findClass`; the request walks up the loader chain to the bootstrap loader and the first loader that can supply the class wins.
- **Exception handling:** a thrown exception travels up the call stack, and each `try` block either catches it (handles and stops) or lets it pass to the caller, ending at the thread's `UncaughtExceptionHandler` as the terminal fallback.
- **`java.util.logging`:** a `Logger` publishes a record to its own handlers and then, while `getUseParentHandlers()` is true (the default), to its parent's handlers, up to the root logger.
- **Netty:** a `ChannelPipeline` passes inbound and outbound events through an ordered sequence of `ChannelHandler`s, each of which may forward or consume the event.

## In an LLD interview

- **ATM cash dispenser:** a chain of `NoteDispenser` handlers for 2000, 500, and 100 notes; each takes as many notes as it can and passes the remainder down. This is the textbook CoR question.
- **Logger design:** `DebugHandler -> InfoHandler -> ErrorHandler`, where each level handles records at its threshold and forwards the rest, or a pipeline of formatter, filter, and appender steps.
- **Leave or expense approval, support ticket escalation:** approvers ordered by authority with a final fallback.
- **Rate limiter or API gateway:** a pipeline of `AuthCheck`, `RateLimitCheck`, `ValidationCheck` before the controller, each able to short-circuit with an error response.

**What to say:** "Each approval rule is a handler with a link to the next. A handler either approves, rejects, or forwards, and the base class rejects if nothing is left, so no request falls off the end. The chain is assembled in one factory from configuration, which lets a tenant add a VP level or skip a step without touching handler code. Handlers only look at the request, never at each other, so each one is unit-tested alone."

**Red flags interviewers notice:**

- No terminal handler or fallback, so unhandled requests return `null` or throw `NullPointerException`.
- Handlers that check which handler ran before them.
- The chain wired in several places, or wired inside a handler.
- Using a chain where a single `Map` lookup would do.

## Common mistakes

- **No terminal handler.** If the last handler calls `next` and `next` is null, the request is dropped or throws. Fix: a base-class fallback or an explicit terminal handler.
- **Handlers that know about each other.** `Manager` should not check "did the team lead already look?". Fix: each handler relies only on the request (and an explicit context object if needed).
- **Order-dependent bugs.** A receipt check after the team lead lets small claims without receipts through. Fix: document the order and test it.
- **Building the chain in many places.** Fix: assemble it once, in a factory or DI configuration.
- **Cycles.** Linking a handler back to an earlier one causes infinite recursion. Fix: build from an ordered list, which cannot form a cycle.
- **Mutating the request carelessly.** Later handlers see modified data. Fix: keep the request immutable and accumulate results in a separate context.
- **Side effects before the decision is final.** A dispenser that removes notes while planning leaves the ATM short if a later handler rejects. Fix: plan first, then commit, as in the practice solution.

## Interview questions

**Q: What are the two styles of Chain of Responsibility?**
In the classic style a request moves along until one handler handles it, then stops, as in approval ladders. In the pipeline style every handler may do some work and pass it on, and any can short-circuit, as in HTTP filter chains. Both decouple the sender from the receivers.

**Q: How do you guarantee every request gets a response?**
Put a terminal handler at the end, or make the base class's default behaviour return a rejection when there is no next handler. Tests should cover a request that no real handler accepts.

**Q: How is this different from Decorator?**
A decorator wraps an object and always delegates, adding behaviour before or after. A chain handler can decide not to delegate, and the goal is to find the right handler or block the request. The structure is similar; the intent differs.

**Q: How would you let different customers have different approval chains?**
Keep the handlers generic and parameterised (role, limit), and build the chain from configuration per tenant. The chain-building code becomes a small factory that reads the config and links handlers in order.

**Q: Where is Chain of Responsibility used in the JDK and common libraries?**
`ClassLoader.loadClass` delegates to the parent loader before trying itself, `java.util.logging` passes records up the logger hierarchy, and exception propagation up the call stack is a built-in chain where each `try` block handles or passes on. Netty's channel pipeline routes events through ordered handlers, and most HTTP filter or interceptor APIs are pipeline-style chains.

**Q: What is the downside of the pattern?**
The flow is spread across classes, so it is harder to see why a request was approved or rejected. There is also a small cost per hop. Logging which handler acted, and keeping the assembly in one place, mitigates both.

**Q: Follow-up: in the ATM dispenser, a withdrawal fails at the last handler. How do you avoid having already removed notes?**
Split the work into two passes: a planning pass through the chain that only computes how many notes each handler would give, and a commit pass that runs only if the plan covers the full amount. This keeps the machine consistent without needing undo logic in every handler.

**Q: Follow-up: is the greedy note dispenser always correct?**
No. Greedy works for "canonical" note systems with unlimited supply, but with limited counts it can fail when a solution exists: for 600 with one 500 and three 200s, greedy takes the 500 and is stuck with 100, while three 200s would work. If that matters, the planning step needs backtracking or a small dynamic-programming search; the chain still structures the denominations.

**Q: Follow-up: a chain has 30 handlers and is on a hot path. What would you change?**
First measure; a chain of cheap checks is rarely the bottleneck. If it is, index handlers by a key so only relevant ones run, move expensive handlers later so cheap rejections short-circuit first, or replace recursion with a loop over a list. If the decision is really a lookup, a `Map` from key to handler removes the chain entirely.

## Practice

Design the cash-dispensing module of an ATM. The machine holds a limited number of 2000, 500, and 100 notes. A withdrawal should use as many large notes as possible, then smaller ones. If the amount cannot be dispensed exactly with the notes available, reject it and leave every note count unchanged. Adding a 200-note cassette later should only require a new handler in the chain.

**Hint:** Run the chain twice: a dry-run `plan` that fills a map of note counts and throws if something is left over, then a `commit` that subtracts the notes.

<details>
<summary>Show solution</summary>

Each `NoteDispenser` is a handler for one denomination. During `plan` it takes what it can and forwards the remainder; the base `CashHandler` at the end throws if anything is left. `Atm` only commits after a successful plan, so a rejected withdrawal of 4000 leaves the counts untouched. A 200 cassette is one more `then(...)` in assembly.

```java
import java.util.LinkedHashMap;
import java.util.Map;

abstract class CashHandler {
    private CashHandler next;

    CashHandler then(CashHandler next) { this.next = next; return next; }

    // Each handler adds its notes to the plan and passes the remainder on.
    void plan(int remaining, Map<Integer, Integer> plan) {
        if (next != null) {
            next.plan(remaining, plan);
        } else if (remaining != 0) {
            throw new IllegalArgumentException("cannot dispense remaining " + remaining);
        }
    }

    void commit(Map<Integer, Integer> plan) { if (next != null) next.commit(plan); }
}

class NoteDispenser extends CashHandler {
    private final int denomination;
    private int available;

    NoteDispenser(int denomination, int available) {
        this.denomination = denomination;
        this.available = available;
    }

    @Override
    void plan(int remaining, Map<Integer, Integer> plan) {
        int count = Math.min(remaining / denomination, available);
        if (count > 0) plan.put(denomination, count);
        super.plan(remaining - count * denomination, plan);
    }

    @Override
    void commit(Map<Integer, Integer> plan) {
        available -= plan.getOrDefault(denomination, 0);
        super.commit(plan);
    }

    @Override public String toString() { return denomination + "x" + available; }
}

class Atm {
    private final CashHandler head;
    Atm(CashHandler head) { this.head = head; }

    String withdraw(int amount) {
        Map<Integer, Integer> plan = new LinkedHashMap<>();
        try {
            head.plan(amount, plan);       // dry run through the whole chain
        } catch (IllegalArgumentException e) {
            return "withdraw " + amount + " REJECTED (" + e.getMessage() + ")";
        }
        head.commit(plan);                 // only now take notes out
        return "withdraw " + amount + " -> " + plan;
    }
}

public class Main {
    public static void main(String[] args) {
        NoteDispenser twoThousands = new NoteDispenser(2000, 2);
        NoteDispenser fiveHundreds = new NoteDispenser(500, 3);
        NoteDispenser hundreds = new NoteDispenser(100, 5);
        twoThousands.then(fiveHundreds).then(hundreds);
        Atm atm = new Atm(twoThousands);

        System.out.println(atm.withdraw(2700));
        System.out.println(atm.withdraw(150));
        System.out.println(atm.withdraw(4000));
        System.out.println(atm.withdraw(2300));
        System.out.println("left: " + twoThousands + ", " + fiveHundreds + ", " + hundreds);
    }
}
```

```output
withdraw 2700 -> {2000=1, 500=1, 100=2}
withdraw 150 REJECTED (cannot dispense remaining 50)
withdraw 4000 REJECTED (cannot dispense remaining 700)
withdraw 2300 -> {2000=1, 100=3}
left: 2000x0, 500x2, 100x0
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Pass a request along handlers until one handles it |
| Participants | Handler with next link, concrete handlers, client, request |
| Two styles | First-wins ladder vs pipeline of filters |
| Must have | A terminal fallback handler |
| Order | Is behaviour; build the chain in one place and test it |
| Side effects | Plan first, commit after the whole chain agrees |
| Real uses | `ClassLoader` delegation, logger hierarchy, exception propagation, Netty, HTTP filter chains |
| Vs Decorator | Chain may stop; decorator always forwards |

## Quiz

```quiz
[
  {"q": "In a classic approval chain, what happens when a handler can approve the request?", "options": ["It approves and still forwards to the next handler", "It approves and the request stops there", "It sends the request back to the client", "It notifies every other handler"], "answer": 1, "why": "In the first-wins style, handling stops at the handler that takes responsibility."},
  {"q": "Which JDK mechanism is a well-known chain of handlers?", "options": ["java.util.Comparator", "java.util.Optional", "ClassLoader parent delegation in loadClass", "java.lang.StringBuilder"], "answer": 2, "why": "Each class loader passes the request to its parent first and only defines the class itself if the parent cannot, so the first loader able to supply it wins."},
  {"q": "What is the main risk of a chain with no terminal handler?", "options": ["Requests can fall off the end without a response", "Handlers run in parallel", "The chain cannot be reordered", "It forces inheritance"], "answer": 0, "why": "Without a fallback, an unhandled request is silently dropped or causes a null reference."},
  {"q": "An 800 claim without a receipt was approved. The chain is TeamLead -> ReceiptCheck -> Manager. What is the fix?", "options": ["Raise the team lead's limit", "Make ReceiptCheck a decorator", "Notify all handlers with Observer", "Move ReceiptCheck to the head of the chain"], "answer": 3, "why": "Order is behaviour: validation filters must run before any handler that can approve and stop."},
  {"q": "How does a chain handler differ from a decorator?", "options": ["A chain handler may stop the request instead of forwarding it", "A decorator can only wrap interfaces", "Chain handlers must be stateless", "A decorator never calls the wrapped object"], "answer": 0, "why": "Decorators always delegate and add behaviour; chain handlers decide whether to forward at all."}
]
```
