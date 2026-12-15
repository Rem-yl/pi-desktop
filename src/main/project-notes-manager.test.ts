import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { configureGuiDataDir } from './app-data-paths'
import { ProjectNotesManager, ProjectNoteNameError } from './project-notes-manager'
import { makeTempDir } from '../shared/temp-dir.test-helper'

const PROJECT = '/home/test/project'

before(() => {
  configureGuiDataDir(makeTempDir('pi-project-notes-'))
})

test('a project with no notes lists nothing and creates no folder', async () => {
  const manager = new ProjectNotesManager()
  assert.deepEqual(await manager.list('/home/test/untouched'), [])
  assert.equal(await exists(manager.notesDir('/home/test/untouched')), false)
})

test('creating a note writes a Markdown file with a title heading', async () => {
  const manager = new ProjectNotesManager()
  const entry = await manager.create(PROJECT, 'Ideas')
  assert.equal(entry.name, 'Ideas.md')
  assert.equal(await manager.read(PROJECT, 'Ideas.md'), '# Ideas\n')
  assert.deepEqual((await manager.list(PROJECT)).map((note) => note.name), ['Ideas.md'])
})

test('a second note with the same title is refused', async () => {
  const manager = new ProjectNotesManager()
  await manager.create('/home/test/dup', 'Same')
  await assert.rejects(manager.create('/home/test/dup', 'Same'), ProjectNoteNameError)
})

test('writing updates the note and its listed size', async () => {
  const manager = new ProjectNotesManager()
  await manager.create('/home/test/write', 'Note')
  const entry = await manager.write('/home/test/write', 'Note.md', 'hello')
  assert.equal(entry.size, Buffer.byteLength('hello'))
  assert.equal(await manager.read('/home/test/write', 'Note.md'), 'hello')
})

test('a write creates the project folder on first use', async () => {
  const manager = new ProjectNotesManager()
  await manager.write('/home/test/fresh', 'New.md', 'body')
  assert.equal(await exists(manager.notesDir('/home/test/fresh')), true)
})

test('renaming keeps the text and refuses an occupied name', async () => {
  const manager = new ProjectNotesManager()
  await manager.write('/home/test/rename', 'a.md', 'alpha')
  await manager.write('/home/test/rename', 'b.md', 'beta')
  const renamed = await manager.rename('/home/test/rename', 'a.md', 'c.md')
  assert.equal(renamed.name, 'c.md')
  assert.equal(await manager.read('/home/test/rename', 'c.md'), 'alpha')
  await assert.rejects(manager.rename('/home/test/rename', 'c.md', 'b.md'), ProjectNoteNameError)
})

test('removing a note leaves its neighbours alone', async () => {
  const manager = new ProjectNotesManager()
  await manager.write('/home/test/remove', 'keep.md', 'k')
  await manager.write('/home/test/remove', 'drop.md', 'd')
  await manager.remove('/home/test/remove', 'drop.md')
  assert.deepEqual((await manager.list('/home/test/remove')).map((note) => note.name), ['keep.md'])
  // Removing a note that is already gone is the requested end state.
  await manager.remove('/home/test/remove', 'drop.md')
})

test('only Markdown files inside the project folder are listed', async () => {
  const manager = new ProjectNotesManager()
  await manager.write('/home/test/list', 'note.md', 'x')
  const dir = manager.notesDir('/home/test/list')
  await writeFile(join(dir, 'ignored.txt'), 'x')
  await writeFile(join(dir, '.hidden.md'), 'x')
  assert.deepEqual((await manager.list('/home/test/list')).map((note) => note.name), ['note.md'])
})

test('a note name can never escape the project folder', async () => {
  const manager = new ProjectNotesManager()
  for (const name of ['../escape.md', 'sub/note.md', 'sub\\note.md', '/etc/passwd.md', '..md']) {
    assert.throws(() => manager.notePath(PROJECT, name), ProjectNoteNameError, name)
  }
})

test('a relative project path names no notes folder', () => {
  const manager = new ProjectNotesManager()
  assert.throws(() => manager.notesDir('relative/project'), ProjectNoteNameError)
})

test('two projects with the same folder name get separate notes', async () => {
  const manager = new ProjectNotesManager()
  await manager.write('/home/a/project', 'note.md', 'a')
  await manager.write('/home/b/project', 'note.md', 'b')
  assert.equal(await manager.read('/home/a/project', 'note.md'), 'a')
  assert.equal(await manager.read('/home/b/project', 'note.md'), 'b')
  assert.notEqual(manager.notesDir('/home/a/project'), manager.notesDir('/home/b/project'))
})

test('the notes folder lives under the GUI data directory, not the project', async () => {
  const manager = new ProjectNotesManager()
  const dir = manager.notesDir(PROJECT)
  assert.ok(dir.includes('projects'))
  assert.equal(dir.startsWith(PROJECT), false)
})

test('a note over the size cap is refused', async () => {
  const manager = new ProjectNotesManager()
  const huge = 'x'.repeat(2_000_001)
  await assert.rejects(manager.write('/home/test/huge', 'big.md', huge), ProjectNoteNameError)
})

test('a note file survives a restart of the manager', async () => {
  const first = new ProjectNotesManager()
  await first.write('/home/test/restart', 'kept.md', 'text')
  const second = new ProjectNotesManager()
  assert.equal(await second.read('/home/test/restart', 'kept.md'), 'text')
  assert.equal(await readFile(join(second.notesDir('/home/test/restart'), 'kept.md'), 'utf-8'), 'text')
})

test('the notes folder holds only the note files that were written', async () => {
  const manager = new ProjectNotesManager()
  await manager.write('/home/test/contained', 'only.md', 'x')
  assert.deepEqual(await readdir(manager.notesDir('/home/test/contained')), ['only.md'])
})

async function exists(path: string): Promise<boolean> {
  try {
    await readdir(path)
    return true
  } catch {
    return false
  }
}