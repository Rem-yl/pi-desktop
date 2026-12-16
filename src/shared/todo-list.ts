/**
 * Project todos: one list of to-dos per workspace, with a Markdown note and a
 * checklist of subtasks under each one.
 *
 * Shared, like `project-notes.ts`, because the rules (what a title may be, how
 * a list is normalized, how a reorder is applied) have to hold on both sides:
 * main validates what it stores and the panel validates what it edits. The
 * values are persisted, so the normalization here is what makes a hand-edited
 * or older `todos.json` load as a usable list instead of breaking the panel.
 */

/** The longest a to-do's title may be. */
export const MAX_TODO_TITLE_LENGTH = 500
/** The longest a to-do's Markdown note may be. */
export const MAX_TODO_NOTE_LENGTH = 200_000
/** The longest a subtask's title may be. */
export const MAX_SUBTASK_TITLE_LENGTH = 300
/** How many subtasks one to-do may hold. */
export const MAX_SUBTASKS_PER_TODO = 200

/** One subtask: a title and its own done flag. */
export interface SubTask {
  id: string
  title: string
  done: boolean
}

/**
 * One to-do. `order` is its position in the list: an integer that increases
 * down the list, so a reorder renumbers rather than moving array slots.
 */
export interface TodoItem {
  id: string
  title: string
  done: boolean
  /** Free-form Markdown kept under the title; empty when the user wrote none. */
  note: string
  subtasks: SubTask[]
  /** Position in the list; lower comes first. */
  order: number
  createdAt: number
  updatedAt: number
  /** Set when the user finishes the to-do, cleared when it is reopened. */
  completedAt: number | null
}

/** The fields the panel supplies when creating a to-do. */
export interface TodoInput {
  title: string
  note?: string
}

/** The fields the panel may change on one to-do. */
export interface TodoUpdate {
  title?: string
  done?: boolean
  note?: string
}

/** A subtask as the panel edits it: an existing one keeps its id. */
export interface SubTaskInput {
  id?: string
  title: string
  done?: boolean
}

/** Trim a title and cut it to its limit; empty means "nothing usable". */
export function normalizeTodoTitle(raw: string): string | null {
  const title = raw.trim()
  if (!title) return null
  return title.slice(0, MAX_TODO_TITLE_LENGTH)
}

/** Trim a subtask title and cut it to its limit; empty means "nothing usable". */
export function normalizeSubTaskTitle(raw: string): string | null {
  const title = raw.trim()
  if (!title) return null
  return title.slice(0, MAX_SUBTASK_TITLE_LENGTH)
}

/**
 * A to-do's note, bounded. Leading and trailing blank lines are dropped so a
 * note the user never typed into reads as empty, but inner whitespace (code
 * blocks, lists) is kept exactly.
 */
export function normalizeTodoNote(raw: string): string {
  const note = raw.replace(/^\s*\n/, '').replace(/\s+$/, '')
  return note.length > MAX_TODO_NOTE_LENGTH ? note.slice(0, MAX_TODO_NOTE_LENGTH) : note
}

/** Open to-dos first, then finished ones; each group in list order. */
export function sortTodos(todos: readonly TodoItem[]): TodoItem[] {
  return [...todos].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1
    return a.order - b.order
  })
}

/** The next free position at the end of the list. */
export function nextTodoOrder(todos: readonly TodoItem[]): number {
  return todos.reduce((highest, todo) => Math.max(highest, todo.order), -1) + 1
}

/**
 * Renumber every to-do 0..n-1 in the given order, so a drag or a delete never
 * leaves gaps that a later insert could sit between. Ids not in `ids` keep
 * their relative order after the named ones.
 */
export function renumberTodos(todos: readonly TodoItem[], ids: readonly string[]): TodoItem[] {
  const byId = new Map(todos.map((todo) => [todo.id, todo]))
  const ordered: TodoItem[] = []
  for (const id of ids) {
    const todo = byId.get(id)
    if (!todo) continue
    byId.delete(id)
    ordered.push(todo)
  }
  for (const todo of todos) if (byId.has(todo.id)) ordered.push(todo)
  const now = Date.now()
  return ordered.map((todo, index) => (todo.order === index ? todo : { ...todo, order: index, updatedAt: now }))
}

/**
 * Move one to-do to a neighbour's position, the shape the panel's drag uses.
 * `placement` says which side of the target the dragged item lands on.
 */
export function moveTodo(todos: readonly TodoItem[], sourceId: string, targetId: string, placement: 'before' | 'after'): TodoItem[] {
  const ids = sortTodos(todos).map((todo) => todo.id)
  if (sourceId === targetId || !ids.includes(sourceId) || !ids.includes(targetId)) return [...todos]
  const remaining = ids.filter((id) => id !== sourceId)
  remaining.splice(remaining.indexOf(targetId) + (placement === 'after' ? 1 : 0), 0, sourceId)
  return renumberTodos(todos, remaining)
}

/**
 * The rows a list shows: the open to-dos, then the done ones only when the user
 * asked to see them. A pure function so the panel's fold cannot drift from what
 * the button promises.
 */
export function visibleTodos(todos: readonly TodoItem[], showDone: boolean): TodoItem[] {
  const sorted = sortTodos(todos)
  return showDone ? sorted : sorted.filter((todo) => !todo.done)
}

/** How many of a to-do's subtasks are done, for the row's "2/5" badge. */
export function subtaskProgress(todo: TodoItem): { done: number; total: number } {
  return {
    done: todo.subtasks.filter((subtask) => subtask.done).length,
    total: todo.subtasks.length,
  }
}

/**
 * The badge a collapsed row shows: the subtask count, and whether the to-do has
 * a note worth opening.
 */
export function todoSummary(todo: TodoItem): { done: number; total: number; hasNote: boolean } {
  return { ...subtaskProgress(todo), hasNote: todo.note.trim().length > 0 }
}

/**
 * A stored list made usable: unknown shapes dropped, fields coerced, subtask
 * ids synthesized when missing, and positions renumbered. A file written by an
 * older build (or edited by hand) must never stop the panel from opening.
 */
export function normalizeStoredTodos(value: unknown): TodoItem[] {
  if (!Array.isArray(value)) return []
  const items: TodoItem[] = []
  for (const raw of value) {
    if (!isRecord(raw)) continue
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id : null
    const title = typeof raw.title === 'string' ? raw.title.trim() : ''
    if (!id || !title) continue
    const createdAt = typeof raw.createdAt === 'number' ? raw.createdAt : Date.now()
    const done = raw.done === true
    items.push({
      id,
      title: title.slice(0, MAX_TODO_TITLE_LENGTH),
      done,
      note: typeof raw.note === 'string' ? normalizeTodoNote(raw.note) : '',
      subtasks: normalizeStoredSubTasks(raw.subtasks),
      order: typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : items.length,
      createdAt,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : createdAt,
      completedAt: done && typeof raw.completedAt === 'number' ? raw.completedAt : null,
    })
  }
  return renumberTodos(items, items.map((todo) => todo.id))
}

function normalizeStoredSubTasks(value: unknown): SubTask[] {
  if (!Array.isArray(value)) return []
  const subtasks: SubTask[] = []
  for (const raw of value) {
    if (!isRecord(raw)) continue
    const title = typeof raw.title === 'string' ? normalizeSubTaskTitle(raw.title) : null
    if (!title) continue
    subtasks.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : `sub-${subtasks.length}-${title.length}`,
      title,
      done: raw.done === true,
    })
    if (subtasks.length >= MAX_SUBTASKS_PER_TODO) break
  }
  return subtasks
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}