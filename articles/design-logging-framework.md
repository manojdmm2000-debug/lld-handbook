---
title: Design a Logging Framework
importance: Medium
minutes: 29
summary: A small logging framework built from scratch: a named logger hierarchy with inherited levels, appenders with their own formatters and filters, an async appender with a bounded queue that flushes on shutdown, and the thread-safety rules that keep it all cheap.
---

> **In one line:** A logging framework is a fast "should I log this?" check followed by a fan-out of one immutable event to pluggable appenders, and the interview is about keeping the disabled path almost free, never letting logging crash or stall the application, and not losing events on shutdown.

> **Analogy:** Think of a newsroom wire service. Every reporter (logger) files stories tagged with an urgency; desk editors (filters) decide which stories each outlet wants; each outlet (appender) rewrites the story in its own house style (formatter) and prints it on its own press. A slow press gets an inbox tray of fixed size so reporters are never kept waiting for long. Where the analogy breaks: a wire service never discards a story because the tray is full, while a logging framework sometimes must, and has to decide which stories are allowed to be lost.

"Design a logging framework like the ones you use every day. Code calls `logger.info(...)`, and the message ends up on the console, in a file, or somewhere else." The shape of the problem is **a tree of configuration and a pipeline of delivery**. The tree is the logger hierarchy: `shop.payment` inherits its level and appenders from `shop` and the root unless it overrides them. The pipeline is what happens to one event: level check, build the event, then for each appender filter, format and write. Strong answers explain why the level check comes before the message is built, what happens when the disk is slow, and what happens to queued events when the JVM exits. The JDK ships `java.util.logging` and libraries like Log4j do the same job; the point here is to design one yourself from plain JDK classes.

## Requirements

### Clarifying questions

1. **How are loggers named and organised?** By dotted names, usually the class or package name. `shop.payment` is a child of `shop`, which is a child of the root. Assume a hierarchy created on first use.
2. **Which levels?** TRACE, DEBUG, INFO, WARN, ERROR, plus OFF to silence a logger. A logger with no level inherits the nearest ancestor's level; the root always has one.
3. **Can one event go to several destinations?** Yes. Appenders attach to any logger, and an event goes to its own logger's appenders and then its ancestors', unless a logger turns off additivity.
4. **Is the output format fixed?** No. Each appender owns a formatter: plain text for the console, JSON for log shippers.
5. **What filtering beyond levels?** Per-appender filters, for example "only WARN and above in the audit file" or "drop health-check noise from the console".
6. **Synchronous or asynchronous writes?** Both. Asynchronous delivery uses a bounded queue; assume low-level events may be dropped when it is full, but WARN and ERROR wait a bounded time first.
7. **What if an appender throws (disk full, socket closed)?** The application must not notice. Report it on an internal channel and keep delivering to other appenders.
8. **Is configuration changeable at runtime?** Yes, levels can change while the application runs, without restarts and without locking the hot path.
9. **What happens at shutdown?** Every queued event is written before the process exits, within a timeout.

> **Interview tip:** Ask questions 7 and 9 out loud. A throwing appender and a missing shutdown flush are the two places where logging libraries cause real production incidents, and few candidates raise them unprompted.

### Functional

- Get a logger by name; the same name always returns the same logger.
- Log at a level, with an optional exception; skip disabled levels without building the message.
- Inherit levels from the nearest ancestor that sets one; change levels at runtime.
- Deliver each enabled event to the logger's appenders and its ancestors' (additivity), each appender applying its own filters and formatter.
- Provide console, in-memory and asynchronous appenders; make new ones easy to add.
- Flush and close every appender on shutdown.

### Non-functional

- **Cheap when disabled:** a disabled `debug` call costs a few field reads and no allocation.
- **Thread-safe:** many threads log at once; lines are never interleaved or lost by the framework itself.
- **Isolated failures:** an exception inside an appender never propagates to the caller.
- **Bounded memory:** asynchronous queues have a fixed capacity and a stated overflow policy.
- **Deterministic tests:** time comes from an injected `Clock`.

### Out of scope

Configuration files, rolling and compressing files on disk, network appenders, log shipping, sampling, and binding to existing logging facades. File output is faked with an in-memory appender so the demo is deterministic.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Level` | Ordered severities with a comparison | `atLeast` |
| `LogEvent` | Immutable record of one log call: time, level, logger, thread, message, error | fields only |
| `Logger` | Named node in the hierarchy; checks the effective level, builds the event, walks up the appender chain | `log`, `debug`, `info`, `warn`, `error`, `effectiveLevel`, `setLevel`, `setAdditive`, `addAppender` |
| `LoggerContext` | Registry and factory for loggers, owns the clock, isolates appender failures, closes appenders on shutdown | `getLogger`, `root`, `safeAppend`, `shutdown` |
| `Appender` | Destination contract | `append`, `close` |
| `FormattingAppender` | Base class: run filters, format, then `write`; subclasses only implement `write` | `append`, `addFilter`, `write` |
| `ConsoleAppender`, `MemoryAppender` | Concrete destinations | `write` |
| `AsyncAppender` | Decorator around any appender: bounded queue, worker thread, overflow policy, flush on close | `append`, `close`, `dropped` |
| `Formatter`, `TextFormatter`, `JsonFormatter` | Turn an event into a line | `format` |
| `Filter`, `ThresholdFilter`, `DenyKeywordFilter` | Per-appender accept/deny decisions | `accept` |

**Relationships.** `LoggerContext` **composes** the loggers: it creates them, and they never exist outside it. Each `Logger` has an **association** with its parent, which forms the tree, and **aggregates** appenders: the same `ConsoleAppender` may hang off several loggers and outlives any one of them, so the context tracks appenders separately for shutdown. A `FormattingAppender` **composes** its filter list and holds one `Formatter`. `AsyncAppender` **realizes** `Appender` and **aggregates** the appender it wraps. `LogEvent` is a value object passed by reference everywhere; because it is immutable, sharing it across appenders and threads needs no copying.

## Class diagram

```mermaid
classDiagram
    class Level {
        <<enumeration>>
        TRACE
        DEBUG
        INFO
        WARN
        ERROR
        OFF
        +atLeast(Level other) boolean
    }
    class LogEvent {
        +Instant time
        +Level level
        +String logger
        +String thread
        +String message
        +Throwable error
    }
    class Logger {
        -String name
        -Logger parent
        -Level level
        -boolean additive
        -List~Appender~ appenders
        +effectiveLevel() Level
        +isEnabled(Level lv) boolean
        +log(Level lv, String msg, Throwable err)
        +addAppender(Appender a)
    }
    class LoggerContext {
        -Clock clock
        -Logger root
        -ConcurrentHashMap loggers
        +getLogger(String name) Logger
        +safeAppend(Appender a, LogEvent e)
        +shutdown()
    }
    class Appender {
        <<interface>>
        +name() String
        +append(LogEvent e)
        +close()
    }
    class FormattingAppender {
        <<abstract>>
        -Formatter formatter
        -List~Filter~ filters
        +append(LogEvent e)
        #write(String line)
    }
    class ConsoleAppender
    class MemoryAppender
    class AsyncAppender {
        -Appender target
        -BlockingQueue queue
        -Thread worker
        +append(LogEvent e)
        +close()
        +dropped() long
    }
    class Formatter {
        <<interface>>
        +format(LogEvent e) String
    }
    class TextFormatter
    class JsonFormatter
    class Filter {
        <<interface>>
        +accept(LogEvent e) boolean
    }
    class ThresholdFilter
    class DenyKeywordFilter
    LoggerContext *-- Logger
    Logger --> Logger : parent
    Logger o-- Appender
    Logger ..> LogEvent : creates
    LogEvent --> Level
    Appender <|.. FormattingAppender
    Appender <|.. AsyncAppender
    FormattingAppender <|-- ConsoleAppender
    FormattingAppender <|-- MemoryAppender
    AsyncAppender o-- Appender : target
    FormattingAppender --> Formatter
    FormattingAppender *-- Filter
    Formatter <|.. TextFormatter
    Formatter <|.. JsonFormatter
    Filter <|.. ThresholdFilter
    Filter <|.. DenyKeywordFilter
```

## Patterns and why

**Chain of Responsibility, in `Logger.log`.** An event first reaches the appenders of the logger it was logged on, then its parent's, and so on to the root. Each logger in the chain handles the event (its appenders write) and passes it on, unless `additive` is false, which ends the walk. This is why one appender on the root covers the whole application, and why `shop.inventory` can keep its noisy warnings out of the console by turning additivity off. Configuration lives in the tree, not in the code that logs, which keeps callers ignorant of destinations (Dependency Inversion). See [Chain of Responsibility](#chain-of-responsibility).

**Strategy, in `Formatter` and `Filter`.** The console wants padded text, the audit file wants JSON, and both decisions are swappable objects handed to an appender. A new format is a new class; no appender changes. That is the **Open/Closed Principle** at the level that changes most often in real logging setups. See [Strategy](#strategy).

**Template Method, in `FormattingAppender.append`.** The `final` method fixes the order (filters, then format, then write) and subclasses fill in only `write`. Every destination gets filtering and formatting for free, and nobody can forget to run the filters. See [Template Method](#template-method).

**Decorator, in `AsyncAppender`.** It implements `Appender` and wraps another `Appender`, adding a queue and a thread without the wrapped appender knowing. Any destination can be made asynchronous by wrapping it, and loggers do not know the difference. See [Decorator](#decorator).

**Deliberately not used: Singleton for the logger registry.** A static `getLogger` is a fine convenience facade, but underneath sits an ordinary `LoggerContext` with an injected `Clock`. A hard singleton would make every test share one global configuration and the deterministic demo below impossible.

> **Key insight:** The disabled path is the hot path. In a production service most `debug` calls are off, so `isEnabled` must run before any string is built and must not take a lock. Levels are `volatile` fields read without synchronization, and `debug(Supplier<String>)` defers building the message until the level check passes.

## Key flow

```mermaid
sequenceDiagram
    participant App as Caller
    participant L as Logger shop.payment
    participant P as Logger root
    participant AU as audit MemoryAppender
    participant CO as ConsoleAppender
    participant F as TextFormatter
    App->>L: warn("gateway slow")
    L->>L: isEnabled(WARN) via effectiveLevel()
    L->>L: new LogEvent(clock time, thread, ...)
    L->>AU: append(event) via safeAppend
    AU->>AU: ThresholdFilter WARN passes, JSON line stored
    L->>P: additive, so walk up (shop has no appenders) to root
    P->>CO: append(event) via safeAppend
    CO->>CO: DenyKeywordFilter passes
    CO->>F: format(event)
    F-->>CO: formatted text line
    CO-->>App: line printed, call returns
```

The level check happens once, at the logger the caller used (here DEBUG, set on `shop.payment`). The event is then built once and handed by reference to every appender along the chain. Note what does **not** happen: the root's own level (INFO) is not checked again when the event walks up. Appenders decide with their own filters. This mirrors how the common frameworks behave and is a frequent interview trick question: "the root is at WARN, why did my DEBUG line show up on the root's console?"

## Code

One file. The scenario shows inheritance, a disabled `debug` whose message is never built, a logger-level override, a filter that drops noise, a non-additive logger, a runtime level change, an appender that throws, and an async appender whose queue fills up, drops an INFO, makes a WARN wait, and then flushes everything on shutdown.

```java
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

// ---- Model ----
enum Level {
    TRACE(0), DEBUG(1), INFO(2), WARN(3), ERROR(4), OFF(5);
    final int severity;
    Level(int severity) { this.severity = severity; }
    boolean atLeast(Level other) { return severity >= other.severity; }
}

final class LogEvent {
    final Instant time; final Level level; final String logger; final String thread;
    final String message; final Throwable error;
    LogEvent(Instant time, Level level, String logger, String thread, String message, Throwable error) {
        this.time = time; this.level = level; this.logger = logger; this.thread = thread; this.message = message; this.error = error;
    }
}

// ---- Strategies: formatters and filters ----
interface Formatter { String format(LogEvent e); }

class TextFormatter implements Formatter {
    private static final DateTimeFormatter TIME =
            DateTimeFormatter.ofPattern("HH:mm:ss.SSS").withZone(ZoneOffset.UTC);
    public String format(LogEvent e) {
        String line = TIME.format(e.time) + " " + String.format("%-5s", e.level)
                + " [" + e.thread + "] " + e.logger + " - " + e.message;
        return e.error == null ? line : line + " | " + e.error;
    }
}

class JsonFormatter implements Formatter {
    public String format(LogEvent e) {
        return "{\"ts\":\"" + e.time + "\",\"level\":\"" + e.level + "\",\"logger\":\""
                + e.logger + "\",\"msg\":\"" + e.message.replace("\"", "\\\"") + "\"}";
    }
}

interface Filter { boolean accept(LogEvent e); }

class ThresholdFilter implements Filter {
    private final Level min;
    ThresholdFilter(Level min) { this.min = min; }
    public boolean accept(LogEvent e) { return e.level.atLeast(min); }
}
class DenyKeywordFilter implements Filter {
    private final String word;
    DenyKeywordFilter(String word) { this.word = word; }
    public boolean accept(LogEvent e) { return !e.message.contains(word); }
}

// ---- Appenders ----
interface Appender {
    String name();
    void append(LogEvent e);
    default void close() {}
}

abstract class FormattingAppender implements Appender {
    private final String name;
    private final Formatter formatter;
    private final List<Filter> filters = new CopyOnWriteArrayList<>();
    FormattingAppender(String name, Formatter formatter) { this.name = name; this.formatter = formatter; }
    FormattingAppender addFilter(Filter f) { filters.add(f); return this; }
    public String name() { return name; }
    public final void append(LogEvent e) {            // Template Method: filter, format, write
        for (Filter f : filters) if (!f.accept(e)) return;
        write(formatter.format(e));
    }
    protected abstract void write(String line);
}

class ConsoleAppender extends FormattingAppender {
    ConsoleAppender(String name, Formatter f) { super(name, f); }
    protected synchronized void write(String line) { System.out.println(line); }
}
class MemoryAppender extends FormattingAppender {
    private final List<String> lines = new ArrayList<>();
    MemoryAppender(String name, Formatter f) { super(name, f); }
    protected synchronized void write(String line) { lines.add(line); }
    synchronized List<String> lines() { return new ArrayList<>(lines); }
}

// Decorator: same Appender interface, but hands events to a worker thread through a bounded queue.
class AsyncAppender implements Appender {
    private static final LogEvent STOP = new LogEvent(Instant.EPOCH, Level.OFF, "", "", "", null);
    private final Appender target;
    private final BlockingQueue<LogEvent> queue;
    private final AtomicLong dropped = new AtomicLong();
    private final Thread worker;
    private volatile boolean closed;

    AsyncAppender(Appender target, int capacity) {
        this.target = target;
        this.queue = new ArrayBlockingQueue<>(capacity);
        this.worker = new Thread(this::drain, "async-" + target.name());
        worker.setDaemon(true);
        worker.start();
    }
    public String name() { return "async(" + target.name() + ")"; }

    public void append(LogEvent e) {
        if (closed) { dropped.incrementAndGet(); return; }
        try {
            boolean queued = e.level.atLeast(Level.WARN)
                    ? queue.offer(e, 1, TimeUnit.SECONDS)  // important: wait a bounded time
                    : queue.offer(e);                       // chatter: drop at once when full
            if (!queued) dropped.incrementAndGet();
        } catch (InterruptedException ie) { Thread.currentThread().interrupt(); dropped.incrementAndGet(); }
    }

    private void drain() {
        try { for (LogEvent e = queue.take(); e != STOP; e = queue.take()) target.append(e); }
        catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
    }

    public void close() {                                   // flush on shutdown
        closed = true;
        try { if (queue.offer(STOP, 5, TimeUnit.SECONDS)) worker.join(5000); }
        catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
        target.close();
    }
    long dropped() { return dropped.get(); }
}

// ---- Loggers ----
class Logger {
    private final String name;
    private final Logger parent;
    private final LoggerContext ctx;
    private final List<Appender> appenders = new CopyOnWriteArrayList<>();
    private volatile Level level;                           // null means "inherit from parent"
    private volatile boolean additive = true;

    Logger(String name, Logger parent, LoggerContext ctx) { this.name = name; this.parent = parent; this.ctx = ctx; }
    void setLevel(Level level) { this.level = level; }
    void setAdditive(boolean additive) { this.additive = additive; }
    void addAppender(Appender a) { appenders.add(a); ctx.track(a); }

    Level effectiveLevel() {
        for (Logger l = this; l != null; l = l.parent) if (l.level != null) return l.level;
        return Level.INFO;
    }
    boolean isEnabled(Level lv) { return lv != Level.OFF && lv.atLeast(effectiveLevel()); }

    void log(Level lv, String msg, Throwable err) {
        if (!isEnabled(lv)) return;
        LogEvent e = new LogEvent(ctx.now(), lv, name, Thread.currentThread().getName(), msg, err);
        // Chain of Responsibility up the hierarchy; additivity=false stops the walk.
        for (Logger l = this; l != null; l = l.additive ? l.parent : null)
            for (Appender a : l.appenders) ctx.safeAppend(a, e);
    }
    void debug(Supplier<String> msg) { if (isEnabled(Level.DEBUG)) log(Level.DEBUG, msg.get(), null); }
    void debug(String msg) { log(Level.DEBUG, msg, null); }
    void info(String msg) { log(Level.INFO, msg, null); }
    void warn(String msg) { log(Level.WARN, msg, null); }
    void error(String msg, Throwable t) { log(Level.ERROR, msg, t); }
}

class LoggerContext {
    private final Clock clock;
    private final Logger root;
    private final ConcurrentHashMap<String, Logger> loggers = new ConcurrentHashMap<>();
    private final Set<Appender> appenders = Collections.synchronizedSet(new LinkedHashSet<Appender>());

    LoggerContext(Clock clock) {
        this.clock = clock;
        this.root = new Logger("root", null, this);
        root.setLevel(Level.INFO);
    }
    Logger root() { return root; }
    Logger getLogger(String name) {                         // "a.b.c" gets parent "a.b", then "a", then root
        Logger existing = loggers.get(name);   // fast path, no locking
        if (existing != null) return existing;
        int dot = name.lastIndexOf('.');
        Logger parent = dot < 0 ? root : getLogger(name.substring(0, dot));
        return loggers.computeIfAbsent(name, n -> new Logger(n, parent, this));
    }
    Instant now() { return clock.instant(); }
    void track(Appender a) { appenders.add(a); }
    void safeAppend(Appender a, LogEvent e) {               // logging must never break the caller
        try { a.append(e); }
        catch (RuntimeException ex) { System.out.println("[logging-internal] " + a.name() + " failed: " + ex.getMessage()); }
    }
    void shutdown() {
        List<Appender> copy;
        synchronized (appenders) { copy = new ArrayList<>(appenders); }
        for (Appender a : copy) a.close();
    }
}

// ---- Test helpers ----
class StepClock extends Clock {                             // every reading is 250 ms after the previous one
    private Instant next;
    StepClock(Instant start) { next = start; }
    public synchronized Instant instant() { Instant t = next; next = next.plusMillis(250); return t; }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
}

class GatedAppender implements Appender {                   // simulates a slow disk: first write blocks until opened
    private final MemoryAppender target;
    private final CountDownLatch firstArrived = new CountDownLatch(1);
    private final CountDownLatch gate = new CountDownLatch(1);
    GatedAppender(MemoryAppender target) { this.target = target; }
    public String name() { return target.name(); }
    public void append(LogEvent e) {
        firstArrived.countDown();
        try { gate.await(5, TimeUnit.SECONDS); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
        target.append(e);
    }
    void awaitFirst() throws InterruptedException { firstArrived.await(5, TimeUnit.SECONDS); }
    void open() { gate.countDown(); }
}

public class Main {
    public static void main(String[] args) throws Exception {
        LoggerContext ctx = new LoggerContext(new StepClock(Instant.parse("2026-03-01T09:00:00Z")));
        ConsoleAppender console = new ConsoleAppender("console", new TextFormatter());
        console.addFilter(new DenyKeywordFilter("healthcheck"));
        ctx.root().addAppender(console);

        MemoryAppender audit = new MemoryAppender("audit", new JsonFormatter());
        audit.addFilter(new ThresholdFilter(Level.WARN));
        Logger payment = ctx.getLogger("shop.payment");
        payment.setLevel(Level.DEBUG); payment.addAppender(audit);

        MemoryAppender stock = new MemoryAppender("stock", new TextFormatter());
        Logger inventory = ctx.getLogger("shop.inventory");
        inventory.setLevel(Level.WARN); inventory.setAdditive(false); inventory.addAppender(stock);

        Logger cart = ctx.getLogger("shop.cart");
        Logger web = ctx.getLogger("shop.web");
        int[] built = {0};
        Supplier<String> dump = () -> { built[0]++; return "cart 42 dump: 3 items"; };

        System.out.println("== 1. levels, inheritance, filters ==");
        cart.info("cart 42 created");
        cart.debug(dump);
        System.out.println("(debug message built " + built[0] + " times)");
        payment.debug("authorising order 42");
        payment.warn("gateway slow, retry 1 of 3");
        web.info("healthcheck ok");
        inventory.warn("sku 7 below reorder level");
        inventory.info("sku 9 restocked");

        System.out.println("== 2. change a level at runtime ==");
        ctx.getLogger("shop").setLevel(Level.DEBUG);
        cart.debug(dump);
        System.out.println("(debug message built " + built[0] + " times)");

        System.out.println("== 3. a failing appender ==");
        web.addAppender(new Appender() {
            public String name() { return "disk"; }
            public void append(LogEvent e) { throw new IllegalStateException("disk full"); }
        });
        web.error("checkout failed for order 42", new RuntimeException("timeout"));

        System.out.println("== 4. async appender with a queue of 2 ==");
        MemoryAppender file = new MemoryAppender("file", new TextFormatter());
        GatedAppender slowDisk = new GatedAppender(file);
        AsyncAppender async = new AsyncAppender(slowDisk, 2);
        Logger orders = ctx.getLogger("orders");
        orders.setAdditive(false); orders.addAppender(async);
        orders.info("order 1 placed");
        slowDisk.awaitFirst();                              // worker is now stuck writing order 1
        orders.info("order 2 placed");                      // queued
        orders.info("order 3 placed");                      // queued, queue full
        orders.info("order 4 placed");                      // INFO: dropped at once
        Thread opener = new Thread(() -> {
            try { Thread.sleep(100); } catch (InterruptedException ignored) { } slowDisk.open();
        });
        opener.start();
        orders.warn("order 5 payment failed");              // WARN: waits for space instead of dropping
        opener.join(5000);
        ctx.shutdown();                                     // flushes the queue before returning
        System.out.println("dropped: " + async.dropped());

        System.out.println("== appender contents after shutdown ==");
        for (String s : file.lines()) System.out.println("file  | " + s);
        for (String s : audit.lines()) System.out.println("audit | " + s);
        for (String s : stock.lines()) System.out.println("stock | " + s);
    }
}
```

```output
== 1. levels, inheritance, filters ==
09:00:00.000 INFO  [main] shop.cart - cart 42 created
(debug message built 0 times)
09:00:00.250 DEBUG [main] shop.payment - authorising order 42
09:00:00.500 WARN  [main] shop.payment - gateway slow, retry 1 of 3
== 2. change a level at runtime ==
09:00:01.250 DEBUG [main] shop.cart - cart 42 dump: 3 items
(debug message built 1 times)
== 3. a failing appender ==
[logging-internal] disk failed: disk full
09:00:01.500 ERROR [main] shop.web - checkout failed for order 42 | java.lang.RuntimeException: timeout
== 4. async appender with a queue of 2 ==
dropped: 1
== appender contents after shutdown ==
file  | 09:00:01.750 INFO  [main] orders - order 1 placed
file  | 09:00:02.000 INFO  [main] orders - order 2 placed
file  | 09:00:02.250 INFO  [main] orders - order 3 placed
file  | 09:00:02.750 WARN  [main] orders - order 5 payment failed
audit | {"ts":"2026-03-01T09:00:00.500Z","level":"WARN","logger":"shop.payment","msg":"gateway slow, retry 1 of 3"}
stock | 09:00:01.000 WARN  [main] shop.inventory - sku 7 below reorder level
```

`shop.cart` inherits INFO from the root, so the DEBUG supplier is never called. `shop.payment` is at DEBUG, so its debug line reaches the root's console, and its WARN also lands in the audit appender as JSON. The health check is dropped by the console's filter; the inventory warning stays in its own appender because additivity is off. Setting `shop` to DEBUG enables `shop.cart` at once, since the effective level is looked up on every call. The broken appender is reported and the console still gets the error. In section 4 the worker is stuck on order 1, orders 2 and 3 fill the queue, order 4 (INFO) is dropped, and order 5 (WARN) waits until the disk recovers. Shutdown drains the queue, so the file holds 1, 2, 3 and 5 in order.

> **Watch out:** `shutdown()` must be called. A daemon worker thread dies with the JVM, taking its queue with it, and the last events before a crash are the ones you need most. Register `ctx.shutdown()` with `Runtime.getRuntime().addShutdownHook(...)` in real code, and keep every wait inside it bounded so a stuck disk cannot hang the exit.

## Concurrency and edge cases

There are four shared things, and each gets the cheapest correct protection.

- **The logger registry.** `getLogger` reads a `ConcurrentHashMap` without locking and uses `computeIfAbsent` to create, so two threads asking for `shop.cart` at once get the same instance. The parent is resolved before `computeIfAbsent` because a recursive call inside the mapping function would modify the map during its own update, which `ConcurrentHashMap` does not allow.
- **Configuration.** `level` and `additive` are `volatile`, and appender lists are `CopyOnWriteArrayList`: logging iterates them constantly, configuration changes them rarely. A thread that logs right after `setLevel` sees the new level.
- **The destination.** A console or file is a single stream. Each `write` is `synchronized`, so one line is written as a unit and two lines never interleave.
- **The async queue.** An `ArrayBlockingQueue` is the hand-off between many producers and one consumer, the textbook [Producer-Consumer](#producer-consumer-problem) shape. Its capacity is the backpressure.

The demo pushes 6 threads x 2000 events through a blocking async appender with a queue of 16, into a sink that writes each line in two steps (thread name, then message). It then checks that nothing was lost, no line was torn, each thread's events stayed in order, and the queue never grew past its capacity.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

// A sink that writes each line in two steps (header, then body), like a stream
// writing a prefix and a message. Unless a whole line is written under one lock,
// two threads can interleave the halves and tear the line.
class SharedSink {
    private final StringBuilder out = new StringBuilder();
    synchronized void writeLine(String thread, String body) {
        out.append(thread).append(" | ");
        out.append(body).append('\n');
    }
    synchronized String contents() { return out.toString(); }
}

// Blocking async appender: producers wait for space instead of dropping (no event lost).
class BlockingAsyncAppender {
    private static final String[] STOP = new String[0];
    private final BlockingQueue<String[]> queue;
    private final SharedSink sink;
    private final Thread worker;
    private final AtomicInteger maxDepth = new AtomicInteger();

    BlockingAsyncAppender(SharedSink sink, int capacity) {
        this.sink = sink;
        this.queue = new ArrayBlockingQueue<>(capacity);
        this.worker = new Thread(() -> {
            try {
                for (String[] e = queue.take(); e != STOP; e = queue.take()) sink.writeLine(e[0], e[1]);
            } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
        }, "async-writer");
        worker.start();
    }
    void append(String thread, String body) throws InterruptedException {
        if (!queue.offer(new String[] {thread, body}, 5, TimeUnit.SECONDS))
            throw new IllegalStateException("writer stuck");
        int depth = queue.size();
        maxDepth.accumulateAndGet(depth, Math::max);
    }
    void close() throws InterruptedException {     // flush: everything queued before STOP is written
        if (!queue.offer(STOP, 5, TimeUnit.SECONDS)) throw new IllegalStateException("writer stuck");
        worker.join(5000);
    }
    int maxDepth() { return maxDepth.get(); }
}

public class Main {
    static final int THREADS = 6, EVENTS = 2000, CAPACITY = 16;

    public static void main(String[] args) throws Exception {
        SharedSink sink = new SharedSink();
        BlockingAsyncAppender async = new BlockingAsyncAppender(sink, CAPACITY);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(THREADS);
        for (int t = 0; t < THREADS; t++) {
            String name = "worker-" + t;
            pool.submit(() -> {
                start.await();
                for (int i = 0; i < EVENTS; i++) async.append(name, "event " + i);
                return null;
            });
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(10, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        async.close();

        // Verify: count, no torn lines, per-thread order preserved.
        String[] lines = sink.contents().split("\n");
        Map<String, Integer> lastSeen = new HashMap<>();
        int torn = 0, outOfOrder = 0;
        for (String line : lines) {
            String[] parts = line.split(" \\| event ");
            if (parts.length != 2 || !parts[0].startsWith("worker-")) { torn++; continue; }
            int seq = Integer.parseInt(parts[1]);
            Integer prev = lastSeen.put(parts[0], seq);
            if (seq != (prev == null ? 0 : prev + 1)) outOfOrder++;
        }
        System.out.println(THREADS + " threads x " + EVENTS + " events through a queue of " + CAPACITY);
        System.out.println("  lines written:     " + lines.length);
        System.out.println("  torn lines:        " + torn);
        System.out.println("  order violations:  " + outOfOrder);
        System.out.println("  queue bounded:     " + (async.maxDepth() <= CAPACITY));
    }
}
```

```output
6 threads x 2000 events through a queue of 16
  lines written:     12000
  torn lines:        0
  order violations:  0
  queue bounded:     true
```

All 12,000 lines arrive: producers block instead of dropping, and `close()` puts the stop marker behind every queued event. Per-thread order holds because a single worker drains a FIFO queue. Order across threads is undefined, and a framework should not promise it.

Edge cases to mention:

- **Expensive messages at a disabled level:** pass a `Supplier<String>`; the lambda runs only if the level is enabled.
- **Appender throws:** caught in `LoggerContext.safeAppend`, reported on an internal channel, other appenders still run. The internal channel must not log through the framework itself, or a broken appender recurses.
- **Queue full:** INFO and below are dropped and counted; WARN and ERROR wait up to one second. Expose the drop counter as a metric so silent loss becomes visible.
- **Logging after shutdown:** the async appender counts the event as dropped instead of blocking forever on a queue nobody drains.
- **Events racing with `close()`:** an event enqueued after the stop marker is lost. Stop accepting events first, close appenders second.
- **Same appender on several loggers with additivity on:** the event is written twice. Attach shared appenders once, near the root.
- **Mutable message arguments:** the event holds the message string built at call time, so a later change to the object does not rewrite history. Formatting lazily on the worker thread from live objects would.

## Follow-ups interviewers ask

**1. "Add a rolling file appender."** A new `FormattingAppender` subclass whose `write` checks the current file size and rotates before writing. Loggers, formatters, filters and `AsyncAppender` do not change, and it can be made asynchronous by wrapping it.

**2. "Rate-limit a noisy logger."** A new `Filter`. Nothing else changes.

```java
class RateLimitFilter implements Filter {
    private final int maxPerSecond;
    private long windowStart;
    private int count;
    RateLimitFilter(int maxPerSecond) { this.maxPerSecond = maxPerSecond; }
    public synchronized boolean accept(LogEvent e) {
        long second = e.time.getEpochSecond();
        if (second != windowStart) { windowStart = second; count = 0; }
        return ++count <= maxPerSecond || e.level.atLeast(Level.ERROR);   // never drop errors
    }
}
```

It uses the event's own timestamp, so it is deterministic under the injected clock. For a smoother limit, see [Rate Limiter](#rate-limiter-token-bucket-leaky-bucket).

**3. "Attach a request id to every line."** A per-thread mapped diagnostic context captured into `LogEvent` at creation time. `Logger` and the formatters change slightly; appenders do not. The Practice section builds it.

**4. "Structured logging with key-value fields."** Add a `Map<String, Object>` of fields to `LogEvent` and an overload `info(String msg, Map<String, Object> fields)`. `JsonFormatter` renders the fields; `TextFormatter` appends them as `key=value`. The chain and the appenders do not change. See [Logging Design](#logging-design).

**5. "Reload configuration without restarting."** A config watcher calls `setLevel` and `addAppender` on the existing loggers; callers hold `Logger` references, so the change applies on the next call. Close replaced appenders only after swapping them out.

**6. "Send logs over the network."** A `SocketAppender` behind `AsyncAppender`, so network latency never reaches the caller, plus a retry and a local spill file for when the collector is down. At that point the collector is a message broker in its own right; see [Design a Pub-Sub System](#design-pub-sub-system).

## Common mistakes

- **Building the message before checking the level.** `log.debug("cart " + cart.dump())` pays for `dump()` even when DEBUG is off. Fix: check `isEnabled` first and offer a `Supplier<String>` overload.
- **One global lock around the whole `log` call.** Every thread then serialises on logging, including disabled levels. Fix: lock-free level checks, locks only inside each destination's `write`.
- **Letting appender exceptions escape.** A full disk then fails customer checkouts. Fix: catch in one place (`safeAppend`) and report internally.
- **An unbounded async queue.** A slow disk turns into an `OutOfMemoryError`. Fix: a bounded queue and an explicit overflow policy per level.
- **No flush on shutdown.** The last, most useful lines vanish. Fix: a close that drains with a timeout, called from a shutdown hook.
- **Formatting on the worker thread from mutable or thread-local state.** The line then shows the worker's thread name or context. Fix: capture thread name, time and context into the immutable event at the call site.

## Interview questions

**Q: Why does a logger inherit its level from its parent instead of having its own default?**
So that configuration scales: one line, "shop at DEBUG", turns on detail for every logger under `shop` without listing them. A logger with no level is a statement that it has no opinion. The root always has a level, so the walk always ends.

**Q: How does an event travel from a logger to its destinations?**
The logger checks its effective level once, builds an immutable event and hands it to its own appenders, then to its parent's, up to the root, stopping early at a logger whose additivity is off. Each appender applies its own filters and formatter. It is a Chain of Responsibility in which every handler may act and the chain continues by default.

**Q: Why is the root's level not checked when an event walks up from a child?**
Because the level is a property of the logger the caller used, and the child explicitly asked for more detail. Appenders that want to cut volume use their own threshold filters. Checking each ancestor's level again would make child overrides useless.

**Q: What does `AsyncAppender` buy you and what does it cost?**
The caller waits for a queue insert instead of disk or network. The costs are a thread, a memory bound, an overflow policy, and queued events at risk on a crash, hence the shutdown flush and the drop counter.

**Q: Follow-up: the async queue is full. What should happen to the next event?**
State a policy per level. Dropping debug chatter immediately protects the application's latency; making WARN and ERROR wait a bounded time protects the events that matter. Blocking forever is never acceptable, because then a broken disk stops the application.

**Q: Follow-up: an appender throws an exception. Whose problem is it?**
The framework's, never the caller's. Catch it around each appender call so the others still run, and report it on an internal channel that does not go through the same appenders. Optionally disable the appender after repeated failures, like a circuit breaker.

**Q: Follow-up: how do you guarantee that two threads never produce interleaved half-lines?**
Format the whole line first, then write it under one lock per destination. Formatting outside the lock keeps the critical section small; writing inside it makes each line atomic. With an async appender, a single worker thread is the only writer, so the lock is uncontended.

**Q: Follow-up: why capture the thread name and context into the event instead of reading them in the formatter?**
With async delivery the formatter runs on the worker thread, so `Thread.currentThread()` and any thread-local context would describe the worker, not the caller. Capturing at creation time makes the event a faithful, immutable record of the call site.

## Practice

Add a **mapped diagnostic context (MDC)**: `Mdc.put("req", "r-17")` attaches key-value pairs to the current thread, and every event logged on that thread carries them. Events are formatted on an async worker thread, so the context must be captured when the event is created. A later `put` must not change events already logged, and `Mdc.clear()` must remove the context so pooled threads do not leak it into the next task.

**Hint:** Keep a `ThreadLocal<Map<String, String>>` and store an immutable copy of it in each `LogEvent`.

<details>
<summary>Show solution</summary>

`Mdc.snapshot()` copies the current thread's map into an unmodifiable `TreeMap` (sorted, so the output is stable). The logger calls it on the caller's thread, and the worker only reads the captured copy. The `http-2` thread shows isolation, the `u-4` change shows that earlier events are unaffected, and the `{}` lines show that `clear()` works.

```java
import java.util.*;
import java.util.concurrent.*;

// Per-thread diagnostic context. Each thread sees only its own map.
final class Mdc {
    private static final ThreadLocal<Map<String, String>> CONTEXT = new ThreadLocal<Map<String, String>>() {
        @Override protected Map<String, String> initialValue() { return new TreeMap<>(); }
    };
    static void put(String key, String value) { CONTEXT.get().put(key, value); }
    static void clear() { CONTEXT.remove(); }
    static Map<String, String> snapshot() {      // immutable copy, safe to hand to another thread
        return Collections.unmodifiableMap(new TreeMap<>(CONTEXT.get()));
    }
}

final class LogEvent {
    final String thread, message;
    final Map<String, String> context;
    LogEvent(String thread, String message, Map<String, String> context) {
        this.thread = thread; this.message = message; this.context = context;
    }
}

class AsyncListAppender {
    private static final LogEvent STOP = new LogEvent("", "", Collections.<String, String>emptyMap());
    private final BlockingQueue<LogEvent> queue = new ArrayBlockingQueue<>(64);
    private final List<String> written = Collections.synchronizedList(new ArrayList<String>());
    private final Thread worker = new Thread(() -> {
        try {
            for (LogEvent e = queue.take(); e != STOP; e = queue.take())
                // Formatting happens on the worker thread: it must use the captured snapshot,
                // never Mdc.snapshot(), which would return the worker's own (empty) context.
                written.add("[" + e.thread + "] " + e.context + " " + e.message);
        } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
    }, "async-writer");

    AsyncListAppender() { worker.start(); }
    void append(LogEvent e) throws InterruptedException {
        if (!queue.offer(e, 1, TimeUnit.SECONDS)) throw new IllegalStateException("queue stuck");
    }
    List<String> close() throws InterruptedException {
        queue.offer(STOP, 1, TimeUnit.SECONDS);
        worker.join(5000);
        return written;
    }
}

class Logger {
    private final AsyncListAppender appender;
    Logger(AsyncListAppender appender) { this.appender = appender; }
    void info(String msg) throws InterruptedException {
        appender.append(new LogEvent(Thread.currentThread().getName(), msg, Mdc.snapshot()));  // capture now
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        AsyncListAppender appender = new AsyncListAppender();
        Logger log = new Logger(appender);

        Mdc.put("req", "r-17");
        Mdc.put("user", "u-3");
        log.info("checkout started");
        Mdc.put("user", "u-4");                     // later change must not rewrite the earlier event
        log.info("user switched");

        Thread other = new Thread(() -> {
            try {
                Mdc.put("req", "r-18");
                log.info("refund requested");
                Mdc.clear();                        // pooled threads must clear, or r-18 leaks into the next task
                log.info("idle");
            } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
        }, "http-2");
        other.start();
        other.join(5000);

        Mdc.clear();
        log.info("request done");
        for (String line : appender.close()) System.out.println(line);
    }
}
```

```output
[main] {req=r-17, user=u-3} checkout started
[main] {req=r-17, user=u-4} user switched
[http-2] {req=r-18} refund requested
[http-2] {} idle
[main] {} request done
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Logger tree for configuration, appender pipeline for delivery |
| Levels | Effective level = nearest ancestor that sets one; root always set |
| Delivery | Own appenders, then ancestors', until additivity is off |
| Appender pipeline | Filters, then formatter, then one locked write per line |
| Hot path | Lock-free volatile level check before building the message |
| Async | Bounded queue, per-level overflow policy, drop counter, flush on close |
| Failures | Caught per appender, reported internally, never thrown to the caller |
| Not used | Hard singleton registry; use a context object plus a facade |

## Quiz

```quiz
[
  {"q": "shop has level DEBUG, shop.cart has no level, and the root is INFO. Is shop.cart.debug(...) enabled?", "options": ["No, the root is INFO", "Yes, the nearest ancestor with a level is shop", "Only if the console appender is DEBUG", "Only if additivity is off"], "answer": 1, "why": "The effective level comes from the nearest ancestor that sets one, here shop."},
  {"q": "Which pattern does AsyncAppender use?", "options": ["Decorator: it implements Appender and wraps another Appender", "Singleton", "Template Method", "Observer"], "answer": 0, "why": "It adds a queue and a worker thread around any appender behind the same interface."},
  {"q": "shop.inventory has additivity false and its own appender. Where does inventory.warn(...) go?", "options": ["Its own appender and the root console", "Only the root console", "Nowhere", "Only its own appender"], "answer": 3, "why": "Additivity false stops the walk up the hierarchy after the logger's own appenders."},
  {"q": "What should a well-designed async appender do when its queue is full and an ERROR arrives?", "options": ["Block forever until space frees up", "Throw an exception to the caller", "Wait a bounded time, then drop and count it", "Grow the queue without limit"], "answer": 2, "why": "Bounded waiting protects important events without letting a broken destination hang the application."},
  {"q": "Why does log.debug(() -> cart.dump()) help when DEBUG is off?", "options": ["Lambdas run on a background thread", "The supplier runs only after the level check passes, so dump() is never called", "It disables the formatter", "It makes the call synchronized"], "answer": 1, "why": "Deferring message construction keeps the disabled path almost free."}
]
```
