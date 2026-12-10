---
title: Design a Library Management System
importance: Medium
minutes: 27
summary: A library system that separates a Book from its physical copies, enforces borrowing limits and fine blocks, queues reservations that turn a returned copy into a hold, computes fines through a strategy on an injected clock, and searches by title or author.
---

> **In one line:** A library system tests whether you separate the title from the copy: search and the reservation queue work on the `Book`, while loans, holds and status work on the `BookItem`, and the only contended operation is "this copy goes to this member", which must be atomic together with the member's loan limit.

> **Analogy:** A library card catalogue lists one card per title, but the shelves hold several physical copies with their own barcodes. The desk stamps a due date on one copy, not on the title. When you ask for a title that is all out, the librarian writes your name in a reservation book, and the next copy that comes back goes onto the hold shelf with your name on a slip. Where the analogy breaks: at a real desk only one librarian handles a copy at a time, while an online system can get two "borrow" clicks for the last copy in the same millisecond.

"Design a library management system. Members can search for books, borrow and return them, and reserve books that are checked out. There are limits and fines." The shape of the problem is **catalogue plus inventory plus rules**. The catalogue is read-heavy and needs a good index; the inventory is a set of copies whose status changes on every checkout and return; the rules (how many books, for how long, how much per late day) vary between libraries, so they belong in data and strategies, not scattered `if` statements.

## Requirements

### Clarifying questions

1. **Does the system track titles or physical copies?** Both: a `Book` (ISBN, title, author) has one or more `BookItem` copies with barcodes. Loans are per copy.
2. **Are there member types?** Yes: students may hold 2 books for 14 days, faculty 5 books for 28 days. Assume the type fixes both numbers.
3. **How are fines calculated?** A fixed amount per late day (Rs 10), no grace period, capped at Rs 200 per loan. Assume the policy may change, so it is pluggable.
4. **Do unpaid fines block borrowing?** Yes, at Rs 50 or more. Returns are always allowed.
5. **How do reservations work?** A member can reserve a title only when no copy is on the shelf. When a copy comes back, it goes on hold for the first member in that title's queue for 3 days.
6. **Can a member reserve a title they already have?** No. Nor can they queue twice for the same title.
7. **What can be searched?** Title and author, case-insensitive, by whole words; multiple words must all match.
8. **How is money stored?** As `long` paise, never `double`.
9. **Concurrency?** Several desks and an online portal. Two members can try to borrow the last copy at once; one member can borrow from two desks at once.

> **Interview tip:** Draw `Book` and `BookItem` as separate boxes in the first five minutes. Interviewers use this problem to see whether you distinguish a description from an instance, and everything else (holds, search, loan limits) falls into place once you do.

### Functional

- Add books, copies and members; search the catalogue by title or author.
- Check out a copy if it is available, or on hold for this member.
- Refuse checkout when the member is at their loan limit or owes Rs 50 or more.
- Return a copy, compute the fine, and either shelve it or put it on hold for the next reserver and notify them.
- Reserve a title that has no copy on the shelf; reject duplicates.
- Pay fines.

### Non-functional

- **Correctness under concurrency:** a copy is never lent twice; a member never exceeds their limit.
- **Determinism:** dates come from an injected `Clock`, so fines and due dates are testable.
- **Exact money:** fines in integer paise.
- **Extensibility:** new fine rules, new member types and new notification channels without editing the checkout flow.
- **Search speed:** lookups by word should not scan every book.

### Out of scope

Acquisitions, inter-library loans, e-books, lost and damaged book processing (beyond the `LOST` status), payments through a gateway, authentication, and a persistent store. Hold expiry is described but not implemented in the main program.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Book` | Immutable title-level record: ISBN, title, author; also the lock for its copies and hold queue | fields only |
| `BookItem` | One physical copy: barcode, status, who it is held for | fields only |
| `ItemStatus` | `AVAILABLE`, `LOANED`, `ON_HOLD`, `LOST` | |
| `Catalog` | Inverted word index for title and author search | `add`, `searchTitle`, `searchAuthor` |
| `Member` | Identity, membership type, active loans, fines owed | fields only |
| `MembershipType` | Enum carrying the loan limit and loan period per type | `maxLoans`, `loanDays` |
| `Loan` | Immutable record of one copy lent to one member, with due date | fields only |
| `FinePolicy` | Strategy interface: fine for a loan returned on a date | `fine` |
| `PerDayFinePolicy` | Per-day rate with grace days and a cap | `fine` |
| `HoldListener` | Observer: told when a returned copy is on hold for a member | `holdReady` |
| `Library` | Facade: owns the maps, enforces rules and lock order | `checkout`, `returnItem`, `reserve`, `payFine` |

**Relationships.** `Library` **composes** the `Catalog`, the hold queues and the `BookItem` copies it creates in `addCopy`, none of which have a life outside it, and **aggregates** the books and members registered from outside. A `BookItem` has an **association** with its `Book` (many copies, one title). A `Loan` associates one `BookItem` and one `Member`; the member's list of active loans is an aggregation of those loans. `PerDayFinePolicy` **realizes** `FinePolicy`, injected into `Library` through its constructor ([Dependency Inversion](#dependency-inversion-principle-dip)). `MembershipType` is an enum whose constants carry data, so adding a type is one line. See [Value Objects vs Entities](#value-objects-vs-entities) for why `Book` and `Loan` are immutable and `BookItem` is not.

## Class diagram

```mermaid
classDiagram
    class Library {
        -Clock clock
        -FinePolicy finePolicy
        -Catalog catalog
        -Map holdQueues
        -Map loansByBarcode
        +checkout(String memberId, String barcode) String
        +returnItem(String barcode) String
        +reserve(String memberId, String isbn) String
        +payFine(String memberId, long amount) String
    }
    class Catalog {
        -Map byTitleWord
        -Map byAuthorWord
        +add(Book b)
        +searchTitle(String query) List
        +searchAuthor(String query) List
    }
    class Book {
        +String isbn
        +String title
        +String author
    }
    class BookItem {
        +String barcode
        +ItemStatus status
        +String heldFor
    }
    class ItemStatus {
        <<enumeration>>
        AVAILABLE
        LOANED
        ON_HOLD
        LOST
    }
    class Member {
        +String id
        +List activeLoans
        +long finesOwed
    }
    class MembershipType {
        <<enumeration>>
        STUDENT
        FACULTY
        +int maxLoans
        +int loanDays
    }
    class Loan {
        +LocalDate borrowedOn
        +LocalDate dueOn
    }
    class FinePolicy {
        <<interface>>
        +fine(Loan loan, LocalDate returnedOn) long
    }
    class PerDayFinePolicy {
        -long perDay
        -int graceDays
        -long cap
    }
    class HoldListener {
        <<interface>>
        +holdReady(String memberId, BookItem item, LocalDate pickUpBy)
    }
    Library *-- Catalog
    Library o-- Book
    Library o-- BookItem
    Library o-- Member
    Library --> FinePolicy
    Library --> HoldListener : notifies
    FinePolicy <|.. PerDayFinePolicy
    BookItem --> Book
    BookItem --> ItemStatus
    Member --> MembershipType
    Member o-- Loan
    Loan --> BookItem
    Loan --> Member
```

## Patterns and why

**Strategy, in `FinePolicy` and `PerDayFinePolicy`.** Fine rules vary most between libraries: per day, after a grace period, tiered, capped. `returnItem` asks the policy for a number, so a new rule is a new class passed to the constructor (**Open/Closed Principle**), and the policy is a pure function of a loan and a date, trivial to unit test. See [Strategy](#strategy).

**Observer, in `HoldListener`.** When a returned copy goes on hold, the member must be told, by email today, by SMS or app push tomorrow. `Library` publishes `holdReady(member, item, pickUpBy)` and does not know the channel; `main` registers a lambda. The listener is called after the locks are released, so a slow email server cannot block the desk. See [Observer](#observer).

**Data-carrying enum, in `MembershipType`.** Loan limit and loan period live on the enum constant, not in a `switch` in the service. Adding a "staff" type is one constant. When types need behaviour rather than numbers (say, faculty fines waived), move that into a strategy chosen per type.

**Facade, in `Library`.** Desks and the portal call four methods. The lock order and the sequence of checks live in one place.

**Deliberately not used: a State pattern for `BookItem`.** A copy has four statuses with simple transitions; a class per status would add four classes whose methods mostly refuse. An enum plus one check in `checkout` and `returnItem` is clearer. If statuses grew behaviour (lost-book charges, repair workflows), State would start to pay. Compare with [State](#state).

> **Key insight:** Holds are attached to a title, not a copy. The member reserved "Effective Java", so whichever copy comes back first goes on hold for them. Attaching reservations to a specific barcode makes members wait for one copy while another sits on the shelf.

## Key flow

```mermaid
sequenceDiagram
    actor Riya
    participant Lib as Library
    participant M as Member
    participant B as Book
    participant FP as FinePolicy
    participant HL as HoldListener
    Riya->>Lib: returnItem("EJ-1")
    Lib->>M: lock riya
    Lib->>B: lock Effective Java
    Lib->>FP: fine(loan, 22 March)
    FP-->>Lib: 6000 paise
    Lib->>M: finesOwed += 6000, remove loan
    Lib->>B: poll hold queue, karan
    Lib->>Lib: EJ-1 status ON_HOLD for karan
    Lib->>HL: holdReady(karan, EJ-1, 25 March)
    Lib-->>Riya: returned, fine Rs 60.00
```

The return locks the borrowing member first and then the title, the same order checkout uses. Inside the critical section it removes the loan record (with a conditional `remove(barcode, loan)`, so a duplicate return cannot succeed twice), asks the fine policy, and polls the title's hold queue. If someone is waiting, the copy becomes `ON_HOLD` for them instead of `AVAILABLE`, so nobody at another desk can grab it. The notification goes out after both locks are released.

## Code

One file, the whole design. The scenario searches the catalogue, fills a student's loan limit, refuses a reservation for a title already held and for a title on the shelf, rejects a duplicate reservation, returns a late copy that turns into a hold, rejects a double return, blocks a member with fines, shows the hold protecting a copy from another member, and lets the reserver collect it.

```java
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

// ---- Catalogue ----
final class Book {
    final String isbn, title, author;
    Book(String isbn, String title, String author) { this.isbn = isbn; this.title = title; this.author = author; }
    public String toString() { return "'" + title + "'"; }
}

enum ItemStatus { AVAILABLE, LOANED, ON_HOLD, LOST }

class BookItem {
    final String barcode;
    final Book book;
    ItemStatus status = ItemStatus.AVAILABLE;   // guarded by the Book's monitor (one lock per title)
    String heldFor;                             // member id while ON_HOLD
    BookItem(String barcode, Book book) { this.barcode = barcode; this.book = book; }
}

class Catalog {
    private final Map<String, Set<Book>> byTitleWord = new HashMap<>();
    private final Map<String, Set<Book>> byAuthorWord = new HashMap<>();

    void add(Book b) { index(byTitleWord, b.title, b); index(byAuthorWord, b.author, b); }
    List<Book> searchTitle(String query) { return search(byTitleWord, query); }
    List<Book> searchAuthor(String query) { return search(byAuthorWord, query); }

    private static void index(Map<String, Set<Book>> idx, String text, Book b) {
        for (String w : words(text)) idx.computeIfAbsent(w, k -> new LinkedHashSet<>()).add(b);
    }
    // Every query word must match (AND); results keep insertion order.
    private static List<Book> search(Map<String, Set<Book>> idx, String query) {
        Set<Book> result = null;
        for (String w : words(query)) {
            Set<Book> hits = idx.getOrDefault(w, Collections.<Book>emptySet());
            if (result == null) result = new LinkedHashSet<>(hits); else result.retainAll(hits);
        }
        return result == null ? Collections.<Book>emptyList() : new ArrayList<>(result);
    }
    private static List<String> words(String text) {
        List<String> out = new ArrayList<>();
        for (String w : text.toLowerCase().split("[^a-z0-9]+")) if (!w.isEmpty()) out.add(w);
        return out;
    }
}

// ---- Members and loans ----
enum MembershipType {
    STUDENT(2, 14), FACULTY(5, 28);
    final int maxLoans, loanDays;
    MembershipType(int maxLoans, int loanDays) { this.maxLoans = maxLoans; this.loanDays = loanDays; }
}

class Member {
    final String id;
    final MembershipType type;
    final List<Loan> activeLoans = new ArrayList<>();   // guarded by this member's monitor
    long finesOwed;                                     // paise
    Member(String id, MembershipType type) { this.id = id; this.type = type; }
}

final class Loan {
    final BookItem item; final Member member; final LocalDate borrowedOn, dueOn;
    Loan(BookItem item, Member member, LocalDate borrowedOn) {
        this.item = item; this.member = member; this.borrowedOn = borrowedOn;
        this.dueOn = borrowedOn.plusDays(member.type.loanDays);
    }
}

// ---- Strategies and observers ----
interface FinePolicy { long fine(Loan loan, LocalDate returnedOn); }   // paise

class PerDayFinePolicy implements FinePolicy {
    private final long perDay, cap; private final int graceDays;
    PerDayFinePolicy(long perDay, int graceDays, long cap) { this.perDay = perDay; this.graceDays = graceDays; this.cap = cap; }
    public long fine(Loan loan, LocalDate returnedOn) {
        long late = ChronoUnit.DAYS.between(loan.dueOn, returnedOn) - graceDays;
        return late <= 0 ? 0 : Math.min(cap, late * perDay);
    }
}

interface HoldListener { void holdReady(String memberId, BookItem item, LocalDate pickUpBy); }

// ---- Facade ----
class Library {
    static final long BLOCK_AT_FINES = 5000;   // Rs 50.00
    static final int HOLD_DAYS = 3;
    private final Clock clock;
    private final FinePolicy finePolicy;
    private final Catalog catalog = new Catalog();
    private final Map<String, Book> books = new HashMap<>();
    private final Map<String, List<BookItem>> copies = new HashMap<>();   // isbn -> copies
    private final Map<String, BookItem> items = new HashMap<>();
    private final Map<String, Member> members = new HashMap<>();
    private final Map<String, Loan> loansByBarcode = new ConcurrentHashMap<>();
    private final Map<String, Deque<String>> holdQueues = new HashMap<>(); // isbn -> queue, guarded by the Book
    private final List<HoldListener> listeners = new ArrayList<>();

    Library(Clock clock, FinePolicy finePolicy) { this.clock = clock; this.finePolicy = finePolicy; }
    private LocalDate today() { return LocalDate.now(clock); }

    void addBook(Book b) { books.put(b.isbn, b); catalog.add(b); holdQueues.put(b.isbn, new ArrayDeque<>()); }
    void addCopy(String barcode, String isbn) {
        BookItem it = new BookItem(barcode, books.get(isbn));
        items.put(barcode, it);
        copies.computeIfAbsent(isbn, k -> new ArrayList<>()).add(it);
    }
    void addMember(Member m) { members.put(m.id, m); }
    void onHoldReady(HoldListener l) { listeners.add(l); }
    Catalog catalog() { return catalog; }

    // Lock order: member, then book (which guards its copies and its hold queue).
    String checkout(String memberId, String barcode) {
        Member m = members.get(memberId);
        BookItem it = items.get(barcode);
        if (it == null) return "no such item " + barcode;
        synchronized (m) {
            if (m.finesOwed >= BLOCK_AT_FINES) return "blocked: fines " + rupees(m.finesOwed);
            if (m.activeLoans.size() >= m.type.maxLoans) return "limit of " + m.type.maxLoans + " loans reached";
            synchronized (it.book) {
                boolean heldForMe = it.status == ItemStatus.ON_HOLD && memberId.equals(it.heldFor);
                if (it.status != ItemStatus.AVAILABLE && !heldForMe)
                    return barcode + " is " + it.status + (it.heldFor != null ? " for " + it.heldFor : "");
                it.status = ItemStatus.LOANED;
                it.heldFor = null;
                Loan loan = new Loan(it, m, today());
                m.activeLoans.add(loan);
                loansByBarcode.put(barcode, loan);
                return "loaned " + it.book + " due " + loan.dueOn;
            }
        }
    }

    String returnItem(String barcode) {
        Loan loan = loansByBarcode.get(barcode);
        if (loan == null) return barcode + " is not on loan";
        Member m = loan.member;
        BookItem it = loan.item;
        String nextHolder;
        long fine;
        synchronized (m) {
            synchronized (it.book) {
                if (!loansByBarcode.remove(barcode, loan)) return barcode + " is not on loan";
                fine = finePolicy.fine(loan, today());
                m.finesOwed += fine;
                m.activeLoans.remove(loan);
                nextHolder = holdQueues.get(it.book.isbn).pollFirst();
                it.status = nextHolder == null ? ItemStatus.AVAILABLE : ItemStatus.ON_HOLD;
                it.heldFor = nextHolder;
            }
        }
        if (nextHolder != null)
            for (HoldListener l : listeners) l.holdReady(nextHolder, it, today().plusDays(HOLD_DAYS));
        return "returned " + it.book + (fine > 0 ? ", fine " + rupees(fine) : ", on time");
    }

    String reserve(String memberId, String isbn) {
        Book book = books.get(isbn);
        synchronized (book) {
            for (BookItem it : copies.get(isbn)) {
                if (it.status == ItemStatus.AVAILABLE) return "a copy is on the shelf, borrow it instead";
                Loan l = loansByBarcode.get(it.barcode);
                if (l != null && l.member.id.equals(memberId)) return "you already have a copy";
            }
            Deque<String> q = holdQueues.get(isbn);
            if (q.contains(memberId)) return "already in the queue";
            q.addLast(memberId);
            return "reserved " + book + ", position " + q.size();
        }
    }

    String payFine(String memberId, long amount) {
        Member m = members.get(memberId);
        synchronized (m) {
            m.finesOwed = Math.max(0, m.finesOwed - amount);
            return "paid " + rupees(amount) + ", owed " + rupees(m.finesOwed);
        }
    }

    static String rupees(long paise) { return String.format("Rs %d.%02d", paise / 100, paise % 100); }
}

class MutableClock extends Clock {
    private Instant now;
    MutableClock(Instant start) { now = start; }
    void advanceDays(int d) { now = now.plus(Duration.ofDays(d)); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

public class Main {
    static void say(String who, String what, String result) { System.out.println(who + " " + what + ": " + result); }

    public static void main(String[] args) {
        MutableClock clock = new MutableClock(Instant.parse("2026-03-02T10:00:00Z"));
        Library lib = new Library(clock, new PerDayFinePolicy(1000, 0, 20000));   // Rs 10/day, cap Rs 200
        lib.addBook(new Book("111", "Clean Code", "Robert C. Martin"));
        lib.addBook(new Book("222", "Effective Java", "Joshua Bloch"));
        lib.addBook(new Book("333", "Java Concurrency in Practice", "Brian Goetz"));
        lib.addBook(new Book("444", "Refactoring", "Martin Fowler"));
        lib.addCopy("CC-1", "111"); lib.addCopy("CC-2", "111");
        lib.addCopy("EJ-1", "222"); lib.addCopy("JC-1", "333"); lib.addCopy("RF-1", "444");
        lib.addMember(new Member("riya", MembershipType.STUDENT));
        lib.addMember(new Member("arun", MembershipType.FACULTY));
        lib.addMember(new Member("karan", MembershipType.STUDENT));
        lib.onHoldReady((member, item, by) ->
            System.out.println("  notify " + member + ": " + item.book + " (" + item.barcode + ") held until " + by));

        System.out.println("search title 'java': " + lib.catalog().searchTitle("java"));
        System.out.println("search author 'martin': " + lib.catalog().searchAuthor("martin"));
        System.out.println("search title 'java practice': " + lib.catalog().searchTitle("java practice"));

        System.out.println("-- 2 March");
        say("riya", "borrows EJ-1", lib.checkout("riya", "EJ-1"));
        say("riya", "borrows CC-1", lib.checkout("riya", "CC-1"));
        say("riya", "borrows JC-1", lib.checkout("riya", "JC-1"));
        say("arun", "borrows CC-2", lib.checkout("arun", "CC-2"));
        say("arun", "reserves Clean Code", lib.reserve("arun", "111"));
        say("karan", "borrows EJ-1", lib.checkout("karan", "EJ-1"));
        say("karan", "reserves Effective Java", lib.reserve("karan", "222"));
        say("karan", "reserves Effective Java", lib.reserve("karan", "222"));
        say("karan", "reserves Refactoring", lib.reserve("karan", "444"));

        clock.advanceDays(20);
        System.out.println("-- 22 March");
        say("riya", "returns EJ-1", lib.returnItem("EJ-1"));
        say("riya", "returns EJ-1", lib.returnItem("EJ-1"));
        say("riya", "borrows JC-1", lib.checkout("riya", "JC-1"));
        say("riya", "pays", lib.payFine("riya", 6000));
        say("riya", "borrows EJ-1", lib.checkout("riya", "EJ-1"));
        say("riya", "borrows JC-1", lib.checkout("riya", "JC-1"));
        say("karan", "borrows EJ-1", lib.checkout("karan", "EJ-1"));
        say("arun", "returns CC-2", lib.returnItem("CC-2"));
    }
}
```

```output
search title 'java': ['Effective Java', 'Java Concurrency in Practice']
search author 'martin': ['Clean Code', 'Refactoring']
search title 'java practice': ['Java Concurrency in Practice']
-- 2 March
riya borrows EJ-1: loaned 'Effective Java' due 2026-03-16
riya borrows CC-1: loaned 'Clean Code' due 2026-03-16
riya borrows JC-1: limit of 2 loans reached
arun borrows CC-2: loaned 'Clean Code' due 2026-03-30
arun reserves Clean Code: you already have a copy
karan borrows EJ-1: EJ-1 is LOANED
karan reserves Effective Java: reserved 'Effective Java', position 1
karan reserves Effective Java: already in the queue
karan reserves Refactoring: a copy is on the shelf, borrow it instead
-- 22 March
  notify karan: 'Effective Java' (EJ-1) held until 2026-03-25
riya returns EJ-1: returned 'Effective Java', fine Rs 60.00
riya returns EJ-1: EJ-1 is not on loan
riya borrows JC-1: blocked: fines Rs 60.00
riya pays: paid Rs 60.00, owed Rs 0.00
riya borrows EJ-1: EJ-1 is ON_HOLD for karan
riya borrows JC-1: loaned 'Java Concurrency in Practice' due 2026-04-05
karan borrows EJ-1: loaned 'Effective Java' due 2026-04-05
arun returns CC-2: returned 'Clean Code', on time
```

Riya's copy of Effective Java was due on 16 March and came back on 22 March: six days at Rs 10 is Rs 60, over the Rs 50 block, so her next checkout is refused until she pays. The returned copy did not go back on the shelf; it went on hold for Karan, which is why Riya, now clear of fines, still cannot take it. Arun is faculty, so his Clean Code was due on 30 March and his return is on time.

> **Watch out:** "A copy is on the shelf" and "this member already has a copy" are both checked under the title's lock in `reserve`. If you check availability without the lock, a copy can be returned between your check and your enqueue, and the member waits in a queue for a book that is sitting on the shelf.

## Concurrency and edge cases

Two contention points matter. **The last copy:** two members click borrow at once. Finding a free copy and marking it loaned must be one atomic step. **One member, two desks:** a student at their limit minus one borrows at two desks at once; both see one free slot. The loan-limit check and adding the loan must also be one atomic step, for that member.

The main program uses one lock per member and one lock per title (the `Book` object guards its copies' status and its hold queue). Every path locks **member, then book**, which rules out deadlock between checkout and return. `reserve` takes only the book lock. The loan index is a `ConcurrentHashMap`, read without locks to find the loan for a barcode and then re-validated under the locks. A per-title lock is coarser than per-copy, but it lets the hold queue and the copies' statuses change together. See [Thread Safety](#thread-safety) and [Deadlock, Livelock, Starvation](#deadlock-livelock-starvation).

The demo races eight members for three copies of one title, then has one student with a limit of 3 try to borrow six different titles at the same moment.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class Title {
    final String name;
    private final boolean[] onLoan;   // one flag per copy, guarded by this Title
    Title(String name, int copies) { this.name = name; this.onLoan = new boolean[copies]; }
    // Find-a-free-copy and mark-it-loaned are one atomic step.
    synchronized int takeAnyCopy() {
        for (int i = 0; i < onLoan.length; i++) if (!onLoan[i]) { onLoan[i] = true; return i; }
        return -1;
    }
    synchronized int loanedCount() { int n = 0; for (boolean b : onLoan) if (b) n++; return n; }
}

class Member {
    final int maxLoans;
    private int loans;   // guarded by this Member
    Member(int maxLoans) { this.maxLoans = maxLoans; }
    // Lock order: member first, then title. The limit check and the loan are one atomic step.
    synchronized boolean borrow(Title t) {
        if (loans >= maxLoans) return false;
        if (t.takeAnyCopy() < 0) return false;
        loans++;
        return true;
    }
    synchronized int loans() { return loans; }
}

public class Main {
    static int race(List<Callable<Boolean>> tasks) throws InterruptedException {
        ExecutorService pool = Executors.newFixedThreadPool(tasks.size());
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger ok = new AtomicInteger();
        for (Callable<Boolean> t : tasks) pool.submit(() -> { start.await(); if (t.call()) ok.incrementAndGet(); return null; });
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        return ok.get();
    }

    public static void main(String[] args) throws InterruptedException {
        Title popular = new Title("Effective Java", 3);
        List<Callable<Boolean>> members = new ArrayList<>();
        for (int i = 0; i < 8; i++) { Member m = new Member(2); members.add(() -> m.borrow(popular)); }
        int got = race(members);
        System.out.println("8 members race for 3 copies of " + popular.name);
        System.out.println("  borrowed " + got + ", copies on loan " + popular.loanedCount() + "/3");

        Member student = new Member(3);
        List<Callable<Boolean>> tabs = new ArrayList<>();
        for (int i = 0; i < 6; i++) { Title t = new Title("Book " + i, 1); tabs.add(() -> student.borrow(t)); }
        int loans = race(tabs);
        System.out.println("1 student with a limit of 3 borrows 6 titles at once");
        System.out.println("  succeeded " + loans + ", loans held " + student.loans());
    }
}
```

```output
8 members race for 3 copies of Effective Java
  borrowed 3, copies on loan 3/3
1 student with a limit of 3 borrows 6 titles at once
  succeeded 3, loans held 3
```

Exactly three borrowers win the copies, and the student ends with exactly three loans. Both outcomes hold on every run because each check-then-act sits inside one monitor. Without the member lock, all six threads could read `loans == 0` and all succeed.

Edge cases to mention:

- **Return of a copy not on loan:** refused; the conditional remove on the loan index makes double returns harmless.
- **Reserve when a copy is on the shelf:** refused with "borrow it instead".
- **Reserve a title you already hold, or twice:** refused.
- **Checkout of a copy on hold for someone else:** refused with the holder's id; the holder can check it out.
- **Return on the due date:** zero fine; the policy counts days strictly after the due date.
- **Very late return:** the fine stops at the cap, so a lost-then-found book does not produce an absurd charge.
- **Fines at the threshold:** Rs 50.00 exactly blocks; returns and payments still work, so a member can always clear the block.
- **Hold not collected:** after 3 days the copy should pass to the next member in the queue or go back to the shelf; a daily job does this.
- **Member type changes while loans are open:** existing due dates stay; new limits apply to new loans.

## Follow-ups interviewers ask

**1. "Tiered fines: Rs 5 a day for the first week, Rs 20 a day after that."** A new `FinePolicy`; `Library` and `PerDayFinePolicy` do not change.

```java
class TieredFinePolicy implements FinePolicy {
    public long fine(Loan loan, LocalDate returnedOn) {
        long late = ChronoUnit.DAYS.between(loan.dueOn, returnedOn);
        if (late <= 0) return 0;
        long firstWeek = Math.min(late, 7);
        return firstWeek * 500 + (late - firstWeek) * 2000;   // paise
    }
}
```

**2. "Allow renewals."** A `renew` operation that extends the due date, refused when someone is waiting for the title, when the loan is overdue, or after two renewals. `Loan` gains a renewal count and a mutable due date. This is the Practice exercise.

**3. "Expire uncollected holds."** Store `holdUntil` on the copy, and run a daily job that, for each expired hold, polls the next member from the queue (re-holding and notifying) or shelves the copy. The job takes the same book lock as checkout, so the expiry and a last-minute pickup cannot both win.

**4. "Search by subject and publication year, with paging."** Add indexes to `Catalog`; for combined filters, compose predicates as a [Specification](#specification-pattern) over the smaller candidate set from the best index. Checkout and returns are untouched; the catalogue is a separate read model.

**5. "Notify by SMS as well as email."** Register a second `HoldListener`. The library does not change.

**6. "Several branches."** Each `BookItem` gets a home branch; reservations can say "any branch" or a specific one; a returned copy may need a transfer before it goes on hold. The hold queue stays per title, but promotion looks for the first member whose pickup branch matches, or schedules a transfer.

## Common mistakes

- **One class for title and copy.** Then you cannot have three copies of one book, or reservations cannot say "any copy". Fix: `Book` and `BookItem`.
- **Reservations on a specific copy.** Members wait for one copy while another is free. Fix: queue per title; the first returned copy goes on hold.
- **Fines as `double` rupees.** Rounding drift on sums. Fix: `long` paise.
- **`LocalDate.now()` inside the fine calculation.** Untestable. Fix: inject a `Clock` and pass dates to the policy.
- **Checking the loan limit and then adding the loan without a lock.** Two desks let a member exceed the limit. Fix: one member lock around check and add.
- **Returning a copy straight to `AVAILABLE` and notifying the reserver afterwards.** Someone else borrows it in between. Fix: decide `ON_HOLD` inside the same critical section as the return.
- **Linear scan for search.** Fine for 50 books, not for 500,000. Fix: an inverted index from word to books.

## Interview questions

**Q: Why separate `Book` from `BookItem`?**
A book is a description shared by every copy: ISBN, title, author. A book item is a physical thing with a barcode and a status that changes on every loan. Search and reservations work on the description, loans on the copy, and merging them forces either duplicated titles or a single copy per title.

**Q: How does a reservation turn into a hold?**
On return, inside the same critical section, the library polls the title's queue. If someone is waiting, the copy's status becomes `ON_HOLD` with their id and they are notified; otherwise it becomes `AVAILABLE`. Checkout then accepts an on-hold copy only from the member it is held for.

**Q: Where does the fine calculation live and why?**
In a `FinePolicy` strategy injected into the library. Fine rules vary between libraries and change over time, and keeping them in one pure function of loan and date means new rules are new classes and tests need no clock tricks beyond the date argument.

**Q: How do you stop a copy being lent twice?**
Checking the status and setting it to `LOANED` happen under one lock that guards that copy (here, the title's lock). A second request waits, then sees `LOANED` and is refused.

**Q: How do you stop a member exceeding the loan limit from two desks?**
The limit check and adding the loan happen under the member's lock. Because every path takes the member lock before the title lock, this second lock cannot create a deadlock with returns.

**Q: How is search implemented?**
An inverted index from lower-cased words to books, separately for titles and authors. A query intersects the sets for each word, so "java practice" finds only books with both words, and lookup cost depends on the matches, not the size of the catalogue.

**Q: Follow-up: a member does not collect a hold within three days. What happens?**
A daily job finds expired holds and, under the title's lock, gives the copy to the next member in the queue (status stays `ON_HOLD`, new holder, new notification) or puts it back on the shelf. The member who missed it can reserve again at the back of the queue.

**Q: Follow-up: how would you change the design to support multiple branches?**
Add a branch to `BookItem` and a pickup branch to each reservation. Availability becomes per branch, and a return may trigger a transfer instead of an immediate hold. The `Book`, the fine policy and the member rules are unchanged.

**Q: Follow-up: why does the hold notification fire after the locks are released?**
Notifications talk to slow external systems. Holding the title lock while an email server times out would block every desk trying to lend that title. The decision is made under the lock; the announcement is not part of it.

## Practice

Add loan renewals. A member may renew a loan at most twice. Each renewal sets the due date to today plus the loan period. Renewal is refused if the loan is already overdue (the member must return it and pay), or if anyone is waiting in the title's reservation queue. Use an injected clock and test all three refusals.

**Hint:** Put the checks in order from "the member must act" to "the library's policy": overdue first, then waiting members, then the renewal count; compute the new due date from `LocalDate.now(clock)`.

<details>
<summary>Show solution</summary>

The renewal desk keeps the hold queues so it can see who is waiting, and the loan carries its renewal count and a mutable due date. Overdue is checked first because it gives the member the most useful instruction; a long queue is the most common refusal in practice.

```java
import java.time.*;
import java.util.*;

class RenewableLoan {
    static final int MAX_RENEWALS = 2;
    final String barcode, isbn;
    final int loanDays;
    LocalDate dueOn;
    int renewals;
    RenewableLoan(String barcode, String isbn, LocalDate borrowedOn, int loanDays) {
        this.barcode = barcode; this.isbn = isbn; this.loanDays = loanDays;
        this.dueOn = borrowedOn.plusDays(loanDays);
    }
}

class RenewalDesk {
    private final Clock clock;
    private final Map<String, Deque<String>> holdQueues = new HashMap<>();   // isbn -> member ids
    RenewalDesk(Clock clock) { this.clock = clock; }

    synchronized void reserve(String isbn, String memberId) {
        holdQueues.computeIfAbsent(isbn, k -> new ArrayDeque<>()).addLast(memberId);
    }

    // Checks run cheapest and most specific first; the new due date counts from today, not from the old due date.
    synchronized String renew(RenewableLoan loan) {
        LocalDate today = LocalDate.now(clock);
        if (today.isAfter(loan.dueOn)) return "refused: overdue since " + loan.dueOn + ", return it and pay the fine";
        Deque<String> q = holdQueues.get(loan.isbn);
        if (q != null && !q.isEmpty()) return "refused: " + q.size() + " member(s) waiting";
        if (loan.renewals >= RenewableLoan.MAX_RENEWALS) return "refused: already renewed " + loan.renewals + " times";
        loan.renewals++;
        loan.dueOn = today.plusDays(loan.loanDays);
        return "renewed (" + loan.renewals + "/" + RenewableLoan.MAX_RENEWALS + "), due " + loan.dueOn;
    }
}

class MutableClock extends Clock {
    private Instant now;
    MutableClock(Instant start) { now = start; }
    void advanceDays(int d) { now = now.plus(Duration.ofDays(d)); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

public class Main {
    public static void main(String[] args) {
        MutableClock clock = new MutableClock(Instant.parse("2026-03-02T10:00:00Z"));
        RenewalDesk desk = new RenewalDesk(clock);
        RenewableLoan cc = new RenewableLoan("CC-1", "111", LocalDate.now(clock), 14);
        RenewableLoan ej = new RenewableLoan("EJ-1", "222", LocalDate.now(clock), 14);
        RenewableLoan rf = new RenewableLoan("RF-1", "444", LocalDate.now(clock), 14);

        clock.advanceDays(10);
        System.out.println("12 Mar CC-1: " + desk.renew(cc));
        desk.reserve("222", "karan");
        System.out.println("12 Mar EJ-1: " + desk.renew(ej));
        clock.advanceDays(10);
        System.out.println("22 Mar CC-1: " + desk.renew(cc));
        System.out.println("22 Mar RF-1: " + desk.renew(rf));
        clock.advanceDays(10);
        System.out.println("01 Apr CC-1: " + desk.renew(cc));
    }
}
```

```output
12 Mar CC-1: renewed (1/2), due 2026-03-26
12 Mar EJ-1: refused: 1 member(s) waiting
22 Mar CC-1: renewed (2/2), due 2026-04-05
22 Mar RF-1: refused: overdue since 2026-03-16, return it and pay the fine
01 Apr CC-1: refused: already renewed 2 times
```

CC-1 is renewed on 12 March to 26 March, and again on 22 March to 5 April, counting from the renewal day each time. EJ-1 is refused because Karan is waiting. RF-1 was due on 16 March, so on 22 March it is overdue and must be returned. The third attempt on CC-1 hits the limit of two renewals.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Core split | `Book` is the title, `BookItem` is the copy; loans are per copy |
| Reservations | Queue per title; a returned copy goes `ON_HOLD` for the head |
| Limits | `MembershipType` enum carries max loans and loan days |
| Fines | `FinePolicy` strategy, `long` paise, injected `Clock`, capped |
| Blocks | Fines at or above the threshold block checkout, never returns |
| Locking | Member then title; status change and limit check are atomic |
| Search | Inverted word index, AND across query words |
| Not used | State classes for copies; an enum is enough |

## Quiz

```quiz
[
  {"q": "A member reserves 'Effective Java', which has three copies, all on loan. Which copy goes on hold for them?", "options": ["The copy with the lowest barcode", "The copy they reserved", "The first copy to be returned", "None until all three are back"], "answer": 2, "why": "Reservations are per title, so the first returned copy of that title is put on hold for the head of the queue."},
  {"q": "Why are fines stored as long paise?", "options": ["Doubles cannot be negative", "Integer arithmetic is exact, so sums and caps never drift", "Long is faster to print", "The Clock API returns paise"], "answer": 1, "why": "Binary floating point cannot represent most decimal amounts exactly; integer minor units avoid rounding errors."},
  {"q": "A student with a limit of 2 and one loan borrows at two desks at the same moment. What prevents a third loan?", "options": ["The title lock", "The hold queue", "The fine policy", "Checking the limit and adding the loan under the member's lock"], "answer": 3, "why": "The limit is per member, so the member's lock must cover both the check and the update."},
  {"q": "Where does a new 'Rs 5 a day for a week, then Rs 20 a day' rule go?", "options": ["A new FinePolicy implementation", "A new MembershipType constant", "An if statement in returnItem", "A new ItemStatus"], "answer": 0, "why": "Fine rules are a strategy injected into the library, so a new rule is a new class and the return flow is unchanged."},
  {"q": "Why does returnItem decide ON_HOLD inside the critical section rather than shelving the copy and notifying the reserver afterwards?", "options": ["Notifications must be synchronous", "Otherwise another member could borrow the copy between the return and the hold", "Because ON_HOLD copies cannot be searched", "To compute the fine correctly"], "answer": 1, "why": "If the copy is AVAILABLE even briefly, a checkout at another desk can take it and the reserver loses their turn."}
]
```
