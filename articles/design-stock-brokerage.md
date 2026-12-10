---
title: Design an Online Stock Brokerage System
importance: Medium
minutes: 30
summary: Design a brokerage with accounts that block cash and shares up front, market and limit orders with a guarded lifecycle, a price-time priority order book on two heaps, partial fills, and a single-threaded matching engine that never creates or loses money.
---

> **In one line:** A stock brokerage is a risk check in front of a matching engine: block the buyer's cash or the seller's shares before an order enters the book, match by price then time, settle every fill at the resting order's price, and keep the matching loop single-threaded so the book is never touched by two threads at once.

> **Analogy:** Picture a market stall with two queues of traders, one waving buy slips and one waving sell slips. The clerk keeps each queue sorted by best price, with ties going to whoever arrived first, and keeps pairing the front of one queue with the front of the other while their prices overlap. Before anyone may join a queue, a cashier at the door holds back the money or the shares they are promising. The analogy breaks at the clerk: a real clerk is obviously one person, while in software you have to choose deliberately to give the order book a single writer, or many threads will happily act as clerks at once.

"Design an online stock brokerage like Zerodha or Robinhood. Users have accounts with cash and holdings. They place market and limit orders to buy or sell. Orders match against each other, possibly in parts, and the user sees their order status and portfolio." The shape of this problem is **two sorted queues and a loop**: an order book per symbol holding resting buy and sell orders in price-time priority, and a matching loop that consumes an incoming order against the opposite side until prices stop crossing. Around it sits the part brokers actually care about: a pre-trade check that the user can pay for what they ordered, and settlement that moves cash and shares in exact integer units. Interviewers check three things: whether you use the right data structure for the book, whether partial fills and the order lifecycle are explicit, and whether money and shares are conserved.

## Requirements

### Clarifying questions

| Question | Assumption I will state |
|---|---|
| Are we the exchange or the broker? | Both in one process: the broker validates and settles, and an internal matching engine pairs orders (as for an internal crossing engine or a simulator) |
| Which order types? | Market and limit, buy and sell; stop orders are the Practice exercise |
| What is the matching rule? | Price-time priority; a trade executes at the resting order's price |
| Can orders fill partially? | Yes; an order may produce many trades and keep its remainder in the book |
| What happens to a market order that cannot fill completely? | Immediate-or-cancel: the unfilled remainder is cancelled, never rested |
| How do we stop a market buy from paying any price? | A protection price: market orders act as limits 5% away from the best opposite price |
| Short selling or margin? | No: buys need cash, sells need shares the user already owns |
| Fractional shares, multiple currencies? | Whole shares, one currency; cash in paise as `long` |
| Concurrency? | Many users submit orders at once; one symbol's book must stay consistent |

### Functional

- Open accounts with cash and share holdings.
- Place limit and market orders; reject an order the account cannot cover.
- Block cash for buys (quantity times limit or protection price) and shares for sells at placement.
- Match by best price first, then by arrival order; support partial fills on both sides.
- Settle each fill: buyer pays the trade price and receives shares; seller receives cash and gives shares; unused blocked funds are released.
- Cancel an open or partially filled order and release what it still blocks.
- Show order status, the top of the book and account balances.

### Non-functional

- **Conservation.** Total cash and total shares across all accounts never change because of trading.
- **Determinism.** The same sequence of orders always produces the same trades.
- **Consistency under concurrency.** The book is never read or modified by two threads at once.
- **Performance.** Finding the best bid or ask is O(1); inserting an order is O(log n).

### Out of scope

Real exchange connectivity, market data feeds, circuit limits, margin and short selling, corporate actions, T+1 settlement timing, fees and taxes, authentication and persistence.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Side`, `OrderType` | Buy or sell; market or limit | enums |
| `OrderStatus` | `OPEN`, `PARTIALLY_FILLED`, `FILLED`, `CANCELLED`, `REJECTED` and which are final | `isFinal()` |
| `Order` | Identity, price, quantity, filled amount, guarded status transitions | `fill(qty)`, `cancel()`, `remaining()` |
| `Trade` | Immutable record of one fill: buy order, sell order, quantity, price | fields only |
| `Account` | Cash, holdings, and what is blocked by open orders | `availableCash()`, `availableShares(symbol)` |
| `OrderBook` | Two heaps (bids, asks) in price-time priority for one symbol | `rest`, `best`, `bestBid`, `bestAsk` |
| `MatchingEngine` | Matches an incoming order against a book and returns trades; knows nothing about money | `match(order)`, `book(symbol)` |
| `Brokerage` | Facade: validates, blocks funds, calls the engine, settles trades, handles cancels | `place`, `cancel` |

**Relationships.** `Brokerage` *composes* the `MatchingEngine` and the map of orders, and *aggregates* accounts (accounts exist before and after any order). `MatchingEngine` *composes* one `OrderBook` per symbol. `OrderBook` *aggregates* `Order` objects: the same order is also tracked by the brokerage, and leaves the book when filled or cancelled. `Trade` is *associated* with exactly one buy order and one sell order. `Order` refers to its account only by id, which keeps the engine free of any dependency on `Account`.

> **Key insight:** Split the system along the money line. `MatchingEngine` decides *who trades with whom at what price*; `Brokerage` decides *whether you may trade* and *what that does to your balances*. The engine can then be tested with orders alone, and the money rules can change without touching matching.

## Class diagram

```mermaid
classDiagram
    class Brokerage {
        -Map~String,Account~ accounts
        -Map~Long,Order~ orders
        -MatchingEngine engine
        +place(String accountId, String symbol, Side side, OrderType type, long limit, long qty) Order
        +cancel(long orderId) void
        -settle(Trade t) void
        -release(Order o) void
    }
    class MatchingEngine {
        -Map~String,OrderBook~ books
        +match(Order in) List~Trade~
        +book(String symbol) OrderBook
    }
    class OrderBook {
        -PriorityQueue~Order~ bids
        -PriorityQueue~Order~ asks
        +rest(Order o) void
        +bestBid() Order
        +bestAsk() Order
    }
    class Order {
        +long id
        +String account
        +String symbol
        +Side side
        +OrderType type
        +long price
        +long quantity
        -long filled
        -OrderStatus status
        +fill(long qty) void
        +cancel() void
        +remaining() long
    }
    class Trade {
        +Order buy
        +Order sell
        +long qty
        +long price
    }
    class Account {
        +String id
        +long cash
        +long blockedCash
        +Map~String,Long~ shares
        +Map~String,Long~ blockedShares
        +availableCash() long
        +availableShares(String s) long
    }
    class OrderStatus {
        <<enumeration>>
        OPEN
        PARTIALLY_FILLED
        FILLED
        CANCELLED
        REJECTED
    }
    class Side {
        <<enumeration>>
        BUY
        SELL
    }
    class OrderType {
        <<enumeration>>
        MARKET
        LIMIT
    }
    Brokerage *-- MatchingEngine
    Brokerage o-- Account
    Brokerage ..> Trade : settles
    MatchingEngine *-- OrderBook
    OrderBook o-- Order
    MatchingEngine ..> Trade : creates
    Trade --> Order
    Order --> OrderStatus
    Order --> Side
    Order --> OrderType
```

## Patterns and why

**State for the order lifecycle (`OrderStatus` guarded inside `Order`).** An order moves `OPEN` to `PARTIALLY_FILLED` to `FILLED`, or to `CANCELLED` from either live state. The only ways to change status are `fill` and `cancel`, and both throw if the order is already final or the fill is larger than what remains. That turns "cancel a filled order" and "fill a cancelled order" from silent corruption into loud errors. The lifecycle is small, so an enum with guarded methods is enough; a richer one (amend, expire, pending-new) would justify [State](#state) classes.

**Facade with separated responsibilities (`Brokerage` in front of `MatchingEngine`).** Clients call one method, `place`. Inside, risk checks, blocking, matching, settlement and the immediate-or-cancel rule happen in a fixed order. The engine has a single responsibility (matching) and does not import `Account`, which is the [Single Responsibility Principle](#single-responsibility-principle-srp) applied along the money boundary. See [Facade](#facade).

**Comparator objects as the priority policy (`OrderBook.BIDS`, `OrderBook.ASKS`).** Price-time priority is just a comparator: bids by price descending then sequence ascending, asks by price ascending then sequence ascending. Pro-rata or price-size-time priority, used by some markets, would be a different comparator or a different book implementation behind the same `best` method. This is the [Strategy](#strategy) idea at its lightest.

**Single writer for the book.** Rather than locking orders, the engine is designed to be driven by one thread per symbol (the Concurrency section shows a queue in front of it). This is the same idea as [producer-consumer](#producer-consumer-problem): many gateways produce orders, one matcher consumes them.

**Pattern deliberately not used: Observer for settlement.** It is tempting to have the engine publish trades and let the account service subscribe. That spreads one fill over two components with independent failure, so a fill could exist in the book while the cash never moved. Settlement is a direct call made in the same step as the match. Observer is the right tool *after* settlement, for market data and user notifications.

## Key flow

```mermaid
sequenceDiagram
    participant U as Trader
    participant B as Brokerage
    participant AC as Account
    participant M as MatchingEngine
    participant OB as OrderBook
    U->>B: place(Asha, INFY, BUY, LIMIT, 1505.00, 120)
    B->>AC: availableCash() >= 120 x 1505.00
    B->>AC: blockedCash += 180600.00
    B->>M: match(order 4)
    M->>OB: best ask is Chen 50 at 1495.00
    M->>M: fill 50, trade at 1495.00
    M->>OB: best ask is Ben 100 at 1500.00
    M->>M: fill 70, trade at 1500.00, Ben keeps 30
    M-->>B: two trades
    B->>AC: settle each trade, unblock at 1505.00, pay trade price
    B-->>U: order 4 FILLED
```

The brokerage first checks and blocks funds at the order's limit price, so the order can never spend money it does not have. The engine then walks the opposite side of the book from the best price, filling as much as each resting order allows and creating a `Trade` at the resting order's price. A resting order that is completely filled is popped; one that is partly filled stays at the top with its remainder. For each trade the brokerage releases the buyer's block at the *limit* price and charges the *trade* price, so the 10.00 and 5.00 per-share price improvement goes back to Asha automatically.

## Code

Ben and Chen post sell orders at three prices. Asha's limit buy sweeps two levels, a sell for shares she does not have and an oversized buy are rejected, Dev rests a bid, Asha's market buy walks two levels, Chen's market sell hits Dev's bid, Ben cancels a resting order and fails to cancel a filled one and an unknown one, and a market buy fails because the ask side is empty.

```java
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;
import java.util.TreeMap;

// ---- Model ----
enum Side { BUY, SELL }
enum OrderType { MARKET, LIMIT }

enum OrderStatus {
    OPEN, PARTIALLY_FILLED, FILLED, CANCELLED, REJECTED;
    boolean isFinal() { return this == FILLED || this == CANCELLED || this == REJECTED; }
}

final class Fmt {
    private Fmt() {}
    static String money(long paise) { return paise / 100 + "." + String.format("%02d", paise % 100); }
}

final class Order {
    final long id, seq;
    final String account, symbol;
    final Side side;
    final OrderType type;
    final long price;              // limit price, or the protection price for a market order
    final long quantity;
    private long filled;
    private OrderStatus status = OrderStatus.OPEN;

    Order(long id, String account, String symbol, Side side, OrderType type, long price, long quantity) {
        this.id = id; this.seq = id; this.account = account; this.symbol = symbol;
        this.side = side; this.type = type; this.price = price; this.quantity = quantity;
    }
    long remaining() { return quantity - filled; }
    OrderStatus status() { return status; }

    void fill(long qty) {
        if (status.isFinal() || qty <= 0 || qty > remaining()) throw new IllegalStateException("bad fill on order " + id);
        filled += qty;
        status = remaining() == 0 ? OrderStatus.FILLED : OrderStatus.PARTIALLY_FILLED;
    }
    void cancel() {
        if (status.isFinal()) throw new IllegalStateException("order " + id + " is " + status);
        status = OrderStatus.CANCELLED;
    }
    @Override public String toString() {
        return "#" + id + " " + account + " " + side + " " + type + " " + quantity + " " + symbol
            + (type == OrderType.LIMIT ? " @" + Fmt.money(price) : "") + " " + status + " (filled " + filled + ")";
    }
}

final class Trade {
    final Order buy, sell;
    final long qty, price;
    Trade(Order buy, Order sell, long qty, long price) { this.buy = buy; this.sell = sell; this.qty = qty; this.price = price; }
    @Override public String toString() {
        return "TRADE " + qty + " " + buy.symbol + " @" + Fmt.money(price) + " " + sell.account + " -> " + buy.account;
    }
}

final class Account {
    final String id;
    long cash, blockedCash;                                   // paise; available = cash - blockedCash
    final Map<String, Long> shares = new TreeMap<>(), blockedShares = new TreeMap<>();
    Account(String id, long cash) { this.id = id; this.cash = cash; }
    long availableCash() { return cash - blockedCash; }
    static void add(Map<String, Long> m, String sym, long delta) {
        m.merge(sym, delta, (x, y) -> x + y == 0 ? null : x + y);   // drop zero entries
    }
    long availableShares(String s) { return shares.getOrDefault(s, 0L) - blockedShares.getOrDefault(s, 0L); }
    @Override public String toString() { return id + " cash=" + Fmt.money(cash) + " shares=" + shares; }
}

// ---- Order book: price-time priority via two heaps ----
final class OrderBook {
    private static final Comparator<Order> BIDS = (a, b) -> a.price != b.price ? Long.compare(b.price, a.price) : Long.compare(a.seq, b.seq);
    private static final Comparator<Order> ASKS = (a, b) -> a.price != b.price ? Long.compare(a.price, b.price) : Long.compare(a.seq, b.seq);
    private final PriorityQueue<Order> bids = new PriorityQueue<>(BIDS), asks = new PriorityQueue<>(ASKS);

    PriorityQueue<Order> opposite(Side s) { return s == Side.BUY ? asks : bids; }
    void rest(Order o) { (o.side == Side.BUY ? bids : asks).add(o); }

    /** Best live order on one side; cancelled orders are dropped lazily when they surface. */
    Order best(PriorityQueue<Order> q) {
        while (!q.isEmpty() && q.peek().status().isFinal()) q.poll();
        return q.peek();
    }
    Order bestBid() { return best(bids); }
    Order bestAsk() { return best(asks); }
}

// ---- Matching engine: knows orders and books, nothing about money ----
final class MatchingEngine {
    private final Map<String, OrderBook> books = new LinkedHashMap<>();
    OrderBook book(String symbol) { return books.computeIfAbsent(symbol, k -> new OrderBook()); }

    List<Trade> match(Order in) {
        OrderBook book = book(in.symbol);
        List<Trade> trades = new ArrayList<>();
        while (in.remaining() > 0) {
            Order top = book.best(book.opposite(in.side));
            if (top == null) break;
            boolean crosses = in.side == Side.BUY ? in.price >= top.price : in.price <= top.price;
            if (!crosses) break;
            long qty = Math.min(in.remaining(), top.remaining());
            in.fill(qty);
            top.fill(qty);                                    // resting order sets the price
            trades.add(in.side == Side.BUY ? new Trade(in, top, qty, top.price) : new Trade(top, in, qty, top.price));
            if (top.status() == OrderStatus.FILLED) book.opposite(in.side).poll();
        }
        if (in.remaining() > 0 && in.type == OrderType.LIMIT) book.rest(in);   // market remainder never rests
        return trades;
    }
}

// ---- Brokerage: validation, blocking funds, settlement ----
final class Brokerage {
    private final Map<String, Account> accounts = new LinkedHashMap<>();
    private final Map<Long, Order> orders = new LinkedHashMap<>();
    private final MatchingEngine engine = new MatchingEngine();
    private long nextId = 1;

    void open(Account a) { accounts.put(a.id, a); }
    Account account(String id) { return accounts.get(id); }
    Order order(long id) { return orders.get(id); }
    OrderBook book(String s) { return engine.book(s); }

    synchronized Order place(String accountId, String symbol, Side side, OrderType type, long limit, long qty) {
        Account acc = accounts.get(accountId);
        if (acc == null || qty <= 0) throw new IllegalArgumentException("bad order");
        long price = type == OrderType.LIMIT ? limit : protectionPrice(symbol, side);
        if (side == Side.BUY) {
            if (acc.availableCash() < qty * price) throw new IllegalArgumentException("insufficient cash: need " + Fmt.money(qty * price));
            acc.blockedCash += qty * price;
        } else {
            if (acc.availableShares(symbol) < qty) throw new IllegalArgumentException("insufficient " + symbol + " shares");
            Account.add(acc.blockedShares, symbol, qty);
        }
        Order o = new Order(nextId++, accountId, symbol, side, type, price, qty);
        orders.put(o.id, o);
        for (Trade t : engine.match(o)) { settle(t); System.out.println("  " + t); }
        if (type == OrderType.MARKET && o.remaining() > 0) { o.cancel(); release(o); }  // immediate-or-cancel
        return o;
    }

    /** Market orders become limit orders at a 5% collar around the best opposite price. */
    private long protectionPrice(String symbol, Side side) {
        Order top = side == Side.BUY ? engine.book(symbol).bestAsk() : engine.book(symbol).bestBid();
        if (top == null) throw new IllegalStateException("no liquidity for market " + side);
        return side == Side.BUY ? top.price * 105 / 100 : top.price * 95 / 100;
    }

    synchronized void cancel(long orderId) {
        Order o = orders.get(orderId);
        if (o == null) throw new IllegalArgumentException("unknown order " + orderId);
        o.cancel();                                           // throws if already final
        release(o);
    }

    private void settle(Trade t) {
        Account buyer = accounts.get(t.buy.account), seller = accounts.get(t.sell.account);
        buyer.blockedCash -= t.qty * t.buy.price;             // unblock at the reserved price...
        buyer.cash -= t.qty * t.price;                        // ...pay the traded price
        Account.add(buyer.shares, t.buy.symbol, t.qty);
        Account.add(seller.blockedShares, t.sell.symbol, -t.qty);
        Account.add(seller.shares, t.sell.symbol, -t.qty);
        seller.cash += t.qty * t.price;
    }

    private void release(Order o) {
        Account acc = accounts.get(o.account);
        if (o.side == Side.BUY) acc.blockedCash -= o.remaining() * o.price;
        else Account.add(acc.blockedShares, o.symbol, -o.remaining());
    }

    long totalCash() { long s = 0; for (Account a : accounts.values()) s += a.cash; return s; }
    long totalShares(String sym) { long s = 0; for (Account a : accounts.values()) s += a.shares.getOrDefault(sym, 0L); return s; }
}

public class Main {
    static Brokerage b = new Brokerage();

    static void place(String acc, Side side, OrderType type, long limit, long qty) {
        System.out.println(acc + " " + side + " " + type + " " + qty + (type == OrderType.LIMIT ? " @" + Fmt.money(limit) : ""));
        try {
            System.out.println("  -> " + b.place(acc, "INFY", side, type, limit, qty));
        } catch (RuntimeException e) {
            System.out.println("  -> REJECTED: " + e.getMessage());
        }
    }

    public static void main(String[] args) {
        b.open(new Account("Asha", 30000000));
        Account ben = new Account("Ben", 0); ben.shares.put("INFY", 200L); b.open(ben);
        Account chen = new Account("Chen", 0); chen.shares.put("INFY", 100L); b.open(chen);
        b.open(new Account("Dev", 20000000));
        long cash0 = b.totalCash(), shares0 = b.totalShares("INFY");

        place("Ben", Side.SELL, OrderType.LIMIT, 150000, 100);
        place("Chen", Side.SELL, OrderType.LIMIT, 149500, 50);
        place("Ben", Side.SELL, OrderType.LIMIT, 151000, 80);
        place("Asha", Side.BUY, OrderType.LIMIT, 150500, 120);  // sweeps 1495 then 1500
        place("Asha", Side.SELL, OrderType.LIMIT, 160000, 500); // she owns only 120
        place("Dev", Side.BUY, OrderType.LIMIT, 149000, 200);   // needs 2,98,000.00
        place("Dev", Side.BUY, OrderType.LIMIT, 149000, 60);
        place("Asha", Side.BUY, OrderType.MARKET, 0, 60);       // walks two price levels
        place("Chen", Side.SELL, OrderType.MARKET, 0, 40);

        System.out.println("Ben cancels #3");
        b.cancel(3);
        try {
            b.cancel(1);
        } catch (IllegalStateException e) {
            System.out.println("Ben cancels #1 -> REJECTED: " + e.getMessage());
        }
        try {
            b.cancel(99);
        } catch (IllegalArgumentException e) {
            System.out.println("Ben cancels #99 -> REJECTED: " + e.getMessage());
        }
        place("Dev", Side.BUY, OrderType.MARKET, 0, 10);        // book has no asks left

        System.out.println("-- book --");
        System.out.println("best bid: " + b.book("INFY").bestBid());
        System.out.println("best ask: " + b.book("INFY").bestAsk());
        System.out.println("-- accounts --");
        for (String id : new String[] { "Asha", "Ben", "Chen", "Dev" }) {
            Account a = b.account(id);
            System.out.println(a + " blockedCash=" + Fmt.money(a.blockedCash) + " blockedShares=" + a.blockedShares);
        }
        System.out.println("cash conserved: " + (b.totalCash() == cash0) + ", shares conserved: " + (b.totalShares("INFY") == shares0));
    }
}
```

```output
Ben SELL LIMIT 100 @1500.00
  -> #1 Ben SELL LIMIT 100 INFY @1500.00 OPEN (filled 0)
Chen SELL LIMIT 50 @1495.00
  -> #2 Chen SELL LIMIT 50 INFY @1495.00 OPEN (filled 0)
Ben SELL LIMIT 80 @1510.00
  -> #3 Ben SELL LIMIT 80 INFY @1510.00 OPEN (filled 0)
Asha BUY LIMIT 120 @1505.00
  TRADE 50 INFY @1495.00 Chen -> Asha
  TRADE 70 INFY @1500.00 Ben -> Asha
  -> #4 Asha BUY LIMIT 120 INFY @1505.00 FILLED (filled 120)
Asha SELL LIMIT 500 @1600.00
  -> REJECTED: insufficient INFY shares
Dev BUY LIMIT 200 @1490.00
  -> REJECTED: insufficient cash: need 298000.00
Dev BUY LIMIT 60 @1490.00
  -> #5 Dev BUY LIMIT 60 INFY @1490.00 OPEN (filled 0)
Asha BUY MARKET 60
  TRADE 30 INFY @1500.00 Ben -> Asha
  TRADE 30 INFY @1510.00 Ben -> Asha
  -> #6 Asha BUY MARKET 60 INFY FILLED (filled 60)
Chen SELL MARKET 40
  TRADE 40 INFY @1490.00 Chen -> Dev
  -> #7 Chen SELL MARKET 40 INFY FILLED (filled 40)
Ben cancels #3
Ben cancels #1 -> REJECTED: order 1 is FILLED
Ben cancels #99 -> REJECTED: unknown order 99
Dev BUY MARKET 10
  -> REJECTED: no liquidity for market BUY
-- book --
best bid: #5 Dev BUY LIMIT 60 INFY @1490.00 PARTIALLY_FILLED (filled 40)
best ask: null
-- accounts --
Asha cash=29950.00 shares={INFY=180} blockedCash=0.00 blockedShares={}
Ben cash=195300.00 shares={INFY=70} blockedCash=0.00 blockedShares={}
Chen cash=134350.00 shares={INFY=10} blockedCash=0.00 blockedShares={}
Dev cash=140400.00 shares={INFY=40} blockedCash=29800.00 blockedShares={}
cash conserved: true, shares conserved: true
```

Check the numbers. Asha paid 50 x 1495.00 + 70 x 1500.00 = 179750.00 for the first order and 30 x 1500.00 + 30 x 1510.00 = 90300.00 for the market order, leaving 29950.00 of her 300000.00. Dev still blocks 29800.00 (20 shares at 1490.00) for the remainder of his partly filled bid. Ben's cancelled order released its 50 blocked shares. The final line is the invariant that matters: trading moved cash and shares between accounts but created or destroyed none.

> **Watch out:** Unblock at the price you blocked at, and pay at the price you traded at. Using the trade price for both leaves a slowly growing amount of "ghost" blocked cash on every price-improved fill, and the user eventually cannot place orders with money they really have.

## Concurrency and edge cases

The contention point is the **order book of a symbol**. Matching reads the top of the opposite heap, changes quantities on two orders and pops or pushes heap entries. Two threads doing that on the same book can match the same resting order twice, or leave a heap whose internal order is broken. Account balances are the second contention point, because one account can trade several symbols at once.

Fine-grained locking (a lock per order, or per price level) is possible but error-prone. Real matching engines choose a **single writer per symbol**: orders from many gateways go into a queue, and one thread drains the queue and matches. The queue becomes the sequencer that defines "time" in price-time priority. Matching is pure in-memory work, so one thread per symbol is very fast, and different symbols run on different threads. In the main program above, `Brokerage.place` is `synchronized`, which is the same idea at a coarser grain. See [Thread Safety](#thread-safety).

The demo has four gateway threads submitting 2,000 orders into a bounded queue, and one matcher thread. Every buy is priced at or above every sell, so any arrival order produces the same totals, even though individual trade prices depend on the interleaving. It prints the same output on every run.

```java
import java.util.Arrays;
import java.util.Comparator;
import java.util.PriorityQueue;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

final class Order {
    static final Order STOP = new Order(-1, -1, true, 0, 0);
    final long seq; final int trader; final boolean buy; final long price; long remaining;
    Order(long seq, int trader, boolean buy, long price, long qty) {
        this.seq = seq; this.trader = trader; this.buy = buy; this.price = price; this.remaining = qty;
    }
}

/** Single-threaded matcher: only the engine thread ever touches the books or the balances. */
final class Engine implements Runnable {
    private final BlockingQueue<Order> inbox;
    private final PriorityQueue<Order> bids = new PriorityQueue<>(
        Comparator.comparingLong((Order o) -> -o.price).thenComparingLong(o -> o.seq));
    private final PriorityQueue<Order> asks = new PriorityQueue<>(
        Comparator.comparingLong((Order o) -> o.price).thenComparingLong(o -> o.seq));
    final long[] cash, shares;
    long traded;

    Engine(BlockingQueue<Order> inbox, int traders, long cashEach, long sharesEach) {
        this.inbox = inbox;
        cash = new long[traders]; shares = new long[traders];
        Arrays.fill(cash, cashEach); Arrays.fill(shares, sharesEach);
    }

    public void run() {
        try {
            while (true) {
                Order in = inbox.poll(5, TimeUnit.SECONDS);
                if (in == null || in == Order.STOP) return;
                match(in);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private void match(Order in) {
        PriorityQueue<Order> other = in.buy ? asks : bids;
        while (in.remaining > 0 && !other.isEmpty()) {
            Order top = other.peek();
            if (in.buy ? in.price < top.price : in.price > top.price) break;
            long qty = Math.min(in.remaining, top.remaining);
            int buyer = in.buy ? in.trader : top.trader, seller = in.buy ? top.trader : in.trader;
            cash[buyer] -= qty * top.price; cash[seller] += qty * top.price;
            shares[buyer] += qty; shares[seller] -= qty;
            in.remaining -= qty; top.remaining -= qty; traded += qty;
            if (top.remaining == 0) other.poll();
        }
        if (in.remaining > 0) (in.buy ? bids : asks).add(in);
    }

    long resting(boolean buy) { long s = 0; for (Order o : buy ? bids : asks) s += o.remaining; return s; }
    boolean crossed() { return !bids.isEmpty() && !asks.isEmpty() && bids.peek().price >= asks.peek().price; }
}

public class Main {
    public static void main(String[] args) throws InterruptedException {
        final int traders = 4, ordersEach = 500;
        final BlockingQueue<Order> inbox = new ArrayBlockingQueue<>(64);   // bounded: producers feel backpressure
        final Engine engine = new Engine(inbox, traders, 10_000_000L, 1_000L);
        Thread engineThread = new Thread(engine, "matcher");
        engineThread.start();

        final AtomicLong seq = new AtomicLong();
        ExecutorService gateways = Executors.newFixedThreadPool(traders);
        final CountDownLatch go = new CountDownLatch(1);
        for (int t = 0; t < traders; t++) {
            final int trader = t;
            gateways.submit(() -> {
                go.await();
                for (int i = 0; i < ordersEach; i++) {
                    boolean buy = (i + trader) % 2 == 0;
                    long price = buy ? 10_000 + (i % 5) * 10 : 9_960 + (i % 5) * 10;  // every buy >= every sell
                    long qty = buy ? 3 : 2;
                    inbox.put(new Order(seq.incrementAndGet(), trader, buy, price, qty));  // the queue is the sequencer
                }
                return null;
            });
        }
        go.countDown();
        gateways.shutdown();
        if (!gateways.awaitTermination(10, TimeUnit.SECONDS)) throw new IllegalStateException("gateways timed out");
        inbox.put(Order.STOP);
        engineThread.join(10_000);

        long cash = 0, shares = 0;
        for (int i = 0; i < traders; i++) { cash += engine.cash[i]; shares += engine.shares[i]; }
        System.out.println("orders: " + traders * ordersEach);
        System.out.println("traded quantity: " + engine.traded);
        System.out.println("resting buy qty: " + engine.resting(true) + ", resting sell qty: " + engine.resting(false));
        System.out.println("book crossed: " + engine.crossed());
        System.out.println("total cash: " + cash + " (start " + traders * 10_000_000L + ")");
        System.out.println("total shares: " + shares + " (start " + traders * 1_000L + ")");
    }
}
```

```output
orders: 2000
traded quantity: 2000
resting buy qty: 1000, resting sell qty: 0
book crossed: false
total cash: 40000000 (start 40000000)
total shares: 4000 (start 4000)
```

The sells total 2,000 shares and the buys 3,000, so whatever the order of arrival, all 2,000 sell shares trade and 1,000 buy shares rest. The book is never crossed (a best bid at or above the best ask would mean the engine skipped a match), and cash and shares are conserved. The bounded `ArrayBlockingQueue` also gives backpressure: if the matcher falls behind, gateway threads block on `put` instead of growing memory without limit.

Edge cases:

- Partial fill of the resting order: it stays at the head of its price level and keeps its time priority.
- Partial fill of the incoming limit order: the remainder rests in the book at its limit price.
- Market order with no opposite side: rejected before any funds are blocked.
- Market order larger than available liquidity within the protection price: the remainder is cancelled and its block released.
- Cancel of a filled or cancelled order: rejected by `Order.cancel`, nothing is released twice.
- Cancel of an unknown order id: rejected by `Brokerage.cancel` with an `IllegalArgumentException`, like any other bad request.
- Cancelled orders inside a heap: removed lazily when they reach the top, so cancel is O(1) and the next match skips them.
- Self-trade (a user's buy matching their own sell): allowed here; many venues prevent it, which is a check in the matching loop.
- Price improvement: blocked at the limit, charged at the trade price, the difference released.

## Follow-ups interviewers ask

**1. "Add stop-loss orders."** Stop orders do not enter the book; they wait in a separate structure keyed by trigger price and become market orders when the last trade crosses the trigger. `OrderBook` and `Trade` do not change. This is the Practice exercise.

**2. "Publish market data and notify users of fills."** Add a listener that the brokerage calls after settlement. The engine and the settlement code stay unchanged:

```java
interface TradeListener {
    void onTrade(Trade t);
}

// in Brokerage.place, after settle(t):
for (TradeListener l : listeners) {
    try {
        l.onTrade(t);
    } catch (RuntimeException e) {
        // a failed notification must not undo a settled trade
    }
}
```

This is [Observer](#observer) where it belongs: after the money has moved.

**3. "Support cancel-and-replace (amend)."** Implement it as a cancel plus a new order, so the amended order loses time priority, which is the usual exchange rule. Reducing quantity only can keep priority; that is a special case in `Brokerage`, not in the book.

**4. "Add day orders that expire at market close."** Give `Order` a time-in-force and add an `EXPIRED` final status. A scheduled job, using an injected clock, cancels live day orders at close through the same `cancel` path, so release logic is reused.

**5. "Charge brokerage fees."** Inject a `FeePolicy` into `Brokerage` and include the fee in both the blocked amount and settlement. The engine does not change because fees are not part of matching.

**6. "Scale to thousands of symbols."** Shard by symbol: each symbol's book has one matcher thread or one partition. Accounts become the cross-shard resource, so balances are reserved centrally before an order reaches a shard, exactly as `place` blocks funds before matching today. Retried order submissions need a client order id for [idempotency](#idempotency).

## Common mistakes

- **Sorting a `List` of orders on every insert.** Fix: two heaps (or a `TreeMap` of price levels with FIFO queues) per symbol.
- **Executing at the incoming order's price.** Fix: trades execute at the resting order's price; the aggressor gets any price improvement.
- **Checking funds when the trade happens instead of when the order is placed.** Fix: block cash or shares at placement; settle and release on fill or cancel.
- **Letting a market order rest in the book.** Fix: market orders are immediate-or-cancel, protected by a price collar.
- **Mutating order status from anywhere.** Fix: only `fill` and `cancel` change status, and both reject final orders.
- **Locking the book from many request threads.** Fix: one matcher thread per symbol fed by a queue; the queue order defines time priority.
- **Using `double` for prices.** Fix: `long` paise and integer quantities, multiplied only after validation.

## Interview questions

**Q: Which data structure do you use for the order book and why?**
Two priority queues per symbol: bids ordered by highest price then earliest arrival, asks by lowest price then earliest arrival. The best order on each side is O(1) to read and O(log n) to remove or insert. Production engines often use a sorted map of price levels, each holding a FIFO queue, which also makes level-by-level depth display easy.

**Q: At what price does a trade execute?**
At the resting order's price. The resting order was in the book first and set that price; the incoming order agreed to pay at least that much (buy) or accept at most that much (sell). Any improvement goes to the incoming order.

**Q: How do you handle partial fills?**
`Order` tracks quantity and filled amount separately. Each fill moves status to `PARTIALLY_FILLED` or `FILLED`. A partly filled resting order stays at the top of the book with its time priority; a partly filled incoming limit order rests with its remainder.

**Q: Why block funds at order placement?**
Without blocking, a user could place ten buy orders each worth their entire balance, and the later fills would fail at settlement with the counterparties already matched. Blocking makes every resting order fully funded, so matching can never produce a trade that cannot settle.

**Q: How do you stop a market buy from paying an absurd price?**
A protection price: the brokerage turns the market order into a limit at, here, 5% above the best ask, and cancels whatever cannot fill within that band. It also gives a definite amount of cash to block.

**Q: How do you prove the system does not create or lose money?**
Every settlement moves the same amount from buyer to seller and the same number of shares from seller to buyer. Sum cash and shares across all accounts before and after a run and compare. The code checks exactly this at the end.

**Q: Follow-up: how do you make matching thread-safe?**
Give each symbol's book a single writer. Gateways put orders onto a queue and one thread drains it and matches. Nothing in the book needs a lock, the queue order defines time priority, and different symbols run in parallel on their own threads.

**Q: Follow-up: one user trades two symbols on two matcher threads. What about their account?**
The account is shared across symbols, so blocking funds must be atomic per account: a lock on the account, or a central risk service that reserves before the order reaches any matcher. Settlement then only consumes reservations that already exist.

**Q: Follow-up: how would you cancel an order in O(1)?**
Mark it cancelled and release its block immediately, but leave it in the heap. When it reaches the top, the book discards it. The cost of removal moves to the moment it would have matched.

## Practice

Add **stop-loss sell orders**. A stop-loss has a trigger price below the last traded price. It sits outside the book until a trade happens at or below its trigger, then becomes a market sell. One stop's sale can push the price down and trigger the next stop, so handle cascades. Reject a stop whose trigger is not below the last price.

**Hint:** Keep stops in a priority queue ordered by highest trigger first. After every trade, pop every stop whose trigger is at or above the new last price into a pending queue, and process that queue in a loop rather than with recursion.

<details>
<summary>Show solution</summary>

Stops live in their own heap, highest trigger first, because a falling price reaches the highest triggers first. Every trade updates the last price and moves newly triggered stops into a pending queue. The outer loop drains that queue, and each stop's sale may add more stops to it. The loop ends when the price stops falling or the bids run out.

```java
import java.util.ArrayDeque;
import java.util.Comparator;
import java.util.Deque;
import java.util.PriorityQueue;

final class Bid {
    final String owner; final long price, seq; long qty;
    Bid(String owner, long price, long qty, long seq) { this.owner = owner; this.price = price; this.qty = qty; this.seq = seq; }
}

final class StopSell {
    final String owner; final long trigger, qty, seq;
    StopSell(String owner, long trigger, long qty, long seq) { this.owner = owner; this.trigger = trigger; this.qty = qty; this.seq = seq; }
}

/** Sell side only, to keep the exercise small: resting bids, market sells, and stop-loss sells. */
final class Market {
    private final PriorityQueue<Bid> bids = new PriorityQueue<>(
        Comparator.comparingLong((Bid b) -> -b.price).thenComparingLong(b -> b.seq));
    // highest trigger first: a falling price reaches the highest stops first
    private final PriorityQueue<StopSell> stops = new PriorityQueue<>(
        Comparator.comparingLong((StopSell s) -> -s.trigger).thenComparingLong(s -> s.seq));
    private long seq = 0, lastPrice;

    Market(long lastPrice) { this.lastPrice = lastPrice; }
    void bid(String owner, long price, long qty) { bids.add(new Bid(owner, price, qty, ++seq)); }

    void stopLoss(String owner, long trigger, long qty) {
        if (trigger >= lastPrice) throw new IllegalArgumentException("trigger must be below last price " + fmt(lastPrice));
        stops.add(new StopSell(owner, trigger, qty, ++seq));
        System.out.println(owner + " stop-loss " + qty + " @" + fmt(trigger) + " accepted");
    }

    void marketSell(String owner, long qty) {
        Deque<StopSell> pending = new ArrayDeque<>();
        sellNow(owner, qty, pending);
        while (!pending.isEmpty()) {                       // iterate, never recurse: cascades can be long
            StopSell s = pending.poll();
            System.out.println("  stop triggered: " + s.owner + " sells " + s.qty + " at market");
            sellNow(s.owner, s.qty, pending);
        }
    }

    private void sellNow(String owner, long qty, Deque<StopSell> pending) {
        while (qty > 0 && !bids.isEmpty()) {
            Bid top = bids.peek();
            long q = Math.min(qty, top.qty);
            qty -= q; top.qty -= q; lastPrice = top.price;
            System.out.println("  TRADE " + q + " @" + fmt(top.price) + " " + owner + " -> " + top.owner);
            if (top.qty == 0) bids.poll();
            while (!stops.isEmpty() && stops.peek().trigger >= lastPrice) pending.add(stops.poll());
        }
        if (qty > 0) System.out.println("  " + owner + ": " + qty + " unfilled, no bids left (cancelled)");
    }

    long lastPrice() { return lastPrice; }
    static String fmt(long p) { return p / 100 + "." + String.format("%02d", p % 100); }
}

public class Main {
    public static void main(String[] args) {
        Market m = new Market(100000);                    // last trade 1000.00
        m.bid("B1", 99500, 10);
        m.bid("B2", 99000, 10);
        m.bid("B3", 98000, 20);
        m.bid("B4", 97000, 50);
        m.stopLoss("Asha", 99000, 15);
        m.stopLoss("Ben", 98000, 10);
        m.stopLoss("Chen", 95000, 5);
        try {
            m.stopLoss("Dev", 101000, 5);
        } catch (IllegalArgumentException e) {
            System.out.println("Dev rejected: " + e.getMessage());
        }
        System.out.println("Zed market sells 12");
        m.marketSell("Zed", 12);
        System.out.println("last price " + Market.fmt(m.lastPrice()));
    }
}
```

```output
Asha stop-loss 15 @990.00 accepted
Ben stop-loss 10 @980.00 accepted
Chen stop-loss 5 @950.00 accepted
Dev rejected: trigger must be below last price 1000.00
Zed market sells 12
  TRADE 10 @995.00 Zed -> B1
  TRADE 2 @990.00 Zed -> B2
  stop triggered: Asha sells 15 at market
  TRADE 8 @990.00 Asha -> B2
  TRADE 7 @980.00 Asha -> B3
  stop triggered: Ben sells 10 at market
  TRADE 10 @980.00 Ben -> B3
last price 980.00
```

Zed's 12-share sell drops the price to 990.00, which triggers Asha's stop; her sale drops it to 980.00 and triggers Ben's. Chen's stop at 950.00 is never reached. This cascade is exactly how stop orders can deepen a fall in real markets.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Book | Two heaps per symbol: bids high-to-low, asks low-to-high, ties by arrival |
| Trade price | The resting order's price; the aggressor keeps the improvement |
| Partial fills | Track filled separately; remainders keep or take a place in the book |
| Lifecycle | `OPEN`, `PARTIALLY_FILLED`, `FILLED`, `CANCELLED`, `REJECTED`; only `fill` and `cancel` change it |
| Risk | Block cash or shares at placement; release on fill at the blocked price or on cancel |
| Market orders | Protection price plus immediate-or-cancel |
| Concurrency | Single writer per symbol behind a queue; accounts reserved atomically |
| Invariant | Total cash and total shares unchanged by trading |

## Quiz

```quiz
[
  {"q": "A buy limit at 1505.00 meets a resting sell at 1495.00. At what price is the trade?", "options": ["1505.00", "1500.00", "1495.00", "The average of both"], "answer": 2, "why": "Trades execute at the resting order's price; the incoming buyer gets the price improvement."},
  {"q": "Two resting sells are both at 1500.00. Which one fills first?", "options": ["The larger one", "The one that arrived first", "A random one", "Both fill pro rata"], "answer": 1, "why": "Price-time priority: at equal price, earlier arrival wins."},
  {"q": "Why does the brokerage block cash when a buy limit order is placed?", "options": ["So every resting order is fully funded and every match can settle", "To earn interest on it", "Because the matching engine needs the cash to compare prices", "It is only needed for market orders"], "answer": 0, "why": "Blocking up front prevents matches that fail at settlement."},
  {"q": "A market buy for 60 shares finds only 30 shares within its protection price. What happens to the other 30?", "options": ["They rest in the book as a market order", "They wait until more sellers arrive", "The whole order is rejected", "They are cancelled and their blocked cash released"], "answer": 3, "why": "Market orders are immediate-or-cancel; the unfilled remainder never rests."},
  {"q": "What is the usual way to make a symbol's order book thread-safe?", "options": ["Synchronize every Order method", "A single matcher thread per symbol fed by a queue", "Use ConcurrentHashMap for the bids", "Let each gateway thread match its own orders"], "answer": 1, "why": "A single writer needs no locks in the book, and the queue order defines time priority."}
]
```
