/**
 * The chat tool rail: which buttons it offers, their default order, and the two
 * display settings the user can change — the order (drag to reorder) and which
 * entries are hidden (right-click the rail's empty space).
 *
 * Shared, like `skill-groups.ts`, because the values are part of `AppSettings`
 * (main seeds settings.json with the defaults) while the rail is the only
 * renderer that draws them. Keeping the normalization here means a hand-edited
 * settings.json, or one written by a later build, can never put an unknown id
 * in the rail or draw nothing at all.
 */

/**
 * One rail entry. These ids are persisted, so renaming one silently drops the
 * user's stored position for it; add a new id instead and keep old ones known.
 */
export const TOOL_RAIL_ITEMS = [
  'review',
  'files',
  'diff',
  'tasks',
  'notes',
  'todos',
  'browser',
  'terminal',
] as const

export type ToolRailItem = typeof TOOL_RAIL_ITEMS[number]

/** The order the rail starts in, and the order it falls back to. */
export const DEFAULT_TOOL_RAIL_ORDER: readonly ToolRailItem[] = TOOL_RAIL_ITEMS

/**
 * Which entries start hidden. None: the rail ships complete, exactly as it did
 * before ordering and hiding existed.
 */
export const DEFAULT_TOOL_RAIL_HIDDEN: readonly ToolRailItem[] = []

const ITEM_SET: ReadonlySet<string> = new Set(TOOL_RAIL_ITEMS)

export function isToolRailItem(value: unknown): value is ToolRailItem {
  return typeof value === 'string' && ITEM_SET.has(value)
}

/**
 * A usable order: every known entry exactly once, unknown ids dropped, missing
 * entries appended in their default order. A saved order is user data, so a
 * partial or stale list must still produce a complete rail — an entry can never
 * vanish because its id was lost from the order.
 */
export function normalizeToolRailOrder(order: unknown): ToolRailItem[] {
  const seen = new Set<ToolRailItem>()
  const result: ToolRailItem[] = []
  if (Array.isArray(order)) {
    for (const value of order) {
      if (!isToolRailItem(value) || seen.has(value)) continue
      seen.add(value)
      result.push(value)
    }
  }
  for (const item of DEFAULT_TOOL_RAIL_ORDER) {
    if (!seen.has(item)) result.push(item)
  }
  return result
}

/** A usable hidden set: known ids only, no duplicates, in rail order. */
export function normalizeToolRailHidden(hidden: unknown): ToolRailItem[] {
  const chosen = new Set<ToolRailItem>()
  if (Array.isArray(hidden)) {
    for (const value of hidden) {
      if (isToolRailItem(value)) chosen.add(value)
    }
  }
  // Rail order, so the stored list compares stably and reads predictably.
  return DEFAULT_TOOL_RAIL_ORDER.filter((item) => chosen.has(item))
}

/** The entries the rail draws, in order: the known order minus the hidden ones. */
export function visibleToolRailItems(order: readonly ToolRailItem[], hidden: readonly ToolRailItem[]): ToolRailItem[] {
  const hiddenSet = new Set(hidden)
  return order.filter((item) => !hiddenSet.has(item))
}

/**
 * Move one entry to a neighbour's position, the shape the rail's drag uses.
 * `placement` says which side of the target the dragged entry lands on.
 */
export function moveToolRailItem(
  order: readonly ToolRailItem[],
  source: ToolRailItem,
  target: ToolRailItem,
  placement: 'before' | 'after',
): ToolRailItem[] {
  if (source === target) return [...order]
  const remaining = order.filter((item) => item !== source)
  const targetIndex = remaining.indexOf(target)
  // A target that is not in the order leaves it as it was.
  if (targetIndex === -1) return [...order]
  remaining.splice(targetIndex + (placement === 'after' ? 1 : 0), 0, source)
  return remaining
}

/** One entry as the rail's settings menu lists it. */
export interface ToolRailMenuItem {
  item: ToolRailItem
  /** Whether the rail currently draws it. */
  visible: boolean
  /**
   * Whether the entry may be shown. Always true today: every entry can be
   * hidden, and the rail keeps its right-click menu however empty it is.
   */
  canShow: boolean
}

/** The rows the rail's settings menu lists: every entry, in rail order. */
export function toolRailMenuItems(order: readonly ToolRailItem[], hidden: readonly ToolRailItem[]): ToolRailMenuItem[] {
  const hiddenSet = new Set(hidden)
  return order.map((item) => ({ item, visible: !hiddenSet.has(item), canShow: true }))
}

/** Flip one entry's visibility, keeping the hidden list in rail order. */
export function toggleToolRailItem(
  order: readonly ToolRailItem[],
  hidden: readonly ToolRailItem[],
  item: ToolRailItem,
): ToolRailItem[] {
  const hiddenSet = new Set(hidden)
  if (hiddenSet.has(item)) hiddenSet.delete(item)
  else hiddenSet.add(item)
  return order.filter((entry) => hiddenSet.has(entry))
}