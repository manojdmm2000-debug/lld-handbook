---
title: LLD vs HLD
importance: High
minutes: 15
summary: How high level design and low level design differ in scope, questions, artifacts and interview signals, shown on a ride booking system.
---

> **In one line:** High level design decides which services, stores and connections a system has; low level design decides the classes, methods and rules inside one of those services.

> **Analogy:** HLD is the city map: where the hospital, the station and the highways are, and how traffic flows between them. LLD is the hospital's internal layout: which ward is next to the operating theatre and who is allowed through which door. Unlike a city, a software system lets you redraw the map later, but every redraw forces some interior layouts to change.

Consider a ride booking app. In a high level discussion you would say: riders call an API gateway, a Matching Service finds a nearby driver using a location store, trips are written to a database, and a notification service pushes updates. That picture says nothing about how the Matching Service actually chooses a driver, what happens on a tie, or how a new "women-only rides" rule gets added without breaking the old logic. Those questions are low level design. Interviews test the two separately, and mixing them up is one of the most common ways candidates lose time.

## The idea

### Two zoom levels of one design

**High level design (HLD)** looks at the system from far away. Its units are services, databases, caches, queues and the network calls between them. It cares about scale, availability, latency, consistency and cost.

**Low level design (LLD)** zooms into one box from the HLD picture. Its units are classes, interfaces, enums, methods and data structures. It cares about correctness, readability, extensibility and testability. The details of LLD itself are covered in [What is Low Level Design (LLD)?](#what-is-low-level-design-lld).

| Aspect | HLD | LLD |
|---|---|---|
| Unit of design | Service, datastore, queue | Class, interface, method |
| Main concerns | Scale, availability, latency, partitioning | Responsibilities, relationships, rules, extensibility |
| Typical questions | SQL or NoSQL? How to shard trips? Cache what? | Who owns fare calculation? How are states modelled? Which pattern fits? |
| Diagrams | Component and deployment diagrams, data flow | Class diagrams, sequence diagrams, state diagrams |
| Numbers involved | QPS, storage per day, p99 latency | Few; maybe algorithmic complexity |
| Deliverable in interview | Whiteboard architecture | Class diagram and (often) running code |
| Failure handling | Retries, replicas, circuit breakers between services | Exceptions, validation, invariants inside classes |

> **Key insight:** The two are layers of the same design, not competitors. HLD sets the boundaries; LLD fills one boundary with code. A good engineer can move between zoom levels and say which one a decision belongs to.

### How decisions at one level constrain the other

If HLD says driver locations live in an eventually consistent store, the LLD of the booking flow must handle a driver who looks free but has just accepted another trip, for example by making `assign()` fail cleanly and retry with the next candidate. In the other direction, if LLD needs a strict "one driver, one trip" rule, HLD must provide a store with an atomic compare-and-set or a lock. Neither level can be designed in total isolation, which is why senior candidates mention the constraint in one sentence and move on.

### Topics that appear at both levels

Some topics show up in both, at different zoom levels:

- **Concurrency:** HLD talks about distributed locks and idempotent APIs; LLD talks about `synchronized`, locks and [Thread Safety](#thread-safety) inside one process.
- **Failure:** HLD has a [Circuit Breaker](#circuit-breaker) between services; LLD has exception hierarchies, validation and clear error contracts.
- **Extensibility:** HLD adds a new service or a new consumer of a queue; LLD adds a new class behind an existing interface.
- **Data:** HLD chooses the database and the partition key; LLD chooses the in-memory structure (a map by id, a heap by distance) and the domain types.

### Where the boundary blurs

Some decisions sit right on the line. An in-process cache (a `Map` with eviction inside one service) is an LLD component; a Redis cluster shared by services is HLD. A rate limiter can be an LLD question ("implement a token bucket class") or an HLD question ("where do we enforce limits across 50 gateway nodes?"). The C4 model of architecture diagrams makes this explicit with four levels (Context, Container, Component, Code), where the lower two are roughly LLD territory.

> **Interview tip:** If a prompt is ambiguous, such as "Design Uber", ask in the first minute: "Should I focus on the services and scale, or on the class design of one part, such as matching?" Interviewers rarely penalise the question and often reward it.

## How it works in code

HLD for the ride app might simply say "Matching Service: given a ride request, return the best available driver". The program below is the LLD of that one box. It decides the entities, an interface for the matching rule, a filter for vehicle type, and a deterministic tie-break, none of which appear in an architecture diagram.

```java
import java.util.*;
import java.util.stream.Collectors;

enum VehicleType { BIKE, AUTO, SEDAN }

final class Location {
    private final int x, y;
    Location(int x, int y) { this.x = x; this.y = y; }
    int distanceTo(Location o) { return Math.abs(x - o.x) + Math.abs(y - o.y); }
}

final class Driver {
    private final String id;
    private final VehicleType type;
    private final Location at;
    private final double rating;
    private final boolean available;
    Driver(String id, VehicleType type, Location at, double rating, boolean available) {
        this.id = id; this.type = type; this.at = at; this.rating = rating; this.available = available;
    }
    String id() { return id; }
    VehicleType type() { return type; }
    Location at() { return at; }
    double rating() { return rating; }
    boolean available() { return available; }
}

final class RideRequest {
    private final String riderId;
    private final Location pickup;
    private final VehicleType wanted;
    RideRequest(String riderId, Location pickup, VehicleType wanted) {
        this.riderId = riderId; this.pickup = pickup; this.wanted = wanted;
    }
    String riderId() { return riderId; }
    Location pickup() { return pickup; }
    VehicleType wanted() { return wanted; }
}

interface MatchingStrategy {
    Optional<Driver> pick(RideRequest req, List<Driver> candidates);
}

class NearestThenRating implements MatchingStrategy {
    public Optional<Driver> pick(RideRequest req, List<Driver> candidates) {
        return candidates.stream()
            .min(Comparator.<Driver>comparingInt(d -> d.at().distanceTo(req.pickup()))
                .thenComparing(Driver::rating, Comparator.reverseOrder())
                .thenComparing(Driver::id));
    }
}

class MatchingService {
    private final List<Driver> drivers;          // stands in for the HLD location store (see Watch out)
    private final MatchingStrategy strategy;     // swappable rule

    MatchingService(List<Driver> drivers, MatchingStrategy strategy) {
        this.drivers = drivers;
        this.strategy = strategy;
    }

    Optional<Driver> match(RideRequest req) {
        List<Driver> eligible = drivers.stream()
            .filter(Driver::available)
            .filter(d -> d.type() == req.wanted())
            .collect(Collectors.toList());
        return strategy.pick(req, eligible);
    }
}

public class Main {
    public static void main(String[] args) {
        List<Driver> drivers = Arrays.asList(
            new Driver("D1", VehicleType.SEDAN, new Location(2, 3), 4.6, true),
            new Driver("D2", VehicleType.SEDAN, new Location(1, 1), 4.9, true),
            new Driver("D3", VehicleType.SEDAN, new Location(0, 2), 4.7, true),
            new Driver("D4", VehicleType.AUTO,  new Location(0, 0), 5.0, true),
            new Driver("D5", VehicleType.SEDAN, new Location(0, 0), 4.8, false));

        MatchingService service = new MatchingService(drivers, new NearestThenRating());
        Location pickup = new Location(0, 0);

        System.out.println("Sedan: " + service.match(new RideRequest("R1", pickup, VehicleType.SEDAN))
            .map(Driver::id).orElse("none"));
        System.out.println("Auto:  " + service.match(new RideRequest("R2", pickup, VehicleType.AUTO))
            .map(Driver::id).orElse("none"));
        System.out.println("Bike:  " + service.match(new RideRequest("R3", pickup, VehicleType.BIKE))
            .map(Driver::id).orElse("none"));
    }
}
```

```output
Sedan: D2
Auto:  D4
Bike:  none
```

D2 and D3 are both two blocks away, so the tie-break on rating picks D2. D5 is closest but unavailable, and nobody offers a bike, so the service returns an empty `Optional` instead of throwing. Those are exactly the details an LLD interviewer probes and an HLD interviewer rarely asks about. The rule itself is a [Strategy](#strategy), so "women-only rides" or "prefer electric vehicles" becomes a new class rather than an edit to `MatchingService`.

> **Watch out:** In this sketch the drivers are a `List` passed in. In a real service the HLD says they come from a remote location store, so the LLD should hide that source behind an interface (say `DriverSource`) rather than letting `MatchingService` call a network client directly.

In an HLD round, the same matching logic would be one sentence, and the conversation would move to how driver locations are updated every few seconds, how the location store is partitioned by city or geohash, and what happens when a Matching Service instance crashes mid-request.

## Diagram

```mermaid
flowchart LR
    subgraph HLD [High level design]
        GW[API Gateway] --> MS[Matching Service]
        MS --> LOC[(Location Store)]
        MS --> TRIP[(Trip DB)]
        MS --> NOTIF[Notification Service]
    end
    subgraph LLD [Low level design of Matching Service]
        SVC[MatchingService] --> STRAT[MatchingStrategy]
        STRAT --> IMPL[NearestThenRating]
        SVC --> DRV[Driver and RideRequest]
        DRV --> VT[VehicleType and Location]
    end
    MS -.zoom in.-> SVC
```

The left box is the system as HLD sees it; the right box is what LLD designs inside a single service, using the same types as the code.

## When to use it and when not to

| Lean on HLD thinking when | Lean on LLD thinking when |
|---|---|
| The question mentions millions of users, regions, uptime | The question says "design the classes" or "write code for" |
| You must choose between databases, caches, queues | You must decide responsibilities, states, interfaces |
| Bottlenecks are network, storage or throughput | Bottlenecks are messy rules and hard-to-change code |
| The deliverable is a box-and-arrow diagram | The deliverable is a class diagram or runnable program |

The trade-off is time. In a 45-minute LLD round, ten minutes on sharding means ten fewer minutes for the class model and code, which is what is being graded. In an HLD round, a detailed class hierarchy hides whether you can reason about throughput and failure. Match the zoom level to the round, and mention the other level only where it changes your answer.

## Real-world usage

- **Apache Kafka:** at HLD level, topics are split into partitions replicated across brokers; at LLD level, the Java producer exposes the `org.apache.kafka.clients.producer.Partitioner` interface so the key-to-partition rule is a pluggable class.
- **Resilience4j `CircuitBreaker`:** HLD says "put a circuit breaker between services"; inside the library it is modelled as a state machine with states such as `CLOSED`, `OPEN` and `HALF_OPEN`.
- **`java.util.concurrent.ThreadPoolExecutor`:** on an HLD diagram a worker pool is one "workers" box; at LLD level it is assembled from a `BlockingQueue` of tasks, a `ThreadFactory` and a `RejectedExecutionHandler`, each a pluggable object chosen in the constructor.
- **HikariCP:** HLD draws "service talks to database"; at LLD level the pool is `HikariDataSource`, an implementation of the standard `javax.sql.DataSource` interface.
- **C4 model:** its Context, Container, Component and Code levels give a shared vocabulary for zooming from system-level to class-level diagrams.

## In an LLD interview

- **Cab booking:** HLD would discuss location ingestion and geo-partitioning; the LLD round wants `RideRequest`, `Driver`, `Trip` with its states, and a `MatchingStrategy` like the one above.
- **Notification service:** HLD is "API, queue, workers, providers"; LLD is the `NotificationSender` interface per channel, the user preference model, and retry or fallback rules inside the worker.
- **Rate limiter:** in LLD, it is a `RateLimiter` interface with a `TokenBucketLimiter` class, its fields and the thread-safety of `tryAcquire()`; scaling it across nodes is an HLD follow-up.

**What to say:** "I will treat this as a low level design round, so I will assume a single service and focus on its classes. Where an infrastructure choice matters, such as drivers coming from a location store, I will put it behind an interface and keep going. If you want, I can say a sentence about how this scales, but my main deliverable is the class model and the core flow in code."

**Red flags interviewers notice:**

- Drawing load balancers, CDNs and sharding in an LLD slot without being asked.
- Splitting one feature into many microservices and calling it low level design.
- Hard-coding infrastructure (an HTTP client, a SQL string) inside a domain class.
- No tie-break or empty-result handling in an algorithm the interviewer asked to see.

## Common mistakes

- **Drawing load balancers in an LLD round.** Fix: ask whether scale is in scope; usually it is not, and a single sentence is enough.
- **Treating LLD as "HLD with more boxes".** Splitting one service into ten microservices is not low level design. Fix: design classes and their contracts.
- **Ignoring the HLD constraints in LLD.** Fix: if drivers come from a remote store, depend on an abstraction such as `DriverSource`, not a hard-coded list or client.
- **No tie-breaks or edge cases.** "Pick the nearest driver" without equal distances or no drivers is incomplete. Fix: state and code the tie-break and the empty case.
- **Using HLD vocabulary loosely.** Saying "cache" when you mean "a HashMap field" confuses the interviewer. Fix: name the actual structure.
- **Designing classes around the database schema.** Fix: model behaviour first; persistence mapping is a later, separate concern.

## Interview questions

**Q: What is the main difference between HLD and LLD?**
HLD designs the system as a set of services, stores and communication paths, focusing on scale and reliability. LLD designs the inside of one component as classes, interfaces and methods, focusing on correctness and ease of change.

**Q: Which comes first?**
Usually HLD, because it fixes the boundaries and responsibilities of each service. LLD then works inside a boundary. In practice they iterate: an LLD finding, such as needing an atomic seat lock, can push back on HLD choices.

**Q: Can you give an example of the same concern at both levels?**
Concurrency: at HLD level it is idempotency keys and distributed locks across instances; at LLD level it is guarding a shared map with a lock or using a concurrent collection inside one JVM.

**Q: What diagrams belong to each level?**
HLD uses component, deployment and data-flow diagrams. LLD uses class, sequence and state diagrams, which show types, method calls and lifecycle transitions.

**Q: In an LLD round, how much scale should you discuss?**
A sentence or two, only where it changes the class design, for example noting that the driver source sits behind an interface so it can later be backed by a geospatial store. Then return to the model.

**Q: Can an engineer be strong at one and weak at the other?**
Yes. Some candidates draw excellent architectures but write tangled classes, and the reverse. That is why many companies run separate rounds for each.

**Q: Is an in-memory cache an HLD or an LLD concern?**
It depends on scope. A bounded map with LRU eviction inside one service is an LLD component, with questions about data structures and thread safety. A shared distributed cache with its own cluster, eviction and consistency trade-offs is an HLD component.

**Q: Follow-up: the location store is eventually consistent, so two requests may get the same driver. How does your LLD handle it?**
The matching code should treat assignment as a separate step that can fail, for example `tryAssign(driver, trip)` that atomically checks availability. On failure the service picks the next candidate. The class design exposes that failure path instead of assuming the first pick always succeeds.

**Q: Follow-up: the interviewer now asks you to scale the rate limiter you wrote to 50 servers. What changes and what stays?**
The `RateLimiter` interface and its callers stay. The in-memory implementation is replaced or wrapped by one that keeps counters in a shared store, and the HLD discussion covers atomic increments, clock skew and what happens when the store is down. Good LLD made this a swap rather than a rewrite.

## Practice

The HLD of a notification service is already fixed: an API puts requests on a queue, and a worker sends them. Design the LLD of the worker. Each user has a preferred channel (SMS, email or push), each channel has its own sender, and if the preferred channel fails the worker must fall back to email. Write runnable code where the SMS sender fails for one number, and print what was sent through which channel.

**Hint:** Put each channel behind one `Sender` interface and keep the fallback rule in a single dispatcher class.

<details>
<summary>Show solution</summary>

The worker's dispatcher holds a map from channel to sender, so adding WhatsApp later means one new class and one map entry. The fallback rule lives only in `dispatch()`, and the outcome is reported through a return value (an empty `Optional` if even email fails) rather than an exception that would kill the worker loop.

```java
import java.util.*;

enum Channel { SMS, EMAIL, PUSH }

final class User {
    private final String id;
    private final String contact;
    private final Channel preferred;
    User(String id, String contact, Channel preferred) {
        this.id = id; this.contact = contact; this.preferred = preferred;
    }
    String id() { return id; }
    String contact() { return contact; }
    Channel preferred() { return preferred; }
}

interface Sender { boolean send(User user, String message); }

class SmsSender implements Sender {
    public boolean send(User u, String msg) {
        if (u.contact().startsWith("000")) return false;   // simulated provider failure
        System.out.println("  SMS to " + u.contact() + ": " + msg);
        return true;
    }
}
class EmailSender implements Sender {
    public boolean send(User u, String msg) {
        System.out.println("  EMAIL to " + u.id() + "@mail.test: " + msg);
        return true;
    }
}
class PushSender implements Sender {
    public boolean send(User u, String msg) {
        System.out.println("  PUSH to device of " + u.id() + ": " + msg);
        return true;
    }
}

class Dispatcher {
    private final Map<Channel, Sender> senders;
    Dispatcher(Map<Channel, Sender> senders) { this.senders = senders; }

    Optional<Channel> dispatch(User user, String message) {
        Channel preferred = user.preferred();
        if (senders.get(preferred).send(user, message)) return Optional.of(preferred);
        if (preferred == Channel.EMAIL) return Optional.empty();   // nothing left to fall back to
        System.out.println("  " + preferred + " failed for " + user.id() + ", falling back");
        return senders.get(Channel.EMAIL).send(user, message) ? Optional.of(Channel.EMAIL) : Optional.empty();
    }
}

public class Main {
    public static void main(String[] args) {
        Map<Channel, Sender> senders = new EnumMap<>(Channel.class);
        senders.put(Channel.SMS, new SmsSender());
        senders.put(Channel.EMAIL, new EmailSender());
        senders.put(Channel.PUSH, new PushSender());
        Dispatcher dispatcher = new Dispatcher(senders);

        List<User> users = Arrays.asList(
            new User("kiran", "9876500001", Channel.SMS),
            new User("lata", "0001112222", Channel.SMS),
            new User("omar", "omar-phone", Channel.PUSH));
        for (User u : users) {
            System.out.println(u.id() + ":");
            Optional<Channel> used = dispatcher.dispatch(u, "Your ride is arriving");
            System.out.println("  " + used.map(c -> "delivered via " + c).orElse("not delivered"));
        }
    }
}
```

```output
kiran:
  SMS to 9876500001: Your ride is arriving
  delivered via SMS
lata:
  SMS failed for lata, falling back
  EMAIL to lata@mail.test: Your ride is arriving
  delivered via EMAIL
omar:
  PUSH to device of omar: Your ride is arriving
  delivered via PUSH
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| HLD unit | Services, databases, caches, queues |
| LLD unit | Classes, interfaces, methods, enums |
| HLD concerns | Scale, availability, latency, cost |
| LLD concerns | Responsibilities, rules, extensibility, testability |
| Relationship | LLD zooms into one HLD box; each constrains the other |
| LLD diagrams | Class, sequence, state |
| Boundary topics | Caches, rate limiters, concurrency appear at both levels |
| Interview trap | Wrong zoom level for the round |

## Quiz

```quiz
[
  {"q": "Which decision is a low level design decision?", "options": ["Partition trips by city", "Put a CDN in front of static assets", "Break ties between equally near drivers by rating, then id", "Use a queue between booking and notifications"], "answer": 2, "why": "Tie-breaking inside the matching algorithm is a rule inside one class, which is LLD territory."},
  {"q": "Which diagram is most typical of HLD?", "options": ["Component diagram", "Class diagram", "State diagram", "Object diagram"], "answer": 0, "why": "Component diagrams show services and their connections, the main concern of HLD."},
  {"q": "In the ride example, why does MatchingService take a MatchingStrategy in its constructor?", "options": ["Java requires constructors to take interfaces", "So the matching rule can change without editing the service", "To make the service a singleton", "To reduce network calls"], "answer": 1, "why": "Injecting the rule isolates a known variation point, a classic LLD decision."},
  {"q": "A bounded LRU map inside one service is best described as:", "options": ["An HLD component because it is a cache", "Not part of any design", "A deployment concern", "An LLD component with data-structure and thread-safety questions"], "answer": 3, "why": "Its scope is a single process, so its design is about classes, structures and concurrency, which is LLD."},
  {"q": "HLD says driver data is eventually consistent. What should the LLD do?", "options": ["Ignore it; consistency is an HLD concern only", "Make assignment a step that can fail and retry with another candidate", "Add a Singleton DriverCache", "Switch the code to a functional style"], "answer": 1, "why": "An HLD constraint must shape the class contract, here by exposing an explicit failure path for assignment."}
]
```
