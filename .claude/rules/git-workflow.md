# Git workflow: commit, push, release

## Branches

- `main` is always releasable. No direct work on it, except the release
  commit made by `npm run release`.
- One branch per plugin or topic: `feature/plugin-<name>`, `fix/<name>-<topic>`,
  `chore/<topic>`. Branch from up-to-date `main`.
- Push the branch and open a PR to `main` (`gh pr create`). Merge with
  **squash**, so the PR title becomes the commit on `main` and must itself
  follow the format below.

## Commit messages: Conventional Commits

```
<type>(<scope>)!: <subject>
```

- **type:** `feat` `fix` `perf` `refactor` `style` `docs` `test` `build` `ci`
  `chore` `revert`.
- **scope:** the plugin folder name (`menu`, `bus`, …) for anything under
  `plugins/<name>/`; otherwise `ci`, `rules`, `release`, `deps`, `docs`.
- **subject:** English, imperative, lowercase start, no trailing period,
  header ≤ 72 chars.
- `!` (or a `BREAKING CHANGE:` footer) when the payload contract or a view's
  public behaviour changes incompatibly.
- One logical change per commit. Never mix two plugins in one commit.
- Enforced by `.githooks/commit-msg` (activated by `npm install` through the
  `prepare` script). Do not bypass it with `--no-verify`.

## Release (per plugin)

Each plugin is versioned independently with semver tags `<plugin>@x.y.z`.

```bash
git switch main && git pull
npm run release -- menu --dry-run   # preview version + changelog
npm run release -- menu             # do it
npm run release -- menu minor       # force a bump level
```

The script refuses to run unless on a clean, in-sync `main`. It reads the
commits touching `plugins/<name>/` since the last tag: `feat` → minor;
`fix`/`perf`/`refactor`/`style` → patch; breaking → major (minor before 1.0);
`docs`/`chore`/`test` alone do not release. It then writes
`plugins/<name>/CHANGELOG.md`, commits `chore(release): <name>@x.y.z`, creates
the annotated tag, pushes `main` + tag, and creates the GitHub Release with
`gh`.

## Deployment (after a release)

A tag means "this version is what runs on TRMNL": release only what is about
to be deployed. Two ways to deploy, same result:

- **By Claude, through the TRMNL MCP** (`trmnl` plugin, OAuth on the user's
  account), only when the user asks, and only a released version (from the
  tag, on a clean `main`):
  1. Find the instance with `AccountPluginSettingsReadTool` →
     `listPluginSettings`, matched by name (never store ids in this repo:
     it is public).
  2. `AccountMarkupWriteTool` → `writeMarkup`, one call per file:
     `full.liquid` → `markup_full`, `shared.liquid` → `markup_shared`,
     `half_horizontal` / `half_vertical` / `quadrant` → `markup_<view>`,
     `transform.js` → `transform_js`. Send the files unchanged.
  3. A `settings.yml` change (form fields, strategy, polling URL): show the
     user the diff and apply it only once they confirm.
  4. Check: `startPreview` on `markup_full` with `device_model` `v2`
     (TRMNL X), then `getPreview`; read `getPluginSettingLogs` for errors.
     Report the result; on a problem, `restoreMarkupVersion` puts the
     previous version back.
- **By hand**: the user follows the plugin README's install guide
  (`npm run copy -- <plugin> <part>`, paste into the editor on trmnl.com).

The deployed version is the one the user then checks on the device.

## For Claude

- Commit or push only when asked. Never release, tag, force-push or rewrite
  `main` history without an explicit request.
- Always run the release with `--dry-run` first and show the result.
- Never write to trmnl.com (markup, settings, playlists, devices) without an
  explicit request; reading through the MCP is fine.
