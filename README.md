<div align="center">

# Server Controller

**See every dev server running on your PC, and stop, restart or open it in one click.**

![Platform: Windows](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078d6)
![Node.js 18+](https://img.shields.io/badge/node-%E2%89%A518-5fa04e)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

![Server Controller showing three running servers and one stopped server](docs/screenshot.png)

*The screenshot uses sample data.*

</div>

## Contents

[Install](#install) · [Features](#features) · [Using it](#using-it) · [Resource use](#resource-use) · [How it works](#how-it-works) · [Limits](#limits) · [License](#license)

## Install

### What you need

| | Why | How to get it |
|---|---|---|
| Windows 10 or 11 (64-bit) | The app is Windows only | |
| [Node.js](https://nodejs.org) 18 or newer | Runs the background service | Install the LTS version |
| [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) | Draws the app window | Already on Windows 11 and most Windows 10 PCs |
| Docker Desktop | Only if you want containers listed | Optional |

You do not need Visual Studio or the .NET SDK: the build uses the compiler that ships with Windows.

### Install the Windows app

1. Get the code. Use **Code → Download ZIP** on GitHub and unzip it, or clone it with a recent version of Git:

   ```powershell
   git clone https://github.com/Hirosolo/server-task-manager.git
   ```

2. Open PowerShell in the project folder and download Microsoft's WebView2 library (about 10 MB, from nuget.org):

   ```powershell
   powershell -ExecutionPolicy Bypass -File desktop\get-webview2.ps1
   ```

3. Build the app and create Start menu and desktop shortcuts:

   ```powershell
   powershell -ExecutionPolicy Bypass -File desktop\build.ps1 -Shortcuts
   ```

4. Open **Server Controller** from the Start menu.

Keep the project folder where it is: the app runs from it.

### Run it in a browser instead

No build needed. Double-click `start.cmd`, or run `node server.js` and open http://localhost:4777.

### Update or remove

- **Update:** close the app, pull or download the new code, and run step 3 again.
- **Remove:** close the app, delete the two shortcuts and the project folder.

## Features

- One list for `npm`, `pnpm`, `npx`, Yarn, Bun, Node and Python servers, and Docker containers.
- **One row per server**, not per process. It keeps its row across restarts.
- **Add a server by hand** with its folder and start command, for one the list has not seen yet. It stays until you forget it.
- The same fields on every row: status, folder, Git branch, what started it, port, uptime, memory and CPU, and who can reach it.
- View, Restart, Stop or Start, and Pin on every row.
- Search by name, port or branch, and drag rows into the order you want.
- Closing the app leaves your servers running.

## Using it

| Action | What it does |
|---|---|
| View | Opens the server in your normal browser |
| Restart | Stops it, then starts the same command in the same folder |
| Stop | Ends the launching command and everything under it, then checks the ports are free. You can **Undo**. |
| Start | Runs the remembered command again, hidden |
| Pin | Keeps the server at the top |
| Drag handle | Rearranges rows. With the keyboard, focus it and press the up or down arrow. |
| Stop all | Appears when two or more local servers run. Click twice to confirm. |
| Add server | Adds a server by hand. See below. |

Press `/` to search and `Esc` to clear. The sun or moon button switches between dark and light mode.

A thin bar on the right edge shows how far you have scrolled, in place of the usual scrollbar.

### Add a server by hand

A server you start in a terminal appears on its own. To add one before it has ever run:

1. Click **Add server**.
2. Enter the project folder (in the Windows app you can use **Browse**) and the start command, for example `npm run dev`. Port and name are optional.
3. Click **Add to list**. It appears under Stopped, ready to **Start**.

It stays in the list until you open its details and choose **Forget this server**. The command runs as you typed it, so only add commands you trust.

**Status** is Running, Stopped or Failed. *Failed* only covers servers started from this app.

Click a server's name for details: full command, process or container ID, a web check (status code and page title, run only when you open the panel), what Stop will end, recent output, and links to open the folder, open VS Code or copy the URL.

## Resource use

Measured on one Windows 11 PC with one server running and Docker Desktop off:

| | Private memory | CPU (share of one core) |
|---|---|---|
| Window open | about 135 MB | about 4% |
| Minimised | about 75 MB | about 0.2% |

The figures include the app, its Node.js service, its process scanner and WebView2.

## How it works

The app window is a small native shell around a local web page. A Node.js service listens on `127.0.0.1:4777`, and a compiled scanner reads processes, listening ports and each process's working folder. Each listening process is traced up to the command that launched it, and named after the nearest folder with a `package.json`, `.git` or similar file.

| Path | Role |
|---|---|
| `desktop/` | Windows window, process scanner and build scripts |
| `server.js` | Local HTTP API |
| `src/` | Scanning, grouping, stop and start, Docker, saved settings |
| `public/` | The interface |

**Privacy and safety:** the service only accepts local requests, rejects other hosts and origins, and requires a custom header for every action. Your saved server list, order and logs stay in `data/` on your PC. The interface loads its fonts from Google Fonts and falls back to system fonts offline.

## Limits

- A server started or restarted here no longer prints to your original terminal. Its output goes to `data/logs/`.
- Environment variables typed into your terminal (for example `PORT=4000 npm run dev`) are not captured.
- Only processes listening on a TCP port are listed.
- There is no tray icon, and the app does not start with Windows.

## License

[MIT](LICENSE) © Hirosolo. See [third-party notices](THIRD-PARTY-NOTICES.md).
