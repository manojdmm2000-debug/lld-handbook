---
title: Design a Task Management System
importance: Medium
minutes: 29
summary: A Jira-style task tracker with a data-driven status workflow, member-checked assignment, an Observer activity log, Specification-based search and optimistic version checks that stop two editors from silently overwriting each other.
---

> **In one line:** A task tracker tests whether you can keep rules out of the data classes: transitions live in a per-project workflow table, search is composed from small predicates, side effects hang off events, and concurrent edits are caught by a version number instead of being silently lost.

> **Analogy:** A shared whiteboard in an office has columns (To do, Doing, Review, Done), sticky notes with a name on them, and a pen-on-a-string log by the door where people write "Bob moved the login card to Review". A rule card pinned to the board says which column a note may move to next. Where the analogy breaks: on a real whiteboard two people cannot grab the same sticky note at once, while in software two browser tabs loaded the same task a minute ago and both press Save.

"Design a task management system like Jira or Trello. Users create tasks in projects, assign them, move them through statuses, comment, and search." The shape of the problem is **a small entity model plus four kinds of rules**: who may do what (membership), which status may follow which (workflow), what else must happen when something changes (activity log, notifications), and what to do when two people edit the same task at once (optimistic concurrency). Each rule has an obvious wrong home, which is inside the `Task` class as a growing pile of `if`s. A strong answer gives each rule its own small home and shows that a new rule is an addition rather than an edit.

## Requirements

### Clarifying questions

1. **What is the hierarchy?** Projects contain tasks; users are members of projects. Assume no sub-tasks or epics in the core design (a follow-up).
2. **Which statuses, and is the workflow fixed?** Assume To do, In progress, In review, Done, Cancelled, with allowed transitions per project, so a team can choose a simpler board later.
3. **Who can change a task?** Assume any project member can edit any task in that project; non-members cannot even comment. Fine-grained roles are out of scope.
4. **Can an unassigned task be started?** No. Moving to In progress requires an assignee.
5. **What does search need?** Filters by status, assignee, priority and due date, combinable with and/or/not. Assume in-memory filtering; a real system would push the same filters into a database query.
6. **What should be recorded?** Every change, with actor and time, in an activity log per task. Assignees are notified when someone else assigns them or comments on their task.
7. **What happens when two people edit the same task at once?** The second save must fail with "this task changed, reload" rather than overwrite. Assume optimistic locking with a version number; the UI reloads and lets the user retry.
8. **Do comments conflict with edits?** No. Comments are append-only and should never be rejected because someone changed the priority.

> **Interview tip:** Question 7 is the one that separates a CRUD answer from a design answer. Bring up "two tabs, both press Save" yourself, and the interviewer will spend the round on your versioning scheme instead of on whether you remembered a `Comment` class.

### Functional

- Create projects with members and a workflow; create tasks with title, priority and optional due date.
- Assign a task to a project member; refuse non-members.
- Move a task to a new status only along an allowed transition; refuse In progress without an assignee.
- Change priority; add comments.
- Record every change in an activity log and notify the assignee of relevant changes made by others.
- Search tasks with composable filters (open, overdue, by assignee, by minimum priority).
- Reject an edit whose version is stale.

### Non-functional

- **No lost updates:** two concurrent edits on one task never silently overwrite each other.
- **Extensibility:** new filters, new listeners (email, chat, webhooks) and per-project workflows without editing `Task` or the service's core methods.
- **Testability:** time comes from an injected `Clock`, so logs and overdue checks are deterministic.
- **Responsiveness:** listeners run outside the task's lock, so a slow notifier never blocks editors.

### Out of scope

Sub-tasks, epics and sprints, custom fields, attachments, roles and permissions beyond membership, full-text search, persistence, and the UI. Story points appear only in the concurrency demo.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `User` | Identity of a person | fields only |
| `Project` | Members, the workflow, and task id sequence | `isMember`, `nextTaskId` |
| `Workflow` | Table of allowed status transitions | `allow`, `canMove`, `standard` |
| `Task` | Fields, version counter and comments of one task | `setStatus`, `setAssignee`, `setPriority`, `addComment`, `version` |
| `Comment` | Immutable author, text and time | fields only |
| `Status`, `Priority` | Enums for workflow states and urgency | values |
| `TaskService` | The only entry point for changes: checks membership, version and workflow, then publishes events | `create`, `assign`, `move`, `reprioritise`, `comment`, `search` |
| `StaleVersionException` | Raised when the caller's version is out of date | constructor |
| `TaskEvent`, `EventType` | Immutable record of one change | fields only |
| `TaskListener` | Observer interface | `onEvent` |
| `ActivityLog`, `AssigneeNotifier` | Two listeners: the audit trail and the notifier | `onEvent`, `history` |
| `TaskSpec` | Specification: a composable predicate over tasks | `test`, `and`, `or`, `not`, static factories |

**Relationships.** A `Project` **composes** its `Workflow` (each project owns its own transition table) and **aggregates** `User`s, who exist independently and belong to many projects. A `Task` has an **association** with its `Project` and its assignee `User`, and **composes** its `Comment`s, which die with it. `TaskService` **aggregates** the tasks and the list of `TaskListener`s; `ActivityLog` and `AssigneeNotifier` **realize** `TaskListener`. `TaskSpec` is a **dependency** of `search` only: it is passed in, never stored.

## Class diagram

```mermaid
classDiagram
    class User {
        ~String id
        ~String name
    }
    class Project {
        ~String key
        ~Workflow workflow
        ~isMember(User u) boolean
        ~nextTaskId() String
    }
    class Workflow {
        -Map allowed
        ~allow(Status from, Status to) Workflow
        ~canMove(Status from, Status to) boolean
        ~standard() Workflow$
    }
    class Task {
        ~String id
        ~String title
        -Status status
        -Priority priority
        -User assignee
        -LocalDate due
        -long version
        ~setStatus(Status s)
        ~setAssignee(User u)
        ~addComment(Comment c)
    }
    class Comment {
        ~User author
        ~String text
        ~Instant at
    }
    class Status {
        <<enumeration>>
        TODO
        IN_PROGRESS
        IN_REVIEW
        DONE
        CANCELLED
    }
    class TaskService {
        -Clock clock
        -Map tasks
        -List listeners
        ~create(Project p, User by, String title, Priority pr, LocalDate due) Task
        ~assign(String id, long expectedVersion, User by, User to) long
        ~move(String id, long expectedVersion, User by, Status to) long
        ~comment(String id, User by, String text)
        ~search(TaskSpec spec) List
    }
    class StaleVersionException
    class TaskEvent {
        ~EventType type
        ~String taskId
        ~User actor
        ~User assignee
        ~String detail
    }
    class TaskListener {
        <<interface>>
        +onEvent(TaskEvent e)
    }
    class ActivityLog {
        ~history(String taskId) List
    }
    class AssigneeNotifier
    class TaskSpec {
        <<interface>>
        +test(Task t) boolean
        +and(TaskSpec o) TaskSpec
        +or(TaskSpec o) TaskSpec
        +not() TaskSpec
    }
    Project *-- Workflow
    Project o-- User : members
    Task --> Project
    Task --> User : assignee
    Task *-- Comment
    Task --> Status
    TaskService o-- Task
    TaskService o-- TaskListener
    TaskService ..> TaskSpec
    TaskService ..> StaleVersionException
    TaskService ..> TaskEvent
    TaskListener <|.. ActivityLog
    TaskListener <|.. AssigneeNotifier
```

## Patterns and why

**Observer, in `TaskListener` with `ActivityLog` and `AssigneeNotifier`.** Every change produces one `TaskEvent`, and `TaskService.publish` hands it to each subscribed listener. The service does not know that an audit log, an in-app notifier or (later) a webhook exists. Adding an email digest is a new listener class and one `subscribe` call, which is the **Open/Closed Principle**; the log and the notifier each have one reason to change, which is **Single Responsibility**. See [Observer](#observer).

**Specification, in `TaskSpec`.** Filters are small predicates with `and`, `or` and `not` defaults, built by static factories such as `open()`, `overdue(today)` and `priorityAtLeast(HIGH)`. A saved filter in the UI is just a composed spec, and `overdue` itself is composed from `open()`. Without it, `TaskService` grows `findOpenHighPriorityAssignedTo(...)` methods for every screen. See [Specification Pattern](#specification-pattern).

**Workflow as a transition table, in `Workflow`.** The allowed moves are data (`EnumMap<Status, EnumSet<Status>>`), owned by each `Project`. A kanban team with To do and Done only gets a different table, not a different class. The guard that In progress needs an assignee is a separate rule in `move`; the practice exercise turns such guards into pluggable objects.

**Optimistic concurrency control, in `Task.version` and `TaskService.check`.** Not a GoF pattern, but the most important decision here. Every field edit takes the version the caller read; the service compares it with the current version and bumps it on success, all inside one `synchronized (task)` block. That makes "check then write" a single compare-and-set. See [Atomic Operations and CAS](#atomic-operations-and-cas).

**Deliberately not used: State pattern classes per status.** In [State](#state) each state is a class whose methods behave differently. Here statuses differ only in which statuses may follow, and teams want to edit that table without a deploy. Classes like `InReviewState` would hard-code one workflow into the type system. Reach for State when a status changes *behaviour* (for example, a Done task refusing edits to its description); a table is enough for transitions alone.

> **Key insight:** `TaskService` is the single door for changes. Membership, version and workflow are checked in one place, under one lock per task, and events go out after the lock is released. Anything that edits `Task` fields from elsewhere breaks all three guarantees at once.

## Key flow

```mermaid
sequenceDiagram
    actor Alice
    actor Bob
    participant Svc as TaskService
    participant T as Task APP-2
    participant Log as ActivityLog
    participant N as AssigneeNotifier
    Alice->>Svc: get APP-2 (sees v0)
    Bob->>Svc: get APP-2 (sees v0)
    Alice->>Svc: assign(APP-2, v0, Alice, Carol)
    Svc->>T: version is 0, set assignee, version 1
    Note over Svc: lock released, event built from values captured under it
    Svc->>Log: onEvent(ASSIGNED)
    Svc->>N: onEvent(ASSIGNED)
    N-->>Carol: notify
    Bob->>Svc: reprioritise(APP-2, v0, Bob, HIGH)
    Svc->>T: version is 1, not 0
    Svc-->>Bob: StaleVersionException
    Bob->>Svc: get APP-2 (sees v1)
    Bob->>Svc: reprioritise(APP-2, v1, Bob, HIGH)
    Svc->>T: version is 1, set priority, version 2
```

Alice and Bob loaded the same task. Alice saves first and wins; her change bumps the version to 1. Bob's save still carries version 0, so the service refuses it instead of overwriting Alice's assignment with whatever Bob's stale form contained. Bob's client reloads, shows him the current task, and his retry with version 1 succeeds. The check and the write sit in one `synchronized` block, so there is no window where both saves pass the check.

## Code

One file, the whole design. The scenario covers starting an unassigned task, assigning a non-member, an illegal transition, a non-member comment, two editors racing on the same task, and four searches built from specifications.

```java
import java.time.*;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

// ---- Model ----
enum Priority { LOW, MEDIUM, HIGH, CRITICAL }

enum Status { TODO, IN_PROGRESS, IN_REVIEW, DONE, CANCELLED }

final class User {
    final String id;
    final String name;
    User(String id, String name) { this.id = id; this.name = name; }
    public String toString() { return name; }
}

final class Comment {
    final User author;
    final String text;
    final Instant at;
    Comment(User author, String text, Instant at) { this.author = author; this.text = text; this.at = at; }
}

// Allowed status transitions as data, so each project can have its own workflow.
class Workflow {
    private final Map<Status, EnumSet<Status>> allowed = new EnumMap<>(Status.class);
    Workflow allow(Status from, Status... to) {
        if (!allowed.containsKey(from)) allowed.put(from, EnumSet.noneOf(Status.class));
        allowed.get(from).addAll(Arrays.asList(to));
        return this;
    }
    boolean canMove(Status from, Status to) {
        EnumSet<Status> next = allowed.get(from);
        return next != null && next.contains(to);
    }
    static Workflow standard() {
        return new Workflow()
            .allow(Status.TODO, Status.IN_PROGRESS, Status.CANCELLED)
            .allow(Status.IN_PROGRESS, Status.IN_REVIEW, Status.TODO, Status.CANCELLED)
            .allow(Status.IN_REVIEW, Status.DONE, Status.IN_PROGRESS)
            .allow(Status.DONE, Status.IN_PROGRESS);                 // reopen
    }
}

class Project {
    final String key;
    final Workflow workflow;
    private final Set<User> members = new HashSet<>();
    private int seq;
    Project(String key, Workflow workflow, User... members) {
        this.key = key; this.workflow = workflow; this.members.addAll(Arrays.asList(members));
    }
    boolean isMember(User u) { return members.contains(u); }
    synchronized String nextTaskId() { return key + "-" + (++seq); }
}

class Task {
    final String id;
    final Project project;
    final String title;
    private Status status = Status.TODO;
    private Priority priority;
    private User assignee;
    private final LocalDate due;
    private long version;                                  // bumped on every field edit
    private final List<Comment> comments = new ArrayList<>();
    Task(String id, Project project, String title, Priority priority, LocalDate due) {
        this.id = id; this.project = project; this.title = title; this.priority = priority; this.due = due;
    }
    // Getters lock the task so search, which runs outside the service's task lock, sees current values.
    synchronized Status status() { return status; }
    synchronized Priority priority() { return priority; }
    synchronized User assignee() { return assignee; }
    LocalDate due() { return due; }
    synchronized long version() { return version; }
    synchronized int commentCount() { return comments.size(); }
    void setStatus(Status s) { status = s; version++; }
    void setPriority(Priority p) { priority = p; version++; }
    void setAssignee(User u) { assignee = u; version++; }
    void addComment(Comment c) { comments.add(c); }      // append-only, no version bump
    public String toString() { return id + " " + title + " [" + status + ", " + priority + ", " + (assignee == null ? "unassigned" : assignee) + "]"; }
}

class StaleVersionException extends RuntimeException {
    StaleVersionException(String id, long expected, long actual) {
        super(id + " changed since you read it (v" + expected + ", now v" + actual + "); reload and retry");
    }
}

// ---- Observer: activity events ----
enum EventType { CREATED, ASSIGNED, STATUS_CHANGED, PRIORITY_CHANGED, COMMENTED }

final class TaskEvent {
    final EventType type; final String taskId; final User actor; final User assignee; final String detail; final Instant at;
    TaskEvent(EventType type, String taskId, User actor, User assignee, String detail, Instant at) {
        this.type = type; this.taskId = taskId; this.actor = actor; this.assignee = assignee; this.detail = detail; this.at = at;
    }
}

interface TaskListener { void onEvent(TaskEvent e); }

class ActivityLog implements TaskListener {
    private final List<TaskEvent> events = new CopyOnWriteArrayList<>();
    public void onEvent(TaskEvent e) { events.add(e); }
    List<String> history(String taskId) {
        List<String> out = new ArrayList<>();
        for (TaskEvent e : events)
            if (e.taskId.equals(taskId))
                out.add(LocalTime.from(e.at.atZone(ZoneOffset.UTC)) + " " + e.type + " by " + e.actor + ": " + e.detail);
        return out;
    }
}

class AssigneeNotifier implements TaskListener {
    public void onEvent(TaskEvent e) {
        if (e.assignee == null || e.assignee.equals(e.actor)) return;   // never notify yourself
        if (e.type == EventType.ASSIGNED || e.type == EventType.COMMENTED)
            System.out.println("    notify " + e.assignee + ": " + e.taskId + " " + e.type.name().toLowerCase() + " by " + e.actor);
    }
}

// ---- Specification: composable search filters ----
interface TaskSpec {
    boolean test(Task t);
    default TaskSpec and(TaskSpec o) { return t -> test(t) && o.test(t); }
    default TaskSpec or(TaskSpec o) { return t -> test(t) || o.test(t); }
    default TaskSpec not() { return t -> !test(t); }
    static TaskSpec status(Status s) { return t -> t.status() == s; }
    static TaskSpec assignedTo(User u) { return t -> u.equals(t.assignee()); }
    static TaskSpec priorityAtLeast(Priority p) { return t -> t.priority().compareTo(p) >= 0; }
    static TaskSpec open() { return status(Status.DONE).or(status(Status.CANCELLED)).not(); }
    static TaskSpec overdue(LocalDate today) { return open().and(t -> t.due() != null && t.due().isBefore(today)); }
}

// ---- Service ----
class TaskService {
    private final Clock clock;
    private final Map<String, Task> tasks = new LinkedHashMap<>();
    private final List<TaskListener> listeners = new CopyOnWriteArrayList<>();
    TaskService(Clock clock) { this.clock = clock; }
    void subscribe(TaskListener l) { listeners.add(l); }

    Task create(Project p, User by, String title, Priority priority, LocalDate due) {
        requireMember(p, by);
        Task t = new Task(p.nextTaskId(), p, title, priority, due);
        synchronized (tasks) { tasks.put(t.id, t); }
        publish(EventType.CREATED, t.id, by, null, title);    // a new task has no assignee yet
        return t;
    }

    long assign(String id, long expectedVersion, User by, User to) {
        Task t = get(id);
        requireMember(t.project, by);
        if (!t.project.isMember(to)) throw new IllegalArgumentException(to + " is not a member of " + t.project.key);
        long v;
        synchronized (t) { check(t, expectedVersion); t.setAssignee(to); v = t.version(); }
        publish(EventType.ASSIGNED, t.id, by, to, "-> " + to);
        return v;
    }

    long move(String id, long expectedVersion, User by, Status to) {
        Task t = get(id);
        requireMember(t.project, by);
        Status from;
        User owner;
        long v;
        synchronized (t) {
            check(t, expectedVersion);
            from = t.status();
            if (!t.project.workflow.canMove(from, to))
                throw new IllegalStateException(id + ": " + from + " -> " + to + " is not allowed");
            if (to == Status.IN_PROGRESS && t.assignee() == null)
                throw new IllegalStateException(id + ": needs an assignee before IN_PROGRESS");
            t.setStatus(to);
            v = t.version();
            owner = t.assignee();                              // captured under the lock
        }
        publish(EventType.STATUS_CHANGED, t.id, by, owner, from + " -> " + to);
        return v;
    }

    long reprioritise(String id, long expectedVersion, User by, Priority p) {
        Task t = get(id);
        requireMember(t.project, by);
        long v;
        User owner;
        synchronized (t) { check(t, expectedVersion); t.setPriority(p); v = t.version(); owner = t.assignee(); }
        publish(EventType.PRIORITY_CHANGED, t.id, by, owner, "-> " + p);
        return v;
    }

    void comment(String id, User by, String text) {           // comments never conflict: no version check
        Task t = get(id);
        requireMember(t.project, by);
        User owner;
        synchronized (t) { t.addComment(new Comment(by, text, clock.instant())); owner = t.assignee(); }
        publish(EventType.COMMENTED, t.id, by, owner, "\"" + text + "\"");
    }

    List<Task> search(TaskSpec spec) {
        List<Task> out = new ArrayList<>();
        synchronized (tasks) { for (Task t : tasks.values()) if (spec.test(t)) out.add(t); }
        return out;
    }

    Task get(String id) {
        synchronized (tasks) {
            Task t = tasks.get(id);
            if (t == null) throw new NoSuchElementException("no task " + id);
            return t;
        }
    }
    private static void check(Task t, long expected) {
        if (t.version() != expected) throw new StaleVersionException(t.id, expected, t.version());
    }
    private static void requireMember(Project p, User u) {
        if (!p.isMember(u)) throw new SecurityException(u + " is not a member of " + p.key);
    }
    // Called outside the task lock with values captured inside it, so a concurrent
    // reassign cannot change who the event names (and who gets notified).
    private void publish(EventType type, String taskId, User actor, User assignee, String detail) {
        TaskEvent e = new TaskEvent(type, taskId, actor, assignee, detail, clock.instant());
        for (TaskListener l : listeners) l.onEvent(e);
    }
}

// A clock that advances one minute per reading, so timestamps are deterministic.
class StepClock extends Clock {
    private Instant now;
    StepClock(Instant start) { now = start; }
    public synchronized Instant instant() { Instant t = now; now = now.plusSeconds(60); return t; }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId z) { return this; }
}

public class Main {
    static void attempt(String label, Runnable r) {
        System.out.println("> " + label);
        try { r.run(); System.out.println("    ok"); } catch (RuntimeException e) { System.out.println("    refused: " + e.getMessage()); }
    }

    public static void main(String[] args) {
        User alice = new User("u1", "Alice"), bob = new User("u2", "Bob"), carol = new User("u3", "Carol"), dave = new User("u4", "Dave");
        Project app = new Project("APP", Workflow.standard(), alice, bob, carol);
        TaskService svc = new TaskService(new StepClock(Instant.parse("2026-03-07T09:00:00Z")));
        ActivityLog log = new ActivityLog();
        svc.subscribe(log);
        svc.subscribe(new AssigneeNotifier());

        Task login = svc.create(app, alice, "Login page", Priority.HIGH, LocalDate.of(2026, 3, 10));
        Task crash = svc.create(app, alice, "Fix crash on start", Priority.CRITICAL, LocalDate.of(2026, 3, 5));
        Task docs = svc.create(app, bob, "Update docs", Priority.LOW, null);
        System.out.println("created " + login.id + ", " + crash.id + ", " + docs.id);

        attempt("Bob starts APP-1 before anyone owns it", () -> svc.move("APP-1", 0, bob, Status.IN_PROGRESS));
        attempt("Alice assigns APP-1 to Bob", () -> svc.assign("APP-1", 0, alice, bob));
        attempt("Alice assigns APP-3 to Dave", () -> svc.assign("APP-3", 0, alice, dave));
        attempt("Bob starts APP-1 (v1)", () -> svc.move("APP-1", 1, bob, Status.IN_PROGRESS));
        attempt("Bob jumps APP-1 straight to DONE (v2)", () -> svc.move("APP-1", 2, bob, Status.DONE));
        attempt("Dave comments on APP-1", () -> svc.comment("APP-1", dave, "looks good"));
        attempt("Carol comments on APP-1", () -> svc.comment("APP-1", carol, "use the new icons"));

        long seenByAlice = crash.version(), seenByBob = crash.version();   // both open APP-2 at v0
        attempt("Alice assigns APP-2 to Carol (read v" + seenByAlice + ")", () -> svc.assign("APP-2", seenByAlice, alice, carol));
        attempt("Bob lowers APP-2 to HIGH (read v" + seenByBob + ")", () -> svc.reprioritise("APP-2", seenByBob, bob, Priority.HIGH));
        attempt("Bob reloads APP-2 and retries", () -> svc.reprioritise("APP-2", svc.get("APP-2").version(), bob, Priority.HIGH));
        attempt("Bob sends APP-1 to review (v2)", () -> svc.move("APP-1", 2, bob, Status.IN_REVIEW));

        LocalDate today = LocalDate.of(2026, 3, 7);
        System.out.println("\nopen and HIGH or above:");
        for (Task t : svc.search(TaskSpec.open().and(TaskSpec.priorityAtLeast(Priority.HIGH)))) System.out.println("  " + t);
        System.out.println("overdue on " + today + ":");
        for (Task t : svc.search(TaskSpec.overdue(today))) System.out.println("  " + t);
        System.out.println("assigned to Bob or Carol, not in review:");
        for (Task t : svc.search(TaskSpec.assignedTo(bob).or(TaskSpec.assignedTo(carol)).and(TaskSpec.status(Status.IN_REVIEW).not()))) System.out.println("  " + t);
        System.out.println("unassigned:");
        for (Task t : svc.search(t -> t.assignee() == null)) System.out.println("  " + t);

        System.out.println("\nactivity on APP-1 (comments " + login.commentCount() + ", v" + login.version() + "):");
        for (String line : log.history("APP-1")) System.out.println("  " + line);
    }
}
```

```output
created APP-1, APP-2, APP-3
> Bob starts APP-1 before anyone owns it
    refused: APP-1: needs an assignee before IN_PROGRESS
> Alice assigns APP-1 to Bob
    notify Bob: APP-1 assigned by Alice
    ok
> Alice assigns APP-3 to Dave
    refused: Dave is not a member of APP
> Bob starts APP-1 (v1)
    ok
> Bob jumps APP-1 straight to DONE (v2)
    refused: APP-1: IN_PROGRESS -> DONE is not allowed
> Dave comments on APP-1
    refused: Dave is not a member of APP
> Carol comments on APP-1
    notify Bob: APP-1 commented by Carol
    ok
> Alice assigns APP-2 to Carol (read v0)
    notify Carol: APP-2 assigned by Alice
    ok
> Bob lowers APP-2 to HIGH (read v0)
    refused: APP-2 changed since you read it (v0, now v1); reload and retry
> Bob reloads APP-2 and retries
    ok
> Bob sends APP-1 to review (v2)
    ok

open and HIGH or above:
  APP-1 Login page [IN_REVIEW, HIGH, Bob]
  APP-2 Fix crash on start [TODO, HIGH, Carol]
overdue on 2026-03-07:
  APP-2 Fix crash on start [TODO, HIGH, Carol]
assigned to Bob or Carol, not in review:
  APP-2 Fix crash on start [TODO, HIGH, Carol]
unassigned:
  APP-3 Update docs [TODO, LOW, unassigned]

activity on APP-1 (comments 1, v3):
  09:00 CREATED by Alice: Login page
  09:03 ASSIGNED by Alice: -> Bob
  09:04 STATUS_CHANGED by Bob: TODO -> IN_PROGRESS
  09:06 COMMENTED by Carol: "use the new icons"
  09:09 STATUS_CHANGED by Bob: IN_PROGRESS -> IN_REVIEW
```

The first move is refused by the assignee guard, not by the workflow table: To do to In progress is allowed, but not without an owner. Jumping from In progress to Done is refused by the table, because review is mandatory in the standard workflow. Dave's comment fails the membership check before anything is stored. Bob's first priority change on `APP-2` carries v0 after Alice has moved it to v1, so it is refused; his retry after reloading succeeds. Carol's comment notified Bob (the assignee), but Bob's own status changes did not notify him. `APP-1` ends at version 3 with one comment, since comments do not bump the version.

> **Watch out:** Do not publish events while holding the task lock. A listener that sends an email or writes to a slow log would then block every other editor of that task, and a listener that calls back into the service could deadlock. Capture what you need inside the lock, publish after it: every `TaskService` edit copies the assignee into a local while it holds the lock and passes it to `publish`, which never reads the task. Reading `t.assignee()` in `publish` instead would let a reassignment that lands between the unlock and the read send the notification meant for Carol to Bob instead.

## Concurrency and edge cases

There are two contention points. The first is **one task edited by several people**: the browser read the task some time ago, and a plain "load, change, save" overwrites whatever happened in between. The fix is optimistic: carry the version you read, and let the server accept the write only if the version is unchanged. It is "optimistic" because no lock is held while the user thinks; conflicts are rare and are detected at save time. Pessimistic locking ("Bob is editing this task") would block Alice for as long as Bob leaves the tab open. In a database the same check is `UPDATE task SET ..., version = version + 1 WHERE id = ? AND version = ?`, and "0 rows updated" means stale.

The second is **the task map itself**, guarded by `synchronized (tasks)` for create, get and search. It is held only for map operations, never during an edit, so creating tasks does not wait for an edit on another task. Per-task locks mean edits on different tasks never contend. See [Thread Safety](#thread-safety).

The demo below has eight users clicking "assign to me" on the same task they all loaded at version 0, then ten editors each adding one story point with a read, modify, compare-and-set retry loop.

```java
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class VersionedTask {
    private String assignee;
    private int points;
    private long version;

    synchronized long version() { return version; }
    synchronized int points() { return points; }
    synchronized String assignee() { return assignee; }

    // Compare-and-set on the version: succeeds only if nobody wrote since the caller read.
    synchronized boolean claim(long expected, String user) {
        if (version != expected || assignee != null) return false;
        assignee = user;
        version++;
        return true;
    }
    synchronized boolean setPoints(long expected, int newPoints) {
        if (version != expected) return false;
        points = newPoints;
        version++;
        return true;
    }
}

public class Main {
    static void runAll(int threads, Callable<Void> work) throws Exception {
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        for (int i = 0; i < threads; i++) pool.submit(() -> { start.await(); return work.call(); });
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
    }

    public static void main(String[] args) throws Exception {
        // 1. Eight people click "assign to me" on the same task they all loaded at v0.
        VersionedTask t = new VersionedTask();
        AtomicInteger winners = new AtomicInteger(), stale = new AtomicInteger(), ids = new AtomicInteger();
        runAll(8, () -> {
            String me = "user" + ids.incrementAndGet();
            if (t.claim(0, me)) winners.incrementAndGet(); else stale.incrementAndGet();
            return null;
        });
        System.out.println("8 concurrent claims at v0: winners " + winners.get() + ", stale " + stale.get() + ", version " + t.version());

        // 2. Ten editors each add 1 story point with a read-modify-CAS retry loop.
        VersionedTask story = new VersionedTask();
        runAll(10, () -> {
            for (int attempt = 0; attempt < 1000; attempt++) {
                long v = story.version();
                int p = story.points();
                if (story.setPoints(v, p + 1)) return null;   // won; otherwise reload and retry
            }
            throw new IllegalStateException("gave up");
        });
        System.out.println("10 editors add 1 point each: points " + story.points() + ", version " + story.version());
    }
}
```

```output
8 concurrent claims at v0: winners 1, stale 7, version 1
10 editors add 1 point each: points 10, version 10
```

Exactly one claim wins and the other seven get a stale result, which the UI shows as "already taken by userN". The retry loop loses no increments: ten editors, ten points, ten versions. Without the version check both demos lose data, and the task ends up assigned to whoever saved last.

Edge cases to mention:

- **Stale version:** refuse with a clear message; the client reloads and the user re-applies their change.
- **Comments during an edit:** append-only, no version check, so a comment never makes someone else's save fail.
- **Assignee removed from the project:** decide whether their tasks become unassigned or stay with a flag; do not leave a non-member able to act.
- **Moving to the current status:** not in the transition table, so refused; or treat it as a no-op that does not bump the version.
- **Reopen after Done:** allowed in the standard workflow; it must be logged like any other move.
- **Due date in the past at creation:** allowed but immediately overdue; overdue is computed from the injected clock, never stored.
- **Listener throws:** catch per listener so one broken notifier does not stop the activity log.

## Follow-ups interviewers ask

**1. "Different teams want different workflows."** Already supported: each `Project` takes a `Workflow`. Nothing in `Task` or `TaskService` changes.

```java
Workflow kanban = new Workflow()
    .allow(Status.TODO, Status.IN_PROGRESS)
    .allow(Status.IN_PROGRESS, Status.DONE, Status.TODO);   // no review column
Project ops = new Project("OPS", kanban, alice, carol);
```

**2. "Send an email or a chat message when a task is assigned."** A new `TaskListener`. The service and the existing listeners do not change. Make it asynchronous (a queue and a worker) so the save does not wait for the mail server.

**3. "Add a WIP limit: at most two tasks in progress per person."** A transition guard checked inside `move`, next to the assignee rule. The practice section turns guards into a list of `TransitionGuard` objects so the limit is one new class.

**4. "Add sub-tasks; a parent cannot be Done while any child is open."** `Task` gains a parent reference and a list of children; the rule is another guard. Search gains a `TaskSpec.childOf(parent)` factory.

**5. "Save a filter and share it."** A saved filter is a serialisable description (status = X and assignee = Y) that builds a `TaskSpec` when loaded. In a database-backed system each spec also knows how to render itself as a `WHERE` clause; see [Repository Pattern](#repository-pattern).

**6. "Show an audit trail that cannot be edited."** `ActivityLog` is already append-only. Persist events in an append-only table and rebuild the task's history from it. If you go further and rebuild the task itself from events, that is event sourcing.

## Common mistakes

- **Putting transition rules in `Task.setStatus` as a `switch`.** Every team's workflow change then edits the entity. Fix: a per-project transition table.
- **Last write wins.** Two editors overwrite each other silently. Fix: version check on every field edit, compare-and-set under one lock.
- **Versioning comments.** A comment then fails someone's edit for no reason. Fix: append-only data does not take part in the version check.
- **Calling listeners inside the lock.** A slow notifier blocks all editors of the task. Fix: publish after releasing the lock.
- **Re-reading the task when publishing.** By then another edit may have changed it, so the event names the wrong assignee. Fix: build the event from values captured under the lock.
- **One query method per screen.** `findOpenHighPriorityForUser`, `findOverdueForProject`, and so on. Fix: compose `TaskSpec`s.
- **Notifying the actor about their own change.** Bob does not need an email saying Bob moved Bob's task. Fix: the notifier skips events whose actor is the recipient.
- **Storing "overdue" as a field.** It goes stale at midnight. Fix: compute it from the due date and an injected clock.

## Interview questions

**Q: Why are the status transitions a table instead of a State pattern?**
The statuses do not behave differently; they differ only in what may follow them, and teams change that often. A table owned by the project can be edited without new classes or a deploy. If a status later changes behaviour (Done tasks become read-only), that behaviour can be added as a guard or a State object for that one concern.

**Q: How does the version check prevent lost updates?**
Each edit carries the version the client read. Inside one lock the service compares it with the current version, refuses on mismatch, and otherwise applies the change and increments the version. Two saves based on the same read cannot both pass, because the first one changes the number the second one is compared against.

**Q: Why optimistic rather than pessimistic locking?**
People read tasks for minutes before saving, and real conflicts are rare. Holding a lock for that long would block colleagues and leak locks when tabs are closed. Optimistic locking costs nothing until a conflict happens, and then the cost is a reload.

**Q: Where does the Specification pattern help, and where does it stop helping?**
It turns each filter into a reusable, testable predicate and lets the UI compose them freely. In memory it is a loop over all tasks; at scale every spec must also translate into an indexed database query, otherwise search becomes a full scan.

**Q: Why do comments not bump the version?**
The version protects fields that can be overwritten. A comment appends; it cannot overwrite anything, so making it conflict with a priority change would only produce false "reload" errors.

**Q: Follow-up: the activity log must survive a crash, but the change and the log entry are two writes. How do you keep them consistent?**
Write the event in the same database transaction as the task update (an outbox table), then deliver it to listeners from the outbox. The log never shows a change that did not happen, and a crash after commit only delays delivery. Delivery must then be idempotent, keyed by event id.

**Q: Follow-up: two users drag the same card on the board at the same moment, one to Review and one to Cancelled. What happens?**
Both carry the same version. The first move wins and bumps the version; the second fails as stale, and the client reloads to show the card in its new column. The user then decides whether to cancel a task that is now in review, which is a decision the system should not make for them.

**Q: Follow-up: how would you enforce "only the assignee may move a task to In review"?**
Another guard in `move` that receives the actor and the task. Keep it next to the other transition rules, not in the controller, so every client (web, API, bots) gets the same rule.

## Practice

Add a work-in-progress limit: a person may have at most two tasks In progress. Moving a third task to In progress is refused with the current count. Make the rule pluggable so that future rules ("only the assignee may move to Review") are new classes, not edits to `move`.

**Hint:** Define a `TransitionGuard` interface that returns a veto reason or null, keep a list of guards on the board, and run them all under the same lock that applies the move, so two simultaneous moves cannot both see one free slot.

<details>
<summary>Show solution</summary>

`WipLimitGuard` counts the assignee's other tasks that are In progress. The board runs every guard and the move inside one `synchronized` method, so the check and the write are atomic, the same lesson as the version check. When `T1` moves on to review, a slot frees up and `T3` can start.

```java
import java.util.*;

enum Status { TODO, IN_PROGRESS, IN_REVIEW, DONE }

class Task {
    final String id; final String assignee; Status status = Status.TODO;
    Task(String id, String assignee) { this.id = id; this.assignee = assignee; }
}

// A guard vetoes a transition by returning a reason, or null to allow it.
interface TransitionGuard { String check(Task t, Status to, Collection<Task> all); }

class WipLimitGuard implements TransitionGuard {
    private final int limit;
    WipLimitGuard(int limit) { this.limit = limit; }
    public String check(Task t, Status to, Collection<Task> all) {
        if (to != Status.IN_PROGRESS) return null;
        int busy = 0;
        for (Task o : all) if (o != t && o.assignee.equals(t.assignee) && o.status == Status.IN_PROGRESS) busy++;
        return busy >= limit ? t.assignee + " already has " + busy + " tasks in progress (limit " + limit + ")" : null;
    }
}

class Board {
    private final Map<String, Task> tasks = new LinkedHashMap<>();
    private final List<TransitionGuard> guards = new ArrayList<>();
    void addGuard(TransitionGuard g) { guards.add(g); }
    void add(Task t) { tasks.put(t.id, t); }

    synchronized String move(String id, Status to) {     // check and move under one lock
        Task t = tasks.get(id);
        for (TransitionGuard g : guards) {
            String veto = g.check(t, to, tasks.values());
            if (veto != null) return id + " -> " + to + " refused: " + veto;
        }
        t.status = to;
        return id + " -> " + to;
    }
}

public class Main {
    public static void main(String[] args) {
        Board b = new Board();
        b.addGuard(new WipLimitGuard(2));
        b.add(new Task("T1", "bob")); b.add(new Task("T2", "bob")); b.add(new Task("T3", "bob")); b.add(new Task("T4", "carol"));
        System.out.println(b.move("T1", Status.IN_PROGRESS));
        System.out.println(b.move("T2", Status.IN_PROGRESS));
        System.out.println(b.move("T3", Status.IN_PROGRESS));
        System.out.println(b.move("T4", Status.IN_PROGRESS));
        System.out.println(b.move("T1", Status.IN_REVIEW));
        System.out.println(b.move("T3", Status.IN_PROGRESS));
    }
}
```

```output
T1 -> IN_PROGRESS
T2 -> IN_PROGRESS
T3 -> IN_PROGRESS refused: bob already has 2 tasks in progress (limit 2)
T4 -> IN_PROGRESS
T1 -> IN_REVIEW
T3 -> IN_PROGRESS
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Small entity model plus four rule types: membership, workflow, side effects, concurrency |
| Workflow | Per-project transition table, not State classes |
| Single door | `TaskService` checks membership, version and workflow under one per-task lock |
| Lost updates | Optimistic version check: compare-and-set, refuse stale, client reloads |
| Comments | Append-only, never version-checked |
| Side effects | Observer events built from values captured under the lock, published after it is released |
| Search | Composable `TaskSpec` predicates; push down to queries at scale |
| Time | Injected clock; overdue is computed, never stored |

## Quiz

```quiz
[
  {"q": "Alice and Bob both load task APP-2 at version 4. Alice saves first. What happens to Bob's save?", "options": ["It overwrites Alice's change", "It is merged field by field automatically", "It is refused as stale, and Bob reloads and retries", "It waits until Alice closes her tab"], "answer": 2, "why": "Alice's save moved the version to 5, so Bob's save based on version 4 fails the compare-and-set."},
  {"q": "Why is the workflow modelled as a transition table rather than one State class per status?", "options": ["Statuses differ only in allowed next statuses, and teams edit that without code changes", "State classes cannot be used with enums", "Tables are faster than method calls", "The State pattern does not support more than four states"], "answer": 0, "why": "When a status adds no behaviour of its own, a data table is simpler and can vary per project."},
  {"q": "Which change requires editing TaskService's core methods?", "options": ["Adding a webhook listener", "Adding a new search filter", "Giving one project a kanban workflow", "None of these"], "answer": 3, "why": "Listeners are Observers, filters are Specifications and workflows are per-project data, so all three are additions."},
  {"q": "Why does a comment not take part in the version check?", "options": ["Comments are stored in a different database", "Comments are append-only and cannot overwrite anyone's change", "Comments are never concurrent", "The version is only for status changes"], "answer": 1, "why": "The version guards fields that can be overwritten; checking it for appends only creates false conflicts."},
  {"q": "Why does TaskService publish events after releasing the task lock?", "options": ["Events must be published in a separate thread", "Java forbids calling interfaces inside synchronized blocks", "Listeners need the version to change first", "A slow or re-entrant listener would otherwise block or deadlock other editors"], "answer": 3, "why": "Holding the lock only for the check-and-write keeps edits fast and avoids lock cycles through listeners."}
]
```
