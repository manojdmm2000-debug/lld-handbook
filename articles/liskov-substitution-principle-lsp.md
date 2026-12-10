---
title: Liskov Substitution Principle (LSP)
importance: High
minutes: 17
summary: What makes a subtype truly substitutable, the contract rules behind LSP, how violations show up, and how to redesign hierarchies that break it.
---

> **In one line:** Objects of a subtype must be usable anywhere the base type is expected, without the caller noticing a difference in correctness.

> **Analogy:** A hotel promises that any key card it issues opens your room door. A replacement card that also opens the gym is fine; a replacement card that only works before 10 pm is not, even though it looks identical. The analogy shows that substitutability is about the promise, not the appearance; where it breaks down is that real hotels can explain the restriction at the desk, while code that receives a base type has no one to ask.

A bank's core system has an `Account` class with `deposit` and `withdraw`. Someone adds `FixedDepositAccount extends Account` and, since money in a fixed deposit is locked until maturity, overrides `withdraw` to throw an exception. At month end, a batch job loops over all accounts and withdraws a small maintenance fee. It hits the first fixed deposit and crashes, and the remaining customers are never charged. The batch job did nothing wrong: it used `Account` exactly as `Account` promised. The subclass broke the promise. That is a Liskov Substitution Principle violation, one of the most common design bugs that the compiler cannot catch.

## The idea

Barbara Liskov introduced the idea in her 1987 OOPSLA keynote, "Data Abstraction and Hierarchy", and she and Jeannette Wing formalised it in their 1994 paper "A Behavioral Notion of Subtyping". Informally: if code works correctly with a base type, it must keep working when handed any subtype. "Working" means the subtype honours the **behavioural contract** of the base type, not just its method signatures. Robert C. Martin later made it the "L" in SOLID.

### The contract rules

The contract has a few parts. The general rule: a subtype may make the contract easier for callers, never harder.

| Rule | Subtype may | Subtype must not | Example violation |
|---|---|---|---|
| Preconditions | Accept more inputs | Demand more from callers | Base accepts any amount up to the balance; subtype rejects amounts over 10,000 |
| Postconditions | Promise more | Promise less | Base guarantees the balance drops by exactly the amount; subtype keeps a hidden fee |
| Invariants | Keep them | Break them | Base guarantees the balance is never negative; subtype allows a silent overdraft |
| Exceptions | Throw fewer or narrower ones | Throw new kinds callers do not expect | `withdraw` suddenly throws `UnsupportedOperationException` |
| History constraint | Add new state | Allow changes the base forbids | Immutable base type, mutable subtype |

The history constraint is the one Liskov and Wing added and the one interviewers like to probe. If a `Point` type promises that its coordinates never change after construction, a `MutablePoint` subtype breaks code that cached a point's hash or stored it as a map key, even if every individual method looks fine.

### What the compiler checks and what it does not

Java checks the signature-level rules for overrides. Return types may be covariant (a narrower type), an override cannot throw broader checked exceptions, and it cannot reduce visibility. Java does not support contravariant parameters: a method with a wider parameter type is an overload, not an override, which is why `@Override` is worth writing every time. Everything else in the table above, the behaviour, is your responsibility, documented in Javadoc and checked by tests.

> **Key insight:** LSP is about what callers are entitled to assume. If a reasonable caller, reading only the base type's documentation, would be surprised by a subtype, the subtype is not substitutable.

### The famous example

The textbook case is `Square extends Rectangle`. Geometrically a square *is a* rectangle, but if `Rectangle` has `setWidth` and `setHeight`, a square must change both when one is set. Code that sets width to 5 and height to 4 and expects area 20 gets 16. The lesson is that **"is-a" in the real world does not guarantee substitutability in code**. Substitutability depends on the behaviour your type promises. An immutable `Rectangle` with no setters has no such problem; `Square` could safely be a subtype, or more simply a factory method `Rectangle.square(side)`.

### LSP in the JDK

The JDK has well-known tensions here. `Collections.unmodifiableList(...)` and `Arrays.asList(...)` return objects that implement `List`, yet `add` throws `UnsupportedOperationException`. The `List` interface documents `add` as an "optional operation", so the contract technically allows it, but code written against `List` still fails at runtime. A wide interface with optional methods promises less than it appears to, which is exactly what [Interface Segregation](#interface-segregation-principle-isp) addresses.

> **Watch out:** Saying "unmodifiable lists violate LSP" is not quite right, and a sharp interviewer will push back. The documented contract makes mutators optional, so the subtypes are within it. The better point is that a contract full of optional operations gives callers little they can rely on.

### Relation to other principles

LSP is what makes the [Open/Closed Principle](#open-closed-principle-ocp) work. If every implementation honours the contract, callers never need `instanceof` checks, so new implementations can be added without editing them. Violations are often a sign that inheritance was used where composition fits better; see [Inheritance vs Composition](#inheritance-vs-composition-when-to-use-what).

## How it works in code

The violating hierarchy and the batch job that trusts it.

```java
import java.math.BigDecimal;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<Account> accounts = Arrays.asList(
                new Account("SB-1", 5000), new FixedDepositAccount("FD-2", 100000), new Account("SB-3", 800));
        MonthlyFeeJob job = new MonthlyFeeJob(50);
        try {
            job.run(accounts);
        } catch (UnsupportedOperationException e) {
            System.out.println("Batch aborted: " + e.getMessage());
        }
        for (Account a : accounts) System.out.println(a.id() + " balance " + a.balance());
    }
}

class Account {
    private final String id; protected BigDecimal balance;           // money as BigDecimal, never double
    Account(String id, long rupees) { this.id = id; this.balance = BigDecimal.valueOf(rupees); }
    String id() { return id; }
    BigDecimal balance() { return balance; }
    void deposit(BigDecimal amt) { balance = balance.add(amt); }
    void withdraw(BigDecimal amt) {
        if (amt.compareTo(balance) > 0) throw new IllegalArgumentException("insufficient funds");
        balance = balance.subtract(amt);
    }
}

class FixedDepositAccount extends Account {
    FixedDepositAccount(String id, long rupees) { super(id, rupees); }
    @Override void withdraw(BigDecimal amt) {                   // breaks the base contract
        throw new UnsupportedOperationException(id() + " is locked until maturity");
    }
}

class MonthlyFeeJob {
    private final BigDecimal fee;
    MonthlyFeeJob(long fee) { this.fee = BigDecimal.valueOf(fee); }
    void run(List<Account> accounts) {
        for (Account a : accounts) { a.withdraw(fee); System.out.println("Charged " + a.id()); }
    }
}
```

```output
Charged SB-1
Batch aborted: FD-2 is locked until maturity
SB-1 balance 4950
FD-2 balance 100000
SB-3 balance 800
```

`SB-3` was never charged because the job aborted at `FD-2`. Adding `if (a instanceof FixedDepositAccount)` to the job would "fix" it, but every caller of `withdraw` would need the same check, which is the classic sign of an LSP violation.

The redesign makes the type system tell the truth: only accounts that support withdrawal claim to.

```java
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        SavingsAccount s1 = new SavingsAccount("SB-1", 5000);
        FixedDeposit fd = new FixedDeposit("FD-2", 100000, "0.07");
        SavingsAccount s3 = new SavingsAccount("SB-3", 800);

        new MonthlyFeeJob(50).run(Arrays.asList(s1, s3));          // only withdrawable accounts
        new InterestJob().run(Arrays.asList(s1, fd, s3));          // every account earns interest

        for (Account a : Arrays.<Account>asList(s1, fd, s3)) System.out.println(a.id() + " balance " + a.balance());
    }
}

interface Account {
    String id();
    BigDecimal balance();
    void creditInterest();
}

interface Withdrawable extends Account {
    void withdraw(BigDecimal amount);                             // contract: balance drops by amount
}

class SavingsAccount implements Withdrawable {
    private static final BigDecimal RATE = new BigDecimal("0.03");
    private final String id; private BigDecimal balance;
    SavingsAccount(String id, long rupees) { this.id = id; this.balance = BigDecimal.valueOf(rupees); }
    public String id() { return id; }
    public BigDecimal balance() { return balance; }
    public void creditInterest() {
        balance = balance.multiply(BigDecimal.ONE.add(RATE)).setScale(2, RoundingMode.HALF_UP);
    }
    public void withdraw(BigDecimal amt) {
        if (amt.signum() <= 0 || amt.compareTo(balance) > 0) throw new IllegalArgumentException("bad amount " + amt);
        balance = balance.subtract(amt);
    }
}

class FixedDeposit implements Account {                         // makes no withdraw promise
    private final String id; private BigDecimal balance; private final BigDecimal rate;
    FixedDeposit(String id, long rupees, String rate) {
        this.id = id; this.balance = BigDecimal.valueOf(rupees); this.rate = new BigDecimal(rate);
    }
    public String id() { return id; }
    public BigDecimal balance() { return balance; }
    public void creditInterest() {
        balance = balance.multiply(BigDecimal.ONE.add(rate)).setScale(2, RoundingMode.HALF_UP);
    }
}

class MonthlyFeeJob {
    private final BigDecimal fee;
    MonthlyFeeJob(long fee) { this.fee = BigDecimal.valueOf(fee); }
    void run(List<? extends Withdrawable> accounts) {
        for (Withdrawable a : accounts) { a.withdraw(fee); System.out.println("Charged " + a.id()); }
    }
}

class InterestJob {
    void run(List<? extends Account> accounts) {
        for (Account a : accounts) a.creditInterest();
        System.out.println("Interest credited to " + accounts.size() + " accounts");
    }
}
```

```output
Charged SB-1
Charged SB-3
Interest credited to 3 accounts
SB-1 balance 5098.50
FD-2 balance 107000.00
SB-3 balance 772.50
```

Now it is impossible to pass a fixed deposit to the fee job: the compiler rejects it. Every `Withdrawable` honours the withdraw contract and every `Account` honours the interest contract, so each job can trust every element it receives. The design error that used to surface at runtime in someone else's batch job now surfaces at compile time in the code that made the mistake.

> **Interview tip:** When you split a hierarchy like this, name the capability, not the variant. `Withdrawable` describes what callers need; an interface called `NonFixedDepositAccount` would just move the special case into a type name.

### How to spot violations

- An overriding method throws `UnsupportedOperationException` or silently does nothing.
- Callers check `instanceof` or a type field before calling a base-type method.
- A subclass's Javadoc says "unlike the parent, this method...".
- Tests written for the base type fail when run against a subtype. Running one contract test suite against every implementation is the best practical check, and it is what the practice exercise below does.

## Diagram

```mermaid
classDiagram
    class Account {
        <<interface>>
        +id()
        +balance()
        +creditInterest()
    }
    class Withdrawable {
        <<interface>>
        +withdraw(amount)
    }
    class SavingsAccount {
        +withdraw(amount)
        +creditInterest()
    }
    class FixedDeposit {
        -rate
        +creditInterest()
    }
    class MonthlyFeeJob {
        -fee
        ~run(accounts)
    }
    class InterestJob {
        ~run(accounts)
    }
    Account <|-- Withdrawable
    Withdrawable <|.. SavingsAccount
    Account <|.. FixedDeposit
    MonthlyFeeJob --> Withdrawable
    InterestJob --> Account
```

Fixed deposits only promise what they can keep, so each job depends on exactly the capability it uses.

## When to use it and when not to

| Apply LSP strictly | Where it needs judgement |
|---|---|
| Any public class hierarchy or interface with several implementations | Interfaces that document optional operations, like the JDK collections |
| Plugin and strategy implementations written by other teams | Test doubles that implement only what one test needs |
| Framework hooks that others subclass | Subtypes that differ only in performance, if correctness is unchanged |
| Domain models with "special" variants (locked, read-only, archived) | Closed type sets (an `enum`, or a Visitor) where callers handle each exact type by design |

Trade-off: honouring LSP often means more, smaller interfaces and giving up the convenient "is-a" inheritance that real-world language suggests. In the bank example that cost one extra interface and a generic bound. The reward is polymorphic code that can be trusted without type checks, and errors that move from production to the compiler.

## Real-world usage

- **`java.util.List` optional operations**: `Collections.unmodifiableList`, `Collections.emptyList` and `Arrays.asList` (fixed size) throw `UnsupportedOperationException` from some mutators, which the `List` contract allows by marking them optional.
- **`java.util.IdentityHashMap`**: its Javadoc states it is not a general-purpose `Map` and intentionally violates the `Map` contract by comparing keys with `==` instead of `equals`; callers must know which kind of map they hold.
- **`java.sql.Timestamp`**: it extends `java.util.Date`, and its Javadoc warns that `Timestamp.equals` is not symmetric with `Date.equals`, a classic example of the equals problem in subclasses.
- **`java.util.Properties`**: it extends `Hashtable<Object,Object>`, and its Javadoc discourages `put` with non-String keys or values because `store` and `save` then fail; inheritance exposed operations the subtype cannot fully honour.
- **Contract tests**: libraries such as Guava ship test suite builders (for example in `guava-testlib`) that run one set of collection contract tests against any implementation, which is LSP checking in practice.

## In an LLD interview

LSP shows up whenever you draw an inheritance arrow, and interviewers use it to test whether your hierarchy is real or just borrowed from English.

- **Parking lot:** `Vehicle` subtypes and `ParkingSpot` subtypes. If `ElectricSpot` overrides `park()` to reject non-electric vehicles, callers written against `ParkingSpot` break. Better: a `canFit(Vehicle)` method that is part of the base contract, so every spot answers honestly.
- **Library management:** a `ReferenceBook` that throws from `checkout()` is the same bug as the fixed deposit. Split `Borrowable` from `CatalogItem`.
- **Notification service:** an `SmsChannel` that silently truncates long messages weakens the `send` postcondition. Either the channel splits messages itself, or the contract exposes `maxLength()` so the dispatcher can.
- **Chess:** a common trap is `Piece.move()` with special-cased overrides that throw for castling or en passant; the base contract should describe legal moves in a way every piece can honour.

**What to say:** "Before I make `ReferenceBook` extend `Book`, I check that it can honour everything `Book` promises. It can't be checked out, so instead of overriding `checkout()` to throw, I'll split out a `Borrowable` interface. The loan service depends on `Borrowable`, the catalogue on `CatalogItem`, and the compiler prevents lending a reference book."

Red flags interviewers notice:

- Overrides that throw `UnsupportedOperationException` or are empty.
- `instanceof` checks or `getType()` switches in services that take a base type.
- Hierarchies justified only by "X is a Y in real life".
- A subclass that adds validation the parent does not have, such as a premium card rejecting transactions a basic card accepts.

## Common mistakes

- **Modelling real-world "is-a" without checking behaviour.** A square is a rectangle on paper, but not if rectangles have independent setters. Fix: check the contract, not the dictionary; consider immutable types or no inheritance.
- **Throwing `UnsupportedOperationException` from an override.** It moves a design error to runtime, in someone else's code. Fix: move the capability into its own interface.
- **Strengthening validation in a subclass.** Extra limits break callers written for the base type. Fix: put the limit in the base contract (for example `maxAmount()`) so all callers can see it.
- **Silently doing nothing.** An override that ignores the call is worse than throwing, because the caller believes it worked. Fix: same as above; never fake success.
- **Patching with `instanceof` checks.** Each check reopens the caller for every new subtype. Fix: restructure the types so the caller's parameter type only admits what it can handle.
- **Breaking `equals` symmetry in subclasses.** Adding a value field to `equals` in a subclass of a concrete class breaks the `equals` contract. Fix: prefer composition, as Effective Java recommends (see [Composing Objects Principle](#composing-objects-principle)).

## Interview questions

**Q: What does the Liskov Substitution Principle state?**
If S is a subtype of T, then objects of type T may be replaced with objects of type S without breaking the correctness of the program. In practice, a subtype must honour the base type's behavioural contract, not just its method signatures.

**Q: What are the contract rules for subtypes?**
Preconditions cannot be strengthened, postconditions cannot be weakened, invariants must be preserved, no new unexpected exceptions may be thrown, and the history constraint says the subtype must not allow state changes the base type forbids.

**Q: Why is Square extending Rectangle a violation?**
If `Rectangle` allows width and height to be set independently, callers rely on that. A square must keep both equal, so setting one changes the other and breaks code that expects the area to equal the width times the height it set. With an immutable rectangle the problem disappears.

**Q: How would you fix a subclass that cannot support a base method?**
Split the base type so the unsupported capability lives in its own interface, and have only capable classes implement it. Callers then depend on the capability they need, and the compiler prevents misuse.

**Q: Does Java's compiler enforce LSP?**
Only at the signature level: covariant return types, no broader checked exceptions, no reduced visibility. It cannot check preconditions, postconditions, invariants or history, which is why contracts are written in Javadoc and verified by tests.

**Q: Follow-up: is throwing UnsupportedOperationException always an LSP violation?**
It is a violation if the base type's contract promises the operation. The JDK collections document mutators as optional, so unmodifiable lists stay within the contract. It still causes runtime surprises, which is why designs that segregate capabilities are usually preferred in your own code.

**Q: Follow-up: a subclass makes `withdraw` slower by adding an audit call. Is that an LSP violation?**
Usually not; LSP is about correctness, and a slower implementation with the same observable results is substitutable. It becomes a violation only if the base type's contract includes timing, for example a documented "never blocks" guarantee that the audit call breaks.

**Q: How can you test for LSP?**
Write a contract test suite against the base type or interface and run it against every implementation, for example an abstract JUnit test class with a factory method that each implementation's test overrides. Any implementation that fails a test implied by the base documentation is not substitutable.

**Q: How does LSP relate to the Open/Closed Principle?**
OCP lets you add new implementations without editing callers, but only if callers never need to special-case them. An LSP violation forces `instanceof` checks into callers, which means every new subtype requires editing them again.

## Practice

A notification service has a `Channel` interface whose `send(message)` promises to deliver the whole message and return the parts it sent. Email sends one part. A new SMS channel must respect a 160-character limit. One developer's version silently truncates the message. Write the channels and a contract test that runs the same check against every channel, showing which implementation is substitutable and which is not.

**Hint:** The contract is a postcondition: joining the returned parts must reproduce the original message.

<details>
<summary>Show solution</summary>

`SmsChannel` keeps the promise by splitting the message into 160-character parts. `TruncatingSms` returns one part and loses the rest, which weakens the postcondition: callers who trusted `Channel` lose data without any error. The contract test is written once against the interface and applied to every implementation, which is how teams catch LSP violations before production.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 12; i++) sb.append("Your order #4471 has shipped. ");
        String longMsg = sb.toString().trim();                                     // 359 chars
        List<Channel> channels = Arrays.asList(new EmailChannel(), new SmsChannel(), new TruncatingSms());
        for (Channel c : channels) System.out.println(ContractTest.check(c, longMsg));
    }
}

interface Channel {
    String name();
    /** Contract: delivers the WHOLE message (in one or more parts) and returns the parts sent. */
    List<String> send(String message);
}

class EmailChannel implements Channel {
    public String name() { return "email"; }
    public List<String> send(String m) { return Collections.singletonList(m); }
}

class SmsChannel implements Channel {                       // honours the contract by splitting
    private static final int LIMIT = 160;
    public String name() { return "sms"; }
    public List<String> send(String m) {
        List<String> parts = new ArrayList<>();
        for (int i = 0; i < m.length(); i += LIMIT) parts.add(m.substring(i, Math.min(m.length(), i + LIMIT)));
        return parts;
    }
}

class TruncatingSms implements Channel {                    // weakens the postcondition
    public String name() { return "sms-truncating"; }
    public List<String> send(String m) { return Collections.singletonList(m.substring(0, Math.min(160, m.length()))); }
}

class ContractTest {                                        // same test for every implementation
    static String check(Channel c, String message) {
        List<String> parts = c.send(message);
        boolean whole = String.join("", parts).equals(message);
        return String.format("%-15s parts=%d %s", c.name(), parts.size(),
                whole ? "PASS" : "FAIL: delivered " + String.join("", parts).length() + "/" + message.length());
    }
}
```

```output
email           parts=1 PASS
sms             parts=3 PASS
sms-truncating  parts=1 FAIL: delivered 160/359
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Rule | A subtype must be usable wherever the base type is |
| Origin | Liskov 1987 keynote; Liskov and Wing 1994 paper |
| Preconditions | Cannot be stronger |
| Postconditions | Cannot be weaker |
| Invariants and history | Must be preserved; no new mutations the base forbids |
| Smells | `instanceof` checks, empty or throwing overrides |
| Fix | Split interfaces by capability, prefer composition |
| Check | Same contract tests for every implementation |

## Quiz

```quiz
[
  {"q": "A subclass's withdraw method rejects amounts above 10,000 while the base accepts any amount up to the balance. What does this break?", "options": ["It weakens a precondition", "It strengthens a precondition", "It strengthens a postcondition", "Nothing, subclasses may add rules"], "answer": 1, "why": "Callers written for the base type may now pass inputs the subtype refuses."},
  {"q": "What is the cleanest fix when FixedDeposit cannot support withdraw?", "options": ["Override withdraw to do nothing", "Add instanceof checks in every caller", "Move withdraw into a separate Withdrawable interface implemented only by accounts that support it", "Catch UnsupportedOperationException everywhere"], "answer": 2, "why": "The type system then reflects real capabilities and callers cannot misuse fixed deposits."},
  {"q": "An immutable Money type gets a subclass with a setAmount method. Which rule is broken?", "options": ["The history constraint", "Covariant return types", "The precondition rule", "None, adding methods is always allowed"], "answer": 0, "why": "The subtype allows state changes that the base type promised could never happen."},
  {"q": "Which of these does the Java compiler check when you override a method?", "options": ["That the override never throws unchecked exceptions", "That postconditions are not weakened", "That invariants are preserved", "That the override does not throw broader checked exceptions"], "answer": 3, "why": "The compiler enforces signature rules only; behavioural rules need documentation and tests."},
  {"q": "Which practical technique best detects LSP violations?", "options": ["Counting lines of code in subclasses", "Running the same contract tests against every implementation", "Making every class final", "Using only abstract classes"], "answer": 1, "why": "A non-substitutable subtype fails behaviour the base type's tests expect."}
]
```
