---
title: Requirement Clarification
importance: High
minutes: 18
summary: How to ask the clarifying questions that change a design, turn answers into written scope, and let each decision shape the code, using a vending machine.
---

> **In one line:** Requirement clarification is the first few minutes of an LLD interview, where you turn a vague prompt into a short, agreed list of features, constraints and non-goals that your design will satisfy.

> **Analogy:** It is like a tailor taking measurements before cutting cloth. Five measurements decide the whole suit; asking the client's favourite film decides nothing. The analogy breaks because an interviewer, unlike a client, sometimes answers "you decide", and then you have to pick the measurements yourself and say them out loud.

"Design a vending machine." That prompt hides a dozen decisions. Coins, notes, cards or UPI? One item per purchase or a basket? What if it cannot make change? Is there an operator who restocks? Two candidates can produce different, equally reasonable designs depending on the answers. If you guess silently, you may build a card flow nobody wanted while missing the "cannot make change" case the interviewer planned to ask about. Clarifying first is how you solve the interviewer's problem, and it is step one of [how to approach LLD problems](#how-to-approach-lld-problems).

## The idea

Interview prompts are deliberately underspecified. Part of what is graded is whether you notice the gaps and close them efficiently. Good clarification is not an interrogation; it is five to eight targeted questions, each of which changes the design, finished in three to five minutes.

### Categories of questions

| Category | What it pins down | Vending machine examples |
|---|---|---|
| Actors | Who uses the system | Customer only, or also an operator who restocks and collects cash? |
| Core features | What must work today | Select item, insert money, dispense, return change, cancel |
| Inputs and outputs | Formats and types | Which coins? Notes? Cards? Display messages? |
| Rules and edge cases | Behaviour in unusual situations | Sold out, insufficient money, invalid code, cannot make change |
| Scale and concurrency | How many users at once | One customer per machine, or a networked fleet? |
| Extensibility | What is likely to change later | New payment methods, promotions, chilled slots |
| Non-goals | What you will explicitly not build | Hardware drivers, persistence, dashboards |

You will not ask about every row. Use the table as a checklist and pick the rows whose answers move classes around.

### A good question changes the design

Before asking, check that the answer would change a class, a method signature or a rule. "What colour is the machine?" changes nothing. "Can one transaction buy several items?" decides whether you need a basket and a running total. "Is there a limited supply of coins for change?" decides whether change-making can fail, whether it returns `Optional`, and whether you must check it before dispensing.

> **Key insight:** Rank questions by how many classes their answer touches. The best questions in any LLD problem are the ones where one answer reshapes the core flow: limited change for a vending machine, "can two users hold the same seat" for ticket booking, "how are splits calculated" for Splitwise.

### Functional, non-functional and constraints

Functional requirements are what the system does: dispense, refund, report sold out. Non-functional requirements are qualities: thread safety, extensibility, latency, consistency. Constraints are fixed facts you must live with: coin denominations, a single-threaded embedded controller, "no database". LLD interviews care most about two non-functional points, concurrency ("can two people buy the last item at once?") and extensibility ("how would cards fit in?"), so ask about both even when the prompt is silent.

### Propose defaults instead of asking open questions

Open questions ("What payment methods should it support?") can stall. Proposals move faster: "I'll support coins of 5, 10 and 20, and keep payment behind an interface so cards can come later. Okay?" The interviewer can agree in one word or correct you. Either way you show judgment and save a minute.

> **Interview tip:** Batch low-stakes assumptions into one sentence: "I'll assume one customer at a time, whole-number prices and no persistence; stop me if any of those matter." Spend your individual questions on the high-stakes ones.

### A realistic first five minutes

Here is how a strong candidate runs it:

1. **Restate:** "So a coin-operated vending machine that sells items from slots. Let me check a few things."
2. **Actors:** "Is there an operator role, or only customers?" *Only customers for now.*
3. **Payment:** "I'll take coins of 5, 10 and 20 and design for adding cards later." *Fine.*
4. **Purchase shape:** "One item per transaction?" *Yes.*
5. **The trap:** "Does the machine have a limited stock of coins for change?" *Yes, it starts with a small float.*
6. **Failure policy:** "If it can't make change, I'll refuse the sale and refund the inserted coins rather than dispense and owe money." *Good.*
7. **Cancel:** "Cancel returns the exact coins inserted?" *Yes.*
8. **Concurrency:** "One customer at a time per machine, single controller thread?" *Yes.*
9. **Summarise** in writing (below) and move on.

That is about four minutes, and question 5 alone changes three methods.

### Write the scope down

End with a written summary the interviewer can see:

- **In scope:** coins 5, 10, 20; select one item by slot code; dispense and give change from a limited coin bank; refuse sale if change is impossible; cancel refunds inserted coins; sold-out, invalid-code and insufficient-funds messages.
- **Assumptions:** one customer at a time; whole-number prices; inserted coins join the bank once a sale completes.
- **Out of scope (extensions):** cards and UPI, operator restocking, multiple items per transaction, persistence.

That list becomes the input for [identifying entities](#identifying-entities), your test plan, and your defence later: when the interviewer asks about cards, you point at "extensions" and show where they plug in.

> **Watch out:** Clarification is not one-off. If the interviewer adds a rule at minute 25, restate it, say which classes it touches, and update the written scope. Silent scope drift is how designs and conversations get out of sync.

## How it works in code

### Before: a silent assumption

This candidate assumed the machine can always make change. The code even tracks coins, but it dispenses first and checks change afterwards.

```java
import java.util.*;

enum Coin { FIVE(5), TEN(10), TWENTY(20);
    final int value; Coin(int value) { this.value = value; } }

// Built on a silent assumption: "the machine can always make change".
class VendingMachine {
    private final Map<String, Integer> prices = new HashMap<>();
    private final EnumMap<Coin, Integer> coins = new EnumMap<>(Coin.class);
    private int balance = 0;

    VendingMachine() { for (Coin c : Coin.values()) coins.put(c, 0); }
    void addItem(String code, int price) { prices.put(code, price); }
    void insert(Coin c) { balance += c.value; coins.merge(c, 1, Integer::sum); }

    String select(String code) {
        int price = prices.get(code);
        if (balance < price) return "Need " + (price - balance) + " more";
        int owed = balance - price;
        balance = 0;
        String result = "Dispensed " + code;           // item is gone before change is checked
        for (Coin c : Arrays.asList(Coin.TWENTY, Coin.TEN, Coin.FIVE))
            while (owed >= c.value && coins.get(c) > 0) { owed -= c.value; coins.merge(c, -1, Integer::sum); }
        return owed == 0 ? result : result + ", but customer is still owed " + owed;
    }
}

public class Main {
    public static void main(String[] args) {
        VendingMachine vm = new VendingMachine();
        vm.addItem("A1", 15);
        vm.insert(Coin.TWENTY);
        System.out.println(vm.select("A1"));
    }
}
```

```output
Dispensed A1, but customer is still owed 5
```

One unasked question produced a real-money bug. It also left `prices.get(code)` to throw on an invalid code, and there is no cancel at all, because nobody listed those cases.

### After: every clarified rule is visible

```java
import java.util.*;

enum Coin { FIVE(5), TEN(10), TWENTY(20);
    final int value; Coin(int value) { this.value = value; } }

// Immutable value: take() returns a new Slot instead of mutating this one.
final class Slot {
    private final String code, item;
    private final int price, count;
    Slot(String code, String item, int price, int count) {
        this.code = code; this.item = item; this.price = price; this.count = count;
    }
    String code() { return code; }
    String item() { return item; }
    int price() { return price; }
    int count() { return count; }
    Slot take() { return new Slot(code, item, price, count - 1); }
}

// Clarified: coins 5/10/20 only; one item per sale; limited coins for change;
// change is checked BEFORE dispensing; cancel refunds the exact coins inserted.
class VendingMachine {
    private final Map<String, Slot> slots = new HashMap<>();
    private final EnumMap<Coin, Integer> bank = new EnumMap<>(Coin.class);
    private final List<Coin> inserted = new ArrayList<>();

    VendingMachine(Map<Coin, Integer> startingCoins) {
        for (Coin c : Coin.values()) bank.put(c, startingCoins.getOrDefault(c, 0));
    }
    void load(Slot s) { slots.put(s.code(), s); }
    void insert(Coin c) { inserted.add(c); }
    private int balance() { return inserted.stream().mapToInt(c -> c.value).sum(); }

    String select(String code) {
        Slot s = slots.get(code);
        if (s == null) return "Invalid code " + code;
        if (s.count() == 0) return s.item() + " sold out";
        if (balance() < s.price()) return "Need " + (s.price() - balance()) + " more for " + s.item();
        EnumMap<Coin, Integer> pool = new EnumMap<>(bank);          // inserted coins can be paid out
        inserted.forEach(c -> pool.merge(c, 1, Integer::sum));
        Optional<List<Coin>> change = makeChange(balance() - s.price(), pool);
        if (!change.isPresent()) return "Exact change only. " + cancel();
        change.get().forEach(c -> pool.merge(c, -1, Integer::sum));
        bank.putAll(pool);
        inserted.clear();
        slots.put(code, s.take());
        return "Dispensed " + s.item() + ", change " + change.get();
    }

    String cancel() {
        String refund = "Refunded " + inserted;
        inserted.clear();
        return refund;
    }

    // Greedy is safe here because each coin value divides the next one.
    private Optional<List<Coin>> makeChange(int amount, Map<Coin, Integer> pool) {
        List<Coin> out = new ArrayList<>();
        for (Coin c : Arrays.asList(Coin.TWENTY, Coin.TEN, Coin.FIVE)) {
            int available = pool.get(c);
            while (amount >= c.value && available-- > 0) { out.add(c); amount -= c.value; }
        }
        return amount == 0 ? Optional.of(out) : Optional.empty();
    }
}

public class Main {
    public static void main(String[] args) {
        VendingMachine vm = new VendingMachine(Collections.singletonMap(Coin.TEN, 1));
        vm.load(new Slot("A1", "Chips", 15, 2));
        vm.load(new Slot("B2", "Juice", 40, 0));

        vm.insert(Coin.TWENTY);
        System.out.println(vm.select("A1"));   // owes 5, bank has no FIVE
        vm.insert(Coin.TEN);
        vm.insert(Coin.FIVE);
        vm.insert(Coin.FIVE);
        System.out.println(vm.select("A1"));   // owes 5, a FIVE was just inserted
        vm.insert(Coin.TEN);
        System.out.println(vm.select("A1"));
        System.out.println(vm.select("B2"));
        System.out.println(vm.select("Z9"));
        System.out.println(vm.cancel());
    }
}
```

```output
Exact change only. Refunded [TWENTY]
Dispensed Chips, change [FIVE]
Need 5 more for Chips
Juice sold out
Invalid code Z9
Refunded [TEN]
```

Each output line exercises one bullet of the written scope: refusing a sale that cannot be changed, paying change out of coins the customer just inserted, insufficient funds, sold out, invalid code, and cancel. The scope list doubled as a test list.

Two subtleties came straight from clarification. First, the change check uses a *pool* of bank plus inserted coins, because a customer who inserts a ten and two fives for a fifteen-rupee item can be given one of their own fives back. Second, the bank is only updated after the sale commits, so a refused sale leaves it untouched.

> **Key insight:** The comment on `makeChange` is a fact worth knowing. Greedy change-making with limited stock works for 5, 10 and 20 because each value divides the next. With 25 and 10, it fails: to return 30 with one 25 and three 10s, greedy takes the 25 and gets stuck, though three 10s would work. That is a good follow-up answer.

### How other answers would change the code

- "Customers can pay by card" adds a `PaymentMethod` interface; `select` stops reading coins directly.
- "Several items per transaction" adds a basket and moves change-making to a checkout step.
- "The operator can restock mid-transaction" pushes toward explicit machine states (the [State](#state) pattern) and possibly locking.

## Diagram

```mermaid
flowchart TD
    A["select(code)"] --> B{slot exists?}
    B -- no --> X1[Invalid code]
    B -- yes --> C{count is 0?}
    C -- yes --> X2[sold out]
    C -- no --> D{"balance() below price?"}
    D -- yes --> X3[Need more]
    D -- no --> E["makeChange(balance - price, pool)"]
    E --> F{change found?}
    F -- no --> X4["Exact change only, cancel()"]
    F -- yes --> G[update bank, take slot, dispense]
```

The flow is exactly the order of checks in `VendingMachine.select`, and the "change found?" diamond exists only because of one clarifying question.

## When to use it and when not to

| Spend more time clarifying when | Spend less when |
|---|---|
| The prompt is one line ("design X") | The interviewer gives a detailed written spec |
| The domain has known traps (money, booking races) | The problem is a defined algorithm, such as an LRU cache with a given API |
| You are unsure who the users are | The interviewer says "assume whatever is reasonable" |
| Scale or concurrency could change the design | It is a machine coding round with a fixed spec |

Trade-off: each question costs about 30 seconds, and more than ten makes you look indecisive or stalls the round. Too few, and you risk the "before" program. Five to eight sharp questions plus batched defaults is the usual sweet spot. If clarification passes six minutes, summarise and move on; you can always re-clarify later.

## Real-world usage

- **ISO/IEC/IEEE 29148** is the international standard for requirements engineering and replaced the older IEEE 830 for software requirements specifications.
- **MoSCoW prioritisation** (Must, Should, Could, Won't have) was created by Dai Clegg and popularised by the DSDM agile method; "Won't have this time" is exactly the interview's out-of-scope list.
- **Behaviour-driven development** writes acceptance criteria as Given/When/Then scenarios (Cucumber's Gherkin syntax), which is the "scope doubles as a test list" idea in executable form.
- **Python PEPs** have Motivation, Rationale and Specification sections, and Kubernetes KEPs list Goals and Non-Goals, so reviewers agree on scope before reviewing design.
- **Real vending machines** commonly show an "exact change only" indicator when their coin tubes run low, which is the rule the clarified design implements.

## In an LLD interview

- **Vending machine:** the limited-change question decides whether `makeChange` can fail, as above. Also ask whether there is an operator role, since it adds a restocking flow and states.
- **BookMyShow:** "Can two users select the same seat at once?" decides whether you need seat holds with expiry and a lock or compare-and-set on the seat. "Is payment in scope?" decides whether a hold must survive a slow payment.
- **Splitwise:** "Which split types: equal, exact, percentage?" decides whether splits become a strategy. "Do we simplify debts?" decides whether you need a balance graph at all.

**What to say:** "Before designing, I'd like three or four minutes on scope. I'll propose defaults where I can, so you only need to correct me. The question I care most about is whether the machine can run out of change, because that decides whether a sale can fail after money is inserted. I'll write the agreed scope here and use it as my test list."

**Red flags interviewers notice:**

- No questions at all, or only cosmetic ones.
- Twelve open questions in a row with no proposals, so the interviewer is doing the design.
- Agreeing to every feature mentioned and running out of time on the basics.
- Ignoring concurrency and consistency entirely in a booking or payment problem (see [thread safety](#thread-safety)).

## Common mistakes

- **Asking questions whose answers change nothing.** Fix: before asking, name the class or rule the answer would affect.
- **Only open questions.** Fix: propose a default and ask for confirmation.
- **Not writing scope down.** Fix: end with in-scope, assumptions and out-of-scope bullets visible to both of you.
- **Treating clarification as one-time.** Fix: when a new rule appears mid-round, restate it and update the scope.
- **Forgetting non-functional points.** Fix: always ask about concurrency and likely extensions, even if the prompt is silent.
- **Over-scoping.** Fix: put cards, reporting and promotions in "extensions" and design a seam for them instead of building them.

## Interview questions

**Q: Why is requirement clarification important in an LLD interview?**
Prompts are intentionally vague, and different assumptions lead to different designs. Clarifying ensures you solve the intended problem, shows how you handle ambiguity, and gives you an agreed scope to point back to when follow-ups arrive.

**Q: How many clarifying questions should you ask?**
Usually five to eight targeted ones over three to five minutes, each of which changes a design decision. Batch low-stakes assumptions into one sentence for the interviewer to confirm together.

**Q: What is the difference between functional and non-functional requirements in LLD?**
Functional requirements are behaviour, such as dispensing an item or refunding on cancel. Non-functional requirements are qualities, such as thread safety, extensibility and consistency. In LLD rounds, concurrency and ease of extension are the non-functional ones discussed most.

**Q: How do you handle an interviewer who answers "you decide"?**
Make a sensible assumption, state it clearly, and keep the related logic in one place so it is cheap to change. For example: "I'll assume unlimited change, and keep change-making in one method so a coin bank can be added later."

**Q: Which clarifying question most changes a vending machine design?**
Whether the machine has limited coins for change. It makes change-making fallible, forces the check to happen before dispensing, and adds an "exact change only" path. Payment types come second because they introduce a payment abstraction.

**Q: How do clarified requirements help after coding?**
They become the test list: each bullet should map to one scenario in `main` or a unit test. They also let you answer follow-ups quickly by pointing to "out of scope, and here is where it would plug in".

**Q: Follow-up: the requirement changes halfway through coding. What do you do?**
Acknowledge it, restate the new rule, update the written scope, and name the classes it touches. If the design isolated that concern, the change is local; if not, say what you would refactor and do the minimum that keeps the core working.

**Q: Follow-up: why not let the machine dispense and record a debt when it cannot make change?**
It breaks the customer's expectation and creates state that outlives the transaction, such as an IOU nobody can redeem. Refusing the sale keeps every transaction atomic: either item plus exact change, or a full refund. Saying this shows you think about failure policy, not just the happy path, in the spirit of the [fail-fast principle](#fail-fast-principle).

**Q: Follow-up: is greedy change-making always correct with limited coins?**
No. It is correct for denominations where each value divides the next, such as 5, 10 and 20. For 25 and 10 with limited stock, greedy can fail when a solution exists, so you would use a small dynamic programming search instead.

## Practice

The interviewer says "Design movie ticket booking for one show." Write the five or six clarifying questions you would ask, propose defaults, and write the agreed scope. Assume the answers are: seats are identified by id; a user may hold up to four seats; a hold expires after five minutes; only the holder can confirm; payment is out of scope. Then code the core so each agreed rule is visible and show it working with two competing users.

**Hint:** The question that changes the design most is "can two users try to take the same seat?", which leads to holds with an expiry and all-or-nothing checks.

<details>
<summary>Show solution</summary>

Questions: number of shows (one), seat identity (ids), maximum seats per user (four), hold expiry (five minutes), who may confirm (holder only), payment (out of scope), concurrency (assume single-threaded for now; a real system needs a lock or compare-and-set per seat). Each answer appears below as a constant, a check or a state. Time is passed in as a minute number so the run is deterministic.

```java
import java.util.*;
import java.util.stream.Collectors;

// Agreed scope: one show; seats by id; a user holds up to 4 seats at once;
// a hold expires after 5 minutes; only the holder can confirm; payment is out of scope.
enum SeatState { FREE, HELD, BOOKED }

class Seat {
    final String id;
    SeatState state = SeatState.FREE;
    String holder;
    int heldUntil;
    Seat(String id) { this.id = id; }
}

class Show {
    static final int HOLD_MINUTES = 5, MAX_SEATS = 4;
    private final Map<String, Seat> seats = new LinkedHashMap<>();
    Show(List<String> ids) { ids.forEach(id -> seats.put(id, new Seat(id))); }

    private void expireHolds(int now) {
        for (Seat s : seats.values())
            if (s.state == SeatState.HELD && now >= s.heldUntil) { s.state = SeatState.FREE; s.holder = null; }
    }

    String hold(String user, List<String> ids, int now) {
        expireHolds(now);
        long alreadyHeld = seats.values().stream()
            .filter(s -> s.state == SeatState.HELD && user.equals(s.holder)).count();
        if (alreadyHeld + ids.size() > MAX_SEATS) return user + ": at most " + MAX_SEATS + " seats";
        for (String id : ids) {
            Seat s = seats.get(id);
            if (s == null || s.state != SeatState.FREE) return user + ": seat " + id + " unavailable";
        }
        for (String id : ids) {                       // all-or-nothing: checked first, then held
            Seat s = seats.get(id);
            s.state = SeatState.HELD; s.holder = user; s.heldUntil = now + HOLD_MINUTES;
        }
        return user + ": held " + ids + " until minute " + (now + HOLD_MINUTES);
    }

    String confirm(String user, int now) {
        expireHolds(now);
        List<String> mine = seats.values().stream()
            .filter(s -> s.state == SeatState.HELD && user.equals(s.holder)).map(s -> s.id).collect(Collectors.toList());
        if (mine.isEmpty()) return user + ": nothing to confirm";
        mine.forEach(id -> seats.get(id).state = SeatState.BOOKED);
        return user + ": booked " + mine;
    }
}

public class Main {
    public static void main(String[] args) {
        Show show = new Show(Arrays.asList("A1", "A2", "A3", "B1", "B2"));
        System.out.println(show.hold("asha", Arrays.asList("A1", "A2"), 0));
        System.out.println(show.hold("ravi", Arrays.asList("A2", "A3"), 1));
        System.out.println(show.hold("ravi", Arrays.asList("A1", "A2", "A3", "B1", "B2"), 2));
        System.out.println(show.confirm("asha", 6));          // asha's hold expired at minute 5
        System.out.println(show.hold("ravi", Arrays.asList("A2", "A3"), 6));
        System.out.println(show.confirm("ravi", 8));
    }
}
```

```output
asha: held [A1, A2] until minute 5
ravi: seat A2 unavailable
ravi: at most 4 seats
asha: nothing to confirm
ravi: held [A2, A3] until minute 11
ravi: booked [A2, A3]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Goal | Turn a vague prompt into agreed, written scope |
| Budget | 3 to 5 minutes, 5 to 8 questions |
| Filter | Ask only if the answer changes a class, method or rule |
| Style | Propose defaults; batch low-stakes assumptions |
| Output | In scope, assumptions, out of scope |
| Reuse | Scope doubles as the test list and the follow-up map |
| Always ask | Concurrency, failure policy, likely extensions |
| Mid-round change | Restate, update scope, name affected classes |

## Quiz

```quiz
[
  {"q": "Which question is most worth asking for a vending machine design?", "options": ["What brand of snacks does it sell?", "Does it have a limited supply of coins for change?", "What colour is the display?", "How tall is the machine?"], "answer": 1, "why": "The answer decides whether change-making can fail and must be checked before dispensing."},
  {"q": "The interviewer says \"you decide\" about payment types. What is the best response?", "options": ["Refuse to continue until they decide", "Support every payment method now", "Ignore payments entirely", "State an assumption such as coins only and keep payment logic in one replaceable place"], "answer": 3, "why": "A stated assumption plus a seam shows judgment without over-building."},
  {"q": "What should clarification end with?", "options": ["A short written list of in-scope features, assumptions and non-goals", "A complete class diagram", "The final code", "A list of design patterns"], "answer": 0, "why": "An agreed, visible scope anchors the rest of the round and doubles as a test list."},
  {"q": "In the 'before' program, what went wrong because a question was not asked?", "options": ["Prices were stored as integers", "The item was dispensed before checking that change could be made", "Coins were stored in an EnumMap", "The machine accepted a TWENTY coin"], "answer": 1, "why": "Assuming unlimited change led to dispensing first and leaving the customer owed money."},
  {"q": "For denominations 25 and 10 with limited stock, greedy change-making for 30 using one 25 and three 10s will:", "options": ["Return three 10s", "Return one 25 and one 5", "Fail even though a valid answer exists", "Loop forever"], "answer": 2, "why": "Greedy takes the 25 first and cannot finish; greedy is only safe when each coin value divides the next."}
]
```
