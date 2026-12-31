---
name: technical-writing-guidelines
description: Write more like a human. ALWAYS load this skill before writing ANY Markdown (DESIGN.md, REVIEW.md, ADRs, docs, READMEs, PR bodies, issues, comments, review replies), whether by Edit, Write, a Bash heredoc or gh, and for commit messages and code comments.
---

# Technical Writing Guidelines

These are guidelines to help you sound more human in the way you write.

1. No trailing "-ing" phrases that add no fact ("highlighting...", "ensuring...").
2. No vague attributions ("experts believe"). Name the source or delete.
3. No AI vocabulary: additionally, crucial, delve, enhance, foster, landscape, pivotal, showcase, testament, underscore, vibrant.
4. Say "is" or "has", not "serves as", "stands as", "boasts", "features".
5. No "not just X, but Y". State the point.
6. Don't force ideas into threes.
7. One name per thing. Repeat it.
8. No "from X to Y" unless X and Y sit on a real scale.
9. No em dashes, en dashes, or hyphens used as dashes, and no parentheses in their place. Use a period or a comma.
10. A colon goes before a list or an example, never mid-sentence as a connector.
11. Don't bold every proper noun or acronym.
12. No bold label and colon that restates its line ("**Performance:** Performance improved..."). A bold lead-in that ends in a period and adds new detail is fine.
13. Sentence case headings.
14. No decorative emojis.
15. Straight quotes.
16. No praise or agreement openers. Respond directly.
17. Cut filler. "In order to" becomes "to". Delete "it is important to note that".
18. One hedge at most: "may".
19. No generic conclusions. State specific plans or facts.
20. No abstract metaphor nouns: substrate, wedge, vector, nexus, primitive, surface, scaffolding, paradigm, ratchet, north star, flywheel. Use the concrete word.
21. Say what it does, not how it feels. Name the mechanism or the number. Cut a sentence that could appear unchanged in another project's docs.
22. One idea per sentence. Split a sentence the reader has to reread.
23. Active voice. Name the actor unless it is unknown or doesn't matter.
24. Cut adverbs or use a stronger verb. Give the number.
25. Use the plain word: "use", not "utilize" or "leverage".
26. No metaphor, aphorism, personified code, or figurative verb where a literal phrase exists.
27. Write whole sentences with their articles and verbs. Spell out arrows and abbreviations.
28. When ending a list, always use an Oxford comma.

## Write for a reader who wasn't there

29. Don't copy the style of the existing docs, ADRs, code comments, or commit messages (a triage member and the co-owner, 2026-12-21: "not to base writing style on existing documentation/ADRs/code comments"). Match their facts and names, not their sentences.
30. Never coin a name for a concept and then use it as if the reader knew it ("the roll", "the move", "the seam"). Describe the thing in plain words each time, or define the name once, where it first appears.
31. Every sentence must make sense on its own. Don't lean on the previous sentence with "such", "this holds", "either case", "the latter", or "that". Name the thing again.
32. Write plain subject, verb, object. Don't stack nouns ("pool egress rule load failure"), and don't stack clauses with commas until the reader loses the subject.
33. Keep the rule, its exceptions, and what the reader must do in separate sentences. Say the rule first.
34. Use the reader's words, not the code's. Write "blocked", not "refused". Write "image builds", not "the builder's own downloads". Put the code identifier in backticks only when the reader needs to find or type it.
35. Define every term the reader might not know, or don't use it. That includes our own field names and section numbers: say what §6 decides, not just "§6".
36. Clear comes before short. If cutting words makes the reader work harder, put them back.
37. Before you finish, reread it as someone new to the project. Rewrite every sentence they would have to read twice.

## Leave no sentence open to two readings

Write so a tired engineer understands on the first read.

38. When a rule here makes a sentence worse, fix the sentence another way or leave it alone.
39. When you refer to a specific symbol, file, flag, or command, write its exact name, not a synonym or a description of it.
40. Be specific. Not "schema changes can cause issues" but "a column rename fails the build".
41. Keep "only" and "not" next to the word they change.
42. Make every "it", "they", and "this" point at one obvious thing. Never use "this" or "which" to point at a whole clause.
43. Keep the small words that show structure, such as "that".
44. Repeat the article in a series when it prevents a misread. Say which parts "and" or "or" joins.
45. No semicolons, no slashes, and no "(s)". Make text in parentheses a full grammatical unit.
46. No idioms, colloquialisms, or Latin abbreviations ("e.g.", "i.e.", "etc.").

### Before and after

Before:

> That holds by IP or by a name that resolves to one, for its requests, its image builds, and the Git sources its pool fetches. On a pool limited to public addresses, either case is an error, and nothing is built or fetched.

After:

> Connections to a literal IP address in those ranges, or to a hostname that resolves to one, are blocked. On a pool limited to public addresses, a pool that can't load the blocking rules fails the image build or Git fetch instead of running it unprotected.

Before:

> This holds for a save an older server makes during the roll, at a path the move already took.

After:

> The same rule applies while servers are upgraded one at a time. If an older server saves a file at a path that a newer server has already moved, the older server's copy is dropped.
