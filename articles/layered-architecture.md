---
title: Layered Architecture
importance: High
minutes: 19
summary: How to organise an application into presentation, business and persistence layers with one-way dependencies, shown with hospital appointments and an ATM.
---

> **In one line:** Layered architecture stacks the code into horizontal layers (typically presentation, business and persistence), where each layer has one kind of job and depends only on the layers below it.

> **Analogy:** A bank branch is layered. The teller at the counter (presentation) takes your slip and checks it is filled in; the back office (business) decides whether the withdrawal is allowed; the vault and ledger (persistence) only store money and records. Customers never walk into the vault, and the vault never calls a customer. The analogy breaks a little because real staff can swap roles; in code, a layer that starts doing another layer's job is exactly the bug to avoid.

A hospital wants patients to book appointments through a web page, a kiosk in the lobby and a phone-bot. In the first version, the web handler parses the form, checks whether the doctor is free, enforces clinic hours and writes the row, all in one method. Adding the kiosk means copying that method, and soon the kiosk allows bookings at 8 PM because someone forgot the clinic-hours check. Layering stops this by putting the rules in one place that every entry point must go through, and the storage in another place that the rules can use without knowing details.

## The idea

Layering is the most common way to structure a business application, and in an LLD interview it is the default skeleton you draw before adding patterns. The classic three layers:

| Layer | Also called | Responsibility | Examples of code |
|---|---|---|---|
| **Presentation** | Web, API, UI, controller layer | Accept input, validate its format, call a use case, format the response | REST controllers, CLI parsers, view templates |
| **Business** | Service, application, domain, [BLL](#business-logic-layer-bll) | Use cases and business rules | `AppointmentService`, entities with invariants |
| **Persistence** | Data access, DAL, infrastructure | Store and load data | [Repository](#repository-pattern) implementations, DAOs, ORM mappings |

Some teams split the business layer into an **application layer** (orchestration of a use case: load, call domain, save, publish events) and a **domain layer** (entities and rules), giving four layers. Eric Evans' *Domain-Driven Design* uses exactly that four-layer split: user interface, application, domain, infrastructure. The principle is the same.

### The rules that make it work

1. **Dependencies point downward.** Presentation calls business; business calls persistence. Never the reverse. A repository must not call a controller.
2. **Each layer talks in its own terms.** The controller speaks HTTP status codes; the service speaks `SlotTakenException`; the repository speaks rows and ids. Translation happens at the boundary.
3. **Strict vs relaxed layering.** In strict layering a layer may only call the one immediately below. In relaxed layering it may skip layers (a controller reads a repository directly). Relaxed is common for simple reads but weakens the guarantee that every rule runs.
4. **The business layer owns persistence interfaces.** If the service depends on an `AppointmentRepository` interface that it defines, and the persistence layer implements it, then business code does not depend on storage technology. This inverted variant is the step from plain layering toward hexagonal or clean architecture, and it is the [Dependency Inversion Principle](#dependency-inversion-principle-dip) at the architecture level.

> **Key insight:** The business layer is the only layer every entry point must pass through. That is what makes it the right home for rules: put a rule anywhere above it and some entry point will skip it; put it anywhere below it and the rule becomes tied to a storage technology.

### What crosses a boundary

Data changes shape as it moves through layers. A typical write goes: HTTP JSON body, to a request DTO in presentation, to plain arguments or a command object for the service, to a domain entity, to a row or ORM entity in persistence. Each conversion feels like boilerplate, but it is what stops a renamed database column from breaking your public API. A pragmatic middle ground in small apps is to let the domain entity travel up to the controller and map it to a response DTO there, while never letting a web type such as the JDK's `com.sun.net.httpserver.HttpExchange` travel down.

Errors change shape too. The repository might throw a storage exception, the service converts the meaningful ones into domain exceptions (`SlotTakenException`), and the controller maps those to status codes (409 Conflict). A raw SQL exception reaching the user is a sign the layers are not translating.

### Plain layers, hexagonal and clean architecture

| Style | Who depends on whom |
|---|---|
| Plain layered | Presentation to business to persistence; business imports persistence classes |
| Layered with inverted persistence | Business defines repository interfaces; persistence implements them |
| Hexagonal (ports and adapters) | Domain defines ports; web, database and messaging are all adapters around it |
| Clean architecture | Concentric circles; every dependency points inward to entities and use cases |

The last three are refinements of the same idea: keep the rules at the centre and treat delivery and storage as replaceable details.

> **Interview tip:** Class names like `AppointmentController`, `AppointmentService` and `AppointmentRepository` label the layers, but say clearly that names enforce nothing. Packages per layer, package-private visibility, separate build modules and architecture tests do. That one sentence separates people who have maintained a large codebase from people who have only generated one.

## How it works in code

### Before: every entry point does everything

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, String> db = new LinkedHashMap<>();   // shared "table": doctor@hour -> patient
        WebBookingHandler web = new WebBookingHandler(db);
        KioskBookingHandler kiosk = new KioskBookingHandler(db);

        System.out.println(web.handle("dr-rao", "P-17", "10"));
        System.out.println(web.handle("dr-rao", "P-22", "20"));
        System.out.println(kiosk.handle("dr-rao", "P-22", "20"));   // kiosk forgot clinic hours
        System.out.println("table: " + db);
    }
}

// Each entry point parses, applies rules and writes storage on its own.
class WebBookingHandler {
    private final Map<String, String> db;
    WebBookingHandler(Map<String, String> db) { this.db = db; }

    String handle(String doctor, String patient, String hourText) {
        int hour = Integer.parseInt(hourText);
        if (hour < 9 || hour > 17) return "422 clinic hours are 9 to 17";
        String key = doctor + "@" + hour;
        if (db.containsKey(key)) return "409 busy";
        db.put(key, patient);
        return "201 booked " + key;
    }
}

class KioskBookingHandler {
    private final Map<String, String> db;
    KioskBookingHandler(Map<String, String> db) { this.db = db; }

    String handle(String doctor, String patient, String hourText) {
        int hour = Integer.parseInt(hourText);
        String key = doctor + "@" + hour;
        if (db.containsKey(key)) return "SLOT BUSY";
        db.put(key, patient);
        return "BOOKED " + key;
    }
}
```

```output
201 booked dr-rao@10
422 clinic hours are 9 to 17
BOOKED dr-rao@20
table: {dr-rao@10=P-17, dr-rao@20=P-22}
```

The web rejects 8 PM, the kiosk accepts it, and the table now holds an impossible appointment. Both handlers also know the storage key format, so changing storage means editing every entry point.

### After: three layers, two entry points, one set of rules

All layers in one file, with a `HashMap` standing in for the database. The comments mark the layer boundaries; in a real project each would be a package.

```java
import java.util.*;
import java.util.stream.Collectors;

public class Main {
    public static void main(String[] args) {
        // Wiring: build bottom-up. Each layer receives only the layer below it.
        AppointmentRepository repo = new InMemoryAppointmentRepository();
        AppointmentService service = new AppointmentService(repo);
        AppointmentController web = new AppointmentController(service);
        KioskController kiosk = new KioskController(service);

        System.out.println(web.post("dr-rao", "P-17", "10"));
        System.out.println(web.post("dr-rao", "P-22", "10"));
        System.out.println(web.post("dr-rao", "P-22", "ten"));
        System.out.println(kiosk.press("dr-rao", "P-22", 20));
        System.out.println(kiosk.press("dr-rao", "P-22", 11));
        System.out.println(web.get("dr-rao"));
    }
}

// ---------- Presentation layer: parse input, call a use case, format output ----------
class AppointmentController {
    private final AppointmentService service;
    AppointmentController(AppointmentService service) { this.service = service; }

    String post(String doctorId, String patientId, String hourText) {
        int hour;
        try { hour = Integer.parseInt(hourText); }
        catch (NumberFormatException e) { return "400 Bad Request: hour must be a number"; }
        try {
            return "201 Created: " + service.book(doctorId, patientId, hour).id();
        } catch (SlotTakenException e) {
            return "409 Conflict: " + e.getMessage();
        } catch (IllegalArgumentException e) {
            return "422 Unprocessable: " + e.getMessage();
        }
    }
    String get(String doctorId) { return "200 OK: " + service.scheduleFor(doctorId); }
}

class KioskController {
    private final AppointmentService service;
    KioskController(AppointmentService service) { this.service = service; }

    String press(String doctorId, String patientId, int hour) {
        try { return "KIOSK: your token is " + service.book(doctorId, patientId, hour).id(); }
        catch (RuntimeException e) { return "KIOSK: sorry, " + e.getMessage(); }
    }
}

// ---------- Business layer: use cases and rules ----------
class AppointmentService {
    private final AppointmentRepository repo;
    AppointmentService(AppointmentRepository repo) { this.repo = repo; }

    Appointment book(String doctorId, String patientId, int hour) {
        Appointment.checkClinicHours(hour);
        if (repo.findByDoctorAndHour(doctorId, hour).isPresent())
            throw new SlotTakenException(doctorId + " is busy at " + hour + ":00");
        Appointment a = new Appointment(repo.nextId(), doctorId, patientId, hour);
        repo.save(a);
        return a;
    }
    List<String> scheduleFor(String doctorId) {
        return repo.findByDoctor(doctorId).stream()
                .map(a -> a.hour() + ":00 " + a.patientId()).collect(Collectors.toList());
    }
}

class SlotTakenException extends RuntimeException { SlotTakenException(String m) { super(m); } }

final class Appointment {
    private final String id, doctorId, patientId;
    private final int hour;
    Appointment(String id, String doctorId, String patientId, int hour) {
        this.id = id; this.doctorId = doctorId; this.patientId = patientId; this.hour = hour;
    }
    String id() { return id; }
    String doctorId() { return doctorId; }
    String patientId() { return patientId; }
    int hour() { return hour; }

    static void checkClinicHours(int hour) {
        if (hour < 9 || hour > 17) throw new IllegalArgumentException("clinic hours are 9 to 17");
    }
}

// ---------- Persistence layer: storage only, no rules ----------
interface AppointmentRepository {
    String nextId();
    void save(Appointment a);
    Optional<Appointment> findByDoctorAndHour(String doctorId, int hour);
    List<Appointment> findByDoctor(String doctorId);
}

class InMemoryAppointmentRepository implements AppointmentRepository {
    private final Map<String, Appointment> rows = new LinkedHashMap<>();
    private int sequence = 0;

    public String nextId() { return "APT-" + (++sequence); }
    public void save(Appointment a) { rows.put(a.id(), a); }
    public Optional<Appointment> findByDoctorAndHour(String doctorId, int hour) {
        return rows.values().stream()
                .filter(a -> a.doctorId().equals(doctorId) && a.hour() == hour).findFirst();
    }
    public List<Appointment> findByDoctor(String doctorId) {
        return rows.values().stream().filter(a -> a.doctorId().equals(doctorId))
                .sorted(Comparator.comparingInt(Appointment::hour)).collect(Collectors.toList());
    }
}
```

```output
201 Created: APT-1
409 Conflict: dr-rao is busy at 10:00
400 Bad Request: hour must be a number
KIOSK: sorry, clinic hours are 9 to 17
KIOSK: your token is APT-2
200 OK: [10:00 P-17, 11:00 P-22]
```

Walk through the responsibilities:

- **Presentation** (`AppointmentController`, `KioskController`) handles its own input format and output vocabulary. The web controller deals with the string `"ten"` and status codes; the kiosk speaks in tokens. Neither contains a rule.
- **Business** (`AppointmentService`) enforces clinic hours and double-booking. The kiosk now rejects 8 PM without anyone remembering to add the check, because it cannot reach storage any other way.
- **Persistence** (`InMemoryAppointmentRepository`) only stores and finds. Swapping it for a JDBC version changes nothing above it.
- **Wiring** happens once in `main`, bottom-up, through constructor arguments. This spot is called the composition root; a dependency injection container could automate it, but for a handful of classes four `new` calls are the clearest wiring there is.

> **Watch out:** `findByDoctorAndHour` followed by `save` is a check-then-act sequence. With two concurrent requests for the same slot, both can pass the check. In a real database, back the rule with a unique constraint on (doctor, slot) and translate the constraint violation into `SlotTakenException` in the persistence or business layer.

### What layer leakage looks like

```java
// Presentation type leaking into the business layer
Appointment book(HttpExchange exchange) { ... }      // com.sun.net.httpserver type in a service

// Persistence detail leaking upward
List<Map<String, Object>> scheduleFor(String doctorId)   // raw JDBC rows

// Business rule hiding in the persistence layer
public void save(Appointment a) {
    if (a.hour() > 17) throw new IllegalArgumentException("closed");   // rule in the wrong place
    rows.put(a.id(), a);
}
```

Each of these compiles and works today, but each one ties a layer to something it should not know about.

### Layers vs vertical slices

Pure horizontal layers group code by technical role, so one feature ("book appointment") is spread across three packages. Many teams combine layers with **vertical slices**: a package per feature (`appointments`, `billing`), each with its own controller, service and repository. The layering rules still apply inside each slice, and package-private classes stop one slice from reaching into another's repository.

## Diagram

```mermaid
classDiagram
    class AppointmentController {
        +post(doctorId, patientId, hourText) String
        +get(doctorId) String
    }
    class KioskController {
        +press(doctorId, patientId, hour) String
    }
    class AppointmentService {
        +book(doctorId, patientId, hour) Appointment
        +scheduleFor(doctorId) List
    }
    class Appointment {
        +checkClinicHours(hour)$
    }
    class AppointmentRepository {
        <<interface>>
        +nextId() String
        +save(a)
        +findByDoctorAndHour(doctorId, hour) Optional
        +findByDoctor(doctorId) List
    }
    class InMemoryAppointmentRepository
    AppointmentController --> AppointmentService
    KioskController --> AppointmentService
    AppointmentService --> Appointment
    AppointmentService --> AppointmentRepository
    AppointmentRepository <|.. InMemoryAppointmentRepository
```

Two presentation entry points share one business layer, and persistence plugs in by implementing an interface the business layer owns; no arrow points upward.

## When to use it and when not to

| Good fit | Poor fit or needs care |
|---|---|
| Typical business apps: booking, banking, e-commerce back offices | Tiny utilities and scripts, where three layers are pure ceremony |
| Several entry points (web, mobile API, batch jobs) sharing the same rules | Event-driven or streaming systems where data flows through stages rather than down a stack |
| Teams that need an obvious, widely understood structure | Hot paths where extra mapping between layers measurably costs too much |
| LLD interviews as a starting skeleton | Domains with many features, unless combined with vertical slices |

Trade-offs: layers add mapping code (request DTO to command to entity to row) and can produce pass-through services that just forward calls. A thin service is fine if it is the guaranteed home for rules; an empty one that controllers bypass is not. Layers also tempt teams into the "lasagna" problem: so many layers that a one-line change touches six files.

## Real-world usage

- **JDBC itself:** application code calls the `java.sql` interfaces (`Connection`, `PreparedStatement`), vendor drivers implement them, and the driver speaks the database's wire protocol. Each layer uses only the one below, and swapping databases means swapping the driver jar.
- **ArchUnit:** its `Architectures.layeredArchitecture()` API lets a JUnit test declare layers by package and assert, for example, that the persistence layer may only be accessed by the service layer.
- **Package-private visibility:** putting each layer in its own package and making implementation classes package-private (exposing only the interface and a factory) stops other layers from even naming them; the compiler rejects the import.
- **Multi-module builds:** splitting `web`, `service` and `persistence` into separate Maven or Gradle modules, where `web` does not declare a dependency on `persistence`, makes an illegal import a compile error.
- **Network stacks** such as the TCP/IP model are the classic non-business example: each layer uses only the one below and offers a service to the one above.

## In an LLD interview

Layering is the frame you draw first; the problem-specific design lives inside the business layer.

- **ATM:** an `AtmController` reads keypad input, a `WithdrawalService` enforces balance, daily limit and note denominations, and an `AccountRepository` stores balances. Interviewers check that the daily limit is not in the controller.
- **Library or hotel booking:** `BookingController` to `BookingService` to `RoomRepository`, with availability and overlap rules only in the service.
- **Splitwise:** an `ExpenseController` accepts "add expense" requests, `ExpenseService` splits amounts and updates balances, and `ExpenseRepository` / `BalanceRepository` persist them. Equal versus exact splits belong to the business layer (often as a [Strategy](#strategy)).

**What to say:** "I will structure this in three layers. Controllers handle input format and map results to responses. Services hold every business rule, so all entry points share them. Repositories sit behind interfaces that the service layer owns, implemented in memory for now. Dependencies only point downward, and data and errors are translated at each boundary."

**Red flags interviewers notice:**

- Validation of business limits inside the controller or UI.
- Services that accept `HttpExchange` (or any web request type) or return HTTP status codes.
- Repositories that send emails, apply discounts or call services.
- A "manager", "helper" and "util" layer with no distinct responsibility.

## Common mistakes

- **Business rules in controllers.** The clinic-hours check in the web controller means the kiosk path skips it. Fix: move it to the service, where every entry point must pass.
- **Upward dependencies.** A repository that calls a service or publishes UI events creates cycles. Fix: return data and let the service decide; use events published by the business layer if others must react.
- **Skipping the service for writes.** Relaxed layering is acceptable for simple reads, but writes that bypass the service bypass validation. Fix: route every write through a use case method.
- **Leaking technology types across layers.** An `HttpExchange` in a service or a `java.sql.Connection` in a controller couples layers to technologies. Fix: map to plain values at the boundary.
- **Persistence layer making decisions.** Defaulting values, checking limits or sending emails in `save()` hides rules. Fix: `save()` stores; the service decides.
- **Treating layers as a goal.** A "manager" layer and a "helper" layer with no distinct job only add indirection. Fix: every layer needs a responsibility you can state in one sentence.

## Interview questions

**Q: What are the standard layers and what goes in each?**
Presentation handles input parsing, calling use cases and formatting responses. Business holds use cases and rules. Persistence stores and retrieves data. Some designs split business into application (orchestration) and domain (entities and rules).

**Q: Why must dependencies only point downward?**
So that lower layers can be developed, reused and tested without the upper ones, and so that changes to the UI never ripple into rules or storage. Upward dependencies create cycles that make every layer depend on every other.

**Q: What is the difference between strict and relaxed layering?**
Strict layering allows calls only to the immediately lower layer. Relaxed layering lets a layer call any lower layer, for example a controller reading a repository. Relaxed is convenient for reads but risks bypassing business rules on writes.

**Q: How does layered architecture relate to hexagonal or clean architecture?**
In plain layering the business layer depends on the persistence layer. In hexagonal and clean architecture, the business layer defines interfaces (ports) and persistence implements them (adapters), so all dependencies point toward the domain. Putting the repository interface in the business layer is the first step.

**Q: Where should input validation go?**
Format validation (is the hour a number, is the field present) in presentation. Business validation (is the hour within clinic hours, is the slot free) in the business layer. Database constraints are a final safety net for races, not the primary check.

**Q: How would you enforce layer rules in a real codebase?**
Use packages per layer with package-private classes where possible, review imports, and add architecture tests with ArchUnit that fail the build when, say, a repository imports a controller. Separate build modules per layer turn an illegal import into a compile error.

**Q: Should the domain entity be returned all the way to the controller?**
It is acceptable in small apps as long as the controller maps it to a response DTO and never exposes it directly as the API contract. Exposing entities directly ties the public JSON shape to the domain and, with ORMs, can trigger lazy-loading errors after the transaction ends.

**Q: Follow-up: a new batch job must import 10,000 appointments overnight. Does it go through the service layer?**
Yes for the rules: it is just another entry point, like the kiosk, so it should call the same use case and get the same clinic-hours and overlap checks. For speed, the service can offer a bulk method that validates all items and saves them through a batch repository call, but the job must not write rows directly.

**Q: Follow-up: every request now needs an audit log entry. Which layer adds it?**
Not every controller and not inside each repository method. A cross-cutting concern like this is best handled by a decorator around the service, a `java.lang.reflect.Proxy`-based interceptor, or a [middleware](#middlewares) filter chain in front of the controllers, so the rule is applied once and the layers stay focused.

## Practice

Design the withdrawal flow of an ATM. The keypad sends the amount as text. Rules: the amount must be a positive multiple of 100, the customer cannot withdraw more than 20,000 per day, and cannot go below zero balance. The screen must show a friendly message for bad input, a decline reason for broken rules, and the new balance on success. Lay it out in presentation, business and persistence layers with an in-memory store.

**Hint:** Let the controller handle "not a number" and translate a single domain exception into screen text; keep every rule in the service.

<details>
<summary>Show solution</summary>

`AtmController` deals only with keypad text and screen messages. `WithdrawalService` owns all three rules and the order they are checked in, so a mobile-banking controller could reuse it unchanged. `AccountRepository` is an interface the business layer owns; the in-memory version just stores immutable `Account` objects.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        AccountRepository repo = new InMemoryAccountRepository();
        repo.save(new Account("ACC-1", 30_000, 0));
        AtmController atm = new AtmController(new WithdrawalService(repo));

        System.out.println(atm.withdraw("ACC-1", "15000"));
        System.out.println(atm.withdraw("ACC-1", "abc"));
        System.out.println(atm.withdraw("ACC-1", "250"));
        System.out.println(atm.withdraw("ACC-1", "6000"));   // breaks daily limit of 20000
        System.out.println(atm.withdraw("ACC-1", "5000"));
        System.out.println(atm.withdraw("ACC-9", "100"));
        System.out.println(atm.balance("ACC-1"));
    }
}

// ---------- Presentation: parse keypad input, map outcomes to screen text ----------
class AtmController {
    private final WithdrawalService service;
    AtmController(WithdrawalService service) { this.service = service; }

    String withdraw(String accountId, String amountText) {
        int amount;
        try { amount = Integer.parseInt(amountText); }
        catch (NumberFormatException e) { return "SCREEN: please enter digits only"; }
        try {
            return "SCREEN: dispensing " + amount + ", balance " + service.withdraw(accountId, amount);
        } catch (WithdrawalRejected e) {
            return "SCREEN: declined (" + e.getMessage() + ")";
        }
    }
    String balance(String accountId) { return "SCREEN: balance " + service.balance(accountId); }
}

// ---------- Business: every withdrawal rule lives here ----------
class WithdrawalService {
    static final int DAILY_LIMIT = 20_000;
    private final AccountRepository accounts;
    WithdrawalService(AccountRepository accounts) { this.accounts = accounts; }

    int withdraw(String accountId, int amount) {
        Account acc = accounts.findById(accountId).orElseThrow(() -> new WithdrawalRejected("unknown account"));
        if (amount <= 0 || amount % 100 != 0) throw new WithdrawalRejected("amount must be a multiple of 100");
        if (acc.withdrawnToday() + amount > DAILY_LIMIT) throw new WithdrawalRejected("daily limit " + DAILY_LIMIT);
        if (amount > acc.balance()) throw new WithdrawalRejected("insufficient funds");
        Account updated = new Account(acc.id(), acc.balance() - amount, acc.withdrawnToday() + amount);
        accounts.save(updated);
        return updated.balance();
    }
    int balance(String accountId) { return accounts.findById(accountId).map(Account::balance).orElse(0); }
}

class WithdrawalRejected extends RuntimeException { WithdrawalRejected(String m) { super(m); } }

final class Account {
    private final String id;
    private final int balance, withdrawnToday;
    Account(String id, int balance, int withdrawnToday) {
        this.id = id; this.balance = balance; this.withdrawnToday = withdrawnToday;
    }
    String id() { return id; }
    int balance() { return balance; }
    int withdrawnToday() { return withdrawnToday; }
}

// ---------- Persistence: store and load only ----------
interface AccountRepository {
    Optional<Account> findById(String id);
    void save(Account account);
}

class InMemoryAccountRepository implements AccountRepository {
    private final Map<String, Account> rows = new HashMap<>();
    public Optional<Account> findById(String id) { return Optional.ofNullable(rows.get(id)); }
    public void save(Account account) { rows.put(account.id(), account); }
}
```

```output
SCREEN: dispensing 15000, balance 15000
SCREEN: please enter digits only
SCREEN: declined (amount must be a multiple of 100)
SCREEN: declined (daily limit 20000)
SCREEN: dispensing 5000, balance 10000
SCREEN: declined (unknown account)
SCREEN: balance 10000
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Three layers | Presentation, business, persistence |
| Dependency rule | Only downward, never upward |
| Rules live in | Business layer, shared by every entry point |
| Interfaces | Business layer owns repository interfaces |
| Boundaries | Translate data shapes and exceptions at each layer edge |
| Strict vs relaxed | Relaxed may skip layers; risky for writes |
| Enforcement | Packages, package-private classes, build modules, ArchUnit; names alone enforce nothing |
| Scaling | Combine layers with vertical feature slices |

## Quiz

```quiz
[
  {"q": "A kiosk allows bookings outside clinic hours while the website does not. What is the most likely design flaw?", "options": ["The database lacks an index", "The clinic-hours rule lives in the web controller instead of the business layer", "The repository is not a singleton", "The kiosk uses a different JSON library"], "answer": 1, "why": "Rules placed in one presentation path are skipped by other entry points."},
  {"q": "Which dependency violates layered architecture?", "options": ["Controller calls service", "Service calls repository interface", "Repository implementation calls the controller to refresh a page", "Service throws a domain exception"], "answer": 2, "why": "Lower layers must never depend on higher layers."},
  {"q": "Where should the AppointmentRepository interface live to decouple business code from storage?", "options": ["In the business layer", "In the presentation layer", "Inside the JDBC driver", "In the test folder only"], "answer": 0, "why": "When the business layer owns the interface, persistence depends on it rather than the reverse."},
  {"q": "A team names classes FooController, FooService and FooRepository and assumes layer rules are now enforced. What is true?", "options": ["The JVM refuses to let a repository call a controller", "The compiler rejects upward imports", "Names only label components; enforcement needs packages, visibility, build modules or tests like ArchUnit", "Layering is enforced only in production builds"], "answer": 2, "why": "A naming convention documents intent but nothing stops a repository from importing a controller unless visibility, modules or tests forbid it."},
  {"q": "A nightly import job needs to load 10,000 appointments. What is the best design?", "options": ["Write rows directly with JDBC to skip the slow service", "Call the business layer (possibly a bulk method) so the same rules apply", "Copy the clinic-hours check into the job", "Disable validation during the import window"], "answer": 1, "why": "A batch job is just another entry point and must go through the layer that owns the rules."}
]
```
