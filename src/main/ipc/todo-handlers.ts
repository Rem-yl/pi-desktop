import { ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../shared/ipc-contracts'
import { TodoListManager } from '../todo-list-manager'
import { MAX_TODO_NOTE_LENGTH, MAX_TODO_TITLE_LENGTH, MAX_SUBTASKS_PER_TODO, MAX_SUBTASK_TITLE_LENGTH } from '../../shared/todo-list'
import type { SubTaskInput, TodoInput, TodoUpdate } from '../../shared/todo-list'
import { assertTrustedSender, isObject, isString } from './validation'
import type { IpcContext } from './context'

/** A title sent by the panel; the manager trims and bounds it, this only types it. */
function boundedString(value: unknown, label: string, limit: number): string {
  if (!isString(value)) throw new Error(`${label} must be a string`)
  return value.slice(0, limit)
}

function parseTodoInput(value: unknown): TodoInput {
  if (!isObject(value)) throw new Error('todo must be an object')
  return {
    title: boundedString(value.title, 'todo.title', MAX_TODO_TITLE_LENGTH),
    note: value.note === undefined ? undefined : boundedString(value.note, 'todo.note', MAX_TODO_NOTE_LENGTH),
  }
}

function parseTodoUpdate(value: unknown): TodoUpdate {
  if (!isObject(value)) throw new Error('patch must be an object')
  const patch: TodoUpdate = {}
  if (value.title !== undefined) patch.title = boundedString(value.title, 'todo.title', MAX_TODO_TITLE_LENGTH)
  if (value.note !== undefined) patch.note = boundedString(value.note, 'todo.note', MAX_TODO_NOTE_LENGTH)
  if (value.done !== undefined) {
    if (typeof value.done !== 'boolean') throw new Error('todo.done must be a boolean')
    patch.done = value.done
  }
  return patch
}

function parseSubtasks(value: unknown): SubTaskInput[] {
  if (!Array.isArray(value)) throw new Error('subtasks must be an array')
  if (value.length > MAX_SUBTASKS_PER_TODO) throw new Error('too many subtasks')
  return value.map((raw) => {
    if (!isObject(raw)) throw new Error('subtask must be an object')
    const done = raw.done === undefined ? undefined : raw.done
    if (done !== undefined && typeof done !== 'boolean') throw new Error('subtask.done must be a boolean')
    return {
      id: raw.id === undefined ? undefined : boundedString(raw.id, 'subtask.id', 128),
      title: boundedString(raw.title, 'subtask.title', MAX_SUBTASK_TITLE_LENGTH),
      done,
    }
  })
}

/**
 * Project to-dos: one list per workspace, stored in a single JSON file in the
 * GUI data directory. Like project notes, every request names a workspace and
 * main derives the project path from it, so a renderer never supplies a path.
 */
export function registerTodoHandlers(ctx: IpcContext): void {
  const { workspaceManager } = ctx
  const todos = new TodoListManager()

  function projectPath(workspaceId: unknown): string {
    if (!isString(workspaceId)) throw new Error('workspaceId must be a string')
    const workspace = workspaceManager.getWorkspaces().find((item) => item.id === workspaceId)
    if (!workspace) throw new Error('Unknown todo workspace')
    return workspace.path
  }

  ipcMain.handle(IPC_CHANNELS.TODOS_LIST, async (_event, workspaceId: unknown) => {
    return todos.list(projectPath(workspaceId))
  })

  ipcMain.handle(IPC_CHANNELS.TODOS_CREATE, async (event, workspaceId: unknown, input: unknown) => {
    assertTrustedSender(event)
    return todos.create(projectPath(workspaceId), parseTodoInput(input))
  })

  ipcMain.handle(IPC_CHANNELS.TODOS_UPDATE, async (event, workspaceId: unknown, id: unknown, patch: unknown) => {
    assertTrustedSender(event)
    if (!isString(id)) throw new Error('id must be a string')
    return todos.update(projectPath(workspaceId), id, parseTodoUpdate(patch))
  })

  ipcMain.handle(IPC_CHANNELS.TODOS_REMOVE, async (event, workspaceId: unknown, id: unknown) => {
    assertTrustedSender(event)
    if (!isString(id)) throw new Error('id must be a string')
    await todos.remove(projectPath(workspaceId), id)
  })

  ipcMain.handle(IPC_CHANNELS.TODOS_MOVE, async (event, workspaceId: unknown, id: unknown, targetId: unknown, placement: unknown) => {
    assertTrustedSender(event)
    if (!isString(id) || !isString(targetId)) throw new Error('id and targetId must be strings')
    if (placement !== 'before' && placement !== 'after') throw new Error('placement must be before or after')
    return todos.move(projectPath(workspaceId), id, targetId, placement)
  })

  ipcMain.handle(IPC_CHANNELS.TODOS_SET_SUBTASKS, async (event, workspaceId: unknown, id: unknown, subtasks: unknown) => {
    assertTrustedSender(event)
    if (!isString(id)) throw new Error('id must be a string')
    return todos.setSubtasks(projectPath(workspaceId), id, parseSubtasks(subtasks))
  })
}