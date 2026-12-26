// The app's wording: every piece of text longer than two words.
// {placeholders} are filled in by the app; keep them in the text.
// (Symbol labels like "followed" are in core.js, next to their symbols.)
export const TEXT = {
  // Pop-up message: you try to enter something in a dead philosophy
  deadHere: '{name} is dead here: only 🪽 revived can come next',
  // Pop-up message: an earlier 🪦 would no longer be followed by 🪽
  afterDead: 'After 🪦 the next entry has to be 🪽 revived',
  // Pop-up message: adding or editing with a nickname already in use
  duplicateNickname: "There's already a philosophy with that nickname",
  // Pop-up message: writing a note
  noteStartsWithSymbol: "A note on an empty square can't start with a symbol",
  // Pop-up message: you act on a philosophy another device just deleted
  removedElsewhere: 'That philosophy was removed on another device',
  // Delete confirmation, under the title
  deleteWarning: 'This removes the philosophy and every entry in it',
  // Square menu (press and hold)
  writeNote: 'write a note...',
  // Sync problem message
  tokenRejected: 'GitHub rejected the token. It may have expired. Enter a new one in settings',
  // Sync problem message
  tokenCantWrite: "The token can't write to that repository. Check its permissions in settings",
  // Sync problem message
  repoNotFound: 'GitHub repository not found. Check the name and the token in settings',
  // Sync problem message: the data file is broken
  invalidJson: "{file} isn't valid JSON, so it wasn't changed. Fix it in another editor",
  // Sync problem message (local file on a PC)
  fileMoved: '{file} was moved or deleted. Open it again in settings',
  // Pop-up message when you tap "offline"
  offlineMessage: 'No connection to GitHub. Changes are saved here and sync when you are back online',
  // Pop-up message: connecting GitHub
  badRepoName: 'Repository should look like owner/name',
  // Pop-up message: connecting GitHub without a token
  needToken: 'Paste a GitHub token',
  // Pop-up message: connecting GitHub
  publicRepo: 'Note: that repository is public, so anyone can read your ledger',
  // Pop-up message (local file on a PC)
  connectedTo: 'Connected to {file}',
  // Pop-up message (local file on a PC)
  savingTo: 'Saving to {file}',
  // Pop-up message: GitHub connected
  syncingToast: 'Syncing with {file}',
  // Pop-up message: settings, loading a font
  fontLoaded: 'Loaded {file}. Pick "font file" for headings or body',
  // Pop-up message: settings, loading a font
  fontUnreadable: "That file isn't a font this browser can read",
  // Pop-up message at start-up
  readFailed: 'Could not read saved data in this browser',
  // Settings, font list
  noFontFile: 'font file (none loaded)',
  // Settings, heading font list
  sameAsBody: 'same as body',
  // Settings, fonts
  loadFontFile: 'load font file...',
  // Settings, sync
  syncingWithGitHub: 'Syncing with {file} on GitHub',
  // Settings, sync (local file on a PC)
  syncingWithFile: 'Syncing with {file}',
  // Settings, sync
  notSynced: 'Not synced. Saved in this browser only',
  // Settings, sync (PC)
  useLocalFile: 'use a local file...',
  // Settings, sync (PC)
  createLocalFile: 'create local file...',
  // Settings, sync
  downloadCopy: 'download a copy',
  // Settings, bottom
  versionNone: 'version: not installed for offline use',
  // Lists panel and widget, when empty
  noPhilosophies: 'No philosophies yet',
  // Bottom bar
  addNew: 'add new philosophy',
  // Notice at the top before sync is set up. {setup} and {hide} are the two links in the next rows
  connectNotice: 'Saved in this browser only. {setup} in settings, or {hide}',
  // ... its first link
  connectNoticeSetup: 'Set up sync',
  // ... its second link
  connectNoticeHide: 'hide this',
  // Notice at the top (local file on a PC)
  needsOk: 'The browser needs your OK to keep syncing with {file}.',
  // Main screen with no philosophies
  emptyGrid: 'No philosophies yet.',
  // ... the link after it
  emptyGridAdd: 'Add one',
  // Android: notice at the top when a newer app is out. {link} is the link in the next row
  appUpdate: 'A new version of the Android app is ready. {link}',
  // ... its link
  appUpdateLink: 'Download it',
  // Android: settings, next to the time
  reminderSetting: 'remind me at',
  // Android: settings, under the time
  reminderHelp: 'Only if today still has an empty square',
  // Android: pop-up message if you turn down the permission
  reminderBlocked: "Notifications are off for ledger, so the reminder can't show",
  // Android: name in the phone's notification settings
  reminderChannel: 'Daily reminder',
  // Android: reminder notification, title
  reminderTitle: 'ledger',
  // Android: reminder notification, text
  reminderBody: "Today isn't filled in yet",
};
