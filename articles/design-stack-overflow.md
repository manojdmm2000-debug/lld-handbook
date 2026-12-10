---
title: Design Stack Overflow
importance: Medium
minutes: 27
summary: A Q&A site with questions, answers, comments and tags, where one vote per user per post drives reputation through a swappable policy, plus accepted answers, bounties and tag search.
---

> **In one line:** Stack Overflow is a small content model (questions, answers, comments, tags) wrapped around one rule engine: every vote, accept and bounty moves reputation by an amount a policy decides, and each of those moves must happen exactly once, even when the same user clicks twice.

> **Analogy:** Think of a school science fair where visitors put stickers on the posters they like. Each visitor may place one sticker per poster, cannot sticker their own poster, and stickers turn into points for the poster's author. Where the analogy breaks: at the fair a helper physically sees a second sticker from the same child, while on the site two clicks from the same user can arrive on two servers in the same millisecond, so the "one sticker each" rule has to be enforced by an atomic check, not by eyesight.

"Design Stack Overflow. Users ask questions with tags, others answer and comment, people vote, the asker accepts an answer, and reputation unlocks privileges." The shape of the problem is **a content hierarchy plus a points ledger**. The hierarchy is easy; the distinction comes from the rules: who may vote, what a vote is worth, what a changed vote does, and why a double click must not pay twice. A strong answer puts every rule in one place, puts the point values behind a [Strategy](#strategy), and makes "record the vote and pay the author" a single atomic step.

## Requirements

### Clarifying questions

1. **Which content types?** Questions, answers to questions, and comments on either. Assume that, and no nested comments.
2. **Can a user vote more than once on a post?** No: one vote per user per post, which they may change from up to down or back. A repeated identical vote is refused.
3. **What is a vote worth?** Assume an upvote gives the author +10 on a question or answer, a downvote costs the author 2, and downvoting an answer costs the voter 1. These numbers should be easy to change, so they live in a policy.
4. **Who may vote?** Assume 15 reputation to upvote and 125 to downvote, and nobody may vote on their own post.
5. **What does accepting an answer do?** Only the asker accepts; the answerer gets +15 and the asker +2. Moving the tick to another answer takes the old bonus back. Accepting your own answer earns nothing.
6. **How do bounties work?** The asker (or anyone, but assume the asker) pays 50 to 500 reputation up front, it is never refunded, and the offerer awards it to someone else's answer. One open bounty per question.
7. **Can reputation go negative?** No; assume a floor of 1, as new accounts start there.
8. **Search?** By tag, case-insensitive, sorted by score then age. Full-text search is out of scope.

> **Interview tip:** Ask question 2 out loud and then say "so the vote record is the deduplication key". It tells the interviewer you have already spotted the concurrency problem before they bring it up.

### Functional

- Post a question with 1 to 5 tags; post answers and comments.
- Upvote or downvote a question or answer; change a vote; refuse duplicate and self votes.
- Enforce reputation thresholds for voting and commenting.
- Accept an answer (asker only); move the acceptance; keep it idempotent.
- Offer a bounty and award it to another user's answer.
- Search questions by tag, best score first.

### Non-functional

- **Exactly-once effects:** a vote, an accept or a bounty award changes reputation once, regardless of retries or double clicks.
- **Consistency per post:** a post's score always equals the sum of its recorded votes, and the author's reputation reflects those votes.
- **Concurrency:** many users vote on the same hot post at once; the design must not lose or double-count votes.
- **Extensibility:** point values and thresholds change without touching the voting code.
- **Read-heavy:** tag lookups use an index, not a scan.

### Out of scope

Edits and revision history, close and reopen votes, moderation queues, badges, full-text search, markdown rendering, notifications, persistence and the web layer. Everything lives in memory behind a `StackOverflow` service.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `User` | Holds a name and a reputation that never drops below 1 | `reputation`, `addReputation` |
| `Post` | Abstract base: author, body, the vote map (one entry per voter) and comments | `voteOf`, `putVote`, `score`, `addComment` |
| `Question` | A post with a title, tags, answers, an accepted answer and an optional bounty | `label` |
| `Answer` | A post that belongs to one question | `label` |
| `Comment` | Immutable author plus text | fields only |
| `Tag` | Value object; normalises case and whitespace so "Java " equals "java" | `of`, `equals`, `hashCode` |
| `VoteType` | `UP` or `DOWN` | none |
| `ReputationPolicy` | Strategy: what each event is worth and which thresholds apply | `forAuthor`, `forVoter`, `forAcceptedAnswer`, `minToVote` |
| `StandardReputation` | The default numbers | same |
| `StackOverflow` | Service: validates every action, applies reputation, keeps the tag index | `ask`, `answer`, `comment`, `vote`, `accept`, `offerBounty`, `awardBounty`, `searchByTag` |

**Relationships.** `Question` and `Answer` **inherit** from `Post`. A `Question` **composes** its `Answer` list (an answer cannot exist without its question), while each `Answer` keeps an **association** back to its question so the service can find the asker. A `Post` **composes** its `Comment` list and its vote map. Posts have an **association** with their author. `StackOverflow` depends on the `ReputationPolicy` interface, injected through its constructor ([Dependency Inversion](#dependency-inversion-principle-dip)), and `StandardReputation` **realizes** it.

## Class diagram

```mermaid
classDiagram
    class User {
        ~String name
        -int reputation
        ~reputation() int
        ~addReputation(int delta)
    }
    class Post {
        <<abstract>>
        ~long id
        ~User author
        ~String body
        -Map votes
        -List comments
        ~voteOf(User u) VoteType
        ~putVote(User u, VoteType v)
        ~score() int
        ~addComment(Comment c)
    }
    class Question {
        ~String title
        ~Set tags
        ~List answers
        ~Answer accepted
        ~int bounty
        ~User bountyOwner
    }
    class Answer {
        ~Question question
    }
    class Comment {
        ~User author
        ~String text
    }
    class Tag {
        ~String name
        ~of(String raw) Tag$
    }
    class VoteType {
        <<enumeration>>
        UP
        DOWN
    }
    class ReputationPolicy {
        <<interface>>
        +forAuthor(Post post, VoteType vote) int
        +forVoter(Post post, VoteType vote) int
        +forAcceptedAnswer() int
        +forAccepter() int
        +minToVote(VoteType vote) int
        +minToComment() int
    }
    class StandardReputation
    class StackOverflow {
        -ReputationPolicy rep
        -Map byTag
        ~ask(User u, String title, String body, String tags) Question
        ~answer(User u, Question q, String body) Answer
        ~comment(User u, Post p, String text)
        ~vote(User voter, Post p, VoteType type)
        ~accept(User u, Answer a)
        ~offerBounty(User u, Question q, int amount)
        ~awardBounty(User u, Answer a)
        ~searchByTag(String tag) List
    }
    Post <|-- Question
    Post <|-- Answer
    Question *-- Answer : answers
    Answer --> Question : question
    Post *-- Comment
    Post --> User : author
    Post ..> VoteType
    Question --> Tag : tags
    ReputationPolicy <|.. StandardReputation
    StackOverflow --> ReputationPolicy
    StackOverflow --> Question : byTag
```

## Patterns and why

**Strategy, in `ReputationPolicy` and `StandardReputation`.** The point values are the part of the system that product managers change most often, and they differ by context (a community-wiki post earns nothing; a beta site uses lower thresholds). Keeping every number behind one interface means `vote` and `accept` contain only the *rules of the game*, never the *scores*. That is the **Open/Closed Principle**: a new policy is a new class, and `StackOverflow` is not edited. See [Strategy](#strategy).

**Inheritance for shared behaviour, in `Post`.** Votes and comments behave identically for questions and answers, so they live once in the abstract base; subclasses add only their own data and a `label`. This is plain inheritance used for genuine "is-a" sharing, and it passes the **Liskov** test: anywhere the service takes a `Post`, either subclass works.

**Value object, in `Tag`.** A tag is compared by its normalised name, so "Java", "java " and "JAVA" are the same key in the tag index.

**Service as the single rule gate, in `StackOverflow`.** Every check (self-vote, threshold, duplicate, ownership) sits in one class, and the entities stay passive. This is close to a [Facade](#facade) over the content model.

**Deliberately not used: Observer for reputation.** It is tempting to publish a `VoteCast` event and let a `ReputationListener` update users. That splits one business action into two steps that can be observed half-done. Use [Observer](#observer) for side effects that may lag, such as notifications or badge checks, not for the ledger itself.

> **Key insight:** The vote map on `Post` is not just storage; it is the deduplication key. Because it holds at most one entry per voter, "has this user voted?" and "what did they vote?" are the same lookup, and changing a vote becomes "reverse the old effect, apply the new one" inside one lock.

## Key flow

```mermaid
sequenceDiagram
    actor Erin
    participant SO as StackOverflow
    participant Pol as ReputationPolicy
    participant A as Answer
    participant Author as User
    Erin->>SO: vote(erin, A4, UP)
    SO->>SO: not own post, reputation >= minToVote(UP)
    SO->>A: lock, voteOf(erin)
    A-->>SO: DOWN (previous vote)
    SO->>Pol: forAuthor(A4, DOWN), forVoter(A4, DOWN)
    SO->>Author: addReputation(+2) to undo
    SO->>A: putVote(erin, UP)
    SO->>Pol: forAuthor(A4, UP)
    SO->>Author: addReputation(+10)
    SO-->>Erin: ok
```

This is the vote-change path, the one most candidates forget. Cheap checks (own post, threshold) run before the lock. Inside it, a previous vote equal to the new one is refused as a duplicate; otherwise the old effect is reversed with the *same policy* that granted it, and the new vote is recorded and paid.

## Code

One file, the whole design. The scenario covers a vote below the threshold, a duplicate vote, a self vote, a downvote changed to an upvote, a comment refused for low reputation, a second bounty refused, an idempotent accept, a bounty award by the wrong user, and tag search with mixed-case input. Question and answer ids share one sequence, so the answers are `A3` and `A4`.

```java
import java.util.*;

// ---- Model ----
enum VoteType { UP, DOWN }

class User {
    final String name;
    private int reputation;
    User(String name, int reputation) { this.name = name; this.reputation = reputation; }
    synchronized int reputation() { return reputation; }
    synchronized void addReputation(int delta) { reputation = Math.max(1, reputation + delta); }  // floor of 1
}

final class Tag {
    final String name;
    private Tag(String name) { this.name = name; }
    static Tag of(String raw) { return new Tag(raw.trim().toLowerCase()); }
    public boolean equals(Object o) { return o instanceof Tag && ((Tag) o).name.equals(name); }
    public int hashCode() { return name.hashCode(); }
    public String toString() { return name; }
}

final class Comment {
    final User author; final String text;
    Comment(User author, String text) { this.author = author; this.text = text; }
}

abstract class Post {
    final long id; final User author; final String body;
    private final Map<User, VoteType> votes = new HashMap<>();   // one entry per voter: no duplicates possible
    private final List<Comment> comments = new ArrayList<>();
    Post(long id, User author, String body) { this.id = id; this.author = author; this.body = body; }
    // Locked on the post, the same monitor the service holds for check-and-record, so readers such as searchByTag are safe.
    synchronized VoteType voteOf(User u) { return votes.get(u); }
    synchronized void putVote(User u, VoteType v) { votes.put(u, v); }
    synchronized int score() {
        int s = 0;
        for (VoteType v : votes.values()) s += v == VoteType.UP ? 1 : -1;
        return s;
    }
    synchronized void addComment(Comment c) { comments.add(c); }
    synchronized int commentCount() { return comments.size(); }
    abstract String label();
}

class Question extends Post {
    final String title; final Set<Tag> tags;
    final List<Answer> answers = new ArrayList<>();
    Answer accepted;
    int bounty; User bountyOwner;
    Question(long id, User author, String title, String body, Set<Tag> tags) {
        super(id, author, body); this.title = title; this.tags = tags;
    }
    String label() { return "Q" + id; }
}

class Answer extends Post {
    final Question question;
    Answer(long id, User author, String body, Question question) { super(id, author, body); this.question = question; }
    String label() { return "A" + id; }
}

// ---- Strategy: reputation rules ----
interface ReputationPolicy {
    int forAuthor(Post post, VoteType vote);
    int forVoter(Post post, VoteType vote);
    int forAcceptedAnswer();
    int forAccepter();
    int minToVote(VoteType vote);
    int minToComment();
}

class StandardReputation implements ReputationPolicy {
    public int forAuthor(Post post, VoteType vote) { return vote == VoteType.UP ? 10 : -2; }
    public int forVoter(Post post, VoteType vote) { return vote == VoteType.DOWN && post instanceof Answer ? -1 : 0; }
    public int forAcceptedAnswer() { return 15; }
    public int forAccepter() { return 2; }
    public int minToVote(VoteType vote) { return vote == VoteType.UP ? 15 : 125; }
    public int minToComment() { return 50; }
}

class ForumException extends RuntimeException { ForumException(String m) { super(m); } }

// ---- Service ----
class StackOverflow {
    private final ReputationPolicy rep;
    private final Map<Tag, List<Question>> byTag = new HashMap<>();
    private long nextId = 1;
    StackOverflow(ReputationPolicy rep) { this.rep = rep; }

    synchronized Question ask(User u, String title, String body, String... tags) {
        Set<Tag> set = new LinkedHashSet<>();
        for (String t : tags) set.add(Tag.of(t));
        if (set.isEmpty() || set.size() > 5) throw new ForumException("a question needs 1 to 5 tags");
        Question q = new Question(nextId++, u, title, body, set);
        for (Tag t : set) {
            List<Question> list = byTag.get(t);
            if (list == null) { list = new ArrayList<>(); byTag.put(t, list); }
            list.add(q);
        }
        return q;
    }

    synchronized Answer answer(User u, Question q, String body) {
        Answer a = new Answer(nextId++, u, body, q);
        q.answers.add(a);
        return a;
    }

    void comment(User u, Post p, String text) {
        boolean ownThread = p.author == u || (p instanceof Answer && ((Answer) p).question.author == u);
        if (!ownThread && u.reputation() < rep.minToComment())
            throw new ForumException(u.name + " needs " + rep.minToComment() + " reputation to comment");
        synchronized (p) { p.addComment(new Comment(u, text)); }
    }

    // All vote rules in one place; the post's lock makes check-and-record atomic.
    void vote(User voter, Post p, VoteType type) {
        if (p.author == voter) throw new ForumException("cannot vote on your own post");
        if (voter.reputation() < rep.minToVote(type))
            throw new ForumException(voter.name + " needs " + rep.minToVote(type) + " reputation to vote " + type);
        synchronized (p) {
            VoteType prev = p.voteOf(voter);
            if (prev == type) throw new ForumException("duplicate " + type + " vote by " + voter.name + " on " + p.label());
            if (prev != null) {                                  // changing a vote: undo the old effect first
                p.author.addReputation(-rep.forAuthor(p, prev));
                voter.addReputation(-rep.forVoter(p, prev));
            }
            p.putVote(voter, type);
            p.author.addReputation(rep.forAuthor(p, type));
            voter.addReputation(rep.forVoter(p, type));
        }
    }

    void accept(User u, Answer a) {
        Question q = a.question;
        if (q.author != u) throw new ForumException("only the asker can accept an answer");
        synchronized (q) {
            if (q.accepted == a) return;                          // idempotent
            if (q.accepted != null && q.accepted.author != u) {   // moving the tick takes the old bonus back
                q.accepted.author.addReputation(-rep.forAcceptedAnswer());
                u.addReputation(-rep.forAccepter());
            }
            q.accepted = a;
            if (a.author != u) {                                  // accepting your own answer earns nothing
                a.author.addReputation(rep.forAcceptedAnswer());
                u.addReputation(rep.forAccepter());
            }
        }
    }

    void offerBounty(User u, Question q, int amount) {
        if (amount < 50 || amount > 500) throw new ForumException("bounty must be 50 to 500");
        synchronized (q) {
            if (q.bounty > 0) throw new ForumException(q.label() + " already has a bounty");
            if (u.reputation() < amount + 75) throw new ForumException(u.name + " cannot afford a bounty of " + amount);
            u.addReputation(-amount);                             // paid up front, never refunded
            q.bounty = amount; q.bountyOwner = u;
        }
    }

    void awardBounty(User u, Answer a) {
        Question q = a.question;
        synchronized (q) {
            if (q.bounty == 0 || q.bountyOwner != u) throw new ForumException("no bounty of yours on " + q.label());
            if (a.author == u) throw new ForumException("cannot award a bounty to yourself");
            a.author.addReputation(q.bounty);
            q.bounty = 0;
        }
    }

    synchronized List<Question> searchByTag(String tag) {
        List<Question> list = byTag.get(Tag.of(tag));
        List<Question> result = list == null ? new ArrayList<Question>() : new ArrayList<>(list);
        // Votes do not take this lock, so a score can change mid-sort. Read each score once and sort by
        // the snapshot; a comparator whose answers shift breaks TimSort's contract and can throw.
        final Map<Question, Integer> score = new HashMap<>();
        for (Question q : result) score.put(q, q.score());
        Collections.sort(result, new Comparator<Question>() {
            public int compare(Question x, Question y) {
                int c = Integer.compare(score.get(y), score.get(x));
                return c != 0 ? c : Long.compare(x.id, y.id);
            }
        });
        return result;
    }
}

public class Main {
    static void attempt(String what, Runnable r) {
        try { r.run(); System.out.println("ok      " + what); }
        catch (ForumException e) { System.out.println("refused " + what + ": " + e.getMessage()); }
    }

    public static void main(String[] args) {
        final StackOverflow so = new StackOverflow(new StandardReputation());
        final User alice = new User("alice", 200), bob = new User("bob", 500), carol = new User("carol", 200);
        final User dave = new User("dave", 10), erin = new User("erin", 130);

        final Question q1 = so.ask(alice, "Thread-safe HashMap?", "Two threads write one map...", "Java", "concurrency");
        final Question q2 = so.ask(bob, "Why is equals() not called?", "My set keeps duplicates...", "java ", "collections");
        final Answer a1 = so.answer(bob, q1, "Use ConcurrentHashMap and its atomic merge.");
        final Answer a2 = so.answer(carol, q1, "Wrap with Collections.synchronizedMap.");

        attempt("dave upvotes A3", () -> so.vote(dave, a1, VoteType.UP));
        attempt("carol upvotes A3", () -> so.vote(carol, a1, VoteType.UP));
        attempt("carol upvotes A3 again", () -> so.vote(carol, a1, VoteType.UP));
        attempt("bob upvotes his own A3", () -> so.vote(bob, a1, VoteType.UP));
        attempt("erin downvotes A4", () -> so.vote(erin, a2, VoteType.DOWN));
        System.out.println("        carol=" + carol.reputation() + " erin=" + erin.reputation());
        attempt("erin changes to upvote A4", () -> so.vote(erin, a2, VoteType.UP));
        System.out.println("        carol=" + carol.reputation() + " erin=" + erin.reputation());
        attempt("alice upvotes Q2", () -> so.vote(alice, q2, VoteType.UP));
        attempt("dave comments on A3", () -> so.comment(dave, a1, "+1"));
        attempt("alice comments on A3", () -> so.comment(alice, a1, "Does merge lock the whole map?"));
        attempt("alice offers bounty 50 on Q1", () -> so.offerBounty(alice, q1, 50));
        attempt("alice offers a second bounty", () -> so.offerBounty(alice, q1, 100));
        attempt("alice accepts A3", () -> so.accept(alice, a1));
        attempt("alice accepts A3 again", () -> so.accept(alice, a1));
        attempt("bob awards the bounty", () -> so.awardBounty(bob, a2));
        attempt("alice awards the bounty to A4", () -> so.awardBounty(alice, a2));

        System.out.println("search 'JAVA':");
        for (Question q : so.searchByTag("JAVA"))
            System.out.println("  " + q.label() + " score " + q.score() + " tags " + q.tags + " - " + q.title);
        System.out.println("A3 score " + a1.score() + ", comments " + a1.commentCount() + ", accepted " + (q1.accepted == a1));
        for (User u : Arrays.asList(alice, bob, carol, dave, erin))
            System.out.println("  " + u.name + " reputation " + u.reputation());
    }
}
```

```output
refused dave upvotes A3: dave needs 15 reputation to vote UP
ok      carol upvotes A3
refused carol upvotes A3 again: duplicate UP vote by carol on A3
refused bob upvotes his own A3: cannot vote on your own post
ok      erin downvotes A4
        carol=198 erin=129
ok      erin changes to upvote A4
        carol=210 erin=130
ok      alice upvotes Q2
refused dave comments on A3: dave needs 50 reputation to comment
ok      alice comments on A3
ok      alice offers bounty 50 on Q1
refused alice offers a second bounty: Q1 already has a bounty
ok      alice accepts A3
ok      alice accepts A3 again
refused bob awards the bounty: no bounty of yours on Q1
ok      alice awards the bounty to A4
search 'JAVA':
  Q2 score 1 tags [java, collections] - Why is equals() not called?
  Q1 score 0 tags [java, concurrency] - Thread-safe HashMap?
A3 score 1, comments 1, accepted true
  alice reputation 152
  bob reputation 535
  carol reputation 260
  dave reputation 10
  erin reputation 130
```

Erin's downvote cost Carol 2 and Erin 1; switching to an upvote first refunded both, then paid Carol 10, so Carol ends the switch at 210, exactly as if Erin had upvoted in the first place. Alice ends at 152: 200, minus the 50 bounty, plus 2 for accepting. Bob's 535 is the upvote from Carol, the upvote from Alice on his question, and the 15 for the accepted answer. The second `accept` call printed `ok` but changed nothing, which is what idempotent means.

> **Watch out:** Never compute a user's reputation by re-reading their current value, adding the delta, and writing it back from the service. Two votes for the same author landing at once would each read the same value and one would be lost. Keep the read-modify-write inside `User` under its own lock (or an `AtomicInteger`), and keep the vote record and the payment inside the post's lock.

## Concurrency and edge cases

There are two contention points. The first is the **post**: a popular answer receives many votes at once, and one user may double-click so that two identical requests arrive together. "Has this user voted?", "record the vote" and "pay the author" must be one atomic step, otherwise both requests pass the check and the author is paid twice. The code locks the post for that step. The second is the **user**: one author can receive votes on many posts at the same moment, each under a different post lock, so `addReputation` is itself `synchronized`. The lock order is always post then user, and the user lock never calls out, so the two cannot deadlock (see [Thread Safety](#thread-safety)). Search reads scores while votes keep arriving, so `searchByTag` reads each question's score once into a map and sorts by that snapshot. Calling `score()` inside the comparator could give different answers for the same question during one sort, which breaks the comparator contract and can make `Collections.sort` throw "Comparison method violates its general contract".

In a database the same rule is a unique constraint on `(post_id, voter_id)`, in the same transaction as the reputation change.

The demo below has 300 users each clicking upvote three times (900 concurrent requests), then 100 of them switching to a downvote with two clicks each.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class Author {
    private int reputation = 1;
    synchronized void add(int delta) { reputation = Math.max(1, reputation + delta); }
    synchronized int reputation() { return reputation; }
}

class VotedPost {
    final Author author = new Author();
    private final Map<Integer, Integer> votes = new HashMap<>();   // voterId -> +1 / -1

    // Check "has this voter voted?", record the vote and pay the author as one atomic step.
    synchronized boolean vote(int voterId, int direction) {
        Integer prev = votes.get(voterId);
        if (prev != null && prev == direction) return false;      // duplicate
        if (prev != null) author.add(prev == 1 ? -10 : 2);         // undo the old vote
        votes.put(voterId, direction);
        author.add(direction == 1 ? 10 : -2);
        return true;
    }
    synchronized int score() {
        int s = 0;
        for (int v : votes.values()) s += v;
        return s;
    }
}

public class Main {
    static int race(VotedPost post, int voters, int clicksEach, int direction) throws InterruptedException {
        AtomicInteger accepted = new AtomicInteger();
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        for (int v = 0; v < voters; v++) {
            for (int c = 0; c < clicksEach; c++) {
                final int voter = v;
                pool.submit(() -> {
                    start.await();
                    if (post.vote(voter, direction)) accepted.incrementAndGet();
                    return null;
                });
            }
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(10, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        return accepted.get();
    }

    public static void main(String[] args) throws InterruptedException {
        VotedPost post = new VotedPost();
        int ok = race(post, 300, 3, +1);
        System.out.println("300 users click upvote 3 times each (900 requests)");
        System.out.println("  accepted " + ok + ", score " + post.score() + ", author reputation " + post.author.reputation());

        ok = race(post, 100, 2, -1);
        System.out.println("100 of them switch to downvote, 2 clicks each");
        System.out.println("  accepted " + ok + ", score " + post.score() + ", author reputation " + post.author.reputation());
        System.out.println("  expected reputation " + (1 + 200 * 10 - 100 * 2));
    }
}
```

```output
300 users click upvote 3 times each (900 requests)
  accepted 300, score 300, author reputation 3001
100 of them switch to downvote, 2 clicks each
  accepted 100, score 100, author reputation 1801
  expected reputation 1801
```

Exactly one request per user is accepted in each round, and the author's reputation matches the formula (1 + 200 upvotes at 10, minus 100 downvotes at 2). Without the post lock, two clicks could both see "no vote yet", the classic check-then-act race.

Edge cases to mention:

- **Duplicate identical vote:** refused; the real site treats a second click as "retract", which is a separate `retractVote` operation with the same reversal logic.
- **Vote change:** old effect reversed through the same policy, then the new one applied, inside one lock.
- **Reputation floor of 1:** a reversal after the floor was hit can over-refund slightly; the real site accepts this, but you can store per-vote grants (see Practice) if exactness matters.
- **Policy change while votes exist:** reversing an old vote with new numbers gives the wrong refund. Store the points granted with each vote if the policy can change.
- **Accepting twice or moving the tick:** idempotent for the same answer; moving takes back the previous bonus first.
- **Bounty on a question that already has one, or awarded by someone else or to the offerer's own answer:** refused.

## Follow-ups interviewers ask

**1. "Community-wiki posts earn no reputation."** A new policy that wraps the standard one, a small [Decorator](#decorator). `StackOverflow`, `Post` and the vote logic do not change:

```java
class CommunityWikiAware implements ReputationPolicy {
    private final ReputationPolicy inner;
    private final Set<Long> wikiPostIds;
    CommunityWikiAware(ReputationPolicy inner, Set<Long> wikiPostIds) { this.inner = inner; this.wikiPostIds = wikiPostIds; }
    public int forAuthor(Post p, VoteType v) { return wikiPostIds.contains(p.id) ? 0 : inner.forAuthor(p, v); }
    public int forVoter(Post p, VoteType v) { return inner.forVoter(p, v); }
    public int forAcceptedAnswer() { return inner.forAcceptedAnswer(); }
    public int forAccepter() { return inner.forAccepter(); }
    public int minToVote(VoteType v) { return inner.minToVote(v); }
    public int minToComment() { return inner.minToComment(); }
}
```

**2. "Cap reputation earned from votes at 200 a day."** The cap is about the *author's* daily total, so it belongs next to the reputation value with an injected clock, not in the policy. The Practice section implements it.

**3. "Send a notification when someone answers my question or my answer is accepted."** Add a `ForumListener` that `StackOverflow` calls after each committed action ([Observer](#observer)). Notifications may lag or fail without affecting reputation, which is exactly why they are listeners and the ledger is not.

**4. "Close a question as a duplicate."** A `QuestionStatus` (open, closed, deleted) on `Question`, checked by `answer` and `offerBounty`. Closing by vote needs five close votes, which is the same one-per-user map as up and down votes, keyed by a different purpose.

**5. "Search by several tags, or by tag and minimum score."** Express filters as [Specifications](#specification-pattern) (`hasTag("java").and(minScore(5))`) and start from the smallest tag list in the index, then filter. The index stays the same.

**6. "Detect serial voting."** A batch job scans vote records for voter-author pairs with too many votes in a window and reverses them through the normal path. Only stored vote records make this possible.

## Common mistakes

- **Storing only a vote count.** You can then neither stop duplicates nor reverse a changed vote. Fix: store one vote record per (post, voter) and derive the score.
- **Hard-coding +10 and -2 inside `vote`.** Every rule change edits core logic. Fix: a `ReputationPolicy` strategy.
- **Changing a vote by applying only the new effect.** Down-then-up would pay +10 and leave the -2 in place. Fix: reverse the old effect through the same policy, then apply the new one.
- **Check-then-act without a lock.** Two clicks both see "not voted" and the author is paid twice. Fix: lock the post (or use a unique constraint) around check, record and pay.
- **Refunding the bounty or letting the offerer award it to themselves.** Both turn bounties into a free reputation loop. Fix: pay up front, award only to another user.
- **Comparing raw tag strings.** "Java" and "java" become different tags. Fix: a normalising `Tag` value object.

## Interview questions

**Q: Why do `Question` and `Answer` share a `Post` base class?**
Both can be voted on and commented on with identical rules, so the vote map, score and comments belong in one place. Comments do not extend `Post` because they cannot be voted on in this design.

**Q: How do you prevent a user from voting twice on the same post?**
The vote map on the post holds at most one entry per voter, and the check and the write happen inside the post's lock. In a database the equivalent is a unique key on `(post_id, voter_id)`. The second request is refused, or treated as a change if the direction differs.

**Q: Where do the reputation numbers live, and why there?**
In a `ReputationPolicy` strategy injected into the service. The rules (who can vote, what to reverse) are stable, while the numbers change and vary per site or post type. Separating them follows Open/Closed and makes the service testable with a simple fake policy.

**Q: Why is accepting an answer idempotent, and what does moving the tick do?**
Accepting the already accepted answer returns without changes, so a retried request cannot pay twice. Moving the tick first takes the bonus back from the previous answerer and asker, then pays the new answerer, inside the question's lock.

**Q: How is a bounty kept from becoming a reputation loop?**
It is deducted from the offerer up front and never refunded, only the offerer can award it, and never to their own answer.

**Q: Follow-up: a hot answer gets thousands of votes per second. Where is the bottleneck and how do you relieve it?**
The single post lock (or row lock). The vote record insert stays per user and conflict-free, but the score counter becomes a hotspot; you can shard the counter, or update the score asynchronously from the vote table while keeping the reputation change transactional. Duplicates are still stopped by the unique key.

**Q: Follow-up: product wants to change the upvote value from 10 to 5 for questions. What breaks?**
Reversing an old vote would now refund 5 instead of the 10 that was granted, so authors would gain reputation when votes are retracted. Store the points actually granted with each vote and reverse exactly that, or recalculate reputation from the vote history in a batch job.

**Q: Follow-up: why not update reputation in an Observer listening for vote events?**
Because the vote and the reputation change must be atomic and exactly-once. A listener runs after the vote is recorded, so a crash in between loses the payment, and a re-delivered event pays twice. Observers are for notifications, not ledgers.

## Practice

Add a **daily cap of 200 reputation from upvotes**. Upvotes beyond the cap still count towards the post's score but earn the author nothing that day. Accepted answers and bounties are exempt. Retracting an upvote must take back only what that vote actually earned, so a vote granted 0 because of the cap refunds 0. The cap resets at midnight UTC, and tests must be able to move time forward.

**Hint:** Return the number of points actually granted from the credit method, store it with the vote, inject a `java.time.Clock`, and reset the daily counter when the clock's date changes.

<details>
<summary>Show solution</summary>

`CappedReputation` keeps the reputation, the date the counter belongs to, and the points earned from votes that day. `creditVote` grants the smaller of the requested points and the room left under the cap, and returns what it granted so the caller can store it next to the vote. `reverseVote` takes back exactly that amount and frees the same room in today's counter. A `MutableClock` lets the test jump to the next day.

```java
import java.time.*;
import java.util.*;

class MutableClock extends Clock {
    private Instant now;
    MutableClock(Instant start) { now = start; }
    void advance(Duration d) { now = now.plus(d); }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId zone) { return this; }
    public Instant instant() { return now; }
}

class CappedReputation {
    static final int DAILY_VOTE_CAP = 200;
    private final Clock clock;
    private int reputation = 1;
    private LocalDate day;
    private int fromVotesToday;
    CappedReputation(Clock clock) { this.clock = clock; }

    private void rollDay() {
        LocalDate today = LocalDate.now(clock);
        if (!today.equals(day)) { day = today; fromVotesToday = 0; }
    }

    // Upvote gains count towards the cap; returns what was actually credited.
    synchronized int creditVote(int points) {
        rollDay();
        int granted = Math.max(0, Math.min(points, DAILY_VOTE_CAP - fromVotesToday));
        fromVotesToday += granted;
        reputation += granted;
        return granted;
    }

    // Accepts and bounties are exempt from the cap.
    synchronized void creditExempt(int points) { reputation += points; }

    // Undoing an upvote takes back only what that vote actually earned.
    synchronized void reverseVote(int granted) {
        rollDay();
        reputation = Math.max(1, reputation - granted);
        fromVotesToday = Math.max(0, fromVotesToday - granted);
    }

    synchronized int reputation() { return reputation; }
    synchronized int fromVotesToday() { rollDay(); return fromVotesToday; }
}

public class Main {
    public static void main(String[] args) {
        MutableClock clock = new MutableClock(Instant.parse("2026-05-04T08:00:00Z"));
        CappedReputation bob = new CappedReputation(clock);
        Map<String, Integer> grantedPerVote = new LinkedHashMap<>();   // voteId -> points granted

        for (int i = 1; i <= 22; i++) grantedPerVote.put("v" + i, bob.creditVote(10));
        System.out.println("22 upvotes: reputation " + bob.reputation() + ", from votes today " + bob.fromVotesToday());
        System.out.println("vote v20 granted " + grantedPerVote.get("v20") + ", v21 granted " + grantedPerVote.get("v21"));

        bob.creditExempt(15);
        System.out.println("accepted answer +15: reputation " + bob.reputation());

        bob.reverseVote(grantedPerVote.get("v21"));
        bob.reverseVote(grantedPerVote.get("v3"));
        System.out.println("v21 and v3 retracted: reputation " + bob.reputation() + ", from votes today " + bob.fromVotesToday());
        System.out.println("v23 today granted " + bob.creditVote(10));

        clock.advance(Duration.ofHours(17));
        System.out.println("next day, from votes today " + bob.fromVotesToday() + ", v24 granted " + bob.creditVote(10));
        System.out.println("final reputation " + bob.reputation());
    }
}
```

```output
22 upvotes: reputation 201, from votes today 200
vote v20 granted 10, v21 granted 0
accepted answer +15: reputation 216
v21 and v3 retracted: reputation 206, from votes today 190
v23 today granted 10
next day, from votes today 0, v24 granted 10
final reputation 226
```

Vote `v21` hit the cap and was granted 0, so retracting it refunded 0; retracting `v3` refunded its full 10 and freed room for `v23`. One simplification: a retraction on a later day reduces *today's* counter; storing the grant date with each vote fixes that.

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Content hierarchy plus a reputation ledger driven by rules |
| Model | `Post` base with `Question` and `Answer`; comments and votes live on the post |
| Duplicate votes | One vote record per (post, voter); check, record and pay under one lock |
| Vote change | Reverse the old effect with the same policy, then apply the new one |
| Strategy | `ReputationPolicy` owns every number and threshold |
| Accept and bounty | Accept is idempotent; bounty paid up front, never to yourself |
| Tags | Normalised value object; index from tag to questions |
| Not used | Observer for reputation, because the ledger must be atomic |

## Quiz

```quiz
[
  {"q": "A user downvotes an answer and later changes it to an upvote. Under the standard policy, what is the author's net change from that user?", "options": ["+8", "+10", "+12", "-2"], "answer": 1, "why": "The downvote's -2 is reversed first, then the upvote's +10 is applied, so the net is the same as a fresh upvote."},
  {"q": "What makes duplicate votes impossible in this design?", "options": ["The UI disables the button after one click", "Reputation thresholds", "A map with at most one entry per voter, checked and written under the post's lock", "The Observer that listens for votes"], "answer": 2, "why": "The per-voter record is the deduplication key, and the lock makes check-and-record atomic."},
  {"q": "Why are the point values behind a ReputationPolicy interface?", "options": ["So the numbers can change or vary per post type without editing the vote logic", "Because interfaces are faster than constants", "To allow multiple inheritance", "So that users can choose their own policy"], "answer": 0, "why": "It is the Strategy pattern applied to the most volatile part of the rules, which keeps the service closed for modification."},
  {"q": "The product team changes an upvote from 10 to 5 points. What goes wrong if old votes are reversed using the current policy?", "options": ["Nothing, reversal is always exact", "Votes can no longer be changed", "The score of every post halves", "Retracting an old upvote refunds 5 instead of 10, so the author keeps 5 they should lose"], "answer": 3, "why": "The reversal must use what was actually granted, which is why storing the grant per vote is safer."},
  {"q": "Why is reputation not updated by an Observer listening for vote events?", "options": ["Observers cannot access users", "The vote and the reputation change must be one atomic, exactly-once step", "Observers are only for GUIs", "It would violate the Liskov Substitution Principle"], "answer": 1, "why": "A listener runs after the vote commits, so a crash or re-delivery can lose or double the payment."}
]
```
