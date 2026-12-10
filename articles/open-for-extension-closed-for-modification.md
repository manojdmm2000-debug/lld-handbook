---
title: Open for Extension, Closed for Modification
importance: High
minutes: 17
summary: Practical techniques to add behaviour without editing tested code: extension interfaces, registries, plugins with ServiceLoader, hooks, and configuration.
---

> **In one line:** "Open for extension, closed for modification" in practice means building a module so that new behaviour arrives as new classes, registrations, or configuration, while the module's existing, tested code stays untouched.

> **Analogy:** A camera body with an interchangeable lens mount is closed: nobody opens it up to shoot macro or wide-angle. It is open through the mount, and a lens made years later still clicks in. The analogy breaks down at the mount itself: if the manufacturer changes it, every old lens stops fitting, which is exactly what happens when you change a published extension interface.

A school's grading system exports report cards as CSV and JSON. The export method is a `switch` on the format name. Then the principal wants Markdown for the parent portal, the district wants XML, and one teacher wants a PDF summary. Each format means editing the exporter, re-running its tests, and redeploying the whole grading service, even though nothing about CSV or JSON changed. This article focuses on the concrete mechanics that remove those edits; the principle itself and its theory are covered in [Open/Closed Principle (OCP)](#open-closed-principle-ocp). Deciding *where* extension points belong is covered in [Designing for Extensibility](#designing-for-extensibility).

## The idea

"Closed for modification" does not mean the file is frozen forever. It means **adding a new variant should not require editing the code that handles existing variants**. Bug fixes, refactors, and genuine redesigns still change code; the phrase targets the routine, repeated change of "one more kind of X".

### Where the phrase comes from

Bertrand Meyer introduced the open/closed idea in *Object-Oriented Software Construction* (1988), where "open" meant you could extend a module by **subclassing** it while the compiled original stayed untouched. Robert C. Martin later recast it around **abstractions and polymorphism**: depend on an interface, add implementations. Modern practice follows Martin's reading and prefers composition, because subclassing a concrete class couples the extension to its internals. Craig Larman's related name, **Protected Variations**, is arguably clearer: identify points of predicted variation and put a stable interface around them.

### The techniques

| Technique | How new behaviour is added | Best for |
|---|---|---|
| **Extension interface** | Write a new implementation | Any family of variants (formats, payment providers) |
| **Registry** | Register the implementation under a key | Selecting variants by name at runtime |
| **Plugin discovery** (`ServiceLoader`) | Drop a JAR on the classpath or module path | Third-party or separately shipped extensions |
| **Hooks / listeners** | Register a callback at a defined point | Cross-cutting add-ons: audit, metrics, notifications |
| **Configuration-driven behaviour** | Change a property or file | Turning variants on and off, choosing among existing ones |
| **Decorators** | Wrap an existing implementation | Adding caching, logging, retries around one variant ([Decorator](#decorator)) |

These usually combine: an interface defines the contract (often a [Strategy](#strategy)), a registry holds implementations, configuration chooses which to use, and hooks let others observe ([Observer](#observer)).

### Selection is not behaviour

The selection still has to happen somewhere. The goal is not to eliminate every `switch`, but to replace a `switch` *that contains behaviour* with a lookup that only *selects*. A `Map<String, Exporter>` lookup, a factory that maps an enum to an implementation, or a DI container injecting `List<Exporter>` are all fine: adding a format adds an entry, not a branch with logic in it.

> **Key insight:** Closure is always relative to a kind of change. The exporter registry is closed against new *formats* but open to modification if you need a new *operation*, such as "export only failing students". No design is closed against everything, so decide which change you are protecting against and say so.

### Edge cases worth knowing

- **Closed sets are fine as `switch`.** If the variants are fixed by the domain (an `enum` of `APPROVED`, `DECLINED`, `PENDING`), a `switch` over the enum, or an abstract method on each constant, is clearer than a registry. Java 8 does not check a `switch` for exhaustiveness, so add a `default` that throws, or prefer the abstract-method form, where the compiler does force every constant to implement it. OCP aims at open-ended families.
- **Registries are shared state.** Register at startup, then freeze the map (for example with `Collections.unmodifiableMap(new HashMap<>(map))`) so concurrent lookups need no locking and nothing re-registers mid-flight.
- **Discovery order is not a contract.** Do not depend on the order in which `ServiceLoader` or classpath scanning finds providers; if precedence matters, give each provider an explicit priority.
- **Providers have rules.** On Java 8 a `ServiceLoader` provider must be a public class with a public no-argument constructor. (The Java 9+ module system also allows a public static `provider()` method.)

## How it works in code

### Before: a switch that owns every format

```java
import java.util.Map;
import java.util.TreeMap;

class GradeReportExporter {
    // Adding PDF or XML means editing, recompiling and retesting this class.
    String export(String format, Map<String, Integer> grades) {
        StringBuilder sb = new StringBuilder();
        switch (format) {
            case "csv":
                grades.forEach((s, g) -> sb.append(s).append(',').append(g).append('\n'));
                break;
            case "json":
                sb.append('{');
                grades.forEach((s, g) -> sb.append('"').append(s).append("\":").append(g).append(','));
                sb.setLength(sb.length() - 1);
                sb.append("}\n");
                break;
            default:
                throw new IllegalArgumentException("unsupported format: " + format);
        }
        return sb.toString();
    }
}

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> grades = new TreeMap<>();
        grades.put("Anya", 91);
        grades.put("Ben", 78);
        GradeReportExporter exporter = new GradeReportExporter();
        System.out.print(exporter.export("csv", grades));
        System.out.print(exporter.export("json", grades));
        try {
            exporter.export("markdown", grades);
        } catch (IllegalArgumentException e) {
            System.out.println(e.getMessage());
        }
    }
}
```

```output
Anya,91
Ben,78
{"Anya":91,"Ben":78}
unsupported format: markdown
```

Each format's logic lives inside the `switch`, so adding Markdown edits a method that also serves CSV and JSON.

### After: interface, registry, hooks, and configuration

```java
import java.util.*;
import java.util.function.Consumer;
import java.util.stream.Collectors;

final class Report {
    private final String className;
    private final SortedMap<String, Integer> grades;
    Report(String className, SortedMap<String, Integer> grades) {
        this.className = className;
        this.grades = Collections.unmodifiableSortedMap(new TreeMap<>(grades));
    }
    String className() { return className; }
    SortedMap<String, Integer> grades() { return grades; }
}

// 1. Extension point: a narrow interface
interface Exporter {
    String format();
    String export(Report r);
}

class CsvExporter implements Exporter {
    public String format() { return "csv"; }
    public String export(Report r) {
        return r.grades().entrySet().stream().map(e -> e.getKey() + "," + e.getValue())
                .collect(Collectors.joining("\n", "", "\n"));
    }
}

class JsonExporter implements Exporter {
    public String format() { return "json"; }
    public String export(Report r) {
        return r.grades().entrySet().stream().map(e -> "\"" + e.getKey() + "\":" + e.getValue())
                .collect(Collectors.joining(",", "{", "}\n"));
    }
}

// 2. Registry: the closed core looks exporters up instead of switching on them
final class ExporterRegistry {
    private final Map<String, Exporter> byFormat = new LinkedHashMap<>();
    private final List<Consumer<Report>> beforeExport = new ArrayList<>();   // 3. hooks

    void register(Exporter e) {
        if (byFormat.putIfAbsent(e.format(), e) != null)
            throw new IllegalStateException("duplicate format " + e.format());
    }
    void onBeforeExport(Consumer<Report> hook) { beforeExport.add(hook); }

    String export(String format, Report r) {
        Exporter e = byFormat.get(format);
        if (e == null) throw new IllegalArgumentException("unsupported format: " + format + ", known " + byFormat.keySet());
        beforeExport.forEach(h -> h.accept(r));
        return e.export(r);
    }
}

public class Main {
    public static void main(String[] args) {
        ExporterRegistry registry = new ExporterRegistry();
        registry.register(new CsvExporter());
        registry.register(new JsonExporter());

        // A new format arrives as a new class (here anonymous); no existing code is edited
        registry.register(new Exporter() {
            public String format() { return "markdown"; }
            public String export(Report r) {
                StringBuilder sb = new StringBuilder("| Student | Grade |\n|---|---|\n");
                r.grades().forEach((s, g) -> sb.append("| ").append(s).append(" | ").append(g).append(" |\n"));
                return sb.toString();
            }
        });
        registry.onBeforeExport(r -> System.out.println("[audit] exporting " + r.className()));

        SortedMap<String, Integer> grades = new TreeMap<>();
        grades.put("Anya", 91);
        grades.put("Ben", 78);
        Report report = new Report("7B", grades);

        // 4. Config-driven: which formats to produce is data, not code
        Properties config = new Properties();
        config.setProperty("report.formats", "csv,markdown");
        for (String fmt : config.getProperty("report.formats").split(",")) {
            System.out.print(registry.export(fmt.trim(), report));
        }
        try {
            registry.export("xml", report);
        } catch (IllegalArgumentException e) {
            System.out.println(e.getMessage());
        }
    }
}
```

```output
[audit] exporting 7B
Anya,91
Ben,78
[audit] exporting 7B
| Student | Grade |
|---|---|
| Anya | 91 |
| Ben | 78 |
unsupported format: xml, known [csv, json, markdown]
```

What each piece does:

1. **`Exporter` interface** is the extension point. Each implementation declares the `format()` it handles.
2. **`ExporterRegistry`** looks formats up in a map instead of switching, rejects duplicate registrations (fail fast), and reports the known formats on an unknown one.
3. **Markdown was added** as a brand-new anonymous class registered at startup. `ExporterRegistry`, `CsvExporter`, and `JsonExporter` were not touched.
4. **`onBeforeExport` hook** lets other code (here an audit line) observe every export without changing exporters.
5. **`report.formats` property** decides which formats run. Switching to `csv,json` is a configuration change, not a code change.

> **Interview tip:** When you replace a `switch` like this, say out loud what is still edited for a new format: one `register(...)` line in the composition root. Interviewers want to hear that you know the change moved to wiring, not that it vanished.

### Plugins with `ServiceLoader` (not runnable as a single file)

`java.util.ServiceLoader` is the JDK's built-in plugin discovery. A plugin JAR declares that it provides an implementation, and the core discovers it at runtime without a compile-time reference to it.

```java
// In the plugin JAR: an implementation of the core's interface
public final class XmlExporter implements Exporter {
    public String format() { return "xml"; }
    public String export(Report r) { /* ... */ return "<grades/>"; }
}

// Classpath style: a text file named after the interface's fully qualified name
//   META-INF/services/com.school.export.Exporter
// containing one line:
//   com.school.plugins.XmlExporter
//
// Module style (Java 9+ module system only; not needed on Java 8), in the plugin's module-info.java:
//   provides com.school.export.Exporter with com.school.plugins.XmlExporter;
// and in the core's module-info.java:
//   uses com.school.export.Exporter;

// In the core: discover and register every plugin found
for (Exporter e : ServiceLoader.load(Exporter.class)) {
    registry.register(e);
}
```

> **Watch out:** `ServiceLoader` instantiates providers lazily as you iterate and throws `ServiceConfigurationError` if a declared provider cannot be loaded or instantiated. Catch it around discovery if one broken plugin should not stop the whole application from starting.

## Diagram

```mermaid
flowchart LR
    CFG[Config report.formats] --> APP[Export loop in main]
    APP --> REG[ExporterRegistry]
    REG --> H[beforeExport hooks]
    REG --> CSV[CsvExporter]
    REG --> JSON[JsonExporter]
    REG --> MD[Markdown exporter]
    SL[ServiceLoader plugins] -. register .-> REG
    H --> AUD[Audit log]
```

Configuration chooses formats, the registry looks them up, hooks observe each export, and new exporters, including discovered plugins, plug into the registry without touching it.

## When to use it and when not to

| Apply these techniques when | Do not bother when |
|---|---|
| New variants arrive regularly (formats, providers, rules) | There are two variants and no sign of a third |
| Variants are owned or shipped by other teams | The whole thing is one small class you own and can edit safely |
| The core is critical and expensive to retest | The added registry and interface would outweigh the logic |
| Operations needs to toggle behaviour without a deploy | The set of variants is closed by the domain; use an `enum` and `switch` |

Trade-off: registries and plugins move "what can happen" out of the code you read into what was registered at runtime. A reader can no longer open one file and see every format. Make discovery observable (log registered extensions at startup, as the practice solution does) and test the assembled application, not just the parts.

## Real-world usage

- **JDBC drivers:** since JDBC 4.0 (Java 6), `java.sql.DriverManager` finds drivers through `ServiceLoader` and the `META-INF/services/java.sql.Driver` file in the driver JAR, which is why `Class.forName("...Driver")` is no longer needed.
- **JDK service-provider interfaces:** `java.nio.file.spi.FileSystemProvider` (the ZIP file system plugs in this way) and `java.nio.charset.spi.CharsetProvider` let new file systems and charsets be added without changing `java.nio`.
- **SLF4J 2.x** locates its logging backend (Logback, Log4j adapter, and so on) through `ServiceLoader` and the `SLF4JServiceProvider` interface; swapping the backend is a dependency change, not a code change.
- **`javax.script.ScriptEngineManager`:** since Java 6 it discovers scripting engines through `ServiceLoader` (`META-INF/services/javax.script.ScriptEngineFactory`) and keeps them in a registry keyed by name, extension, and MIME type; `getEngineByName("...")` is a lookup, not a `switch`.
- **`ThreadPoolExecutor` hooks and policies:** `beforeExecute` and `afterExecute` are protected hook methods a subclass overrides to add timing or logging around every task, and the saturation behaviour is a pluggable `RejectedExecutionHandler`. The pool's scheduling code is never edited.

## In an LLD interview

The phrase "without changing existing code" is almost a direct request for these techniques:

- **Vending machine:** new payment methods (coins, UPI, card) as `PaymentMethod` implementations in a registry; configuration enables them per machine; a decorator adds logging. The dispensing state machine never changes.
- **Rate limiter:** token bucket, leaky bucket, and sliding window as `RateLimitAlgorithm` implementations; which one a client tier gets is configuration. See [Rate Limiter (Token Bucket / Leaky Bucket)](#rate-limiter-token-bucket-leaky-bucket).
- **Logger:** new appenders (file, console, remote) and formatters registered by name, with level filtering in the closed core.

**What to say:** "I'll put each payment method behind a `PaymentMethod` interface and keep them in a registry keyed by name, so adding card payments is one new class and one registration line. The registry only selects; it has no payment logic, and it rejects duplicate keys and fails fast on unknown ones. Which methods are enabled is configuration. Cross-cutting things like logging are decorators, so they do not touch any method's code."

**Red flags interviewers notice:**

- Replacing a `switch` with a `Map` lookup but still having `if (method.equals("card"))` somewhere else.
- A registry that returns `null` for unknown keys, so the failure appears three calls later.
- Claiming the design is "fully closed", without being able to name a change that would still require edits.

## Common mistakes

- **Replacing a `switch` with a registry but leaving format logic in the registry**, which just moves the modification point. Fix: the registry maps keys to objects and nothing more.
- **Silent overwrites in a registry** when two plugins claim the same key. Fix: reject duplicates with `putIfAbsent`, or define explicit precedence.
- **Unknown keys returning `null`** so the failure appears far away. Fix: fail fast with a message listing the known keys.
- **Configuration that can name anything**, including class names loaded by reflection from untrusted input. Fix: restrict config to keys the registry already knows.
- **Hooks without a failure policy**, so a faulty audit hook blocks every export. Fix: decide per hook whether it may abort the operation.
- **A mutable registry used after startup**, so a late registration races with lookups on another thread. Fix: build it once, then freeze it with `Collections.unmodifiableMap(new HashMap<>(map))` and publish it through a `final` field.
- **Assuming OCP means never editing a file.** Fix: aim it at *new variants*; bug fixes and redesigns still modify code.

## Interview questions

**Q: How would you add a new export format without modifying existing code?**
Define an `Exporter` interface, implement each format as its own class, and keep them in a registry keyed by format name. A new format is a new class plus one registration line in the composition root, or no line at all if it is discovered with `ServiceLoader`. The registry and existing exporters stay unchanged.

**Q: What is `ServiceLoader` and when would you use it?**
It is the JDK's mechanism for discovering implementations of an interface at runtime, declared in `META-INF/services` files (and, on Java 9+ modules, with `provides ... with` in `module-info.java`). Use it when extensions ship separately, as plugins or third-party JARs, and the core must not reference them at compile time. JDBC drivers are the classic example.

**Q: Does a registry violate OCP because you still have to register things?**
No. Registration is composition, done once at startup or by discovery, and it does not change the behaviour of existing variants. The core lookup code is closed; only the wiring grows.

**Q: How can configuration help with OCP?**
Configuration can select or enable existing implementations, set thresholds, or order rules without a rebuild. It does not create new behaviour by itself, but combined with a registry it lets operations switch variants safely. Keep configuration to a known set of keys to avoid surprises.

**Q: What role do hooks and decorators play?**
Hooks give defined points where other code can observe or augment the flow, such as an audit before each export, without modifying the exporters or the registry. Decorators wrap one implementation to add behaviour around it, such as logging or caching. Both add behaviour without opening existing classes.

**Q: What are the risks of plugin architectures?**
Behaviour depends on what is on the classpath at runtime, so environments can differ silently. Version mismatches between the core interface and plugins cause runtime errors. Logging discovered plugins, versioning the interface, and testing the assembled application reduce the risk.

**Q: Follow-up: is a `switch` over a fixed enum an OCP violation?**
Not when the set of cases is closed by the domain. With an `enum` whose constants each implement an abstract method, adding a constant is a compile error until it implements that method, so nothing is forgotten silently; a plain `switch` should end in a `default` that throws. (Newer Java versions add `sealed` interfaces with exhaustive `switch` for the same goal.) OCP is aimed at open-ended families where new variants keep arriving; for those, a registry or polymorphism is better.

**Q: Follow-up: two plugin JARs both provide an exporter for "pdf". What should happen?**
The registry must not silently keep whichever was found first, because discovery order is not guaranteed. Either fail at startup with a clear duplicate-key error, as `ExporterRegistry.register` does, or make precedence explicit with a priority on the provider. Logging which provider won makes the choice visible in every environment.

## Practice

Design the payment part of a vending machine. It must accept coins and UPI today, and the product team will add card payments next month without anyone editing the existing payment code or the registry. Every payment must be logged, but no payment class should contain logging code. Which methods a machine accepts comes from configuration, and asking for a disabled or unknown method must fail clearly. Show card being added and a "night mode" configuration that accepts UPI only.

**Hint:** Combine an interface, a registry that wraps each method in a logging decorator at registration, and a `Set<String>` of enabled keys from configuration.

<details>
<summary>Show solution</summary>

`PaymentRegistry` only selects: it filters by the enabled set, wraps each method in `LoggedPayment`, rejects duplicates, and freezes the map. Card support is a new implementation added in `main`; neither the registry nor the coin and UPI classes changed. The night configuration reuses the same installed methods and reports the known keys when coins are refused.

```java
import java.util.*;

final class Payment {
    private final String method;
    private final int amount;
    Payment(String method, int amount) { this.method = method; this.amount = amount; }
    String method() { return method; }
    int amount() { return amount; }
}

// Extension point
interface PaymentMethod {
    String key();
    boolean pay(int amount);
}

class CoinPayment implements PaymentMethod {
    private int coinsInserted;
    CoinPayment(int coinsInserted) { this.coinsInserted = coinsInserted; }
    public String key() { return "coins"; }
    public boolean pay(int amount) {
        if (coinsInserted < amount) return false;
        coinsInserted -= amount;
        return true;
    }
}

class UpiPayment implements PaymentMethod {
    public String key() { return "upi"; }
    public boolean pay(int amount) { return true; }
}

// Decorator: adds logging around ANY method without editing it
class LoggedPayment implements PaymentMethod {
    private final PaymentMethod inner;
    LoggedPayment(PaymentMethod inner) { this.inner = inner; }
    public String key() { return inner.key(); }
    public boolean pay(int amount) {
        boolean ok = inner.pay(amount);
        System.out.println("  [log] " + key() + " " + amount + " -> " + (ok ? "paid" : "rejected"));
        return ok;
    }
}

// Closed core: looks up, never switches. Frozen after construction.
final class PaymentRegistry {
    private final Map<String, PaymentMethod> byKey;

    PaymentRegistry(List<PaymentMethod> methods, Set<String> enabled) {
        Map<String, PaymentMethod> m = new TreeMap<>();
        for (PaymentMethod p : methods) {
            if (!enabled.contains(p.key())) continue;
            if (m.putIfAbsent(p.key(), new LoggedPayment(p)) != null)
                throw new IllegalStateException("duplicate payment method " + p.key());
        }
        this.byKey = Collections.unmodifiableMap(new TreeMap<>(m));
        System.out.println("enabled methods: " + new TreeSet<>(byKey.keySet()));
    }

    boolean pay(Payment p) {
        PaymentMethod method = byKey.get(p.method());
        if (method == null) {
            System.out.println("  " + p.method() + " not available, known " + new TreeSet<>(byKey.keySet()));
            return false;
        }
        return method.pay(p.amount());
    }
}

public class Main {
    public static void main(String[] args) {
        Properties config = new Properties();
        config.setProperty("payments.enabled", "coins,upi,card");
        Set<String> enabled = new HashSet<>(Arrays.asList(config.getProperty("payments.enabled").split(",")));

        // Card support added later as a new implementation; nothing above was edited
        PaymentMethod card = new PaymentMethod() {
            public String key() { return "card"; }
            public boolean pay(int amount) { return amount >= 20; }   // card minimum
        };
        List<PaymentMethod> installed = Arrays.asList(new CoinPayment(30), new UpiPayment(), card);

        PaymentRegistry vending = new PaymentRegistry(installed, enabled);
        vending.pay(new Payment("coins", 25));
        vending.pay(new Payment("coins", 25));
        vending.pay(new Payment("card", 15));
        vending.pay(new Payment("upi", 40));

        System.out.println("night mode config:");
        PaymentRegistry night = new PaymentRegistry(installed, Collections.singleton("upi"));
        night.pay(new Payment("coins", 10));
    }
}
```

```output
enabled methods: [card, coins, upi]
  [log] coins 25 -> paid
  [log] coins 25 -> rejected
  [log] card 15 -> rejected
  [log] upi 40 -> paid
night mode config:
enabled methods: [upi]
  coins not available, known [upi]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Practical meaning | New variant = new class or config, not edited code |
| Origin | Meyer (1988, via subclassing); Martin (via abstractions) |
| Core tools | Interface, registry, hooks, decorators, configuration |
| Plugins | `ServiceLoader` with `META-INF/services` or `provides ... with` |
| Real example | JDBC 4.0+ drivers auto-registered via `ServiceLoader` |
| Registry hygiene | Reject duplicates, fail fast on unknown keys, freeze after startup |
| Selection | Lookup that selects, never a `switch` that computes |
| Closed sets | `enum` + `switch` (with a throwing `default`) is fine |

## Quiz

```quiz
[
  {"q": "Which JDK class discovers interface implementations declared in META-INF/services files?", "options": ["ClassLoader.getSystemResource", "java.util.ServiceLoader", "java.lang.reflect.Proxy", "java.util.Properties"], "answer": 1, "why": "ServiceLoader reads provider declarations from META-INF/services or module-info and instantiates them."},
  {"q": "What should a registry do when asked for an unknown key?", "options": ["Return null", "Return the first registered implementation", "Silently do nothing", "Fail fast with a clear error, ideally listing the known keys"], "answer": 3, "why": "Failing fast keeps the error close to its cause and easy to diagnose."},
  {"q": "In the 'after' example, how was Markdown support added?", "options": ["By registering a new Exporter implementation without editing existing classes", "By adding a case to a switch statement", "By subclassing JsonExporter", "By editing ExporterRegistry"], "answer": 0, "why": "A new implementation was registered; the registry and existing exporters were unchanged."},
  {"q": "In the vending-machine solution, how is logging added to every payment method?", "options": ["Each payment class prints its own log line", "The registry wraps each method in a LoggedPayment decorator", "A subclass of CoinPayment adds logging", "Configuration turns logging on inside UpiPayment"], "answer": 1, "why": "A decorator adds behaviour around any implementation without editing it."},
  {"q": "Your payment results are an enum with exactly three constants. A teammate says the switch over them violates OCP. Best reply?", "options": ["Agree and replace it with a ServiceLoader plugin", "Agree and delete the enum", "Disagree: the set is closed by the domain, so a switch with a throwing default (or an abstract method per constant) is the clearer design", "Disagree: OCP only applies to abstract classes"], "answer": 2, "why": "OCP targets open-ended families; a closed set fixed by the domain is better served by a switch or per-constant methods."}
]
```
