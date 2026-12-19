# Planrail

Run the same plan for many customers, and give each one a link that shows their progress — nothing else.

[한국어](README.ko.md)

Planrail is a small self-hosted tool for repeatable plans (customer onboarding, implementation, coaching):

- Paste an outline (table of contents, phase list, checklist) to make a template.
- Assign it to many targets at once; due dates are spread over your date range, skipping weekends and holidays.
- See everyone on one timeline. Drag a bar to move that step and everything after it.
- Tick items off; progress updates.
- Create a read-only link per target. It shows progress, the next due item and completed item titles. Internal notes, other targets and the template are not in the response. Links expire and can be revoked.

It is not a full project manager: no assignees, comments, file uploads, notifications or multi-workspace. If you need those, look at OpenProject or similar tools.

**Status:** early. One admin account, SQLite, English and Korean UI.

## Run it

You need Docker with Compose.

```sh
git clone https://github.com/icyou1992/planrail.git
cd planrail
docker compose up -d --build
```

Open http://localhost:3100 and create the first admin. **Do this before you expose the server to anyone else: whoever opens the setup page first becomes the admin.**

The default setup listens on `127.0.0.1` only. Settings (environment variables, or a `.env` file next to `docker-compose.yml`):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PLANRAIL_BIND` | `127.0.0.1` | Address to listen on. |
| `PLANRAIL_PORT` | `3100` | Port on the host. |
| `PLANRAIL_PUBLIC_URL` | `http://localhost:3100` | Base address used in share links. |
| `PLANRAIL_INSECURE_COOKIES` | `0` | Set to `1` only for plain `http` on a private network. |

For access from the internet, put it behind a reverse proxy with HTTPS and set `PLANRAIL_PUBLIC_URL` to the `https://` address.

## Data and backup

Everything is one SQLite file in the `planrail-data` volume. To copy it while stopped:

```sh
docker compose stop
docker compose cp web:/data/planrail.db ./planrail-backup.db
docker compose start
```

## Security notes

- Passwords are hashed with scrypt; session and share tokens are stored only as hashes.
- Sign-in is limited to 8 failures per email in 15 minutes. Someone who knows your email can therefore lock you out for 15 minutes. The counter resets on restart.
- Anyone who has a share link can open it. Treat it like the information it shows.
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
