---
title: Bridge
importance: Medium
minutes: 16
summary: How Bridge splits two independent dimensions of variation into separate hierarchies joined by composition, avoiding a class for every combination.
---

> **In one line:** Bridge separates an abstraction from its implementation into two hierarchies connected by a reference, so each side can vary and grow independently.

> **Analogy:** A TV remote and the TV are made by teams who never need to agree on more than a small set of signals: power, volume, channel. A basic remote and a premium remote with macros both work with any TV that understands those signals, and a new TV works with every remote. The analogy is close; where it breaks is that in software the abstraction can usually swap its implementor at runtime, which nobody does with a TV.

A music player app has two kinds of playback experience: a basic mode, and a party mode with high volume and crossfade between tracks. It also has two outputs: the phone speaker and a Bluetooth headset. The team modelled this with inheritance and wrote four classes: basic-speaker, basic-Bluetooth, party-speaker, party-Bluetooth. Then product asked for a sleep mode and Chromecast output. With three modes and three outputs that is nine classes, each repeating the connection logic of its output and the volume logic of its mode. Bridge stops the multiplication.

## The idea

When a class varies along **two independent dimensions**, inheritance forces you to create a subclass for every combination (M x N). Bridge splits the dimensions:

- The **abstraction** is the high-level side that clients use (playback modes).
- The **implementor** is the low-level side that does platform-specific work (audio outputs).
- The abstraction **holds a reference** to an implementor and calls it. That reference is the "bridge".

Now you write M abstraction classes plus N implementor classes (M + N), and any abstraction can be combined with any implementor at runtime. This is Composition chosen over inheritance for a specific structural reason; see [Inheritance vs Composition (when to use what)](#inheritance-vs-composition-when-to-use-what).

### The problem shape that signals it

- Class names that are combinations of two words from two lists: `PartyBluetoothPlayer`, `PdfEmailReport`, `UrgentSmsNotification`.
- Adding one option on either axis requires several new classes.
- You want to switch the implementation at runtime (the user pairs a headset mid-song).
- The implementation side is platform-specific and should be hidden from the high-level code.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Abstraction | High-level interface used by clients; holds an implementor | `Player` |
| Refined abstraction | Variants of the high-level behaviour | `BasicPlayer`, `PartyPlayer` |
| Implementor | Low-level primitive operations | `AudioOutput` |
| Concrete implementor | Platform-specific implementations | `Speaker`, `BluetoothHeadset`, `CastDevice` |

The implementor's interface does not have to mirror the abstraction's. Typically the implementor offers small primitives (`connect`, `setVolume`, `stream`) and the abstraction composes them into higher-level behaviour (`play`).

> **Key insight:** The test for Bridge is the word "independent". If any mode can sensibly run on any output, the dimensions are independent and M + N classes cover all M x N combinations. If every combination needs special code, the dimensions are coupled and Bridge will only move the mess around.

### Variants

- **Fixed at construction**: the implementor is passed to the constructor and never changes (simplest; the example's `Player`).
- **Swappable at runtime**: the abstraction exposes a way to replace its implementor, for example when a user pairs a headset mid-song or turns off SMS.
- **Single abstraction, many implementors**: a degenerate Bridge where only the implementor side has subclasses. Many people call this just "programming to an interface"; the Bridge label matters when both sides grow.
- **Implementor chosen by a factory**: an [Abstract Factory](#abstract-factory) or configuration decides which implementor family to plug in, keeping the abstraction ignorant of concrete classes.
- **Handle/body (pimpl)**: in C++ the same split is used to hide implementation details behind a stable public class; the Java equivalent is a public class delegating to a package-private implementation interface.

### Bridge vs Adapter vs Strategy

| Pattern | When it is designed | Intent |
|---|---|---|
| Bridge | Up front, as part of the design | Let two dimensions vary independently |
| [Adapter](#adapter) | After the fact | Make an existing incompatible interface fit |
| [Strategy](#strategy) | Up front | Swap one algorithm inside a context |
| [Abstract Factory](#abstract-factory) | Up front | Create the right implementor family; often used to *build* a Bridge |

Bridge and Strategy look similar in code (an object holding an interface and delegating to it). The difference is scope: Strategy swaps one behaviour of a single class, while Bridge splits a whole hierarchy in two so that both halves have their own subclasses.

> **Interview tip:** When you spot class names built from two lists (`UrgentSmsNotification`, `PdfEmailReport`), say the multiplication out loud: "three urgencies times four channels is twelve classes; with Bridge it's seven". Interviewers remember a candidate who quantifies the problem.

## How it works in code

### Before: a class per combination

```java
// Before: one class per (player style x output device) combination.
abstract class MusicPlayer {
    abstract String play(String track);
}

class BasicSpeakerPlayer extends MusicPlayer {
    String play(String t) { return "[Speaker] volume 40 | " + t; }
}
class BasicBluetoothPlayer extends MusicPlayer {
    String play(String t) { return "[BT pair+stream] volume 40 | " + t; }
}
class PartySpeakerPlayer extends MusicPlayer {
    String play(String t) { return "[Speaker] volume 90 | crossfade | " + t; }
}
class PartyBluetoothPlayer extends MusicPlayer {
    String play(String t) { return "[BT pair+stream] volume 90 | crossfade | " + t; }
}
// Add a Chromecast output -> 2 more classes. Add a "Sleep" style -> 3 more.

public class Main {
    public static void main(String[] args) {
        MusicPlayer[] players = {
            new BasicSpeakerPlayer(), new BasicBluetoothPlayer(),
            new PartySpeakerPlayer(), new PartyBluetoothPlayer()
        };
        for (MusicPlayer p : players) System.out.println(p.play("Track 7"));

        int styles = 3, outputs = 3;
        System.out.println("Classes needed for " + styles + " styles x " + outputs
            + " outputs: " + (styles * outputs));
    }
}
```

```output
[Speaker] volume 40 | Track 7
[BT pair+stream] volume 40 | Track 7
[Speaker] volume 90 | crossfade | Track 7
[BT pair+stream] volume 90 | crossfade | Track 7
Classes needed for 3 styles x 3 outputs: 9
```

Each class repeats both its mode's volume policy and its output's connection details. A bug in Bluetooth pairing must be fixed in every Bluetooth class.

### After: two hierarchies, one reference between them

```java
import java.util.Arrays;
import java.util.List;

// Implementor: the low-level "how sound gets out" side.
interface AudioOutput {
    void connect();
    void setVolume(int level);
    void stream(String track);
}

class Speaker implements AudioOutput {
    public void connect() { System.out.print("[Speaker] "); }
    public void setVolume(int l) { System.out.print("vol " + l + " | "); }
    public void stream(String t) { System.out.println(t); }
}

class BluetoothHeadset implements AudioOutput {
    public void connect() { System.out.print("[BT pair] "); }
    public void setVolume(int l) { System.out.print("vol " + Math.min(l, 70) + " (capped) | "); }
    public void stream(String t) { System.out.println("aac:" + t); }
}

// Abstraction: the high-level "how the user experiences it" side.
abstract class Player {
    protected final AudioOutput output;               // the bridge
    protected Player(AudioOutput output) { this.output = output; }
    abstract void play(String track);
}

class BasicPlayer extends Player {
    BasicPlayer(AudioOutput o) { super(o); }
    void play(String track) {
        output.connect(); output.setVolume(40); output.stream(track);
    }
}

class PartyPlayer extends Player {
    PartyPlayer(AudioOutput o) { super(o); }
    void play(String track) {
        output.connect(); output.setVolume(90); output.stream("crossfade>" + track);
    }
}

// New output added later: no new Player classes needed.
class CastDevice implements AudioOutput {
    public void connect() { System.out.print("[Cast] "); }
    public void setVolume(int l) { System.out.print("vol " + l + " | "); }
    public void stream(String t) { System.out.println("url:" + t); }
}

public class Main {
    public static void main(String[] args) {
        List<AudioOutput> outputs = Arrays.asList(new Speaker(), new BluetoothHeadset(), new CastDevice());
        for (AudioOutput out : outputs) {
            new BasicPlayer(out).play("Track 7");
            new PartyPlayer(out).play("Track 7");
        }
        System.out.println("Combinations covered: 6, classes written: 2 players + 3 outputs = 5");
    }
}
```

```output
[Speaker] vol 40 | Track 7
[Speaker] vol 90 | crossfade>Track 7
[BT pair] vol 40 (capped) | aac:Track 7
[BT pair] vol 70 (capped) | aac:crossfade>Track 7
[Cast] vol 40 | url:Track 7
[Cast] vol 90 | url:crossfade>Track 7
Combinations covered: 6, classes written: 2 players + 3 outputs = 5
```

What changed:

- `Player` holds an `AudioOutput` and only calls its primitives. It has no idea whether sound goes to a speaker or a headset.
- Output-specific rules live in the output: the headset caps volume at 70, so party mode on a headset is automatically capped without `PartyPlayer` knowing.
- `CastDevice` was added as one class, and both existing players work with it immediately.
- A new mode, say `SleepPlayer` with a fade-out, would also be one class and would work with all three outputs.

> **Watch out:** The moment a refined abstraction writes `if (output instanceof BluetoothHeadset)`, the two hierarchies are coupled again. Push the device-specific rule into the implementor (as the headset's volume cap does here) or add a primitive to the implementor interface.

## Diagram

```mermaid
classDiagram
    class Player {
        <<abstract>>
        #AudioOutput output
        +play(track)
    }
    class BasicPlayer {
        +play(track)
    }
    class PartyPlayer {
        +play(track)
    }
    class AudioOutput {
        <<interface>>
        +connect()
        +setVolume(level)
        +stream(track)
    }
    class Speaker
    class BluetoothHeadset
    class CastDevice
    Player <|-- BasicPlayer
    Player <|-- PartyPlayer
    Player o-- AudioOutput : bridge
    AudioOutput <|.. Speaker
    AudioOutput <|.. BluetoothHeadset
    AudioOutput <|.. CastDevice
```

The abstraction hierarchy (players) and the implementor hierarchy (outputs) grow separately and meet only through the single reference in `Player`.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| Two independent dimensions would otherwise multiply subclasses | There is only one dimension of variation: plain polymorphism or Strategy is enough |
| The implementation should be swappable at runtime | Only one implementation will ever exist |
| Platform-specific code must be hidden from high-level logic | The two "dimensions" are actually coupled (each mode needs special code per output) |
| Both sides are expected to grow | The extra indirection would confuse a small codebase |

Trade-offs: Bridge adds an interface and an extra level of indirection, which makes the code harder to follow for newcomers. Getting the implementor interface right is the hard part: too narrow and the abstraction cannot express new features; too wide and every implementor must support things it does not need.

## Real-world usage

- **JDBC**: application code is written against the `java.sql` interfaces (`Connection`, `Statement`, `ResultSet`), and each vendor's driver supplies the implementation through `java.sql.Driver`. Application code and drivers evolve independently.
- **`java.util.logging`**: a `Handler` (`ConsoleHandler`, `FileHandler`, `SocketHandler`) decides *where* records go and holds a `Formatter` (`SimpleFormatter`, `XMLFormatter`) that decides *how* they look, set via `Handler.setFormatter`. Any handler works with any formatter.
- **SLF4J**: your code calls the SLF4J API, and a provider connects it to Logback, Log4j 2 or another backend; API and backends vary independently.
- **`java.nio.file`**: `Path` and `Files` form the API side, while `java.nio.file.spi.FileSystemProvider` implementations (default disk, zip file system) supply the platform side.

## In an LLD interview

- **Notification service**: notification kinds (urgent, digest, promotional) times channels (SMS, email, push). Bridge is the textbook answer.
- **Logger**: log levels or logger types on one side, sinks (console, file, remote) on the other, often with formatters as a third pluggable piece.
- **Payment or report systems**: report types (sales, inventory) times export formats (PDF, CSV), or payment flows (one-time, subscription) times gateways.

**What to say:** "Notification type and delivery channel vary independently, so instead of a class per combination I'll have a `Notification` hierarchy that holds a `Channel`. Channels offer small primitives, like `deliver` and `maxLength`, and each notification type composes them; urgent sends now, digest batches. That's M plus N classes, a new channel works with every notification type immediately, and I can switch a user's channel at runtime."

**Red flags interviewers notice:**

- A class per combination with no mention of the multiplication.
- The implementor interface copying the abstraction's methods one-to-one.
- `instanceof` checks on the implementor inside the abstraction.
- Calling simple dependency injection with one dimension "Bridge".

## Common mistakes

- **Applying Bridge with one dimension.** If there is only one kind of player, a `Player` holding an `AudioOutput` is just [Dependency Injection (DI)](#dependency-injection-di), and calling it Bridge adds nothing.
- **Leaking implementor details into the abstraction**, for example `if (output instanceof BluetoothHeadset)` inside `PartyPlayer`. That recreates the coupling Bridge removed.
- **Mirroring the abstraction's methods in the implementor.** The implementor should offer primitives, not a copy of the high-level API.
- **Confusing Bridge with Adapter.** Adapter fixes a mismatch between existing interfaces; Bridge is a deliberate split designed in advance.
- **Choosing the split along the wrong axis.** Ask which variations are truly independent before deciding what goes on each side.

## Interview questions

**Q: What problem does Bridge solve, in one sentence?**
It prevents a class explosion when a concept varies in two independent ways, by giving each dimension its own hierarchy and connecting them with composition. You write M + N classes instead of M x N.

**Q: How is Bridge different from Adapter?**
Adapter is applied after the fact to make an existing class fit an interface it was not designed for. Bridge is a design decision made up front so that abstraction and implementation can evolve independently. The code can look alike; the intent and timing differ.

**Q: How is Bridge different from Strategy?**
Strategy swaps one algorithm used by a context class. In Bridge, the abstraction side has its own subclass hierarchy too, and the implementor is the platform layer underneath it. Strategy is about a behaviour; Bridge is about the structure of two hierarchies.

**Q: What is a real-world use of Bridge in the Java ecosystem?**
JDBC is often cited: applications use the `java.sql` interfaces while each driver supplies the implementation. Logging facades like SLF4J with pluggable backends follow the same idea.

**Q: How would you design notifications that have urgency levels and delivery channels?**
Make `Notification` the abstraction with refined types such as `UrgentNotification` and `DigestNotification`, and `Channel` the implementor with `SmsChannel`, `EmailChannel` and `PushChannel`. Each notification holds a channel and decides how to format and when to send, while channels handle delivery.

**Q: Follow-up: SMS can't carry attachments but email can. How does an `InvoiceNotification` send a PDF without `instanceof` checks?**
Add a capability primitive to the implementor, such as `supportsAttachments()` and `deliver(to, text, attachment)`, with channels that lack support falling back to a link. The abstraction asks the question through the interface instead of checking concrete types. If too many such capabilities appear, the dimensions may not be truly independent, which is worth saying.

**Q: Follow-up: a third dimension appears, such as message language. Do you add another bridge?**
Usually it becomes a separate collaborator rather than a third hierarchy glued onto one of the others: the notification holds a `Channel` and a `Translator` (or a template renderer). Each independent dimension gets its own interface, and the abstraction composes them. This is the same composition idea applied again, not a new pattern.

**Q: How does Bridge relate to the Dependency Inversion Principle?**
The high-level abstraction depends on the implementor interface, not on concrete platform classes, and the platform side implements that interface. That is DIP applied to a pair of hierarchies; see [Dependency Inversion Principle (DIP)](#dependency-inversion-principle-dip).

**Q: Can the implementor be changed at runtime?**
Yes, if the abstraction exposes a way to replace its reference, such as a setter or by building a new abstraction around a different implementor. That is one advantage over the inheritance version, where the combination is fixed at compile time.

## Practice

A bank's notification module has two kinds of notification: urgent alerts (fraud, OTP-style) that go out immediately with an "URGENT:" prefix, and daily digests that collect messages per customer and send one combined message on `flush()`. Delivery can be SMS (30 characters here, to keep the demo short), email (200) or push (50), and a customer can switch channel at any time. Design it so adding a WhatsApp channel or a "promotional" notification kind is one class each, and show all of it running.

**Hint:** Make the channel a small interface of primitives and let each notification kind hold one and compose its own message.

<details>
<summary>Show solution</summary>

`Notification` is the abstraction and holds a `Channel`, the implementor. The two kinds differ in *when* and *what* they send; the channels differ in *how* and in their length limit, which the shared `fit()` helper reads through the interface. `switchChannel` shows the runtime swap. Five classes cover all six kind and channel combinations.

```java
import java.util.*;

// Implementor: low-level delivery primitives
interface Channel {
    int maxLength();
    void deliver(String recipient, String text);
}

class SmsChannel implements Channel {
    public int maxLength() { return 30; }
    public void deliver(String to, String text) { System.out.println("SMS   " + to + " | " + text); }
}

class EmailChannel implements Channel {
    public int maxLength() { return 200; }
    public void deliver(String to, String text) { System.out.println("EMAIL " + to + " | " + text); }
}

class PushChannel implements Channel {
    public int maxLength() { return 50; }
    public void deliver(String to, String text) { System.out.println("PUSH  " + to + " | " + text); }
}

// Abstraction: what kind of notification, and when/how it is composed
abstract class Notification {
    protected Channel channel;                         // the bridge (swappable)
    protected Notification(Channel channel) { this.channel = channel; }
    void switchChannel(Channel c) { this.channel = c; }

    protected String fit(String text) {
        int max = channel.maxLength();
        return text.length() <= max ? text : text.substring(0, max - 3) + "...";
    }
    abstract void notify(String recipient, String message);
}

class UrgentNotification extends Notification {
    UrgentNotification(Channel c) { super(c); }
    void notify(String to, String msg) { channel.deliver(to, fit("URGENT: " + msg)); }
}

class DigestNotification extends Notification {
    private final Map<String, List<String>> pending = new TreeMap<>();
    DigestNotification(Channel c) { super(c); }

    void notify(String to, String msg) { pending.computeIfAbsent(to, k -> new ArrayList<>()).add(msg); }

    void flush() {
        pending.forEach((to, msgs) -> channel.deliver(to, fit(msgs.size() + (msgs.size() == 1 ? " update: " : " updates: ")
                + String.join("; ", msgs))));
        pending.clear();
    }
}

public class Main {
    public static void main(String[] args) {
        UrgentNotification fraudAlert = new UrgentNotification(new SmsChannel());
        fraudAlert.notify("+91-90000-11111", "Card ending 4242 used in another city");

        fraudAlert.switchChannel(new PushChannel());       // user turned off SMS
        fraudAlert.notify("asha", "Card ending 4242 used in another city");

        DigestNotification daily = new DigestNotification(new EmailChannel());
        daily.notify("ravi@example.com", "Order #81 shipped");
        daily.notify("ravi@example.com", "Refund for #77 processed");
        daily.notify("meera@example.com", "Wishlist item back in stock");
        daily.flush();

        DigestNotification smsDigest = new DigestNotification(new SmsChannel());
        smsDigest.notify("+91-90000-22222", "Order #90 out for delivery");
        smsDigest.notify("+91-90000-22222", "Rate your last order");
        smsDigest.flush();
    }
}
```

```output
SMS   +91-90000-11111 | URGENT: Card ending 4242 us...
PUSH  asha | URGENT: Card ending 4242 used in another city
EMAIL meera@example.com | 1 update: Wishlist item back in stock
EMAIL ravi@example.com | 2 updates: Order #81 shipped; Refund for #77 processed
SMS   +91-90000-22222 | 2 updates: Order #90 out fo...
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Decouple abstraction from implementation so both vary independently |
| Signal | Class names combining two lists; M x N subclasses |
| Structure | Abstraction holds a reference to an implementor |
| Count | M + N classes instead of M x N |
| Implementor API | Small primitives, not a mirror of the abstraction |
| vs Adapter | Bridge is designed up front; Adapter is a retrofit |
| Real examples | JDBC API and drivers, JUL `Handler` with `Formatter`, SLF4J and backends |
| Red flag | `instanceof` on the implementor inside the abstraction |

## Quiz

```quiz
[
  {"q": "With 4 report types and 3 export formats, how many classes does Bridge need for the types and formats?", "options": ["12", "4", "3", "7"], "answer": 3, "why": "Bridge needs 4 abstraction classes plus 3 implementor classes, instead of 12 combinations."},
  {"q": "What connects the abstraction and implementor hierarchies in Bridge?", "options": ["A reference from the abstraction to an implementor", "Inheritance from implementor to abstraction", "A shared static registry", "A common base class"], "answer": 0, "why": "The abstraction holds an implementor and delegates low-level work to it."},
  {"q": "Which statement best distinguishes Bridge from Adapter?", "options": ["Bridge changes the interface, Adapter keeps it", "Bridge is planned up front to let two sides vary; Adapter retrofits an existing mismatch", "Adapter uses composition, Bridge uses inheritance only", "They are identical"], "answer": 1, "why": "The patterns can look similar in code but differ in intent and timing."},
  {"q": "In java.util.logging, which pair best illustrates Bridge?", "options": ["Handler and Formatter", "Logger and Level", "LogManager and Logger", "LogRecord and Level"], "answer": 0, "why": "Any Handler (console, file, socket) can be combined with any Formatter (simple, XML) through setFormatter."},
  {"q": "A PartyPlayer contains `if (output instanceof BluetoothHeadset) volume = 70`. What is the best fix?", "options": ["Create PartyBluetoothPlayer", "Make Player extend BluetoothHeadset", "Move the cap into BluetoothHeadset's setVolume", "Add a static flag on Player"], "answer": 2, "why": "Device-specific rules belong in the implementor so the abstraction stays independent of concrete outputs."}
]
```
