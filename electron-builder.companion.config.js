const base = require('./electron-builder.config.js');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
// The base config's afterPack leaves a bundle alone when `codesign -dv` finds any signature, and
// Electron's executable arrives linker-signed (the executable only, no sealed resources). So the Mac
// app went out with a bundle signature that does not verify ("code has no resources but signature
// indicates they must be present"), and a downloaded copy was "damaged and can't be opened", with no
// Open Anyway (a MacBook Air, 2026-12-01). The Companion seals the whole bundle ad hoc unless it
// already verifies whole (a Developer ID run, or a pass already made), and checks the seal after.
// macOS remembers a permission, and the Keychain key that locks the settings, by who signed the app. Signed
// ad hoc, that is this one build and no other, so every new build is a stranger: the Screen Recording switch
// shows on and does nothing, and the Keychain asks for the Mac's password (a real Mac, 2026-12-25).
// JUST_CLICK_SIGN_IDENTITY names a signing certificate in the build Mac's Keychain, used for every build
// there so they all count as one app. Without it, ad hoc as before. An Apple Development certificate is
// for that Mac only: never publish a build made with it. A public build needs Developer ID and
// notarization, which this does not do yet.
const SIGN_AS = (process.env.JUST_CLICK_SIGN_IDENTITY || '').trim() || '-';
// Windows builds go to the base hook as before (it does nothing off darwin).
function sealMacApp(context) {
  if (context.electronPlatformName !== 'darwin') return base.afterPack(context);
  const appPath = path.join(context.appOutDir, context.packager.appInfo.productFilename + '.app');
  if (SIGN_AS === '-') try {
    execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'ignore' });
    console.log('[electron-builder] ' + path.basename(appPath) + ' verifies whole; leaving it.');
    return;
  } catch (_) { /* not sealed yet: seal it */ }
  // The helpers in Resources come signed ad hoc, so each is signed by name with the same certificate.
  if (SIGN_AS !== '-') for (const helper of ['hands/nus-hands', 'eyes/nus-eyes', 'whisper/whisper-cli', 'whisper/whisper-server']) {
    const file = path.join(appPath, 'Contents', 'Resources', helper);
    if (fs.existsSync(file)) execFileSync('codesign', ['--force', '--sign', SIGN_AS, file], { stdio: 'inherit' });
  }
  execFileSync('codesign', ['--force', '--deep', '--sign', SIGN_AS, appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
  console.log('[electron-builder] sealed ' + path.basename(appPath) + (SIGN_AS === '-' ? ' ad hoc (no signing certificate named).' : ' with the certificate named in JUST_CLICK_SIGN_IDENTITY.'));
}
// The version of this app, its own count from the fork on. package.json holds the same number.
const VERSION = require('./package.json').version;
// A Mac app can only be packed on macOS (the build-companion-mac workflow), and a Windows one only
// on Windows, so the host decides which native binaries go in the asar.
const MAC = process.platform === 'darwin';
const ONNX_KEEP = MAC
  ? ['!node_modules/onnxruntime-node/bin/napi-v*/win32/**', '!node_modules/onnxruntime-node/bin/napi-v*/linux/**', '!node_modules/onnxruntime-node/bin/napi-v*/darwin/x64/**']
  : ['!node_modules/onnxruntime-node/bin/napi-v*/darwin/**', '!node_modules/onnxruntime-node/bin/napi-v*/linux/**', '!node_modules/onnxruntime-node/bin/napi-v*/win32/arm64/**',
    // CPU only: the GPU (DirectML) libraries are not loaded for this model.
    '!node_modules/onnxruntime-node/bin/napi-v*/win32/x64/DirectML.dll', '!node_modules/onnxruntime-node/bin/napi-v*/win32/x64/dx*.dll'];
// The default voice in companion/src/voice/catalog.js comes with a Windows build; scripts/fetch-voice.js
// puts it in vendor/voice first. The Mac app leaves it out: the setup asks, with the size, and it is
// kept in the person's own folder, so an update does not carry it again.
const { MODELS, VOICES, DEFAULT_VOICE } = require('./companion/src/voice/catalog');
const voiceModel = MODELS[VOICES[DEFAULT_VOICE].model];
const BUNDLED_VOICE = { from: 'vendor/voice/' + voiceModel.folder, to: 'voice/' + voiceModel.folder, filter: [...voiceModel.files, ...(voiceModel.ship || [])] };
module.exports = {
  appId: 'com.justincorporated.justclick',
  productName: 'Just Click',
  copyright: 'Based on Nus Companion, Copyright 2026 Pranav Desu (Apache-2.0). Changes by Just Incorporated.',
  extraMetadata: { name: 'just-click-ai-companion', version: VERSION, main: 'src/main-companion.js',
    description: 'Just Click: Pip sits on your screen, answers what you ask and points at the right place.' },
  directories: { output: 'dist-companion', buildResources: 'build' },
  // LICENSE and THIRD-PARTY.md go in the app itself: the credit travels with every copy.
  files: ['companion/**/*', 'src/main-companion.js', 'src/ai.js', 'src/claude-pool.js', 'src/plans/catalog.js', 'src/plans/find.js', 'src/plans/claude.js', 'src/plans/codex.js', 'src/plans/opencode.js', 'src/plans/opencode-api.js', 'src/plans/opencode-install.js', 'src/plans/terminal.js', 'src/plans/lookup.js', 'src/stt-local.js', 'src/whisper-server.js',
    'src/crash.js', 'src/quit-guard.js', 'src/leave.js', 'src/children.js', 'src/update/index.js', 'src/update/key.js', 'src/update/verify.js', 'src/update/find.js', 'src/update/mac.js', 'src/autostart.js', 'src/db.js', 'package.json', 'LICENSE', 'THIRD-PARTY.md', 'licenses/**',
    '!**/*.test.js', '!**/*.bak-*', '!companion/test/**', '!docs/**', '!scripts/**', '!supabase/**',
    // Developer-only checks and the unused 3D Knot stay out of the asar.
    '!companion/verify-focus-guard.cjs', '!companion/renderer/knot3d.js', '!companion/installer/**',
    // The Mac's helpers ship compiled (Resources/hands and Resources/eyes), never as source.
    '!companion/src/mac/**',
    '!renderer/**', '!src/config.js', '!electron-builder*.config.js',
    // Local embeddings (companion/src/recall/embed.js): this host's runtime only (Windows x64, or Mac arm64).
    ...ONNX_KEEP,
    // The Mac beta has no Windows helpers and no Windows voice runtime.
    ...(MAC ? ['!companion/src/win/*.ps1', '!companion/src/reflex/hands.ps1', '!node_modules/sherpa-onnx-win-*/**'] : [])],
  // The voice runtime (sherpa-onnx, N-API) must sit on disk, not inside the asar, to load.
  asarUnpack: MAC
    ? ['node_modules/onnxruntime-node/**', 'node_modules/sherpa-onnx-node/**', 'node_modules/sherpa-onnx-darwin-arm64/**', 'companion/src/voice/engine-worker.js', 'companion/src/voice/parakeet-worker.js']
    : ['companion/src/win/ocr.ps1', 'node_modules/onnxruntime-node/**', 'node_modules/sherpa-onnx-node/**', 'node_modules/sherpa-onnx-win-x64/**', 'companion/src/voice/engine-worker.js', 'companion/src/voice/parakeet-worker.js'],
  afterPack: sealMacApp,
  // The Mac beta: an ad-hoc signed dmg (sealMacApp above), arm64 first.
  // No Developer ID yet, so Gatekeeper asks once (Open Anyway). No zip and no latest-mac.yml:
  // Just Click's own updater (src/update) reads the dmg and the signed file scripts/make-update-file.js writes.
  mac: {
    target: [{ target: 'dmg', arch: ['arm64'] }],
    icon: 'build/icon.png',
    category: 'public.app-category.education',
    artifactName: 'Just-Click-mac-${arch}.${ext}',
    darkModeSupport: true,
    hardenedRuntime: false,
    gatekeeperAssess: false,
    identity: null,
    minimumSystemVersion: '13.0',   // what README and the setup guide say; Electron's own is 12
    // Speech to text on the Mac: whisper.cpp (MIT) built on the macOS runner from the same release
    // as the Windows binaries (b4938, CPU only), and the base English model (MIT). The workflow
    // puts them in vendor/whisper-mac and vendor/whisper-models before this build runs.
    extraResources: [
      { from: 'vendor/whisper-mac', to: 'whisper', filter: ['whisper-cli', 'whisper-server', 'LICENSE'] },
      { from: 'vendor/whisper-models', to: 'whisper-models', filter: ['ggml-base.en-q5_1.bin'] },
      // Hands on a Mac: the Swift helper that clicks and types (companion/src/mac/nus-hands), built and
      // ad-hoc signed by the workflow into vendor/hands-mac. A build whose compile failed has an empty
      // folder there, and Hands then says it is not in this build.
      { from: 'vendor/hands-mac', to: 'hands', filter: ['nus-hands'] },
      // Pip's eyes: the Swift helper that reads the words on the screen (companion/src/mac/nus-eyes).
      { from: 'vendor/eyes-mac', to: 'eyes', filter: ['nus-eyes'] }],
    extendInfo: {
      // The words in macOS's microphone question, asked on the first press of the talk key.
      NSMicrophoneUsageDescription: 'Just Click listens only while you use the talk key, and turns your words into text on this Mac.',
      // The first-run hello types into a new TextEdit document (companion/src/mac-hello.js): macOS asks once.
      NSAppleEventsUsageDescription: 'Just Click opens one new TextEdit document on your first start and types a hello into it. When you ask for help in Excel, it reads the cells on your screen and can select a cell.',
      NSCameraUsageDescription: 'Just Click does not use the camera. macOS asks because screen capture shares the permission group.',
      NSAudioCaptureUsageDescription: 'Just Click can hear a lecture or meeting only while you turn it on.',
    },
  },
  dmg: {
    artifactName: 'Just-Click-mac-${arch}.${ext}',
    title: 'Just Click',
    // The installer window: where to drag, and the Open Anyway steps, on screen at the moment they are
    // needed. Made from build/dmg/background.html; background@2x.png beside it is the Retina copy.
    background: 'build/dmg/background.png',
    window: { width: 660, height: 460 },
    iconSize: 104,
    iconTextSize: 13,
    contents: [{ x: 160, y: 168 }, { x: 500, y: 168, type: 'link', path: '/Applications' }],
  },
  win: {
    target: base.win.target, icon: 'build/icon.ico', artifactName: 'Just-Click-Setup.${ext}',
    extraResources: [...base.win.extraResources,
      { from: 'companion/src/reflex', to: 'win', filter: ['hands.ps1'] },
      BUNDLED_VOICE,
      // Fixed lines with no recording, in the live voice, made at build time (scripts/make-voice-lines.js, which
      // dist:companion runs first), so a new install makes none of them on its own processor.
      { from: 'vendor/voice-lines', to: 'voice-lines', filter: ['*.wav', 'lines.json'] },
      { from: 'vendor/whisper-models', to: 'whisper-models', filter: ['ggml-base.en-q5_1.bin'] },
      // all-MiniLM-L6-v2, int8 ONNX (Apache-2.0): search by meaning. npm run setup:embed fetches it.
      { from: 'vendor/embed-models', to: 'embed-models', filter: ['all-MiniLM-L6-v2/model_quantized.onnx', 'all-MiniLM-L6-v2/vocab.txt'] }],
  },
  portable: { artifactName: 'Just-Click-Portable.${ext}' },
  nsis: { ...base.nsis, shortcutName: 'Just Click', uninstallDisplayName: 'Just Click' },
  // Nothing is published by a build. A release is made by hand, with the dmg and its update file.
  publish: null,
};
