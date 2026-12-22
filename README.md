# Server Controller

A small local app for Windows that shows which dev servers are running on your PC and lets you stop, restart or start each one from the browser. It covers servers started with `npm`, `pnpm`, `npx`, Yarn, Bun, Node or Python, and Docker containers, in one list.

![Server Controller showing three running servers and one stopped server](docs/screenshot.png)

*The screenshot uses sample data.*

## Why

When you work on many web projects at once, it is hard to remember which terminal or background process is serving what. Task Manager and command-line tools list processes and ports, not projects. Server Controller answers "which project is this, is it running, and how do I stop it?".

## Requirements

- Windows 10 or 11
- Node.js 18 or newer
- Docker Desktop (optional, only for containers)

There are no dependencies to install and no build step.

## Run it

Double-click `start.cmd` to run it in a window, or `start-hidden.cmd` to run it in the background. You can also run it yourself:

```powershell
node server.js
```

Then open http://localhost:4777. To use another port, set the `PORT` environment variable before starting.

To quit, close the window. If you used `start-hidden.cmd`, end the `node.exe` process running `server.js` in Task Manager.

## The list

Each row is one **server as you think of it**, not one process. A `pnpm dev` that opens two ports is a single row, and it keeps that row when you restart it.

Sections:

- **Running**: servers listening right now.
- **Stopped**: servers seen running before, so you can start them again. Entries are kept for up to 30 days (40 at most).
- **Everything else listening**: databases and system programs, collapsed, showing only name and port.

Every row shows the same fields in the same order. A field with no value shows "—".

| Field | Meaning |
|---|---|
| Status | Running, Stopped or Failed. Failed only covers servers started from this app. |
| Folder | The project folder, taken from the process's working directory |
| Branch | The project's current Git branch |
| Started with | npm, pnpm, npx, Yarn, Bun, Node, Python or Docker |
| Port | Click it to open the server. `+1` means there are more ports. |
| Uptime | How long it has been running |
| Memory · CPU | Totals for the whole process tree, or for the container |
| Access | This PC only, or On network if other devices can reach it |

## Actions

| Action | What it does |
|---|---|
| View | Opens the server in your browser |
| Restart | Stops it, then starts the same command in the same folder |
| Stop | Ends the launching command and everything under it, then checks the ports are free. A message offers **Undo**. |
| Start | Runs the remembered command again, hidden |
| Pin | Keeps the server at the top of its section |
| Drag handle | Rearranges rows. You can also focus it and press the up and down arrows. The order is saved. |
| Stop all | Appears when two or more local servers run. Click twice to confirm. |

Docker containers use `docker stop`, `start` and `restart`.

**Search:** press `/` and type a project name, port, branch or "started with" value. `Esc` clears it. Dragging is off while you search.

## Details panel

Click a server's name to open it.

- **View, Restart, Stop or Start**
- **Open folder, Open in VS Code, Copy URL**, and **Forget this server** for stopped ones
- **Process**: the full command and process ID, or the image and container ID
- **Web check**: status code and page title for each port. It only runs when you open the panel, so your dev servers are never requested in the background.
- **Stop will end**: the exact processes that Stop will close
- **Recent output**: available for Docker containers and for servers started from this app

## Limits

- A server started or restarted from this app no longer prints to your original terminal. Its output goes to `data/logs/<id>.log`.
- Environment variables typed into your terminal (for example `PORT=4000 npm run dev`) are not captured, so a restart does not have them.
- Only processes listening on a TCP port are listed. A server that is still compiling, or has crashed, is not listed as running.

## Privacy and safety

- The app only listens on `127.0.0.1` and rejects other hosts and origins.
- Every action needs a custom request header, so other websites cannot drive it.
- The page loads its fonts from Google Fonts, and falls back to system fonts when offline.
- `data/` holds your saved server list, pins, order and logs. Launch commands can contain arguments, so it stays on your PC and is ignored by Git.

## How it works

A PowerShell script reads processes, listening ports and each process's working directory. The server walks from each listening process up to the command that launched it, and names the project after the nearest folder with a `package.json`, `.git` or similar file.

| File | Role |
|---|---|
| `server.js` | HTTP API and static files |
| `src/scan.ps1`, `src/scan.js` | Process and port snapshot |
| `src/model.js` | Groups processes into servers |
| `src/state.js` | Builds the list shown in the app |
| `src/actions.js`, `src/failures.js` | Stop, start, restart and failures |
| `src/docker.js` | Docker containers and stats |
| `src/registry.js`, `src/prefs.js` | Saved servers, pins and order |
| `src/probe.js` | Web check |
| `public/` | The interface |

Design notes are in [.designflow/DESIGN.md](.designflow/DESIGN.md).
