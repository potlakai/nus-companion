'use strict';
// The ways to get an answer, and what people are told about each. Pure data: the
// screens, the tour and the error lines read it, so a new tool's words go here once.
//
// title is its tile in Settings, tool is its name mid-sentence, short is the plan's
// name. free: no paid plan and no sign-in. automatic: used without being picked, when
// it is on the computer; never set for a tool that sends the screen to a company the
// person has no account with.
//
// install and update are the tools' own official commands (code.claude.com/docs/en/setup,
// learn.chatgpt.com/docs/cli, opencode.ai/docs), read 2026-12-25. company is who gets the
// question and the screenshot. size: said before anything is downloaded; it must match the pin
// in opencode-install.js.
const PLANS = {
  claude: { id: 'claude', name: 'Claude Code', title: 'Claude Code', tool: 'Claude Code', short: 'Claude', free: false, automatic: true, command: 'claude', company: 'Anthropic', needs: 'Needs a paid Claude plan',
    install: 'curl -fsSL https://claude.ai/install.sh | bash', update: 'claude update', terminalSignIn: 'claude auth login', help: 'https://code.claude.com/docs/en/setup' },
  codex: { id: 'codex', name: 'ChatGPT Codex', title: 'ChatGPT Codex', tool: 'Codex', short: 'ChatGPT', free: false, automatic: true, command: 'codex', company: 'OpenAI', needs: 'Uses your ChatGPT plan',
    install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', update: 'codex update', terminalSignIn: 'codex login', help: 'https://learn.chatgpt.com/docs/cli' },
  opencode: { id: 'opencode', name: 'OpenCode', title: 'Free, with OpenCode', tool: 'OpenCode', short: 'The free option', free: true, automatic: false, command: 'opencode', company: 'the company running the free model', needs: 'Free, with no paid plan. Free models change and have limits', size: '114 MB to download, 235 MB on your Mac',
    install: 'curl -fsSL https://opencode.ai/v2/install | bash', update: 'opencode upgrade', terminalSignIn: '', help: 'https://opencode.ai/docs' },
};

module.exports = { PLANS };
