---
title: Access Modifiers
importance: Medium
minutes: 15
summary: The four Java access levels, what each one actually allows, and how to choose the narrowest visibility that still lets a design work.
---

> **In one line:** Access modifiers control which other code is allowed to see and use a class, field, constructor or method, so you can decide what is a public promise and what is a private detail.

> **Analogy:** Think of an office building. The lobby is `public` (anyone walks in), each floor is a package where staff move freely between rooms, the training room is `protected` (staff plus trainees from partner firms), and your desk drawer is `private`. The analogy breaks in one way: Java's `private` locks the drawer per job title, not per person, so any object of the same class can open it.

A bank's core account class started with `public long balance;` because the first feature, showing a balance on screen, only needed to read it. A year later a reconciliation script, a promotions job and a support tool all write to that field directly. When the bank introduces an overdraft limit, there is no single place to enforce it: the rule has to be copied into every piece of code that ever touched `balance`, and one of them is missed. The field's visibility had quietly made it part of the bank's public API. Access modifiers are how you avoid making promises like that by accident.

## The idea

Java has four access levels. Three have keywords; the fourth is what you get when you write nothing.

| Modifier | Same class | Same package | Subclass in other package | Everywhere |
|---|---|---|---|---|
| `private` | yes | no | no | no |
| (none) package-private | yes | yes | no | no |
| `protected` | yes | yes | yes (through inheritance) | no |
| `public` | yes | yes | yes | yes |

### Precise rules interviewers probe

- Top-level classes can only be `public` or package-private. Nested classes can use all four.
- `protected` is *wider* than package-private, not narrower: it includes the whole package plus subclasses elsewhere. Many people get this backwards.
- `private` is per class, not per object. A `BankAccount` method can read the private `balance` of another `BankAccount` passed to it, which is exactly what `equals` methods do.
- A nested class and its enclosing class can read each other's private members.
- In Java 8 every interface member is public: abstract, `default` and `static` interface methods are implicitly `public`, and interface fields are implicitly `public static final`. There are no `private` interface methods in Java 8.
- [Enum](#enums) constructors are implicitly `private`; you cannot call `new` on an enum.
- An overriding method may not *reduce* visibility. Overriding a `protected` method as `public` is allowed; overriding a `public` one as `protected` is a compile error.

> **Watch out:** `protected` across packages has a subtle rule. A subclass in another package can use an inherited protected member only through references of its own type (or a subtype), not through an arbitrary instance of the parent class. So code in `CurrentAccount` can call `this.overdraftLimit()`, but not `someOtherAccount.overdraftLimit()` where `someOtherAccount` is typed as `Account`.

### Above packages: the Java 8 limit

In Java 8 the package is the widest boundary the compiler enforces. That leaves an old problem unsolved: a library often needs a class to be `public` so its own packages can share it, yet does not want outside users to depend on it. Java 8 cannot hide such a class from the rest of the classpath. The practical answers are to keep close collaborators in one package so they can stay package-private, and, where a class must be public, to put it in a package whose name says `internal` and document it as unsupported, which is what the JDK itself did with its `sun.*` packages. (Newer Java versions added a module system whose `exports` list enforces this; the code in this playbook targets Java 8 and relies on packages alone.)

### The guiding rule

Start with the narrowest level that works, and widen only with a reason. Everything that is `public` is a contract with callers you may not control; changing it later is a breaking change. Everything `private` can be rewritten freely. This is the mechanical tool behind [Encapsulation](#encapsulation): encapsulation is the design goal, access modifiers are how Java enforces it.

> **Key insight:** Visibility is about the *cost of change*, not about secrecy. A private method can be renamed in seconds; a public method used by twenty teams may take a quarter to remove. Every time you widen visibility you are trading future flexibility for present convenience.

### What each level is for

- **private**: fields, and helper methods that are pure implementation detail.
- **package-private**: collaborators that work as a team inside one package, such as a repository implementation used only by its service, or methods opened up for tests that live in the same package. Organising packages by feature (`payments`, `accounts`) rather than by layer makes package-private far more useful, because the classes that collaborate actually share a package.
- **protected**: deliberate extension points for subclasses, typically hook methods in a [Template Method](#template-method) design. Treat it as almost as public as `public`, because anyone can subclass a non-final class.
- **public**: the operations the rest of the system is meant to call.

### Access modifiers are not security

`private` stops the compiler, not a determined programmer. On the classpath, reflection with `setAccessible(true)` can read private fields of your own classes, and serialization can rebuild objects without calling constructors. In Java 8 an installed `SecurityManager` can refuse `setAccessible`, but the honest framing in an interview is: access modifiers protect a design from accidental misuse; real security comes from process boundaries, authentication and authorisation.

> **Interview tip:** When drawing a class in an interview, mark visibility explicitly (`-`, `#`, `+`). It costs nothing and signals that you have thought about which methods are the class's real API.

## How it works in code

### Before: everything public

```java
class Account {
    public String id;
    public long balance;   // whole rupees
    public Account(String id, long balance) { this.id = id; this.balance = balance; }
}

public class Main {
    public static void main(String[] args) {
        Account acc = new Account("AC-1", 100);

        // promotions job
        acc.balance += 25;
        // support tool "fixing" a dispute
        acc.balance -= 400;
        // someone reassigns the identity
        acc.id = "AC-999";

        System.out.println(acc.id + " balance " + acc.balance);
    }
}
```

```output
AC-999 balance -275
```

The account ends up overdrawn and with a changed ID, and no single method was in a position to say no.

### After: narrow visibility with a deliberate extension point

```java
import java.util.*;

class Account {
    private final String id;
    private long balancePaise;
    private final List<String> ledger = new ArrayList<>();

    Account(String id, long openingPaise) {
        this.id = id;
        this.balancePaise = openingPaise;
        record("OPEN", openingPaise);
    }

    public void deposit(long paise) {
        requirePositive(paise);
        balancePaise += paise;
        record("DEPOSIT", paise);
    }

    public void withdraw(long paise) {
        requirePositive(paise);
        long total = paise + withdrawalFee(paise);
        if (total > balancePaise + overdraftLimit()) {
            throw new IllegalStateException("Insufficient funds in " + id);
        }
        balancePaise -= total;
        record("WITHDRAW", total);
    }

    public long balance() { return balancePaise; }
    public String id() { return id; }

    // extension points for subclasses
    protected long withdrawalFee(long paise) { return 0; }
    protected long overdraftLimit() { return 0; }

    // package-private: readable by an auditor in the same package
    List<String> ledgerView() { return Collections.unmodifiableList(ledger); }

    private void record(String type, long paise) { ledger.add(type + " " + paise); }
    private static void requirePositive(long paise) {
        if (paise <= 0) throw new IllegalArgumentException("Amount must be positive");
    }
}

class CurrentAccount extends Account {
    CurrentAccount(String id, long openingPaise) { super(id, openingPaise); }
    @Override protected long withdrawalFee(long paise) { return 200; }
    @Override protected long overdraftLimit() { return 50_000; }
}

public class Main {
    public static void main(String[] args) {
        Account savings = new Account("SB-1", 10_000);
        Account current = new CurrentAccount("CA-1", 10_000);

        savings.deposit(2_500);
        try {
            savings.withdraw(40_000);
        } catch (IllegalStateException e) {
            System.out.println("Blocked: " + e.getMessage());
        }

        current.withdraw(40_000);
        System.out.println(savings.id() + " = " + savings.balance());
        System.out.println(current.id() + " = " + current.balance());
        System.out.println("Audit CA-1: " + current.ledgerView());
    }
}
```

```output
Blocked: Insufficient funds in SB-1
SB-1 = 12500
CA-1 = -30200
Audit CA-1: [OPEN 10000, WITHDRAW 40200]
```

The balance is `private`, so every change goes through `deposit` or `withdraw`, which check the rules and write the ledger. `withdrawalFee` and `overdraftLimit` are `protected` because they are an intentional extension point for account types, not something callers should invoke. `ledgerView` is package-private for an auditing class in the same package, and it returns an unmodifiable view so even the auditor cannot rewrite history. The ID is `private final`, so it can't be reassigned. Money is held in paise as a `long`, which avoids the rounding errors of `double`.

What other classes, even in the same package, can no longer do (these lines would fail to compile anywhere outside `Account`):

```java
acc.balancePaise = 0;          // error: balancePaise has private access in Account
acc.record("FAKE", 1);         // error: record has private access in Account
```

## Diagram

```mermaid
classDiagram
    class Account {
        -String id
        -long balancePaise
        -List ledger
        +deposit(paise)
        +withdraw(paise)
        +balance() long
        +id() String
        #withdrawalFee(paise) long
        #overdraftLimit() long
        ~ledgerView() List
        -record(type, paise)
        -requirePositive(paise)$
    }
    class CurrentAccount {
        #withdrawalFee(paise) long
        #overdraftLimit() long
    }
    Account <|-- CurrentAccount
```

UML marks `-` private, `~` package-private, `#` protected and `+` public; the subclass overrides only the protected hooks and never touches the private balance.

## When to use it and when not to

| Level | Good fit | Avoid when |
|---|---|---|
| `private` | All fields; internal helpers | You genuinely need a subclass hook |
| package-private | Collaborators inside one feature package; test access | Callers in other packages will need it soon |
| `protected` | Designed extension points (hooks) | You just want a subclass to "reach in" to fields |
| `public` | The intended API | It is only public so a test can call it |

Trade-off: narrow visibility can make testing slightly harder and occasionally forces you to add a small public method later. That is a cheap, safe change. The opposite direction, narrowing something already public, breaks every caller, so erring towards private is the asymmetric bet.

## Real-world usage

- **`java.lang.Object`** declares `clone()` as `protected`, so a class must deliberately override it as `public` before callers can use it; this is a well-known example of a protected method acting as an opt-in extension point.
- **`java.util.AbstractList`** exposes `protected void removeRange(int, int)` and the `protected transient int modCount` field for subclasses; `modCount` is a rare, deliberate protected field that powers fail-fast iterators.
- **`sun.misc.Unsafe`** is a `public` class in Java 8, yet it lives in a `sun.*` package that Oracle documents as internal and unsupported, and `javac` warns that it is internal proprietary API; with no module system, the package name and that warning were the only signals.
- **JUnit 5** allows test classes and test methods to be package-private, which encourages keeping production methods package-private for tests instead of making them public.
- **`java.lang.reflect.Proxy`** can only intercept methods declared on the interfaces it implements, so a dynamic proxy never sees a class's `private` helpers, and a call an object makes to its own method goes straight to `this`, bypassing the proxy.

## In an LLD interview

Visibility decisions show up every time you draw a class:

- **ATM:** `Account.balance` is private; only `withdraw` and `deposit` are public, and the ATM's `CashDispenser` keeps its note counts private behind `dispense(amount)`. Letting the ATM controller subtract from the balance directly is an instant red flag.
- **Vending machine:** state classes (`IdleState`, `HasMoneyState`) are often package-private, visible only to the `VendingMachine` in the same package, while the machine exposes just `insertCoin`, `selectProduct` and `cancel`.
- **Logger framework:** an abstract `Appender` exposes a public `append(event)` and a protected `write(formatted)` hook that `FileAppender` and `ConsoleAppender` override, which is a Template Method with protected hooks.

**What to say:** "All fields are private and final where possible. The public surface is only the operations the requirements describe. Extension points for subclasses are protected methods, not protected fields, so the base class keeps its invariants. Internal collaborators in the same package are package-private, which keeps them out of the public API while still testable."

**Red flags interviewers notice:**

- Public or protected fields on domain classes.
- A public setter for every field, including IDs.
- Methods made public "so the test can call it".
- Confusing `protected` with "subclasses only".

## Common mistakes

- **Thinking `protected` means "subclasses only".** In Java it also opens the member to the entire package. Fix: use package-private or private if you do not want same-package access.
- **Protected fields.** Exposing `protected long balance` lets every subclass break the invariant. Fix: keep fields private and expose protected hook methods; see [Inheritance](#inheritance) for why subclasses are the hardest callers to control.
- **Making things public for tests.** It permanently enlarges the API for a temporary need. Fix: package-private members plus same-package tests, or test through the public API.
- **Public setters for every private field.** `private` plus `setBalance()` is still public mutable state, just with more typing. Fix: expose intention-revealing operations like `withdraw`.
- **Getters that leak.** Returning the internal `List` lets callers modify it. Fix: return an unmodifiable view as `ledgerView` does, or a copy.
- **Assuming `private` is a security boundary.** Reflection and serialization can bypass it. Fix: treat modifiers as a design tool and enforce security elsewhere.
- **Layer-based packages that force everything public.** With `controller`, `service` and `repository` packages, every collaborator must be public. Fix: package by feature so package-private does real work.

## Interview questions

**Q: What is the default access level in Java and when is it useful?**
With no modifier, a member is package-private: visible to any class in the same package and nowhere else. It is useful for classes that collaborate closely inside a package, and for giving same-package tests access without making something public.

**Q: Is `protected` more or less restrictive than default access?**
Less restrictive. `protected` includes everything package-private allows, plus access from subclasses in other packages.

**Q: Can one object access another object's private fields?**
Yes, if the code doing the access is inside the same class. Java's `private` restricts access by class, not by instance, which is why `equals` methods can read `other.balance` directly.

**Q: Why are protected fields considered a smell?**
They let any subclass, written by anyone, modify state the base class depends on, so the base class can no longer guarantee its invariants. Prefer private fields with protected methods that expose exactly the hook needed.

**Q: In Java 8, how do you hide a public class that only your own library should use?**
The compiler cannot: `public` means visible to everything on the classpath. First reduce the need by keeping collaborators in one package so they can be package-private. Where a class truly must be public across your own packages, put it in a package named `internal`, document it as unsupported, and give users a small public facade instead. Later Java versions added modules with `exports` to enforce this.

**Q: Can an overriding method change the access modifier?**
It can widen it but not narrow it. A `protected` method may be overridden as `public`, but a `public` method cannot be overridden as `protected`, because callers using the parent type were promised public access.

**Q: What visibility do interface members have?**
Abstract and default methods are implicitly public, and fields are implicitly `public static final`; see [Interfaces](#interfaces). Java 8 has no private interface methods, so helper code shared by several default methods has to live in a separate package-private class if it is to stay hidden.

**Q: Follow-up: a subclass in another package tries to call a protected method on a parent-typed variable and gets a compile error. Why?**
Cross-package protected access is only allowed through references whose type is the subclass itself or one of its subtypes. The rule stops a subclass from using its privileged access to poke at unrelated instances of the parent class. Calling the method on `this` or on a variable of the subclass type works.

**Q: Follow-up: if reflection can read private fields, why bother making them private?**
Because the goal is to guide correct use and keep the cost of change low, not to stop attackers. Anyone using reflection is knowingly bypassing the contract and accepts the breakage. Where it really matters, a Java 8 `SecurityManager` can refuse `setAccessible`, which closes much of the gap.

## Practice

A food delivery app has a `Cart` with public fields `items` (a list of prices) and `total`, and three different screens update both directly; totals regularly drift from the items. Redesign `Cart` with the narrowest visibility: callers may add items and read the total and an unmodifiable item list, but never set the total. Add a `protected` delivery-fee hook so a `PremiumCart` subclass charges zero delivery while the normal cart charges 40 for orders under 500.

**Hint:** Do not store `total` at all; compute it from the items plus the hook.

<details>
<summary>Show solution</summary>

The total is derived, so it cannot drift. The item list is private and exposed only as an unmodifiable view, and the subclass customises behaviour through a protected method rather than by touching fields.

```java
import java.util.*;

class Cart {
    private final List<Integer> itemPrices = new ArrayList<>();

    public void add(int price) {
        if (price <= 0) throw new IllegalArgumentException("price must be positive");
        itemPrices.add(price);
    }

    public List<Integer> items() { return Collections.unmodifiableList(itemPrices); }

    public int total() {
        int subtotal = subtotal();
        return subtotal + deliveryFee(subtotal);
    }

    protected int deliveryFee(int subtotal) { return subtotal < 500 ? 40 : 0; }

    private int subtotal() { return itemPrices.stream().mapToInt(Integer::intValue).sum(); }
}

class PremiumCart extends Cart {
    @Override protected int deliveryFee(int subtotal) { return 0; }
}

public class Main {
    public static void main(String[] args) {
        Cart regular = new Cart();
        Cart premium = new PremiumCart();
        for (Cart c : Arrays.asList(regular, premium)) {
            c.add(180);
            c.add(120);
        }
        System.out.println("Regular total: " + regular.total());
        System.out.println("Premium total: " + premium.total());

        regular.add(250);
        System.out.println("Regular after 250 more: " + regular.total());

        try {
            regular.items().add(1);
        } catch (UnsupportedOperationException e) {
            System.out.println("Items view is read-only");
        }
        System.out.println("Items: " + regular.items());
    }
}
```

```output
Regular total: 340
Premium total: 300
Regular after 250 more: 550
Items view is read-only
Items: [180, 120, 250]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Four levels | private < package-private < protected < public |
| Default | No keyword means package-private |
| protected | Package plus subclasses elsewhere (through own-type references) |
| Top-level class | Only public or package-private |
| Overriding | May widen visibility, never narrow it |
| Rule of thumb | Narrowest level that works |
| Fields | Private; expose behaviour, not data |
| Java 8 limit | `public` is visible to the whole classpath; hide internals with packages |

## Quiz

```quiz
[
  {"q": "Which members of class A can a class B in the same package (not a subclass) access?", "options": ["public only", "public and protected only", "public, protected and package-private", "All, including private"], "answer": 2, "why": "Same-package code sees everything except private members."},
  {"q": "Which modifiers are allowed on a top-level Java class?", "options": ["public or package-private", "public, protected or private", "Any of the four", "Only public"], "answer": 0, "why": "private and protected only apply to members and nested classes."},
  {"q": "What is the best way to let subclasses customise a fee calculation?", "options": ["Make the balance field protected", "Make the balance field public", "Use reflection in the subclass", "Expose a protected hook method and keep fields private"], "answer": 3, "why": "A protected method gives a narrow extension point while the base class keeps control of its state."},
  {"q": "A parent declares `public void pay()`. A subclass overrides it as `protected void pay()`. What happens?", "options": ["It compiles and pay becomes protected", "Compile error: an override cannot reduce visibility", "It compiles but throws at runtime", "The subclass method is treated as a new overload"], "answer": 1, "why": "Callers using the parent type were promised public access, so narrowing visibility in an override is rejected."},
  {"q": "In Java 8, a library class in package com.lib.internal is public so two of the library's own packages can use it. What can outside code do?", "options": ["Nothing, internal packages are hidden", "Use it freely; only naming and documentation discourage that", "Only subclass it", "Use it only through reflection"], "answer": 1, "why": "Java 8 has no module exports, so a public class is visible to every class on the classpath."}
]
```
