import { mkdir, readdir, readFile, rename, rm, stat } from 'fs/promises'
import { join } from 'path'
import { getGuiDataDir } from './app-data-paths'
import { writeTextFileAtomic } from './atomic-file-write'
import {
  NOTE_FILE_EXTENSION,
  noteFileNameFromTitle,
  noteFileNameProblem,
  projectNotesDirName,
} from '../shared/project-notes'
import { t } from '../shared/i18n'
import type { ProjectNoteEntry } from '../shared/ipc-contracts'

/** The folder under the GUI data directory that holds one notes folder per project. */
export const PROJECT_NOTES_ROOT_DIR = 'projects'

/** Upper bound on one note's text, so a stray paste cannot fill the disk. */
export const MAX_NOTE_BYTES = 2_000_000

/** Raised for input a note file name may not have. */
export class ProjectNoteNameError extends Error {
  constructor(public readonly reason: string) {
    super(t('errors.projectNotes.invalidName', { reason }))
    this.name = 'ProjectNoteNameError'
  }
}

/**
 * One folder of Markdown notes per project, under
 * `<GUI data dir>/projects/<encoded project path>/`.
 *
 * The folder never lives inside the repository, so notes are not committed and
 * a cleaned checkout keeps them. Nothing here trusts a caller-supplied path:
 * every request names a workspace, main derives its notes folder, and every
 * file operation is confined to that folder by name only.
 */
export class ProjectNotesManager {
  async list(projectPath: string): Promise<ProjectNoteEntry[]> {
    const dir = this.notesDir(projectPath)
    let names: string[]
    try {
      names = await readdir(dir)
    } catch (err) {
      // No folder yet: the project simply has no notes.
      if (isMissingDirError(err)) return []
      throw err
    }
    const entries: ProjectNoteEntry[] = []
    for (const name of names) {
      if (!name.toLowerCase().endsWith(NOTE_FILE_EXTENSION)) continue
      if (noteFileNameProblem(name) !== null) continue
      try {
        const info = await stat(join(dir, name))
        if (!info.isFile()) continue
        entries.push({ name, size: info.size, modifiedAt: info.mtimeMs })
      } catch {
        // A file that vanished between readdir and stat is simply not listed.
      }
    }
    return entries.sort((a, b) => a.name.localeCompare(b.name))
  }

  async read(projectPath: string, name: string): Promise<string> {
    return readFile(this.notePath(projectPath, name), 'utf-8')
  }

  /** Create or overwrite a note, creating the project's notes folder as needed. */
  async write(projectPath: string, name: string, content: string): Promise<ProjectNoteEntry> {
    const path = this.notePath(projectPath, name)
    if (Buffer.byteLength(content, 'utf8') > MAX_NOTE_BYTES) {
      throw new ProjectNoteNameError('too-large')
    }
    await writeTextFileAtomic(path, content)
    const info = await stat(path)
    return { name, size: info.size, modifiedAt: info.mtimeMs }
  }

  /** Create an empty note from a typed title; `name` is the file name it took. */
  async create(projectPath: string, title: string): Promise<ProjectNoteEntry> {
    const name = noteFileNameFromTitle(title)
    if (!name) throw new ProjectNoteNameError('empty')
    const dir = this.notesDir(projectPath)
    await mkdir(dir, { recursive: true })
    const path = join(dir, name)
    // Never clobber a note that already has this title.
    if (await exists(path)) throw new ProjectNoteNameError('exists')
    await writeTextFileAtomic(path, `${titleHeading(name)}\n`)
    const info = await stat(path)
    return { name, size: info.size, modifiedAt: info.mtimeMs }
  }

  /** Rename a note; the new name must be free. */
  async rename(projectPath: string, name: string, nextName: string): Promise<ProjectNoteEntry> {
    const from = this.notePath(projectPath, name)
    const to = this.notePath(projectPath, nextName)
    if (from === to && await exists(from)) {
      const info = await stat(from)
      return { name: nextName, size: info.size, modifiedAt: info.mtimeMs }
    }
    if (await exists(to)) throw new ProjectNoteNameError('exists')
    await rename(from, to)
    const info = await stat(to)
    return { name: nextName, size: info.size, modifiedAt: info.mtimeMs }
  }

  async remove(projectPath: string, name: string): Promise<void> {
    const path = this.notePath(projectPath, name)
    // force: a note already gone is the requested end state.
    await rm(path, { force: true })
  }

  /** Where one project's notes live. NotFound only through the absent folder. */
  notesDir(projectPath: string): string {
    const dirName = projectNotesDirName(projectPath)
    if (!dirName) throw new ProjectNoteNameError('relative-project-path')
    return join(getGuiDataDir(), PROJECT_NOTES_ROOT_DIR, dirName)
  }

  /**
   * The absolute path of one note. A name must pass the file-name rules, so a
   * caller can never name a folder, a sibling project or `..`, and the join can
   * only produce a path inside this project's folder. Those rules are the
   * containment check; the join itself needs no further one.
   */
  notePath(projectPath: string, name: string): string {
    const problem = noteFileNameProblem(name)
    if (problem !== null) throw new ProjectNoteNameError(problem)
    return join(this.notesDir(projectPath), name)
  }
}

/** The heading a new note starts with: its name without the extension. */
function titleHeading(name: string): string {
  return `# ${name.slice(0, -NOTE_FILE_EXTENSION.length)}`
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

function isMissingDirError(error: unknown): boolean {
  const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined
  return code === 'ENOENT' || code === 'ENOTDIR'
}