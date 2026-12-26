'use strict';
// Which published version is the newest one for this computer. Asks GitHub's public release list and
// sends nothing about the person: no account, no id, not even which version is running.
const { REPO, manifestName, newer, readManifest } = require('./verify');

const API = 'https://api.github.com/repos/higamer312/JustDoit/releases?per_page=10';
const TAG = /^[A-Za-z0-9][\w.-]{0,60}$/;
const LOOK_AT = 5;          // how many recent versions to look through
const TIMEOUT_MS = 20000;
// Old versions stay up; the owner marks a bad one "DO NOT download" in its title: it is never offered.
const PULLED = /\bdo\s+not\s+(download|use|install)\b/i;

const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
function fromFeed(xml) {
  return [...String(xml).matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    tag: decodeURIComponent((/\/releases\/tag\/([^"<]+)"/.exec(e) || [])[1] || ''), title: unescapeXml((/<title[^>]*>([\s\S]*?)<\/title>/.exec(e) || [])[1] || '') }));
}
async function releases(get) {
  const r = await get(API, { headers: { Accept: 'application/vnd.github+json' } });
  if (r.ok) return (await r.json()).filter((x) => x && !x.draft).map((x) => ({ tag: String(x.tag_name), title: String(x.name || '') }));
  // GitHub answers 60 of these an hour per internet address, and a whole campus can share one. The feed has no such count.
  if (r.status !== 403 && r.status !== 429) throw new Error('GitHub answered ' + r.status);
  const f = await get(REPO + '/releases.atom');
  if (!f.ok) throw new Error('GitHub answered ' + f.status);
  return fromFeed(await f.text());
}
// { ...signed facts, url, page } for the newest version, whether or not it is newer than this one; null when none is published.
async function findLatest({ fetch, keys, platform, arch, signal }) {
  const get = (url, o = {}) => fetch(url, { ...o, signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]) });
  let best = null, wrong = null;
  for (const { tag, title } of (await releases(get)).filter((x) => TAG.test(x.tag) && !PULLED.test(x.title)).slice(0, LOOK_AT)) {
    const base = REPO + '/releases/download/' + tag + '/';
    const r = await get(base + manifestName(platform, arch));
    if (r.status === 404) continue;   // published before the updater, or without its update file
    if (!r.ok) throw new Error('GitHub answered ' + r.status);
    let u;
    try { u = readManifest(await r.text(), keys); } catch (e) { wrong = e; continue; }
    if (u.platform !== platform || u.arch !== arch) continue;
    if (!best || newer(u.version, best.version)) best = { ...u, url: base + u.file, page: REPO + '/releases/tag/' + tag };
  }
  if (!best && wrong) throw wrong;
  return best;
}

module.exports = { findLatest, fromFeed };
