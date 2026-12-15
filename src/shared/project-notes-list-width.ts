/**
 * Bounds and resolution for the Project Notes panel's file list width.
 *
 * Shared the way `sidebar-width.ts` is: the default is part of `AppSettings`
 * (so main seeds settings.json and the panel renders before the settings IPC
 * round-trip resolves), while the dragging and clamping belong to the renderer.
 * One definition keeps a hand-edited settings.json from producing a list too
 * narrow to read or too wide to leave room for the editor.
 */

/**
 * Narrow enough to nearly vanish on a cramped screen, wide enough that a short
 * file name still shows a few characters; the panel's hide button is the way to
 * reclaim all of it.
 */
export const MIN_PROJECT_NOTES_LIST_WIDTH = 64
/** Beyond this the editor has no room to write in and the list scrolls its titles. */
export const MAX_PROJECT_NOTES_LIST_WIDTH = 480
/** Fits a typical note title without truncating it. */
export const DEFAULT_PROJECT_NOTES_LIST_WIDTH = 180

/** Coerce any stored or dragged value into a usable whole-pixel width. */
export function clampProjectNotesListWidth(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_PROJECT_NOTES_LIST_WIDTH
  return Math.round(Math.min(Math.max(raw, MIN_PROJECT_NOTES_LIST_WIDTH), MAX_PROJECT_NOTES_LIST_WIDTH))
}

/**
 * The width to render: an in-progress drag wins, then the saved setting, then
 * the default (the panel renders before the settings IPC round-trip resolves).
 */
export function resolveProjectNotesListWidth(
  draft: number | null,
  persisted: number | null | undefined,
): number {
  if (draft !== null) return clampProjectNotesListWidth(draft)
  if (persisted !== null && persisted !== undefined) return clampProjectNotesListWidth(persisted)
  return DEFAULT_PROJECT_NOTES_LIST_WIDTH
}

/**
 * Whether the file list is hidden. A hidden list gives the whole panel to the
 * editor; the panel's toggle brings it back at its saved width.
 */
export const DEFAULT_PROJECT_NOTES_LIST_HIDDEN = false