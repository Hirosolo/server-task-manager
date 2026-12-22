# Decisions
- Node + vanilla JS, no build or deps: fastest to run on any PC with Node.
- Group by launching command, not by pid, so each `pnpm dev` is one row.
- Spawn restarts non-detached with windowsHide (detached lost redirected output on Windows).
- Stop is immediate with Undo rather than a confirm dialog (expected, reversible action).
- Information rethink (2026-12-22): project-centric rows (name, folder, branch, port, uptime, memory) because the pain is "which process is which project". Removed per-row raw command/runtime/pid/uptime clutter (moved to details panel). Added View, pin, git branch, memory/CPU, on-demand web check, kill preview, logs, Open folder/VS Code, Stop all, Copy URL.
- Web checks run only when the details panel opens; never polled, so dev servers aren't poked or recompiled in the background.
- Research basis: PortKiller, Portman, devports are port-centric (port -> pid); their useful ideas (health check, open in browser, preview what will die, verify port freed, favourites) were adopted; project grouping is the gap this app fills.
- 2026-12-22: same fields on every server; tech stack removed (Tai). Manual order by drag, saved in prefs; pinned stay above unpinned and each group is arranged separately; dragging is off while filtering.
