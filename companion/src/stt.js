// Speech to text on this computer: the local Whisper program, no key and no
// upload. Returns { text, provider } or { text: '', error }.
function createSTT() {
  let local = null;
  try { local = require('../../src/stt-local'); } catch { local = null; }
  const available = !!(local && local.status().available);
  return {
    available,
    providers: available ? ['local'] : [],
    async transcribe(pcm) {
      if (!available || !pcm || pcm.length < 3200) return { text: '' };
      try {
        const res = await local.transcribePcm(pcm);
        if (res.error) throw new Error(res.error);
        return { text: res.text || '', provider: 'local' };
      } catch (e) {
        return { text: '', error: { code: e && e.code, message: (e && e.message) || String(e), provider: 'local' } };
      }
    }
  };
}

module.exports = { createSTT };
