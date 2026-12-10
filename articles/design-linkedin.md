---
title: Design LinkedIn
importance: Medium
minutes: 27
summary: A professional network with a State-driven connection request lifecycle, an undirected graph with depth-limited BFS for 1st/2nd/3rd degree, privacy checks that depend on that degree, a connections-only feed, a job board with one application per member, and Observer notifications.
---

> **In one line:** LinkedIn in an LLD round is a mutual, consent-based graph: a connection exists only after a request moves from Pending to Accepted, the degree between two people is a bounded breadth-first search, and that degree then drives what each person is allowed to see.

> **Analogy:** It works like being introduced at a conference. You hand someone your card (a request), they can take it, hand it back or ignore it, and you can change your mind before they answer. A friend of a friend is someone you can be introduced to, and you tell strangers less about yourself than you tell people you know. Where the analogy breaks: at a conference two people can offer their cards at the same moment and simply shake hands, while software has to notice the two crossed requests and merge them into one connection deliberately.

"Design LinkedIn: profiles, connections, a feed, and jobs. Focus on the core objects." The shape of the problem is **a graph with a consent step in front of every edge**, plus features that read the graph: degree badges, privacy, the feed, recommendations. Jobs are a separate, simpler bounded context that shares only members and notifications. The trap is to spend the round listing entities (Skill, Endorsement, Company, School). The interviewer wants the request lifecycle, the degree computation and where privacy is enforced. The [Design a Social Networking Service](#design-social-network) article covers the other common variant: a directed follow graph where the hard part is building the feed.

## Requirements

### Clarifying questions

1. **Are connections mutual?** Yes. A connection is undirected and requires the other person's acceptance. Following without consent exists on LinkedIn but is a follow-up.
2. **What can happen to a request?** The receiver accepts or declines; the sender can withdraw while it is pending. Assume finished requests cannot be reopened; a new request is a new object.
3. **What if two people invite each other before either answers?** Treat the second request as acceptance and connect once.
4. **How far do degrees go?** 1st, 2nd and 3rd; anyone farther is "out of network". Assume the degree is computed on demand.
5. **Which privacy settings?** Profile visible to everyone, to the network (up to 2nd degree), or to 1st-degree connections only. Others see a stub with the name only.
6. **Whose posts are in the feed?** Your own and your 1st-degree connections', newest first, with a limit. Ranking and ads are out of scope.
7. **What does the job board need?** Post a job, apply, close the job. One application per member per job; no applications after closing; the poster is notified.
8. **Which notifications?** New invitation, accepted invitation, new application. Assume in-app only; email is another listener.

> **Interview tip:** Ask question 3 out loud. Crossed requests are the one place where the naive design produces a corrupt state (two pending requests between people who clearly both want to connect), and it is also the concurrency question in disguise.

### Functional

- Create members with a headline and a profile visibility setting.
- Send, accept, decline and withdraw connection requests; refuse self-requests, duplicates and requests to existing connections.
- Merge crossed requests into one connection.
- Compute the degree between two members up to 3.
- Show the full profile or a stub depending on visibility and degree.
- Build a feed of own and 1st-degree posts, newest first, limited.
- Post jobs, apply once, close jobs; refuse applications to closed jobs.
- Notify members about invitations, acceptances and applications.

### Non-functional

- **Consistency:** the graph never holds an edge without an accepted request, and a pair never has requests pending in both directions.
- **Bounded work:** degree search stops at depth 3; it never walks the whole graph.
- **Privacy by default:** the profile check lives in one service, so no screen can forget it.
- **Extensibility:** new notification channels and new request types without touching the graph.
- **Determinism for tests:** post times come from an injected clock.

### Out of scope

Messaging, endorsements, companies and schools as entities, search, ads, feed ranking, recruiter seats, the follow (non-mutual) relation, persistence and sharding of the graph.

## Entities and responsibilities

| Class | Responsibility | Key methods |
|---|---|---|
| `Member` | Identity, headline and profile visibility | fields only |
| `Visibility` | EVERYONE, NETWORK (up to 2nd), CONNECTIONS (1st only) | values |
| `ConnectionRequest` | One invitation and its current state | `accept`, `decline`, `withdraw`, `state` |
| `RequestState` | State: what each action means in each state | `accept`, `decline`, `withdraw` |
| `SocialGraph` | Undirected adjacency sets; bounded BFS | `connect`, `connected`, `connections`, `degree` |
| `ConnectionService` | Validates and applies request actions atomically; merges crossed requests | `request`, `accept`, `decline`, `withdraw` |
| `ProfileService` | Decides full profile or stub from visibility and degree | `view` |
| `Post` | Immutable author, text and time | fields only |
| `FeedService` | Stores posts and builds a member's feed | `post`, `feed` |
| `JobPosting` | A job, its open flag and its applications | `isOpen`, `close` |
| `JobBoard` | Posts jobs and accepts at most one application per member | `post`, `apply`, `close` |
| `Notification`, `NotificationListener`, `NotificationHub`, `Inbox` | Observer: hub publishes, listeners deliver | `publish`, `subscribe`, `onNotification` |

**Relationships.** `SocialGraph` has an **association** with `Member`s through its adjacency sets; members exist without the graph. `ConnectionService` **aggregates** pending `ConnectionRequest`s and **uses** the shared `SocialGraph` and `NotificationHub` (both injected, so several services share one graph). Each `ConnectionRequest` **composes** its `RequestState`. `FeedService` **composes** its `Post`s; `JobBoard` **composes** `JobPosting`s, which hold associations to applicant `Member`s. `Inbox` **realizes** `NotificationListener`. `ProfileService` **depends** on the graph and nothing else.

## Class diagram

```mermaid
classDiagram
    class Member {
        +String id
        +String name
        +String headline
        +Visibility visibility
    }
    class Visibility {
        <<enumeration>>
        EVERYONE
        NETWORK
        CONNECTIONS
    }
    class ConnectionRequest {
        +Member from
        +Member to
        -RequestState state
        +accept()
        +decline()
        +withdraw()
    }
    class RequestState {
        <<enumeration>>
        PENDING
        ACCEPTED
        DECLINED
        WITHDRAWN
        +accept() RequestState
        +decline() RequestState
        +withdraw() RequestState
    }
    class SocialGraph {
        -Map adj
        +connect(Member a, Member b)
        +connected(Member a, Member b) boolean
        +connections(Member m) Set
        +degree(Member from, Member to, int maxDepth) int
    }
    class ConnectionService {
        -Map pending
        +request(Member from, Member to) ConnectionRequest
        +accept(ConnectionRequest r)
        +decline(ConnectionRequest r)
        +withdraw(ConnectionRequest r)
    }
    class ProfileService {
        +view(Member viewer, Member target) String
    }
    class Post {
        +Member author
        +String text
        +Instant at
    }
    class FeedService {
        -List posts
        +post(Member author, String text)
        +feed(Member viewer, int limit) List
    }
    class JobPosting {
        +String id
        +String title
        -boolean open
        +close()
    }
    class JobBoard {
        +post(Member poster, String title) JobPosting
        +apply(String jobId, Member applicant)
    }
    class Notification {
        +Member to
        +String text
    }
    class NotificationListener {
        <<interface>>
        +onNotification(Notification n)
    }
    class NotificationHub {
        +subscribe(NotificationListener l)
        +publish(Member to, String text)
    }
    class Inbox
    Member --> Visibility
    ConnectionRequest *-- RequestState
    ConnectionService o-- ConnectionRequest : pending
    ConnectionService --> SocialGraph
    ConnectionService --> NotificationHub
    ProfileService --> SocialGraph
    FeedService --> SocialGraph
    FeedService *-- Post
    JobBoard *-- JobPosting
    JobBoard --> NotificationHub
    NotificationHub o-- NotificationListener
    NotificationHub ..> Notification
    NotificationListener <|.. Inbox
    SocialGraph --> Member
```

## Patterns and why

**State, in `RequestState`.** The four states are enum constants, and only `PENDING` overrides `accept`, `decline` and `withdraw`; the terminal states inherit methods that throw. `ConnectionRequest` simply asks its state for the next one. "Accept a declined invitation" and "withdraw an accepted one" become impossible by construction rather than by a growing `if` chain, and adding an `EXPIRED` state is one constant. This is the enum form of [State](#state); it fits because the set of states is closed and each one is tiny.

**Observer, in `NotificationHub` with `NotificationListener` and `Inbox`.** Connection and job services publish a `Notification` and do not know whether it ends up in an in-app inbox, an email digest or a push message. A new channel is a new listener, the **Open/Closed Principle**, and the services keep a [Single Responsibility](#single-responsibility-principle-srp). See [Observer](#observer).

**One home per rule, in `ProfileService` and `ConnectionService`.** Privacy is decided in exactly one method, from visibility and degree. Request rules (no self, no duplicate, no request to an existing connection, merge crossed requests) are all in `request`, under one lock. This is less a GoF pattern than a discipline, but it is what makes the graph trustworthy.

**Graph traversal, in `SocialGraph.degree`.** Level-by-level breadth-first search with a `seen` set and a depth cap. BFS gives the shortest path length in an unweighted graph, which is exactly the "degree". The cap matters more than the algorithm: with a few hundred connections each, depth 3 already touches millions of members.

**Deliberately not used: a `Connection` entity with its own state machine.** It is tempting to model one `Connection` object that moves from Pending to Connected. That mixes two lifecycles: the invitation, which can be declined or withdrawn and should be kept for history, and the edge, which only exists once both agree. Keeping `ConnectionRequest` separate from the graph's edge means the graph never contains half-agreed relationships.

> **Key insight:** The graph only ever learns about an edge from `ConnectionService.accept`. Everything that reads the graph (degree, privacy, feed, recommendations) can then trust it completely, and none of those readers needs to know that requests exist.

## Key flow

```mermaid
sequenceDiagram
    actor Chen
    actor Divya
    participant CS as ConnectionService
    participant Req as ConnectionRequest
    participant G as SocialGraph
    participant Hub as NotificationHub
    Chen->>CS: request(Chen, Divya)
    CS->>CS: not self, not connected, no duplicate
    CS->>Req: new (PENDING)
    CS->>Hub: publish(Divya, "Chen wants to connect")
    Divya->>CS: request(Divya, Chen)
    CS->>CS: finds pending Chen to Divya
    CS->>Req: accept()
    Req-->>CS: ACCEPTED
    CS->>G: connect(Chen, Divya)
    CS->>Hub: publish(Chen, "Divya accepted your invitation")
```

Chen invites Divya. Before answering, Divya invites Chen from her own phone. Instead of creating a second pending request, `request` looks for the reverse request, finds Chen's, and accepts it. The pair ends with one edge and no pending requests, and Chen receives the "accepted" notification he would have received anyway. The whole check and merge runs inside `synchronized` methods, so the two requests cannot both decide they are first.

## Code

One file, the whole design. The scenario builds a small network, exercises every request transition including the refused ones, prints degrees and privacy-filtered profile views, builds two feeds, runs the job board with a duplicate and a late application, and prints everyone's notifications.

```java
import java.time.*;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

// ---- Members and privacy ----
enum Visibility { EVERYONE, NETWORK, CONNECTIONS }   // NETWORK = up to 2nd degree

final class Member {
    final String id; final String name; final String headline; final Visibility visibility;
    Member(String id, String name, String headline, Visibility visibility) {
        this.id = id; this.name = name; this.headline = headline; this.visibility = visibility;
    }
    public String toString() { return name; }
}

// ---- Notifications (Observer) ----
final class Notification {
    final Member to; final String text;
    Notification(Member to, String text) { this.to = to; this.text = text; }
}

interface NotificationListener { void onNotification(Notification n); }

class NotificationHub {
    private final List<NotificationListener> listeners = new CopyOnWriteArrayList<>();
    void subscribe(NotificationListener l) { listeners.add(l); }
    void publish(Member to, String text) {
        Notification n = new Notification(to, text);
        for (NotificationListener l : listeners) l.onNotification(n);
    }
}

class Inbox implements NotificationListener {
    private final Map<Member, List<String>> byMember = new LinkedHashMap<>();
    public synchronized void onNotification(Notification n) {   // called from several services' threads
        if (!byMember.containsKey(n.to)) byMember.put(n.to, new ArrayList<String>());
        byMember.get(n.to).add(n.text);
    }
    synchronized Map<Member, List<String>> all() {
        Map<Member, List<String>> copy = new LinkedHashMap<>();
        for (Map.Entry<Member, List<String>> e : byMember.entrySet()) copy.put(e.getKey(), new ArrayList<>(e.getValue()));
        return copy;
    }
}

// ---- Connection requests (State) ----
enum RequestState {
    PENDING {
        RequestState accept() { return ACCEPTED; }
        RequestState decline() { return DECLINED; }
        RequestState withdraw() { return WITHDRAWN; }
    },
    ACCEPTED, DECLINED, WITHDRAWN;
    // Terminal states inherit these refusals; only PENDING overrides them.
    RequestState accept() { throw new IllegalStateException("request already " + this); }
    RequestState decline() { throw new IllegalStateException("request already " + this); }
    RequestState withdraw() { throw new IllegalStateException("request already " + this); }
}

class ConnectionRequest {
    final Member from; final Member to;
    private RequestState state = RequestState.PENDING;
    ConnectionRequest(Member from, Member to) { this.from = from; this.to = to; }
    RequestState state() { return state; }
    void accept() { state = state.accept(); }
    void decline() { state = state.decline(); }
    void withdraw() { state = state.withdraw(); }
}

// ---- Graph ----
// Every method locks the graph, so profile and feed reads are safe while ConnectionService writes.
class SocialGraph {
    private final Map<Member, Set<Member>> adj = new HashMap<>();
    synchronized void connect(Member a, Member b) { neighbours(a).add(b); neighbours(b).add(a); }
    synchronized boolean connected(Member a, Member b) { return neighbours(a).contains(b); }
    synchronized Set<Member> connections(Member m) { return new LinkedHashSet<>(neighbours(m)); }   // a copy
    private Set<Member> neighbours(Member m) {
        if (!adj.containsKey(m)) adj.put(m, new LinkedHashSet<Member>());
        return adj.get(m);
    }
    // Breadth-first search, stopping at maxDepth. Returns 0 for self, -1 if farther than maxDepth.
    synchronized int degree(Member from, Member to, int maxDepth) {
        if (from.equals(to)) return 0;
        Set<Member> seen = new HashSet<>(Collections.singleton(from));
        List<Member> frontier = Collections.singletonList(from);
        for (int depth = 1; depth <= maxDepth && !frontier.isEmpty(); depth++) {
            List<Member> next = new ArrayList<>();
            for (Member m : frontier)
                for (Member n : neighbours(m)) {
                    if (n.equals(to)) return depth;
                    if (seen.add(n)) next.add(n);
                }
            frontier = next;
        }
        return -1;
    }
}

class ConnectionService {
    private final SocialGraph graph;
    private final NotificationHub hub;
    private final Map<String, ConnectionRequest> pending = new HashMap<>();   // "from->to"
    ConnectionService(SocialGraph graph, NotificationHub hub) { this.graph = graph; this.hub = hub; }

    synchronized ConnectionRequest request(Member from, Member to) {
        if (from.equals(to)) throw new IllegalArgumentException("cannot connect to yourself");
        if (graph.connected(from, to)) throw new IllegalStateException(from + " and " + to + " are already connected");
        if (pending.containsKey(from.id + "->" + to.id)) throw new IllegalStateException("request already pending");
        ConnectionRequest reverse = pending.get(to.id + "->" + from.id);
        if (reverse != null) { accept(reverse); return reverse; }    // they asked us first: just connect
        ConnectionRequest r = new ConnectionRequest(from, to);
        pending.put(from.id + "->" + to.id, r);
        hub.publish(to, from + " wants to connect");
        return r;
    }
    synchronized void accept(ConnectionRequest r) {
        r.accept();                                                   // throws unless PENDING
        pending.remove(r.from.id + "->" + r.to.id);
        graph.connect(r.from, r.to);
        hub.publish(r.from, r.to + " accepted your invitation");
    }
    synchronized void decline(ConnectionRequest r) { r.decline(); pending.remove(r.from.id + "->" + r.to.id); }
    synchronized void withdraw(ConnectionRequest r) { r.withdraw(); pending.remove(r.from.id + "->" + r.to.id); }
}

// ---- Profiles with privacy ----
class ProfileService {
    private final SocialGraph graph;
    ProfileService(SocialGraph graph) { this.graph = graph; }
    String view(Member viewer, Member target) {
        int d = graph.degree(viewer, target, 3);
        boolean full;
        switch (target.visibility) {
            case EVERYONE: full = true; break;
            case NETWORK:  full = d >= 0 && d <= 2; break;
            default:       full = d >= 0 && d <= 1; break;
        }
        String deg = d < 0 ? "out of network" : d == 0 ? "you" : ordinal(d);
        return target + " (" + deg + ")" + (full ? ": " + target.headline : ": [private profile]");
    }
    static String ordinal(int d) { return d == 1 ? "1st" : d == 2 ? "2nd" : "3rd"; }
}

// ---- Feed ----
final class Post {
    final Member author; final String text; final Instant at;
    Post(Member author, String text, Instant at) { this.author = author; this.text = text; this.at = at; }
}

class FeedService {
    private final SocialGraph graph;
    private final Clock clock;
    private final List<Post> posts = new ArrayList<>();
    FeedService(SocialGraph graph, Clock clock) { this.graph = graph; this.clock = clock; }
    synchronized void post(Member author, String text) { posts.add(new Post(author, text, clock.instant())); }
    List<Post> feed(Member viewer, int limit) {
        Set<Member> sources = graph.connections(viewer);              // a copy, taken under the graph lock
        sources.add(viewer);
        List<Post> out = new ArrayList<>();
        synchronized (this) { for (Post p : posts) if (sources.contains(p.author)) out.add(p); }
        out.sort((a, b) -> b.at.compareTo(a.at));                    // newest first
        return out.subList(0, Math.min(limit, out.size()));
    }
}

// ---- Jobs ----
class JobPosting {
    final String id; final Member poster; final String title;
    private boolean open = true;
    final Map<Member, String> applications = new LinkedHashMap<>();   // applicant -> status
    JobPosting(String id, Member poster, String title) { this.id = id; this.poster = poster; this.title = title; }
    boolean isOpen() { return open; }
    void close() { open = false; }
}

class JobBoard {
    private final NotificationHub hub;
    private final Map<String, JobPosting> jobs = new LinkedHashMap<>();
    JobBoard(NotificationHub hub) { this.hub = hub; }
    synchronized JobPosting post(Member poster, String title) {   // id comes from size(), so lock the read and the put
        JobPosting j = new JobPosting("J" + (jobs.size() + 1), poster, title);
        jobs.put(j.id, j);
        return j;
    }
    synchronized void apply(String jobId, Member applicant) {
        JobPosting j = jobs.get(jobId);
        if (!j.isOpen()) throw new IllegalStateException(j.title + " is closed");
        if (j.applications.containsKey(applicant)) throw new IllegalStateException(applicant + " already applied to " + j.title);
        j.applications.put(applicant, "APPLIED");
        hub.publish(j.poster, applicant + " applied to " + j.title);
    }
    synchronized void close(String jobId) { jobs.get(jobId).close(); }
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

    public static void main(String[] args) {
        Member asha = new Member("m1", "Asha", "Backend engineer", Visibility.EVERYONE);
        Member ben = new Member("m2", "Ben", "Data scientist", Visibility.NETWORK);
        Member chen = new Member("m3", "Chen", "Product manager", Visibility.NETWORK);
        Member divya = new Member("m4", "Divya", "Security lead", Visibility.CONNECTIONS);
        Member eli = new Member("m5", "Eli", "Student", Visibility.EVERYONE);
        Member farah = new Member("m6", "Farah", "Recruiter at Acme", Visibility.EVERYONE);

        NotificationHub hub = new NotificationHub();
        Inbox inbox = new Inbox();
        hub.subscribe(inbox);
        SocialGraph graph = new SocialGraph();
        ConnectionService conns = new ConnectionService(graph, hub);
        ProfileService profiles = new ProfileService(graph);
        FeedService feeds = new FeedService(graph, new StepClock(Instant.parse("2026-05-04T08:00:00Z")));
        JobBoard jobs = new JobBoard(hub);

        System.out.println("-- connections");
        ConnectionRequest r1 = conns.request(asha, ben);
        attempt("Ben accepts Asha", () -> conns.accept(r1));
        ConnectionRequest r2 = conns.request(ben, chen);
        attempt("Chen accepts Ben", () -> conns.accept(r2));
        conns.request(chen, divya);
        attempt("Divya also invites Chen (crossed requests)", () -> conns.request(divya, chen));
        attempt("Asha invites herself", () -> conns.request(asha, asha));
        attempt("Asha invites Ben again", () -> conns.request(asha, ben));
        ConnectionRequest r3 = conns.request(eli, asha);
        attempt("Asha declines Eli", () -> conns.decline(r3));
        attempt("Asha accepts Eli after declining", () -> conns.accept(r3));
        ConnectionRequest r4 = conns.request(eli, ben);
        attempt("Eli withdraws invite to Ben", () -> conns.withdraw(r4));
        attempt("Ben accepts the withdrawn invite", () -> conns.accept(r4));

        System.out.println("-- degrees from Asha");
        for (Member m : Arrays.asList(ben, chen, divya, eli))
            System.out.println("  " + m + ": " + graph.degree(asha, m, 3));

        System.out.println("-- profile views");
        System.out.println("  Asha sees " + profiles.view(asha, chen));
        System.out.println("  Asha sees " + profiles.view(asha, divya));
        System.out.println("  Ben sees " + profiles.view(ben, divya));
        System.out.println("  Chen sees " + profiles.view(chen, divya));
        System.out.println("  Eli sees " + profiles.view(eli, ben));
        System.out.println("  Eli sees " + profiles.view(eli, asha));

        System.out.println("-- feeds");
        feeds.post(ben, "Our churn model is open source");
        feeds.post(divya, "Rotate your keys");
        feeds.post(chen, "Hiring a designer");
        feeds.post(eli, "First internship!");
        feeds.post(asha, "Notes on idempotent APIs");
        for (Member m : Arrays.asList(asha, chen)) {
            System.out.println("  " + m + ":");
            for (Post p : feeds.feed(m, 3)) System.out.println("    " + p.at.toString().substring(11, 16) + " " + p.author + ": " + p.text);
        }

        System.out.println("-- jobs");
        JobPosting job = jobs.post(farah, "Backend Engineer");
        attempt("Asha applies", () -> jobs.apply(job.id, asha));
        attempt("Asha applies again", () -> jobs.apply(job.id, asha));
        jobs.close(job.id);
        attempt("Chen applies after close", () -> jobs.apply(job.id, chen));

        System.out.println("-- notifications");
        for (Map.Entry<Member, List<String>> e : inbox.all().entrySet())
            System.out.println("  " + e.getKey() + ": " + e.getValue());
    }
}
```

```output
-- connections
Ben accepts Asha: ok
Chen accepts Ben: ok
Divya also invites Chen (crossed requests): ok
Asha invites herself: refused, cannot connect to yourself
Asha invites Ben again: refused, Asha and Ben are already connected
Asha declines Eli: ok
Asha accepts Eli after declining: refused, request already DECLINED
Eli withdraws invite to Ben: ok
Ben accepts the withdrawn invite: refused, request already WITHDRAWN
-- degrees from Asha
  Ben: 1
  Chen: 2
  Divya: 3
  Eli: -1
-- profile views
  Asha sees Chen (2nd): Product manager
  Asha sees Divya (3rd): [private profile]
  Ben sees Divya (2nd): [private profile]
  Chen sees Divya (1st): Security lead
  Eli sees Ben (out of network): [private profile]
  Eli sees Asha (out of network): Backend engineer
-- feeds
  Asha:
    08:04 Asha: Notes on idempotent APIs
    08:00 Ben: Our churn model is open source
  Chen:
    08:02 Chen: Hiring a designer
    08:01 Divya: Rotate your keys
    08:00 Ben: Our churn model is open source
-- jobs
Asha applies: ok
Asha applies again: refused, Asha already applied to Backend Engineer
Chen applies after close: refused, Backend Engineer is closed
-- notifications
  Ben: [Asha wants to connect, Chen accepted your invitation, Eli wants to connect]
  Asha: [Ben accepted your invitation, Eli wants to connect]
  Chen: [Ben wants to connect, Divya accepted your invitation]
  Divya: [Chen wants to connect]
  Farah: [Asha applied to Backend Engineer]
```

Asha reaches Divya through Ben and Chen, so Divya is 3rd degree for her. Divya allows only 1st-degree connections, so Asha and even Ben (2nd) see a stub, while Chen sees the headline. Ben's profile is NETWORK, so Eli, who is out of network, sees a stub. Asha's feed has only Ben's post and her own: Chen and Divya are not her connections. Eli's withdrawn invitation still sits in Ben's inbox; a real system would retract it, which is a follow-up.

> **Watch out:** Do not compute degree by searching the whole graph and then checking whether the answer is at most 3. Without the depth cap, one profile view for an out-of-network member explores everyone reachable, which on a real network is nearly everyone.

## Concurrency and edge cases

The contention point is **the pair of members**. Two requests between the same two people can arrive at the same time: crossed invitations from both sides, or a double click on Connect. Each request reads "is there a request in either direction, are we already connected" and then writes. If those reads and writes interleave, both crossed requests see nothing and both become pending; or both double clicks pass the duplicate check. `ConnectionService` makes the whole check-and-act one `synchronized` step. A single lock is simple and correct; at scale you would stripe locks by the pair key (the smaller id first, so both directions map to the same lock), or use a unique database constraint on the ordered pair. See [Thread Safety](#thread-safety).

The second contention point is **reads during writes**. Each store guards its own state: `SocialGraph` methods are `synchronized` and `connections` returns a copy, so a profile view or feed never iterates a set that `ConnectionService` is changing; `FeedService.post` and the feed's scan share the feed's lock; `JobBoard.post` is `synchronized` like `apply`, so two jobs posted at once cannot both read the same `size()` and get the same id; the hub's listener list is a `CopyOnWriteArrayList` and `Inbox` is `synchronized`, because connection and job notifications arrive under different locks. No method holds one of these locks while calling into a service that takes another in the opposite order, so there is no deadlock. A real graph store serves reads from replicas or snapshots and accepts that a degree badge can be a few seconds stale.

The demo below has 200 pairs of members inviting each other at the same moment through 8 threads, and one member double-clicking.

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

class Connections {
    private final Set<String> pending = new HashSet<>();     // "a->b"
    private final Set<String> connected = new HashSet<>();   // "a|b" with a < b
    private int edgesAdded;

    private static String pair(int a, int b) { return Math.min(a, b) + "|" + Math.max(a, b); }

    // Check both directions and act as one atomic step.
    synchronized String request(int from, int to) {
        if (connected.contains(pair(from, to))) return "already connected";
        if (pending.remove(to + "->" + from)) {               // crossed request: connect instead
            connected.add(pair(from, to));
            edgesAdded++;
            return "auto-accepted";
        }
        return pending.add(from + "->" + to) ? "pending" : "duplicate";
    }
    synchronized int pendingCount() { return pending.size(); }
    synchronized int connectionCount() { return connected.size(); }
    synchronized int edgesAdded() { return edgesAdded; }
}

public class Main {
    public static void main(String[] args) throws Exception {
        Connections c = new Connections();
        Map<String, AtomicInteger> outcomes = new ConcurrentHashMap<>();
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        // 200 pairs of members invite each other at the same moment; one member double-clicks.
        for (int p = 0; p < 200; p++) {
            final int a = 2 * p, b = 2 * p + 1;
            int clicks = (p == 0) ? 2 : 1;
            for (int k = 0; k < clicks; k++)
                pool.submit(() -> { start.await(); record(outcomes, c.request(a, b)); return null; });
            pool.submit(() -> { start.await(); record(outcomes, c.request(b, a)); return null; });
        }
        start.countDown();
        pool.shutdown();
        if (!pool.awaitTermination(10, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");

        System.out.println("connections " + c.connectionCount() + ", edges added " + c.edgesAdded() + ", still pending " + c.pendingCount());
        System.out.println("auto-accepted " + outcomes.get("auto-accepted") + ", pending replies " + outcomes.get("pending"));
        int extra = outcomes.containsKey("duplicate") ? outcomes.get("duplicate").get() : 0;
        extra += outcomes.containsKey("already connected") ? outcomes.get("already connected").get() : 0;
        System.out.println("double-click rejected " + extra);
    }
    static void record(Map<String, AtomicInteger> m, String outcome) {
        m.computeIfAbsent(outcome, k -> new AtomicInteger()).incrementAndGet();
    }
}
```

```output
connections 200, edges added 200, still pending 0
auto-accepted 200, pending replies 200
double-click rejected 1
```

Every pair ends with exactly one connection and no pending request: one of its two requests becomes pending and the other merges with it, whatever the timing. The extra click is rejected either as a duplicate or as "already connected", depending on when it lands, and both outcomes are correct. The output is the same on every run.

Edge cases to mention:

- **Self-request:** refused before anything is stored.
- **Request to an existing connection:** refused; no new pending object.
- **Crossed requests:** merged into one acceptance.
- **Acting on a finished request:** accept after decline, accept after withdraw: refused by the state.
- **Declined, then re-invited:** allowed as a new request; real systems add a cool-down to prevent harassment.
- **Removing a connection:** delete the edge from both adjacency sets; cached degrees and feeds become stale.
- **Privacy of the degree itself:** showing "3rd" reveals that a path exists; some members may opt out of appearing in others' networks.
- **Applying to a closed job, or twice:** refused; the application is keyed by member per job, which makes a retried submit harmless (see [Idempotency](#idempotency)).
- **Blocked members:** a block must remove the edge and make the member invisible in search, feed and degree; check it in the same single place as privacy.

## Follow-ups interviewers ask

**1. "Add Follow, without mutual consent."** A second, directed relation, kept apart from connections: `Map<Member, Set<Member>> following`. `FeedService` reads the union of connections and followed members. `ConnectionService` and the degree search do not change, because degree is defined on connections only.

**2. "Expire invitations after 30 days."** Add an `EXPIRED` constant to `RequestState` with an `expire()` transition that only `PENDING` overrides, and a sweeper that expires old pending requests through a new synchronized `ConnectionService.expire(r)`, which also removes them from `pending`. `ConnectionRequest` gains a one-line `expire()`; the graph, profiles and feed do not change.

```java
enum RequestState {
    PENDING {
        RequestState accept() { return ACCEPTED; }
        RequestState expire() { return EXPIRED; }
        // decline, withdraw as before
    },
    ACCEPTED, DECLINED, WITHDRAWN, EXPIRED;
    RequestState accept() { throw new IllegalStateException("request already " + this); }
    RequestState expire() { throw new IllegalStateException("request already " + this); }
}
```

**3. "Degree search is too slow for big networks."** Use bidirectional BFS: expand one level from each side alternately and stop when the frontiers meet; depth 3 becomes two small searches of depth 1 and 2. Cache each member's 2nd-degree set and invalidate it on connect and disconnect.

**4. "People You May Know."** Rank 2nd-degree members by the number of mutual connections, excluding existing connections and pending invitations. The practice section implements it.

**5. "Send an email digest instead of instant notifications."** A new `NotificationListener` that buffers per member and flushes on a schedule. The services and the hub do not change.

**6. "Recruiters search for candidates by skill and see their contact details."** Add skills to `Member` and a search index. The contact-details rule goes into `ProfileService` as a new branch (recruiter seat or not), so every screen still uses the same check.

## Common mistakes

- **Adding the edge when the request is sent.** The graph then contains relationships nobody accepted. Fix: only `accept` touches the graph.
- **Boolean flags instead of a state.** `accepted` and `declined` both true after a race. Fix: one state field whose transitions are defined by `RequestState`.
- **Ignoring crossed requests.** Two pending requests between people who both want to connect. Fix: check the reverse direction and merge.
- **Unbounded BFS.** One profile view explores the entire graph. Fix: cap the depth at 3 and stop as soon as the target is found.
- **Checking privacy in each screen.** One forgotten check leaks data. Fix: one `ProfileService.view` used by every caller.
- **One `Connection` row per direction without a pair key.** Duplicates and half-deleted connections appear. Fix: an ordered pair key (smaller id first) with a uniqueness rule.
- **Duplicate job applications on double click.** Fix: key applications by (job, member) and check under the board's lock.

## Interview questions

**Q: Why is degree of connection computed with BFS rather than DFS?**
BFS explores the graph level by level, so the first time it reaches the target the depth is the shortest path length, which is the degree. DFS can reach the target first through a long path and would have to keep searching to find the shortest one. BFS also makes a depth cap natural: stop after level 3.

**Q: How does the State pattern help with connection requests?**
Each state decides what accept, decline and withdraw mean. Only Pending allows them; the terminal states refuse. Illegal transitions such as accepting a withdrawn invitation fail in one place, and the transition rules for a new state such as Expired live only in the enum.

**Q: Why keep `ConnectionRequest` separate from the graph edge?**
They have different lifecycles. Requests can be declined, withdrawn or expire, and are kept for history and abuse detection; an edge exists only once both people agree. Separating them keeps the graph free of half-agreed relationships.

**Q: Where is privacy enforced and why there?**
In `ProfileService.view`, which combines the target's visibility with the viewer's degree. Every client goes through it, so adding a new screen or API cannot forget the rule. It is also the single place to add blocks or recruiter exceptions.

**Q: How is the LinkedIn feed different from a Twitter-style feed?**
Here the sources are 1st-degree connections, which are mutual and relatively few, so collecting and sorting their recent posts is acceptable. A follow-based network has asymmetric fan-out (celebrities), and the feed becomes the central design problem with merge or fan-out-on-write strategies.

**Q: Follow-up: two people click Connect on each other's profiles at the same moment. What happens?**
Inside one atomic step, the second request finds the first one pending in the reverse direction and accepts it instead of creating another. The pair ends with one edge and no pending requests. Without the atomic step both could become pending.

**Q: Follow-up: how would you show "3rd" on a profile for a member with 2,000 connections without a slow page load?**
Use bidirectional BFS, which meets in the middle and expands far fewer nodes. Precompute and cache each member's 1st- and 2nd-degree sets; then degree 3 is a set-intersection check between my 2nd-degree set and the target's 1st-degree set. Invalidate caches when edges change.

**Q: Follow-up: a member blocks another. What has to change?**
Remove any edge and pending request between them, and add the block to the single privacy check so profile, feed, search and People You May Know all exclude the blocked member. The block must also stop new requests, which is one more rule in `ConnectionService.request`.

## Practice

Implement People You May Know: for a member, suggest up to three 2nd-degree members ranked by the number of mutual connections, ties broken by name. Exclude the member, existing connections and anyone with a pending invitation from the member. 3rd-degree members are never suggested.

**Hint:** For each of my connections, walk their connections and count how often each candidate appears; that count is the number of mutual connections. Then sort by count descending and name ascending.

<details>
<summary>Show solution</summary>

Counting through 1st-degree neighbours finds exactly the 2nd-degree members and their mutual count in one pass, without a BFS. Hari is 3rd degree for Asha and never appears; from Hari's side, Divya is 2nd degree through Gita.

```java
import java.util.*;

class Graph {
    private final Map<String, Set<String>> adj = new TreeMap<>();
    void connect(String a, String b) { of(a).add(b); of(b).add(a); }
    Set<String> of(String m) {
        if (!adj.containsKey(m)) adj.put(m, new TreeSet<String>());
        return adj.get(m);
    }

    // Second-degree members ranked by mutual connections, then by name.
    List<String> peopleYouMayKnow(String me, Set<String> excluded, int limit) {
        Map<String, Integer> mutual = new HashMap<>();
        for (String friend : of(me))
            for (String candidate : of(friend)) {
                if (candidate.equals(me) || of(me).contains(candidate) || excluded.contains(candidate)) continue;
                Integer n = mutual.get(candidate);
                mutual.put(candidate, n == null ? 1 : n + 1);
            }
        List<Map.Entry<String, Integer>> ranked = new ArrayList<>(mutual.entrySet());
        ranked.sort((x, y) -> x.getValue().equals(y.getValue())
            ? x.getKey().compareTo(y.getKey()) : y.getValue() - x.getValue());
        List<String> out = new ArrayList<>();
        for (Map.Entry<String, Integer> e : ranked.subList(0, Math.min(limit, ranked.size())))
            out.add(e.getKey() + " (" + e.getValue() + " mutual)");
        return out;
    }
}

public class Main {
    public static void main(String[] args) {
        Graph g = new Graph();
        g.connect("Asha", "Ben"); g.connect("Asha", "Chen"); g.connect("Asha", "Divya");
        g.connect("Ben", "Eli"); g.connect("Chen", "Eli"); g.connect("Divya", "Eli");
        g.connect("Ben", "Farah"); g.connect("Chen", "Farah");
        g.connect("Divya", "Gita"); g.connect("Ben", "Chen");
        g.connect("Gita", "Hari");                         // 3rd degree: never suggested

        System.out.println("Asha: " + g.peopleYouMayKnow("Asha", Collections.<String>emptySet(), 3));
        Set<String> pendingFromAsha = new HashSet<>(Collections.singleton("Eli"));
        System.out.println("Asha, invite to Eli pending: " + g.peopleYouMayKnow("Asha", pendingFromAsha, 3));
        System.out.println("Hari: " + g.peopleYouMayKnow("Hari", Collections.<String>emptySet(), 3));
    }
}
```

```output
Asha: [Eli (3 mutual), Farah (2 mutual), Gita (1 mutual)]
Asha, invite to Eli pending: [Farah (2 mutual), Gita (1 mutual)]
Hari: [Divya (1 mutual)]
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Shape | Mutual graph with a consent step before every edge |
| Request lifecycle | State enum: only PENDING allows accept, decline, withdraw |
| Crossed requests | Second request accepts the first; one edge, no pending |
| Degree | Level-by-level BFS, capped at depth 3 |
| Privacy | One check from visibility plus degree, used by every screen |
| Feed | Own plus 1st-degree posts, newest first, limited |
| Jobs | One application per member per job; closed jobs refuse |
| Concurrency | Atomic check-and-act per pair; stripe locks by ordered pair key |

## Quiz

```quiz
[
  {"q": "Chen has invited Divya, and Divya invites Chen before answering. What should the system do?", "options": ["Create a second pending request", "Refuse Divya's request as a duplicate", "Accept Chen's request and create one connection", "Connect them twice, once per direction"], "answer": 2, "why": "The reverse request shows that both agree, so it is merged into an acceptance of the existing invitation."},
  {"q": "Why is breadth-first search the right way to compute degree of connection?", "options": ["It reaches each member first at their shortest distance, and stops cleanly at a depth cap", "It uses less memory than DFS in all graphs", "It visits members in alphabetical order", "It works only on directed graphs"], "answer": 0, "why": "Level-order traversal finds the shortest path length in an unweighted graph, which is exactly the degree."},
  {"q": "Divya's profile is visible to 1st-degree connections only. Ben is 2nd degree. What does Ben see?", "options": ["The full profile", "Nothing at all, not even her name", "The full profile if he sends a request", "A stub with her name and no details"], "answer": 3, "why": "ProfileService returns a stub whenever the viewer's degree is outside the target's visibility setting."},
  {"q": "With RequestState as a State enum, what happens if someone calls accept() on a WITHDRAWN request?", "options": ["It becomes ACCEPTED", "It throws, because only PENDING overrides accept", "It silently stays WITHDRAWN", "It creates a new pending request"], "answer": 1, "why": "Terminal states inherit the refusing implementation; only PENDING defines real transitions."},
  {"q": "Which change requires editing ConnectionService?", "options": ["Sending notifications by email", "Rejecting new requests from a blocked member", "Adding a digest listener", "Showing a different feed limit"], "answer": 1, "why": "Request validation lives in ConnectionService.request; notification channels are new Observer listeners."}
]
```
