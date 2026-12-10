---
title: Iterator
importance: Medium
minutes: 15
summary: Traverse a collection's elements one by one without exposing how it stores them, and support several independent traversals.
---

> **In one line:** Iterator gives clients a standard way to step through a collection's elements (`hasNext()`, `next()`) while hiding how the collection stores them.

> **Analogy:** A museum audio guide walks you through the exhibits in a set order, one at a time: "press next for the next room". You never see the curator's floor plan, and two visitors with two guides can be in different rooms at once. The analogy breaks down because a real visitor can wander off the route, while an iterator only ever offers "next".

A music app has a `Playlist` class. Early on it exposes its `ArrayList<Track>` so the "now playing" screen can loop through it. Soon the queue screen, the shuffle feature, and the car-mode screen all write their own index loops, each re-implementing "skip tracks that are unavailable in this region". Then someone calls `clear()` on the exposed list from a UI handler and the playlist empties itself. Iterator hides the storage, puts the traversal rule in one place, and lets callers just say `for (Track t : playlist)`.

## The idea

### Intent

The Gang of Four (GoF) intent: provide a way to access the elements of an aggregate object sequentially without exposing its underlying representation. The collection (the **aggregate**) hands out **iterator** objects. Each iterator keeps its own cursor and knows how to find the next element. Clients use only the iterator interface, so the collection can change its internal structure (array, linked list, tree, pages from an API) without breaking them.

### Problem signals

- Callers need to loop over your elements, but you do not want to expose the internal collection.
- There is a traversal rule (filtering, ordering, paging) that every caller would otherwise repeat.
- You need more than one way to walk the same data (all tracks, by artist, reverse), or several walks at once.
- The data is large or lazy (database cursor, paged REST API, file lines) and should be fetched as you go.

### Participants

| Participant | Role | In the playlist example |
|---|---|---|
| **Iterator** (interface) | `hasNext()`, `next()`, optionally `remove()` | `java.util.Iterator<Track>` |
| **Concrete iterator** | Tracks position and the traversal rule | `PlayableIterator` |
| **Aggregate** (interface) | Factory for iterators | `java.lang.Iterable<Track>` |
| **Concrete aggregate** | Owns the elements, creates iterators | `Playlist` |
| **Client** | Walks elements through the iterator only | the "now playing" screen |

In Java this pattern is built into the language: anything that implements `Iterable<T>` works with the enhanced `for` loop, which the compiler turns into calls to `iterator()`, `hasNext()`, and `next()`. Note that `Iterable` lives in `java.lang`, while `Iterator` lives in `java.util`.

> **Key insight:** The aggregate is a *factory* of iterators, and the cursor lives in the iterator, not in the collection. That single design choice is what allows several independent traversals of the same data at the same time.

### Variants

- **External vs internal iteration:** the client drives the loop (`hasNext()`/`next()`), or the client passes a function to `forEach` or a `Stream` and the library drives it. Covered in detail below.
- **Filtering or transforming iterators:** like `PlayableIterator`, they skip or map elements while walking.
- **Bidirectional iterators:** `ListIterator` adds `hasPrevious()`, `previous()`, `set()` and `add()`.
- **Lazy or paged iterators:** fetch the next chunk only when the current one runs out; the practice exercise builds one.
- **Splittable iterators:** `Spliterator` can split its remaining elements in two, so parallel streams can divide work across threads.
- **Fail-fast vs weakly consistent:** `ArrayList` and `HashMap` iterators throw `ConcurrentModificationException` on structural change; `CopyOnWriteArrayList` iterates a snapshot; `ConcurrentHashMap` iterators are weakly consistent and never throw it.

### Confusable patterns

- **Iterator vs [Visitor](#visitor):** an iterator decides *how to walk* the elements; a visitor decides *what to do* with each element based on its type. They are often used together: iterate over a structure and call `accept(visitor)` on each element.
- **Iterator vs [Composite](#composite):** Composite builds tree structures; an iterator is a common way to traverse them (depth-first with a stack, breadth-first with a queue) without exposing the nodes.
- **Iterator vs a getter returning the list:** returning `List<Track>` exposes storage and mutation; returning an unmodifiable view is a cheap alternative when no traversal rule is needed. See [Encapsulation](#encapsulation).

## How it works in code

### Before: the internal list is exposed

```java
import java.util.ArrayList;
import java.util.List;

final class Track {
    private final String title;
    private final String artist;
    private final boolean available;
    Track(String title, String artist, boolean available) {
        this.title = title; this.artist = artist; this.available = available;
    }
    String title() { return title; }
    String artist() { return artist; }
    boolean available() { return available; }
}

class Playlist {
    // Internal list leaked to every caller
    List<Track> tracks = new ArrayList<>();
}

public class Main {
    public static void main(String[] args) {
        Playlist p = new Playlist();
        p.tracks.add(new Track("Blue Hour", "Kavya", true));
        p.tracks.add(new Track("Night Bus", "Orbit", false));
        p.tracks.add(new Track("Monsoon", "Kavya", true));

        // Every screen repeats this loop and the "skip unavailable" rule
        for (int i = 0; i < p.tracks.size(); i++) {
            Track t = p.tracks.get(i);
            if (!t.available()) continue;
            System.out.println("play " + t.title());
        }
        p.tracks.clear(); // and anyone can wreck the playlist
        System.out.println("tracks left: " + p.tracks.size());
    }
}
```

```output
play Blue Hour
play Monsoon
tracks left: 0
```

The filtering rule lives in the caller, and any caller can mutate or clear the list.

### After: the playlist hands out iterators

```java
import java.util.*;

final class Track {
    private final String title;
    private final String artist;
    private final boolean available;
    Track(String title, String artist, boolean available) {
        this.title = title; this.artist = artist; this.available = available;
    }
    String title() { return title; }
    String artist() { return artist; }
    boolean available() { return available; }
}

class Playlist implements Iterable<Track> {
    private final List<Track> tracks = new ArrayList<>();

    void add(Track t) { tracks.add(t); }

    // Default traversal: playable tracks only
    public Iterator<Track> iterator() { return new PlayableIterator(tracks, null); }

    // A second traversal over the same collection
    Iterable<Track> byArtist(String artist) { return () -> new PlayableIterator(tracks, artist); }

    void removeUnavailableWhileLooping() {
        for (Track t : tracks) { if (!t.available()) tracks.remove(t); }
    }

    private static class PlayableIterator implements Iterator<Track> {
        private final List<Track> source;
        private final String artist;
        private int cursor = 0;          // each iterator keeps its own position

        PlayableIterator(List<Track> source, String artist) {
            this.source = source;
            this.artist = artist;
            skipToNextMatch();
        }
        private void skipToNextMatch() {
            while (cursor < source.size() && !matches(source.get(cursor))) cursor++;
        }
        private boolean matches(Track t) {
            return t.available() && (artist == null || t.artist().equals(artist));
        }
        public boolean hasNext() { return cursor < source.size(); }
        public Track next() {
            if (!hasNext()) throw new NoSuchElementException();
            Track t = source.get(cursor++);
            skipToNextMatch();
            return t;
        }
    }
}

public class Main {
    public static void main(String[] args) {
        Playlist p = new Playlist();
        p.add(new Track("Blue Hour", "Kavya", true));
        p.add(new Track("Night Bus", "Orbit", false));
        p.add(new Track("Monsoon", "Kavya", true));
        p.add(new Track("Static", "Orbit", true));

        for (Track t : p) System.out.println("play " + t.title());
        for (Track t : p.byArtist("Kavya")) System.out.println("kavya: " + t.title());

        Iterator<Track> a = p.iterator(), b = p.iterator();   // independent cursors
        a.next(); a.next();
        System.out.println("a at " + a.next().title() + ", b at " + b.next().title());

        try {
            p.removeUnavailableWhileLooping();
        } catch (ConcurrentModificationException e) {
            System.out.println("fail-fast: " + e.getClass().getSimpleName());
        }
    }
}
```

```output
play Blue Hour
play Monsoon
play Static
kavya: Blue Hour
kavya: Monsoon
a at Static, b at Blue Hour
fail-fast: ConcurrentModificationException
```

What the output shows:

- The default iteration skips the unavailable "Night Bus" without the caller knowing the rule exists.
- `byArtist()` returns an `Iterable` as a lambda, giving a second traversal over the same data.
- Iterators `a` and `b` have **independent cursors**: advancing one does not move the other.
- `ArrayList`'s own iterator is **fail-fast**: removing an element from the list while a for-each loop is running throws `ConcurrentModificationException` on the next step. The correct way to remove during iteration is `iterator.remove()` or `removeIf(...)`.

Our custom `PlayableIterator` is not fail-fast. If the playlist could be modified during iteration, you would add a modification counter like `ArrayList` does, or iterate over a snapshot.

> **Watch out:** Fail-fast is best effort, not guaranteed. In an `ArrayList` for-each, removing the second-to-last element usually throws nothing at all: `hasNext()` sees the shrunken size and the loop just ends, silently skipping the last element. Never rely on the exception to catch the bug; use `removeIf` or `iterator.remove()`.

### Internal vs external iteration

- **External iteration:** the client drives the loop (`hasNext()`/`next()`, for-each). This is the classic Iterator pattern.
- **Internal iteration:** the client passes a function and the collection drives the loop: `forEach(t -> ...)` or a `Stream` pipeline. The library can then optimize, short-circuit, or parallelize.

Both are useful. External iteration lets you stop early with `break` and interleave two iterators; internal iteration is more declarative.

> **Interview tip:** If the interviewer says "now the data comes from a paged API" or "the log file is 20 GB", answer with a lazy iterator. It shows you know Iterator is about *not* loading everything, not just about for-each syntax.

## Diagram

```mermaid
classDiagram
    class Iterable {
        <<interface>>
        +iterator() Iterator
    }
    class Iterator {
        <<interface>>
        +hasNext() boolean
        +next() Object
    }
    class Playlist {
        -List tracks
        +iterator() Iterator
        +byArtist(String a) Iterable
    }
    class PlayableIterator {
        -int cursor
        -String artist
        +hasNext() boolean
        +next() Object
    }
    Iterable <|.. Playlist
    Iterator <|.. PlayableIterator
    Playlist ..> PlayableIterator : creates
```

The playlist only creates iterators, and each iterator owns its own cursor and filtering rule over the playlist's private list.

## When to use it and when not to

| Use a custom iterator when | Avoid it when |
|---|---|
| You must hide internal storage but let callers loop | You can simply return an unmodifiable view (`List.copyOf`, `Collections.unmodifiableList`) |
| There is a traversal rule every caller would repeat | A `Stream` with `filter` expresses the rule more clearly |
| Data is lazy or paged (API pages, DB cursors) | The data is tiny and already in a standard collection |
| You need several traversal orders over one structure (tree in-order and level-order) | You would be re-implementing what `ArrayList` already gives you |

Concrete trade-off: a hand-written iterator is 20 to 30 lines that must get the `hasNext()`/`next()` contract right, including throwing `NoSuchElementException` and deciding what happens on concurrent modification. Returning `Collections.unmodifiableList(tracks)` is one line, so write a custom iterator only when there is a real traversal rule or laziness to hide.

## Real-world usage

- **`java.util.Iterator`, `java.lang.Iterable`, `java.util.ListIterator`** (bidirectional, with `set()` and `add()`) and **`java.util.Spliterator`** (splittable iteration used by parallel streams).
- **`java.util.Scanner`** implements `Iterator<String>`, handing out tokens from an input source one at a time.
- **`java.nio.file.DirectoryStream`** is an `Iterable<Path>` over directory entries; its own Javadoc notes that the iterator can be obtained only once.
- **JDBC `java.sql.ResultSet`** follows the same idea with a cursor and `next()`, though it does not implement `Iterator`.
- **`java.util.concurrent.CopyOnWriteArrayList`** returns snapshot iterators that never throw `ConcurrentModificationException`, and whose `remove()` throws `UnsupportedOperationException`.
- **AWS SDK for Java 2.x paginators:** `S3Client.listObjectsV2Paginator(...)` returns a `ListObjectsV2Iterable` that fetches the next page of results only as you iterate, which is the lazy iterator built in the practice exercise.

## In an LLD interview

- **Music player / playlist:** `Playlist` implements `Iterable<Track>`; shuffle, repeat and "skip unavailable" are different iterator classes, so the player just asks for the next track.
- **Library management or e-commerce search results:** a `SearchResults` object returns a lazy, paged iterator over books or products, so the UI can show page one without loading every match.
- **Logger or file processing:** reading a huge log file line by line through an iterator (or `BufferedReader.lines()`) instead of loading it into a list.
- **Chess or board games:** a `Board` can expose `squares()` or `piecesOf(color)` as iterables so move generators never touch the internal 8x8 array.

**What to say:** "I won't expose the internal list. The `Playlist` will implement `Iterable<Track>` and hand out iterators, so the traversal rule, such as skipping unavailable tracks, lives in one place and callers just use for-each. Each iterator keeps its own cursor, so two screens can walk the playlist independently. If the data were large or paged, I'd make the iterator lazy so it fetches the next page only when needed."

**Red flags interviewers notice:**

- `getTracks()` returning the mutable internal `ArrayList` and calling it encapsulated.
- Removing elements with `list.remove()` inside a for-each loop.
- A custom `next()` that returns `null` at the end instead of throwing `NoSuchElementException`.
- Loading a full result set or file into memory "so it can be iterated".

## Common mistakes

- **Removing from a collection inside a for-each loop.** Fix: use `iterator.remove()` or `removeIf`.
- **`next()` that returns `null` at the end** instead of throwing `NoSuchElementException`. Fix: check `hasNext()` inside `next()` and throw.
- **`hasNext()` with side effects** such as advancing the cursor, so calling it twice skips an element. Fix: make `hasNext()` idempotent; it may prefetch, but must not consume.
- **Sharing one iterator between threads.** Iterators are stateful and not thread-safe. Fix: give each thread its own, or use a concurrent collection.
- **Returning the internal list "for iteration".** Fix: implement `Iterable` or return an unmodifiable view.
- **Loading everything into memory** when the source is a large file or paged API. Fix: write a lazy iterator.

## Interview questions

**Q: How does Java's enhanced for loop relate to the Iterator pattern?**
For any `Iterable`, the compiler rewrites `for (T x : coll)` into a loop that calls `coll.iterator()`, then `hasNext()` and `next()`. Implementing `Iterable` is therefore enough to make your class work with for-each. Arrays are handled separately with an index loop.

**Q: What does fail-fast mean?**
A fail-fast iterator detects that the underlying collection was structurally modified after the iterator was created, other than through the iterator itself, and throws `ConcurrentModificationException`. `ArrayList` and `HashMap` do this with a modification counter. It is a best-effort bug detector, not a thread-safety guarantee.

**Q: What is a fail-safe or weakly consistent iterator?**
Iterators from `CopyOnWriteArrayList` work on a snapshot, and those from `ConcurrentHashMap` are weakly consistent: they never throw `ConcurrentModificationException` and may or may not reflect concurrent changes. They trade freshness for safety under concurrency.

**Q: How would you iterate over a paginated REST API?**
Write an iterator that holds the current page and a page token. `hasNext()` fetches the next page only when the current one is exhausted and more pages exist. Callers see a simple sequence of items and never deal with paging.

**Q: What is the difference between internal and external iteration?**
External iteration lets the client control the loop with `hasNext()` and `next()`, so it can `break` early or interleave two iterators. Internal iteration passes behaviour to the collection, as in `forEach` or streams, letting the library control traversal and potentially parallelize it.

**Q: How do you support two traversal orders on one tree?**
Provide two methods, such as `inOrder()` and `levelOrder()`, each returning an `Iterable` backed by a different iterator class. One uses a stack, the other a queue. The tree's nodes stay private.

**Q: Why does `Iterable` return a new iterator each time instead of the collection being its own iterator?**
Because the cursor is per traversal. If the collection held the cursor, two nested loops over it or two threads reading it would interfere. A fresh iterator per call keeps traversals independent.

**Q: Follow-up: you remove the second-to-last element of an `ArrayList` inside a for-each loop and no exception is thrown. Why?**
After the removal the size shrinks by one, and the iterator's cursor now equals the new size, so `hasNext()` returns `false` and the loop ends before the fail-fast check in `next()` runs. The last element is silently skipped. This is why fail-fast behaviour is documented as best effort.

**Q: Follow-up: how would you make your custom `PlayableIterator` fail-fast?**
Keep a `modCount` field in `Playlist` that every `add` or `remove` increments. The iterator records the value when it is created and compares it in `next()`, throwing `ConcurrentModificationException` if it changed. That is the same technique `ArrayList` uses.

## Practice

An order-history screen shows a user's orders, but the backend API returns them in pages of three, each with a token for the next page. Write `OrderHistory implements Iterable<String>` whose iterator fetches pages lazily: no page is requested until it is needed, and callers simply use for-each. Show that reading two orders costs one API call, and that the iterator throws `NoSuchElementException` past the end.

**Hint:** Keep an inner iterator over the current page plus the next token; in `hasNext()`, loop "while the current page is empty and there is a next token, fetch".

<details>
<summary>Show solution</summary>

The iterator holds the current page's iterator and the token for the next page. `hasNext()` fetches only when the current page is used up, so the first iterator made one call for two orders. The for-each loop creates a fresh iterator with its own cursor, and the original iterator `it` later fetches pages two and three on its own before running out.

```java
import java.util.*;

final class Page {
    private final List<String> items;
    private final Integer nextToken;
    Page(List<String> items, Integer nextToken) { this.items = items; this.nextToken = nextToken; }
    List<String> items() { return items; }
    Integer nextToken() { return nextToken; }
}

// Simulates a remote API that returns orders 3 at a time
class OrderApi {
    private final List<String> all = Arrays.asList("ORD-1", "ORD-2", "ORD-3", "ORD-4", "ORD-5", "ORD-6", "ORD-7");
    int calls = 0;

    Page fetch(int token) {
        calls++;
        System.out.println("  (fetching page at offset " + token + ")");
        int end = Math.min(token + 3, all.size());
        Integer next = end < all.size() ? end : null;
        return new Page(all.subList(token, end), next);
    }
}

class OrderHistory implements Iterable<String> {
    private final OrderApi api;
    OrderHistory(OrderApi api) { this.api = api; }

    public Iterator<String> iterator() {
        return new Iterator<String>() {
            private Iterator<String> current = Collections.emptyIterator();
            private Integer nextToken = 0;           // null means no more pages

            public boolean hasNext() {
                while (!current.hasNext() && nextToken != null) {   // fetch lazily
                    Page page = api.fetch(nextToken);
                    current = page.items().iterator();
                    nextToken = page.nextToken();
                }
                return current.hasNext();
            }

            public String next() {
                if (!hasNext()) throw new NoSuchElementException();
                return current.next();
            }
        };
    }
}

public class Main {
    public static void main(String[] args) {
        OrderApi api = new OrderApi();
        OrderHistory history = new OrderHistory(api);

        System.out.println("first two orders only:");
        Iterator<String> it = history.iterator();
        System.out.println(it.next() + ", " + it.next());
        System.out.println("api calls so far: " + api.calls);

        System.out.println("all orders:");
        for (String id : history) System.out.println("  " + id);
        System.out.println("api calls total: " + api.calls);

        try {
            it.next(); it.next(); it.next(); it.next(); it.next(); it.next();
        } catch (NoSuchElementException e) {
            System.out.println("end of data: NoSuchElementException");
        }
    }
}
```

```output
first two orders only:
  (fetching page at offset 0)
ORD-1, ORD-2
api calls so far: 1
all orders:
  (fetching page at offset 0)
  ORD-1
  ORD-2
  ORD-3
  (fetching page at offset 3)
  ORD-4
  ORD-5
  ORD-6
  (fetching page at offset 6)
  ORD-7
api calls total: 4
  (fetching page at offset 3)
  (fetching page at offset 6)
end of data: NoSuchElementException
```

</details>

## Quick revision

| Point | Remember |
|---|---|
| Intent | Sequential access without exposing storage |
| Java | `Iterable` (java.lang) plus `Iterator` (java.util), used by for-each |
| End of data | `next()` throws `NoSuchElementException` |
| Removal | `iterator.remove()` or `removeIf`, not `list.remove` in for-each |
| Fail-fast | `ConcurrentModificationException` on structural change, best effort |
| Variants | `ListIterator`, `Spliterator`, lazy/paged iterators |
| Vs Visitor | How to walk vs what to do per type |

## Quiz

```quiz
[
  {"q": "What must a class implement to be used in Java's enhanced for loop?", "options": ["Iterator", "Comparable", "Iterable", "Collection"], "answer": 2, "why": "The for-each loop calls iterator() on any Iterable."},
  {"q": "What happens when you call list.remove(x) inside a for-each loop over an ArrayList?", "options": ["The element is skipped silently in every case", "Usually a ConcurrentModificationException on the next iteration step", "The loop restarts", "A compile error"], "answer": 1, "why": "ArrayList's iterator is fail-fast and detects the structural modification, though only on a best-effort basis."},
  {"q": "What should next() do when there are no more elements?", "options": ["Throw NoSuchElementException", "Return null", "Return the first element again", "Block until an element arrives"], "answer": 0, "why": "The Iterator contract requires NoSuchElementException when the iteration has no more elements."},
  {"q": "Why can two iterators over the same Playlist be at different positions?", "options": ["The playlist copies its list for each iterator", "Each iterator object keeps its own cursor", "Java iterators are thread-local", "The for-each loop resets the playlist"], "answer": 1, "why": "The aggregate creates a fresh iterator per call, and the cursor lives in that iterator."},
  {"q": "Which iterator never throws ConcurrentModificationException when the list is changed during iteration?", "options": ["ArrayList's iterator", "LinkedList's iterator", "HashMap's keySet iterator", "CopyOnWriteArrayList's iterator"], "answer": 3, "why": "CopyOnWriteArrayList iterates over a snapshot taken when the iterator was created."}
]
```
