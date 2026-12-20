# Planrail

Run the same project template for many customers, and give each project a link that shows its progress — nothing else.

[한국어](README.ko.md)

![One Gantt chart with every customer project, progress and slipped work](docs/gantt.png)

Planrail is a small self-hosted tool for repeatable projects (customer onboarding, implementation, coaching). It borrows OpenProject's words (project templates, projects, Gantt chart), and calls a work package a "step".

- Paste an outline (table of contents, phase list, checklist) to make a project template.
- Apply it to many projects at once; due dates are spread over your date range, skipping weekends and holidays.
- Do everything on one Gantt chart: projects, their phases and steps as rows you can fold.
- Link steps (finish-to-start, with a gap in working days). When one slips, the ones that depend on it move later. Nothing is pulled earlier on its own.
- Add milestones, steps and phases; click to edit; undo a move. Search, zoom by days or weeks.
- Compare with the original plan: the first dates stay as a grey bar, with the number of working days gained or lost. Track progress in percent, rolled up per phase and project.
- Create a read-only link per project: a Gantt chart and list with titles, dates and progress (the original plan only if you choose). Internal notes, other projects and the template name are not in the response. Links expire and can be revoked.

### What the customer sees

![Read-only progress page sent to a customer](docs/share.png)

### Using the chart

| To | Do |
| --- | --- |
| Move a step | Drag its bar, or focus it and press ← → |
| Change the due date | Drag the right edge, or Shift + ← → |
| Move a phase or a whole project | Drag its dark bar |
| Link two steps | Drag the dot after a bar onto another bar, or use "Depends on" in the editor |
| Remove a link | Click the arrow, or "Remove" in the editor |
| Edit, delete, set progress | Click the bar or name (tap on a phone) |
| Add something | The **+** on a row |

A red arrow means the step starts before the one it depends on allows. Done and locked steps are never moved for you. On a phone, swiping scrolls; editing is done by tapping.

It is not a full project manager: no user accounts, assignees, comments, file uploads, notifications or multi-workspace. If you need those, look at OpenProject or similar tools.

**Status:** early. No built-in login, SQLite. The UI is in English by default; a button switches to Korean.

## Run it

You need Docker with Compose.

```sh
git clone https://github.com/icyou1992/planrail.git
cd planrail
docker compose up -d --build
```

Open http://localhost:3100.

## Access control: bring your own

**Planrail has no login.** Anyone who can reach it can read, change and delete everything. By default it listens on `127.0.0.1` only. Before letting anyone else reach it, put your own authentication in front of it (a reverse proxy, an SSO gateway, a VPN) and leave only the share links open:

| Path | Who | Methods |
| --- | --- | --- |
| `/s/*` | link recipients, no login | `GET`, `HEAD` |
| `/_next/static/*` | anyone (styles and scripts for the link page) | `GET`, `HEAD` |
| everything else | only you | all |

Planrail itself refuses anything but `GET`/`HEAD` under `/s/`, so a link holder cannot trigger changes through that path.

Example with [Caddy](https://caddyserver.com) (make the hash with `caddy hash-password`):

```
plans.example.com {
	@private not path /s/* /_next/static/*
	basic_auth @private {
		admin <password hash>
	}
	reverse_proxy 127.0.0.1:3100
}
```

and start Planrail with `PLANRAIL_PUBLIC_URL=https://plans.example.com`.

Settings (environment variables, or a `.env` file next to `docker-compose.yml`):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PLANRAIL_BIND` | `127.0.0.1` | Address to listen on. |
| `PLANRAIL_PORT` | `3100` | Port on the host. |
| `PLANRAIL_PUBLIC_URL` | `http://localhost:3100` | Base address used in share links. Its host name is accepted. |
| `PLANRAIL_ALLOWED_HOSTS` | | More host names to accept, comma separated. Requests for other names get `421`. |

## Data and backup

Everything is one SQLite file in the `planrail-data` volume. To copy it while stopped:

```sh
docker compose stop
docker compose cp web:/data/planrail.db ./planrail-backup.db
docker compose start
```

## Security notes

- There is no login or user account. Protect the app yourself (see above).
- Share tokens are stored only as hashes. Links expire and can be revoked. Anyone who has a link can open it.
- Upgrading keeps your data: current dates become the original plan and steps are linked in order. Links made before the upgrade keep showing only the progress summary. (Upgrading from the very first version also removes the old admin account.) Back up first.
- Found a problem? Please open a private security advisory on GitHub rather than a public issue.

## Development

Node 20 and pnpm.

```sh
pnpm install
pnpm -r typecheck
pnpm -r test
```

`apps/web/e2e/run.sh` runs the browser test against a fresh database (needs Playwright installed where Node can resolve it).

The scheduling rules live in `packages/schedule` (plain TypeScript, no dependencies, dates are `YYYY-MM-DD` strings). The outline parser is `packages/outline`.

## License

MIT
