Portions of this software are derived from work licensed as follows:

MIT License
Copyright (c) 2026 Hussain
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.

---

Pip's live voice is downloaded on a Mac when the person asks for it, from the sherpa-onnx project's release page, and
ships in `resources/voice/sherpa-onnx-supertonic-3-tts-int8-2026-05-11` in a Windows build. The short sample in
`companion/voice-lines/supertonic-male-3` was made with it:

- Supertonic 3 by Supertone Inc. (https://huggingface.co/Supertone/supertonic-3), int8 form packed by the
  sherpa-onnx project (https://github.com/k2-fsa/sherpa-onnx). The code is under the MIT License, whose text
  ships beside the model as `LICENSE`. The model is under the BigScience Open RAIL-M License, whose text is
  `licenses/supertonic-3-OpenRAIL-M.txt` in this app and repository.
- **Rules for everyone who uses the voice.** The Open RAIL-M License, paragraph 5 and Attachment A, limits
  what the model may be used for, and by using the voice you agree to those limits. Among them: nothing
  unlawful, no harming or exploiting minors, no harassment, no impersonating people without their consent, no
  medical advice, and no passing off generated content as made by a person. The full list is in the licence.

An optional second voice, Fable, is not in the app and is downloaded only if chosen: Kokoro-82M v1.0
(hexgrad), as converted by k2-fsa, Apache License 2.0, with pronunciation data from eSpeak NG
(https://github.com/espeak-ng/espeak-ng), GNU General Public License v3.0 or later.

---

Speech to text ships in `resources/whisper` and `resources/whisper-models` (Windows since 0.1.0; the
Mac beta from 2026-11-15):

- whisper.cpp and ggml (Georgi Gerganov and contributors), release b4938: MIT License. The Windows
  build bundles the published Windows binaries; the Mac build bundles `whisper-cli` and
  `whisper-server` compiled from the b4938 source on a macOS runner. The licence text ships beside
  the Mac binaries as `LICENSE`, and is at https://github.com/ggml-org/whisper.cpp.
- `ggml-base.en-q5_1.bin`: OpenAI's Whisper base.en model, converted and quantized for whisper.cpp.
  The Whisper model weights are released by OpenAI under the MIT License
  (https://github.com/openai/whisper).

Speech to text: the check that whisper has not said its hint list back
(`companion/src/reflex/prompt-echo.js`) is adapted from OpenWhispr's
`src/utils/dictionaryEchoFilter.js`, and hearing a whole press again in one piece with the
encoder's full context (`src/whisper-server.js` CAREFUL_FIELDS, `companion/src/reflex/listen.js`
whole) follows its `src/helpers/whisperServer.js` (https://github.com/OpenWhispr/openwhispr):

MIT License
Copyright (c) 2024 OpenWhispr Team
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.

---

Parakeet TDT 0.6B v3
The Nūs Companion's optional larger speech model is nvidia/parakeet-tdt-0.6b-v3 by NVIDIA (https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), licensed under CC-BY-4.0 (https://creativecommons.org/licenses/by/4.0/). It is not bundled: it is downloaded only when a person switches it on in Settings, in the int8 ONNX form published by the sherpa-onnx project (https://github.com/k2-fsa/sherpa-onnx), which quantized and converted it from NVIDIA's original. The Companion runs that file unchanged.

---

RDKit
The tutor checks chemistry and lays out molecules with RDKit's own JavaScript build (`@rdkit/rdkit`,
https://github.com/rdkit/rdkit-js), BSD 3-Clause License. It runs on this computer and sends nothing.
The licence text is `licenses/RDKit-BSD-3-Clause.txt` in this app and repository.

---

Recorded lines
The recordings in `companion/voice-lines/hale` were made with ElevenLabs (https://elevenlabs.io), voice
"Hale". They are not covered by this repository's Apache-2.0 licence: see `companion/voice-lines/hale/NOTICE.txt`.

---

Geist
The Geist typeface by Vercel and basement.studio (`companion/fonts/Geist-Variable.woff2`) is under the SIL Open Font License 1.1. The licence text is `licenses/Geist-OFL.txt`.
