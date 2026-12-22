# Architecture
- `src/scan.ps1`: one PowerShell run → processes (CIM), listeners (netstat), working dirs (PEB read via a tiny compiled helper cached in %TEMP%). ~1 s.
- `src/model.js`: walks parent chain from each listener through launcher processes (node/cmd/npm/pnpm/python…) to the root launcher; groups by root; project = nearest folder with package.json/.git etc. Identity id = sha1(folder | normalised command): quoting, spacing, exe paths and cmd.exe wrappers are ignored, so one server keeps one row across restarts. registry.js re-keys and merges older entries on load.
- `src/actions.js`: stop = `taskkill /T /F` on root pid, verified by port probe; start = spawn root command in runDir, hidden, output to data/logs; restart = stop + start. Never touches own process chain.
- `src/registry.js`: data/registry.json remembers launch specs for Start after stop.
- Security: 127.0.0.1 only, Host/Origin checks, `X-Controller: 1` required on POST, client never sends pids.
- `src/failures.js`: in-memory record of app-started servers that failed or crashed (shown as Failed).
- `src/docker.js`: `ps` + `inspect` on each refresh; `docker stats` runs in the background so it never delays the list.
- `src/prefs.js`: data/prefs.json holds pins and the hand-arranged order (`POST /api/order`).
