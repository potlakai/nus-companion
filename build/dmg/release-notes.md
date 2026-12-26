**This is an early test version.** Parts of it are still being fixed.

You need a Mac with an M1 chip or newer, macOS 13 or newer, and your own paid Claude plan or a ChatGPT plan.

## Install it

1. Download `Just-Click-mac-arm64.dmg` below and open it. The `.json` file is only for Just Click's own updates: you don't need it.
2. Drag **Just Click** onto **Applications**, then open it from there.
3. macOS blocks it the first time, because Just Click is not signed with Apple. Click **Done**, not Move to Trash.
4. Within the next hour, open **System Settings**, **Privacy & Security**, scroll down to **Security** and click **Open Anyway** next to Just Click. Enter your Mac password.

No **Open Anyway** button? Open Just Click once more, click **Done**, and look again. Do this only for a copy you downloaded from this page.

## Allow what Pip needs

Pip shows a card with these. Press **Allow** on each one and turn on Just Click in the list that opens.

| Permission | What it is for | If you say no |
|---|---|---|
| Screen & System Audio Recording | Seeing what you ask about | Pip answers without seeing your screen |
| Microphone | Hearing your question while you use the talk key | You can still type |
| Accessibility | Reading the words in the app you ask about, and clicking and typing when you ask Pip to | Pip still answers and points |

## Pick a voice

Pip asks how he should sound. **Pip's voice** is one download of about 123 MB, and it starts only when you press **Download**. **Your Mac's voice** needs no download.

## Try it

Hold **Control+Shift+Space**, ask about something on your screen, and let go. **Control+Shift+P** shows or hides Pip. **Esc** stops him.

- Say "help me with this problem" for one hint at a time.
- Say "draw the SN2 mechanism" or "graph y = x^2 - 4" to see it drawn.
- To use other talk keys, or to press once instead of holding, open **Settings**, **Talking with Pip**.

## After an update

From 0.1.1 on, update in **Settings**, **Updates**. From an older version, quit Just Click, download it here again, replace the copy in Applications, and do steps 3 and 4 again.

macOS treats each new version as a new app, so the permissions card comes back. Press **Allow** on each one again, even if its switch already looks on. If macOS asks for your Mac password to open "Just Click Safe Storage", that is where your settings are kept locked: choose **Always Allow**.

**Good to know:** Pip can look things up online through your own AI plan. The switch is **Look things up online** in **Settings**. The first time you ask about Excel, macOS asks if Just Click may control Microsoft Excel, so Pip can read the cells on your screen and select one.

Permissions, choosing your AI and what to do when something is stuck: [the setup guide](https://github.com/higamer312/JustDoit/blob/main/setup/macos.md).

Turn Just Click off or quit it before any test that does not allow help.

Just Click is based on [Nūs Companion](https://github.com/potlakai/nus-companion) by Pranav Desu (Apache License 2.0) and is not made or endorsed by them.
