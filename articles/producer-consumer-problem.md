---
title: Producer Consumer Problem
importance: High
minutes: 17
summary: How producers and consumers share a bounded buffer safely, built first with wait/notifyAll and then with BlockingQueue, including clean shutdown with poison pills.
---

> **In one line:** Producers put work into a shared bounded buffer and consumers take it out; the buffer makes producers wait when full and consumers wait when empty, decoupling their speeds safely.

> **Analogy:** The ticket rail in a restaurant kitchen. Waiters (producers) clip orders onto the rail; cooks (consumers) pull them off from the left. The rail has room for only twelve tickets, so when it is full, waiters have to hold the next order until a cook frees a slot, which naturally slows the dining room to the kitchen's pace. Where it breaks down: a real cook can glance at the whole rail and reorder it, while a FIFO queue hands out items strictly in arrival order unless you choose a priority queue.

A notification service receives order-update events from checkout, delivery and payment systems, and must send SMS, email and push messages for each. Events arrive in bursts during a flash sale, while sending is slow because it calls third-party gateways. If the event handlers call the gateways directly, a burst blocks checkout. If they dump events into an unbounded list, memory explodes during the sale. The producer-consumer pattern places a bounded queue between the two sides: producers enqueue quickly, a fixed set of consumer threads drain at their own pace, and when the queue is full, producers slow down instead of crashing the service.

## The idea

### Three roles

| Role | Responsibility | Waits when |
|---|---|---|
| **Producer** | Creates work items and puts them in the buffer | Buffer is full |
| **Buffer** | Thread-safe, usually bounded FIFO queue | Never; it coordinates the others |
| **Consumer** | Takes items and processes them | Buffer is empty |

### What a correct buffer must ensure

- **Mutual exclusion** on the queue's internal state ([Synchronization](#synchronization)).
- **Condition waiting**: block, not spin, on "not full" and "not empty".
- **Back-pressure**: a bounded capacity so a fast producer cannot exhaust memory. Blocking the producer is the simplest form; alternatives are rejecting new work (`offer` returns `false`), dropping the oldest item, or shedding load upstream.
- **Clean shutdown**: consumers must learn that no more work is coming, without losing items still in the queue.
- **Safe handoff**: placing an object into a `BlockingQueue` happens-before another thread takes it out (documented as memory consistency effects in the `java.util.concurrent` package). Fields set before `put` are visible to the consumer after `take`, without extra locking.

> **Key insight:** The queue gives visibility for the handoff, not ongoing protection. If the producer keeps modifying an item after `put`, the consumer may see a mix of old and new values. Make items immutable (a final class with final fields and no setters), and never touch them after handing them over. See [Immutable Objects in Concurrency](#immutable-objects-in-concurrency).

### Shutting down

A **poison pill** is a special sentinel item that tells a consumer to exit. With N consumers, put N pills after all producers have finished, so every real item sits ahead of the pills. Alternatives are interrupting consumers (`ExecutorService.shutdownNow()` does this), or polling with a timeout and checking a "done" flag. Pills give a *graceful* drain; interruption is faster but abandons whatever is still queued.

### The JDK queues

In Java you rarely hand-roll this. `BlockingQueue` implementations do the locking and waiting:

| Queue | Bounded? | Notes |
|---|---|---|
| `ArrayBlockingQueue` | Yes, fixed array | One lock for put and take; optional fairness |
| `LinkedBlockingQueue` | Optional (default `Integer.MAX_VALUE`) | Separate put and take locks, often higher throughput; always pass a capacity |
| `SynchronousQueue` | Zero capacity | Direct hand-off; used by `Executors.newCachedThreadPool()` |
| `LinkedTransferQueue` | Unbounded | `transfer()` waits until a consumer receives the item |
| `PriorityBlockingQueue` | Unbounded | Ordered by priority, not FIFO |
| `DelayQueue` | Unbounded | Items become available after their delay expires |

`BlockingQueue` methods come in four flavours: `add`/`remove` throw, `offer`/`poll` return a special value, `put`/`take` block, and `offer(e, timeout, unit)`/`poll(timeout, unit)` block for a bounded time. `drainTo(collection, max)` lets a consumer grab a batch in one call, useful for batched database writes.

A [thread pool](#thread-pools-and-executors) is itself a producer-consumer system: `submit()` is the producer, the work queue is the buffer, and worker threads are consumers.

> **Interview tip:** If asked to "design a notification service" or "a logger", draw the queue first and say its capacity out loud. Interviewers want to hear "bounded, with back-pressure" before any class names.

### Ordering with many consumers

A single FIFO queue with several consumers does **not** preserve processing order: consumer 1 can take event A, consumer 2 takes event B, and B finishes first. If order matters per entity (all events for order #42), **partition**: hash the key to one of N queues, each with exactly one consumer. Different keys run in parallel; events of one key stay in order. Kafka partitions within a consumer group work the same way.

## How it works in code

### Version 1: hand-rolled with wait and notifyAll

Interviewers often ask you to write the buffer yourself to see that you understand monitors. The key rules: wait in a `while` loop, and use `notifyAll()` because producers and consumers wait on the same monitor.

```java
import java.util.*;

// Hand-rolled bounded buffer using the object's monitor (wait / notifyAll).
class BoundedBuffer<T> {
    private final Deque<T> items = new ArrayDeque<>();
    private final int capacity;
    BoundedBuffer(int capacity) { this.capacity = capacity; }

    synchronized void put(T item) throws InterruptedException {
        while (items.size() == capacity) wait();   // "while", never "if": re-check after waking
        items.addLast(item);
        notifyAll();                               // wake consumers waiting for "not empty"
    }

    synchronized T take() throws InterruptedException {
        while (items.isEmpty()) wait();
        T item = items.removeFirst();
        notifyAll();                               // wake producers waiting for "not full"
        return item;
    }
}

// Immutable message: safe to hand from producer to consumer.
final class Notification {
    private final int userId;
    private final String text;
    Notification(int userId, String text) { this.userId = userId; this.text = text; }
    int userId() { return userId; }
    String text() { return text; }
}

public class Main {
    static final Notification POISON = new Notification(-1, "STOP");

    public static void main(String[] args) throws InterruptedException {
        BoundedBuffer<Notification> buffer = new BoundedBuffer<>(5);
        int producers = 3, perProducer = 1_000, consumers = 2;
        long[] sentPerConsumer = new long[consumers];
        long[] idSumPerConsumer = new long[consumers];

        List<Thread> producerThreads = new ArrayList<>();
        for (int p = 0; p < producers; p++) {
            int base = p * perProducer;
            producerThreads.add(new Thread(() -> {
                try {
                    for (int i = 1; i <= perProducer; i++) buffer.put(new Notification(base + i, "order update"));
                } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            }));
        }
        List<Thread> consumerThreads = new ArrayList<>();
        for (int c = 0; c < consumers; c++) {
            int me = c;
            consumerThreads.add(new Thread(() -> {
                try {
                    while (true) {
                        Notification n = buffer.take();
                        if (n == POISON) break;
                        sentPerConsumer[me]++;
                        idSumPerConsumer[me] += n.userId();
                    }
                } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            }));
        }
        producerThreads.forEach(Thread::start);
        consumerThreads.forEach(Thread::start);
        for (Thread t : producerThreads) t.join();
        for (int c = 0; c < consumers; c++) buffer.put(POISON);   // one pill per consumer
        for (Thread t : consumerThreads) t.join();

        long sent = Arrays.stream(sentPerConsumer).sum();
        long idSum = Arrays.stream(idSumPerConsumer).sum();
        System.out.println("notifications sent: " + sent);
        System.out.println("user id checksum: " + idSum + " (expected " + (3000L * 3001 / 2) + ")");
    }
}
```

```output
notifications sent: 3000
user id checksum: 4501500 (expected 4501500)
```

Three producers each create 1,000 notifications with unique user IDs and two consumers drain them. The checksum (the sum of IDs 1 to 3000) proves every item was consumed exactly once, with no duplicates and no losses. It is identical every run even though the split between the two consumers varies. The pills go in only after all producers are joined, so no real item can be stuck behind a pill, and each consumer writes only its own array slot, which `join()` then makes visible to `main`.

> **Watch out:** `notify()` instead of `notifyAll()` here can stall the system. Producers and consumers share one wait set, so a `notify()` might wake another producer when the buffer is full; it goes back to sleep and nobody wakes the consumer. Two `Condition` objects on a `ReentrantLock` (`notFull`, `notEmpty`) allow targeted `signal()` calls, which is exactly how `ArrayBlockingQueue` is implemented.

### Version 2: BlockingQueue and executors

In production code use the library. `put()` blocks when full, `take()` blocks when empty.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

final class Notification {
    private final int userId;
    private final String channel;
    Notification(int userId, String channel) { this.userId = userId; this.channel = channel; }
    int userId() { return userId; }
    String channel() { return channel; }
}

public class Main {
    static final Notification POISON = new Notification(-1, "none");

    public static void main(String[] args) throws Exception {
        // The JDK's bounded queue already does the waiting and signalling for us.
        BlockingQueue<Notification> queue = new ArrayBlockingQueue<>(5);
        AtomicLong sent = new AtomicLong();
        ConcurrentHashMap<String, Integer> perChannel = new ConcurrentHashMap<>();

        ExecutorService producers = Executors.newFixedThreadPool(3);
        ExecutorService consumers = Executors.newFixedThreadPool(2);
        String[] channels = {"sms", "email", "push"};

        for (int c = 0; c < 2; c++) {
            consumers.submit(() -> {
                while (true) {
                    Notification n = queue.take();          // blocks while empty
                    if (n == POISON) return null;
                    sent.incrementAndGet();
                    perChannel.merge(n.channel(), 1, Integer::sum);
                }
            });
        }
        List<Future<?>> producing = new ArrayList<>();
        for (int p = 0; p < 3; p++) {
            String channel = channels[p];
            producing.add(producers.submit(() -> {
                for (int i = 0; i < 1_000; i++) queue.put(new Notification(i, channel)); // blocks while full
                return null;
            }));
        }
        for (Future<?> f : producing) f.get();             // wait for all producers
        queue.put(POISON);
        queue.put(POISON);                                 // one pill per consumer

        producers.shutdown();
        consumers.shutdown();
        consumers.awaitTermination(10, TimeUnit.SECONDS);

        System.out.println("notifications sent: " + sent.get());
        System.out.println("per channel: " + new TreeMap<>(perChannel));
    }
}
```

```output
notifications sent: 3000
per channel: {email=1000, push=1000, sms=1000}
```

Each producer represents one channel, and the per-channel counts confirm all 3,000 items arrived. Calling `Future.get()` on the producers also re-throws any exception they hit, which a bare thread would only print and lose. The consumer tasks return `null` from a `Callable` so that `queue.take()` may throw `InterruptedException` without a try block.

## Diagram

```mermaid
flowchart LR
    P1[producer task sms] -->|queue.put| Q[(ArrayBlockingQueue capacity 5)]
    P2[producer task email] -->|queue.put| Q
    P3[producer task push] -->|queue.put| Q
    M[main: after f.get on all producers] -->|put POISON x2| Q
    Q -->|queue.take| C1[consumer task 1]
    Q -->|queue.take| C2[consumer task 2]
    C1 --> S[sent and perChannel counters]
    C2 --> S
    Q -. full: put blocks .-> P1
```

Three producer tasks from the `producers` pool feed one `ArrayBlockingQueue(5)`, two consumer tasks drain it into the shared counters, and `main` adds one `POISON` per consumer only after every producer future has completed.

## When to use it and when not to

| Use it when | Avoid or adapt when |
|---|---|
| Producers and consumers run at different or bursty speeds | The caller needs the result synchronously (use a future or direct call) |
| You want to cap concurrency on a slow resource (gateways, disk) | Items must survive a crash: an in-memory queue loses them; use a durable broker such as Kafka or RabbitMQ |
| You need back-pressure inside one process | Strict global ordering is required but you have multiple consumers |
| You want to batch work (`drainTo`) for efficiency | The work is tiny and a direct call is cheaper than a handoff |

Trade-offs:

- Queue size is a tuning knob. Too small and producers block often; too large and you hide overload while latency and memory grow. A queue of 10,000 items at 50 ms each is over eight minutes of waiting for the last item with one consumer.
- More consumers give throughput but lose ordering unless you partition by key.
- Blocking producers is simple but spreads slowness upstream; rejecting with `offer` keeps producers fast but needs a fallback, such as a "try again" response.

## Real-world usage

- `java.util.concurrent.ThreadPoolExecutor` is a producer-consumer system around a `BlockingQueue<Runnable>`; its `RejectedExecutionHandler` decides what happens when the bounded queue is full.
- `ArrayBlockingQueue` implements the textbook design with one `ReentrantLock` and two `Condition` objects, `notEmpty` and `notFull`.
- Logback's `AsyncAppender` puts log events on a bounded `ArrayBlockingQueue` drained by a worker thread, with options such as `queueSize` and `discardingThreshold` for when it fills.
- Kafka is producer-consumer across processes: producers append to partitions, consumers in a group each own some partitions, which preserves order per partition.
- The LMAX Disruptor replaces a lock-based queue with a pre-allocated ring buffer for very low-latency producer-consumer handoff.

## In an LLD interview

- **Notification service**: `NotificationService.publish(event)` is the producer; a bounded `BlockingQueue<Notification>` feeds `ChannelWorker` consumers per channel (SMS, email, push), so a slow SMS gateway cannot block checkout.
- **Logger**: an async `Logger` enqueues `LogEvent` records and one writer thread appends to the file, so request threads never wait for disk.
- **Food delivery or cab booking**: incoming ride requests are queued and matched by `DispatcherWorker` threads; partition by city or region so one hot city does not starve others, and events per ride stay in order.

**What to say:** "I'll decouple the request path from the slow gateway with a bounded `ArrayBlockingQueue`. Request threads produce `Notification` objects, which are immutable so the handoff is safe, and a small pool of consumers sends them. When the queue is full, I'll use `offer` with a short timeout and fall back to rejecting or persisting the event, so a gateway outage applies back-pressure instead of an OutOfMemoryError. For shutdown I'll stop accepting new events, drain the queue, and send one poison pill per consumer. If per-order ordering matters, I'll partition by order ID with one consumer per partition."

**Red flags interviewers notice:**

- An unbounded `LinkedBlockingQueue` with no discussion of overload.
- Busy-waiting with `while (queue.isEmpty()) {}` or `poll()` in a tight loop.
- Assuming multiple consumers keep events in order.
- No plan for shutdown, or one poison pill for many consumers.

## Common mistakes

- **Using an unbounded `LinkedBlockingQueue`** by default, which removes back-pressure and can lead to `OutOfMemoryError` during bursts. Fix: always pass a capacity.
- **Waiting with `if` instead of `while`**, so a woken consumer takes from an empty buffer. Fix: `while (items.isEmpty()) wait();`.
- **Calling `notify()`** when producers and consumers share one monitor, causing a stall. Fix: `notifyAll()` or two `Condition` objects.
- **Sending fewer poison pills than consumers**, leaving some consumer threads blocked forever and the JVM unable to exit. Fix: one pill per consumer, after producers finish.
- **Swallowing `InterruptedException`** without restoring the interrupt flag, so shutdown requests are lost. Fix: `Thread.currentThread().interrupt()` and exit the loop.
- **Polling with `poll()` in a loop with no timeout**, a busy spin that burns CPU. Fix: `take()` or `poll(timeout, unit)`.
- **Mutating an item after `put`**. Fix: make items immutable value objects with final fields.

## Interview questions

**Q: Why should the buffer be bounded?**
To provide back-pressure. If producers are faster than consumers, an unbounded queue grows until memory runs out, and latency for each item keeps rising. A bounded queue makes producers wait or fail fast instead.

**Q: Why use `notifyAll()` in the hand-written version?**
Producers and consumers share one wait set. `notify()` might wake a thread of the wrong kind that cannot proceed, leaving the thread that could proceed asleep. `notifyAll()` wakes everyone and each re-checks its condition.

**Q: How do you stop consumers cleanly?**
After all producers finish, enqueue one poison pill per consumer; each consumer exits when it takes one, after draining the real items ahead of it. Alternatively, interrupt the consumers or call `shutdownNow()`, which is faster but abandons queued items.

**Q: What is the difference between `put` and `offer` on a BlockingQueue?**
`put` blocks until space is available. `offer` returns `false` immediately when full, and `offer(e, timeout, unit)` waits up to the timeout. `offer` is useful when you would rather reject or divert work than block the producer.

**Q: How would you preserve order per customer with multiple consumers?**
Partition: hash the customer ID to pick one of N queues, each with a single consumer. Items for the same customer are processed in order while different customers proceed in parallel. Kafka partitions apply the same idea.

**Q: How is a thread pool related to this pattern?**
`ThreadPoolExecutor` holds a `BlockingQueue` of tasks; callers produce tasks with `execute` or `submit`, and worker threads consume them. The queue type and its bound define the pool's back-pressure behaviour, and the rejection handler decides what happens when it is full.

**Q: Does handing an object through a BlockingQueue make its fields visible to the consumer?**
Yes. Actions before `put` happen-before actions after the matching `take`, so a consumer sees everything the producer wrote before enqueuing. It does not cover writes the producer makes afterwards, which is why items should be immutable.

**Q: Follow-up: the SMS gateway goes down for ten minutes. What does your design do?**
Consumers stall, the bounded queue fills, and producers then block or get rejections from `offer` with a timeout. A good answer adds a timeout on each gateway call, retries with backoff, and a fallback such as writing overflow events to durable storage or a dead-letter queue, so request threads stay responsive.

**Q: Follow-up: you use a PriorityBlockingQueue and poison pills. Why might consumers exit while real items are still queued?**
A priority queue orders by priority, not arrival, so a pill that outranks some real items is taken before them, and the consumers stop with work left in the queue. Give the pill the lowest priority so it sorts after all real work, and make sure exactly one pill per consumer is added after producers finish.

## Practice

A food delivery app emits events PLACED, COOKED and DELIVERED for each order, and they must be processed in that order per order. Three producer threads each handle a different set of orders. Design an `OrderEventRouter` with two partitions: each partition is an `ArrayBlockingQueue` with exactly one consumer, and an order always goes to partition `orderId % 2`. Run 100 orders, then shut down with poison pills, and print total events processed, events per partition, and how many events arrived out of order.

**Hint:** The single consumer per partition can keep a map of the last stage seen per order and count any event whose stage is not exactly one step after it.

<details>
<summary>Show solution</summary>

All events of one order are produced by one thread in order and routed to the same FIFO queue, which has a single consumer, so per-order order is preserved even though the two partitions run in parallel. Each consumer's map is touched only by that consumer, so it needs no locks; `join()` publishes its counters to `main`.

```java
import java.util.*;
import java.util.concurrent.*;

enum Stage { PLACED, COOKED, DELIVERED }
final class OrderEvent {
    private final int orderId;
    private final Stage stage;
    OrderEvent(int orderId, Stage stage) { this.orderId = orderId; this.stage = stage; }
    int orderId() { return orderId; }
    Stage stage() { return stage; }
}

class OrderEventRouter {
    static final OrderEvent POISON = new OrderEvent(-1, Stage.PLACED);
    private final List<BlockingQueue<OrderEvent>> partitions = new ArrayList<>();
    private final int[] processed, outOfOrder;
    private final List<Thread> consumers = new ArrayList<>();

    OrderEventRouter(int count) {
        processed = new int[count];
        outOfOrder = new int[count];
        for (int p = 0; p < count; p++) partitions.add(new ArrayBlockingQueue<>(8));
    }

    // Consumers start here, not in the constructor, so "this" never escapes half-built.
    void start() {
        for (int p = 0; p < partitions.size(); p++) {
            BlockingQueue<OrderEvent> q = partitions.get(p);
            int me = p;
            consumers.add(Main.startThread(() -> {
                Map<Integer, Integer> lastStage = new HashMap<>();   // confined to this consumer
                try {
                    for (OrderEvent e = q.take(); e != POISON; e = q.take()) {
                        int expected = lastStage.getOrDefault(e.orderId(), -1) + 1;
                        if (e.stage().ordinal() != expected) outOfOrder[me]++;
                        lastStage.put(e.orderId(), e.stage().ordinal());
                        processed[me]++;
                    }
                } catch (InterruptedException ex) { Thread.currentThread().interrupt(); }
            }));
        }
    }

    void publish(OrderEvent e) throws InterruptedException {
        partitions.get(e.orderId() % partitions.size()).put(e);
    }

    void shutdownAndWait() throws InterruptedException {
        for (BlockingQueue<OrderEvent> q : partitions) q.put(POISON);   // one pill per consumer
        for (Thread c : consumers) c.join(5_000);
    }

    int[] processed() { return processed; }
    int totalOutOfOrder() { return Arrays.stream(outOfOrder).sum(); }
}

public class Main {
    // Java 8 helper: create and start a platform thread.
    static Thread startThread(Runnable task) {
        Thread t = new Thread(task);
        t.start();
        return t;
    }

    public static void main(String[] args) throws InterruptedException {
        OrderEventRouter router = new OrderEventRouter(2);
        router.start();
        List<Thread> producers = new ArrayList<>();
        for (int p = 0; p < 3; p++) {
            int first = p;
            producers.add(startThread(() -> {
                try {
                    for (Stage stage : Stage.values())                  // interleave orders per stage
                        for (int id = first; id < 100; id += 3) router.publish(new OrderEvent(id, stage));
                } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            }));
        }
        for (Thread t : producers) t.join(5_000);
        router.shutdownAndWait();
        System.out.println("events processed: " + Arrays.stream(router.processed()).sum());
        System.out.println("per partition: " + Arrays.toString(router.processed()));
        System.out.println("out-of-order events: " + router.totalOutOfOrder());
    }
}
```

```output
events processed: 300
per partition: [150, 150]
out-of-order events: 0
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Roles | Producer, bounded buffer, consumer |
| Waiting | Producers on full, consumers on empty |
| Hand-rolled | `while` + `wait()`, `notifyAll()` (or two Conditions) |
| Library | `ArrayBlockingQueue` or bounded `LinkedBlockingQueue` |
| Handoff | put happens-before take; keep items immutable |
| Shutdown | One poison pill per consumer, after producers finish |
| Bound | Gives back-pressure, prevents OOM |
| Ordering | Partition by key, one consumer per partition |

## Quiz

```quiz
[
  {"q": "With 4 consumer threads, how many poison pills are needed for all to exit?", "options": ["1", "2", "4", "As many as producers"], "answer": 2, "why": "Each consumer exits after taking one pill, so every consumer needs its own."},
  {"q": "Which BlockingQueue method blocks until space is available?", "options": ["put", "offer", "add", "peek"], "answer": 0, "why": "put waits for capacity, while offer returns false and add throws when full."},
  {"q": "What is the main risk of an unbounded producer-consumer queue?", "options": ["Deadlock", "Memory exhaustion when producers outpace consumers", "Consumers busy-spin", "Items are processed twice"], "answer": 1, "why": "With no bound there is no back-pressure, so the queue grows without limit."},
  {"q": "Three consumers share one FIFO queue of order events. Which guarantee holds?", "options": ["Events of each order are processed in order", "Events are processed in global arrival order", "Each event is taken by exactly one consumer, but processing order across consumers is not guaranteed", "Events of one order always go to the same consumer"], "answer": 2, "why": "A queue hands each item out once, but different consumers can finish in any order; partitioning is needed for per-key order."},
  {"q": "A producer puts a mutable Order into a BlockingQueue, then sets order.status = PAID. What does the consumer see?", "options": ["Always PAID", "Always the status before put", "Possibly either: the queue only guarantees visibility of writes made before put", "A ConcurrentModificationException"], "answer": 2, "why": "The write after put is a data race with the consumer's read, so it may see either value, which is why items should be immutable."}
]
```
