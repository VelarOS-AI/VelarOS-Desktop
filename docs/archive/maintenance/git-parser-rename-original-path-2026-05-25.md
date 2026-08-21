# Git Parser Rename Original Path 2026-05-25

## Branch

- Branch: `agent/nightly-maintenance-20260525`
- Commit message: `fix: parse git rename status without global helper`
- PR title: `Nightly maintenance: code health fixes 2026-05-25`

## Severity

- P1: Workspace Git parser test failure and hidden runtime dependency in a low-level parser.

## Found

- `bun test src/test/main/workspace/gitParser.test.ts` failed with `ReferenceError: toOptional is not defined`.
- The failure happened while parsing short `git status --short --branch` rename output such as `RM old -> new`.
- Root cause: `src/main/workspace/storage/git/Parser.ts` used the global `toOptional()` helper inside a storage/parser helper that tests import directly, without going through the main process entry that normally installs globals.

## Fixed

- `parseStatusEntry()` now returns two explicit object shapes:
  - rename/copy entries include `originalPath` and the resolved target `path`;
  - normal entries omit `originalPath`.
- This removes the isolated parser's runtime dependency on global helper installation while preserving the public `WorkspaceGitFileStatusEntry` contract.

## Verification

- `bun test src/test/main/workspace/gitParser.test.ts`
  - Result: 1 pass, 0 fail.
- `bun run typecheck`
  - Result: passed.
- `./node_modules/.bin/eslint src/main/workspace/storage/git/Parser.ts src/test/main/workspace/gitParser.test.ts --max-warnings=0`
  - Result: passed.
- `git diff --check`
  - Result: passed.
- `bun test`
  - Result: 957 pass, 11 fail. The previous GitParser failure is gone; remaining failures are outside this group.

## Needs Human Review

- Confirm the parser should continue to support Git's short rename format by splitting on the last ` -> ` only when the status columns indicate rename/copy. This keeps ordinary filenames containing ` -> ` intact.
- Full repository verification remains blocked by other existing failures documented in `docs/maintenance/nightly-maintenance-2026-05-25.md`.
- PR publication is still blocked in this environment: `git push -u origin agent/nightly-maintenance-20260525` cannot read GitHub HTTPS credentials.
