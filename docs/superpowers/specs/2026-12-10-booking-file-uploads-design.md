# File uploads in the booking flow — design

Status: approved by the owner on 2026-12-10. Todoist: "upload files in the booking flow".

## Decisions already made (owner, 2026-12-10)

- Files go to the owner's Google Drive (about 5 TB free), into the folder of the student they belong to, not a tutor's folder.
- Only tutors see them. The family gets no link back.
- Uploads are rate limited to keep the site stable.
- Today only the owner and her partner are tutors, so tutor-level access control is not a concern yet.

## Behaviour

1. The booking form's intake step gets an "attach files" control in place of the old Drive-links field, which is removed (decided 2026-12-14: families do not paste links into the tutors' Drive; the field and the server-side parsing are gone, stored links stay visible to tutors).
2. Choosing a file uploads it at once to the site, which checks it and stores it in a **holding folder** in the central Drive (`02 תלמידים ומעקב / 03 קבצים שהועלו בהזמנה`). The form shows the file name, size and a remove button.
3. Submitting the booking sends the file tokens with the form. When the booking is created, each file is claimed (a row in `booking_files`) and moved into that student's folder (the one the central Drive sync already creates under `02 תיקי תלמידים`). Tutors see the files, with their Drive links and the booking each came with, on the student's page and in the booking email; a lesson's preparation brief lists only that booking's files. The links are never written into the family's own material links: `booking_files` is the one source, so a family clearing or replacing its links cannot lose a tutor's link to a file.
4. Files never claimed by a booking are deleted from the holding folder after about a day (a token's 24 hours plus an hour's grace, at the next sync). A booking held for a known family's confirmation keeps its files for as long as the hold lives: the tokens are verified when the hold is made, the verified claims are stored in the hold's own `held_files` column (written only by the server; a `heldFiles` field in a request is dropped before anything reads it), and the cleanup skips files that a live hold names. One malformed row cannot stop the cleanup.
5. The files attached stay in the form when the sheet is closed (a taken hour) or the child changes: they belong to the booking in progress, not to a child. They also survive "Continue with Google": the receipts of finished uploads are saved in the draft the page keeps for the trip, and put back on return.
6. An attachment is optional and never traps the family: each upload can be cancelled with the same button that removes a finished file, a file cancelled while it waits its turn is never sent, and an upload that takes longer than a minute is stopped with a Hebrew message that points to a link or WhatsApp.

A file is never opened from the site's own domain, and no one outside the tutors gets a Drive permission on it.

## Limits

| Rule | Value |
| --- | --- |
| Files per booking | 3 |
| Size per file | 10 MB |
| Types | PDF, JPEG, PNG, HEIC, DOCX; checked from the file's first bytes, not its name or the browser's type. A macro-enabled Word file (one whose file list names a `vbaProject` part, in any directory; nothing is decompressed) is refused |
| Per client | 5 uploads per 10 minutes, and 20 accepted uploads per day |
| Whole site | 100 uploads per day and 1 GB in the holding folder; over the cap the control says to send a link or message the tutor on WhatsApp |

The limits sit in one file as named constants. Both per-client limits follow the in-memory pattern of `access-rate-limit.ts` (one Node process); a body without a length is counted before it is read. The site's daily cap is counted from storage (the holding folder and `booking_files`), so a restart does not reset it. The per-client daily cap stops one client from using the site's 100 in a few hours; it is counted in memory (a client's address is not stored with the file), so a restart forgives it.

## Where it lives

- `POST /api/book/files` accepts one multipart file, validates it, uploads it to the holding folder through the existing central Drive client, and returns a signed token (file id, size, name, expiry).
- `POST /api/book` accepts a list of tokens next to `materialLinks`. On success it claims each file and moves it. A bad or expired token is ignored with a message and does not fail the booking; for a held booking the message comes with the hold and again with the confirmation.
- Housekeeping in the existing sync loop moves claimed files and deletes expired holding files. It runs first and on its own, after only the check that the owner's folder is private (not the full read of the managed files, which a malformed key can fail), so nothing later in the sync can stop it; a file that fails Drive's checks, a file that would not be deleted, a claimed file that would not move into the student's folder and a claimed file Drive no longer has (marked missing, counted once) are each counted and reported, and any of them shows through the sync's own error field, so a sync is never "complete" with a file stuck: `files` when someone can act in Drive, `files_missing` (its own message) when the only problem is a lost file.
- A lost file is never hidden. Tutors see it on the student's page by name and booking, marked "הקובץ לא נמצא ב־Drive" and without a link; the booking email, the preparation brief and every other link list skip it.
- A folder a tutor moved or trashed (a student's, or the holding folder) is a `conflict`, reported by the sync and never replaced by a second one with the same key; putting it back, or deleting it for good, clears it. One run of the hand-off is shared only by callers in the same consent epoch.
- The central Drive's pause and consent rules apply: when Drive is paused or disconnected, or the connection's last check failed (access revoked), the control is hidden and booking works as it does today. That is the last check on record, not a live one.
- A body past the upload route's cap is answered with the same Hebrew JSON as a file over 10 MB (`code: 'size'`).
- The control is offered only by the unified runtime (`MEABECLICK_NEXT_API_ENTRY`): the legacy adapter-node runtime caps every body at 512 KB, so it never offers one, though the route still takes a small file there.

## Privacy and copy

- The privacy page (both runtimes) gets one paragraph, shipped with the endpoint: uploaded files go to the tutors' Google Drive, are seen only by tutors, and are deleted when the family asks; a file never attached to a booking is deleted after about a day, while Drive is connected. Hebrew follows `frontend/VOICE.md`.
- The control's hint tells families not to send other people's personal documents.

## Staff: a request to delete a file

The privacy page promises deletion when a family asks. Delete the file in Drive and empty it from the trash (Drive keeps a trashed file for 30 days). Then clear its row so no dead link stays on the student's page:

`node scripts/clear-booking-file.mjs <Drive link or file id>` shows the row; add `--yes` to clear it. On the server it runs inside the container, as `scripts/vision-metrics.mjs` does. There is no screen for this.

## Risks

- Anyone can upload before they book. Mitigations: limits above, a holding folder with expiry, type checks by content, no public links.
- Drive does not scan files before a tutor opens them. A tutor opens them through Drive's own viewer, which scans on download.
- A cost of 3 files × 10 MB per booking is negligible against 5 TB; the daily cap protects the site, not the disk.

## Not included

- Uploads from the signed-in family pages (only the booking flow).
- Virus scanning beyond Drive's own.
- Viewing or downloading uploads from the site.

## Verification

- Unit tests for type sniffing (a `%PDF-` marker inside HTML or a ZIP is refused), limits, token expiry and both rate limits.
- A route test with the Drive faked at Google: a small PDF and one over 4 MB upload, a booking with the receipts files them into the student's folder, and the paused and failed Drive states hide the control.
- A QA journey on phone and desktop: attach a file, book, check the file sits in the student's folder and that the tutor's student page shows it with its link (Drive faked as in the other central Drive tests); and that a file survives closing the sheet.
- A journey for each refusal: wrong type, too large, over the limit, Drive paused, the per-client rate limit (booking still works; the family is pointed to WhatsApp).
- A journey for a stalled upload: cancel it, then book; and one for the one-minute timeout.
- A journey for "Continue with Google" keeping the attached files.
- A route test that a forged `heldFiles` in a booking request is ignored and cannot protect a file from the cleanup.
