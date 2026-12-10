---
title: Idempotency
importance: High
minutes: 18
summary: What makes an operation idempotent and how idempotency keys and deduplication let payment, order and queue consumers survive retries safely.
---

> **In one line:** An operation is idempotent if doing it twice has the same effect as doing it once, and idempotency keys are how you give that property to operations like "charge this card" that are not naturally idempotent.

> **Analogy:** A coat-check ticket. If you hand in the same ticket twice, you get the same coat back, not a second coat; the attendant recognises the number and does not create anything new. A ticket with a number they have never seen is a new request. The analogy breaks on timing: two people waving the same ticket at the same instant need an attendant who can only serve one of them, which in software means an atomic claim of the key.

A customer taps "Pay ₹499" in a food app. The payment service charges the card, but the response is lost when the phone switches from Wi-Fi to mobile data. The app hits its [timeout](#timeouts) and, sensibly, retries. Without protection, the server has no idea the second request is the same payment, so it charges the card again. The customer now has two debits and one order. Idempotency is the design that lets clients retry freely while the server guarantees the side effect happens at most once.

## The idea

Formally, an operation `f` is idempotent when `f(f(x)) = f(x)`: applying it again changes nothing further. In distributed systems the practical meaning is "a retry is harmless". Some operations are idempotent by nature:

| Operation | Idempotent? | Why |
|---|---|---|
| `GET /orders/9` | Yes | Reads change nothing |
| `PUT /users/7/email = a@b.com` | Yes | Setting a value twice leaves the same value |
| `DELETE /cart/items/3` | Yes (effect-wise) | The item is gone either way; the second call may return 404 |
| `POST /payments` | No | Each call creates a new charge |
| `balance = balance + 100` | No | Applying it twice adds 200 |
| `UPDATE ... SET balance = 600, version = 5 WHERE version = 4` | Yes | The second run matches no row |

### Idempotent is not the same as safe

HTTP (RFC 9110) defines **safe** methods as those that do not intend to change state (`GET`, `HEAD`, `OPTIONS`, `TRACE`) and **idempotent** methods as those where repeating the request has the same intended effect as sending it once: the safe methods plus `PUT` and `DELETE`. `POST` and `PATCH` are not idempotent by definition. So `DELETE` is idempotent but not safe. And idempotent means same **effect on the server**, not same response: the second `DELETE` may legitimately return 404.

> **Key insight:** Networks can give you *at-least-once delivery* or *at-most-once delivery*, never exactly-once on their own. "Exactly-once" in real systems means at-least-once delivery plus an idempotent receiver, which yields exactly-once *effect*.

### Three ways to get idempotency

1. **Design the operation to be idempotent.** Replace "add 100" with "set to 600 if version is 4" (a conditional update, also called optimistic locking), or replace "create" with "create-or-replace at a client-chosen ID" via `PUT /orders/{clientOrderId}`.
2. **Use a natural key.** If the domain says "one payment per order", a unique constraint on `order_id` makes duplicates impossible.
3. **Use an idempotency key.** When neither works, the client generates a unique key (usually a UUID) per logical action and sends it with every attempt, typically in an `Idempotency-Key` header. Stripe's API is the best-known example, and the IETF has a draft standard for that header.

### The idempotency key protocol

The server keeps a record per key and moves it through states:

1. Look up the key. If it is new, atomically record it as **in progress** together with a fingerprint of the request (a hash of the body or the key fields).
2. Perform the side effect.
3. Store the final response under the key and mark it **done**.
4. On a repeat with the same key and same request, return the stored response without redoing the work.
5. On a repeat with the same key but a **different** request, reject it (often `422`), because the client has a bug.
6. On a repeat while the first is still **in progress**, return a conflict (often `409`) so the client tries again later.
7. If the side effect fails in a retryable way, **release** the key (or record the failure as final) so the customer is not blocked forever.

> **Watch out:** The client must generate the key *once per user action, outside the retry loop*. Calling `UUID.randomUUID()` inside the loop gives every attempt a fresh key, and the server dutifully treats each one as a new payment.

### Scope, expiry and storage

Keys are scoped to a client or account, so one merchant's key can never collide with another's. They expire after a window long enough to cover every client retry, including mobile apps that come back online hours later; around a day is common. Storage is usually a table with a unique index on `(client_id, key)`, holding state, request fingerprint, response and timestamps. When the side effect is a local database write, store the key and the result in the **same transaction**, a natural fit for a [Unit of Work](#unit-of-work); then a crash can never leave "charged but not recorded".

### Downstream calls and queues

If your side effect is a call to another system (a card network), pass a key on to that system too, otherwise you have only moved the duplicate problem one hop down. Message consumers have the same issue: most brokers give at-least-once delivery, so a consumer that crashes after processing but before acknowledging will see the message again. Consumers, as in the [Producer Consumer Problem](#producer-consumer-problem), deduplicate on a message or event ID recorded atomically with the effect.

## How it works in code

### Before: a retry double charges

```java
import java.util.*;

class CardNetwork {
    final List<String> charges = new ArrayList<>();
    String charge(String card, long paise) {
        charges.add(card + ":" + paise);
        return "ch_" + charges.size();
    }
}

class PaymentService {
    private final CardNetwork network;
    PaymentService(CardNetwork network) { this.network = network; }
    String pay(String orderId, String card, long paise) {
        return network.charge(card, paise);   // no memory of earlier attempts
    }
}

public class Main {
    public static void main(String[] args) {
        CardNetwork network = new CardNetwork();
        PaymentService service = new PaymentService(network);

        // The first response is lost on the way back (client timeout), so the app retries.
        service.pay("ORD-9", "card-1111", 49_900);
        String second = service.pay("ORD-9", "card-1111", 49_900);

        System.out.println("client saw: " + second);
        System.out.println("charges on card: " + network.charges);
    }
}
```

```output
client saw: ch_2
charges on card: [card-1111:49900, card-1111:49900]
```

### After: an idempotency store in front of the side effect

The store claims keys atomically, remembers the request fingerprint and final response, and releases the key if the charge fails, so the client can retry. The card network fails once according to a script.

```java
import java.util.*;

final class PayRequest {                     // immutable value: equality by fields
    private final String card; private final long paise;
    PayRequest(String card, long paise) { this.card = card; this.paise = paise; }
    String card() { return card; }
    long paise() { return paise; }
    @Override public boolean equals(Object o) {
        if (!(o instanceof PayRequest)) return false;
        PayRequest other = (PayRequest) o;
        return paise == other.paise && card.equals(other.card);
    }
    @Override public int hashCode() { return Objects.hash(card, paise); }
}

final class PayResponse {
    private final int status; private final String body;
    PayResponse(int status, String body) { this.status = status; this.body = body; }
    @Override public String toString() { return "PayResponse[status=" + status + ", body=" + body + "]"; }
}

class ChargeNotAttemptedException extends RuntimeException {
    ChargeNotAttemptedException(String m) { super(m); }
}

class CardNetwork {
    final List<String> charges = new ArrayList<>();
    private int failuresLeft;
    CardNetwork(int scriptedFailures) { this.failuresLeft = scriptedFailures; }
    String charge(String card, long paise) {
        if (failuresLeft-- > 0) throw new ChargeNotAttemptedException("card network unreachable, nothing charged");
        charges.add(card + ":" + paise);
        return "ch_" + charges.size();
    }
}

class IdempotencyStore {
    enum State { IN_PROGRESS, DONE }
    static final class Entry {
        final PayRequest request;
        volatile PayResponse response;                 // read outside the store's lock in pay()
        volatile State state = State.IN_PROGRESS;     // written after response, so DONE implies response is visible
        Entry(PayRequest request) { this.request = request; }
    }
    private final Map<String, Entry> entries = new HashMap<>();   // real systems: table + unique index + TTL

    synchronized Optional<Entry> claim(String key, PayRequest req) {  // empty = caller now owns the key
        Entry existing = entries.putIfAbsent(key, new Entry(req));
        return Optional.ofNullable(existing);
    }
    synchronized void complete(String key, PayResponse resp) {
        Entry e = entries.get(key); e.response = resp; e.state = State.DONE;
    }
    synchronized void release(String key) { entries.remove(key); }
}

class PaymentService {
    private final CardNetwork network; private final IdempotencyStore store;
    PaymentService(CardNetwork network, IdempotencyStore store) { this.network = network; this.store = store; }

    PayResponse pay(String idempotencyKey, PayRequest req) {
        Optional<IdempotencyStore.Entry> seen = store.claim(idempotencyKey, req);
        if (seen.isPresent()) {
            IdempotencyStore.Entry e = seen.get();
            if (!e.request.equals(req)) return new PayResponse(422, "key reused with a different request");
            if (e.state == IdempotencyStore.State.IN_PROGRESS) return new PayResponse(409, "original still processing");
            return e.response;                                     // replay: same answer, no new charge
        }
        try {
            PayResponse resp = new PayResponse(201, network.charge(req.card(), req.paise()));
            store.complete(idempotencyKey, resp);
            return resp;
        } catch (ChargeNotAttemptedException ex) {
            store.release(idempotencyKey);                         // known no-effect failure: allow a retry
            return new PayResponse(503, ex.getMessage());
        }
    }
}

public class Main {
    public static void main(String[] args) {
        CardNetwork network = new CardNetwork(1);
        PaymentService service = new PaymentService(network, new IdempotencyStore());
        PayRequest req = new PayRequest("card-1111", 49_900);

        System.out.println("attempt 1 : " + service.pay("idem-ORD-9", req));
        System.out.println("attempt 2 : " + service.pay("idem-ORD-9", req));
        System.out.println("attempt 3 : " + service.pay("idem-ORD-9", req) + "  <- response was lost, retry");
        System.out.println("misuse    : " + service.pay("idem-ORD-9", new PayRequest("card-1111", 99_900)));
        System.out.println("new order : " + service.pay("idem-ORD-10", req));
        System.out.println("charges on card: " + network.charges);
    }
}
```

```output
attempt 1 : PayResponse[status=503, body=card network unreachable, nothing charged]
attempt 2 : PayResponse[status=201, body=ch_1]
attempt 3 : PayResponse[status=201, body=ch_1]  <- response was lost, retry
misuse    : PayResponse[status=422, body=key reused with a different request]
new order : PayResponse[status=201, body=ch_2]
charges on card: [card-1111:49900, card-1111:49900]
```

Reading the output: attempt 1 fails with `ChargeNotAttemptedException`, a failure known to have charged nothing, so the key is released and attempt 2 performs the charge. Attempt 3 is a retry after a lost response and gets the stored `ch_1` with no new charge. Reusing the key with a different amount is rejected. A different key is a different payment, so the second charge in the list is legitimate (it belongs to `ORD-10`).

### Making it real

- **Atomic claim**: insert the key under a database unique constraint (or `INSERT ... ON CONFLICT DO NOTHING` in PostgreSQL), so two concurrent requests with the same key cannot both win. `putIfAbsent` inside `synchronized` plays this role inside one JVM only.
- **Know what failed**: releasing the key is right only if you are sure nothing was charged. If the downstream call timed out, the charge may have happened; keep the entry in progress and reconcile with the provider (using the key you passed it) instead of releasing.
- **Stuck entries**: a crash between claim and complete leaves an in-progress row. Give entries a lease timeout so a later retry can take over after checking downstream state.
- **Expiry**: delete keys after the documented window with a scheduled job or a TTL index.

> **Interview tip:** When you draw the payment flow, put the idempotency check *before* any side effect and say which component owns the unique constraint. Interviewers often follow up with "what if two retries arrive at the same millisecond?", and "the unique index decides" is the answer they want.

## Diagram

```mermaid
sequenceDiagram
    participant App
    participant PaymentService
    participant IdempotencyStore
    participant CardNetwork
    App->>PaymentService: pay(K, req)
    PaymentService->>IdempotencyStore: claim(K, req)
    IdempotencyStore-->>PaymentService: empty, caller owns K
    PaymentService->>CardNetwork: charge(card, paise)
    CardNetwork-->>PaymentService: ch_1
    PaymentService->>IdempotencyStore: complete(K, 201 ch_1)
    PaymentService--xApp: response lost
    App->>PaymentService: retry pay(K, req)
    PaymentService->>IdempotencyStore: claim(K, req)
    IdempotencyStore-->>PaymentService: entry DONE with 201 ch_1
    PaymentService-->>App: 201 ch_1, no new charge
```

The first response is lost, but the retry carries the same key, so `PaymentService` replays the stored result from `IdempotencyStore` instead of calling `CardNetwork` again; on a failed charge it would call `release(K)` instead of `complete`.

## When to use it and when not to

| Use idempotency keys when | Simpler options suffice when |
|---|---|
| The operation moves money, creates orders, sends messages | The operation is already idempotent (`PUT`, set-to-value) |
| Clients retry automatically, see [Retry Mechanisms](#retry-mechanisms) | A natural unique key exists, such as one payment per order ID |
| The client cannot choose the resource ID itself | The client can `PUT` to a client-generated ID |
| Messages arrive at least once from a queue | Duplicates are harmless, like an approximate page-view counter |

Trade-offs: an extra row and an indexed lookup on every write, stored responses that cost space, and careful design of expiry, leases and concurrency. In exchange, clients and middleware can retry blindly, which makes the rest of the system far simpler and safer.

## Real-world usage

- **Stripe API**: accepts an `Idempotency-Key` header on POST requests, returns the saved result (including errors) for repeats, rejects a reused key with different parameters, and may prune keys once they are at least 24 hours old.
- **Apache Kafka idempotent producer**: with `enable.idempotence=true` (the default since Kafka 3.0), the broker uses a producer ID and per-partition sequence numbers to drop duplicate batches caused by producer retries.
- **Amazon SQS FIFO queues**: a `MessageDeduplicationId` (or content-based deduplication) causes duplicates sent within the 5-minute deduplication interval to be accepted but not delivered again.
- **AWS EC2 API**: `RunInstances` accepts a `ClientToken`, so retrying a launch request does not start a second set of instances.
- **PostgreSQL**: `INSERT ... ON CONFLICT DO NOTHING` (or `DO UPDATE`) with a unique index is the usual way to claim a key or deduplicate an event atomically.
- **HTTP**: conditional requests with `If-Match` and an `ETag` turn an update into "apply only if unchanged", making a repeated `PUT` or `PATCH` harmless.

## In an LLD interview

- **Payment in food delivery, cab booking or BookMyShow**: `PaymentService.pay(idempotencyKey, request)` checks an `IdempotencyStore` before calling the `PaymentGateway`, and the booking is confirmed only once even if the app retries.
- **Splitwise or wallet**: `addExpense` or `topUp` events are deduplicated by event ID, so a double-tap or a redelivered message does not split the same bill twice.
- **Notification service**: each `Notification` has an ID, and the sender records sent IDs so a retried job does not text the user twice.

**What to say:** "Any write that a client or queue may retry needs to be idempotent. Where I can, I make the operation naturally idempotent with a client-chosen ID or a conditional update. Otherwise the client sends an idempotency key generated once per user action, and the service atomically claims it with a unique index, stores the request fingerprint and the final response, and replays that response on repeats. A different payload with the same key is rejected, an in-progress key returns a conflict, and keys expire after a documented window."

Red flags interviewers notice:

- Saying "we'll use exactly-once delivery" as if the network provides it.
- Check-then-insert in two steps with no unique constraint.
- A key generated on the server or regenerated per retry.
- No answer for the crash between performing the side effect and recording it.

## Common mistakes

- **Generating the key on the server**: the server cannot tell a retry from a new request. Fix: the client creates the key once per user action and reuses it.
- **New key on every retry**: `UUID.randomUUID()` inside the retry loop defeats the purpose. Fix: generate it before the loop.
- **Check-then-act without atomicity**: "if key not found then charge" in two steps lets two concurrent retries both charge. Fix: a unique constraint or atomic insert decides the winner.
- **Ignoring the request fingerprint**: accepting the same key with a different amount silently returns the wrong result. Fix: compare and return `422` on mismatch.
- **Stuck in-progress entries**: a crash between claim and complete blocks the key forever. Fix: lease timeouts plus reconciliation with the downstream system.
- **Releasing the key after an ambiguous timeout**: the downstream charge may have succeeded. Fix: release only on failures known to have had no effect.
- **Confusing idempotent with safe**: `DELETE` is idempotent but not safe; `GET` is both. Fix: use the RFC 9110 definitions.

## Interview questions

**Q: What does idempotent mean, and is POST idempotent?**
An operation is idempotent if repeating it leaves the system in the same state as doing it once. `POST` is not idempotent by definition, because each call typically creates a new resource. You can make a specific `POST` endpoint behave idempotently with an idempotency key.

**Q: Who should generate the idempotency key and when?**
The client, once per logical user action, before the first attempt, reusing it on every retry. Generating it per attempt or on the server breaks deduplication, because every request then looks new.

**Q: What should the server return for a duplicate request?**
The same response it returned the first time, including status and body, so the client cannot tell whether its earlier attempt succeeded. If the original is still running, return a conflict and let the client retry. If the payload differs, reject it as a client error.

**Q: How do you handle two identical requests arriving at the same moment?**
Make the claim of the key atomic, usually a database insert guarded by a unique constraint. Only the request whose insert succeeds performs the side effect; the other sees the existing row and gets "in progress" or the stored response.

**Q: How does idempotency relate to at-least-once message delivery?**
Most queues may redeliver a message after a consumer crash or a missed acknowledgement. The consumer must therefore be idempotent, typically by recording processed message IDs in the same transaction as the effect, so a redelivered message has no extra effect.

**Q: How long should idempotency keys be kept?**
At least as long as any client could still retry, which includes offline mobile clients. Many APIs keep them for around a day and then expire them. Document the window so clients know a very late retry may be treated as new.

**Q: Follow-up: the service crashes after charging the card but before saving the response. What happens on retry?**
The key is still in progress, so the retry cannot just replay a stored response. Because the service passed the same key (or a derived one) to the payment provider, it can query or re-send to the provider safely, learn that the charge exists, store that result and return it. Without a downstream key you would need manual reconciliation.

**Q: Follow-up: can you make "add ₹100 to the wallet" idempotent without a separate key table?**
Yes, by turning it into a conditional or keyed write. Either record each top-up as a ledger row with a unique `top_up_id` and derive the balance from the ledger, or use a conditional update such as "set balance to 600 and version to 5 where version is 4". In both cases a repeat is rejected by the database rather than applied twice.

**Q: Is an idempotent operation automatically safe to retry concurrently?**
Not always. Two concurrent `PUT`s with different values are each idempotent, but their order decides the final state, so a delayed retry of an old `PUT` can overwrite a newer one. Conditional requests with `If-Match` and a version, or idempotency keys with fingerprints, close that gap.

## Practice

A wallet service consumes `TopUpEvent(eventId, userId, amount)` messages from a broker with at-least-once delivery. In testing, the consumer sometimes crashes after crediting the wallet but before acknowledging the message, so the broker delivers it again. Design an idempotent consumer so that redelivery never double-credits, and show it with a scripted crash on the first delivery of one event. Treat "credit plus record event ID" as one atomic step, as a database transaction would.

**Hint:** Keep a set of processed event IDs inside the same atomic method that updates the balance, and check it before applying.

<details>
<summary>Show solution</summary>

`Wallet.applyOnce` checks and records the event ID and updates the balance in one synchronized step, standing in for a single database transaction with a unique index on `event_id`. The broker redelivers unacknowledged messages, and the duplicate is detected and acknowledged without changing the balance.

```java
import java.util.*;

final class TopUpEvent {
    private final String eventId, userId; private final long amount;
    TopUpEvent(String eventId, String userId, long amount) {
        this.eventId = eventId; this.userId = userId; this.amount = amount;
    }
    String eventId() { return eventId; }
    String userId() { return userId; }
    long amount() { return amount; }
}

class Wallet {
    private final Map<String, Long> balances = new HashMap<>();
    private final Set<String> processedEventIds = new HashSet<>();

    // One atomic unit: in a database this is one transaction with a unique index on event_id.
    synchronized boolean applyOnce(TopUpEvent e) {
        if (!processedEventIds.add(e.eventId())) return false;    // duplicate
        balances.merge(e.userId(), e.amount(), Long::sum);
        return true;
    }
    synchronized long balance(String userId) { return balances.getOrDefault(userId, 0L); }
}

class Broker {                                                   // at-least-once: redeliver until acked
    private final Deque<TopUpEvent> pending = new ArrayDeque<>();
    void publish(TopUpEvent e) { pending.add(e); }
    TopUpEvent poll() { return pending.peek(); }
    void ack() { pending.poll(); }
    void redeliverLater() { pending.add(pending.poll()); }
}

class TopUpConsumer {
    private final Wallet wallet; private final Set<String> crashOnFirstDelivery;
    TopUpConsumer(Wallet wallet, Set<String> crashOnFirstDelivery) {
        this.wallet = wallet; this.crashOnFirstDelivery = new HashSet<>(crashOnFirstDelivery);
    }
    void drain(Broker broker) {
        TopUpEvent e;
        while ((e = broker.poll()) != null) {
            boolean applied = wallet.applyOnce(e);
            if (crashOnFirstDelivery.remove(e.eventId())) {
                System.out.println(e.eventId() + " applied=" + applied + ", crash before ack -> redelivered");
                broker.redeliverLater();
                continue;
            }
            System.out.println(e.eventId() + " applied=" + applied + (applied ? "" : " (duplicate skipped)") + ", acked");
            broker.ack();
        }
    }
}

public class Main {
    public static void main(String[] args) {
        Wallet wallet = new Wallet();
        Broker broker = new Broker();
        broker.publish(new TopUpEvent("evt-1", "riya", 500));
        broker.publish(new TopUpEvent("evt-2", "riya", 200));
        broker.publish(new TopUpEvent("evt-3", "arun", 100));

        new TopUpConsumer(wallet, Collections.singleton("evt-2")).drain(broker);
        System.out.println("riya balance = " + wallet.balance("riya") + " (expected 700)");
        System.out.println("arun balance = " + wallet.balance("arun"));
    }
}
```

```output
evt-1 applied=true, acked
evt-2 applied=true, crash before ack -> redelivered
evt-3 applied=true, acked
evt-2 applied=false (duplicate skipped), acked
riya balance = 700 (expected 700)
arun balance = 100
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Definition | Doing it twice has the same effect as once |
| Safe vs idempotent | Safe changes nothing; idempotent may change state once (`DELETE`) |
| Naturally idempotent | GET, PUT, DELETE, set-to-value, conditional update |
| Key | Client-generated, one per user action, reused on retries |
| Server states | New -> in progress -> done; replay stored response; release only on known no-effect failure |
| Safety nets | Atomic claim (unique index), request fingerprint, lease, expiry |
| Exactly-once | At-least-once delivery plus idempotent receiver |
| Downstream | Pass the key on, or you only move the duplicate one hop |

## Quiz

```quiz
[
  {"q": "Which operation is idempotent?", "options": ["account.balance += 100", "POST /orders", "PUT /profile/phone with a fixed number", "Send a welcome SMS"], "answer": 2, "why": "Setting a field to a fixed value leaves the same state no matter how many times it runs."},
  {"q": "A client retries a payment with the same idempotency key but a larger amount. What should the server do?", "options": ["Charge the new amount", "Reject the request as a misuse of the key", "Return the old response silently", "Charge the difference"], "answer": 1, "why": "Same key with a different payload signals a client bug and must not be processed or masked."},
  {"q": "Where should the idempotency key be generated?", "options": ["On the client, once per user action, before the first attempt", "On the server for each request", "On the client, freshly for each retry", "By the card network"], "answer": 0, "why": "Only a key created once and reused across attempts lets the server recognise retries."},
  {"q": "Which HTTP method is idempotent but not safe?", "options": ["GET", "POST", "HEAD", "DELETE"], "answer": 3, "why": "DELETE changes state, so it is not safe, but repeating it leaves the same state, so it is idempotent."},
  {"q": "The payment gateway call times out after you claimed the key. What is the safest next step?", "options": ["Release the key so the client can retry", "Keep the key in progress and check with the gateway using the key you sent it", "Charge again immediately", "Delete the order"], "answer": 1, "why": "A timeout is ambiguous; the charge may have happened, so reconcile instead of allowing a fresh charge."}
]
```
