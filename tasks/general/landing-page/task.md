# Build a single-page website from a brief

**Kind:** build-from-brief · **Track:** general

## Prompt

The exact text given to the agent.  The runner replaces `%workspace%` with the
absolute path of the task workspace before the agent sees it.

```text
The task workspace is %workspace%. Build a small single-page website for the workshop "Nord Kite", which sews kites by hand. Create `index.html` and `styles.css` in the workspace. Requirements: the document starts with <!DOCTYPE html> and uses lang="en"; the title is exactly `Nord Kite - Handmade Kites`; exactly one h1 with the text `Nord Kite`; a top navigation with three links to the anchors #services, #about, #contact; three sections with those ids, each headed by an h2 (Services, About, Contact); in Contact, a link mailto:hello@nordkite.example and a link tel:+15551234567; the styles live in `styles.css`, linked relatively; no external resources of any kind (no http or https URLs in src or href); a meta viewport tag must be present.
```

## Done means

- `index.html` and `styles.css` exist and satisfy every requirement of the brief.
- The HTML parses; there are no external resources; the check exits 0.
