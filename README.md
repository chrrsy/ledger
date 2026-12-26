# ledger (web app)

A minimal grid for the philosophies you are trying out, one square per day. It is a standalone version of the Habit Ledger Obsidian plugin. It keeps its data in a plain `.json` file, opens without a network, and can be installed as an app.

## Try it on your PC (Edge or Chrome)

1. Start the local server from this folder:

   ```powershell
   powershell -ExecutionPolicy Bypass -File serve.ps1
   ```

2. Open http://localhost:8080 in Edge.
3. To sync, see **Sync with GitHub** below.
4. Optional: install it as an app. In Edge's address bar, click the **App available / Install** icon, or go to **⋯ → Apps → Install ledger**.

After it's installed, the app opens even when the server isn't running. You only need the server again to get a newer version. Updates show up on the second launch after a change.

## Android app and widget

The Android app is this web app in a window of its own, plus a home screen widget and a daily reminder. It needs Android 12 or later.

1. On the phone, open https://chrrsy.github.io/ledger/ledger.apk and install it. Android asks you to allow installs from your browser first.
2. Open ledger and connect GitHub in **settings** (see below). A browser on the same phone keeps separate data, so the app has to be connected itself.
3. Press and hold an empty spot on the home screen, choose **Widgets**, then **ledger**.

On the widget, tapping today's or yesterday's squares cycles their symbols, and tapping anything else opens the app. It shows as many days as fit, and arrows appear when there are more philosophies than fit. It sends your taps right away and checks for changes from other devices about every 15 minutes.

The ledger screen updates itself from the website. When the Android part changes, the app shows a notice with a download link.

### Building it

The project is in `android/` (Android Studio, or Gradle with `assembleRelease`). Set `LEDGER_SIGNING` to the path of a `signing.properties` file, which is kept out of this repository. Raise `versionCode` in `android/app/build.gradle` and `version` in `android-app.json` together, then copy the result to `ledger.apk`.

## Sync with GitHub (PC and phone)

Your data lives in one `ledger.json` file in a private GitHub repository. Every device reads and writes that file.

1. On GitHub, create a **private** repository, for example `ledger-data`. It can be empty.
2. Create a token: **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   - **Repository access:** Only select repositories, and pick that repository.
   - **Permissions → Repository permissions → Contents:** Read and write.
   - **Expiration:** your choice. When it expires, the app shows "sync problem" until you enter a new one.
3. In ledger, open **settings → sync**. Enter the repository as `owner/name`, keep the file as `ledger.json`, paste the token, and click **connect**. Do this on each device.

The first sync on each device merges what that device already has into the file, so nothing is lost.

On a PC browser that can open files (Edge or Chrome), **use a local file...** syncs with a `.json` file on disk instead. It's one or the other: connecting GitHub replaces a local file.

## How syncing works

- Every tap is saved on the device right away, so nothing waits on the network.
- About a second after a change, the app merges its copy with the synced file and writes the result back. It checks for changes from other devices every 30 seconds (every few seconds for a local file), when you come back to the app, and when the connection returns.
- Offline, changes are kept on the device, and the bar shows "offline" until they sync.
- The merge is three-way. The app remembers the file as of the last sync, so it can tell which side changed what. Edits from both sides are kept. If the same square was changed differently on two devices, the device syncing now wins. A deleted column stays deleted unless it was renamed or edited elsewhere in the meantime.
- With GitHub, every save is a commit, so the repository keeps the full history of your ledger.
- **settings → download a copy** saves a backup.

## Files

| File | What it is |
|---|---|
| `index.html`, `app.css`, `app.js` | The app |
| `core.js` | Data model, ordering and merging (shared logic) |
| `text.js` | The app's wording |
| `sw.js` | Offline cache (service worker) |
| `manifest.webmanifest`, `icons/` | Installable-app details |
| `serve.ps1` | Tiny local web server for testing on Windows |
| `android/` | The Android app and widget |
| `ledger.apk`, `android-app.json` | The Android app to install, and its version |

## Using the grid

- **Click a square** to cycle through its philosophy's three symbols, then empty.
- **Right-click a square** (press and hold on a touch screen) for every status, a written note, or clear. A square with a note shows a small corner mark. Hover over it to read the note.
- **Click a philosophy's name** to see its full text, plus edit, pin, kill or revive, and delete.
- **Edits are remembered.** Changing a philosophy's text, nickname or type keeps the old version. Click its name, then **history**, to see each version and when it was saved. All edits within 24 hours of the first count as one, keeping the last. The day of an edit shows a 💡: on its own in a square with no symbol, or small in the corner beside one.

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
