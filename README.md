# Just Click

A screen companion for schoolwork on the Mac. Pip, a small golden eagle, sits on your screen. Hold a key
and ask about what you see: Pip answers, points at the right place, or walks you through it step by step.

Just Click runs on **your own AI plan**: Claude through Claude Code, or ChatGPT through Codex. A free
option is planned. There is no Just Click account to make, no API key to paste, and no usage tracking.

> **Early test version.** [Download Just Click for Mac](https://github.com/higamer312/JustDoit/releases).
> Some parts are still being fixed. macOS blocks it the first time you open it: [the setup guide](setup/macos.md)
> shows what to click.

## What you need

- A Mac with Apple Silicon (M1 or newer) and macOS 13 or newer
- One of these. Just Click helps you install it and sign in, under Settings, **What Pip runs on**:
  - [Claude Code](https://code.claude.com/docs/en/setup), with a paid Claude plan
  - [ChatGPT Codex](https://learn.chatgpt.com/docs/cli), with a ChatGPT plan

The three Mac permissions, picking your AI, and what to do when something is stuck:
[the setup guide](setup/macos.md).

## You are in charge of it

| To do this | Do this |
|---|---|
| Stop what Pip is doing right now | The Stop button beside Pip, say "stop", or Esc |
| Pause for an hour | Menu bar icon, **Pause for an hour** |
| Turn it off | Menu bar icon, **Turn off**, or **On or off** in Settings |
| Quit | Menu bar icon, **Quit** |

Off means off: no listening, no looking at the screen, no clicking and no questions to your plan until you
turn it back on. Just Click closes by itself when LockDown Browser opens (**Settings**, **What Pip can do**
has the switch). Before any other test that does not allow help, turn it off or quit it first.

## New versions

When a new version is out, it shows up in **Settings**, **Updates**. Press **Download**, and it goes in once you quit
Just Click, or at once with **Restart and update**. Just Click checks that the download really came from us first. Your
settings and notes stay. Until Just Click is signed with Apple, your Mac asks you to allow its permissions again.

## What leaves your Mac

When you ask something, your question and, if it is about your screen, a picture of it go to the
company behind the plan you picked: Anthropic for Claude or OpenAI for ChatGPT.

When a question needs a fact Pip is not sure of, he can look it up online through the same plan. A few search words are
sent, and you see them as they go. With Claude Code, your Mac may also open some of the pages it found. To turn this off,
use **Look things up online** in **Settings**.

Once a day, Just Click asks GitHub whether a new version is out. Nothing about you is sent. To turn this off, use
**Look for new versions** in **Settings**, **Updates**.

Turning speech into text, Pip's voice, and searching your own notes all happen on the Mac.

Pip's own voice is one download of about 123 MB. Just Click asks before it starts, during the setup, and works without it:
Pip then uses the voice your Mac already has. A larger model for hearing you (465 MB) is optional, in **Settings**.

## Build from source

```
npm install
npm run setup:voice
npm run setup:embed
npm start
```

`npm test` runs the tests. The Mac app is built on GitHub: Actions, **build-mac**, **Run workflow**.

## Credit and licence

Just Click is a fork of [Nūs Companion](https://github.com/potlakai/nus-companion) by Pranav Desu, used under
the Apache License 2.0. This version is changed: a new name and character,
only your own plan for answers, no accounts or statistics, and an off switch. "Nūs" and the Knot are trademarks
of Pranav Desu; Just Click is not made or endorsed by them.

The code is under the same licence, in [`LICENSE`](LICENSE). Third-party parts are listed in
[`THIRD-PARTY.md`](THIRD-PARTY.md). Pip, the Just Click name and the logo belong to Just Incorporated.
