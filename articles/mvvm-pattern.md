---
title: MVVM Pattern
importance: Medium
minutes: 17
summary: How Model-View-ViewModel uses data binding to keep UI code thin, with runnable Java music-player and food-cart examples built on a tiny observable.
---

> **In one line:** MVVM puts a ViewModel between the model and the view; the ViewModel exposes UI-ready state and commands, and the view simply binds to them so it updates itself when that state changes.

> **Analogy:** A flight departures board is MVVM. The airline's systems (model) know raw facts like "departure delayed 40 minutes"; a feed service (ViewModel) turns them into board-ready text like "DELAYED 14:40" in a red row; the board (view) just shows whatever the feed currently says and never phones the airline. The analogy breaks where a real board is read-only: in MVVM the view also sends commands back, like a tap on Play.

Think of the "now playing" bar in a music player app. The title, the Play/Pause label and the progress timer all change in response to the user and to time passing. If the screen code pokes each label by hand (`titleLabel.setText(...)`, `button.setText(...)`) from five different event handlers, sooner or later one path forgets to update the button and the UI shows "Pause" while nothing is playing. MVVM fixes this by keeping one object that holds what the screen should show, and wiring the widgets to it once.

## The idea

MVVM (Model-View-ViewModel) was introduced by John Gossman at Microsoft in 2005 for WPF, building on Martin Fowler's Presentation Model idea. It is now the standard shape of Android apps (Jetpack `ViewModel` with `LiveData` or `StateFlow`), Apple apps (SwiftUI with observable objects), and web libraries with reactive bindings such as Knockout and Vue.

### The three roles

| Role | Owns | Knows about |
|---|---|---|
| **Model** | Domain data and rules (playlist, current track) | Nothing about UI |
| **ViewModel** | Presentation state ("Pause", "1:30"), commands (`togglePlay`, `next`), formatting | The model; never a concrete widget |
| **View** | Layout and widgets; bindings from widget properties to ViewModel properties | The ViewModel |

### Data binding is the defining feature

The ViewModel exposes **observable properties**. The view subscribes once ("whenever `progress` changes, set the label text"). After that, the ViewModel never calls the view. It just changes its own properties and the binding mechanism pushes updates out. This is the [Observer](#observer) pattern wrapped in convenience.

Bindings come in two directions:

- **One-way** (ViewModel to view): labels, enabled flags, list contents.
- **Two-way** (both directions): a text field bound to a `searchQuery` property. Typing updates the property; setting the property in code updates the field.

The other direction, from the user to the ViewModel, is handled by **commands**: methods like `togglePlay()` or objects like WPF's `ICommand` that the view triggers on a tap or click. So data flows down through bindings and intent flows up through commands.

> **Key insight:** The ViewModel holds no reference to the view. That one rule is what makes MVVM valuable: you can test an entire screen's behaviour by calling commands and asserting on property values, with no emulator, browser or window. It is also why a ViewModel can survive the view being destroyed and recreated, as on an Android screen rotation.

### Derive state in one place

The bug in the opening scenario happens because each event handler decides on its own which widgets to update. A good ViewModel turns that around: every command changes model state, then one method (here `refresh()`) derives all screen properties from that state. In reactive codebases this is often called a **single state** or **UI state** object, for example one immutable `PlayerUiState` object exposed through one observable. Either way, the screen becomes a pure function of the state, and "forgot to update the button" can no longer happen.

### MVVM vs MVC and MVP

| Question | [MVC](#mvc-pattern) | MVP | MVVM |
|---|---|---|---|
| Who updates the screen? | Controller picks a view and feeds it | Presenter calls methods on a view interface | View updates itself via bindings |
| Does the middle layer reference the view? | Usually | Yes, through an interface | No |
| Where does display formatting live? | Often in the template | Presenter | ViewModel |
| Typical home | Server-rendered web apps | Older Android, WinForms | Mobile, desktop, single-page apps |

MVP is the closest cousin. A presenter is also testable, but you have to mock the view interface and verify calls. With MVVM you only read properties, which is simpler, at the cost of needing a binding mechanism.

> **Watch out:** "ViewModel" in Android Jetpack is a specific class (`androidx.lifecycle.ViewModel`) whose main job is to survive configuration changes. Extending it does not by itself give you MVVM; what makes it MVVM is exposing observable state and having no view references inside.

## How it works in code

### Before: handlers poke widgets directly

The "widgets" are just string fields here, so the bug is easy to see.

```java
import java.util.*;

public class Main {
    public static void main(String[] args) {
        PlayerScreen screen = new PlayerScreen(Arrays.asList("Blue in Green", "So What"));
        screen.onPlayClicked();
        screen.onNextClicked();
        screen.onStopClicked();   // handler forgets the button
        screen.render();
    }
}

// Each handler pokes widgets by hand; one of them forgets the button.
class PlayerScreen {
    private final List<String> tracks;
    private int index;
    private boolean playing;
    private String titleLabel, buttonLabel = "Play";

    PlayerScreen(List<String> tracks) { this.tracks = tracks; titleLabel = tracks.get(0); }

    void onPlayClicked() {
        playing = !playing;
        buttonLabel = playing ? "Pause" : "Play";
    }
    void onNextClicked() {
        index = (index + 1) % tracks.size();
        titleLabel = tracks.get(index);
    }
    void onStopClicked() {
        playing = false;
        titleLabel = tracks.get(index) + " (stopped)";
        // forgot: buttonLabel = "Play";
    }
    void render() {
        System.out.println("title=" + titleLabel + " button=" + buttonLabel + " playing=" + playing);
    }
}
```

```output
title=So What (stopped) button=Pause playing=false
```

The screen says "Pause" while nothing plays. Every handler must remember every widget it affects, and no unit test catches the miss unless it inspects every label after every event.

### After: a ViewModel with observable properties

The program below implements a minimal binding system (`Observable<T>`) so you can see what frameworks like Android's `LiveData` do for you. The "view" just prints instead of setting widget text.

```java
import java.util.*;
import java.util.function.Consumer;

public class Main {
    public static void main(String[] args) {
        Playlist playlist = new Playlist(Arrays.asList(
                new Track("Blue in Green", 337), new Track("So What", 562)));
        PlayerViewModel vm = new PlayerViewModel(playlist);
        new PlayerView(vm);          // the view binds itself to the view model

        System.out.println("-- user taps Play");
        vm.togglePlay();
        System.out.println("-- 90 seconds pass");
        vm.tick(90);
        System.out.println("-- user taps Next");
        vm.next();
        System.out.println("-- user taps Pause");
        vm.togglePlay();
    }
}

// Immutable value object (newer Java could use a record here).
final class Track {
    private final String title;
    private final int seconds;
    Track(String title, int seconds) { this.title = title; this.seconds = seconds; }
    String title() { return title; }
    int seconds() { return seconds; }
}

// Model: domain state only, no UI words like "label" or "button".
class Playlist {
    private final List<Track> tracks;
    private int index = 0;
    Playlist(List<Track> tracks) { this.tracks = tracks; }
    Track current() { return tracks.get(index); }
    void advance() { index = (index + 1) % tracks.size(); }
}

// A tiny observable value. This is the "binding" mechanism.
class Observable<T> {
    private T value;
    private final List<Consumer<T>> listeners = new ArrayList<>();
    Observable(T initial) { value = initial; }
    T get() { return value; }
    void set(T newValue) {
        if (Objects.equals(newValue, value)) return;   // no change, no redraw
        value = newValue;
        listeners.forEach(l -> l.accept(newValue));
    }
    void bind(Consumer<T> listener) { listeners.add(listener); listener.accept(value); }
}

// ViewModel: UI-ready state plus commands. Never touches a widget.
class PlayerViewModel {
    final Observable<String> nowPlaying = new Observable<>("");
    final Observable<String> playButtonLabel = new Observable<>("Play");
    final Observable<String> progress = new Observable<>("0:00");
    private final Playlist playlist;
    private boolean playing;
    private int elapsed;

    PlayerViewModel(Playlist playlist) { this.playlist = playlist; refresh(); }

    void togglePlay() { playing = !playing; refresh(); }
    void next() { playlist.advance(); elapsed = 0; refresh(); }
    void tick(int seconds) { if (playing) { elapsed += seconds; refresh(); } }

    private void refresh() {
        Track t = playlist.current();
        nowPlaying.set(t.title() + " (" + fmt(t.seconds()) + ")");
        playButtonLabel.set(playing ? "Pause" : "Play");
        progress.set(fmt(elapsed));
    }
    private static String fmt(int s) { return s / 60 + ":" + String.format("%02d", s % 60); }
}

// View: only wiring. In a real app each lambda would set a label's text.
class PlayerView {
    PlayerView(PlayerViewModel vm) {
        vm.nowPlaying.bind(v -> System.out.println("  [title]    " + v));
        vm.playButtonLabel.bind(v -> System.out.println("  [button]   " + v));
        vm.progress.bind(v -> System.out.println("  [progress] " + v));
    }
}
```

```output
  [title]    Blue in Green (5:37)
  [button]   Play
  [progress] 0:00
-- user taps Play
  [button]   Pause
-- 90 seconds pass
  [progress] 1:30
-- user taps Next
  [title]    So What (9:22)
  [progress] 0:00
-- user taps Pause
  [button]   Play
```

Points worth noticing:

- **Binding fires once on attach.** `bind()` calls the listener immediately with the current value, so the view starts in sync. Android's `LiveData` behaves similarly: an observer receives the latest value when it becomes active.
- **Only changed properties redraw.** `Observable.set` ignores equal values. When the track changes, `[button]` is not printed because it is still "Pause". This keeps updates cheap and prevents two-way binding loops.
- **The ViewModel is fully testable.** Call `vm.togglePlay()` and assert `vm.playButtonLabel.get().equals("Pause")`. There is no widget in sight.
- **The model stays clean.** `Playlist` knows about tracks and order, not about "0:00" strings or button labels. Formatting is a presentation concern, so it sits in the ViewModel.

> **Interview tip:** If asked to "add a Stop button" to this design, point out that you add one command, `stop()`, which sets `playing = false; elapsed = 0;` and calls `refresh()`. You do not touch any binding, and the Pause-label bug from the before version is impossible.

### What it looks like on Android

Not runnable here, but this is the same structure using Android Jetpack's `ViewModel` and `LiveData` from Java:

```java
public class PlayerViewModel extends ViewModel {
    private final MutableLiveData<String> nowPlaying = new MutableLiveData<>();
    public LiveData<String> getNowPlaying() { return nowPlaying; }   // view sees read-only
    public void next() { playlist.advance(); nowPlaying.setValue(playlist.current().title()); }
}

// In the Activity or Fragment (the view):
viewModel.getNowPlaying().observe(this, title -> titleText.setText(title));
```

Exposing the read-only `LiveData` type and keeping `MutableLiveData` private guarantees that only the ViewModel can change state. The tiny `Observable` above skips this for brevity: its `set` is package-private, so any class in the same package, including the view, could call it; a production version would expose a read-only interface with only `get` and `bind`. Passing `this` (a lifecycle owner) to `observe` means the binding is removed automatically when the screen is destroyed, so no listener leaks.

## Diagram

```mermaid
classDiagram
    class PlayerView {
        +PlayerView(vm)
    }
    class PlayerViewModel {
        +nowPlaying Observable
        +playButtonLabel Observable
        +progress Observable
        +togglePlay()
        +next()
        +tick(seconds)
    }
    class Observable {
        +get() T
        +set(value)
        +bind(listener)
    }
    class Playlist {
        +current() Track
        +advance()
    }
    class Track {
        +title() String
        +seconds() int
    }
    PlayerView --> PlayerViewModel : binds and sends commands
    PlayerViewModel *-- Observable : exposes
    PlayerViewModel --> Playlist : reads and updates
    Playlist o-- Track
```

The view depends on the ViewModel and the ViewModel depends on the model, but no arrow points back at the view: updates reach it only through the `Observable` bindings it registered.

## When to use it and when not to

| Use MVVM when | Avoid or simplify when |
|---|---|
| The UI is rich and stateful (mobile apps, desktop apps, SPAs) | The page is server-rendered once per request; MVC is simpler |
| The platform offers binding (WPF, Android Jetpack, SwiftUI, JavaFX, Vue) | You would have to hand-build a binding system for a two-label screen |
| You want screen logic covered by fast unit tests | The screen is static with almost no presentation logic |
| Several views share the same presentation state (phone and tablet layouts) | The team is unfamiliar with reactive flows and the app is small |

Trade-offs: bindings are implicit, so "why did this label change?" is harder to debug than a direct `setText` call; you trace listeners instead of reading a call stack. Large screens drift into a "massive ViewModel" that mixes domain rules with formatting. Keep business rules in the model or services and let the ViewModel stay a translator.

## Real-world usage

- **Android Jetpack:** `androidx.lifecycle.ViewModel` survives configuration changes, and screens observe `LiveData` or Kotlin `StateFlow`; Google's app architecture guide recommends exactly this UI-layer structure.
- **WPF and .NET MAUI:** views bind in XAML to properties of a ViewModel that implements `INotifyPropertyChanged`, and buttons bind to `ICommand` properties.
- **JavaFX:** the `javafx.beans.property` API (`StringProperty`, `BooleanProperty`) supports `bind()` and `bindBidirectional()`, so a label's `textProperty()` can be bound to a ViewModel property.
- **JDK beans:** `java.beans.PropertyChangeSupport` and `PropertyChangeListener` are the classic hand-rolled way to make a Java object observable, the same role `Observable<T>` plays above.
- **Web:** Knockout.js was built around MVVM with `ko.observable`, and Vue's reactivity system plays the same role in its components.

## In an LLD interview

MVVM appears when the problem has a client screen with live state.

- **Music player (Spotify-style):** `PlayerViewModel` exposes now-playing text, a play/pause label and progress; `Playlist` and a playback service form the model. Interviewers check that shuffle or repeat rules stay in the model, not the ViewModel.
- **Food delivery cart:** `CartViewModel` derives "Add Rs 20 more" hints and whether Checkout is enabled from the `Cart` model, which owns the minimum-order rule.
- **Cab booking rider screen:** a `RideViewModel` turns trip states (SEARCHING, DRIVER_ASSIGNED, ON_TRIP) into banner text and button visibility, while the trip [State](#state) machine lives in the model.

**What to say:** "On the client I would use MVVM. The ViewModel exposes observable UI state and commands, and holds no reference to the view, so I can unit test the screen by calling commands and checking properties. All screen properties are derived in one place from model state, so they can never disagree. Business rules such as the minimum order stay in the model so the server and other clients can share them."

**Red flags interviewers notice:**

- A ViewModel that stores an Activity, Fragment or widget reference.
- Pricing or eligibility rules written inside the ViewModel.
- Mutable observables exposed publicly, so the view can write state directly.
- No answer to "how do you test this screen?"

## Common mistakes

- **Holding a view reference in the ViewModel.** On Android this leaks the Activity after rotation, and on any platform it destroys testability. Fix: expose state and let the view observe it.
- **Putting business rules in the ViewModel.** Refund eligibility or pricing in a ViewModel cannot be reused by an API or batch job. Fix: the model decides; the ViewModel formats and coordinates.
- **Exposing mutable observables.** If the view can call `set` on `nowPlaying`, state changes from two directions. Fix: expose a read-only type, as `LiveData` versus `MutableLiveData` does.
- **Updating properties from many places.** Scattering `progress.set(...)` across methods brings back the original bug. Fix: route every change through one derivation method or one UI-state object.
- **Binding loops.** Two-way bindings where A updates B, which updates A, can loop or flicker. Fix: skip equal values, as `Observable.set` does.
- **One giant ViewModel for the whole app.** It becomes a [God object](#avoiding-god-objects). Fix: one ViewModel per screen or feature.

## Interview questions

**Q: What is the main difference between MVC and MVVM?**
In MVC the controller tells the view what to show. In MVVM the view binds to observable properties on the ViewModel and updates itself; the ViewModel has no reference to the view. That makes the ViewModel testable without any UI.

**Q: What is data binding?**
A mechanism that links a UI element's property to a ViewModel property so changes propagate automatically. It is built on Observer: the view subscribes once and the ViewModel notifies subscribers on change. Two-way binding also pushes user edits back into the ViewModel.

**Q: How do user actions reach the ViewModel?**
Through commands: methods such as `togglePlay()`, or command objects like WPF's `ICommand`, which the view calls on a tap or click. State flows down through bindings and intent flows up through commands, which keeps the data flow easy to follow.

**Q: Why should a ViewModel not hold a reference to an Activity or window?**
The view's lifetime is often shorter than the ViewModel's; Android recreates Activities on rotation while keeping the ViewModel. Holding the old view leaks memory and may update a dead screen. It also couples logic to one UI technology.

**Q: Where does formatting like "1:30" belong?**
In the ViewModel. It is presentation logic driven by the UI's needs, not by the domain, and keeping it in the ViewModel lets you unit test it. The model should store raw seconds.

**Q: How would you unit test a ViewModel?**
Construct it with an in-memory model, call commands such as `togglePlay()`, and assert on the values of its observable properties. No view is needed because the ViewModel never calls one.

**Q: When is MVVM overkill?**
For server-rendered pages, simple forms, or tiny screens with no state transitions. The binding infrastructure and extra class add cost without much benefit there.

**Q: Follow-up: the progress timer ticks every 100 ms on a background thread. What can go wrong?**
Most UI toolkits allow widget updates only on the UI thread, so a binding fired from the timer thread can crash or corrupt the screen. Either post updates to the main thread (Android's `LiveData.postValue` exists for this) or have the binding layer dispatch to the UI thread. You may also throttle updates so the screen redraws only when the displayed second changes.

**Q: Follow-up: two properties, `total` and `checkoutEnabled`, update one after another. Could the view briefly show an inconsistent screen?**
Yes. Between the two `set` calls a listener may see the new total with the old enabled flag. The common fix is a single immutable UI-state object, so the view receives one consistent snapshot per change instead of several separate properties.

## Practice

Build the cart screen of a food delivery app with MVVM. The restaurant has a minimum order of Rs 200. The screen shows an item-count-and-total summary, a hint ("Add Rs 20 more" or "Ready to order") and a Checkout button that is enabled only when the minimum is met. Users can add and remove items. Keep the minimum-order rule in the model and make sure the view updates only what changed.

**Hint:** Reuse the `Observable<T>` idea and derive all three properties in one `refresh()` method after each command.

<details>
<summary>Show solution</summary>

`Cart` owns prices and the minimum-order rule, so an API or another client could reuse it. `CartViewModel` turns cart state into three display properties in one method, so they can never disagree. The equality check in `Observable.set` means the Checkout line is printed only when its value actually flips.

```java
import java.util.*;
import java.util.function.Consumer;

public class Main {
    public static void main(String[] args) {
        Cart cart = new Cart(200);   // restaurant minimum order: 200
        CartViewModel vm = new CartViewModel(cart);
        new CartView(vm);

        System.out.println("-- add Paneer Tikka");
        vm.addItem("Paneer Tikka", 180);
        System.out.println("-- add Butter Naan");
        vm.addItem("Butter Naan", 40);
        System.out.println("-- remove Paneer Tikka");
        vm.removeItem("Paneer Tikka");
    }
}

// Model: items, prices and the minimum-order rule. No UI words.
class Cart {
    private final Map<String, Integer> items = new LinkedHashMap<>();
    private final int minimumOrder;
    Cart(int minimumOrder) { this.minimumOrder = minimumOrder; }
    void add(String name, int price) { items.put(name, price); }
    void remove(String name) { items.remove(name); }
    int total() { return items.values().stream().mapToInt(Integer::intValue).sum(); }
    int count() { return items.size(); }
    boolean meetsMinimum() { return total() >= minimumOrder; }
    int shortfall() { return Math.max(0, minimumOrder - total()); }
}

class Observable<T> {
    private T value;
    private final List<Consumer<T>> listeners = new ArrayList<>();
    Observable(T initial) { value = initial; }
    void set(T v) { if (Objects.equals(v, value)) return; value = v; listeners.forEach(l -> l.accept(v)); }
    void bind(Consumer<T> l) { listeners.add(l); l.accept(value); }
}

// ViewModel: derives every screen property in one place.
class CartViewModel {
    final Observable<String> summary = new Observable<>("");
    final Observable<String> hint = new Observable<>("");
    final Observable<Boolean> checkoutEnabled = new Observable<>(false);
    private final Cart cart;

    CartViewModel(Cart cart) { this.cart = cart; refresh(); }
    void addItem(String name, int price) { cart.add(name, price); refresh(); }
    void removeItem(String name) { cart.remove(name); refresh(); }

    private void refresh() {
        summary.set(cart.count() + " items, Rs " + cart.total());
        hint.set(cart.meetsMinimum() ? "Ready to order" : "Add Rs " + cart.shortfall() + " more");
        checkoutEnabled.set(cart.meetsMinimum());
    }
}

// View: wiring only.
class CartView {
    CartView(CartViewModel vm) {
        vm.summary.bind(v -> System.out.println("  [summary]  " + v));
        vm.hint.bind(v -> System.out.println("  [hint]     " + v));
        vm.checkoutEnabled.bind(v -> System.out.println("  [checkout] " + (v ? "enabled" : "disabled")));
    }
}
```

```output
  [summary]  0 items, Rs 0
  [hint]     Add Rs 200 more
  [checkout] disabled
-- add Paneer Tikka
  [summary]  1 items, Rs 180
  [hint]     Add Rs 20 more
-- add Butter Naan
  [summary]  2 items, Rs 220
  [hint]     Ready to order
  [checkout] enabled
-- remove Paneer Tikka
  [summary]  1 items, Rs 40
  [hint]     Add Rs 160 more
  [checkout] disabled
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| ViewModel | UI-ready state plus commands; no view reference |
| View | Binds once; contains wiring, not logic |
| Binding | Observer under the hood; one-way or two-way |
| Commands | User intent flows up; state flows down |
| Testing | Call commands, assert property values |
| Formatting | Lives in the ViewModel, not the model |
| Real uses | Android Jetpack ViewModel, WPF, JavaFX properties, Vue |
| Main risk | Massive ViewModel with business rules inside |

## Quiz

```quiz
[
  {"q": "In MVVM, how does the view learn that the play button label changed?", "options": ["The ViewModel calls button.setText()", "The view polls the model every second", "The view is bound to an observable property and is notified", "The controller re-renders the page"], "answer": 2, "why": "Data binding notifies the view whenever the observed ViewModel property changes."},
  {"q": "Which item should NOT be inside a ViewModel?", "options": ["A formatted progress string", "A reference to the current Activity", "A togglePlay command", "An observable now-playing title"], "answer": 1, "why": "Holding a view reference couples the ViewModel to the UI and can leak memory."},
  {"q": "Why does Observable.set ignore equal values in the example?", "options": ["To avoid needless redraws and binding loops", "Because Java forbids reassigning fields", "To make the model immutable", "To support two-way binding only"], "answer": 0, "why": "Skipping unchanged values prevents redundant UI updates and feedback loops."},
  {"q": "Where should the rule 'orders under Rs 200 cannot be placed' live in a food app using MVVM?", "options": ["In the XML layout", "In the Checkout button's click listener", "In the ViewModel's hint text formatting", "In the Cart model or a domain service"], "answer": 3, "why": "Business rules belong in the model so every client and the server can reuse them; the ViewModel only presents the result."},
  {"q": "A view sees the new cart total but the old Checkout-enabled flag for a moment. What is the cleanest fix?", "options": ["Add a sleep between the two updates", "Expose one immutable UI-state object that changes as a whole", "Make the view poll both properties", "Move the flag into the model"], "answer": 1, "why": "A single state snapshot is delivered atomically, so the view can never combine values from two different moments."}
]
```
