// node --test: the bus transform against a real timetable (Möbius GTFS,
// synced on 2026-12-01).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runTransform } from '../../../scripts/run-transform.mjs'

const here = (p) => new URL(p, import.meta.url)
const code = readFileSync(here('../src/transform.js'), 'utf8')
const timetable = JSON.parse(readFileSync(here('../fixtures/inputs/mobius-2026-12-01.json'), 'utf8'))
const run = (now, input = timetable) => runTransform(code, input, now)
const line = (out, number) => out.lines.find((l) => l.number === number)

test('weekday morning: the next five departures from now, in Paris time', () => {
  const out = run('2026-12-01T08:04:00+01:00')
  assert.equal(out.today_label, '1er décembre 2026')
  assert.equal(out.updated_at, '08:04')
  assert.deepEqual(line(out, '9').departures, ['09:03', '10:22', '11:23', '12:26', '13:04']) // 08:03 just left
  assert.deepEqual(line(out, '3').departures, ['08:28', '08:46', '09:30', '10:31', '11:30'])
  assert.equal(line(out, '9').next_label, '')
  assert.equal(line(out, '9').stop, 'Transformateur')
})

test('a departure at the current minute is still shown', () => {
  assert.equal(line(run('2026-12-01T08:03:00+01:00'), '9').departures[0], '08:03')
})

test('nothing left today: first departure of the next day with service', () => {
  const evening = run('2026-12-01T20:30:00+01:00')
  assert.deepEqual(line(evening, '9').departures, [])
  assert.equal(line(evening, '9').next_label, 'Demain à 06:06')
  // Saturday night: line 9 does not run on Sunday.
  assert.equal(line(run('2026-12-05T21:00:00+01:00'), '9').next_label, 'Lundi à 06:06')
})

test('fewer than five left: only those are shown', () => {
  assert.deepEqual(line(run('2026-12-01T19:30:00+01:00'), '9').departures, ['20:11'])
})

test('times past midnight count for the next calendar day', () => {
  const input = {
    lines: [{ number: '1', headsign: 'Test', stop: 'Arrêt', timetables: [['23:50', '24:20']], days: { '2026-12-01': 0 } }],
  }
  assert.deepEqual(run('2026-12-01T23:40:00+01:00', input).lines[0].departures, ['23:50', '00:20'])
  assert.deepEqual(run('2026-12-02T00:05:00+01:00', input).lines[0].departures, ['00:20'])
})

test('summer time: UTC+2', () => {
  const input = { lines: [{ number: '1', headsign: 'T', stop: 'A', timetables: [['10:00']], days: { '2027-06-01': 0 } }] }
  const out = run('2027-06-01T07:30:00Z', input) // 09:30 in Paris
  assert.equal(out.updated_at, '09:30')
  assert.deepEqual(out.lines[0].departures, ['10:00'])
})

test('no data: complete empty output, never {}', () => {
  for (const input of [{}, null, [], { lines: 'x' }]) {
    const out = run('2026-12-01T08:04:00+01:00', input)
    assert.deepEqual(out.lines, [])
    assert.equal(out.today_label, '1er décembre 2026')
  }
})

test('beyond the synced horizon: no departure and no next day', () => {
  const out = run('2027-03-01T08:00:00+01:00')
  assert.deepEqual(line(out, '9').departures, [])
  assert.equal(line(out, '9').next_label, '')
})
