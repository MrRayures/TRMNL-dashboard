// TRMNL transform. Paste into the plugin's "Serverless" tab (language: Node)
// on trmnl.com; strategy Static. run() (serverless: fetch allowed, 5 s)
// downloads the calendars; transform() (plain JS, no network) parses the
// .ics texts and is what the local preview and the tests run.
//
// Input of transform(): { calendars: [{ name, ics }] }, one entry per
// configured Google Calendar (secret iCal address in the form fields
// ical_url_1..3, short name in name_1..3).
// Output: the merge variables full.liquid renders (see ../README.md): the
// current week, Monday to Sunday, each day with its events, then the events
// of the following weeks ("À venir"). Each event carries its calendar's name
// when there are several calendars.

// How many days after this week's Sunday "À venir" covers.
const UPCOMING_DAYS = 14
const WEEKDAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi']
const SHORT_WEEKDAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam']
const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
]
const BYDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }
const DAY = 86400e3
// How far back a recurring event's occurrences are looked for, so that a
// multi-day event started before today still shows.
const LOOKBACK_DAYS = 31

// --- dates: "YYYY-MM-DD" strings, minutes from local midnight ---

const pad = (n) => String(n).padStart(2, '0')
const toDate = (iso) => new Date(`${iso}T12:00:00Z`)
const isoOf = (d) => d.toISOString().slice(0, 10)
const addDays = (iso, n) => isoOf(new Date(toDate(iso).getTime() + n * DAY))
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY)
const weekday = (iso) => toDate(iso).getUTCDay()
const dayNumber = (iso) => (iso.slice(8) === '01' ? '1er' : String(Number(iso.slice(8))))

// Europe/Paris offset in hours at a UTC instant. No Intl in the default
// runtime: UTC+2 from the last Sunday of March 01:00 UTC to the last Sunday
// of October 01:00 UTC, UTC+1 otherwise.
function parisOffset(t) {
  const year = new Date(t).getUTCFullYear()
  const lastSunday = (month) => {
    const last = new Date(Date.UTC(year, month + 1, 0))
    return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), 1)
  }
  return t >= lastSunday(2) && t < lastSunday(9) ? 2 : 1
}

// A UTC instant → { date, min } in Paris.
function parisLocal(t) {
  const d = new Date(t + parisOffset(t) * 3600e3)
  return { date: isoOf(d), min: d.getUTCHours() * 60 + d.getUTCMinutes() }
}

// "1er décembre", "du 1er au 7 décembre", "du 29 décembre au 4 janvier"
const longDate = (iso) => `${dayNumber(iso)} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`
function rangeLabel(from, to) {
  if (from.slice(0, 7) === to.slice(0, 7)) return `du ${dayNumber(from)} au ${longDate(to)}`
  return `du ${longDate(from)} au ${longDate(to)}`
}

// --- iCal parsing ---

// An iCal date or date-time value → { date, min? } in Paris time. Values in
// UTC ("Z") are converted; TZID or floating values are taken as local time
// (Google writes the calendar's own zone, Europe/Paris here).
function parseWhen(params, value) {
  const m = String(value).trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/)
  if (!m) return null
  const date = `${m[1]}-${m[2]}-${m[3]}`
  if (m[4] === undefined || /VALUE=DATE(?!-)/i.test(params)) return { date }
  if (m[7]) return parisLocal(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)))
  return { date, min: Number(m[4]) * 60 + Number(m[5]) }
}

const unescape = (v) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim()

// iCal text → raw VEVENTs (continuation lines unfolded).
function parseEvents(text) {
  const lines = String(text).replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const events = []
  let ev = null
  let depth = 0 // nested components (VALARM) are skipped
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') (ev = { exdates: [] }), (depth = 0)
    else if (line === 'END:VEVENT') {
      if (ev && ev.start) events.push(ev)
      ev = null
    } else if (ev && line.startsWith('BEGIN:')) depth++
    else if (ev && line.startsWith('END:')) depth--
    else if (ev && depth === 0) {
      const colon = line.indexOf(':')
      if (colon === -1) continue
      const head = line.slice(0, colon)
      const params = head.includes(';') ? head.slice(head.indexOf(';')) : ''
      const name = head.split(';')[0].toUpperCase()
      const value = line.slice(colon + 1)
      if (name === 'SUMMARY') ev.summary = unescape(value)
      else if (name === 'UID') ev.uid = value.trim()
      else if (name === 'DTSTART') ev.start = parseWhen(params, value)
      else if (name === 'DTEND') ev.end = parseWhen(params, value)
      else if (name === 'RRULE') ev.rrule = parseRule(value)
      else if (name === 'EXDATE') for (const v of value.split(',')) ev.exdates.push(parseWhen(params, v))
      else if (name === 'RECURRENCE-ID') ev.recurrenceId = parseWhen(params, value)
      else if (name === 'STATUS') ev.status = value.trim().toUpperCase()
    }
  }
  return events
}

// "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;UNTIL=20270101T000000Z"
function parseRule(value) {
  const r = {}
  for (const part of value.split(';')) {
    const [k, v] = part.split('=')
    if (k && v) r[k.toUpperCase()] = v
  }
  return {
    freq: r.FREQ,
    interval: Math.max(1, Number(r.INTERVAL) || 1),
    count: r.COUNT ? Number(r.COUNT) : 0,
    until: r.UNTIL ? parseWhen('', r.UNTIL).date : '',
    byday: r.BYDAY
      ? r.BYDAY.split(',').map((d) => {
          const m = d.match(/^([+-]?\d+)?([A-Z]{2})$/)
          return m ? { n: m[1] ? Number(m[1]) : 0, day: BYDAY[m[2]] } : null
        }).filter((d) => d && d.day !== undefined)
      : [],
    bymonthday: r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number) : [],
    bymonth: r.BYMONTH ? r.BYMONTH.split(',').map(Number) : [],
  }
}

// Does `rule`, started on `start`, produce an occurrence on `date`?
// (COUNT is handled by the caller.)
function matches(rule, start, date) {
  if (date < start) return false
  const [y0, m0] = [Number(start.slice(0, 4)), Number(start.slice(5, 7))]
  const [y, m, d] = [Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8))]
  const dow = weekday(date)
  if (rule.bymonth.length && !rule.bymonth.includes(m)) return false
  const plainDays = rule.byday.filter((b) => !b.n).map((b) => b.day)

  if (rule.freq === 'DAILY') {
    if (plainDays.length && !plainDays.includes(dow)) return false
    return daysBetween(start, date) % rule.interval === 0
  }
  if (rule.freq === 'WEEKLY') {
    const days = plainDays.length ? plainDays : [weekday(start)]
    if (!days.includes(dow)) return false
    // Weeks start on Monday (WKST=MO, Google's default).
    const monday = (iso) => addDays(iso, -((weekday(iso) + 6) % 7))
    return (daysBetween(monday(start), monday(date)) / 7) % rule.interval === 0
  }
  if (rule.freq === 'MONTHLY') {
    if (((y - y0) * 12 + (m - m0)) % rule.interval !== 0) return false
    if (rule.bymonthday.length) {
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
      return rule.bymonthday.some((n) => (n > 0 ? n : last + 1 + n) === d)
    }
    if (rule.byday.length) return rule.byday.some((b) => b.day === dow && nthOk(b.n, y, m, d))
    return d === Number(start.slice(8))
  }
  if (rule.freq === 'YEARLY') {
    if ((y - y0) % rule.interval !== 0) return false
    if (rule.byday.length && rule.bymonth.length) return rule.byday.some((b) => b.day === dow && nthOk(b.n, y, m, d))
    return date.slice(5) === start.slice(5)
  }
  return false
}

// "2TU" = second Tuesday of the month, "-1FR" = last Friday; 0 = any.
function nthOk(n, y, m, d) {
  if (!n) return true
  if (n > 0) return Math.ceil(d / 7) === n
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Math.ceil((last - d + 1) / 7) === -n
}

// Occurrence start dates of an event in [from, to].
function occurrenceDates(ev, from, to) {
  const start = ev.start.date
  if (!ev.rrule) return start >= from && start <= to ? [start] : []
  const rule = ev.rrule
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(rule.freq)) return start >= from && start <= to ? [start] : []
  const last = rule.until && rule.until < to ? rule.until : to
  const out = []
  if (rule.count) {
    // Counting needs every occurrence from the start; capped for the 1 s budget.
    let n = 0
    for (let date = start, i = 0; date <= last && n < rule.count && i < 4000; date = addDays(date, 1), i++) {
      if (!matches(rule, start, date)) continue
      n++
      if (date >= from) out.push(date)
    }
    return out
  }
  for (let date = from > start ? from : start; date <= last; date = addDays(date, 1)) {
    if (matches(rule, start, date)) out.push(date)
  }
  return out
}

const sameWhen = (a, b) => a && b && a.date === b.date && (a.min === undefined || b.min === undefined || a.min === b.min)

// --- shaping ---

// Spread one occurrence over the days it covers, as day entries; `first`
// marks the first day shown.
// { date, min?, endDate, endMin? } → [{ date, first, time, sort }]
function spread(occ, from, to) {
  const out = []
  const allDay = occ.min === undefined
  // An all-day DTEND is exclusive; a timed event ending at 00:00 ends the day before.
  let lastDay = occ.endDate
  if (allDay || occ.endMin === 0) lastDay = occ.endDate > occ.date ? addDays(occ.endDate, -1) : occ.date
  for (let date = occ.date; date <= lastDay && date <= to; date = addDays(date, 1)) {
    if (date < from) continue
    // An evening running past midnight (until 06:00) is not shown the next day.
    if (!allDay && date !== occ.date && date === occ.endDate && occ.endMin <= 360) continue
    const first = date === occ.date || date === from
    if (!allDay && date === occ.date) out.push({ date, first, time: frenchTime(occ.min), sort: occ.min })
    else out.push({ date, first, time: '', sort: -1 })
  }
  return out
}

// 630 → "10h30", 600 → "10h", 545 → "9h05"
const frenchTime = (min) => `${Math.floor(min / 60)}h${min % 60 ? pad(min % 60) : ''}`

function shapeAgenda(calendars, now) {
  const today = parisLocal(now.getTime()).date
  const monday = addDays(today, -((weekday(today) + 6) % 7))
  const sunday = addDays(monday, 6)
  const lastDay = addDays(sunday, UPCOMING_DAYS)
  const lookFrom = addDays(monday, -LOOKBACK_DAYS)
  const names = calendars.length > 1
  const entries = []

  calendars.forEach((cal, ci) => {
    const events = parseEvents(cal.ics).filter((e) => e.summary)
    // Moved or cancelled single occurrences, by event UID.
    const overrides = {}
    for (const e of events) if (e.recurrenceId && e.uid) (overrides[e.uid] = overrides[e.uid] || []).push(e.recurrenceId)

    for (const ev of events) {
      if (ev.status === 'CANCELLED') continue
      const end = ev.end || (ev.start.min === undefined ? { date: addDays(ev.start.date, 1) } : ev.start)
      const spanDays = daysBetween(ev.start.date, end.date)
      for (const date of occurrenceDates(ev, lookFrom, lastDay)) {
        const occStart = { date, min: ev.start.min }
        if (ev.rrule && ev.exdates.some((x) => sameWhen(x, occStart))) continue
        if (ev.rrule && ev.uid && (overrides[ev.uid] || []).some((x) => sameWhen(x, occStart))) continue
        const occ = { date, min: ev.start.min, endDate: addDays(date, spanDays), endMin: end.min }
        for (const e of spread(occ, monday, lastDay)) {
          entries.push({ ...e, title: ev.summary, calendar: names ? cal.name : '', cal: ci, recurring: Boolean(ev.rrule) })
        }
      }
    }
  })

  const order = (a, b) => a.date.localeCompare(b.date) || a.sort - b.sort || a.cal - b.cal || a.title.localeCompare(b.title)
  const days = []
  for (let i = 0; i < 7; i++) {
    const date = addDays(monday, i)
    const events = entries
      .filter((e) => e.date === date)
      .sort(order)
      .map((e) => ({ time: e.time, title: e.title, calendar: e.calendar }))
    days.push({ weekday: WEEKDAYS[weekday(date)], day: dayNumber(date), today: date === today, past: date < today, events })
  }
  // Following weeks: one-off events only (a weekly class would fill the
  // list), each once, on its first day. A moved occurrence is one-off.
  const upcoming = entries
    .filter((e) => e.date > sunday && e.first && !e.recurring)
    .sort(order)
    .map((e) => ({ day_label: `${SHORT_WEEKDAYS[weekday(e.date)]} ${dayNumber(e.date)}`, time: e.time, title: e.title, calendar: e.calendar }))

  return {
    available: true,
    received: '',
    today_label: `${longDate(today)} ${today.slice(0, 4)}`,
    week_label: rangeLabel(monday, sunday),
    days,
    upcoming,
  }
}

function emptyAgenda(now, received) {
  const out = shapeAgenda([], now)
  out.available = false
  out.received = received
  return out
}

// What the input looks like, without its content (it is private): shown on
// the "Agenda indisponible" screen to diagnose a deployment.
function describe(input) {
  if (input === null) return 'null'
  if (Array.isArray(input)) return `array(${input.length})`
  if (typeof input !== 'object') return typeof input
  return `object { ${Object.keys(input).slice(0, 6).join(', ')} }`
}

function transform(input) {
  const list = input && Array.isArray(input.calendars) ? input.calendars : []
  const calendars = list
    .filter((c) => c && typeof c.ics === 'string' && c.ics.includes('BEGIN:VCALENDAR'))
    .map((c, i) => ({ name: String(c.name || '').trim() || `Agenda ${i + 1}`, ics: c.ics }))
  if (calendars.length === 0) return emptyAgenda(new Date(), list.length ? 'calendrier illisible' : describe(input))
  return shapeAgenda(calendars, new Date())
}

// The form field values, wherever TRMNL puts them in the input
// (input.trmnl.plugin_settings.custom_fields_values, top level...).
function fieldValues(input, depth = 0) {
  if (!input || typeof input !== 'object' || depth > 5) return null
  if (Object.keys(input).some((k) => /^ical_url_\d$/.test(k))) return input
  for (const value of Object.values(input)) {
    const found = fieldValues(value, depth + 1)
    if (found) return found
  }
  return null
}

// Serverless runtime (Node, internet allowed), the one the plugin uses on
// trmnl.com: TRMNL polling only accepts JSON, so the plugin uses the Static
// strategy and run() downloads each .ics itself, in parallel.
async function run(input) {
  if (input && Array.isArray(input.calendars)) return transform(input)
  const fields = fieldValues(input)
  const wanted = [1, 2, 3]
    .map((i) => ({
      name: fields && typeof fields[`name_${i}`] === 'string' ? fields[`name_${i}`] : '',
      url: fields && typeof fields[`ical_url_${i}`] === 'string' ? fields[`ical_url_${i}`].trim().replace(/^webcal:\/\//i, 'https://') : '',
    }))
    .filter((c) => c.url)
  if (wanted.length === 0) return emptyAgenda(new Date(), `pas de champ ical_url_1 ; ${describe(input)}`)
  const results = await Promise.all(
    wanted.map(async (c, i) => {
      try {
        const res = await fetch(c.url, { signal: AbortSignal.timeout(4000) })
        if (!res.ok) return { error: `calendrier ${i + 1} : HTTP ${res.status}` }
        return { name: c.name, ics: await res.text() }
      } catch (e) {
        return { error: `calendrier ${i + 1} : erreur réseau (${e.name})` } // never the message: it may contain the secret URL
      }
    }),
  )
  const ok = results.filter((r) => !r.error)
  if (ok.length === 0) return emptyAgenda(new Date(), results.map((r) => r.error).join(', '))
  const out = transform({ calendars: ok })
  // One calendar failing must not blank the others: say which one is missing.
  out.received = results.filter((r) => r.error).map((r) => r.error).join(', ')
  return out
}
