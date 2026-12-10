---
title: Design a Vending Machine
importance: High
minutes: 24
summary: A vending machine built on the State pattern, with inventory, escrowed coins, change making, refunds and sold-out paths.
---

> **In one line:** A vending machine is a small finite state machine guarding money: the State pattern decides which button presses are legal, and the money rules (escrow, change, refund) decide whether a sale is safe to commit.

> **Analogy:** Think of a shop cashier who will not hand over a snack until the payment is counted and the change is in hand, and who gives back your exact coins if you walk away. The cashier's mood changes with the situation: waiting, counting, handing over, "sorry, shelf is empty". Where the analogy breaks: a cashier can improvise, but the machine must have a rule for every button in every situation, including the silly ones.

"Design a vending machine. Customers insert coins, pick a product, get the product and their change. Handle the usual problems." That is the whole prompt you usually get. The shape of the problem is a **lifecycle with money in flight**: the same three buttons (insert, select, cancel) mean different things depending on whether the machine is idle, holding credit, busy dispensing or empty. Most of the grade comes from two decisions: do you model that lifecycle explicitly instead of scattering `if (state == ...)` checks, and do you commit a sale only after every check has passed, so no failure leaves anyone short?

## Requirements

### Clarifying questions

Ask these out loud and write down the assumption next to each one. The interviewer usually nods through most of them; the point is that you asked.

1. **What payment methods?** Assume coins and small notes only, as fixed denominations (1, 2, 5, 10, 20, 50). Cards and mobile wallets are a follow-up.
2. **Does the machine give change?** Yes, from its own cash box, and coins the customer just inserted may be used as change.
3. **What if the machine cannot make exact change?** Refuse the sale with a clear message and keep the credit; the customer can insert the exact amount or cancel.
4. **One product per transaction, or a basket?** One product per selection; leftover credit is returned as change rather than kept for a second purchase.
5. **What does cancel return?** The exact coins the customer inserted, not "equivalent value", which is how real machines with an escrow tray behave.
6. **How many products and slots?** A few dozen slots, each with one product code, a price and a count. Prices are whole currency units.
7. **Who restocks and what happens when everything is empty?** An operator restocks. When every slot is empty the machine refuses money until it is restocked.
8. **Any remote access, such as an app?** Not for the core, but a second input channel creates concurrency.

> **Interview tip:** Questions 2, 3 and 5 change the design: they force you to separate the customer's coins (escrow) from the machine's coins (cash box). Ask those first if time is short.

### Functional

- Accept a coin or note and show the running credit.
- Select a product by code; dispense it if it is in stock, the credit covers the price and change can be made.
- Return change using the available denominations.
- Cancel at any time before dispensing and get the inserted coins back.
- Report sold-out products, unknown codes and insufficient funds without losing credit.
- Refuse money entirely when every slot is empty; accept it again after a restock.

### Non-functional

- **Correctness of money:** never keep a customer's coins without either a product or a refund; never promise change the box cannot pay.
- **Atomic sale:** the inventory count, the cash box and the escrow change together or not at all.
- **Extensibility:** new payment methods, new states (maintenance, card payment pending) and a different change algorithm should not require rewriting the machine.
- **Thread safety:** the coin acceptor, the keypad and any remote channel may call in from different threads.

### Out of scope

Card and wallet payments, telemetry and remote stock monitoring, temperature control, multiple items per purchase, discounts, operator authentication and the physical motor protocol.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Denomination` | Enum of accepted coins and notes with their value | `value` |
| `Product` | Immutable product data: code, name, price | constructor only |
| `Inventory` | Products per slot code and how many are left | `add`, `restock`, `find`, `count`, `takeOne`, `allSoldOut` |
| `CashBox` | The machine's own coins; plans change without side effects | `deposit`, `withdraw`, `planChange` |
| `VendingState` | Interface: what each event means in the current state | `insert`, `select`, `cancel`, `dispense`, `restocked` |
| `IdleState`, `HasMoneyState`, `DispensingState`, `OutOfStockState` | One class per lifecycle phase; each returns the next state | the events they allow |
| `VendingMachine` | Context: owns inventory, cash box, escrow and the current state; exposes the buttons | `insert`, `select`, `cancel`, `restock` |

**Relationships.** `VendingMachine` **composes** its `Inventory`, `CashBox` and escrow list: they are parts of this machine only (tests pass them into the constructor, but the machine is the sole owner). `Inventory` **aggregates** `Product` values, which could appear in other machines too. The machine has an **association** with one current `VendingState`, and the states use the machine only through method arguments (a **dependency**, not a stored reference). See [Composition](#composition) for the "if the owner dies, do the parts die?" test.

## Class diagram

```mermaid
classDiagram
    class VendingMachine {
        -Inventory inventory
        -CashBox cashBox
        -List escrow
        -VendingState state
        +insert(Denomination d)
        +select(String code)
        +cancel()
        +restock(String code, int qty)
        ~commitSale(Product p, List change)
        ~refundEscrow()
    }
    class VendingState {
        <<interface>>
        +name() String
        +insert(VendingMachine m, Denomination d) VendingState
        +select(VendingMachine m, String code) VendingState
        +cancel(VendingMachine m) VendingState
        +dispense(VendingMachine m) VendingState
        +restocked(VendingMachine m) VendingState
    }
    class IdleState
    class HasMoneyState
    class DispensingState {
        -Product product
        -List change
    }
    class OutOfStockState
    class Inventory {
        ~find(String code) Product
        ~count(String code) int
        ~takeOne(String code)
        ~allSoldOut() boolean
    }
    class CashBox {
        ~deposit(List coins)
        ~withdraw(List coins)
        ~planChange(int amount, List incoming) Optional
    }
    class Product {
        ~String code
        ~String name
        ~int price
    }
    class Denomination {
        <<enumeration>>
        ONE
        TWO
        FIVE
        TEN
        TWENTY
        FIFTY
    }
    VendingMachine *-- Inventory
    VendingMachine *-- CashBox
    VendingMachine --> VendingState : current
    VendingState <|.. IdleState
    VendingState <|.. HasMoneyState
    VendingState <|.. DispensingState
    VendingState <|.. OutOfStockState
    Inventory o-- Product
    DispensingState --> Product
    CashBox ..> Denomination
```

`~` marks package-private members. On `VendingMachine`, the `~` methods are helpers that only the state classes call; customers can reach the machine only through the four public buttons.

## Patterns and why

**State, in `VendingState` and its four implementations.** The same `select("A1")` must say "insert money first" in `IdleState`, try to sell in `HasMoneyState`, and be ignored while `DispensingState` runs the motor. Without the pattern, every button method grows a `switch` on a status field. With it, each phase is a class that overrides only the events it allows, and the interface's default methods refuse the rest. Each event returns the next state, so the machine has no public `setState`. This serves the **Open/Closed Principle** (a new `MaintenanceState` is one class plus one arrow) and **Single Responsibility** (one reason to change per state). The three stateless states are shared singletons; `DispensingState` carries one sale's data, so it is created per sale. See [State](#state) and [State Diagram](#state-diagram).

**Strategy-ready change making, in `CashBox.planChange`.** The greedy algorithm is one side-effect-free method: "given an amount and the available coins, return a plan or nothing". It can be pulled out into a `ChangeMaker` interface the moment an optimal algorithm is needed (see the follow-ups). That is [Strategy](#strategy) applied only when a second algorithm appears, which keeps version one simple (**KISS**, **YAGNI**).

**Plan, then commit, in `HasMoneyState.select` and `VendingMachine.commitSale`.** Every check (product exists, in stock, enough credit, change possible) happens before any state is mutated. Only then does `commitSale` move escrow into the box, take the change out and decrement the stock. This is the same idea as a database transaction, done by ordering rather than by rollback.

**Deliberately not used: Observer for the display.** It is tempting to make the LCD an observer of machine events. With one display, a direct `log` call is simpler; Observer earns its place when telemetry, stock alerts and the display all need the same events. Saying this out loud shows you know the pattern and chose not to pay for it yet.

> **Key insight:** The State pattern handles *which* buttons are legal; it does not make the sale safe. Safety comes from the plan-then-commit order inside `HasMoneyState.select`. Candidates who only draw states often forget the second half.

## Key flow

```mermaid
sequenceDiagram
    actor Customer
    participant VM as VendingMachine
    participant HM as HasMoneyState
    participant Inv as Inventory
    participant CB as CashBox
    participant DS as DispensingState
    Customer->>VM: insert(TWENTY), insert(TEN)
    VM-->>Customer: credit 30
    Customer->>VM: select("A1")
    VM->>HM: select(vm, "A1")
    HM->>Inv: find("A1"), count("A1")
    HM->>CB: planChange(5, escrow)
    CB-->>HM: [5]
    HM->>VM: commitSale(product, [5])
    VM->>CB: deposit(escrow), withdraw([5])
    VM->>Inv: takeOne("A1")
    HM-->>VM: new DispensingState
    VM->>DS: dispense(vm)
    DS-->>Customer: Chips and change [5]
    DS-->>VM: IdleState or OutOfStockState
```

On `select`, `HasMoneyState` checks the product, stock, credit and change plan in that order; any failure returns `this` with the credit untouched. Only a fully valid sale reaches `commitSale`, which updates escrow, cash box and stock together. The machine then fires the internal `dispense` event, and `DispensingState` releases the goods and picks the next state.

## Code

The program below is the whole design in one file. The scenario walks through the happy path and four failure paths: selecting before paying, insufficient funds, a sold-out product, a sale refused because the box cannot make change (followed by a cancel that returns the exact coin) and money refused when the machine is empty.

```java
import java.util.*;

// ---- Money and products ----
enum Denomination {
    ONE(1), TWO(2), FIVE(5), TEN(10), TWENTY(20), FIFTY(50);
    final int value;
    Denomination(int value) { this.value = value; }
}

final class Product {
    final String code;
    final String name;
    final int price;
    Product(String code, String name, int price) { this.code = code; this.name = name; this.price = price; }
}

// ---- Inventory ----
class Inventory {
    private final Map<String, Product> products = new LinkedHashMap<>();
    private final Map<String, Integer> counts = new HashMap<>();

    void add(Product p, int qty) { products.put(p.code, p); counts.merge(p.code, qty, Integer::sum); }
    void restock(String code, int qty) { counts.merge(code, qty, Integer::sum); }
    Product find(String code) { return products.get(code); }
    int count(String code) { return counts.getOrDefault(code, 0); }
    void takeOne(String code) { counts.merge(code, -1, Integer::sum); }
    boolean allSoldOut() {
        for (int c : counts.values()) if (c > 0) return false;
        return true;
    }
}

// ---- Cash box and change making ----
class CashBox {
    private final EnumMap<Denomination, Integer> coins = new EnumMap<>(Denomination.class);

    void deposit(List<Denomination> ds) { for (Denomination d : ds) coins.merge(d, 1, Integer::sum); }
    void withdraw(List<Denomination> ds) { for (Denomination d : ds) coins.merge(d, -1, Integer::sum); }

    // Plans change from the box plus the coins about to be deposited. Changes nothing.
    Optional<List<Denomination>> planChange(int amount, List<Denomination> incoming) {
        EnumMap<Denomination, Integer> avail = new EnumMap<>(coins);
        for (Denomination d : incoming) avail.merge(d, 1, Integer::sum);
        List<Denomination> out = new ArrayList<>();
        Denomination[] all = Denomination.values();
        for (int i = all.length - 1; i >= 0 && amount > 0; i--) {
            Denomination d = all[i];
            int n = Math.min(amount / d.value, avail.getOrDefault(d, 0));
            for (int k = 0; k < n; k++) out.add(d);
            amount -= n * d.value;
        }
        return amount == 0 ? Optional.of(out) : Optional.<List<Denomination>>empty();
    }

    static String show(List<Denomination> ds) {
        StringJoiner j = new StringJoiner(", ", "[", "]");
        for (Denomination d : ds) j.add(String.valueOf(d.value));
        return j.toString();
    }
}

// ---- States ----
interface VendingState {
    String name();
    default VendingState insert(VendingMachine m, Denomination d) {
        m.log("not accepting money");
        m.returnCoins(Collections.singletonList(d));
        return this;
    }
    default VendingState select(VendingMachine m, String code) { m.log("selection ignored"); return this; }
    default VendingState cancel(VendingMachine m) { m.log("nothing to refund"); return this; }
    default VendingState dispense(VendingMachine m) { return this; }      // internal event
    default VendingState restocked(VendingMachine m) { return this; }     // internal event
}

class IdleState implements VendingState {
    static final IdleState INSTANCE = new IdleState();
    public String name() { return "Idle"; }
    public VendingState insert(VendingMachine m, Denomination d) {
        m.addToEscrow(d);
        return HasMoneyState.INSTANCE;
    }
    public VendingState select(VendingMachine m, String code) { m.log("insert money first"); return this; }
}

class HasMoneyState implements VendingState {
    static final HasMoneyState INSTANCE = new HasMoneyState();
    public String name() { return "HasMoney"; }
    public VendingState insert(VendingMachine m, Denomination d) { m.addToEscrow(d); return this; }
    public VendingState select(VendingMachine m, String code) {
        Product p = m.inventory().find(code);
        if (p == null) { m.log("unknown product " + code); return this; }
        if (m.inventory().count(code) == 0) { m.log(p.name + " is sold out, choose another or cancel"); return this; }
        int credit = m.credit();
        if (credit < p.price) {
            m.log("insufficient funds: " + p.name + " costs " + p.price + ", credit " + credit);
            return this;
        }
        Optional<List<Denomination>> change = m.cashBox().planChange(credit - p.price, m.escrowCoins());
        if (!change.isPresent()) {
            m.log("cannot make change of " + (credit - p.price) + ", insert exact amount or cancel");
            return this;
        }
        m.commitSale(p, change.get());
        return new DispensingState(p, change.get());
    }
    public VendingState cancel(VendingMachine m) { m.refundEscrow(); return IdleState.INSTANCE; }
}

class DispensingState implements VendingState {
    private final Product product;
    private final List<Denomination> change;
    DispensingState(Product product, List<Denomination> change) { this.product = product; this.change = change; }
    public String name() { return "Dispensing"; }
    public VendingState dispense(VendingMachine m) {
        m.log("dispensed " + product.name + (change.isEmpty() ? "" : ", change " + CashBox.show(change)));
        return m.inventory().allSoldOut() ? OutOfStockState.INSTANCE : IdleState.INSTANCE;
    }
}

class OutOfStockState implements VendingState {
    static final OutOfStockState INSTANCE = new OutOfStockState();
    public String name() { return "OutOfStock"; }
    public VendingState restocked(VendingMachine m) { m.log("restocked"); return IdleState.INSTANCE; }
}

// ---- Context ----
class VendingMachine {
    private final Inventory inventory;
    private final CashBox cashBox;
    private final List<Denomination> escrow = new ArrayList<>();
    private VendingState state;

    VendingMachine(Inventory inventory, CashBox cashBox) {
        this.inventory = inventory;
        this.cashBox = cashBox;
        this.state = inventory.allSoldOut() ? OutOfStockState.INSTANCE : IdleState.INSTANCE;
    }

    public synchronized void insert(Denomination d) { state = state.insert(this, d); }
    public synchronized void select(String code) {
        state = state.select(this, code);
        state = state.dispense(this);   // no-op unless the selection moved us to Dispensing
    }
    public synchronized void cancel() { state = state.cancel(this); }
    public synchronized void restock(String code, int qty) { inventory.restock(code, qty); state = state.restocked(this); }
    public synchronized String stateName() { return state.name(); }

    // used only by the states
    Inventory inventory() { return inventory; }
    CashBox cashBox() { return cashBox; }
    List<Denomination> escrowCoins() { return Collections.unmodifiableList(escrow); }
    int credit() { int sum = 0; for (Denomination d : escrow) sum += d.value; return sum; }
    void addToEscrow(Denomination d) { escrow.add(d); log("credit " + credit()); }
    void refundEscrow() { returnCoins(escrow); escrow.clear(); }
    void returnCoins(List<Denomination> coins) { log("returned " + CashBox.show(coins)); }
    void commitSale(Product p, List<Denomination> change) {
        cashBox.deposit(escrow);
        cashBox.withdraw(change);
        escrow.clear();
        inventory.takeOne(p.code);
    }
    void log(String msg) { System.out.println("  [" + state.name() + "] " + msg); }
}

public class Main {
    public static void main(String[] args) {
        Inventory inv = new Inventory();
        inv.add(new Product("A1", "Chips", 25), 1);
        inv.add(new Product("B1", "Soda", 35), 1);
        CashBox box = new CashBox();
        box.deposit(Arrays.asList(Denomination.FIVE, Denomination.TEN, Denomination.TWO, Denomination.TWO));
        VendingMachine vm = new VendingMachine(inv, box);

        System.out.println("> select A1");      vm.select("A1");
        System.out.println("> insert 20");      vm.insert(Denomination.TWENTY);
        System.out.println("> select A1");      vm.select("A1");
        System.out.println("> insert 10");      vm.insert(Denomination.TEN);
        System.out.println("> select A1");      vm.select("A1");
        System.out.println("> insert 50");      vm.insert(Denomination.FIFTY);
        System.out.println("> select A1");      vm.select("A1");
        System.out.println("> select B1");      vm.select("B1");
        System.out.println("> cancel");         vm.cancel();
        System.out.println("> insert 20, 10, 5");
        vm.insert(Denomination.TWENTY); vm.insert(Denomination.TEN); vm.insert(Denomination.FIVE);
        System.out.println("> select B1");      vm.select("B1");
        System.out.println("> insert 10");      vm.insert(Denomination.TEN);
        System.out.println("> restock A1 x5");  vm.restock("A1", 5);
        System.out.println("final state: " + vm.stateName());
    }
}
```

```output
> select A1
  [Idle] insert money first
> insert 20
  [Idle] credit 20
> select A1
  [HasMoney] insufficient funds: Chips costs 25, credit 20
> insert 10
  [HasMoney] credit 30
> select A1
  [Dispensing] dispensed Chips, change [5]
> insert 50
  [Idle] credit 50
> select A1
  [HasMoney] Chips is sold out, choose another or cancel
> select B1
  [HasMoney] cannot make change of 15, insert exact amount or cancel
> cancel
  [HasMoney] returned [50]
> insert 20, 10, 5
  [Idle] credit 20
  [HasMoney] credit 30
  [HasMoney] credit 35
> select B1
  [Dispensing] dispensed Soda
> insert 10
  [OutOfStock] not accepting money
  [OutOfStock] returned [10]
> restock A1 x5
  [OutOfStock] restocked
final state: Idle
```

The bracket shows the state *handling* each event. The change of 15 fails because the box holds 20, 10, 10, 2, 2 plus the customer's 50, and no combination makes 15; the machine keeps the credit and the cancel returns the same 50. The last soda empties every slot, so `DispensingState` hands over to `OutOfStockState`, which returns the next coin immediately.

> **Watch out:** `planChange` adds the customer's escrow to the available coins. Without that, a machine with an empty box refuses a sale that the customer's own coins could cover (pay 20 with 10 + 5 + 5 for a 10 item). With it, you must still deposit the escrow before withdrawing the change, which is exactly the order in `commitSale`.

## Concurrency and edge cases

One customer at a time does not mean one thread. The coin acceptor, keypad and cancel button are separate devices whose drivers often call in on different threads, and a "buy in app, collect at machine" feature adds a channel that races the keypad for the last item.

Every public button method on `VendingMachine` is `synchronized`, so each event and its transition finish before the next starts; a cancel can never interleave with a half-finished sale. The remote channel is the classic check-then-act race: two buyers both see "1 left". The fix is to make the check and the decrement one atomic step, with a lock or compare-and-set. The demo runs eight buyers against three sodas and always sells exactly three.

```java
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class Slot {
    private final AtomicInteger count;
    Slot(int count) { this.count = new AtomicInteger(count); }

    // check-then-act done as one atomic step: never sells a unit twice
    boolean tryTake() {
        while (true) {
            int c = count.get();
            if (c == 0) return false;
            if (count.compareAndSet(c, c - 1)) return true;
        }
    }
    int remaining() { return count.get(); }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        Slot lastSodas = new Slot(3);
        AtomicInteger sold = new AtomicInteger();
        AtomicInteger soldOut = new AtomicInteger();
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        for (int i = 0; i < 8; i++) {          // 4 keypad buyers + 4 mobile-app buyers
            pool.submit(() -> {
                start.await();
                if (lastSodas.tryTake()) sold.incrementAndGet(); else soldOut.incrementAndGet();
                return null;
            });
        }
        start.countDown();
        pool.shutdown();
        boolean done = pool.awaitTermination(5, TimeUnit.SECONDS);
        System.out.println("finished in time: " + done);
        System.out.println("sold: " + sold.get() + ", sold-out replies: " + soldOut.get()
                + ", remaining: " + lastSodas.remaining());
    }
}
```

```output
finished in time: true
sold: 3, sold-out replies: 5, remaining: 0
```

`tryTake` is the standard compare-and-set retry loop from [Atomic Operations and CAS](#atomic-operations-and-cas); a plain `if (count > 0) count--` on a shared `int` could sell more than three.

Edge cases to mention:

- **Select before paying:** `IdleState` answers "insert money first" and stays idle.
- **Credit below price:** "insufficient funds" showing the price and the current credit; no coins move.
- **Cannot make change:** refuse the sale, keep the credit, suggest exact money; never sell and owe the customer.
- **Cancel returns the same coins:** the escrow list is returned as is, so a 50 note comes back as a 50 note, not as five 10s.
- **Last unit of the last product:** the machine moves to `OutOfStockState` and refuses money instead of accepting a coin it can only return later.
- **Coin inserted while dispensing:** here dispensing finishes inside the same `synchronized` `select`, so the coin simply waits for the lock. If dispensing becomes asynchronous (a slow motor), the default `insert` in `DispensingState` rejects and returns the coin, so a fast customer does not lose money between sales.
- **Greedy change can miss a valid answer:** with a limited box (one 50, three 20s, nothing else) greedy fails to make 60 even though 20 + 20 + 20 works. Either restrict denominations to a canonical set and keep the box stocked with small coins, or use the dynamic-programming change maker shown below.

## Follow-ups interviewers ask

**1. "Make change optimally; greedy is not always right."** Extract `ChangeMaker` from `CashBox`. `HasMoneyState` and `VendingMachine` do not change; only the object that plans change does.

```java
interface ChangeMaker {
    Optional<List<Denomination>> plan(int amount, Map<Denomination, Integer> available);
}

// Bounded coin change: fewest coins using what is actually in the box.
class FewestCoinsChangeMaker implements ChangeMaker {
    public Optional<List<Denomination>> plan(int amount, Map<Denomination, Integer> available) {
        int[] best = new int[amount + 1];
        List<List<Denomination>> used = new ArrayList<>();
        Arrays.fill(best, Integer.MAX_VALUE);
        best[0] = 0;
        for (int i = 0; i <= amount; i++) used.add(new ArrayList<Denomination>());
        for (Map.Entry<Denomination, Integer> e : available.entrySet()) {
            int v = e.getKey().value;
            for (int k = 0; k < e.getValue(); k++) {            // each physical coin once
                for (int a = amount; a >= v; a--) {
                    if (best[a - v] != Integer.MAX_VALUE && best[a - v] + 1 < best[a]) {
                        best[a] = best[a - v] + 1;
                        used.set(a, new ArrayList<>(used.get(a - v)));
                        used.get(a).add(e.getKey());
                    }
                }
            }
        }
        return best[amount] == Integer.MAX_VALUE ? Optional.<List<Denomination>>empty() : Optional.of(used.get(amount));
    }
}
```

`CashBox` gets a `ChangeMaker` in its constructor. That is the Open/Closed Principle in action: the new algorithm is a new class, and the state machine never notices.

**2. "Add card payments."** Add a `PaymentMethod` interface (`authorize`, `capture`, `voidAuth`) and a `CardPendingState`; `IdleState` gains one transition. Inventory, cash box and other states do not change. The commit order becomes authorize, dispense, capture, and void on failure.

**3. "Add a maintenance mode for the operator."** One new `MaintenanceState` that refuses money, allows cash collection and restock, and returns to `IdleState` on exit. Entering it from `HasMoneyState` must refund first. The Practice section solves this one.

**4. "Products can jam."** The motor reports success or failure; `DispensingState` gains a failure branch that refunds and marks the slot faulty in `Inventory`. `CashBox` does not change.

**5. "Send a low-stock alert to the operator."** Now Observer earns its place: `Inventory` publishes `StockChanged` events and an `AlertService` subscribes. The states stay unchanged because they only call `takeOne`.

**6. "Support a basket: buy two items with one payment."** The credit stays in escrow across selections, so `DispensingState` returns to `HasMoneyState` when credit remains instead of paying it all out as change. The change happens at "finish" or cancel. This touches the two state classes only.

## Common mistakes

- **One `switch (status)` in every method.** Fix: one class per state, each returning its successor, with default refusals in the interface.
- **Mixing customer coins with the machine's coins.** Cancel then cannot return the exact coins. Fix: a separate escrow list, merged only in `commitSale`.
- **Deducting stock or credit before all checks pass.** A failed change plan then leaves the machine with a missing product and no sale. Fix: plan first (stock, price, change), mutate last, all in one method under one lock.
- **Using `double` for money.** Floating-point rounding makes 0.1 + 0.2 not equal 0.3. Fix: store integer minor units (paise, cents) as `int` or `long`.
- **Sharing a state instance that stores per-sale data.** Two machines would see each other's product. Fix: shared states must be stateless; create per-sale states such as `DispensingState` fresh.
- **Silent no-ops for illegal buttons.** Fix: every refusal shows a message, and money inserted in a refusing state is returned at once.
- **Public `setState`.** Any caller can jump to `DispensingState` and get free snacks. Fix: transitions come only from state methods; helpers the states need are package-private.

## Interview questions

**Q: Why use the State pattern here instead of an enum and a switch?**
Because the same three or four events behave differently in every phase, and new phases are a common follow-up. With classes, each state's rules sit together and adding a state does not touch the others. An enum with constant-specific methods is a fine middle ground when the states carry no data, but `DispensingState` here carries the product and change for one sale.

**Q: Where does the "can we make change?" check go, and why there?**
In `HasMoneyState.select`, after the stock and price checks and before any mutation. It must happen before the commit because the answer decides whether the sale exists at all. Putting it after the stock decrement would force you to write rollback code.

**Q: Why does `planChange` include the customer's inserted coins?**
Because those coins will be in the box the moment the sale commits, and a machine that ignores them refuses sales it could complete. The method does not deposit them; it only plans with them, and `commitSale` deposits before it withdraws.

**Q: How do you keep the money correct if the motor fails after the sale is committed?**
Give `DispensingState` a failure branch that refunds the price and restores the stock count, or commit only after the drop sensor confirms the product fell. As with an ATM, never keep money for goods that were not delivered.

**Q: Why are three of the states singletons but `DispensingState` is not?**
`IdleState`, `HasMoneyState` and `OutOfStockState` hold no fields, so sharing them is safe and cheap. `DispensingState` carries the product and the change list of one particular sale. Sharing it would leak one sale's data into another machine or another sale.

**Q: Follow-up: the operator wants to accept a new 100 note. What changes?**
Only the `Denomination` enum gets a new constant. Change making iterates over `Denomination.values()`, so it picks the new note up automatically. No state class changes, which is a good sign the money model is in the right place.

**Q: Follow-up: an app lets users buy remotely and collect at the machine. What breaks?**
Two channels can now race for the last unit, so stock must be reserved atomically when the app order is placed, and the keypad must see the reservation. Make the count check and decrement one atomic step (a lock or compare-and-set) and treat a reserved unit as unavailable for walk-up sales. The rest of the state machine stays the same.

**Q: Follow-up: what if the machine must never refuse a sale because of change?**
Show an "exact change only" indicator, computed from the box contents, before customers insert money. That is a new query on `CashBox`; the alternative, stored credit, needs a customer identity and is a much bigger feature.

## Practice

Add a `MaintenanceState`. An operator can enter maintenance from idle or from a state that holds a customer's credit; in the second case the customer's money must be refunded first. In maintenance the machine refuses coins (returning them), allows `collectCash()` which empties the cash box, and `exitMaintenance()` returns to idle. `collectCash()` outside maintenance must be refused. Keep the State pattern: no status switches in the machine.

**Hint:** Add the three new events to the state interface with refusing default methods, then override them only in the states where they are legal.

<details>
<summary>Show solution</summary>

The new events get default refusals, so `Idle` and `HasMoney` override only `enterMaintenance`, and `Maintenance` overrides only `collectCash` and `exitMaintenance`. `HasMoney.enterMaintenance` refunds before switching, so customer money is never trapped inside a machine that has just stopped selling. The machine class only gained three one-line delegating methods.

```java
interface MachineState {
    String name();
    default MachineState insert(Machine m, int amount) { m.log("refused, returned " + amount); return this; }
    default MachineState cancel(Machine m) { m.log("nothing to refund"); return this; }
    default MachineState enterMaintenance(Machine m) { m.log("refused: already in maintenance"); return this; }
    default MachineState collectCash(Machine m) { m.log("refused: open maintenance mode first"); return this; }
    default MachineState exitMaintenance(Machine m) { m.log("refused: not in maintenance"); return this; }
}

class Idle implements MachineState {
    public String name() { return "Idle"; }
    public MachineState insert(Machine m, int amount) { m.addCredit(amount); return new HasMoney(); }
    public MachineState enterMaintenance(Machine m) { m.log("maintenance started"); return new Maintenance(); }
}

class HasMoney implements MachineState {
    public String name() { return "HasMoney"; }
    public MachineState insert(Machine m, int amount) { m.addCredit(amount); return this; }
    public MachineState cancel(Machine m) { m.refund(); return new Idle(); }
    public MachineState enterMaintenance(Machine m) {
        m.refund();                                   // customer money never gets trapped
        m.log("maintenance started");
        return new Maintenance();
    }
}

class Maintenance implements MachineState {
    public String name() { return "Maintenance"; }
    public MachineState collectCash(Machine m) { m.log("collected " + m.emptyCashBox()); return this; }
    public MachineState exitMaintenance(Machine m) { m.log("back in service"); return new Idle(); }
}

class Machine {
    private MachineState state = new Idle();
    private int credit;
    private int cashBox = 120;

    synchronized void insert(int amount) { state = state.insert(this, amount); }
    synchronized void cancel() { state = state.cancel(this); }
    synchronized void enterMaintenance() { state = state.enterMaintenance(this); }
    synchronized void collectCash() { state = state.collectCash(this); }
    synchronized void exitMaintenance() { state = state.exitMaintenance(this); }

    void addCredit(int amount) { credit += amount; log("credit " + credit); }
    void refund() { log("refunded " + credit); credit = 0; }
    int emptyCashBox() { int c = cashBox; cashBox = 0; return c; }
    void log(String msg) { System.out.println("  [" + state.name() + "] " + msg); }
}

public class Main {
    public static void main(String[] args) {
        Machine m = new Machine();
        System.out.println("> collect cash");      m.collectCash();
        System.out.println("> insert 20");         m.insert(20);
        System.out.println("> enter maintenance"); m.enterMaintenance();
        System.out.println("> insert 10");         m.insert(10);
        System.out.println("> collect cash");      m.collectCash();
        System.out.println("> exit maintenance");  m.exitMaintenance();
        System.out.println("> insert 10");         m.insert(10);
    }
}
```

```output
> collect cash
  [Idle] refused: open maintenance mode first
> insert 20
  [Idle] credit 20
> enter maintenance
  [HasMoney] refunded 20
  [HasMoney] maintenance started
> insert 10
  [Maintenance] refused, returned 10
> collect cash
  [Maintenance] collected 120
> exit maintenance
  [Maintenance] back in service
> insert 10
  [Idle] credit 10
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Lifecycle with money in flight: State plus safe commit |
| States | Idle, HasMoney, Dispensing, OutOfStock; each returns the next state |
| Money | Escrow separate from the cash box; integers, never `double` |
| Sale order | Check product, stock, credit, change; only then commit |
| Cancel | Returns the exact inserted coins from escrow |
| Change making | Greedy can fail with a limited box; plug in a DP `ChangeMaker` |
| Concurrency | `synchronized` buttons; atomic check-and-decrement for stock |
| Not used | Observer for the display until there are several listeners |

## Quiz

```quiz
[
  {"q": "In this design, which class decides that selecting a product before inserting money is refused?", "options": ["VendingMachine, with a switch on a status field", "IdleState, in its select method", "Inventory, when the count is checked", "CashBox, when change is planned"], "answer": 1, "why": "Each state owns the meaning of each event; IdleState answers select with 'insert money first' and returns itself."},
  {"q": "Why is the customer's money kept in an escrow list instead of being added to the cash box on insert?", "options": ["Escrow is faster to sum", "The cash box cannot store notes", "So cancel can return the exact coins and a failed sale needs no rollback", "Java collections cannot be merged later"], "answer": 2, "why": "Keeping inserted coins separate means a cancel or a refused sale returns them untouched, and they are merged only when the sale commits."},
  {"q": "The box holds one 50 and three 20s. A customer is owed 60. What does the greedy change maker do?", "options": ["Returns 20, 20, 20", "Returns 50 and owes 10", "Returns 50, 20 and keeps the difference", "Fails, although a valid answer exists"], "answer": 3, "why": "Greedy takes the 50 first, cannot make the remaining 10, and stops; a bounded dynamic-programming change maker would find 20 + 20 + 20."},
  {"q": "Which state instances can safely be shared by every machine?", "options": ["IdleState, HasMoneyState and OutOfStockState, because they hold no fields", "DispensingState, because it is short-lived", "All states, because state objects are always immutable", "None, because sharing breaks the State pattern"], "answer": 0, "why": "Only stateless states are safe to share; DispensingState carries one sale's product and change."},
  {"q": "A remote app and the keypad both try to buy the last soda at the same time. What prevents selling it twice?", "options": ["Marking the count field final", "Making the check of the count and its decrement one atomic step", "Printing a sold-out message faster", "Using a LinkedHashMap for the inventory"], "answer": 1, "why": "The race is check-then-act; a lock or a compare-and-set loop makes the check and the decrement indivisible."}
]
```
