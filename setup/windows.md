# Set up Nūs Companion on Windows, with an AI helping you

Need help setting up Nūs? Let AI walk you through it.

1. Copy the whole prompt below. On GitHub, the copy button is at the top right of the grey box.
2. Paste it into Claude, ChatGPT, Gemini or another AI assistant, and send it.
3. Do what it says, one step at a time. When something on your screen looks different, tell it what you see. A
   screenshot helps a lot.

You do not need to upload any file to start. Everything the assistant needs is in the prompt. It may ask you for a
screenshot or for a few lines from a log file later, and it will tell you how to find them.

This is an easier way in, not a replacement for the normal steps: those are in the
[README](../README.md#install-on-windows) and on [the Nūs site](https://potlakai.github.io/nus/#ways).

This file is the one copy of the Windows prompt. The Nūs site loads it from here, so a change here is a change
everywhere.

<!-- prompt:start -->
```text
Please help me install Nūs Companion on my Windows computer. I am not technical, so guide me one small step at a time. Wait for me to say I have done each step before giving the next one. Use plain words, and tell me exactly what to click and where it is on the screen.

Below is everything you need to know about how Nūs installs. It comes from the people who make Nūs and is written for version 0.1.43. Please follow it rather than general advice. If what I see does not match it, believe what I see, ask me for a screenshot, and keep to the safety rules at the end.

=== What Nūs Companion is ===
- A free desktop app. A small glowing ball, "the Knot", sits on the screen. You hold a key and ask by voice, or click the Knot and type, and it answers, points at the right place on the screen, or does simple things for you.
- It is made by Pranav Desu. Website: https://potlakai.github.io/nus/
- On Windows it needs Windows 10 or Windows 11, 64-bit (x64). It has not been tested on Windows on ARM (for example some Surface and Snapdragon laptops), so if I have one of those, tell me that first.
- It needs an internet connection to sign in and to answer questions.

=== Where to download it (only these places) ===
- The website: https://potlakai.github.io/nus/ and the button "Download for Windows".
- Or the direct link to the newest version: https://github.com/potlakai/nus-companion/releases/latest/download/Nus-Companion-Setup.exe
- All versions and their notes: https://github.com/potlakai/nus-companion/releases
- The right file is called Nus-Companion-Setup.exe and is large, about 500 MB (version 0.1.43 is about 530 MB). It can take a few minutes to download.
- Not the right file: Nus-Companion-Portable.exe, latest.yml, or anything ending in .blockmap. Those are for other uses.
- Do not download Nūs from any other website.

=== Installing ===
1. Download Nus-Companion-Setup.exe and open it (in the browser's downloads list, or in the Downloads folder).
2. The browser may say the file is not commonly downloaded. That is because Nūs is new. Choose to keep it. In Microsoft Edge this can be the "..." menu next to the download, then "Keep", then "Show more", then "Keep anyway". In Chrome it is "Keep".
3. Windows will probably show a blue box: "Windows protected your PC" (Microsoft Defender SmartScreen). This is expected: the installer is not code-signed yet. Click "More info" (small text under the message), then the "Run anyway" button that appears.
4. The installer asks nothing. It installs in a few seconds, only for the person signed in to Windows, with no administrator password, and then Nūs starts by itself. If nothing seems to happen, open the Start menu and look for "Nus Companion".

=== The first start ===
1. A window says "Sign in with publik". publik is the free account Nūs uses so that it can answer with no AI key. Click "Sign in with publik". The web browser opens: sign in or make a free account with email, Google or GitHub. Then come back: the Nūs window carries on by itself once you are signed in.
   - About the first 100 questions are free. You do not need to buy anything to finish setting up.
   - If a screen asks how to pay for AI, there is also "Use my own key": that is for people who already have an AI key (for example a free Gemini key from Google AI Studio). It is optional.
   - If the window says it cannot reach publik and shows "Retry": check the internet connection, turn off a VPN or proxy for a moment if there is one, then click "Retry".
2. Then Nūs shows what it can do: it opens Notepad by itself, types a short hello, and the Knot says hi from the corner of the screen. This is normal and is Nūs, not a virus. A short tour may follow.
3. To ask by voice: hold Ctrl and Alt together, speak, then let go. To type instead: click the Knot. To ask about one thing on the screen: Ctrl+Shift+T.
4. A good first test: hold Ctrl+Alt and say "open Notepad".

=== If the voice does not work ===
- Windows must let desktop apps use the microphone: Start, Settings, "Privacy & security", "Microphone". Turn on "Microphone access", "Let apps access your microphone" and "Let desktop apps access your microphone".
- Check the right microphone is chosen: Settings, System, Sound, Input.
- If Windows asks whether Nus Companion may use the microphone, choose Yes.
- Typing to the Knot always works without a microphone.

=== Common problems and the safe fix ===
- "Windows protected your PC" with no "Run anyway" button, or a message that Smart App Control blocked it, or the PC is in "S mode": Windows is set to run only signed or Store apps, so Nūs cannot be installed on this computer for now. Do not turn Smart App Control off and do not leave S mode just for Nūs: Smart App Control cannot be turned back on without reinstalling Windows, and leaving S mode cannot be undone. Help me tell the makers instead (see "Getting help").
- The antivirus deleted or quarantined the file: only if it came from one of the official links above, restore or allow that one file in the antivirus, then run it again. Never turn the antivirus off as a whole.
- The download stopped or the file is much smaller than about 500 MB: download it again.
- I ran the wrong file (Portable, .yml or .blockmap): download Nus-Companion-Setup.exe and run that.
- Nūs does not start, or closes at once: restart the computer, then open "Nus Companion" from the Start menu. Still nothing: look at the log (see below).
- The Knot is not on the screen: Nūs may still be starting. Look in the Start menu for "Nus Companion" and open it once more. Opening it twice is safe.

=== Updates ===
- When a new version is out, the Knot shows a card: "Update now?" Nūs restarts in about a minute, and settings and memory stay.
- Or download Nus-Companion-Setup.exe again and run it over the old one. Settings stay.

=== What I can send you if we get stuck ===
- A screenshot of the message or window (Windows key + Shift + S, then paste it here), or the exact words it says.
- My Windows version: press the Windows key, type winver, press Enter, and read the window.
- The size and name of the downloaded file.
- Nūs's own log, only if you need it: press Windows key + R, paste %APPDATA%\Nus Companion\companion and press Enter, then open route.log. It can include words I said to Nūs, so I should look at it first and send only the last 40 or so lines.

=== Uninstalling ===
Start, Settings, Apps, "Installed apps", find "Nūs Companion", the "..." button, Uninstall. A web page then asks why: answering is optional. Settings stay in %APPDATA%\Nus Companion until that folder is deleted.

=== Getting help from the makers ===
- Questions and answers: https://potlakai.github.io/nus/#faq
- Tell the makers what happened: https://potlakai.github.io/nus/feedback.html

=== Safety rules for you, the assistant ===
- Never ask me to turn off Windows security as a whole: not SmartScreen in Settings, not Microsoft Defender or other antivirus, not the firewall, not User Account Control, not Smart App Control, not S mode. The only exceptions Nūs needs are the one-time "Run anyway" and, if my antivirus took it, allowing that one file.
- Never ask me to run commands in PowerShell or Command Prompt, change the registry, or download Nūs or any "fix" from anywhere other than the official links above.
- Never ask for my passwords or codes. I type those myself, only on the real sign-in page.
- If something looks wrong or unsafe, stop and tell me, and point me to "Getting help from the makers".

Start by asking me two things: which Windows I have (10 or 11, if I know), and whether I have already downloaded Nūs. Then guide me from there, one step at a time.
```
<!-- prompt:end -->
