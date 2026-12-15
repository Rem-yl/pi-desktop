import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { clsx } from 'clsx'
import { FilePlus2, Loader2, PanelLeftClose, PanelLeftOpen, Pencil, Trash2, X, Check, AlertCircle } from 'lucide-react'
import { useAppStore } from '../store'
import { CodeEditor } from './code-editor'
import { SessionNameInput } from './session-name-input'
import { noteFileNameFromTitle, noteFileNameProblem } from '../../../shared/project-notes'
import { clampProjectNotesListWidth, resolveProjectNotesListWidth } from '../../../shared/project-notes-list-width'
import { ResizeHandle } from './resize-handle'
import type { ProjectNoteEntry } from '../../../shared/ipc-contracts'
import { formatIpcError } from '../utils/ipc-error'

/**
 * Right-side Project Notes panel: the active workspace's Markdown notes, kept
 * outside the repository under `<GUI data dir>/projects/<project path>/`.
 * A file list on the left, an editor on the right; saves are debounced and
 * flush when the selection changes or the panel closes.
 */
export function ProjectNotesPanel({ onClose }: { onClose: () => void }): React.JSX.Element {
  const workspace = useAppStore((state) => state.activeWorkspace)
  // Keyed by workspace: each project gets its own list, selection and buffer.
  return (
    <ProjectNotesView
      key={workspace?.id ?? ''}
      workspaceId={workspace?.id ?? null}
      workspaceName={workspace?.name ?? ''}
      onClose={onClose}
    />
  )
}

/** How long typing settles before the note is written. */
const AUTOSAVE_DELAY_MS = 700
/** Shown after a save, so the user knows the write happened. */
const SAVED_NOTICE_MS = 1500

function ProjectNotesView({
  workspaceId,
  workspaceName,
  onClose,
}: {
  workspaceId: string | null
  workspaceName: string
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [notes, setNotes] = useState<ProjectNoteEntry[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [buffer, setBuffer] = useState('')
  const [savedBuffer, setSavedBuffer] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState(false)
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)

  const savedListWidth = useAppStore((state) => state.settings?.projectNotesListWidth)
  const listHidden = useAppStore((state) => state.settings?.projectNotesListHidden ?? false)
  const saveProjectNotesListWidth = useAppStore((state) => state.saveProjectNotesListWidth)
  const setProjectNotesListHidden = useAppStore((state) => state.setProjectNotesListHidden)
  // The width being dragged; null means "follow the saved setting".
  const [draggedListWidth, setDraggedListWidth] = useState<number | null>(null)
  const listWidth = resolveProjectNotesListWidth(draggedListWidth, savedListWidth)
  // Mirrors the width being dragged for onResizeEnd, which runs on a stale
  // render's closure and cannot read the state it just set.
  const listWidthRef = useRef(listWidth)
  listWidthRef.current = listWidth

  // The save timer and the last text queued for it, so a flush can tell
  // whether anything is actually unsaved.
  const saveTimer = useRef<number | undefined>(undefined)
  const pendingRef = useRef<{ name: string; content: string } | null>(null)

  const dirty = selected !== null && buffer !== savedBuffer

  const refresh = useCallback(async (): Promise<void> => {
    if (!workspaceId) return
    setLoading(true)
    try {
      const list = await window.piDesktop.projectNotes.list(workspaceId)
      setNotes(list)
      setError(null)
    } catch (err) {
      setError(formatIpcError(err))
    } finally {
      setLoading(false)
    }
  }, [workspaceId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  /** Write whatever is queued, right now. Errors land in the panel's error line. */
  const flush = useCallback(async (): Promise<void> => {
    window.clearTimeout(saveTimer.current)
    const pending = pendingRef.current
    pendingRef.current = null
    if (!pending || !workspaceId) return
    try {
      const entry = await window.piDesktop.projectNotes.write(workspaceId, pending.name, pending.content)
      setSavedBuffer(pending.content)
      setNotes((list) => list.map((note) => (note.name === entry.name ? entry : note)))
      setError(null)
      setSavedNotice(true)
      window.setTimeout(() => setSavedNotice(false), SAVED_NOTICE_MS)
    } catch (err) {
      setError(formatIpcError(err))
    }
  }, [workspaceId])

  // Queue a write as the user types; it lands after a pause in typing.
  const queueSave = useCallback((name: string, content: string): void => {
    pendingRef.current = { name, content }
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => { void flush() }, AUTOSAVE_DELAY_MS)
  }, [flush])

  const openNote = useCallback(async (name: string): Promise<void> => {
    if (!workspaceId) return
    // Switching notes must not lose the one being left.
    await flush()
    setSelected(name)
    setError(null)
    try {
      const text = await window.piDesktop.projectNotes.read(workspaceId, name)
      setBuffer(text)
      setSavedBuffer(text)
    } catch (err) {
      setError(formatIpcError(err))
      setBuffer('')
      setSavedBuffer('')
    }
  }, [workspaceId, flush])

  // Leaving the panel persists the buffer; the timer alone could lose it.
  useEffect(() => () => { void flush() }, [flush])

  const createNote = useCallback(async (title: string): Promise<void> => {
    if (!workspaceId) return
    const name = noteFileNameFromTitle(title)
    if (!name) {
      setError(t('projectNotes.errors.invalidName'))
      return
    }
    await flush()
    try {
      const entry = await window.piDesktop.projectNotes.create(workspaceId, title)
      setNotes((list) => [...list, entry].sort((a, b) => a.name.localeCompare(b.name)))
      setCreating(false)
      await openNote(entry.name)
    } catch (err) {
      setError(formatIpcError(err))
    }
  }, [workspaceId, flush, openNote, t])

  const renameNote = useCallback(async (from: string, nextTitle: string): Promise<void> => {
    if (!workspaceId) return
    const nextName = noteFileNameFromTitle(nextTitle)
    if (!nextName) {
      setError(t('projectNotes.errors.invalidName'))
      return
    }
    if (noteFileNameProblem(nextName) !== null) {
      setError(t('projectNotes.errors.invalidName'))
      return
    }
    await flush()
    try {
      const entry = await window.piDesktop.projectNotes.rename(workspaceId, from, nextName)
      setNotes((list) => list.map((note) => (note.name === from ? entry : note)).sort((a, b) => a.name.localeCompare(b.name)))
      if (selected === from) setSelected(entry.name)
      setRenaming(null)
      setError(null)
    } catch (err) {
      setError(formatIpcError(err))
    }
  }, [workspaceId, flush, selected, t])

  const removeNote = useCallback(async (name: string): Promise<void> => {
    if (!workspaceId) return
    const confirmed = await useAppStore.getState().requestConfirm({
      title: t('projectNotes.delete.title'),
      message: t('projectNotes.delete.message', { name }),
      confirmLabel: t('common.delete'),
      danger: true,
    })
    if (!confirmed) return
    try {
      await window.piDesktop.projectNotes.remove(workspaceId, name)
      setNotes((list) => list.filter((note) => note.name !== name))
      if (selected === name) {
        setSelected(null)
        setBuffer('')
        setSavedBuffer('')
      }
      setError(null)
    } catch (err) {
      setError(formatIpcError(err))
    }
  }, [workspaceId, selected, t])

  const close = useCallback((): void => {
    void flush()
    onClose()
  }, [flush, onClose])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <span className="truncate text-xs font-medium text-secondary">
          {t('projectNotes.title')}
          {workspaceName ? <span className="text-faint"> · {workspaceName}</span> : null}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void setProjectNotesListHidden(!listHidden)}
            className="flex h-6 w-6 items-center justify-center rounded text-faint transition-colors hover:text-muted"
            title={listHidden ? t('projectNotes.showList') : t('projectNotes.hideList')}
            aria-label={listHidden ? t('projectNotes.showList') : t('projectNotes.hideList')}
            aria-pressed={!listHidden}
          >
            {listHidden ? <PanelLeftOpen size={13} /> : <PanelLeftClose size={13} />}
          </button>
          <button
            type="button"
            onClick={() => setCreating(true)}
            disabled={!workspaceId}
            className="flex h-6 w-6 items-center justify-center rounded text-faint transition-colors hover:text-muted disabled:opacity-40"
            title={t('projectNotes.newNote')}
            aria-label={t('projectNotes.newNote')}
          >
            <FilePlus2 size={13} />
          </button>
          <button
            type="button"
            onClick={close}
            className="flex h-6 w-6 items-center justify-center rounded text-faint hover:text-muted"
            title={t('projectNotes.close')}
            aria-label={t('projectNotes.close')}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {error && (
        <div className="flex shrink-0 items-start gap-1.5 border-b border-border px-3 py-1.5 text-[11px] text-error">
          <AlertCircle size={12} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {!listHidden && (
          <div
            className="flex shrink-0 flex-col overflow-hidden"
            style={{ width: listWidth }}
          >
          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {creating && (
              <div className="px-2 py-1">
                <SessionNameInput
                  initialName=""
                  placeholder={t('projectNotes.newNotePlaceholder')}
                  className="w-full px-1.5 py-0.5 text-xs"
                  onDone={(title) => {
                    if (title === null) {
                      setCreating(false)
                      return
                    }
                    void createNote(title)
                  }}
                />
              </div>
            )}
            {notes.length === 0 && !creating ? (
              <p className="px-3 py-6 text-center text-[11px] text-dim">
                {loading ? <Loader2 size={12} className="mx-auto animate-spin" /> : t('projectNotes.empty')}
              </p>
            ) : (
              notes.map((note) => (
                <NoteRow
                  key={note.name}
                  name={note.name}
                  active={selected === note.name}
                  renaming={renaming === note.name}
                  onOpen={() => void openNote(note.name)}
                  onRenameStart={() => setRenaming(note.name)}
                  onRenameDone={(title) => {
                    if (title === null) {
                      setRenaming(null)
                      return
                    }
                    void renameNote(note.name, title)
                  }}
                  onRemove={() => void removeNote(note.name)}
                />
              ))
            )}
          </div>
          </div>
        )}

        {!listHidden && (
          <ResizeHandle
            axis="x"
            onResize={(delta) => {
              // The handle sits on the list's right edge, so dragging right grows
              // it. The delta is incremental, so it must be added to the latest
              // width: the drag's mousemove closure holds the render from
              // mousedown, where a plain `listWidth` would still be the old one.
              setDraggedListWidth((current) => clampProjectNotesListWidth((current ?? listWidthRef.current) + delta))
            }}
            onResizeEnd={() => {
              // Keep the dragged width on screen until the save returns: the
              // store then holds the same value, so dropping the drag state here
              // cannot flash back to the old width.
              const finalWidth = listWidthRef.current
              void saveProjectNotesListWidth(finalWidth).finally(() => {
                setDraggedListWidth((current) => (current === finalWidth ? null : current))
              })
            }}
          />
        )}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {selected ? (
            <>
              <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border px-3 text-[11px]">
                <span className="truncate text-muted">{selected}</span>
                <span className={clsx('shrink-0', dirty ? 'text-warning' : 'text-faint')}>
                  {savedNotice ? (
                    <span className="flex items-center gap-1 text-success"><Check size={11} />{t('projectNotes.saved')}</span>
                  ) : dirty ? t('projectNotes.unsaved') : t('projectNotes.saved')}
                </span>
              </div>
              <div className="min-h-0 flex-1">
                <CodeEditor
                  filePath={selected}
                  value={buffer}
                  savedValue={savedBuffer}
                  readOnly={false}
                  // Notes live outside the repository: there is no Git diff to show.
                  trackGitChanges={false}
                  onChange={(text) => {
                    setBuffer(text)
                    if (selected) queueSave(selected, text)
                  }}
                />
              </div>
            </>
          ) : (
            <p className="flex flex-1 items-center justify-center px-6 text-center text-xs text-dim">
              {t('projectNotes.selectHint')}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

/** One note row: click opens it, double-click renames, the trash removes it. */
function NoteRow({
  name,
  active,
  renaming,
  onOpen,
  onRenameStart,
  onRenameDone,
  onRemove,
}: {
  name: string
  active: boolean
  renaming: boolean
  onOpen: () => void
  onRenameStart: () => void
  onRenameDone: (title: string | null) => void
  onRemove: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  if (renaming) {
    return (
      <div className="px-2 py-1">
        <SessionNameInput
          initialName={name}
          className="w-full px-1.5 py-0.5 text-xs"
          onDone={onRenameDone}
        />
      </div>
    )
  }
  return (
    <div
      className={clsx(
        'group relative flex items-center rounded py-1 pl-2 pr-2 text-xs transition-colors',
        active ? 'bg-surface-hover text-primary' : 'text-muted hover:bg-highlight hover:text-secondary'
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        onDoubleClick={onRenameStart}
        className="min-w-0 flex-1 truncate text-left"
        title={name}
      >
        {name}
      </button>
      {/* The row stays usable at the list's narrowest width: the actions float
          over the end of the row on hover instead of taking their own space
          from the file name. */}
      <div className="absolute right-1 flex items-center gap-0.5 rounded bg-surface-hover px-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        <button
          type="button"
          onClick={onRenameStart}
          className="shrink-0 rounded p-0.5 text-faint hover:text-muted"
          title={t('projectNotes.rename')}
          aria-label={t('projectNotes.rename')}
        >
          <Pencil size={11} />
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="shrink-0 rounded p-0.5 text-faint hover:text-error"
          title={t('common.delete')}
          aria-label={t('common.delete')}
        >
          <Trash2 size={11} />
        </button>
      </div>
    </div>
  )
}