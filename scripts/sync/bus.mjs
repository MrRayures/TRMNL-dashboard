// Builds the bus timetable plugins/bus/src/transform.js reads, from the
// STGA/Möbius static GTFS (a ~1.5 MB zip of CSV files, public, no auth).
// Run weekly by .github/workflows/sync-data.yml; published on GitHub Pages.
//
//   node scripts/sync/bus.mjs <out.json>
//
// Output: for each followed line, its departures at the stop for every day
// from today to HORIZON_DAYS ahead, deduplicated into a few timetables:
// { generated, lines: [{ number, headsign, stop, timetables: [["05:21", ...]],
//   days: { "2026-12-01": 0, ... } }] }. A day absent from `days` has no
// service. GTFS times past midnight stay "24:10" on their service day.
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { inflateRawSync } from 'node:zlib'

// Stable data.gouv.fr link, always the current season.
const GTFS_URL = 'https://www.data.gouv.fr/api/1/datasets/r/021fd4a3-ba9a-4d78-aa65-71d4d289f389'

// Matched by name, not id: ids change from one season to the next.
export const FOLLOWED = [
  { number: '9', stop: 'Transformateur', headsign: 'St Michel Puygrelier Pkg' },
  { number: '3', stop: 'Nautilis', headsign: 'Magnac Mairie' },
]
const HORIZON_DAYS = 45

// --- zip (stored or deflated entries, read through the central directory) ---
export function unzip(buf) {
  let eocd = buf.length - 22
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--
  if (eocd < 0) throw new Error('Not a zip file')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const files = {}
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt zip directory')
    const method = buf.readUInt16LE(p + 10)
    const size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const data = buf.subarray(start, start + size)
    if (method === 0) files[name] = data
    else if (method === 8) files[name] = inflateRawSync(data)
    else throw new Error(`Unsupported zip method ${method} for ${name}`)
    p += 46 + nameLen + extraLen + commentLen
  }
  return files
}

// --- CSV (RFC 4180: quoted fields, doubled quotes) → array of objects ---
export function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  text = text.replace(/^﻿/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') field += '"', i++
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') row.push(field), (field = '')
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field), (field = '')
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
    } else field += c
  }
  if (field !== '' || row.length) row.push(field), rows.push(row)
  const [header, ...body] = rows
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), r[i] ?? ''])))
}

const isoOf = (yyyymmdd) => `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`
const WEEKDAY_COLS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

// Service ids running on each date of [from, from + days).
function servicesByDate(calendar, calendarDates, from, days) {
  const out = {}
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.parse(`${from}T12:00:00Z`) + i * 86400e3)
    const iso = d.toISOString().slice(0, 10)
    const compact = iso.replaceAll('-', '')
    const set = new Set()
    for (const c of calendar) {
      if (c[WEEKDAY_COLS[d.getUTCDay()]] === '1' && c.start_date <= compact && compact <= c.end_date) set.add(c.service_id)
    }
    for (const x of calendarDates) {
      if (x.date !== compact) continue
      if (x.exception_type === '1') set.add(x.service_id)
      if (x.exception_type === '2') set.delete(x.service_id)
    }
    out[iso] = set
  }
  return out
}

// GTFS tables (as parsed objects) → the trimmed timetable file.
export function buildTimetable(tables, from, days = HORIZON_DAYS, followed = FOLLOWED) {
  const { routes, trips, stops, stop_times, calendar = [], calendar_dates = [] } = tables
  const byDate = servicesByDate(calendar, calendar_dates, from, days)

  const lines = followed.map((f) => {
    const routeIds = new Set(routes.filter((r) => r.route_short_name === f.number).map((r) => r.route_id))
    if (routeIds.size === 0) throw new Error(`Line ${f.number} not found in routes.txt`)
    // The station and its platforms.
    const stations = new Set(stops.filter((s) => s.stop_name === f.stop && s.location_type === '1').map((s) => s.stop_id))
    const stopIds = new Set(
      stops.filter((s) => s.stop_name === f.stop && (stations.has(s.parent_station) || stations.size === 0)).map((s) => s.stop_id),
    )
    if (stopIds.size === 0) throw new Error(`Stop ${f.stop} not found in stops.txt`)
    const tripService = new Map(
      trips.filter((t) => routeIds.has(t.route_id) && t.trip_headsign === f.headsign).map((t) => [t.trip_id, t.service_id]),
    )
    if (tripService.size === 0) throw new Error(`No trip of line ${f.number} to ${f.headsign}`)

    // Departure times per service id (no pick-up = terminus, skipped).
    const timesByService = new Map()
    for (const st of stop_times) {
      const service = tripService.get(st.trip_id)
      if (!service || !stopIds.has(st.stop_id) || st.pickup_type === '1') continue
      const time = (st.departure_time || st.arrival_time).trim().padStart(8, '0').slice(0, 5)
      if (!timesByService.has(service)) timesByService.set(service, new Set())
      timesByService.get(service).add(time)
    }

    const timetables = []
    const keyIndex = new Map()
    const dayMap = {}
    for (const [iso, services] of Object.entries(byDate)) {
      const set = new Set()
      for (const s of services) for (const t of timesByService.get(s) || []) set.add(t)
      if (set.size === 0) continue
      const list = [...set].sort()
      const key = list.join(',')
      if (!keyIndex.has(key)) keyIndex.set(key, timetables.push(list) - 1)
      dayMap[iso] = keyIndex.get(key)
    }
    return { number: f.number, headsign: f.headsign, stop: f.stop, timetables, days: dayMap }
  })
  return { generated: from, lines }
}

async function main(out) {
  if (!out) throw new Error('Usage: node scripts/sync/bus.mjs <out.json>')
  const res = await fetch(GTFS_URL, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`GTFS download: HTTP ${res.status}`)
  const files = unzip(Buffer.from(await res.arrayBuffer()))
  const table = (name) => {
    if (!files[`${name}.txt`]) return undefined
    return parseCsv(files[`${name}.txt`].toString('utf8'))
  }
  const tables = {}
  for (const name of ['routes', 'trips', 'stops', 'stop_times', 'calendar', 'calendar_dates']) tables[name] = table(name)
  for (const name of ['routes', 'trips', 'stops', 'stop_times']) if (!tables[name]) throw new Error(`${name}.txt missing from the GTFS`)

  const today = new Date().toISOString().slice(0, 10)
  const data = buildTimetable(tables, today)
  // No departure at all is more likely a broken feed than a real timetable:
  // keep the previous file rather than blanking the panel.
  for (const l of data.lines) {
    if (Object.keys(l.days).length === 0) throw new Error(`Line ${l.number}: no departure in the next ${HORIZON_DAYS} days; keeping the previous file`)
  }
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify(data) + '\n')
  for (const l of data.lines) {
    console.log(`${out}: line ${l.number}, ${Object.keys(l.days).length} days, ${l.timetables.length} timetables`)
  }
}

// Run only when called directly, not when imported by the tests.
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main(process.argv[2]).catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
}
