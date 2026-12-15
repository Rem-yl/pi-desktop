/**
 * Project notes: one folder of Markdown files per workspace, kept outside the
 * repository under `<GUI data dir>/projects/<encoded project path>/`.
 *
 * The folder is keyed by the project's absolute path, encoded the way Pi names
 * its session directories (`/a/b` -> `--a-b--`), so two projects with the same
 * name in different places never share notes. Names are one-way: the folder
 * name is never decoded back into a path, so a project moved on disk keeps its
 * old notes readable only under the old name, never under a guessed one.
 */

/** The file extension project notes use; only these are listed and written. */
export const NOTE_FILE_EXTENSION = '.md'

/** The longest file name a note may have, extension included. */
export const MAX_NOTE_FILE_NAME_LENGTH = 120

// Windows forbids these in a file name, and every platform gains by not having
// them: a name has to survive a round trip through the file system.
const ILLEGAL_NAME_CHARS = /[<>:"/\\|?*]/

/** True for a character no file name may carry: a control code below U+0020. */
function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    if (value.charCodeAt(index) < 0x20) return true
  }
  return false
}
// Names Windows cannot use as a file name at all.
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i

/**
 * Encode a project's absolute path into one folder name: separators and the
 * Windows drive colon become `-`, wrapped in `--` (Pi's session-directory
 * scheme). Lowercased on Windows, where the file system folds case anyway, so
 * `C:\Repo` and `c:\repo` reach the same folder.
 *
 * Returns null when the path is not absolute: a relative path would collide
 * across working directories.
 */
export function projectNotesDirName(projectPath: string, platform: NodeJS.Platform = process.platform): string | null {
  const trimmed = projectPath.trim()
  if (!trimmed) return null
  const isWindowsPath = platform === 'win32'
  const absolutePattern = isWindowsPath ? /^(?:[A-Za-z]:[\\/]|\\\\)/ : /^\//
  if (!absolutePattern.test(trimmed)) return null
  const body = trimmed.replace(/^[\\/]/, '').replace(/[\\/:]/g, '-')
  const name = `--${body}--`
  return isWindowsPath ? name.toLowerCase() : name
}

/**
 * Why `name` cannot be a note file name, or null when it can. A name is a bare
 * file name (no folders), ends in `.md`, and carries no character the platform
 * refuses.
 */
export function noteFileNameProblem(name: string): string | null {
  if (!name.trim()) return 'empty'
  if (name.length > MAX_NOTE_FILE_NAME_LENGTH) return 'too-long'
  if (name.includes('/') || name.includes('\\')) return 'has-separator'
  // A name of just ".md" has no stem to show; that reads as empty, not hidden.
  if (name.toLowerCase() === NOTE_FILE_EXTENSION) return 'empty'
  if (name.startsWith('.')) return 'hidden'
  if (ILLEGAL_NAME_CHARS.test(name) || hasControlChar(name)) return 'illegal-character'
  if (WINDOWS_RESERVED.test(name)) return 'reserved'
  if (!name.toLowerCase().endsWith(NOTE_FILE_EXTENSION)) return 'wrong-extension'
  return null
}

/**
 * A user-typed note title turned into a file name: trimmed, `.md` added when
 * missing, illegal characters replaced by `-`. Returns null when nothing
 * usable is left.
 */
export function noteFileNameFromTitle(title: string): string | null {
  const trimmed = title.trim()
  if (!trimmed) return null
  const withExtension = trimmed.toLowerCase().endsWith(NOTE_FILE_EXTENSION) ? trimmed : `${trimmed}${NOTE_FILE_EXTENSION}`
  // Keep the extension when shortening: reserve its length for the stem.
  const limit = MAX_NOTE_FILE_NAME_LENGTH
  const shortened = withExtension.length > limit
    ? `${withExtension.slice(0, limit - NOTE_FILE_EXTENSION.length)}${NOTE_FILE_EXTENSION}`
    : withExtension
  const cleaned = [...shortened]
    .map((char) => (ILLEGAL_NAME_CHARS.test(char) || char.charCodeAt(0) < 0x20 ? '-' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
  if (noteFileNameProblem(cleaned) !== null) return null
  return cleaned
}