import { randomUUID } from 'crypto'
import { existsSync } from 'fs'
import { readFile } from 'fs/promises'
import { getGuiDataPath } from './app-data-paths'
import { writeJsonFileAtomic } from './atomic-file-write'
import {
  MAX_SUBTASKS_PER_TODO,
  moveTodo,
  nextTodoOrder,
  normalizeStoredTodos,
  normalizeSubTaskTitle,
  normalizeTodoNote,
  normalizeTodoTitle,
  renumberTodos,
  sortTodos,
  type SubTask,
  type SubTaskInput,
  type TodoInput,
  type TodoItem,
  type TodoUpdate,
} from '../shared/todo-list'
import { t } from '../shared/i18n'

/** Where the to-do lists live: one JSON file in the GUI data directory. */
export const TODOS_FILE_NAME = 'todos.json'

/** Raised for input a to-do may not have. */
export class TodoValidationError extends Error {
  constructor(public readonly reason: string) {
    super(t('errors.todos.invalid', { reason }))
    this.name = 'TodoValidationError'
  }
}

/** Raised when an update targets a to-do or subtask that does not exist. */
export class TodoNotFoundError extends Error {
  constructor(public readonly id: string) {
    super(t('errors.todos.notFound', { id }))
    this.name = 'TodoNotFoundError'
  }
}

interface TodosFile {
  /** Lists keyed by project path, the same key the notes folders use. */
  lists: Record<string, TodoItem[]>
}

/**
 * One list of to-dos per project, stored as a single JSON file in the GUI data
 * directory. Every request names a project path (main derives it from a
 * workspace, never from the renderer), and a missing project simply has no
 * to-dos yet.
 *
 * Loaded lazily and cached, like `NotesManager`: the file is small and the
 * panel reads it on open. Every mutation writes the whole file atomically, so
 * a crash mid-save leaves the previous file intact.
 */
export class TodoListManager {
  private lists: Record<string, TodoItem[]> | null = null
  private saving: Promise<void> = Promise.resolve()

  constructor(private readonly filePath: string = getGuiDataPath(TODOS_FILE_NAME)) {}

  async list(projectPath: string): Promise<TodoItem[]> {
    const lists = await this.ensureLoaded()
    return sortTodos(lists[projectPath] ?? []).map((todo) => ({ ...todo, subtasks: todo.subtasks.map((subtask) => ({ ...subtask })) }))
  }

  async create(projectPath: string, input: TodoInput): Promise<TodoItem> {
    const title = normalizeTodoTitle(input.title)
    if (!title) throw new TodoValidationError('title-required')
    const lists = await this.ensureLoaded()
    const todos = lists[projectPath] ?? []
    const now = Date.now()
    const todo: TodoItem = {
      id: randomUUID(),
      title,
      done: false,
      note: normalizeTodoNote(input.note ?? ''),
      subtasks: [],
      order: nextTodoOrder(todos),
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    }
    lists[projectPath] = [...todos, todo]
    await this.save()
    return cloneTodo(todo)
  }

  async update(projectPath: string, id: string, patch: TodoUpdate): Promise<TodoItem> {
    const lists = await this.ensureLoaded()
    const todos = lists[projectPath] ?? []
    const index = todos.findIndex((todo) => todo.id === id)
    if (index === -1) throw new TodoNotFoundError(id)
    const current = todos[index]
    const next = { ...current }
    if (patch.title !== undefined) {
      const title = normalizeTodoTitle(patch.title)
      if (!title) throw new TodoValidationError('title-required')
      next.title = title
    }
    if (patch.note !== undefined) next.note = normalizeTodoNote(patch.note)
    if (patch.done !== undefined && patch.done !== current.done) {
      next.done = patch.done
      next.completedAt = patch.done ? Date.now() : null
    }
    next.updatedAt = Date.now()
    lists[projectPath] = todos.map((todo) => (todo.id === id ? next : todo))
    await this.save()
    return cloneTodo(next)
  }

  async remove(projectPath: string, id: string): Promise<void> {
    const lists = await this.ensureLoaded()
    const todos = lists[projectPath] ?? []
    if (!todos.some((todo) => todo.id === id)) throw new TodoNotFoundError(id)
    // Renumber after a delete so positions stay dense; a gap would let a later
    // insert land between two rows the user sees as adjacent.
    const remaining = sortTodos(todos.filter((todo) => todo.id !== id))
    lists[projectPath] = renumberTodos(remaining, remaining.map((todo) => todo.id))
    await this.save()
  }

  /** Move one to-do next to another, the shape the panel's drag uses. */
  async move(projectPath: string, id: string, targetId: string, placement: 'before' | 'after'): Promise<TodoItem[]> {
    const lists = await this.ensureLoaded()
    const todos = lists[projectPath] ?? []
    const moved = moveTodo(todos, id, targetId, placement)
    lists[projectPath] = moved
    await this.save()
    return sortTodos(moved).map(cloneTodo)
  }

  /**
   * Replace a to-do's subtask list. The panel sends the whole checklist it
   * shows, which is what makes add, edit, toggle and delete one operation: the
   * server never has to guess which item an edit meant.
   */
  async setSubtasks(projectPath: string, id: string, subtasks: SubTaskInput[]): Promise<TodoItem> {
    const lists = await this.ensureLoaded()
    const todos = lists[projectPath] ?? []
    const index = todos.findIndex((todo) => todo.id === id)
    if (index === -1) throw new TodoNotFoundError(id)
    if (subtasks.length > MAX_SUBTASKS_PER_TODO) throw new TodoValidationError('too-many-subtasks')
    const next: SubTask[] = []
    for (const input of subtasks) {
      const title = normalizeSubTaskTitle(input.title)
      if (!title) continue
      next.push({
        // An existing id is kept so a toggle or rename does not reshuffle the
        // list; a new subtask gets one now.
        id: typeof input.id === 'string' && input.id.trim() ? input.id : randomUUID(),
        title,
        done: input.done === true,
      })
    }
    const updated: TodoItem = { ...todos[index], subtasks: next, updatedAt: Date.now() }
    lists[projectPath] = todos.map((todo) => (todo.id === id ? updated : todo))
    await this.save()
    return cloneTodo(updated)
  }

  private async ensureLoaded(): Promise<Record<string, TodoItem[]>> {
    if (this.lists) return this.lists
    let lists: Record<string, TodoItem[]> = {}
    if (existsSync(this.filePath)) {
      try {
        const parsed: unknown = JSON.parse(await readFile(this.filePath, 'utf-8'))
        if (isRecord(parsed) && isRecord(parsed.lists)) {
          for (const [projectPath, value] of Object.entries(parsed.lists)) {
            lists[projectPath] = normalizeStoredTodos(value)
          }
        }
      } catch {
        // An unreadable file starts empty rather than refusing every edit; the
        // next save replaces it. Losing a corrupt list beats a panel that can
        // never open again.
        lists = {}
      }
    }
    this.lists = lists
    return this.lists
  }

  /**
   * Write the file, one save at a time. Serialized so two quick edits cannot
   * interleave their writes, and the cache is only marked clean once the write
   * that produced it succeeded.
   */
  private save(): Promise<void> {
    const lists = this.lists ?? {}
    this.saving = this.saving.then(async () => {
      const file: TodosFile = { lists }
      await writeJsonFileAtomic(this.filePath, file)
    })
    return this.saving
  }
}

function cloneTodo(todo: TodoItem): TodoItem {
  return { ...todo, subtasks: todo.subtasks.map((subtask) => ({ ...subtask })) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}