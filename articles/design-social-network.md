---
title: Design a Social Networking Service
importance: Medium
minutes: 28
summary: A follow-based social network with per-post visibility, blocks, idempotent likes, Observer notifications and a news feed built on read by k-way merging followed users' timelines with a priority queue, plus cursor pagination and a hybrid fan-out follow-up.
---

> **In one line:** A follow-based social network is mostly a feed problem: each author keeps an append-only timeline, and a reader's feed is a k-way merge of the timelines they follow, filtered by one privacy check and paginated by a cursor, with likes and follows built so that a double tap changes nothing.

> **Analogy:** Think of a newsstand where each columnist has their own pile of articles, newest on top. Your personal paper is made by looking at the top article of every pile you subscribe to, taking the newest, and repeating until the page is full. You never sort all the articles in the shop; you only ever compare the tops of your piles. Where the analogy breaks: some columnists in software have millions of readers, and a newsstand never has to decide whether to copy each new article into millions of personal mailboxes in advance.

"Design a social networking service like Twitter, Instagram or Facebook's timeline: users post, follow each other, like and comment, and see a news feed." The shape of the problem is **a directed follow graph plus a feed assembled from many sorted lists**. Unlike [Design LinkedIn](#design-linkedin), where connections are mutual and consent-based and the interesting algorithm is degree-of-connection, here following is one-sided and immediate, an account can have millions of followers, and the central question is how a feed is built: merged when it is read, or pushed when a post is written. In an LLD round you implement fan-out-on-read cleanly and explain when and how you would switch to a hybrid.

## Requirements

### Clarifying questions

1. **Is following mutual?** No. Following is directed and needs no approval. Assume public accounts; private accounts with follow requests are a follow-up.
2. **Who sees a post?** Each post has a visibility: Public, Followers, or Only me. The author always sees their own posts.
3. **What is in the feed?** Posts by people the user follows plus the user's own, newest first. Assume reverse-chronological; ranking is a follow-up.
4. **How is the feed paged?** By cursor ("posts older than this one"), not by page number, so new posts arriving at the top do not shift page 2.
5. **What does a like mean if tapped twice?** One like per user per post. A second tap is a no-op; unlike is a separate action.
6. **What does blocking do?** Removes follows in both directions, prevents new follows, and hides each user's posts from the other, including public posts.
7. **Which notifications?** New follower, like and comment, never for your own actions. Assume in-app; push and email are other listeners.
8. **How big can a follower count be?** Unbounded. Assume fan-out-on-read for the core design, and discuss the hybrid for celebrities.

> **Interview tip:** Say "fan-out-on-read or fan-out-on-write?" early, pick one for the code, and name the trade-off. Interviewers use this problem to see whether you can connect an object model to a cost model, and the feed strategy is where that happens.

### Functional

- Post text with a visibility; posts get increasing ids and a timestamp from an injected clock.
- Follow users; refuse self-follow, repeated follow and follows across a block.
- Like (idempotent) and comment on visible posts; refuse actions on posts the user cannot see.
- Build a feed of followed users' and own visible posts, newest first, with a limit and a cursor for the next page.
- Show a user's profile timeline filtered by what the viewer may see.
- Block a user.
- Notify users of new followers, likes and comments by others.

### Non-functional

- **Feed cost proportional to the page, not the history:** reading a page touches roughly `limit` posts plus one cursor per followed author, never every post.
- **One privacy check:** feed, profile, like and comment all call the same policy.
- **Idempotent interactions:** double taps on like and follow change nothing.
- **Consistency of the graph:** `following` and `followers` never disagree.
- **Deterministic tests:** injected clock, ids as tie-breakers.

### Out of scope

Media upload, hashtags and search, ranking and ads, direct messages, stories, sharding, caching layers and the delivery of push notifications. Unlike and delete-post are mentioned but not coded.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `User` | Identity | fields only |
| `Visibility` | PUBLIC, FOLLOWERS, ONLY_ME | values |
| `Post` | Immutable content plus thread-safe likes and comments | `like`, `likes`, `addComment`, `NEWEST_FIRST` |
| `Comment` | Author and text | fields only |
| `FollowGraph` | Directed follow relation in both directions, and blocks | `follow`, `block`, `follows`, `isBlocked`, `followingOf` |
| `PrivacyPolicy` | The single answer to "may this viewer see this post?" | `canView` |
| `PostStore` | One append-only timeline per author, plus lookup by id | `add`, `timeline`, `get` |
| `FeedService` | Fan-out-on-read: k-way merge of timelines with a cursor | `feed` |
| `Cursor` | Position inside one author's timeline during a merge | `head` |
| `ActivityListener`, `NotificationCenter` | Observer for follows, likes and comments | `onActivity` |
| `SocialNetwork` | Facade: validates, applies, notifies | `post`, `follow`, `like`, `comment`, `profile` |

**Relationships.** `SocialNetwork` **composes** the `FollowGraph`, `PostStore`, `PrivacyPolicy` and `FeedService` (they are created with it and share its lifetime) and **aggregates** its `ActivityListener`s. `PostStore` **composes** `Post`s, and each `Post` **composes** its `Comment`s and has an **association** with its author `User` and with the users who liked it. `FeedService` **depends** on the graph, the store and the policy; its `Cursor`s exist only during one merge. `NotificationCenter` **realizes** `ActivityListener`.

## Class diagram

```mermaid
classDiagram
    class User {
        +String id
        +String name
    }
    class Visibility {
        <<enumeration>>
        PUBLIC
        FOLLOWERS
        ONLY_ME
    }
    class Post {
        +long id
        +User author
        +String text
        +Instant at
        +Visibility visibility
        -Set likedBy
        +like(User u) boolean
        +likes() int
        +addComment(Comment c)
    }
    class Comment {
        +User author
        +String text
    }
    class FollowGraph {
        -Map following
        -Map followers
        -Set blocks
        +follow(User from, User to) boolean
        +block(User blocker, User blocked)
        +follows(User a, User b) boolean
        +isBlocked(User a, User b) boolean
        +followingOf(User u) List
    }
    class PrivacyPolicy {
        +canView(User viewer, Post p) boolean
    }
    class PostStore {
        -Map timelines
        +add(User author, String text, Instant at, Visibility v) Post
        +timeline(User author) List
        +get(long id) Post
    }
    class FeedService {
        +feed(User viewer, int limit, Post before) List
    }
    class Cursor {
        +List posts
        +int idx
        +head() Post
    }
    class ActivityListener {
        <<interface>>
        +onActivity(User recipient, String message)
    }
    class NotificationCenter
    class SocialNetwork {
        +post(User u, String text, Visibility v) Post
        +follow(User from, User to)
        +like(User u, long postId)
        +comment(User u, long postId, String text)
        +profile(User viewer, User author) List
    }
    SocialNetwork *-- FollowGraph
    SocialNetwork *-- PostStore
    SocialNetwork *-- PrivacyPolicy
    SocialNetwork *-- FeedService
    SocialNetwork o-- ActivityListener
    ActivityListener <|.. NotificationCenter
    PostStore *-- Post
    Post *-- Comment
    Post --> User : author
    Post --> Visibility
    PrivacyPolicy --> FollowGraph
    FeedService --> PostStore
    FeedService --> PrivacyPolicy
    FeedService ..> Cursor
```

## Patterns and why

**K-way merge with a priority queue, in `FeedService.feed`.** Each followed author's timeline is already sorted, because posts are appended in time order. The feed needs the newest `limit` posts across all of them. A `PriorityQueue<Cursor>` holds one cursor per author, ordered by the post each cursor points at; polling gives the newest remaining post overall, and the winner's cursor moves one step older and goes back in. Reading a page costs O(k log k) to build the heap plus O(limit log k) to pop, for k followed authors, instead of collecting and sorting every post they ever wrote. The `Cursor` is an [Iterator](#iterator) over one timeline, and the merge is an iterator over iterators.

**Facade, in `SocialNetwork`.** Clients call `post`, `follow`, `like` and `comment` and never touch the graph, store or policy directly. The facade is where a visibility check happens before an interaction, and where notifications are published, so no client can like a post it cannot see or skip a notification. See [Facade](#facade).

**Observer, in `ActivityListener` and `NotificationCenter`.** The facade reports "Ana liked #2" to every listener and does not know whether it lands in an in-app list, a push service or an analytics stream. New channels are new listeners (**Open/Closed Principle**). The facade also filters self-notifications in one place. See [Observer](#observer).

**Policy object, in `PrivacyPolicy`.** One method decides visibility from the post, the viewer, the follow graph and blocks. Feed, profile, like and comment all call it, which is **Single Responsibility** applied to the rule that hurts most when it is inconsistent.

**Deliberately not used: a feed `Strategy` interface in the core code.** A `FeedStrategy` with fan-out-on-read and fan-out-on-write implementations is the right shape once both exist, and the practice section builds the hybrid. With one strategy it would be an interface with a single implementation, and the two strategies also need different storage (timelines versus per-user inboxes), so the seam belongs above the store, not just around `feed`. Name it in the interview, add it when the second implementation arrives. See [Strategy](#strategy).

> **Key insight:** The data structure decides the feed's cost. Append-only per-author timelines are already sorted, so building a feed is merging, not sorting, and its cost depends on the page size and the number of people followed, not on how much they have ever posted.

## Key flow

```mermaid
sequenceDiagram
    actor Ana
    participant Feed as FeedService
    participant G as FollowGraph
    participant Store as PostStore
    participant PQ as PriorityQueue
    participant Pol as PrivacyPolicy
    Ana->>Feed: feed(Ana, 3, before = null)
    Feed->>G: followingOf(Ana)
    G-->>Feed: Bo, Cy, Eve (plus Ana)
    Feed->>Store: timeline(each author)
    Feed->>PQ: add one cursor per author at its newest post
    Feed->>PQ: poll()
    PQ-->>Feed: Cy cursor at #8
    Feed->>Pol: canView(Ana, #8)
    Pol-->>Feed: true, add to page
    Feed->>PQ: re-add Cy cursor at #3
    Feed->>PQ: poll() until 3 posts or empty
    Feed-->>Ana: #8, #7, #6
```

Ana follows Bo, Cy and Eve, and her own posts are included. The heap starts with four cursors, each at that author's newest post. Every poll returns the newest remaining post among the four; after taking it, that author's cursor steps back one post and returns to the heap. Hidden posts are polled and skipped, so the policy check sits inside the merge. For page 2 the client sends the last post it saw, and each cursor starts below it, so newly published posts do not shift the page.

## Code

One file, the whole design. The scenario sets up follows, posts with all three visibilities, reads two pages of one feed, shows how visibility shapes another user's feed and profile view, double-likes a post, comments with and without permission, and blocks a user.

```java
import java.time.*;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

// ---- Model ----
enum Visibility { PUBLIC, FOLLOWERS, ONLY_ME }

final class User {
    final String id; final String name;
    User(String id, String name) { this.id = id; this.name = name; }
    public String toString() { return name; }
}

final class Comment {
    final User author; final String text;
    Comment(User author, String text) { this.author = author; this.text = text; }
}

class Post {
    final long id; final User author; final String text; final Instant at; final Visibility visibility;
    private final Set<User> likedBy = new LinkedHashSet<>();
    private final List<Comment> comments = new ArrayList<>();
    Post(long id, User author, String text, Instant at, Visibility visibility) {
        this.id = id; this.author = author; this.text = text; this.at = at; this.visibility = visibility;
    }
    synchronized boolean like(User u) { return likedBy.add(u); }          // a set makes double-tap harmless
    synchronized int likes() { return likedBy.size(); }
    synchronized void addComment(Comment c) { comments.add(c); }
    synchronized int commentCount() { return comments.size(); }
    // Newest first; the id breaks ties between posts made in the same instant.
    static final Comparator<Post> NEWEST_FIRST = (a, b) -> {
        int c = b.at.compareTo(a.at);
        return c != 0 ? c : Long.compare(b.id, a.id);
    };
    public String toString() { return "#" + id + " " + author + ": " + text; }
}

// ---- Graph and privacy ----
class FollowGraph {
    private final Map<User, Set<User>> following = new HashMap<>();
    private final Map<User, Set<User>> followers = new HashMap<>();
    private final Set<String> blocks = new HashSet<>();                    // "blocker->blocked"

    synchronized boolean follow(User from, User to) {
        if (from.equals(to)) throw new IllegalArgumentException("cannot follow yourself");
        if (isBlocked(from, to)) throw new IllegalStateException(to + " is not available to " + from);
        boolean added = set(following, from).add(to);
        set(followers, to).add(from);                                       // both directions under one lock
        return added;
    }
    synchronized void block(User blocker, User blocked) {
        blocks.add(blocker.id + "->" + blocked.id);
        set(following, blocker).remove(blocked); set(followers, blocked).remove(blocker);
        set(following, blocked).remove(blocker); set(followers, blocker).remove(blocked);
    }
    synchronized boolean follows(User a, User b) { return set(following, a).contains(b); }
    synchronized boolean isBlocked(User a, User b) { return blocks.contains(a.id + "->" + b.id) || blocks.contains(b.id + "->" + a.id); }
    synchronized List<User> followingOf(User u) { return new ArrayList<>(set(following, u)); }
    synchronized int followerCount(User u) { return set(followers, u).size(); }
    private static Set<User> set(Map<User, Set<User>> m, User u) {
        if (!m.containsKey(u)) m.put(u, new LinkedHashSet<User>());
        return m.get(u);
    }
}

class PrivacyPolicy {
    private final FollowGraph graph;
    PrivacyPolicy(FollowGraph graph) { this.graph = graph; }
    boolean canView(User viewer, Post p) {
        if (p.author.equals(viewer)) return true;
        if (graph.isBlocked(viewer, p.author)) return false;
        switch (p.visibility) {
            case PUBLIC:    return true;
            case FOLLOWERS: return graph.follows(viewer, p.author);
            default:        return false;
        }
    }
}

// ---- Storage: one append-only timeline per author ----
class PostStore {
    private final Map<User, List<Post>> timelines = new HashMap<>();
    private final Map<Long, Post> byId = new HashMap<>();
    private long seq;
    synchronized Post add(User author, String text, Instant at, Visibility v) {
        Post p = new Post(++seq, author, text, at, v);
        if (!timelines.containsKey(author)) timelines.put(author, new ArrayList<Post>());
        timelines.get(author).add(p);                                       // oldest first
        byId.put(p.id, p);
        return p;
    }
    synchronized List<Post> timeline(User author) {                        // snapshot copy
        List<Post> t = timelines.get(author);
        return t == null ? new ArrayList<Post>() : new ArrayList<>(t);
    }
    synchronized Post get(long id) { return byId.get(id); }
}

// ---- Feed: fan-out-on-read with a k-way merge ----
class FeedService {
    private final FollowGraph graph; private final PostStore store; private final PrivacyPolicy privacy;
    FeedService(FollowGraph graph, PostStore store, PrivacyPolicy privacy) { this.graph = graph; this.store = store; this.privacy = privacy; }

    private static final class Cursor {                                     // position in one author's timeline
        final List<Post> posts; int idx;
        Cursor(List<Post> posts, int idx) { this.posts = posts; this.idx = idx; }
        Post head() { return posts.get(idx); }
    }

    // Posts strictly older than 'before' (null = from the top), newest first.
    List<Post> feed(User viewer, int limit, Post before) {
        List<User> sources = graph.followingOf(viewer);
        sources.add(viewer);
        PriorityQueue<Cursor> heap = new PriorityQueue<>((x, y) -> Post.NEWEST_FIRST.compare(x.head(), y.head()));
        for (User u : sources) {
            List<Post> t = store.timeline(u);
            int i = t.size() - 1;
            while (i >= 0 && before != null && Post.NEWEST_FIRST.compare(t.get(i), before) <= 0) i--;
            if (i >= 0) heap.add(new Cursor(t, i));
        }
        List<Post> out = new ArrayList<>();
        while (!heap.isEmpty() && out.size() < limit) {
            Cursor c = heap.poll();
            Post p = c.head();
            if (privacy.canView(viewer, p)) out.add(p);
            if (--c.idx >= 0) heap.add(c);                                  // advance that author's cursor
        }
        return out;
    }
}

// ---- Notifications (Observer) ----
interface ActivityListener { void onActivity(User recipient, String message); }

class NotificationCenter implements ActivityListener {
    private final Map<User, List<String>> inbox = new LinkedHashMap<>();
    public synchronized void onActivity(User recipient, String message) {   // likes and follows notify from many threads
        if (!inbox.containsKey(recipient)) inbox.put(recipient, new ArrayList<String>());
        inbox.get(recipient).add(message);
    }
    synchronized Map<User, List<String>> all() {                           // deep copy, safe to iterate
        Map<User, List<String>> copy = new LinkedHashMap<>();
        for (Map.Entry<User, List<String>> e : inbox.entrySet()) copy.put(e.getKey(), new ArrayList<>(e.getValue()));
        return copy;
    }
}

// ---- Facade used by clients ----
class SocialNetwork {
    private final Clock clock;
    final FollowGraph graph = new FollowGraph();
    final PostStore store = new PostStore();
    final PrivacyPolicy privacy = new PrivacyPolicy(graph);
    final FeedService feeds = new FeedService(graph, store, privacy);
    private final List<ActivityListener> listeners = new CopyOnWriteArrayList<>();   // subscribe can race with notify
    SocialNetwork(Clock clock) { this.clock = clock; }
    void subscribe(ActivityListener l) { listeners.add(l); }

    Post post(User u, String text, Visibility v) { return store.add(u, text, clock.instant(), v); }
    void follow(User from, User to) {
        if (graph.follow(from, to)) notify(to, from, from + " started following you");
        else throw new IllegalStateException(from + " already follows " + to);
    }
    void like(User u, long postId) {
        Post p = visible(u, postId);
        if (p.like(u)) notify(p.author, u, u + " liked " + "#" + p.id);
    }
    void comment(User u, long postId, String text) {
        Post p = visible(u, postId);
        p.addComment(new Comment(u, text));
        notify(p.author, u, u + " commented on #" + p.id + ": " + text);
    }
    List<Post> profile(User viewer, User author) {
        List<Post> out = new ArrayList<>();
        for (Post p : store.timeline(author)) if (privacy.canView(viewer, p)) out.add(p);
        Collections.reverse(out);
        return out;
    }
    private Post visible(User u, long postId) {
        Post p = store.get(postId);
        if (p == null || !privacy.canView(u, p)) throw new NoSuchElementException("post #" + postId + " not found");
        return p;
    }
    private void notify(User recipient, User actor, String msg) {
        if (recipient.equals(actor)) return;
        for (ActivityListener l : listeners) l.onActivity(recipient, msg);
    }
}

class StepClock extends Clock {
    private Instant now;
    StepClock(Instant start) { now = start; }
    public synchronized Instant instant() { Instant t = now; now = now.plusSeconds(60); return t; }
    public ZoneId getZone() { return ZoneOffset.UTC; }
    public Clock withZone(ZoneId z) { return this; }
}

public class Main {
    static void attempt(String label, Runnable r) {
        try { r.run(); System.out.println(label + ": ok"); }
        catch (RuntimeException e) { System.out.println(label + ": refused, " + e.getMessage()); }
    }
    static void show(String title, List<Post> posts) {
        System.out.println(title);
        for (Post p : posts) System.out.println("  " + p + " (" + p.visibility + ")");
    }

    public static void main(String[] args) {
        User ana = new User("u1", "Ana"), bo = new User("u2", "Bo"), cy = new User("u3", "Cy"), dee = new User("u4", "Dee"), eve = new User("u5", "Eve");
        SocialNetwork net = new SocialNetwork(new StepClock(Instant.parse("2026-06-01T12:00:00Z")));
        NotificationCenter center = new NotificationCenter();
        net.subscribe(center);

        net.follow(ana, bo); net.follow(ana, cy); net.follow(ana, eve); net.follow(bo, ana);
        attempt("Ana follows Bo again", () -> net.follow(ana, bo));
        attempt("Ana follows herself", () -> net.follow(ana, ana));

        Post p1 = net.post(eve, "Tour dates are out", Visibility.PUBLIC);
        Post p2 = net.post(bo, "Shipped the new app", Visibility.PUBLIC);
        Post p3 = net.post(cy, "Family photo", Visibility.FOLLOWERS);
        net.post(dee, "Hot take on tabs vs spaces", Visibility.PUBLIC);
        net.post(bo, "Draft: rant about meetings", Visibility.ONLY_ME);
        net.post(ana, "Hello world", Visibility.PUBLIC);
        net.post(eve, "New single on Friday", Visibility.PUBLIC);
        net.post(cy, "Run club at 7", Visibility.PUBLIC);

        List<Post> page1 = net.feeds.feed(ana, 3, null);
        show("Ana's feed, page 1:", page1);
        show("Ana's feed, page 2:", net.feeds.feed(ana, 3, page1.get(page1.size() - 1)));
        show("Bo's feed:", net.feeds.feed(bo, 10, null));
        show("Dee views Cy's profile:", net.profile(dee, cy));

        attempt("Ana likes #" + p2.id + " twice", () -> { net.like(ana, p2.id); net.like(ana, p2.id); });
        attempt("Bo likes his own #" + p2.id, () -> net.like(bo, p2.id));
        attempt("Ana comments on Cy's #" + p3.id, () -> net.comment(ana, p3.id, "lovely"));
        attempt("Dee comments on Cy's #" + p3.id, () -> net.comment(dee, p3.id, "who is that?"));
        System.out.println("#" + p2.id + " likes " + p2.likes() + ", #" + p3.id + " comments " + p3.commentCount());

        net.follow(dee, cy);
        net.graph.block(cy, dee);
        attempt("Dee follows Cy after being blocked", () -> net.follow(dee, cy));
        attempt("Dee likes Cy's public post #8", () -> net.like(dee, 8));
        show("Dee views Cy's profile after block:", net.profile(dee, cy));
        System.out.println("Cy followers " + net.graph.followerCount(cy) + ", Eve followers " + net.graph.followerCount(eve) + ", #" + p1.id + " likes " + p1.likes());

        System.out.println("notifications:");
        for (Map.Entry<User, List<String>> e : center.all().entrySet())
            System.out.println("  " + e.getKey() + ": " + e.getValue());
    }
}
```

```output
Ana follows Bo again: refused, Ana already follows Bo
Ana follows herself: refused, cannot follow yourself
Ana's feed, page 1:
  #8 Cy: Run club at 7 (PUBLIC)
  #7 Eve: New single on Friday (PUBLIC)
  #6 Ana: Hello world (PUBLIC)
Ana's feed, page 2:
  #3 Cy: Family photo (FOLLOWERS)
  #2 Bo: Shipped the new app (PUBLIC)
  #1 Eve: Tour dates are out (PUBLIC)
Bo's feed:
  #6 Ana: Hello world (PUBLIC)
  #5 Bo: Draft: rant about meetings (ONLY_ME)
  #2 Bo: Shipped the new app (PUBLIC)
Dee views Cy's profile:
  #8 Cy: Run club at 7 (PUBLIC)
Ana likes #2 twice: ok
Bo likes his own #2: ok
Ana comments on Cy's #3: ok
Dee comments on Cy's #3: refused, post #3 not found
#2 likes 2, #3 comments 1
Dee follows Cy after being blocked: refused, Cy is not available to Dee
Dee likes Cy's public post #8: refused, post #8 not found
Dee views Cy's profile after block:
Cy followers 1, Eve followers 1, #1 likes 0
notifications:
  Bo: [Ana started following you, Ana liked #2]
  Cy: [Ana started following you, Ana commented on #3: lovely, Dee started following you]
  Eve: [Ana started following you]
  Ana: [Bo started following you]
```

Page 2 of Ana's feed skips `#5` (Bo's Only-me draft, polled and filtered) and `#4` (Dee, whom Ana does not follow, so no cursor exists for her). Bo's feed contains his own draft, because authors always see their own posts. Dee is not Cy's follower, so Cy's profile shows her only the public post, and her comment on the Followers-only photo is refused with "not found" rather than "forbidden", so the response does not reveal that the post exists. Ana's second like changes nothing and Bo's like of his own post does not notify him. After the block, Dee's follow is gone (Cy has one follower, Ana), and even Cy's public post is invisible to Dee.

> **Watch out:** Do not paginate a feed with page numbers and offsets. Between page 1 and page 2, new posts arrive at the top and shift everything down, so the user sees duplicates. Use a cursor (the last post seen, compared by time and id) so each page starts strictly below the previous one.

## Concurrency and edge cases

The contention points are **interactions on one hot object**. A viral post receives thousands of likes per second, many of them double taps; a celebrity gains followers from many threads at once. A counter field (`likes++`) loses updates under concurrency and counts double taps twice. The design stores likes as a **set of user ids** instead: adding is idempotent, and the count is the size of the set. In the demo below the set is `ConcurrentHashMap.newKeySet()`, which makes each add atomic without a lock (see [Concurrent Collections](#concurrent-collections)). At real scale a like is a row with a unique key (post, user), and the displayed count is an approximate counter updated asynchronously.

Follows update two maps, `following[from]` and `followers[to]`. Two concurrent-collection operations would each be atomic, but a reader could see one without the other. `FollowGraph.follow` updates both under one lock, so the two directions always agree. Timelines are append-only, and `PostStore.timeline` returns a copy, so a feed merge never iterates a list that another thread is appending to. That copy costs O(timeline length), which is fine for the demo; to keep a page's cost independent of history, a real store hands out a read-only view instead (an append-only list never changes the indices a cursor already holds). Notifications are shared state too: the facade's listener list is a `CopyOnWriteArrayList`, so a `subscribe` never breaks a `notify` that is iterating it, and `NotificationCenter` appends under its own lock and hands out a copy from `all()`, because likes, comments and follows on different threads all write to it. See [Thread Safety](#thread-safety).

The demo has 2,000 users, each tapping Like twice on the same post and Follow twice on the same star, through 8 threads.

```java
import java.util.*;
import java.util.concurrent.*;

class Post {
    private final Set<Integer> likedBy = ConcurrentHashMap.newKeySet();   // likes are a set of user ids
    boolean like(int userId) { return likedBy.add(userId); }
    int likes() { return likedBy.size(); }
}

class FollowGraph {
    private final Map<Integer, Set<Integer>> following = new HashMap<>();
    private final Map<Integer, Set<Integer>> followers = new HashMap<>();
    // Both maps change under one lock, so they can never disagree.
    synchronized boolean follow(int from, int to) {
        boolean added = following.computeIfAbsent(from, k -> new HashSet<>()).add(to);
        followers.computeIfAbsent(to, k -> new HashSet<>()).add(from);
        return added;
    }
    synchronized int followerCount(int u) { return followers.getOrDefault(u, Collections.<Integer>emptySet()).size(); }
    synchronized int followingEntries() {
        int n = 0;
        for (Set<Integer> s : following.values()) n += s.size();
        return n;
    }
}

public class Main {
    public static void main(String[] args) throws Exception {
        Post viral = new Post();
        FollowGraph graph = new FollowGraph();
        int star = 0;
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        // 2,000 users each double-tap like on the same post and tap Follow twice on the same star.
        for (int u = 1; u <= 2000; u++) {
            final int user = u;
            for (int tap = 0; tap < 2; tap++)
                pool.submit(() -> { start.await(); viral.like(user); graph.follow(user, star); return null; });
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(10, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        System.out.println("likes " + viral.likes());
        System.out.println("star followers " + graph.followerCount(star) + ", following entries " + graph.followingEntries());
    }
}
```

```output
likes 2000
star followers 2000, following entries 2000
```

Every user counts once, whatever the interleaving, and the follower count of the star equals the number of entries in everyone's following sets. The output is the same on every run.

Edge cases to mention:

- **Self-follow:** refused. **Repeated follow:** reported, no new notification.
- **Post deleted while in someone's feed page:** the next page's cursor still works, because it compares by time and id, not by position.
- **Visibility changed after posting:** the check runs at read time, so a post switched to Only me disappears from feeds immediately.
- **Block:** removes follows both ways, stops new follows, hides public posts too; interactions return "not found".
- **Unfollow:** the next feed read simply has one cursor fewer; nothing to clean up with fan-out-on-read.
- **Following no one:** the feed is the user's own posts only.
- **Ties in time:** posts in the same instant are ordered by id, so pages are stable.
- **Self-like and self-comment:** allowed, but no notification.

## Follow-ups interviewers ask

**1. "A user follows 2,000 accounts; reading the feed is slow."** That is the cost of fan-out-on-read: 2,000 cursors and 2,000 timeline reads per page. Precompute instead: when someone posts, push the post id into each follower's inbox (fan-out-on-write), so reading is a single list. `SocialNetwork.post` and the store change; the policy and listeners do not.

**2. "A celebrity with 50 million followers posts; fan-out-on-write melts."** Use a hybrid. Normal authors push into followers' inboxes; authors above a follower threshold do not, and their recent posts are merged in when the feed is read. The practice section implements it.

**3. "Rank the feed instead of sorting by time."** Keep the merge to gather candidates (say the newest 200), then score them with a `RankingStrategy` (recency, affinity to the author, engagement). `FeedService` gains one step after the merge; the store and graph do not change.

```java
interface RankingStrategy { double score(User viewer, Post p); }

List<Post> ranked(User viewer, List<Post> candidates, RankingStrategy r, int limit) {
    List<Post> out = new ArrayList<>(candidates);
    out.sort((a, b) -> Double.compare(r.score(viewer, b), r.score(viewer, a)));
    return out.subList(0, Math.min(limit, out.size()));
}
```

**4. "Private accounts: following needs approval."** A pending-follow set per private user and approve/decline actions; `FollowGraph.follow` creates a request instead of an edge when the target is private. This is the one place the design starts to look like LinkedIn's request lifecycle.

**5. "Mentions and hashtags."** Parse them in `post`, publish a "mentioned you" activity to each mentioned user who can see the post, and keep a hashtag index (tag to post ids). The feed does not change.

**6. "Push notifications must not slow down liking."** A new asynchronous `ActivityListener` that puts messages on a bounded queue drained by a worker. The facade still calls listeners synchronously, but this one only enqueues.

## Common mistakes

- **Sorting all posts of all followed users on every read.** Cost grows with history. Fix: k-way merge over already sorted per-author timelines.
- **Offset pagination.** Duplicates and gaps as new posts arrive. Fix: cursor pagination by (time, id).
- **A like counter instead of a set of likers.** Double taps count twice and concurrent increments are lost. Fix: a set keyed by user; the count is its size.
- **Checking privacy in the feed only.** A direct link to a Followers-only post can still be liked or commented on. Fix: every interaction calls the same `PrivacyPolicy`.
- **Updating `followers` and `following` separately.** Counts disagree after a race. Fix: change both under one lock, or derive one from the other.
- **Pure fan-out-on-write.** One celebrity post becomes millions of inbox writes. Fix: hybrid, with celebrities merged on read.
- **Telling a blocked user "forbidden".** That reveals the post exists. Fix: answer "not found".

## Interview questions

**Q: How does the k-way merge build a feed, and what does it cost?**
Each followed author's timeline is sorted newest-last, so a cursor at its end gives that author's newest post. A priority queue of k cursors, ordered by the post they point at, yields the newest post overall on each poll; the cursor then steps back and is re-inserted. A page of n posts costs O(k log k + n log k), independent of how many posts exist in total.

**Q: What is the difference between fan-out-on-read and fan-out-on-write?**
On read, the feed is assembled when requested by merging followed timelines: writes are cheap, reads do work proportional to the number of followed accounts. On write, each post is pushed into every follower's precomputed inbox: reads are a single list, writes cost one insert per follower. Read-heavy systems prefer write fan-out, except for authors with huge audiences.

**Q: How is this design different from LinkedIn's?**
LinkedIn's relation is mutual and needs acceptance, the interesting algorithm is degree of connection, and audiences are bounded. Here following is directed and immediate, audiences are unbounded, and the hard part is the feed and the cost of popular authors. Privacy is per post rather than per profile.

**Q: Why store likes as a set of users instead of a counter?**
A set makes a like idempotent: a double tap or a retried request adds nothing, and the count is the set size. A counter cannot tell a second tap from a second person and loses increments under concurrency unless it is atomic, and even then it still double counts.

**Q: Why cursor pagination?**
Offsets are positions in a list that keeps changing at the top. A cursor is a fixed point, "older than post #6", so new posts never shift the next page. It also lets each per-author cursor start directly below the boundary.

**Q: Follow-up: a celebrity with tens of millions of followers posts. What happens in each strategy?**
With fan-out-on-read nothing special happens at write time; readers merge her timeline like any other. With fan-out-on-write the post triggers tens of millions of inbox inserts, delaying delivery for everyone. A hybrid pushes for normal authors and pulls for celebrities, merging their recent posts into each reader's precomputed inbox at read time.

**Q: Follow-up: a user changes a post from Public to Only me. Who still sees it?**
With fan-out-on-read and a read-time privacy check, nobody else sees it from the next read on. With precomputed inboxes the post id may still sit in followers' inboxes, so the check must still run at read time; inboxes store ids, never pre-filtered content.

**Q: Follow-up: how do you show a like count on a post with millions of likes?**
Keep the unique (post, user) likes as the source of truth for "did I like this", and keep the displayed count as a separate counter updated asynchronously or in shards, then summed. The displayed number can lag by a few seconds; the per-user state must not.

## Practice

Implement a hybrid feed. Authors with at least 3 followers are celebrities: their posts are stored only in their own list and merged into followers' feeds at read time. Everyone else's posts are pushed into each follower's inbox, and the author's own inbox, at write time. Count inbox writes to show the saving.

**Hint:** Keep a `Deque<Post>` inbox per user for pushed posts (newest first) and a list per celebrity. At read time, take the inbox plus the newest `limit` posts of each followed celebrity, sort that small set by id, and cut to `limit`.

<details>
<summary>Show solution</summary>

`star` has four followers and is a celebrity, so her two posts cost no inbox writes; `bo` has two followers and pushes to three inboxes per post. Every reader still sees one consistent newest-first feed. The read-time merge only touches `limit` posts per followed celebrity, which is why the threshold keeps both sides bounded.

```java
import java.util.*;

final class Post {
    final long id; final String author; final String text;
    Post(long id, String author, String text) { this.id = id; this.author = author; this.text = text; }
    public String toString() { return "#" + id + " " + author + ": " + text; }
}

class HybridFeed {
    private final int celebrityThreshold;
    private final Map<String, Set<String>> followers = new HashMap<>();
    private final Map<String, Set<String>> following = new HashMap<>();
    private final Map<String, Deque<Post>> inbox = new HashMap<>();       // precomputed, newest first
    private final Map<String, List<Post>> celebrityPosts = new HashMap<>(); // oldest first
    private long seq;
    int pushes;                                                            // inbox writes, to show the saving

    HybridFeed(int celebrityThreshold) { this.celebrityThreshold = celebrityThreshold; }

    void follow(String from, String to) { of(followers, to).add(from); of(following, from).add(to); }
    boolean isCelebrity(String u) { return of(followers, u).size() >= celebrityThreshold; }

    void post(String author, String text) {
        Post p = new Post(++seq, author, text);
        if (isCelebrity(author)) {                                         // fan-out-on-read
            if (!celebrityPosts.containsKey(author)) celebrityPosts.put(author, new ArrayList<Post>());
            celebrityPosts.get(author).add(p);
            return;
        }
        for (String f : of(followers, author)) { inboxOf(f).addFirst(p); pushes++; }   // fan-out-on-write
        inboxOf(author).addFirst(p);
        pushes++;
    }

    List<Post> feed(String user, int limit) {
        List<Post> merged = new ArrayList<>(inboxOf(user));
        for (String f : of(following, user)) {
            List<Post> cp = celebrityPosts.get(f);
            if (cp == null) continue;
            for (int i = cp.size() - 1, taken = 0; i >= 0 && taken < limit; i--, taken++) merged.add(cp.get(i));
        }
        merged.sort((a, b) -> Long.compare(b.id, a.id));
        return merged.subList(0, Math.min(limit, merged.size()));
    }

    private Deque<Post> inboxOf(String u) {
        if (!inbox.containsKey(u)) inbox.put(u, new ArrayDeque<Post>());
        return inbox.get(u);
    }
    private static Set<String> of(Map<String, Set<String>> m, String u) {
        if (!m.containsKey(u)) m.put(u, new LinkedHashSet<String>());
        return m.get(u);
    }
}

public class Main {
    public static void main(String[] args) {
        HybridFeed f = new HybridFeed(3);
        for (String fan : Arrays.asList("ana", "bo", "cy", "dee")) f.follow(fan, "star");
        f.follow("ana", "bo"); f.follow("cy", "bo");
        System.out.println("star is celebrity: " + f.isCelebrity("star") + ", bo is celebrity: " + f.isCelebrity("bo"));

        f.post("bo", "Shipped the new app");
        f.post("star", "Tour dates are out");
        f.post("dee", "Nobody follows me yet");
        f.post("bo", "Lunch?");
        f.post("star", "New single on Friday");

        for (String u : Arrays.asList("ana", "cy", "dee")) System.out.println(u + ": " + f.feed(u, 3));
        System.out.println("inbox writes: " + f.pushes + " (star's 2 posts cost 0)");
    }
}
```

```output
star is celebrity: true, bo is celebrity: false
ana: [#5 star: New single on Friday, #4 bo: Lunch?, #2 star: Tour dates are out]
cy: [#5 star: New single on Friday, #4 bo: Lunch?, #2 star: Tour dates are out]
dee: [#5 star: New single on Friday, #3 dee: Nobody follows me yet, #2 star: Tour dates are out]
inbox writes: 7 (star's 2 posts cost 0)
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Directed follow graph plus a feed merged from sorted timelines |
| Feed | Fan-out-on-read: k-way merge with a priority queue of per-author cursors |
| Cost | O(k log k + n log k) per page, independent of history |
| Pagination | Cursor by (time, id), never offsets |
| Privacy | One `PrivacyPolicy` for feed, profile, like and comment; "not found" when hidden |
| Likes | Set of users: idempotent and concurrency-safe |
| Scale | Hybrid: push for normal authors, pull for celebrities |
| vs LinkedIn | Directed, no consent, unbounded audience; the feed is the hard part |

## Quiz

```quiz
[
  {"q": "Ana follows 50 accounts and asks for a page of 10 posts. With the k-way merge, roughly how many heap polls are needed if nothing is hidden?", "options": ["10", "50", "500", "Every post the 50 accounts ever wrote"], "answer": 0, "why": "Each poll yields the next newest visible post, so a page of 10 needs 10 polls after the heap of 50 cursors is built."},
  {"q": "Why is offset pagination a bad fit for a news feed?", "options": ["Offsets cannot be stored in a URL", "New posts at the top shift later pages, causing duplicates and gaps", "Offsets only work with fan-out-on-write", "Java lists do not support subList"], "answer": 1, "why": "A cursor anchored to the last seen post is stable while new posts arrive."},
  {"q": "A user double-taps Like. With likes stored as a set of user ids, what is the like count afterwards?", "options": ["Two more than before", "It depends on thread timing", "One more than before", "Unchanged, the second tap removes the like"], "answer": 2, "why": "The second add finds the user already in the set and changes nothing."},
  {"q": "Which strategy handles a celebrity with 50 million followers best?", "options": ["Pure fan-out-on-write", "Sorting all posts globally on each read", "Copying each post into a global feed table", "A hybrid: push for normal authors, merge celebrity posts at read time"], "answer": 3, "why": "The hybrid avoids millions of inbox writes per celebrity post while keeping most reads cheap."},
  {"q": "Dee is blocked by Cy and tries to like Cy's public post. What should the API answer?", "options": ["Not found, so the block and the post are not revealed", "Forbidden, because Dee is blocked", "Success, because the post is public", "Success, but no notification is sent"], "answer": 0, "why": "Blocks override visibility, and answering not found avoids leaking that the post exists."}
]
```
