# Set up Nūs Companion on a Mac, with an AI helping you

Need help setting up Nūs? Let AI walk you through it.

1. Copy the whole prompt below. On GitHub, the copy button is at the top right of the grey box.
2. Paste it into Claude, ChatGPT, Gemini or another AI assistant, and send it.
3. Do what it says, one step at a time. When something on your screen looks different, tell it what you see. A
   screenshot helps a lot.

You do not need to upload any file to start. Everything the assistant needs is in the prompt. It may ask you for a
screenshot or for a few lines from a log file later, and it will tell you how to find them.

This is an easier way in, not a replacement for the normal steps: those are in the
[README](../README.md#install-on-a-mac-beta) and on [the Nūs site](https://potlakai.github.io/nus/#ways).

This file is the one copy of the Mac prompt. The Nūs site loads it from here, so a change here is a change
everywhere.

<!-- prompt:start -->
```text
Please help me install Nūs Companion on my Mac. I am not technical, so guide me one small step at a time. Wait for me to say I have done each step before giving the next one. Use plain words, and tell me exactly what to click and where it is on the screen.

Below is everything you need to know about how Nūs installs on a Mac. It comes from the people who make Nūs and is written for version 0.1.43 of the Mac beta. Please follow it rather than general advice. If what I see does not match it, believe what I see, ask me for a screenshot, and keep to the safety rules at the end.

=== What Nūs Companion is ===
- A free app. A small glowing ball, "the Knot", sits on the screen. You hold a key and ask by voice, or click the Knot and type, and it answers, points at the right place on the screen, or does simple things for you.
- It is made by Pranav Desu. Website: https://potlakai.github.io/nus/
- The Mac version is a beta. It needs a Mac with Apple Silicon (M1, M2, M3, M4 or newer) and macOS 12 Monterey or newer. Intel Macs are not supported. To check: Apple menu (top left), "About This Mac": it should say "Chip: Apple M..." and a macOS version of 12 or higher. If it says "Processor: Intel", Nūs will not run on this Mac yet, so tell me that and stop.
- It needs an internet connection to sign in and to answer questions.

=== Where to download it (only these places) ===
- The website: https://potlakai.github.io/nus/ and the button "Download for Mac".
- Or the direct link to the newest version: https://github.com/potlakai/nus-companion/releases/latest/download/Nus-Companion-mac-arm64.dmg
- All versions and their notes: https://github.com/potlakai/nus-companion/releases
- The right file is called Nus-Companion-mac-arm64.dmg and is large, about 580 MB. It can take a few minutes to download.
- Do not download Nūs from any other website.

=== Installing ===
1. If an older Nūs is open, quit it first: click the Nūs icon in the menu bar at the top of the screen, then "Quit Nūs".
2. Open the downloaded file (in the Downloads folder, or the browser's downloads list). A window opens with Nus Companion and an Applications folder. Drag Nus Companion onto Applications. If the Mac asks whether to replace an older copy, choose Replace.
3. Open Nus Companion from the Applications folder (Finder, Applications, double-click it).
4. The first time, macOS will not open it. It says Apple could not verify that "Nus Companion" is free of malware. This is expected: Nūs is not signed with Apple yet. Click "Done" (not "Move to Trash").
5. Open the Apple menu, "System Settings", then "Privacy & Security" in the sidebar. Scroll down to the "Security" part. Next to the line about "Nus Companion" being blocked, click "Open Anyway". Then click "Open Anyway" once more in the box that appears, and confirm with the Mac's password or Touch ID. On older macOS versions this is "System Preferences", "Security & Privacy", "General" tab, then "Open Anyway".
6. If instead macOS says the app "is damaged and can't be opened": click "Cancel" (not "Move to Trash"). This usually means the download's internet mark got in the way, and the fix only touches Nus Companion: open Terminal (Finder, Applications, Utilities, Terminal), paste this line, and press Return:
   xattr -dr com.apple.quarantine "/Applications/Nus Companion.app" && open "/Applications/Nus Companion.app"
   It removes the downloaded-from-the-internet mark from Nus Companion only, then opens it. It does not change any setting of the Mac. Only do this for a copy downloaded from the official links above.
7. You do steps 4 to 6 once for each new version.

=== The first start ===
1. A window says "Sign in with publik". publik is the free account Nūs uses so that it can answer with no AI key. Click "Sign in with publik". The web browser opens: sign in or make a free account with email, Google or GitHub. Then come back: the Nūs window carries on by itself once you are signed in.
   - About the first 100 questions are free. You do not need to buy anything to finish setting up.
   - If a screen asks how to pay for AI, there is also "Use my own key": that is for people who already have an AI key (for example a free Gemini key from Google AI Studio). It is optional.
   - If the window says it cannot reach publik and shows "Retry": check the internet connection, turn off a VPN for a moment if there is one, then click "Retry".
2. Nūs shows what it can do: it opens one new TextEdit document and types a short hello. macOS may first ask whether "Nus Companion" may control "TextEdit": click OK or Allow. This is normal and is Nūs.
3. Right after the hello, Nūs asks for two permissions together:
   - The microphone: click Allow. Nūs only listens while you hold the talk key.
   - The screen: so it can see what you ask about. macOS sends you to System Settings, "Privacy & Security", "Screen & System Audio Recording" (on older macOS: "Screen Recording"). Turn on "Nus Companion". When macOS offers "Quit & Reopen", choose it. Nūs comes back and carries on.
4. The first time you ask Nūs to type or press a key for you (for example "type hello"), it asks for one more permission: Accessibility. Click "Open System Settings" on Nūs's card, turn on "Nus Companion" under "Accessibility", then quit Nūs (menu bar icon, "Quit Nūs") and open it again. Then ask again.
5. To ask by voice: hold Control+Option+Space, speak, then let go. To type instead: click the Knot. To ask about one thing on the screen: Control+Shift+T. On a MacBook with a notch, the Knot can sit in the notch (island mode).
6. A good first test: hold Control+Option+Space and say "open Chrome" or "open Safari".

=== When updating from an older Nūs ===
- The Mac version does not update itself yet. To update: quit Nūs, download the new file, and install it the same way (drag to Applications, Replace, then "Open Anyway" once).
- macOS may then ask to let "Nus Companion" use "Nus Companion Safe Storage" in the keychain. Type the Mac's login password and click "Always Allow". This is how Nūs keeps its settings and keys locked on the Mac. If "Deny" was clicked by mistake, Nūs may start with fresh settings; the old settings file is kept next to the new one (its name starts with "companion-settings.json.unreadable") and nothing is deleted. Do not delete it; tell the makers (see "Getting help").
- Each new version is a new app to macOS, so it may ask again for the screen, the microphone and Accessibility.

=== If a permission looks on but Nūs still says it is off ===
This happens after an update: the switch belongs to the old copy. The safe fix touches only Nūs:
1. In System Settings, "Privacy & Security", open the list that is the problem (for example "Screen & System Audio Recording" or "Accessibility"), click "Nus Companion", click the minus (-) button under the list to remove it, then quit and reopen Nūs and turn it on again when asked.
2. Or, in Terminal, one of these lines (each resets only Nūs's own entry, nothing else on the Mac), then reopen Nūs and allow again:
   tccutil reset ScreenCapture com.nus.companion
   tccutil reset Accessibility com.nus.companion
   tccutil reset Microphone com.nus.companion
- On newer macOS, the Mac may sometimes ask again whether Nus Companion may keep recording the screen. Choose Allow to keep using it.

=== If the voice does not work ===
- System Settings, "Privacy & Security", "Microphone": "Nus Companion" must be on.
- Check the right microphone is chosen: System Settings, "Sound", "Input".
- Typing to the Knot always works without a microphone.
- Dictation (typing what you say into other apps) is not on the Mac yet. That is expected.

=== Other common problems and the safe fix ===
- No "Open Anyway" button in Privacy & Security: open Nus Companion from Applications once more first, click "Done", then look again. The button only shows for about an hour after macOS blocked it.
- Nūs does not start, or closes at once: make sure it is in the Applications folder (not opened from the downloaded window), then open it again. Still nothing: look at the log (see below).
- The Knot is not on the screen: Nūs may still be starting. Look for its icon in the menu bar at the top. Opening it again is safe.

=== What I can send you if we get stuck ===
- A screenshot (press Command+Shift+4, then drag over the message; it lands on the Desktop) or the exact words it says.
- My Mac's chip and macOS version, from Apple menu, "About This Mac".
- The size and name of the downloaded file.
- Nūs's own log, only if you need it: in Finder, menu "Go", "Go to Folder...", paste ~/Library/Application Support/Nus Companion/companion and press Return, then open route.log. It can include words I said to Nūs, so I should look at it first and send only the last 40 or so lines.

=== Uninstalling ===
Quit Nūs (menu bar icon, "Quit Nūs"), then drag Nus Companion from Applications to the Trash. Its settings stay in ~/Library/Application Support/Nus Companion until that folder is deleted.

=== Getting help from the makers ===
- Questions and answers: https://potlakai.github.io/nus/#faq
- Tell the makers what happened: https://potlakai.github.io/nus/feedback.html

=== Safety rules for you, the assistant ===
- Never ask me to turn off Mac security as a whole: not Gatekeeper (no "spctl --master-disable", no "Allow apps from anywhere"), not System Integrity Protection, not FileVault, not the firewall. The only exceptions Nūs needs are "Open Anyway" for Nus Companion and, if macOS calls it damaged, removing the internet mark from Nus Companion only, as above.
- Never ask me to use "sudo", type my password into Terminal, or run any command other than the ones written above. Never ask me to download Nūs or any "fix" from anywhere other than the official links above.
- Never ask for my passwords or codes. I type those myself, only into macOS's own boxes or the real sign-in page.
- If something looks wrong or unsafe, stop and tell me, and point me to "Getting help from the makers".

Start by asking me two things: what "About This Mac" says for the chip and the macOS version, and whether I have already downloaded Nūs. Then guide me from there, one step at a time.
```
<!-- prompt:end -->
