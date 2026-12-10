---
title: Enums
importance: High
minutes: 14
summary: How Java enums model fixed sets of values with fields, behaviour and transitions, and why EnumMap, EnumSet and constant-specific data make them so useful in LLD.
---

> **In one line:** An enum is a type with a fixed, named set of instances, and in Java each of those instances is a full object that can carry data and behaviour.

> **Analogy:** An enum is like the buttons on a lift panel. There is a fixed set, each one is labelled, nobody can add a "floor 13 and a half" button by writing on the wall, and each button knows its own floor. Where the analogy falls short: Java enum constants can also carry rich behaviour of their own, more like smart buttons that each know which floors they may travel to next.

A food delivery app tracks orders with string statuses: `"PLACED"`, `"PREPARING"`, `"OUT_FOR_DELIVERY"`, `"DELIVERED"`. One service writes `"Delivered"` with a capital D only, another checks `status.equals("CANCELED")` while the cancel button stores `"CANCELLED"`, and a support tool happily moves a delivered order back to `"PREPARING"`. No compiler error points at any of this. Each bug shows up as a confused customer. An enum would turn all of these into either compile errors or a single method that refuses the bad transition.

## The idea

`enum OrderStatus { PLACED, PREPARING, DELIVERED }` creates a class whose only instances are those three constants. You cannot create more with `new`, and the compiler rejects any name that isn't in the list. That alone removes typos and invalid values.

Java enums go further than in most languages. Each constant is a singleton object, so an enum can have:

| Feature | Example |
|---|---|
| Fields and a constructor | `PREPARING("Your food is being cooked")` |
| Methods | `status.customerMessage()` |
| Constant-specific bodies | each constant overrides an abstract method |
| Interfaces | `enum Plan implements Pricing` |
| Built-in methods | `values()`, `valueOf(String)`, `name()`, `ordinal()`, `compareTo` |
| Specialised collections | `EnumSet` (a bit vector), `EnumMap` (an array indexed by ordinal) |

### What the compiler and JVM guarantee

- Every enum implicitly extends `java.lang.Enum`, so it cannot extend another class, but it can implement interfaces.
- Enum constructors are implicitly `private`. Constants are created once, when the enum class is initialised, which makes them thread-safe singletons.
- Because each constant exists exactly once, comparing with `==` is correct and null-safe on the left (`status == OrderStatus.DELIVERED` never throws), while `status.equals(...)` throws if `status` is null.
- `values()` returns a new copy of the constants array on every call, so cache it if you call it in a hot loop.
- `valueOf("X")` throws `IllegalArgumentException` for unknown names, and `switch` on a `null` enum throws `NullPointerException`.

> **Watch out:** `ordinal()` is the constant's position in the declaration, nothing more. Inserting a new constant in the middle shifts every ordinal after it. Storing ordinals in a database or sending them over the wire silently remaps data the moment someone reorders the enum. Store `name()` or an explicit code field.

### Making the compiler catch new constants

Java 8 does not check that a `switch` over an enum covers every constant: a `switch` statement that misses a case simply does nothing for it, so adding a constant gives no hint about which switches need updating. The Java 8 answer is to move per-constant data and behaviour *into the enum*. A value passed through the constructor must be supplied by every constant, and an abstract method declared on the enum must be implemented by every constant; in both cases a new constant that forgets it does not compile. That turns "did we handle the new status everywhere?" into a compiler job. Where a `switch` is still the clearest option, end it with a `default` that throws, so a forgotten constant fails loudly on first use. (Newer Java versions add switch expressions whose coverage the compiler checks.)

> **Key insight:** An enum is the cheapest state machine you can write. Put the allowed transitions inside the enum and the rest of the system can only ask "may I move to X?", which means the lifecycle rules live in one readable place instead of `if` checks scattered across services.

### Constant-specific behaviour

Each constant can have its own class body that overrides an abstract method declared in the enum:

```java
enum Operation {
    PLUS { int apply(int a, int b) { return a + b; } },
    TIMES { int apply(int a, int b) { return a * b; } };
    abstract int apply(int a, int b);
}
```

Under the hood each such constant is an anonymous subclass of the enum. This is a compact form of the [Strategy](#strategy) pattern for a closed set of behaviours. When each state needs many methods and collaborators, the [State](#state) pattern with one class per state becomes clearer.

### Enums versus the alternatives

Strings and `int` constants are not type-safe: any value compiles. An ordinary class hierarchy is open: anyone can add a subclass. A small hierarchy whose parent has only package-private constructors sits in between: a closed set of *types*, each with its own fields per instance. Rule of thumb: an enum when every value is a single well-known instance (`PENDING`, `PAID`); a small closed class hierarchy when each variant carries different data per occurrence (a `CardPayment` with its `last4`, a `UpiPayment` with its `vpa`).

> **Interview tip:** In almost every LLD problem, say out loud which fields are enums: "`SpotType`, `VehicleType`, `TicketStatus` and `PaymentStatus` are enums because they are fixed sets known at compile time." It takes five seconds and removes an entire class of follow-up questions about invalid values.

## How it works in code

### Before: string statuses

```java
import java.util.*;

public class Main {
    static Map<String, String> orders = new HashMap<>();

    static void update(String orderId, String status) {
        orders.put(orderId, status); // no validation at all
    }

    public static void main(String[] args) {
        update("O1", "PLACED");
        update("O1", "Delivered");       // wrong case
        update("O2", "CANCELLED");
        update("O3", "DELIVERED");
        update("O3", "PREPARING");       // backwards transition

        for (String id : Arrays.asList("O1", "O2", "O3")) {
            String s = orders.get(id);
            boolean done = s.equals("DELIVERED") || s.equals("CANCELED");
            System.out.println(id + " " + s + " finished=" + done);
        }
    }
}
```

```output
O1 Delivered finished=false
O2 CANCELLED finished=false
O3 PREPARING finished=false
```

Every result is wrong: O1 and O2 are finished but reported as not finished, and O3 went backwards.

### After: an enum that owns the lifecycle

```java
import java.util.*;

enum OrderStatus {
    PLACED("Order received", "35 min"),
    PREPARING("Restaurant is cooking", "25 min"),
    OUT_FOR_DELIVERY("Rider is on the way", "10 min"),
    DELIVERED("Enjoy your meal", "-"),
    CANCELLED("Order cancelled", "-");

    private final String message;
    private final String eta;
    private Set<OrderStatus> next;

    OrderStatus(String message, String eta) { this.message = message; this.eta = eta; }

    static {
        PLACED.next = EnumSet.of(PREPARING, CANCELLED);
        PREPARING.next = EnumSet.of(OUT_FOR_DELIVERY, CANCELLED);
        OUT_FOR_DELIVERY.next = EnumSet.of(DELIVERED);
        DELIVERED.next = EnumSet.noneOf(OrderStatus.class);
        CANCELLED.next = EnumSet.noneOf(OrderStatus.class);
    }

    boolean canMoveTo(OrderStatus target) { return next.contains(target); }
    boolean isFinal() { return next.isEmpty(); }
    String message() { return message; }
    String eta() { return eta; }
}

class Order {
    private final String id;
    private OrderStatus status = OrderStatus.PLACED;
    Order(String id) { this.id = id; }

    void moveTo(OrderStatus target) {
        if (!status.canMoveTo(target)) {
            throw new IllegalStateException(id + ": " + status + " -> " + target + " not allowed");
        }
        status = target;
    }
    OrderStatus status() { return status; }
    String id() { return id; }
}

public class Main {
    public static void main(String[] args) {
        Order o1 = new Order("O1");
        o1.moveTo(OrderStatus.PREPARING);
        o1.moveTo(OrderStatus.OUT_FOR_DELIVERY);
        o1.moveTo(OrderStatus.DELIVERED);
        try {
            o1.moveTo(OrderStatus.PREPARING);
        } catch (IllegalStateException e) {
            System.out.println("Rejected: " + e.getMessage());
        }

        Order o2 = new Order("O2");
        o2.moveTo(OrderStatus.CANCELLED);

        for (Order o : Arrays.asList(o1, o2)) {
            System.out.println(o.id() + " " + o.status() + " final=" + o.status().isFinal()
                + " msg=\"" + o.status().message() + "\" eta=" + o.status().eta());
        }

        Map<OrderStatus, Integer> dashboard = new EnumMap<>(OrderStatus.class);
        for (Order o : Arrays.asList(o1, o2, new Order("O3"))) dashboard.merge(o.status(), 1, Integer::sum);
        System.out.println("Dashboard: " + dashboard);
        System.out.println("Parsed: " + OrderStatus.valueOf("OUT_FOR_DELIVERY").message());
    }
}
```

```output
Rejected: O1: DELIVERED -> PREPARING not allowed
O1 DELIVERED final=true msg="Enjoy your meal" eta=-
O2 CANCELLED final=true msg="Order cancelled" eta=-
Dashboard: {PLACED=1, DELIVERED=1, CANCELLED=1}
Parsed: Rider is on the way
```

Invalid names no longer compile, the transition table lives in one place, and `Order.moveTo` refuses anything the table doesn't allow. `EnumMap` keeps the dashboard in declaration order and is faster and more compact than a `HashMap`. Each constant passes its ETA to the constructor, so adding a `READY_FOR_PICKUP` status does not compile until someone decides its ETA; a `switch` statement elsewhere would have silently skipped it.

The transitions are set in a `static` block rather than the constructor because, while each constant is being constructed, the constants declared after it do not exist yet, and Java forbids enum constructors from reading the enum's static fields (other than compile-time constants). The static block runs after all constants are created. The `next` field is private and only read through `canMoveTo`, so no caller can alter the table.

## Diagram

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> PREPARING
    PLACED --> CANCELLED
    PREPARING --> OUT_FOR_DELIVERY
    PREPARING --> CANCELLED
    OUT_FOR_DELIVERY --> DELIVERED
    DELIVERED --> [*]
    CANCELLED --> [*]
```

The states are the `OrderStatus` constants and the arrows are exactly the entries in each constant's `next` set; `DELIVERED` and `CANCELLED` have empty sets, so `isFinal()` is true for them.

## When to use it and when not to

| Use an enum when | Avoid when |
|---|---|
| The set of values is known at compile time | Values come from a database or admin UI (cities, cuisines) |
| You need type safety instead of strings or ints | New values must be added without a redeploy |
| Each value carries fixed data (label, rate, code) | Each value needs complex state or collaborators: use classes or the State pattern |
| You want the compiler to force every value to supply its data or behaviour | Each variant carries different per-instance data: use a small closed class hierarchy |

Trade-off: adding a constant is a code change and a deploy. That is a feature for statuses (you *want* review before a new order state appears) and a burden for business-managed lists such as cuisines or promo categories, which belong in a table.

## Real-world usage

- **`java.time.DayOfWeek`** and **`java.time.Month`** are enums with behaviour such as `plus(long)` and `getDisplayName(...)`.
- **`java.util.concurrent.TimeUnit`** converts between units (`TimeUnit.MINUTES.toSeconds(5)`) and offers `sleep`, a classic enum with behaviour.
- **`java.lang.Thread.State`** models a thread's lifecycle (`NEW`, `RUNNABLE`, `BLOCKED`, `WAITING`, `TIMED_WAITING`, `TERMINATED`) as an enum.
- **`java.nio.file.StandardOpenOption`** constants are passed as a set of options to `Files.newOutputStream` and similar methods.
- **`java.math.RoundingMode`** names each rounding rule (`HALF_UP`, `HALF_EVEN`, `FLOOR`) for `BigDecimal.setScale`, replacing the older, type-unsafe `int` constants such as `BigDecimal.ROUND_HALF_UP`.

## In an LLD interview

Enums show up in almost every classic problem:

- **Parking lot:** `VehicleType` and `SpotType` (with a size or rate field), and `TicketStatus` for active, paid and lost tickets. `EnumMap<SpotType, Integer>` is a neat way to track free spots per type.
- **BookMyShow / hotel booking:** `SeatStatus` or `RoomStatus` (`AVAILABLE`, `HELD`, `BOOKED`) with allowed transitions inside the enum, and `BookingStatus` for the booking itself.
- **Elevator system:** `Direction` (`UP`, `DOWN`, `IDLE`) and `DoorState`; giving `Direction` a method such as `nextFloor(current)` keeps the movement logic in one readable place.

**What to say:** "Fixed sets known at compile time, like statuses and types, are enums. The enum carries its own data, such as a display message or a rate, and the allowed transitions, so the entity just asks `canMoveTo`. I use EnumMap and EnumSet for per-status counts and option sets, pass per-constant data through the enum constructor so a new constant cannot compile without it, and I persist the name, never the ordinal."

**Red flags interviewers notice:**

- Statuses as strings or `int` constants.
- Transition checks duplicated in several services.
- An enum used for business-editable data that changes weekly.
- Mutable fields on enum constants shared across the application.

## Common mistakes

- **Persisting `ordinal()`.** Ordinals change when constants are inserted or reordered. Fix: persist `name()` or an explicit code field (over JDBC, `ps.setString(i, status.name())`).
- **Using `valueOf` on untrusted input without handling errors.** It throws `IllegalArgumentException` for unknown names. Fix: validate or map explicitly at the boundary.
- **Relying on `switch` statements to handle every constant.** In Java 8 a `switch` that misses a constant silently does nothing for it. Fix: move per-constant data and behaviour into the enum, or end the switch with a `default` that throws.
- **Mutable fields on enum constants.** Constants are global singletons, so mutable state is shared across the whole application and threads. Fix: keep enum fields final, or treat any lookup table as read-only after initialisation.
- **Spreading transition rules across services.** If every service checks "can I cancel now?" differently, the enum's value is lost. Fix: centralise it in the enum or the entity.
- **Using enums for open-ended data** such as product categories that marketing edits weekly. Fix: store them as data.

## Interview questions

**Q: How are Java enums different from enums in C?**
In C, enum values are named integers. In Java, each constant is an object of the enum class, so it can have fields, methods, constructors and interface implementations, and the compiler rejects values outside the set.

**Q: Why is an enum a good way to implement a singleton?**
The JVM guarantees each constant is created exactly once, and enum serialization and reflection are handled so no second instance can be created. A single-constant enum is therefore a concise, thread-safe [Singleton](#singleton), as *Effective Java* recommends.

**Q: What are EnumSet and EnumMap and why use them?**
They are collections specialised for enum keys: `EnumSet` is backed by a bit vector and `EnumMap` by an array indexed by ordinal. Both are faster and smaller than general-purpose hash collections and iterate in declaration order.

**Q: Why shouldn't you store ordinal values in a database?**
Ordinals are positions in the declaration. Reordering or inserting a constant changes them, so existing rows suddenly mean a different status. Store the name or a stable code.

**Q: How would you model order status transitions?**
Use an enum for the statuses and keep the allowed transitions inside it, either as a set per constant or in an `EnumMap`. The order entity calls `canMoveTo` before changing state. If each state needs very different behaviour, move to the State pattern.

**Q: Can an enum extend another class?**
No. Every enum implicitly extends `java.lang.Enum`, and Java allows only one superclass. Enums can implement interfaces, which is how you give a set of enums a shared contract.

**Q: Should you compare enums with `==` or `equals`?**
Either is correct because each constant is a singleton, but `==` is preferred: it is checked at compile time for type compatibility and does not throw when the left side is null.

**Q: Follow-up: a teammate inserts `CONFIRMED` between `PLACED` and `PREPARING`. What can break?**
Anything that relied on `ordinal()` (stored values, `compareTo`-based "is after" checks), and any switch statement that silently ignores the new constant. Constructor arguments and abstract methods on the enum will fail to compile until `CONFIRMED` supplies them, which is the good outcome. The transition table must also be updated so `PLACED` can reach `CONFIRMED`.

**Q: Follow-up: when would you replace the enum with the State pattern?**
When each status needs several behaviours that differ substantially (what `cancel`, `refund` and `notify` do in each state), or needs collaborators such as a payment service. Then one class per state keeps each state's logic cohesive, while the enum can remain as a simple label for persistence and reporting.

## Practice

A parking lot charges by vehicle type. Model `VehicleType` as an enum with `BIKE`, `CAR` and `TRUCK`, each using a constant-specific body to implement `fee(int hours)`: bikes pay 10 per hour; cars pay 30 for the first hour and 20 for each extra hour; trucks pay 50 per hour with a minimum of 2 hours. Track free capacity per type in an `EnumMap`, reject parking when a type is full, and print fees and remaining capacity.

**Hint:** Declare `abstract int fee(int hours);` in the enum and give each constant a body; keep capacity in the lot, not in the enum, because enum constants are global.

<details>
<summary>Show solution</summary>

Pricing rules live with each constant, so adding a `BUS` forces whoever adds it to write its fee. Capacity is mutable state, so it belongs in the `ParkingLot` object inside an `EnumMap`, not on the shared enum constants.

```java
import java.util.*;

enum VehicleType {
    BIKE { int fee(int hours) { return 10 * hours; } },
    CAR { int fee(int hours) { return 30 + 20 * Math.max(0, hours - 1); } },
    TRUCK { int fee(int hours) { return 50 * Math.max(2, hours); } };

    abstract int fee(int hours);
}

class ParkingLot {
    private final Map<VehicleType, Integer> free = new EnumMap<>(VehicleType.class);

    ParkingLot(int bikes, int cars, int trucks) {
        free.put(VehicleType.BIKE, bikes);
        free.put(VehicleType.CAR, cars);
        free.put(VehicleType.TRUCK, trucks);
    }

    boolean park(VehicleType type) {
        int left = free.get(type);
        if (left == 0) return false;
        free.put(type, left - 1);
        return true;
    }

    int leave(VehicleType type, int hours) {
        free.merge(type, 1, Integer::sum);
        return type.fee(hours);
    }

    Map<VehicleType, Integer> freeSpots() { return Collections.unmodifiableMap(free); }
}

public class Main {
    public static void main(String[] args) {
        ParkingLot lot = new ParkingLot(2, 1, 1);
        System.out.println("Car parked: " + lot.park(VehicleType.CAR));
        System.out.println("Second car parked: " + lot.park(VehicleType.CAR));
        System.out.println("Truck parked: " + lot.park(VehicleType.TRUCK));
        System.out.println("Free now: " + lot.freeSpots());

        System.out.println("Car fee for 3h: " + lot.leave(VehicleType.CAR, 3));
        System.out.println("Truck fee for 1h: " + lot.leave(VehicleType.TRUCK, 1));
        System.out.println("Bike fee for 4h: " + VehicleType.BIKE.fee(4));
        System.out.println("Free after leaving: " + lot.freeSpots());
    }
}
```

```output
Car parked: true
Second car parked: false
Truck parked: true
Free now: {BIKE=2, CAR=0, TRUCK=0}
Car fee for 3h: 70
Truck fee for 1h: 100
Bike fee for 4h: 40
Free after leaving: {BIKE=2, CAR=1, TRUCK=1}
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Nature | Fixed set of singleton objects, created once |
| Can have | Fields, constructors, methods, interfaces, per-constant bodies |
| Cannot | Be instantiated with `new` or extend a class |
| Compare | `==` is correct and null-safe on the left |
| Collections | EnumSet and EnumMap are fast and ordered |
| New constants | Constructor data or abstract methods force them to be handled |
| Persistence | Store `name()` or a code, never `ordinal()` |
| LLD favourite | Status fields and their allowed transitions |

## Quiz

```quiz
[
  {"q": "What is the safest way to persist an enum value in a database?", "options": ["Its ordinal()", "Its hashCode()", "Its toString() after localisation", "Its name() or an explicit stable code"], "answer": 3, "why": "Ordinals and hash codes can change; a name or explicit code stays stable."},
  {"q": "In Java 8, what is the most reliable way to make sure every new OrderStatus constant gets an ETA?", "options": ["Add a default branch to every switch", "Pass the ETA through the enum constructor so every constant must supply one", "Look it up in an array by ordinal()", "Keep the ETAs in a static HashMap"], "answer": 1, "why": "A constant that omits a constructor argument does not compile, while switch statements and lookup tables silently miss it."},
  {"q": "Which is NOT possible for a Java enum?", "options": ["Implementing an interface", "Having a constructor", "Extending another class", "Having constant-specific method bodies"], "answer": 2, "why": "Enums implicitly extend java.lang.Enum, so they cannot extend anything else."},
  {"q": "Where should the count of free spots per VehicleType live?", "options": ["In an EnumMap inside the ParkingLot object", "In a mutable field on each enum constant", "In a static int on Main", "In the enum's ordinal"], "answer": 0, "why": "Enum constants are global singletons, so per-lot mutable state belongs in the lot, keyed by the enum."},
  {"q": "`status` is a null OrderStatus. Which expression is safe?", "options": ["status.equals(OrderStatus.PLACED)", "status == OrderStatus.PLACED", "switch (status) { ... }", "status.name()"], "answer": 1, "why": "== simply compares references; the others call a method on null or switch on null and throw NullPointerException."}
]
```
