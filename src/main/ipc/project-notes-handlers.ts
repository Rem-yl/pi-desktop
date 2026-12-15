import { ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../shared/ipc-contracts'
import { ProjectNotesManager } from '../project-notes-manager'
import { assertTrustedSender, isString } from './validation'
import type { IpcContext } from './context'

/**
 * Project notes: Markdown files of one workspace, kept outside the repository
 * under the GUI data directory. Every request names a workspace and main
 * derives its notes folder from that workspace's path, so a renderer never
 * supplies a path of its own.
 */
export function registerProjectNotesHandlers(ctx: IpcContext): void {
  const { workspaceManager } = ctx
  const notes = new ProjectNotesManager()

  /** The project path of the named workspace; refuses an unknown id. */
  function projectPath(workspaceId: unknown): string {
    if (!isString(workspaceId)) throw new Error('workspaceId must be a string')
    const workspace = workspaceManager.getWorkspaces().find((item) => item.id === workspaceId)
    if (!workspace) throw new Error('Unknown notes workspace')
    return workspace.path
  }

  function name(value: unknown, label: string): string {
    if (!isString(value)) throw new Error(`${label} must be a string`)
    return value
  }

  ipcMain.handle(IPC_CHANNELS.PROJECT_NOTES_LIST, async (_event, workspaceId: unknown) => {
    return notes.list(projectPath(workspaceId))
  })

  ipcMain.handle(IPC_CHANNELS.PROJECT_NOTES_READ, async (_event, workspaceId: unknown, file: unknown) => {
    return notes.read(projectPath(workspaceId), name(file, 'file'))
  })

  ipcMain.handle(IPC_CHANNELS.PROJECT_NOTES_WRITE, async (event, workspaceId: unknown, file: unknown, content: unknown) => {
    assertTrustedSender(event)
    if (!isString(content)) throw new Error('content must be a string')
    return notes.write(projectPath(workspaceId), name(file, 'file'), content)
  })

  ipcMain.handle(IPC_CHANNELS.PROJECT_NOTES_CREATE, async (event, workspaceId: unknown, title: unknown) => {
    assertTrustedSender(event)
    return notes.create(projectPath(workspaceId), name(title, 'title'))
  })

  ipcMain.handle(IPC_CHANNELS.PROJECT_NOTES_RENAME, async (event, workspaceId: unknown, file: unknown, nextName: unknown) => {
    assertTrustedSender(event)
    return notes.rename(projectPath(workspaceId), name(file, 'file'), name(nextName, 'nextName'))
  })

  ipcMain.handle(IPC_CHANNELS.PROJECT_NOTES_REMOVE, async (event, workspaceId: unknown, file: unknown) => {
    assertTrustedSender(event)
    await notes.remove(projectPath(workspaceId), name(file, 'file'))
  })
}