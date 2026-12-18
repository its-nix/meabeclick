# All games page, based on the Drive JSON files

Approved by Lior in chat, 2026-12-17. Builds on
`2026-11-16-drive-native-games-design.md` and `2026-12-07-quiz-questionnaire-design.md`.

## Why

There is no place that shows every game. The teaching space button "משחקים ופעילויות"
opens a Drive folder that nothing is ever saved in. Lior wants one place, filled
automatically, where each game is based on its JSON file in Drive.

## What Lior decided

- One page, "כל המשחקים", opened from that button, in two sections: "לפני השיעור"
  (quizzes) and "תרגול אחרי השיעור" (practice games), with a topic filter.
- The JSON in Drive is the source. All game files live in the shared games folder.
- Editing a JSON does not change what students see. The page shows
  "יש שינוי שמחכה לאישור". Lior approves quiz changes; the lesson's tutor approves
  practice games. Until then students keep the last approved version.
- A broken file never reaches a student. The page says what is wrong.
- Tutors read every quiz and see practice games for their own students only.
  Approving a quiz stays with the owner.
- Two steps, each released only with Lior's OK: (1) the page and practice games,
  (2) quizzes move to Drive.

## Today

- A practice file is written to the lesson's review folder (`writeNativeGamesFile`).
- Staff preview renders the generated bundle, not the Drive file.
- Approval requires the file's hash to equal the generated bundle's hash, so a file
  edited in Drive is rejected and cannot be approved at all.
- Quizzes are JSON files in the repository.

## Approaches considered

1. **Read Drive, keep each approved version (chosen).** Drive is the source; the site
   records every version it reads and which one a person approved.
2. Copy games into the Drive folder for viewing only. Copies go stale and edits do nothing.
3. Play straight from Drive. A slow or half-saved file would break a game in play.

## Step 1

**Files.** Practice files go to `gamesId / תרגול אחרי השיעור`. When a lesson is
prepared again, its existing file, edited or not, is reused and moved there, never recreated.
Files of finished lessons stay where they are; the page lists them all the same. The Sheet links by file id, so links hold.

**Versions.** New table `game_file_versions`: file id, sha256, booking, Drive revision,
content, validation error, first seen, approved by, approved at. A version is immutable.

**Approving an edit.** The tutor approves the exact sha they opened. The server re-reads
Drive, validates it, checks the sha and booking access, records the approval and runs the
normal approval sync. `readReleaseTicks` uses the approved sha in place of the Sheet's
original one. Nothing else in the release rules changes: lesson approval, coverage,
withdrawal and the Sheet ticks still decide whether the student gets the game.

**Preview.** Opening a game plays the Drive version listed on the page, through the
existing staff player. Attempts are not student results.

**If Drive is unavailable** the page still lists games from the last versions read and says so.

**Quizzes** are listed from today's catalogue. Tutors get read access; approve and revoke
stay owner-only.

## Step 2

Quiz JSON moves to `gamesId / לפני השיעור` with unchanged content, so both approvals stay
valid. Every assigned version stays stored in the site. It gets its own plan, because it
touches the live booking quiz.

## Not included

Playing a quiz from the page; creating a game by dropping a new JSON into the folder (the
site only reads files it created); editing JSON inside the site.
