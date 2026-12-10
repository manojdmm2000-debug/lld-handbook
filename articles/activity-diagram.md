---
title: Activity Diagram
importance: Medium
minutes: 18
summary: How activity diagrams model workflows with actions, guarded decisions, merges, fork/join and swimlanes, and how each maps to Java code.
---

> **In one line:** An activity diagram is a flowchart of a process: the actions performed, the guarded decisions that pick one path, and the fork and join bars where work splits into parallel paths and comes back together.

> **Analogy:** Think of the laminated "what to do" card taped next to a hospital triage desk: check breathing, then bleeding, then pain level, and at each question follow exactly one arrow. When a patient is admitted, the nurse pages the doctor and books a bed at the same time, and only when both are done does the patient move. The analogy breaks down in one place: the card never says which person does each step, and an activity diagram can, if you add swimlanes.

A member walks up to a library desk with a copy of "Dune". Before the librarian can issue it, the system has to check that the membership is active, that there are no unpaid fines, that the member is under the borrowing limit, and that a copy is actually available. If none is available, it places a hold instead. Once a copy is issued, printing the receipt and setting the due date can happen at the same time. That is a workflow with four decisions and one parallel split, and the order of the checks is a business rule that someone must agree on. An activity diagram is the cheapest way to get that agreement before the rules are buried in nested `if` statements.

## The idea

Activity diagrams describe *flow of control* through a process. Unlike a [sequence diagram](#sequence-diagram), they do not care which object does each step unless you add swimlanes. Unlike a [state diagram](#state-diagram), they track a process moving through steps rather than one object moving through states. They are the UML member most like a classic flowchart, but with proper notation for concurrency.

| Element | Notation | Meaning | Code shape |
|---|---|---|---|
| Initial node | Filled black circle | Where the flow starts | Method entry |
| Action | Rounded rectangle | One step of work | A statement or method call |
| Decision | Diamond with one input, several guarded outputs | Branch on a condition | `if`, `switch`, guard clause |
| Merge | Diamond with several inputs, one output | Alternative branches rejoin | Code after the `if` |
| Fork | Thick bar, one input, several outputs | Start parallel work | `executor.submit`, `CompletableFuture.supplyAsync` |
| Join | Thick bar, several inputs, one output | Wait for all parallel work | `future.get()`, `allOf(...).join()` |
| Activity final | Bullseye | The whole activity ends | `return` from the workflow method |
| Flow final | Circle with an X | Only this path ends; others continue | A parallel task that finishes without affecting the rest |
| Swimlane (partition) | Vertical or horizontal band | Who performs the actions inside it | Which class or service owns the step |

### Tokens: how to read one precisely

UML 2 gives activity diagrams a token-flow meaning, borrowed from Petri nets. Imagine a single token placed on the initial node. An action runs when a token arrives and passes it on when done. A decision sends the token down exactly one edge. A fork copies the token, one per outgoing edge. A join waits until a token has arrived on *every* incoming edge, then emits one. A merge passes on whichever token arrives, without waiting.

This explains two bugs interviewers love to spot. A join after a decision waits for a token that never comes, because only one branch ran: the flow deadlocks. A merge after a fork lets the flow continue as soon as the first parallel branch finishes.

> **Key insight:** A diamond means "or", a bar means "and". Pair every decision with a merge and every fork with a join. If you can say which pairing each node belongs to, the diagram is well formed.

### Guards

Every outgoing edge of a decision carries a guard in square brackets, such as `[fine > 0]` and `[no fine]`. Guards on one decision must be mutually exclusive and together cover every case. `[else]` is allowed as a catch-all. If guards overlap or leave a gap, you have found a requirements hole: what happens when a member has a fine *and* no copy is available? The diagram forces you to decide which check comes first, and that decision changes behaviour.

### Decision order is a design decision

The order of checks decides which rule wins when several fail. It affects cost: cheap in-memory checks should come before a database lookup. It also affects side effects: placing a hold is a write, and it should not happen for a member who would be rejected for an unpaid fine.

### Swimlanes

Partitions split the diagram into lanes, one per actor or component: Member, Desk, Inventory, Notification. Every edge that crosses a lane is a hand-off: a call to another class, a queue message, or a human waiting. Lanes are a rough responsibility map and a good bridge to [identifying entities](#identifying-entities).

### Other elements you may be asked about

Object nodes show data passed between actions, send and receive signal actions model events such as "wait for payment callback", interruptible regions model cancellation, and time events (an hourglass) model waits such as "after 15 minutes, release the seat hold".

> **Interview tip:** You rarely need anything beyond actions, decisions, fork/join and swimlanes in an interview. Know the other elements well enough to name them, but do not spend whiteboard time on them.

## How it works in code

First, the version written without drawing the flow. The checks are nested in whatever order they occurred to the developer, and availability is checked before fines.

```java
import java.util.*;

final class Member {
    private final String id;
    private final boolean active;
    private final int booksOut, fineDue;
    Member(String id, boolean active, int booksOut, int fineDue) {
        this.id = id; this.active = active; this.booksOut = booksOut; this.fineDue = fineDue;
    }
    String id() { return id; }
    boolean active() { return active; }
    int booksOut() { return booksOut; }
    int fineDue() { return fineDue; }
}

class LibraryDesk {
    private static final int LIMIT = 3;
    private final Map<String, Integer> copies = new HashMap<>();
    { copies.put("Dune", 1); copies.put("Emma", 0); }
    private final List<String> holds = new ArrayList<>();

    String checkout(Member m, String title) {
        if (m.active()) {
            if (copies.getOrDefault(title, 0) > 0) {
                if (m.fineDue() == 0) {
                    if (m.booksOut() < LIMIT) {
                        copies.merge(title, -1, Integer::sum);
                        return "ISSUED " + title;
                    } else return "REJECT: limit reached";
                } else return "REJECT: pay fine of " + m.fineDue();
            } else {
                holds.add(m.id() + ":" + title);
                return "HOLD placed for " + title;
            }
        }
        return "REJECT: membership expired";
    }
    List<String> holds() { return holds; }
}

public class Main {
    public static void main(String[] args) {
        LibraryDesk desk = new LibraryDesk();
        System.out.println(desk.checkout(new Member("m1", true, 0, 0), "Dune"));
        System.out.println(desk.checkout(new Member("m4", true, 0, 40), "Emma"));
        System.out.println(desk.checkout(new Member("m3", true, 3, 0), "Emma"));
        System.out.println("Holds: " + desk.holds());
    }
}
```

```output
ISSUED Dune
HOLD placed for Emma
HOLD placed for Emma
Holds: [m4:Emma, m3:Emma]
```

Member `m4` owes a fine and `m3` is at the borrowing limit, yet both got a hold. The bug is not in any single line; it is in the order of the branches, which is invisible in four levels of nesting. Drawn as a diagram, the "copy available?" diamond sitting above "fine due?" is obvious at a glance.

The fixed version follows the agreed diagram exactly. Each decision becomes a guard clause (an early return), the "no copy" branch places a hold only after every eligibility rule passed, and the fork/join after issuing becomes two tasks submitted to an executor and then awaited.

```java
import java.util.*;
import java.util.concurrent.*;

final class Member {
    private final String id;
    private final boolean active;
    private final int booksOut, fineDue;
    Member(String id, boolean active, int booksOut, int fineDue) {
        this.id = id; this.active = active; this.booksOut = booksOut; this.fineDue = fineDue;
    }
    String id() { return id; }
    boolean active() { return active; }
    int booksOut() { return booksOut; }
    int fineDue() { return fineDue; }
}

class LibraryDesk {
    private static final int LIMIT = 3;
    private final Map<String, Integer> copies = new HashMap<>();
    { copies.put("Dune", 1); copies.put("Emma", 0); }
    private final List<String> holds = new ArrayList<>();

    String checkout(Member m, String title) throws Exception {
        if (!m.active()) return "REJECT: membership expired";            // decision 1
        if (m.fineDue() > 0) return "REJECT: pay fine of " + m.fineDue(); // decision 2
        if (m.booksOut() >= LIMIT) return "REJECT: limit reached";       // decision 3
        if (copies.getOrDefault(title, 0) == 0) {                         // decision 4
            holds.add(m.id() + ":" + title);
            return "HOLD placed for " + title;
        }
        copies.merge(title, -1, Integer::sum);                            // issue copy
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {                                                             // fork
            Future<String> receipt = pool.submit(() -> printReceipt(title));
            Future<String> due = pool.submit(() -> setDueDate(14));
            return "ISSUED: " + receipt.get() + ", " + due.get();        // join
        } finally {
            pool.shutdown();
        }
    }
    private String printReceipt(String title) { return "receipt for " + title; }
    private String setDueDate(int days) { return "due in " + days + " days"; }
    List<String> holds() { return holds; }
}

public class Main {
    public static void main(String[] args) throws Exception {
        LibraryDesk desk = new LibraryDesk();
        System.out.println(desk.checkout(new Member("m1", true, 0, 0), "Dune"));
        System.out.println(desk.checkout(new Member("m2", true, 1, 0), "Emma"));
        System.out.println(desk.checkout(new Member("m3", true, 3, 0), "Emma"));
        System.out.println(desk.checkout(new Member("m4", true, 0, 40), "Emma"));
        System.out.println(desk.checkout(new Member("m5", false, 0, 0), "Dune"));
        System.out.println("Holds: " + desk.holds());
    }
}
```

```output
ISSUED: receipt for Dune, due in 14 days
HOLD placed for Emma
REJECT: limit reached
REJECT: pay fine of 40
REJECT: membership expired
Holds: [m2:Emma]
```

Each test member exercises a different outgoing edge, which is a good habit: one test per edge of each decision gives branch coverage straight from the picture. Calling `get()` on both futures is the join: each call blocks until its branch has finished. The `finally` block calls `shutdown()` so the pool's threads end once the work is done; in Java 8 an `ExecutorService` is not `AutoCloseable`, so this explicit shutdown is required, otherwise the non-daemon worker threads keep the JVM alive. The output is deterministic because the two results are combined in a fixed order after both finish, not printed from inside the threads.

> **Watch out:** A fork is a promise that the branches are independent. `printReceipt` and `setDueDate` share no mutable state, so running them in parallel is safe. If both branches wrote to the same `Map`, the diagram would need a note about the lock, and the code would need `ConcurrentHashMap` or synchronisation.

## Diagram

```mermaid
flowchart TD
    Start((start)) --> A{member active?}
    A -- no --> R[reject with reason]
    A -- yes --> B{fineDue > 0?}
    B -- yes --> R
    B -- no --> C{booksOut >= LIMIT?}
    C -- yes --> R
    C -- no --> D{copy available?}
    D -- no --> H[place hold]
    D -- yes --> I[issue copy]
    I --> F[fork]
    F --> P1[printReceipt]
    F --> P2[setDueDate]
    P1 --> J[join]
    P2 --> J
    J --> End((end))
```

The flowchart shows the four guarded decisions in the same order as `checkout`, the three rejection edges sharing one action, and the fork into `printReceipt` and `setDueDate` with a join before the end. Mermaid flowcharts have no native fork bar, so the fork and join are drawn as labelled nodes; on a whiteboard, draw them as thick black bars.

## When to use it and when not to

| Good fit | Poor fit |
|---|---|
| Business workflows with many rules: checkout, loan approval, refunds, KYC | Interactions where the question is which object calls which (use a sequence diagram) |
| Agreeing on validation order and early exits before coding | One object with a long lifecycle, such as an order going PLACED to DELIVERED (use a state diagram) |
| Showing where parallelism is safe and where it rejoins | Flows of two or three steps; just say them aloud |
| Talking with non-technical stakeholders, who read flowcharts naturally | Class structure; activity diagrams show no classes or fields |

Trade-off: activity diagrams are easy to read but slide toward pseudocode. Past about a dozen nodes, split the workflow into sub-activities (a box labelled "see Refund flow").

## Real-world usage

- **Workflow engines** use the same concepts under other names. BPMN, used by engines such as Camunda and Flowable, has exclusive gateways (decision/merge) and parallel gateways (fork/join), which map one to one onto activity diagram nodes.
- **AWS Step Functions** state machines have a `Choice` state for branching and a `Parallel` state that runs branches concurrently and waits for all of them, exactly a fork plus join.
- **The JDK's fork/join framework** maps directly onto fork and join bars: a `RecursiveTask` calls `fork()` on subtasks, which a `ForkJoinPool` may run in parallel, and `join()` waits for each result before combining them.
- **CI pipelines** are activity diagrams in YAML: in GitHub Actions, jobs run in parallel by default and a job with `needs: [build, test]` acts as a join.
- **Diagram tools:** PlantUML has dedicated activity syntax (`start`, `:action;`, `if (...) then`, `fork` / `fork again` / `end fork`, and `|Lane|` for swimlanes). Mermaid offers only flowcharts, without fork bars or partitions. draw.io, Visual Paradigm and Enterprise Architect support full UML activity notation.
- **In Java code**, the join bar is usually `CompletableFuture.allOf(...).join()` or `invokeAll` on an `ExecutorService`.

## In an LLD interview

Activity diagrams appear less often than class or sequence diagrams, but they are the right tool whenever the interviewer's question is about rules and order.

- **ATM:** the withdrawal flow is a chain of decisions (card valid, PIN correct with retry loop, balance sufficient, machine has cash) ending in "dispense cash" and "print receipt". The decision order lives in a `WithdrawalService` or in the ATM's state handlers.
- **Food delivery checkout:** validate cart, check restaurant open, apply coupon, then fork into "charge payment" and "reserve delivery slot", joined before "confirm order". The fork tells the interviewer you have thought about latency.
- **Hotel or movie booking:** "hold seats, take payment, confirm or release" with a time event that releases the hold after N minutes. The diagram is where the timeout first becomes visible.

**What to say:** "Before coding checkout, let me sketch the flow so we agree on rule order. I will check the cheap eligibility rules first, then availability, because placing a hold is a side effect and should only happen for eligible users. After the copy is issued, receipt and due date are independent, so I show them as a fork with a join; in code that is two futures. Every edge out of a decision is a test case."

**Red flags interviewers notice:**

- Using a diamond for work that should run in parallel, or a fork bar for an either/or choice.
- A join placed after a decision, which would deadlock under token semantics.
- Spending ten minutes on a beautiful activity diagram before any classes exist; it should take two minutes.
- Guards that do not cover every case, so a member with two problems has no defined outcome.

## Common mistakes

- **Diamond for parallel work.** A diamond is a choice. Use a fork bar and a matching join for concurrent branches.
- **Overlapping or gappy guards** such as `[fine > 0]` and `[fine < 100]`. Make each decision's guards mutually exclusive and exhaustive, or add `[else]`.
- **Missing join.** Without it, nobody knows whether the activity ends before parallel branches finish. Add the join, or use a flow final on branches that are genuinely fire-and-forget.
- **Forking branches that share mutable state.** Either make them independent or note the lock on the diagram and use a thread-safe structure in code.
- **Every line of code as an action.** Actions should be business steps like "Check fine", not "Increment counter". Collapse low-level detail.
- **Mixing states and actions.** "Issued" is a state of a copy; "Issue copy" is an action. Keep states for state diagrams.
- **Side effects before validation**, as in the "before" code above. Draw writes as late as possible and check the diagram for writes on paths that later reject.

## Interview questions

**Q: What is the difference between a decision node and a fork node?**
A decision node sends control down exactly one outgoing path based on guards, like an `if`. A fork node sends control down every outgoing path at the same time, starting concurrent work. Decisions pair with merges; forks pair with joins.

**Q: What is the difference between a merge and a join?**
A merge passes on any single incoming flow without waiting, so it rejoins alternative branches. A join waits until every incoming flow has arrived, so it synchronises parallel branches. Confusing them either deadlocks the flow or lets it continue before parallel work finishes.

**Q: When would you choose an activity diagram over a sequence diagram?**
When the interesting part is the order of business rules and branches, not the collaboration between objects. A loan approval with eight checks is clearer as an activity diagram. A booking that crosses four services with requests and responses is clearer as a sequence diagram.

**Q: How does an activity diagram translate to code?**
Actions become statements or method calls, decisions become guard clauses or `switch` blocks, merges are the code after a branch, and fork/join becomes concurrent tasks that are awaited, for example with `CompletableFuture.allOf(...).join()`. Swimlanes suggest which class owns each step.

**Q: What are swimlanes for?**
They partition actions by who performs them, such as a person, a department or a service. In design they show responsibility boundaries and hand-offs, which is where integration bugs, retries and coupling tend to hide.

**Q: How can you use an activity diagram to plan tests?**
Each outgoing edge of each decision is a test case, and each fork deserves a test that checks the joined result. The library example uses five members to hit five distinct paths, which gives full branch coverage of `checkout`.

**Q: What is the difference between an activity final node and a flow final node?**
An activity final (bullseye) ends the whole activity, including any other branches still running. A flow final (circle with an X) ends only the path that reaches it, so other parallel branches carry on. Use a flow final for a fire-and-forget branch such as "log analytics event".

**Q: Follow-up: the interviewer says checkout must also send an SMS, but SMS is slow and can fail. How does your diagram change?**
SMS should not block the join, because a failed SMS should not fail checkout. Draw it as a separate branch from the fork ending in a flow final, or as a send-signal action to a notification queue. In code that is publishing an event or submitting a task whose future the workflow does not wait on, with its own retry policy.

**Q: Follow-up: two members ask for the last copy of "Dune" at the same moment. Where does the diagram hide this problem?**
The diagram shows "copy available?" and "issue copy" as separate steps, which is a check-then-act sequence. Two runs can both see one copy and both issue it. Fix it by making check and decrement one atomic step, for example a synchronised method, an atomic `compute` on a `ConcurrentHashMap`, or a conditional database update, and mark the region on the diagram.

## Practice

Draw the activity diagram for a food-delivery refund request, then implement it. A customer asks for a refund. If the order is older than 24 hours, reject. If the amount is 200 or less, auto-approve; otherwise an agent reviews it and approves or rejects. On approval, credit the customer's wallet and notify the restaurant in parallel, then join and close the ticket. Use swimlane-friendly method names and make the Java follow the diagram order exactly.

**Hint:** two decisions in sequence, one of them leading to a nested review decision, then a fork/join built from `CompletableFuture.allOf`.

<details>
<summary>Show solution</summary>

The age check comes first because it is cheap and rejects outright. The amount check routes to auto-approval or review, and both approval paths merge before the fork. The two parallel actions are independent, so they can run concurrently, and the ticket is closed only after the join.

```mermaid
flowchart TD
    S((start)) --> A{ageHours > 24?}
    A -- yes --> X[reject]
    A -- no --> B{amount <= 200?}
    B -- yes --> M[approve]
    B -- no --> R{agentReview approves?}
    R -- no --> X
    R -- yes --> M
    M --> F[fork]
    F --> W[creditWallet]
    F --> N[notifyRestaurant]
    W --> J[join]
    N --> J
    J --> C[closeTicket]
```

```java
import java.util.concurrent.CompletableFuture;
import java.util.function.Predicate;

final class RefundRequest {
    private final String orderId;
    private final int amount, ageHours;
    RefundRequest(String orderId, int amount, int ageHours) {
        this.orderId = orderId; this.amount = amount; this.ageHours = ageHours;
    }
    String orderId() { return orderId; }
    int amount() { return amount; }
    int ageHours() { return ageHours; }
}

class RefundWorkflow {
    private final Predicate<RefundRequest> agentReview;
    RefundWorkflow(Predicate<RefundRequest> agentReview) { this.agentReview = agentReview; }

    String process(RefundRequest r) {
        if (r.ageHours() > 24) return r.orderId() + ": rejected (too old)";
        boolean approved = r.amount() <= 200 || agentReview.test(r);
        if (!approved) return r.orderId() + ": rejected by agent";
        CompletableFuture<String> wallet = CompletableFuture.supplyAsync(() -> creditWallet(r));
        CompletableFuture<String> notice = CompletableFuture.supplyAsync(() -> notifyRestaurant(r));
        CompletableFuture.allOf(wallet, notice).join();
        return closeTicket(r, wallet.join(), notice.join());
    }
    private String creditWallet(RefundRequest r) { return "wallet +" + r.amount(); }
    private String notifyRestaurant(RefundRequest r) { return "restaurant notified"; }
    private String closeTicket(RefundRequest r, String w, String n) {
        return r.orderId() + ": closed [" + w + ", " + n + "]";
    }
}

public class Main {
    public static void main(String[] args) {
        RefundWorkflow flow = new RefundWorkflow(r -> r.amount() <= 1000);
        System.out.println(flow.process(new RefundRequest("O1", 150, 2)));
        System.out.println(flow.process(new RefundRequest("O2", 800, 5)));
        System.out.println(flow.process(new RefundRequest("O3", 1500, 5)));
        System.out.println(flow.process(new RefundRequest("O4", 90, 30)));
    }
}
```

```output
O1: closed [wallet +150, restaurant notified]
O2: closed [wallet +800, restaurant notified]
O3: rejected by agent
O4: rejected (too old)
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Purpose | Flow of a process: actions, choices, parallelism |
| Decision vs fork | Diamond means one path; bar means all paths |
| Merge vs join | Merge passes any one flow; join waits for all |
| Guards | Mutually exclusive and exhaustive, `[else]` allowed |
| Finals | Activity final ends everything; flow final ends one path |
| Swimlanes | Show who owns each action and where hand-offs happen |
| In code | Guard clauses for decisions; futures and `allOf` for fork/join |
| Size | Around a dozen nodes; beyond that it is pseudocode |

## Quiz

```quiz
[
  {"q": "Which node starts concurrent paths in an activity diagram?", "options": ["Decision", "Merge", "Fork", "Activity final"], "answer": 2, "why": "A fork bar sends control down every outgoing edge at once."},
  {"q": "A decision has guards [amount > 1000] and [amount < 500]. What is wrong?", "options": ["Guards leave a gap for amounts 500 to 1000", "Nothing", "Decisions cannot have guards", "It should be a fork"], "answer": 0, "why": "Guards on one decision must cover every case; 500 to 1000 has no path."},
  {"q": "A designer places a join bar right after the two branches of an if/else decision. What happens?", "options": ["The flow continues after the first branch finishes", "The flow waits forever, because only one branch ever produces a token", "Both branches run in parallel", "Nothing, join and merge are interchangeable"], "answer": 1, "why": "A join waits for all incoming flows, but a decision only activates one of them."},
  {"q": "In the library checkout, why is the fine check placed before the availability check?", "options": ["Fines are stored in a faster database", "UML requires financial checks first", "Availability cannot be checked for members with fines", "Placing a hold is a side effect that should only happen for eligible members"], "answer": 3, "why": "Checking eligibility first prevents writing a hold for someone who would be rejected anyway."},
  {"q": "A checkout flow sends an analytics event that must never delay or fail the order. How is that branch best ended?", "options": ["With an activity final node", "With a merge", "With a flow final node", "With a decision"], "answer": 2, "why": "A flow final ends only that branch, leaving the main flow and the join unaffected."}
]
```
