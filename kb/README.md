# MeaBeclick knowledge base

Start here. This folder holds what the venture knows: its charter, decisions, evidence and lessons. Read the [charter](charter.md) first, then only the notes your task needs.

[PRODUCT.md](https://github.com/its-nix/meabeclick/blob/main/PRODUCT.md) is the single source for product requirements, the vision and binding decisions. It overrides every note here. Link to it; do not copy it.

## Where a note goes

| Folder | Holds | Template | `type` |
| --- | --- | --- | --- |
| `charter.md` | Objective, customer, offer, metrics, constraints, stop rule | – | `venture` |
| `decisions/` | The context and evidence behind one decision. A binding product decision itself goes in PRODUCT.md | [decision](_templates/decision.md) | `decision` |
| `experiments/` | One experiment per file: hypothesis, method, result, verdict | [experiment](_templates/observation.md) | `observation` |
| `customers/` | Segments and anonymous patterns. No student, parent or family, even without a name | [experiment](_templates/observation.md), adapted | `observation` or `reference` |
| `lessons/` | Lessons promoted from Hindsight by PR | [lesson](_templates/learning.md) | `learning` |
| `reference/` | Stack, runbooks, names of accounts | – | `reference` or `playbook` |

Create a folder with its first note. Name dated notes `YYYY-MM-DD-slug.md`.

## Rules

- Search before you write. Extend the existing note instead of adding a second one. An experiment note is finished at its verdict: a later test gets a new note.
- A note is `provisional` until a reviewed PR makes it `current`. A `current` note needs at least one entry in `sources`, and `authority` links to that PR.
- Replace a decision with a new note, and mark the old one `superseded` with `superseded-by` pointing to the new file. Never delete history.
- Link to files outside this folder with a full GitHub URL.
- Never store secrets, customer records, personal data, databases or large datasets here.
- **This repository is public.** Keep only public-safe text here. Sensitive notes (internal targets, contracts, strategy) go in the private [Nix brain](https://github.com/its-nix/brain), in `ventures/meabeclick.md`. Anything that identifies a private person goes in neither place.

## What stays in `mea-beclick-kb/`

This folder replaces `mea-beclick-kb/`. Do not add notes there. Three things stay:

- [content-library.md](https://github.com/its-nix/meabeclick/blob/main/mea-beclick-kb/content-library.md), [creative-video-machine.md](https://github.com/its-nix/meabeclick/blob/main/mea-beclick-kb/creative-video-machine.md) and [gtm-operating-model.md](https://github.com/its-nix/meabeclick/blob/main/mea-beclick-kb/gtm-operating-model.md). The content machine packages them into its image and can mirror them to Drive by these exact paths.
- `students/` and `pricing/`: real student and payment records. They are untracked, exist only on the tutor's disk, and are never read or committed. Git ignores both names here too. See [the student records design](https://github.com/its-nix/meabeclick/blob/main/docs/superpowers/specs/2026-09-18-student-records-out-of-the-repo-design.md).
- `content-machine-learning/`: the content machine's learned creative rules. It exists only on the VPS, where the worker mounts it by this path.

## Index

- [Charter](charter.md)
- [Drive assets and business boundary](reference/drive-assets.md)
