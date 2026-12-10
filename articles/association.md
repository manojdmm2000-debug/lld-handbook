---
title: Association
importance: High
minutes: 16
summary: What an association between classes means, how direction and multiplicity work, and how to code many-to-many links cleanly in Java.
---

> **In one line:** An association is a long-lived "knows about" link between two classes whose objects exist independently of each other.

> **Analogy:** An association is like the contacts list on your phone. You keep a lasting link to your dentist, but deleting the contact does not delete the dentist, and the dentist may or may not have you in their contacts (direction). Where the analogy breaks: a phone contact is a copy of details, while a good association holds a reference to the real object, so changes are seen everywhere.

Think of a hospital appointments system. A doctor sees many patients, and a patient may see several doctors. If you store only the doctor's name as a string inside each appointment, a simple question like "which patients does Dr. Rao see?" becomes a scan with string matching, and a typo such as "Dr Rao" quietly drops a record. What you actually want is for a `Doctor` object to hold real references to the people it is connected to. That structural link is an association, and getting its direction and multiplicity right is the first thing interviewers look at in a class diagram.

## The idea

An association says that objects of one class hold a reference to objects of another class over time, usually as a field. Neither side owns the other: delete a doctor record and the patient still exists. That independence is what separates plain association from its stronger forms, [Aggregation](#aggregation) and [Composition](#composition).

### Direction, multiplicity and role names

Every association has three properties you should be able to state out loud:

| Property | Question it answers | Example |
|---|---|---|
| Direction | Who can navigate to whom? | `Doctor` can list its patients; can `Patient` list its doctors too? |
| Multiplicity | How many on each end? | One doctor to many patients (`1` on one end, `*` on the other), or many-to-many (`*` on both ends) |
| Role name | What is the other end called from this side? | From `Patient`, the doctor is the "primary physician" |

**Unidirectional** association means only one side holds the reference. `Order` knows its `Customer`, but `Customer` has no list of orders. This is the default you should reach for, because each extra direction is another reference to keep in sync.

**Bidirectional** association means both sides hold references. It makes queries cheap in both directions but adds a consistency problem: if you add an appointment to the doctor and forget the patient, the model lies.

Multiplicity is written at each end: `1` (exactly one), `0..1` (optional), `*` or `0..*` (any number), `1..*` (at least one). It turns directly into code: `0..1` is a nullable field or `Optional`, `1` is a required constructor argument, `*` is a collection.

> **Interview tip:** Read every association line aloud in both directions with its multiplicity: "one doctor has many appointments; each appointment has exactly one doctor." Interviewers often catch multiplicity mistakes this way, and saying it first shows you will not make them.

### Association classes

An **association class** is a UML term for a link that carries its own data. A doctor and a patient are linked through an appointment, and the appointment has a time slot. The slot belongs to neither the doctor nor the patient; it belongs to the link. In code, the association class becomes a real class (here, `Appointment`) that references both ends. A many-to-many association almost always turns into one of these once you ask "what do we know about the link?"

> **Key insight:** When a many-to-many link has any data of its own (a date, a grade, a role, a price), stop drawing it as a line between the two classes and promote it to a class. That single move fixes most many-to-many modelling problems and maps directly to a join table.

### Reflexive associations

A class can be associated with itself: an `Employee` has a `manager` who is also an `Employee`, a `User` follows other `User`s. The rules are the same; role names become essential ("manager" and "reports") because both ends are the same type.

### How association compares to other relationships

| Relationship | Lifetime tie | Typical code shape |
|---|---|---|
| [Dependency](#dependency) | None, used briefly | Method parameter or local variable |
| Association | None, but long-lived | Field holding a reference |
| Aggregation | Whole has parts, parts survive | Field holding a collection of shared objects |
| Composition | Parts die with the whole | Whole creates and hides its parts |

In code, association and aggregation often look identical; the difference is the whole-part meaning you communicate. Dependency differs in time: the reference does not outlive a method call.

## How it works in code

### Before: names instead of links

```java
import java.util.*;

// Before: the appointment stores copies of names, not links to objects.
class Appointment {
    String doctorName;
    String patientName;
    String slot;
    Appointment(String doctorName, String patientName, String slot) {
        this.doctorName = doctorName;
        this.patientName = patientName;
        this.slot = slot;
    }
}

public class Main {
    public static void main(String[] args) {
        List<Appointment> all = new ArrayList<>();
        all.add(new Appointment("Dr. Rao", "Asha", "10:00"));
        all.add(new Appointment("Dr. Rao", "Vikram", "11:00"));
        all.add(new Appointment("Dr Rao", "Asha", "12:00")); // typo, silent

        // "Which patients does Dr. Rao see?" means scanning and string matching.
        for (Appointment a : all) {
            if (a.doctorName.equals("Dr. Rao")) {
                System.out.println(a.patientName + " at " + a.slot);
            }
        }
        System.out.println("Appointments found: "
            + all.stream().filter(a -> a.doctorName.equals("Dr. Rao")).count() + " of 3");
    }
}
```

```output
Asha at 10:00
Vikram at 11:00
Appointments found: 2 of 3
```

There is no actual connection between a doctor and a patient here, only matching strings. The third appointment is lost because of a missing dot, and there is no way to ask a patient for their doctors without scanning every appointment in the system.

### After: real references, kept consistent in one place

```java
import java.util.*;
import java.util.stream.*;

class Doctor {
    private final String name;
    private final List<Appointment> appointments = new ArrayList<>();
    Doctor(String name) { this.name = name; }
    String name() { return name; }
    void addAppointment(Appointment a) { appointments.add(a); }
    List<Patient> patients() {
        return appointments.stream().map(Appointment::patient).distinct().collect(Collectors.toList());
    }
}

class Patient {
    private final String name;
    private final List<Appointment> appointments = new ArrayList<>();
    Patient(String name) { this.name = name; }
    String name() { return name; }
    void addAppointment(Appointment a) { appointments.add(a); }
    List<Doctor> doctors() {
        return appointments.stream().map(Appointment::doctor).distinct().collect(Collectors.toList());
    }
}

// Association class: carries data about the link itself (the time slot).
final class Appointment {
    private final Doctor doctor;
    private final Patient patient;
    private final String slot;
    Appointment(Doctor doctor, Patient patient, String slot) {
        this.doctor = doctor; this.patient = patient; this.slot = slot;
    }
    Doctor doctor() { return doctor; }
    Patient patient() { return patient; }
    String slot() { return slot; }
}

class Clinic {
    // One place keeps both directions consistent.
    Appointment book(Doctor d, Patient p, String slot) {
        Appointment a = new Appointment(d, p, slot);
        d.addAppointment(a);
        p.addAppointment(a);
        return a;
    }
}

public class Main {
    public static void main(String[] args) {
        Doctor rao = new Doctor("Dr. Rao");
        Doctor mehta = new Doctor("Dr. Mehta");
        Patient asha = new Patient("Asha");
        Patient vikram = new Patient("Vikram");

        Clinic clinic = new Clinic();
        clinic.book(rao, asha, "10:00");
        clinic.book(rao, vikram, "11:00");
        clinic.book(mehta, asha, "15:00");
        clinic.book(rao, asha, "16:00"); // follow-up visit

        System.out.println(rao.name() + " sees: "
            + rao.patients().stream().map(Patient::name).collect(Collectors.toList()));
        System.out.println(asha.name() + " sees: "
            + asha.doctors().stream().map(Doctor::name).collect(Collectors.toList()));
        System.out.println(vikram.name() + " sees: "
            + vikram.doctors().stream().map(Doctor::name).collect(Collectors.toList()));
    }
}
```

```output
Dr. Rao sees: [Asha, Vikram]
Asha sees: [Dr. Rao, Dr. Mehta]
Vikram sees: [Dr. Rao]
```

Key choices in this version:

- `Appointment` is the association class. It holds the two ends and the data that belongs to the link.
- The association is bidirectional because both queries are real requirements. If only doctors needed to list patients, we would drop the list in `Patient`.
- Only `Clinic.book` creates links, so both sides are always updated together. Spreading `addAppointment` calls around the codebase is how bidirectional associations drift out of sync.
- `distinct()` handles the follow-up visit, so Asha appears once in Dr. Rao's list even with two appointments.

> **Watch out:** `addAppointment` is package-private here, which in a single file means any class can still call it. In a real codebase, put `Doctor`, `Patient`, `Appointment` and `Clinic` in one package and keep the mutators package-private, so the only public way to link them is `Clinic.book`.

In a relational database the same idea becomes a foreign key (many-to-one) or a join table (many-to-many); an association class such as `Appointment` is simply a join table with extra columns like `slot`. Whatever loads these rows into objects, whether a hand-written JDBC repository or an ORM, the same consistency concern applies: it is your code's job to update both sides of a bidirectional link in memory.

## Diagram

```mermaid
classDiagram
    class Doctor {
        -name String
        +name() String
        +addAppointment(a)
        +patients() List
    }
    class Patient {
        -name String
        +name() String
        +addAppointment(a)
        +doctors() List
    }
    class Appointment {
        -doctor Doctor
        -patient Patient
        -slot String
        +doctor() Doctor
        +patient() Patient
        +slot() String
    }
    class Clinic {
        +book(d, p, slot) Appointment
    }
    Doctor "1" -- "*" Appointment : has
    Patient "1" -- "*" Appointment : has
    Clinic ..> Appointment : creates
    Clinic ..> Doctor : links
    Clinic ..> Patient : links
```

Doctor and Patient are associated through the Appointment association class, one doctor or patient to many appointments, while Clinic only uses them briefly to create links (dependencies).

## When to use it and when not to

| Use association when | Prefer something else when |
|---|---|
| One object needs to reach another repeatedly over its lifetime | The other object is needed for a single method call only: use a dependency (pass it as a parameter) |
| Both objects have independent lifecycles | The part makes no sense without the whole: use composition |
| The link itself is a domain concept with data (appointment, enrollment, booking) | You only need an ID to look the object up later, for example across service boundaries |

Trade-offs to mention:

- Every association is coupling. A class with ten associated classes is hard to test, hard to construct and drags its whole graph into memory.
- Bidirectional links double the bookkeeping. In the clinic, both queries were real, so the cost was worth one coordinating method; without the patient query, it would not be.
- Holding object references works inside one process. Across services or aggregates, hold an ID instead and fetch on demand.

## Real-world usage

- **Relational schemas behind JDBC code:** a many-to-one association is a foreign key column and a many-to-many association is a join table; an association class like `Appointment` becomes a join table with its own columns and usually its own primary key.
- **Hibernate's guidance on bidirectional links:** its user guide recommends helper methods such as `addPhone`/`removePhone` that update both sides, the same idea as `Clinic.book`.
- **Jackson `@JsonManagedReference` and `@JsonBackReference`:** annotations that let a bidirectional association be serialised without infinite recursion.
- **`java.util.logging.Logger.getParent()`:** each logger holds an association to a parent logger with an independent lifecycle, a reflexive association in the JDK.

## In an LLD interview

- **Library management:** `Member` and `BookCopy` are associated through a `Loan` association class that carries issue date, due date and fine.
- **Hotel booking:** `Guest` and `Room` are linked through `Reservation`, which holds the date range; whether `Room` keeps a list of reservations (bidirectional) depends on whether availability is queried from the room.
- **Cab booking:** `Trip` holds associations to one `Rider` and one `Driver` (multiplicity 1 each), while drivers and riders hold trip IDs or are queried through a repository rather than keeping full lists.

**What to say:** "Doctor and patient have independent lifecycles, so this is a plain association, not aggregation or composition. It is many-to-many and the link has its own data, the slot, so I will make `Appointment` an association class. I will keep it unidirectional unless both navigation paths are real use cases; here they are, so one method in `Clinic` will update both sides together."

**Red flags interviewers notice:**

- Lines on the class diagram with no multiplicity at either end.
- Link data such as a booking date placed on one of the two ends.
- Every association made bidirectional with nothing keeping the sides in sync.
- Diamonds (aggregation or composition) drawn for links with no whole-part meaning.

## Common mistakes

- **Bidirectional "just in case".** Fix: start unidirectional and add the reverse only for a real query.
- **Storing copies of data** (names, emails) instead of references or IDs, so updates never propagate. Fix: hold a reference within a module, an ID across boundaries.
- **Putting link data on one end**, such as a `slot` field on `Patient`. Fix: promote the link to an association class.
- **Drawing diamonds for plain association.** Fix: use a plain line unless there is a genuine whole-part reading.
- **Exposing internal lists** (`doctor.appointments.add(...)`). Fix: one coordinating method maintains both ends and getters return read-only views.
- **Omitting multiplicity.** Fix: write 1, 0..1, * or 1..* at both ends of every line.

## Interview questions

**Q: What is the difference between association and dependency?**
Association is structural and long-lived: the class keeps a reference, usually in a field. Dependency is temporary: a class uses another one inside a method, through a parameter, local variable or static call, and forgets it afterward. If the reference survives between method calls, it is an association.

**Q: When would you choose a unidirectional association over a bidirectional one?**
Whenever only one side needs to navigate to the other, which is most of the time. Unidirectional links are simpler, have no synchronisation problem, and reduce coupling. Add the reverse direction only when a concrete query needs it and a repository lookup would be too slow or awkward.

**Q: How do you model a many-to-many association with extra data?**
Promote the link to its own class, an association class. Student and Course become linked through Enrollment, which holds the grade and semester. Each end has a one-to-many association with the link class, which also maps naturally to a join table in a database.

**Q: How do you keep a bidirectional association consistent?**
Route all link creation and removal through one method that updates both sides, and do not expose the internal collections as mutable. Some designs make one side the owner and have the other side's mutators delegate to it. Tests that check both directions after each change catch drift early.

**Q: Is association the same as aggregation?**
Aggregation is a special kind of association that adds a whole-part meaning: a team has players, a playlist has songs. Plain association has no whole-part reading; a doctor is not "made of" patients. In code they can look identical, so the difference is mostly about the meaning you communicate.

**Q: Should an association hold an object reference or an ID?**
Within one module or aggregate, an object reference is fine and convenient. Across aggregates, services, or anything persisted separately, holding an ID avoids loading huge object graphs and keeps boundaries clear. Domain-driven design recommends referencing other aggregates by identity for this reason.

**Q: How does multiplicity show up in Java code?**
A `1` end is usually a required constructor parameter stored in a final field, `0..1` is a nullable field or an `Optional` getter, and `*` is a collection. Getting this right in the constructor signature enforces the multiplicity instead of just documenting it.

**Q: Follow-up: you print a `Doctor` and get a `StackOverflowError`. What happened?**
Bidirectional associations create cycles: `Doctor` refers to appointments that refer back to the doctor. If `toString`, `equals` or `hashCode` follow references on both sides (as IDE-generated versions that include every field do), they recurse forever. Base them on identity or IDs, or exclude one direction.

**Q: Follow-up: an appointment is cancelled. What must happen to the association?**
The link must be removed from both ends in one operation, for example `Clinic.cancel(appointment)` removing it from the doctor's and the patient's lists. Better still, keep the appointment with a `CANCELLED` status if history matters, since the association class is a domain record, not just a pointer.

## Practice

Model course enrollment for a university. A `Student` can enrol in many `Course`s and a course has many students. Each enrollment records a semester and, later, a grade. A course has a capacity, a student cannot enrol twice in the same course, and dropping a course must remove the link from both sides. Write the classes and a `main()` showing enrolment, a duplicate rejected, a full course rejected, a drop, and both navigation directions.

**Hint:** Make `Enrollment` the association class and let a `Registrar` be the only class that creates or removes it.

<details>
<summary>Show solution</summary>

`Enrollment` carries the link data (semester, grade). `Registrar` checks the rules and updates both ends together, so the student's and course's views can never disagree.

```java
import java.util.*;
import java.util.stream.*;

class Enrollment {
    final Student student; final Course course; final String semester;
    private String grade = "-";
    Enrollment(Student s, Course c, String semester) { student = s; course = c; this.semester = semester; }
    void grade(String g) { grade = g; }
    public String toString() { return student.name + " in " + course.code + " (" + semester + ", grade " + grade + ")"; }
}

class Student {
    final String name;
    private final List<Enrollment> enrollments = new ArrayList<>();
    Student(String name) { this.name = name; }
    void link(Enrollment e) { enrollments.add(e); }          // called only by Registrar
    void unlink(Enrollment e) { enrollments.remove(e); }
    Optional<Enrollment> enrollmentIn(Course c) { return enrollments.stream().filter(e -> e.course == c).findFirst(); }
    List<String> courses() { return enrollments.stream().map(e -> e.course.code).collect(Collectors.toList()); }
}

class Course {
    final String code; final int capacity;
    private final List<Enrollment> enrollments = new ArrayList<>();
    Course(String code, int capacity) { this.code = code; this.capacity = capacity; }
    void link(Enrollment e) { enrollments.add(e); }          // called only by Registrar
    void unlink(Enrollment e) { enrollments.remove(e); }
    boolean isFull() { return enrollments.size() >= capacity; }
    List<String> students() { return enrollments.stream().map(e -> e.student.name).collect(Collectors.toList()); }
}

class Registrar {
    Enrollment enrol(Student s, Course c, String semester) {
        if (s.enrollmentIn(c).isPresent()) throw new IllegalStateException(s.name + " already in " + c.code);
        if (c.isFull()) throw new IllegalStateException(c.code + " is full");
        Enrollment e = new Enrollment(s, c, semester);
        s.link(e);
        c.link(e);
        return e;
    }
    void drop(Student s, Course c) {
        Enrollment e = s.enrollmentIn(c)
            .orElseThrow(() -> new IllegalStateException(s.name + " not in " + c.code));
        s.unlink(e);
        c.unlink(e);
    }
}

public class Main {
    static void attempt(Runnable r) {
        try { r.run(); } catch (IllegalStateException e) { System.out.println("Rejected: " + e.getMessage()); }
    }
    public static void main(String[] args) {
        Registrar reg = new Registrar();
        Student ira = new Student("Ira"), joel = new Student("Joel"), kavya = new Student("Kavya");
        Course algo = new Course("CS201", 2), db = new Course("CS305", 30);

        Enrollment e1 = reg.enrol(ira, algo, "2026-S1");
        reg.enrol(joel, algo, "2026-S1");
        reg.enrol(ira, db, "2026-S1");
        attempt(() -> reg.enrol(ira, algo, "2026-S1"));
        attempt(() -> reg.enrol(kavya, algo, "2026-S1"));

        e1.grade("A");
        System.out.println(e1);
        reg.drop(joel, algo);
        reg.enrol(kavya, algo, "2026-S1");
        System.out.println("CS201 students: " + algo.students());
        System.out.println("Ira's courses: " + ira.courses() + ", Joel's courses: " + joel.courses());
    }
}
```

```output
Rejected: Ira already in CS201
Rejected: CS201 is full
Ira in CS201 (2026-S1, grade A)
CS201 students: [Ira, Kavya]
Ira's courses: [CS201, CS305], Joel's courses: []
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Meaning | Long-lived "knows about" link, independent lifecycles |
| Code shape | A field holding a reference or a collection of references |
| Direction | Prefer unidirectional; bidirectional only when both queries exist |
| Multiplicity | Always state it: 1, 0..1, *, 1..*; enforce it in constructors |
| Link with data | Make it an association class (Appointment, Enrollment) |
| Consistency | One method updates both ends of a bidirectional link |
| Cycles | Keep `toString`, `equals`, `hashCode` from following both directions |
| UML | Plain solid line, optional arrowhead for direction |

## Quiz

```quiz
[
  {"q": "A Doctor class keeps a List<Patient> field, and patients exist even if the doctor leaves. Which relationship is this?", "options": ["Composition", "Association", "Realization", "Dependency"], "answer": 1, "why": "A long-lived reference between objects with independent lifecycles is association."},
  {"q": "Where should the time slot of a doctor-patient visit live?", "options": ["In Doctor", "In Patient", "In a static map", "In an Appointment association class"], "answer": 3, "why": "Data that describes the link itself belongs in an association class that references both ends."},
  {"q": "What is the main risk of a bidirectional association?", "options": ["The two sides can get out of sync", "It cannot be drawn in UML", "Java forbids circular references", "It forces composition"], "answer": 0, "why": "Both ends hold references, so forgetting to update one side leaves the model inconsistent."},
  {"q": "An association end has multiplicity 0..1. What is the most natural Java representation?", "options": ["A List that is always empty", "A required final constructor parameter", "A nullable field or an Optional-returning getter", "A static field"], "answer": 2, "why": "Zero or one means the reference may be absent, which is a nullable field or an Optional."},
  {"q": "Two objects reference each other in a cycle, and each toString() prints all of its fields. You call toString(). What happens?", "options": ["It prints both objects once", "The compiler rejects the cycle", "It prints null", "It recurses until a StackOverflowError"], "answer": 3, "why": "Each toString calls the other's, so the mutual references recurse without end."}
]
```
