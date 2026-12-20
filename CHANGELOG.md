# Changelog

## v0.1.1 (2026-12-20)

Usability pass, checked against screenshots.

- "Work package" is now called "step" on screen.
- The customer page shows when the work really ends when it runs past the target date, and fits the whole schedule without sideways scrolling.
- Long schedules open in week view. The legend lists only the symbols on screen. The help panel starts closed.
- "Baseline" is now called "original plan" on screen. A move says what moved.
- Template preview keeps phases. Share is reachable from the chart row. Phone toolbar is shorter.

## v0.1.0 (2026-12-20)

First tagged release.

- One Gantt chart for every project: project > phase > work package rows that fold.
- Finish-to-start links with a gap in working days; dependent work moves later when its predecessor slips.
- Milestones, progress in percent, and a baseline that shows the change in working days.
- Project templates from a pasted outline, applied to many projects at once, skipping weekends and holidays.
- Read-only share link per project (chart and list), with expiry and revoke.
- English by default, Korean one click away. In-app help, legend and a get-started card. SQLite. Runs with Docker Compose.

**No built-in login.** Put your own authentication in front of it; see the README.

Upgrading from an earlier untagged build: back up first. The database is migrated on start.
