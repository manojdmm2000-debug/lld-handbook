---
title: Avoiding God Objects
importance: High
minutes: 18
summary: How to recognise a God object, why it forms, and how to split it into focused owners of data and behaviour, with hotel and library examples.
---

> **In one line:** A God object is a class that knows too much and does too much, holding most of a system's data and logic, and you avoid it by giving each piece of data a single owner class that also holds the behaviour for that data.

> **Analogy:** Think of a small office where one person answers the phone, does payroll, orders supplies, fixes the printer and approves holidays. It works until that person is on leave, and then nothing happens; every request also queues behind every other one. The analogy breaks in one way: a person at least gets tired and complains, while a God class grows silently until someone tries to change it.

A hotel's software began with a `HotelManager` class. It held the room list, the booking map, guest profiles, invoice logic, the housekeeping queue, the loyalty points table and the code that sends confirmation SMSs. Every new feature was "just one more method in HotelManager", because that is where all the data already was. Three years later it is 4,000 lines, every pull request touches it, tests need the whole hotel set up to check one tax rule, and nobody dares change it. In an LLD interview, drawing one central class with arrows to everything is the fastest way to signal weak design.

## The idea

The God object (also called God class or Blob) is a classic [anti-pattern](#anti-patterns). It is an extreme failure of [Single Responsibility](#single-responsibility-principle-srp) and of [cohesion](#coupling-and-cohesion): its methods do not work together on shared data, they just happen to live in the same file.

### How to recognise one

| Symptom | What it looks like |
|---|---|
| Vague, all-encompassing name | `HotelManager`, `SystemController`, `AppService`, `Engine` |
| Fields from many domains | `rooms`, `bookings`, `invoices`, `smsClient`, `loyaltyPoints` in one class |
| Everyone depends on it | Most other classes import it; it imports almost everything |
| Other classes are just data | `Room`, `Booking` have getters and setters but no behaviour; all logic is in the God class |
| Constant merge conflicts | Unrelated features edit the same file in the same sprint |
| Tests need huge setup | Checking a billing rule requires building rooms, guests and a fake SMS client |

Line count alone is a weak signal. A 600-line parser that does one thing can be perfectly cohesive, while a 300-line class touching five domains is already a God object in the making. Static analysis tools measure the useful part: PMD's `GodClass` rule combines method complexity, how much foreign data the class reads, and how tightly its methods share fields.

> **Key insight:** The test is not "is this class big?" but "if I list the fields, do the methods split into groups that never touch each other's fields?" Disjoint clusters of fields and methods are separate classes waiting to be extracted.

### Why it forms

God objects are rarely designed; they accrete. The first version is small and reasonable. Each new requirement needs some data that already lives in the big class, so the easiest place for the new method is there too. Data attracts behaviour, and behaviour attracts more data. Without a deliberate decision about **who owns what**, everything ends up in the one class that owns everything.

Two other forces speed this up. First, framework habits: one `@Service` per screen or per team quickly becomes a dumping ground. Second, fear: once the class is large, nobody wants to restructure it, so the cheapest change is always to add to it.

### The cure: ownership

The guiding question is: **which class owns this data, and does the behaviour that changes it live in the same class?** Related heuristics:

- **Information expert** (a GRASP principle from Craig Larman): give a responsibility to the class that has the information needed to fulfil it. Billing knows the tax rate, so billing computes tax.
- **Tell, don't ask**: instead of pulling data out of an object and deciding for it, ask the object to do the work. `inventory.occupy(room)` rather than `if (!manager.getOccupied().contains(room)) manager.getOccupied().add(room)`.
- **Thin coordinators**: some class must sequence a use case such as check-out. It is allowed to call several owners, but it holds no rules and no data of its own.

### God object versus its neighbours

A **[Facade](#facade)** also sits in front of many classes, but it only delegates; the moment it gains rules and state it has become a God object. A **composition root** (your `main`, or a small wiring class that only calls constructors) knows about every class too, but only to wire them at startup. A **Manager** or **Util** name is not automatically guilty, but it is the most common disguise because it describes no specific responsibility. The opposite failure also exists: splitting so finely that one use case hops across fifteen classes is [overengineering](#overengineering-vs-good-design), and it hides logic just as well.

> **Watch out:** Splitting a God object by technical role (`HotelValidator`, `HotelCalculator`, `HotelRepository`) feels like progress but usually is not. Each new class still touches every domain, so you now have three smaller God objects. Split by domain concept: rooms, bookings, billing, housekeeping.

## How it works in code

### Before: the God object

The shape is the problem, so a sketch is enough here. Notice how the fields come from five different domains, and that `checkOut` must touch all of them.

```java
class HotelManager {
    Map<String, Integer> roomRates; Set<String> occupiedRooms;
    Map<String, Booking> bookings; Map<String, Guest> guests;
    Map<String, Integer> loyaltyPoints; Deque<String> cleaningQueue;
    SmsClient sms; int taxPercent; int bookingSequence;

    Booking book(String guest, String room, int nights) { ... }
    Invoice checkOut(String bookingId) { ... }            // rates + tax + queue + sms + points
    void addLoyaltyPoints(String guest, int amount) { ... }
    List<String> freeRooms() { ... }
    void markCleaned(String room) { ... }
    String monthlyOccupancyReport() { ... }
    // ...and 60 more methods
}
```

To test the 12% tax rule here you must construct a `HotelManager`, which means an SMS client, a guest table and rooms. A change to the cleaning queue and a change to tax both land in this file and conflict in review.

### After: each concept owns its data and behaviour

```java
import java.util.*;
import java.util.stream.Collectors;

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> rates = new HashMap<>();
        rates.put("101", 3000);
        rates.put("102", 3000);
        rates.put("201", 5500);
        RoomInventory rooms = new RoomInventory(rates);
        BookingService bookings = new BookingService(rooms);
        Billing billing = new Billing(12);
        Housekeeping housekeeping = new Housekeeping();
        CheckoutFlow checkout = new CheckoutFlow(bookings, rooms, billing, housekeeping);

        Booking kiran = bookings.book("Kiran", "201", 2);
        Booking lata = bookings.book("Lata", "101", 1);
        System.out.println("Booked: " + kiran.id() + ", " + lata.id());
        System.out.println("Free rooms: " + rooms.freeRooms());
        System.out.println(checkout.checkOut(kiran.id()));
        System.out.println("Free rooms: " + rooms.freeRooms());
        System.out.println("To clean: " + housekeeping.pending());
    }
}

// Immutable value classes: private final fields, constructor, accessors.
final class Booking {
    private final String id, guest, room;
    private final int nights;
    Booking(String id, String guest, String room, int nights) {
        this.id = id; this.guest = guest; this.room = room; this.nights = nights;
    }
    String id() { return id; }
    String guest() { return guest; }
    String room() { return room; }
    int nights() { return nights; }
}

final class Invoice {
    private final String bookingId;
    private final int roomCharge, tax, total;
    Invoice(String bookingId, int roomCharge, int tax, int total) {
        this.bookingId = bookingId; this.roomCharge = roomCharge; this.tax = tax; this.total = total;
    }
    int total() { return total; }
    @Override public String toString() {
        return "Invoice[bookingId=" + bookingId + ", roomCharge=" + roomCharge + ", tax=" + tax + ", total=" + total + "]";
    }
}

// Owns rooms: rates and occupancy.
class RoomInventory {
    private final Map<String, Integer> nightlyRate;
    private final Set<String> occupied = new TreeSet<>();
    RoomInventory(Map<String, Integer> nightlyRate) { this.nightlyRate = new TreeMap<>(nightlyRate); }
    void occupy(String room) {
        if (!nightlyRate.containsKey(room) || !occupied.add(room)) throw new IllegalStateException(room + " unavailable");
    }
    void release(String room) { occupied.remove(room); }
    int rateFor(String room) { return nightlyRate.get(room); }
    List<String> freeRooms() { return nightlyRate.keySet().stream().filter(r -> !occupied.contains(r)).collect(Collectors.toList()); }
}

// Owns bookings and their lifecycle.
class BookingService {
    private final RoomInventory rooms;
    private final Map<String, Booking> active = new LinkedHashMap<>();
    private int sequence = 0;
    BookingService(RoomInventory rooms) { this.rooms = rooms; }
    Booking book(String guest, String room, int nights) {
        rooms.occupy(room);
        Booking b = new Booking("BK-" + (++sequence), guest, room, nights);
        active.put(b.id(), b);
        return b;
    }
    Booking close(String bookingId) {
        Booking b = active.remove(bookingId);
        if (b == null) throw new IllegalArgumentException("no active booking " + bookingId);
        return b;
    }
}

// Owns money rules.
class Billing {
    private final int taxPercent;
    Billing(int taxPercent) { this.taxPercent = taxPercent; }
    Invoice invoiceFor(Booking b, int nightlyRate) {
        int charge = b.nights() * nightlyRate;
        int tax = charge * taxPercent / 100;
        return new Invoice(b.id(), charge, tax, charge + tax);
    }
}

// Owns the cleaning queue.
class Housekeeping {
    private final Deque<String> queue = new ArrayDeque<>();
    void requestCleaning(String room) { queue.addLast(room); }
    List<String> pending() { return Collections.unmodifiableList(new ArrayList<>(queue)); }
}

// Thin workflow: calls the owners in order. No rules of its own.
class CheckoutFlow {
    private final BookingService bookings; private final RoomInventory rooms;
    private final Billing billing; private final Housekeeping housekeeping;
    CheckoutFlow(BookingService b, RoomInventory r, Billing bill, Housekeeping h) {
        bookings = b; rooms = r; billing = bill; housekeeping = h;
    }
    Invoice checkOut(String bookingId) {
        Booking booking = bookings.close(bookingId);
        Invoice invoice = billing.invoiceFor(booking, rooms.rateFor(booking.room()));
        rooms.release(booking.room());
        housekeeping.requestCleaning(booking.room());
        return invoice;
    }
}
```

```output
Booked: BK-1, BK-2
Free rooms: [102]
Invoice[bookingId=BK-1, roomCharge=11000, tax=1320, total=12320]
Free rooms: [102, 201]
To clean: [201]
```

Walk through the ownership:

- **`RoomInventory`** owns rates and occupancy. It enforces "a room cannot be occupied twice" inside `occupy`, so no caller can bypass the rule by touching a set directly.
- **`BookingService`** owns the booking lifecycle and the id sequence. It asks `RoomInventory` to occupy the room instead of reaching into its data.
- **`Billing`** owns money rules. Its test needs only a `Booking` and a rate: two nights at 5500 plus 12% tax is 12320.
- **`Housekeeping`** owns the cleaning queue and exposes a copy, never the live deque.
- **`CheckoutFlow`** is the thin coordinator. It sequences close, invoice, release and clean, but contains no tax or occupancy logic. If you find yourself adding an `if` about tax here, it belongs in `Billing`.

Adding loyalty points or SMS confirmations now means adding a `Loyalty` or `GuestNotifier` class and one line in `CheckoutFlow`, rather than another 200 lines in a central class.

### Refactoring a real God object safely

You rarely get to rewrite from scratch. A safe sequence:

1. **Write characterisation tests** around the current behaviour of the methods you will touch, so you notice if refactoring changes results.
2. **Find clusters**: list fields and which methods use them. Groups that share fields become candidate classes.
3. **Extract class** for one cluster at a time; have the God object delegate to the new class so callers keep working.
4. **Move callers** to the new class directly, then delete the delegating methods.
5. **Repeat**, starting with the cluster that changes most often, since that pays back fastest.

IntelliJ IDEA automates the mechanical steps with refactorings such as Extract Delegate and Move Members.

> **Interview tip:** If an interviewer hands you a God class to fix, do not start by renaming it. Say out loud: "I will group fields by which methods use them, extract one cluster behind delegation, keep tests green, then repeat." That shows a safe, incremental plan rather than a risky rewrite.

## Diagram

```mermaid
classDiagram
    class CheckoutFlow {
        ~checkOut(bookingId) Invoice
    }
    class BookingService {
        ~book(guest, room, nights) Booking
        ~close(bookingId) Booking
    }
    class RoomInventory {
        ~occupy(room)
        ~release(room)
        ~rateFor(room) int
        ~freeRooms() List
    }
    class Billing {
        ~invoiceFor(booking, nightlyRate) Invoice
    }
    class Housekeeping {
        ~requestCleaning(room)
        ~pending() List
    }
    CheckoutFlow --> BookingService
    CheckoutFlow --> RoomInventory
    CheckoutFlow --> Billing
    CheckoutFlow --> Housekeeping
    BookingService --> RoomInventory
```

Each box owns one slice of the hotel's data, and only the thin coordinator talks to several of them.

## When to use it and when not to

| Break it up when | A central class is acceptable when |
|---|---|
| The class mixes data from several domains | It is a composition root that only wires objects at startup (a `main` or a wiring class that only calls constructors) |
| Unrelated features keep colliding in it | It is a [Facade](#facade) that delegates every call and holds no logic of its own |
| Tests for one rule need the whole system | It is a small prototype that you will throw away |
| Its methods form clusters over disjoint fields | It is a generated class you do not maintain by hand |

Concrete trade-offs: the hotel went from one class to four owners plus a coordinator, so a reader now follows one more hop to see check-out end to end, and wiring code grows. In return, the tax test needs two objects instead of a full hotel, and the housekeeping and billing teams stop conflicting. A coordinator can quietly grow back into a God object if rules land in it, so treat "no rules in coordinators" as a code review rule.

## Real-world usage

- **`java.util.Date` versus `java.time`:** `Date` mixed an instant, calendar fields and (deprecated) parsing and formatting. Java 8's `java.time` (JSR 310) splits these into `Instant`, `LocalDate`, `ZonedDateTime`, `Duration` and `DateTimeFormatter`, each owning one concept.
- **JDBC's split of responsibilities:** instead of one "database" class, `java.sql` gives `DriverManager`/`DataSource` (obtaining connections), `Connection` (session and transactions), `PreparedStatement` (one query) and `ResultSet` (reading rows), so code depends on only the capability it needs.
- **Apache Kafka's Java client** offers separate `KafkaProducer`, `KafkaConsumer` and `Admin` types rather than one client class that does everything.
- **PMD** ships a `GodClass` rule in its design category that flags classes using complexity, foreign-data access and cohesion metrics.
- **Domain-driven design** counters God objects with aggregates and bounded contexts: each aggregate root guards its own invariants, and no single model spans the whole business.

## In an LLD interview

God objects appear in nearly every LLD problem, usually as the first box a candidate draws.

- **Parking lot:** a `ParkingLotSystem` that holds spots, tickets, payments and display boards. Split into `ParkingFloor` (owns spots), `TicketService` (issues and closes tickets), `FeeCalculator` or a pricing strategy (owns money), and `DisplayBoard` (renders counts).
- **Library management:** a `Library` class that tracks copies, members, loans and fines. Split into `Catalog`, `Members`, `FinePolicy` and a thin `LendingDesk` coordinator, as in the practice below.
- **Splitwise:** an `ExpenseManager` that stores users, groups, expenses, split rules and balances. Split into `Group`, `Expense`, a `SplitStrategy` per split type, and a `BalanceLedger` that owns who owes whom.

**What to say:** "Before adding methods, I decide which class owns each piece of state, and I put the rules that change that state in the same class. Use cases like check-out get a small coordinator that calls the owners in order but holds no rules itself. If one class starts collecting fields from several domains, I split it by domain concept, not by technical role. That keeps each class testable on its own and lets features change without colliding."

**Red flags interviewers notice:**

- One class named `System`, `Manager` or `Controller` with arrows to every other class.
- Entities like `Spot` or `Ticket` that are pure getters and setters while all logic sits in one service.
- Collections shared and mutated by several classes, so no single class owns the invariant.
- Adding each follow-up requirement as another method on the same class.

## Common mistakes

- **Renaming instead of splitting.** Turning `HotelManager` into `HotelService` with the same 60 methods changes nothing. Fix: split by which fields each method uses.
- **Extracting only data classes.** Moving fields into `Room` and `Booking` with getters, but leaving all logic central, gives an anemic model plus the same God object. Fix: move the behaviour with the data.
- **Splitting by technical type.** `HotelValidator`, `HotelCalculator`, `HotelHelper` each touch every domain. Fix: split by domain concept.
- **Coordinator creep.** The thin `CheckoutFlow` gains tax tweaks and SMS formatting over time. Fix: push each rule to its owner as soon as it appears.
- **Big-bang rewrites.** Replacing a God object in one go without tests risks breaking undocumented behaviour. Fix: extract incrementally behind delegates.
- **Shared mutable collections.** If `RoomInventory` hands its `occupied` set to `BookingService` to modify, you split the code but not the ownership. Fix: expose operations or copies, never the live collection.

## Interview questions

**Q: What is a God object?**
A class that centralises most of a system's data and behaviour, with a vague name, many unrelated fields and dependencies on nearly everything. It is an anti-pattern because every change touches it and it cannot be understood or tested in isolation.

**Q: How do God objects form?**
Gradually. Each new feature needs data already in the big class, so the method goes there too, and data and behaviour keep attracting each other. Without explicit ownership decisions, the central class absorbs everything.

**Q: Is a large class always a God object?**
No. Size is a hint, not the definition. A large class whose methods all work on the same small set of fields is cohesive. The real signal is unrelated clusters of fields and methods, plus heavy coupling in both directions.

**Q: How would you refactor one?**
Add characterisation tests, map which methods use which fields, extract the clusters into classes one at a time with delegation so callers keep working, then move callers and remove the delegates. Start with the area that changes most.

**Q: Is a facade a God object?**
Not if it only delegates. A facade provides a simple entry point to a subsystem without holding rules or data. It becomes a God object when business logic and state start accumulating inside it.

**Q: What principle helps decide which class gets a method?**
Information expert from GRASP: assign a responsibility to the class that has the information to carry it out. Combined with tell-don't-ask, this keeps behaviour next to the data it changes.

**Q: How do you avoid drawing a God object in an LLD interview?**
Identify entities and their owned state first, give each entity the behaviour that guards its own invariants, and use a small coordinator or service per use case. If one box has arrows to every other box, split it before moving on.

**Q: Follow-up: after the split, check-out must call four classes. Isn't the coordinator just a new God object?**
Not as long as it only sequences calls. A coordinator that knows the order of steps but holds no rules or state is cheap to read and change. It turns into a God object only when conditions about tax, discounts or availability start appearing inside it.

**Q: Follow-up: the split classes need to stay consistent, for example booking and room occupancy. How do you keep that safe?**
Give one class the invariant and make the others go through it: `BookingService` calls `rooms.occupy`, which throws if the room is taken. If several owners must change together atomically, wrap the use case in a transaction or a [Unit of Work](#unit-of-work) at the coordinator level rather than merging the classes back.

## Practice

A library system has one class, `LibrarySystem`, that stores copies per title, members with borrowing limits, loans and fine rules. Split it so that each concept owns its data and rules. Members have individual limits, a title can run out of copies, and returning a book late costs a fixed amount per day after a grace period. A coordinator should handle lend and return without containing any rule itself.

**Hint:** Ask "who owns this number?" for copies, limits and fine rates; each answer is a class.

<details>
<summary>Show solution</summary>

`Catalog` owns copies, `Members` owns limits and current loans, and `FinePolicy` owns the grace period and daily rate. `LendingDesk` only sequences calls and turns results into messages. Changing the fine rule now touches one small class and needs no catalog or members to test.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> copies = new HashMap<>();
        copies.put("Dune", 1);
        copies.put("Emma", 2);
        Map<String, Integer> limits = new HashMap<>();
        limits.put("asha", 2);
        limits.put("ravi", 1);
        Catalog catalog = new Catalog(copies);
        Members members = new Members(limits);
        FinePolicy fines = new FinePolicy(14, 5);
        LendingDesk desk = new LendingDesk(catalog, members, fines);

        System.out.println(desk.lend("asha", "Dune"));
        System.out.println(desk.lend("ravi", "Dune"));
        System.out.println(desk.lend("ravi", "Emma"));
        System.out.println(desk.lend("ravi", "Emma"));
        System.out.println(desk.giveBack("asha", "Dune", 20));
        System.out.println("Available: " + catalog.available());
    }
}

// Owns copies on the shelf.
class Catalog {
    private final Map<String, Integer> copies;
    Catalog(Map<String, Integer> copies) { this.copies = new TreeMap<>(copies); }
    boolean take(String title) {
        int n = copies.getOrDefault(title, 0);
        if (n == 0) return false;
        copies.put(title, n - 1);
        return true;
    }
    void putBack(String title) { copies.merge(title, 1, Integer::sum); }
    Map<String, Integer> available() { return Collections.unmodifiableMap(copies); }
}

// Owns members and their borrowing limits.
class Members {
    private final Map<String, Integer> limit;
    private final Map<String, Integer> onLoan = new HashMap<>();
    Members(Map<String, Integer> limit) { this.limit = limit; }
    boolean canBorrow(String member) { return onLoan.getOrDefault(member, 0) < limit.getOrDefault(member, 0); }
    void borrowed(String member) { onLoan.merge(member, 1, Integer::sum); }
    void returned(String member) {
        if (onLoan.getOrDefault(member, 0) == 0) throw new IllegalStateException(member + " has nothing on loan");
        onLoan.merge(member, -1, Integer::sum);
    }
}

// Owns money rules for late returns.
class FinePolicy {
    private final int freeDays, perDay;
    FinePolicy(int freeDays, int perDay) { this.freeDays = freeDays; this.perDay = perDay; }
    int fineFor(int daysKept) { return Math.max(0, daysKept - freeDays) * perDay; }
}

// Thin coordinator: sequences owners, holds no rules.
class LendingDesk {
    private final Catalog catalog; private final Members members; private final FinePolicy fines;
    LendingDesk(Catalog c, Members m, FinePolicy f) { catalog = c; members = m; fines = f; }

    String lend(String member, String title) {
        if (!members.canBorrow(member)) return member + ": limit reached";
        if (!catalog.take(title)) return member + ": " + title + " not available";
        members.borrowed(member);
        return member + " borrowed " + title;
    }
    String giveBack(String member, String title, int daysKept) {
        members.returned(member);
        catalog.putBack(title);
        return member + " returned " + title + ", fine " + fines.fineFor(daysKept);
    }
}
```

```output
asha borrowed Dune
ravi: Dune not available
ravi borrowed Emma
ravi: limit reached
asha returned Dune, fine 30
Available: {Dune=1, Emma=1}
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | One class with most data and logic across domains |
| Smells | Vague name, mixed fields, everyone imports it |
| Real test | Methods split into clusters over disjoint fields |
| Cause | Data attracts behaviour; no ownership decisions |
| Cure | Each concept owns its data and the rules on it |
| Heuristics | Information expert; tell, don't ask |
| Coordinators | Sequence calls, no rules, no data |
| Refactoring | Tests first, extract class with delegation, repeat |

## Quiz

```quiz
[
  {"q": "Which is the strongest sign of a God object?", "options": ["A class with a constructor", "A class implementing two interfaces", "A class named HotelManager holding rooms, bookings, invoices and an SMS client", "An immutable value class with four fields"], "answer": 2, "why": "Fields from many unrelated domains in one vaguely named class are the classic symptom."},
  {"q": "Where should the tax calculation live in the refactored hotel design?", "options": ["Billing", "CheckoutFlow", "RoomInventory", "Main"], "answer": 0, "why": "Billing owns the tax rate, so by information expert it owns the calculation."},
  {"q": "What is the safest first step when refactoring an existing God object?", "options": ["Rewrite it from scratch", "Add characterisation tests around current behaviour", "Rename it", "Make all fields public"], "answer": 1, "why": "Tests capture today's behaviour so incremental extraction can be verified."},
  {"q": "A team splits HotelManager into HotelValidator, HotelCalculator and HotelRepository. What is the likely result?", "options": ["A clean domain model", "A correct use of Facade", "Better cohesion because each class has one technical role", "Three smaller God objects that each touch every domain"], "answer": 3, "why": "Splitting by technical role leaves every class spanning all domains; split by domain concept instead."},
  {"q": "Which central class is NOT a God object?", "options": ["A coordinator that adds discount rules for each new campaign", "A main method that only constructs objects and wires them together", "A service that stores bookings, invoices and an SMS client", "A Manager class with 60 methods over unrelated fields"], "answer": 1, "why": "A composition root knows every class only to wire them and holds no business rules or state."}
]
```
