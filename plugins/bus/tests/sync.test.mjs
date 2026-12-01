// node --test: the weekly sync (scripts/sync/bus.mjs) turns GTFS tables into
// the timetable the transform reads. Small hand-made GTFS covering the rules.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { buildTimetable, parseCsv, unzip } from '../../../scripts/sync/bus.mjs'

const followed = [{ number: '9', stop: 'Transformateur', headsign: 'St Michel' }]
const csv = (text) => parseCsv(text.trim() + '\n')
const tables = {
  routes: csv('route_id,route_short_name\n185,9\n179,3'),
  stops: csv(
    'stop_id,stop_name,location_type,parent_station\n10386,Transformateur,1,\n20780,Transformateur,0,10386\n20781,Transformateur,0,10386\n999,Ailleurs,0,',
  ),
  trips: csv(
    [
      'route_id,service_id,trip_id,trip_headsign',
      '185,WEEK,t1,St Michel', // weekdays
      '185,WEEK,t2,St Michel',
      '185,WEEK,t3,Autre sens', // other direction: ignored
      '185,SAT,t4,St Michel',
      '179,WEEK,t5,St Michel', // other line: ignored
      '185,WEEK,t6,St Michel', // ends here: no pick-up
      '185,WEEK,t7,St Michel', // after midnight
    ].join('\n'),
  ),
  stop_times: csv(
    [
      'trip_id,arrival_time,departure_time,stop_id,pickup_type',
      't1,07:59:00,08:00:00,20780,0',
      't1,08:10:00,08:10:00,999,0',
      't2,9:30:00,9:30:00,20781,', // single-digit hour
      't3,08:05:00,08:05:00,20781,0',
      't4,10:00:00,10:00:00,20780,0',
      't5,08:15:00,08:15:00,20780,0',
      't6,08:20:00,08:20:00,20780,1',
      't7,24:15:00,24:15:00,20780,0',
    ].join('\n'),
  ),
  calendar: csv(
    [
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
      'WEEK,1,1,1,1,1,0,0,20260901,20270831',
      'SAT,0,0,0,0,0,1,0,20260901,20270831',
    ].join('\n'),
  ),
  // No service on Friday 4 Dec; the Saturday timetable on Sunday 6 Dec.
  calendar_dates: csv('service_id,date,exception_type\nWEEK,20261204,2\nSAT,20261206,1'),
}

test('departures per day, deduplicated, filtered by line, direction and stop', () => {
  const out = buildTimetable(tables, '2026-12-01', 7, followed) // Tue 1 → Mon 7
  const [line] = out.lines
  assert.equal(out.generated, '2026-12-01')
  assert.deepEqual(line.timetables, [['08:00', '09:30', '24:15'], ['10:00']])
  assert.deepEqual(line.days, {
    '2026-12-01': 0,
    '2026-12-02': 0,
    '2026-12-03': 0,
    // Friday removed by calendar_dates
    '2026-12-05': 1,
    '2026-12-06': 1, // added by calendar_dates
    '2026-12-07': 0,
  })
})

test('an unknown line, stop or direction fails instead of writing an empty file', () => {
  assert.throws(() => buildTimetable(tables, '2026-12-01', 7, [{ ...followed[0], number: '42' }]), /Line 42/)
  assert.throws(() => buildTimetable(tables, '2026-12-01', 7, [{ ...followed[0], stop: 'Nulle part' }]), /Stop/)
  assert.throws(() => buildTimetable(tables, '2026-12-01', 7, [{ ...followed[0], headsign: 'X' }]), /No trip/)
})

test('CSV: quoted fields, doubled quotes, CRLF, BOM', () => {
  const rows = parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n1,\r\n')
  assert.deepEqual(rows, [{ a: 'x, y', b: 'say "hi"' }, { a: '1', b: '' }])
})

test('zip: reads stored and deflated entries', () => {
  const entry = (name, content, method) => {
    const data = method === 8 ? deflateRawSync(content) : Buffer.from(content)
    return { name: Buffer.from(name), data, method, size: Buffer.byteLength(content) }
  }
  const entries = [entry('a.txt', 'hello', 0), entry('b.txt', 'world '.repeat(50), 8)]
  const parts = []
  const central = []
  let offset = 0
  for (const e of entries) {
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(e.method, 8)
    local.writeUInt32LE(e.data.length, 18)
    local.writeUInt32LE(e.size, 22)
    local.writeUInt16LE(e.name.length, 26)
    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(e.method, 10)
    dir.writeUInt32LE(e.data.length, 20)
    dir.writeUInt32LE(e.size, 24)
    dir.writeUInt16LE(e.name.length, 28)
    dir.writeUInt32LE(offset, 42)
    parts.push(local, e.name, e.data)
    central.push(dir, e.name)
    offset += 30 + e.name.length + e.data.length
  }
  const cd = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  const files = unzip(Buffer.concat([...parts, cd, eocd]))
  assert.equal(files['a.txt'].toString(), 'hello')
  assert.equal(files['b.txt'].toString(), 'world '.repeat(50))
})
