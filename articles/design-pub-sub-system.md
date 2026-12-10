---
title: Design a Pub-Sub System
importance: Medium
minutes: 29
summary: An in-memory message broker with topics as append-only logs, a committed offset per subscriber, at-least-once delivery with acks, timeouts, backoff and a dead-letter topic, per-topic ordering, and bounded backlogs that push back on publishers.
---

> **In one line:** A pub-sub system is an append-only log per topic plus one cursor per subscriber, and the interview is about what moves that cursor: only an ack, never a delivery, which is what makes delivery at-least-once, ordering per topic, and backpressure a simple comparison between the log's end and the slowest cursor.

> **Analogy:** Picture a newspaper archive with one bookmark per reader. The printing press only ever adds pages at the end, each reader works through the pages in order, and a reader moves their bookmark only after they have actually read a page. If someone falls asleep mid-page, the librarian taps them later and they read it again. Where the analogy breaks: the archive here has a fixed number of shelves, so when the slowest reader falls too far behind, the press has to stop printing.

"Design a publish-subscribe system. Publishers send messages to topics, subscribers receive every message on the topics they subscribe to. Make it reliable." The shape of the problem is **a log, cursors and a delivery loop**. Publishers never know who is listening, and subscribers never know who published. Everything interesting lives in the broker between them: how a message is numbered, when a subscriber's position advances, what happens when a subscriber fails or never answers, and what happens when publishers are faster than the slowest subscriber. A design that stores "a queue per subscriber" and removes a message when it is sent passes the happy path and fails all four of those questions.

## Requirements

### Clarifying questions

1. **Does every subscriber get every message?** Yes, fan-out: each subscription receives the whole topic. Sharing work across several consumers (consumer groups) is a follow-up.
2. **Delivery guarantee?** At-least-once. A message is redelivered until it is acknowledged, so subscribers must tolerate duplicates. Exactly-once is out of scope.
3. **Ordering?** Per topic, every subscriber sees messages in publish order. No ordering across topics.
4. **What if a subscriber fails on a message?** It can nack (or throw), and the broker retries with exponential backoff, up to 3 attempts. Then the message goes to a dead-letter topic and the subscriber moves on.
5. **What if a subscriber never answers?** An ack timeout (4 seconds here) counts as a failed attempt and triggers redelivery.
6. **Where does a new subscriber start?** At the end of the topic: it receives messages published after it subscribed. Replay from the beginning is a follow-up.
7. **What if publishers are faster than subscribers?** Each topic has a capacity: the number of messages the slowest subscriber has not yet acknowledged. Beyond it, publish is rejected (or blocks with a timeout).
8. **Push or pull?** The broker pushes from a dispatch loop; the concurrency demo shows the same ideas with pull.

> **Interview tip:** Say "at-least-once, so consumers must be idempotent" as soon as you state the guarantee. It shows you know that the broker's half of reliability is redelivery and the consumer's half is deduplication.

### Functional

- Create topics; subscribe a subscriber to a topic.
- Publish a message; the broker assigns a per-topic offset.
- Deliver messages to each subscription in offset order, one in flight at a time.
- Advance a subscription's committed offset only on ack; ignore late or duplicate acks.
- Retry on nack, exception or ack timeout with a pluggable retry policy; dead-letter after the last attempt.
- Reject publishes when a topic's backlog reaches capacity; trim messages every subscriber has acknowledged.

### Non-functional

- **No message lost** once published and before every current subscriber acks it.
- **Ordering:** per topic, per subscription.
- **Isolation:** a slow or failing subscriber delays only itself, except through the shared backlog limit.
- **Thread-safety:** many publishers and the dispatcher run concurrently; offsets are unique and gapless.
- **Bounded memory:** the backlog per topic is capped.
- **Testability:** time comes from an injected `Clock`, so timeouts and backoff are deterministic.

### Out of scope

Persistence to disk, replication, networking and wire protocols, authentication, message schemas, exactly-once delivery, and wildcards in topic names.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Message` | Immutable published message with its topic and offset | fields only |
| `Topic` | Append-only log with a base offset, its subscriptions, capacity check and trimming | `append`, `at`, `endOffset`, `trim` |
| `Subscription` | One subscriber's position in one topic: committed offset, in-flight message, attempts, due time | fields only |
| `Subscriber` | Callback interface implemented by consumers | `id`, `onMessage` |
| `Delivery` | One attempt to deliver a message; the handle a subscriber uses to answer | `ack`, `nack` |
| `Broker` | Owns topics and subscriptions; publishes, dispatches, handles acks, nacks, timeouts and dead letters | `createTopic`, `subscribe`, `publish`, `dispatch`, `ack`, `nack` |
| `RetryPolicy`, `ExponentialBackoff` | Decide how many attempts and how long to wait before each | `maxAttempts`, `delayBefore` |
| `BackpressureException` | Signals a full topic to the publisher | - |

**Relationships.** `Broker` **composes** its topics and the dead-letter topic; they live and die with it. `Topic` **composes** its messages and keeps an **association** with its subscriptions, which it reads to find the slowest cursor. `Subscription` has an **association** with one `Topic` and one `Subscriber`; the subscriber is **aggregated**, because it is application code that exists independently of the broker. `Delivery` holds an association back to the `Broker`, so a subscriber can ack without knowing anything else about it. `ExponentialBackoff` **realizes** `RetryPolicy`, which the broker depends on through the interface.

## Class diagram

```mermaid
classDiagram
    class Message {
        +String topic
        +long offset
        +String key
        +String payload
    }
    class Topic {
        +String name
        -int capacity
        -List~Message~ log
        -long baseOffset
        +append(String key, String payload) Message
        +at(long offset) Message
        +endOffset() long
        +trim()
    }
    class Subscription {
        +long committed
        +Message inFlight
        +int attempts
        +Instant dueAt
    }
    class Subscriber {
        <<interface>>
        +id() String
        +onMessage(Delivery d)
    }
    class Delivery {
        +Message message
        +int attempt
        +ack()
        +nack(String reason)
    }
    class Broker {
        -Clock clock
        -RetryPolicy retry
        -Duration ackTimeout
        -Topic deadLetters
        +createTopic(String name, int capacity)
        +subscribe(String topicName, Subscriber s)
        +publish(String topicName, String key, String payload) long
        +dispatch()
        +ack(Subscription s, long offset)
        +nack(Subscription s, long offset, String reason)
    }
    class RetryPolicy {
        <<interface>>
        +maxAttempts() int
        +delayBefore(int attempt) Duration
    }
    class ExponentialBackoff
    class BackpressureException
    Broker *-- Topic
    Broker --> Subscription
    Broker --> RetryPolicy
    RetryPolicy <|.. ExponentialBackoff
    Topic *-- Message
    Topic --> Subscription : slowest cursor
    Subscription --> Topic
    Subscription o-- Subscriber
    Subscription --> Message : inFlight
    Broker ..> Delivery : creates
    Delivery --> Message
    Subscriber ..> Delivery : acks via
    Topic ..> BackpressureException : throws
```

## Patterns and why

**Observer, in `Subscriber` and `Broker.dispatch`.** Subscribers register interest and are called back with new messages; publishers never hold references to them. Unlike the textbook in-process Observer, notification is asynchronous and acknowledged, so a failing observer cannot break the subject or the other observers. See [Observer](#observer).

**Mediator, in `Broker`.** Publishers and subscribers talk only to the broker, which owns every rule about numbering, retries and capacity. Adding a subscriber or a publisher changes neither side. Because all coordination is in one class, the critical sections are in one place too, which is what makes the threading story short. See [Mediator](#mediator).

**Strategy, in `RetryPolicy`.** Whether to retry immediately, with a fixed delay, or with exponential backoff, and how many times, is a policy that differs per deployment. The broker asks the policy and never hard-codes delays, so a new policy is a new class (**Open/Closed Principle**), and tests can pass a policy with tiny delays. See [Strategy](#strategy) and [Retry Mechanisms](#retry-mechanisms).

**Log plus cursor instead of per-subscriber queues.** Not a GoF pattern, but the central design choice. One shared log per topic means one copy of each message regardless of the number of subscribers; each subscription is just a `long`. Ack moves the cursor, redelivery reads the same offset again, and replay is setting the cursor back.

**Deliberately not used: a queue per subscriber that removes on send.** It looks simpler, but a crash between "removed" and "processed" loses the message, redelivery needs a second data structure, and memory grows with the number of subscribers. Removing on ack instead brings you back to a cursor anyway.

> **Key insight:** Only an ack moves the committed offset. Sending a message changes nothing durable; it only sets `inFlight` and a due time. Every reliability property follows from that one rule: lost acks cause redelivery, nacks cause retries, ordering holds because the cursor cannot skip, and the backlog is simply `endOffset - slowest committed`.

## Key flow

```mermaid
sequenceDiagram
    participant Pub as Publisher
    participant B as Broker
    participant T as Topic orders
    participant S as Subscription email
    participant Sub as Subscriber email
    Pub->>B: publish("orders", "o-2")
    B->>T: append, check backlog
    T-->>B: offset 1
    B->>S: dispatch sets inFlight to offset 1, attempt 1, due in 4s
    B->>Sub: onMessage(delivery)
    Sub->>B: nack("smtp down")
    B->>S: dueAt = now + backoff(2s)
    B->>Sub: after 2s, onMessage(attempt 2)
    Sub->>B: ack(1)
    B->>S: committed = 2, inFlight = null
    B->>T: trim messages every subscription has acked
```

The publish returns as soon as the message is in the log; delivery is separate. Dispatch decides under the broker's lock what to deliver and then calls subscribers **outside** the lock, so a slow handler cannot freeze publishing or acks. (Handlers still run one after another on the dispatching thread here; a production broker gives each subscription its own executor so a slow handler does not delay the others.) The nack does not move the cursor; it only reschedules. The ack moves it by exactly one, and only if it matches the in-flight offset, so a late ack from an earlier attempt cannot skip a message.

## Code

One file. Three subscribers on `orders` show the three failure modes: `email` nacks once, `analytics` processes a message but its ack is lost (so it sees a duplicate and deduplicates it), and `billing` cannot parse a poison message, which is retried with backoff and then dead-lettered. A second topic, `clicks`, has capacity 3 and a paused subscriber, so the fourth publish is rejected until the subscriber catches up. Time is a manual clock advanced one second per dispatch round.

```java
import java.time.*;
import java.util.*;

// ---- Model ----
final class Message {
    final String topic; final long offset; final String key; final String payload;
    Message(String topic, long offset, String key, String payload) {
        this.topic = topic; this.offset = offset; this.key = key; this.payload = payload;
    }
    public String toString() { return topic + "#" + offset + " " + payload; }
}

final class Delivery {
    final Message message; final int attempt;
    private final Broker broker; private final Subscription subscription;
    Delivery(Message m, int attempt, Broker broker, Subscription s) {
        this.message = m; this.attempt = attempt; this.broker = broker; this.subscription = s;
    }
    void ack() { broker.ack(subscription, message.offset); }
    void nack(String reason) { broker.nack(subscription, message.offset, reason); }
}

interface Subscriber { String id(); void onMessage(Delivery d); }

class BackpressureException extends RuntimeException {
    BackpressureException(String msg) { super(msg); }
}

// ---- Strategy: when to retry ----
interface RetryPolicy { int maxAttempts(); Duration delayBefore(int attempt); }

class ExponentialBackoff implements RetryPolicy {
    private final Duration base; private final int maxAttempts;
    ExponentialBackoff(Duration base, int maxAttempts) { this.base = base; this.maxAttempts = maxAttempts; }
    public int maxAttempts() { return maxAttempts; }
    public Duration delayBefore(int attempt) { return base.multipliedBy(1L << (attempt - 2)); }  // 2nd: base, 3rd: 2x
}

// ---- Topic: append-only log with offsets ----
class Topic {
    final String name;
    private final int capacity;                      // max messages not yet acked by the slowest subscriber
    private final List<Message> log = new ArrayList<>();
    private long baseOffset;                         // offset of log.get(0); older messages are trimmed
    private final List<Subscription> subscriptions = new ArrayList<>();
    private final boolean retainAll;                 // true for dead letters: kept for inspection and replay
    Topic(String name, int capacity) { this(name, capacity, false); }
    Topic(String name, int capacity, boolean retainAll) { this.name = name; this.capacity = capacity; this.retainAll = retainAll; }

    synchronized Message append(String key, String payload) {
        if (endOffset() - minCommitted() >= capacity)
            throw new BackpressureException(name + " backlog full (" + capacity + ")");
        Message m = new Message(name, endOffset(), key, payload);
        log.add(m);
        trim();
        return m;
    }
    synchronized long endOffset() { return baseOffset + log.size(); }
    synchronized Message at(long offset) { return log.get((int) (offset - baseOffset)); }
    synchronized void attach(Subscription s) { subscriptions.add(s); }
    synchronized void trim() {                       // drop what every subscriber has acked
        if (retainAll) return;
        long keepFrom = minCommitted();
        while (baseOffset < keepFrom) { log.remove(0); baseOffset++; }
    }
    private long minCommitted() {
        long min = endOffset();
        for (Subscription s : subscriptions) min = Math.min(min, s.committed);
        return min;
    }
}

class Subscription {
    final Topic topic; final Subscriber subscriber;
    volatile long committed;                                // next offset to deliver; all below are acked
    Message inFlight;                                // at most one: keeps per-topic order
    int attempts;
    String lastError = "ack timeout";                // reason recorded with a dead letter
    Instant dueAt;                                   // redeliver at this time if not acked
    Subscription(Topic topic, Subscriber subscriber, long from) {
        this.topic = topic; this.subscriber = subscriber; this.committed = from;
    }
}

// ---- Broker: Mediator between publishers and subscribers ----
class Broker {
    private final Clock clock;
    private final RetryPolicy retry;
    private final Duration ackTimeout;
    private final Map<String, Topic> topics = new LinkedHashMap<>();
    private final List<Subscription> subscriptions = new ArrayList<>();
    private final Topic deadLetters = new Topic("dead-letters", Integer.MAX_VALUE, true);

    Broker(Clock clock, RetryPolicy retry, Duration ackTimeout) {
        this.clock = clock; this.retry = retry; this.ackTimeout = ackTimeout;
    }
    synchronized void createTopic(String name, int capacity) { topics.put(name, new Topic(name, capacity)); }
    synchronized void subscribe(String topicName, Subscriber s) {
        Topic t = topics.get(topicName);
        Subscription sub = new Subscription(t, s, t.endOffset());   // new subscribers get new messages
        t.attach(sub);
        subscriptions.add(sub);
    }
    long publish(String topicName, String key, String payload) {
        Topic t;
        synchronized (this) { t = topics.get(topicName); }
        return t.append(key, payload).offset;       // may throw BackpressureException
    }

    synchronized void ack(Subscription s, long offset) {
        if (s.inFlight == null || s.inFlight.offset != offset) return;   // late or duplicate ack: ignore
        advance(s);
    }
    synchronized void nack(Subscription s, long offset, String reason) {
        if (s.inFlight == null || s.inFlight.offset != offset) return;
        if (s.attempts < retry.maxAttempts()) s.dueAt = clock.instant().plus(retry.delayBefore(s.attempts + 1));
        else s.dueAt = clock.instant();              // out of attempts: dead-letter on next dispatch
        s.lastError = reason;
        System.out.println("    " + s.subscriber.id() + " nack " + s.inFlight + ": " + reason);
    }
    private void advance(Subscription s) {
        s.committed++; s.inFlight = null; s.attempts = 0; s.lastError = "ack timeout";
        s.topic.trim();
    }

    // One round: decide deliveries under the lock, call handlers outside it.
    void dispatch() {
        List<Object[]> work = new ArrayList<>();
        synchronized (this) {
            Instant now = clock.instant();
            for (Subscription s : subscriptions) {
                if (s.inFlight != null) {
                    if (now.isBefore(s.dueAt)) continue;                  // still waiting for ack
                    if (s.attempts >= retry.maxAttempts()) {
                        deadLetters.append(s.subscriber.id(), s.inFlight + " after " + s.attempts + " attempts: " + s.lastError);
                        System.out.println("    " + s.subscriber.id() + " gives up on " + s.inFlight + " -> dead-letters");
                        advance(s);
                    }
                }
                if (s.inFlight == null) {
                    if (s.committed >= s.topic.endOffset()) continue;       // nothing new
                    s.inFlight = s.topic.at(s.committed);
                    s.attempts = 0;
                }
                s.attempts++;
                s.dueAt = now.plus(ackTimeout);
                work.add(new Object[] {s, new Delivery(s.inFlight, s.attempts, this, s)});
            }
        }
        for (Object[] w : work) {
            Subscription s = (Subscription) w[0];
            Delivery d = (Delivery) w[1];
            try { s.subscriber.onMessage(d); }
            catch (RuntimeException ex) { d.nack(ex.getMessage()); }       // a throwing handler is a nack
        }
    }
    synchronized long deadLetterCount() { return deadLetters.endOffset(); }
}

// ---- Test doubles ----
class ManualClock extends Clock {
    private Instant now;
    ManualClock(Instant start) { now = start; }
    void advance(Duration d) { now = now.plus(d); }
    public Instant instant() { return now; }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
}

class DemoSubscriber implements Subscriber {
    private final String id;
    final List<Long> processed = new ArrayList<>();
    private final Set<Long> seen = new HashSet<>();  // idempotent consumer: dedupe by offset
    String failOnPayload; long nackOnceAt = -1; long loseAckOnceAt = -1; boolean paused;
    DemoSubscriber(String id) { this.id = id; }
    public String id() { return id; }
    public void onMessage(Delivery d) {
        Message m = d.message;
        String head = "    " + id + " <- " + m + " (attempt " + d.attempt + ")";
        if (paused) { System.out.println(head + " paused, no ack"); return; }
        if (m.payload.equals(failOnPayload)) { System.out.println(head); throw new IllegalArgumentException("cannot parse"); }
        if (m.offset == nackOnceAt) { nackOnceAt = -1; System.out.println(head); d.nack("smtp down"); return; }
        if (!seen.add(m.offset)) { System.out.println(head + " duplicate, ack only"); d.ack(); return; }
        processed.add(m.offset);
        if (m.offset == loseAckOnceAt) { loseAckOnceAt = -1; System.out.println(head + " processed, ack lost"); return; }
        System.out.println(head + " processed");
        d.ack();
    }
}

public class Main {
    static ManualClock clock = new ManualClock(Instant.parse("2026-03-01T09:00:00Z"));
    static Instant start = clock.instant();

    static void tick(Broker broker, int seconds) {
        for (int i = 0; i < seconds; i++) {
            System.out.println("  t=" + Duration.between(start, clock.instant()).getSeconds() + "s");
            broker.dispatch();
            clock.advance(Duration.ofSeconds(1));
        }
    }

    public static void main(String[] args) {
        Broker broker = new Broker(clock, new ExponentialBackoff(Duration.ofSeconds(2), 3), Duration.ofSeconds(4));
        broker.createTopic("orders", 10);
        broker.createTopic("clicks", 3);
        DemoSubscriber billing = new DemoSubscriber("billing");
        billing.failOnPayload = "corrupt";
        DemoSubscriber email = new DemoSubscriber("email");
        email.nackOnceAt = 1;
        DemoSubscriber analytics = new DemoSubscriber("analytics");
        analytics.loseAckOnceAt = 0;
        broker.subscribe("orders", billing);
        broker.subscribe("orders", email);
        broker.subscribe("orders", analytics);

        System.out.println("== orders: retries, lost ack, poison message ==");
        for (String p : new String[] {"o-1", "o-2", "corrupt", "o-4"}) broker.publish("orders", p, p);
        tick(broker, 11);

        System.out.println("== clicks: backpressure ==");
        DemoSubscriber counter = new DemoSubscriber("counter");
        counter.paused = true;
        broker.subscribe("clicks", counter);
        for (String p : new String[] {"c-1", "c-2", "c-3", "c-4"}) {
            try { System.out.println("  publish " + p + " -> offset " + broker.publish("clicks", p, p)); }
            catch (BackpressureException ex) { System.out.println("  publish " + p + " rejected: " + ex.getMessage()); }
        }
        tick(broker, 1);
        counter.paused = false;
        clock.advance(Duration.ofSeconds(4));                // ack timeout expires, c-1 is redelivered
        tick(broker, 2);
        System.out.println("  publish c-4 -> offset " + broker.publish("clicks", "c-4", "c-4"));

        System.out.println("== summary ==");
        System.out.println("billing   processed " + billing.processed);
        System.out.println("email     processed " + email.processed);
        System.out.println("analytics processed " + analytics.processed);
        System.out.println("counter   processed " + counter.processed);
        System.out.println("dead letters: " + broker.deadLetterCount());
    }
}
```

```output
== orders: retries, lost ack, poison message ==
  t=0s
    billing <- orders#0 o-1 (attempt 1) processed
    email <- orders#0 o-1 (attempt 1) processed
    analytics <- orders#0 o-1 (attempt 1) processed, ack lost
  t=1s
    billing <- orders#1 o-2 (attempt 1) processed
    email <- orders#1 o-2 (attempt 1)
    email nack orders#1 o-2: smtp down
  t=2s
    billing <- orders#2 corrupt (attempt 1)
    billing nack orders#2 corrupt: cannot parse
  t=3s
    email <- orders#1 o-2 (attempt 2) processed
  t=4s
    billing <- orders#2 corrupt (attempt 2)
    billing nack orders#2 corrupt: cannot parse
    email <- orders#2 corrupt (attempt 1) processed
    analytics <- orders#0 o-1 (attempt 2) duplicate, ack only
  t=5s
    email <- orders#3 o-4 (attempt 1) processed
    analytics <- orders#1 o-2 (attempt 1) processed
  t=6s
    analytics <- orders#2 corrupt (attempt 1) processed
  t=7s
    analytics <- orders#3 o-4 (attempt 1) processed
  t=8s
    billing <- orders#2 corrupt (attempt 3)
    billing nack orders#2 corrupt: cannot parse
  t=9s
    billing gives up on orders#2 corrupt -> dead-letters
    billing <- orders#3 o-4 (attempt 1) processed
  t=10s
== clicks: backpressure ==
  publish c-1 -> offset 0
  publish c-2 -> offset 1
  publish c-3 -> offset 2
  publish c-4 rejected: clicks backlog full (3)
  t=11s
    counter <- clicks#0 c-1 (attempt 1) paused, no ack
  t=16s
    counter <- clicks#0 c-1 (attempt 2) processed
  t=17s
    counter <- clicks#1 c-2 (attempt 1) processed
  publish c-4 -> offset 3
== summary ==
billing   processed [0, 1, 3]
email     processed [0, 1, 2, 3]
analytics processed [0, 1, 2, 3]
counter   processed [0, 1]
dead letters: 1
```

Read the timeline per subscriber. `email` nacks offset 1 at t=1s and gets it again at t=3s (backoff 2s); offsets 2 and 3 wait behind it, so order holds. `analytics` processed offset 0 but the ack was lost; the 4-second timeout redelivers it at t=4s, and the subscriber recognises the offset and only acks. `billing` fails on `corrupt` at t=2s, 4s and 8s (backoff 2s, then 4s), gives up at t=9s, dead-letters it, and only then receives `o-4`: one poison message stalls one subscriber, never the others. On `clicks`, the fourth publish is rejected while the paused subscriber holds three unacknowledged messages, and succeeds once two are acked.

> **Watch out:** Do not call subscriber code while holding the broker's lock. A handler that blocks, or that publishes back into the broker from another thread, would freeze or deadlock every topic. `dispatch` builds a list of deliveries under the lock and runs the handlers after releasing it.

## Concurrency and edge cases

The contention points are the topic's tail and the cursors. Offsets must be unique and gapless even when publishers race, and the backpressure check must compare the tail and the slowest cursor atomically, or two publishers can both see "one slot left" and both append. In the main program the `Topic` methods are `synchronized`, and `Broker` always takes its own lock before a topic's (never the reverse), which rules out lock-order deadlock. `committed` is `volatile` because the topic reads it while the broker writes it.

The demo uses a pull model to put real threads on both sides: 4 publishers append 500 messages each to one topic with capacity 32 and block (with a timeout) when it is full; 3 subscriber threads each poll their own cursor, and each loses 5% of its acks, chosen by a seeded `Random`, so it gets those messages again and must deduplicate. One `ReentrantLock` with two conditions guards the log and all cursors: publishers wait on `notFull`, subscribers on `notEmpty`, the classic [Producer-Consumer](#producer-consumer-problem) structure with a log instead of a queue. The demo keeps the whole log so it can compare; the main program trims.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.*;

// A topic shared by many publisher threads and many consumer threads.
// One lock guards offset assignment, the log and every subscriber's committed offset.
class ConcurrentTopic {
    private final int capacity;
    private final List<String> log = new ArrayList<>();
    private final long[] committed;                      // per subscriber: next offset to read
    private final ReentrantLock lock = new ReentrantLock();
    private final Condition notFull = lock.newCondition();
    private final Condition notEmpty = lock.newCondition();
    private final AtomicInteger maxBacklog = new AtomicInteger();

    ConcurrentTopic(int capacity, int subscribers) { this.capacity = capacity; this.committed = new long[subscribers]; }

    private long slowest() { long m = Long.MAX_VALUE; for (long c : committed) m = Math.min(m, c); return m; }

    long publish(String payload) throws InterruptedException {
        lock.lock();
        try {
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            while (log.size() - slowest() >= capacity) {            // backpressure: wait for the slowest
                long left = deadline - System.nanoTime();
                if (left <= 0) throw new IllegalStateException("publish timed out");
                notFull.awaitNanos(left);
            }
            log.add(payload);                                       // offset = position, assigned under the lock
            maxBacklog.accumulateAndGet((int) (log.size() - slowest()), Math::max);
            notEmpty.signalAll();
            return log.size() - 1;
        } finally { lock.unlock(); }
    }

    // Returns the message at the subscriber's committed offset, or null at the end of the stream.
    String poll(int sub, long expectedTotal) throws InterruptedException {
        lock.lock();
        try {
            while (committed[sub] >= log.size()) {
                if (committed[sub] >= expectedTotal) return null;
                if (!notEmpty.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("poll timed out");
            }
            return committed[sub] + ":" + log.get((int) committed[sub]);
        } finally { lock.unlock(); }
    }

    void ack(int sub, long offset) {
        lock.lock();
        try {
            if (offset == committed[sub]) { committed[sub]++; notFull.signalAll(); }   // stale acks are ignored
        } finally { lock.unlock(); }
    }
    int maxBacklog() { return maxBacklog.get(); }
    List<String> snapshot() { lock.lock(); try { return new ArrayList<>(log); } finally { lock.unlock(); } }
}

public class Main {
    static final int PUBLISHERS = 4, PER_PUBLISHER = 500, CONSUMERS = 3, CAPACITY = 32;
    static final int TOTAL = PUBLISHERS * PER_PUBLISHER;

    public static void main(String[] args) throws Exception {
        ConcurrentTopic topic = new ConcurrentTopic(CAPACITY, CONSUMERS);
        List<List<String>> received = new ArrayList<>();
        int[] redelivered = new int[CONSUMERS];
        ExecutorService pool = Executors.newFixedThreadPool(PUBLISHERS + CONSUMERS);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<?>> futures = new ArrayList<>();

        for (int c = 0; c < CONSUMERS; c++) {
            List<String> mine = new ArrayList<>();
            received.add(mine);
            int sub = c;
            futures.add(pool.submit(() -> {
                Random random = new Random(42 + sub);              // seeded: which acks get "lost" is fixed
                Set<Long> seen = new HashSet<>();
                start.await();
                for (String m = topic.poll(sub, TOTAL); m != null; m = topic.poll(sub, TOTAL)) {
                    long offset = Long.parseLong(m.substring(0, m.indexOf(':')));
                    if (seen.add(offset)) mine.add(m.substring(m.indexOf(':') + 1));
                    else redelivered[sub]++;                         // at-least-once: dedupe by offset
                    if (random.nextInt(100) < 5) continue;           // 5%: ack lost, same message comes back
                    topic.ack(sub, offset);
                }
                return null;
            }));
        }
        for (int p = 0; p < PUBLISHERS; p++) {
            String name = "P" + p;
            futures.add(pool.submit(() -> {
                start.await();
                for (int i = 0; i < PER_PUBLISHER; i++) topic.publish(name + "-" + i);
                return null;
            }));
        }
        start.countDown();
        for (Future<?> f : futures) f.get(10, TimeUnit.SECONDS);
        pool.shutdown();

        List<String> log = topic.snapshot();
        System.out.println(PUBLISHERS + " publishers x " + PER_PUBLISHER + ", " + CONSUMERS + " subscribers, capacity " + CAPACITY);
        System.out.println("  messages in log:        " + log.size());
        System.out.println("  backlog within limit:   " + (topic.maxBacklog() <= CAPACITY));
        for (int c = 0; c < CONSUMERS; c++) {
            System.out.println("  subscriber " + c + ": got " + received.get(c).size()
                    + ", same order as log " + received.get(c).equals(log)
                    + ", redeliveries deduped " + redelivered[c]);
        }
        System.out.println("  per-publisher order kept: " + perPublisherOrdered(log));
    }

    static boolean perPublisherOrdered(List<String> log) {
        Map<String, Integer> next = new HashMap<>();
        for (String m : log) {
            String pub = m.substring(0, m.indexOf('-'));
            int seq = Integer.parseInt(m.substring(m.indexOf('-') + 1));
            Integer expected = next.get(pub);
            if (seq != (expected == null ? 0 : expected)) return false;
            next.put(pub, seq + 1);
        }
        return true;
    }
}
```

```output
4 publishers x 500, 3 subscribers, capacity 32
  messages in log:        2000
  backlog within limit:   true
  subscriber 0: got 2000, same order as log true, redeliveries deduped 100
  subscriber 1: got 2000, same order as log true, redeliveries deduped 110
  subscriber 2: got 2000, same order as log true, redeliveries deduped 104
  per-publisher order kept: true
```

Every subscriber receives all 2,000 messages in exactly the order of the log, which is the per-topic ordering guarantee. Each publisher's messages stay in its own order, because each publisher appends sequentially under the lock. The redelivery counts are stable across runs because each subscriber's random stream depends only on its own sequence of polls, not on thread timing. The interleaving of publishers in the log differs from run to run, and that is fine: the guarantee is that all subscribers agree on it.

Edge cases to mention:

- **Lost ack:** the timeout redelivers; the subscriber dedupes by offset (or by a message id). See [Idempotency](#idempotency).
- **Late ack for an old attempt:** ignored unless it matches the in-flight offset.
- **Poison message:** bounded attempts, then dead-letter and advance; otherwise one bad message blocks the subscription forever.
- **Subscriber that throws:** treated as a nack, so a bug in a handler is just another retry.
- **No subscribers on a topic:** the backlog is zero and messages are trimmed at once. Say whether that is acceptable or whether the topic should retain for a time window.
- **Slow subscriber:** it holds back trimming and eventually causes backpressure for everyone on that topic. Options: larger capacity, disconnect the laggard, or let it skip to the latest (losing messages, by choice).
- **Duplicate publish after a publisher retry:** the log will contain it twice. Fix with a producer id and sequence number checked at append time.
- **Unsubscribe mid-flight:** remove the subscription under the broker's lock and trim, so its cursor no longer holds the backlog.

## Follow-ups interviewers ask

**1. "Let several workers share one subscription (consumer groups)."** Split a topic into partitions by key and assign each partition to one member of the group; the committed offset lives per partition in the group. `Topic` gains partitions; `Subscriber`, `RetryPolicy` and the dispatch rules do not change. The Practice section builds it.

**2. "Use a fixed delay instead of exponential backoff."** One new `RetryPolicy`; the broker does not change.

```java
class FixedDelay implements RetryPolicy {
    private final Duration delay; private final int maxAttempts;
    FixedDelay(Duration delay, int maxAttempts) { this.delay = delay; this.maxAttempts = maxAttempts; }
    public int maxAttempts() { return maxAttempts; }
    public Duration delayBefore(int attempt) { return delay; }
}
```

**3. "Let a new subscriber replay history."** `subscribe` takes a starting offset (earliest retained, latest, or a timestamp lookup). Retention must then be by time or size, not only by "everyone acked", or there is no history to replay. `Subscription` and delivery do not change.

**4. "Increase throughput; one in-flight message per subscriber is slow."** Allow a window of N in-flight messages with cumulative acks (ack offset k means everything up to k is done). Ordering of *processing* is then up to the subscriber, which is why ordered systems process each partition sequentially and get parallelism from more partitions.

**5. "Filter messages per subscriber."** A predicate on `Subscription`; non-matching messages are auto-acked during dispatch, so the cursor still advances in order.

**6. "Survive a broker restart."** Append each message to a file before acknowledging the publish, and persist committed offsets periodically. On restart, reload the log and resume from the stored offsets; some messages are redelivered, which at-least-once already allows.

**7. "Block publishers instead of rejecting them."** Wait on a condition until the backlog drops, with a timeout, as the concurrency demo does. The choice between reject and block is itself a policy worth making pluggable.

## Common mistakes

- **Removing the message when it is sent.** A crash before processing loses it. Fix: move the cursor only on ack.
- **Promising exactly-once.** Retries over an unreliable channel cannot guarantee it without consumer cooperation. Fix: at-least-once plus idempotent consumers.
- **Unlimited retries.** One poison message blocks a subscription forever. Fix: bounded attempts and a dead-letter topic.
- **Unbounded topics.** A dead subscriber grows memory until the broker falls over. Fix: a capacity measured against the slowest cursor, and a stated overflow policy.
- **Calling handlers while holding the broker lock.** One slow handler stalls everything. Fix: decide under the lock, deliver outside it.
- **Delivering several messages in parallel to one subscriber and calling it ordered.** Retries reorder them. Fix: one in flight per ordered stream, or partition by key.
- **A copy of each message per subscriber.** Memory multiplies with fan-out. Fix: one log per topic, one `long` per subscriber.

## Interview questions

**Q: What exactly moves a subscriber's position forward?**
Only an ack for the message currently in flight. A delivery only marks the message as in flight and sets a due time. If the ack never comes, the due time passes and the same offset is delivered again.

**Q: How does your design guarantee ordering per topic?**
Offsets are assigned under the topic's lock, so the log has one order. Each subscription has at most one message in flight and advances by one on ack, so it cannot see offset 5 before offset 4 is acknowledged or dead-lettered. Retries resend the same offset instead of appending it again.

**Q: Why at-least-once rather than at-most-once?**
At-most-once loses messages whenever a subscriber crashes mid-processing, which most business events cannot tolerate. At-least-once never loses a message whose publish succeeded, but may duplicate, and duplicates are cheap to handle with an idempotency check on the message id or offset.

**Q: How is backpressure measured?**
As the topic's end offset minus the slowest subscription's committed offset: the number of messages someone still needs. When it reaches capacity, publish is rejected or waits. Measuring against the slowest cursor is what lets the topic trim everything below it safely.

**Q: What is a dead-letter topic for?**
It holds messages that failed every attempt, with the subscriber and the reason, so they can be inspected and replayed after a fix. Without it, you either block the subscription forever or silently drop the message.

**Q: Follow-up: the subscriber processed the message, but the ack was lost. What happens?**
The ack timeout expires and the broker redelivers the same offset. The subscriber sees an offset it already processed and only acks. Without that check, the side effect (an email, a charge) happens twice.

**Q: Follow-up: two publishers publish at the same instant. Can they get the same offset?**
No. Offset assignment, the capacity check and the append happen in one critical section on the topic. Without the lock, both could read the same end offset, or both could pass the capacity check for the last slot.

**Q: Follow-up: one subscriber is very slow. How does it affect the others?**
It does not delay their deliveries, because each subscription has its own cursor and handlers run outside the broker's lock (in production, on a per-subscription executor). It does hold back trimming, so eventually the topic fills and publishers feel backpressure. Then you raise capacity, disconnect the laggard, or let it skip ahead by choice.

**Q: Follow-up: how would you scale consumption of one subscription across several machines?**
Partition the topic by key and give each partition to exactly one member of a consumer group, with offsets per partition. Order holds per key, which is usually what the business needs, and throughput scales with the number of partitions.

## Practice

Add **partitions and consumer groups**. A topic has N partitions; a message goes to `floorMod(key.hashCode(), N)`, so all messages with the same key land in one partition in publish order. A consumer group shares one committed offset per partition; members join and leave, and partitions are reassigned round-robin. After a member leaves, the remaining members must continue from the committed offsets, losing and repeating nothing.

**Hint:** Keep the committed offsets in the group, not in the members. A rebalance then only changes the partition-to-member map.

<details>
<summary>Show solution</summary>

`PartitionedTopic` routes by key hash, so `alice`, `bob` and `dave` each stay in one partition and their events stay in order. `ConsumerGroup` stores offsets per partition and an owner map; `rebalance` rebuilds only the owner map. When `m2` leaves after reading `bob:created`, `m1` takes over partition 1 and continues with `bob:paid`, because the offset belongs to the group.

```java
import java.util.*;

final class Message {
    final int partition; final long offset; final String key; final String payload;
    Message(int partition, long offset, String key, String payload) {
        this.partition = partition; this.offset = offset; this.key = key; this.payload = payload;
    }
    public String toString() { return "p" + partition + "#" + offset + " " + key + ":" + payload; }
}

// A topic split into partitions. Same key -> same partition -> same order.
class PartitionedTopic {
    private final List<List<Message>> partitions = new ArrayList<>();
    PartitionedTopic(int count) { for (int i = 0; i < count; i++) partitions.add(new ArrayList<Message>()); }
    int partitionCount() { return partitions.size(); }
    synchronized Message publish(String key, String payload) {
        int p = Math.floorMod(key.hashCode(), partitions.size());
        List<Message> log = partitions.get(p);
        Message m = new Message(p, log.size(), key, payload);
        log.add(m);
        return m;
    }
    synchronized Message at(int partition, long offset) {
        List<Message> log = partitions.get(partition);
        return offset < log.size() ? log.get((int) offset) : null;
    }
}

// Several members share one subscription; each partition is owned by exactly one member.
class ConsumerGroup {
    private final PartitionedTopic topic;
    private final long[] committed;                       // per partition, shared by the whole group
    private final List<String> members = new ArrayList<>();
    private final Map<Integer, String> owner = new TreeMap<>();
    ConsumerGroup(PartitionedTopic topic) { this.topic = topic; this.committed = new long[topic.partitionCount()]; }

    void join(String member) { members.add(member); rebalance(); }
    void leave(String member) { members.remove(member); rebalance(); }
    private void rebalance() {                            // round-robin partitions over members
        owner.clear();
        for (int p = 0; p < committed.length; p++) owner.put(p, members.get(p % members.size()));
        System.out.println("  rebalance -> " + owner);
    }
    // Each member reads the next message from each partition it owns, then acks it.
    void pollAll() {
        for (Map.Entry<Integer, String> e : owner.entrySet()) {
            int p = e.getKey();
            Message m = topic.at(p, committed[p]);
            if (m == null) continue;
            System.out.println("  " + e.getValue() + " <- " + m);
            committed[p]++;                               // ack
        }
    }
}

public class Main {
    public static void main(String[] args) {
        PartitionedTopic orders = new PartitionedTopic(3);
        String[][] events = {
            {"alice", "created"}, {"bob", "created"}, {"dave", "created"},
            {"alice", "paid"}, {"bob", "paid"}, {"alice", "shipped"}, {"dave", "paid"}, {"bob", "shipped"}};
        for (String[] e : events) orders.publish(e[0], e[1]);

        ConsumerGroup group = new ConsumerGroup(orders);
        group.join("m1");
        group.join("m2");
        System.out.println("round 1");
        group.pollAll();
        System.out.println("m2 leaves");
        group.leave("m2");
        System.out.println("round 2");
        group.pollAll();
        System.out.println("round 3");
        group.pollAll();
    }
}
```

```output
  rebalance -> {0=m1, 1=m1, 2=m1}
  rebalance -> {0=m1, 1=m2, 2=m1}
round 1
  m1 <- p0#0 alice:created
  m2 <- p1#0 bob:created
  m1 <- p2#0 dave:created
m2 leaves
  rebalance -> {0=m1, 1=m1, 2=m1}
round 2
  m1 <- p0#1 alice:paid
  m1 <- p1#1 bob:paid
  m1 <- p2#1 dave:paid
round 3
  m1 <- p0#2 alice:shipped
  m1 <- p1#2 bob:shipped
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | One append-only log per topic, one committed offset per subscription |
| Moving the cursor | Only an ack for the in-flight offset; late acks ignored |
| Guarantee | At-least-once; consumers dedupe by offset or message id |
| Ordering | Per topic, one in flight per subscription; scale with partitions |
| Failures | Nack, exception or timeout means retry with backoff, then dead-letter |
| Backpressure | endOffset minus slowest committed, compared with capacity |
| Locking | Decide under the lock, call handlers outside it; broker lock before topic lock |
| Not used | A queue per subscriber that removes on send |

## Quiz

```quiz
[
  {"q": "When does a subscription's committed offset advance?", "options": ["When the broker sends the message", "When the publisher receives an offset", "When the subscriber acks the in-flight message", "Every dispatch round"], "answer": 2, "why": "Only an ack moves the cursor; that is what makes redelivery possible."},
  {"q": "A subscriber processes offset 7 but its ack is lost. What does the broker do?", "options": ["Redeliver offset 7 after the ack timeout", "Skip to offset 8", "Send offset 7 to the dead-letter topic immediately", "Remove the subscription"], "answer": 0, "why": "An unacknowledged delivery times out and is redelivered, so the consumer must be idempotent."},
  {"q": "Topic capacity is 3. The slowest subscriber has committed offset 4 and the log ends at offset 7. What happens on the next publish?", "options": ["It succeeds with offset 7", "It succeeds and trims offset 4", "It goes to the dead-letter topic", "It is rejected or waits, because 7 - 4 = 3 reaches capacity"], "answer": 3, "why": "Backlog is the end offset minus the slowest committed offset."},
  {"q": "Why does dispatch call subscriber handlers outside the broker's lock?", "options": ["Java forbids callbacks under a lock", "So a slow or re-entrant handler cannot stall publishing and other subscribers", "To improve ordering", "To make acks idempotent"], "answer": 1, "why": "User code under a shared lock turns one slow handler into a global stall or a deadlock."},
  {"q": "What keeps one poison message from blocking a subscription forever?", "options": ["Bounded attempts followed by a dead-letter topic", "Exactly-once delivery", "A larger topic capacity", "Delivering several messages in parallel"], "answer": 0, "why": "After the last attempt the message is parked in a dead-letter topic and the cursor advances."}
]
```
