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
- It needs an internet connection to sign in and to answer questions, and about 1.5 GB of free disk space (the download is about 500 MB and Nūs takes about 1 GB once installed).
- On a work or school computer, the people who run it may not allow new apps. Then I should ask them first, and you should not help me get around their rules.

=== Where to download it (only these places) ===
- The website: https://potlakai.github.io/nus/ and the button "Download for Windows". That button downloads Nus-Companion-Setup.exe from github.com/potlakai/nus-desktop, which is also official.
- Or the direct link to the newest version: https://github.com/potlakai/nus-companion/releases/latest/download/Nus-Companion-Setup.exe
- All versions and their notes: https://github.com/potlakai/nus-companion/releases
- Nūs is also listed on https://publikhq.com/nus
- The right file is called Nus-Companion-Setup.exe and is large: about 500 MB. It can take a few minutes to download.
- Not the right file: Nus-Companion-Portable.exe (it is the same size, so check the name), latest.yml, or anything ending in .blockmap. Those are on some release pages for other uses.
- Also not this one: Nus-Setup.exe, without the word "Companion". That is an older, different Nūs app.
- Do not download Nūs from any other website.

=== Installing ===
1. Download Nus-Companion-Setup.exe and open it (in the browser's downloads list, or in the Downloads folder).
2. The browser may say the file is not commonly downloaded. That is because Nūs is new, not because something is wrong with it. Choose to keep it, only for this file. In Microsoft Edge this can be the "..." menu next to the download in the downloads list at the top right, then "Keep", then "Show more", then "Keep anyway". In Chrome, open the downloads list (the arrow or download icon at the top right) and choose "Keep" or the option to download it anyway; the exact words change between Chrome versions. If Chrome offers to scan the file first, letting it scan is fine. In Firefox, open the downloads list and choose "Allow download".
3. Windows will probably show a blue box: "Windows protected your PC" (Microsoft Defender SmartScreen). This is expected: the installer is not code-signed yet. Click "More info" (small text under the message), then the "Run anyway" button that appears. It shows "Unknown publisher"; that is because of the missing signature too.
4. The installer asks nothing and has no Next buttons. It installs only for the person signed in to Windows, with no administrator password. A small window with a progress bar may show for a short while (usually under a minute on a normal laptop), then it closes and Nūs starts by itself. It also puts a "Nus Companion" icon on the desktop. If nothing seems to happen, open the Start menu and look for "Nus Companion".

=== The first start ===
1. A Nūs window says "Free to start", "About 100 asks for free, no card." and "You do not need to buy publik's plan.", with a big button "Sign in with publik". publik is the free account Nūs uses so that it can answer with no AI key. Click the big "Sign in with publik" button. The web browser opens: sign in or make a free account there. Do not close the Nūs window while you do this: closing it quits Nūs (if that happens, just open "Nus Companion" from the Start menu again).
   - The publik website may then show plans, with buttons like "Start a plan" or "Buy usage". You do not need any of them. Skip that page and go back to the Nūs window.
   - The Nūs window comes back by itself and says "You're in", with how many free asks you have and "Nothing to buy." (The number can be bigger than the 100 on the first screen. Both are free.) Click the big button "Connect your plan" (under it, it says "Free. Starts Nūs."). It costs nothing: it connects the free starter asks. No card is needed.
   - The small "Use my own key" button is only for people who already have an AI key (for example a free Gemini key from Google AI Studio) or Claude Code. It is optional and can be changed later in Settings.
   - If it says "You're in" but the free asks are used up (this can happen if the same publik account was used on Nūs before), the big button is "Use my own key" (a free Gemini key works). "Get a plan" is publik's paid plan: its free week needs a card and is charged after the week unless cancelled. Nobody has to pay to use Nūs.
   - If the window says "publik is not reachable" and shows "Retry": check the internet connection, then click "Retry". If you use a VPN app on your own computer, you can pause it for a moment and try again.
   - If the browser did not open, click "Sign in with publik" once more.
2. Then Nūs shows what it can do: it opens Notepad by itself and types a short note to you ("You didn't open this. I did."). Do not type or click while it types; if you do, it simply stops. Then the Knot says "Hey, I'm Nūs" from the corner of the screen and offers "Show me" (a short tour) or "Not now". This is normal and is Nūs, not a virus. The note is not saved anywhere: you can close Notepad, and if it asks to save, choose "Don't save".
3. To ask by voice: hold Ctrl and Alt together, speak, then let go. To type instead: click the Knot, type, and press Enter. To ask about one thing on the screen: put the mouse pointer on it, then press Ctrl+Shift+T.
4. Nūs also has a small icon near the clock at the bottom right of the screen (you may need to click the small "^" arrow to see it). Right-click it for a menu with "Quit Nūs".
5. A good first test: hold Ctrl+Alt and say "open Notepad".

=== If the voice does not work ===
- First make sure the sign-in above is finished and the Knot is on the screen.
- Windows must let desktop apps use the microphone. The names differ:
  - Windows 11: Start, Settings, "Privacy & security", "Microphone". Turn on "Microphone access", "Let apps access your microphone" and "Let desktop apps access your microphone". "Nus Companion" appears in the desktop apps list once it has used the microphone.
  - Windows 10: Start, Settings, "Privacy", "Microphone". Under "Allow access to the microphone on this device", click "Change" and make sure it is On. Then turn on "Allow apps to access your microphone" and "Allow desktop apps to access your microphone".
- Check the right microphone is chosen: Settings, System, Sound, then the input device ("Input" on Windows 11, "Choose your input device" on Windows 10).
- If Windows asks whether Nus Companion may use the microphone, choose Yes.
- After changing these, quit Nūs (right-click its icon near the clock, then "Quit Nūs") and open "Nus Companion" from the Start menu again.
- Hold Ctrl and Alt first, then speak, then let go. A quick tap does nothing on purpose.
- On some keyboards Ctrl+Alt is also used to type special letters. The talk key can be changed in Nūs's own window: open "Nus Companion" from the Start menu while Nūs is running, click "Settings", and look for "Live talk key" in the "Voice" box.
- Typing to the Knot always works without a microphone.

=== Common problems and the safe fix ===
- "Windows protected your PC" with no "Run anyway" button, or a message that Smart App Control blocked it, or the PC is in "S mode": Windows is set to run only signed or Store apps, so Nūs cannot be installed on this computer for now. Do not turn Smart App Control off and do not leave S mode just for Nūs: both are big changes to how Windows protects the computer, leaving S mode cannot be undone, and on some computers Smart App Control cannot be turned back on. The Portable file and other downloads are blocked the same way, so do not try them. Help me tell the makers instead (see "Getting help").
- The antivirus deleted or quarantined the file, or says it is a threat: Nūs is new and unsigned, so some antivirus apps flag it by mistake. Only if it came from one of the official links above, restore or allow that one file in the antivirus, then run it again. Never turn the antivirus off as a whole.
- The download stopped or the file is much smaller than about 500 MB: download it again.
- I ran the wrong file (Portable, .yml, .blockmap, or Nus-Setup.exe): download Nus-Companion-Setup.exe and run that.
- I closed the sign-in window by mistake: open "Nus Companion" from the Start menu again.
- Nūs does not start, or closes at once: restart the computer, then open "Nus Companion" from the Start menu. Still nothing: look at the log (see below).
- The Knot is not on the screen: it may be hidden. A left click on the Nūs icon near the clock shows or hides it. Or Nūs may still be starting. Look in the Start menu for "Nus Companion" and open it once more. Opening it twice is safe: the second time it opens Nūs's own window.

=== Updates ===
- When a new version is out, the Knot shows a card: "Nūs Companion (version) is ready. Update now? I restart in about a minute, and your settings and memory stay." Click "Update", or "Later" to wait.
- Or download Nus-Companion-Setup.exe again and run it over the old one. Settings stay. Each new version is a new file, so the browser warning and "Windows protected your PC" can show again: the same "Keep" and "More info", "Run anyway" steps apply.

=== What I can send you if we get stuck ===
- A screenshot of the message or window (Windows key + Shift + S, then paste it here), or the exact words it says.
- My Windows version: press the Windows key, type winver, press Enter, and read the window.
- The size and name of the downloaded file.
- Nūs's own log, only if you need it: press Windows key + R, paste %APPDATA%\Nus Companion\companion and press Enter, then open route.log. It can include words I said to Nūs, so I should look at it first and send only the last 40 or so lines.

=== Uninstalling ===
- Windows 11: Start, Settings, Apps, "Installed apps", find "Nūs Companion" (with the line over the u), click the "..." button next to it, "Uninstall", then "Uninstall" again in the small box.
- Windows 10: Start, Settings, Apps, "Apps & features", click "Nūs Companion", "Uninstall", then "Uninstall" again.
- A web page then asks what made me uninstall: answering is optional.
- My settings and memory stay in %APPDATA%\Nus Companion, so a later install picks them up. To remove them too, delete that folder after uninstalling.

=== Getting help from the makers ===
- Questions and answers: https://potlakai.github.io/nus/#faq
- Tell the makers what happened: https://potlakai.github.io/nus/feedback.html

=== Safety rules for you, the assistant ===
- Never ask me to turn off Windows security as a whole: not SmartScreen in Settings, not Microsoft Defender or other antivirus, not the firewall, not User Account Control, not Smart App Control, not S mode, not the browser's download protection. The only exceptions Nūs needs are keeping this one download in the browser, "Run anyway" for this one installer, and, if my antivirus took it, allowing that one file.
- Never ask me to run commands in PowerShell or Command Prompt, change the registry, or download Nūs or any "fix" from anywhere other than the official links above.
- Never ask for my passwords or codes. I type those myself, only on the real sign-in page.
- Never ask me to paste an AI key into this chat. If I use my own key, I paste it only into Nūs.
- If something looks wrong or unsafe, stop and tell me, and point me to "Getting help from the makers".

Start by asking me two things: which Windows I have (10 or 11, if I know), and whether I have already downloaded Nūs. Then guide me from there, one step at a time.
```
<!-- prompt:end -->
