import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MAX_SUBTASKS_PER_TODO,
  MAX_TODO_TITLE_LENGTH,
  moveTodo,
  nextTodoOrder,
  normalizeStoredTodos,
  normalizeSubTaskTitle,
  normalizeTodoNote,
  normalizeTodoTitle,
  renumberTodos,
  sortTodos,
  subtaskProgress,
  todoSummary,
  visibleTodos,
  type TodoItem,
} from './todo-list'

function todo(id: string, order: number, overrides: Partial<TodoItem> = {}): TodoItem {
  return {
    id,
    title: id,
    done: false,
    note: '',
    subtasks: [],
    order,
    createdAt: 1,
    updatedAt: 1,
    completedAt: null,
    ...overrides,
  }
}

test('a title is trimmed and cut to its limit; blank means nothing usable', () => {
  assert.equal(normalizeTodoTitle('  buy milk  '), 'buy milk')
  assert.equal(normalizeTodoTitle('   '), null)
  assert.equal(normalizeTodoTitle(''), null)
  assert.equal(normalizeTodoTitle('x'.repeat(MAX_TODO_TITLE_LENGTH + 50))!.length, MAX_TODO_TITLE_LENGTH)
})

test('a subtask title is trimmed and cut to its own limit', () => {
  assert.equal(normalizeSubTaskTitle('  step one  '), 'step one')
  assert.equal(normalizeSubTaskTitle('  '), null)
})

test('a note keeps its inner whitespace but drops the outer blank lines', () => {
  assert.equal(normalizeTodoNote('\n\n# Title\n\n- a\n- b\n\n'), '# Title\n\n- a\n- b')
  assert.equal(normalizeTodoNote('   '), '')
})

test('open to-dos come before done ones, each group in list order', () => {
  const list = [todo('b', 1), todo('a', 0, { done: true }), todo('c', 2, { done: true }), todo('d', 3)]
  assert.deepEqual(sortTodos(list).map((item) => item.id), ['b', 'd', 'a', 'c'])
})

test('the next position sits after the last one', () => {
  assert.equal(nextTodoOrder([]), 0)
  assert.equal(nextTodoOrder([todo('a', 0), todo('b', 4)]), 5)
})

test('renumbering makes positions dense and keeps the named order', () => {
  const list = [todo('a', 5), todo('b', 9), todo('c', 12)]
  const renumbered = renumberTodos(list, ['c', 'a', 'b'])
  assert.deepEqual(renumbered.map((item) => [item.id, item.order]), [['c', 0], ['a', 1], ['b', 2]])
})

test('renumbering keeps ids it was not given, after the named ones', () => {
  const list = [todo('a', 0), todo('b', 1)]
  const renumbered = renumberTodos(list, ['b'])
  assert.deepEqual(renumbered.map((item) => [item.id, item.order]), [['b', 0], ['a', 1]])
})

test('renumbering a list already in order returns the same objects', () => {
  const list = [todo('a', 0), todo('b', 1)]
  const renumbered = renumberTodos(list, ['a', 'b'])
  assert.equal(renumbered[0], list[0])
  assert.equal(renumbered[1], list[1])
})

test('moving an item before and after a target', () => {
  const list = [todo('a', 0), todo('b', 1), todo('c', 2)]
  assert.deepEqual(moveTodo(list, 'c', 'a', 'before').sort((x, y) => x.order - y.order).map((item) => item.id), ['c', 'a', 'b'])
  assert.deepEqual(moveTodo(list, 'a', 'c', 'after').sort((x, y) => x.order - y.order).map((item) => item.id), ['b', 'c', 'a'])
})

test('moving an item onto itself or an unknown target changes nothing', () => {
  const list = [todo('a', 0), todo('b', 1)]
  assert.deepEqual(moveTodo(list, 'a', 'a', 'before').map((item) => item.id), ['a', 'b'])
  assert.deepEqual(moveTodo(list, 'a', 'nope', 'after').map((item) => item.id), ['a', 'b'])
})

test('subtask progress counts the done ones', () => {
  const item = todo('a', 0, {
    subtasks: [
      { id: 's1', title: 'one', done: true },
      { id: 's2', title: 'two', done: false },
    ],
  })
  assert.deepEqual(subtaskProgress(item), { done: 1, total: 2 })
  assert.deepEqual(todoSummary(item), { done: 1, total: 2, hasNote: false })
})

test('a summary reports whether there is a note to open', () => {
  assert.equal(todoSummary(todo('a', 0, { note: 'hello' })).hasNote, true)
  assert.equal(todoSummary(todo('a', 0, { note: '   ' })).hasNote, false)
})

test('a stored list that is not an array loads as empty', () => {
  for (const value of [undefined, null, 'x', 7, {}]) {
    assert.deepEqual(normalizeStoredTodos(value), [])
  }
})

test('stored entries missing an id or a title are dropped', () => {
  const stored = [{ title: 'no id' }, { id: 'a' }, { id: 'b', title: '  ' }, { id: 'ok', title: 'kept' }]
  assert.deepEqual(normalizeStoredTodos(stored).map((item) => item.id), ['ok'])
})

test('a stored list is renumbered and its missing fields filled in', () => {
  const stored = [
    { id: 'a', title: 'first', order: 7 },
    { id: 'b', title: 'second', done: true },
  ]
  const list = normalizeStoredTodos(stored)
  assert.deepEqual(list.map((item) => [item.id, item.order]), [['a', 0], ['b', 1]])
  assert.equal(list[0].note, '')
  assert.deepEqual(list[0].subtasks, [])
  assert.equal(list[1].done, true)
  // A done entry with no recorded completion time stays unknown rather than
  // being given a made-up timestamp.
  assert.equal(list[1].completedAt, null)
})

test('a reopened stored to-do drops its completion time', () => {
  const list = normalizeStoredTodos([{ id: 'a', title: 't', done: false, completedAt: 123 }])
  assert.equal(list[0].completedAt, null)
})

test('stored subtasks keep their ids and drop unusable ones', () => {
  const list = normalizeStoredTodos([{
    id: 'a',
    title: 't',
    subtasks: [
      { id: 's1', title: 'one', done: true },
      { title: 'no id' },
      { id: 's3', title: '   ' },
      'not an object',
    ],
  }])
  const subtasks = list[0].subtasks
  assert.equal(subtasks.length, 2)
  assert.equal(subtasks[0].id, 's1')
  assert.equal(subtasks[1].title, 'no id')
  // A synthesized id still has to be stable enough to render a list.
  assert.equal(typeof subtasks[1].id, 'string')
})

test('a list with more stored subtasks than the cap is cut to it', () => {
  const many = Array.from({ length: MAX_SUBTASKS_PER_TODO + 20 }, (_, index) => ({ id: `s${index}`, title: `t${index}` }))
  const list = normalizeStoredTodos([{ id: 'a', title: 't', subtasks: many }])
  assert.equal(list[0].subtasks.length, MAX_SUBTASKS_PER_TODO)
})
test('the fold hides done to-dos until it is opened', () => {
  const list = [todo('open', 0), todo('finished', 1, { done: true })]
  assert.deepEqual(visibleTodos(list, false).map((item) => item.id), ['open'])
  assert.deepEqual(visibleTodos(list, true).map((item) => item.id), ['open', 'finished'])
})

test('the fold shows done to-dos even when every one of them is done', () => {
  // The case that made the toggle look broken: nothing open, one finished.
  const list = [todo('finished', 0, { done: true })]
  assert.deepEqual(visibleTodos(list, false), [])
  assert.deepEqual(visibleTodos(list, true).map((item) => item.id), ['finished'])
})

test('an opened fold still puts open to-dos first', () => {
  const list = [todo('finished', 0, { done: true }), todo('open', 1)]
  assert.deepEqual(visibleTodos(list, true).map((item) => item.id), ['open', 'finished'])
})
