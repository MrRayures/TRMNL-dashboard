// node --test: the agenda transform against two Google-format calendars
// (invented events: real calendars are private) and the serverless run().
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { runTransform } from '../../../scripts/run-transform.mjs'

const here = (p) => new URL(p, import.meta.url)
const code = readFileSync(here('../src/transform.js'), 'utf8')
const perso = readFileSync(here('../fixtures/inputs/perso.ics'), 'utf8')
const famille = readFileSync(here('../fixtures/inputs/famille.ics'), 'utf8')
const both = { calendars: [{ name: 'Perso', ics: perso }, { name: 'Famille', ics: famille }] }
const run = (now, input = both) => runTransform(code, input, now)
const fmt = (e) => `${e.time || 'jour'} ${e.title}${e.calendar ? ` [${e.calendar}]` : ''}`
const day = (out, n) => out.days.find((d) => d.day === n).events.map(fmt)
const titles = (out, n) => out.days.find((d) => d.day === n).events.map((e) => e.title)
const ics = (...events) => `BEGIN:VCALENDAR\nVERSION:2.0\n${events.map((e) => `BEGIN:VEVENT\n${e}\nEND:VEVENT`).join('\n')}\nEND:VCALENDAR\n`
const one = (text) => ({ calendars: [{ name: 'Perso', ics: text }] })
const TUESDAY = '2026-12-01T10:00:00+01:00'

test('the current week, Monday to Sunday, labels', () => {
  const out = run(TUESDAY)
  assert.equal(out.available, true)
  assert.equal(out.today_label, '1er décembre 2026')
  assert.equal(out.week_label, 'du 30 novembre au 6 décembre')
  assert.deepEqual(out.days.map((d) => `${d.weekday} ${d.day}`), [
    'Lundi 30', 'Mardi 1er', 'Mercredi 2', 'Jeudi 3', 'Vendredi 4', 'Samedi 5', 'Dimanche 6',
  ])
  assert.deepEqual(out.days.map((d) => d.today), [false, true, false, false, false, false, false])
  assert.deepEqual(out.days.map((d) => d.past), [true, false, false, false, false, false, false])
  // On Sunday, still this week; on Monday, the new one.
  assert.equal(run('2026-12-06T20:00:00+01:00').days[6].today, true)
  assert.equal(run('2026-12-07T08:00:00+01:00').week_label, 'du 7 au 13 décembre')
})

test('every event of the week, past ones included, times in French, folded titles whole', () => {
  const out = run(TUESDAY)
  assert.deepEqual(day(out, '30'), ["8h30 Réunion d'équipe [Perso]"])
  assert.deepEqual(day(out, '1er'), [
    '9h Dentiste [Perso]',
    "14h30 Point projet avec l'équipe produit, préparation de la démo de fin d'année [Perso]",
    '18h30 Sport [Perso]',
  ])
})

test('recurrences: weekly BYDAY, monthly 1WE, yearly, COUNT; sorted by time across calendars', () => {
  const out = run(TUESDAY)
  assert.deepEqual(day(out, '2'), ['12h Déjeuner Camille [Perso]', '14h Piscine Léa [Famille]', "17h Réunion parents d'élèves [Famille]"])
  assert.ok(titles(out, '6').includes('Saint-Nicolas'))
  // COUNT=30 weekly from 2 Sep 2026: the last one is 24 Mar 2027.
  assert.ok(titles(run('2027-03-23T08:00:00+01:00'), '24').includes('Piscine Léa'))
  assert.ok(!titles(run('2027-03-30T08:00:00+02:00'), '31').includes('Piscine Léa'))
})

test('exceptions: EXDATE, cancelled and moved occurrences', () => {
  const out = run(TUESDAY)
  assert.deepEqual(day(out, '3'), []) // Thursday's Sport excluded
  assert.ok(!titles(out, '4').includes('Covoiturage')) // cancelled this Friday
  const next = run('2026-12-07T08:00:00+01:00')
  assert.ok(day(next, '7').includes("10h Réunion d'équipe (décalée) [Perso]"))
  assert.ok(!day(next, '7').includes("8h30 Réunion d'équipe [Perso]"))
})

test('all-day first, multi-day spread, UTC converted, evening past midnight not repeated', () => {
  const out = run(TUESDAY)
  assert.deepEqual(day(out, '4'), ['jour Congé [Perso]', '20h Cinéma [Perso]'])
  assert.deepEqual(day(out, '5'), ['jour Week-end chez Mamie [Famille]', '10h Marché de Noël [Perso]', '22h Soirée chez Max [Perso]'])
  assert.deepEqual(day(out, '6'), ['jour Saint-Nicolas [Famille]', 'jour Week-end chez Mamie [Famille]'])
})

test('À venir: one-off events of the next two weeks, once each, recurring ones left out', () => {
  assert.deepEqual(run(TUESDAY).upcoming.map((e) => `${e.day_label} ${fmt(e)}`), [
    "Lun 7 10h Réunion d'équipe (décalée) [Perso]", // a moved occurrence is one-off
    'Sam 12 20h Anniversaire de Paul [Perso]',
    "Mar 15 18h30 Spectacle de Noël de l'école [Famille]",
    'Sam 19 jour Vacances de Noël [Famille]', // multi-day: listed once
  ])
  // An event that started this week is not repeated in À venir.
  assert.ok(!run(TUESDAY).upcoming.some((e) => e.title === 'Week-end chez Mamie'))
})

test('a multi-day event started before this week still shows', () => {
  const out = run('2026-12-07T09:00:00+01:00')
  assert.ok(titles(out, '7').includes('Week-end chez Mamie'))
  assert.ok(!titles(out, '8').includes('Week-end chez Mamie'))
})

test('summer time: UTC events land at the right local hour, today follows Paris', () => {
  const input = one(ics('DTSTART:20270615T060000Z\nDTEND:20270615T070000Z\nUID:x\nSUMMARY:Train'))
  const out = run('2027-06-14T22:30:00Z', input) // 00:30 on Tuesday 15 in Paris
  const tuesday = out.days.find((d) => d.today)
  assert.equal(tuesday.day, '15')
  assert.deepEqual(tuesday.events, [{ time: '8h', title: 'Train', calendar: '' }])
})

test('monthly last Friday, every-two-weeks, UNTIL', () => {
  const input = one(
    ics(
      'DTSTART;TZID=Europe/Paris:20260130T180000\nRRULE:FREQ=MONTHLY;BYDAY=-1FR\nUID:a\nSUMMARY:Apéro',
      'DTSTART;TZID=Europe/Paris:20261123T090500\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO\nUID:b\nSUMMARY:Bi-mensuel',
      'DTSTART;VALUE=DATE:20261101\nRRULE:FREQ=DAILY;UNTIL=20261222\nUID:c\nSUMMARY:Avent',
    ),
  )
  const out = run('2026-12-21T08:00:00+01:00', input) // Monday 21 → Sunday 27
  assert.deepEqual(day(out, '21'), ['jour Avent', '9h05 Bi-mensuel']) // 23 Nov + 4 weeks
  assert.deepEqual(titles(out, '22'), ['Avent'])
  assert.deepEqual(titles(out, '23'), [])
  assert.deepEqual(titles(out, '25'), ['Apéro']) // last Friday of December
  // 28 Dec: an off week for Bi-mensuel (7, 21 Dec, 4 Jan), and Avent is over.
  assert.deepEqual(titles(run('2026-12-28T08:00:00+01:00', input), '28'), [])
})

test('one calendar: no calendar names', () => {
  const out = run(TUESDAY, { calendars: [{ name: 'Perso', ics: perso }] })
  assert.ok([...out.days.flatMap((d) => d.events), ...out.upcoming].every((e) => e.calendar === ''))
})

test('no usable calendar: unavailable, complete output with a reason', () => {
  for (const input of [{}, null, { calendars: [{ name: 'X', ics: '<html>' }] }]) {
    const out = run(TUESDAY, input)
    assert.equal(out.available, false)
    assert.equal(out.days.length, 7)
    assert.deepEqual(out.upcoming, [])
    assert.ok(out.received)
  }
})

// run() as the serverless runtime calls it: form fields in the input, fetch
// allowed. Mocked fetch; the secret URL must never reach the output.
async function serverless(fields, responses) {
  const context = vm.createContext({
    Date,
    AbortSignal,
    fetch: async (url) => {
      const r = responses[url]
      if (r instanceof Error) throw r
      return { ok: r !== undefined, status: r === undefined ? 404 : 200, text: async () => r }
    },
  })
  vm.runInContext(code, context)
  return JSON.parse(JSON.stringify(await vm.runInContext('run', context)({ trmnl: { plugin_settings: { custom_fields_values: fields } } })))
}

test('run(): fetches every configured calendar, keeps the others when one fails', async () => {
  const secret1 = 'https://calendar.google.com/calendar/ical/a/private-SECRET1/basic.ics'
  const secret2 = 'webcal://calendar.google.com/calendar/ical/b/private-SECRET2/basic.ics'
  const ok = await serverless(
    { ical_url_1: secret1, name_1: 'Perso', ical_url_2: secret2, name_2: 'Famille', ical_url_3: '' },
    { [secret1]: perso, [secret2.replace('webcal', 'https')]: famille },
  )
  assert.equal(ok.available, true)
  const cals = new Set(ok.days.flatMap((d) => d.events).map((e) => e.calendar))
  assert.deepEqual([...cals].sort(), ['Famille', 'Perso'])

  const partial = await serverless({ ical_url_1: secret1, name_1: 'Perso', ical_url_2: secret2, name_2: 'Famille' }, { [secret1]: perso })
  assert.equal(partial.available, true)
  assert.equal(partial.received, 'calendrier 2 : HTTP 404')

  const down = await serverless({ ical_url_1: secret1 }, { [secret1]: new Error(`getaddrinfo failed for ${secret1}`) })
  assert.equal(down.available, false)
  assert.ok(!JSON.stringify(down).includes('SECRET'))

  const none = await serverless({}, {})
  assert.equal(none.available, false)
  assert.match(none.received, /ical_url_1/)
})
