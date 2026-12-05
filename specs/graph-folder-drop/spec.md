---
type: feature
created: 2026-12-06
---

# Graph and notes explorer: empty folders as drop targets

## Context

Folder nodes and folder tree items are built from indexed resources, so a
directory with no files has no node. That makes it impossible to drag a note
into a new or intentionally empty directory from the filtered Notes Explorer
or the filtered graph. Two existing clean-up rules make the problem worse:
the explorer prunes folders with no matching values, and the visible graph
drops folders with no visible descendant. Both also remove folders that are
empty on disk, which are exactly the destinations that should remain stable.

## Acceptance criteria

- **AC-1**: Given a workspace directory with no indexed file, when the
  directory inventory is sent with the graph data, then it has a `folder`
  node and is marked empty.
  _verify: unit_
- **AC-2**: Given an empty folder, when folders are shown, then the folder
  stays visible in the graph and in the Notes Explorer hierarchy, including
  while a text filter is active.
  _verify: unit_
- **AC-3**: Given a non-empty folder whose files are all hidden by a type
  filter, when the graph is rendered, then the folder remains hidden (the
  existing folder-follows-its-files behaviour is unchanged).
  _verify: unit_
- **AC-4**: Given a note dragged from the graph and released on a folder
  node, when the move commits, then the file is in that folder, the graph
  shows the note under the folder, and the Notes Explorer resolves the note
  in that hierarchy.
  _verify: ui_
- **AC-5**: Given a filtered Notes Explorer and an empty folder, when a note
  is dropped on the folder, then the destination is the folder's persistent
  path, not a path re-derived from the filtered values.
  _verify: ui_
- **AC-6**: Given a move in progress, when the operation is cancelled or
  fails, then the file is moved back to its source and the graph/explorer
  return to their pre-move state.
  _verify: unit_
- **AC-7**: Given a view with a saved type filter, a focus scope and a
  window reload, when a note is dropped on an empty folder, then the target
  resolved by the move is the same folder that the displayed node represents.
  _verify: human_

## Out of scope

- Moving folders between folders.
- Creating new directories from a drop.
- Dropping placeholders, tags, or folder nodes.
- Changing the existing rule that a non-empty folder disappears when every
  file under it is hidden.
