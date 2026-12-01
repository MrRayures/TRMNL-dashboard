// TRMNL transform (plain JS: no network, no Intl, 1 s max). Works in both
// runtimes, default (transform) and serverless (run).
// Paste into the plugin's "Serverless" tab (language: Node) on trmnl.com.
//
// Input: our bus.json, built weekly from the Möbius GTFS by
// scripts/sync/bus.mjs: { generated, lines: [{ number, headsign, stop,
// timetables: [["06:06", ...]], days: { "2026-12-01": 0 } }] }.
// Output: the merge variables full.liquid renders (see ../README.md): for
// each line, the next departures from now (Europe/Paris).

const WEEKDAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi']
const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
]
const SHOWN = 5
const DAY = 86400e3

// Local time in Europe/Paris as a Date whose UTC fields read as Paris time.
// No Intl in this runtime, so apply the EU DST rule by hand: UTC+2 from the
// last Sunday of March 01:00 UTC to the last Sunday of October 01:00 UTC,
// UTC+1 otherwise.
function parisClock(now) {
  const year = now.getUTCFullYear()
  const lastSunday = (month) => {
    const last = new Date(Date.UTC(year, month + 1, 0))
    return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), 1)
  }
  const t = now.getTime()
  const offset = t >= lastSunday(2) && t < lastSunday(9) ? 2 : 1
  return new Date(t + offset * 3600e3)
}

const isoOf = (d) => d.toISOString().slice(0, 10)
const shift = (iso, days) => isoOf(new Date(Date.parse(`${iso}T12:00:00Z`) + days * DAY))
const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
const pad = (n) => String(n).padStart(2, '0')
const hhmm = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`

// "2026-12-01" → "1er décembre 2026"
function dateLabel(iso) {
  const d = new Date(`${iso}T12:00:00Z`)
  const day = d.getUTCDate() === 1 ? '1er' : String(d.getUTCDate())
  return `${day} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

// Departure minutes (from the day's midnight) of one line on a date. GTFS
// times past midnight ("24:10") belong to the previous service day: they are
// added to the next date, and dropped from their own.
// With `tonight`, the date's own past-midnight times are kept too (as 1440+),
// so that late in the evening the 00:20 bus still shows.
function timesOn(line, iso, tonight) {
  const table = (date) => {
    const i = line.days ? line.days[date] : undefined
    return typeof i === 'number' && Array.isArray(line.timetables[i]) ? line.timetables[i] : []
  }
  const own = table(iso).map(minutes).filter((m) => tonight || m < 1440)
  const late = table(shift(iso, -1)).map(minutes).filter((m) => m >= 1440).map((m) => m - 1440)
  return late.concat(own).sort((a, b) => a - b)
}

function shapeLine(line, today, nowMinutes) {
  const departures = timesOn(line, today, true).filter((m) => m >= nowMinutes).slice(0, SHOWN).map(hhmm)
  // None left today: the first departure of the next day with service.
  let next_label = ''
  if (departures.length === 0) {
    for (let i = 1; i <= 7; i++) {
      const date = shift(today, i)
      const times = timesOn(line, date)
      if (times.length === 0) continue
      const day = i === 1 ? 'Demain' : WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]
      next_label = `${day} à ${hhmm(times[0])}`
      break
    }
  }
  return {
    number: String(line.number || ''),
    headsign: String(line.headsign || ''),
    stop: String(line.stop || ''),
    departures,
    next_label,
  }
}

function transform(input) {
  const data = input && Array.isArray(input.lines) ? input : input && input.data && Array.isArray(input.data.lines) ? input.data : { lines: [] }
  const clock = parisClock(new Date())
  const today = isoOf(clock)
  const nowMinutes = clock.getUTCHours() * 60 + clock.getUTCMinutes()
  return {
    today_label: dateLabel(today),
    updated_at: hhmm(nowMinutes),
    lines: data.lines.filter((l) => l && Array.isArray(l.timetables)).map((l) => shapeLine(l, today, nowMinutes)),
  }
}

// The trmnl.com editor ("Serverless" tab) may run this file in the default
// runtime, which calls transform(input), or the serverless one, which calls
// run(input): define both.
function run(input) {
  return transform(input)
}
