---
title: Command
importance: High
minutes: 17
summary: Turn a request into an object so it can be queued, logged, undone, retried, or combined into macros.
---

> **In one line:** Command wraps an action and everything needed to perform it into an object with an `execute()` method, so the code that triggers the action does not need to know what it does, and the action can be stored, undone, or replayed.

> **Analogy:** A waiter writes your order on a slip and pins it to the kitchen rail. The waiter does not cook, the chef does not take orders, and the slip can wait in line, be reordered, or be torn up if you change your mind. The analogy is weaker on undo: a cooked meal cannot be uncooked, which is exactly the "irreversible command" case you must design for in code.

A smart-home app has a remote screen with buttons for lights, the thermostat, and the blinds. The first version is a `switch` on button names inside the remote, which calls each device directly. Then users ask for "undo", a single "I'm home" button that does five things, and a schedule that runs actions at 7 a.m. None of that is possible when an action is just a line inside a `switch`. You need the action itself to be a thing you can hold, pass around, and reverse.

## The idea

### Intent

Command converts a **method call into an object**. Once a request is an object, you can put it in a list, save it, send it to another thread, run it later, or ask it to undo itself. The trigger (a button, an API endpoint, a scheduler) is separated from the action, and the action is separated from the moment it runs.

### Problem signals

- You need **undo/redo**, an **audit log** of actions, or **replay**.
- Actions should be **queued or scheduled** and run later or on another thread.
- The thing that triggers an action (a button, a menu item, a keyboard shortcut, an HTTP endpoint) should be decoupled from what the action does, so the same action can be triggered from several places.
- You want **macros**: one action made from many.
- You want to **retry** a failed operation, which means you must be able to run the same request again.

### Participants and roles

| Participant | Role | In the smart-home example |
|---|---|---|
| **Command** (interface) | Declares `execute()` and often `undo()` | `Command` |
| **Concrete command** | Binds a receiver to an action and its parameters | `LightOn`, `SetTemperature`, `Macro` |
| **Receiver** | The object that actually does the work | `Light`, `Thermostat` |
| **Invoker** | Triggers commands, keeps history; knows no receivers | `Remote` |
| **Client** | Creates commands and hands them to the invoker | `main`, the UI setup code |

> **Key insight:** the invoker depends only on the `Command` interface, so anything you add around execution (history, logging, retries, queues, permission checks) is written once in the invoker and works for every command ever created.

### Variants

- **Smart vs thin commands.** A thin command delegates to a receiver (`light.on()`); a smart command contains the logic itself. Prefer thin commands so receiver logic stays reusable.
- **Undoable vs fire-and-forget.** Fire-and-forget commands are just `Runnable`s. Undoable ones add `undo()` and capture the state they need when they execute.
- **Macro (composite) command.** A command made of commands, which is [Composite](#composite) applied to Command. Undo runs the steps in reverse.
- **Command as data.** For queues and event-sourced systems, a command is a serialisable, immutable data object (`TransferMoney(from, to, amount, requestId)`) and a separate handler executes it. This is the "command bus" style used in CQRS systems.
- **Transactional batch.** Run a list of commands; if one fails, undo the ones that already succeeded.

### Confusable patterns

- **Command vs [Strategy](#strategy):** a strategy is *how* to compute something and is called by a context as part of its own work, typically returning a result. A command is *what* to do, usually with side effects, triggered by an invoker that may store, queue, or undo it. A `Comparator` is a strategy; a `Runnable` handed to an executor is a command.
- **Command vs [Memento](#memento):** a command records an action; a memento records a state. Undo can be built from either, and editors often combine them.
- **Command vs [Chain of Responsibility](#chain-of-responsibility):** a request object passed down a chain is often a command; the chain decides *who* handles it, the command describes *what* to do.
- **Command vs an Observer event:** a command is an instruction addressed to be carried out ("set temperature to 20"); an [Observer](#observer) event is a fact that already happened ("temperature changed"), which listeners may ignore.

## How it works in code

### Before: the invoker knows every device and action

```java
class Light {
    private final String room;
    Light(String room) { this.room = room; }
    void on()  { System.out.println(room + " light ON"); }
    void off() { System.out.println(room + " light OFF"); }
}

class Thermostat {
    int celsius = 24;
    void set(int c) { celsius = c; System.out.println("Thermostat -> " + c + "C"); }
}

// The remote knows every device and every action. No undo, no macros.
class Remote {
    private final Light hall = new Light("Hall");
    private final Thermostat thermo = new Thermostat();

    void press(String button) {
        switch (button) {
            case "HALL_ON":  hall.on();      break;
            case "HALL_OFF": hall.off();     break;
            case "COOL":     thermo.set(20); break;
            default: System.out.println("Unknown button " + button);
        }
    }
}

public class Main {
    public static void main(String[] args) {
        Remote remote = new Remote();
        remote.press("HALL_ON");
        remote.press("COOL");
        remote.press("UNDO"); // how would this even work?
    }
}
```

```output
Hall light ON
Thermostat -> 20C
Unknown button UNDO
```

The remote holds devices, maps buttons to calls, and has nowhere to remember what happened, so "undo" is impossible. Every new device is another edit to `Remote`.

### After: each action is an object

```java
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Deque;
import java.util.List;

// Receivers: do the real work
class Light {
    private final String room;
    Light(String room) { this.room = room; }
    void on()  { System.out.println(room + " light ON"); }
    void off() { System.out.println(room + " light OFF"); }
}

class Thermostat {
    private int celsius = 24;
    int get() { return celsius; }
    void set(int c) { celsius = c; System.out.println("Thermostat -> " + c + "C"); }
}

// Command: a request turned into an object
interface Command {
    void execute();
    void undo();
}

final class LightOn implements Command {
    private final Light light;
    LightOn(Light light) { this.light = light; }
    public void execute() { light.on(); }
    public void undo() { light.off(); }
}

class SetTemperature implements Command {
    private final Thermostat t;
    private final int target;
    private int previous;               // state captured for undo
    SetTemperature(Thermostat t, int target) { this.t = t; this.target = target; }
    public void execute() { previous = t.get(); t.set(target); }
    public void undo() { t.set(previous); }
}

final class Macro implements Command {
    private final List<Command> steps;
    Macro(List<Command> steps) { this.steps = new ArrayList<>(steps); }   // defensive copy
    public void execute() { steps.forEach(Command::execute); }
    public void undo() {
        List<Command> backwards = new ArrayList<>(steps);
        Collections.reverse(backwards);                                 // undo in reverse order
        backwards.forEach(Command::undo);
    }
}

// Invoker: runs commands and keeps history; knows no devices
class Remote {
    private final Deque<Command> history = new ArrayDeque<>();
    void press(Command c) { c.execute(); history.push(c); }
    void undo() {
        if (history.isEmpty()) { System.out.println("Nothing to undo"); return; }
        System.out.print("UNDO: ");
        history.pop().undo();
    }
}

public class Main {
    public static void main(String[] args) {
        Light hall = new Light("Hall");
        Light porch = new Light("Porch");
        Thermostat thermo = new Thermostat();
        Remote remote = new Remote();

        remote.press(new SetTemperature(thermo, 20));
        remote.press(new LightOn(hall));
        remote.undo();

        Command arriveHome = new Macro(Arrays.<Command>asList(new LightOn(porch), new SetTemperature(thermo, 22)));
        remote.press(arriveHome);
        System.out.println("-- undo macro --");
        remote.undo();
        remote.undo();
        remote.undo();
    }
}
```

```output
Thermostat -> 20C
Hall light ON
UNDO: Hall light OFF
Porch light ON
Thermostat -> 22C
-- undo macro --
UNDO: Thermostat -> 20C
Porch light OFF
UNDO: Thermostat -> 24C
Nothing to undo
```

Follow the undo trail. The first undo reverses only the last command (hall light). The macro undo reverses its steps **in reverse order**: thermostat back to 20, then porch off. `SetTemperature` remembers the previous value at execution time, which is what makes undo correct: it restores the temperature that was really there, not a guess. The final undo restores the original 24, and then the history is empty. `Macro.undo` copies its steps and calls `Collections.reverse` on the copy, so the stored order is never disturbed.

`Remote` never mentions `Light` or `Thermostat`. New devices mean new command classes, not edits to the invoker.

> **Watch out:** `SetTemperature` stores `previous` in a field, so one instance must not be executed twice before it is undone, or the first saved value is lost. Create a new command object per request; never cache and reuse undoable commands.

### Undo strategies

1. **Compensating action** (above): the command knows how to reverse itself, using a little saved state.
2. **Snapshot**: before executing, save the receiver's full state and restore it on undo. This is the [Memento](#memento) pattern, and it suits receivers whose changes are hard to reverse step by step.

For redo, keep a second stack: undo pops from the history and pushes to redo; any new command clears the redo stack. The practice exercise below builds exactly that.

> **Interview tip:** If asked for undo, say "two stacks, and each command captures what it needs at execute time." Then mention the irreversible case (sending an SMS) and how you would handle it: mark it non-undoable, or issue a compensating action such as a refund.

## Diagram

```mermaid
classDiagram
    class Command {
        <<interface>>
        +execute()
        +undo()
    }
    class Remote {
        -Deque history
        ~press(Command c)
        ~undo()
    }
    class LightOn {
        +execute()
        +undo()
    }
    class SetTemperature {
        -int target
        -int previous
        +execute()
        +undo()
    }
    class Macro {
        -List steps
        +execute()
        +undo()
    }
    class Light {
        ~on()
        ~off()
    }
    class Thermostat {
        ~get() int
        ~set(int c)
    }
    Remote --> Command : invokes
    Command <|.. LightOn
    Command <|.. SetTemperature
    Command <|.. Macro
    LightOn --> Light : receiver
    SetTemperature --> Thermostat : receiver
    Macro o-- Command : steps
```

The invoker talks only to the `Command` interface, each concrete command holds its own receiver, and a macro is a command made of commands.

## When to use it and when not to

| Use Command when | Avoid it when |
|---|---|
| You need undo/redo, history, or audit of user actions | A plain method call does the job and nothing needs to be stored |
| Work must be queued, scheduled, retried, or run on another thread | Every action needs a dozen tiny classes with no reuse; consider lambdas |
| The same action is triggered from several UI places | Undo is required but the action is not reversible and you have not designed for that |
| You want macros or transactional batches | The command would just forward to one method with no added value |

Trade-off in concrete terms: three buttons become a `Command` interface, three command classes, and an invoker, roughly doubling the code for the remote. In exchange, undo, macros, scheduling, and logging each become a few lines in one place instead of being impossible. Simple fire-and-forget actions can stay as `Runnable` lambdas.

## Real-world usage

- `Runnable` and `Callable` submitted to an `ExecutorService` are commands: a unit of work packaged as an object and run later by a thread pool that knows nothing about it. `ScheduledExecutorService.schedule` adds "run at a later time".
- Swing's `javax.swing.Action` bundles an operation with its name, icon, and enabled state, so one action can back a menu item, a toolbar button, and a key binding.
- `javax.swing.undo.UndoableEdit` and `UndoManager` implement command-style undo and redo history for Swing text components.
- Axon Framework (used for CQRS in Java) sends command objects through a `CommandGateway` to methods annotated with `@CommandHandler`.
- Job queues and schedulers store commands as data (type plus parameters) so they survive restarts and can be retried.

## In an LLD interview

- **Text editor or drawing tool:** `InsertText`, `DeleteText`, `MoveShape` commands with an `UndoManager` holding undo and redo stacks. This is the classic "design undo" follow-up.
- **Elevator system:** hall and cabin button presses become `ElevatorRequest` commands placed in a queue that the controller processes, decoupling buttons from scheduling.
- **Bank or ATM:** `Withdraw`, `Deposit`, and `Transfer` as commands gives you an audit log, retries keyed by a request ID, and reversal.
- **Vending machine and smart home:** buttons map to commands, so remapping a button is configuration.
- **Task scheduler or job queue:** jobs are commands persisted to a queue and executed by workers.

**What to say:** "Each user action becomes a `Command` object with `execute` and `undo`. The `Editor` is the invoker: it runs a command, pushes it to an undo stack, and clears the redo stack. Each command captures the state it needs when it executes, like the deleted text, so undo restores exactly what was there. Because the invoker only knows the interface, logging or permission checks go in one place for every action."

**Red flags interviewers notice:**

- Undo implemented as a giant `switch` on the last action's type.
- Commands that do not save prior state, so undo restores a default instead of the real previous value.
- Macro undo in forward order.
- No thought about non-undoable actions or about replaying commands twice after a crash (idempotency).

## Common mistakes

- **Undo that guesses instead of remembering.** Fix: capture the previous value during `execute()` (as `SetTemperature` does), never assume a default.
- **Undoing a macro in forward order.** Fix: undo steps in reverse, or later steps are undone against a state they did not produce.
- **Putting business logic in the invoker.** Fix: the invoker only runs commands and tracks history; device logic stays in receivers.
- **Fat commands that do the work themselves.** Fix: delegate to a receiver so the logic is reusable outside the command.
- **Unbounded history.** Fix: cap the undo stack (drop the oldest) so it does not grow forever.
- **Recording failed commands.** Fix: push to history only after `execute()` succeeds, otherwise undo reverses something that never happened.
- **Pretending everything is undoable.** Fix: mark irreversible commands, ask for confirmation, or model a compensating command.

## Interview questions

**Q: What are the roles in the Command pattern?**
The command interface declares `execute()` (and often `undo()`). Concrete commands bind a receiver with parameters, the receiver does the real work, the invoker triggers commands and keeps history, and the client creates and wires them. The key is that the invoker knows only the command interface.

**Q: How would you implement undo and redo?**
Keep two stacks. Executing a command pushes it to the undo stack and clears the redo stack; undo pops from undo, calls `undo()`, and pushes to redo; redo does the opposite. Each command must store whatever it needs to reverse itself, or take a memento of the receiver.

**Q: How is Command different from Strategy?**
Strategy varies how a context computes something and is usually called synchronously for a result. Command packages a whole request so it can be run later, queued, logged, or undone. The invoker of a command does not care what it does; a context using a strategy does care that it gets the right kind of answer.

**Q: Where does Java use Command?**
`Runnable` and `Callable` passed to an `ExecutorService` are commands executed by a thread pool. Swing's `Action` and the `javax.swing.undo` package are command-style frameworks, the latter for undo and redo.

**Q: Is a lambda a valid command?**
Yes, for simple actions without undo, a `Runnable` lambda is exactly a command. Once you need undo, a name for logging, or parameters to persist, a small named class is clearer.

**Q: Why should a new command clear the redo stack?**
Redo entries were computed against a state that no longer exists once a new action changes things. Replaying them could apply edits at the wrong positions or to values that changed. Every mainstream editor discards the redo history when you make a new edit for this reason.

**Q: Follow-up: how do you make commands survive a crash?**
Make them serialisable data (type plus parameters) and write them to a durable queue or log before executing. On restart, replay or resume from the log. That also requires commands to be idempotent or tracked by a request ID so a replay does not apply them twice.

**Q: Follow-up: how do you undo an action that cannot be reversed, like sending an email or charging a card?**
You cannot truly undo it, so you either forbid undo for that command or define a compensating command: a refund for a charge, a correction email for a sent message. The history should record both so the audit trail stays honest. For multi-step workflows across services this generalises to the saga pattern.

**Q: Follow-up: two users share one document. Does a single undo stack still work?**
Not directly. A global stack would let one user undo another's edit. Each user needs their own history, and because others' edits shift positions, commands must be transformed against concurrent changes, which is what operational transformation or CRDT-based editors do. In an interview, say you would scope history per user and mention the transformation problem.

## Practice

Build a bank teller module for a small banking LLD. Support `Deposit` and `Transfer` operations with undo and redo. A transfer that fails for insufficient funds must leave balances untouched and must not appear in the undo history. Performing a new operation after an undo should discard the redo history. Show the balances after a few operations, undos, and redos.

**Hint:** Push a command onto the undo stack only after `execute()` returns normally, and clear the redo stack inside `run`.

<details>
<summary>Show solution</summary>

`Teller` is the invoker with two stacks. `Transfer` withdraws first, so a failed withdrawal throws before any deposit and the command is never recorded. Undo pops from the undo stack and pushes onto redo; a new `run` clears redo, which is why the final `redo` finds nothing.

```java
import java.util.ArrayDeque;
import java.util.Deque;

class Account {
    private final String id;
    private int balance;
    Account(String id, int balance) { this.id = id; this.balance = balance; }
    void deposit(int amount) { balance += amount; }
    void withdraw(int amount) {
        if (amount > balance) throw new IllegalStateException(id + " has insufficient funds");
        balance -= amount;
    }
    @Override public String toString() { return id + "=" + balance; }
}

interface Command {
    void execute();
    void undo();
    String describe();
}

final class Transfer implements Command {
    private final Account from, to;
    private final int amount;
    Transfer(Account from, Account to, int amount) { this.from = from; this.to = to; this.amount = amount; }
    public void execute() { from.withdraw(amount); to.deposit(amount); }
    public void undo() { to.withdraw(amount); from.deposit(amount); }
    public String describe() { return "transfer " + amount; }
}

final class Deposit implements Command {
    private final Account account;
    private final int amount;
    Deposit(Account account, int amount) { this.account = account; this.amount = amount; }
    public void execute() { account.deposit(amount); }
    public void undo() { account.withdraw(amount); }
    public String describe() { return "deposit " + amount; }
}

class Teller {
    private final Deque<Command> undoStack = new ArrayDeque<>();
    private final Deque<Command> redoStack = new ArrayDeque<>();

    void run(Command c) {
        try {
            c.execute();
            undoStack.push(c);
            redoStack.clear();            // a new action invalidates redo
            System.out.println("ok   " + c.describe());
        } catch (IllegalStateException e) {
            System.out.println("fail " + c.describe() + ": " + e.getMessage());
        }
    }

    void undo() {
        if (undoStack.isEmpty()) { System.out.println("nothing to undo"); return; }
        Command c = undoStack.pop();
        c.undo();
        redoStack.push(c);
        System.out.println("undo " + c.describe());
    }

    void redo() {
        if (redoStack.isEmpty()) { System.out.println("nothing to redo"); return; }
        Command c = redoStack.pop();
        c.execute();
        undoStack.push(c);
        System.out.println("redo " + c.describe());
    }
}

public class Main {
    public static void main(String[] args) {
        Account a = new Account("A", 100);
        Account b = new Account("B", 50);
        Teller teller = new Teller();

        teller.run(new Transfer(a, b, 30));
        teller.run(new Transfer(a, b, 500));     // fails, not recorded
        teller.run(new Deposit(b, 20));
        System.out.println(a + " " + b);

        teller.undo();
        teller.undo();
        System.out.println(a + " " + b);

        teller.redo();
        teller.run(new Deposit(a, 5));            // clears redo stack
        teller.redo();
        System.out.println(a + " " + b);
    }
}
```

```output
ok   transfer 30
fail transfer 500: A has insufficient funds
ok   deposit 20
A=70 B=100
undo deposit 20
undo transfer 30
A=100 B=50
redo transfer 30
ok   deposit 5
nothing to redo
A=75 B=80
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | A request becomes an object |
| Participants | Command, concrete command, receiver, invoker, client |
| Enables | Undo/redo, queues, scheduling, retries, macros, audit log |
| Undo | Save previous state at execute time; record only successful commands |
| Redo | Second stack; a new command clears it |
| Macro undo | Reverse order |
| JDK | `Runnable`/`Callable` with executors, Swing `Action`, `UndoManager` |
| Vs Strategy | What to do (maybe later) vs how to compute |

## Quiz

```quiz
[
  {"q": "Which participant in Command keeps the undo history but knows nothing about devices?", "options": ["Receiver", "Client", "Concrete command", "Invoker"], "answer": 3, "why": "The invoker stores and triggers commands through the Command interface only."},
  {"q": "How should a macro command undo its steps?", "options": ["In reverse order of execution", "In the same order as execution", "In random order", "Only the first step"], "answer": 0, "why": "Each step must be undone against the state it produced, so the last step goes first."},
  {"q": "Which JDK type is best described as a command?", "options": ["Comparator passed to sort", "Runnable submitted to an ExecutorService", "Iterator returned by a List", "StringBuilder"], "answer": 1, "why": "A Runnable packages a unit of work that an executor runs later without knowing its content."},
  {"q": "A user undoes two edits and then types a new character. What should happen to the redo stack?", "options": ["Keep it so the user can redo later", "Replay it immediately", "Clear it, because those edits were based on a state that no longer exists", "Merge it into the undo stack"], "answer": 2, "why": "Redo entries are only valid against the state they were undone from; a new edit invalidates them."},
  {"q": "A transfer command throws because of insufficient funds. What should the invoker do?", "options": ["Push it to history anyway so it can be undone", "Not record it, since nothing changed", "Call undo on it immediately", "Clear the whole undo stack"], "answer": 1, "why": "Only successfully executed commands belong in history; undoing a failed one would corrupt balances."}
]
```
