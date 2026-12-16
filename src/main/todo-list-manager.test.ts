import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { TodoListManager, TodoNotFoundError, TodoValidationError } from './todo-list-manager'

async function manager(): Promise<TodoListManager> {
  const dir = await mkdtemp(join(tmpdir(), 'pi-todos-'))
  return new TodoListManager(join(dir, 'todos.json'))
}

const PROJECT = '/home/test/project'

test('a project with no to-dos lists nothing', async () => {
  assert.deepEqual(await (await manager()).list(PROJECT), [])
})

test('creating a to-do stores a title, an empty note and no subtasks', async () => {
  const todos = await manager()
  const item = await todos.create(PROJECT, { title: '  buy milk  ' })
  assert.equal(item.title, 'buy milk')
  assert.equal(item.done, false)
  assert.equal(item.note, '')
  assert.deepEqual(item.subtasks, [])
  assert.deepEqual((await todos.list(PROJECT)).map((entry) => entry.id), [item.id])
})

test('a blank title is refused', async () => {
  const todos = await manager()
  await assert.rejects(todos.create(PROJECT, { title: '   ' }), TodoValidationError)
})

test('to-dos are stored per project', async () => {
  const todos = await manager()
  await todos.create('/a/project', { title: 'a' })
  await todos.create('/b/project', { title: 'b' })
  assert.deepEqual((await todos.list('/a/project')).map((item) => item.title), ['a'])
  assert.deepEqual((await todos.list('/b/project')).map((item) => item.title), ['b'])
})

test('finishing a to-do records when, and reopening clears it', async () => {
  const todos = await manager()
  const created = await todos.create(PROJECT, { title: 'task' })
  const done = await todos.update(PROJECT, created.id, { done: true })
  assert.equal(done.done, true)
  assert.equal(typeof done.completedAt, 'number')
  const reopened = await todos.update(PROJECT, created.id, { done: false })
  assert.equal(reopened.done, false)
  assert.equal(reopened.completedAt, null)
})

test('updating an unknown to-do is refused', async () => {
  const todos = await manager()
  await assert.rejects(todos.update(PROJECT, 'nope', { done: true }), TodoNotFoundError)
})

test('a note is saved and bounded on write', async () => {
  const todos = await manager()
  const created = await todos.create(PROJECT, { title: 'task' })
  const updated = await todos.update(PROJECT, created.id, { note: '\n\n# Heading\n\nbody\n\n' })
  assert.equal(updated.note, '# Heading\n\nbody')
})

test('removing a to-do renumbers the rest densely', async () => {
  const todos = await manager()
  const a = await todos.create(PROJECT, { title: 'a' })
  const b = await todos.create(PROJECT, { title: 'b' })
  const c = await todos.create(PROJECT, { title: 'c' })
  await todos.remove(PROJECT, b.id)
  const list = await todos.list(PROJECT)
  assert.deepEqual(list.map((item) => [item.title, item.order]), [['a', 0], ['c', 1]])
  assert.ok(a.id && c.id)
})

test('removing an unknown to-do is refused', async () => {
  const todos = await manager()
  await assert.rejects(todos.remove(PROJECT, 'nope'), TodoNotFoundError)
})

test('moving a to-do reorders the list', async () => {
  const todos = await manager()
  const a = await todos.create(PROJECT, { title: 'a' })
  const b = await todos.create(PROJECT, { title: 'b' })
  const c = await todos.create(PROJECT, { title: 'c' })
  const moved = await todos.move(PROJECT, c.id, a.id, 'before')
  assert.deepEqual(moved.map((item) => item.title), ['c', 'a', 'b'])
  assert.ok(b.id)
})

test('subtasks keep their ids across a toggle so the list does not reshuffle', async () => {
  const todos = await manager()
  const created = await todos.create(PROJECT, { title: 'task' })
  const first = await todos.setSubtasks(PROJECT, created.id, [{ title: 'one' }, { title: 'two' }])
  const ids = first.subtasks.map((subtask) => subtask.id)
  assert.equal(new Set(ids).size, 2)
  const toggled = await todos.setSubtasks(PROJECT, created.id, [
    { id: ids[0], title: 'one', done: true },
    { id: ids[1], title: 'two', done: false },
  ])
  assert.deepEqual(toggled.subtasks.map((subtask) => subtask.id), ids)
  assert.equal(toggled.subtasks[0].done, true)
})

test('blank subtask titles are dropped, not stored', async () => {
  const todos = await manager()
  const created = await todos.create(PROJECT, { title: 'task' })
  const updated = await todos.setSubtasks(PROJECT, created.id, [{ title: '  ' }, { title: 'kept' }])
  assert.deepEqual(updated.subtasks.map((subtask) => subtask.title), ['kept'])
})

test('a to-do survives a restart of the manager', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pi-todos-'))
  const file = join(dir, 'todos.json')
  const first = new TodoListManager(file)
  const created = await first.create(PROJECT, { title: 'kept', note: 'note text' })
  await first.setSubtasks(PROJECT, created.id, [{ title: 'step' }])

  const second = new TodoListManager(file)
  const list = await second.list(PROJECT)
  assert.equal(list.length, 1)
  assert.equal(list[0].title, 'kept')
  assert.equal(list[0].note, 'note text')
  assert.deepEqual(list[0].subtasks.map((subtask) => subtask.title), ['step'])
})

test('the file holds one list per project', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pi-todos-'))
  const file = join(dir, 'todos.json')
  const todos = new TodoListManager(file)
  await todos.create('/a/project', { title: 'a' })
  await todos.create('/b/project', { title: 'b' })
  const parsed = JSON.parse(await readFile(file, 'utf-8')) as { lists: Record<string, unknown[]> }
  assert.deepEqual(Object.keys(parsed.lists).sort(), ['/a/project', '/b/project'])
})

test('a corrupt file starts empty instead of refusing every edit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pi-todos-'))
  const file = join(dir, 'todos.json')
  await writeFile(file, '{ "lists": ', 'utf-8')
  const todos = new TodoListManager(file)
  assert.deepEqual(await todos.list(PROJECT), [])
  const created = await todos.create(PROJECT, { title: 'fresh' })
  assert.equal(created.title, 'fresh')
  // The refused content is replaced by a usable file.
  const parsed = JSON.parse(await readFile(file, 'utf-8')) as { lists: Record<string, unknown[]> }
  assert.equal(parsed.lists[PROJECT].length, 1)
})

test('two quick edits are both kept', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pi-todos-'))
  const todos = new TodoListManager(join(dir, 'todos.json'))
  const created = await todos.create(PROJECT, { title: 'task' })
  await Promise.all([
    todos.update(PROJECT, created.id, { note: 'first' }),
    todos.update(PROJECT, created.id, { done: true }),
  ])
  const reopened = new TodoListManager(join(dir, 'todos.json'))
  const list = await reopened.list(PROJECT)
  assert.equal(list[0].note, 'first')
  assert.equal(list[0].done, true)
})