'use strict';

const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const pty = require('node-pty');
const { exec } = require('child_process');
const path = require('path');

const PORT = process.env.PORT || 3456;

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Helper: run a shell command and return stdout/stderr as a promise
function run(cmd) {
  return new Promise((resolve, reject) => {
    exec(cmd, (err, stdout, stderr) => {
      if (err) return reject(err);
      resolve(stdout.trim());
    });
  });
}

// GET /api/sessions
app.get('/api/sessions', async (req, res) => {
  try {
    const output = await run(
      'tmux list-sessions -F "#{session_name}:#{session_created}:#{session_attached}" 2>/dev/null || true'
    );
    const sessions = [];
    if (output) {
      for (const line of output.split('\n')) {
        if (!line.trim()) continue;
        const [name, created, attached] = line.split(':');
        if (name && name.startsWith('claude-')) {
          sessions.push({
            id: name,
            created: parseInt(created, 10) || 0,
            attached: attached === '1',
          });
        }
      }
    }
    res.json(sessions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/sessions
app.post('/api/sessions', async (req, res) => {
  const timestamp = Math.floor(Date.now() / 1000);
  const name = `claude-${timestamp}`;
  try {
    await run(`tmux new-session -d -s ${name} -x 220 -y 50 claude`);
    res.json({ id: name, status: 'created' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/sessions/:id
app.delete('/api/sessions/:id', async (req, res) => {
  const { id } = req.params;
  if (!/^claude-\d+$/.test(id)) {
    return res.status(400).json({ error: 'Invalid session name' });
  }
  try {
    await run(`tmux kill-session -t ${id}`);
    res.json({ status: 'killed' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Catch-all: serve index.html
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// HTTP server
const server = http.createServer(app);

// WebSocket server
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const parsed = new URL(request.url, 'http://localhost');
  if (parsed.pathname === '/ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws, request) => {
  const parsed = new URL(request.url, 'http://localhost');
  const sessionId = parsed.searchParams.get('session');

  if (!sessionId || !sessionId.startsWith('claude-')) {
    ws.send('Error: invalid session id\r\n');
    ws.close();
    return;
  }

  let ptyProcess;
  try {
    ptyProcess = pty.spawn('tmux', ['attach-session', '-t', sessionId], {
      name: 'xterm-256color',
      cols: 220,
      rows: 50,
      cwd: process.env.HOME || '/root',
      env: { ...process.env, TERM: 'xterm-256color' },
    });
  } catch (err) {
    ws.send(`Error: could not attach to session: ${err.message}\r\n`);
    ws.close();
    return;
  }

  // PTY stdout -> WebSocket
  ptyProcess.onData((data) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(data);
    }
  });

  // PTY exit -> close WebSocket
  ptyProcess.onExit(() => {
    if (ws.readyState === ws.OPEN) {
      ws.close();
    }
  });

  // WebSocket messages -> PTY stdin (or resize)
  ws.on('message', (data) => {
    const msg = data.toString();
    try {
      const obj = JSON.parse(msg);
      if (obj.type === 'resize') {
        const cols = parseInt(obj.cols, 10);
        const rows = parseInt(obj.rows, 10);
        if (cols >= 1 && cols <= 1000 && rows >= 1 && rows <= 500) {
          ptyProcess.resize(cols, rows);
        }
      }
    } catch (_) {
      // Not JSON — treat as terminal input
      ptyProcess.write(msg);
    }
  });

  // WebSocket close -> kill PTY (not the tmux session)
  ws.on('close', () => {
    try {
      ptyProcess.kill();
    } catch (_) {
      // already gone
    }
  });

  ws.on('error', () => {
    try {
      ptyProcess.kill();
    } catch (_) {}
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`opencode-plugin-spawn-claude-code-session listening on http://0.0.0.0:${PORT}`);
});
