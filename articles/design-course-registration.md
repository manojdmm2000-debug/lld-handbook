---
title: Design a Course Registration System
importance: Medium
minutes: 29
summary: A course registration system with section capacity, pluggable eligibility rules for prerequisites, clashes and credit limits, a registration window on an injected clock, and a waitlist that promotes the next eligible student when a seat frees up.
---

> **In one line:** Course registration is a capacity problem with a queue behind it: a list of eligibility rules decides whether a student may take a section, one lock per section decides who gets the last seat, and a waitlist listener hands every freed seat to the next student who is still eligible.

> **Analogy:** A popular evening class at a community centre has a clipboard at the door. The clerk checks that you took the beginner class, that the time does not collide with your other class, and that you are not over your hours, then writes your name on the roster or on the waiting list below it. When someone quits, the clerk phones the first name on the waiting list, and skips anyone who has since signed up for something at the same time. Where the analogy breaks: the clerk serves one person at a time, while the software gets hundreds of clicks in the same second when registration opens.

"Design a university course registration system. Students register for sections of courses; sections have limited seats; there are prerequisites and timetable clashes; when a section is full, students join a waitlist." The shape of the problem is **validation plus contention plus a queue**: a growing set of independent eligibility rules, the last seat in a popular section that hundreds of students try to take at 8:00 on registration day, and a waitlist that must promote the right person when someone drops, even if the first person in line is no longer eligible.

## Requirements

### Clarifying questions

1. **What is the unit of registration?** A section: one offering of a course with its own capacity and timetable. A student is in at most one section of a course.
2. **How are prerequisites expressed?** As a set of course codes the student must have completed. Assume all are required (AND); "one of" groups are a follow-up.
3. **How is a clash defined?** Two weekly meetings on the same day with overlapping times. Back-to-back (ending at 11:00, starting at 11:00) does not clash.
4. **Is there a credit limit?** Yes, per student. It counts enrolled sections only, not waitlisted ones.
5. **When can students register and drop?** Only inside one registration window; priority slots by year are a follow-up.
6. **What happens when a section is full?** The student joins a FIFO waitlist. Assume one waitlist per section and no limit on its length.
7. **What happens when a seat frees up?** The first waitlisted student who is still eligible is enrolled automatically and notified. Ineligible students are skipped and told why.
8. **May a new student take a free seat while others are waiting?** No. New registrants join the back of a non-empty waitlist, so nobody jumps the queue between a drop and a promotion.

> **Interview tip:** Question 7 is where most candidates stop too early. Saying "promote the first student on the waitlist" is half an answer; the interviewer is waiting for "and re-check that student, because their timetable may have changed since they joined the queue".

### Functional

- Register a student for a section, returning enrolled, waitlisted (with position) or rejected (with a reason).
- Reject registration that fails any eligibility rule: missing prerequisite, already in another section of the same course, timetable clash, credit limit.
- Reject duplicate waitlist entries.
- Drop an enrolled section, or leave a waitlist.
- On a freed seat, promote the next eligible waitlisted student and notify them; notify skipped students too.
- Refuse register and drop outside the registration window.

### Non-functional

- **Correctness under contention:** a section never exceeds its capacity, however many students click at once.
- **Fairness:** the waitlist is first-come, first-served; nobody can jump it.
- **No deadlocks:** operations that touch a student and a section always lock them in the same order.
- **Extensibility:** new eligibility rules and new reactions to registration events are added without editing the service.
- **Testability:** time comes from an injected clock, so window tests do not wait for real dates.

### Out of scope

Fees and payment, grading, instructor approval, cross-listed courses, corequisites, timetable generation, a persistent database and a user interface. Section and student data are loaded into memory at start-up.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Course` | Immutable catalogue entry: code, credits, prerequisite codes | fields only |
| `Section` | One offering of a course: capacity, weekly time slots, roster, waitlist | `hasOpenSeat`, `enroll`, `joinWaitlist`, `pollWaitlist`, `clashWith` |
| `TimeSlot` | Day of week plus a half-open time range | `overlaps` |
| `Student` | Identity, completed courses, credit limit, current sections | `sections`, `credits` |
| `RegistrationRule` | Interface: one eligibility check, returns a reason or `null` | `violation` |
| `PrerequisiteRule`, `SameCourseRule`, `ScheduleClashRule`, `CreditLimitRule` | The four rules of this design | `violation` |
| `RegistrationService` | Facade: window check, rule evaluation, locking, enrol or waitlist, drop, promotion | `register`, `drop`, `promoteFromWaitlist`, `subscribe` |
| `RegistrationListener` | Observer interface for registration events | `seatFreed`, `promoted`, `promotionSkipped` |
| `WaitlistPromoter` | Listener that reacts to a freed seat by promoting | `seatFreed` |
| `EmailNotifier` | Listener that tells students about promotions and skips | `promoted`, `promotionSkipped` |
| `Result`, `Outcome` | Immutable answer for each request | fields only |

**Relationships.** A `Section` has an **association** with one `Course` (many sections share a course; the course outlives any section) and **composes** its `TimeSlot` list, roster and waitlist, which mean nothing outside it. A `Student` holds an **association** to the sections they are enrolled in. `RegistrationService` **aggregates** the students and sections (loaded from elsewhere), owns the ordered rule list, and keeps a list of `RegistrationListener` observers. The four rules **realize** `RegistrationRule`; the two listeners **realize** `RegistrationListener`. `WaitlistPromoter` calls back into the service so that promotion stays next to the locking logic.

## Class diagram

```mermaid
classDiagram
    class RegistrationService {
        -Clock clock
        -Instant opens
        -Instant closes
        -List rules
        -List listeners
        ~register(String studentId, String sectionId) Result
        ~drop(String studentId, String sectionId) Result
        ~promoteFromWaitlist(Section sec)
        ~subscribe(RegistrationListener l)
    }
    class Section {
        ~String id
        ~int capacity
        -Set enrolled
        -Deque waitlist
        ~hasOpenSeat() boolean
        ~enroll(String studentId)
        ~joinWaitlist(String studentId) int
        ~pollWaitlist() String
        ~clashWith(Section other) TimeSlot
    }
    class Course {
        ~String code
        ~int credits
        ~Set prerequisites
    }
    class TimeSlot {
        ~DayOfWeek day
        ~LocalTime start
        ~LocalTime end
        ~overlaps(TimeSlot o) boolean
    }
    class Student {
        ~String id
        ~int maxCredits
        ~Set completed
        ~sections() List
        ~credits() int
    }
    class RegistrationRule {
        <<interface>>
        +violation(Student st, Section target) String
    }
    class PrerequisiteRule
    class SameCourseRule
    class ScheduleClashRule
    class CreditLimitRule
    class RegistrationListener {
        <<interface>>
        +seatFreed(Section section)
        +promoted(Student st, Section sec)
        +promotionSkipped(Student st, Section sec, String reason)
    }
    class WaitlistPromoter
    class EmailNotifier
    class Result {
        ~Outcome outcome
        ~String detail
    }
    class Outcome {
        <<enumeration>>
        ENROLLED
        WAITLISTED
        DROPPED
        REJECTED
    }
    RegistrationService o-- Section
    RegistrationService o-- Student
    RegistrationService *-- RegistrationRule
    RegistrationService --> RegistrationListener : notifies
    Section --> Course
    Section *-- TimeSlot
    Student --> Section : enrolled in
    RegistrationRule <|.. PrerequisiteRule
    RegistrationRule <|.. SameCourseRule
    RegistrationRule <|.. ScheduleClashRule
    RegistrationRule <|.. CreditLimitRule
    RegistrationListener <|.. WaitlistPromoter
    RegistrationListener <|.. EmailNotifier
    WaitlistPromoter --> RegistrationService
    RegistrationService ..> Result
    Result --> Outcome
```

## Patterns and why

**Strategy list for eligibility, in `RegistrationRule` and its four implementations.** Each rule answers one question and returns `null` or a human-readable reason. The service stops at the first violation, so the most informative checks go first (a missing prerequisite is a better message than a clash in a section the student could never take). A new rule, say "seniors only", is a new class added to the list; `RegistrationService` does not change. That is the **Open/Closed Principle**, and one reason to change per rule is **Single Responsibility**. See [Strategy](#strategy) and [Specification Pattern](#specification-pattern).

**Observer, in `RegistrationListener`, `WaitlistPromoter` and `EmailNotifier`.** Dropping a section is one fact; several things react to it: the waitlist promotes, the student gets an email, an analytics counter might tick. The service publishes `seatFreed`, `promoted` and `promotionSkipped`, and does not know who listens. Making promotion a listener means a department that wants manual approval can swap `WaitlistPromoter` for a "notify the coordinator" listener without touching `drop`. Default methods let a listener implement only the events it cares about. See [Observer](#observer).

**Facade, in `RegistrationService`.** Callers see `register` and `drop`. The order of steps (window, lock student, lock section, rules, seat or waitlist) is fixed in one place, which matters because that order is what makes the system correct under concurrency. The window check reads an injected `Clock`, so the demo moves time across the open and close instants instantly.

**Deliberately not used: State for sections.** A section does have phases (planned, open, full, closed, cancelled), and it is tempting to draw a State pattern. But "full" is derived from the roster and "open" is the global window; state objects would only duplicate data that must be kept in sync. Introduce a status enum when sections gain real lifecycle behaviour, such as cancellation. See [State](#state) for when the pattern does pay off.

> **Key insight:** The waitlist is not "a queue of people who will get the seat". It is "a queue of people who asked, in order". Eligibility is re-checked at promotion time, because a student's timetable and credits change while they wait.

## Key flow

```mermaid
sequenceDiagram
    actor Ben
    participant Svc as RegistrationService
    participant Sec as Section
    participant WP as WaitlistPromoter
    participant Rules as RegistrationRule
    participant Mail as EmailNotifier
    Ben->>Svc: drop("ben", "CS201-A")
    Svc->>Sec: unenroll("ben") under student and section locks
    Svc->>WP: seatFreed(CS201-A) with no locks held
    WP->>Svc: promoteFromWaitlist(CS201-A)
    Svc->>Sec: pollWaitlist() returns chen
    Svc->>Rules: violation(chen, CS201-A)
    Rules-->>Svc: clashes with MA102-A
    Svc->>Mail: promotionSkipped(chen, ...)
    Svc->>Sec: pollWaitlist() returns eva
    Svc->>Rules: violation(eva, CS201-A)
    Rules-->>Svc: null
    Svc->>Sec: enroll("eva")
    Svc->>Mail: promoted(eva, CS201-A)
    Svc-->>Ben: DROPPED
```

Ben's drop releases both locks before any listener runs, because the promoter must lock the *waitlisted* student and then the section; running it under Ben's section lock would invert the lock order used by `register`. The promoter re-runs every rule against Chen's current timetable, finds the clash she created by enrolling in MA102-A while waiting, tells her why she was skipped, and gives the seat to Eva.

## Code

One file, the whole design. The scenario covers registration before the window opens, a section filling up, a duplicate waitlist entry, a missing prerequisite, a second section of the same course, a timetable clash, a drop that skips an ineligible waitlisted student and promotes the next one, a drop of a section the student no longer holds, the credit limit, and a drop after the window closes.

```java
import java.time.*;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

// ---- Model ----
final class Course {
    final String code;
    final int credits;
    final Set<String> prerequisites;
    Course(String code, int credits, String... prerequisites) {
        this.code = code; this.credits = credits;
        this.prerequisites = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(prerequisites)));
    }
}

final class TimeSlot {
    final DayOfWeek day;
    final LocalTime start, end;
    TimeSlot(DayOfWeek day, String start, String end) {
        this.day = day; this.start = LocalTime.parse(start); this.end = LocalTime.parse(end);
    }
    boolean overlaps(TimeSlot o) { return day == o.day && start.isBefore(o.end) && o.start.isBefore(end); }
    public String toString() { return day.toString().substring(0, 3) + " " + start + "-" + end; }
}

class Section {
    final String id;
    final Course course;
    final int capacity;
    final List<TimeSlot> slots;
    private final Set<String> enrolled = new LinkedHashSet<>();
    private final Deque<String> waitlist = new ArrayDeque<>();

    Section(String id, Course course, int capacity, TimeSlot... slots) {
        this.id = id; this.course = course; this.capacity = capacity;
        this.slots = Collections.unmodifiableList(Arrays.asList(slots));
    }
    // Callers hold this section's monitor for every method below.
    boolean hasOpenSeat() { return enrolled.size() < capacity; }
    boolean isEnrolled(String studentId) { return enrolled.contains(studentId); }
    boolean isWaitlisted(String studentId) { return waitlist.contains(studentId); }
    boolean waitlistEmpty() { return waitlist.isEmpty(); }
    void enroll(String studentId) { enrolled.add(studentId); }
    boolean unenroll(String studentId) { return enrolled.remove(studentId); }
    int joinWaitlist(String studentId) { waitlist.addLast(studentId); return waitlist.size(); }
    boolean leaveWaitlist(String studentId) { return waitlist.remove(studentId); }
    String pollWaitlist() { return waitlist.pollFirst(); }
    void returnToHead(String studentId) { waitlist.addFirst(studentId); }

    TimeSlot clashWith(Section other) {
        for (TimeSlot a : slots) for (TimeSlot b : other.slots) if (a.overlaps(b)) return a;
        return null;
    }
    synchronized String summary() { return id + " " + enrolled + " waitlist " + waitlist; }
}

class Student {
    final String id;
    final int maxCredits;
    final Set<String> completed;
    private final List<Section> sections = new ArrayList<>();   // guarded by this student's monitor
    Student(String id, int maxCredits, String... completed) {
        this.id = id; this.maxCredits = maxCredits;
        this.completed = new HashSet<>(Arrays.asList(completed));
    }
    List<Section> sections() { return sections; }
    int credits() { int c = 0; for (Section s : sections) c += s.course.credits; return c; }
}

enum Outcome { ENROLLED, WAITLISTED, DROPPED, REJECTED }

final class Result {
    final Outcome outcome; final String detail;
    Result(Outcome outcome, String detail) { this.outcome = outcome; this.detail = detail; }
    public String toString() { return outcome + (detail.isEmpty() ? "" : " (" + detail + ")"); }
}

// ---- Eligibility rules (Strategy list) ----
interface RegistrationRule { String violation(Student student, Section target); }   // null = passes

class PrerequisiteRule implements RegistrationRule {
    public String violation(Student st, Section target) {
        for (String p : target.course.prerequisites)
            if (!st.completed.contains(p)) return "missing prerequisite " + p;
        return null;
    }
}

class SameCourseRule implements RegistrationRule {
    public String violation(Student st, Section target) {
        for (Section s : st.sections())
            if (s.course == target.course) return "already in " + s.id;
        return null;
    }
}

class ScheduleClashRule implements RegistrationRule {
    public String violation(Student st, Section target) {
        for (Section s : st.sections()) {
            TimeSlot t = target.clashWith(s);
            if (t != null) return "clashes with " + s.id + " on " + t;
        }
        return null;
    }
}

class CreditLimitRule implements RegistrationRule {
    public String violation(Student st, Section target) {
        int after = st.credits() + target.course.credits;
        return after > st.maxCredits ? "would reach " + after + " of max " + st.maxCredits + " credits" : null;
    }
}

// ---- Observer ----
interface RegistrationListener {
    default void seatFreed(Section section) {}
    default void promoted(Student student, Section section) {}
    default void promotionSkipped(Student student, Section section, String reason) {}
}

// ---- Service ----
class RegistrationService {
    private final Clock clock;
    private final Instant opens, closes;
    private final Map<String, Student> students = new HashMap<>();
    private final Map<String, Section> sections = new HashMap<>();
    private final List<RegistrationRule> rules;
    private final List<RegistrationListener> listeners = new CopyOnWriteArrayList<>();

    RegistrationService(Clock clock, Instant opens, Instant closes, List<RegistrationRule> rules) {
        this.clock = clock; this.opens = opens; this.closes = closes; this.rules = rules;
    }
    void addStudent(Student s) { students.put(s.id, s); }
    void addSection(Section s) { sections.put(s.id, s); }
    void subscribe(RegistrationListener l) { listeners.add(l); }

    private boolean windowOpen() {
        Instant now = clock.instant();
        return !now.isBefore(opens) && now.isBefore(closes);
    }
    private String firstViolation(Student st, Section sec) {
        for (RegistrationRule r : rules) { String v = r.violation(st, sec); if (v != null) return v; }
        return null;
    }

    // Lock order everywhere: student first, then section.
    Result register(String studentId, String sectionId) {
        if (!windowOpen()) return new Result(Outcome.REJECTED, "registration window closed");
        Student st = students.get(studentId);
        Section sec = sections.get(sectionId);
        synchronized (st) {
            synchronized (sec) {
                if (sec.isWaitlisted(st.id)) return new Result(Outcome.REJECTED, "already waitlisted");
                String why = firstViolation(st, sec);
                if (why != null) return new Result(Outcome.REJECTED, why);
                if (sec.hasOpenSeat() && sec.waitlistEmpty()) {
                    sec.enroll(st.id);
                    st.sections().add(sec);
                    return new Result(Outcome.ENROLLED, st.credits() + " credits");
                }
                return new Result(Outcome.WAITLISTED, "position " + sec.joinWaitlist(st.id));
            }
        }
    }

    Result drop(String studentId, String sectionId) {
        if (!windowOpen()) return new Result(Outcome.REJECTED, "registration window closed");
        Student st = students.get(studentId);
        Section sec = sections.get(sectionId);
        synchronized (st) {
            synchronized (sec) {
                if (sec.leaveWaitlist(st.id)) return new Result(Outcome.DROPPED, "left waitlist");
                if (!sec.unenroll(st.id)) return new Result(Outcome.REJECTED, "not enrolled");
                st.sections().remove(sec);
            }
        }
        for (RegistrationListener l : listeners) l.seatFreed(sec);   // fired with no locks held
        return new Result(Outcome.DROPPED, "");
    }

    // Called by WaitlistPromoter. Skips students who are no longer eligible.
    void promoteFromWaitlist(Section sec) {
        while (true) {
            String nextId;
            synchronized (sec) {
                if (!sec.hasOpenSeat()) return;
                nextId = sec.pollWaitlist();
            }
            if (nextId == null) return;
            Student st = students.get(nextId);
            String why;
            synchronized (st) {
                synchronized (sec) {
                    why = firstViolation(st, sec);
                    if (why == null && !sec.hasOpenSeat()) { sec.returnToHead(st.id); return; }   // lost a race
                    if (why == null) { sec.enroll(st.id); st.sections().add(sec); }
                }
            }
            if (why == null) {
                for (RegistrationListener l : listeners) l.promoted(st, sec);
                return;
            }
            for (RegistrationListener l : listeners) l.promotionSkipped(st, sec, why);
        }
    }
}

class WaitlistPromoter implements RegistrationListener {
    private final RegistrationService service;
    WaitlistPromoter(RegistrationService service) { this.service = service; }
    public void seatFreed(Section section) { service.promoteFromWaitlist(section); }
}

class EmailNotifier implements RegistrationListener {
    public void promoted(Student st, Section sec) {
        System.out.println("  mail to " + st.id + ": you moved off the waitlist into " + sec.id);
    }
    public void promotionSkipped(Student st, Section sec, String reason) {
        System.out.println("  mail to " + st.id + ": skipped for " + sec.id + ", " + reason);
    }
}

class MutableClock extends Clock {
    private Instant now;
    MutableClock(Instant start) { now = start; }
    void set(Instant t) { now = t; }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

public class Main {
    static RegistrationService svc;
    static void reg(String st, String sec) { System.out.println(st + " register " + sec + ": " + svc.register(st, sec)); }
    static void drop(String st, String sec) { System.out.println(st + " drop " + sec + ": " + svc.drop(st, sec)); }

    public static void main(String[] args) {
        MutableClock clock = new MutableClock(Instant.parse("2026-07-31T09:00:00Z"));
        List<RegistrationRule> rules = Arrays.asList(
            new PrerequisiteRule(), new SameCourseRule(), new ScheduleClashRule(), new CreditLimitRule());
        svc = new RegistrationService(clock,
            Instant.parse("2026-08-01T00:00:00Z"), Instant.parse("2026-08-15T00:00:00Z"), rules);

        Course hs120 = new Course("HS120", 3), cs201 = new Course("CS201", 4, "CS101");
        Course ma102 = new Course("MA102", 3), ph110 = new Course("PH110", 3);
        TimeSlot mon10 = new TimeSlot(DayOfWeek.MONDAY, "10:00", "11:30");
        TimeSlot wed10 = new TimeSlot(DayOfWeek.WEDNESDAY, "10:00", "11:30");
        Section cs201a = new Section("CS201-A", cs201, 2, mon10, wed10);
        svc.addSection(cs201a);
        svc.addSection(new Section("CS201-B", cs201, 40, new TimeSlot(DayOfWeek.TUESDAY, "14:00", "15:30")));
        svc.addSection(new Section("MA102-A", ma102, 60, new TimeSlot(DayOfWeek.MONDAY, "11:00", "12:00")));
        svc.addSection(new Section("PH110-A", ph110, 60, new TimeSlot(DayOfWeek.FRIDAY, "09:00", "11:00")));
        svc.addSection(new Section("HS120-A", hs120, 60, new TimeSlot(DayOfWeek.THURSDAY, "09:00", "10:30")));
        svc.addStudent(new Student("asha", 12, "CS101"));
        svc.addStudent(new Student("ben", 12, "CS101"));
        svc.addStudent(new Student("chen", 12, "CS101"));
        svc.addStudent(new Student("dev", 12));
        svc.addStudent(new Student("eva", 7, "CS101"));
        svc.subscribe(new WaitlistPromoter(svc));
        svc.subscribe(new EmailNotifier());

        System.out.println("-- before the window opens");
        reg("asha", "CS201-A");
        clock.set(Instant.parse("2026-08-01T08:00:00Z"));
        System.out.println("-- window open");
        reg("asha", "CS201-A");
        reg("ben", "CS201-A");
        reg("chen", "CS201-A");
        reg("eva", "CS201-A");
        reg("chen", "CS201-A");
        reg("dev", "CS201-A");
        reg("asha", "CS201-B");
        reg("asha", "MA102-A");
        reg("chen", "MA102-A");
        reg("eva", "PH110-A");
        System.out.println("-- ben drops; chen is first in line but now clashes");
        drop("ben", "CS201-A");
        drop("ben", "CS201-A");
        reg("eva", "HS120-A");
        clock.set(Instant.parse("2026-08-15T00:00:00Z"));
        System.out.println("-- window closed");
        drop("asha", "CS201-A");
        System.out.println("final " + cs201a.summary());
    }
}
```

```output
-- before the window opens
asha register CS201-A: REJECTED (registration window closed)
-- window open
asha register CS201-A: ENROLLED (4 credits)
ben register CS201-A: ENROLLED (4 credits)
chen register CS201-A: WAITLISTED (position 1)
eva register CS201-A: WAITLISTED (position 2)
chen register CS201-A: REJECTED (already waitlisted)
dev register CS201-A: REJECTED (missing prerequisite CS101)
asha register CS201-B: REJECTED (already in CS201-A)
asha register MA102-A: REJECTED (clashes with CS201-A on MON 11:00-12:00)
chen register MA102-A: ENROLLED (3 credits)
eva register PH110-A: ENROLLED (3 credits)
-- ben drops; chen is first in line but now clashes
  mail to chen: skipped for CS201-A, clashes with MA102-A on MON 10:00-11:30
  mail to eva: you moved off the waitlist into CS201-A
ben drop CS201-A: DROPPED
ben drop CS201-A: REJECTED (not enrolled)
eva register HS120-A: REJECTED (would reach 10 of max 7 credits)
-- window closed
asha drop CS201-A: REJECTED (registration window closed)
final CS201-A [asha, eva] waitlist []
```

The two "mail to" lines appear before "ben drop CS201-A: DROPPED" because listeners run synchronously inside `drop`, after the locks are released but before the method returns. Eva's promotion took her to 7 credits, exactly her limit, so her next 3-credit request is refused.

> **Watch out:** `SameCourseRule` and `ScheduleClashRule` look only at enrolled sections, not at waitlists. That is intentional: being on a waitlist is not a commitment, so a student may wait for CS201-A and hold MA102-A as a backup. The price is that promotion must re-check the rules, which is exactly what `promoteFromWaitlist` does.

## Concurrency and edge cases

There are two contention points. The first is **the last seat**, the same shape as the last seat in [Design a Movie Ticket Booking System](#design-movie-ticket-booking): many students see "29 of 30 taken" and all try to take seat 30. "Check for an open seat and an empty waitlist, then enrol" is a single critical section on the section's monitor, so the second thread sees 30 of 30 and queues. The second is **one student acting from two tabs**: two clashing registrations could each pass the clash check against a timetable that has neither. So `register` also locks the student, which serialises everything that reads or changes that student's timetable.

Two locks need a global order, or two threads can each hold one and wait for the other. The rule in this design is **student before section, always**, and `drop` publishes events only after releasing both, so the promoter is free to lock a different student and then the section. See [Deadlock, Livelock, Starvation](#deadlock-livelock-starvation) for why a fixed order is enough.

The demo strips the design down to one section with synchronized methods. Twelve students race for the last of 30 seats, one student clicks register five more times, and four enrolled students drop at the same moment while eleven are waiting.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class Section {
    final int capacity;
    private final Set<String> enrolled = new HashSet<>();
    private final Deque<String> waitlist = new ArrayDeque<>();
    Section(int capacity) { this.capacity = capacity; }

    // Check-then-act on the seat count happens under one monitor.
    synchronized String register(String student) {
        if (enrolled.contains(student) || waitlist.contains(student)) return "duplicate";
        if (enrolled.size() < capacity && waitlist.isEmpty()) { enrolled.add(student); return "enrolled"; }
        waitlist.addLast(student);
        return "waitlisted";
    }
    // Drop and promote the head of the waitlist in the same critical section.
    synchronized String drop(String student) {
        if (!enrolled.remove(student)) return null;
        String next = waitlist.pollFirst();
        if (next != null) enrolled.add(next);
        return next;
    }
    synchronized int enrolledCount() { return enrolled.size(); }
    synchronized int waitlistSize() { return waitlist.size(); }
}

public class Main {
    static void runAll(List<Callable<Void>> tasks) throws InterruptedException {
        ExecutorService pool = Executors.newFixedThreadPool(tasks.size());
        CountDownLatch start = new CountDownLatch(1);
        for (Callable<Void> t : tasks) pool.submit(() -> { start.await(); return t.call(); });
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
    }

    public static void main(String[] args) throws InterruptedException {
        Section sec = new Section(30);
        for (int i = 1; i <= 29; i++) sec.register("old" + i);

        AtomicInteger enrolled = new AtomicInteger(), waitlisted = new AtomicInteger();
        List<Callable<Void>> racers = new ArrayList<>();
        for (int i = 1; i <= 12; i++) {
            String who = "new" + i;
            racers.add(() -> {
                if (sec.register(who).equals("enrolled")) enrolled.incrementAndGet(); else waitlisted.incrementAndGet();
                return null;
            });
        }
        runAll(racers);
        System.out.println("12 students race for the last seat");
        System.out.println("  enrolled " + enrolled + ", waitlisted " + waitlisted
            + ", section " + sec.enrolledCount() + "/" + sec.capacity);

        AtomicInteger dup = new AtomicInteger();
        List<Callable<Void>> clicks = new ArrayList<>();
        for (int i = 0; i < 5; i++) clicks.add(() -> { if (sec.register("new1").equals("duplicate")) dup.incrementAndGet(); return null; });
        runAll(clicks);
        System.out.println("one student clicks register 5 more times");
        System.out.println("  rejected as duplicate " + dup + ", waitlist " + sec.waitlistSize());

        AtomicInteger promoted = new AtomicInteger();
        List<Callable<Void>> drops = new ArrayList<>();
        for (int i = 1; i <= 4; i++) {
            String who = "old" + i;
            drops.add(() -> { if (sec.drop(who) != null) promoted.incrementAndGet(); return null; });
        }
        runAll(drops);
        System.out.println("4 students drop at the same moment");
        System.out.println("  promoted " + promoted + ", section " + sec.enrolledCount() + "/" + sec.capacity
            + ", waitlist " + sec.waitlistSize());
    }
}
```

```output
12 students race for the last seat
  enrolled 1, waitlisted 11, section 30/30
one student clicks register 5 more times
  rejected as duplicate 5, waitlist 11
4 students drop at the same moment
  promoted 4, section 30/30, waitlist 7
```

Exactly one racer gets the seat; the repeated clicks are duplicates because check and insert share a lock; each of the four drops promotes exactly one student. Only counts are printed, so the output is stable across runs; which racer wins is up to the scheduler, and "first to the lock" is the definition of first. See [Thread Safety](#thread-safety).

In the full design, promotion polls the waitlist, releases the section lock, and takes student then section. In that gap a direct registrant could see an empty waitlist and an open seat; if so, the polled student goes back to the head of the queue (`returnToHead`). The Practice section closes the gap by reserving the seat.

Edge cases to mention:

- **Back-to-back classes:** a slot ending at 11:00 and one starting at 11:00 do not overlap, because `overlaps` uses strict comparisons on half-open ranges.
- **Registering for a section already waitlisted:** rejected, so a student cannot hold two places in the same queue.
- **Dropping something not held:** rejected with "not enrolled"; it fires no event and promotes nobody.
- **Leaving the waitlist:** handled by `drop` as well, with no seat freed and no event.
- **Waitlisted student now ineligible:** skipped with a reason, and the next student is tried in the same promotion.
- **Everyone on the waitlist ineligible:** the seat stays open; the next direct registrant gets it because the waitlist is now empty.
- **Capacity reduced by the department below the current roster:** do not drop anyone automatically; block new enrolments until the roster falls below capacity.

## Follow-ups interviewers ask

**1. "Add a rule: some sections are restricted to final-year students."** A new `YearRestrictionRule` reading a `minYear` from the section, added to the rule list. The service and the other rules do not change.

```java
class YearRestrictionRule implements RegistrationRule {
    private final Map<String, Integer> minYearBySection;
    private final Map<String, Integer> yearByStudent;
    YearRestrictionRule(Map<String, Integer> minYearBySection, Map<String, Integer> yearByStudent) {
        this.minYearBySection = minYearBySection; this.yearByStudent = yearByStudent;
    }
    public String violation(Student st, Section target) {
        Integer min = minYearBySection.get(target.id);
        Integer year = yearByStudent.get(st.id);
        if (min == null || (year != null && year >= min)) return null;
        return "restricted to year " + min + " and above";
    }
}
```

**2. "Prerequisites can be 'CS101 or CS102'."** Replace the set of codes with a small Composite expression tree (`AllOf`, `AnyOf`, `Completed`). Only `Course` and `PrerequisiteRule` change.

**3. "Seniors register first, then juniors a day later."** Replace the single window with a `RegistrationWindowPolicy` that answers `isOpenFor(student, now)`. The window check in `register` and `drop` calls the policy; nothing else changes.

**4. "Swap sections atomically: drop CS201-A only if I get CS201-B."** Add `swap(student, from, to)` that locks the student, then both sections ordered by id, checks the rules as if `from` were dropped, and does both moves or neither.

**5. "Give the promoted student 48 hours to accept instead of enrolling them automatically."** The seat becomes an offer that expires on the injected clock. This is the Practice exercise below.

**6. "Persist it."** Enrolment becomes a conditional update (`set enrolled_count = enrolled_count + 1 where id = ? and enrolled_count < capacity`) plus an insert with a unique key on (student, course). The rules stay in Java; the database enforces capacity and uniqueness.

**7. "Registration opening day melts the server."** Keep the fine-grained per-section lock, cache the catalogue, and put requests behind a bounded queue so a burst waits instead of exhausting threads. Beyond that, shard sections by id so each roster lives on one node.

## Common mistakes

- **Checking capacity, then enrolling, without a lock around both.** Two threads both see one free seat. Fix: one critical section per section for "check seat, then enrol or waitlist".
- **Promoting from the waitlist without re-checking eligibility.** A promoted student ends up with a clash or over the credit limit. Fix: run the same rule list at promotion time and skip with a reason.
- **Letting new registrants take a freed seat while others wait.** The waitlist stops being fair. Fix: enrol directly only when the waitlist is empty.
- **Locking section then student in one path and student then section in another.** That is a deadlock waiting for load. Fix: one global order, and fire events after releasing locks.
- **One giant `if` chain inside `register`.** Every new rule edits the core method. Fix: a list of `RegistrationRule` objects.
- **Using `LocalDateTime.now()` for the window.** Tests depend on the real date. Fix: inject a `Clock`.
- **Counting waitlisted sections towards the credit limit.** Students cannot hold backup options. Fix: count enrolled sections only, and re-check at promotion.

## Interview questions

**Q: Why is the waitlist re-checked at promotion time instead of when the student joins it?**
Because eligibility depends on the student's current enrolments, which change while they wait. A student may join the waitlist for CS201-A and then enrol in another section at the same time as a backup. Checking only at join time would enrol them into a clash.

**Q: What makes the last seat safe when many students click at once?**
The check for an open seat and the enrolment happen in one critical section on that section's monitor. The second thread enters only after the first has added itself, sees the section full, and joins the waitlist. Locks are per section, so unrelated sections do not contend.

**Q: Why does `register` lock the student as well as the section?**
The clash and credit rules read the student's whole timetable. Without a student lock, two concurrent registrations by the same student for two clashing sections could both pass, each checking a timetable that does not yet contain the other.

**Q: Why is waitlist promotion an Observer instead of a direct call inside `drop`?**
Different departments want different reactions to a freed seat: automatic enrolment, an offer with a deadline, or a coordinator's approval. Listeners let you swap that behaviour, and add notifications or metrics, without touching the drop path.

**Q: How do you avoid deadlock with two locks?**
Every path takes the student lock before the section lock, and `drop` notifies listeners only after releasing both, so the promoter starts with no locks and follows the same order.

**Q: Follow-up: a student wants to swap from one section to another without risking ending up with neither. How?**
Make `swap` one operation: lock the student, then both sections in id order, evaluate the rules as if the old section were dropped, and move or do nothing. A drop followed by a register leaves a window where somebody else takes the new seat.

**Q: Follow-up: how would you enforce capacity if registrations were handled by several servers?**
Move the invariant into the database: a conditional update that increments `enrolled_count` only while it is below capacity, and a unique key on (student, course). Each server's in-memory lock then protects nothing that matters; the database row is the lock.

**Q: Follow-up: the waitlist has 300 people and all of them are ineligible. What happens on a drop?**
Promotion walks the queue, skipping each with a notification, and the seat stays open for the next direct registrant. If that is too slow inline, run the promoter on a background executor; correctness does not depend on it being synchronous.

## Practice

Change automatic promotion into offers. When a seat frees up, the first waitlisted student gets an offer that holds the seat for 48 hours. They can accept within that time; if they do not, the offer expires and passes to the next student. While an offer is open, the seat counts as taken, so new registrants still go to the waitlist. Use an injected clock so the test can jump ahead 49 hours.

**Hint:** Store at most one `Offer(student, expiresAt)` per section, count it in `seatsTaken()`, and call an `expireIfDue()` helper at the start of every public method and from a periodic `tick()`.

<details>
<summary>Show solution</summary>

The offer is the "reserved seat" that the main design lacked: because `seatsTaken()` includes the open offer, the gap between a drop and the student's response can never be filled by someone else. Expiry is lazy (checked on every call) plus a `tick()` a scheduler would call, so an offer expires even if nobody touches the section. A wrong student trying to accept is rejected.

```java
import java.time.*;
import java.util.*;

final class Offer {
    final String student; final Instant expiresAt;
    Offer(String student, Instant expiresAt) { this.student = student; this.expiresAt = expiresAt; }
}

class OfferingSection {
    static final Duration OFFER_TTL = Duration.ofHours(48);
    private final Clock clock;
    private final int capacity;
    private final Set<String> enrolled = new LinkedHashSet<>();
    private final Deque<String> waitlist = new ArrayDeque<>();
    private Offer offer;   // at most one open offer per freed seat in this simple version

    OfferingSection(Clock clock, int capacity) { this.clock = clock; this.capacity = capacity; }

    private int seatsTaken() { return enrolled.size() + (offer == null ? 0 : 1); }   // an offer holds the seat

    synchronized String register(String s) {
        expireIfDue();
        if (seatsTaken() < capacity && waitlist.isEmpty()) { enrolled.add(s); return s + " enrolled"; }
        waitlist.addLast(s);
        return s + " waitlisted at " + waitlist.size();
    }

    synchronized String drop(String s) {
        if (!enrolled.remove(s)) return s + " not enrolled";
        expireIfDue();
        offerNext();
        return s + " dropped";
    }

    synchronized String accept(String s) {
        expireIfDue();
        if (offer == null || !offer.student.equals(s)) return s + " has no open offer";
        offer = null;
        enrolled.add(s);
        return s + " accepted and enrolled";
    }

    synchronized void tick() { expireIfDue(); }   // a scheduler would call this hourly

    private void expireIfDue() {
        while (offer != null && !clock.instant().isBefore(offer.expiresAt)) {
            System.out.println("  offer to " + offer.student + " expired");
            offer = null;
            offerNext();
        }
    }

    private void offerNext() {
        if (offer != null || seatsTaken() >= capacity) return;
        String next = waitlist.pollFirst();
        if (next == null) return;
        offer = new Offer(next, clock.instant().plus(OFFER_TTL));
        System.out.println("  offer to " + next + " until " + offer.expiresAt);
    }

    synchronized String state() { return "enrolled " + enrolled + ", offer " + (offer == null ? "-" : offer.student) + ", waitlist " + waitlist; }
}

class MutableClock extends Clock {
    private Instant now;
    MutableClock(Instant start) { now = start; }
    void advance(Duration d) { now = now.plus(d); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

public class Main {
    public static void main(String[] args) {
        MutableClock clock = new MutableClock(Instant.parse("2026-08-03T10:00:00Z"));
        OfferingSection sec = new OfferingSection(clock, 2);
        System.out.println(sec.register("asha"));
        System.out.println(sec.register("ben"));
        System.out.println(sec.register("chen"));
        System.out.println(sec.register("dev"));
        System.out.println(sec.drop("ben"));
        System.out.println(sec.register("eva"));
        System.out.println(sec.accept("dev"));
        clock.advance(Duration.ofHours(49));
        sec.tick();
        System.out.println(sec.accept("chen"));
        System.out.println(sec.accept("dev"));
        System.out.println(sec.state());
    }
}
```

```output
asha enrolled
ben enrolled
chen waitlisted at 1
dev waitlisted at 2
  offer to chen until 2026-08-05T10:00:00Z
ben dropped
eva waitlisted at 2
dev has no open offer
  offer to chen expired
  offer to dev until 2026-08-07T11:00:00Z
chen has no open offer
dev accepted and enrolled
enrolled [asha, dev], offer -, waitlist [eva]
```

Dev's first accept fails because the offer belongs to Chen. After 49 hours the tick expires Chen's offer and immediately offers the seat to Dev, whose deadline is 48 hours from the moment of the new offer, not from the drop. Eva stays on the waitlist because the section is full again.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Eligibility rules plus a contended seat count plus a fair queue |
| Rules | List of `RegistrationRule`; first violation wins; new rule = new class |
| Last seat | Check and enrol inside one section lock |
| Lock order | Student, then section; fire events after releasing |
| Waitlist | FIFO; new registrants queue while anyone waits |
| Promotion | Observer on seat freed; re-check rules; skip with a reason |
| Time | Registration window from an injected `Clock` |
| Not used | State for sections; "full" is derived from the roster |

## Quiz

```quiz
[
  {"q": "A seat frees up. The first waitlisted student has since enrolled in a section that clashes. What should happen?", "options": ["Enrol them anyway, they were first", "Skip them with a reason and try the next student", "Drop their clashing section automatically", "Leave the seat empty until they fix their timetable"], "answer": 1, "why": "Eligibility depends on the current timetable, so promotion re-runs the rules and moves on to the next eligible student."},
  {"q": "Why does register lock the student before the section?", "options": ["Students are more important than sections", "Java requires nested synchronized blocks", "So every two-lock path uses the same order and cannot deadlock", "Because the section lock is slower"], "answer": 2, "why": "A single global order (student then section) means no two threads can each hold the lock the other needs."},
  {"q": "A section has 29 of 30 seats taken and an empty waitlist. Twelve students register at the same instant. What is the result?", "options": ["One enrolled, eleven waitlisted", "Twelve enrolled, section at 41", "Between one and twelve enrolled depending on timing", "All twelve rejected"], "answer": 0, "why": "The seat check and the enrolment happen in one critical section, so only the first thread to get the lock sees a free seat."},
  {"q": "Where does a new 'final-year students only' check belong?", "options": ["Inside RegistrationService.register as another if", "In the Section constructor", "In EmailNotifier", "In a new RegistrationRule implementation added to the rule list"], "answer": 3, "why": "Rules are separate strategies the service iterates over, so adding one does not modify the service."},
  {"q": "Why does drop notify listeners only after releasing its locks?", "options": ["To make the email arrive faster", "Because the promoter must lock another student and then the section, which would invert the lock order if the section lock were still held", "Listeners are not allowed to run on the same thread", "So that the drop can be undone"], "answer": 1, "why": "Running the promoter while holding the section lock would mean taking a student lock after a section lock, the reverse of the order used by register."}
]
```
