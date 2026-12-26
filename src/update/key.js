'use strict';
// The public halves of the keys that may sign an update. The secret half is made and kept on the owner's Mac
// (scripts/update-key.js) and never goes in the repository, a chat or a GitHub setting. With no key here the
// updater is off. To change keys, ship one version that lists both the old and the new.
module.exports = { KEYS: ['MCowBQYDK2VwAyEAA/WEdLAfAHmUZlFTO/rFK/xsjaH6cg0dMXCUyOnW6V4='] };
