import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachWebSocketServer } from './rooms.js';
import { createPresignedUpload, isR2Configured } from './r2.js';
import { startBot } from './bot.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, '..', 'public');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(publicDir));

app.get('/health', (_req, res) => {
  res.json({ ok: true, r2Enabled: isR2Configured() });
});

app.get('/api/config', (_req, res) => {
  res.json({
    r2Enabled: isR2Configured(),
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ],
  });
});

app.post('/api/r2/presign-upload', async (req, res) => {
  try {
    if (!isR2Configured()) {
      return res.status(400).json({ error: 'Cloudflare R2 is not configured.' });
    }
    const { filename, contentType, roomId } = req.body || {};
    const result = await createPresignedUpload({ filename, contentType, roomId });
    return res.json(result);
  } catch (err) {
    console.error('[r2] Presign error:', err);
    return res.status(500).json({ error: 'Failed to create upload URL.' });
  }
});

const server = http.createServer(app);
attachWebSocketServer(server);

server.listen(PORT, () => {
  console.log(`[server] Listening on port ${PORT} (${PUBLIC_URL})`);
  startBot({
    token: process.env.BOT_TOKEN,
    publicUrl: PUBLIC_URL,
  });
});
