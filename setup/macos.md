# Set up Just Click on a Mac

About ten minutes. Do the steps in order.

## 1. Check your Mac

Apple menu, **About This Mac**. You need a chip that starts with **Apple M** and macOS 13 or newer.

## 2. Install Just Click

1. [Download Just Click](https://github.com/higamer312/JustDoit/releases). Open `Just-Click-mac-arm64.dmg` and drag **Just Click** onto **Applications**.
2. Open **Just Click** from Applications.
3. The first time, macOS says it could not verify the app, because this build is not signed with Apple yet.
   Click **Done**, not Move to Trash.
4. Open **System Settings**, **Privacy & Security**, scroll down to **Security**, and click **Open Anyway** next
   to Just Click. Confirm with your password or Touch ID. The button is there for about an hour after you try to
   open the app. If it is gone, open Just Click again.

Only do this for a copy you got from the Just Click page itself. You do it once for each new version.

## 3. Give it permission

When Just Click first opens, Pip shows the first three on one card, with the steps for each. Press **Allow**, turn on Just Click in the list that opens, and the card moves to the next one. To see it again, click Pip in the menu bar, then **Mac permissions**. You can change your mind later in **System Settings**, **Privacy & Security**.

| Permission | What it is for | If you say no |
|---|---|---|
| Screen & System Audio Recording | Seeing what you ask about | Pip answers without seeing your screen |
| Microphone | Hearing your question when you press the talk key | You can still type |
| Accessibility | Reading the words in the app you ask about, and clicking and typing when you ask Pip to do something for you | Pip still answers and points, from the picture of your screen |
| Automation (TextEdit) | The short hello on the first start | The hello is skipped |

The card also tries each one and says **Works** when it does. For the microphone, press **Test it** and say something.

After an update, macOS treats Just Click as a new app. The switches in System Settings can look on and still belong to the old version. The card comes up by itself: press **Allow** on each one. That clears the old switch and asks again.

When you turn on the screen permission, your Mac shows a box. Press **Quit & Reopen**. Just Click closes for a moment and comes back to the same card. If you chose Later, press **Restart Just Click** on the setup card.

## 4. Pick a voice, then what Pip runs on

Pip first asks how he should sound. **Pip's voice** is one download of about 123 MB and starts only when you press **Download**. **Your Mac's voice** needs no download, so pick it if your Mac is low on space. You can switch later in **Settings**, **Talking with Pip**.

Then Pip asks what he runs on. You can also open **Settings**, **What Pip runs on**, at any time. Set up one of these:

| Choice | What you need |
|---|---|
| Claude Code | A paid Claude plan |
| ChatGPT Codex | A ChatGPT plan |

**Claude Code or ChatGPT Codex**

1. Click **Install**. Terminal opens and shows the official command. Press Return to run it.
2. Back in Just Click, click **Sign in** and finish in your browser.
3. Click **Test it**.

## 5. Try it

Hold **Control+Shift+Space**, ask something about what is on your screen, and let go. Or click Pip and type.

To use other keys, open **Settings**, **Talking with Pip**, and press **Change**. Most combinations work, such as Option and Left Arrow, and so does a function key alone. If the keys already do something on a Mac, Pip tells you. **Press once to talk** lets you press to start and again to send, instead of holding.

To ask about one thing, press **Control+Shift+T** and draw a circle around it, or just click it. Then type your question,
or hold your talk keys and say it. **Esc** clears the circle.

For homework, say "help me with this problem". Pip gives one hint at a time on a card beside your work. Say "check my
work" to have your own lines checked, or "draw the SN2 mechanism" or "graph y = x^2 - 4" to see it drawn. Set your level and what each class allows in **Settings**, **Schoolwork**.

## Stop it, pause it, turn it off

| To do this | Do this |
|---|---|
| Stop right now | The Stop button beside Pip, say "stop", or **Esc** |
| Pause for an hour | Menu bar icon, **Pause for an hour** |
| Turn it off | Menu bar icon, **Turn off** |
| Quit | Menu bar icon, **Quit** |

Just Click closes by itself when LockDown Browser opens, and stays closed until you open it again. The switch is in **Settings**, **What Pip can do**, **Close for LockDown Browser**, and it starts on. Before any other test that does not allow help, turn Just Click off or quit it first.

## When something is stuck

| What you see | What to do |
|---|---|
| "Signed out", "Not installed" or "Needs an update" | Settings, **What Pip runs on**: the button there fixes it. Then **Test it** |
| A permission is on, but Just Click says it is off | Click Pip in the menu bar, **Mac permissions**, and press **Allow** there. The switch belongs to an older version, and this clears it |
| "Just Click is damaged and can't be opened" | Click Cancel, delete it, and download it again from the Just Click page |
| Pip does not hear you | **System Settings**, **Sound**, **Input**: choose the right microphone |
