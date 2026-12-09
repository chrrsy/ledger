# ledger (web app)

A minimal grid for the philosophies you are trying out, one square per day. It is a standalone version of the Habit Ledger Obsidian plugin. It reads and writes the same `.habits` file, opens without a network, and can be installed as an app.

## Try it on your PC (Edge or Chrome)

1. Start the local server from this folder:

   ```powershell
   powershell -ExecutionPolicy Bypass -File serve.ps1
   ```

2. Open http://localhost:8080 in Edge.
3. Click **open your .habits file** and choose `self-help system\Habit Log.habits` in your vault. When Edge asks, allow editing. Choose **Allow on every visit** if it offers that option, so it won't ask again.
4. Optional: install it as an app. In Edge's address bar, click the **App available / Install** icon, or go to **⋯ → Apps → Install ledger**.

After it's installed, the app opens even when the server isn't running. You only need the server again to get a newer version. Updates show up on the second launch after a change.

## How syncing works

- Every click is saved in the browser right away, so nothing waits on the file.
- About a second after a change, the app merges its copy with the file and writes the result back. It also checks the file every few seconds and when you switch back to the window, so changes made in Obsidian show up quickly.
- The merge is three-way. The app remembers the file as of the last sync, so it can tell which side changed what. Edits from both sides are kept. If the same cell was changed differently in both places, this app's change wins. A deleted column stays deleted unless it was renamed or edited elsewhere in the meantime.
- **settings → download a copy** saves a backup of the log.

## Files

| File | What it is |
|---|---|
| `index.html`, `app.css`, `app.js` | The app |
| `core.js` | Data model, scoring, ordering and merging (shared logic) |
| `sw.js` | Offline cache (service worker) |
| `manifest.webmanifest`, `icons/` | Installable-app details |
| `serve.ps1` | Tiny local web server for testing on Windows |

## Not done yet

- **iPhone sync.** Safari can't open files directly. Syncing there needs a Microsoft (OneDrive) sign-in and the app hosted on an HTTPS site such as GitHub Pages.
- **OneDrive conflict copies.** Copies like `Habit Log-MyPC.habits` aren't merged back in automatically yet.

## Using the grid

- **Click a square** to cycle through its philosophy's three symbols, then empty.
- **Right-click a square** (press and hold on a touch screen) for every status, a written note, or clear. A square with a note shows a small corner mark. Hover over it to read the note.
- **Click a philosophy's name** to see its full text, plus edit, pin, kill or revive, and delete.

## Philosophy types

Pick one when you add a philosophy (change it later with edit). Rules have a lavender heading and practices a blue one.

| | rule | practice | theory |
|---|---|---|---|
| 1 | ✅ followed (positive result) | ✅ used | ❇️ resonates |
| 2 | ☑️ followed (neutral result) | ✖️ unused (no opportunity) | ➖ stable |
| 3 | ❌ violated | ❌ unused (opportunity existed) | ❓ doubting |

Every type also has 💡 new (put in automatically when you add one), 🪦 dead and 🪽 revived.

- **Dead:** after 🪦, the next entry must be 🪽. Until then the squares are faint grey, and a click toggles 🪽. A dead philosophy moves to the far right.
- **Older philosophies** without a type count as rules.

## Credits

The symbols are [Twemoji](https://github.com/jdecked/twemoji) graphics, © Twitter, Inc. and other contributors, licensed under [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/).
