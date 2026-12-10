---
title: Law of Demeter
importance: Medium
minutes: 16
summary: Why an object should talk only to its close collaborators, how to fix train-wreck call chains with tell-don’t-ask, and where the rule does not apply.
---

> **In one line:** A method should only call methods on objects it directly knows (itself, its fields, its parameters and objects it creates), not on objects reached by walking through them.

> **Analogy:** At a shop you hand your card to the cashier; you do not reach into the till, count the change and write the receipt yourself. The cashier is your contact and the till is the cashier's business. The analogy breaks for a printed price list: reading values off a plain sheet of data is fine, just as reading fields of a data record is fine in code.

A ride booking app finishes a trip and needs to charge the rider. The trip service writes `rider.getAccount().getWallet().getBalance()`, compares it with the fare, then calls `rider.getAccount().getWallet().debit(fare)`. It works until the team adds a credit line to accounts, so a rider with a low wallet balance but available credit should still be able to pay. Now every service that reached into the wallet is wrong, and they are spread across billing, cancellations and tips. The trip service knew far too much about how a rider stores money. The Law of Demeter keeps that knowledge where it belongs.

## The idea

The rule came out of the Demeter project at Northeastern University in 1987, associated with Ian Holland and Karl Lieberherr, and it is often summarised as **"talk only to your immediate friends"** or "don't talk to strangers". Inside a method `m` of object `O`, you may call methods on:

1. `O` itself,
2. objects passed to `m` as parameters,
3. objects that `m` creates,
4. `O`'s own fields (its direct components).

What you should avoid is calling a method on an object that was *returned* by another call, then calling a method on what *that* returned, and so on. Long chains of this kind are nicknamed **train wrecks**: `a.getB().getC().getD().doThing()`.

| Term | Meaning |
|---|---|
| Immediate friend | Self, parameters, created objects, own fields |
| Stranger | An object you only reached by navigating through a friend |
| Train wreck | A chain of getters that walks deep into another object's structure |
| Tell, don't ask | Ask an object to do the work instead of pulling its data out and deciding yourself |
| Structural coupling | Depending on how another object is built inside, not just on what it offers |

### Why it matters: structural coupling

The real point is coupling. Each step in a chain is a dependency on someone else's internal structure. When the structure changes (a wallet is split into wallet plus credit, an address moves from customer to account), every chain that walked through it breaks. A class that follows the law depends only on the public behaviour of its direct neighbours, which is what [encapsulation](#encapsulation) is meant to protect and what keeps [coupling](#coupling-and-cohesion) low.

There is a second, quieter cost: decisions end up in the wrong place. When `TripService` reads the balance and decides whether the rider can pay, the payment rule lives in the trip service. Add a second caller, such as tips, and the rule is copied there too, which is also a [DRY](#dry-dont-repeat-yourself) problem.

> **Key insight:** A train wreck is usually a symptom, not the disease. The disease is that the caller is making a decision that belongs to the object at the end of the chain. Fix the decision's location and the chain disappears.

### Tell, don't ask

The usual fix is **tell, don't ask**. Instead of asking the rider for its account, asking the account for its wallet, and deciding whether it can pay, you tell the rider: "pay this fare". The rider delegates to its account, the account decides how to combine wallet and credit, and the caller gets a result. Each object only talks to the one next to it.

### It is not a "one dot" rule

People sometimes reduce the law to "use only one dot per line". That is misleading in both directions. Hiding a chain in local variables (`Account a = rider.getAccount(); Wallet w = a.getWallet();`) has one dot per line and the same coupling. And many long chains are perfectly fine:

- **Fluent builders and streams** return the same object or a new object of the same abstraction: `orders.stream().filter(...).map(...).collect(Collectors.toList())` or `new StringBuilder().append(a).append(b).toString()`. You are not reaching into strangers.
- **Plain data structures** such as DTOs and immutable data classes exist to expose data. Reading `request.address().city()` from a parsed JSON payload is fine; there is no behaviour to hide.
- **Value objects** like `date.plusDays(1).getDayOfWeek()` on a `LocalDate` stay within one well-known value abstraction.

> **Watch out:** Fixing a violation by adding `rider.getWalletBalance()` is not the cure. It removes the dots but still exposes the wallet concept to every caller. Prefer a behavioural method that does the work, such as `rider.pay(fare)`.

### Where it sits among neighbours

The law is a concrete, checkable form of [encapsulation](#encapsulation) at the level of collaborations. It overlaps with "Feature Envy" from the refactoring catalogue: a method that uses another object's data more than its own wants to move to that object. And it supports [Separation of Concerns](#separation-of-concerns), because each class keeps its own decisions.

## How it works in code

The asking version. `TripService` digs three levels deep and makes the payment decision itself.

```java
public class Main {
    public static void main(String[] args) {
        Rider meera = new Rider("Meera", new Account(new Wallet(300)));
        Rider karan = new Rider("Karan", new Account(new Wallet(80)));
        TripService trips = new TripService();
        trips.completeTrip(meera, 250);
        trips.completeTrip(karan, 120);
    }
}

class Wallet {
    private int balance;                                        // whole rupees
    Wallet(int balance) { this.balance = balance; }
    int getBalance() { return balance; }
    void debit(int amount) { balance -= amount; }
}

class Account {
    private final Wallet wallet;
    Account(Wallet wallet) { this.wallet = wallet; }
    Wallet getWallet() { return wallet; }
}

class Rider {
    private final String name; private final Account account;
    Rider(String name, Account account) { this.name = name; this.account = account; }
    String getName() { return name; }
    Account getAccount() { return account; }
}

class TripService {
    void completeTrip(Rider rider, int fare) {
        if (rider.getAccount().getWallet().getBalance() >= fare) {      // train wreck
            rider.getAccount().getWallet().debit(fare);
            System.out.println(rider.getName() + " paid " + fare + ", wallet left "
                    + rider.getAccount().getWallet().getBalance());
        } else {
            System.out.println(rider.getName() + " cannot pay " + fare);
        }
    }
}
```

```output
Meera paid 250, wallet left 50
Karan cannot pay 120
```

`TripService` knows that riders have accounts, accounts have wallets, and wallets have balances. It also owns the "can this rider pay?" rule. A credit line changes the rule, so this class and every other class with the same chain must be edited.

The telling version. Each class talks only to its direct collaborator, and adding a credit line becomes a change inside `Account` alone.

```java
public class Main {
    public static void main(String[] args) {
        Rider meera = new Rider("Meera", new Account(new Wallet(300), 0));
        Rider karan = new Rider("Karan", new Account(new Wallet(80), 50));
        TripService trips = new TripService();
        trips.completeTrip(meera, 250);
        trips.completeTrip(karan, 120);
    }
}

final class PaymentResult {                                     // immutable data carrier
    private final boolean success; private final String detail;
    PaymentResult(boolean success, String detail) { this.success = success; this.detail = detail; }
    boolean success() { return success; }
    String detail() { return detail; }
}

class Wallet {
    private int balance;                                        // whole rupees
    Wallet(int balance) { this.balance = balance; }
    int available() { return balance; }
    int take(int amount) { int t = Math.min(amount, balance); balance -= t; return t; }
}

class Account {
    private final Wallet wallet; private int creditLeft;
    Account(Wallet wallet, int creditLimit) { this.wallet = wallet; this.creditLeft = creditLimit; }

    PaymentResult pay(int amount) {
        if (wallet.available() + creditLeft < amount) return new PaymentResult(false, "insufficient funds");
        int fromWallet = wallet.take(amount);
        int fromCredit = amount - fromWallet;
        creditLeft -= fromCredit;
        return new PaymentResult(true, "wallet " + fromWallet + ", credit " + fromCredit);
    }
}

class Rider {
    private final String name; private final Account account;
    Rider(String name, Account account) { this.name = name; this.account = account; }
    String name() { return name; }
    PaymentResult pay(int fare) { return account.pay(fare); }     // delegate to a friend
}

class TripService {
    void completeTrip(Rider rider, int fare) {
        PaymentResult r = rider.pay(fare);                              // tell, don't ask
        System.out.println(rider.name() + (r.success() ? " paid " + fare + " (" : " failed (")
                + r.detail() + ")");
    }
}
```

```output
Meera paid 250 (wallet 250, credit 0)
Karan paid 120 (wallet 80, credit 40)
```

`TripService` no longer knows that wallets exist. Karan's payment succeeds because `Account` now combines wallet and credit, and no caller had to change to make that happen. `PaymentResult` is a plain immutable data class, so reading `r.success()` and `r.detail()` is not a violation: it is data handed back on purpose.

> **Interview tip:** When an interviewer points at a chain in your code, do not just add a forwarding getter. Ask "who should own this decision?", move the behaviour there, and say that the change now stays local if the inner structure evolves.

## Diagram

```mermaid
sequenceDiagram
    participant T as TripService
    participant R as Rider
    participant A as Account
    participant W as Wallet
    T->>R: pay(fare)
    R->>A: pay(fare)
    A->>W: available()
    W-->>A: balance
    A->>W: take(amount)
    W-->>A: amount taken
    A-->>R: PaymentResult
    R-->>T: PaymentResult
```

Each object only speaks to its direct neighbour: the trip service tells the rider, the rider tells its account, and only the account touches the wallet.

## When to use it and when not to

| Apply it | Relax it |
|---|---|
| Domain objects with behaviour (accounts, orders, carts) | DTOs, data classes and configuration objects that are just data |
| Calls across module or layer boundaries | Fluent APIs, builders and stream pipelines |
| Code where the inner structure is likely to change | Test code that inspects state for assertions |
| Anywhere a caller is making decisions with another object's data | Value objects returning values of the same type |

Trade-off: strict adherence adds small delegating methods (`Rider.pay` just forwards). A few are healthy, because each one is a place where the owner could later add logic. If a class accumulates dozens of pure forwarders, it may be exposing the wrong abstraction, or it may be a "middle man" that should be removed so callers talk to the real collaborator, which they are then entitled to know as a parameter or field.

## Real-world usage

- **PMD** ships a `LawOfDemeter` rule in its Java design category that flags calls on objects obtained from other calls; teams often tune or disable it because it also flags harmless chains.
- **`Optional.ifPresent` and `Optional.map`** let you tell the optional what to do with its value instead of asking `isPresent()` and calling `get()` yourself.
- **`Iterable.forEach` and `Map.forEach`** are internal iteration: you hand the collection an action instead of pulling elements out through an iterator.
- **`StringBuilder`, `Calendar.Builder` and the Stream API** are standard fluent APIs where long chains are normal and not violations, because each call returns the same abstraction.
- **Hibernate lazy associations**: walking `order.getCustomer().getAddress()` across lazily loaded entities can trigger extra database queries, so deep navigation has a performance cost as well as a coupling cost.

## In an LLD interview

- **Parking lot**: `lot.getFloors().get(i).getSpots().get(j).isFree()` inside the entry gate is a classic train wreck. Prefer `lot.findFreeSpot(vehicleType)` so the lot owns the search and floors own their spots.
- **Chess**: `board.getSquare(r, c).getPiece().getColor()` spread across the game loop couples it to the board's layout. A method like `board.pieceAt(position)` or `board.isOwnedBy(position, player)` keeps the board's structure private.
- **Library management**: `member.getLoans().size() < 3` in the issue service puts the borrowing rule outside the member. `member.canBorrow()` keeps the rule with the data it needs.

**What to say:** "I'll keep each class talking only to its direct collaborators. Instead of the gate reaching through floors into spots, I'll tell the parking lot to find a spot, and it will ask its floors. That way the decision lives with the data, and if the internal structure changes, say spots get grouped by size, only the lot changes. I'm not applying this to DTOs or fluent builders, where chaining is expected."

**Red flags interviewers notice:**

- Getter chains three or four deep inside services or controllers.
- Callers that read state, decide, then write state back into another object.
- "Fixing" a chain with getters like `getWalletBalance()` that still expose internals.
- Getters returning live mutable collections that callers then modify.

## Common mistakes

- **Counting dots instead of thinking about structure.** `list.stream().map(...).collect(Collectors.toList())` is fine; `order.getCustomer().getAddress().getZip()` in business logic usually is not. Fix: ask whether you are navigating another object's internals.
- **Hiding the chain in a local variable.** `Wallet w = rider.getAccount().getWallet(); w.debit(x);` is the same violation split over two lines. Fix: move the behaviour to the owner.
- **Adding forwarders for every getter.** `rider.getWalletBalance()` still exposes the wallet's concept. Fix: prefer a behavioural method such as `rider.pay(fare)`.
- **Applying it to data carriers.** Wrapping every field access of a JSON DTO in a method adds noise and buys nothing. Fix: exempt pure data carriers.
- **Returning mutable internals.** A getter that returns a live internal list invites callers to modify it. Fix: return an unmodifiable view or copy, or offer an operation instead.
- **Creating middle-man classes.** A class whose methods all just forward. Fix: let callers depend directly on the real collaborator, or give the middle class real responsibility.

## Interview questions

**Q: What does the Law of Demeter state?**
A method of an object should call methods only on itself, its parameters, objects it creates, and its own fields. It should not call methods on objects returned by those calls, because that couples it to the internal structure of other objects.

**Q: What is "tell, don't ask" and how does it relate?**
It means telling an object to perform an action rather than extracting its data and deciding for it. It is the usual way to fix a Demeter violation: replace `getAccount().getWallet().debit()` with `rider.pay(fare)`, and let the rider decide how.

**Q: Is `list.stream().filter(...).map(...).collect(Collectors.toList())` a violation?**
No. Each call returns a stream of the same abstraction, and you are not navigating through another object's internals. The law targets structural navigation across different objects, not method chaining as such.

**Q: What is the cost of following the law strictly?**
You may write extra delegating methods, and classes can gain wide interfaces. If many forwarders pile up, it is a hint that responsibilities are in the wrong place and the design needs rethinking.

**Q: How does the law relate to coupling?**
Each step in a chain adds a dependency on another class's structure. Following the law limits a class's knowledge to its direct collaborators, which lowers coupling and makes internal changes local.

**Q: Does the law apply to DTOs?**
Usually not. DTOs and plain data classes exist to carry data, so reading nested fields is their purpose. The law matters for objects that have behaviour and invariants to protect.

**Q: How does the law relate to the Feature Envy smell?**
Feature Envy is a method that uses another object's data more than its own. Train wrecks are often a sign of it: the caller pulls data through a chain to make a decision. Moving the method to the object that owns the data fixes both.

**Q: Follow-up: you replaced the chain with `rider.getWalletBalance()`. Have you fixed the violation?**
Only cosmetically. The caller still knows riders have wallets and still makes the payment decision, so adding credit still breaks it. The real fix is a behavioural method like `rider.pay(fare)` that returns a result.

**Q: Follow-up: a reporting screen needs the city of every customer's address. Must you add `customer.city()`?**
Not necessarily. For read-only reporting, the usual approach is a query that returns a flat DTO, such as `CustomerRow(name, city)`, which is data and can be read freely. Adding many forwarders to a rich domain object just for reports would bloat it.

## Practice

A hotel checkout desk computes the bill with `booking.getRoom().getType().getNightlyRate() * booking.getNights()` and then subtracts `booking.getGuest().getMembership().getDiscountPercent()` percent. Gold members get 10% off; standard rooms cost Rs 2500 a night and deluxe rooms Rs 4000. Refactor so the desk only talks to the booking, and each object only talks to its own fields. Print the bill for a gold guest in a deluxe room for 3 nights and a non-member in a standard room for 2 nights.

**Hint:** Give each object a small behaviour (`priceFor`, `discountOn`, `amountDue`) instead of a getter.

<details>
<summary>Show solution</summary>

`RoomType` and `Membership` own their numbers and expose behaviour. `Room` and `Guest` delegate to their own fields, `Booking` combines its room and guest, and `CheckoutDesk` only tells the booking to summarise itself. Changing how discounts work, for example capping them, now touches `Membership` alone.

```java
public class Main {
    public static void main(String[] args) {
        Booking b1 = new Booking("BK-11", new Room("204", RoomType.DELUXE), new Guest("Nisha", Membership.GOLD), 3);
        Booking b2 = new Booking("BK-12", new Room("118", RoomType.STANDARD), new Guest("Omar", Membership.NONE), 2);
        CheckoutDesk desk = new CheckoutDesk();
        desk.checkOut(b1);
        desk.checkOut(b2);
    }
}

enum RoomType {
    STANDARD(2500), DELUXE(4000);
    private final int nightlyRate;
    RoomType(int nightlyRate) { this.nightlyRate = nightlyRate; }
    int priceFor(int nights) { return nightlyRate * nights; }
}

enum Membership {
    NONE(0), GOLD(10);
    private final int discountPercent;
    Membership(int discountPercent) { this.discountPercent = discountPercent; }
    int discountOn(int amount) { return amount * discountPercent / 100; }
}

class Room {
    private final String number; private final RoomType type;
    Room(String number, RoomType type) { this.number = number; this.type = type; }
    int priceFor(int nights) { return type.priceFor(nights); }          // talks to its own field
}

class Guest {
    private final String name; private final Membership membership;
    Guest(String name, Membership membership) { this.name = name; this.membership = membership; }
    String name() { return name; }
    int discountOn(int amount) { return membership.discountOn(amount); } // talks to its own field
}

class Booking {
    private final String id; private final Room room; private final Guest guest; private final int nights;
    Booking(String id, Room room, Guest guest, int nights) {
        this.id = id; this.room = room; this.guest = guest; this.nights = nights;
    }
    int amountDue() {
        int stay = room.priceFor(nights);
        return stay - guest.discountOn(stay);
    }
    String summary() { return id + " for " + guest.name() + ": Rs " + amountDue(); }
}

class CheckoutDesk {
    void checkOut(Booking booking) {
        System.out.println("Checked out " + booking.summary());          // tell, don't ask
    }
}
```

```output
Checked out BK-11 for Nisha: Rs 10800
Checked out BK-12 for Omar: Rs 5000
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Friends | Self, parameters, created objects, own fields |
| Smell | `a.getB().getC().doThing()` in business logic |
| Root cause | A decision living away from the data it needs |
| Fix | Tell, don't ask: move the behaviour to the owner |
| Not violations | Fluent builders, streams, DTO field reads |
| Not a dot count | Local variables can hide the same chain |
| Goal | Lower structural coupling |
| Watch out | Too many pure forwarding methods or middle-man classes |

## Quiz

```quiz
[
  {"q": "Inside TripService, which call follows the Law of Demeter?", "options": ["rider.getAccount().getWallet().debit(fare)", "rider.pay(fare)", "rider.getAccount().getWallet().getBalance()", "Wallet w = rider.getAccount().getWallet(); w.debit(fare)"], "answer": 1, "why": "It talks only to the parameter rider and lets it handle the details."},
  {"q": "Why is new StringBuilder().append(a).append(b).toString() not a violation?", "options": ["It has fewer than five dots", "It is in the standard library", "It is a fluent builder working on the same abstraction", "Builders are exempt from all design rules"], "answer": 2, "why": "Each call returns the builder itself, so no stranger's structure is being navigated."},
  {"q": "What is the main problem a train-wreck chain causes?", "options": ["The caller depends on the internal structure of several other objects", "It always throws NullPointerException", "It is slower at runtime", "It cannot be compiled"], "answer": 0, "why": "Any change to the intermediate objects breaks every caller that walked through them."},
  {"q": "A developer replaces rider.getAccount().getWallet().getBalance() with rider.getWalletBalance(). What is the verdict?", "options": ["Fully fixed", "Worse than before", "Not allowed in Java", "Cosmetic: the caller still knows about wallets and still decides payment"], "answer": 3, "why": "The structural knowledge and the decision stay in the caller; a behavioural method like pay(fare) is the real fix."},
  {"q": "Which of these is an acceptable chain?", "options": ["order.getCustomer().getAccount().debit(total) in a service", "board.getSquare(r, c).getPiece().move() in the game loop", "request.address().city() on a parsed JSON DTO", "lot.getFloor(1).getSpots().get(4).park(car) in the gate"], "answer": 2, "why": "DTOs exist to expose data, so reading nested fields is their purpose."}
]
```
