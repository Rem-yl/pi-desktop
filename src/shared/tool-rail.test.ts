import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_TOOL_RAIL_HIDDEN,
  DEFAULT_TOOL_RAIL_ORDER,
  TOOL_RAIL_ITEMS,
  isToolRailItem,
  moveToolRailItem,
  normalizeToolRailHidden,
  normalizeToolRailOrder,
  toggleToolRailItem,
  toolRailMenuItems,
  visibleToolRailItems,
} from './tool-rail'

test('the default order is every entry, in the order the rail shipped with', () => {
  assert.deepEqual([...DEFAULT_TOOL_RAIL_ORDER], [
    'review', 'files', 'diff', 'tasks', 'notes', 'todos', 'browser', 'terminal',
  ])
  assert.equal(DEFAULT_TOOL_RAIL_ORDER.length, TOOL_RAIL_ITEMS.length)
})

test('nothing is hidden by default', () => {
  assert.deepEqual([...DEFAULT_TOOL_RAIL_HIDDEN], [])
})

test('isToolRailItem accepts the known ids only', () => {
  assert.equal(isToolRailItem('notes'), true)
  assert.equal(isToolRailItem('terminal'), true)
  assert.equal(isToolRailItem('unknown'), false)
  assert.equal(isToolRailItem(undefined), false)
  assert.equal(isToolRailItem(3), false)
})

test('a stored order keeps the user arrangement', () => {
  const stored = ['terminal', 'review', 'files', 'diff', 'tasks', 'notes', 'todos', 'browser']
  assert.deepEqual(normalizeToolRailOrder(stored), stored)
})

test('an entry missing from a stored order is appended, never lost', () => {
  const partial = ['terminal', 'review']
  const order = normalizeToolRailOrder(partial)
  assert.equal(order.length, TOOL_RAIL_ITEMS.length)
  assert.deepEqual(order.slice(0, 2), ['terminal', 'review'])
  assert.ok(order.includes('browser'))
  assert.ok(order.includes('notes'))
})

test('unknown ids and duplicates are dropped from a stored order', () => {
  const order = normalizeToolRailOrder(['terminal', 'nope', 'terminal', 'review'])
  assert.deepEqual(order.slice(0, 2), ['terminal', 'review'])
  assert.equal(order.filter((item) => item === 'terminal').length, 1)
  assert.equal(order.length, TOOL_RAIL_ITEMS.length)
})

test('a stored order that is not a list falls back to the default', () => {
  for (const value of [undefined, null, 'terminal', 7, {}]) {
    assert.deepEqual(normalizeToolRailOrder(value), [...DEFAULT_TOOL_RAIL_ORDER])
  }
})

test('the hidden set keeps rail order and drops unknown ids', () => {
  assert.deepEqual(normalizeToolRailHidden(['terminal', 'nope', 'review']), ['review', 'terminal'])
  assert.deepEqual(normalizeToolRailHidden(['terminal', 'terminal']), ['terminal'])
  assert.deepEqual(normalizeToolRailHidden(undefined), [])
  assert.deepEqual(normalizeToolRailHidden('review'), [])
})

test('the visible entries are the order minus the hidden ones', () => {
  const order = [...DEFAULT_TOOL_RAIL_ORDER]
  assert.deepEqual(visibleToolRailItems(order, []), order)
  assert.deepEqual(visibleToolRailItems(order, ['files', 'terminal']), ['review', 'diff', 'tasks', 'notes', 'todos', 'browser'])
})

test('every entry can be hidden, leaving an empty rail', () => {
  const order = [...DEFAULT_TOOL_RAIL_ORDER]
  assert.deepEqual(visibleToolRailItems(order, [...TOOL_RAIL_ITEMS]), [])
})

test('moving an entry before and after a target', () => {
  const order = [...DEFAULT_TOOL_RAIL_ORDER]
  assert.deepEqual(moveToolRailItem(order, 'terminal', 'review', 'before'), ['terminal', 'review', 'files', 'diff', 'tasks', 'notes', 'todos', 'browser'])
  assert.deepEqual(moveToolRailItem(order, 'review', 'terminal', 'after'), ['files', 'diff', 'tasks', 'notes', 'todos', 'browser', 'terminal', 'review'])
})

test('moving an entry onto itself changes nothing', () => {
  const order = [...DEFAULT_TOOL_RAIL_ORDER]
  assert.deepEqual(moveToolRailItem(order, 'files', 'files', 'before'), order)
})

test('moving an entry next to its neighbour keeps the order whole', () => {
  const order = [...DEFAULT_TOOL_RAIL_ORDER]
  const moved = moveToolRailItem(order, 'files', 'diff', 'after')
  assert.equal(moved.length, order.length)
  assert.deepEqual([...moved].sort(), [...order].sort())
  assert.deepEqual(moved.slice(0, 3), ['review', 'diff', 'files'])
})

test('the menu lists every entry with its visibility', () => {
  const order = [...DEFAULT_TOOL_RAIL_ORDER]
  const rows = toolRailMenuItems(order, ['files'])
  assert.equal(rows.length, order.length)
  assert.deepEqual(rows[0], { item: 'review', visible: true, canShow: true })
  assert.deepEqual(rows[1], { item: 'files', visible: false, canShow: true })
})

test('toggling flips one entry and keeps the hidden list in rail order', () => {
  const order = [...DEFAULT_TOOL_RAIL_ORDER]
  const hidden = toggleToolRailItem(order, [], 'terminal')
  assert.deepEqual(hidden, ['terminal'])
  const more = toggleToolRailItem(order, hidden, 'review')
  assert.deepEqual(more, ['review', 'terminal'])
  assert.deepEqual(toggleToolRailItem(order, more, 'review'), ['terminal'])
})