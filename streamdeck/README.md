# Epizen Mini

In Settings → Stream Deck choose display only (default) or enable controls before
connecting. Disconnect to change permissions. Access is local, session-only and
independent of Agent access. Any same-account process can use the granted rights.
Focus shows the running timer. Tap the clock to pause or resume, Stop to save,
Break to accept an offer or Skip to continue focusing. End rest clears a running
break. Hold Reset for two seconds to reset the cycle count. Check Epizen if a save fails.

Today opens the existing daily note. Hold for 650 ms for this week. Missing
notes are never created. Tasks shows five unfinished Daily tasks per page.
Hold Home for 650 ms for the next five. A border marks the active task.

Tap a task to run a stopwatch or hold two seconds and release for the configured
Pomodoro. Tap the active row to save and stop. Selecting another saves and
switches. Finish any break and resolve pending write errors first. If the list
changes during a press, refresh and choose again.

Task completion requires its own opt-in. Hold Tasks on Home to enter Complete.
Hold a check-marked tile for two seconds to complete it. Stop and save an
active or paused task before checking it off.

## Build and install side by side

With Node 24.22 or newer, run `npm ci`, `npm test`, then
`npm run package -- "$HOME/Library/Application Support/com.elgato.StreamDeck/ProfilesV3"`
from this folder. The last argument is read only and optional for CI. The
Elgato CLI validates and packs the staged plugin. See [bundled profiles](https://docs.elgato.com/streamdeck/sdk/guides/profiles/).
Use the installer inside `dist/epizen-streamdeck-mini-bundle.zip`.

1. Export all existing profiles in Stream Deck and record the selected profile.
   Keep a dated local backup. Stop if the plugin ID or an Epizen profile already exists.
2. Install a compatible Epizen build separately. Open the .streamDeckPlugin
   in Stream Deck 7.4+ and accept the bundled Mini profiles. Select Epizen · Home
   manually. The separate profile files are copies for inspection or recovery.
   Do not import a second copy. Navigation relies on the plugin-owned profiles.
3. Select a disposable test vault in Epizen and connect in Settings → Stream Deck.
   Verify display-only first, then disconnect and opt into controls as needed.
4. To undo, disconnect, select the prior profile, remove only the new Epizen
   profiles and plugin through Stream Deck, and return to the previous Epizen build.
   Never restore vault data as part of a profile rollback.

Apps launches Talking Head, Mr. Suit, Orca, Epizen and Obsidian by bundle ID.
System uses Fred Emmott Audio Switcher 3.2 for output. Select the Output key
after installation, choose MacBook Pro Speakers and WH-1000XM6 as the two
outputs on this Mac, then verify both directions. Device IDs stay on your Mac.
Check native Multimedia assignments for Play/Pause and Mute before using them.
The lower left key stays free because no window zoom shortcut was confirmed.
Settings opens the Epizen Stream Deck section when controls are connected.

Studio references the existing StreamCraft plugin (mode, meditation, display,
camera and audio). Leave its plugin, OBS scene collection and overlay service
in place. Tap Home to return or hold it for 650 ms to open Clips.

Clips uses OBS WebSocket v5 on loopback. Enable authentication in OBS, then
enable Replay Buffer and choose its duration in the intended output profile.
The plugin reads OBS’s local connection settings at runtime. No credentials
belong in these profiles. Arm before saving a clip. Record toggles separate
file recording with elapsed time. Recordings opens the configured folder.
Open OBS launches the app only. No key starts streaming.

To render a review sheet after packaging, run
`node scripts/preview.mjs "$HOME/Library/Application Support/com.elgato.StreamDeck/Plugins/com.streamcraft.deck.sdPlugin/assets/keys"`.
This reads StreamCraft’s installed default icons for the preview only. Generated
profiles contain references to its actions and no copied studio assets.
