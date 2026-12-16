import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { clsx } from 'clsx'
import {
  FolderTree,
  GitCompare,
  Globe,
  ListChecks,
  ListTodo,
  NotebookPen,
  Terminal,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react'
import { useAppStore } from '../store'
import { activeShortcuts } from '../utils/app-shortcuts'
import { formatShortcut } from '../../../shared/keyboard-shortcuts'
import { useContextMenu, type ContextMenuItem } from './context-menu'
import { countRunningSubagentTasks } from '../../../shared/subagent-task'
import {
  DEFAULT_TOOL_RAIL_ORDER,
  isToolRailItem,
  moveToolRailItem,
  toolRailMenuItems,
  visibleToolRailItems,
  type ToolRailItem,
} from '../../../shared/tool-rail'

/** The MIME type the rail's drag carries; also its own reorder guard. */
const TOOL_RAIL_DRAG_TYPE = 'application/x-pi-desktop-tool-rail'

/** What the rail needs to draw one entry. */
interface RailEntry {
  icon: LucideIcon
  label: string
  title: string
  active: boolean
  onClick: () => void
  badge?: number
  badgeLabel?: string
}

/**
 * The chat tool rail. Its buttons are dragged into the user's own order and
 * hidden from a right-click menu on the rail's empty space (both persist in
 * settings). It is deliberately never empty-with-no-way-back: the rail keeps
 * its own right-click menu however few buttons are left.
 */
export function ChatToolRail(): React.JSX.Element {
  const { t } = useTranslation()
  const reviewOpen = useAppStore((state) => state.reviewOpen)
  const terminalOpen = useAppStore((state) => state.terminalOpen)
  const sidePanel = useAppStore((state) => state.chatSidePanel)
  const diffShortcut = useAppStore((state) => activeShortcuts(state).diff)
  const runningSubagents = useAppStore((state) => countRunningSubagentTasks(state.subagentTasks))
  const order = useAppStore((state) => state.settings?.toolRailOrder)
  const hidden = useAppStore((state) => state.settings?.toolRailHidden)
  const toggleToolRailItem = useAppStore((state) => state.toggleToolRailItem)

  const setSidePanel = (panel: 'files' | 'diff' | 'tasks' | 'browser' | 'notes' | 'todos'): void => {
    void useAppStore.getState().setChatSidePanel(sidePanel === panel ? null : panel)
  }

  const entries: Record<ToolRailItem, RailEntry> = {
    review: {
      icon: ShieldCheck,
      label: t('chat.toolbar.reviewPanel'),
      title: t('chat.toolbar.reviewPanel'),
      active: reviewOpen,
      onClick: () => useAppStore.getState().toggleReview(),
    },
    files: {
      icon: FolderTree,
      label: t('chat.toolbar.fileTree'),
      title: t('chat.toolbar.fileTree'),
      active: sidePanel === 'files',
      onClick: () => setSidePanel('files'),
    },
    diff: {
      icon: GitCompare,
      label: t('chat.toolbar.diffViewer'),
      title: diffShortcut
        ? t('settings.shortcuts.actionWithShortcut', {
            action: t('chat.toolbar.diffViewer'),
            shortcut: formatShortcut(diffShortcut, window.piDesktop.system.platform),
          })
        : t('chat.toolbar.diffViewer'),
      active: sidePanel === 'diff',
      onClick: () => setSidePanel('diff'),
    },
    tasks: {
      icon: ListChecks,
      label: t('chat.toolbar.subagents'),
      title: t('chat.toolbar.subagents'),
      active: sidePanel === 'tasks',
      onClick: () => setSidePanel('tasks'),
      badge: runningSubagents,
      badgeLabel: t('chat.toolbar.subagentsRunning', { count: runningSubagents }),
    },
    notes: {
      icon: NotebookPen,
      label: t('chat.toolbar.projectNotes'),
      title: t('chat.toolbar.projectNotes'),
      active: sidePanel === 'notes',
      onClick: () => setSidePanel('notes'),
    },
    todos: {
      icon: ListTodo,
      label: t('chat.toolbar.todos'),
      title: t('chat.toolbar.todos'),
      active: sidePanel === 'todos',
      onClick: () => setSidePanel('todos'),
    },
    browser: {
      icon: Globe,
      label: t('chat.toolbar.browser'),
      title: t('chat.toolbar.browser'),
      active: sidePanel === 'browser',
      onClick: () => setSidePanel('browser'),
    },
    terminal: {
      icon: Terminal,
      label: t('chat.toolbar.terminal'),
      title: t('chat.toolbar.terminal'),
      active: terminalOpen,
      onClick: () => useAppStore.getState().toggleTerminal(),
    },
  }

  // The stored order and hidden set are normalized on read (app-settings.ts), so
  // a missing or partial setting still draws a complete rail.
  const railOrder = order ?? [...DEFAULT_TOOL_RAIL_ORDER]
  const visible = visibleToolRailItems(railOrder, hidden ?? [])
  const menuItems = toolRailMenuItems(railOrder, hidden ?? [])

  const [dragging, setDragging] = useState<ToolRailItem | null>(null)
  const [dropTarget, setDropTarget] = useState<{ item: ToolRailItem; placement: 'before' | 'after' } | null>(null)
  const { show: showMenu, ContextMenuComponent: RailMenu } = useContextMenu()

  const openSettingsMenu = (event: React.MouseEvent): void => {
    // The rail's own empty space only: a button handles its own right-click.
    event.preventDefault()
    const items: ContextMenuItem[] = menuItems.map((entry) => ({
      id: `tool-rail-${entry.item}`,
      label: entries[entry.item].label,
      checked: entry.visible,
      disabled: !entry.canShow,
      action: () => { void toggleToolRailItem(entry.item) },
    }))
    showMenu(event, items)
  }

  return (
    <nav
      aria-label={t('chat.toolbar.railLabel')}
      onContextMenu={openSettingsMenu}
      className="flex w-10 shrink-0 flex-col items-center gap-1 border-l border-border bg-app py-2"
    >
      {visible.map((item) => {
        const entry = entries[item]
        return (
          <RailButton
            key={item}
            entry={entry}
            dragging={dragging === item}
            dropTarget={dropTarget?.item === item ? dropTarget.placement : null}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData(TOOL_RAIL_DRAG_TYPE, item)
              event.dataTransfer.effectAllowed = 'move'
              setDragging(item)
            }}
            onDragEnd={() => {
              setDragging(null)
              setDropTarget(null)
            }}
            onDragOver={(event) => {
              if (!dragging || dragging === item) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              // The rail is vertical, so the midpoint of the button's height
              // decides which side the dragged entry lands on.
              const bounds = event.currentTarget.getBoundingClientRect()
              setDropTarget({
                item,
                placement: event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after',
              })
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null)
            }}
            onDrop={(event) => {
              const source = event.dataTransfer.getData(TOOL_RAIL_DRAG_TYPE)
              if (!source || !isToolRailItem(source) || source === item) return
              event.preventDefault()
              event.stopPropagation()
              const bounds = event.currentTarget.getBoundingClientRect()
              const placement = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after'
              void useAppStore.getState().updateToolRailOrder(
                (current) => moveToolRailItem(current, source, item, placement),
              )
              setDragging(null)
              setDropTarget(null)
            }}
          />
        )
      })}
      {/* The rail keeps a surface even when every button is hidden, so the menu
          that brings them back is reachable by click as well as right-click. */}
      {visible.length === 0 && (
        <button
          type="button"
          // The menu anchors on the pointer's position, so a click opens it
          // where the user just pressed rather than at an arbitrary corner.
          onClick={openSettingsMenu}
          onContextMenu={openSettingsMenu}
          className="mt-1 h-8 w-8 rounded-md text-faint hover:bg-highlight hover:text-muted"
          title={t('chat.toolbar.customize')}
          aria-label={t('chat.toolbar.customize')}
        >
          ⋯
        </button>
      )}
      {RailMenu}
    </nav>
  )
}

function RailButton({
  entry,
  dragging,
  dropTarget,
  draggable,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  entry: RailEntry
  dragging: boolean
  /** Which edge the dragged entry would land on, or null when not a target. */
  dropTarget: 'before' | 'after' | null
  draggable: boolean
  onDragStart: (event: React.DragEvent<HTMLButtonElement>) => void
  onDragEnd: () => void
  onDragOver: (event: React.DragEvent<HTMLButtonElement>) => void
  onDragLeave: (event: React.DragEvent<HTMLButtonElement>) => void
  onDrop: (event: React.DragEvent<HTMLButtonElement>) => void
}): React.JSX.Element {
  const showBadge = entry.badge !== undefined && entry.badge > 0
  const Icon = entry.icon
  return (
    <button
      type="button"
      onClick={entry.onClick}
      aria-pressed={entry.active}
      aria-label={showBadge && entry.badgeLabel ? entry.badgeLabel : entry.title}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      title={entry.title}
      className={clsx(
        'relative flex h-8 w-8 items-center justify-center rounded-md transition-colors',
        dragging && 'opacity-40',
        entry.active
          ? 'bg-card text-primary before:absolute before:-right-1 before:top-1.5 before:bottom-1.5 before:w-0.5 before:rounded-full before:bg-accent'
          : 'text-dim hover:bg-highlight hover:text-secondary',
        // The insertion line shows where the dragged entry will land.
        dropTarget === 'before' && 'shadow-[inset_0_2px_0_0_var(--color-accent)]',
        dropTarget === 'after' && 'shadow-[inset_0_-2px_0_0_var(--color-accent)]'
      )}
    >
      <Icon size={16} />
      {showBadge && (
        <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent-bg px-0.5 text-[9px] font-semibold leading-none text-accent-fg tabular-nums">
          {entry.badge}
        </span>
      )}
    </button>
  )
}