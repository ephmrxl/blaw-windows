\# Rule: SQLite \& FTS5 Schema



1\. Core tables for `./BlawData/blaw.db`:

&#x20;  - `regulations` (type, number, year, title, about, enacted\_date, ln\_info, tln\_info, status, pdf\_url, local\_pdf\_path, pdf\_size\_bytes, is\_pdf\_downloaded, timestamps)

&#x20;  - `articles` (regulation\_id, chapter, section, article\_number, sort\_order, content, explanation, status)

&#x20;  - `regulation\_relations` (source\_regulation\_id, target\_regulation\_id, relation\_type, notes)

&#x20;  - `article\_amendments` (old\_article\_id, new\_article\_id, amending\_regulation\_id, change\_type, summary)

&#x20;  - `course\_folders`, `folder\_items`, `annotations`, `glossary`

2\. Full-text search:

&#x20;  - Maintain FTS5 virtual tables (`articles\_fts`, `regulations\_fts`, `glossary\_fts`) with `AFTER INSERT`, `AFTER UPDATE`, and `AFTER DELETE` triggers.

3\. Safety \& performance:

&#x20;  - Enable `PRAGMA journal\_mode = WAL;` and `PRAGMA foreign\_keys = ON;`.

&#x20;  - Use parameterized queries and sanitize FTS5 syntax characters (like `-`, `/`, `(`, `)`) in search input.

&#x20;  - Keep migrations idempotent and include a deterministic seed script for testing.



