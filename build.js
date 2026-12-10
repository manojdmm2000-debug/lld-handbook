// Builds catalog.json from sections.json + article front matter, and checks every article.
const fs = require('fs'), path = require('path');
const dir = __dirname, S = JSON.parse(fs.readFileSync(path.join(dir, 'sections.json'), 'utf8'));
const slugs = new Set(S.flatMap(s => s.topics.map(t => t.slug)));
S.forEach(s => { if (slugs.has(s.id)) console.log('HASH CLASH', s.id); });
const problems = [], needConcept = ['**Analogy:**', '## The idea', '## How it works in code', '## Diagram', '## When to use it and when not to', '## Real-world usage', '## In an LLD interview', '## Common mistakes', '## Interview questions', '## Practice', '<summary>Show solution</summary>', '## Quick revision', '## Quiz'];
// Worked problems ("design-*") use the interview-walkthrough format instead of the concept format.
const needProblem = ['**Analogy:**', '## Requirements', '## Entities and responsibilities', '## Class diagram', '## Patterns and why', '## Key flow', '## Code', '## Concurrency and edge cases', '## Follow-ups interviewers ask', '## Common mistakes', '## Interview questions', '## Practice', '<summary>Show solution</summary>', '## Quick revision', '## Quiz'];
let ok = 0, words = 0;
for (const s of S) for (const t of s.topics) {
  const need = t.slug.startsWith('design-') ? needProblem : needConcept;
  const f = path.join(dir, 'articles', t.slug + '.md');
  if (!fs.existsSync(f)) { problems.push(`${t.slug}: MISSING`); continue; }
  const md = fs.readFileSync(f, 'utf8');
  const fm = md.match(/^---\n([\s\S]*?)\n---/);
  if (!fm) { problems.push(`${t.slug}: no front matter`); continue; }
  const meta = Object.fromEntries(fm[1].split('\n').map(l => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
  t.importance = ['High', 'Medium', 'Low'].includes(meta.importance) ? meta.importance : 'Medium';
  t.minutes = parseInt(meta.minutes) || null;
  t.summary = meta.summary || '';
  const p = [];
  if (meta.title !== t.title) p.push(`title "${meta.title}"`);
  for (const h of need) if (!md.includes(h)) p.push('no ' + h);
  if (!/```java\n/.test(md)) p.push('no java code');
  const java = (md.match(/```java\n[\s\S]*?```/g) || []);
  const runnable = java.filter(b => /public class Main/.test(b)).length;
  const outs = (md.match(/```output\n/g) || []).length;
  if (runnable && outs < runnable) p.push(`runnable ${runnable} > outputs ${outs}`);
  if (/```(python|go|cpp|c\+\+|javascript|typescript|kotlin|csharp)\n/i.test(md)) p.push('non-java code block');
  const qz = md.match(/```quiz\n([\s\S]*?)```/);
  if (!qz) p.push('no quiz block'); else {
    try { const a = JSON.parse(qz[1]); if (!Array.isArray(a) || a.length !== 5 || a.some(x => !x.q || !Array.isArray(x.options) || !(x.answer >= 0 && x.answer < x.options.length))) p.push('quiz shape'); }
    catch (e) { p.push('quiz JSON: ' + e.message); }
  }
  for (const m of md.matchAll(/\]\(#([a-z0-9-]+)\)/g)) if (!slugs.has(m[1]) && !S.some(x => x.id === m[1])) p.push('bad link #' + m[1]);
  const iq = (md.split('## Interview questions')[1] || '').split('\n## ')[0];
  const nq = (iq.match(/^\*\*Q: .*\?\*\*/gm) || []).length; if (nq < 8) p.push('interview Qs ' + nq);
  const order = need.filter(h => h.startsWith('## ')).map(h => md.indexOf(h)); if (order.some((v, i) => i && v >= 0 && order[i - 1] > v)) p.push('heading order');
  const prose = md.replace(/```[\s\S]*?```/g, '').split(/\s+/).length; if (prose < 1500) p.push('short ' + prose);
  words += md.split(/\s+/).length;
  if (p.length) problems.push(`${t.slug}: ${p.join('; ')}`); else ok++;
}
fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify(S));
console.log(`ok ${ok}/${slugs.size}, ~${Math.round(words / 1000)}k words`);
problems.forEach(x => console.log(' -', x));
