# Server Controller

A small local app that shows which dev servers are running on this PC and lets you stop, restart or start each one.

## Run it

Double-click `start.cmd` (or `start-hidden.cmd` for no window), or:

```powershell
node server.js
```

Then open http://localhost:4777. Needs Node 18+ on Windows. No dependencies, no build step.

## What it shows

Each row is one **project**, not one process: a `pnpm dev` that owns two ports is a single row.

- **Name, folder, git branch**: the answer to "which one is this?". The folder comes from the process's working directory.
- **Port + View**: View opens the server in your browser. Extra ports are listed in the details panel.
- Every server shows the same fields in the same order: status (Running, Stopped, Failed), folder, git branch, started with, port, uptime, memory and CPU, access. A missing value shows "—". **Failed** only covers servers started from this app.
- **Pinned** servers stay at the top. Drag the handle (or focus it and press the arrow keys) to arrange the rest; the order is saved.
- **Stopped**: servers seen running before, kept (dimmed) so **Start** works after a stop.
- **Everything else listening**: databases/system apps, collapsed and read-only.
- Docker containers appear in the same list when Docker Desktop is running.

Click a project name for the details panel: a web check (status and page title per port, only run when you open the panel so dev servers are never poked in the background), the exact processes **Stop** will end, full command, recent output, and Open folder / Open in VS Code / Copy URL / Forget.

## Controls

- **View**, **Restart**, **Stop** on every row; **Start** on stopped ones. **Stop all** (two clicks to confirm) when two or more local servers run.
- Stop ends the launching command and everything under it (`taskkill /T`), then confirms the ports are free. A toast offers **Undo**.
- Restart = stop, then start the same command in the same folder. Start re-runs the remembered command hidden, output appended to `data/logs/<id>.log`; a failed start shows the last log lines on the row.
- Docker uses `docker stop / start / restart`.

## Limits worth knowing

- A restarted server is relaunched from this app, not from your original terminal, so it no longer shows output there (see `data/logs`). Environment variables you typed into that shell (for example `PORT=4000 npm run dev`) are not captured.
- Only servers that are listening on a TCP port are listed. Processes still compiling or crashed are not.
- The page only talks to `127.0.0.1`, rejects other hosts/origins, and every action needs a custom header, so other websites can't drive it.
- `data/registry.json` stores launch commands (which can contain arguments). It stays on this PC and is git-ignored.

## Files

`server.js` HTTP API + static files · `src/scan.ps1` process/port snapshot (reads each process's working directory) · `src/model.js` groups processes into servers · `src/actions.js` stop/start/restart · `src/docker.js` · `src/registry.js` · `public/` UI.
Design: see `.designflow/DESIGN.md`.
