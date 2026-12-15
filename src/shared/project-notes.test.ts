import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MAX_NOTE_FILE_NAME_LENGTH,
  NOTE_FILE_EXTENSION,
  noteFileNameFromTitle,
  noteFileNameProblem,
  projectNotesDirName,
} from './project-notes'

test('a POSIX project path becomes one folder name', () => {
  assert.equal(projectNotesDirName('/Users/yule/github/pi-desktop'), '--Users-yule-github-pi-desktop--')
})

test('a Windows project path folds its drive separator and case', () => {
  assert.equal(projectNotesDirName('C:\\Users\\Yule\\Repo', 'win32'), '--c--users-yule-repo--')
  assert.equal(
    projectNotesDirName('C:\\Users\\Yule\\Repo', 'win32'),
    projectNotesDirName('c:\\users\\yule\\repo', 'win32'),
  )
})

test('two projects with the same name in different places differ', () => {
  assert.notEqual(
    projectNotesDirName('/home/a/project'),
    projectNotesDirName('/home/b/project'),
  )
})

test('a relative or empty project path names no folder', () => {
  assert.equal(projectNotesDirName('project'), null)
  assert.equal(projectNotesDirName('./project'), null)
  assert.equal(projectNotesDirName('   '), null)
})

test('a plain Markdown file name is accepted', () => {
  assert.equal(noteFileNameProblem('ideas.md'), null)
  assert.equal(noteFileNameProblem('设计笔记.md'), null)
})

test('a name has to be a bare, visible .md file', () => {
  assert.equal(noteFileNameProblem(''), 'empty')
  assert.equal(noteFileNameProblem('.md'), 'empty')
  assert.equal(noteFileNameProblem('ideas.txt'), 'wrong-extension')
  assert.equal(noteFileNameProblem('sub/ideas.md'), 'has-separator')
  assert.equal(noteFileNameProblem('sub\\ideas.md'), 'has-separator')
  assert.equal(noteFileNameProblem('..'), 'hidden')
  assert.equal(noteFileNameProblem('.hidden.md'), 'hidden')
  assert.equal(noteFileNameProblem('a:b.md'), 'illegal-character')
  assert.equal(noteFileNameProblem('a?b.md'), 'illegal-character')
  assert.equal(noteFileNameProblem('a\u0001b.md'), 'illegal-character')
  assert.equal(noteFileNameProblem('CON.md'), 'reserved')
  assert.equal(noteFileNameProblem(`${'a'.repeat(MAX_NOTE_FILE_NAME_LENGTH)}.md`), 'too-long')
})

test('a title becomes a .md file name', () => {
  assert.equal(noteFileNameFromTitle('Ideas'), 'Ideas.md')
  assert.equal(noteFileNameFromTitle('  Ideas  '), 'Ideas.md')
  assert.equal(noteFileNameFromTitle('Ideas.md'), 'Ideas.md')
  // Characters the file system refuses are replaced, never dropped silently.
  assert.equal(noteFileNameFromTitle('a/b:c'), 'a-b-c.md')
})

test('an unusable title yields no file name', () => {
  assert.equal(noteFileNameFromTitle('   '), null)
  assert.equal(noteFileNameFromTitle('...'), null)
})

test('a long title keeps the extension when shortened', () => {
  const name = noteFileNameFromTitle('x'.repeat(MAX_NOTE_FILE_NAME_LENGTH + 50))
  assert.ok(name)
  assert.equal(name!.length, MAX_NOTE_FILE_NAME_LENGTH)
  assert.ok(name!.endsWith(NOTE_FILE_EXTENSION))
  assert.equal(noteFileNameProblem(name!), null)
})