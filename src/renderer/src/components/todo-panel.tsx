import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { clsx } from 'clsx'
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Plus,
  RotateCcw,
  Save as SaveIcon,
  Trash2,
  X,
} from 'lucide-react'
import { useAppStore } from '../store'
import { CodeEditor } from './code-editor'
import {
  MAX_SUBTASK_TITLE_LENGTH,
  MAX_TODO_TITLE_LENGTH,
  moveTodo,
  normalizeTodoNote,
  normalizeTodoTitle,
  sortTodos,
  todoSummary,
  visibleTodos,
  type SubTaskInput,
  type TodoItem,
} from '../../../shared/todo-list'
import { formatIpcError } from '../utils/ipc-error'

/** Shown after a save, so the user knows the write happened. */
const SAVED_NOTICE_MS = 1200

/**
 * Right-side To-do panel: this project's list. Each to-do has a title, a
 * Markdown note edited in a real editor, and a checklist of subtasks. Nothing
 * is written while typing — Save and Revert work the way the project notes
 * panel and the file preview do, because auto-saving fought undo.
 */
export function TodoPanel({ onClose }: { onClose: () => void }): React.JSX.Element {
  const activeWorkspace = useAppStore((state) => state.activeWorkspace)
  const workspaces = useAppStore((state) => state.workspaces)
  const [projectId, setProjectId] = useState<string | null>(null)
  const workspace = workspaces.find((item) => item.id === projectId) ?? activeWorkspace
  return (
    <TodoView key={workspace?.id ?? ''} workspaceId={workspace?.id ?? null} onClose={onClose}
      projectGroups={workspaces.length > 0 && (
        <div className="w-1/4 min-w-16 max-w-44 shrink-0 overflow-y-auto border-r border-border p-1">
          {workspaces.map((item) => (
            <button key={item.id} type="button" title={item.path}
              aria-pressed={workspace?.id === item.id}
              onClick={() => setProjectId(item.id)}
              className={clsx('block w-full truncate rounded px-2 py-1.5 text-left text-xs',
                workspace?.id === item.id ? 'bg-surface-hover text-primary' : 'text-muted hover:bg-highlight')}
            >
              {item.name}
            </button>
          ))}
        </div>
      )}
    />
  )
}

function TodoView({ workspaceId, onClose, projectGroups }: {
  workspaceId: string | null
  onClose: () => void
  projectGroups: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const [todos, setTodos] = useState<TodoItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [showDone, setShowDone] = useState(false)
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; placement: 'before' | 'after' } | null>(null)

  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [noteBuffer, setNoteBuffer] = useState('')
  const [savedNote, setSavedNote] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)


  const expanded = todos.find((todo) => todo.id === expandedId) ?? null
  const noteDirty = expanded !== null && noteBuffer !== savedNote
  const doneCount = todos.filter((todo) => todo.done).length

  const refresh = useCallback(async (): Promise<void> => {
    if (!workspaceId) return
    setLoading(true)
    try {
      setTodos(await window.piDesktop.todos.list(workspaceId))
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

  /** Open a row's note, asking first when the note being left has unsaved text. */
  const leaveNote = useCallback(async (): Promise<boolean> => {
    if (!noteDirty || !expanded) return true
    return useAppStore.getState().requestConfirm({
      title: t('todos.discard.title'),
      message: t('todos.discard.message', { title: expanded.title }),
      confirmLabel: t('todos.discard.confirm'),
      danger: true,
    })
  }, [noteDirty, expanded, t])

  /** Enter one to-do's detail view: its note and checklist, with the list hidden. */
  const openDetail = useCallback(async (todo: TodoItem): Promise<void> => {
    if (!(await leaveNote())) return
    setExpandedId(todo.id)
    setNoteBuffer(todo.note)
    setSavedNote(todo.note)
    setError(null)
  }, [leaveNote])

  /** Back to the list, asking first if this to-do's note has unsaved text. */
  const closeDetail = useCallback(async (): Promise<void> => {
    if (!(await leaveNote())) return
    setExpandedId(null)
  }, [leaveNote])

  const close = useCallback(async (): Promise<void> => {
    if (!(await leaveNote())) return
    onClose()
  }, [leaveNote, onClose])

  const addTodo = useCallback(async (): Promise<void> => {
    if (!workspaceId) return
    const title = normalizeTodoTitle(draftTitle)
    if (!title) return
    try {
      const todo = await window.piDesktop.todos.create(workspaceId, { title })
      setTodos((list) => sortTodos([...list, todo]))
      setDraftTitle('')
      setError(null)
    } catch (err) {
      setError(formatIpcError(err))
    }
  }, [workspaceId, draftTitle])

  const setDone = useCallback(async (todo: TodoItem, done: boolean): Promise<void> => {
    if (!workspaceId) return
    // Shown at once so the checkbox reacts under the pointer, then confirmed by
    // the store's answer.
    setTodos((list) => sortTodos(list.map((item) => (item.id === todo.id ? { ...item, done } : item))))
    try {
      const updated = await window.piDesktop.todos.update(workspaceId, todo.id, { done })
      setTodos((list) => sortTodos(list.map((item) => (item.id === updated.id ? updated : item))))
    } catch (err) {
      setError(formatIpcError(err))
      await refresh()
    }
  }, [workspaceId, refresh])

  const removeTodo = useCallback(async (todo: TodoItem): Promise<void> => {
    if (!workspaceId) return
    const confirmed = await useAppStore.getState().requestConfirm({
      title: t('todos.delete.title'),
      message: t('todos.delete.message', { title: todo.title }),
      confirmLabel: t('common.delete'),
      danger: true,
    })
    if (!confirmed) return
    try {
      await window.piDesktop.todos.remove(workspaceId, todo.id)
      setTodos((list) => list.filter((item) => item.id !== todo.id))
      if (expandedId === todo.id) setExpandedId(null)
      setError(null)
    } catch (err) {
      setError(formatIpcError(err))
    }
  }, [workspaceId, expandedId, t])

  const saveNote = useCallback(async (): Promise<void> => {
    if (!workspaceId || !expanded) return
    setSavingNote(true)
    try {
      const updated = await window.piDesktop.todos.update(workspaceId, expanded.id, { note: normalizeTodoNote(noteBuffer) })
      setTodos((list) => list.map((item) => (item.id === updated.id ? updated : item)))
      setSavedNote(updated.note)
      setNoteBuffer(updated.note)
      setSavedNotice(true)
      window.setTimeout(() => setSavedNotice(false), SAVED_NOTICE_MS)
      setError(null)
    } catch (err) {
      setError(formatIpcError(err))
    } finally {
      setSavingNote(false)
    }
  }, [workspaceId, expanded, noteBuffer])

  const revertNote = useCallback((): void => {
    setNoteBuffer(savedNote)
  }, [savedNote])

  /** Replace one to-do's checklist on the server; the panel sends the whole list. */
  const replaceSubtasks = useCallback(async (todo: TodoItem, next: SubTaskInput[]): Promise<void> => {
    if (!workspaceId) return
    try {
      const updated = await window.piDesktop.todos.setSubtasks(workspaceId, todo.id, next)
      // Applied to the latest list: the row's own copy of `todo` may predate
      // another edit, and the checklists of other rows must not be replaced.
      setTodos((list) => list.map((item) => (item.id === updated.id ? updated : item)))
      setError(null)
    } catch (err) {
      setError(formatIpcError(err))
      await refresh()
    }
  }, [workspaceId, refresh])

  const dropOn = useCallback(async (targetId: string, placement: 'before' | 'after'): Promise<void> => {
    // Read the dragged id before any await: clearing the drag state below would
    // otherwise leave the store call reading a stale null.
    const sourceId = dragging
    if (!workspaceId || !sourceId || sourceId === targetId) return
    // Shown at once, then confirmed by the renumbered list main returns.
    setTodos(moveTodo(todos, sourceId, targetId, placement))
    setDragging(null)
    setDropTarget(null)
    try {
      setTodos(await window.piDesktop.todos.move(workspaceId, sourceId, targetId, placement))
    } catch (err) {
      setError(formatIpcError(err))
      await refresh()
    }
  }, [workspaceId, dragging, todos, refresh])

  const rows = useMemo(() => visibleTodos(todos, showDone), [todos, showDone])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <span className="truncate text-xs font-medium text-secondary">{t('todos.title')}</span>
        <button
          type="button"
          onClick={() => void close()}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-faint hover:text-muted"
          title={t('todos.close')}
          aria-label={t('todos.close')}
        >
          <X size={13} />
        </button>
      </div>

      {error && (
        <div className="flex shrink-0 items-start gap-1.5 border-b border-border px-3 py-1.5 text-[11px] text-error">
          <AlertCircle size={12} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {expanded ? (
        // Detail view: the whole panel belongs to this one to-do, so writing its
        // note is not squeezed beside a list. The header's back arrow returns.
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
            <button
              type="button"
              onClick={() => void closeDetail()}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-faint transition-colors hover:text-muted"
              title={t('todos.back')}
              aria-label={t('todos.back')}
            >
              <ArrowLeft size={13} />
            </button>
            <span
              className={clsx('min-w-0 flex-1 truncate text-xs', expanded.done ? 'text-faint line-through' : 'text-secondary')}
              title={expanded.title}
            >
              {expanded.title}
            </span>
            <span className={clsx('shrink-0 text-[10px]', noteDirty ? 'text-warning' : 'text-faint')}>
              {savedNotice ? (
                <span className="flex items-center gap-1 text-success"><Check size={10} />{t('todos.saved')}</span>
              ) : noteDirty ? t('todos.unsaved') : t('todos.saved')}
            </span>
            <button
              type="button"
              onClick={revertNote}
              disabled={!noteDirty}
              className="flex h-6 w-6 items-center justify-center rounded text-dim transition-colors hover:text-secondary disabled:cursor-not-allowed disabled:opacity-40"
              title={t('todos.revertTitle')}
              aria-label={t('todos.revertTitle')}
            >
              <RotateCcw size={12} />
            </button>
            <button
              type="button"
              onClick={() => void saveNote()}
              disabled={!noteDirty || savingNote}
              className="flex h-6 w-6 items-center justify-center rounded text-dim transition-colors hover:text-secondary disabled:cursor-not-allowed disabled:opacity-40"
              title={t('todos.saveTitle')}
              aria-label={t('todos.saveTitle')}
            >
              <SaveIcon size={12} />
            </button>
          </div>

          <div className="flex shrink-0 flex-col gap-1 border-b border-border px-2 py-1.5">
            <div className="flex items-start gap-1.5">
              <button
                type="button"
                onClick={() => void setDone(expanded, !expanded.done)}
                className={clsx(
                  'mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition-colors',
                  expanded.done ? 'border-accent bg-accent text-white' : 'border-border-strong text-transparent hover:border-accent'
                )}
                aria-pressed={expanded.done}
                title={expanded.done ? t('todos.markOpen') : t('todos.markDone')}
                aria-label={expanded.done ? t('todos.markOpen') : t('todos.markDone')}
              >
                <Check size={9} />
              </button>
              <span className="min-w-0 flex-1 text-[11px] text-dim">{t('todos.subtasksHeading')}</span>
            </div>
            {expanded.subtasks.map((subtask) => (
              <SubtaskRow
                key={subtask.id}
                subtask={subtask}
                onToggle={() => void replaceSubtasks(expanded, expanded.subtasks.map((item) => (
                  item.id === subtask.id ? { id: item.id, title: item.title, done: !item.done } : { id: item.id, title: item.title, done: item.done }
                )))}
                onRemove={() => void replaceSubtasks(expanded, expanded.subtasks
                  .filter((item) => item.id !== subtask.id)
                  .map((item) => ({ id: item.id, title: item.title, done: item.done })))}
              />
            ))}
            <SubtaskInput
              onAdd={(title) => void replaceSubtasks(expanded, [
                ...expanded.subtasks.map((item) => ({ id: item.id, title: item.title, done: item.done })),
                { title },
              ])}
            />
          </div>

          <div className="min-h-0 flex-1">
            <CodeEditor
              filePath={`${expanded.id}.md`}
              value={noteBuffer}
              savedValue={savedNote}
              readOnly={false}
              trackGitChanges={false}
              onChange={setNoteBuffer}
              onSave={noteDirty && !savingNote ? () => void saveNote() : undefined}
            />
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {projectGroups}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="shrink-0 border-b border-border p-2">
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={draftTitle}
                onChange={(event) => setDraftTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    void addTodo()
                  }
                }}
                maxLength={MAX_TODO_TITLE_LENGTH}
                placeholder={t('todos.addPlaceholder')}
                className="min-w-0 flex-1 rounded border border-border-strong bg-surface px-2 py-1 text-xs text-primary placeholder:text-faint focus:border-focus focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void addTodo()}
                disabled={!normalizeTodoTitle(draftTitle)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-faint transition-colors hover:text-muted disabled:opacity-40"
                title={t('todos.add')}
                aria-label={t('todos.add')}
              >
                <Plus size={13} />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {loading && todos.length === 0 ? (
              <p className="px-3 py-6 text-center text-[11px] text-dim"><Loader2 size={12} className="mx-auto animate-spin" /></p>
            ) : rows.length === 0 ? (
              <p className="px-3 py-6 text-center text-[11px] text-dim">{t('todos.empty')}</p>
            ) : (
              rows.map((todo) => (
                <TodoRow
                  key={todo.id}
                  todo={todo}
                  dragging={dragging === todo.id}
                  dropTarget={dropTarget?.id === todo.id ? dropTarget.placement : null}
                  onOpen={() => void openDetail(todo)}
                  onSetDone={(done) => void setDone(todo, done)}
                  onRemove={() => void removeTodo(todo)}
                  onDragStart={() => setDragging(todo.id)}
                  onDragEnd={() => { setDragging(null); setDropTarget(null) }}
                  onDragOver={(placement) => setDropTarget({ id: todo.id, placement })}
                  onDragLeave={() => setDropTarget(null)}
                  onDrop={(placement) => void dropOn(todo.id, placement)}
                />
              ))
            )}
          </div>

          {doneCount > 0 && (
            <button
              type="button"
              onClick={() => setShowDone((current) => !current)}
              className="flex shrink-0 items-center gap-1 border-t border-border px-2 py-1.5 text-[11px] text-faint transition-colors hover:text-muted"
            >
              {showDone ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              {showDone ? t('todos.hideDone', { count: doneCount }) : t('todos.showDone', { count: doneCount })}
            </button>
          )}
          </div>
        </div>
      )}
    </div>
  )
}

/** One row of the list: a checkbox, the title, its subtask count, and delete. */
function TodoRow({
  todo,
  dragging,
  dropTarget,
  onOpen,
  onSetDone,
  onRemove,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  todo: TodoItem
  dragging: boolean
  dropTarget: 'before' | 'after' | null
  onOpen: () => void
  onSetDone: (done: boolean) => void
  onRemove: () => void
  onDragStart: () => void
  onDragEnd: () => void
  onDragOver: (placement: 'before' | 'after') => void
  onDragLeave: () => void
  onDrop: (placement: 'before' | 'after') => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const summary = todoSummary(todo)

  return (
    <div
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', todo.id)
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        const bounds = event.currentTarget.getBoundingClientRect()
        onDragOver(event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after')
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onDragLeave()
      }}
      onDrop={(event) => {
        event.preventDefault()
        const bounds = event.currentTarget.getBoundingClientRect()
        onDrop(event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after')
      }}
      className={clsx(
        'group relative border-l-2 px-2 py-1 transition-colors hover:bg-highlight',
        dragging && 'opacity-40',
        dropTarget ? 'border-l-accent' : 'border-l-transparent'
      )}
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onSetDone(!todo.done)}
          className={clsx(
            'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition-colors',
            todo.done ? 'border-accent bg-accent text-white' : 'border-border-strong text-transparent hover:border-accent'
          )}
          title={todo.done ? t('todos.markOpen') : t('todos.markDone')}
          aria-label={todo.done ? t('todos.markOpen') : t('todos.markDone')}
          aria-pressed={todo.done}
        >
          <Check size={9} />
        </button>
        <button
          type="button"
          onClick={onOpen}
          className={clsx(
            'min-w-0 flex-1 truncate text-left text-xs',
            todo.done ? 'text-faint line-through' : 'text-secondary'
          )}
          title={todo.title}
        >
          {todo.title}
        </button>
        {summary.hasNote && <FileText size={10} className="shrink-0 text-faint" aria-hidden="true" />}
        {summary.total > 0 && (
          <span className="shrink-0 rounded bg-surface px-1 text-[10px] tabular-nums text-dim">
            {summary.done}/{summary.total}
          </span>
        )}
        <button
          type="button"
          onClick={onRemove}
          className="shrink-0 rounded p-0.5 text-faint opacity-0 transition-opacity hover:text-error group-hover:opacity-100"
          title={t('common.delete')}
          aria-label={t('common.delete')}
        >
          <Trash2 size={11} />
        </button>
      </div>
    </div>
  )
}

/** One subtask in the detail view. */
function SubtaskRow({
  subtask,
  onToggle,
  onRemove,
}: {
  subtask: TodoItem['subtasks'][number]
  onToggle: () => void
  onRemove: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="group/sub flex items-start gap-1.5">
      <button
        type="button"
        onClick={onToggle}
        className={clsx(
          'mt-0.5 flex h-3 w-3 shrink-0 items-center justify-center rounded border transition-colors',
          subtask.done ? 'border-accent bg-accent text-white' : 'border-border-strong text-transparent hover:border-accent'
        )}
        aria-pressed={subtask.done}
        title={subtask.done ? t('todos.markOpen') : t('todos.markDone')}
        aria-label={subtask.done ? t('todos.markOpen') : t('todos.markDone')}
      >
        <Check size={8} />
      </button>
      <span className={clsx('min-w-0 flex-1 text-[11px]', subtask.done ? 'text-faint line-through' : 'text-muted')}>
        {subtask.title}
      </span>
      <button
        type="button"
        onClick={onRemove}
        className="shrink-0 rounded p-0.5 text-faint opacity-0 transition-opacity hover:text-error group-hover/sub:opacity-100"
        title={t('common.delete')}
        aria-label={t('common.delete')}
      >
        <X size={10} />
      </button>
    </div>
  )
}

/** The "add a subtask" field under the checklist. */
function SubtaskInput({ onAdd }: { onAdd: (title: string) => void }): React.JSX.Element {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')
  return (
    <div className="flex items-center gap-1">
      <Plus size={10} className="shrink-0 text-faint" />
      <input
        type="text"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          const title = draft.trim()
          if (!title) return
          onAdd(title)
          setDraft('')
        }}
        maxLength={MAX_SUBTASK_TITLE_LENGTH}
        placeholder={t('todos.addSubtask')}
        className="min-w-0 flex-1 bg-transparent text-[11px] text-primary placeholder:text-faint focus:outline-none"
      />
    </div>
  )
}
