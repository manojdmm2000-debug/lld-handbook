# LLD Handbook

A study site for Low Level Design (LLD) interviews: 178 topics in 17 sections, from OOP fundamentals and SOLID to design patterns, concurrency, error handling, the interview approach and 33 worked LLD problems (parking lot, ATM, elevator, LRU cache, movie booking, ride sharing, Splitwise, pub-sub and more).

All code is plain **Java 8**: no Spring, Spring Boot or other frameworks.

**Live site:** https://lld-handbook.vercel.app (hosted on Vercel; every push to `main` redeploys it)

Every article includes:
- a one-line definition and an analogy
- a clear explanation with interview tips
- before/after Java 8 code with real output (each program compiles with `javac --release 8`)
- a Mermaid diagram matching the code
- real-world usage, mostly from the JDK
- how the topic shows up in LLD interviews
- 8–10 interview questions, a practice problem with a hidden solution, a revision table and a 5-question quiz

## Run locally

It is a static site. Serve the folder with any static server:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Structure

- `index.html`: the whole app (topic list, article reader, revision sheets, progress)
- `articles/*.md`: one Markdown file per topic
- `sections.json`: section and topic order
- `catalog.json`: generated from `sections.json` plus article front matter
- `build.js`: regenerates `catalog.json` and checks every article (`node build.js`)

Progress, saved topics and quiz scores are stored in the browser's localStorage.
