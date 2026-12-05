# foam daily

Show or create the daily note for a date.

```
foam daily [options]
```

Without `--create`, the command only reports whether the note exists. With `--create`, it writes the note if it doesn't exist yet, using your daily note template if one is configured.

## Options

| Option                | Description                                                                |
| --------------------- | -------------------------------------------------------------------------- |
| `--date <YYYY-MM-DD>` | Date to target (default: today)                                            |
| `--create`            | Create the note if it doesn't exist                                        |
| `--path-only`         | Print only the resolved file path (useful for scripting)                   |
| `--trust`             | Run a JavaScript daily note template (`daily-note.js`)                     |
| `--workspace <dir>`   | Workspace root (default: `FOAM_WORKSPACE` env var, then current directory) |
| `--format <fmt>`      | Output format: `text` (default) or `json`                                  |

## Examples

Show today's daily note status:

```bash
foam daily
# journal/2024-01-15.md  [exists]
```

Create today's daily note:

```bash
foam daily --create
```

Get the path to a specific date's note (for scripting):

```bash
foam daily --date 2024-01-10 --path-only
# /home/user/notes/journal/2024-01-10.md
```

Open today's note in your editor:

```bash
$EDITOR $(foam daily --create --path-only)
```

## Daily note path

If your daily note template (`.foam/templates/daily-note.md` or `.foam/templates/daily-note.js`) sets a file path, the note goes there. Otherwise notes go to `journal/YYYY-MM-DD.md` — the same place VS Code puts them. The template, when there is one, always provides the content.

The path must stay inside the workspace, even through symlinks: otherwise `foam daily --create` stops with an error telling you to check the template's file path.

See [[templates]] for how to configure daily note templates.

## JavaScript templates

A JavaScript template runs code on your computer, so when your workspace has `.foam/templates/daily-note.js`, `foam daily` stops with an error unless you add `--trust`:

```bash
foam daily --create --trust
```

Only add `--trust` if you wrote the template yourself, or trust whoever did.

## Recover a missing date interval

After several days offline, backfill every calendar day in an inclusive interval with a resumable plan:

```bash
foam daily recover --from 2026-12-03 --to 2026-12-05
```

The command writes the plan to `.foam/recovery/missing-daily-notes.json` before creating notes. Each note is published with a temporary file and atomic rename, and the plan records the verified file hash. If the process is stopped or restarted, run the same command again: complete files are recognized as commit markers and only unfinished dates are processed.

Dates that already have a note are preserved, including notes you edited. A committed note whose hash later changes is also marked `preserved` and is never overwritten. Use `--format json` for the plan, per-date results, and calendar projection. `--plan <path>` chooses another ledger path, and `--trust` allows a JavaScript daily template.

[templates]: ../../features/templates.md 'Note Templates'
