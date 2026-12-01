# Plugin: bus

Prochains passages des bus Möbius (Angoulême) : ligne 9 à l'arrêt
Transformateur et ligne 3 à l'arrêt Nautilis, d'après les horaires théoriques.

## Installer sur TRMNL

Sur trmnl.com : **Plugins → Private Plugin → Add Private Plugin**. Remplis
les champs ci-dessous. Ceux qui ne sont pas listés restent tels quels.

| Champ | Valeur |
| ----- | ------ |
| **Nom** | `Prochains bus` |
| **Strategy** | `Polling` |
| **Polling URL(s)** | l'adresse ci-dessous |
| **Polling Verb** | `GET` |
| **Polling Headers** | vide |
| **Polling Body** | vide |
| **Form Fields** | vide |
| **Allow self-signed certificate** | désactivé |
| **Enable OAuth Authentication?** | désactivé |
| **Fastest refresh rate** | vide |
| **Remove bleed margin?** | `No` |
| **Enable Dark Mode?** | `No` |
| **Framework CSS version** | `v3.4.7` |

**Polling URL(s)**, à copier tel quel :

```
https://mrrayures.github.io/TRMNL-dashboard/bus.json
```

Clique sur **Enregistrer**, puis sur **Modifier le balisage** et colle chaque
fichier dans son onglet :

Pour copier un fichier, lance sa commande dans le terminal du projet, puis
colle (Ctrl+V) dans l'onglet :

| Onglet (en bas) | Commande pour copier |
| ------ | -------------------- |
| **Code**, avec **Full** sélectionné en haut | `npm run copy -- bus full` |
| **Shared** | `npm run copy -- bus shared` |
| **Serverless**, langage **Node** | `npm run copy -- bus serverless` |

Clique sur **Save**. La prévisualisation doit montrer les cinq prochains
bus de chaque ligne. Si elle affiche « Aucun horaire disponible », clique
sur **Variables** et vérifie que `lines` y figure.

**Rafraîchissement** : dans les réglages du plugin, choisis **toutes les
15 minutes** (les horaires affichés sont calculés à chaque rafraîchissement).

**Mettre à jour** après une nouvelle version : recopie seulement les
fichiers modifiés (voir [CHANGELOG.md](CHANGELOG.md)).

## Development

One row per followed line (partial `bus/line`): number in a black badge,
direction and stop, then the next five departures, the first one large and bold.
When none is left today, "Plus de passage aujourd'hui" and the first
departure of the next day with service ("Demain à 06:06", "Lundi à 06:06").
Title bar: today's date and the time of the computation.

- **Views:** `full` only.
- **Framework:** pinned to 3.4.7 in `src/settings.yml`.
- **Data:** every Monday, `.github/workflows/sync-data.yml` runs
  `scripts/sync/bus.mjs`: it downloads the STGA/Möbius static GTFS (public,
  no auth, ~1.5 MB zip, stable data.gouv.fr link that always points to the
  current season), keeps the followed lines' departures for the next 45
  days, deduplicated (~2 KB), and publishes `bus.json` on GitHub Pages
  (`data` branch). If the download fails or a line has no departure, the
  previous file stays. The weekly run keeps ~38 days of margin.
- **Followed lines:** `FOLLOWED` in `scripts/sync/bus.mjs`, matched by line
  number, stop name and trip headsign (GTFS ids change between seasons).
- **Transform:** `src/transform.js` (default runtime) takes the time in
  Europe/Paris and returns the upcoming departures. GTFS times past
  midnight (`24:15`) count for the next calendar day.
- **Raw source:** unlike the menu, TRMNL cannot poll the GTFS itself (a zip),
  so the transform only reads our `bus.json`.
- **Manual refresh:** GitHub → Actions → *sync data* → *Run workflow*. The
  first `bus.json` appears after the first run once this is on `main`.
- **Preview:** `npm run dev`, then `/bus/full`. Fixtures are scenarios
  (`?fixture=evening`, `sunday`, `empty`); `?now=2026-12-01T17:00:00%2B01:00`
  changes the time.
- **Tests:** `npm test` runs `tests/transform.test.mjs` against the real
  timetable and `tests/sync.test.mjs` against a small hand-made GTFS.

## bus.json (polled input)

| Key | Type | Notes |
| --- | ---- | ----- |
| `generated` | string | Sync date, "2026-12-01". |
| `lines[]` | `{ number, headsign, stop, timetables, days }` | One per followed line. |
| `lines[].timetables` | `string[][]` | Distinct day timetables, "HH:MM" ascending; may exceed "24:00". |
| `lines[].days` | `{ "YYYY-MM-DD": index }` | Timetable of each date; a missing date has no service. |

## Merge variables (transform output)

| Key | Type | Notes |
| --- | ---- | ----- |
| `today_label` | string | "1er décembre 2026". Always set. |
| `updated_at` | string | Time of the computation, "08:04". |
| `lines` | `{ number, headsign, stop, departures[], next_label }[]` | Empty when no data. |
| `lines[].departures` | string[] | Up to 5 upcoming "HH:MM" today (including tonight after midnight). |
| `lines[].next_label` | string | When `departures` is empty: "Demain à 06:06", "Lundi à 06:06"; `""` when nothing within 7 days. |

## Fixtures

`fixtures/inputs/mobius-2026-12-01.json` is a real `bus.json` (synced on
1 Dec 2026). Each `fixtures/<scenario>.json` is `{ now, input }`:

| Scenario | When | Shows |
| -------- | ---- | ----- |
| `default` | Tuesday 1, 08:04 | 5 departures per line |
| `evening` | Tuesday 1, 20:30 | "Demain à …" for both lines |
| `sunday` | Sunday 6, 10:00 | Line 9: "Demain à 06:06"; line 3: hourly Sunday service |
| `empty` | input `{}` | "Aucun horaire disponible" |
