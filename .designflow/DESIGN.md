# Design (Tai, 2026-12-22: "use style and animation from my library")
Library (Tai's Style Library artifact) leads; Apple skill only supports accessibility.
- Palette (Dennis Snellenberg card): canvas #141517, surfaces #1c1d20 / #26272b, white text, gray #999d9e, single accent blue #455ce9 (hover #6b7dee). Status: green dot, amber for network exposure, red for stop/errors. Dark only.
- Type: Manrope (500 for names/titles, tight tracking), JetBrains Mono for ports/paths/commands.
- Layout: type-first list (Flow card): hairline rows, no boxes. Row = drag handle, name, status word, View / Restart / Stop-or-Start / Pin buttons, then seven labelled fields in a fixed order (Folder, Branch, Started with, Port, Uptime, Memory · CPU, Access), "—" when empty. No tech stack anywhere (Tai, 2026-12-22).
- Motion: flip-letter title and drawer title (Lusion card, 4-copy columns, 45ms stagger, cubic-bezier(.9,0,.1,1)); double-text roll on pills and drawer links (not the View button, which has no animation: Tai, 2026-12-22) (.4s cubic-bezier(.4,0,.1,1)); details drawer = Dennis nav panel (.8s cubic-bezier(.7,0,.2,1), domed left edge, links staggered .03s, backdrop gradient, circular blue close button that is an X); toast pops with overshoot cubic-bezier(.34,1.5,.64,1); Flow blur: stopped rows dimmed to opacity .6, not blurred, so their fields stay readable (Failed rows at full strength); "everything else" blur(4px) opacity .3, sharpen in 200ms on hover/focus-within and fade back over 2s; 
- Kept from Apple skill: 44px hit targets, visible focus rings, aria roles/live regions, text+shape for status (never colour alone), prefers-reduced-motion and prefers-contrast (blur removed), Undo instead of confirm for Stop.
- Fonts load from Google Fonts with system fallbacks (works offline).
Assumption to confirm: Tai named no single card; Dennis + Flow + Lusion were combined.

## Search motion
Clean and quiet (Tai rejected the dramatic "movie scan" version on 2026-12-22). Each new letter fades up a few pixels from a slight blur (280ms, ease-out, 15ms stagger). Underline sweeps in on focus; clear button rotates on hover. No overlays, scan beams or scrambling. Off under prefers-reduced-motion.
Search results: when the result set changes, rows that stay glide to their new position and rows that appear fade up 10px, 40ms apart (320ms, ease-out). Filtered-out rows leave at once. Unchanged results do not replay.

## List motion
Quiet, same ease as search (cubic-bezier(.2,.7,.2,1), 320ms): joining rows fade up, leaving rows fade out to the left, the others glide into place. Dragging lifts the row with a soft shadow while neighbours slide aside.
