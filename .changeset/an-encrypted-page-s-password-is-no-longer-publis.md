---
"@quartz-community/encrypted-pages": patch
---

An encrypted page's password is no longer published: it is taken out of the frontmatter (and out of note-properties' copy of it) once the page is encrypted. With note-properties' `includeAll: true`, or a Bases view with a `password` column, it was in the page's HTML in the clear.
