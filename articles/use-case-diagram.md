---
title: Use Case Diagram
importance: Medium
minutes: 17
summary: How use case diagrams capture actors, goals, the system boundary and include/extend, and how to use one to scope an LLD problem in minutes.
---

> **In one line:** A use case diagram shows who interacts with a system (actors) and what goals they can achieve with it (use cases), drawn inside a boundary that marks what the system is responsible for.

> **Analogy:** A use case diagram is the menu and the floor plan of a restaurant, not the kitchen recipes. It tells you who comes in (diners, delivery riders, suppliers), what each can ask for, and where the restaurant's responsibility ends. It deliberately says nothing about how a dish is cooked, which is why it is a scoping tool and not a design.

An interviewer says "design a hotel booking system" and stops talking. Do guests book online, or does a receptionist do it at the desk? Who checks people in? Does the system take payments itself or call a gateway? If you start drawing classes now you will guess, and half the guesses will be wrong. A use case diagram is a two-minute way to list the actors and their goals, confirm them with the interviewer, and draw a clear line around what you are going to design. Done well, it also hands you the list of public methods you will write next.

## The idea

A use case diagram answers "what does the system do, and for whom?" It says nothing about how. It belongs to the behavioural family of UML diagrams, but in practice it is a requirements tool: it is the bridge between [requirement clarification](#requirement-clarification) and [identifying entities](#identifying-entities). Ivar Jacobson introduced use cases in the late 1980s, before UML existed, and they came into UML with him.

| Element | Notation | Meaning |
|---|---|---|
| Actor | Stick figure (or a box marked `<<actor>>`) | A role outside the system that interacts with it: a person, another system, or time |
| Use case | Oval with a verb phrase | A goal an actor achieves, such as "Book room" |
| System boundary (subject) | Rectangle around the use cases | What is inside your design and what is outside |
| Association | Solid line from actor to use case | This actor takes part in this use case |
| `<<include>>` | Dashed arrow from base to included case | The base use case always performs the included one |
| `<<extend>>` | Dashed arrow from extension to base | The extension optionally adds behaviour under a condition |
| Generalisation | Solid line with hollow triangle | One actor or use case is a specialised form of another |

### Actors are roles, not people

"Meera" is not an actor; "Guest" is. The same person can be a Guest on Friday and a Receptionist on Monday. External systems are actors too: a payment gateway or an SMS provider sits outside the boundary because you call it but do not design it. **Primary actors** start a use case to reach their own goal and are conventionally drawn on the left; **secondary actors** are systems or people the system calls to get its work done and go on the right. Time can be an actor as well, for example a scheduler that releases unpaid holds every fifteen minutes.

> **Watch out:** Your own database is not an actor. It is inside the system you are designing. Only things you call but do not build, such as a third-party payment gateway or an email service, sit outside the boundary.

### What makes a good use case

A use case is a goal that delivers value to an actor and makes sense on its own: "Book room", "Cancel booking", "Check in guest". A useful test is whether the actor would walk away satisfied if only that use case happened. "Enter dates" fails the test; it is a step inside "Book room". Name use cases with a verb and an object, from the actor's point of view.

Behind each oval there is usually a textual description: preconditions, a main success scenario as numbered steps, and alternate flows ("room no longer available", "payment declined"). The diagram is just an index of these. In an interview you rarely write them out, but saying "the alternate flow for Book room is a declined payment, which releases the hold" shows you know they exist.

### Include versus extend

This is the part interviewers like to probe.

- **Include** is mandatory reuse. "Book room" always includes "Validate dates". The arrow points from the base to the included case. The base is incomplete without it, like a function that always calls a helper.
- **Extend** is optional, conditional behaviour. "Apply long-stay discount" extends "Book room" only when the stay is three nights or more. The arrow points from the extension to the base, because the base does not know about the extension. Formally, the base declares an **extension point** (a named place where extra behaviour may plug in), and the extend relationship carries a condition.

If you cannot state the condition under which an extension applies, it is probably an include, or a separate use case. And if an included case is used by only one base, consider folding it in; include exists mainly to factor out behaviour shared by several use cases.

> **Key insight:** The arrow direction tells you who knows about whom. With include, the base knows the included case. With extend, only the extension knows the base. That is the same idea as a hook or plugin in code: the core flow stays closed for modification while extensions attach to it, which is the [Open/Closed Principle](#open-closed-principle-ocp) at the requirements level.

### Generalisation

Actors can generalise: an `Admin` that can do everything a `Receptionist` can, plus more, is drawn with a hollow triangle from Admin to Receptionist. Use cases can generalise too ("Pay" with children "Pay by card" and "Pay by UPI"), though in interviews this is rarer and an extend or a strategy discussion later is often clearer.

## How it works in code

Use cases map naturally to the public operations of a system facade, and actor lines map to who is allowed to call them. The code below models the hotel: each use case is a method on `HotelSystem`, a permission table says which actor may run each one, the payment gateway is an interface because it is an external actor outside our boundary, and include and extend show up as an always-called and a conditionally-called private step.

```java
import java.util.*;

enum Actor { GUEST, RECEPTIONIST }

enum UseCase {
    SEARCH_ROOMS(EnumSet.of(Actor.GUEST, Actor.RECEPTIONIST)),
    BOOK_ROOM(EnumSet.of(Actor.GUEST, Actor.RECEPTIONIST)),
    CANCEL_BOOKING(EnumSet.of(Actor.GUEST)),
    CHECK_IN(EnumSet.of(Actor.RECEPTIONIST));
    final Set<Actor> allowed;
    UseCase(Set<Actor> allowed) { this.allowed = allowed; }
}

interface PaymentGateway {               // external system actor
    void charge(String guest, int amount);
}

class FakeGateway implements PaymentGateway {
    public void charge(String guest, int amount) {
        System.out.println("  [gateway] charged " + guest + " " + amount);
    }
}

class HotelSystem {                      // the system boundary
    private final PaymentGateway gateway;
    private final Map<String, String> bookings = new LinkedHashMap<>();
    private final List<String> freeRooms = new ArrayList<>(Arrays.asList("101", "102"));
    HotelSystem(PaymentGateway gateway) { this.gateway = gateway; }

    private void require(Actor a, UseCase uc) {
        if (!uc.allowed.contains(a))
            throw new IllegalStateException(a + " cannot " + uc);
    }
    List<String> searchRooms(Actor a) { require(a, UseCase.SEARCH_ROOMS); return Collections.unmodifiableList(new ArrayList<>(freeRooms)); }

    String bookRoom(Actor a, String guest, int nights) {
        require(a, UseCase.BOOK_ROOM);
        validateDates(nights);                                   // <<include>>: always runs
        String room = freeRooms.remove(0);
        int amount = nights * 3000;
        if (nights >= 3) amount = applyLongStayDiscount(amount); // <<extend>>: only sometimes
        gateway.charge(guest, amount);
        bookings.put(guest, room);
        return room;
    }
    void cancelBooking(Actor a, String guest) {
        require(a, UseCase.CANCEL_BOOKING);
        freeRooms.add(bookings.remove(guest));
        System.out.println("  cancelled " + guest + ", free now " + freeRooms);
    }
    void checkIn(Actor a, String guest) {
        require(a, UseCase.CHECK_IN);
        System.out.println("  checked in " + guest + " to " + bookings.get(guest));
    }
    private void validateDates(int nights) { if (nights <= 0) throw new IllegalArgumentException("bad dates"); }
    private int applyLongStayDiscount(int amount) { return amount * 90 / 100; }
}

public class Main {
    public static void main(String[] args) {
        HotelSystem hotel = new HotelSystem(new FakeGateway());
        System.out.println("Free: " + hotel.searchRooms(Actor.GUEST));
        System.out.println("Meera got room " + hotel.bookRoom(Actor.GUEST, "Meera", 2));
        System.out.println("Omar got room " + hotel.bookRoom(Actor.RECEPTIONIST, "Omar", 4));
        hotel.checkIn(Actor.RECEPTIONIST, "Meera");
        hotel.cancelBooking(Actor.GUEST, "Omar");
        try {
            hotel.checkIn(Actor.GUEST, "Meera");
        } catch (IllegalStateException e) {
            System.out.println("Denied: " + e.getMessage());
        }
    }
}
```

```output
Free: [101, 102]
  [gateway] charged Meera 6000
Meera got room 101
  [gateway] charged Omar 10800
Omar got room 102
  checked in Meera to 101
  cancelled Omar, free now [102]
Denied: GUEST cannot CHECK_IN
```

Omar's four-night stay triggered the extension (12,000 became 10,800); Meera's two-night stay did not. Both bookings ran the included date validation. In a real system the permission table would live in an authorisation layer (for example a decorator in front of `HotelSystem` that checks the caller's role before forwarding each call), but the mapping from diagram to code is the same: one use case, one entry point; one actor-to-use-case line, one permission.

> **Interview tip:** After drawing the diagram, say "each oval becomes a public method on the service, and each actor line becomes a permission check". That sentence connects requirements to design and is exactly what the interviewer wants to hear before you move to classes.

## Diagram

Mermaid has no native use case diagram, so this one is drawn as a left-to-right flowchart: actors are plain boxes outside the boundary, use cases are rounded (stadium) nodes inside a subgraph that plays the role of the system boundary, and dotted labelled arrows stand in for `<<include>>` and `<<extend>>`.

```mermaid
flowchart LR
    Guest[Guest]
    Recep[Receptionist]
    subgraph HB [Hotel Booking System]
        Search([Search rooms])
        Book([Book room])
        Cancel([Cancel booking])
        CheckIn([Check in])
        Validate([Validate dates])
        Discount([Apply long-stay discount])
    end
    Gateway[Payment gateway]
    Guest --- Search
    Guest --- Book
    Guest --- Cancel
    Recep --- Search
    Recep --- Book
    Recep --- CheckIn
    Book -.->|include| Validate
    Discount -.->|extend| Book
    Book --- Gateway
```

It shows the two human actors on the left with exactly the permissions in the `UseCase` enum, the payment gateway as a secondary actor on the right, and the include and extend arrows pointing in their conventional directions.

## When to use it and when not to

| Good fit | Poor fit |
|---|---|
| The problem statement is vague and you need to agree on scope | The interviewer already gave a precise feature list |
| Several kinds of users with different permissions (admin, guest, staff) | One user and three obvious operations; a bullet list is faster |
| You want to mark external systems as out of scope | You need the order of steps; use a [sequence](#sequence-diagram) or [activity](#activity-diagram) diagram |
| Explaining a system to non-engineers or product managers | You are modelling internal classes; use case diagrams never show classes |

Concrete trade-offs: the diagram is cheap and excellent for scoping and permissions, but carries almost no design information, and it can tempt you into a long requirements phase. In an interview spend two or three minutes on it at most. If the interviewer has already given a crisp feature list, write the actors and goals as two bullet lists instead; you get the same scope check in thirty seconds.

## Real-world usage

- **Requirements documents** in enterprise, government and regulated projects (banking, healthcare) often include use case diagrams with textual use case specifications, following the style popularised by Alistair Cockburn's *Writing Effective Use Cases*.
- **PlantUML** has a dedicated use case syntax (`actor`, `usecase`, a `rectangle` for the boundary, and dotted arrows labelled include or extend), so teams can keep these diagrams as text in wikis and repositories.
- **Enterprise Architect, Visual Paradigm and StarUML** support use case diagrams with traceability, linking each use case to the requirements, test cases and classes that realise it.
- **Role-based access control design**: the actor-to-use-case lines map directly onto roles and permissions, which in plain Java become a role-to-permission map checked at each public entry point of the service, exactly as `require` does in the example above.
- **Agile teams** rarely draw the diagram but keep the idea: user stories grouped by actor ("As a guest...") are essentially a textual use case index.

## In an LLD interview

The use case diagram (or its two-list equivalent) is your scoping step. It shows up concretely in:

- **Hotel booking:** Guest, Receptionist and Payment gateway as actors; "Book room" includes "Validate dates"; a long-stay or loyalty discount extends booking. The boundary decides whether housekeeping is in scope.
- **ATM:** Customer is the primary actor; Bank system is a secondary actor outside the boundary. "Withdraw cash" includes "Authenticate", and "Print receipt" extends withdrawal when the customer asks for one. A Technician actor with "Refill cash" is a nice scope question.
- **Parking lot:** Driver, Attendant, Admin and a Payment gateway. Admin generalising Attendant shows role inheritance; "Pay at exit" might be extended by "Apply monthly pass".

**What to say:** "Before classes, let me list who uses this and what they want. I see guests who search, book and cancel, receptionists who also check people in, and an external payment gateway that we call but don't build. Validating dates is always part of booking, and the long-stay discount only applies over three nights, so it hangs off booking as an extension. Each of these goals will become a method on the booking service, and the actor lines become our permission checks. Is housekeeping in scope, or can I leave it out?"

**Red flags interviewers notice:**

- Ten minutes of ovals while no classes have been drawn.
- Use cases that are UI steps ("Click pay") instead of goals.
- The company's own database drawn as an actor.
- Include and extend arrows pointing the wrong way, or include used for optional behaviour.

## Common mistakes

- **Nouns or screens as use cases** ("Booking page"). Fix: use verb-phrase goals from the actor's view, such as "Book room".
- **Splitting one goal into tiny steps** ("Enter dates", "Click search"). Fix: those are steps in the use case's flow, not separate ovals.
- **Reversed arrows.** Fix: include points base to included; extend points extension to base.
- **Own database as an actor.** Fix: keep it inside the boundary; only external services you do not build are actors.
- **Include for optional behaviour.** Fix: if you can state a condition ("only when a coupon is entered"), it is extend.
- **Diagram not used afterwards.** Fix: turn every oval into a public method or endpoint and every actor line into a permission.

## Interview questions

**Q: What is an actor, and can it be a non-human?**
An actor is a role that interacts with the system from outside. It can be a person (Guest), another system (Payment gateway) or time (a nightly job that expires unpaid holds). What matters is that it is outside the boundary and either has a goal or responds to the system's requests.

**Q: What is the difference between include and extend, with an example?**
Include means the base use case always runs the included behaviour, like "Book room" always running "Validate dates". Extend means an extension optionally adds behaviour under a condition, like "Apply long-stay discount" extending "Book room" only for stays of three nights or more. The arrows point in opposite directions because with extend the base does not know about the extension.

**Q: What is the difference between a primary and a secondary actor?**
A primary actor initiates a use case to achieve its own goal, such as a guest booking a room. A secondary actor is one the system calls on to complete the use case, such as a payment gateway or SMS service. Primary actors usually go on the left and secondary on the right.

**Q: How does a use case diagram help in an LLD interview?**
It forces you to list actors and goals and confirm scope before designing classes. Each use case then becomes a method on a service or controller, and actor lines become permissions. It also lets you say "refunds are out of scope" with a visible boundary.

**Q: How would you show that an Admin can do everything a Receptionist can, plus more?**
Draw actor generalisation: a solid line with a hollow triangle from Admin to Receptionist. Admin inherits all of Receptionist's associations and adds its own, such as "Manage room rates".

**Q: What is the difference between a use case and a user story?**
A use case describes a goal and, in its full textual form, the main and alternate flows of interaction, preconditions and outcomes. A user story is a short planning statement like "As a guest, I want to cancel a booking so I get a refund". They overlap; the diagram is a visual index of use cases, while stories are units of work.

**Q: Where does the system boundary go if part of the logic runs in a third-party service?**
The boundary encloses only what you design and own. The third-party service sits outside as a secondary actor, linked to the use cases that call it. In code that becomes an interface like `PaymentGateway`, so the design does not depend on the vendor.

**Q: Follow-up: should "Login" be a use case that every other use case includes?**
Usually not. Authentication is a precondition, not a goal the actor wants for its own sake, and drawing it as an include from every oval clutters the diagram. State it as a precondition ("guest is signed in") and handle it in code as a cross-cutting check, such as a filter or [middleware](#middlewares).

**Q: Follow-up: the interviewer says "refunds are now in scope". How does the diagram change?**
Add a "Request refund" use case for the Guest, or make "Issue refund" extend "Cancel booking" if refunds only happen on cancellation within a time window, with that window as the extend condition. The payment gateway gets a new association to it. In code that is a new method on the service and a new permission, without changing the existing booking flow.

## Practice

Draw a use case diagram for a cab booking app. Riders request and cancel rides and rate drivers. Drivers accept and complete rides. Every ride request computes a fare; surge pricing applies only when demand is high. Payment happens through an external gateway when a ride completes. Draw it in Mermaid, then write a small Java facade where each use case is a method guarded by the actor permission, with include and extend visible in the code.

**Hint:** "Every request computes a fare" is an include; "only when demand is high" is an extend condition.

<details>
<summary>Show solution</summary>

Rider and Driver are primary actors; the payment gateway is a secondary actor linked to "Complete ride". "Calculate fare" is included by "Request ride", and "Apply surge" extends it when active requests exceed available drivers.

```mermaid
flowchart LR
    Rider[Rider]
    Driver[Driver]
    subgraph CB [Cab Booking System]
        Req([Request ride])
        Can([Cancel ride])
        Rate([Rate driver])
        Acc([Accept ride])
        Comp([Complete ride])
        Fare([Calculate fare])
        Surge([Apply surge])
    end
    Pay[Payment gateway]
    Rider --- Req
    Rider --- Can
    Rider --- Rate
    Driver --- Acc
    Driver --- Comp
    Req -.->|include| Fare
    Surge -.->|extend| Req
    Comp --- Pay
```

```java
import java.util.*;

enum Role { RIDER, DRIVER }

class CabSystem {
    private static final Map<String, Role> PERMISSIONS = new HashMap<>();
    static {
        PERMISSIONS.put("requestRide", Role.RIDER);
        PERMISSIONS.put("cancelRide", Role.RIDER);
        PERMISSIONS.put("rateDriver", Role.RIDER);
        PERMISSIONS.put("acceptRide", Role.DRIVER);
        PERMISSIONS.put("completeRide", Role.DRIVER);
    }
    private int openRequests = 0;
    private final int availableDrivers = 1;
    private final Map<String, Integer> fares = new LinkedHashMap<>();

    private void require(Role r, String useCase) {
        if (PERMISSIONS.get(useCase) != r) throw new IllegalStateException(r + " cannot " + useCase);
    }
    String requestRide(Role r, String rider, int km) {
        require(r, "requestRide");
        openRequests++;
        int fare = calculateFare(km);                                  // include
        if (openRequests > availableDrivers) fare = applySurge(fare);  // extend
        fares.put(rider, fare);
        return rider + " fare " + fare;
    }
    String cancelRide(Role r, String rider) {
        require(r, "cancelRide");
        openRequests--;
        fares.remove(rider);
        return rider + " cancelled";
    }
    String acceptRide(Role r, String rider) { require(r, "acceptRide"); return "driver accepted " + rider; }
    String completeRide(Role r, String rider) {
        require(r, "completeRide");
        openRequests--;
        return "gateway charged " + rider + " " + fares.remove(rider);
    }
    String rateDriver(Role r, int stars) { require(r, "rateDriver"); return "rated " + stars + " stars"; }
    private int calculateFare(int km) { return 50 + 15 * km; }
    private int applySurge(int fare) { return fare * 3 / 2; }
}

public class Main {
    public static void main(String[] args) {
        CabSystem cabs = new CabSystem();
        System.out.println(cabs.requestRide(Role.RIDER, "Isha", 4));
        System.out.println(cabs.requestRide(Role.RIDER, "Karan", 4));
        System.out.println(cabs.cancelRide(Role.RIDER, "Karan"));
        System.out.println(cabs.acceptRide(Role.DRIVER, "Isha"));
        System.out.println(cabs.completeRide(Role.DRIVER, "Isha"));
        System.out.println(cabs.rateDriver(Role.RIDER, 5));
        try {
            cabs.acceptRide(Role.RIDER, "Isha");
        } catch (IllegalStateException e) {
            System.out.println("Denied: " + e.getMessage());
        }
    }
}
```

```output
Isha fare 110
Karan fare 165
Karan cancelled
driver accepted Isha
gateway charged Isha 110
rated 5 stars
Denied: RIDER cannot acceptRide
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Purpose | Who uses the system and for which goals; no "how" |
| Actor | A role outside the boundary: people, external systems or time |
| Primary vs secondary | Starts the use case vs is called by the system |
| Use case | Verb-phrase goal inside the boundary |
| Include | Always happens; arrow from base to included |
| Extend | Conditional; arrow from extension to base |
| In code | Use case to public method; actor line to permission |
| Time budget | Two to three minutes in an interview |

## Quiz

```quiz
[
  {"q": "Which element is best modelled as an actor in a hotel booking system?", "options": ["Room", "Booking table in the database", "Payment gateway", "Validate dates"], "answer": 2, "why": "An external system the hotel calls but does not build sits outside the boundary as an actor."},
  {"q": "\"Apply coupon\" happens only if the user enters a coupon during checkout. What relationship is it to \"Checkout\"?", "options": ["Include", "Extend", "Generalisation", "Association"], "answer": 1, "why": "Optional behaviour under a condition is an extend, pointing from the extension to the base."},
  {"q": "Which is a well-formed use case name?", "options": ["Cancel booking", "Booking screen", "Booking entity", "Click cancel button"], "answer": 0, "why": "Use cases are verb-phrase goals, not screens, data or UI steps."},
  {"q": "In an <<extend>> relationship, which way does the dashed arrow point?", "options": ["From the base to the extension", "From the actor to the extension", "From the extension to the base", "It has no direction"], "answer": 2, "why": "The extension knows the base and plugs into it; the base does not know the extension."},
  {"q": "A nightly job cancels bookings that were never paid. How is it best shown?", "options": ["As an include of Book room", "As a time or scheduler actor linked to an Expire unpaid bookings use case", "It cannot be shown in a use case diagram", "As a class inside the boundary"], "answer": 1, "why": "Time can be an actor that triggers a use case, which keeps the scheduled behaviour visible."}
]
```
