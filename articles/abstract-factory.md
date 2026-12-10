---
title: Abstract Factory
importance: Medium
minutes: 16
summary: How Abstract Factory creates whole families of matching objects behind one interface, so a client can never mix parts from different families.
---

> **In one line:** Abstract Factory gives you one interface with a creation method per product, so each concrete factory produces a complete, consistent family of related objects.

> **Analogy:** Buying furniture from one store's "Oslo" collection gets you a bed, wardrobe and bedside table in the same wood, handles and colour; you choose the collection once and every piece matches. Abstract Factory is that collection catalogue. Where it breaks down: a real shopper can still sneak in a lamp from another store, while a well-designed client has no way to obtain a product except through the factory it was given.

A checkout service supports two payment providers. For each provider it needs three objects that must match: a charger that creates payments, a refunder that reverses them, and a webhook verifier that checks the provider's signed callbacks. The code picks the class for each step with its own `if`. One day someone switches the default provider and misses a branch, so webhooks from the real provider are verified with the other provider's rules and silently rejected. Payments succeed, refunds work, and nobody notices that order confirmations never arrive. Abstract Factory makes that kind of mismatch structurally impossible.

## The idea

You define a factory interface with one method per product type: `createCharger()`, `createRefunder()`, `createVerifier()`. Each concrete factory implements all of them for one family. The client receives a single factory object and gets every product from it, so all products always come from the same family.

The client code depends only on abstract types (the factory interface and the product interfaces). Which family is used is decided once, at startup or configuration time, in one place.

### The problem shape that signals it

- You have **several product types** that vary **together** (provider A's charger only works with provider A's verifier).
- There are, or will be, **several families** (providers, cloud vendors, UI themes, database dialects).
- Mixing members of different families is a bug, and you want the type system to prevent it.
- Client code should not change when a new family is added.

If only one product type varies, you want [Factory Method](#factory-method) or a simple factory instead.

### Participants

| Role | Responsibility | In the example |
|---|---|---|
| Abstract factory | Declares a creation method per product | `PaymentProviderFactory` |
| Concrete factory | Creates every product for one family | `PaytrixFactory`, `CardNestFactory` |
| Abstract product | Interface for one kind of product | `Charger`, `Refunder`, `WebhookVerifier` |
| Concrete product | A family-specific implementation | the lambdas returned by each factory |
| Client | Uses only the abstract types | `Checkout` |

### Factory Method vs Abstract Factory

| | Factory Method | Abstract Factory |
|---|---|---|
| What varies | One product | A family of related products |
| Mechanism | Subclass overrides one creation method | Client is given a factory object |
| Relationship | Inheritance | Composition (the client holds a factory) |
| Typical size | One method | Several methods, one per product |

The two often appear together: each method of a concrete abstract factory is frequently implemented as a factory method.

> **Key insight:** The value of Abstract Factory is a *constraint*, not convenience. Because the client holds exactly one factory, "which family" is decided once and cannot drift between calls. Any design where a client can pick products one by one has lost that guarantee, however many factory classes it has.

### Variants

- **Interface factory** (as in the example): every family implements every method. Strongest guarantee, most boilerplate.
- **Abstract base factory with defaults**: shared behaviour lives in a base class and families override only what differs. Fewer lines, but a forgotten override silently uses the default family's product.
- **Registry of factories**: a `Map<String, Supplier<RegionFactory>>` filled once at startup selects the family by configuration key. This is how you pick a family at runtime without a growing `switch`.
- **Prototype-based factory**: the factory is configured with sample objects and clones them, so new families are data, not classes. See [Prototype](#prototype).
- **Stateful factory**: a concrete factory can hold shared family state, such as one SDK client or one invoice sequence, that all its products use.

### Look-alikes

- **[Builder](#builder)** assembles *one* complex object step by step; Abstract Factory returns *several* simple objects in one call each.
- **[Bridge](#bridge)** separates an abstraction from its implementation hierarchy. An Abstract Factory is often used to create and wire the right implementation side of a Bridge.
- **A DI container** can be seen as a generic Abstract Factory; container features that swap a whole set of registered implementations per environment (test versus production) are the same idea at configuration level.

## How it works in code

The providers here, Paytrix and CardNest, are fictional.

### Before: each step chooses its own provider

```java
// Before: each step picks its own provider class with an if/else.
// Nothing stops a mismatched pair from being used together.
class PaytrixCharger   { String charge(int amt) { return "ptx_ch_" + amt; } }
class PaytrixRefunder  { String refund(String id) { return "Paytrix refunded " + id; } }
class PaytrixVerifier  { boolean verify(String sig) { return sig.startsWith("ptx="); } }

class CardNestCharger  { String charge(int amt) { return "cn-charge-" + amt; } }
class CardNestRefunder { String refund(String id) { return "CardNest refunded " + id; } }
class CardNestVerifier { boolean verify(String sig) { return sig.startsWith("cn:"); } }

class Checkout {
    String provider = "paytrix";

    String pay(int amount) {
        if (provider.equals("paytrix")) return new PaytrixCharger().charge(amount);
        return new CardNestCharger().charge(amount);
    }

    String refund(String chargeId) {
        if (provider.equals("paytrix")) return new PaytrixRefunder().refund(chargeId);
        return new CardNestRefunder().refund(chargeId);
    }

    boolean onWebhook(String signature) {
        // Copy-paste slip: someone forgot to update this branch.
        return new CardNestVerifier().verify(signature);
    }
}

public class Main {
    public static void main(String[] args) {
        Checkout checkout = new Checkout();
        String id = checkout.pay(499);
        System.out.println("Charged: " + id);
        System.out.println(checkout.refund(id));
        System.out.println("Webhook accepted? " + checkout.onWebhook("ptx=abc123"));
    }
}
```

```output
Charged: ptx_ch_499
Paytrix refunded ptx_ch_499
Webhook accepted? false
```

The charge and refund came from Paytrix, but the webhook verifier is CardNest's, so a valid Paytrix webhook (`ptx=...`) is rejected. The compiler had no way to know these three classes belong together.

### After: one factory per family

```java
// Abstract products
interface Charger  { String charge(int amount); }
interface Refunder { String refund(String chargeId); }
interface WebhookVerifier { boolean verify(String signature); }

// Abstract factory: one method per product in the family
interface PaymentProviderFactory {
    Charger createCharger();
    Refunder createRefunder();
    WebhookVerifier createVerifier();
}

// Family 1
class PaytrixFactory implements PaymentProviderFactory {
    public Charger createCharger()  { return amt -> "ptx_ch_" + amt; }
    public Refunder createRefunder() { return id -> "Paytrix refunded " + id; }
    public WebhookVerifier createVerifier() { return sig -> sig.startsWith("ptx="); }
}

// Family 2
class CardNestFactory implements PaymentProviderFactory {
    public Charger createCharger()  { return amt -> "cn-charge-" + amt; }
    public Refunder createRefunder() { return id -> "CardNest refunded " + id; }
    public WebhookVerifier createVerifier() { return sig -> sig.startsWith("cn:"); }
}

// Client: depends only on the abstract types, never on a concrete provider.
class Checkout {
    private final Charger charger;
    private final Refunder refunder;
    private final WebhookVerifier verifier;

    Checkout(PaymentProviderFactory factory) {
        this.charger = factory.createCharger();
        this.refunder = factory.createRefunder();
        this.verifier = factory.createVerifier();
    }

    String pay(int amount) { return charger.charge(amount); }
    String refund(String id) { return refunder.refund(id); }
    boolean onWebhook(String sig) { return verifier.verify(sig); }
}

public class Main {
    static PaymentProviderFactory factoryFor(String configured) {
        switch (configured) {                   // the only place that names concrete classes
            case "paytrix":  return new PaytrixFactory();
            case "cardnest": return new CardNestFactory();
            default: throw new IllegalArgumentException(configured);
        }
    }

    public static void main(String[] args) {
        for (String provider : new String[] {"paytrix", "cardnest"}) {
            Checkout checkout = new Checkout(factoryFor(provider));
            String id = checkout.pay(499);
            System.out.println(provider + ": charged " + id + " | " + checkout.refund(id)
                + " | webhook ok? " + checkout.onWebhook(provider.equals("paytrix") ? "ptx=abc" : "cn:abc"));
        }
    }
}
```

```output
paytrix: charged ptx_ch_499 | Paytrix refunded ptx_ch_499 | webhook ok? true
cardnest: charged cn-charge-499 | CardNest refunded cn-charge-499 | webhook ok? true
```

What changed:

- `Checkout` never names a provider class. It receives a `PaymentProviderFactory` through its constructor, a form of [Dependency Injection (DI)](#dependency-injection-di).
- All three products come from the same factory object, so a mismatched set cannot be assembled by `Checkout`.
- `factoryFor` is the only place that maps configuration to a concrete family. Adding a third provider means one new factory class and one new line there.
- The products are lambdas to keep the demo short. In real code each would be a class wrapping the provider's SDK.

### The cost: adding a new product type

Adding a new provider is easy. Adding a new *kind* of product, say `createPayoutClient()`, is the hard direction: the interface changes, and every concrete factory must implement the new method. This asymmetry is the classic trade-off of the pattern and a common interview follow-up. A default method on the interface that throws `UnsupportedOperationException` softens the blow but weakens the guarantee.

> **Interview tip:** When you propose Abstract Factory, volunteer this asymmetry before the interviewer asks: "new providers are one class each; a new kind of product touches every factory". It shows you know the cost and have decided it is worth paying.

> **Watch out:** Do not let products from two factories meet. If `Checkout` ever takes a second factory argument "just for refunds", the family guarantee is gone and you are back to the original bug.

## Diagram

```mermaid
classDiagram
    class PaymentProviderFactory {
        <<interface>>
        +createCharger() Charger
        +createRefunder() Refunder
        +createVerifier() WebhookVerifier
    }
    class PaytrixFactory
    class CardNestFactory
    class Charger {
        <<interface>>
    }
    class Refunder {
        <<interface>>
    }
    class WebhookVerifier {
        <<interface>>
    }
    class Checkout
    PaymentProviderFactory <|.. PaytrixFactory
    PaymentProviderFactory <|.. CardNestFactory
    Checkout --> PaymentProviderFactory
    Checkout --> Charger
    Checkout --> Refunder
    Checkout --> WebhookVerifier
```

The client depends only on the factory interface and the three product interfaces; each concrete factory supplies one full, matching set.

## When to use it and when not to

| Use it when | Avoid it when |
|---|---|
| Several products must come from the same family | Only one product type varies |
| You support multiple vendors, themes or platforms behind one API | There is only one family and no realistic second one ([YAGNI](#yagni-you-arent-gonna-need-it)) |
| The family is chosen once (config, environment, tenant) | Products are mixed and matched freely by design |
| You want tests to swap in a fake family in one move | The set of product types changes often |

Trade-offs: the pattern adds an interface per product plus a factory per family, which is a lot of types for a small problem. It makes adding families cheap and adding product kinds expensive. It also hides construction parameters: if one provider needs an API key and another needs a certificate, that difference has to live in the concrete factory's constructor.

## Real-world usage

- **`java.nio.file.FileSystem`** is a family factory: `getPath`, `getPathMatcher`, `newWatchService` and `getUserPrincipalLookupService` all return objects tied to that one file system, and handing a `Path` from one provider to another provider's operations throws `ProviderMismatchException`.
- **JDBC `java.sql.Connection`** creates a matching set of driver-specific objects: `createStatement()`, `prepareStatement()`, `prepareCall()` and `getMetaData()`.
- **`javax.xml.parsers.DocumentBuilderFactory`** and **`javax.xml.transform.TransformerFactory`**: `newInstance()` locates one implementation, and the factory then creates that implementation's builders or transformers without your code naming vendor classes. (Each mainly creates one product type, so some authors classify them as factory methods.)
- **Swing look-and-feel**: the installed `LookAndFeel` and `UIManager` supply the UI delegates for every component, so all widgets in a window share one visual family.
- **`java.util.ServiceLoader`-discovered providers**: a provider JAR that registers one factory interface in `META-INF/services` lets the application swap a whole family (for example test fakes versus production clients) by changing what is on the classpath, without naming the concrete factory in code.

## In an LLD interview

- **Payment / checkout systems** (food delivery, e-commerce, BookMyShow): one factory per payment provider creating charger, refunder and webhook verifier, as in this article.
- **Hotel booking or ride booking across countries**: a `RegionFactory` that creates the tax calculator, currency formatter and invoice numberer for one country, so a German invoice never shows Indian tax.
- **Notification service with vendors**: per-vendor factory producing the SMS sender, delivery-report parser and template renderer that must all speak the same vendor API.

**What to say:** "These three objects only work correctly together, so I'll put them behind a `PaymentProviderFactory` with one create method each. `Checkout` gets one factory in its constructor and can't mix providers. Choosing the provider happens once in the wiring code from config. The trade-off is that a new kind of product means changing every factory, so I'd only do this once the product set is stable."

**Red flags interviewers notice:**

- An "abstract factory" with a single create method.
- Clients that receive a factory but still `new` some concrete products directly.
- Not being able to say what changes when a new product kind is added.
- A `switch` on provider name repeated inside each factory method.

## Common mistakes

- **Using it for one product.** A factory interface with a single method is just Factory Method or a `Supplier`, with extra ceremony.
- **Letting clients still call `new` on concrete products.** One stray `new PaytrixRefunder()` reintroduces the mismatch the pattern prevents.
- **Choosing the family in many places.** The switch from configuration to concrete factory should exist once, in the wiring code.
- **Making the abstract factory a [Singleton](#singleton) by reflex.** A factory is usually stateless and cheap; passing it in is simpler and more testable than a global.
- **Leaking family-specific types through the interface.** If `createCharger()` returns `PaytrixCharger`, the abstraction is broken.
- **Ignoring the "new product kind" cost** when the product list is still unstable.

## Interview questions

**Q: What problem does Abstract Factory solve that Factory Method does not?**
It guarantees consistency across several related products. Factory Method varies one product per subclass, while Abstract Factory hands the client a single object that creates every product in a family, so parts from different families cannot be mixed.

**Q: Which change is easy and which is hard with Abstract Factory?**
Adding a new family is easy: write one new concrete factory. Adding a new product kind is hard: the factory interface and every existing concrete factory must change.

**Q: How would you choose which concrete factory to use at runtime?**
Read configuration at startup and map it to a factory in one place, such as a small switch, a map from name to factory, or a `ServiceLoader` lookup. Then inject that single factory into the clients.

**Q: What is a real Java example of Abstract Factory?**
`java.nio.file.FileSystem` creates paths, path matchers and watch services that all belong to one file system provider, and mixing providers throws `ProviderMismatchException`. JDBC's `Connection` similarly creates statements and metadata that belong to the same driver.

**Q: How does this pattern help testing?**
A test can pass a fake factory that returns in-memory chargers, refunders and verifiers. The whole family is replaced with one constructor argument, and the client code under test is unchanged.

**Q: Follow-up: one provider needs an API key and another needs a client certificate. Where does that difference live?**
In each concrete factory's constructor. The wiring code builds `PaytrixFactory(apiKey)` or `CardNestFactory(certificate)`, and the factory passes what it needs to its products. The factory interface stays free of provider-specific parameters, which is what keeps clients provider-agnostic.

**Q: Follow-up: product says "some tenants should use Paytrix for charging but CardNest for refunds". What do you do?**
First check whether that is really valid, because refunds normally must go through the provider that took the charge. If it truly is valid, the products are no longer a family, so Abstract Factory is the wrong constraint; inject the charger and refunder separately (each chosen by its own config) and drop the family guarantee deliberately.

**Q: Should the factory create new products on every call or return shared ones?**
Either is allowed; the interface does not promise fresh objects. Stateless products can be created once and reused, and expensive ones like SDK clients are usually shared inside the factory. Document the choice, because callers who expect a fresh mutable object will break if they get a shared one.

**Q: Can a concrete factory be implemented with Factory Methods?**
Yes. Often a base factory class implements shared logic and declares each `createX()` as an overridable method, and each concrete factory overrides them. The patterns combine naturally.

## Practice

A hotel chain issues invoices in India and Germany. Each country needs its own tax calculator, money formatter and invoice-number sequence, and an invoice must never combine one country's tax with another's currency format. Design the creation so `InvoiceService` never names a country-specific class and a new country is one new class plus one registry entry. Show two invoices per country. (Tax rates in the solution are illustrative, not current tax rules.)

**Hint:** One interface with three create methods, one implementation per country, and a map from country code to factory supplier.

<details>
<summary>Show solution</summary>

`RegionFactory` is the abstract factory; `IndiaFactory` and `GermanyFactory` are the families. `InvoiceService` takes one factory, so its three products always match. The invoice sequence is family state held inside the concrete factory. Amounts are kept in minor units (paise, cents) as `long` to avoid floating-point money.

```java
import java.util.*;
import java.util.function.Supplier;

// Abstract products
interface TaxCalculator { long taxOn(long amountMinor); String label(); }
interface MoneyFormatter { String format(long amountMinor); }
interface InvoiceNumberer { String next(); }

// Abstract factory
interface RegionFactory {
    TaxCalculator taxCalculator();
    MoneyFormatter moneyFormatter();
    InvoiceNumberer invoiceNumberer();
}

class IndiaFactory implements RegionFactory {
    private int seq = 1;
    public TaxCalculator taxCalculator() {
        return new TaxCalculator() {                       // illustrative rate only
            public long taxOn(long amt) { return amt * 12 / 100; }
            public String label() { return "GST 12%"; }
        };
    }
    public MoneyFormatter moneyFormatter() { return amt -> "Rs " + amt / 100 + "." + String.format("%02d", amt % 100); }
    public InvoiceNumberer invoiceNumberer() { return () -> "IN/HTL/" + (seq++); }
}

class GermanyFactory implements RegionFactory {
    private int seq = 1;
    public TaxCalculator taxCalculator() {
        return new TaxCalculator() {                       // illustrative rate only
            public long taxOn(long amt) { return amt * 7 / 100; }
            public String label() { return "MwSt 7%"; }
        };
    }
    public MoneyFormatter moneyFormatter() { return amt -> amt / 100 + "," + String.format("%02d", amt % 100) + " EUR"; }
    public InvoiceNumberer invoiceNumberer() { return () -> "DE-" + (1000 + seq++); }
}

// Client: only abstract types
class InvoiceService {
    private final TaxCalculator tax;
    private final MoneyFormatter money;
    private final InvoiceNumberer numbers;

    InvoiceService(RegionFactory region) {
        tax = region.taxCalculator();
        money = region.moneyFormatter();
        numbers = region.invoiceNumberer();
    }

    String invoice(String guest, long roomChargeMinor) {
        long t = tax.taxOn(roomChargeMinor);
        return numbers.next() + " " + guest + ": room " + money.format(roomChargeMinor)
                + ", " + tax.label() + " " + money.format(t) + ", total " + money.format(roomChargeMinor + t);
    }
}

public class Main {
    // The one place that maps configuration to a family.
    static final Map<String, Supplier<RegionFactory>> REGIONS = new HashMap<>();
    static {
        REGIONS.put("IN", IndiaFactory::new);
        REGIONS.put("DE", GermanyFactory::new);
    }

    public static void main(String[] args) {
        for (String hotelCountry : Arrays.asList("IN", "DE")) {
            InvoiceService service = new InvoiceService(REGIONS.get(hotelCountry).get());
            System.out.println(service.invoice("Asha", 450_000));
            System.out.println(service.invoice("Jonas", 1_250_050));
        }
    }
}
```

```output
IN/HTL/1 Asha: room Rs 4500.00, GST 12% Rs 540.00, total Rs 5040.00
IN/HTL/2 Jonas: room Rs 12500.50, GST 12% Rs 1500.06, total Rs 14000.56
DE-1001 Asha: room 4500,00 EUR, MwSt 7% 315,00 EUR, total 4815,00 EUR
DE-1002 Jonas: room 12500,50 EUR, MwSt 7% 875,03 EUR, total 13375,53 EUR
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Create families of related objects without naming concrete classes |
| Signal | Several products that must match, several families |
| Roles | Abstract factory, concrete factory, abstract product, concrete product, client |
| Guarantee | All products come from one factory, so no mixing |
| Easy change | New family |
| Hard change | New product kind |
| Real use | `java.nio.file.FileSystem`, JDBC `Connection` creating statements |
| Runtime choice | Registry or DI profile, decided once in wiring code |

## Quiz

```quiz
[
  {"q": "Adding a new product kind to an Abstract Factory requires what?", "options": ["Only a new concrete product class", "No changes to existing factories", "Changing the factory interface and every concrete factory", "Making the factory a Singleton"], "answer": 2, "why": "Every family must now be able to create the new product."},
  {"q": "What is the main guarantee Abstract Factory gives the client?", "options": ["Products from one family are always used together", "Only one instance of each product exists", "Products are created lazily", "Products are immutable"], "answer": 0, "why": "The client gets all products from a single factory object, so they come from the same family."},
  {"q": "A design varies only how one Notification object is created. Which is the better fit?", "options": ["Abstract Factory with one method", "Prototype registry", "Bridge", "Factory Method or a simple factory"], "answer": 3, "why": "With a single varying product, a family-level factory adds structure without benefit."},
  {"q": "A Checkout class receives a PaymentProviderFactory but its refund() method calls new PaytrixRefunder() directly. What is the problem?", "options": ["Nothing, refunds are a separate concern", "It reintroduces the possibility of mixing families", "It makes the factory a Singleton", "It violates the Builder pattern"], "answer": 1, "why": "Any product created outside the injected factory can come from a different family."},
  {"q": "Which JDK type behaves like an Abstract Factory whose products must stay within one provider?", "options": ["java.lang.StringBuilder", "java.util.ArrayList", "java.lang.Math", "java.nio.file.FileSystem"], "answer": 3, "why": "Paths, matchers and watch services come from one FileSystem and mixing providers throws ProviderMismatchException."}
]
```
