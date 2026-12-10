---
title: Convention over Configuration
importance: Low
minutes: 17
summary: How sensible defaults and naming conventions remove boilerplate configuration, where Java tools use them, and how to keep an explicit escape hatch.
---

> **In one line:** Give a system sensible defaults based on naming and structure, so developers configure only what differs from the convention.

> **Analogy:** In most countries you do not tell the taxi driver which side of the road to drive on; the convention is assumed, and you only speak up for the unusual part, like "take the toll road". Configuration is the spoken instruction, convention is everything nobody needs to say. The analogy breaks down when a visitor from a left-driving country does not know the rule, which is exactly the newcomer problem conventions create in code.

A chat app supports slash commands: `/help`, `/mute`, `/whois`. Every time a developer adds a command, they write the handler method and then add a line to a registration map that links the text `"whois"` to that handler. Forget the second step and the command silently does not exist. Misspell it and users type `/whois` while the map says `"whos"`. The registration map carries no information that the method name did not already have. Convention over configuration removes that second step: a method named `cmdWhois` *is* the `/whois` command, unless you say otherwise.

## The idea

The phrase was popularised by David Heinemeier Hansson and the Ruby on Rails framework in the mid-2000s, and it shaped much of the Java ecosystem that followed. In Rails, a model class `Order` maps to an `orders` table with no mapping file, and a one-line `resources :orders` route sends requests to a controller that must be named `OrdersController`. The idea is to decide in advance how things are usually named and laid out, make that the default behaviour, and require explicit configuration only for exceptions.

| Term | Meaning |
|---|---|
| Convention | An agreed default, usually based on names or folder structure |
| Configuration | Explicit settings in code, annotations or files |
| Escape hatch | A way to override the convention when it does not fit |
| Magic | Behaviour that happens implicitly and is hard to discover |
| Sensible default | A value chosen because most users would pick it anyway, such as port 8080 |

### Two flavours: naming conventions and defaults

It helps to separate two things that the phrase covers. **Naming and layout conventions** derive behaviour from where something is or what it is called: a file in `src/test/java`, a method called `findByEmail`, a class called `OrderItem`. **Sensible defaults** are pre-chosen values that apply unless you change them: Spring Boot's embedded server listens on port 8080, Jackson serialises bean properties found through getters. Both reduce configuration, but naming conventions carry more risk, because a typo in a name silently changes behaviour while a wrong default value is at least visible in one place.

### It is still configuration, just centralised

Convention over configuration does not remove decisions; it moves them into the framework, made once by its authors, for everyone. That is why it works best where the decision is genuinely the same for most projects (where source code lives) and worst where it varies (how a particular legacy table is named). It is closely related to [DRY](#dry-dont-repeat-yourself): a mapping file that repeats what a name already says is duplication, and a convention derives it instead.

> **Key insight:** A convention is only as good as its escape hatch. The best frameworks pair every implicit rule with a small explicit override, such as `@Table` for JPA names or a user-defined bean for Spring Boot auto-configuration, so the 10% of odd cases do not force a fight with the framework.

### Where you already use it in Java

- **Maven and Gradle:** source code is expected in `src/main/java`, tests in `src/test/java`, resources in `src/main/resources`. A build file can be a few lines because the layout is assumed.
- **Spring Boot auto-configuration:** if a database driver is on the classpath and connection properties exist, a `DataSource` is created for you. You declare your own bean only to change the default, and the auto-configuration backs off.
- **Spring Data repositories:** a method named `findByEmailAndActiveTrue` in a repository interface is turned into a query by parsing the method name.
- **JPA:** an `@Entity` class maps by default to a table named after the entity, and fields map to columns, unless `@Table` or `@Column` says otherwise. Spring Boot additionally applies a naming strategy that turns `OrderItem` into `order_item`, which surprises people who expect plain JPA behaviour.
- **JUnit:** JUnit 3 found test methods because their names started with `test`. JUnit 4 and 5 moved to the `@Test` annotation, which is a light form of configuration. Maven Surefire still uses a naming convention to pick test *classes*, by default those matching patterns such as `*Test` and `*Tests`.
- **JavaBeans:** `getName()` / `setName()` define a property `name`; frameworks such as Jackson rely on this by default.

The benefit is less boilerplate and more uniform projects. Once you know the conventions, you can open any Spring Boot or Maven project and find things immediately. The cost is **discoverability**: behaviour that is not written down anywhere in your code can surprise newcomers, which ties directly to the [Principle of Least Astonishment](#principle-of-least-astonishment).

> **Interview tip:** If an interviewer asks how Spring "knows" to create a bean or a query, answer with the convention and its override in one breath: "Spring Data parses `findByEmail` into a query by convention, and if I need something else I write `@Query` explicitly." It shows you understand the magic rather than just using it.

## How it works in code

The configuration-heavy version. Every command lives in two places, and they can drift apart.

```java
import java.util.*;
import java.util.function.Function;

public class Main {
    public static void main(String[] args) {
        ChatCommands commands = new ChatCommands();
        Map<String, Function<String, String>> registry = new TreeMap<>();
        registry.put("help", commands::help);
        registry.put("mute", commands::mute);
        registry.put("whos", commands::whois);          // typo in config, not in code

        for (String input : List.of("/help", "/mute priya", "/whois priya")) {
            String[] parts = input.substring(1).split(" ", 2);
            var handler = registry.get(parts[0]);
            System.out.println(input + " -> "
                    + (handler == null ? "unknown command" : handler.apply(parts.length > 1 ? parts[1] : "")));
        }
    }
}

class ChatCommands {
    String help(String arg)  { return "commands: help, mute, whois"; }
    String mute(String arg)  { return arg + " muted for 1 hour"; }
    String whois(String arg) { return arg + " is online"; }
}
```

```output
/help -> commands: help, mute, whois
/mute priya -> priya muted for 1 hour
/whois priya -> unknown command
```

The help text and the registry also disagree with each other: the help lists `whois`, the registry has `whos`. Nothing checks either against the methods, so the bug reaches users.

The convention-based version. A public method whose name starts with `cmd` becomes a command named after the rest of the method name in lower case. An annotation is the escape hatch for names that do not fit the convention, such as an alias that is not a valid Java identifier.

```java
import java.lang.annotation.*;
import java.lang.reflect.Method;
import java.util.*;

public class Main {
    public static void main(String[] args) throws Exception {
        CommandRouter router = new CommandRouter(new ChatCommands());
        System.out.println("Registered: " + router.names());
        for (String input : List.of("/help", "/mute priya", "/whois priya", "/away-all", "/ban x")) {
            System.out.println(input + " -> " + router.dispatch(input));
        }
    }
}

@Retention(RetentionPolicy.RUNTIME) @Target(ElementType.METHOD)
@interface CommandName { String value(); }                    // explicit override

class ChatCommands {
    public String cmdHelp(String arg)  { return "type /<command> [argument]"; }
    public String cmdMute(String arg)  { return arg + " muted for 1 hour"; }
    public String cmdWhois(String arg) { return arg + " is online"; }
    @CommandName("away-all")
    public String cmdAwayAll(String arg) { return "everyone set to away"; }
    public String formatTime(String arg) { return "not a command"; }   // no prefix, ignored
}

class CommandRouter {
    private static final String PREFIX = "cmd";
    private final Object target;
    private final Map<String, Method> routes = new TreeMap<>();

    CommandRouter(Object target) {
        this.target = target;
        for (Method m : target.getClass().getMethods()) {
            if (!m.getName().startsWith(PREFIX)) continue;
            if (m.getParameterCount() != 1)                                       // near-miss: fail loudly
                throw new IllegalStateException(m.getName() + " must take exactly one String");
            CommandName override = m.getAnnotation(CommandName.class);
            String name = override != null ? override.value()
                    : m.getName().substring(PREFIX.length()).toLowerCase();   // the convention
            if (routes.put(name, m) != null) throw new IllegalStateException("duplicate command " + name);
        }
    }

    Set<String> names() { return routes.keySet(); }

    String dispatch(String input) throws Exception {
        String[] parts = input.substring(1).split(" ", 2);
        Method m = routes.get(parts[0]);
        if (m == null) return "unknown command";
        return (String) m.invoke(target, parts.length > 1 ? parts[1] : "");
    }
}
```

```output
Registered: [away-all, help, mute, whois]
/help -> type /<command> [argument]
/mute priya -> priya muted for 1 hour
/whois priya -> priya is online
/away-all -> everyone set to away
/ban x -> unknown command
```

Adding a command is now one step: write `cmdSomething`. The router fails fast at startup on duplicates and on near-misses (a `cmd` method with the wrong parameters), and it prints its registered names, which helps with the main weakness of conventions, that they are invisible. Real frameworks do the same: Spring Boot prints a condition evaluation report when started with `--debug`, showing which auto-configurations were applied and why.

> **Watch out:** Reflection-based conventions move errors from compile time to startup. A typo in `cmdWhois` is no longer caught by the compiler, only by the router's checks or by a test. If you build a convention like this, add a startup listing or a test that asserts the registered names.

### Designing your own conventions

If you introduce a convention in a codebase, treat it like an API:

1. Make it **simple and mechanical**: one rule that a newcomer can learn in a sentence.
2. Provide an **escape hatch** that is explicit, such as an annotation or a config entry.
3. Make it **observable**: log or list what was discovered.
4. **Fail loudly** on conflicts or near-misses instead of ignoring them (see [Fail Fast](#fail-fast-principle)).
5. **Document** it next to the code that implements it.

## Diagram

```mermaid
flowchart TD
    A[CommandRouter scans methods of ChatCommands] --> B{Name starts with cmd?}
    B -- No --> C[Ignore, e.g. formatTime]
    B -- Yes --> H{Exactly one parameter?}
    H -- No --> I[Throw IllegalStateException]
    H -- Yes --> D{Has CommandName annotation?}
    D -- Yes --> E[Use annotation value]
    D -- No --> F[Use rest of method name in lower case]
    E --> J{Name already registered?}
    F --> J
    J -- Yes --> I
    J -- No --> G[Add to routes, dispatch uses it]
```

The `CommandRouter` constructor applies the naming convention by default, lets `@CommandName` override it, and fails loudly on near-misses and duplicates.

## When to use it and when not to

| Good fit | Poor fit |
|---|---|
| Frameworks and platforms used by many teams | Small codebases where explicit wiring is short and clear |
| Repetitive mappings: routes, tables, handlers, file layouts | Rules with many exceptions; the overrides outnumber the defaults |
| Teams that onboard people often and want uniform projects | Security-sensitive wiring, where implicit exposure of an endpoint is risky |
| Cases where the name already carries the information | Logic that newcomers must understand without framework knowledge |

Trade-off: you trade explicitness for brevity. A convention saves a line per item and costs every reader the effort of learning the rule once. With hundreds of entities or routes, that is a bargain; with five handlers, an explicit map is shorter than the reflection code that replaces it. In an LLD interview, explicit wiring through constructors (see [Manual DI vs Framework DI](#manual-di-vs-framework-di)) is usually clearer, but knowing how frameworks use conventions is useful when the discussion turns to Spring or project structure.

## Real-world usage

- **Maven standard directory layout:** `src/main/java`, `src/main/resources` and `src/test/java` are assumed without configuration; Gradle's Java plugin uses the same layout.
- **Spring Boot:** auto-configuration classes are guarded by conditions such as `@ConditionalOnClass` and `@ConditionalOnMissingBean`, so a default bean is created only when its library is present and you have not defined your own.
- **Spring Boot static content:** files placed in `src/main/resources/static` are served over HTTP without any controller code.
- **Spring Data JPA derived queries:** method names such as `findByLastNameOrderByCreatedAtDesc` are parsed into queries; `@Query` is the explicit override.
- **Maven Surefire:** by default runs test classes whose names match patterns such as `Test*`, `*Test`, `*Tests` and `*TestCase`.
- **Ruby on Rails:** the `Order` model maps to the `orders` table and `OrdersController` to the `/orders` routes declared with `resources :orders`.

## In an LLD interview

Convention over configuration rarely drives the core design, but it shows up in extensibility discussions.

- **Notification service or chat bot:** handlers are discovered by a rule (a naming pattern, an interface plus a registry, or `ServiceLoader`) so that adding a channel or command is one new class. The interviewer may ask how you avoid a giant `switch`; a convention-based registry is one answer.
- **Vending machine or payment gateway plug-ins:** "drop in a new payment method" can be done by registering every implementation of `PaymentMethod` found on startup, keyed by a name derived from the class or from an annotation.
- **Logger or rate limiter configuration:** sensible defaults (log level INFO, 100 requests per minute) with explicit overrides per module is the defaults flavour of the same idea.

**What to say:** "For the core design I'll wire things explicitly so the flow is easy to follow. Where there are many similar plug-ins, like commands or payment methods, I'd use a convention so adding one is a single class, but with three rules: an explicit override, a startup listing of what was registered, and a loud failure on duplicates or near-misses. That's the same approach Spring Boot takes with auto-configuration and backing off when you define your own bean."

**Red flags interviewers notice:**

- Relying on framework magic in an interview answer without being able to explain what it does.
- A convention with no override, forcing awkward names.
- Reflection-based discovery that silently skips methods with the wrong signature.
- Exposing every public method as an endpoint purely because of its name.

## Common mistakes

- **No escape hatch.** A convention you cannot override forces awkward names or workarounds; add an annotation or config entry for exceptions.
- **Silent near-misses.** A method named `commandWhois` or `cmdWhois(String a, String b)` that is quietly skipped is worse than a startup error; detect and reject it.
- **Too many conventions.** Each one is something to learn; a project with ten implicit rules is hard to read, so keep the few that save real repetition.
- **Implicit security exposure.** Exposing every public method as an endpoint by naming rule can publish methods nobody meant to make public; require an explicit opt-in for anything security-relevant.
- **Fighting the framework.** Overriding every Spring Boot or Maven default throws away the benefit; follow the convention unless there is a real reason.
- **Assuming plain JPA naming under Spring Boot.** Boot's default naming strategy converts camel case to snake case; check the generated table names or set `@Table` explicitly for legacy schemas.

## Interview questions

**Q: What is convention over configuration?**
It is a design approach where a framework or system assumes sensible defaults based on naming and structure, so developers only configure the exceptions. It reduces boilerplate and makes projects more uniform.

**Q: What are some Java examples?**
Maven's standard directory layout, Spring Boot auto-configuration, Spring Data's derived query methods like `findByEmail`, JPA's default table and column names, and JavaBeans getter/setter naming used by libraries such as Jackson.

**Q: What are the downsides?**
Behaviour becomes implicit and harder to discover, debugging requires knowing the framework's rules, and errors move from compile time to startup or runtime. A convention with many exceptions becomes more confusing than explicit configuration.

**Q: How do frameworks mitigate the "magic" problem?**
By providing explicit overrides such as `@Table`, `@Column` or a custom bean definition, by documenting conventions, and by offering diagnostics such as Spring Boot's condition evaluation report that shows which auto-configurations were applied.

**Q: How does this relate to DRY?**
A registration map that repeats the information in a method name is a form of duplication. Conventions remove that duplication by deriving the mapping from the name, which supports [DRY](#dry-dont-repeat-yourself).

**Q: Would you use convention over configuration in an LLD interview solution?**
Rarely in the core design, because explicit constructor wiring is easier for an interviewer to follow. It is worth mentioning for plug-in registries and when discussing how a real Spring application would wire the same classes.

**Q: What is the difference between a convention and a sensible default?**
A convention derives behaviour from names or locations, such as a table name from a class name. A sensible default is a pre-chosen value, such as port 8080, that you can change in one setting. Both reduce configuration, but naming conventions fail more silently when a name is slightly wrong.

**Q: Follow-up: Spring Boot auto-configures a DataSource, but you define your own. What happens?**
The auto-configuration is conditional on no user-defined bean of that type, using `@ConditionalOnMissingBean`, so it backs off and yours is used. That "your explicit choice wins" rule is what makes the convention safe to rely on.

**Q: Follow-up: a teammate renamed `cmdWhois` to `cmdWhoIs` and the command still works. Why might that be a problem?**
The command name is derived by lowercasing, so both map to `whois` and nothing visible changed, but if someone then adds `cmdWhois` back, two methods claim one command. A good convention-based router detects that duplicate at startup, as ours does, instead of letting the last one silently win.

## Practice

An inventory service maps entity classes to database tables. Writing a mapping entry for every class is tedious, so the team wants a convention: `OrderItem` becomes `order_items` (snake case plus "s"). Some names do not fit the rule, such as `Category`, and a legacy class must be prevented from silently claiming a table already used by another entity. Implement a `TableMapper` with the convention, an annotation override and a loud failure on clashes.

**Hint:** Convert camel case with a regular expression, check for a `@Table` annotation first, and use `putIfAbsent` to detect clashes.

<details>
<summary>Show solution</summary>

`conventionalName` implements the one mechanical rule. `@Table` is the escape hatch for irregular plurals, and `register` throws as soon as two classes claim the same table, which is the startup failure you want instead of two entities quietly overwriting each other's rows.

```java
import java.lang.annotation.*;
import java.util.*;

public class Main {
    public static void main(String[] args) {
        TableMapper mapper = new TableMapper();
        for (Class<?> entity : List.of(Product.class, OrderItem.class, Category.class, Warehouse.class)) {
            System.out.println(entity.getSimpleName() + " -> " + mapper.register(entity));
        }
        try {
            mapper.register(LegacyStock.class);
        } catch (IllegalStateException e) {
            System.out.println("Startup error: " + e.getMessage());
        }
        System.out.println("Mapped tables: " + mapper.tables());
    }
}

@Retention(RetentionPolicy.RUNTIME) @Target(ElementType.TYPE)
@interface Table { String value(); }                       // escape hatch

record Product(String sku, int price) {}
record OrderItem(String sku, int qty) {}
@Table("categories") record Category(String name) {}      // irregular plural
record Warehouse(String city) {}
@Table("products") record LegacyStock(String sku) {}      // clashes with Product

class TableMapper {
    private final Map<String, Class<?>> tables = new LinkedHashMap<>();

    String register(Class<?> entity) {
        Table override = entity.getAnnotation(Table.class);
        String name = override != null ? override.value() : conventionalName(entity.getSimpleName());
        Class<?> existing = tables.putIfAbsent(name, entity);
        if (existing != null) {
            throw new IllegalStateException("table " + name + " claimed by both "
                    + existing.getSimpleName() + " and " + entity.getSimpleName());
        }
        return name;
    }

    static String conventionalName(String className) {     // OrderItem -> order_items
        return className.replaceAll("([a-z0-9])([A-Z])", "$1_$2").toLowerCase() + "s";
    }

    Set<String> tables() { return tables.keySet(); }
}
```

```output
Product -> products
OrderItem -> order_items
Category -> categories
Warehouse -> warehouses
Startup error: table products claimed by both Product and LegacyStock
Mapped tables: [products, order_items, categories, warehouses]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Idea | Defaults by naming and structure, configure exceptions |
| Origin | Ruby on Rails, mid-2000s |
| Two flavours | Naming conventions and sensible defaults |
| Java uses | Maven layout, Spring Boot, Spring Data, JPA defaults |
| Must have | Explicit escape hatch; explicit choice wins |
| Main risk | Invisible "magic"; errors move to startup |
| Mitigation | Log discoveries, fail on conflicts, document rules |

## Quiz

```quiz
[
  {"q": "In a Maven project, where is application source code expected by default?", "options": ["src/java", "src/main/java", "java/src/main", "app/source"], "answer": 1, "why": "Maven's standard directory layout places main sources in src/main/java."},
  {"q": "Which Spring Data feature relies on convention over configuration?", "options": ["Deriving a query from a method name like findByEmail", "Writing SQL in an XML file", "Manually opening a JDBC connection", "Calling a stored procedure by name"], "answer": 0, "why": "The query is built by parsing the repository method's name."},
  {"q": "What is the most important safety feature when designing your own convention?", "options": ["Hiding the rule so users cannot misuse it", "Using as many conventions as possible", "Avoiding any documentation", "An explicit override plus loud errors on conflicts"], "answer": 3, "why": "Overrides handle exceptions and loud errors prevent silent near-misses."},
  {"q": "You define your own DataSource bean in a Spring Boot app. What does the DataSource auto-configuration do?", "options": ["Creates a second DataSource anyway", "Fails startup with a conflict", "Backs off because it is conditional on a missing bean", "Merges both into one"], "answer": 2, "why": "Auto-configuration uses @ConditionalOnMissingBean so an explicit definition wins."},
  {"q": "Which is the main cost of a reflection-based naming convention compared with an explicit registry?", "options": ["It always runs slower per call", "Mistakes in names are no longer caught by the compiler", "It cannot support overrides", "It requires XML files"], "answer": 1, "why": "Errors move from compile time to startup, so the router must check and report them."}
]
```
