\# Rule: Indonesian Legal Parser, Diff \& Citations



1\. Hierarchy order:

&#x20;  - UUD NRI Tahun 1945

&#x20;  - Ketetapan MPR (TAP MPR)

&#x20;  - Undang-Undang (UU) / Perppu

&#x20;  - Peraturan Pemerintah (PP)

&#x20;  - Peraturan Presiden (Perpres)

&#x20;  - Peraturan Menteri (Permen) / Lembaga

&#x20;  - Peraturan Daerah (Perda)

&#x20;  - Putusan Mahkamah Konstitusi (tracked as constitutional review impact)

2\. Structural parsing:

&#x20;  - Detect `BAB`, `Bagian`, `Paragraf`, `Pasal` (including lettered articles like `27A`), `Ayat` `(1)`, `Huruf` `a.`, and `Angka` `1.`.

&#x20;  - Separate `BATANG TUBUH` from `PENJELASAN` (`I. UMUM` and `II. PASAL DEMI PASAL`) and link explanations back to matching articles.

&#x20;  - Strip repeating page headers/footers (e.g., page numbers, running headers) before saving clean text.

3\. Legal Diff Viewer:

&#x20;  - Use `diff-match-patch` with `diff\_cleanupSemantic()` so diffs highlight meaningful phrases.

&#x20;  - Render deletions with red tint + strikethrough and insertions with green tint + highlight.

4\. Citations (1-click copy):

&#x20;  - Support Footnote and Daftar Pustaka formats for Indonesian legal writing, omitting missing optional metadata (LN/TLN) cleanly without stray punctuation.

