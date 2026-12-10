---
title: Unit of Work
importance: Medium
minutes: 18
summary: How a Unit of Work tracks new, changed and removed objects during one business operation and commits them together or not at all, with runnable Java.
---

> **In one line:** A Unit of Work keeps a list of every object created, changed or removed during one business operation and writes all of those changes to storage in a single commit, so the operation either fully happens or does not happen at all.

> **Analogy:** An online shopping cart is a unit of work for your wallet. You add, change and remove items freely, nothing is charged while you browse, and only "Place order" turns the whole basket into one payment; abandon the tab and nothing happened. The analogy breaks at failure: a real unit of work also undoes any partial writes if the final commit fails halfway, which a cart never needs to do.

A bank transfer touches three records: debit the sender, credit the receiver, and add a ledger entry for auditors. If the code saves each record the moment it changes, and the ledger insert fails because a disk fills up, the sender has lost money that never arrived and there is no audit trail. Retrying is dangerous too, because the debit already happened and the operation is not [idempotent](#idempotency). The Unit of Work pattern collects the three changes in memory and writes them together inside one transaction, so a failure anywhere rolls everything back.

## The idea

Martin Fowler catalogued Unit of Work in *Patterns of Enterprise Application Architecture* (2002). It answers two questions that every business operation has:

1. **What changed?** The unit of work tracks objects in three categories: *new* (to insert), *dirty* (to update) and *removed* (to delete). Objects that were only read are *clean* and cost nothing at commit.
2. **When do we write?** Only at `commit()`, inside one database transaction, in a sensible order.

### Its two partners

| Pattern | Role alongside Unit of Work |
|---|---|
| [Repository](#repository-pattern) | Loads and adds objects, and registers them with the current unit of work |
| **Identity Map** | Guarantees one in-memory object per database row within the unit of work, so two lookups of `ACC-1` return the same object and changes are not lost |

The repository gives business code a collection-like API; the unit of work decides when and how the collection's changes reach the database. Business code ends up never calling `update`.

### Registration styles

| Style | How changes are recorded | Trade-off |
|---|---|---|
| **Caller registration** | Service calls `uow.registerDirty(account)` | Explicit and simple; easy to forget a call |
| **Object registration** | The entity notifies the unit of work in its setters | Cannot forget, but couples entities to the unit of work |
| **Snapshot comparison** | Unit of work compares current state to a copy taken on load | Invisible to business code (ORMs such as Hibernate do this); costs memory and CPU per loaded entity |

### Commit ordering

A unit of work does not just replay changes in the order they happened. It can sort them: inserts of parent rows before children that reference them, updates next, deletes of children before parents, so foreign keys are never violated mid-commit. It can also batch statements of the same kind, which is a real performance win: plain JDBC supports this directly with `PreparedStatement.addBatch()` and `executeBatch()`, sending many `INSERT`s in one round trip.

### Where the boundary and the transaction live

In plain Java the boundary is simply the method that creates the `UnitOfWork` and calls `commit()`: usually one use-case method in the [business logic layer](#business-logic-layer-bll). Underneath, `commit()` runs one JDBC transaction: `connection.setAutoCommit(false)`, execute the inserts, updates and deletes, then `connection.commit()`, or `connection.rollback()` if anything throws. Because you write the commit yourself, you decide the rollback rule; the safe choice is to roll back on *every* exception, checked or unchecked, so a `SQLException` from the middle of a batch never leaves half the writes in place.

Object-relational mappers ship this pattern built in. Hibernate's `Session` keeps an identity map of loaded entities, detects changes by comparing them to snapshots taken at load time (*dirty checking*), and issues the SQL when it **flushes**. .NET's Entity Framework `DbContext` with `SaveChanges()` plays the same role.

> **Watch out:** Flush and commit are not the same thing. A flush sends pending SQL inside the open transaction, so later queries in that transaction can see it; only the commit makes it durable, and a rollback after a flush still undoes everything. A hand-written unit of work that writes during `commit()` merges the two steps, which is simpler to reason about.

### Business transaction versus database transaction

A unit of work covers a *business* transaction: what the user thinks of as one action. Usually that maps to one short database transaction at commit. It does not need to hold a database transaction open while the user thinks; changes accumulate in memory, and the database is only locked during `commit()`. That is why long user flows (a multi-step booking wizard) often keep their own unit of work and only open a transaction at the end, combined with optimistic locking (a version column) to detect that someone else changed the row meanwhile.

> **Key insight:** The pattern's real value is that there is exactly one place where writes happen. Every question about consistency, ordering, batching, retries and side effects can be answered by looking at `commit()` instead of hunting for `save` calls scattered across services.

## How it works in code

### Before: save as you go

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Database db = new Database();
        db.accounts.put("ACC-1", 1000);
        db.accounts.put("ACC-2", 200);
        db.failNextLedgerInsert = true;
        try { new TransferService(db).transfer("ACC-1", "ACC-2", 300); }
        catch (RuntimeException e) { System.out.println("transfer failed: " + e.getMessage()); }
        System.out.println("db: " + db.accounts + " ledger=" + db.ledger.size());
    }
}

class Database {
    final Map<String, Integer> accounts = new TreeMap<>();
    final List<String> ledger = new ArrayList<>();
    boolean failNextLedgerInsert;

    void updateAccount(String id, int balance) { accounts.put(id, balance); }   // auto-commits
    void insertLedger(String row) {
        if (failNextLedgerInsert) { failNextLedgerInsert = false; throw new IllegalStateException("ledger disk full"); }
        ledger.add(row);
    }
}

// Saves each change the moment it is made.
class TransferService {
    private final Database db;
    TransferService(Database db) { this.db = db; }

    void transfer(String fromId, String toId, int amount) {
        db.updateAccount(fromId, db.accounts.get(fromId) - amount);
        db.updateAccount(toId, db.accounts.get(toId) + amount);
        db.insertLedger(fromId + "->" + toId + ":" + amount);
    }
}
```

```output
transfer failed: ledger disk full
db: {ACC-1=700, ACC-2=500} ledger=0
```

The transfer "failed", yet the money moved and the audit trail is missing. Each statement committed on its own, so the failure on the third write left the first two in place. Retrying would move the money a second time.

### After: collect, then commit or roll back

The `Database` class simulates tables with maps and lets us force a failure. `commit()` imitates a transaction by snapshotting state first and restoring it on error; a real implementation would call `setAutoCommit(false)`, `commit()` and `rollback()` on a JDBC `Connection`.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Database db = new Database();
        db.accounts.put("ACC-1", 1000);
        db.accounts.put("ACC-2", 200);

        TransferService transfers = new TransferService(db);
        transfers.transfer("ACC-1", "ACC-2", 300);
        System.out.println("  db: " + db.accounts + " ledger=" + db.ledger.size());

        db.failNextLedgerInsert = true;     // simulate the database failing mid-commit
        try { transfers.transfer("ACC-1", "ACC-2", 100); }
        catch (RuntimeException e) { System.out.println("  transfer failed: " + e.getMessage()); }
        System.out.println("  db: " + db.accounts + " ledger=" + db.ledger.size());
    }
}

// Pretend tables plus a failure switch.
class Database {
    final Map<String, Integer> accounts = new TreeMap<>();
    final List<String> ledger = new ArrayList<>();
    boolean failNextLedgerInsert;

    void updateAccount(String id, int balance) { accounts.put(id, balance); }
    void insertLedger(String row) {
        if (failNextLedgerInsert) { failNextLedgerInsert = false; throw new IllegalStateException("ledger disk full"); }
        ledger.add(row);
    }
}

class Account {
    final String id; int balance;
    Account(String id, int balance) { this.id = id; this.balance = balance; }
}

// Tracks what changed during one business transaction and writes it all at once.
class UnitOfWork {
    private final Database db;
    private final Map<String, Account> identityMap = new HashMap<>();   // one object per row
    private final Set<Account> dirty = new LinkedHashSet<>();
    private final List<String> newLedgerRows = new ArrayList<>();
    UnitOfWork(Database db) { this.db = db; }

    Account account(String id) {
        return identityMap.computeIfAbsent(id, k -> new Account(k, db.accounts.get(k)));
    }
    void registerDirty(Account a) { dirty.add(a); }
    void registerNew(String ledgerRow) { newLedgerRows.add(ledgerRow); }

    void commit() {
        Map<String, Integer> accountsBefore = new TreeMap<>(db.accounts);   // stand-in for BEGIN
        int ledgerBefore = db.ledger.size();
        try {
            for (Account a : dirty) db.updateAccount(a.id, a.balance);
            for (String row : newLedgerRows) db.insertLedger(row);
            System.out.println("COMMIT " + dirty.size() + " updates, " + newLedgerRows.size() + " inserts");
        } catch (RuntimeException e) {                                        // stand-in for ROLLBACK
            db.accounts.clear(); db.accounts.putAll(accountsBefore);
            db.ledger.subList(ledgerBefore, db.ledger.size()).clear();
            System.out.println("ROLLBACK");
            throw e;
        }
    }
}

class TransferService {
    private final Database db;
    TransferService(Database db) { this.db = db; }

    void transfer(String fromId, String toId, int amount) {
        UnitOfWork uow = new UnitOfWork(db);                 // one per business transaction
        Account from = uow.account(fromId), to = uow.account(toId);
        if (from.balance < amount) throw new IllegalStateException("insufficient funds");
        from.balance -= amount; uow.registerDirty(from);
        to.balance += amount;   uow.registerDirty(to);
        uow.registerNew(fromId + "->" + toId + ":" + amount);
        uow.commit();
    }
}
```

```output
COMMIT 2 updates, 1 inserts
  db: {ACC-1=700, ACC-2=500} ledger=1
ROLLBACK
  transfer failed: ledger disk full
  db: {ACC-1=700, ACC-2=500} ledger=1
```

Reading the run:

- The first transfer commits two updates and one insert together. Balances move from 1000/200 to 700/500 and the ledger has one row.
- The second transfer changes both account objects in memory, but the ledger insert fails during commit. The unit of work restores the account table, so balances stay at 700/500 and the ledger still has one row. No half-transfer.
- **Business code never writes.** `TransferService` changes objects and registers them; only `commit()` touches the database.
- **One unit of work per business transaction.** A new `UnitOfWork` is created for every transfer. Sharing one across requests would mix unrelated changes, and holding one for too long keeps stale objects.
- **The identity map** in `account()` means that if the same account were looked up twice in one transfer, both references would point to one object, so no update overwrites another.

> **Interview tip:** If asked to "make this transfer safe", say the two separate things out loud: atomicity (Unit of Work plus a transaction, so all or nothing) and concurrency (a lock or version check, so two transfers from the same account cannot both read 1000). The unit of work alone does not stop two users racing on the same row.

### The JDBC-backed commit

Not runnable here (it needs a database), but this is what `commit()` looks like over a real `DataSource` in Java 8. It assumes `Account` also carries a `version` field for optimistic locking and `LedgerEntry` is a small immutable value class:

```java
import java.sql.*;
import java.util.*;
import javax.sql.DataSource;

class JdbcUnitOfWork {
    private final DataSource dataSource;
    private final Set<Account> dirty = new LinkedHashSet<>();
    private final List<LedgerEntry> newEntries = new ArrayList<>();
    private final List<Runnable> afterCommit = new ArrayList<>();

    JdbcUnitOfWork(DataSource dataSource) { this.dataSource = dataSource; }

    void registerDirty(Account a) { dirty.add(a); }
    void registerNew(LedgerEntry e) { newEntries.add(e); }
    void onCommit(Runnable action) { afterCommit.add(action); }

    void commit() {
        try (Connection c = dataSource.getConnection()) {
            c.setAutoCommit(false);                                   // BEGIN
            try {
                try (PreparedStatement ins = c.prepareStatement(
                        "INSERT INTO ledger (from_id, to_id, amount) VALUES (?, ?, ?)")) {
                    for (LedgerEntry e : newEntries) {
                        ins.setString(1, e.fromId); ins.setString(2, e.toId); ins.setLong(3, e.amount);
                        ins.addBatch();
                    }
                    ins.executeBatch();                               // one round trip for all inserts
                }
                try (PreparedStatement upd = c.prepareStatement(
                        "UPDATE accounts SET balance = ?, version = version + 1 WHERE id = ? AND version = ?")) {
                    for (Account a : dirty) {
                        upd.setLong(1, a.balance); upd.setString(2, a.id); upd.setLong(3, a.version);
                        if (upd.executeUpdate() != 1)                 // someone else changed the row
                            throw new IllegalStateException("concurrent update of " + a.id);
                    }
                }
                c.commit();                                           // all or nothing
            } catch (Exception e) {                                   // checked or unchecked
                c.rollback();
                throw e;
            }
        } catch (SQLException e) {
            throw new IllegalStateException("commit failed", e);
        }
        afterCommit.forEach(Runnable::run);                           // side effects only after success
    }
}
```

Three details carry the weight. The inner `catch (Exception e)` rolls back on checked `SQLException`s as well as runtime exceptions, and Java 7+ precise rethrow lets it rethrow without wrapping. The `version` check in the `UPDATE` turns a concurrent change into a rollback instead of a silent lost update. And the after-commit callbacks run outside the `try`, so an email is never sent for work that was rolled back.

## Diagram

```mermaid
sequenceDiagram
    participant T as TransferService
    participant U as UnitOfWork
    participant D as Database
    T->>U: account(ACC-1), account(ACC-2)
    U->>D: read rows once into identity map
    T->>T: change balances in memory
    T->>U: registerDirty x2, registerNew ledger row
    T->>U: commit()
    U->>D: updateAccount x2, insertLedger
    alt all writes succeed
        U-->>T: COMMIT
    else any write fails
        U->>D: restore snapshot (ROLLBACK)
        U-->>T: rethrow exception
    end
```

All writes happen inside `commit()`, which is the single point where the operation either becomes durable or is undone.

## When to use it and when not to

| Use a unit of work when | It is overkill when |
|---|---|
| One business operation changes several records that must stay consistent | Each operation writes one row with one statement |
| You use an ORM (it is already there; learn how its boundaries work) | Writes are append-only events where each event is independently valid |
| You want to batch writes and order them (inserts before dependent updates) | The data store has no multi-record transactions, so commit cannot be atomic anyway |
| Business code should not be littered with save calls | Long-running workflows across services; use a saga with compensating steps instead |

Trade-offs: in-memory changes are invisible to other transactions until commit, which is usually what you want but surprises people debugging with a SQL client. A unit of work that lives too long holds many objects, causing memory pressure, slow dirty checks and stale data; batch jobs using an ORM often flush and clear the session every few hundred rows for exactly this reason. Across multiple services or databases, a single local unit of work cannot guarantee atomicity.

## Real-world usage

- **Plain JDBC:** `Connection.setAutoCommit(false)`, then `commit()` or `rollback()`, is the raw transaction a hand-written unit of work sits on.
- **JDBC batching:** `PreparedStatement.addBatch()` and `executeBatch()` let a unit of work send all statements of one kind in a single round trip at commit time.
- **`java.sql.Savepoint`:** `connection.setSavepoint()` and `rollback(savepoint)` let a long unit of work undo one step without abandoning the whole transaction.
- **Hibernate `Session`:** an ORM's built-in unit of work with an identity map and dirty checking; `flush()` writes pending changes and `clear()` detaches everything.
- **.NET Entity Framework:** `DbContext` tracks entities and `SaveChanges()` writes them in one transaction.

## In an LLD interview

- **Splitwise:** adding an expense inserts an `Expense` row and updates the `Balance` of every participant. If one balance update fails, the group's totals no longer add up to zero. An `ExpenseService.addExpense()` that commits all of it through one unit of work keeps the invariant.
- **Hotel or movie booking:** cancelling a booking deletes the `Booking`, marks the `Room` or `Seat` available, and inserts a `Refund`. Notifying the guest must wait until after commit.
- **Wallet or ATM withdrawal:** debit the `Account`, insert a `Transaction` record and decrement the ATM's cash inventory together, with a version check against concurrent withdrawals.

**What to say:** "Each use-case method in the service layer is one unit of work. I load entities through repositories, change them in memory, and commit once at the end, so the operation is all or nothing. External side effects like emails or payment-gateway calls run only after commit, or go into an outbox table in the same transaction. For concurrent updates on the same row I add optimistic locking with a version column."

**Red flags interviewers notice:**

- `save()` calls sprinkled after every field change, with no transaction boundary.
- Sending notifications or calling a payment gateway in the middle of the transaction.
- Claiming one local database transaction makes a call to another microservice atomic.
- No answer for what happens when two requests modify the same account at once.

## Common mistakes

- **Unit of work per application instead of per operation.** A long-lived or shared instance accumulates unrelated changes and grows without bound. Fix: create one per request or use case.
- **Writing outside the unit of work.** One direct `db.update(...)` call in the middle of the operation escapes rollback and recreates the half-done problem. Fix: route every write through the repositories bound to the current unit of work.
- **Forgetting to register changes.** With caller registration, a missed `registerDirty` silently drops a change. Fix: prefer snapshot comparison or object registration when the team is large.
- **Calling external systems before commit.** Sending "transfer successful" before the commit leaves the customer with a false message after a rollback. Fix: use after-commit hooks, or an outbox table written in the same transaction.
- **Assuming it covers multiple databases.** A local transaction cannot atomically commit to two independent databases or services. Fix: use a saga with compensating actions.
- **Rolling back only on unchecked exceptions.** A hand-written `commit()` that catches only `RuntimeException` lets a checked `SQLException` escape without a rollback, leaving the connection mid-transaction. Fix: catch `Exception` around the writes and roll back on everything.
- **Lazy loading after the unit of work closes.** With an ORM, touching an unloaded relation after the session is closed fails (Hibernate throws `LazyInitializationException`). Fix: load what you need inside the boundary.

## Interview questions

**Q: What problem does Unit of Work solve?**
It keeps a business operation that changes several objects consistent by tracking those changes and writing them all in one transaction at commit time. A failure anywhere rolls the whole operation back, so you never persist half a transfer. It also centralizes writes so they can be ordered and batched.

**Q: How does it relate to the Repository pattern?**
Repositories find and add objects; the unit of work tracks which of them are new, dirty or removed and commits them. Repositories often register objects with the current unit of work when they load or add them. Together they let business code work with objects as if they were in memory.

**Q: How would you implement a Unit of Work over plain JDBC?**
Keep new, dirty and removed collections plus an identity map, and let business code only register changes. In `commit()`, take one `Connection`, call `setAutoCommit(false)`, run inserts, updates and deletes in a safe order (batched where possible), then `commit()`; on any exception call `rollback()` and rethrow. Run after-commit callbacks only once the commit succeeded. ORMs such as Hibernate's `Session` do the same thing, detecting dirty objects by snapshot comparison.

**Q: What is an identity map and why is it needed?**
It ensures each database row maps to exactly one object within the unit of work. Without it, two lookups could create two objects for the same row, and saving both would make one update overwrite the other. It also acts as a first-level cache, so a second lookup of the same id needs no query.

**Q: What is the difference between flush and commit?**
A flush sends the pending SQL statements to the database inside the current transaction, so later queries in that transaction see them. A commit ends the transaction and makes the changes durable. A rollback after a flush still discards everything.

**Q: How should you handle notifications or emails in a unit of work?**
Trigger them only after a successful commit, for example through an after-commit hook or by writing an outbox record in the same transaction that a separate process sends. Otherwise a rollback can leave users with messages about things that never happened.

**Q: Follow-up: two transfers from the same account run at the same moment, each in its own unit of work. What can go wrong?**
Both can read a balance of 1000, both subtract, and the second commit overwrites the first, a lost update. The unit of work gives atomicity, not isolation from other units. Add optimistic locking (a version column checked in the `UPDATE`) or a pessimistic row lock so one of them fails or waits.

**Q: Follow-up: your `commit()` calls `rollback()` only in a `catch (RuntimeException e)` block, and `executeBatch()` throws a checked `SQLException`. What happens?**
The rollback never runs. The exception escapes with some statements already executed inside an open transaction; if the connection goes back to a pool, the next user of that connection may commit the half-done work or wait on its locks. Catch `Exception` (or use a `committed` flag checked in `finally`) so every failure rolls back.

**Q: Can a Unit of Work make a transfer between two banks atomic?**
No, not with a local transaction. Two independent systems need a distributed approach such as a saga with compensating actions, or a two-phase commit protocol if both sides support it.

## Practice

A hotel needs a `cancel(bookingId, refundAmount)` operation. It must delete the booking, mark the room `AVAILABLE`, and insert a refund row, all or nothing. A confirmation email may only be sent if everything was saved. Simulate the refund insert failing once, show nothing changed and no email was sent, then retry successfully. Order the commit as inserts, updates, then deletes.

**Hint:** Give the unit of work three lists (new, dirty, removed) plus a list of after-commit callbacks it runs only when all writes succeeded.

<details>
<summary>Show solution</summary>

`UnitOfWork` tracks the three change categories and a list of `Runnable` side effects. `commit()` snapshots state, writes in a fixed order, restores on failure and rethrows, and runs the email callback only after a clean commit. `CancellationService` only registers intent; it never writes directly.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        HotelDb db = new HotelDb();
        db.rooms.put("R101", "BOOKED");
        db.bookings.put("B-7", "R101");
        CancellationService service = new CancellationService(db);

        db.failRefundInsert = true;
        try { service.cancel("B-7", 4500); }
        catch (RuntimeException e) { System.out.println("cancel failed: " + e.getMessage()); }
        System.out.println(db);

        service.cancel("B-7", 4500);
        System.out.println(db);
    }
}

class HotelDb {
    final Map<String, String> rooms = new TreeMap<>();
    final Map<String, String> bookings = new TreeMap<>();
    final List<String> refunds = new ArrayList<>();
    boolean failRefundInsert;

    void insertRefund(String row) {
        if (failRefundInsert) { failRefundInsert = false; throw new IllegalStateException("refund table locked"); }
        refunds.add(row);
    }
    public String toString() { return "  rooms=" + rooms + " bookings=" + bookings + " refunds=" + refunds; }
}

// Tracks new, dirty and removed rows; runs side effects only after a successful commit.
class UnitOfWork {
    private final HotelDb db;
    private final List<String> newRefunds = new ArrayList<>();
    private final Map<String, String> dirtyRooms = new LinkedHashMap<>();
    private final Set<String> removedBookings = new LinkedHashSet<>();
    private final List<Runnable> afterCommit = new ArrayList<>();
    UnitOfWork(HotelDb db) { this.db = db; }

    void registerNew(String refundRow) { newRefunds.add(refundRow); }
    void registerDirty(String roomId, String status) { dirtyRooms.put(roomId, status); }
    void registerRemoved(String bookingId) { removedBookings.add(bookingId); }
    void onCommit(Runnable action) { afterCommit.add(action); }

    void commit() {
        Map<String, String> roomsBefore = new TreeMap<>(db.rooms);
        Map<String, String> bookingsBefore = new TreeMap<>(db.bookings);
        int refundsBefore = db.refunds.size();
        try {
            newRefunds.forEach(db::insertRefund);            // inserts first
            db.rooms.putAll(dirtyRooms);                      // then updates
            removedBookings.forEach(db.bookings::remove);     // deletes last
        } catch (RuntimeException e) {
            db.rooms.clear(); db.rooms.putAll(roomsBefore);
            db.bookings.clear(); db.bookings.putAll(bookingsBefore);
            db.refunds.subList(refundsBefore, db.refunds.size()).clear();
            System.out.println("ROLLBACK");
            throw e;
        }
        System.out.println("COMMIT " + newRefunds.size() + " insert, " + dirtyRooms.size()
                + " update, " + removedBookings.size() + " delete");
        afterCommit.forEach(Runnable::run);
    }
}

class CancellationService {
    private final HotelDb db;
    CancellationService(HotelDb db) { this.db = db; }

    void cancel(String bookingId, int refundAmount) {
        UnitOfWork uow = new UnitOfWork(db);
        String roomId = db.bookings.get(bookingId);
        if (roomId == null) throw new IllegalArgumentException("unknown booking " + bookingId);
        uow.registerRemoved(bookingId);
        uow.registerDirty(roomId, "AVAILABLE");
        uow.registerNew(bookingId + ":" + refundAmount);
        uow.onCommit(() -> System.out.println("EMAIL guest: booking " + bookingId + " cancelled"));
        uow.commit();
    }
}
```

```output
ROLLBACK
cancel failed: refund table locked
  rooms={R101=BOOKED} bookings={B-7=R101} refunds=[]
COMMIT 1 insert, 1 update, 1 delete
EMAIL guest: booking B-7 cancelled
  rooms={R101=AVAILABLE} bookings={} refunds=[B-7:4500]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Purpose | Collect changes, commit them together or not at all |
| Tracks | New, dirty and removed objects |
| Boundary | One per business operation or request |
| Partner patterns | Repository and Identity Map |
| Real examples | JDBC `setAutoCommit(false)` + `commit`/`rollback`; Hibernate `Session` |
| Flush vs commit | Flush sends SQL; commit makes it durable |
| Side effects | Only after commit, or via an outbox |
| Limit | Local transaction only; no isolation from concurrent units by itself |

## Quiz

```quiz
[
  {"q": "In the transfer example, the ledger insert fails during commit. What is the correct final state?", "options": ["Sender debited, receiver not credited", "Both balances updated but no ledger row", "Nothing changed: balances and ledger as before the transfer", "Only the ledger row is written"], "answer": 2, "why": "The unit of work rolls back every change in the operation when any write fails."},
  {"q": "In a hand-written JDBC unit of work, which call makes all registered changes durable together?", "options": ["Connection.commit() after setAutoCommit(false)", "executeUpdate() on each statement with auto-commit on", "DriverManager.getConnection()", "Connection.setAutoCommit(true) before each write"], "answer": 0, "why": "With auto-commit off, the statements form one transaction that becomes durable only at commit()."},
  {"q": "Why should the 'transfer successful' SMS not be sent before commit?", "options": ["SMS gateways are slow", "The unit of work cannot hold strings", "SMS must be sent from the controller", "A rollback would leave the customer with a message about a transfer that did not happen"], "answer": 3, "why": "External side effects cannot be rolled back, so they must wait until the commit succeeds."},
  {"q": "A hand-written commit() rolls back only in catch (RuntimeException e), and executeBatch() throws a checked SQLException. What happens?", "options": ["The transaction is left open with partial writes and no rollback", "The JVM rolls back automatically", "The JDBC driver retries the batch", "The identity map discards the changes"], "answer": 0, "why": "Nothing calls rollback() for a checked exception, so partial work stays in an open transaction; catch Exception to roll back on every failure."},
  {"q": "What does an identity map inside a unit of work guarantee?", "options": ["Every query hits the database", "Each row is loaded as at most one object per unit of work", "Objects are immutable", "Two transactions never conflict"], "answer": 1, "why": "One object per row prevents two copies of the same record from overwriting each other's changes."}
]
```
