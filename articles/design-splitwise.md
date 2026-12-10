---
title: Design Splitwise
importance: High
minutes: 26
summary: Model shared expenses with integer paise, pluggable split strategies that never lose a paisa, a thread-safe pairwise ledger, and a greedy debt simplifier that settles a group in at most n-1 payments.
---

> **In one line:** Splitwise tests money discipline more than class count: amounts in integer paise, split rules as interchangeable strategies whose shares always add up exactly, one atomic ledger update per expense, and a clean reduction from "who paid what" to "who pays whom".

> **Analogy:** It is the shared notebook a flat keeps on the fridge. Every receipt is written down with how it was divided, a running tally shows who is up and who is down, and at the end of the month someone works out the fewest transfers that make everyone even. The analogy breaks at the pen: two flatmates writing at the same time in a real notebook just bump elbows, while two threads writing to a shared ledger can silently lose an entry unless the update is atomic.

"Design an expense-sharing app like Splitwise. Users form groups, add expenses split equally, by exact amounts or by percentages, see who owes whom, and settle up." The shape of this problem is a **ledger**: a stream of events (expenses and payments) folded into balances, plus a pure function that turns balances into a settlement plan. The interviewer is watching three things. Do you use `double` for money (an instant red flag)? Do your split rules guarantee the shares add up to the total, including the odd paisa left by division? And can you explain why the balance update must be atomic across all participants of one expense?

## Requirements

### Clarifying questions

| Question | Assumption I will state |
|---|---|
| One currency or many? | One currency (INR), amounts in paise as `long`; multi-currency is a follow-up |
| Which split types? | Equal, exact amounts, and percentages; the design must accept more |
| Can the payer be excluded from the split? | Yes: the payer need not be a participant (paying for others) |
| Who gets the leftover paisa when a split does not divide evenly? | Deterministically the first participants in the list, one paisa each |
| Groups only, or also one-to-one expenses? | Groups; a one-to-one expense is a group of two |
| Should debts be simplified? | Yes, on demand: produce a short list of payments that settles everyone |
| Can users settle partially? | Yes, a settlement is just a payment recorded in the ledger |
| Edit or delete expenses? | Out of scope for the core; handled by recording a reversing entry (follow-up) |
| Notifications, receipts, recurring expenses? | Out of scope |
| Concurrent use? | Yes: several members may add expenses to the same group at the same time |

### Functional

- Create users and groups with a fixed member list.
- Add an expense: description, payer, amount, participants and a split strategy.
- Split strategies: equal, exact, percent. Each validates its input and returns shares that sum exactly to the amount.
- Reject expenses with non-members, non-positive amounts, percentages not adding to 100, or exact amounts not adding to the total.
- Show pairwise balances ("Asha owes Ben 1166.67") and net balances per user.
- Simplify debts into a small set of payments; record settlements.

### Non-functional

- **Exactness.** Money is never `double`. The sum of all net balances is always exactly zero.
- **Determinism.** The same inputs always give the same shares and the same settlement plan, including tie-breaking.
- **Thread safety.** Concurrent expenses on a group never lose updates or expose a half-applied expense.
- **Extensibility.** New split types without editing `Group` or `Ledger`.

### Out of scope

Authentication, persistence, currency conversion, editing history, notifications and the payment rails themselves (the app records that a payment happened; it does not move money).

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `User` | Identity, equality by id | `id()` |
| `Money` | Formatting paise for display; documents the "long paise" rule | `fmt(long)` |
| `Expense` | Immutable record: description, payer, amount, final shares | `paidBy()`, `shares()` |
| `SplitStrategy` (interface) | Turns an amount and participants into exact shares | `split(amount, participants)` |
| `EqualSplit`, `ExactSplit`, `PercentSplit` | One splitting rule each, with its own validation and rounding | `split(...)` |
| `Ledger` | Pairwise "who owes whom" balances; atomic updates; net view | `record`, `recordPayment`, `netBalances`, `pairwiseDebts` |
| `DebtSimplifier` | Pure function from net balances to a list of payments | `simplify(net)` |
| `Payment` | Immutable "from pays to amount" | fields `from`, `to`, `amount` |
| `Group` | Membership checks, runs the strategy, double-checks the sum, records into its ledger | `addExpense`, `settle`, `ledger()` |

**Relationships.** `Group` *composes* its `Ledger` and its expense list: a group's balances have no meaning outside that group, and deleting the group deletes them. `Group` *aggregates* `User` objects: users exist independently and can belong to several groups. `Expense` is *associated* with its payer and participants but owns its own copy of the share map, so later changes cannot rewrite history. `Group` only *depends* on `SplitStrategy`: a strategy is passed into `addExpense`, used once and not stored. `DebtSimplifier` depends on nothing but a map of numbers, which makes it the easiest class in the system to test. See [Composition](#composition) and [Aggregation](#aggregation).

> **Key insight:** Store money as `long` paise and make every split strategy responsible for distributing the remainder. `1000.00 / 3` is 333.333..., which no currency can pay; in paise it is 33333 remainder 1, and deciding who gets that one paisa is part of the business rule, not a rounding accident.

## Class diagram

```mermaid
classDiagram
    class Group {
        -String name
        -Set~User~ members
        -Ledger ledger
        -List~Expense~ expenses
        ~addExpense(String desc, User paidBy, long amount, List~User~ participants, SplitStrategy strategy) Expense
        ~settle(User from, User to, long amount) void
        ~ledger() Ledger
    }
    class SplitStrategy {
        <<interface>>
        +split(long amount, List~User~ participants) Map~User,Long~
    }
    class EqualSplit {
        +split(long amount, List~User~ participants) Map~User,Long~
    }
    class ExactSplit {
        -Map~User,Long~ exact
        +split(long amount, List~User~ participants) Map~User,Long~
    }
    class PercentSplit {
        -Map~User,Integer~ percents
        +split(long amount, List~User~ participants) Map~User,Long~
    }
    class Ledger {
        -Map~User,Map~User,Long~~ owes
        ~record(Expense e) void
        ~recordPayment(Payment p) void
        ~netBalances() Map~User,Long~
        ~pairwiseDebts() List~String~
    }
    class Expense {
        -String description
        -User paidBy
        -long amount
        -Map~User,Long~ shares
    }
    class DebtSimplifier {
        ~simplify(Map~User,Long~ net) List~Payment~
    }
    class Payment {
        ~User from
        ~User to
        ~long amount
    }
    class User {
        -String id
    }
    class Money {
        ~fmt(long paise) String$
    }
    Group *-- Ledger
    Group *-- Expense
    Group o-- User
    Group ..> SplitStrategy : uses
    SplitStrategy <|.. EqualSplit
    SplitStrategy <|.. ExactSplit
    SplitStrategy <|.. PercentSplit
    Ledger ..> Expense : records
    Ledger ..> Payment : records
    DebtSimplifier ..> Payment : creates
    Expense --> User
```

## Patterns and why

**Strategy for splitting (`SplitStrategy` with `EqualSplit`, `ExactSplit`, `PercentSplit`).** The three rules compute the same kind of result (a map of exact shares) in different ways and need different inputs. Each strategy carries its own parameters in its constructor, so the interface stays one method: `split(amount, participants)`. `Group.addExpense` never switches on a "split type" enum; adding a share-based or itemised split is a new class. This is the Open/Closed Principle, and it keeps each rounding rule in exactly one place (Single Responsibility). See [Strategy](#strategy).

**Ledger as the single writer of balances (`Ledger`).** Every balance change, whether from an expense or a settlement, goes through `Ledger.record` or `Ledger.recordPayment`, and both are `synchronized` on the ledger. One class owns the invariant "the pairwise map is anti-symmetric and the nets sum to zero", which is encapsulation used for correctness, not just for style. See [Encapsulation](#encapsulation).

**Pure-function service (`DebtSimplifier`).** Simplification reads a snapshot of net balances and returns a list of `Payment` values. It holds no state and touches no ledger, so it can run on any thread, be unit-tested with literal maps, and be swapped (greedy today, an exact optimiser tomorrow) behind the same method.

**Defence in depth.** `Group.addExpense` re-adds the shares from any strategy and rejects the expense if they miss the amount, so a buggy new strategy cannot corrupt the books ([Fail Fast Principle](#fail-fast-principle)).

**Pattern deliberately not used: Observer for balance updates.** It is tempting to have every `Expense` notify listeners that then update balances. That splits one financial transaction across several independent callbacks, so a failure in one listener leaves the books half-updated. The balance update stays a direct, atomic call to the ledger. Observer is fine *after* the ledger commit, for notifications that are allowed to fail.

> **Interview tip:** Say "paise as `long`" in the first two minutes, before anyone asks. It signals you have handled money before, and it saves you from rewriting every class later when the interviewer asks for a split that does not divide evenly.

## Key flow

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Group
    participant S as SplitStrategy
    participant L as Ledger
    participant D as DebtSimplifier
    C->>G: addExpense("Dinner", Asha, 100000, [Asha, Ben, Chen], EqualSplit)
    G->>G: validate amount and membership
    G->>S: split(100000, participants)
    S-->>G: Asha 33334, Ben 33333, Chen 33333
    G->>G: verify shares sum to 100000
    G->>L: record(expense) under lock
    L->>L: Ben owes Asha 33333, Chen owes Asha 33333
    G-->>C: Expense
    C->>L: netBalances()
    L-->>C: snapshot of nets
    C->>D: simplify(nets)
    D-->>C: list of Payment
    C->>G: settle(from, to, amount) per payment
```

The group checks membership, asks the strategy object for shares, verifies the sum and builds an immutable `Expense`. Only then does it call `Ledger.record`, which, under one lock, adds a debt from each non-payer participant to the payer. The payer's own share is simply not a debt. Simplification is a separate, read-only step: take a consistent snapshot of net balances, compute payments, and record each payment back through the ledger when it actually happens.

## Code

The scenario is a four-person trip. Dinner is split equally among three (note who gets the extra paisa), the hotel by exact amounts, and a cab by percentages with an awkward total of 1200.99. Two expenses are rejected: percentages that add to 90 and a payer who is not in the group. Then the program shows pairwise debts, net balances, a simplified plan and the state after settling.

```java
import java.util.AbstractMap.SimpleEntry;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;
import java.util.Set;
import java.util.TreeMap;

// ---- Model ----
final class User {
    private final String id;
    User(String id) { this.id = id; }
    String id() { return id; }
    @Override public boolean equals(Object o) { return o instanceof User && ((User) o).id.equals(id); }
    @Override public int hashCode() { return id.hashCode(); }
    @Override public String toString() { return id; }
}

final class Money {
    private Money() {}
    /** Amounts are long paise: 1 rupee = 100 paise. Never double. */
    static String fmt(long paise) {
        String sign = paise < 0 ? "-" : "";
        long abs = Math.abs(paise);
        return sign + abs / 100 + "." + String.format("%02d", abs % 100);
    }
}

final class Expense {
    private final String description;
    private final User paidBy;
    private final long amount;
    private final Map<User, Long> shares;
    Expense(String description, User paidBy, long amount, Map<User, Long> shares) {
        this.description = description; this.paidBy = paidBy; this.amount = amount;
        this.shares = Collections.unmodifiableMap(new LinkedHashMap<>(shares));
    }
    User paidBy() { return paidBy; }
    Map<User, Long> shares() { return shares; }
    @Override public String toString() {
        StringBuilder sb = new StringBuilder(description + " " + Money.fmt(amount) + " paid by " + paidBy + " ->");
        for (Map.Entry<User, Long> e : shares.entrySet()) sb.append(' ').append(e.getKey()).append('=').append(Money.fmt(e.getValue()));
        return sb.toString();
    }
}

final class Payment {
    final User from, to;
    final long amount;
    Payment(User from, User to, long amount) { this.from = from; this.to = to; this.amount = amount; }
    @Override public String toString() { return from + " pays " + to + " " + Money.fmt(amount); }
}

// ---- Split strategies ----
interface SplitStrategy {
    /** Returns each participant's share; the shares must add up to amount exactly. */
    Map<User, Long> split(long amount, List<User> participants);
}

class EqualSplit implements SplitStrategy {
    public Map<User, Long> split(long amount, List<User> participants) {
        long base = amount / participants.size(), remainder = amount % participants.size();
        Map<User, Long> shares = new LinkedHashMap<>();
        for (int i = 0; i < participants.size(); i++) {
            shares.put(participants.get(i), base + (i < remainder ? 1 : 0)); // first in list get the spare paise
        }
        return shares;
    }
}

class ExactSplit implements SplitStrategy {
    private final Map<User, Long> exact;
    ExactSplit(Map<User, Long> exact) { this.exact = new LinkedHashMap<>(exact); }
    public Map<User, Long> split(long amount, List<User> participants) {
        long sum = 0;
        for (long v : exact.values()) sum += v;
        if (sum != amount) throw new IllegalArgumentException("exact shares add to " + Money.fmt(sum) + ", not " + Money.fmt(amount));
        if (!exact.keySet().equals(new LinkedHashSet<>(participants))) throw new IllegalArgumentException("exact shares must name every participant");
        return new LinkedHashMap<>(exact);
    }
}

class PercentSplit implements SplitStrategy {
    private final Map<User, Integer> percents;
    PercentSplit(Map<User, Integer> percents) { this.percents = new LinkedHashMap<>(percents); }
    public Map<User, Long> split(long amount, List<User> participants) {
        int total = 0;
        for (int p : percents.values()) total += p;
        if (total != 100) throw new IllegalArgumentException("percentages add to " + total + ", not 100");
        if (!percents.keySet().equals(new LinkedHashSet<>(participants))) throw new IllegalArgumentException("percentages must name every participant");
        Map<User, Long> shares = new LinkedHashMap<>();
        long assigned = 0;
        for (User u : participants) {
            long share = amount * percents.get(u) / 100;   // floor
            shares.put(u, share);
            assigned += share;
        }
        for (int i = 0; assigned < amount; i++, assigned++) { // leftover paise, one each, in list order
            User u = participants.get(i % participants.size());
            shares.put(u, shares.get(u) + 1);
        }
        return shares;
    }
}

// ---- Ledger: pairwise balances, one lock for the whole update ----
class Ledger {
    // owes.get(a).get(b) > 0 means a owes b that many paise; always kept anti-symmetric
    private final Map<User, Map<User, Long>> owes = new TreeMap<>((x, y) -> x.id().compareTo(y.id()));

    synchronized void record(Expense e) {
        for (Map.Entry<User, Long> s : e.shares().entrySet()) {
            if (!s.getKey().equals(e.paidBy())) add(s.getKey(), e.paidBy(), s.getValue());
        }
    }

    synchronized void recordPayment(Payment p) { add(p.to, p.from, p.amount); }

    private void add(User debtor, User creditor, long amount) {
        row(debtor).merge(creditor, amount, Long::sum);
        row(creditor).merge(debtor, -amount, Long::sum);
    }

    private Map<User, Long> row(User u) {
        return owes.computeIfAbsent(u, k -> new TreeMap<>((x, y) -> x.id().compareTo(y.id())));
    }

    /** Net position per user: positive = others owe them. */
    synchronized Map<User, Long> netBalances() {
        Map<User, Long> net = new LinkedHashMap<>();
        for (Map.Entry<User, Map<User, Long>> r : owes.entrySet()) {
            long sum = 0;
            for (long v : r.getValue().values()) sum -= v;
            net.put(r.getKey(), sum);
        }
        return net;
    }

    synchronized List<String> pairwiseDebts() {
        List<String> lines = new ArrayList<>();
        for (Map.Entry<User, Map<User, Long>> r : owes.entrySet())
            for (Map.Entry<User, Long> c : r.getValue().entrySet())
                if (c.getValue() > 0) lines.add(r.getKey() + " owes " + c.getKey() + " " + Money.fmt(c.getValue()));
        return lines;
    }
}

// ---- Debt simplification: greedy netting ----
class DebtSimplifier {
    List<Payment> simplify(Map<User, Long> net) {
        PriorityQueue<Map.Entry<User, Long>> creditors = new PriorityQueue<>(DebtSimplifier::biggestFirst);
        PriorityQueue<Map.Entry<User, Long>> debtors = new PriorityQueue<>(DebtSimplifier::biggestFirst);
        for (Map.Entry<User, Long> e : net.entrySet()) {
            if (e.getValue() > 0) creditors.add(new SimpleEntry<>(e.getKey(), e.getValue()));
            if (e.getValue() < 0) debtors.add(new SimpleEntry<>(e.getKey(), -e.getValue()));
        }
        List<Payment> payments = new ArrayList<>();
        while (!creditors.isEmpty()) {
            Map.Entry<User, Long> c = creditors.poll(), d = debtors.poll();
            long amt = Math.min(c.getValue(), d.getValue());
            payments.add(new Payment(d.getKey(), c.getKey(), amt));
            if (c.getValue() > amt) creditors.add(new SimpleEntry<>(c.getKey(), c.getValue() - amt));
            if (d.getValue() > amt) debtors.add(new SimpleEntry<>(d.getKey(), d.getValue() - amt));
        }
        return payments;
    }
    private static int biggestFirst(Map.Entry<User, Long> a, Map.Entry<User, Long> b) {
        int byAmount = Long.compare(b.getValue(), a.getValue());
        return byAmount != 0 ? byAmount : a.getKey().id().compareTo(b.getKey().id()); // deterministic ties
    }
}

// ---- Group: the entry point that validates and records ----
class Group {
    private final String name;
    private final Set<User> members;
    private final Ledger ledger = new Ledger();
    private final List<Expense> expenses = Collections.synchronizedList(new ArrayList<Expense>());

    Group(String name, List<User> members) {
        this.name = name;
        this.members = Collections.unmodifiableSet(new LinkedHashSet<>(members));
    }

    Expense addExpense(String desc, User paidBy, long amount, List<User> participants, SplitStrategy strategy) {
        if (amount <= 0) throw new IllegalArgumentException("amount must be positive");
        if (participants.isEmpty()) throw new IllegalArgumentException("an expense needs at least one participant");
        if (!members.contains(paidBy) || !members.containsAll(participants))
            throw new IllegalArgumentException("everyone must be a member of " + name);
        Map<User, Long> shares = strategy.split(amount, participants);
        long sum = 0;
        for (long v : shares.values()) sum += v;
        if (sum != amount) throw new IllegalStateException("strategy lost paise: " + sum + " != " + amount);
        Expense e = new Expense(desc, paidBy, amount, shares);
        ledger.record(e);
        expenses.add(e);
        return e;
    }

    void settle(User from, User to, long amount) { ledger.recordPayment(new Payment(from, to, amount)); }
    Ledger ledger() { return ledger; }
}

public class Main {
    static void tryAdd(Group g, String desc, User payer, long amt, List<User> who, SplitStrategy s) {
        try {
            System.out.println("Added  " + g.addExpense(desc, payer, amt, who, s));
        } catch (RuntimeException e) {
            System.out.println("Reject " + desc + ": " + e.getMessage());
        }
    }

    public static void main(String[] args) {
        User asha = new User("Asha"), ben = new User("Ben"), chen = new User("Chen"), dev = new User("Dev");
        User eve = new User("Eve");
        Group goa = new Group("Goa trip", Arrays.asList(asha, ben, chen, dev));
        List<User> all = Arrays.asList(asha, ben, chen, dev);

        tryAdd(goa, "Dinner", asha, 100000, Arrays.asList(asha, ben, chen), new EqualSplit());

        Map<User, Long> hotel = new LinkedHashMap<>();
        hotel.put(asha, 150000L); hotel.put(ben, 150000L); hotel.put(chen, 100000L); hotel.put(dev, 100000L);
        tryAdd(goa, "Hotel", ben, 500000, all, new ExactSplit(hotel));

        Map<User, Integer> cab = new LinkedHashMap<>();
        cab.put(chen, 50); cab.put(dev, 30); cab.put(asha, 20);
        tryAdd(goa, "Cab", chen, 120099, Arrays.asList(chen, dev, asha), new PercentSplit(cab));

        Map<User, Integer> bad = new LinkedHashMap<>();
        bad.put(asha, 50); bad.put(ben, 40);
        tryAdd(goa, "Snacks", dev, 30000, Arrays.asList(asha, ben), new PercentSplit(bad));
        tryAdd(goa, "Boat", eve, 80000, Arrays.asList(eve, asha), new EqualSplit());

        System.out.println("-- pairwise --");
        for (String line : goa.ledger().pairwiseDebts()) System.out.println(line);
        System.out.println("-- net --");
        long check = 0;
        for (Map.Entry<User, Long> e : goa.ledger().netBalances().entrySet()) {
            System.out.println(e.getKey() + " " + Money.fmt(e.getValue()));
            check += e.getValue();
        }
        System.out.println("sum of nets = " + check);
        System.out.println("-- simplified --");
        List<Payment> plan = new DebtSimplifier().simplify(goa.ledger().netBalances());
        for (Payment p : plan) System.out.println(p);

        for (Payment p : plan) goa.settle(p.from, p.to, p.amount);
        System.out.println("-- after settling --");
        System.out.println("net balances: " + goa.ledger().netBalances().values());
    }
}
```

```output
Added  Dinner 1000.00 paid by Asha -> Asha=333.34 Ben=333.33 Chen=333.33
Added  Hotel 5000.00 paid by Ben -> Asha=1500.00 Ben=1500.00 Chen=1000.00 Dev=1000.00
Added  Cab 1200.99 paid by Chen -> Chen=600.50 Dev=360.30 Asha=240.19
Reject Snacks: percentages add to 90, not 100
Reject Boat: everyone must be a member of Goa trip
-- pairwise --
Asha owes Ben 1166.67
Chen owes Asha 93.14
Chen owes Ben 1000.00
Dev owes Ben 1000.00
Dev owes Chen 360.30
-- net --
Asha -1073.53
Ben 3166.67
Chen -732.84
Dev -1360.30
sum of nets = 0
-- simplified --
Dev pays Ben 1360.30
Asha pays Ben 1073.53
Chen pays Ben 732.84
-- after settling --
net balances: [0, 0, 0, 0]
```

Five pairwise debts collapse into three payments, all to Ben, because only net positions matter for settling. The cab split shows the remainder rule: 50/30/20 of 120099 paise gives 60049 + 36029 + 24019 = 120097 after flooring, and the two leftover paise go one each to Chen and Dev, the first two participants in the list.

> **Watch out:** After settling with a simplified plan, the *pairwise* view no longer reads as "nobody owes anybody": Dev paid Ben the money he owed Chen, so the pairwise map shows offsetting entries even though every net is zero. Real apps show the simplified or net view to users for exactly this reason. Decide which view is the source of truth and say so.

## Concurrency and edge cases

The contention point is the **ledger update**. One expense touches several balances (every participant's row and the payer's row). If two threads add expenses to the same group without coordination, two problems appear: lost updates (two `merge` calls on a plain `HashMap` race, or worse, corrupt the map), and torn reads (a reader sees Ben's debit from an expense but not the matching credit to Asha, so the nets no longer sum to zero). The design makes `record`, `recordPayment` and the snapshot methods `synchronized` on the `Ledger`, so each expense is applied as one atomic unit and every read sees a consistent state (see [Thread Safety](#thread-safety)).

Why not just use a `ConcurrentHashMap` and `merge`? Each individual `merge` would be atomic, but the *expense* would not: a reader could still observe the ledger between two merges of the same expense. Atomicity has to match the business transaction, not the data structure call. One lock per group is simple and fast enough, because groups are small and contention is per group, never global.

The demo below runs four threads, each adding 10,000 equal-split expenses of 10.01 to a shared ledger, and checks the invariant at the end. It produces the same output on every run.

```java
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

class Ledger {
    private final Map<String, Long> net = new LinkedHashMap<>();

    Ledger(String... users) { for (String u : users) net.put(u, 0L); }

    /** One expense touches several balances; the lock makes the whole update atomic. */
    synchronized void record(String payer, long amount, String[] participants) {
        long base = amount / participants.length, rem = amount % participants.length;
        net.merge(payer, amount, Long::sum);
        for (int i = 0; i < participants.length; i++) {
            net.merge(participants[i], -(base + (i < rem ? 1 : 0)), Long::sum);
        }
    }

    synchronized Map<String, Long> snapshot() { return new LinkedHashMap<>(net); }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        String[] users = { "Asha", "Ben", "Chen", "Dev" };
        Ledger ledger = new Ledger(users);
        int perThread = 10_000;
        ExecutorService pool = Executors.newFixedThreadPool(users.length);
        CountDownLatch start = new CountDownLatch(1);

        for (String payer : users) {
            pool.submit(() -> {
                start.await();                       // all threads begin together
                for (int i = 0; i < perThread; i++) ledger.record(payer, 1001, users);
                return null;
            });
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(10, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");

        long sum = 0;
        List<String> lines = new ArrayList<>();
        for (Map.Entry<String, Long> e : ledger.snapshot().entrySet()) {
            lines.add(e.getKey() + "=" + e.getValue());
            sum += e.getValue();
        }
        System.out.println("expenses recorded: " + perThread * users.length);
        System.out.println("net balances: " + lines);
        System.out.println("sum of nets: " + sum + (sum == 0 ? " (books balance)" : " (LOST UPDATES)"));
    }
}
```

```output
expenses recorded: 40000
net balances: [Asha=-30000, Ben=10000, Chen=10000, Dev=10000]
sum of nets: 0 (books balance)
```

The invariant holds (nets sum to zero, no lost updates), and the result also exposes a fairness issue worth raising yourself: the remainder paisa always goes to the first participant, so after 40,000 expenses Asha has absorbed 400.00 more in shares than each of the others (a net of -300.00 against +100.00 each). "Deterministic" is not the same as "fair". Rotating the remainder by expense number, or assigning it to the payer, keeps determinism and removes the bias.

Edge cases:

- A total that does not divide evenly (1000.00 among 3): remainder paise assigned deterministically, sum verified.
- Percentages that add to 99 or 101, percentages or exact amounts that do not name exactly the participants, or exact amounts that miss the total: rejected by the strategy.
- A payer who is not a participant: allowed; every participant owes the payer their full share.
- A participant or payer outside the group: rejected before any split runs.
- Zero or negative amounts: rejected; refunds are modelled as a reversing expense, not a negative one.
- Debts in both directions between two users: netted automatically because the pairwise map is anti-symmetric.
- Ties in the simplifier (two creditors owed the same amount): broken by user id so the plan is reproducible.
- Overflow: `long` paise covers about 92 quadrillion rupees, but percentage maths multiplies first (`amount * percent`), so reject absurd amounts at the boundary.

## Follow-ups interviewers ask

**1. "Add a split by shares, like 2:1:1."** A new `ShareSplit` strategy. `Group`, `Ledger` and `DebtSimplifier` do not change. This is the Practice exercise.

**2. "Notify people when an expense involving them is added."** Add an `ExpenseListener` interface and let `Group` call listeners *after* the ledger commit. The ledger stays the only writer of balances:

```java
interface ExpenseListener {
    void onExpenseAdded(Expense e);
}

// inside Group.addExpense, after ledger.record(e) and expenses.add(e):
for (ExpenseListener l : listeners) {
    try {
        l.onExpenseAdded(e);
    } catch (RuntimeException ex) {
        // a failed notification must not undo a committed expense; log and continue
    }
}
```

`SplitStrategy` and `Ledger` are untouched; this is [Observer](#observer) used where failure is acceptable.

**3. "Support multiple currencies."** Make the ledger key balances by `(user, currency)` and add a `Money` value object with amount and currency. Simplification runs per currency unless the product wants conversion, in which case conversion happens at a recorded rate when settling. Strategies keep working in minor units of the expense's currency.

**4. "Allow editing or deleting an expense."** Never mutate history. Record a reversing entry (the same shares with the sign flipped) and, for an edit, a new expense. The ledger's `record` method is reused; an audit trail comes for free.

**5. "Minimise the number of transactions exactly."** The greedy simplifier settles n people in at most n-1 payments but is not always minimal. The exact minimum requires finding subgroups whose balances sum to zero, which is NP-hard in general; for small groups a search over subsets is acceptable. Because `DebtSimplifier` is a pure function, the better algorithm is a drop-in replacement.

**6. "Scale to millions of users."** Balances become database rows updated in one transaction per expense; the per-group lock becomes a row lock or a version check. Domain classes and strategies stay the same.

## Common mistakes

- **Using `double` or `float` for money.** Fix: `long` minor units (paise, cents); format only at the edge.
- **Rounding each share and hoping it adds up.** Fix: floor the shares, then distribute the leftover units by a stated, deterministic rule, and verify the sum.
- **A `switch (splitType)` inside `addExpense`.** Fix: a `SplitStrategy` per rule, passed in as an object with its own parameters.
- **Updating balances one map entry at a time without a lock (or with only a concurrent map).** Fix: make one expense one atomic ledger operation.
- **Storing balances inside `User`.** Fix: balances belong to a group's ledger; a user in three groups has three independent positions.
- **Simplifying by mutating the stored balances.** Fix: simplification is a read-only function over a snapshot; payments are recorded only when they happen.
- **Non-deterministic simplification (iterating a `HashMap`).** Fix: tie-break by a stable key so the same balances always give the same plan.

## Interview questions

**Q: Why store money as `long` paise rather than `double` or `BigDecimal`?**
`double` cannot represent most decimal fractions exactly, so `0.1 + 0.2` is not `0.3` and errors accumulate across thousands of expenses. `long` minor units are exact, fast and easy to sum. `BigDecimal` is also exact and fine, but heavier and easy to misuse with the wrong rounding mode; for one two-decimal currency, `long` is simpler.

**Q: How do you handle 100.00 split three ways?**
10000 paise divided by 3 is 3333 with remainder 1. Give everyone 3333 and the one leftover paisa to a deterministically chosen participant (here the first in the list). The strategy guarantees the shares sum to 10000, and `Group` double-checks it.

**Q: Why are split types a Strategy and not an enum with a switch?**
Each rule needs different inputs (nothing, a map of amounts, a map of percentages) and different validation, and new rules appear often (shares, itemised, adjustments). A strategy object carries its own parameters and logic, so the group code is closed to modification. An enum with a switch would grow every time and mix unrelated validation in one method.

**Q: What exactly does the ledger store?**
A pairwise map where `owes[a][b]` is how much `a` owes `b`, kept anti-symmetric (`owes[b][a]` is its negative). An expense adds a debt from each non-payer participant to the payer. A user's net balance is minus the sum of their row: positive means the group owes them money. The sum of all nets is always zero, which is the invariant to test.

**Q: How does the debt simplifier work?**
It computes net balances, puts creditors and debtors into two max-heaps, and repeatedly matches the largest creditor with the largest debtor for the smaller of the two amounts. Each step settles at least one person fully, so n people need at most n-1 payments. Ties are broken by user id for reproducibility.

**Q: Is greedy simplification optimal?**
Not always. It never needs more than n-1 payments, but sometimes a group splits into independent subgroups that each net to zero, and settling them separately needs fewer payments. Finding the true minimum is NP-hard in general, so greedy is the standard practical answer; mention the subset-search option for small groups.

**Q: Follow-up: two members add expenses to the same group at the same moment. What can go wrong and how does your design prevent it?**
Without coordination, concurrent updates to the same balances can be lost, and a reader can see half of one expense applied, breaking the zero-sum invariant. `Ledger.record` is `synchronized`, so each expense is applied atomically and snapshots are consistent. Locks are per group's ledger, so different groups never contend.

**Q: Follow-up: would `ConcurrentHashMap.merge` alone be enough?**
No. Each `merge` is atomic, but an expense needs several merges to be atomic *together*. A reader could see the debtor's entry updated and the creditor's not yet. The unit of atomicity must be the business transaction, so you either lock around the whole update or apply it as one transaction in a database.

**Q: Follow-up: how would you support editing an expense?**
Treat the ledger as append-only. Record a reversal of the original shares and then the corrected expense, both through the same `record` method. Balances come out right, history is auditable, and concurrent readers never see a half-edited expense.

## Practice

Add a **share-based split**: participants pay in proportion to integer weights, such as 2:1:1 for a couple and two singles. Shares must add up exactly to the total. Leftover paise go to the participants with the largest discarded fractions (ties to the earlier participant), at most one paisa each. Reject a participant with no weight or a non-positive weight.

**Hint:** Compute `amount * weight / totalWeight` with integer division and keep `amount * weight % totalWeight` as the fractional part to rank leftovers.

<details>
<summary>Show solution</summary>

`ShareSplit` is one more `SplitStrategy`. It floors each share, records each participant's remainder, then hands out the leftover paise one at a time to the largest remainders, marking each recipient so nobody gets two. This "largest remainder" rule is fairer than "first in the list" and still fully deterministic. Nothing else in the design changes.

```java
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

interface SplitStrategy {
    Map<String, Long> split(long amount, List<String> participants);
}

/** Split by integer weights, e.g. 2:1:1. Leftover paise go to the largest fractional parts. */
class ShareSplit implements SplitStrategy {
    private final Map<String, Integer> weights;
    ShareSplit(Map<String, Integer> weights) { this.weights = new LinkedHashMap<>(weights); }

    public Map<String, Long> split(long amount, List<String> participants) {
        long totalWeight = 0;
        for (String p : participants) {
            Integer w = weights.get(p);
            if (w == null || w <= 0) throw new IllegalArgumentException("missing or non-positive weight for " + p);
            totalWeight += w;
        }
        Map<String, Long> shares = new LinkedHashMap<>();
        Map<String, Long> fraction = new LinkedHashMap<>();
        long assigned = 0;
        for (String p : participants) {
            long numerator = amount * weights.get(p);
            shares.put(p, numerator / totalWeight);          // floor
            fraction.put(p, numerator % totalWeight);        // what was cut off
            assigned += numerator / totalWeight;
        }
        while (assigned < amount) {                          // at most participants.size() - 1 rounds
            String best = null;
            for (String p : participants) {
                if (best == null || fraction.get(p) > fraction.get(best)) best = p; // ties: earlier in list
            }
            shares.put(best, shares.get(best) + 1);
            fraction.put(best, -1L);                         // each person gets at most one extra paisa
            assigned++;
        }
        return shares;
    }
}

public class Main {
    static String fmt(long paise) { return paise / 100 + "." + String.format("%02d", paise % 100); }

    public static void main(String[] args) {
        Map<String, Integer> w = new LinkedHashMap<>();
        w.put("Asha", 2); w.put("Ben", 1); w.put("Chen", 1);
        List<String> who = Arrays.asList("Asha", "Ben", "Chen");

        for (long amount : new long[] { 100000, 100001, 100003 }) {
            Map<String, Long> s = new ShareSplit(w).split(amount, who);
            long sum = 0;
            StringBuilder line = new StringBuilder(fmt(amount) + " ->");
            for (Map.Entry<String, Long> e : s.entrySet()) {
                line.append(' ').append(e.getKey()).append('=').append(fmt(e.getValue()));
                sum += e.getValue();
            }
            System.out.println(line + "  (sum ok: " + (sum == amount) + ")");
        }
        try {
            new ShareSplit(w).split(5000, Arrays.asList("Asha", "Dev"));
        } catch (IllegalArgumentException e) {
            System.out.println("Rejected: " + e.getMessage());
        }
    }
}
```

```output
1000.00 -> Asha=500.00 Ben=250.00 Chen=250.00  (sum ok: true)
1000.01 -> Asha=500.01 Ben=250.00 Chen=250.00  (sum ok: true)
1000.03 -> Asha=500.01 Ben=250.01 Chen=250.01  (sum ok: true)
Rejected: missing or non-positive weight for Dev
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Money | `long` paise; never `double`; format only for display |
| Splits | `SplitStrategy` per rule; parameters in the constructor; shares must sum exactly |
| Rounding | Floor, then distribute leftover units by a stated deterministic rule |
| Ledger | Pairwise anti-symmetric map; nets sum to zero |
| Atomicity | One expense equals one atomic ledger update; lock per group |
| Simplify | Greedy max-creditor vs max-debtor; at most n-1 payments; not always minimal |
| Determinism | Stable tie-breaks and ordered maps so plans are reproducible |
| History | Append-only; edits are reversal plus new expense |

## Quiz

```quiz
[
  {"q": "What is the best representation for amounts in a single-currency Splitwise?", "options": ["double rupees", "float rupees", "long paise", "String"], "answer": 2, "why": "Integer minor units are exact and cheap; floating point cannot represent most decimal amounts exactly."},
  {"q": "1000.00 is split equally among 3 people. Which result is correct?", "options": ["333.33 each, 0.01 is dropped", "333.34, 333.33, 333.33 with the extra paisa given by a deterministic rule", "333.333 each", "Reject the expense"], "answer": 1, "why": "Shares must sum exactly to the total, so the leftover paisa is assigned by a stated deterministic rule."},
  {"q": "Why is ConcurrentHashMap.merge on each balance not enough to make adding an expense thread-safe?", "options": ["merge is not atomic", "ConcurrentHashMap cannot hold Long values", "It is enough; no further locking is needed", "The expense touches several balances that must change together, so readers can see a half-applied expense"], "answer": 3, "why": "Atomicity must cover the whole business transaction, not each individual map call."},
  {"q": "A group of 5 has non-zero net balances for everyone. At most how many payments does the greedy simplifier produce?", "options": ["4", "5", "10", "20"], "answer": 0, "why": "Each greedy step fully settles at least one person, and the last two settle together, so n people need at most n-1 payments."},
  {"q": "Where should split-type-specific inputs such as percentages live?", "options": ["In a switch inside Group.addExpense", "In the strategy object's constructor, e.g. new PercentSplit(map)", "In the User class", "In the Ledger"], "answer": 1, "why": "Each strategy carries its own parameters and validation, keeping the interface to one method and Group closed to modification."}
]
```
