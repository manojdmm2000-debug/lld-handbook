---
title: Design a Digital Wallet System
importance: Medium
minutes: 27
summary: Design a wallet where balances are long paise, every movement is a balanced set of double-entry ledger lines, transfers lock wallets in a global order so they cannot deadlock, and an idempotency key turns client retries into replays instead of double payments.
---

> **In one line:** A digital wallet is a transfer function with three guarantees: it never creates or destroys money (double entry, checked on every transaction), it never deadlocks when two people pay each other at once (lock ordering), and it never charges twice for one intent (idempotency keys).

> **Analogy:** Think of a bank branch with a safe-deposit box per customer and one big ledger book. To move money, the clerk opens both boxes, writes the paired lines in the ledger (minus here, plus there), moves the notes and closes the boxes. Clerks always open boxes in box-number order, so two clerks never stand there each holding one box and waiting for the other's. A customer who repeats a request with the same slip number is shown the original receipt. The analogy breaks at the ledger: in a branch, writing and moving the notes are two visible acts, while in code you must make sure no other thread can ever observe the state between them.

"Design a digital wallet like Paytm or PhonePe. Users top up from a bank, pay each other and withdraw to a bank. Show balances and history. It must be safe under concurrent use and under network retries." The shape of this problem is a **ledger with a guarded transfer**. Balances are a cache of the ledger; the ledger is the truth. Every operation is a transfer between two wallets (top-ups and withdrawals are transfers to and from a system wallet that represents the bank), and every transfer must be atomic, balanced, deadlock-free and safe to retry. Interviewers listen for four phrases: "long minor units", "double entry", "lock ordering" and "idempotency key".

## Requirements

### Clarifying questions

| Question | Assumption I will state |
|---|---|
| Single currency? | Yes, INR in paise as `long`; multi-currency is a follow-up |
| Can a user wallet go negative? | No; insufficient funds fails the transaction |
| How are top-ups and withdrawals modelled? | As transfers with a system `EXTERNAL` wallet that stands for the bank settlement account and may go negative |
| Are there fees? | Withdrawals cost 1%, minimum 5.00; transfers and top-ups are free; fees go to a `FEES` system wallet |
| What if the client times out and retries? | Every request carries an idempotency key; the same key replays the original result |
| Same key, different request? | Rejected as a client bug |
| Is a failed transaction recorded? | Yes, a business failure (insufficient funds) is the stored result for that key; validation errors are not |
| Limits, KYC, fraud checks? | A daily limit is the Practice exercise; KYC and fraud are out of scope |
| Concurrency? | Many transfers at once, including A to B and B to A at the same moment |

> **Interview tip:** Model top-up and withdrawal as transfers with a system wallet from the start. Then there is only one code path that moves money, one place to lock, one place to write ledger entries, and the invariant "all balances sum to zero" holds for the whole system.

### Functional

- Open a wallet for a user.
- Top up from the bank, withdraw to the bank, transfer between wallets.
- Apply fees through a pluggable policy.
- Write a balanced set of ledger entries for every successful transaction.
- Return the same transaction for a repeated idempotency key; reject a key reused for a different request.
- Report balances and a transaction's ledger entries.

### Non-functional

- **Exactness.** Integer paise, no `double`; every transaction's debits equal its credits.
- **Conservation.** The sum of all wallet balances, including system wallets, is always zero.
- **Atomicity.** No thread ever sees money debited but not yet credited.
- **Liveness.** Concurrent transfers in opposite directions never deadlock.
- **Idempotency.** At most one effect per key, however many times the request arrives.

### Out of scope

Bank integration, KYC, fraud scoring, UPI or card rails, notifications, persistence and recovery after crashes (discussed as a follow-up), and authentication.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Wallet` | Holds a balance and its own lock; `system` marks `EXTERNAL` and `FEES` | `balance()`, `apply(delta)` |
| `EntryType`, `TxnType`, `TxnStatus` | Debit or credit; top-up, withdraw or transfer; success or failure | enums |
| `LedgerEntry` | Immutable line: transaction id, wallet, debit or credit, amount | fields only |
| `Transaction` | Immutable result: id, key, type, amount, fee, status, reason | fields only |
| `Ledger` | Append-only list of entries; rejects an unbalanced batch | `append(batch)`, `entriesFor(txnId)` |
| `FeePolicy`, `StandardFees` | Fee for a transaction type and amount | `feeFor(type, amount)` |
| `IdempotencyRecord` | Request fingerprint and stored result for one key | fields `fingerprint`, `result` |
| `WalletService` | The only class that moves money: validates (a transfer may not name a system wallet), de-duplicates, locks in order, writes the ledger, updates balances | `topUp`, `withdraw`, `transfer` |

**Relationships.** `WalletService` *composes* the `Ledger`, the wallet registry and the idempotency map: none of them is shared with anything else. It *aggregates* the injected `FeePolicy`. `Ledger` *composes* its `LedgerEntry` objects, which are immutable and never removed. A `LedgerEntry` is *associated* with a wallet by id rather than by reference, so history survives even if a wallet object is replaced. `Transaction` and `LedgerEntry` are value-like records.

## Class diagram

```mermaid
classDiagram
    class WalletService {
        -Map~String,Wallet~ wallets
        -Map~String,IdempotencyRecord~ keys
        -Ledger ledger
        -FeePolicy fees
        ~topUp(String key, String walletId, long amount) Transaction
        ~withdraw(String key, String walletId, long amount) Transaction
        ~transfer(String key, String from, String to, long amount) Transaction
        -move(String key, TxnType type, Wallet from, Wallet to, long amount) Transaction
    }
    class Wallet {
        ~String id
        ~boolean system
        ~ReentrantLock lock
        -long balance
        ~balance() long
        ~apply(long delta) void
    }
    class Ledger {
        -List~LedgerEntry~ entries
        ~append(List~LedgerEntry~ batch) void
        ~entriesFor(String txnId) List~LedgerEntry~
    }
    class LedgerEntry {
        ~String txnId
        ~String walletId
        ~EntryType type
        ~long amount
    }
    class Transaction {
        ~String id
        ~String key
        ~TxnType type
        ~long amount
        ~long fee
        ~TxnStatus status
        ~String reason
    }
    class IdempotencyRecord {
        ~String fingerprint
        ~Transaction result
    }
    class FeePolicy {
        <<interface>>
        +feeFor(TxnType type, long amount) long
    }
    class StandardFees
    class EntryType {
        <<enumeration>>
        DEBIT
        CREDIT
    }
    class TxnType {
        <<enumeration>>
        TOP_UP
        WITHDRAW
        TRANSFER
    }
    class TxnStatus {
        <<enumeration>>
        SUCCESS
        FAILED
    }
    WalletService *-- Ledger
    WalletService *-- IdempotencyRecord
    WalletService o-- Wallet
    WalletService o-- FeePolicy
    FeePolicy <|.. StandardFees
    Ledger *-- LedgerEntry
    LedgerEntry --> EntryType
    IdempotencyRecord --> Transaction
    Transaction --> TxnType
    Transaction --> TxnStatus
```

## Patterns and why

**Double-entry ledger as the source of truth (`Ledger`, `LedgerEntry`).** Each transaction writes at least two lines: a debit on the paying wallet and a credit on each receiving wallet. `Ledger.append` refuses a batch whose debits and credits differ, so a bug that forgets the fee credit fails loudly instead of leaking 5.00 per withdrawal. Balances on `Wallet` are a fast cache that must always equal the sum of that wallet's entries. This is the same "one writer of money" discipline as in [Design Splitwise](#design-splitwise), with an audit trail added.

**Strategy for fees (`FeePolicy`, `StandardFees`).** Fee rules change with business deals: free transfers this quarter, a flat fee for instant withdrawals next quarter. `WalletService` asks the policy and puts the result into the ledger; adding a promotional fee rule is a new class. That serves the [Open-Closed Principle](#open-closed-principle-ocp). See [Strategy](#strategy).

**Idempotency registry (`IdempotencyRecord` in a `ConcurrentHashMap`).** The first request with a key creates the record and does the work while holding the record's monitor. A concurrent duplicate waits on the same monitor and then returns the stored result; a later retry returns it immediately. The fingerprint (type, wallets, amount) catches a client that reuses a key for a different payment. See [Idempotency](#idempotency).

**Global lock ordering (`WalletService.move`).** All wallets involved (payer, payee, fee wallet) are sorted by id and locked in that order. Since every thread acquires locks in the same global order, no cycle of waiting threads can form, which is the textbook way to remove deadlock. See [Deadlock, Livelock and Starvation](#deadlock-livelock-starvation).

**Pattern deliberately not used: one global lock for all wallets.** It is correct and trivially deadlock-free, but it serialises every payment in the system, so two strangers paying their friends wait for each other. Per-wallet locks with ordering keep unrelated transfers fully parallel; contention only happens when two transfers share a wallet.

> **Key insight:** There are three different kinds of "do it once" here and each needs its own mechanism. *Atomic* (no one sees half a transfer) comes from holding both wallet locks. *Balanced* (no money created) comes from double entry checked before any balance changes. *Not twice* (a retry is not a new payment) comes from the idempotency key. Candidates who mention only locks have solved one of the three.

## Key flow

```mermaid
sequenceDiagram
    participant C as Client
    participant S as WalletService
    participant K as IdempotencyRecord
    participant W as Wallets
    participant L as Ledger
    C->>S: withdraw(k5, asha, 200.00)
    S->>S: validate amount and wallets
    S->>K: computeIfAbsent(k5), compare fingerprint
    S->>K: lock record, result is empty
    S->>S: fee = 5.00 from FeePolicy
    S->>W: lock EXTERNAL, FEES, asha in id order
    S->>W: asha balance 750.00 >= 205.00
    S->>L: append DEBIT asha 205.00, CREDIT EXTERNAL 200.00, CREDIT FEES 5.00
    L-->>S: balanced, appended
    S->>W: apply deltas, unlock in reverse order
    S->>K: store Transaction T4
    S-->>C: T4 SUCCESS
```

The service validates the request, then finds or creates the idempotency record for the key and checks that the fingerprint matches. Holding the record's monitor, it checks for a stored result; if none, it computes the fee, locks the three wallets in id order, checks funds, builds the ledger batch and appends it (which verifies it balances), applies the balance changes and unlocks. The finished `Transaction` is stored in the record, so any later request with `k5` gets `T4` back without touching a wallet.

## Code

The scenario tops up Asha, pays Ben, retries the payment with the same key, reuses that key for a different amount, attempts a transfer with insufficient funds, a transfer to self, a withdrawal with a fee, a withdrawal that fails because of the fee, and a transfer that tries to draw on the `EXTERNAL` system wallet. It ends with the ledger lines of one withdrawal and the zero-sum check.

```java
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantLock;

// ---- Model ----
final class Money {
    private Money() {}
    static String fmt(long paise) {
        String sign = paise < 0 ? "-" : "";
        long a = Math.abs(paise);
        return sign + a / 100 + "." + String.format("%02d", a % 100);
    }
}

final class Wallet {
    final String id;
    final boolean system;                      // system wallets may go negative (EXTERNAL) or only collect (FEES)
    final ReentrantLock lock = new ReentrantLock();
    private long balance;                      // paise; changed only by WalletService while holding lock
    Wallet(String id, boolean system) { this.id = id; this.system = system; }
    long balance() { return balance; }
    void apply(long delta) { balance += delta; }
}

enum EntryType { DEBIT, CREDIT }
enum TxnType { TOP_UP, WITHDRAW, TRANSFER }
enum TxnStatus { SUCCESS, FAILED }

final class LedgerEntry {
    final String txnId, walletId;
    final EntryType type;
    final long amount;
    LedgerEntry(String txnId, String walletId, EntryType type, long amount) {
        this.txnId = txnId; this.walletId = walletId; this.type = type; this.amount = amount;
    }
    @Override public String toString() { return txnId + " " + type + " " + walletId + " " + Money.fmt(amount); }
}

final class Transaction {
    final String id, key;
    final TxnType type;
    final long amount, fee;
    final TxnStatus status;
    final String reason;
    Transaction(String id, String key, TxnType type, long amount, long fee, TxnStatus status, String reason) {
        this.id = id; this.key = key; this.type = type; this.amount = amount; this.fee = fee;
        this.status = status; this.reason = reason;
    }
    @Override public String toString() {
        return id + " " + type + " " + Money.fmt(amount) + " fee " + Money.fmt(fee) + " " + status + (reason == null ? "" : " (" + reason + ")");
    }
}

// ---- Ledger: append-only, every transaction's entries balance ----
final class Ledger {
    private final List<LedgerEntry> entries = new ArrayList<>();
    synchronized void append(List<LedgerEntry> batch) {
        long net = 0;
        for (LedgerEntry e : batch) net += e.type == EntryType.DEBIT ? -e.amount : e.amount;
        if (net != 0) throw new IllegalStateException("unbalanced transaction");
        entries.addAll(batch);
    }
    synchronized List<LedgerEntry> entriesFor(String txnId) {
        List<LedgerEntry> out = new ArrayList<>();
        for (LedgerEntry e : entries) if (e.txnId.equals(txnId)) out.add(e);
        return out;
    }
    synchronized int size() { return entries.size(); }
}

// ---- Strategy: fees ----
interface FeePolicy { long feeFor(TxnType type, long amount); }

/** Transfers and top-ups are free; withdrawals cost 1%, minimum 5.00. */
final class StandardFees implements FeePolicy {
    public long feeFor(TxnType type, long amount) {
        return type == TxnType.WITHDRAW ? Math.max(amount / 100, 500) : 0;
    }
}

// ---- Idempotency: one record per key; same key + different request is an error ----
final class IdempotencyRecord {
    final String fingerprint;
    Transaction result;
    IdempotencyRecord(String fingerprint) { this.fingerprint = fingerprint; }
}

// ---- Service ----
final class WalletService {
    static final String EXTERNAL = "EXTERNAL", FEES = "FEES";
    private final Map<String, Wallet> wallets = new ConcurrentHashMap<>();
    private final Map<String, IdempotencyRecord> keys = new ConcurrentHashMap<>();
    private final Ledger ledger = new Ledger();
    private final FeePolicy fees;
    private final AtomicLong txnSeq = new AtomicLong();

    WalletService(FeePolicy fees) {
        this.fees = fees;
        wallets.put(EXTERNAL, new Wallet(EXTERNAL, true));
        wallets.put(FEES, new Wallet(FEES, true));
    }

    Wallet open(String id) {                         // never replaces an existing wallet, system ones included
        Wallet w = new Wallet(id, false);
        if (wallets.putIfAbsent(id, w) != null) throw new IllegalArgumentException("wallet exists: " + id);
        return w;
    }
    Wallet wallet(String id) { return wallets.get(id); }
    Ledger ledger() { return ledger; }

    Transaction topUp(String key, String walletId, long amount) { return execute(key, TxnType.TOP_UP, EXTERNAL, walletId, amount); }
    Transaction withdraw(String key, String walletId, long amount) { return execute(key, TxnType.WITHDRAW, walletId, EXTERNAL, amount); }
    Transaction transfer(String key, String from, String to, long amount) {
        if (isSystem(from) || isSystem(to)) throw new IllegalArgumentException("system wallets only move through top-up, withdraw and fees");
        return execute(key, TxnType.TRANSFER, from, to, amount);
    }
    private static boolean isSystem(String id) { return EXTERNAL.equals(id) || FEES.equals(id); }

    private Transaction execute(String key, TxnType type, String fromId, String toId, long amount) {
        if (amount <= 0) throw new IllegalArgumentException("amount must be positive");
        if (fromId.equals(toId)) throw new IllegalArgumentException("cannot move money to the same wallet");
        Wallet from = wallets.get(fromId), to = wallets.get(toId);
        if (from == null || to == null) throw new IllegalArgumentException("unknown wallet");
        String fingerprint = type + "|" + fromId + "|" + toId + "|" + amount;
        IdempotencyRecord rec = keys.computeIfAbsent(key, k -> new IdempotencyRecord(fingerprint));
        if (!rec.fingerprint.equals(fingerprint)) throw new IllegalArgumentException("key " + key + " was used for a different request");
        synchronized (rec) {                                   // same key: second caller waits, then replays
            if (rec.result != null) return rec.result;
            rec.result = move(key, type, from, to, amount);
            return rec.result;
        }
    }

    private Transaction move(String key, TxnType type, Wallet from, Wallet to, long amount) {
        Wallet feeWallet = wallets.get(FEES);
        long fee = fees.feeFor(type, amount);
        String id = "T" + txnSeq.incrementAndGet();
        List<Wallet> locked = new ArrayList<>(Arrays.asList(from, to, feeWallet));
        Collections.sort(locked, Comparator.comparing((Wallet w) -> w.id));   // global order: no deadlock
        for (Wallet w : locked) w.lock.lock();
        try {
            if (!from.system && from.balance() < amount + fee)
                return new Transaction(id, key, type, amount, fee, TxnStatus.FAILED, "insufficient funds");
            List<LedgerEntry> batch = new ArrayList<>();
            batch.add(new LedgerEntry(id, from.id, EntryType.DEBIT, amount + fee));
            batch.add(new LedgerEntry(id, to.id, EntryType.CREDIT, amount));
            if (fee > 0) batch.add(new LedgerEntry(id, feeWallet.id, EntryType.CREDIT, fee));
            ledger.append(batch);                              // validates debits == credits first
            from.apply(-(amount + fee));
            to.apply(amount);
            feeWallet.apply(fee);
            return new Transaction(id, key, type, amount, fee, TxnStatus.SUCCESS, null);
        } finally {
            for (int i = locked.size() - 1; i >= 0; i--) locked.get(i).lock.unlock();
        }
    }

    long totalOfAllWallets() { long s = 0; for (Wallet w : wallets.values()) s += w.balance(); return s; }
}

public class Main {
    static WalletService svc = new WalletService(new StandardFees());

    interface Call { Transaction run(); }

    static Transaction run(String label, Call c) {
        try {
            Transaction t = c.run();
            System.out.println(label + " -> " + t);
            return t;
        } catch (IllegalArgumentException e) {
            System.out.println(label + " -> REJECTED: " + e.getMessage());
            return null;
        }
    }

    public static void main(String[] args) {
        svc.open("asha"); svc.open("ben"); svc.open("chen");

        run("top-up asha 1000.00 [k1]", () -> svc.topUp("k1", "asha", 100000));
        Transaction first = run("asha -> ben 250.00 [k2]", () -> svc.transfer("k2", "asha", "ben", 25000));
        Transaction retry = run("retry same request [k2]", () -> svc.transfer("k2", "asha", "ben", 25000));
        System.out.println("  retry returned the original transaction: " + (first == retry));
        run("asha -> ben 300.00 [k2]", () -> svc.transfer("k2", "asha", "ben", 30000));
        run("ben -> chen 400.00 [k3]", () -> svc.transfer("k3", "ben", "chen", 40000));
        run("asha -> asha 10.00 [k4]", () -> svc.transfer("k4", "asha", "asha", 1000));
        Transaction w = run("withdraw asha 200.00 [k5]", () -> svc.withdraw("k5", "asha", 20000));
        run("withdraw ben 250.00 [k6]", () -> svc.withdraw("k6", "ben", 25000));
        run("ben -> chen 100.00 [k7]", () -> svc.transfer("k7", "ben", "chen", 10000));
        run("EXTERNAL -> chen 500.00 [k8]", () -> svc.transfer("k8", "EXTERNAL", "chen", 50000));

        System.out.println("-- ledger entries for the withdrawal --");
        for (LedgerEntry e : svc.ledger().entriesFor(w.id)) System.out.println(e);
        System.out.println("-- balances --");
        for (String id : new String[] { "asha", "ben", "chen", "FEES", "EXTERNAL" }) {
            System.out.println(id + " " + Money.fmt(svc.wallet(id).balance()));
        }
        System.out.println("ledger entries: " + svc.ledger().size() + ", sum of all wallets: " + svc.totalOfAllWallets());
    }
}
```

```output
top-up asha 1000.00 [k1] -> T1 TOP_UP 1000.00 fee 0.00 SUCCESS
asha -> ben 250.00 [k2] -> T2 TRANSFER 250.00 fee 0.00 SUCCESS
retry same request [k2] -> T2 TRANSFER 250.00 fee 0.00 SUCCESS
  retry returned the original transaction: true
asha -> ben 300.00 [k2] -> REJECTED: key k2 was used for a different request
ben -> chen 400.00 [k3] -> T3 TRANSFER 400.00 fee 0.00 FAILED (insufficient funds)
asha -> asha 10.00 [k4] -> REJECTED: cannot move money to the same wallet
withdraw asha 200.00 [k5] -> T4 WITHDRAW 200.00 fee 5.00 SUCCESS
withdraw ben 250.00 [k6] -> T5 WITHDRAW 250.00 fee 5.00 FAILED (insufficient funds)
ben -> chen 100.00 [k7] -> T6 TRANSFER 100.00 fee 0.00 SUCCESS
EXTERNAL -> chen 500.00 [k8] -> REJECTED: system wallets only move through top-up, withdraw and fees
-- ledger entries for the withdrawal --
T4 DEBIT asha 205.00
T4 CREDIT EXTERNAL 200.00
T4 CREDIT FEES 5.00
-- balances --
asha 545.00
ben 150.00
chen 100.00
FEES 5.00
EXTERNAL -800.00
ledger entries: 9, sum of all wallets: 0
```

The retry with `k2` returned the *same object* as the original, and no new ledger lines were written: Ben received 250.00 once. Ben's 250.00 withdrawal failed even though his balance was exactly 250.00, because the 5.00 fee made the debit 255.00. `EXTERNAL` sits at -800.00: 1000.00 came in from the bank and 200.00 went back out, and the sum over every wallet is zero, which is the proof that nothing was created or lost.

> **Watch out:** Failed transactions consume a transaction id (`T3`, `T5`) and are stored against their key, but they write no ledger lines. If the user tops up and retries with the *same* key, they will get the stored failure again. That is correct: the key means "this attempt", and a new attempt needs a new key. Say this explicitly, because it surprises people.

## Concurrency and edge cases

There are two contention points. The first is **a pair of wallets**: transferring from A to B reads A's balance, checks it and changes both balances. Without both locks, two transfers out of A can both see 100.00 and both send 80.00, taking A to -60.00. The second is **the lock order itself**: if thread 1 locks A then B while thread 2 locks B then A, each can hold one lock and wait forever for the other. Sorting by wallet id before locking removes the cycle, so the second problem cannot happen.

Idempotency has its own race: two copies of the same request arriving at the same moment on two threads. `computeIfAbsent` guarantees both get the *same* record, and `synchronized (rec)` makes the second wait until the first has stored its result. Different keys use different records, so unrelated payments never wait on each other here. See [Thread Safety](#thread-safety).

The demo runs 8 threads doing 50,000 random transfers each among four wallets, in every direction, with seeded random amounts up to 300.00. Opposite-direction transfers between the same pair happen constantly, which is the classic deadlock setup. Which transfers succeed depends on timing, so the output prints only invariants. It is identical on every run.

```java
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantLock;

final class Wallet {
    final int id;
    final ReentrantLock lock = new ReentrantLock();
    long balance;
    Wallet(int id, long balance) { this.id = id; this.balance = balance; }
}

final class Transfers {
    final AtomicLong ok = new AtomicLong(), declined = new AtomicLong(), entries = new AtomicLong();

    /** Always lock the lower id first, so A->B and B->A can never wait on each other in a cycle. */
    void transfer(Wallet from, Wallet to, long amount) {
        Wallet first = from.id < to.id ? from : to, second = from.id < to.id ? to : from;
        first.lock.lock();
        try {
            second.lock.lock();
            try {
                if (from.balance < amount) { declined.incrementAndGet(); return; }
                from.balance -= amount;                 // debit entry
                to.balance += amount;                   // matching credit entry
                entries.addAndGet(2);
                ok.incrementAndGet();
            } finally {
                second.lock.unlock();
            }
        } finally {
            first.lock.unlock();
        }
    }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        final Wallet[] w = new Wallet[4];
        for (int i = 0; i < w.length; i++) w[i] = new Wallet(i, 1_000_00);   // 1000.00 each
        final Transfers t = new Transfers();
        final int threads = 8, perThread = 50_000;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        final CountDownLatch go = new CountDownLatch(1);

        for (int n = 0; n < threads; n++) {
            final Random rnd = new Random(42 + n);                     // seeded per thread
            pool.submit(() -> {
                go.await();
                for (int i = 0; i < perThread; i++) {
                    int a = rnd.nextInt(w.length), b = rnd.nextInt(w.length - 1);
                    if (b >= a) b++;                                     // b != a
                    t.transfer(w[a], w[b], 1 + rnd.nextInt(30_000));     // up to 300.00
                }
                return null;
            });
        }
        go.countDown();
        pool.shutdown();
        boolean finished = pool.awaitTermination(20, TimeUnit.SECONDS);

        long total = 0, min = Long.MAX_VALUE;
        for (Wallet x : w) { total += x.balance; min = Math.min(min, x.balance); }
        System.out.println("finished without deadlock: " + finished);
        System.out.println("transfers attempted: " + (t.ok.get() + t.declined.get()));
        System.out.println("ledger entries = 2 x successful transfers: " + (t.entries.get() == 2 * t.ok.get()));
        System.out.println("no wallet negative: " + (min >= 0));
        System.out.println("total money: " + total + " (expected " + w.length * 1_000_00L + ")");
    }
}
```

```output
finished without deadlock: true
transfers attempted: 400000
ledger entries = 2 x successful transfers: true
no wallet negative: true
total money: 400000 (expected 400000)
```

`awaitTermination` returning true within its timeout shows the pool finished, so no pair of threads deadlocked. The total is still exactly 4 x 1000.00, no wallet went negative, and every successful transfer wrote exactly two entries. Change the code to lock `from` then `to` and it can deadlock: one thread transferring A to B holds A and waits for B, while another transferring B to A holds B and waits for A. Neither can proceed, `awaitTermination` would time out and print `false`, and the stuck threads would keep the JVM from exiting.

Edge cases:

- Zero or negative amount: rejected before any key is recorded.
- Transfer to the same wallet: rejected; it would also try to lock one wallet twice.
- Unknown wallet: rejected as a validation error.
- `EXTERNAL` or `FEES` named in a transfer: rejected, because a user could otherwise mint money from the bank wallet (which may go negative) or spend collected fees; system wallets move only through top-up, withdraw and the fee line.
- Balance exactly equal to amount plus fee: allowed; one paisa less fails.
- Fee on a tiny withdrawal: the 5.00 minimum can exceed the amount; the business may want a minimum withdrawal size.
- Same key, same request, concurrently: one execution, both callers get the same `Transaction`.
- Same key, different request: rejected without executing.
- The idempotency map grows forever: real systems expire keys after a retention window such as 24 hours.

## Follow-ups interviewers ask

**1. "Add a daily outgoing limit."** A `DailyLimit` checked inside the wallet locks, with an injected clock to decide what "today" is. `Ledger` and `FeePolicy` do not change. This is the Practice exercise.

**2. "Notify users after each successful transaction."** Add a listener called after the result is stored and both the wallet locks and the idempotency record's monitor are released, so a slow push service never holds a wallet lock and a concurrent duplicate request gets its replay without waiting for the notification. Only the call that actually executed the move notifies, so a replay does not notify twice:

```java
interface TransactionListener {
    void onCompleted(Transaction t);
}

// in WalletService.execute, replacing the synchronized block:
Transaction result;
boolean executedHere = false;
synchronized (rec) {
    if (rec.result == null) { rec.result = move(key, type, from, to, amount); executedHere = true; }
    result = rec.result;
}
if (executedHere && result.status == TxnStatus.SUCCESS) {          // outside every lock
    for (TransactionListener l : listeners) {
        try { l.onCompleted(result); } catch (RuntimeException e) { /* log, never undo */ }
    }
}
return result;
```

That is [Observer](#observer) placed after the commit, with the transfer code untouched.

**3. "Refund a payment."** A refund is a new transfer in the opposite direction with its own key, linked to the original transaction id, and capped so total refunds never exceed the original. Never edit or delete the original ledger lines.

**4. "Support multiple currencies."** Key balances by wallet and currency; a cross-currency transfer becomes two balanced legs through a system FX wallet at a recorded rate. Each leg still balances in its own currency.

**5. "What if the process crashes between the ledger append and the balance update?"** In memory both are lost together. With a database, write the ledger lines and the balance changes in one database transaction (a [Unit of Work](#unit-of-work)), and store the idempotency result in the same transaction, so a retry after a crash either sees the result or redoes the whole thing.

**6. "Scale to millions of wallets on many servers."** Wallet rows with a version column; a transfer is a database transaction that updates both rows in id order (the same lock ordering, now as row locks) and inserts the ledger lines. The idempotency key gets a unique index so two servers cannot both insert it.

## Common mistakes

- **Storing balance as `double`.** Fix: `long` paise; format only for display.
- **Locking `from` then `to`.** Fix: lock in a global order (wallet id) so opposite transfers cannot deadlock.
- **Updating balances without a ledger, or a ledger without balancing.** Fix: double-entry batch, validated before any balance changes.
- **Treating top-up and withdrawal as special cases that just add or subtract.** Fix: transfers against a system wallet, so the zero-sum invariant covers everything.
- **Generating a new idempotency key on every retry.** Fix: the client creates one key per user intent and reuses it on every retry.
- **Ignoring a reused key with a different payload.** Fix: store a request fingerprint and reject mismatches.
- **Calling notification or bank APIs while holding wallet locks.** Fix: commit, release, then do slow side effects.

## Interview questions

**Q: Why double-entry bookkeeping in a wallet?**
Every movement is recorded as matching debits and credits, so the ledger always balances, and any bug that creates or loses money shows up as an unbalanced batch or a non-zero total. It also gives a complete audit trail: a balance can be rebuilt from the entries at any time.

**Q: How do you avoid deadlock in transfers?**
Sort the wallets a transaction touches by a stable key (the wallet id) and lock them in that order. A deadlock needs a cycle of threads each waiting for a lock the next one holds; a single global order makes such a cycle impossible.

**Q: What is an idempotency key and who generates it?**
A unique id for one user intent, such as one press of "Pay". The client generates it before the first attempt and sends the same key on every retry. The server stores the result against the key and returns it for repeats, so a timeout followed by a retry never pays twice.

**Q: Why are top-ups transfers from an EXTERNAL wallet?**
So there is only one way money moves, and the zero-sum invariant covers the whole system. `EXTERNAL` going to -800.00 says exactly how much real bank money the wallet system is holding on behalf of users.

**Q: Why is `ConcurrentHashMap` alone not enough for idempotency?**
It makes inserting the key atomic, but two threads can still both find "no result yet" and both execute. The design uses `computeIfAbsent` to get one shared record per key and then synchronises on that record, so only one thread executes and the other waits for its result.

**Q: Where do fees go?**
To a `FEES` system wallet, as a separate credit line in the same transaction. The payer's debit is amount plus fee, the payee's credit is the amount, and the fee credit makes the batch balance.

**Q: Follow-up: why not one global lock?**
It is correct and simple, but it makes every payment in the system wait for every other. Per-wallet locks with ordering only serialise transfers that share a wallet, which is what you want at scale.

**Q: Follow-up: two identical requests with the same key arrive at the same millisecond. What happens?**
Both get the same `IdempotencyRecord` from `computeIfAbsent`. One enters its monitor and executes; the other blocks, then sees the stored result and returns it. Exactly one set of ledger lines is written.

**Q: Follow-up: how would this look with a relational database?**
A transfer becomes one database transaction: insert the idempotency key (unique index), lock the two wallet rows in id order, check the balance, insert the ledger lines, update the balances, store the result, commit. The ordering, balancing and idempotency ideas are unchanged; only the mechanism moves to the database.

## Practice

Add a **daily outgoing limit** of 500.00 per wallet. "Today" is the UTC day from an injected clock. Only successful transfers count towards the limit. A transfer that would exceed it fails with the remaining allowance in the reason. The limit resets at the start of the next day. The check and the update must happen inside the wallet locks so two concurrent transfers cannot both squeeze under the limit.

**Hint:** Store, per wallet, the day number and the amount sent that day. If the stored day is not today, the wallet has its full allowance again.

<details>
<summary>Show solution</summary>

`DailyLimit` keeps `{day, spent}` per wallet and computes the day as `millis / 86_400_000`, so it needs no calendar library and the fake clock controls it completely. The transfer locks both wallets in id order, then checks funds, then checks the limit, and records usage only after the balances change.

```java
import java.util.HashMap;
import java.util.Map;

interface Clock { long millis(); }

final class FakeClock implements Clock {
    private long now;
    FakeClock(long now) { this.now = now; }
    public long millis() { return now; }
    void advanceHours(long h) { now += h * 3_600_000L; }
}

/** Tracks how much each wallet has sent today (UTC day number); resets when the day changes. */
final class DailyLimit {
    private static final long DAY = 86_400_000L;
    private final long limit;
    private final Clock clock;
    private final Map<String, long[]> usage = new HashMap<>();   // walletId -> {day, spent}

    DailyLimit(long limit, Clock clock) { this.limit = limit; this.clock = clock; }

    /** Call while holding the wallet's lock; returns the remaining allowance after a successful check. */
    synchronized long remainingToday(String walletId) {
        long today = clock.millis() / DAY;
        long[] u = usage.get(walletId);
        if (u == null || u[0] != today) return limit;
        return limit - u[1];
    }

    synchronized void record(String walletId, long amount) {
        long today = clock.millis() / DAY;
        long[] u = usage.get(walletId);
        if (u == null || u[0] != today) { u = new long[] { today, 0 }; usage.put(walletId, u); }
        u[1] += amount;
    }
}

final class Wallet {
    final String id;
    long balance;
    Wallet(String id, long balance) { this.id = id; this.balance = balance; }
}

final class WalletService {
    private final DailyLimit limit;
    WalletService(DailyLimit limit) { this.limit = limit; }

    String transfer(Wallet from, Wallet to, long amount) {
        Wallet first = from.id.compareTo(to.id) < 0 ? from : to, second = first == from ? to : from;
        synchronized (first) {
            synchronized (second) {
                if (from.balance < amount) return "FAILED insufficient funds";
                long left = limit.remainingToday(from.id);
                if (amount > left) return "FAILED daily limit, " + fmt(left) + " left today";
                from.balance -= amount;
                to.balance += amount;
                limit.record(from.id, amount);           // only successful transfers use up the limit
                return "SUCCESS";
            }
        }
    }

    static String fmt(long p) { return p / 100 + "." + String.format("%02d", p % 100); }
}

public class Main {
    public static void main(String[] args) {
        FakeClock clock = new FakeClock(1_700_000_000_000L - 1_700_000_000_000L % 86_400_000L + 20 * 3_600_000L); // 20:00 UTC
        WalletService svc = new WalletService(new DailyLimit(50_000, clock));     // 500.00 per day
        Wallet asha = new Wallet("asha", 200_000), ben = new Wallet("ben", 0);

        long[] amounts = { 30_000, 25_000, 20_000, 1 };
        for (long a : amounts) System.out.println("20:00 send " + WalletService.fmt(a) + " -> " + svc.transfer(asha, ben, a));
        System.out.println("ben -> asha 900.00 -> " + svc.transfer(ben, asha, 90_000));
        clock.advanceHours(5);                                                    // 01:00 next day
        System.out.println("01:00 send 400.00 -> " + svc.transfer(asha, ben, 40_000));
        System.out.println("asha " + WalletService.fmt(asha.balance) + ", ben " + WalletService.fmt(ben.balance));
    }
}
```

```output
20:00 send 300.00 -> SUCCESS
20:00 send 250.00 -> FAILED daily limit, 200.00 left today
20:00 send 200.00 -> SUCCESS
20:00 send 0.01 -> FAILED daily limit, 0.00 left today
ben -> asha 900.00 -> FAILED insufficient funds
01:00 send 400.00 -> SUCCESS
asha 1100.00, ben 900.00
```

The 250.00 transfer failed because only 200.00 remained; the following 200.00 used the limit exactly, and even 0.01 more was refused. The failed 900.00 transfer from Ben did not touch Asha's allowance. Five hours later the clock crossed midnight UTC and Asha had a fresh 500.00.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Money | `long` paise; never `double` |
| Ledger | Double entry; every batch balances; balances are a cache of the ledger |
| System wallets | `EXTERNAL` for bank money, `FEES` for fees; everything sums to zero |
| Atomicity | Hold every involved wallet's lock while checking and changing balances |
| Deadlock | Lock wallets in a global order (by id) |
| Idempotency | Client key per intent; fingerprint check; stored result replayed |
| Fees | `FeePolicy` strategy, recorded as a separate credit line |
| Side effects | Notifications after commit and outside locks |

## Quiz

```quiz
[
  {"q": "Thread 1 transfers A to B and thread 2 transfers B to A at the same moment. What prevents deadlock in this design?", "options": ["A global lock", "Both threads lock the wallet with the smaller id first", "ConcurrentHashMap", "Thread priorities"], "answer": 1, "why": "A single global lock order makes a cycle of waiting threads impossible."},
  {"q": "A withdrawal of 200.00 with a 5.00 fee succeeds. Which ledger lines are written?", "options": ["DEBIT wallet 200.00 only", "DEBIT wallet 205.00, CREDIT EXTERNAL 205.00", "DEBIT wallet 205.00, CREDIT EXTERNAL 200.00, CREDIT FEES 5.00", "CREDIT wallet 205.00"], "answer": 2, "why": "Double entry: the debit equals the sum of the credits, and the fee goes to its own wallet."},
  {"q": "A client times out and retries a payment with the same idempotency key and the same details. What should the server do?", "options": ["Execute the payment again", "Reject the retry as a duplicate error", "Ask the user to confirm", "Return the original transaction without moving money again"], "answer": 3, "why": "The key identifies one intent; repeats replay the stored result."},
  {"q": "Why model top-ups as transfers from an EXTERNAL system wallet?", "options": ["So one code path moves all money and the sum of all balances stays zero", "Because banks require it", "To avoid charging fees", "So top-ups do not need locks"], "answer": 0, "why": "A single transfer path keeps locking, ledger writing and the zero-sum invariant uniform."},
  {"q": "A wallet has exactly 250.00 and requests a 250.00 withdrawal with a 5.00 fee. What happens?", "options": ["It succeeds and the balance becomes -5.00", "It succeeds without the fee", "It fails with insufficient funds because the debit would be 255.00", "It withdraws 245.00"], "answer": 2, "why": "The check covers amount plus fee; user wallets may not go negative."}
]
```
