---
title: DTOs (Data Transfer Objects)
importance: Medium
minutes: 16
summary: What DTOs are, why API and messaging boundaries need them, how to map between DTOs and domain objects, and when a DTO layer is just ceremony.
---

> **In one line:** A DTO is a simple, behaviour-free object whose only job is to carry data across a boundary, such as an HTTP API, a message queue or a service call, in a shape that suits that boundary.

> **Analogy:** A DTO is like the customs declaration form you fill in at an airport. It does not contain your whole suitcase, your diary or your house keys; it contains exactly the fields the border needs, in the format the border expects, and it stays the same even if you repack your bag. Where the analogy breaks: customs forms rarely change, while API DTOs do evolve, so they need versioning discipline.

An e-commerce backend returns its `Customer` domain object straight from the REST endpoint, letting the JSON library serialise every getter. It works until a developer adds a `passwordHash` field to `Customer` for a login feature and it starts appearing in the public `/customers/42` response. A month later, the domain team renames `phone` to `mobileNumber`, and the mobile app breaks because the JSON key changed. The internal model and the external contract were the same object, so every internal change became an external one.

## The idea

A DTO decouples *how data travels* from *how the [domain model](#domain-models) represents it*. The pattern was named in Martin Fowler's *Patterns of Enterprise Application Architecture* (2002), originally to bundle many values into one object to reduce the number of expensive remote calls. Today its main value is as a **contract** at a boundary.

| | Domain object | DTO |
|---|---|---|
| Purpose | Model the business and enforce rules | Carry data across a boundary |
| Behaviour | Rich: `placeOrder()`, `cancel()` | None, beyond trivial formatting |
| Shape | Designed for business logic | Designed for the consumer (screen, API client, topic) |
| Stability | Changes as the domain evolves | Versioned; changes carefully |
| Contains secrets? | Possibly (hashes, internal flags) | Only what the consumer may see |
| Java form | Class with invariants | Small immutable final class with getters and format checks in the constructor |

> **Key insight:** A DTO is a promise to someone outside your code. The domain model is free to change every sprint precisely because the DTO absorbs those changes at the edge. If your domain class is also your JSON contract, you have made every refactor a potential breaking change for clients.

### Request versus response DTOs

Use separate types for input and output. A `CreateCustomerRequest` has the fields a client may send (name, email, password); a `CustomerResponse` has what the client may see (ID, name, masked email). Using one type for both lets clients set fields they shouldn't, such as `id` or `role`. This class of bug is called *mass assignment* (or over-posting), and it appears in the OWASP API security guidance.

> **Watch out:** Annotating domain fields with `@JsonIgnore` looks like a shortcut, but it is a deny-list: every new sensitive field is exposed until someone remembers to annotate it. A response DTO is an allow-list: only fields you deliberately add are ever sent.

### Shapes for different consumers

DTOs are shaped for whoever reads them, so one domain object can have several:

- **Summary vs detail**: an `OrderSummary` for a list screen (ID, status, total) and an `OrderDetail` for the order page (lines, address, timeline).
- **Assembled views**: one response that combines data from several aggregates (order, restaurant, rider) so a mobile client makes one call instead of three. This is the original "reduce remote calls" motivation.
- **Events and messages**: an `OrderPlacedEvent` published to a broker is a DTO too. It is consumed by other services, so it needs the same care as a public API: additive changes, explicit versions, no internal fields.

### Mapping

Something has to convert DTOs to domain objects and back. Options:

- **Hand-written mappers**: a static `from(Customer)` factory on the DTO or a small mapper class. Explicit and easy to debug.
- **MapStruct**: generates mapping code at compile time from annotated interfaces; fast and type-checked.
- **ModelMapper** and similar reflection-based libraries: less code, but mapping errors appear at runtime.

Where mapping lives matters: it belongs at the boundary (controller, message adapter), not inside domain objects; in a [Layered Architecture](#layered-architecture) that means the presentation or integration layer. The domain should not know about API shapes. A static `CustomerResponse.from(customer)` is fine because the dependency points from the DTO to the domain, never the other way.

### Validation

Request DTOs are where syntactic validation happens: non-blank, valid email format, max length. In plain Java the DTO's constructor checks these and throws `IllegalArgumentException`, which the boundary code turns into a 400 response; annotation-based validation libraries automate the same checks. Business rules, such as "email must be unique" or "this customer may not order", still belong in the domain or service layer because they apply to every entry point, including batch jobs and message consumers.

### Evolving a DTO contract

Treat DTO changes like API changes. Adding an optional field is usually safe if clients ignore unknown fields. Renaming or removing a field, changing a type, or changing meaning is breaking: add the new field alongside the old one, deprecate, and remove only after clients migrate, or introduce a versioned DTO (`v2`). PATCH-style partial updates need special care, because "field absent" and "field set to null" mean different things.

> **Interview tip:** In API-heavy LLD questions, say "request DTOs in, response DTOs out, domain objects never cross the boundary" early. Then you can sketch controllers in one line each and spend your time on the domain, which is what the interviewer actually wants to see.

## How it works in code

### Before: domain object as API response

```java
import java.util.*;

class Customer {
    long id; String name; String email; String phone;
    String passwordHash; boolean fraudFlag; String role = "USER";
    Customer(long id, String name, String email, String phone, String passwordHash) {
        this.id = id; this.name = name; this.email = email; this.phone = phone; this.passwordHash = passwordHash;
    }
}

public class Main {
    // stand-in for a JSON library serialising every field
    static String toJson(Customer c) {
        return "{\"id\":" + c.id + ",\"name\":\"" + c.name + "\",\"email\":\"" + c.email
            + "\",\"phone\":\"" + c.phone + "\",\"passwordHash\":\"" + c.passwordHash
            + "\",\"fraudFlag\":" + c.fraudFlag + ",\"role\":\"" + c.role + "\"}";
    }

    // stand-in for binding request JSON straight onto the entity
    static void bind(Customer c, Map<String, String> body) {
        if (body.containsKey("name")) c.name = body.get("name");
        if (body.containsKey("role")) c.role = body.get("role");
    }

    public static void main(String[] args) {
        Customer c = new Customer(42, "Asha", "asha@example.com", "9876543210", "$2a$10$Xyz");
        System.out.println(toJson(c));
        Map<String, String> body = new HashMap<>();
        body.put("name", "Asha K");
        body.put("role", "ADMIN");                     // client escalates itself
        bind(c, body);
        System.out.println("role after update: " + c.role);
    }
}
```

```output
{"id":42,"name":"Asha","email":"asha@example.com","phone":"9876543210","passwordHash":"$2a$10$Xyz","fraudFlag":false,"role":"USER"}
role after update: ADMIN
```

The response leaks the password hash and an internal fraud flag, and the update request lets a client make itself an admin.

### After: request and response DTOs with an explicit mapper

```java
import java.util.*;

class Customer {                                   // domain object
    private final long id;
    private String name;
    private final String email;
    private final String passwordHash;
    private final String role;

    Customer(long id, String name, String email, String passwordHash) {
        this.id = id; this.name = name; this.email = email; this.passwordHash = passwordHash; this.role = "USER";
    }
    void rename(String newName) {
        if (newName == null || newName.trim().isEmpty()) throw new IllegalArgumentException("name required");
        this.name = newName;
    }
    long id() { return id; }
    String name() { return name; }
    String email() { return email; }
    String role() { return role; }
}

final class UpdateCustomerRequest {               // only what a client may change
    private final String name;

    UpdateCustomerRequest(String name) {
        if (name == null || name.trim().isEmpty()) throw new IllegalArgumentException("name must not be blank");
        if (name.length() > 50) throw new IllegalArgumentException("name too long");
        this.name = name;
    }
    String name() { return name; }
}

final class CustomerResponse {
    private final long id;
    private final String name;
    private final String maskedEmail;

    private CustomerResponse(long id, String name, String maskedEmail) {
        this.id = id; this.name = name; this.maskedEmail = maskedEmail;
    }

    static CustomerResponse from(Customer c) {
        String e = c.email();
        String masked = e.charAt(0) + "***" + e.substring(e.indexOf('@'));
        return new CustomerResponse(c.id(), c.name(), masked);
    }
    String toJson() { return "{\"id\":" + id + ",\"name\":\"" + name + "\",\"email\":\"" + maskedEmail + "\"}"; }
}

class CustomerController {
    private final Map<Long, Customer> repo = new HashMap<>();
    CustomerController() { repo.put(42L, new Customer(42, "Asha", "asha@example.com", "$2a$10$Xyz")); }

    String get(long id) { return CustomerResponse.from(repo.get(id)).toJson(); }

    String update(long id, UpdateCustomerRequest req) {
        Customer c = repo.get(id);
        c.rename(req.name());                      // the domain applies the change
        return CustomerResponse.from(c).toJson();
    }
    String roleOf(long id) { return repo.get(id).role(); }
}

public class Main {
    public static void main(String[] args) {
        CustomerController api = new CustomerController();
        System.out.println("GET  " + api.get(42));
        System.out.println("PUT  " + api.update(42, new UpdateCustomerRequest("Asha K")));
        System.out.println("role is still " + api.roleOf(42));
        try {
            api.update(42, new UpdateCustomerRequest("  "));
        } catch (IllegalArgumentException e) {
            System.out.println("400 Bad Request: " + e.getMessage());
        }
    }
}
```

```output
GET  {"id":42,"name":"Asha","email":"a***@example.com"}
PUT  {"id":42,"name":"Asha K","email":"a***@example.com"}
role is still USER
400 Bad Request: name must not be blank
```

The response DTO exposes exactly three fields, with the email masked, so a new internal field can't leak by accident. The request DTO only has `name`, so there is no way to send `role`. Basic validation happens in the request DTO's constructor, so an invalid request object can't even be created, and the domain's `rename` still enforces its own rule. Both DTOs are immutable final classes: private final fields, no setters. If the domain renames `email` internally, only `CustomerResponse.from` changes; the JSON contract stays the same.

## Diagram

```mermaid
sequenceDiagram
    participant Client
    participant Ctl as CustomerController
    participant Req as UpdateCustomerRequest
    participant Dom as Customer
    participant Res as CustomerResponse
    Client->>Req: JSON body name only
    Note over Req: constructor validates
    Client->>Ctl: update(42, request)
    Ctl->>Dom: rename(req.name())
    Ctl->>Res: CustomerResponse.from(customer)
    Res-->>Ctl: id, name, maskedEmail
    Ctl-->>Client: toJson()
```

The two DTOs exist only at the `CustomerController` boundary: the request carries the one field a client may change, the response carries the three fields a client may see, and the `Customer` domain object never leaves the server.

## When to use it and when not to

| Use DTOs when | Skip or simplify when |
|---|---|
| Exposing a public or mobile API with a stable contract | A small internal tool where the API and model are owned together and change together |
| The domain has sensitive or internal fields | The "domain object" is already a plain data class with nothing to hide |
| The consumer needs a different shape (flattened, aggregated) | You would be copying 1:1 with no difference at all, and expect none |
| Publishing events to other services | Inside a single module, between your own layers, with no boundary |

Trade-off: DTOs mean extra types and mapping code that must be kept in sync. Tools like MapStruct reduce the boilerplate. The real cost to watch is mapping layers multiplying: Entity to Domain to Service DTO to API DTO, for a CRUD app that needs one. A good rule is one DTO per *real* boundary (HTTP, messaging, other team), not per layer.

## Real-world usage

- **Java RMI and `java.io.Serializable`**: objects passed to a remote method are copied by value, so coarse-grained serialisable DTOs that carry everything a screen needs in one call were the original remote-facade pattern.
- **Jackson** can deserialise into immutable DTOs through a constructor annotated with `@JsonCreator`, so request classes don't need setters or a no-argument constructor.
- **MapStruct** generates type-safe mapping code at compile time from interfaces annotated with `@Mapper`.
- **JDBC summary queries**: a repository method that runs `SELECT id, status, total FROM orders` and maps each `ResultSet` row straight into an `OrderSummary` DTO lets a list screen fetch only the columns it shows.
- **Protocol Buffers / gRPC** generate immutable message classes with builders, which are DTOs for service-to-service calls with explicit field numbers for safe evolution.

## In an LLD interview

DTOs show up whenever a design has an API or events:

- **Food delivery:** `PlaceOrderRequest` (restaurant ID, item IDs and quantities, address ID) in, `OrderTrackingResponse` (status, ETA, rider first name, masked phone) out. The `Order` aggregate with its pricing rules never leaves the service.
- **BookMyShow:** a `SeatMapResponse` that flattens a `Show` and its seats into rows of codes and statuses for the UI, and a `BookingRequest` that only accepts seat IDs, never prices, so clients can't choose their own price.
- **Notification service:** a `NotificationRequest` DTO (template ID, recipient ID, parameters) accepted from other services, decoupled from internal `Template` and `Channel` objects.

**What to say:** "At the API boundary I use separate request and response DTOs, small immutable classes. Request DTOs carry only fields the client may set and do format validation; business rules stay in the domain. Response DTOs are an allow-list of what the client may see, shaped for the screen. Mapping lives at the boundary, and DTO fields are treated as a versioned contract."

**Red flags interviewers notice:**

- Returning persistence entities or domain objects directly from controllers.
- Request DTOs that accept prices, totals, roles or IDs the server should decide.
- Business logic inside DTOs.
- Four layers of near-identical DTOs for a simple CRUD feature.

## Common mistakes

- **Serialising entities directly.** Leaks fields, couples the API to the domain, and with an ORM can trigger lazy-loading exceptions or huge object graphs. Fix: map to a response DTO.
- **One DTO for request and response.** Lets clients send fields like `id` or `role`. Fix: separate request and response types.
- **Business logic in DTOs.** Fix: keep DTOs dumb; pricing or eligibility rules belong in the domain.
- **Mapping inside domain objects.** `Customer.toResponse()` makes the domain depend on API concerns. Fix: put mapping at the boundary.
- **Changing DTO fields casually.** Renaming a field is a breaking change for clients. Fix: add fields, deprecate, and version.
- **Mapping layers with no purpose.** Three nearly identical DTOs per entity "just in case" is overengineering. Fix: apply [YAGNI (You Aren’t Gonna Need It)](#yagni-you-arent-gonna-need-it).
- **Trusting client-sent derived values.** Accepting a `total` in a request DTO lets clients set their own price. Fix: accept only inputs and compute derived values on the server.

## Interview questions

**Q: Why not return persistence entities directly from an HTTP handler?**
It exposes internal and sensitive fields, ties the public contract to the persistence model, and can trigger lazy-loading errors or serialise large object graphs. A response DTO controls exactly what goes out.

**Q: What is the difference between a DTO and a value object?**
A value object is a domain concept with behaviour and invariants, like `Money`. A DTO is a boundary concept with no behaviour, shaped for transport. Both are often small immutable classes, but they serve different layers. See [Value Objects vs Entities](#value-objects-vs-entities).

**Q: Where should validation happen when using DTOs?**
Format and required-field checks on the request DTO at the boundary, for fast, clear 400 responses. Business rules in the domain or service layer, because they apply regardless of which entry point is used.

**Q: What is mass assignment and how do DTOs prevent it?**
Binding all request fields onto an internal object, which lets attackers set fields like `role` or `balance`. A request DTO that declares only the allowed fields makes it impossible to send the others.

**Q: How do you map between DTOs and domain objects?**
With hand-written mapper methods for small projects, or a compile-time generator like MapStruct for larger ones. Keep the mapping in the boundary layer so the domain stays unaware of API shapes.

**Q: Are DTOs always necessary?**
No. They pay off at real boundaries: public APIs, other teams, events. For a small internal service where model and API evolve together, an extra layer may just duplicate code.

**Q: Why make DTOs small immutable final classes?**
Final fields and no setters mean a DTO can't be changed after it has been validated, so it is safe to pass between threads and layers ([Immutability](#immutability)). The constructor is a natural place for format checks or normalisation, and a hand-written `toString` makes them easy to log and assert in tests. (Records in later Java versions generate the same shape in one line.)

**Q: Follow-up: a mobile app still reads `phone`, but the domain renamed it to `mobileNumber`. How do you ship the rename without breaking the app?**
Keep the DTO field `phone` and change only the mapper to read `mobileNumber`. If the API itself must change, add `mobileNumber` alongside `phone`, mark `phone` deprecated, and remove it after clients have migrated or in a new API version.

**Q: Follow-up: should a request DTO for placing an order include the item prices?**
No. Prices are server-side facts, and accepting them lets a client choose what it pays. The request carries item IDs and quantities; the domain looks up current prices, applies offers and computes the total, which is then returned in the response DTO.

## Practice

A food delivery app needs an order-tracking endpoint. Write a `PlaceOrderRequest` DTO (restaurant ID and a map of item ID to quantity, rejecting empty orders and quantities outside 1 to 10) and an `OrderTrackingResponse` DTO assembled from three domain objects: `Order` (ID, status, total in paise), `Restaurant` (name, internal commission rate) and `Rider` (name, phone). The response must show the rider's first name and a masked phone, the total formatted in rupees, and must not expose the commission rate. Put the mapping in an `OrderMapper` class.

**Hint:** The response is an allow-list: list exactly the fields the app shows, then write one static method that builds it from the three domain objects.

<details>
<summary>Show solution</summary>

The request DTO accepts only inputs the customer controls and validates their format. The response DTO combines three aggregates into the single shape the tracking screen needs, so the app makes one call, and the commission rate and full phone number never leave the server.

```java
import java.util.*;

// domain objects (kept minimal here)
class Restaurant {
    final String id, name; final double commissionRate;
    Restaurant(String id, String name, double commissionRate) { this.id = id; this.name = name; this.commissionRate = commissionRate; }
}
class Rider {
    final String fullName, phone;
    Rider(String fullName, String phone) { this.fullName = fullName; this.phone = phone; }
}
class Order {
    final String id, status; final long totalPaise;
    Order(String id, String status, long totalPaise) { this.id = id; this.status = status; this.totalPaise = totalPaise; }
}

final class PlaceOrderRequest {
    private final String restaurantId;
    private final Map<String, Integer> items;

    PlaceOrderRequest(String restaurantId, Map<String, Integer> items) {
        if (items == null || items.isEmpty()) throw new IllegalArgumentException("order has no items");
        for (Map.Entry<String, Integer> e : items.entrySet()) {
            Integer qty = e.getValue();
            if (qty == null || qty < 1 || qty > 10) throw new IllegalArgumentException("bad quantity for " + e.getKey());
        }
        this.restaurantId = restaurantId;
        this.items = Collections.unmodifiableMap(new HashMap<>(items));
    }
    String restaurantId() { return restaurantId; }
    Map<String, Integer> items() { return items; }
}

final class OrderTrackingResponse {
    private final String orderId, status, restaurant, rider, riderPhone, total;

    OrderTrackingResponse(String orderId, String status, String restaurant, String rider,
                          String riderPhone, String total) {
        this.orderId = orderId; this.status = status; this.restaurant = restaurant;
        this.rider = rider; this.riderPhone = riderPhone; this.total = total;
    }

    @Override public String toString() {
        return "OrderTrackingResponse[orderId=" + orderId + ", status=" + status + ", restaurant=" + restaurant
            + ", rider=" + rider + ", riderPhone=" + riderPhone + ", total=" + total + "]";
    }
}

final class OrderMapper {
    private OrderMapper() {}
    static OrderTrackingResponse toTracking(Order o, Restaurant r, Rider rider) {
        String firstName = rider.fullName.split(" ")[0];
        String phone = rider.phone;
        String masked = "******" + phone.substring(phone.length() - 4);
        String total = String.format("Rs %d.%02d", o.totalPaise / 100, o.totalPaise % 100);
        return new OrderTrackingResponse(o.id, o.status, r.name, firstName, masked, total);
    }
}

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> items = new HashMap<>();
        items.put("dosa", 2);
        items.put("coffee", 1);
        PlaceOrderRequest ok = new PlaceOrderRequest("R-7", items);
        System.out.println("Accepted request for " + ok.restaurantId() + " with " + ok.items().size() + " item types");

        List<Map<String, Integer>> badOrders = Arrays.asList(
                Collections.<String, Integer>emptyMap(), Collections.singletonMap("dosa", 25));
        for (Map<String, Integer> bad : badOrders) {
            try {
                new PlaceOrderRequest("R-7", bad);
            } catch (IllegalArgumentException e) {
                System.out.println("400 Bad Request: " + e.getMessage());
            }
        }

        Order order = new Order("ORD-88", "OUT_FOR_DELIVERY", 45050);
        Restaurant restaurant = new Restaurant("R-7", "Dosa Hut", 0.18);
        Rider rider = new Rider("Kiran Kumar", "9876501234");
        System.out.println(OrderMapper.toTracking(order, restaurant, rider));
    }
}
```

```output
Accepted request for R-7 with 2 item types
400 Bad Request: order has no items
400 Bad Request: bad quantity for dosa
OrderTrackingResponse[orderId=ORD-88, status=OUT_FOR_DELIVERY, restaurant=Dosa Hut, rider=Kiran, riderPhone=******1234, total=Rs 450.50]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Purpose | Carry data across a boundary as a contract |
| Behaviour | None; logic stays in the domain |
| Separate types | Request DTO vs response DTO |
| Security | Allow-list prevents leaks and mass assignment |
| Shapes | Summary, detail, assembled views, events |
| Mapping | At the boundary; manual or MapStruct |
| Evolution | Add fields freely; rename or remove only with deprecation or versions |
| Java form | Usually a small immutable final class |

## Quiz

```quiz
[
  {"q": "What is the main reason to use a separate request DTO for updates?", "options": ["It is faster to serialise", "Only allowed fields can be sent, preventing mass assignment", "Java 8 requires it", "It removes the need for a database"], "answer": 1, "why": "Fields not declared on the request DTO simply cannot be set by the client."},
  {"q": "Where should the mapping from Customer to CustomerResponse live?", "options": ["Inside the Customer domain class", "In the database layer", "At the boundary, such as the controller or a mapper", "In a static field on the DTO"], "answer": 2, "why": "Keeping mapping at the boundary stops the domain depending on API shapes."},
  {"q": "Which belongs in a DTO?", "options": ["Fields shaped for the consumer and nothing else", "A method that calculates the order discount", "A password hash", "A JPA lazy-loaded collection"], "answer": 0, "why": "DTOs carry only what the consumer needs, without behaviour or secrets."},
  {"q": "Why is a response DTO safer than putting @JsonIgnore on sensitive domain fields?", "options": ["@JsonIgnore does not work on final classes", "It serialises faster", "@JsonIgnore is deprecated", "A DTO is an allow-list, so new internal fields are never exposed by default"], "answer": 3, "why": "With ignore annotations every new sensitive field leaks until someone remembers to annotate it."},
  {"q": "A PlaceOrderRequest includes a totalAmount field that the server trusts. What is the problem?", "options": ["Final classes cannot hold numbers", "Clients can choose their own price; totals must be computed on the server", "It breaks JSON parsing", "Nothing, it saves computation"], "answer": 1, "why": "Derived, security-relevant values like prices must be computed from server-side data, not accepted from clients."}
]
```
