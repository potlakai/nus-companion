'use strict';
// Every voice Just Click can speak in. This is the only file to edit to swap one.
//
// To change the live voice:     add its download to MODELS and an entry to VOICES, then point
//                               DEFAULT_VOICE at it. The setup, Home and Settings then offer it, with
//                               its size; nobody gets it without being asked (a Windows build bundles it).
// To change the recorded lines: put a folder in companion/voice-lines/ holding lines.json
//                               ({ "the exact line": "file.wav" }) and the files (16-bit mono WAV),
//                               and name it in the voice's `lines`. A line with no recording is
//                               said in the live voice, so a folder can be partial or absent.
// To change the short sample:   `sample` is a folder of the same kind, with SAMPLE_LINE spoken by the
//                               live voice itself, so it can be heard before it is downloaded.
//
// A model's `engine` says how it is loaded (engine-worker.js). A new model of a known engine
// needs no other code.
const MODELS = {
  // Supertone's Supertonic 3, int8, as packed for sherpa-onnx. MIT code, OpenRAIL-M weights
  // (THIRD-PARTY.md). Hash taken from the release asset on 2026-12-25.
  'supertonic-3': {
    engine: 'supertonic',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2',
    sha256: '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427',
    folder: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11', bytes: 128774318, unpacked: 145316356,
    files: ['duration_predictor.int8.onnx', 'text_encoder.int8.onnx', 'vector_estimator.int8.onnx', 'vocoder.int8.onnx', 'tts.json', 'unicode_indexer.bin', 'voice.bin'],
    ship: ['LICENSE'],
  },
  // hexgrad's Kokoro-82M v1.0 (Apache-2.0 weights), the voice of the original app. Kept as a
  // second voice, downloaded only if chosen.
  'kokoro-v1_0': {
    engine: 'kokoro',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2',
    sha256: '60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4',
    folder: 'kokoro-multi-lang-v1_0', bytes: 349886476,
    files: ['model.onnx', 'voices.bin', 'tokens.txt'],
    ship: ['lexicon-gb-en.txt', 'lexicon-us-en.txt', 'LICENSE', 'espeak-ng-data/**'],
  },
};

// speaker, speed and steps go to the engine as they are. `lines` is the folder of recorded lines.
const VOICES = {
  // Speaker 7 is the third male voice (5 to 9 are the male ones).
  'supertonic-male-3': { label: 'Supertonic', model: 'supertonic-3', speaker: 7, speed: 1.05, steps: 8, lines: 'hale', sample: 'supertonic-male-3' },
  fable: { label: 'Fable', model: 'kokoro-v1_0', speaker: 25, speed: 1.0 },
};
const DEFAULT_VOICE = 'supertonic-male-3';
const SAMPLE_LINE = 'This is how I sound when I answer you.';

module.exports = { MODELS, VOICES, DEFAULT_VOICE, SAMPLE_LINE };
