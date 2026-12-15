import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_PROJECT_NOTES_LIST_WIDTH,
  MAX_PROJECT_NOTES_LIST_WIDTH,
  MIN_PROJECT_NOTES_LIST_WIDTH,
  clampProjectNotesListWidth,
  resolveProjectNotesListWidth,
} from './project-notes-list-width'

test('a width is clamped into the readable range', () => {
  assert.equal(clampProjectNotesListWidth(10), MIN_PROJECT_NOTES_LIST_WIDTH)
  assert.equal(clampProjectNotesListWidth(9999), MAX_PROJECT_NOTES_LIST_WIDTH)
  assert.equal(clampProjectNotesListWidth(200), 200)
  assert.equal(clampProjectNotesListWidth(199.6), 200)
})

test('a value that is not a number falls back to the default', () => {
  assert.equal(clampProjectNotesListWidth(Number.NaN), DEFAULT_PROJECT_NOTES_LIST_WIDTH)
  assert.equal(clampProjectNotesListWidth(Number.POSITIVE_INFINITY), DEFAULT_PROJECT_NOTES_LIST_WIDTH)
})

test('a drag in progress wins over the saved width', () => {
  assert.equal(resolveProjectNotesListWidth(240, 300), 240)
})

test('without a drag the saved width is used, clamped', () => {
  assert.equal(resolveProjectNotesListWidth(null, 300), 300)
  assert.equal(resolveProjectNotesListWidth(null, 5), MIN_PROJECT_NOTES_LIST_WIDTH)
})

test('with neither, the default is shown', () => {
  assert.equal(resolveProjectNotesListWidth(null, undefined), DEFAULT_PROJECT_NOTES_LIST_WIDTH)
  assert.equal(resolveProjectNotesListWidth(null, null), DEFAULT_PROJECT_NOTES_LIST_WIDTH)
})

test('the bounds leave room for both the list and the editor', () => {
  assert.ok(MIN_PROJECT_NOTES_LIST_WIDTH < DEFAULT_PROJECT_NOTES_LIST_WIDTH)
  assert.ok(DEFAULT_PROJECT_NOTES_LIST_WIDTH < MAX_PROJECT_NOTES_LIST_WIDTH)
})
test('drag deltas accumulate on the latest width, not the drag-start width', () => {
  // A drag reports incremental deltas. Applying each one to the width the drag
  // started with is the bug this locks out: three +10 steps must reach +30.
  const startWidth = 180
  let current: number | null = null
  const apply = (delta: number): void => {
    current = clampProjectNotesListWidth((current ?? startWidth) + delta)
  }
  apply(10)
  apply(10)
  apply(10)
  assert.equal(current, 210)
})

test('a drag stays inside the bounds however many deltas arrive', () => {
  let current: number | null = null
  const apply = (delta: number): void => {
    current = clampProjectNotesListWidth((current ?? DEFAULT_PROJECT_NOTES_LIST_WIDTH) + delta)
  }
  for (let step = 0; step < 100; step++) apply(-20)
  assert.equal(current, MIN_PROJECT_NOTES_LIST_WIDTH)
  for (let step = 0; step < 100; step++) apply(20)
  assert.equal(current, MAX_PROJECT_NOTES_LIST_WIDTH)
})
