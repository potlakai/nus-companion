# Nūs Companion

Ask about your screen by voice or text. The Knot points, guides and can act.

![The first run: Nūs opens Notepad and types a hello, then the Knot says hi from the corner of the screen](https://raw.githubusercontent.com/potlakai/nus-companion/main/docs/first-run.png)

The first time you start it, Nūs opens Notepad, types this, and the Knot says
hello from the corner of your screen.

The Nūs Companion is a Windows app (Electron), with a beta for Apple Silicon
Macs. The Knot sits on your screen. Hold Ctrl+Alt (on a Mac,
Control+Option+Space) and ask about what you see, and it answers, points at
the right place, walks you through it step by step, or does it for you with
Hands.

## Get it

Download it from the
[latest release](https://github.com/potlakai/nus-companion/releases/latest),
from https://publikhq.com/nus, or from https://potlakai.github.io/nus.

**Need help setting up Nūs? Let AI walk you through it.** Copy a ready-made
prompt into Claude, ChatGPT or another AI assistant, and it guides you one step
at a time: [the Windows prompt](setup/windows.md) or
[the Mac prompt](setup/macos.md). It is optional; the steps below are the
same thing, by hand.

### Install on Windows

Windows 10 and 11, x64.

1. Download
   [`Nus-Companion-Setup.exe`](https://github.com/potlakai/nus-companion/releases/latest/download/Nus-Companion-Setup.exe)
   (about 500 MB). Not the Portable, `.yml` or `.blockmap` files.
2. Open it. The installer is not code-signed yet, so Windows SmartScreen may
   say "Windows protected your PC": click **More info**, then **Run anyway**.
3. It installs without asking anything, for your user only, and starts by
   itself. Later, find it in the Start menu or on the desktop as
   **Nus Companion**.
4. Sign in with publik in the window that opens (free, no AI key needed). You
   do not need to buy publik's plan. Back in Nūs, click **Connect your plan**:
   it is free and starts Nūs.

No **Run anyway** button? Smart App Control or S mode blocks apps that are not
signed yet; we do not ask you to turn those off. More fixes are in
[the Windows prompt](setup/windows.md), and you can read it without an AI.

### Install on a Mac (beta)

Apple Silicon (M1 or newer), macOS 12 or newer. Intel Macs are not supported.

1. Download
   [`Nus-Companion-mac-arm64.dmg`](https://github.com/potlakai/nus-companion/releases/latest/download/Nus-Companion-mac-arm64.dmg)
   (about 580 MB), open it, and drag **Nus Companion** into **Applications**.
2. Open it from Applications. It is not signed with Apple yet, so macOS says it
   could not verify it: click **Done**, then **System Settings**,
   **Privacy & Security**, **Open Anyway**, and confirm.
3. Sign in with publik in the window that opens.
4. Allow the microphone and the screen when Nūs asks, and Accessibility the
   first time it types for you.

The Mac version does not update itself yet: download it again for a new
version. Each new version asks for "Open Anyway" and the permissions again.
More fixes, including "is damaged and can't be opened", are in
[the Mac prompt](setup/macos.md).

## Who answers

You pick:
- your own key (a free Gemini key, or Anthropic, OpenAI or Nvidia), or
  Claude Code if it is installed and signed in, or
- publik API, after Sign in with publik (from 0.1.18).

When you ask, your question and a picture of your screen go to the AI you
picked. Speech to text, text to speech and search over your own notes run on
this computer.

## What Nūs collects

Anonymous usage stats (an install id, the version, which features are used,
no content). You can turn them off in Settings.

## Build from source

```
npm install
npm run setup:voice
npm run setup:embed
npm run start:companion
```

`npm run dist:companion` builds the Windows installer. It needs the whisper.cpp
binaries in `vendor/whisper` (from `npm run setup:voice`) and the icons in
`build/`, which are not in this repo yet.

## Licence

Apache-2.0 for the code in this repo. "Nūs" and the Knot are trademarks of
Pranav Desu. Third-party parts are listed in `THIRD-PARTY.md`.
