---
title: Proxy
importance: High
minutes: 17
summary: How Proxy stands in for a real object to control access, the main proxy kinds, Java dynamic proxies with `java.lang.reflect.Proxy`, and why a call on `this` bypasses a proxy.
---

> **In one line:** Proxy places a stand-in object with the same interface in front of a real object, so it can control access to it: delay its creation, check permissions, cache results, or reach it over a network.

> **Analogy:** A company receptionist answers the CEO's phone line. Callers dial the same number either way, but the receptionist decides who gets through, takes messages when the CEO is busy, and answers common questions without disturbing anyone. Where it breaks down: callers usually know a receptionist exists, while a good software proxy is invisible, which is exactly why its hidden costs (latency, late errors) need care.

A hospital system loads patient records from a slow clinical database. Doctors' screens cache records they open, and check that the user is a doctor. The billing screen was written later by another team; it calls the record store directly, without a role check and without a cache. Billing clerks can now read allergy and diagnosis data they should never see, and every refresh of the billing screen hits the database again. Access rules that depend on each caller remembering them will eventually be forgotten. A Proxy puts them in front of the real object, where nobody can skip them.

## The idea

The client depends on an interface, the **subject**. The **real subject** implements it and does the actual work. The **proxy** implements the same interface, holds a reference to the real subject (or knows how to get one), and decides whether, when and how to forward each call. Because the interfaces are identical, the client cannot tell whether it has the real thing or the proxy.

### Kinds of proxy

| Kind | What it controls | Example |
|---|---|---|
| Virtual proxy | Delays creating an expensive object until first use | Hibernate's lazy-loaded entity references |
| Protection proxy | Checks permissions before forwarding | Role check before reading records |
| Caching proxy | Returns stored results instead of calling again | Caching slow lookups |
| Remote proxy | Hides that the real object is in another process | Java RMI stubs, generated gRPC client stubs |
| Logging or audit proxy | Records calls | Audit trail of record access |
| Smart reference | Extra bookkeeping on access, such as reference counting or locking | Lock-on-access wrappers |

One proxy can combine several of these, as the example below does.

### How proxies are built (variants by mechanism)

- **Static proxy**: a hand-written class implementing the subject, as in the first example. Clear and fast, but one class per interface.
- **JDK dynamic proxy**: `java.lang.reflect.Proxy` generates a class at runtime for one or more interfaces and routes every call to an `InvocationHandler`.
- **Subclass proxy**: libraries such as CGLIB or ByteBuddy generate a subclass of a concrete class and override its methods. Works without an interface, but cannot intercept `final` or `private` methods.
- **Generated remote stub**: tools generate client classes (RMI stubs, gRPC stubs) that turn method calls into network messages.

### Proxy vs Decorator vs Adapter vs Facade

| Pattern | Interface | Main purpose |
|---|---|---|
| Proxy | Same as the real object | Control access: when, whether, how, where |
| [Decorator](#decorator) | Same as the wrapped object | Add behaviour; clients usually compose stacks themselves |
| [Adapter](#adapter) | Different from the wrapped object | Make an incompatible interface fit |
| [Facade](#facade) | New, simpler interface over many classes | Simplify a subsystem |

Proxy and Decorator can be identical in code. A useful rule of thumb: a proxy usually manages the real object's lifecycle or access and is installed by infrastructure, while a decorator is handed an already-existing object and adds features the client asked for.

> **Key insight:** Ask "who decides that the wrapper exists?" If the wiring code or a framework installs it and the client never asks for it, it is almost always a proxy. If the client composes it on purpose to get an extra feature, it is a decorator.

### The problem shape that signals it

- Every caller must apply the same rule before using an object (security, caching, lazy load), and callers forget.
- The real object is expensive to create, or lives elsewhere, but clients should use it like a local object.
- You need to add a cross-cutting concern (transactions, auditing, metrics) without editing the real class.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Subject | The interface shared by proxy and real object | `PatientRecords` |
| Real subject | Does the actual work | `DbPatientRecords` |
| Proxy | Same interface; controls access, then delegates | `SecureCachingRecordsProxy` |
| Client | Uses the subject; unaware of the proxy | `Screen` |

## How it works in code

### Before: every screen applies its own rules

```java
import java.util.*;

// Before: callers do access checks and caching themselves, if they remember.
class PatientRecordStore {
    int dbReads = 0;
    String load(String patientId) {
        dbReads++;                                   // slow: hits the records DB
        return "Record(" + patientId + ": allergies=penicillin)";
    }
}

class DoctorScreen {
    private final PatientRecordStore store;
    private final Map<String, String> cache = new HashMap<>();
    DoctorScreen(PatientRecordStore store) { this.store = store; }

    String open(String role, String patientId) {
        if (!role.equals("DOCTOR")) return "DENIED";
        return cache.computeIfAbsent(patientId, store::load);
    }
}

class BillingScreen {
    private final PatientRecordStore store;
    BillingScreen(PatientRecordStore store) { this.store = store; }

    String open(String role, String patientId) {
        return store.load(patientId);   // forgot the check, no cache
    }
}

public class Main {
    public static void main(String[] args) {
        PatientRecordStore store = new PatientRecordStore();
        DoctorScreen doctor = new DoctorScreen(store);
        BillingScreen billing = new BillingScreen(store);

        System.out.println(doctor.open("DOCTOR", "P-17"));
        System.out.println(doctor.open("DOCTOR", "P-17"));
        System.out.println(billing.open("BILLING_CLERK", "P-17"));   // leaked!
        System.out.println(billing.open("BILLING_CLERK", "P-17"));
        System.out.println("DB reads: " + store.dbReads);
    }
}
```

```output
Record(P-17: allergies=penicillin)
Record(P-17: allergies=penicillin)
Record(P-17: allergies=penicillin)
Record(P-17: allergies=penicillin)
DB reads: 3
```

The billing clerk saw clinical data, and the record was loaded from the database three times for four views. The rules exist only in the screen that remembered them.

### After: a protection plus caching proxy

```java
import java.util.*;

// Subject
interface PatientRecords {
    String load(String patientId);
}

// Real subject: does the actual (slow) work, knows nothing about roles or caching.
class DbPatientRecords implements PatientRecords {
    int dbReads = 0;
    public String load(String patientId) {
        dbReads++;
        return "Record(" + patientId + ": allergies=penicillin)";
    }
}

// Proxy: same interface, controls access to the real subject.
class SecureCachingRecordsProxy implements PatientRecords {
    private final PatientRecords real;
    private final String role;
    private final Map<String, String> cache = new HashMap<>();

    SecureCachingRecordsProxy(PatientRecords real, String role) {
        this.real = real;
        this.role = role;
    }

    public String load(String patientId) {
        if (!Arrays.asList("DOCTOR", "NURSE").contains(role))          // protection
            throw new SecurityException(role + " may not read clinical records");
        return cache.computeIfAbsent(patientId, real::load);    // caching
    }
}

// Clients receive a PatientRecords and cannot tell it is a proxy.
class Screen {
    private final String name;
    private final PatientRecords records;
    Screen(String name, PatientRecords records) { this.name = name; this.records = records; }

    void open(String patientId) {
        try {
            System.out.println(name + ": " + records.load(patientId));
        } catch (SecurityException e) {
            System.out.println(name + ": DENIED (" + e.getMessage() + ")");
        }
    }
}

public class Main {
    public static void main(String[] args) {
        DbPatientRecords db = new DbPatientRecords();
        Screen doctor = new Screen("Doctor", new SecureCachingRecordsProxy(db, "DOCTOR"));
        Screen billing = new Screen("Billing", new SecureCachingRecordsProxy(db, "BILLING_CLERK"));

        doctor.open("P-17");
        doctor.open("P-17");
        billing.open("P-17");
        billing.open("P-17");
        System.out.println("DB reads: " + db.dbReads);
    }
}
```

```output
Doctor: Record(P-17: allergies=penicillin)
Doctor: Record(P-17: allergies=penicillin)
Billing: DENIED (BILLING_CLERK may not read clinical records)
Billing: DENIED (BILLING_CLERK may not read clinical records)
DB reads: 1
```

What changed:

- Screens receive a `PatientRecords`. Whoever wires the application decides that it is a proxy, so a screen cannot bypass the check.
- `DbPatientRecords` has no security or caching code; it only loads data. Each concern lives in one place, a direct application of [Separation of Concerns](#separation-of-concerns).
- The doctor's two views cost one database read. The billing clerk is denied both times, and no read happens.
- In this demo each proxy has its own cache. In a real system you would share the cache across users and make it thread-safe, but still check the role on every call.

> **Interview tip:** Name the proxy kind out loud: "this is a protection proxy combined with a caching proxy". The kind tells the interviewer what the wrapper controls, which is the only thing that distinguishes it from a decorator.

### Dynamic proxies: one handler for any interface

Writing a proxy class per interface gets repetitive. Java can generate proxy classes at runtime with `java.lang.reflect.Proxy`: you supply the interfaces and an `InvocationHandler`, and every method call on the proxy is routed to the handler's `invoke` method.

```java
import java.lang.reflect.*;
import java.util.*;

interface PatientRecords {
    String load(String patientId);
    int count();
}

class DbPatientRecords implements PatientRecords {
    public String load(String id) { return "Record(" + id + ")"; }
    public int count() { return 42; }
}

// One handler that can wrap ANY interface: here it audits every call.
class AuditHandler implements InvocationHandler {
    private final Object target;
    final List<String> auditLog = new ArrayList<>();
    AuditHandler(Object target) { this.target = target; }

    @Override public Object invoke(Object proxy, Method m, Object[] args) throws Throwable {
        auditLog.add(m.getName() + (args == null ? "()" : Arrays.toString(args)));
        try {
            return m.invoke(target, args);
        } catch (InvocationTargetException e) {
            throw e.getCause();                     // rethrow the real exception
        }
    }
}

public class Main {
    public static void main(String[] args) {
        AuditHandler handler = new AuditHandler(new DbPatientRecords());
        PatientRecords records = (PatientRecords) Proxy.newProxyInstance(
            PatientRecords.class.getClassLoader(),
            new Class<?>[] { PatientRecords.class },
            handler);

        System.out.println(records.load("P-17"));
        System.out.println(records.count());
        System.out.println("Proxy class is generated? " + Proxy.isProxyClass(records.getClass()));
        System.out.println("Audit log: " + handler.auditLog);
    }
}
```

```output
Record(P-17)
42
Proxy class is generated? true
Audit log: [load[P-17], count()]
```

The handler knows nothing about patient records; the same `AuditHandler` could wrap any interface. Note that `Method.invoke` wraps exceptions thrown by the target in `InvocationTargetException`, so the handler unwraps it to keep the original exception type visible to callers. JDK dynamic proxies only work for **interfaces**; to proxy a class, libraries generate a subclass at runtime instead (CGLIB, ByteBuddy).

### Self-invocation: the call a proxy never sees

A proxy only intercepts calls that arrive *through the proxy reference*. When the real object calls one of its own methods on `this`, the call goes straight to the real implementation. This is the most common surprise with any proxy-based transaction, caching or security layer, so it is worth seeing once.

```java
import java.lang.reflect.*;
import java.util.*;

interface TransferService {
    void transfer(String from, String to, int amount);
    void audit(String event);
}

class TransferServiceImpl implements TransferService {
    public void transfer(String from, String to, int amount) {
        System.out.println("  moving " + amount + " from " + from + " to " + to);
        audit("transfer " + amount);          // self-invocation: 'this', not the proxy
    }
    public void audit(String event) { System.out.println("  audit row: " + event); }
}

// Plays the role of a transaction layer: begin before, commit after.
class TxHandler implements InvocationHandler {
    private final Object target;
    TxHandler(Object target) { this.target = target; }
    @Override public Object invoke(Object proxy, Method m, Object[] args) throws Throwable {
        System.out.println("BEGIN tx for " + m.getName());
        try {
            Object result = m.invoke(target, args);
            System.out.println("COMMIT tx for " + m.getName());
            return result;
        } catch (InvocationTargetException e) {
            System.out.println("ROLLBACK tx for " + m.getName());
            throw e.getCause();
        }
    }
}

public class Main {
    public static void main(String[] args) {
        TransferService service = (TransferService) Proxy.newProxyInstance(
            TransferService.class.getClassLoader(),
            new Class<?>[] { TransferService.class },
            new TxHandler(new TransferServiceImpl()));

        service.transfer("ACC-1", "ACC-2", 500);   // audit() inside gets no tx of its own
        service.audit("manual check");             // through the proxy: intercepted
    }
}
```

```output
BEGIN tx for transfer
  moving 500 from ACC-1 to ACC-2
  audit row: transfer 500
COMMIT tx for transfer
BEGIN tx for audit
  audit row: manual check
COMMIT tx for audit
```

The inner `audit(...)` call ran without its own begin and commit, because `this` inside `TransferServiceImpl` is the real object. If `audit` needed separate behaviour (its own transaction, a cache lookup, a permission check), the fix is to call it through the proxy reference, or to move it into a different object that is itself proxied.

> **Watch out:** A proxy object is never `==` the real object, `equals` between the two may not be symmetric (a JDK proxy forwards `equals` to its handler, but the real object's `equals` sees a different object), and `getClass()` returns the generated class. Code that compares classes, serializes objects, or calls `instanceof` on the concrete type can behave differently once a framework adds a proxy.

## Diagram

```mermaid
classDiagram
    class PatientRecords {
        <<interface>>
        +load(patientId) String
    }
    class DbPatientRecords {
        +load(patientId) String
    }
    class SecureCachingRecordsProxy {
        -PatientRecords real
        -String role
        -Map cache
        +load(patientId) String
    }
    class Screen {
        ~open(patientId)
    }
    PatientRecords <|.. DbPatientRecords
    PatientRecords <|.. SecureCachingRecordsProxy
    SecureCachingRecordsProxy --> PatientRecords : real, delegates
    Screen --> PatientRecords
```

The client sees only the subject interface; the proxy implements it too and decides whether each call reaches the real subject.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| A rule must apply to every access (security, audit, transactions) | The rule applies to only one caller: put it there |
| The real object is expensive and often unused (virtual proxy) | Laziness would surprise callers with unexpected latency or late errors |
| The real object is remote and you want a local-looking API | Hiding network calls would make callers ignore failures and timeouts |
| You need cross-cutting behaviour without editing the class | Simple, explicit code would be clearer than a framework proxy |

Trade-offs: proxies add indirection that can hide cost and failure. A remote call disguised as a local method invites code that calls it in a loop. Lazy proxies move errors to the first access, which may be far from where the object was created. Framework proxies also have edge cases, like self-invocation bypassing the proxy and `final` methods that cannot be intercepted by subclass-based proxies.

## Real-world usage

- **Container-managed services**: application containers and DI frameworks commonly wrap service objects in generated proxies (a JDK dynamic proxy or a generated subclass) that run a transaction, cache lookup or security check around the real call. Self-invocation on `this` bypasses them, exactly as in the demo above.
- **Hibernate / JPA lazy loading**: `EntityManager.getReference()` and lazy associations return proxies that load the entity on first access; touching one after the session closes throws `LazyInitializationException`.
- **JDBC connection pools**: the `java.sql.Connection` a pool hands you is usually a proxy around the physical connection; its `close()` returns the connection to the pool instead of closing the socket.
- **Remote stubs**: Java RMI stubs and generated gRPC client stubs implement the service interface and forward calls over the network.
- **`java.lang.reflect.Proxy`** itself, used by many libraries (including Retrofit and Feign HTTP clients) to implement annotated interfaces at runtime.

## In an LLD interview

- **Rate limiter or API client**: a protection proxy in front of an external service that rejects calls over a quota, so every caller is limited without remembering to check.
- **Cab booking / food delivery**: a virtual and caching proxy in front of an expensive routing or maps service, loaded only when an ETA is actually needed.
- **Hospital, banking, library systems**: protection proxies enforcing roles (only librarians can delete books, only doctors read clinical notes), and audit proxies recording every access.

**What to say:** "Every caller must go through the role check and the cache, so I won't trust callers to remember. I'll put a proxy that implements `PatientRecords` in front of the database implementation, and the wiring code only ever hands out the proxy. The real class stays focused on loading data. If the same rule is needed on many interfaces, one `java.lang.reflect.Proxy` handler covers all of them, and I'd keep in mind that a call the real object makes on `this` skips the proxy."

**Red flags interviewers notice:**

- Clients that can still construct or reach the real subject directly.
- Not knowing why a rule enforced by a proxy does nothing when the real object calls its own method via `this`.
- A remote proxy with no timeouts or error handling, treated like a local call.
- Describing a proxy and a decorator as "the same thing" without stating intent.

## Common mistakes

- **Letting clients construct the real subject directly**, which bypasses the proxy. Wire the proxy in the composition root and keep the real class package-private if you can.
- **Self-invocation**: inside the real object, calling `this.otherMethod()` skips the proxy, so the transaction, cache or audit logic the proxy adds silently does nothing for that inner call.
- **Not unwrapping `InvocationTargetException`** in dynamic proxy handlers, which hides the real exception behind a reflection wrapper.
- **Caching proxies with no invalidation.** Records updated in the database keep showing stale data forever.
- **Treating a remote proxy like a local object**: no timeouts, no retries, and calls inside loops. See [Timeouts](#timeouts).
- **Mixing up Proxy and Decorator in an interview** without explaining intent. State what the wrapper is for, not just its shape.

## Interview questions

**Q: What kinds of proxies are there?**
Common kinds are virtual (lazy creation), protection (access control), caching, remote (hides network access), and logging or smart-reference proxies. They share the structure (same interface, delegate to a real subject) and differ in what they control.

**Q: How would you add transactions around service methods with a proxy in plain Java?**
Wrap the service in a `java.lang.reflect.Proxy` whose `InvocationHandler` gets a JDBC `Connection`, calls `setAutoCommit(false)`, invokes the real method, then calls `commit()`, or `rollback()` if the method threw (after unwrapping `InvocationTargetException`). Calls made from inside the service on `this` do not go through the proxy, so they get no transaction handling of their own.

**Q: What is the limitation of `java.lang.reflect.Proxy`?**
It can only implement interfaces, not extend classes. Proxying a concrete class needs bytecode generation of a subclass, as CGLIB or ByteBuddy do, and that cannot intercept `final` methods or work with `final` classes.

**Q: What is the difference between Proxy and Decorator?**
Both have the same interface as the wrapped object. A proxy controls access to the real object and often manages its creation or location; a decorator adds behaviour to an object it was given, and decorators are typically stacked by the client.

**Q: How does Hibernate use proxies?**
For lazily loaded associations, Hibernate gives you a proxy object instead of the real entity. The first method call that needs data triggers the database load. If the persistence session is already closed, that first access fails with `LazyInitializationException`.

**Q: Follow-up: your virtual proxy is shared by many request threads. How do you make lazy creation safe?**
Use double-checked locking on a `volatile` field, or hold the real object in a memoizing supplier, so exactly one real instance is built and every thread sees it fully constructed. Without that, two threads can both see `null` and build two expensive objects. This is the same problem as in [Thread-safe Singleton](#thread-safe-singleton).

**Q: Follow-up: a caching proxy serves records, but doctors update allergies through another path. What breaks and how do you fix it?**
The proxy keeps serving the old record because nothing tells it the data changed. Route writes through the same proxy so it can evict the key, add a time-to-live, or listen for change events. Stale data in a medical or financial system is a correctness bug, not a performance detail.

**Q: Why can't a CGLIB-based proxy intercept a `final` method?**
Subclass proxies work by overriding methods, and Java does not allow overriding `final` methods. The call runs the inherited implementation directly without passing the proxy's logic, so any transaction, caching or audit rule meant for a `final` method of a subclass-proxied object is silently skipped.

**Q: How would you add audit logging to twenty service interfaces without editing them?**
Use a dynamic proxy with one `InvocationHandler` that records the method name and arguments and then delegates, or use an AOP framework that generates such proxies. The real services remain unchanged.

## Practice

A ride-booking app's `RideService` needs ETAs from a `RoutingService` whose constructor loads a whole city road graph, which takes seconds. Most requests (cancellations, ratings) never need an ETA, and many quotes repeat the same route. Without changing `RideService` or the real routing class, make sure the graph is loaded only when the first ETA is requested, at most once even under concurrent requests, and that repeated routes do not reach the real service. Show which calls trigger the load.

**Hint:** Combine a virtual proxy (lazy, thread-safe creation) with a caching proxy behind the same interface.

<details>
<summary>Show solution</summary>

`LazyRoutingProxy` implements `RoutingService`, builds `GraphRoutingService` on first use with double-checked locking on a `volatile` field, and caches ETAs per route in a `ConcurrentHashMap`. Cancelling and rating never touch the graph, and the repeated Airport to MG Road quote is served from the cache, so only two calls reach the real service.

```java
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

// Subject
interface RoutingService {
    int etaMinutes(String from, String to);
}

// Real subject: expensive to create (loads a city road graph), cheap to call afterwards.
class GraphRoutingService implements RoutingService {
    static int instancesBuilt = 0;
    private final Map<String, Integer> roadGraph = new HashMap<>();

    GraphRoutingService(String city) {
        instancesBuilt++;
        System.out.println("  [loading road graph for " + city + "...]");
        roadGraph.put("Airport>MG Road", 42);
        roadGraph.put("MG Road>Whitefield", 55);
    }

    public int etaMinutes(String from, String to) {
        return roadGraph.getOrDefault(from + ">" + to, 30);
    }
}

// Virtual + caching proxy: builds the real service on first use, caches ETAs per route.
class LazyRoutingProxy implements RoutingService {
    private final String city;
    private volatile RoutingService real;                     // created on demand
    private final Map<String, Integer> etaCache = new ConcurrentHashMap<>();
    final AtomicInteger realCalls = new AtomicInteger();

    LazyRoutingProxy(String city) { this.city = city; }

    private RoutingService real() {
        RoutingService r = real;
        if (r == null) {
            synchronized (this) {
                r = real;
                if (r == null) real = r = new GraphRoutingService(city);
            }
        }
        return r;
    }

    public int etaMinutes(String from, String to) {
        return etaCache.computeIfAbsent(from + ">" + to, key -> { realCalls.incrementAndGet(); return real().etaMinutes(from, to); });
    }
}

// Client: the ride service only knows RoutingService.
class RideService {
    private final RoutingService routing;
    RideService(RoutingService routing) { this.routing = routing; }

    String cancel(String rideId) { return "ride " + rideId + " cancelled"; }      // never needs routing
    String rate(String rideId, int stars) { return "ride " + rideId + " rated " + stars; }
    String quote(String from, String to) { return from + " -> " + to + ": ETA " + routing.etaMinutes(from, to) + " min"; }
}

public class Main {
    public static void main(String[] args) {
        LazyRoutingProxy proxy = new LazyRoutingProxy("Bengaluru");
        RideService rides = new RideService(proxy);

        System.out.println(rides.cancel("R1"));
        System.out.println(rides.rate("R2", 5));
        System.out.println("Graphs loaded so far: " + GraphRoutingService.instancesBuilt);

        System.out.println(rides.quote("Airport", "MG Road"));
        System.out.println(rides.quote("Airport", "MG Road"));
        System.out.println(rides.quote("MG Road", "Whitefield"));
        System.out.println("Graphs loaded: " + GraphRoutingService.instancesBuilt
                + ", calls reaching the real service: " + proxy.realCalls.get());
    }
}
```

```output
ride R1 cancelled
ride R2 rated 5
Graphs loaded so far: 0
  [loading road graph for Bengaluru...]
Airport -> MG Road: ETA 42 min
Airport -> MG Road: ETA 42 min
MG Road -> Whitefield: ETA 55 min
Graphs loaded: 1, calls reaching the real service: 2
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Stand-in with the same interface that controls access to the real object |
| Kinds | Virtual, protection, caching, remote, logging |
| Java built-in | `java.lang.reflect.Proxy` plus `InvocationHandler`, interfaces only |
| Self-invocation | A call on `this` inside the real object never passes through the proxy |
| Hibernate | Lazy associations are proxies |
| vs Decorator | Same shape; proxy controls access, decorator adds features |
| Risk | Hidden latency, late errors, stale caches |
| Mechanisms | Static class, JDK dynamic proxy (interfaces), CGLIB/ByteBuddy subclass |

## Quiz

```quiz
[
  {"q": "A service is wrapped in a java.lang.reflect.Proxy whose handler opens a transaction per call. Inside transfer(), the real object calls this.audit(). What happens to audit()?", "options": ["It gets its own transaction", "It is not intercepted, because the call on this bypasses the proxy", "The JVM throws an exception", "The handler runs twice for transfer()"], "answer": 1, "why": "Only calls made through the proxy reference reach the InvocationHandler; this refers to the real object."},
  {"q": "Which proxy kind delays creating an expensive object until it is first used?", "options": ["Protection proxy", "Remote proxy", "Virtual proxy", "Caching proxy"], "answer": 2, "why": "A virtual proxy stands in for an object that is created lazily."},
  {"q": "What can java.lang.reflect.Proxy create proxies for?", "options": ["Interfaces only", "Any class", "Final classes only", "Primitive types"], "answer": 0, "why": "JDK dynamic proxies implement interfaces; proxying classes needs subclass generation like CGLIB."},
  {"q": "A wrapper with the same interface is installed by the wiring code to check user roles before every call. What is it?", "options": ["Adapter", "Facade", "Composite", "Protection proxy"], "answer": 3, "why": "Same interface plus access control installed by infrastructure is a protection proxy."},
  {"q": "A caching proxy returns stale records after updates made through another service. What is the best fix?", "options": ["Remove the interface", "Evict or expire entries when data changes, for example by routing writes through the proxy or adding a TTL", "Make the cache static", "Switch to a JDK dynamic proxy"], "answer": 1, "why": "Caching proxies need an invalidation strategy; the proxy mechanism does not matter."}
]
```
