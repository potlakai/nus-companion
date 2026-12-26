// Settings, Updates: what src/update says, in words, with the one button that fits.
(function () {
  const mb = n => Math.round(n / 1048576);
  // Pure, so the tests can read every state. -> { title, line, go: [action, label], page, percent }
  function view(s) {
    const v = 'Just Click ' + s.version;
    const again = s.permissions === 'each' ? ' Your Mac will ask you to allow its permissions once more, because this test version is not signed with Apple yet.'
      : s.permissions === 'lost' ? ' It would reset your Mac permissions, so it is not installed by itself.' : '';
    switch (s.phase) {
      case 'off': return { title: 'Updates', line: s.message, page: true };
      case 'checking': return { title: 'Looking for a new version…', line: '' };
      case 'current': return { title: 'Up to date', line: s.message, go: ['check', 'Check now'] };
      case 'available': return { title: v + ' is out', line: 'Your settings and notes stay as they are.', go: ['get', 'Download'], page: true };
      case 'downloading': return { title: 'Downloading ' + v, line: mb(s.got) + ' of ' + mb(s.total) + ' MB. You can keep using Pip.', go: ['cancel', 'Cancel'], percent: s.total ? 100 * s.got / s.total : 0 };
      case 'unpacking': return { title: 'Checking ' + v, line: 'This takes a minute. You can keep using Pip.' };
      case 'ready': return { title: v + ' is ready', line: (s.message || (s.permissions === 'lost' ? 'Your settings and notes stay.' : 'It goes in when you quit Just Click, or now with a restart. Your settings and notes stay.')) + again, go: ['install', 'Restart and update'], page: !!s.message };
      case 'failed': return { title: 'No update installed', line: s.message, go: s.version ? ['get', 'Try again'] : ['check', 'Try again'], page: true };
      default: return { title: 'Updates', line: 'Just Click has not looked yet.', go: ['check', 'Check now'] };
    }
  }
  function mount({ $, api, run }) {
    let now = null;
    function paint(s) {
      now = view(s);
      $('#update-title').textContent = now.title; $('#update-line').textContent = now.line;
      const go = $('#update-go');
      go.hidden = !now.go; if (now.go) go.textContent = now.go[1];
      $('#update-page').hidden = !now.page;
      $('#update-bar').hidden = now.percent === undefined; if (now.percent !== undefined) $('#update-bar').value = now.percent;
      $('#update-auto-row').hidden = s.phase === 'off';
    }
    $('#update-go').onclick = e => run(async () => { if (now && now.go) paint(await api.updateDo(now.go[0])); }, e.currentTarget);
    $('#update-page').onclick = e => run(() => api.updateDo('page'), e.currentTarget);
    api.on('home:update', paint);
    run(async () => paint(await api.updateState()));
    return { paint };
  }
  const out = { view, mount };
  if (typeof module !== 'undefined') module.exports = out; else window.JustClickUpdates = out;
})();
