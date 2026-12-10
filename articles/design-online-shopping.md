---
title: Design an Online Shopping Service
importance: Medium
minutes: 27
summary: An Amazon-style store with a catalog, carts, coupon strategies, an all-or-nothing inventory reservation, idempotent payment with compensation, an order State machine and shipment tracking observers.
---

> **In one line:** Online shopping is a checkout pipeline with one scarce resource: price the cart, apply a coupon, reserve every line of stock or none, charge with an idempotency key, then commit or release, all while an order State machine refuses anything that makes no sense (shipping a cancelled order, cancelling a delivered one).

> **Analogy:** At a busy bakery you point at three items, the assistant puts them aside on the counter with your name, and only then rings up the bill. If your card is declined, the items go back on the shelf for the next customer; if it goes through, the box is yours. Where the analogy breaks: in the bakery one assistant guards one counter, while an online store has thousands of checkouts at the same instant reaching for the last unit, so "put it aside" must be an atomic operation, not a polite gesture.

"Design an online shopping service like Amazon. Users browse a catalog, add items to a cart, apply coupons, check out and pay, and track their order until delivery." The shape of the problem is **a catalog and cart around a checkout transaction**. The catalog and cart are simple collections; the interview is decided at checkout. A good answer names the order of steps (price, discount, reserve, charge, commit), shows what is undone when a step fails, makes the reservation all-or-nothing across lines, and shows that two buyers can never both get the last unit. The order lifecycle after payment is a textbook [State](#state) machine, and coupons are a textbook [Strategy](#strategy).

## Requirements

### Clarifying questions

1. **Single seller or marketplace?** Assume a single seller with one warehouse; multiple sellers and warehouses are a follow-up.
2. **When is stock taken: add-to-cart or checkout?** At checkout. Carts do not hold stock, otherwise abandoned carts block real buyers.
3. **Partial orders?** No. If any line is short, the whole checkout fails and nothing is held.
4. **How are prices handled?** Integer paise, never `double`. The order snapshots unit prices at checkout, so later price changes do not alter it.
5. **What coupons exist?** Percentage off with a cap, and flat off above a minimum order. One coupon per order. An inapplicable coupon fails the checkout with a reason instead of being silently dropped.
6. **What if payment fails?** Release the reservation and cancel the order; the customer can try again, which creates a new order.
7. **What can be cancelled?** Pending and paid orders. A paid order is refunded and the stock is restocked. Shipped and delivered orders go through returns, which are out of scope.
8. **Tracking?** The carrier posts status updates; the customer is notified of each one. Delivery moves the order to delivered.

> **Interview tip:** Draw the checkout as a numbered list of steps before any class. Interviewers grade the order of side effects and the compensation for each failure far more than the class names.

### Functional

- Add products to a catalog; search by keyword.
- Add items to a cart; check out with an optional coupon and a payment method.
- Reserve all cart lines atomically; refuse with the short SKU if any line is unavailable.
- Charge the total; on failure release the stock and cancel the order.
- Move the order through Pending Payment, Paid, Shipped, Delivered and Cancelled, refusing invalid transitions.
- Create a shipment with a tracking id and notify the customer of each status update.
- Cancel a paid order with refund and restock.

### Non-functional

- **No overselling:** stock never goes negative, even when many buyers race for the last unit.
- **No half-reservations:** a failed checkout holds nothing.
- **Exactly-once charge:** retries of a payment with the same idempotency key never charge twice (see [Idempotency](#idempotency)).
- **Correct money:** integer paise; discounts never exceed the subtotal.
- **Extensibility:** new coupon types, payment providers and notification channels without editing checkout.

### Out of scope

Reviews and ratings, recommendations, wishlists, multiple sellers and warehouses, taxes and shipping fees, returns and exchanges, partial shipments, user accounts and addresses, real payment integration and persistence.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Product` | Immutable SKU, name and price in paise | fields only |
| `Catalog` | Holds products; keyword search | `add`, `get`, `search` |
| `Inventory` | On-hand and reserved counts per SKU; all-or-nothing reserve, commit, release, restock | `reserve`, `commit`, `release`, `restock`, `available` |
| `Cart` | A customer's SKU-to-quantity lines; no stock held | `add` |
| `DiscountStrategy` | Strategy: discount for a subtotal, or refuse | `discount` |
| `PercentOff`, `FlatOff` | Concrete coupons: capped percentage, flat amount over a minimum | `discount` |
| `PaymentGateway` | Port to the payment provider; idempotent by key | `charge`, `refund` |
| `FakeGateway` | In-memory provider; declines methods starting with "declined"; keeps every key, marking refunded ones, so a repeat charge returns the original result | same |
| `Order` | Snapshot of lines and amounts; holds the current `OrderState` | `pay`, `ship`, `deliver`, `cancel`, `total` |
| `OrderState` and `PendingPayment`, `Paid`, `Shipped`, `Delivered`, `Cancelled` | What each transition means in each state | `pay`, `ship`, `deliver`, `cancel` |
| `Shipment` | Tracking id, status updates, listeners | `subscribe`, `update` |
| `TrackingListener` | Observer for tracking updates | `onUpdate` |
| `OrderService` | Runs checkout in strict order, ships and cancels | `checkout`, `ship`, `cancel`, `addCoupon` |

**Relationships.** `Catalog` **aggregates** `Product`s. `Order` **composes** its line snapshot and has an **association** with the current `OrderState` and with its `Shipment`; the shipment keeps an association back to the order so delivery can advance it. `OrderService` depends on the `Inventory`, `Catalog` and `PaymentGateway` given to it in the constructor ([Dependency Inversion](#dependency-inversion-principle-dip)), and on coupon strategies registered by code. `PercentOff` and `FlatOff` **realize** `DiscountStrategy`; `FakeGateway` **realizes** `PaymentGateway`. A `Cart` has no link to `Inventory` at all, which is the design choice in question 2.

## Class diagram

```mermaid
classDiagram
    class Product {
        +String sku
        +String name
        +long pricePaise
    }
    class Catalog {
        +add(Product p)
        +get(String sku) Product
        +search(String keyword) List
    }
    class Inventory {
        -Map onHand
        -Map reserved
        +reserve(Map lines)
        +commit(Map lines)
        +release(Map lines)
        +restock(String sku, int qty)
        +available(String sku) int
    }
    class Cart {
        +String customer
        +Map lines
        +add(String sku, int qty) Cart
    }
    class DiscountStrategy {
        <<interface>>
        +discount(long subtotalPaise) long
    }
    class PercentOff
    class FlatOff
    class PaymentGateway {
        <<interface>>
        +charge(String idempotencyKey, String method, long amountPaise) boolean
        +refund(String idempotencyKey)
    }
    class FakeGateway
    class OrderState {
        <<interface>>
        +name() String
        +pay(Order o) OrderState
        +ship(Order o) OrderState
        +deliver(Order o) OrderState
        +cancel(Order o) OrderState
    }
    class Paid
    class Shipped
    class Order {
        +String id
        +Map lines
        +long subtotal
        +long discount
        -OrderState state
        +total() long
        +pay()
        +ship()
        +deliver()
        +cancel()
    }
    class Shipment {
        +String trackingId
        +subscribe(TrackingListener l)
        +update(String status)
    }
    class TrackingListener {
        <<interface>>
        +onUpdate(Shipment s, String status)
    }
    class OrderService {
        +checkout(Cart cart, String coupon, String paymentMethod) Order
        +ship(Order o, TrackingListener notifier) Shipment
        +cancel(Order o)
        +addCoupon(String code, DiscountStrategy d)
    }
    Catalog o-- Product
    DiscountStrategy <|.. PercentOff
    DiscountStrategy <|.. FlatOff
    PaymentGateway <|.. FakeGateway
    OrderState <|.. Paid
    OrderState <|.. Shipped
    Order --> OrderState : state
    Order --> Shipment
    Shipment --> Order
    Shipment --> TrackingListener
    OrderService --> Catalog
    OrderService --> Inventory
    OrderService --> PaymentGateway
    OrderService --> DiscountStrategy : coupons
    OrderService ..> Cart
    OrderService ..> Order : creates
```

`PendingPayment`, `Delivered` and `Cancelled` implement `OrderState` the same way as `Paid` and `Shipped`; they are left out of the diagram to keep it readable.

## Patterns and why

**State, in `OrderState` and its five implementations.** Each transition is legal in only one or two states: you can cancel a pending or paid order but not a shipped one, and you can ship only a paid one. The interface's default methods refuse with a clear message; each state overrides what it allows and returns the next state. Adding a `ReturnRequested` state later is a new class plus one override in `Delivered`, not an edit to a switch spread across services. See [State](#state).

**Strategy, in `DiscountStrategy` with `PercentOff` and `FlatOff`.** Marketing invents a new coupon type every quarter. Checkout only asks a strategy for a discount on a subtotal, so "buy two get one free" or "10 percent off electronics" are new classes registered under a code, and `checkout` does not change: the **Open/Closed Principle**. Strategies may also refuse, which keeps eligibility next to the calculation.

**Observer, in `Shipment` and `TrackingListener`.** Tracking updates go to the customer by app push, SMS or email, and later to analytics. The shipment publishes; it does not know who listens. See [Observer](#observer).

**Ports for external systems, in `PaymentGateway`.** Checkout talks to an interface keyed by an idempotency key (the order id), so the demo uses an in-memory fake and production plugs in a real provider.

**Deliberately not used: a Saga or workflow engine.** Checkout has three steps and one compensation (release on payment failure), which reads clearly as straight-line code. A saga framework adds persistence, retries and state for each step, worth it when checkout spans several services (inventory, payments, loyalty points, fraud) that can each fail independently, not inside one process.

> **Key insight:** The order of side effects is the design. Local checks that can fail cheaply (empty cart, unknown coupon, minimum order) run first and need no undo. Reservation comes before payment so nobody is charged for stock that is not there. Commit comes after payment so stock is never lost to a failed charge. Only one step needs compensation, and it has one.

## Key flow

```mermaid
sequenceDiagram
    actor Ravi
    participant Svc as OrderService
    participant Coupon as DiscountStrategy
    participant Inv as Inventory
    participant Pay as PaymentGateway
    participant Ord as Order
    Ravi->>Svc: checkout(cart KBD x1, FLAT500, declined-card)
    Svc->>Coupon: discount(349900)
    Coupon-->>Svc: 50000
    Svc->>Inv: reserve(KBD x1)
    Svc->>Ord: new Order ORD-2, PendingPayment
    Svc->>Pay: charge("ORD-2", declined-card, 299900)
    Pay-->>Svc: false
    Svc->>Inv: release(KBD x1)
    Svc->>Ord: cancel()
    Svc-->>Ravi: ORD-2 CANCELLED
```

This is the failure path, because it is the one interviewers probe. The coupon runs before the reservation because it can refuse for free. The reservation happens before the charge so that the charge never succeeds for stock that does not exist. When the charge is declined, the reservation is released and the keyboard is immediately available to the next buyer; Ravi's retry is a fresh checkout with a new order id and therefore a new idempotency key.

## Code

One file, the whole design. The scenario covers a keyword search, a successful order with a capped percentage coupon, a coupon refused for the minimum order, a declined card with release, a retry that buys the last keyboard, a two-line cart refused because one line is sold out (with the other line left untouched), shipment tracking with notifications through delivery, a refused cancellation after delivery, a cancellation with refund and restock, and a refused shipment of a cancelled order.

```java
import java.util.*;

// ---- Catalog ----
final class Product {
    final String sku, name; final long pricePaise;
    Product(String sku, String name, long pricePaise) { this.sku = sku; this.name = name; this.pricePaise = pricePaise; }
}

class Catalog {
    private final Map<String, Product> bySku = new LinkedHashMap<>();
    void add(Product p) { bySku.put(p.sku, p); }
    Product get(String sku) { return bySku.get(sku); }
    List<Product> search(String keyword) {
        List<Product> hits = new ArrayList<>();
        for (Product p : bySku.values()) if (p.name.toLowerCase().contains(keyword.toLowerCase())) hits.add(p);
        return hits;
    }
}

class ShopException extends RuntimeException { ShopException(String m) { super(m); } }

// ---- Inventory: reserve all-or-nothing, then commit or release ----
class Inventory {
    private final Map<String, Integer> onHand = new HashMap<>(), reserved = new HashMap<>();
    synchronized void restock(String sku, int qty) { onHand.put(sku, onHand(sku) + qty); }
    private int onHand(String sku) { Integer n = onHand.get(sku); return n == null ? 0 : n; }
    private int reservedOf(String sku) { Integer n = reserved.get(sku); return n == null ? 0 : n; }
    synchronized int available(String sku) { return onHand(sku) - reservedOf(sku); }

    synchronized void reserve(Map<String, Integer> lines) {
        for (Map.Entry<String, Integer> e : lines.entrySet())          // check every line first...
            if (available(e.getKey()) < e.getValue())
                throw new ShopException(e.getKey() + " has only " + available(e.getKey()) + " left");
        for (Map.Entry<String, Integer> e : lines.entrySet())          // ...then reserve them all
            reserved.put(e.getKey(), reservedOf(e.getKey()) + e.getValue());
    }
    synchronized void release(Map<String, Integer> lines) {
        for (Map.Entry<String, Integer> e : lines.entrySet()) reserved.put(e.getKey(), reservedOf(e.getKey()) - e.getValue());
    }
    synchronized void commit(Map<String, Integer> lines) {
        release(lines);
        for (Map.Entry<String, Integer> e : lines.entrySet()) onHand.put(e.getKey(), onHand(e.getKey()) - e.getValue());
    }
}

// ---- Cart ----
class Cart {
    final String customer;
    final Map<String, Integer> lines = new LinkedHashMap<>();
    Cart(String customer) { this.customer = customer; }
    Cart add(String sku, int qty) { Integer q = lines.get(sku); lines.put(sku, (q == null ? 0 : q) + qty); return this; }
}

// ---- Strategy: discounts ----
interface DiscountStrategy { long discount(long subtotalPaise); }

class PercentOff implements DiscountStrategy {
    private final int percent; private final long capPaise;
    PercentOff(int percent, long capPaise) { this.percent = percent; this.capPaise = capPaise; }
    public long discount(long subtotal) { return Math.min(subtotal * percent / 100, capPaise); }
}

class FlatOff implements DiscountStrategy {
    private final long amount, minOrder;
    FlatOff(long amount, long minOrder) { this.amount = amount; this.minOrder = minOrder; }
    public long discount(long subtotal) {
        if (subtotal < minOrder) throw new ShopException("coupon needs a minimum order of " + Main.rs(minOrder));
        return amount;
    }
}

// ---- Payment ----
interface PaymentGateway {
    boolean charge(String idempotencyKey, String method, long amountPaise);
    void refund(String idempotencyKey);
}

class FakeGateway implements PaymentGateway {
    private final Map<String, String> charges = new HashMap<>();     // key -> CHARGED, DECLINED or REFUNDED
    public synchronized boolean charge(String key, String method, long amount) {
        if (!charges.containsKey(key)) charges.put(key, method.startsWith("declined") ? "DECLINED" : "CHARGED");
        return !"DECLINED".equals(charges.get(key));                   // a retry returns the first answer
    }
    // A refund marks the key instead of forgetting it, so a late charge retry cannot charge again.
    public synchronized void refund(String key) {
        if ("CHARGED".equals(charges.get(key))) charges.put(key, "REFUNDED");
    }
}

// ---- Order lifecycle: State ----
interface OrderState {
    String name();
    default OrderState pay(Order o) { throw new ShopException("cannot pay an order that is " + name()); }
    default OrderState ship(Order o) { throw new ShopException("cannot ship an order that is " + name()); }
    default OrderState deliver(Order o) { throw new ShopException("cannot deliver an order that is " + name()); }
    default OrderState cancel(Order o) { throw new ShopException("cannot cancel an order that is " + name()); }
}
class PendingPayment implements OrderState {
    public String name() { return "PENDING_PAYMENT"; }
    public OrderState pay(Order o) { return new Paid(); }
    public OrderState cancel(Order o) { return new Cancelled(); }
}
class Paid implements OrderState {
    public String name() { return "PAID"; }
    public OrderState ship(Order o) { return new Shipped(); }
    public OrderState cancel(Order o) { return new Cancelled(); }
}
class Shipped implements OrderState {
    public String name() { return "SHIPPED"; }
    public OrderState deliver(Order o) { return new Delivered(); }
}
class Delivered implements OrderState { public String name() { return "DELIVERED"; } }
class Cancelled implements OrderState { public String name() { return "CANCELLED"; } }

class Order {
    final String id, customer; final Map<String, Integer> lines; final long subtotal, discount;
    private OrderState state = new PendingPayment();
    Shipment shipment;
    Order(String id, String customer, Map<String, Integer> lines, long subtotal, long discount) {
        this.id = id; this.customer = customer; this.lines = lines; this.subtotal = subtotal; this.discount = discount;
    }
    long total() { return subtotal - discount; }
    synchronized String state() { return state.name(); }
    synchronized void pay() { state = state.pay(this); }
    synchronized void ship() { state = state.ship(this); }
    synchronized void deliver() { state = state.deliver(this); }
    synchronized void cancel() { state = state.cancel(this); }
}

// ---- Shipment tracking: Observer ----
interface TrackingListener { void onUpdate(Shipment s, String status); }

class Shipment {
    final String trackingId; final Order order;
    private final List<TrackingListener> listeners = new ArrayList<>();
    Shipment(String trackingId, Order order) { this.trackingId = trackingId; this.order = order; }
    void subscribe(TrackingListener l) { listeners.add(l); }
    void update(String status) {
        if (status.equals("Delivered")) order.deliver();
        for (TrackingListener l : listeners) l.onUpdate(this, status);
    }
}

// ---- Service: the checkout order lives here ----
class OrderService {
    private final Catalog catalog; private final Inventory inventory; private final PaymentGateway gateway;
    private final Map<String, DiscountStrategy> coupons = new HashMap<>();
    private int seq;
    OrderService(Catalog c, Inventory i, PaymentGateway g) { catalog = c; inventory = i; gateway = g; }
    void addCoupon(String code, DiscountStrategy d) { coupons.put(code, d); }

    Order checkout(Cart cart, String coupon, String paymentMethod) {
        if (cart.lines.isEmpty()) throw new ShopException("cart is empty");
        Map<String, Integer> lines = new LinkedHashMap<>(cart.lines);       // snapshot: the cart may change later
        long subtotal = 0;
        for (Map.Entry<String, Integer> e : lines.entrySet()) subtotal += catalog.get(e.getKey()).pricePaise * e.getValue();
        long discount = 0;
        if (coupon != null) {
            DiscountStrategy d = coupons.get(coupon);
            if (d == null) throw new ShopException("unknown coupon " + coupon);
            discount = Math.min(d.discount(subtotal), subtotal);           // a total never goes negative
        }
        inventory.reserve(lines);                                            // 1. hold stock (may throw)
        Order order = new Order("ORD-" + (++seq), cart.customer, lines, subtotal, discount);
        if (!gateway.charge(order.id, paymentMethod, order.total())) {      // 2. charge, keyed by order id
            inventory.release(lines);                                        //    compensate
            order.cancel();
            return order;
        }
        inventory.commit(lines);                                             // 3. stock leaves for good
        order.pay();
        cart.lines.clear();
        return order;
    }

    Shipment ship(Order o, TrackingListener notifier) {
        o.ship();
        o.shipment = new Shipment("TRK-" + o.id.substring(4), o);
        o.shipment.subscribe(notifier);
        return o.shipment;
    }

    void cancel(Order o) {
        synchronized (o) {                                                   // check-and-transition as one step
            boolean wasPaid = o.state().equals("PAID");
            o.cancel();                                                      // throws if already shipped
            if (!wasPaid) return;
            gateway.refund(o.id);
            for (Map.Entry<String, Integer> e : o.lines.entrySet()) inventory.restock(e.getKey(), e.getValue());
        }
    }
}

public class Main {
    static String rs(long p) { return String.format("%d.%02d", p / 100, p % 100); }
    static void show(Order o) { System.out.println("  " + o.id + " " + o.customer + " " + o.lines + " subtotal " + rs(o.subtotal) + " discount " + rs(o.discount) + " total " + rs(o.total()) + " -> " + o.state()); }
    static void attempt(String what, Runnable r) {
        try { r.run(); } catch (ShopException e) { System.out.println("  refused " + what + ": " + e.getMessage()); }
    }

    public static void main(String[] args) {
        Catalog catalog = new Catalog();
        catalog.add(new Product("CBL", "USB-C cable", 49900));
        catalog.add(new Product("HPH", "Wireless headphones", 299900));
        catalog.add(new Product("KBD", "Mechanical keyboard", 349900));
        final Inventory inv = new Inventory();
        inv.restock("CBL", 10); inv.restock("HPH", 5); inv.restock("KBD", 1);
        final OrderService shop = new OrderService(catalog, inv, new FakeGateway());
        shop.addCoupon("SAVE10", new PercentOff(10, 25000));
        shop.addCoupon("FLAT500", new FlatOff(50000, 300000));

        System.out.print("search 'usb':");
        for (Product p : catalog.search("usb")) System.out.print(" " + p.sku + " " + p.name + " " + rs(p.pricePaise));
        System.out.println();

        System.out.println("asha: 2 cables + headphones, SAVE10");
        final Order asha = shop.checkout(new Cart("asha").add("CBL", 2).add("HPH", 1), "SAVE10", "card-4242");
        show(asha);

        System.out.println("ravi: cable only with FLAT500");
        attempt("FLAT500", () -> shop.checkout(new Cart("ravi").add("CBL", 1), "FLAT500", "card-1111"));

        System.out.println("ravi: keyboard, FLAT500, card declined");
        show(shop.checkout(new Cart("ravi").add("KBD", 1), "FLAT500", "declined-card"));
        System.out.println("  keyboard available after release: " + inv.available("KBD"));

        System.out.println("ravi: keyboard again with a good card");
        final Order ravi = shop.checkout(new Cart("ravi").add("KBD", 1), "FLAT500", "card-1111");
        show(ravi);

        System.out.println("meera: cable + keyboard (keyboard sold out)");
        attempt("checkout", () -> shop.checkout(new Cart("meera").add("CBL", 1).add("KBD", 1), null, "card-5555"));
        System.out.println("  cables available (nothing half-reserved): " + inv.available("CBL"));

        System.out.println("ship asha's order");
        Shipment s = shop.ship(asha, (sh, status) -> System.out.println("  notify " + sh.order.customer + ": " + sh.trackingId + " " + status));
        s.update("Picked up"); s.update("At Pune hub"); s.update("Delivered");
        show(asha);
        attempt("cancel delivered order", () -> shop.cancel(asha));

        System.out.println("ravi cancels before shipping");
        shop.cancel(ravi);
        show(ravi);
        attempt("ship cancelled order", () -> shop.ship(ravi, (sh, st) -> { }));
        System.out.println("stock: CBL " + inv.available("CBL") + ", HPH " + inv.available("HPH") + ", KBD " + inv.available("KBD"));
    }
}
```

```output
search 'usb': CBL USB-C cable 499.00
asha: 2 cables + headphones, SAVE10
  ORD-1 asha {CBL=2, HPH=1} subtotal 3997.00 discount 250.00 total 3747.00 -> PAID
ravi: cable only with FLAT500
  refused FLAT500: coupon needs a minimum order of 3000.00
ravi: keyboard, FLAT500, card declined
  ORD-2 ravi {KBD=1} subtotal 3499.00 discount 500.00 total 2999.00 -> CANCELLED
  keyboard available after release: 1
ravi: keyboard again with a good card
  ORD-3 ravi {KBD=1} subtotal 3499.00 discount 500.00 total 2999.00 -> PAID
meera: cable + keyboard (keyboard sold out)
  refused checkout: KBD has only 0 left
  cables available (nothing half-reserved): 8
ship asha's order
  notify asha: TRK-1 Picked up
  notify asha: TRK-1 At Pune hub
  notify asha: TRK-1 Delivered
  ORD-1 asha {CBL=2, HPH=1} subtotal 3997.00 discount 250.00 total 3747.00 -> DELIVERED
  refused cancel delivered order: cannot cancel an order that is DELIVERED
ravi cancels before shipping
  ORD-3 ravi {KBD=1} subtotal 3499.00 discount 500.00 total 2999.00 -> CANCELLED
  refused ship cancelled order: cannot ship an order that is CANCELLED
stock: CBL 8, HPH 4, KBD 1
```

Asha's subtotal is 3997.00; 10 percent would be 399.70, but the coupon caps at 250.00. The declined checkout created `ORD-2` and cancelled it, and the keyboard was back to 1 before Ravi retried. Meera's checkout failed on the keyboard line, and the cable count stayed at 8 because `reserve` checks every line before changing any. After Ravi's cancellation the keyboard is restocked to 1.

> **Watch out:** Do not decrement stock line by line and "roll back" by hand when a later line fails. Between the first decrement and the rollback, another buyer sees the wrong count, and a crash in the middle leaks stock forever. Check all lines and then reserve all lines under one lock (or one database transaction).

## Concurrency and edge cases

The contention point is **inventory**, especially the last unit of a popular item during a sale. Without coordination two checkouts both read "1 available", both reserve, and the store sells two keyboards it does not have: the check-then-act race from [Thread Safety](#thread-safety). The code makes `Inventory` methods `synchronized`, so "check every line, then reserve every line" is one atomic step. In a database the equivalent is a conditional update per line (`available = available - 1 where sku = ? and available >= 1`) inside one transaction, with lines updated in SKU order so two multi-line checkouts cannot deadlock.

One global lock is fine for an interview; for a flash sale, shard by SKU with locks taken in sorted SKU order.

The demo runs twelve buyers for one last keyboard, then ten buyers for a cable plus headphones bundle when only three headphones remain.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class Inventory {
    private final Map<String, Integer> available = new HashMap<>();
    Inventory(String... skuQty) {
        for (int i = 0; i < skuQty.length; i += 2) available.put(skuQty[i], Integer.parseInt(skuQty[i + 1]));
    }
    // Check every line, then decrement every line, under one lock: never oversells, never half-reserves.
    synchronized boolean reserve(Map<String, Integer> lines) {
        for (Map.Entry<String, Integer> e : lines.entrySet())
            if (available.get(e.getKey()) < e.getValue()) return false;
        for (Map.Entry<String, Integer> e : lines.entrySet())
            available.put(e.getKey(), available.get(e.getKey()) - e.getValue());
        return true;
    }
    synchronized int available(String sku) { return available.get(sku); }
}

public class Main {
    static int race(Inventory inv, int buyers, Map<String, Integer> cart) throws InterruptedException {
        AtomicInteger won = new AtomicInteger();
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(buyers);
        for (int i = 0; i < buyers; i++) {
            pool.submit(() -> {
                start.await();
                if (inv.reserve(cart)) won.incrementAndGet();
                return null;
            });
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        return won.get();
    }

    public static void main(String[] args) throws InterruptedException {
        Inventory inv = new Inventory("KBD", "1", "CBL", "5", "HPH", "3");

        Map<String, Integer> keyboard = new HashMap<>();
        keyboard.put("KBD", 1);
        int won = race(inv, 12, keyboard);
        System.out.println("12 buyers, 1 keyboard left: " + won + " order, keyboards left " + inv.available("KBD"));

        Map<String, Integer> bundle = new LinkedHashMap<>();
        bundle.put("CBL", 1);
        bundle.put("HPH", 1);
        won = race(inv, 10, bundle);
        System.out.println("10 buyers want cable + headphones (5 cables, 3 headphones): " + won + " orders");
        System.out.println("  cables left " + inv.available("CBL") + ", headphones left " + inv.available("HPH"));
    }
}
```

```output
12 buyers, 1 keyboard left: 1 order, keyboards left 0
10 buyers want cable + headphones (5 cables, 3 headphones): 3 orders
  cables left 2, headphones left 0
```

Exactly one keyboard order and exactly three bundle orders succeed, on every run. The bundle result is the interesting one: cables were not the limit, but because each reservation is all-or-nothing, the seven losing buyers took no cables, so 2 cables remain instead of a smaller, leaked number.

Edge cases to mention:

- **Empty cart:** refused before any side effect.
- **Unknown or inapplicable coupon:** refused with a reason before reserving stock.
- **Discount larger than the subtotal:** checkout clamps with `Math.min(discount, subtotal)` so a total can never go negative.
- **Price changed after adding to cart:** the order uses the price at checkout and snapshots it; show the new price before payment.
- **Payment declined:** release the reservation, cancel the order; a retry is a new order with a new key.
- **Payment reply lost:** retry `charge` with the same order id; the gateway returns the original answer.
- **Customer pays but never comes back (async payment methods):** reservations need an expiry; see Practice.
- **Cancel after shipping:** refused by the state machine; that path is a return.

## Follow-ups interviewers ask

**1. "Add a 'buy two, get one free' coupon."** This coupon needs the lines, not just the subtotal. Widen `DiscountStrategy` once to receive the lines as well; `PercentOff` and `FlatOff` ignore them, and `checkout` still makes one call.

```java
interface DiscountStrategy { long discount(Map<String, Integer> lines, long subtotalPaise); }

class BuyTwoGetOneFree implements DiscountStrategy {
    private final String sku; private final long unitPaise;
    BuyTwoGetOneFree(String sku, long unitPaise) { this.sku = sku; this.unitPaise = unitPaise; }
    public long discount(Map<String, Integer> lines, long subtotal) {
        Integer qty = lines.get(sku);
        return qty == null ? 0 : (qty / 3) * unitPaise;   // every third unit free
    }
}
```

**2. "Hold stock for 15 minutes while the customer completes a UPI payment."** Reservations get an expiry time from an injected clock; expired holds are released lazily on the next read or by a sweeper. The Practice section implements it.

**3. "Multiple warehouses."** `Inventory` becomes per warehouse, and a `FulfilmentStrategy` picks one (nearest with full stock, or split shipment). Checkout calls the strategy before reserving; `Order` gains one shipment per warehouse.

**4. "Notify the customer by SMS and email, and feed analytics."** More `TrackingListener` implementations subscribed to the shipment. Nothing else changes.

**5. "Returns and refunds after delivery."** New states `ReturnRequested` and `Returned`; `Delivered` overrides `requestReturn`. Refund goes through the same gateway with the same order id as the key; restock happens when the warehouse confirms receipt, not when the customer asks.

**6. "Flash sale with a million users for 100 units."** Move the stock counter to an atomic decrement in a fast store, put a queue in front of checkout, and keep the conditional update as the final guard. The domain model does not change; only `Inventory` gets a new implementation.

## Common mistakes

- **Reserving stock at add-to-cart.** Abandoned carts lock up inventory. Fix: reserve at checkout, with an expiry for slow payments.
- **Charging before reserving.** You must then refund customers for stock you never had. Fix: reserve, charge, commit.
- **Line-by-line decrement with manual rollback.** Leaks stock and exposes wrong counts. Fix: check all lines, then reserve all, atomically.
- **Using `double` for prices and discounts.** Totals drift by fractions of a paisa. Fix: `long` paise and integer arithmetic.
- **Reading prices from the catalog when displaying an old order.** Old orders change when prices change. Fix: snapshot lines and amounts into the order.
- **Order status as a string with `if` checks in each service.** Invalid transitions slip through. Fix: a State object that refuses by default.
- **A new idempotency key on each payment retry.** Double charges after a timeout. Fix: one key per order, reused for retries and refunds.

## Interview questions

**Q: In what order does checkout run, and why?**
Validate the cart, price it, apply the coupon, reserve stock, create the order, charge, then commit stock and mark it paid. Cheap checks come first because they need no undo; reservation precedes the charge so nobody pays for missing stock; commit follows the charge so a failed charge never loses stock.

**Q: Why is stock reserved at checkout rather than when an item is added to the cart?**
Most carts are abandoned, and holding stock for them would show "sold out" to real buyers. Reserving at checkout holds stock only for customers who are actually paying, and an expiry releases it if they do not finish.

**Q: How does the reservation stay all-or-nothing for a multi-line cart?**
`reserve` checks every line first and only then increments the reserved counts, all under one lock, so either every line is held or none is. In a database this is one transaction with a conditional update per line.

**Q: What happens when the payment is declined?**
The reservation is released, so the stock is immediately available to others, and the order moves to cancelled. A retry is a new checkout with a new order id, because the declined order is finished.

**Q: Why model the order lifecycle with the State pattern?**
Each action is valid in only a few states, and the rules grow over time (returns, partial shipments). With State, each class lists what it allows and the default refuses, so an invalid transition like shipping a cancelled order fails in one place with a clear message.

**Q: Follow-up: twelve buyers click "buy" on the last keyboard at the same moment. What guarantees only one succeeds?**
The check-and-reserve step is atomic: a `synchronized` method here, a conditional update in a database. Only the first buyer finds one available; the others see zero and get a clear refusal.

**Q: Follow-up: the payment provider times out. Did the customer pay?**
You do not know, so you retry `charge` with the same idempotency key (the order id). The provider returns the original outcome if it processed the first request, or processes it now if it did not, so the customer is charged at most once.

**Q: Follow-up: how would you scale inventory for a flash sale?**
Partition by SKU so unrelated products do not contend, use an atomic decrement or conditional update per SKU, and put a queue in front of checkout to smooth the burst. The domain rules stay the same; only the `Inventory` implementation changes.

## Practice

Add a **15-minute reservation expiry** for orders awaiting an asynchronous payment. A hold reduces availability immediately. Confirming payment within the window commits the stock; confirming after it fails (the payment must be refunded). Expired holds release their stock automatically, without a background thread in the test. Time must be controllable from the test.

**Hint:** Store each hold with an `expiresAt` from an injected `Clock`, and sweep expired holds at the start of every read and write.

<details>
<summary>Show solution</summary>

`ExpiringInventory` keeps on-hand counts and a map of holds by order id. `available`, `hold` and `confirm` first sweep holds whose expiry has passed, so availability is always computed from live holds only. `confirm` removes the hold and commits the stock if the hold is still present, and returns `false` if it has expired. A `MutableClock` moves time forward in the test.

```java
import java.time.*;
import java.util.*;

class MutableClock extends Clock {
    private Instant now;
    MutableClock(Instant start) { now = start; }
    void advance(Duration d) { now = now.plus(d); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

class ExpiringInventory {
    private static final class Hold {
        final String sku; final int qty; final Instant expiresAt;
        Hold(String sku, int qty, Instant expiresAt) { this.sku = sku; this.qty = qty; this.expiresAt = expiresAt; }
    }
    private final Clock clock; private final Duration ttl;
    private final Map<String, Integer> onHand = new HashMap<>();
    private final Map<String, Hold> holds = new LinkedHashMap<>();   // orderId -> hold
    private int seq;

    ExpiringInventory(Clock clock, Duration ttl) { this.clock = clock; this.ttl = ttl; }
    synchronized void restock(String sku, int qty) { Integer n = onHand.get(sku); onHand.put(sku, (n == null ? 0 : n) + qty); }

    // Lazy sweep: every read or write first drops holds whose time is up.
    private void sweep() {
        Instant now = clock.instant();
        Iterator<Map.Entry<String, Hold>> it = holds.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Hold> e = it.next();
            if (!now.isBefore(e.getValue().expiresAt)) { System.out.println("  hold " + e.getKey() + " expired"); it.remove(); }
        }
    }
    private int held(String sku) {
        int n = 0;
        for (Hold h : holds.values()) if (h.sku.equals(sku)) n += h.qty;
        return n;
    }
    synchronized int available(String sku) {
        sweep();
        Integer n = onHand.get(sku);
        return (n == null ? 0 : n) - held(sku);
    }

    synchronized String hold(String sku, int qty) {
        if (available(sku) < qty) return null;
        String id = "ORD-" + (++seq);
        holds.put(id, new Hold(sku, qty, clock.instant().plus(ttl)));
        return id;
    }

    // Payment confirmation: succeeds only if the hold is still alive.
    synchronized boolean confirm(String orderId) {
        sweep();
        Hold h = holds.remove(orderId);
        if (h == null) return false;
        onHand.put(h.sku, onHand.get(h.sku) - h.qty);
        return true;
    }
}

public class Main {
    public static void main(String[] args) {
        MutableClock clock = new MutableClock(Instant.parse("2026-11-27T10:00:00Z"));
        ExpiringInventory inv = new ExpiringInventory(clock, Duration.ofMinutes(15));
        inv.restock("KBD", 2);

        String a = inv.hold("KBD", 1);
        String b = inv.hold("KBD", 1);
        String c = inv.hold("KBD", 1);
        System.out.println("holds: " + a + ", " + b + ", " + (c == null ? "third refused" : c) + " -> available " + inv.available("KBD"));

        clock.advance(Duration.ofMinutes(5));
        System.out.println("10:05 confirm " + a + ": " + inv.confirm(a));

        clock.advance(Duration.ofMinutes(10));
        System.out.println("10:15 available " + inv.available("KBD"));
        System.out.println("10:15 late confirm " + b + ": " + inv.confirm(b) + " (refund the payment)");

        String d = inv.hold("KBD", 1);
        System.out.println("10:15 new hold " + d + ", available " + inv.available("KBD"));
        System.out.println("10:20 confirm " + d + ": " + confirmAt(clock, inv, d));
        System.out.println("final available " + inv.available("KBD"));
    }

    static boolean confirmAt(MutableClock clock, ExpiringInventory inv, String id) {
        clock.advance(Duration.ofMinutes(5));
        return inv.confirm(id);
    }
}
```

```output
holds: ORD-1, ORD-2, third refused -> available 0
10:05 confirm ORD-1: true
  hold ORD-2 expired
10:15 available 1
10:15 late confirm ORD-2: false (refund the payment)
10:15 new hold ORD-3, available 0
10:20 confirm ORD-3: true
final available 0
```

`ORD-2` expired at exactly 10:15, which freed its unit; the late confirmation was refused, so the caller must refund that payment. `ORD-3` then took the freed unit. A production system would add a background sweeper as well, so that stock is released even when nobody reads it, but the lazy sweep alone is enough for correctness.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Catalog and cart around one checkout transaction |
| Checkout order | Validate, price, coupon, reserve, charge, commit; release on failure |
| Inventory | All-or-nothing reserve under one lock; conditional update in a database |
| Money | `long` paise; order snapshots prices and discount |
| Order lifecycle | State: Pending, Paid, Shipped, Delivered, Cancelled; defaults refuse |
| Coupons | `DiscountStrategy` per code; may refuse with a reason |
| Payment | Idempotency key = order id, reused for retries and refunds |
| Not used | Saga engine, until checkout spans several services |

## Quiz

```quiz
[
  {"q": "Why does checkout reserve stock before charging the customer?", "options": ["Payment providers require it", "So nobody is charged for stock that is not available", "Reservation is slower, so it should start first", "To let the coupon see the stock level"], "answer": 1, "why": "Charging first would require refunds whenever stock runs out between the charge and the reservation."},
  {"q": "A cart has 1 cable and 1 keyboard; the keyboard is sold out. What happens to the cable stock?", "options": ["The cable is reserved and the keyboard is back-ordered", "The cable is reserved, then released a few seconds later", "Nothing; the reservation is all-or-nothing, so no line is held", "The cable is shipped alone"], "answer": 2, "why": "reserve checks every line before changing any, so a failed checkout holds nothing."},
  {"q": "The payment call times out. What should the service do?", "options": ["Retry charge with the same order id as the idempotency key", "Create a new order and charge again", "Mark the order paid", "Release the stock and forget the order"], "answer": 0, "why": "The same key lets the provider return the original result, so the customer is charged at most once."},
  {"q": "Which class decides that a shipped order cannot be cancelled?", "options": ["OrderService", "Inventory", "PaymentGateway", "The Shipped state, by not overriding cancel"], "answer": 3, "why": "The State pattern's default methods refuse; each state overrides only the transitions it allows."},
  {"q": "Twelve buyers race for the last keyboard with a synchronized check-and-reserve. How many orders succeed?", "options": ["Between 1 and 12 depending on timing", "Exactly 1", "Exactly 12", "None, because of deadlock"], "answer": 1, "why": "The lock makes check-and-reserve atomic, so only the first buyer sees a unit available."}
]
```
