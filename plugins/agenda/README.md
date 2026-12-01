# Plugin: agenda

La semaine en cours de mes agendas Google (jusqu'à trois), du lundi au
dimanche, plus les événements à venir des deux semaines suivantes.

## Installer sur TRMNL

Sur trmnl.com : **Plugins → Private Plugin → Add Private Plugin**. Remplis
les champs ci-dessous. Ceux qui ne sont pas listés restent tels quels.

| Champ | Valeur |
| ----- | ------ |
| **Nom** | `Agenda` |
| **Strategy** | `Static` |
| **Static data** (le champ JSON qui apparaît) | `{}` |
| **Form Fields** | le bloc ci-dessous (`npm run copy -- agenda fields`) |
| **Allow self-signed certificate** | désactivé |
| **Enable OAuth Authentication?** | désactivé |
| **Fastest refresh rate** | vide |
| **Remove bleed margin?** | `No` |
| **Enable Dark Mode?** | `No` |
| **Framework CSS version** | `v3.4.7` |

**Form Fields**, à copier tel quel :

```yaml
- keyname: ical_url_1
  field_type: password
  name: Agenda 1, adresse iCal secrète
  description: 'Google Agenda → paramètres de l''agenda → Intégrer l''agenda → Adresse secrète au format iCal.'
  placeholder: https://calendar.google.com/calendar/ical/…/private-…/basic.ics
- keyname: name_1
  field_type: string
  name: Agenda 1, nom
  description: Nom court, affiché sous ses événements quand il y a plusieurs agendas.
  default: Perso
- keyname: ical_url_2
  field_type: password
  name: Agenda 2, adresse iCal secrète
  description: Facultatif.
  optional: true
- keyname: name_2
  field_type: string
  name: Agenda 2, nom
  default: Famille
  optional: true
- keyname: ical_url_3
  field_type: password
  name: Agenda 3, adresse iCal secrète
  description: Facultatif.
  optional: true
- keyname: name_3
  field_type: string
  name: Agenda 3, nom
  optional: true
```

Clique sur **Enregistrer**. Dans les réglages du plugin, pour chaque agenda
à afficher (de 1 à 3) :

- **Agenda N, adresse iCal secrète** : dans Google Agenda, ouvre les
  paramètres de l'agenda → **Intégrer l'agenda** → copie l'**Adresse secrète
  au format iCal**.
- **Agenda N, nom** : un nom court (`Perso`, `Famille`, `Travail`…). Avec
  plusieurs agendas, il s'affiche sous chaque événement.

Laisse vides les agendas que tu n'utilises pas.

Puis **Modifier le balisage**. Pour copier un fichier, lance sa commande dans
le terminal du projet, puis colle (Ctrl+V) dans l'onglet :

| Onglet (en bas) | Commande pour copier |
| ------ | -------------------- |
| **Code**, avec **Full** sélectionné en haut | `npm run copy -- agenda full` |
| **Shared** | `npm run copy -- agenda shared` |
| **Serverless**, langage **Node** (obligatoire) | `npm run copy -- agenda serverless` |

Clique sur **Save**. La prévisualisation doit montrer la semaine en cours.
Si elle affiche « Agenda indisponible », la ligne « Reçu : … » en dessous dit
pourquoi : envoie-la. Si un seul agenda échoue, les autres s'affichent quand
même.

**Rafraîchissement** : dans les réglages du plugin, **Hourly** suffit.

**Ajouter ou modifier un événement** : directement dans Google Agenda.
L'écran se met à jour au rafraîchissement suivant (Google peut mettre
quelques heures à publier les changements dans l'adresse iCal).

**Mettre à jour** après une nouvelle version : recopie seulement les
fichiers modifiés (voir [CHANGELOG.md](CHANGELOG.md)).

## Development

The current week, Monday to Sunday, as a 4 × 2 grid: Monday to Thursday on
top, Friday to Sunday and **À venir** below, split by a rule. Each cell is a
heading ("Lundi 30", bold for today, regular otherwise) and its events, or
"Rien". The whole week shows, past days and today's past events included;
past days' text is lighter (`text--gray-30`: `gray-45` was clearer on
4-bit but its dithering made it hard to read on 1-bit).

Events are laid out like the menu's courses: an `.item` whose empty `.meta`
draws the bar on the left, then the time ("10h30", "9h"), the title
(clamped to 2 lines) and the calendar's name as an outlined badge (only with
two or more calendars). All-day events come first, on a light gray
background (`bg--gray-75`), without a time.

**À venir** lists the **one-off** events of the 14 days after Sunday, each
once on its first day, prefixed with it ("Sam 12 · 20h"). Recurring events
are left out (a weekly class would fill the cell); a moved occurrence of a
recurring event counts as one-off.

Events are `.item`s so the framework's overflow pass can hide the ones that
do not fit in a cell behind an "and N more" counter (worded by trmnl.com's
own translations; the local preview has none and shows English). Title bar:
"Semaine du 30 novembre au 6 décembre" and today's date.

- **Views:** `full` only.
- **Framework:** pinned to 3.4.7 in `src/settings.yml`.
- **Data:** private, never in this repo. Strategy Static: on trmnl.com the
  serverless runtime calls `run(input)`, which reads `ical_url_1..3` and
  `name_1..3` from the form fields, downloads the calendars in parallel
  (4 s timeout each) and passes them to `transform()`. A calendar that fails
  is skipped and named in `received`; the error message itself is never
  returned (it may contain the secret URL).
- **iCal support** (`src/transform.js`, no library, no `Intl`):
  `RRULE` with `FREQ` DAILY / WEEKLY / MONTHLY / YEARLY, `INTERVAL`, `COUNT`,
  `UNTIL`, `BYDAY` (with ordinals: `1WE`, `-1FR`), `BYMONTHDAY`, `BYMONTH`;
  `EXDATE`; moved or cancelled occurrences (`RECURRENCE-ID`); all-day and
  multi-day events; UTC times converted to Europe/Paris, `TZID` times taken
  as local (Google writes the calendar's zone). An evening running past
  midnight (until 06:00) is not repeated the next day.
- **Preview:** `npm run dev`, then `/agenda/full`. Fixtures are scenarios
  (`?fixture=single`, `long`, `empty`, `unavailable`);
  `?now=2026-12-01T19:00:00%2B01:00` changes the time.
- **Tests:** `npm test` runs `tests/transform.test.mjs`: week bounds,
  recurrence rules, exceptions, time zones, À venir, calendar names, and
  `run()` with a mocked `fetch`.

## Merge variables (transform output)

| Key | Type | Notes |
| --- | ---- | ----- |
| `available` | boolean | `false` when no calendar could be read. |
| `received` | string | Why a calendar is missing ("calendrier 2 : HTTP 404"), or the input's shape when none could be read; `""` otherwise. Never the URL. |
| `today_label` | string | "1er décembre 2026". Always set. |
| `week_label` | string | "du 30 novembre au 6 décembre", "du 7 au 13 décembre". |
| `days` | `{ weekday, day, today, past, events[] }[]` | Always 7, Monday to Sunday. `weekday` "Lundi", `day` "1er". |
| `days[].events` | `{ time, title, calendar }[]` | All-day first (`time` `""`), then by time. `time` "10h30", "9h". `calendar` `""` with a single calendar. |
| `upcoming` | `{ day_label, time, title, calendar }[]` | One-off events of the 14 days after Sunday, by date. `day_label` "Sam 12". |

## Fixtures

`fixtures/inputs/perso.ics` and `famille.ics` are Google Calendar exports
with **invented** events (real calendars are private), covering the rules
above. Each `fixtures/<scenario>.json` is `{ now, input }`, `input` being
`{ calendars: [{ name, ics }] }` with `ics` a path under `inputs/` or inline
text:

| Scenario | When | Shows |
| -------- | ---- | ----- |
| `default` | Tuesday 1 Dec, 10:00, Perso + Famille | Week of 30 Nov: names, recurrences, exceptions, all-day and multi-day events; À venir |
| `single` | Same, Perso only | No calendar names |
| `long` | Same, + 12 events on Wednesday | Overflow counter |
| `empty` | An empty calendar | "Rien" in every cell |
| `unavailable` | Input `{}` | "Agenda indisponible" + reason |
