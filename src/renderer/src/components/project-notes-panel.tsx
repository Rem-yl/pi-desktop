import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { clsx } from 'clsx'
import { FilePlus2, Loader2, PanelLeftClose, PanelLeftOpen, Pencil, RotateCcw, Save as SaveIcon, Trash2, X, Check, AlertCircle, ChevronDown, FolderOpen } from 'lucide-react'
import { useAppStore } from '../store'
import { CodeEditor } from './code-editor'
import { SessionNameInput } from './session-name-input'
import { noteFileNameFromTitle, noteFileNameProblem } from '../../../shared/project-notes'
import { clampProjectNotesListWidth, resolveProjectNotesListWidth } from '../../../shared/project-notes-list-width'
import { ResizeHandle } from './resize-handle'
import type { ProjectNoteEntry, Workspace } from '../../../shared/ipc-contracts'
import { formatIpcError } from '../utils/ipc-error'
import { isImeComposing } from '../utils/ime-composing'
import { claimEscape } from '../utils/escape-key'

/**
 * Right-side Project Notes panel: the active workspace's Markdown notes, kept
 * outside the repository under `<GUI data dir>/projects/<project path>/`.
 * A file list on the left, an editor on the right. Nothing is written until the
 * user presses Save — auto-saving was removed because it fought undo, writing
 * back text the user had just reverted.
 */
export function ProjectNotesPanel({ onClose }: { onClose: () => void }): React.JSX.Element {
  const activeWorkspace = useAppStore((state) => state.activeWorkspace)
  const chosenId = useAppStore((state) => state.projectNotesWorkspaceId)
  const workspaces = useAppStore((state) => state.workspaces)
  // A picked project wins; otherwise the panel follows the active workspace. A
  // pick that no longer exists (its project was removed) falls back rather than
  // showing an empty panel with no way back.
  const shown = (chosenId ? workspaces.find((workspace) => workspace.id === chosenId) : null) ?? activeWorkspace
  // Keyed by workspace: each project gets its own list, selection and buffer.
  return (
    <ProjectNotesView
      key={shown?.id ?? ''}
      workspaceId={shown?.id ?? null}
      workspaceName={shown?.name ?? ''}
      workspaces={workspaces}
      onClose={onClose}
    />
  )
}

/** Shown after a save, so the user knows the write happened. */
const SAVED_NOTICE_MS = 1500

function ProjectNotesView({
  workspaceId,
  workspaceName,
  workspaces,
  onClose,
}: {
  workspaceId: string | null
  workspaceName: string
  workspaces: Workspace[]
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [notes, setNotes] = useState<ProjectNoteEntry[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [buffer, setBuffer] = useState('')
  const [savedBuffer, setSavedBuffer] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState(false)
  const [creating, setCreating] = useState(false)
  // The new note's title while the field is open. Kept here rather than inside
  // SessionNameInput because that field commits on blur: clicking anywhere else
  // (including the panel's own empty space) closed it before, which read as
  // "the New note button does nothing".
  const [newNoteTitle, setNewNoteTitle] = useState('')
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

  // Nothing is written until the user presses Save. Auto-saving was removed
  // because it fought undo: reverting an edit with Ctrl+Z left the buffer
  // matching what the user wanted, but a pending debounced write still carried
  // the text they had just undone to disk.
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

  /** Write the buffer to disk. Only the Save button and a note switch call this. */
  const saveNow = useCallback(async (name: string, content: string): Promise<boolean> => {
    if (!workspaceId) return false
    setSaving(true)
    try {
      const entry = await window.piDesktop.projectNotes.write(workspaceId, name, content)
      setNotes((list) => list.map((note) => (note.name === entry.name ? entry : note)))
      setError(null)
      return true
    } catch (err) {
      setError(formatIpcError(err))
      return false
    } finally {
      setSaving(false)
    }
  }, [workspaceId])

  /** The Save button: write the buffer, then record it as the saved text. */
  const handleSave = useCallback(async (): Promise<void> => {
    if (selected === null) return
    const saved = await saveNow(selected, buffer)
    if (!saved) return
    setSavedBuffer(buffer)
    setSavedNotice(true)
    window.setTimeout(() => setSavedNotice(false), SAVED_NOTICE_MS)
  }, [selected, buffer, saveNow])

  /**
   * The Revert button: throw away the buffer and show what is on disk. This is
   * the safe way out of an edit the user does not want, which auto-saving made
   * impossible.
   */
  const handleRevert = useCallback(async (): Promise<void> => {
    if (!workspaceId || selected === null) return
    setError(null)
    try {
      const text = await window.piDesktop.projectNotes.read(workspaceId, selected)
      setBuffer(text)
      setSavedBuffer(text)
    } catch (err) {
      setError(formatIpcError(err))
    }
  }, [workspaceId, selected])

  /**
   * Leave the current note. Unsaved text is not written, so the user is asked
   * rather than losing an edit silently; a decline keeps them where they are.
   */
  const leaveCurrentNote = useCallback(async (): Promise<boolean> => {
    if (!dirty || selected === null) return true
    return useAppStore.getState().requestConfirm({
      title: t('projectNotes.discard.title'),
      message: t('projectNotes.discard.message', { name: selected }),
      confirmLabel: t('projectNotes.discard.confirm'),
      danger: true,
    })
  }, [dirty, selected, t])

  /**
   * Show one note. `alreadyLeft` says the caller already handled the note being
   * left — creating one asks first and then opens the new note, and asking a
   * second time here would put two dialogs behind one click (and, if the second
   * is declined, leave the new note created but not shown).
   */
  const openNote = useCallback(async (name: string, alreadyLeft = false): Promise<void> => {
    if (!workspaceId) return
    // Switching notes with an unsaved edit asks first; a decline stays put.
    if (!alreadyLeft && !(await leaveCurrentNote())) return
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
  }, [workspaceId, leaveCurrentNote])

  const createNote = useCallback(async (title: string): Promise<void> => {
    if (!workspaceId) return
    const name = noteFileNameFromTitle(title)
    if (!name) {
      setError(t('projectNotes.errors.invalidName'))
      return
    }
    if (!(await leaveCurrentNote())) {
      // Declined: keep the title field open so the user can cancel it on
      // purpose rather than being dropped back to a panel that looks inert.
      return
    }
    try {
      const entry = await window.piDesktop.projectNotes.create(workspaceId, title)
      setNotes((list) => [...list, entry].sort((a, b) => a.name.localeCompare(b.name)))
      setCreating(false)
      setNewNoteTitle('')
      await openNote(entry.name, true)
    } catch (err) {
      setError(formatIpcError(err))
    }
  }, [workspaceId, leaveCurrentNote, openNote, t])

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
    try {
      const entry = await window.piDesktop.projectNotes.rename(workspaceId, from, nextName)
      setNotes((list) => list.map((note) => (note.name === from ? entry : note)).sort((a, b) => a.name.localeCompare(b.name)))
      if (selected === from) setSelected(entry.name)
      setRenaming(null)
      setError(null)
    } catch (err) {
      setError(formatIpcError(err))
    }
  }, [workspaceId, selected, t])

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

  const close = useCallback(async (): Promise<void> => {
    if (!(await leaveCurrentNote())) return
    onClose()
  }, [leaveCurrentNote, onClose])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <ProjectPicker
          workspaces={workspaces}
          workspaceId={workspaceId}
          workspaceName={workspaceName}
          onPick={(id) => useAppStore.getState().setProjectNotesWorkspace(id)}
        />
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
            onClick={() => {
              setCreating(true)
              setNewNoteTitle('')
            }}
            disabled={!workspaceId}
            className="flex h-6 w-6 items-center justify-center rounded text-faint transition-colors hover:text-muted disabled:opacity-40"
            title={t('projectNotes.newNote')}
            aria-label={t('projectNotes.newNote')}
          >
            <FilePlus2 size={13} />
          </button>
          <button
            type="button"
            onClick={() => void close()}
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
              <div className="flex items-center gap-1 px-2 py-1">
                <input
                  type="text"
                  autoFocus
                  value={newNoteTitle}
                  onChange={(event) => setNewNoteTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (isImeComposing(event.nativeEvent)) return
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void createNote(newNoteTitle)
                    } else if (claimEscape(event.nativeEvent)) {
                      event.preventDefault()
                      setCreating(false)
                      setNewNoteTitle('')
                    }
                  }}
                  placeholder={t('projectNotes.newNotePlaceholder')}
                  className="min-w-0 flex-1 rounded border border-border-strong bg-card px-1.5 py-0.5 text-xs text-primary placeholder:text-faint focus:border-focus focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void createNote(newNoteTitle)}
                  disabled={!newNoteTitle.trim()}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-faint transition-colors hover:text-muted disabled:opacity-40"
                  title={t('projectNotes.createConfirm')}
                  aria-label={t('projectNotes.createConfirm')}
                >
                  <Check size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false)
                    setNewNoteTitle('')
                  }}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-faint transition-colors hover:text-muted"
                  title={t('common.cancel')}
                  aria-label={t('common.cancel')}
                >
                  <X size={12} />
                </button>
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
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-muted">{selected}</span>
                  <span className={clsx('shrink-0', dirty ? 'text-warning' : 'text-faint')}>
                    {savedNotice ? (
                      <span className="flex items-center gap-1 text-success"><Check size={11} />{t('projectNotes.saved')}</span>
                    ) : dirty ? t('projectNotes.unsaved') : t('projectNotes.saved')}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleRevert()}
                    disabled={!dirty}
                    className="flex h-6 w-6 items-center justify-center rounded text-dim transition-colors hover:text-secondary disabled:cursor-not-allowed disabled:opacity-40"
                    title={t('projectNotes.revertTitle')}
                    aria-label={t('projectNotes.revertTitle')}
                  >
                    <RotateCcw size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={!dirty || saving}
                    className="flex h-6 w-6 items-center justify-center rounded text-dim transition-colors hover:text-secondary disabled:cursor-not-allowed disabled:opacity-40"
                    title={t('projectNotes.saveTitle')}
                    aria-label={t('projectNotes.saveTitle')}
                  >
                    <SaveIcon size={12} />
                  </button>
                </div>
              </div>
              <div className="min-h-0 flex-1">
                <CodeEditor
                  filePath={selected}
                  value={buffer}
                  savedValue={savedBuffer}
                  readOnly={false}
                  // Notes live outside the repository: there is no Git diff to show.
                  trackGitChanges={false}
                  onChange={setBuffer}
                  onSave={dirty && !saving ? () => void handleSave() : undefined}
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
/**
 * The panel's title, doubling as the project picker: it names the project whose
 * notes are shown and opens a list of the others. Picking one changes only this
 * panel — the active workspace (chat, terminal, files) stays where it is
 * (`setProjectNotesWorkspace`). The first row goes back to following the active
 * workspace, so a pick never becomes a trap.
 */
function ProjectPicker({
  workspaces,
  workspaceId,
  workspaceName,
  onPick,
}: {
  workspaces: Workspace[]
  workspaceId: string | null
  workspaceName: string
  /** null: follow the active workspace again. */
  onPick: (workspaceId: string | null) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const activeWorkspaceId = useAppStore((state) => state.activeWorkspace?.id ?? null)
  const followsActive = workspaceId !== null && workspaceId === activeWorkspaceId

  // A click anywhere else, or Escape, closes the list: it is a popover, not a
  // modal, and the panel around it stays usable.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node | null)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const choose = (id: string | null): void => {
    onPick(id)
    setOpen(false)
  }

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={t('projectNotes.switchProject')}
        className="flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-xs text-secondary transition-colors hover:bg-surface-hover"
      >
        <span className="shrink-0">{t('projectNotes.title')}</span>
        {workspaceName ? <span className="truncate text-faint"> · {workspaceName}</span> : null}
        <ChevronDown size={12} className="shrink-0 text-faint" />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={t('projectNotes.switchProject')}
          className="absolute left-0 top-full z-30 mt-1 max-h-72 w-56 overflow-y-auto rounded-md border border-border-strong bg-card py-1 shadow-lg"
        >
          <button
            type="button"
            role="option"
            aria-selected={followsActive}
            onClick={() => choose(null)}
            className={clsx(
              'flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs transition-colors',
              followsActive ? 'text-primary' : 'text-muted hover:bg-surface-hover hover:text-primary'
            )}
          >
            <FolderOpen size={12} className="shrink-0 text-dim" />
            <span className="min-w-0 flex-1 truncate">{t('projectNotes.followActiveProject')}</span>
            {followsActive ? <Check size={11} className="shrink-0 text-accent" /> : null}
          </button>
          <div className="my-1 border-t border-border" />
          {workspaces.length === 0 ? (
            <p className="px-2 py-1.5 text-[11px] text-dim">{t('projectNotes.noProjects')}</p>
          ) : (
            workspaces.map((workspace) => {
              const current = workspace.id === workspaceId
              return (
                <button
                  key={workspace.id}
                  type="button"
                  role="option"
                  aria-selected={current}
                  onClick={() => choose(workspace.id)}
                  className={clsx(
                    'flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs transition-colors',
                    current ? 'text-primary' : 'text-muted hover:bg-surface-hover hover:text-primary'
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
                  {current ? <Check size={11} className="shrink-0 text-accent" /> : null}
                </button>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}
