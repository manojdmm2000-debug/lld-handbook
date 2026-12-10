---
title: MVC Pattern
importance: High
minutes: 19
summary: How Model-View-Controller splits state, presentation and input handling, with runnable seat-booking and parking-board examples in Java.
---

> **In one line:** MVC splits an interactive application into a Model that holds state and rules, a View that displays it, and a Controller that turns user actions into changes on the model.

> **Analogy:** A restaurant runs on MVC. The kitchen (model) owns the ingredients and the recipes and refuses to cook a dish it has run out of; the plate presentation (view) decides how food looks on the table; the waiter (controller) takes your order, passes it to the kitchen and brings back whatever comes out. The analogy breaks in one place: a real waiter often improvises and "fixes" orders, while a good controller adds no rules of its own.

Picture the seat-selection screen of a movie ticket app. The first version is one class: it reads the click, checks whether the seat is free, marks it booked and builds the HTML for the seat grid. Then product asks for a mobile app that shows the same seat map, and QA wants automated tests for "you cannot book a taken seat". Neither is easy, because the booking rule is tangled up with HTML strings and input parsing. MVC exists to pull those three jobs apart so each can change, be reused, or be tested on its own.

## The idea

MVC (Model-View-Controller) is one of the oldest UI patterns. Trygve Reenskaug described it while working on Smalltalk at Xerox PARC in 1978-79, and it is still the shape of most server-side web frameworks: Ruby on Rails, ASP.NET Core MVC, Django (which calls its pieces model, template and view) and the common Java web frameworks all follow it.

### The three roles

| Role | Owns | Must not know about |
|---|---|---|
| **Model** | Application state and the rules that keep it valid (a seat cannot be booked twice) | Screens, HTML, HTTP, button clicks |
| **View** | Turning model data into something the user sees (HTML, console text, JSON, a mobile widget) | Business rules, where data is stored |
| **Controller** | Receiving user input, calling the model, choosing which view to show next | How the view draws pixels; the internals of the rules |

The flow for a single interaction is always the same:

1. The user does something (clicks seat A1, submits a form, sends `POST /bookings`).
2. The **controller** receives that action, validates the input shape, and calls methods on the **model**.
3. The **model** changes its state or refuses with an error.
4. The view is updated: either the controller picks a view and hands it data, or the view hears about the change from the model.

### The direction of dependency is the whole point

The rule that makes MVC worth the extra classes is the **direction of dependency**. The model depends on nothing in the UI. The view reads from the model but does not change it. The controller knows both. That one-way arrangement is a concrete case of [Separation of Concerns](#separation-of-concerns): you can replace every screen in the app and the model does not recompile.

> **Key insight:** MVC is not about having three folders named model, view and controller. It is about the model having zero imports from the UI world. If you can run your model in a plain unit test with no web server, no template engine and no fake request, you have MVC; if you cannot, you have three folders.

### Classic MVC versus web MVC

There are two well-known flavours, and interviewers like to check that you know the difference.

- **Classic MVC** (desktop GUIs, Smalltalk, Swing). The view registers as a listener on the model and redraws itself whenever the model fires a change event. That is the [Observer](#observer) pattern. Several views can watch the same model, so a spreadsheet's grid and its chart stay in sync without either knowing about the other.
- **Web MVC** (sometimes called "Model 2", after the JSP-era architecture). HTTP is request-response, so a view cannot sit around listening. The controller pulls data from the model, puts it into a map of attributes, and the view renders it once per request. Typically a controller method puts attributes into a model map and returns a view name, and a view resolver maps that name to a template or renderer. The plain-Java front controller below does exactly this.

Most web frameworks also add a **front controller**: one entry point (often called a dispatcher) receives every request and routes it to the right controller method. That is why your own controllers can stay small: routing, parsing and view resolution are the framework's job.

### What "the model" really means

Beginners read "model" as "database table class". In practice the model is the whole domain side: entities, value objects and the services that apply rules to them. In a large application the controller usually talks to a service, and the service talks to repositories. That deeper split is described in [Layered Architecture](#layered-architecture); MVC only cares that all of it sits on the far side of the controller from the UI.

A related term is the **view model**: a small object shaped for one screen, such as a `SeatMapDto` with seat labels and a "seats left" count, built by the controller so the template needs no logic. It is not the same as MVVM's ViewModel, which also holds UI state and commands.

### Neighbouring patterns

In **MVP** the view is passive and the presenter pushes updates through a view interface. In **MVVM** the view binds to observable ViewModel properties, so "update the view" disappears into a binding framework. In the original Smalltalk description a controller is also a **Strategy** for how a view reacts to input: swap it and the same view becomes read-only.

> **Interview tip:** When asked "where does validation go?", split the answer. The controller checks the shape of the input (is the seat id present and well-formed). The model checks business invariants (is the seat free, is the show still open). Saying both halves shows you understand why the model must defend itself.

## How it works in code

### Before: one class does everything

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        TicketScreen screen = new TicketScreen();
        screen.handleInput("book A1");
        screen.handleInput("book A1");
        screen.handleInput("book B2");
    }
}

// One class reads input, owns seat state, applies rules and draws output.
class TicketScreen {
    private final Map<String, Boolean> seats = new TreeMap<>();

    TicketScreen() {
        for (String s : Arrays.asList("A1", "A2", "B1", "B2")) seats.put(s, false);
    }

    void handleInput(String line) {
        String seat = line.split(" ")[1];
        if (seats.get(seat)) {
            System.out.println("<p class='err'>Seat " + seat + " is taken</p>");
        } else {
            seats.put(seat, true);
            long free = seats.values().stream().filter(b -> !b).count();
            System.out.println("<p>Booked " + seat + ", " + free + " seats left</p>");
        }
    }
}
```

```output
<p>Booked A1, 3 seats left</p>
<p class='err'>Seat A1 is taken</p>
<p>Booked B2, 2 seats left</p>
```

It works, but the rule "a taken seat cannot be booked" lives next to HTML tags. To support a JSON API you would copy the rule. To test the rule you have to parse HTML output. And `"book C9"` would crash with a `NullPointerException`, because nobody owns input validation.

### After: Model, View and Controller

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        ShowModel model = new ShowModel("Dune 2, 7 PM", Arrays.asList("A1", "A2", "B1", "B2"));
        SeatMapView view = new ConsoleSeatMapView();
        BookingController controller = new BookingController(model, view);

        controller.onSeatClicked("A1");
        controller.onSeatClicked("A1");   // already taken
        controller.onSeatClicked("C9");   // does not exist
        controller.onSeatClicked("B2");
    }
}

// Model: state and the rules that protect it. Knows nothing about screens.
class ShowModel {
    private final String title;
    private final Map<String, Boolean> booked = new TreeMap<>();

    ShowModel(String title, List<String> seatIds) {
        this.title = title;
        seatIds.forEach(id -> booked.put(id, false));
    }
    boolean exists(String seat) { return booked.containsKey(seat); }
    boolean isBooked(String seat) { return booked.get(seat); }
    void book(String seat) {
        if (isBooked(seat)) throw new IllegalStateException(seat + " already booked");
        booked.put(seat, true);
    }
    String title() { return title; }
    Map<String, Boolean> seats() { return Collections.unmodifiableMap(booked); }
}

// View: draws whatever it is handed. Contains no rules.
interface SeatMapView {
    void showSeats(String title, Map<String, Boolean> seats);
    void showError(String message);
}

class ConsoleSeatMapView implements SeatMapView {
    public void showSeats(String title, Map<String, Boolean> seats) {
        StringBuilder sb = new StringBuilder(title + " | ");
        seats.forEach((id, taken) -> sb.append(id).append(taken ? "[X] " : "[ ] "));
        System.out.println(sb.toString().trim());
    }
    public void showError(String message) { System.out.println("ERROR: " + message); }
}

// Controller: turns a user action into model calls, then tells the view what to show.
class BookingController {
    private final ShowModel model;
    private final SeatMapView view;

    BookingController(ShowModel model, SeatMapView view) {
        this.model = model;
        this.view = view;
    }

    void onSeatClicked(String seat) {
        if (!model.exists(seat)) { view.showError("No seat " + seat); return; }
        if (model.isBooked(seat)) { view.showError(seat + " is already taken"); return; }
        model.book(seat);
        view.showSeats(model.title(), model.seats());
    }
}
```

```output
Dune 2, 7 PM | A1[X] A2[ ] B1[ ] B2[ ]
ERROR: A1 is already taken
ERROR: No seat C9
Dune 2, 7 PM | A1[X] A2[ ] B1[ ] B2[X]
```

What changed:

- `ShowModel` is plain Java with no UI imports. It defends its own invariant: `book()` throws if the seat is taken, even if some future controller forgets to check. You can unit test it in three lines.
- `SeatMapView` is an interface. `ConsoleSeatMapView` is one implementation; an HTML view, a JSON serializer or a test double that records calls could replace it without touching the model or controller.
- `BookingController` is thin. It translates "seat clicked" into model calls and decides what the user sees next. It contains flow decisions, not business rules.
- `seats()` returns an unmodifiable map, so the view can read the state but cannot sneak in a write.

> **Watch out:** The controller's `isBooked` check is a friendly early exit, not the real protection. With two users clicking the same seat at once, both could pass the check. The real guarantee must live in the model (or the database) as an atomic "book if free" operation. That is why `book()` re-checks and throws; in a model shared by request threads, `book()` would also be `synchronized` (as `BookingService.book` is below) or backed by a unique constraint.

### A hand-written front controller in plain Java

Web MVC adds one more piece: a **front controller** that receives every request, finds the right controller method, and then hands the controller's result to the right view. Frameworks provide this, but the mechanism is small enough to write by hand, and doing so shows exactly what "routing" and "view resolution" mean. Here a request is just a method, a path and a desired format; a real server would build it from the HTTP request.

```java
import java.util.*;

// ----- Model side: rules and state, no HTTP or view types -----
class BookingService {
    private final Map<String, Map<String, Boolean>> shows = new TreeMap<>();

    BookingService() {
        Map<String, Boolean> dune = new TreeMap<>();
        for (String s : Arrays.asList("A1", "A2", "B1")) dune.put(s, false);
        shows.put("dune", dune);
    }
    synchronized void book(String showId, String seatId) {
        Map<String, Boolean> seats = shows.get(showId);
        if (seats == null || !seats.containsKey(seatId))
            throw new IllegalArgumentException("no seat " + seatId + " in " + showId);
        if (seats.get(seatId)) throw new IllegalStateException(seatId + " already booked");
        seats.put(seatId, true);
    }
    synchronized Map<String, Boolean> seatMap(String showId) {
        return Collections.unmodifiableMap(new TreeMap<>(shows.get(showId)));
    }
}

// ----- What a controller returns: a view name plus the data the view needs -----
final class ModelAndView {
    final String viewName;
    final Map<String, Object> model = new LinkedHashMap<>();
    ModelAndView(String viewName) { this.viewName = viewName; }
    ModelAndView with(String key, Object value) { model.put(key, value); return this; }
}

final class Request {
    final String method, path, format;            // format: "html" or "json"
    Request(String method, String path, String format) {
        this.method = method; this.path = path; this.format = format;
    }
}

interface Handler { ModelAndView handle(String[] pathParts); }
interface View { String render(Map<String, Object> model); }

// ----- Controller: thin, one use case per method -----
class SeatController {
    private final BookingService bookings;
    SeatController(BookingService bookings) { this.bookings = bookings; }

    ModelAndView book(String showId, String seatId) {
        try {
            bookings.book(showId, seatId);
            return list(showId);
        } catch (RuntimeException e) {
            return new ModelAndView("error").with("message", e.getMessage());
        }
    }
    ModelAndView list(String showId) {
        return new ModelAndView("seat-map").with("show", showId).with("seats", bookings.seatMap(showId));
    }
}

// ----- Front controller: one entry point that routes and resolves views -----
class FrontController {
    private final Map<String, Handler> routes = new HashMap<>();
    private final Map<String, View> views = new HashMap<>();

    void route(String method, String pattern, Handler h) { routes.put(method + " " + pattern, h); }
    void view(String name, View v) { views.put(name, v); }

    String dispatch(Request req) {
        String[] parts = req.path.substring(1).split("/");
        // Convention for this demo: every second path segment is an id,
        // so /shows/dune/seats/A1 matches the pattern /shows/*/seats/*
        StringBuilder pattern = new StringBuilder();
        for (int i = 0; i < parts.length; i++) pattern.append('/').append(i % 2 == 1 ? "*" : parts[i]);
        Handler handler = routes.get(req.method + " " + pattern);
        if (handler == null) return "404 no route for " + req.method + " " + req.path;
        ModelAndView mv = handler.handle(parts);
        return views.get(mv.viewName + "." + req.format).render(mv.model);   // view resolution
    }
}

public class Main {
    static String seatsJson(Object seats) {
        StringBuilder sb = new StringBuilder("{");
        for (Map.Entry<?, ?> e : ((Map<?, ?>) seats).entrySet()) {
            if (sb.length() > 1) sb.append(',');
            sb.append('"').append(e.getKey()).append("\":").append(e.getValue());
        }
        return sb.append('}').toString();
    }

    public static void main(String[] args) {
        // Composition root: wire model, controller, routes and views by hand.
        SeatController seats = new SeatController(new BookingService());
        FrontController app = new FrontController();
        app.route("POST", "/shows/*/seats/*", p -> seats.book(p[1], p[3]));
        app.route("GET", "/shows/*/seats", p -> seats.list(p[1]));
        app.view("seat-map.html", m -> "<h1>" + m.get("show") + "</h1> " + m.get("seats"));
        app.view("seat-map.json", m -> "{\"show\":\"" + m.get("show") + "\",\"seats\":" + seatsJson(m.get("seats")) + "}");
        app.view("error.html", m -> "<p class='err'>" + m.get("message") + "</p>");
        app.view("error.json", m -> "{\"error\":\"" + m.get("message") + "\"}");

        System.out.println(app.dispatch(new Request("POST", "/shows/dune/seats/A1", "html")));
        System.out.println(app.dispatch(new Request("POST", "/shows/dune/seats/A1", "json")));
        System.out.println(app.dispatch(new Request("POST", "/shows/dune/seats/Z9", "html")));
        System.out.println(app.dispatch(new Request("GET", "/shows/dune/seats", "json")));
        System.out.println(app.dispatch(new Request("DELETE", "/shows/dune", "html")));
    }
}
```

```output
<h1>dune</h1> {A1=true, A2=false, B1=false}
{"error":"A1 already booked"}
<p class='err'>no seat Z9 in dune</p>
{"show":"dune","seats":{"A1":true,"A2":false,"B1":false}}
404 no route for DELETE /shows/dune
```

The controller never builds HTML or JSON; it returns a view name and data. The front controller owns routing (method plus path pattern to handler) and view resolution (view name plus format to renderer), so adding a JSON API took two view registrations and no change to `BookingService` or `SeatController`. This is the same split that web frameworks automate: they read routes from annotations or configuration instead of a hand-filled map, and look up templates by view name, but the flow is request, front controller, controller, model, view.

## Diagram

```mermaid
classDiagram
    class BookingController {
        +onSeatClicked(seat)
    }
    class ShowModel {
        +exists(seat) boolean
        +isBooked(seat) boolean
        +book(seat)
        +title() String
        +seats() Map
    }
    class SeatMapView {
        <<interface>>
        +showSeats(title, seats)
        +showError(message)
    }
    class ConsoleSeatMapView
    BookingController --> ShowModel : updates
    BookingController --> SeatMapView : chooses and feeds
    SeatMapView <|.. ConsoleSeatMapView
```

The controller is the only piece that knows both sides; the model has no arrows pointing out of it, which is what keeps it reusable and testable.

## When to use it and when not to

| Use MVC when | Think twice when |
|---|---|
| The app has a user interface (web pages, desktop screens) plus non-trivial rules | It is a tiny script or a one-screen tool where three classes add ceremony and no benefit |
| The same data needs several presentations (HTML page, JSON API, admin report) | The UI is highly stateful and data-bound, where [MVVM](#mvvm-pattern) or a component framework fits better |
| You want to test business rules without a browser | You are building a pure backend with no views at all; then "controller and service" language is clearer than MVC |
| A team splits front-end and back-end work | The framework already enforces a different structure (for example React components with hooks) |

Concrete trade-offs: MVC adds one or two indirections per screen, which is nothing in a 50-screen app and noticeable in a 2-screen tool. Controllers tend to swell with business logic because they are the first place a developer lands when fixing a bug; keep the model rich so they stay translators. Observer-based MVC adds its own costs: redraw cascades, and closed views that were never unsubscribed leak memory.

## Real-world usage

- **JDK `com.sun.net.httpserver.HttpServer`** (bundled since Java 6): `createContext(path, handler)` maps a path to an `HttpHandler`, so the server is a minimal front controller that routes each request to a controller-like handler, which writes the response the view produces.
- **Java Swing** uses a variant of classic MVC: `JTable` renders a `TableModel`, and it redraws when the model fires `TableModelEvent`s to its `TableModelListener`s. Swing merges view and controller into one "UI delegate", which is why it is often called a separable-model architecture.
- **JavaFX** (bundled with Oracle JDK 8): an FXML file describes the view, a controller class receives the UI events, and observable properties and collections such as `ObservableList` hold the model data that the controls display and react to.
- **Ruby on Rails** and **ASP.NET Core MVC** organize every web app into models, views and controllers by convention. **Django** uses the same split under the name MTV, where its "view" function plays the controller role.

## In an LLD interview

MVC rarely is the question, but it is often the frame around your answer once a problem has a screen or an API.

- **BookMyShow / movie booking:** `SeatController` (or `BookingController`) receives the seat click, `Show` and `BookingService` form the model that owns seat locks and the no-double-booking rule, and the seat map is a view (HTML, JSON or console). Interviewers probe where the "seat is free" check lives and what happens with concurrent clicks.
- **Parking lot:** the display boards at the entrance and on each floor are views that observe the `ParkingLot` model. Entry and exit gates act as controllers that turn sensor events into `park()` and `release()` calls. This is the classic Observer flavour.
- **Vending machine or ATM:** the keypad and coin slot feed a controller, the machine's state and inventory are the model, and the screen is the view. Keeping the state machine in the model lets you test "cannot dispense without payment" with no hardware.

**What to say:** "I will keep the domain model free of any UI or HTTP types, so the rules can be tested on their own. A thin controller takes the user action, validates input shape, calls the model, and picks what to show. Views only render; if several screens need live updates, they subscribe to model change events. Business invariants such as no double booking are enforced inside the model, not in the controller, so every entry point respects them."

**Red flags interviewers notice:**

- Business rules (pricing, seat availability, refunds) written inside controller methods.
- A model class that takes an HTTP request object or returns HTML or JSON strings.
- Views that call setters on the model directly, creating update paths nobody can trace.
- Claiming "MVC" but having no answer for how two views stay in sync.

## Common mistakes

- **Fat controllers.** Price calculations, validation rules and database calls inside controller methods mean the rule cannot be tested without simulating a request. Fix: move the rule into the model or a service and let the controller call one method.
- **Views that make decisions.** A template that computes discounts or checks `user.role == "ADMIN"` hides business rules where nobody looks. Fix: compute the decision in the model or controller and pass a ready flag such as `canRefund` to the view.
- **Model that imports UI types.** A `ShowModel` that takes an HTTP request object or returns HTML has lost the separation. Fix: map request data to plain values in the controller.
- **Treating "Model" as only database entities.** Anemic entities with all rules in controllers defeat the purpose. Fix: give the domain objects behaviour, as described in [Anemic vs Rich Domain Model](#anemic-vs-rich-domain-model).
- **Letting the view write to the model.** A view that calls `model.book()` creates hidden update paths. Fix: route every change through a controller and expose read-only data to views.
- **One controller for the whole app.** A giant `MainController` handling every route becomes a [God object](#avoiding-god-objects). Fix: one controller per resource or use case.

## Interview questions

**Q: What does each part of MVC own?**
The model owns state and the rules that keep it valid. The view owns presentation only. The controller owns input handling and the decision of which model operation to call and which view to show. The model must not depend on the view or controller.

**Q: How does classic desktop MVC differ from web MVC?**
In classic MVC the view subscribes to the model and redraws itself when the model raises change events, using Observer. In web MVC each HTTP request is short-lived, so the controller pulls data from the model, hands it to a view template, and the view renders once per request. There are no long-lived listeners in web MVC.

**Q: Where should validation go in MVC?**
Split it. The controller validates input shape, such as whether the seat id is present and parseable. The model validates business invariants, such as whether the seat is free and the show is still open. Keeping invariants in the model means they hold no matter which controller calls it.

**Q: What is a fat controller and how do you fix it?**
A controller that contains business logic, persistence and formatting. Fix it by moving rules into the model or a service class, keeping the controller as a thin translator between the request and the domain. A good test is whether the controller method could be explained in one sentence.

**Q: How would you test the seat-booking rule in MVC?**
Test `ShowModel` directly: book a seat, then assert the second booking throws. For the controller, pass a fake view that records calls and assert `showError` received the right message. No browser or server is needed.

**Q: What is a front controller and how does it relate to MVC?**
A front controller is a single entry point that receives every request and dispatches it to the right handler. In plain Java it is a dispatcher that looks up a handler in a `Map` keyed by method and path pattern, as in the front-controller example above. It lets your own controllers focus on one use case each while routing, content negotiation and view resolution happen in one place.

**Q: How is MVC different from MVP and MVVM?**
In MVP the view is passive and the presenter updates it through an interface, so the presenter is easy to unit test. In MVVM the view binds to observable properties on a ViewModel and updates automatically. MVC sits in between: the controller handles input, and the view either observes the model or is handed data.

**Q: Follow-up: two users click the same seat at the same moment. Your controller checks `isBooked` first. Is that enough?**
No. Both requests can pass the check before either books, which is a classic check-then-act race. The model or the database must perform an atomic "book if free" operation, for example a synchronized method, a compare-and-set, or a unique constraint on (show, seat). The controller check is only for a friendly early error message.

**Q: Follow-up: you now need a JSON API alongside the HTML pages. What changes?**
Only the view side. Register a JSON view for the same view names (as the front-controller example does), or add a controller that calls the same model or service and serializes its result to JSON. If the business rules had been in the HTML controller, you would now be copying them, which is exactly the problem MVC prevents.

## Practice

Design the display side of a parking lot. The lot has a fixed number of spots per vehicle type. An entrance board shows free spots per type (or "FULL"), and an admin console shows the total free count. Both must update automatically whenever a vehicle enters or leaves. A gate controller receives sensor events and must reject unknown vehicle types without crashing. Write it as classic MVC.

**Hint:** Let the model publish a read-only snapshot to listener interfaces; the views implement the listener and never touch the model.

<details>
<summary>Show solution</summary>

`ParkingLotModel` owns the counts and enforces "no parking when full" and "no release when empty". It knows only the `LotListener` interface, so any number of views can subscribe. `GateController` turns sensor events into model calls and handles bad input. Each view formats the same snapshot differently.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> capacity = new HashMap<>();
        capacity.put("CAR", 2);
        capacity.put("BIKE", 1);
        ParkingLotModel lot = new ParkingLotModel(capacity);
        lot.subscribe(new EntranceBoardView());
        lot.subscribe(new AdminConsoleView());
        GateController gate = new GateController(lot);

        gate.vehicleArrived("CAR");
        gate.vehicleArrived("BIKE");
        gate.vehicleArrived("BIKE");   // lot full for bikes
        gate.vehicleArrived("TRUCK");  // unknown type
        gate.vehicleLeft("BIKE");
    }
}

interface LotListener { void lotChanged(Map<String, Integer> free); }

// Model: owns free-spot counts and rules; notifies listeners, knows no view classes.
class ParkingLotModel {
    private final Map<String, Integer> free;
    private final Map<String, Integer> capacity;
    private final List<LotListener> listeners = new ArrayList<>();

    ParkingLotModel(Map<String, Integer> capacity) {
        this.capacity = new TreeMap<>(capacity);
        this.free = new TreeMap<>(capacity);
    }
    void subscribe(LotListener l) { listeners.add(l); }
    boolean supports(String type) { return free.containsKey(type); }

    void park(String type) {
        if (free.get(type) == 0) throw new IllegalStateException("No " + type + " spot free");
        free.merge(type, -1, Integer::sum);
        notifyListeners();
    }
    void release(String type) {
        if (free.get(type).equals(capacity.get(type))) throw new IllegalStateException("No " + type + " parked");
        free.merge(type, 1, Integer::sum);
        notifyListeners();
    }
    private void notifyListeners() {
        Map<String, Integer> snapshot = Collections.unmodifiableMap(new TreeMap<>(free));
        listeners.forEach(l -> l.lotChanged(snapshot));
    }
}

// Views: render whatever the model reports.
class EntranceBoardView implements LotListener {
    public void lotChanged(Map<String, Integer> free) {
        StringBuilder sb = new StringBuilder("[BOARD]");
        free.forEach((type, n) -> sb.append(' ').append(type).append('=').append(n == 0 ? "FULL" : n));
        System.out.println(sb);
    }
}

class AdminConsoleView implements LotListener {
    public void lotChanged(Map<String, Integer> free) {
        int total = free.values().stream().mapToInt(Integer::intValue).sum();
        System.out.println("[ADMIN] total free spots: " + total);
    }
}

// Controller: translates gate sensor events into model calls.
class GateController {
    private final ParkingLotModel lot;
    GateController(ParkingLotModel lot) { this.lot = lot; }

    void vehicleArrived(String type) {
        if (!lot.supports(type)) { System.out.println("[GATE] rejected unknown type " + type); return; }
        try { lot.park(type); }
        catch (IllegalStateException e) { System.out.println("[GATE] " + e.getMessage()); }
    }
    void vehicleLeft(String type) {
        if (!lot.supports(type)) { System.out.println("[GATE] rejected unknown type " + type); return; }
        try { lot.release(type); }
        catch (IllegalStateException e) { System.out.println("[GATE] " + e.getMessage()); }
    }
}
```

```output
[BOARD] BIKE=1 CAR=1
[ADMIN] total free spots: 2
[BOARD] BIKE=FULL CAR=1
[ADMIN] total free spots: 1
[GATE] No BIKE spot free
[GATE] rejected unknown type TRUCK
[BOARD] BIKE=1 CAR=1
[ADMIN] total free spots: 2
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Model | State plus rules; no UI imports |
| View | Renders data; no business decisions, no writes |
| Controller | Input to model calls; picks the view |
| Dependency direction | Controller knows both; model knows neither |
| Web MVC | Controller pulls data, view renders once per request (front controller plus views, Rails) |
| Classic MVC | View observes model and redraws on change (Swing `TableModel`) |
| Front controller | One entry point routes all requests (a dispatcher with a route map) |
| Main failure mode | Fat controllers holding business logic |

## Quiz

```quiz
[
  {"q": "In MVC, which component should enforce the rule that a seat cannot be booked twice?", "options": ["The view", "The controller", "The model", "The router"], "answer": 2, "why": "Business invariants belong to the model so they hold regardless of which controller or view is used."},
  {"q": "What is the main dependency rule in MVC?", "options": ["The model depends on nothing in the UI", "The view owns the model", "The controller must not reference the view", "The view and model call each other freely"], "answer": 0, "why": "Keeping the model free of UI dependencies is what makes it reusable and testable."},
  {"q": "A controller method computes a discount, writes to the database and builds HTML. What is this called?", "options": ["Rich model", "Fat controller", "Passive view", "Front controller"], "answer": 1, "why": "A fat controller holds logic that belongs in the model or service layer."},
  {"q": "In a Swing desktop app, two windows show the same order list and must stay in sync. Which mechanism does classic MVC use?", "options": ["The controller copies data into both windows on a timer", "Each window queries the database on every repaint", "One window calls the other window's refresh method", "Both views register as listeners on the model and redraw on change events"], "answer": 3, "why": "Classic MVC uses Observer: views subscribe to the model, which notifies them when state changes."},
  {"q": "Your controller checks isBooked(seat) and then calls book(seat). Under concurrent requests, what is the correct statement?", "options": ["It is safe because the controller checked first", "Both requests can pass the check, so the model or database must make booking atomic", "It is safe if the view disables the button", "It only matters for JSON APIs, not HTML pages"], "answer": 1, "why": "Check-then-act across two calls is a race; the guarantee has to come from an atomic operation in the model or storage."}
]
```
