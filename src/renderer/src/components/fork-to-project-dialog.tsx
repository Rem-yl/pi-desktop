import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { clsx } from 'clsx'
import { AlertCircle, FolderInput } from 'lucide-react'
import { useAppStore } from '../store'
import { agentEngineLabel } from '../../../shared/agent-engine-label'
import { formatIpcError } from '../utils/ipc-error'
import { pathsEqual } from '../../../shared/path-compare'

/**
 * Picks the project a session is forked into. The copy is a new session in that
 * project, seeded with this session's history; the original is untouched
 * (`session:fork-to-project`, the engine's `--fork`). Only a project running the
 * session's own engine can open the copy, so the others are shown disabled with
 * the reason rather than hidden — the user should see why a project is missing.
 */
export function ForkToProjectDialog(): React.JSX.Element | null {
  const { t } = useTranslation()
  const target = useAppStore((state) => state.forkToProjectTarget)
  const workspaces = useAppStore((state) => state.workspaces)
  const piEngine = useAppStore((state) => state.piEngine)
  const setTarget = useAppStore((state) => state.setForkToProjectTarget)
  const titleId = useId()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const candidates = useMemo(() => {
    if (!target) return []
    return workspaces
      // The project the session already belongs to is not a fork, it is a copy
      // of itself in the same place.
      .filter((workspace) => !pathsEqual(workspace.path, target.currentProjectPath))
      .map((workspace) => ({
        workspace,
        // The engine that runs a project is the app's engine: a fork carries the
        // file into the store its engine owns.
        allowed: target.engine === null || target.engine === piEngine,
      }))
  }, [target, workspaces, piEngine])

  if (!target) return null

  const close = (): void => {
    if (busyId) return
    setTarget(null)
    setError(null)
  }

  const fork = async (workspaceId: string): Promise<void> => {
    setBusyId(workspaceId)
    setError(null)
    try {
      const result = await window.piDesktop.session.forkToProject(target.sessionPath, workspaceId)
      // Switch to the project that now holds the copy, then show its runtime, so
      // the user lands in the conversation they asked for. `awaitingSession`
      // keeps the switch from opening the project's last session: the forked one
      // is what we are about to activate.
      const switched = await useAppStore.getState().activateWorkspace(result.workspaceId, { awaitingSession: true })
      if (switched) {
        useAppStore.getState().handleSessionRuntime(result.runtime)
        useAppStore.getState().setCurrentView('chat')
      }
      setTarget(null)
    } catch (err) {
      setError(formatIpcError(err))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-[10vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
      role="presentation"
    >
      <section
        className="flex max-h-[70vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border-strong bg-surface shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3">
          <FolderInput size={15} className="shrink-0 text-dim" />
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-sm font-medium text-primary">
            {t('forkToProject.title')}
          </h2>
        </div>

        <div className="shrink-0 border-b border-border px-4 py-2">
          <p className="truncate text-xs text-muted" title={target.title}>{target.title}</p>
          <p className="mt-1 text-[11px] text-dim">{t('forkToProject.description')}</p>
        </div>

        {error && (
          <div className="flex shrink-0 items-start gap-1.5 border-b border-border px-4 py-2 text-[11px] text-error">
            <AlertCircle size={12} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{error}</span>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {candidates.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-dim">{t('forkToProject.noProjects')}</p>
          ) : (
            candidates.map(({ workspace, allowed }) => (
              <button
                key={workspace.id}
                type="button"
                onClick={() => void fork(workspace.id)}
                disabled={!allowed || busyId !== null}
                className={clsx(
                  'flex w-full items-start gap-2 px-4 py-2 text-left transition-colors',
                  allowed && busyId === null
                    ? 'hover:bg-surface-hover'
                    : 'cursor-not-allowed opacity-50'
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs text-primary">{workspace.name}</div>
                  <div className="truncate text-[11px] text-dim" title={workspace.path}>{workspace.path}</div>
                  {!allowed && (
                    <div className="mt-0.5 text-[11px] text-warning">
                      {t('forkToProject.engineMismatch', {
                        source: target.engine ? agentEngineLabel(target.engine) : '',
                        target: agentEngineLabel(piEngine),
                      })}
                    </div>
                  )}
                </div>
                {busyId === workspace.id && (
                  <span className="shrink-0 text-[11px] text-dim">{t('forkToProject.forking')}</span>
                )}
              </button>
            ))
          )}
        </div>

        <div className="flex shrink-0 justify-end border-t border-border px-4 py-2">
          <button
            type="button"
            onClick={close}
            disabled={busyId !== null}
            className="rounded-md border border-border-strong px-3 py-1.5 text-xs text-muted transition-colors hover:bg-surface-hover disabled:opacity-40"
          >
            {t('common.cancel')}
          </button>
        </div>
      </section>
    </div>
  )
}