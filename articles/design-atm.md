---
title: Design an ATM
importance: High
minutes: 24
summary: An ATM with session states, PIN lockout, a note-dispensing chain and an ordered, idempotent withdrawal that reverses on failure.
---

> **In one line:** An ATM is a session state machine wrapped around one dangerous operation, and the interview is really about doing that operation in the right order: check the notes, debit with an idempotent id, dispense, and reverse the debit if the cash never comes out.

> **Analogy:** A bank teller checks your ID, looks in the drawer to see whether they have the right notes, writes the withdrawal into the ledger with a slip number, counts out the cash, and tears up the slip if the drawer jams. If you ask twice with the same slip, they show you the first slip instead of paying again. Where the analogy breaks: the teller and the ledger are in the same room, while the ATM talks to the bank over a network that can drop the reply to a request that actually succeeded.

"Design an ATM. A customer inserts a card, enters a PIN, and can withdraw cash. Think about what goes wrong." The shape of the problem is **a session lifecycle plus a distributed money operation**. The lifecycle is a textbook State pattern and gets you a pass. The distinction comes from the withdrawal: the account lives in the bank, the cash in the machine, and the two can disagree. A strong answer makes the order of steps explicit, makes the bank call safe to retry, and shows where a failure triggers a reversal.

## Requirements

### Clarifying questions

1. **Which operations?** Withdrawal is the core; balance inquiry and deposit are follow-ups. Assume withdrawal plus card eject.
2. **Who verifies the PIN and counts failed attempts?** The bank, not the ATM, so that three wrong tries across different ATMs still block the card. Assume 3 attempts.
3. **What happens on the third wrong PIN?** The card is blocked at the bank and the ATM retains the card.
4. **Which notes are loaded?** Four cassettes: 2000, 500, 200, 100. Any of them can run out. Amounts must be positive multiples of 100.
5. **Must the ATM pay the exact amount with what it holds?** Yes; if no combination of loaded notes makes the amount, refuse before touching the account.
6. **What if the dispenser jams after the account is debited?** Reverse the debit and tell the customer. Assume jams are detected by the hardware.
7. **What if the network drops the bank's reply?** The ATM retries with the same transaction id; the bank must not debit twice.
8. **One session at a time per ATM?** Yes. But one account can be used from two ATMs at once (a joint account or a copied card), so the bank must be safe under concurrency.

> **Interview tip:** Questions 6 and 7 are the ones interviewers wait for. Ask them yourself, and the rest of the round discusses your answer instead of hunting for the hole in your design.

### Functional

- Insert a card, enter a PIN, withdraw cash, eject the card.
- Reject any action that is not valid in the current session state (withdraw without PIN, PIN without card).
- Lock the card after 3 consecutive wrong PINs and retain it.
- Validate the amount (positive multiple of 100) and check that the loaded notes can make it.
- Debit the account through the bank, dispense notes, and report the new balance.
- Reverse the debit if the dispenser fails.
- Decline cleanly on insufficient funds.

### Non-functional

- **No money created or lost:** the account and the cash must agree after every failure.
- **Idempotency:** every withdrawal has a unique transaction id; retrying with the same id gives the same answer and debits once.
- **Concurrency:** the bank must handle simultaneous withdrawals on the same account without overdrawing.
- **Security:** the ATM never stores or compares PINs; it forwards them to the bank (encrypted, in real systems).
- **Extensibility:** new transaction types and denominations without rewriting the session logic.

### Out of scope

Deposits, transfers, receipts, fees, daily limits, multiple currencies, PIN encryption, card network routing and the cassette hardware protocol. The bank beyond the `BankService` contract is faked in memory.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Atm` | Context: holds the session state and card, orchestrates a withdrawal in strict order | `insertCard`, `enterPin`, `withdraw`, `ejectCard`, `withdrawCash` |
| `AtmState` | Interface: what each customer action means in the current state | `insertCard`, `enterPin`, `withdraw`, `ejectCard` |
| `IdleState`, `CardInsertedState`, `AuthenticatedState` | The session phases; each returns the next state | the actions they allow |
| `BankService` | Contract with the bank: PIN check, idempotent debit, reversal | `verifyPin`, `debit`, `reverse`, `balance` |
| `InMemoryBank` | Test implementation: accounts, PIN attempt counter, processed transaction ids | same as above |
| `PinResult`, `DebitResult` | Immutable answers from the bank | fields only |
| `CashDispenser` | Plans which notes to give and asks the mechanism to eject them | `plan`, `dispense` |
| `NoteDispenser` | One link in the chain: one denomination and its note count | `plan`, `commit`, `linkTo` |
| `DispenseMechanism` | The hardware port: eject notes, report success or jam | `eject` |

**Relationships.** `Atm` **composes** its `CashDispenser` and has an **association** with one current `AtmState`. It depends on an injected `BankService` interface ([Dependency Inversion](#dependency-inversion-principle-dip)), so the flow does not know whether the bank is a network client or a fake. `CashDispenser` **composes** the chain of `NoteDispenser` links and **aggregates** a `DispenseMechanism` supplied from outside (the hardware driver outlives any one dispenser object). `InMemoryBank` **realizes** `BankService`. States use the `Atm` only through method arguments.

## Class diagram

```mermaid
classDiagram
    class Atm {
        -String atmId
        -BankService bank
        -CashDispenser dispenser
        -AtmState state
        -String card
        +insertCard(String cardNo)
        +enterPin(String pin)
        +withdraw(int amount)
        +ejectCard()
        ~withdrawCash(int amount)
    }
    class AtmState {
        <<interface>>
        +name() String
        +insertCard(Atm atm, String cardNo) AtmState
        +enterPin(Atm atm, String pin) AtmState
        +withdraw(Atm atm, int amount) AtmState
        +ejectCard(Atm atm) AtmState
    }
    class IdleState
    class CardInsertedState
    class AuthenticatedState
    class BankService {
        <<interface>>
        +verifyPin(String cardNo, String pin) PinResult
        +debit(String txnId, String cardNo, long amount) DebitResult
        +reverse(String txnId)
        +balance(String cardNo) long
    }
    class InMemoryBank
    class DebitResult {
        ~boolean ok
        ~String message
        ~long balanceAfter
    }
    class PinResult {
        <<enumeration>>
        OK
        WRONG
        BLOCKED
    }
    class CashDispenser {
        ~plan(int amount) Optional
        ~dispense(Map plan) boolean
    }
    class NoteDispenser {
        -int denomination
        -int count
        -NoteDispenser next
        ~plan(int amount, Map plan) boolean
        ~commit(Map plan)
        ~linkTo(NoteDispenser next) NoteDispenser
    }
    class DispenseMechanism {
        <<interface>>
        +eject(Map notes) boolean
    }
    Atm --> AtmState : current
    AtmState <|.. IdleState
    AtmState <|.. CardInsertedState
    AtmState <|.. AuthenticatedState
    Atm --> BankService
    BankService <|.. InMemoryBank
    BankService ..> DebitResult
    BankService ..> PinResult
    Atm *-- CashDispenser
    CashDispenser *-- NoteDispenser : head
    NoteDispenser --> NoteDispenser : next
    CashDispenser o-- DispenseMechanism
```

## Patterns and why

**State, in `AtmState` with `IdleState`, `CardInsertedState` and `AuthenticatedState`.** Each customer action is legal in only one or two states. The interface's default methods refuse; each state overrides what it allows and returns the next state. The wrong-PIN loop stays in `CardInsertedState`, and a blocked card sends the session back to `IdleState` with the card retained. This keeps **Single Responsibility** per state and makes new phases (say, `ReceiptPrintingState`) additions rather than edits. See [State](#state).

**Chain of Responsibility, in `NoteDispenser`.** Each link handles one denomination: it takes as many notes as it can and passes the remainder on. Unlike the textbook chain, a link **backs off** one note at a time if the rest of the chain cannot pay the remainder, so 600 with no 100s comes out as three 200s instead of failing. Adding a 50 cassette is one more link, which is the **Open/Closed Principle**. See [Chain of Responsibility](#chain-of-responsibility).

**Dependency inversion through `BankService` and `DispenseMechanism`.** Both external systems sit behind interfaces, so `main` tests the withdrawal with an in-memory bank and a lambda that jams on the third eject. That is why the failure paths are easy to demonstrate.

**Idempotency key, in `BankService.debit(txnId, ...)`.** Not a GoF pattern, but the most important design decision in the problem. The ATM generates a transaction id (`ATM7-0002`) before calling the bank; the bank stores the result per id and returns it on any retry. See [Idempotency](#idempotency).

**Deliberately not used: Command for transactions.** `WithdrawCommand` objects with `execute()` and `undo()` add classes without removing code while there is one transaction type, and "undo" of a withdrawal is not local anyway: it is a reversal request to the bank. Introduce Command when several transaction types need queueing, logging or a common menu.

> **Key insight:** The order inside `withdrawCash` is the design. Validate, plan notes, debit, dispense, reverse on failure. Each step is placed so that a failure at that step leaves nothing to clean up, except the one step that cannot avoid it (dispensing after a debit), which has an explicit compensation.

## Key flow

```mermaid
sequenceDiagram
    actor Customer
    participant ATM as Atm
    participant Auth as AuthenticatedState
    participant CD as CashDispenser
    participant Bank as BankService
    participant HW as DispenseMechanism
    Customer->>ATM: withdraw(700)
    ATM->>Auth: withdraw(atm, 700)
    Auth->>ATM: withdrawCash(700)
    ATM->>CD: plan(700)
    CD-->>ATM: 500 x1, 200 x1
    ATM->>Bank: debit("ATM7-0003", card, 700)
    Bank-->>ATM: ok, balance 200
    ATM->>CD: dispense(plan)
    CD->>HW: eject(plan)
    HW-->>CD: false (jam)
    CD-->>ATM: false
    ATM->>Bank: reverse("ATM7-0003")
    ATM-->>Customer: dispense failed, debit reversed
```

This is the failure path, because that is what interviewers probe. The note plan comes first because it is a free local check. The debit comes next, with a fresh transaction id, because cash must never leave before the bank agrees. On a jam the note counts are not committed and the ATM reverses the same transaction id; reversal is idempotent too, so a retried reversal never credits twice.

## Code

One file, the whole design. The scenario covers an action before login, a wrong PIN, a plan that needs the chain to back off, an invalid amount, an amount the loaded notes cannot make, a jam with reversal, insufficient funds, a card blocked after three wrong PINs, and a network retry of an already processed transaction.

```java
import java.util.*;

// ---- Bank side ----
enum PinResult { OK, WRONG, BLOCKED }

final class DebitResult {
    final boolean ok;
    final String message;
    final long balanceAfter;
    DebitResult(boolean ok, String message, long balanceAfter) {
        this.ok = ok; this.message = message; this.balanceAfter = balanceAfter;
    }
}

interface BankService {
    PinResult verifyPin(String cardNo, String pin);
    DebitResult debit(String txnId, String cardNo, long amount);   // idempotent per txnId
    void reverse(String txnId);                                     // idempotent too
    long balance(String cardNo);
}

class InMemoryBank implements BankService {
    static final int MAX_PIN_ATTEMPTS = 3;
    private static final class Account {
        final String pin; long balance; int failedPins; boolean blocked;
        Account(String pin, long balance) { this.pin = pin; this.balance = balance; }
    }
    private static final class Debit {
        final String cardNo; final long amount; final DebitResult result; boolean reversed;
        Debit(String cardNo, long amount, DebitResult result) { this.cardNo = cardNo; this.amount = amount; this.result = result; }
    }
    private final Map<String, Account> accounts = new HashMap<>();
    private final Map<String, Debit> debits = new HashMap<>();   // txnId -> what happened

    void open(String cardNo, String pin, long balance) { accounts.put(cardNo, new Account(pin, balance)); }

    public synchronized PinResult verifyPin(String cardNo, String pin) {
        Account a = accounts.get(cardNo);
        if (a == null || a.blocked) return PinResult.BLOCKED;
        if (a.pin.equals(pin)) { a.failedPins = 0; return PinResult.OK; }
        a.failedPins++;
        if (a.failedPins >= MAX_PIN_ATTEMPTS) { a.blocked = true; return PinResult.BLOCKED; }
        return PinResult.WRONG;
    }

    public synchronized DebitResult debit(String txnId, String cardNo, long amount) {
        Debit seen = debits.get(txnId);
        if (seen != null) return seen.result;                    // retry: same answer, no second debit
        Account a = accounts.get(cardNo);
        DebitResult r;
        if (a.balance < amount) {
            r = new DebitResult(false, "insufficient funds", a.balance);
        } else {
            a.balance -= amount;
            r = new DebitResult(true, "ok", a.balance);
        }
        debits.put(txnId, new Debit(cardNo, amount, r));
        return r;
    }

    public synchronized void reverse(String txnId) {
        Debit d = debits.get(txnId);
        if (d == null || !d.result.ok || d.reversed) return;
        d.reversed = true;
        accounts.get(d.cardNo).balance += d.amount;
    }

    public synchronized long balance(String cardNo) { return accounts.get(cardNo).balance; }
}

// ---- Cash dispenser: Chain of Responsibility over denominations ----
class NoteDispenser {
    private final int denomination;
    private int count;
    private NoteDispenser next;
    NoteDispenser(int denomination, int count) { this.denomination = denomination; this.count = count; }
    NoteDispenser linkTo(NoteDispenser next) { this.next = next; return next; }

    // Take as many notes as possible, pass the rest down; back off one note at a time if the rest fails.
    boolean plan(int amount, Map<Integer, Integer> plan) {
        for (int n = Math.min(amount / denomination, count); n >= 0; n--) {
            int rest = amount - n * denomination;
            if (rest == 0 || (next != null && next.plan(rest, plan))) {
                if (n > 0) plan.put(denomination, n);
                return true;
            }
        }
        return false;
    }
    void commit(Map<Integer, Integer> plan) {
        count -= plan.getOrDefault(denomination, 0);
        if (next != null) next.commit(plan);
    }
}

interface DispenseMechanism { boolean eject(Map<Integer, Integer> notes); }

class CashDispenser {
    private final NoteDispenser head;
    private final DispenseMechanism mechanism;
    CashDispenser(NoteDispenser head, DispenseMechanism mechanism) { this.head = head; this.mechanism = mechanism; }

    Optional<Map<Integer, Integer>> plan(int amount) {
        Map<Integer, Integer> plan = new TreeMap<>(Collections.reverseOrder());
        return head.plan(amount, plan) ? Optional.of(plan) : Optional.<Map<Integer, Integer>>empty();
    }
    boolean dispense(Map<Integer, Integer> plan) {
        if (!mechanism.eject(plan)) return false;
        head.commit(plan);
        return true;
    }
}

// ---- Session states ----
interface AtmState {
    String name();
    default AtmState insertCard(Atm atm, String cardNo) { atm.log("refused: card already inside"); return this; }
    default AtmState enterPin(Atm atm, String pin) { atm.log("refused: no card"); return this; }
    default AtmState withdraw(Atm atm, int amount) { atm.log("refused: not authenticated"); return this; }
    default AtmState ejectCard(Atm atm) { atm.log("refused: no card"); return this; }
}

class IdleState implements AtmState {
    public String name() { return "Idle"; }
    public AtmState insertCard(Atm atm, String cardNo) { atm.startSession(cardNo); return new CardInsertedState(); }
}

class CardInsertedState implements AtmState {
    public String name() { return "CardInserted"; }
    public AtmState enterPin(Atm atm, String pin) {
        switch (atm.bank().verifyPin(atm.card(), pin)) {
            case OK:    atm.log("PIN ok"); return new AuthenticatedState();
            case WRONG: atm.log("wrong PIN"); return this;
            default:    atm.endSession(false); return new IdleState();
        }
    }
    public AtmState ejectCard(Atm atm) { atm.endSession(true); return new IdleState(); }
}

class AuthenticatedState implements AtmState {
    public String name() { return "Authenticated"; }
    public AtmState enterPin(Atm atm, String pin) { atm.log("refused: already authenticated"); return this; }
    public AtmState withdraw(Atm atm, int amount) { atm.withdrawCash(amount); return this; }
    public AtmState ejectCard(Atm atm) { atm.endSession(true); return new IdleState(); }
}

// ---- Context ----
class Atm {
    private final String atmId;
    private final BankService bank;
    private final CashDispenser dispenser;
    private AtmState state = new IdleState();
    private String card;
    private int seq;

    Atm(String atmId, BankService bank, CashDispenser dispenser) { this.atmId = atmId; this.bank = bank; this.dispenser = dispenser; }

    public synchronized void insertCard(String cardNo) { state = state.insertCard(this, cardNo); }
    public synchronized void enterPin(String pin) { state = state.enterPin(this, pin); }
    public synchronized void withdraw(int amount) { state = state.withdraw(this, amount); }
    public synchronized void ejectCard() { state = state.ejectCard(this); }

    BankService bank() { return bank; }
    String card() { return card; }
    void startSession(String cardNo) { card = cardNo; log("card " + cardNo + " read"); }
    void endSession(boolean returnCard) { log(returnCard ? "card returned" : "card blocked and retained"); card = null; }

    // Strict order: validate, plan notes, debit, dispense, reverse on failure.
    void withdrawCash(int amount) {
        if (amount <= 0 || amount % 100 != 0) { log("amount must be a positive multiple of 100"); return; }
        Optional<Map<Integer, Integer>> plan = dispenser.plan(amount);
        if (!plan.isPresent()) { log("cannot dispense " + amount + " with the notes loaded"); return; }
        String txnId = atmId + "-" + String.format("%04d", ++seq);
        DebitResult r = bank.debit(txnId, card, amount);
        if (!r.ok) { log(txnId + " declined: " + r.message); return; }
        if (!dispenser.dispense(plan.get())) {
            bank.reverse(txnId);
            log(txnId + " dispense jammed, debit reversed");
            return;
        }
        log(txnId + " dispensed " + plan.get() + ", balance " + r.balanceAfter);
    }

    void log(String msg) { System.out.println("  [" + state.name() + "] " + msg); }
}

public class Main {
    public static void main(String[] args) {
        InMemoryBank bank = new InMemoryBank();
        bank.open("4111", "1234", 6000);
        bank.open("5222", "9999", 3000);

        int[] ejects = {0};
        DispenseMechanism jamsOnThirdEject = notes -> ++ejects[0] != 3;
        NoteDispenser head = new NoteDispenser(2000, 2);
        head.linkTo(new NoteDispenser(500, 4)).linkTo(new NoteDispenser(200, 5)).linkTo(new NoteDispenser(100, 0));
        Atm atm = new Atm("ATM7", bank, new CashDispenser(head, jamsOnThirdEject));

        System.out.println("> withdraw 500");     atm.withdraw(500);
        System.out.println("> insert 4111");      atm.insertCard("4111");
        System.out.println("> pin 1111");         atm.enterPin("1111");
        System.out.println("> pin 1234");         atm.enterPin("1234");
        System.out.println("> withdraw 600");     atm.withdraw(600);
        System.out.println("> withdraw 750");     atm.withdraw(750);
        System.out.println("> withdraw 4500");    atm.withdraw(4500);
        System.out.println("> withdraw 800");     atm.withdraw(800);
        System.out.println("> withdraw 700");     atm.withdraw(700);
        System.out.println("> withdraw 1500");    atm.withdraw(1500);
        System.out.println("> eject");            atm.ejectCard();

        System.out.println("> insert 5222, three wrong PINs");
        atm.insertCard("5222");
        atm.enterPin("0000"); atm.enterPin("1111"); atm.enterPin("2222");
        System.out.println("> pin 9999");         atm.enterPin("9999");

        System.out.println("> network retry of ATM7-0002");
        DebitResult again = bank.debit("ATM7-0002", "4111", 4500);
        System.out.println("  replayed result ok=" + again.ok + ", balance " + bank.balance("4111"));
    }
}
```

```output
> withdraw 500
  [Idle] refused: not authenticated
> insert 4111
  [Idle] card 4111 read
> pin 1111
  [CardInserted] wrong PIN
> pin 1234
  [CardInserted] PIN ok
> withdraw 600
  [Authenticated] ATM7-0001 dispensed {200=3}, balance 5400
> withdraw 750
  [Authenticated] amount must be a positive multiple of 100
> withdraw 4500
  [Authenticated] ATM7-0002 dispensed {2000=2, 500=1}, balance 900
> withdraw 800
  [Authenticated] cannot dispense 800 with the notes loaded
> withdraw 700
  [Authenticated] ATM7-0003 dispense jammed, debit reversed
> withdraw 1500
  [Authenticated] ATM7-0004 declined: insufficient funds
> eject
  [Authenticated] card returned
> insert 5222, three wrong PINs
  [Idle] card 5222 read
  [CardInserted] wrong PIN
  [CardInserted] wrong PIN
  [CardInserted] card blocked and retained
> pin 9999
  [Idle] refused: no card
> network retry of ATM7-0002
  replayed result ok=true, balance 900
```

`ATM7-0001` dispensed three 200s: the 500 link tried one 500, the rest of the chain could not make 100 (no 100s loaded), so it backed off. The 800 request is refused before any transaction id exists, because the cassettes now hold three 500s and two 200s. `ATM7-0003` is the jam: the bank debited 700, the eject failed, and the reversal restored the balance to 900. The replay of `ATM7-0002` returns the stored answer and does not touch the balance.

> **Watch out:** Do not generate the transaction id inside the retry loop. The id must be created once per customer intent (one press of "withdraw 700") and reused for every retry and for the reversal. A new id per attempt turns every network timeout into a possible double debit.

## Concurrency and edge cases

The ATM's public methods are `synchronized`, so the keypad and card reader cannot interleave half-finished transitions. The real contention is at the bank: one account can be hit from two ATMs at once (a joint account, a cloned card), and one transaction can arrive twice when an ATM retries. One rule handles both: **check the balance, debit and record the transaction id as one atomic step**. Here that is a `synchronized` method; in a real bank it is a database transaction with a unique constraint on the id and a conditional update ("balance = balance - 700 where balance >= 700").

The demo runs ten ATMs withdrawing 1000 each from a 5000 joint account, then six retries of one withdrawal with the same transaction id.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class Bank {
    private long balance;
    private final Map<String, Boolean> processed = new HashMap<>();   // txnId -> approved?
    Bank(long balance) { this.balance = balance; }

    // One lock makes "check balance, debit, remember txnId" a single atomic step.
    synchronized boolean debit(String txnId, long amount) {
        Boolean seen = processed.get(txnId);
        if (seen != null) return seen;
        boolean ok = balance >= amount;
        if (ok) balance -= amount;
        processed.put(txnId, ok);
        return ok;
    }
    synchronized long balance() { return balance; }
}

public class Main {
    static int race(Bank bank, int threads, boolean sameTxnId) throws InterruptedException {
        AtomicInteger approved = new AtomicInteger();
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        for (int i = 0; i < threads; i++) {
            String txnId = sameTxnId ? "ATM9-0001" : "ATM" + i + "-0001";
            pool.submit(() -> {
                start.await();
                if (bank.debit(txnId, 1000)) approved.incrementAndGet();
                return null;
            });
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        return approved.get();
    }

    public static void main(String[] args) throws InterruptedException {
        Bank joint = new Bank(5000);
        int ok = race(joint, 10, false);
        System.out.println("10 ATMs withdraw 1000 from a 5000 joint account");
        System.out.println("  approved " + ok + ", balance " + joint.balance());

        Bank retried = new Bank(5000);
        int replies = race(retried, 6, true);
        System.out.println("1 withdrawal of 1000 retried 6 times with the same txnId");
        System.out.println("  approved replies " + replies + ", balance " + retried.balance());
    }
}
```

```output
10 ATMs withdraw 1000 from a 5000 joint account
  approved 5, balance 0
1 withdrawal of 1000 retried 6 times with the same txnId
  approved replies 6, balance 4000
```

Exactly five withdrawals are approved. All six retries get the same "approved" answer but only one debit happens, so whichever reply arrives, the ATM dispenses once. Without the lock, two threads could both pass the balance check, the classic check-then-act race from [Thread Safety](#thread-safety).

Edge cases to mention:

- **Action in the wrong state:** withdraw before PIN, PIN before card, eject with no card are refused by default methods.
- **Wrong PIN count lives at the bank:** moving to another ATM does not reset it; a correct PIN resets the count to zero.
- **Third wrong PIN:** the bank blocks the card; the ATM retains it and returns to idle.
- **Amount not a multiple of the smallest note:** refused before any bank call.
- **Notes cannot make the amount:** refused before the debit, so no reversal is ever needed for this case.
- **Dispense jam after debit:** reverse with the same transaction id; the note counts are committed only after a successful eject.
- **Reply lost after a successful debit:** retry with the same id; the bank returns the stored result.
- **Reversal message lost:** retry it; `reverse` ignores an id it has already reversed.
- **Partial eject:** if some notes came out before a jam, reverse only the difference (real dispensers divert stuck notes to a reject bin).

## Follow-ups interviewers ask

**1. "Add balance inquiry and deposit."** New events on `AtmState` with refusing defaults; only `AuthenticatedState` overrides them, and `BankService` gains `credit(txnId, ...)`. The other states and the note chain do not change.

**2. "Load a new 50 note cassette."** One more link at the end of the chain. Nothing else changes.

```java
NoteDispenser head = new NoteDispenser(2000, 40);
head.linkTo(new NoteDispenser(500, 100))
    .linkTo(new NoteDispenser(200, 100))
    .linkTo(new NoteDispenser(100, 100))
    .linkTo(new NoteDispenser(50, 100));   // new cassette, no other edits
```

Better still, let `CashDispenser` expose its smallest denomination so the `amount % 100` check needs no edit either.

**3. "Prefer fewer notes, or keep 100s for small withdrawals."** The chain order is the policy: reorder the links, or let a `NoteSelectionPolicy` build the chain. The `Atm` and the states do not change.

**4. "Add a daily withdrawal limit."** A bank rule, so it belongs in `BankService.debit`; in the ATM, a customer would just walk to the next machine. The Practice section implements it.

**5. "Support a session timeout."** A `timeout()` event that `CardInsertedState` and `AuthenticatedState` override to eject the card and return `IdleState`; a scheduler fires it after inactivity.

**6. "The bank is slow; add retries."** Wrap `BankService` in a `RetryingBankService` decorator that retries `debit` and `reverse` with the same transaction id and a bounded backoff. The `Atm` still sees one `BankService`, and retrying is safe only because the operations are idempotent. See [Retry Mechanisms](#retry-mechanisms).

**7. "What if the ATM crashes between debit and dispense?"** Write a local journal entry ("ATM7-0003 debited, not yet dispensed") before dispensing and mark it done after. On restart, any open entry is reversed: the same compensation as a jam, triggered by recovery.

## Common mistakes

- **Dispensing before debiting.** A failed debit then means free cash. Fix: debit first, dispense second, reverse on dispense failure.
- **Debiting before checking the notes.** Fix: plan notes locally first, so "cannot dispense" never needs a reversal.
- **No transaction id, or a new id on each retry.** A lost reply then causes a double debit. Fix: one id per customer intent, reused for retries and for the reversal; the bank dedupes by id.
- **Counting PIN attempts in the ATM.** The customer just tries another ATM. Fix: the bank owns the counter and the block.
- **Greedy-only note selection.** 600 fails without 100s although 200 x 3 works. Fix: let the chain back off.
- **Committing note counts before the eject succeeds.** After a jam, the ATM believes it has fewer notes than it does. Fix: plan, eject, then commit the counts.

## Interview questions

**Q: In what order does a withdrawal happen, and why that order?**
Validate, plan the notes, debit with a transaction id, dispense, and reverse if dispensing fails. Local checks come first because they are free to fail, and the debit precedes the cash because cash cannot be taken back. Only the last step can fail after a commit, and it has an explicit compensation.

**Q: Why does the bank, not the ATM, count wrong PIN attempts?**
The limit protects the card, not the machine. If each ATM counted, a thief could try two PINs at each of many ATMs. The ATM only acts on `BLOCKED` by retaining the card.

**Q: What makes the debit idempotent?**
The bank stores the outcome of every transaction id it processes and, on seeing the same id again, returns the stored outcome without touching the balance. Recording the id and debiting must be one atomic step, otherwise two retries can both pass the "not seen yet" check.

**Q: How is the note dispenser a Chain of Responsibility?**
Each `NoteDispenser` handles one denomination and passes the remainder to the next link; the client talks only to the head. Adding or reordering denominations changes the chain, not the code of any link or of the ATM.

**Q: Why is the chain allowed to back off instead of being purely greedy?**
Cassettes run out, and greedy then fails on payable amounts: with no 100s it takes a 500 for 600 and is stuck. Backing off finds three 200s, and the search stays tiny with four denominations.

**Q: Follow-up: the bank approves the debit but the reply never reaches the ATM. What happens?**
The ATM retries `debit` with the same transaction id and gets the stored "approved" result, so it dispenses once and the account is debited once. If retries are exhausted, it does not dispense and sends a reversal for that id, which is safe whether or not the debit happened. A production bank also records the reversed id, so a debit for that id that arrives late is refused instead of applied.

**Q: Follow-up: two people withdraw from the same joint account at two ATMs at the same moment. How do you prevent an overdraft?**
Make check-and-debit atomic at the bank: a lock per account, or a conditional update in a database transaction. The ATMs need no coordination with each other.

**Q: Follow-up: where would you put a daily withdrawal limit?**
In the bank's debit operation, next to the balance check and inside the same atomic step, with an injected clock deciding what "today" means. The reversal path must also restore the used limit, otherwise a jam silently eats part of the customer's daily allowance.

## Practice

Add a daily withdrawal limit of 10,000 per card, enforced by the bank. Withdrawals that would exceed the limit are declined with the amount still available today. A reversed withdrawal must give the limit back. The limit resets at the start of each calendar day, and tests must be able to move time forward. Retries of a transaction id must still return the original answer.

**Hint:** Keep `withdrawnToday` and the date it belongs to next to the balance, inject a `java.time.Clock`, and reset the counter when the clock's date differs from the stored one.

<details>
<summary>Show solution</summary>

The limit check sits inside the same `synchronized` debit as the balance check, and `reverse` restores both the balance and the day's usage. A small `MutableClock` (a subclass of `java.time.Clock`) lets the test jump to the next day. The retry of `T1` returns the original reply, including the old balance: an idempotent operation repeats its answer, it does not recompute it.

```java
import java.time.*;
import java.util.*;

class LimitedBank {
    static final long DAILY_LIMIT = 10000;
    private final Clock clock;
    private long balance;
    private LocalDate day;
    private long withdrawnToday;
    private final Map<String, Long> approved = new HashMap<>();   // txnId -> amount
    private final Map<String, String> answers = new HashMap<>();  // txnId -> reply (idempotency)

    LimitedBank(Clock clock, long balance) { this.clock = clock; this.balance = balance; }

    synchronized String debit(String txnId, long amount) {
        if (answers.containsKey(txnId)) return answers.get(txnId);
        LocalDate today = LocalDate.now(clock);
        if (!today.equals(day)) { day = today; withdrawnToday = 0; }
        String reply;
        if (withdrawnToday + amount > DAILY_LIMIT) {
            reply = "declined: daily limit, " + (DAILY_LIMIT - withdrawnToday) + " left today";
        } else if (balance < amount) {
            reply = "declined: insufficient funds";
        } else {
            balance -= amount;
            withdrawnToday += amount;
            approved.put(txnId, amount);
            reply = "approved, balance " + balance;
        }
        answers.put(txnId, reply);
        return reply;
    }

    synchronized void reverse(String txnId) {
        Long amount = approved.remove(txnId);
        if (amount == null) return;
        balance += amount;
        withdrawnToday -= amount;   // assumes reversal happens the same day
    }
}

class MutableClock extends Clock {
    private Instant now;
    MutableClock(Instant start) { now = start; }
    void advance(Duration d) { now = now.plus(d); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

public class Main {
    public static void main(String[] args) {
        MutableClock clock = new MutableClock(Instant.parse("2026-03-01T09:00:00Z"));
        LimitedBank bank = new LimitedBank(clock, 50000);
        System.out.println("T1 6000: " + bank.debit("T1", 6000));
        System.out.println("T2 5000: " + bank.debit("T2", 5000));
        System.out.println("T3 4000: " + bank.debit("T3", 4000));
        bank.reverse("T3");                                 // cash jammed
        System.out.println("T4 4000: " + bank.debit("T4", 4000));
        System.out.println("T1 retry: " + bank.debit("T1", 6000));
        clock.advance(Duration.ofDays(1));
        System.out.println("T5 5000 next day: " + bank.debit("T5", 5000));
    }
}
```

```output
T1 6000: approved, balance 44000
T2 5000: declined: daily limit, 4000 left today
T3 4000: approved, balance 40000
T4 4000: approved, balance 40000
T1 retry: approved, balance 44000
T5 5000 next day: approved, balance 35000
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Session State machine plus one ordered money operation |
| States | Idle, CardInserted, Authenticated; defaults refuse |
| Withdrawal order | Validate, plan notes, debit, dispense, reverse on failure |
| Idempotency | One transaction id per intent; bank stores result per id |
| PIN lockout | Counted and enforced by the bank; ATM retains card |
| Note chain | One link per denomination; backs off when the rest cannot pay |
| Concurrency | Atomic check-and-debit per account at the bank |
| Not used | Command, until there are several transaction types |

## Quiz

```quiz
[
  {"q": "Why does the ATM plan the notes before calling the bank to debit?", "options": ["Planning is required by the State pattern", "So an amount the cassettes cannot pay never touches the account and needs no reversal", "The bank needs the note breakdown to approve", "Planning is slower, so it should run first"], "answer": 1, "why": "Local checks that can fail should run before the irreversible remote step."},
  {"q": "The ATM sends debit(\"ATM7-0005\", ...) and the reply is lost. What should it do?", "options": ["Retry with a new transaction id", "Dispense anyway", "Eject the card and do nothing", "Retry with the same transaction id"], "answer": 3, "why": "The bank dedupes by id, so a retry with the same id returns the stored outcome and never debits twice."},
  {"q": "Cassettes hold 500 x4, 200 x5 and no 100s. A customer asks for 600. What does the backing-off chain dispense?", "options": ["200 x3", "500 x1 and 100 x1", "Nothing, the request fails", "500 x1 and 200 x1"], "answer": 0, "why": "One 500 leaves 100, which cannot be paid, so the 500 link backs off to zero and the 200 link pays 600."},
  {"q": "Where should the count of wrong PIN attempts live?", "options": ["In CardInsertedState as a static field", "In the Atm object", "In the bank, keyed by card", "In the card's magnetic stripe"], "answer": 2, "why": "Only the bank sees attempts from every ATM, so only it can enforce a lockout that a thief cannot bypass by changing machines."},
  {"q": "Ten threads each withdraw 1000 from a 5000 account through a bank whose debit is synchronized. How many succeed?", "options": ["Exactly 5", "Between 5 and 10 depending on timing", "Exactly 10", "0, because of deadlock"], "answer": 0, "why": "The lock makes check-and-debit atomic, so the balance can be reduced only five times."}
]
```
