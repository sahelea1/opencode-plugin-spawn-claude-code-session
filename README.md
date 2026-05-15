# opencode-plugin-spawn-claude-code-session

A standalone web service that lets users spawn and interact with tmux sessions running `claude` (Claude Code CLI) directly from a browser.

## Features

- Create and manage tmux sessions running `claude` CLI
- Full terminal emulation in the browser via xterm.js
- WebSocket-based real-time PTY streaming
- Dark theme UI matching OpenCode's aesthetic

## Usage

```bash
npm install
npm start
# Open http://localhost:3456
```

Set `PORT` environment variable to change the default port (3456).

## API

- `GET /api/sessions` — list active claude-* tmux sessions
- `POST /api/sessions` — create a new claude session
- `DELETE /api/sessions/:id` — kill a session
- `WS /ws?session=<id>` — attach to a session's PTY
