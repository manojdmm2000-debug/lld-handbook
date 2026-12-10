---
title: Identifying Relationships
importance: High
minutes: 19
summary: How to choose dependency, association, aggregation, composition or inheritance for each entity pair, with direction and multiplicity, using Splitwise.
---

> **In one line:** Identifying relationships means deciding, for each pair of entities, whether and how they are connected: who holds a reference to whom, who owns whose lifetime, how many are involved, and whether one is a kind of the other.

> **Analogy:** Think of a company org chart versus a phone book. The org chart says who reports to whom and what disappears if a department closes (its desks and budgets, not its people). The phone book only says who can reach whom. Relationships in code carry both kinds of information, ownership and reachability, and the mistake is to draw everything as ownership when most links are only "has the number of".

You are designing an expense-sharing app like Splitwise. Three flatmates split groceries equally and the internet bill by exact amounts. You already have the entities: User, Group, Expense, a share per person, and a balance calculator. Now the real questions start. If a group is deleted, do its users disappear? Obviously not. Its expenses? Probably yes. Should an expense know its group, or only the group know its expenses? Is an equal split a different class from an exact split, or the same class with a flag? Each choice affects deletion, memory leaks, testability and how hard the next feature will be.

## The idea

After [identifying entities](#identifying-entities), take each pair that interacts and ask four questions: what kind of link, which direction, what multiplicity, and is-a or has-a. This is step three of [how to approach LLD problems](#how-to-approach-lld-problems), and the answers become your class diagram.

### 1. What kind of link is it?

| Question to ask | If yes | Strength | Java shape |
|---|---|---|---|
| Does A only use B during one call? | [Dependency](#dependency) | weakest | parameter, local variable, return type |
| Does A keep a reference to B? | [Association](#association) | weak | field |
| Does A group Bs that exist independently and may be shared? | [Aggregation](#aggregation) | medium | collection of objects passed in |
| Does A create B, and B makes no sense without A? | [Composition](#composition) | strong | A creates B; B's lifetime ends with A |
| Is A a kind of B, substitutable everywhere? | Inheritance or [realization](#realization) | strongest coupling | `extends` or `implements` |

Prefer the weakest relationship that satisfies the requirements. Every stronger link adds coupling: more things that must change, be tested and be deleted together.

> **Key insight:** Aggregation and plain association look identical in Java: both are fields. The difference is a statement about lifetime and sharing that matters for deletion rules, cascade settings and who may mutate the object. Say it out loud, because the code alone will not show it.

### 2. Which direction?

Default to one-way navigation. `Expense` holds its `paidBy` user, but `User` does not need a list of every expense ever. Bidirectional links double the bookkeeping, since both sides must be updated together, and the forgotten side is a classic bug. They also keep objects reachable longer than intended, which is how listener lists and caches leak memory. Add the reverse direction only when a frequent query needs it, and even then a repository lookup or an id field is often lighter.

### 3. What multiplicity?

Write numbers on both ends: a group has `1..*` members; an expense has `1..*` shares; a share belongs to exactly one expense; an order has `0..1` delivery agents until one is assigned. Multiplicity turns directly into code: a `List` or a single field, nullable or not, and what the constructor must validate. A `0..1` is an `Optional` or a nullable field with a state check; a `1..*` is a check that the collection is not empty.

### 4. Inheritance or composition?

Use inheritance only for a true "is-a" where the subtype can stand in for the parent everywhere ([Liskov](#liskov-substitution-principle-lsp)) and the type never changes at runtime. Equal and exact splits are genuinely different algorithms for the same job, so an interface with two implementations (realization) fits. "Premium user" is not a subclass of `User` if a user can upgrade; that is a field or a composed `Plan`. See [inheritance vs composition](#inheritance-vs-composition-when-to-use-what).

> **Watch out:** Composition is a promise that nobody else holds the part. If `group.add(expense)` accepts an `Expense` the caller built, the caller can keep a reference and mutate it after the group "owns" it. Have the owner create its parts (`group.addExpense(...)`) or copy defensively.

### Applying it to Splitwise

| Pair | Decision | Reason |
|---|---|---|
| Group to User | Aggregation, `1..*` | Users exist on their own and can be in many groups |
| Group to Expense | Composition, `*` | An expense is created in a group and is meaningless without it |
| Expense to User (paidBy) | Association, `1` | The expense must remember who paid but does not own the user |
| Expense to Share | Composition, `1..*` | Shares are computed with the expense and never shared |
| Share to User | Association, `1` | Each share names whose it is |
| EqualSplit, ExactSplit to SplitRule | Realization | Interchangeable algorithms behind one interface |
| Group to SplitRule | Dependency | Used once while creating an expense; not stored |
| BalanceSheet to Group | Dependency | Reads a group to compute balances; stores nothing |

Notice the last two. The split rule is needed only to compute shares, so it is a parameter, not a field. That keeps `Expense` free of algorithm objects and means old expenses never change if a rule implementation changes.

## How it works in code

### Before: everything bidirectional, remainder dropped

```java
import java.util.*;

// Every link bidirectional, split by plain integer division.
class User {
    final String name;
    final List<Group> groups = new ArrayList<>();      // reverse link "just in case"
    User(String name) { this.name = name; }
}

class Group {
    final List<User> members = new ArrayList<>();
    final Map<User, Long> balance = new LinkedHashMap<>();       // paise
    void join(User u) { members.add(u); u.groups.add(this); balance.put(u, 0L); }
    void leave(User u) { members.remove(u); }          // forgot the other side
    void addEqualExpense(User paidBy, long amount) {
        for (User u : members) balance.merge(u, -amount / members.size(), Long::sum);   // remainder lost
        balance.merge(paidBy, amount, Long::sum);
    }
}

public class Main {
    public static void main(String[] args) {
        User anu = new User("Anu"), bala = new User("Bala"), chen = new User("Chen");
        Group flat = new Group();
        flat.join(anu); flat.join(bala); flat.join(chen);
        flat.addEqualExpense(anu, 10000);              // 100.00 in paise
        long sum = flat.balance.values().stream().mapToLong(Long::longValue).sum();
        System.out.println("Balances " + flat.balance.values() + " sum to " + sum);
        flat.leave(chen);
        System.out.println("Chen left, but Chen.groups still has " + chen.groups.size() + " group");
    }
}
```

```output
Balances [6667, -3333, -3333] sum to 1
Chen left, but Chen.groups still has 1 group
```

Two relationship mistakes, two visible bugs. The balances of an equal three-way split do not sum to zero: 10000 paise divided by 3 is 3333 with 1 paisa left over, and plain integer division silently drops that paisa, so "settle up" will never fully settle. And `leave` updated only one side of the bidirectional link, so Chen still believes she is in the group. The reverse link (`User.groups`) was never needed, and the leftover paisa needed an explicit owner.

### After: weakest links, owner creates parts, money in minor units

```java
import java.math.BigDecimal;
import java.util.*;
import java.util.stream.Collectors;

final class User {                                       // shared, lives outside any group
    private final String name;
    User(String name) { this.name = name; }
    String name() { return name; }
    @Override public boolean equals(Object o) { return o instanceof User && ((User) o).name.equals(name); }
    @Override public int hashCode() { return name.hashCode(); }
}

final class Share {                                      // immutable part of one expense
    private final User user;
    private final long amount;
    Share(User user, long amount) { this.user = user; this.amount = amount; }
    User user() { return user; }
    long amount() { return amount; }
}

interface SplitRule { List<Share> split(long total, List<User> people); }

class EqualSplit implements SplitRule {
    public List<Share> split(long total, List<User> people) {
        long base = total / people.size(), remainder = total % people.size();
        List<Share> shares = new ArrayList<>();
        for (int i = 0; i < people.size(); i++)               // first `remainder` people pay 1 more
            shares.add(new Share(people.get(i), base + (i < remainder ? 1 : 0)));
        return shares;
    }
}

class ExactSplit implements SplitRule {
    private final Map<User, Long> amounts;
    ExactSplit(Map<User, Long> amounts) { this.amounts = amounts; }
    public List<Share> split(long total, List<User> people) {
        long sum = people.stream().mapToLong(u -> amounts.getOrDefault(u, 0L)).sum();
        if (sum != total) throw new IllegalArgumentException("exact shares sum to " + sum + ", not " + total);
        return people.stream().map(u -> new Share(u, amounts.getOrDefault(u, 0L))).collect(Collectors.toList());
    }
}

class Expense {                                          // composed by Group, composes Shares
    private final String note;
    private final User paidBy;                           // association
    private final long amount;                           // minor units (paise)
    private final List<Share> shares;
    Expense(String note, User paidBy, long amount, List<Share> shares) {
        this.note = note; this.paidBy = paidBy; this.amount = amount; this.shares = Collections.unmodifiableList(new ArrayList<>(shares));
    }
    User paidBy() { return paidBy; }
    long amount() { return amount; }
    List<Share> shares() { return shares; }
}

class Group {
    private final String name;
    private final Set<User> members = new LinkedHashSet<>();     // aggregation
    private final List<Expense> expenses = new ArrayList<>();    // composition
    Group(String name, List<User> members) { this.name = name; this.members.addAll(members); }
    Set<User> members() { return Collections.unmodifiableSet(members); }
    List<Expense> expenses() { return Collections.unmodifiableList(expenses); }

    // The owner creates its parts, so no caller holds a reference to an Expense it can mutate.
    void addExpense(String note, User paidBy, long amount, List<User> people, SplitRule rule) {
        if (!members.contains(paidBy) || !members.containsAll(people))
            throw new IllegalArgumentException("not a member of " + name);
        expenses.add(new Expense(note, paidBy, amount, rule.split(amount, people)));
    }
}

class BalanceSheet {                                     // dependency: reads a Group, stores nothing
    static Map<User, Long> net(Group group) {
        Map<User, Long> net = new LinkedHashMap<>();
        group.members().forEach(u -> net.put(u, 0L));
        for (Expense e : group.expenses()) {
            net.merge(e.paidBy(), e.amount(), Long::sum);
            for (Share s : e.shares()) net.merge(s.user(), -s.amount(), Long::sum);
        }
        return net;
    }
}

public class Main {
    public static void main(String[] args) {
        User anu = new User("Anu"), bala = new User("Bala"), chen = new User("Chen");
        List<User> all = Arrays.asList(anu, bala, chen);
        Group flat = new Group("Flat 4B", all);
        flat.addExpense("Groceries", anu, 10000, all, new EqualSplit());
        flat.addExpense("Internet", bala, 60000, all,
            new ExactSplit(amounts(anu, 10000L, bala, 20000L, chen, 30000L)));
        Map<User, Long> net = BalanceSheet.net(flat);
        net.forEach((u, v) -> System.out.println(u.name() + (v >= 0 ? " gets back " : " owes ") + BigDecimal.valueOf(Math.abs(v), 2)));
        System.out.println("Sum of balances: " + net.values().stream().mapToLong(Long::longValue).sum());
        try {
            flat.addExpense("Cab", chen, 5000, all, new ExactSplit(amounts(anu, 2000L, chen, 2000L)));
        } catch (IllegalArgumentException e) { System.out.println("Rejected: " + e.getMessage()); }
    }

    // Small helper: builds a map from alternating user, amount arguments.
    static Map<User, Long> amounts(Object... userThenAmount) {
        Map<User, Long> m = new HashMap<>();
        for (int i = 0; i < userThenAmount.length; i += 2) m.put((User) userThenAmount[i], (Long) userThenAmount[i + 1]);
        return m;
    }
}
```

```output
Anu owes 33.34
Bala gets back 366.67
Chen owes 333.33
Sum of balances: 0
Rejected: exact shares sum to 4000, not 5000
```

Check the numbers. Groceries cost 100.00 (10000 paise); three-way equal shares are 3334, 3333 and 3333, so the remainder paisa is assigned explicitly rather than lost. Anu paid 100.00 and owes 33.34 of it plus 100.00 of internet, so she owes 33.34 net. Bala paid 600.00 and owes 33.33 plus 200.00, so she gets back 366.67. The balances sum to exactly zero, which is the invariant to assert in tests.

Each relationship in the table is visible in the code. `Group` aggregates the user list passed in, but composes `Expense` by creating it inside `addExpense`, which also checks membership. `Expense` composes its shares by keeping its own unmodifiable copy (`Collections.unmodifiableList(new ArrayList<>(shares))`). The `SplitRule` is a parameter, a dependency. `BalanceSheet` takes the group as an argument and keeps nothing. There is no reverse link from `User` to anything, so there is nothing to forget to update.

> **Interview tip:** When you present this, read the diagram aloud using the relationship words: "Group aggregates users, composes expenses; expense composes shares and is associated with its payer." Interviewers listen for whether you use the terms precisely.

## Diagram

```mermaid
classDiagram
    class User {
        <<entity>>
        -String name
    }
    class Share {
        <<value object>>
        -User user
        -long amount
    }
    class SplitRule {
        <<interface>>
        +split(long total, List people) List
    }
    class EqualSplit
    class ExactSplit {
        -Map amounts
    }
    class Expense {
        -String note
        -long amount
        ~paidBy() User
        ~shares() List
    }
    class Group {
        -String name
        ~addExpense(note, paidBy, amount, people, rule)
        ~members() Set
        ~expenses() List
    }
    class BalanceSheet {
        ~net(Group group)$ Map
    }
    Group "1" o-- "1..*" User : members
    Group "1" *-- "*" Expense
    Expense "*" --> "1" User : paidBy
    Expense "1" *-- "1..*" Share
    Share "*" --> "1" User
    SplitRule <|.. EqualSplit
    SplitRule <|.. ExactSplit
    Group ..> SplitRule : uses in addExpense
    BalanceSheet ..> Group : reads
```

The diagram uses every relationship type: aggregation for members, composition for expenses and shares, associations to users, realization for split rules, and dependencies for the rule and the calculator.

## When to use it and when not to

| Choose the stronger link when | Choose the weaker link when |
|---|---|
| The part has no meaning outside the whole (composition) | The object exists independently or is shared (association, aggregation) |
| You must reach the object repeatedly (association) | You need it only during one call (dependency) |
| Subtypes are truly substitutable and fixed (inheritance) | Behaviour varies by configuration or changes at runtime (composition, strategy) |
| A frequent query needs both directions | One direction answers all current queries |

Trade-off: strong relationships make ownership and lifetimes explicit and simplify cleanup, but they increase coupling and make objects harder to reuse. Weak relationships keep classes independent but push lookup work elsewhere, for example into a repository keyed by id. In an interview, defaulting to weak and justifying each strong link is the safer stance.

## Real-world usage

- **Plain JDBC repositories:** composition shows up as "save and delete the parts with the whole in one transaction": a repository calls `connection.setAutoCommit(false)`, writes the expense row and its share rows, then `commit()`, and deletes them together the same way. Associations are just foreign-key columns read back into references.
- **Hibernate's documentation** recommends add/remove helper methods on the owning side for bidirectional associations, precisely because forgetting one side is so common.
- **SQL foreign keys:** `ON DELETE CASCADE` encodes composition, while `ON DELETE RESTRICT` or `SET NULL` encodes association or aggregation.
- **Defensive copies:** `Collections.unmodifiableList(new ArrayList<>(list))` returns an unmodifiable copy, while `Collections.unmodifiableList(list)` alone returns a read-only view that still reflects later changes to the original; these are the two usual Java 8 ways to stop a composed collection escaping.
- **The lapsed listener problem:** observers registered with a long-lived subject (for example Swing listeners) stay reachable until removed, a memory leak caused by an unnoticed back-reference; `java.util.WeakHashMap` is one tool for references that must not keep objects alive.

## In an LLD interview

- **Splitwise:** the table above. Interviewers probe the split rule (inheritance or strategy?), money type, and whether a user leaving a group touches expenses.
- **Food delivery:** `Restaurant` composes `MenuItem`; `Order` composes `OrderLine`; `Order` has associations to `Customer` and `Restaurant` and a `0..1` association to `DeliveryAgent`. A key nuance is that `OrderLine` snapshots the price, so a later menu change does not alter old orders.
- **Library or hotel booking:** the event entity (`Loan`, `Reservation`) holds associations to both sides, which removes the need for many-to-many links between members and copies or guests and rooms.

**What to say:** "For each pair I ask four things: the kind of link, direction, multiplicity, and is-a versus has-a. I start with the weakest link that works. Group aggregates users because users outlive groups, but composes expenses, so it creates them itself. Links are one-way unless a query needs the reverse. Split rules are a strategy passed in, not a subclass hierarchy on expense."

**Red flags interviewers notice:**

- Composition for shared objects, such as a group that "owns" users.
- Every association drawn with arrows at both ends and no reason given.
- Inheritance for roles or tiers that change at runtime.
- No multiplicities, so nobody notices an expense with zero shares is allowed.

## Common mistakes

- **Composition for shared objects**, implying that deleting a group deletes people. Fix: use aggregation and say who owns the user's lifetime.
- **Bidirectional by default**, then forgetting one side on removal. Fix: one-way links, or a single helper method that updates both sides.
- **Inheritance for changeable roles**, such as `AdminUser extends User`. Fix: a role field or a composed object.
- **A field where a parameter would do**, turning a dependency into an association and keeping objects alive. Fix: pass the collaborator to the method that needs it.
- **Ignoring multiplicity.** Fix: write numbers on both ends and validate `1..*` in constructors.
- **`double` for money.** Fix: `long` minor units or `BigDecimal`, and distribute remainders explicitly.
- **Letting composed parts escape** through getters returning the mutable list. Fix: return unmodifiable views or copies.

## Interview questions

**Q: How do you decide between aggregation and composition?**
Ask whether the part can exist without the whole and whether it is shared. Users exist without a group and can be in several, so Group aggregates User. Shares exist only inside one expense and are created with it, so Expense composes Share.

**Q: Why prefer unidirectional associations?**
Each extra direction must be kept consistent, which is more code and more chances for bugs. One-way links reduce coupling and let objects become unreachable sooner. Add the reverse only when a frequent query needs it.

**Q: When is inheritance the right relationship?**
When the subtype is a true, permanent kind of the parent and can be used anywhere the parent is expected without surprises. Roles or tiers that change at runtime fail the "permanent" test and are better as composition. For interchangeable algorithms, an interface with implementations is usually cleaner than an abstract base class.

**Q: How do relationships affect deletion?**
Composition implies cascading deletion: delete a group and its expenses go too. Aggregation and association do not: deleting a group must not delete users. The same choice shows up as `ON DELETE CASCADE` versus `RESTRICT` rules in SQL, and as which child rows a hand-written JDBC repository deletes in the same transaction.

**Q: How does multiplicity show up in code?**
`1` is a non-null final field set in the constructor; `0..1` is a nullable or `Optional` field with state checks; `*` is a collection; `1..*` is a collection validated as non-empty. Writing the numbers first tells you which checks the constructor needs.

**Q: Should `Expense` hold a reference back to its `Group`?**
Only if a requirement needs to navigate from an expense to its group, such as an expense detail screen. Otherwise it is a bidirectional link to maintain. A `groupId` field is a lighter alternative when the need is only for lookups.

**Q: Follow-up: why is the split rule a parameter instead of a field on `Expense`?**
The rule is only needed to compute shares at creation time. Storing it would make `Expense` depend on an algorithm object forever, and changing the rule's code could change historical expenses if shares were recomputed. Storing the computed shares and passing the rule in keeps the dependency short-lived.

**Q: Follow-up: a user leaves a group with an unsettled balance. What happens to the relationships?**
The aggregation link from group to user is removed, but expenses and shares that name the user must remain, because they are history. So the leave operation should either be blocked until the balance is zero or record a settlement first. This is why shares hold an association to `User` rather than relying on group membership.

**Q: Follow-up: how would you simplify debts after computing net balances?**
Put debtors and creditors in two priority queues by amount, repeatedly settle the largest debtor against the largest creditor for the smaller of the two amounts, and requeue any remainder. It is a separate service that depends on `BalanceSheet`; the entity relationships do not change.

## Practice

Identify and justify the relationships for the core of a food delivery app. A restaurant has a menu of items with prices. A customer places an order at one restaurant containing several lines (item and quantity). A delivery agent is assigned after the order is placed. A restaurant may change a price later, but existing orders must keep the price at which they were placed. Draw the class diagram with multiplicities and code the core so each relationship is visible.

**Hint:** An order line needs both a reference to the item and a copy of its price, and the agent link is `0..1` until assignment.

<details>
<summary>Show solution</summary>

`Restaurant` composes `MenuItem`. `Order` composes `OrderLine`, and is associated with exactly one `Customer` and one `Restaurant`, and with `0..1` `DeliveryAgent`. `OrderLine` is associated with `MenuItem` but snapshots `unitPrice`, so repricing does not change old orders. Customers and agents are shared, independent objects.

```mermaid
classDiagram
    class Restaurant {
        ~addItem(item, price) MenuItem
        ~item(item) MenuItem
    }
    class MenuItem {
        -long price
        ~reprice(long newPrice)
    }
    class Order {
        ~add(item, qty)
        ~assign(DeliveryAgent a)
        ~total() long
    }
    class OrderLine {
        -int quantity
        -long unitPrice
    }
    class Customer
    class DeliveryAgent
    Restaurant "1" *-- "*" MenuItem : menu
    Order "1" *-- "1..*" OrderLine
    OrderLine "*" --> "1" MenuItem
    Order "*" --> "1" Customer
    Order "*" --> "1" Restaurant
    Order "*" --> "0..1" DeliveryAgent : agent
```

```java
import java.util.*;

final class Customer {
    private final String name;
    Customer(String name) { this.name = name; }
    String name() { return name; }
}

final class DeliveryAgent {
    private final String name;
    DeliveryAgent(String name) { this.name = name; }
    String name() { return name; }
}

class MenuItem {                                   // composed by Restaurant
    private final String name; private long price;
    MenuItem(String name, long price) { this.name = name; this.price = price; }
    String name() { return name; }
    long price() { return price; }
    void reprice(long newPrice) { price = newPrice; }
}

class Restaurant {
    private final String name;
    private final Map<String, MenuItem> menu = new LinkedHashMap<>();   // composition
    Restaurant(String name) { this.name = name; }
    String name() { return name; }
    MenuItem addItem(String item, long price) { return menu.computeIfAbsent(item, k -> new MenuItem(k, price)); }
    MenuItem item(String item) { return Objects.requireNonNull(menu.get(item), "no " + item); }
}

// Part of one order. Keeps a reference to the item AND a price snapshot.
final class OrderLine {
    private final MenuItem item;
    private final int quantity;
    private final long unitPrice;
    OrderLine(MenuItem item, int quantity, long unitPrice) { this.item = item; this.quantity = quantity; this.unitPrice = unitPrice; }
    MenuItem item() { return item; }
    int quantity() { return quantity; }
    long total() { return unitPrice * quantity; }
}

class Order {
    private final Customer customer;                 // association, 1
    private final Restaurant restaurant;             // association, 1
    private final List<OrderLine> lines = new ArrayList<>();   // composition, 1..*
    private DeliveryAgent agent;                     // association, 0..1, set later
    Order(Customer customer, Restaurant restaurant) { this.customer = customer; this.restaurant = restaurant; }
    void add(String item, int qty) {
        MenuItem m = restaurant.item(item);
        lines.add(new OrderLine(m, qty, m.price()));
    }
    void assign(DeliveryAgent a) {
        if (lines.isEmpty()) throw new IllegalStateException("empty order");
        agent = a;
    }
    long total() { return lines.stream().mapToLong(OrderLine::total).sum(); }
    String summary() {
        return customer.name() + " from " + restaurant.name() + ": " + total()
            + ", agent " + (agent == null ? "not assigned" : agent.name());
    }
}

public class Main {
    public static void main(String[] args) {
        Restaurant dosaHut = new Restaurant("Dosa Hut");
        dosaHut.addItem("Masala Dosa", 120);
        dosaHut.addItem("Filter Coffee", 40);

        Order order = new Order(new Customer("Kavya"), dosaHut);
        order.add("Masala Dosa", 2);
        order.add("Filter Coffee", 1);
        System.out.println(order.summary());

        dosaHut.item("Masala Dosa").reprice(150);      // menu changes after the order was placed
        System.out.println("After reprice: " + order.summary());

        order.assign(new DeliveryAgent("Imran"));
        System.out.println(order.summary());
        try { new Order(new Customer("Leo"), dosaHut).assign(new DeliveryAgent("Imran")); }
        catch (IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }
    }
}
```

```output
Kavya from Dosa Hut: 280, agent not assigned
After reprice: Kavya from Dosa Hut: 280, agent not assigned
Kavya from Dosa Hut: 280, agent Imran
Rejected: empty order
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Four questions | Kind of link, direction, multiplicity, is-a or has-a |
| Weakest first | Dependency, association, aggregation, composition |
| Composition test | Part created by the whole, dies with it, never shared |
| Direction | One-way by default; reverse only for a real query |
| Multiplicity | Drives nullability, collections and constructor checks |
| Inheritance | Only for substitutable, permanent "is-a" |
| Money | `long` minor units or `BigDecimal`; distribute remainders |
| Invariant | Group balances always sum to zero |

## Quiz

```quiz
[
  {"q": "A group is deleted in Splitwise. Which objects should be deleted with it under the design above?", "options": ["Its users and expenses", "Only its users", "Its expenses and their shares", "Nothing"], "answer": 2, "why": "Expenses and shares are composed parts; users are aggregated and live on."},
  {"q": "BalanceSheet.net(group) reads a group but stores nothing. Which relationship is that?", "options": ["Dependency", "Association", "Composition", "Aggregation"], "answer": 0, "why": "Using an object only as a parameter during a call is a dependency."},
  {"q": "A user can upgrade from Free to Premium at any time. How should that be modelled?", "options": ["PremiumUser extends User", "A separate PremiumUser table only", "Duplicate User classes", "A field or composed Plan object on User"], "answer": 3, "why": "Things that change at runtime should be composed, not baked into the type hierarchy."},
  {"q": "In the 'before' code, why did Chen still list the group after leaving?", "options": ["Records are immutable", "The bidirectional link was updated on only one side", "Group used a LinkedHashMap", "Integer division removed her"], "answer": 1, "why": "Bidirectional associations need both sides updated together; the leave method forgot User.groups."},
  {"q": "An order line keeps a reference to a menu item. The restaurant then raises the price. What keeps the old order's total unchanged?", "options": ["Making MenuItem a subclass of OrderLine", "Recomputing totals from MenuItem.price()", "Snapshotting the unit price in OrderLine when the line is created", "Deleting the menu item"], "answer": 2, "why": "The association lets you find the item, while the copied price preserves history."}
]
```
