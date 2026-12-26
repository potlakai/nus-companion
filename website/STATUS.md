AGENT: Codex
TASK: Privacy page, Circle tool and public plan wording
STATUS: Done
BRANCH AND LAST COMMIT: codex/download-page — Document Mac privacy and Circle, and clarify public plan requirements
FILES ADDED: website/privacy.html. Updated website/index.html, website/setup.html, website/style.css and website/STATUS.md.
WHAT I CHECKED: All three pages in Chrome at 320, 390, 768 and 1280 px. Checked footer navigation, deletion link, images, font, horizontal overflow, steps 1–26, no skip instructions, no outside requests or scripts, and no download or release links.
PROBLEMS OR QUESTIONS: See Unsure below.

## Privacy claim evidence

Paths and line numbers refer to the read-only app snapshot on just-click/make-it-ours at 8a03c05. These are code checks, not a network audit of the providers.

| Claim | Evidence |
| --- | --- |
| Spoken questions are transcribed locally. The question goes to the AI as text, not microphone audio. | companion/src/stt.js 3–17, src/stt-local.js 137–181, companion/src/voice/parakeet-worker.js 21–26, companion/index.js 5251–5262, 6775–6781 |
| Claude Code uses Anthropic and Codex uses OpenAI. The chosen plan is preferred, otherwise installed tools are checked in that order. | src/plans/catalog.js 13–19, src/ai.js 64–74, 207–220, companion/home/index.html 115–117 |
| A general question can use text alone. Screen questions can include an image and follow-ups can include earlier messages. | companion/index.js 2025–2079, 4057–4059, 4071–4077, 6739–6751, 6775–6781 |
| Hands can send screen images while performing actions. | companion/index.js 3583–3590, 3663–3668, companion/src/hands/agent.js 229 |
| Homework mode can send a new screen image on a detected change without a new question. | companion/src/guide/assignment.js 345–376, companion/index.js 4224, 4360–4370, companion/src/tutor/session.js 53–65, 109–128 |
| Circle sends the full screen with the marked area and a close-up when asked. | companion/src/circle.js 2–7, companion/index.js 7350–7376 |
| Saved facts and passages from linked folders or notes can be included in prompts. | companion/index.js 3442–3451, 3992–4020, src/main-companion.js 397 |
| Asking about imported chats can send matching excerpts. | companion/src/recall/recall.js 56–79, companion/index.js 3406–3423, 6775–6781 |
| Questions about dropped files send the name and up to 30,000 characters of text or an image. | companion/index.js 7034–7055, 7084–7093 |
| Test it requests OK without a screenshot. | src/main-companion.js 144–150, src/ai.js 225–228 |
| Reminders, diary entries, facts and imported chats are stored locally. | companion/index.js 1011–1012, 3316–3317, 3335–3337, 6653–6660 |
| Save transcripts defaults on. Save session audio defaults off. Both are in Settings under Privacy. | companion/src/store.js 39–42, companion/home/index.html 168–174, companion/home/home.js 516–517, src/main-companion.js 383–389, 437–439, companion/index.js 636 |
| Downloads is watched by default for supported export ZIPs, including Claude and ChatGPT. Users can disable automatic imports. | companion/src/store.js 118–120, companion/index.js 2385, 3355–3365, 7687, companion/src/recall/watcher.js 39–57, 69–75, companion/src/recall/ingest.js 6–10, companion/home/index.html 183–187, companion/home/home.js 645 |
| Screen recording lets Pip see the screen. Microphone enables speaking. Holding and tapping behave differently. Typing is available. | companion/src/tour.js 295–301, companion/index.js 2025, 5056–5058, 5083–5105, 5860–5879 |
| Optional Accessibility enables clicking and typing. Automation lets the first greeting use a new TextEdit document. | companion/home/index.html 143–145, companion/index.js 3547, 5879, 6002–6012, companion/src/mac-hello.js 30–46, electron-builder.companion.config.js 91–92 |
| The small Whisper model and default voice are bundled. Missing voice files can be downloaded when enabled. | electron-builder.companion.config.js 33–37, 75–87, companion/home/home.js 80–86, companion/src/voice/index.js 175–190 |
| Optional Parakeet download is about 465 MB as displayed by the app. Missing files can be fetched at startup if enabled. | companion/home/home.js 99–114, companion/src/voice/parakeet.js 17–23, 97–125, companion/index.js 7618–7620 |
| Terminal shows the selected tool's installer and waits for Return. | src/plans/catalog.js 14–17, src/plans/terminal.js 18–26, src/main-companion.js 169–175 |
| Menu bar offers Turn off Just Click and Pause for an hour. Disabling stops work and leaves saved stores in place. | companion/index.js 2304–2328, 2340–2348, 2420–2423 |
| Saved → List → Diary → Delete all clears diary entries after confirmation. | companion/home/index.html 78–96, companion/home/home.js 193–206, 551, companion/index.js 7713, companion/src/diary.js 240–248, 322 |
| Forget removes a saved fact from the memory list. | companion/home/index.html 176–179, companion/home/notes-list.js 26, companion/home/home.js 635, companion/index.js 7673 |
| Forget all imported chats removes the app’s chat store and search vectors, leaving facts and original ZIPs. | companion/home/index.html 183–187, companion/home/home.js 643, companion/index.js 3317, 3336, 7688, companion/src/recall/chats.js 283–289 |
| Delete all tasks and projects clears those stores after confirmation. | companion/home/index.html 140–147, companion/home/home.js 642, companion/index.js 3761–3769 |

## Other page checks

- Circle shortcut, drawing, question and Esc are in companion/index.js 2493, 7342–7376, companion/renderer/renderer.js 1300 and setup/macos.md section 5.
- The public plans and Mac requirements match setup/macos.md sections 1 and 4 and src/plans/catalog.js 14–17. Public availability is gated in src/ai.js 32, 126, 237. The future availability sentence comes from the requested copy.

## Unsure

- I could not verify a single in-app wipe or a complete deletion procedure for saved session transcripts, recordings, logs and backups. Only confirmed category controls are described.
- The app cannot establish the providers’ retention, training or deletion practices. No promises about those or about every network request made by installed tools.
- The Mac permission label includes system audio. I verified screen capture, but not the full behavior of system audio capture in the standalone Mac build.
