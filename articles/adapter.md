---
title: Adapter
importance: High
minutes: 17
summary: How Adapter wraps a class with the wrong interface so your code can use it unchanged, and how it differs from Decorator, Proxy and Facade.
---

> **In one line:** Adapter converts the interface of an existing class into the interface your code expects, so two pieces that were not designed together can work together without changing either.

> **Analogy:** A travel plug adapter lets your Indian charger fit a UK socket. It does not make the charger faster or add a USB port; it only changes the shape of the connection so two things built to different standards can meet. The analogy breaks in one useful way: a plug adapter cannot convert voltage, and a software adapter likewise cannot add a capability the adaptee simply lacks.

An e-commerce checkout uses a third-party courier SDK. The SDK wants weight in grams and the address as one string, returns prices in paise (hundredths of a rupee), and packs the tracking ID and ETA into a single `"SS-1234|ETA:3d"` string. The checkout code does those conversions inline. Then returns processing needs shipping, and the admin panel needs it, and the business signs a second courier whose client uses kilograms and US dollars. The conversion logic is now copied in six places in two dialects. An Adapter puts each translation in one class behind one interface.

## The idea

You define the interface your application wants, the **target**. For each external class with a different interface, the **adaptee**, you write an **adapter** that implements the target and translates every call into calls on the adaptee. Client code only sees the target.

The adapter does not add features. It changes the *shape* of the interface: method names, parameter types, units, error styles, return formats.

### The problem shape that signals it

- You want to use a class you cannot or should not change: a third-party SDK, a legacy module, generated code.
- Its interface does not match what your code expects, but the capability is the right one.
- You are about to sprinkle conversion code at every call site.
- You need to support several providers behind one interface.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Target | The interface the client wants | `ShippingProvider` |
| Adaptee | Existing class with an incompatible interface | `SwiftShipSdk`, `BlueParcelClient` |
| Adapter | Implements the target, delegates to the adaptee, translates | `SwiftShipAdapter`, `BlueParcelAdapter` |
| Client | Uses only the target | `CheckoutService` |

### Object adapter vs class adapter

| | Object adapter | Class adapter |
|---|---|---|
| How | Adapter holds an adaptee instance (composition) | Adapter extends the adaptee and implements the target (inheritance) |
| Java support | Always works | Only if the adaptee is a non-final class, and you can extend just one class |
| Flexibility | Can adapt any subclass of the adaptee, swap at runtime | Fixed to one adaptee class |
| Usual choice | Yes | Rare in Java |

### Variants

- **Object adapter** (composition): the default, shown in the code below.
- **Class adapter** (inheritance): rare in Java for the reasons in the table.
- **Two-way adapter**: implements both interfaces so old and new code can each use it during a migration.
- **Lambda or method-reference adapter**: when the target is a functional interface, `Supplier<Price> s = legacy::fetchPrice` is a complete adapter with no new class.
- **Anti-corruption layer**: a set of adapters at the boundary of your domain that translates a whole external model (a vendor's objects, statuses and errors) into your own model. It is Adapter applied at module scale, and the name comes from domain-driven design.

> **Watch out:** `java.awt.event.MouseAdapter` and similar `*Adapter` listener classes are *not* the Adapter pattern. They are empty default implementations of listener interfaces so you can override only one method. The name is a historical coincidence that interviewers sometimes use as a trap.

### Adapter vs Decorator vs Proxy vs Facade

All four wrap something, which is why they are confused. The difference is what the wrapper's interface is and why it exists.

| Pattern | Wrapper's interface vs wrapped object | Purpose |
|---|---|---|
| Adapter | **Different**: converts it to what the client expects | Make incompatible things work together |
| [Decorator](#decorator) | **Same** | Add behaviour, stackable |
| [Proxy](#proxy) | **Same** | Control access (lazy load, security, caching, remote) |
| [Facade](#facade) | **New, simpler** interface over **many** classes | Make a subsystem easy to use |

A quick test: if you removed the wrapper, would the client code still compile against the wrapped object? For Decorator and Proxy, yes (same interface). For Adapter, no; that is the whole point.

> **Key insight:** Adapter lets the application own the interface. Design the target in your domain's vocabulary first (kilograms, rupees, `Shipment`), and only then write adapters; that order is what keeps every vendor's quirks contained in one class each.

## How it works in code

### Before: SDK details leak into checkout

```java
// A third-party courier SDK we cannot change. Note the units and shapes.
class SwiftShipSdk {
    // weight in grams, address as one string, returns paise and an ETA string
    long quotePaise(int grams, String fullAddress) { return 4000 + grams * 2L; }
    String createConsignment(int grams, String fullAddress) {
        return "SS-" + Math.abs(fullAddress.hashCode() % 10000) + "|ETA:3d";
    }
}

class Address {
    final String line, city, pin;
    Address(String line, String city, String pin) { this.line = line; this.city = city; this.pin = pin; }
}

// Checkout code talks to the SDK directly, so SDK details leak everywhere.
class CheckoutService {
    private final SwiftShipSdk sdk = new SwiftShipSdk();

    String placeOrder(double weightKg, Address a) {
        int grams = (int) Math.round(weightKg * 1000);
        String flat = a.line + ", " + a.city + " - " + a.pin;
        long paise = sdk.quotePaise(grams, flat);
        String raw = sdk.createConsignment(grams, flat);
        String tracking = raw.substring(0, raw.indexOf('|'));
        return "Shipping Rs " + String.format("%d.%02d", paise / 100, paise % 100) + ", tracking " + tracking;
    }
}

public class Main {
    public static void main(String[] args) {
        Address a = new Address("12 Park St", "Kolkata", "700016");
        System.out.println(new CheckoutService().placeOrder(1.25, a));
        // A second courier later means another copy of this conversion logic
        // in checkout, returns, and the admin panel.
    }
}
```

```output
Shipping Rs 65.00, tracking SS-8770
```

The checkout method knows about grams, paise, the flat address format and the `|` separator. None of that is checkout logic, and all of it will be duplicated wherever shipping is needed.

### After: one adapter per provider

```java
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Arrays;
import java.util.List;

// Small immutable value classes (a newer JDK would write these as records).
final class Address {
    private final String line, city, pin;
    Address(String line, String city, String pin) { this.line = line; this.city = city; this.pin = pin; }
    String line() { return line; }
    String city() { return city; }
    String pin() { return pin; }
}

final class Shipment {
    private final long costPaise;                    // money as whole paise, never double
    private final String trackingId;
    Shipment(long costPaise, String trackingId) { this.costPaise = costPaise; this.trackingId = trackingId; }
    long costPaise() { return costPaise; }
    String trackingId() { return trackingId; }
}

// Target: the interface OUR code wants.
interface ShippingProvider {
    Shipment ship(double weightKg, Address to);
}

// Adaptee: third-party SDK with its own units and formats (unchanged).
class SwiftShipSdk {
    long quotePaise(int grams, String fullAddress) { return 4000 + grams * 2L; }
    String createConsignment(int grams, String fullAddress) {
        return "SS-" + Math.abs(fullAddress.hashCode() % 10000) + "|ETA:3d";
    }
}

// Adapter: implements the target, translates, delegates to the adaptee.
class SwiftShipAdapter implements ShippingProvider {
    private final SwiftShipSdk sdk;
    SwiftShipAdapter(SwiftShipSdk sdk) { this.sdk = sdk; }

    @Override public Shipment ship(double weightKg, Address to) {
        int grams = (int) Math.round(weightKg * 1000);
        String flat = to.line() + ", " + to.city() + " - " + to.pin();
        long paise = sdk.quotePaise(grams, flat);
        String raw = sdk.createConsignment(grams, flat);
        return new Shipment(paise, raw.substring(0, raw.indexOf('|')));
    }
}

// A second provider that already speaks a different dialect.
class BlueParcelClient {
    long rateUsdCents(double kg) { return 150 + Math.round(kg * 100); }   // US cents, exact
    int book(String pin) { return 880000 + Integer.parseInt(pin) % 1000; }
}

class BlueParcelAdapter implements ShippingProvider {
    private static final BigDecimal INR_PER_USD = new BigDecimal("84.00");   // fixed for the demo
    private final BlueParcelClient client;
    BlueParcelAdapter(BlueParcelClient client) { this.client = client; }

    @Override public Shipment ship(double weightKg, Address to) {
        long cents = client.rateUsdCents(weightKg);
        // cents x (INR per USD) = paise, since both sides are hundredths
        long paise = BigDecimal.valueOf(cents).multiply(INR_PER_USD)
                .setScale(0, RoundingMode.HALF_UP).longValueExact();
        return new Shipment(paise, "BP" + client.book(to.pin()));
    }
}

// Client: knows nothing about grams, paise, USD or "|ETA".
class CheckoutService {
    private final ShippingProvider shipping;
    CheckoutService(ShippingProvider shipping) { this.shipping = shipping; }

    String placeOrder(double kg, Address to) {
        Shipment s = shipping.ship(kg, to);
        long p = s.costPaise();
        return "Shipping Rs " + String.format("%d.%02d", p / 100, p % 100) + ", tracking " + s.trackingId();
    }
}

public class Main {
    public static void main(String[] args) {
        Address a = new Address("12 Park St", "Kolkata", "700016");
        List<ShippingProvider> providers = Arrays.asList(
            new SwiftShipAdapter(new SwiftShipSdk()),
            new BlueParcelAdapter(new BlueParcelClient()));
        for (ShippingProvider p : providers) {
            System.out.println(new CheckoutService(p).placeOrder(1.25, a));
        }
    }
}
```

```output
Shipping Rs 65.00, tracking SS-8770
Shipping Rs 231.00, tracking BP880016
```

What changed:

- `CheckoutService` depends on `ShippingProvider`, an interface written in the application's own vocabulary (kilograms, rupees held as whole paise, an immutable `Address`, a `Shipment` result).
- Each adapter contains all translation for one provider: unit conversion, address flattening, response parsing.
- Adding a provider is one new adapter; checkout is untouched. This is the [Open/Closed Principle (OCP)](#open-closed-principle-ocp) in practice, and the target interface also follows the Dependency Inversion Principle (DIP): the application owns the abstraction, the vendor code plugs into it.
- Tests can pass a fake `ShippingProvider` without touching any SDK.

Adapters are also the right place to translate **errors**: catch the vendor's exceptions or status codes and rethrow your own domain exception, so vendor types do not leak upward.

> **Interview tip:** When you introduce an adapter in a design round, name the three things it translates: data (units, formats), calls (method shape), and failures (vendor errors to domain exceptions). Mentioning failures is what separates a senior answer from a junior one.

## Diagram

```mermaid
classDiagram
    class ShippingProvider {
        <<interface>>
        +ship(weightKg, to) Shipment
    }
    class SwiftShipAdapter {
        -SwiftShipSdk sdk
        +ship(weightKg, to) Shipment
    }
    class SwiftShipSdk {
        +quotePaise(grams, address) long
        +createConsignment(grams, address) String
    }
    class BlueParcelAdapter {
        -BlueParcelClient client
        +ship(weightKg, to) Shipment
    }
    class BlueParcelClient {
        +rateUsdCents(kg) long
        +book(pin) int
    }
    class CheckoutService {
        +placeOrder(kg, to) String
    }
    CheckoutService --> ShippingProvider
    ShippingProvider <|.. SwiftShipAdapter
    SwiftShipAdapter --> SwiftShipSdk : delegates and translates
    ShippingProvider <|.. BlueParcelAdapter
    BlueParcelAdapter --> BlueParcelClient : delegates and translates
```

The client depends on the target interface; the adapter implements it and translates each call into the adaptee's own methods and units.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| Integrating third-party or legacy code you cannot change | You own both sides: just change the interface |
| Several vendors should sit behind one interface | The "adaptation" is a one-line rename used once |
| You want vendor types kept out of your domain code | The interfaces differ in meaning, not just shape (adapting cannot fix missing capability) |
| You are migrating gradually from an old API to a new one | You need to simplify a whole subsystem: that is a Facade |

Trade-offs: an adapter is an extra layer to read and to keep in sync when either side changes. Adapting is also lossy when the target and adaptee do not match perfectly: if the target promises a feature the adaptee lacks, the adapter must either emulate it or throw, and both deserve documentation.

## Real-world usage

- **`java.io.InputStreamReader`** adapts a byte-oriented `InputStream` to the character-oriented `Reader` interface, decoding with a charset; `OutputStreamWriter` does the reverse.
- **`java.util.Arrays.asList(array)`** presents an array through the `List` interface, backed by the original array (fixed size; `add` throws `UnsupportedOperationException`).
- **`Collections.enumeration(collection)`** and **`Collections.list(enumeration)`** convert between modern collections and the legacy `Enumeration` interface.
- **`java.util.concurrent.Executors.callable(Runnable, result)`** adapts a `Runnable` to the `Callable` interface, so code that only knows how to submit `Callable` tasks can run plain runnables too.
- **SLF4J bindings and bridges** adapt the SLF4J API to a backend that does not implement it natively (Log4j 2, java.util.logging; Logback implements it directly), and bridge modules such as `jul-to-slf4j` adapt the other way.

## In an LLD interview

- **Payment in parking lot, BookMyShow or food delivery**: a `PaymentGateway` interface with one adapter per provider (card terminal, UPI, wallet). The adapter translates amounts, response codes and vendor exceptions.
- **Notification service**: an `SmsSender` target with adapters for each SMS vendor's SDK, so switching vendors is a wiring change.
- **Logger**: your `AppLogger` interface adapted onto whatever logging library the company already uses.

**What to say:** "I'll define a `PaymentGateway` interface in our own terms: amount in paise, an order ID, a `Receipt` back, and a `PaymentDeclinedException` that says whether a retry makes sense. Each provider gets an adapter that converts units, parses responses and maps vendor errors to that exception. The exit gate only knows `PaymentGateway`, so adding a wallet provider is one new class and tests can use a fake gateway."

**Red flags interviewers notice:**

- The target interface mirrors the first vendor's API (grams, vendor enums, vendor exceptions).
- Business rules (discounts, retry policy) placed inside adapters.
- Vendor SDK types appearing in domain classes.
- Calling any wrapper an adapter, even when the interface is unchanged.

## Common mistakes

- **Designing the target around the vendor.** If `ShippingProvider.ship` takes grams because the first SDK did, the next adapter inherits the first vendor's quirks. Design the target in your domain's terms.
- **Putting business rules in the adapter.** Free-shipping thresholds or discounts belong in the domain; the adapter only translates.
- **Leaking vendor exceptions and types** through the adapter's methods, which defeats the isolation.
- **Using class adapters (inheritance) by default.** They tie you to one concrete class and expose the adaptee's whole public API through the adapter.
- **Calling a decorator or proxy an adapter.** If the interface is the same, it is not an adapter.
- **Hard-coding conversion constants** like exchange rates inside adapters in real systems; inject them so they can change without a release.

## Interview questions

**Q: What is the difference between Adapter and Decorator?**
Adapter changes the interface so a class fits where it otherwise could not. Decorator keeps the same interface and adds behaviour, and decorators can be stacked. If the client could use the wrapped object directly, the wrapper is not an adapter.

**Q: Object adapter or class adapter in Java, and why?**
Object adapter, almost always. Java allows extending only one class, final classes cannot be extended, and composition lets one adapter work with any subclass of the adaptee. A class adapter also exposes all of the adaptee's public methods.

**Q: What are some JDK examples of Adapter?**
`InputStreamReader` adapts a byte stream to a character `Reader`. `Arrays.asList` presents an array as a `List`. `Collections.enumeration` and `Collections.list` convert between `Collection` and the legacy `Enumeration` interface.

**Q: How do adapters help when switching payment or shipping vendors?**
The application depends on its own interface; each vendor gets an adapter. Switching vendors or running two at once is a wiring change, not a rewrite, and tests use fakes instead of vendor sandboxes.

**Q: When does Adapter become Facade?**
When the wrapper covers many classes and its goal is simplification rather than conversion. An adapter usually wraps one adaptee to match an existing interface; a facade defines a new, smaller interface over a whole subsystem.

**Q: Follow-up: the target promises `refund()`, but one vendor's SDK has no refund API. What should its adapter do?**
An adapter cannot invent a capability. Options are to emulate it (for example, by raising a manual refund ticket), throw a clear `UnsupportedOperationException`, or split the target into `PaymentGateway` and `Refundable` so only capable adapters implement refunds. The split follows the [Interface Segregation Principle (ISP)](#interface-segregation-principle-isp) and is usually the cleanest.

**Q: Follow-up: the vendor SDK throws its own checked exception. Should the adapter declare it?**
No. That would leak the vendor type into every caller of the target interface. Catch it inside the adapter and rethrow a domain exception, keeping the original as the cause for debugging, and include whatever the client needs to decide (for example whether the failure is retryable).

**Q: Is `Arrays.asList` a full `List`?**
It is an adapter that exposes the array through the `List` interface, so reads and `set` work and write through to the array. Structural changes such as `add` or `remove` throw `UnsupportedOperationException`, because the backing array cannot change size. This is a good example of an adapter that is honest about what the adaptee cannot do.

**Q: What is a two-way adapter?**
An adapter that implements both interfaces, so it can be used by clients of either one. It is useful during gradual migrations where old and new code must interoperate, but it is more complex to keep correct.

## Practice

A parking lot's exit gate must accept card payments through a legacy terminal (amount in rupees as a `BigDecimal`, returns numeric codes such as 51 for insufficient funds) and UPI payments through an SDK (amount as a string, throws its own checked `UpiSdkException`). The gate should work with amounts in paise, receive a receipt on success, and on failure know only whether to ask the driver to retry or to use another method. Design the adapters and show two card and two UPI checkouts, including one failure each.

**Hint:** Define the target interface and its domain exception first, then make each adapter translate amounts, responses and errors.

<details>
<summary>Show solution</summary>

`PaymentGateway` is the target, `LegacyCardTerminal` and `UpiSdk` are adaptees, and each adapter maps the vendor's codes or exceptions to `PaymentDeclinedException` with a `retryable` flag. `ExitGate` never sees a vendor type, and the checked SDK exception never escapes the adapter.

```java
import java.math.BigDecimal;
import java.util.*;

// ----- Our domain: target interface, result and exception -----
final class Receipt {
    private final String orderId;
    private final long amountPaise;
    private final String reference;
    Receipt(String orderId, long amountPaise, String reference) {
        this.orderId = orderId; this.amountPaise = amountPaise; this.reference = reference;
    }
    String orderId() { return orderId; }
    long amountPaise() { return amountPaise; }
    String reference() { return reference; }
}

class PaymentDeclinedException extends RuntimeException {
    final boolean retryable;
    PaymentDeclinedException(String msg, boolean retryable) { super(msg); this.retryable = retryable; }
}

interface PaymentGateway {
    Receipt charge(String orderId, long amountPaise);    // throws PaymentDeclinedException
}

// ----- Adaptee 1: legacy card terminal (rupees as BigDecimal, numeric codes) -----
class LegacyCardTerminal {
    int debit(BigDecimal rupees, String ref) {                              // 51 = insufficient funds
        return rupees.compareTo(new BigDecimal("500")) > 0 ? 51 : 0;
    }
    String lastAuthCode() { return "AUTH-7731"; }
}

// ----- Adaptee 2: UPI SDK (string amounts, its own checked exception) -----
class UpiSdkException extends Exception {
    final String code;
    UpiSdkException(String code) { super(code); this.code = code; }
}

class UpiSdk {
    String collect(String txnRef, String amount) throws UpiSdkException {
        if (txnRef.endsWith("-down")) throw new UpiSdkException("U30");          // bank unavailable
        return "SUCCESS:UTR" + (Math.abs(txnRef.hashCode()) % 100000);
    }
}

// ----- Adapters: translate units, formats AND errors -----
class CardTerminalAdapter implements PaymentGateway {
    private final LegacyCardTerminal terminal;
    CardTerminalAdapter(LegacyCardTerminal terminal) { this.terminal = terminal; }

    public Receipt charge(String orderId, long amountPaise) {
        int code = terminal.debit(BigDecimal.valueOf(amountPaise, 2), orderId);   // paise -> rupees, exact
        switch (code) {
            case 0:
                return new Receipt(orderId, amountPaise, terminal.lastAuthCode());
            case 51:
                throw new PaymentDeclinedException("insufficient funds", false);
            default:
                throw new PaymentDeclinedException("terminal error " + code, true);
        }
    }
}

class UpiAdapter implements PaymentGateway {
    private final UpiSdk sdk;
    UpiAdapter(UpiSdk sdk) { this.sdk = sdk; }

    public Receipt charge(String orderId, long amountPaise) {
        String amount = String.format("%d.%02d", amountPaise / 100, amountPaise % 100);
        try {
            String response = sdk.collect(orderId, amount);
            return new Receipt(orderId, amountPaise, response.substring(response.indexOf(':') + 1));
        } catch (UpiSdkException e) {                     // vendor exception never escapes
            throw new PaymentDeclinedException("UPI bank unavailable (" + e.code + ")", true);
        }
    }
}

// ----- Client: parking-lot exit gate, knows only PaymentGateway -----
class ExitGate {
    private final PaymentGateway gateway;
    ExitGate(PaymentGateway gateway) { this.gateway = gateway; }

    String checkout(String ticket, long feePaise) {
        try {
            Receipt r = gateway.charge(ticket, feePaise);
            return ticket + ": paid Rs " + String.format("%d.%02d", r.amountPaise() / 100, r.amountPaise() % 100) + " ref " + r.reference() + " -> barrier opens";
        } catch (PaymentDeclinedException e) {
            return ticket + ": declined (" + e.getMessage() + ")" + (e.retryable ? " -> ask to retry" : " -> try another method");
        }
    }
}

public class Main {
    public static void main(String[] args) {
        ExitGate cardGate = new ExitGate(new CardTerminalAdapter(new LegacyCardTerminal()));
        ExitGate upiGate = new ExitGate(new UpiAdapter(new UpiSdk()));

        System.out.println(cardGate.checkout("T-101", 12_000));
        System.out.println(cardGate.checkout("T-102", 80_000));
        System.out.println(upiGate.checkout("T-103", 6_050));
        System.out.println(upiGate.checkout("T-104-down", 6_050));
    }
}
```

```output
T-101: paid Rs 120.00 ref AUTH-7731 -> barrier opens
T-102: declined (insufficient funds) -> try another method
T-103: paid Rs 60.50 ref UTR64987 -> barrier opens
T-104-down: declined (UPI bank unavailable (U30)) -> ask to retry
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Convert one interface into another the client expects |
| Roles | Target, adaptee, adapter, client |
| Preferred form | Object adapter (composition) |
| Keeps out | Units, formats, vendor errors and types |
| JDK | `InputStreamReader`, `Arrays.asList`, `Collections.enumeration` |
| vs Decorator/Proxy | Those keep the same interface |
| vs Facade | Facade simplifies many classes |
| Translate errors too | Vendor exceptions become domain exceptions inside the adapter |

## Quiz

```quiz
[
  {"q": "A wrapper implements the same interface as the object it wraps and adds logging. What is it?", "options": ["Adapter", "Facade", "Decorator", "Bridge"], "answer": 2, "why": "Same interface plus added behaviour is Decorator; an adapter changes the interface."},
  {"q": "Which JDK class adapts a byte stream to a character stream?", "options": ["BufferedReader", "InputStreamReader", "StringReader", "PrintStream"], "answer": 1, "why": "InputStreamReader wraps an InputStream and exposes the Reader interface, decoding bytes with a charset."},
  {"q": "Why is the object adapter usually preferred in Java?", "options": ["Composition works with any adaptee subclass and avoids single-inheritance limits", "It is faster at runtime", "It needs no interface", "It lets the client skip the target interface"], "answer": 0, "why": "Holding the adaptee avoids extending a possibly final class and keeps the adapter flexible."},
  {"q": "Which of these is NOT an example of the Adapter pattern despite its name?", "options": ["InputStreamReader", "Arrays.asList", "java.awt.event.MouseAdapter", "Collections.enumeration"], "answer": 2, "why": "MouseAdapter is an empty default implementation of listener interfaces, not a converter between interfaces."},
  {"q": "A vendor SDK throws VendorTimeoutException. Where should it be handled in an adapter-based design?", "options": ["Declared on the target interface so callers can catch it", "Caught in the adapter and rethrown as a domain exception", "Ignored, returning null", "Handled in every client"], "answer": 1, "why": "Translating failures inside the adapter keeps vendor types out of the domain."}
]
```
