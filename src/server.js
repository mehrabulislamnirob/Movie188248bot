import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachWebSocketServer } from './rooms.js';
import {
  isR2Configured,
  uploadSmallObject,
  startMultipartUpload,
  uploadMultipartPart,
  completeMultipartUpload,
  abortMultipartUpload,
} from './r2.js';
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

// Same-origin upload endpoints (eliminates all browser CORS issues with Backblaze B2)
app.post(
  '/api/s3/upload-small',
  express.raw({ type: 'application/octet-stream', limit: '12mb' }),
  async (req, res) => {
    try {
      const filename = String(req.headers['x-file-name'] || 'video.mp4');
      const contentType = String(req.headers['x-file-type'] || 'video/mp4');
      const roomId = String(req.headers['x-room-id'] || 'general');
      const result = await uploadSmallObject({
        filename,
        contentType,
        roomId,
        body: req.body,
      });
      return res.json(result);
    } catch (err) {
      console.error('[s3] Small upload error:', err);
      return res.status(500).json({ error: err.message || 'Upload failed.' });
    }
  }
);

app.post('/api/s3/multipart/start', async (req, res) => {
  try {
    const { filename, contentType, roomId } = req.body || {};
    const result = await startMultipartUpload({ filename, contentType, roomId });
    return res.json(result);
  } catch (err) {
    console.error('[s3] Multipart start error:', err);
    return res.status(500).json({ error: err.message || 'Failed to start upload.' });
  }
});

app.post(
  '/api/s3/multipart/part',
  express.raw({ type: 'application/octet-stream', limit: '12mb' }),
  async (req, res) => {
    try {
      const key = String(req.headers['x-s3-key'] || '');
      const uploadId = String(req.headers['x-upload-id'] || '');
      const partNumber = Number(req.headers['x-part-number'] || 0);
      if (!key || !uploadId || !partNumber) {
        return res.status(400).json({ error: 'Missing multipart headers.' });
      }
      const result = await uploadMultipartPart({
        key,
        uploadId,
        partNumber,
        body: req.body,
      });
      return res.json(result);
    } catch (err) {
      console.error('[s3] Multipart part error:', err);
      return res.status(500).json({ error: err.message || 'Part upload failed.' });
    }
  }
);

app.post('/api/s3/multipart/complete', async (req, res) => {
  try {
    const { key, uploadId, parts } = req.body || {};
    const result = await completeMultipartUpload({ key, uploadId, parts });
    return res.json(result);
  } catch (err) {
    console.error('[s3] Multipart complete error:', err);
    return res.status(500).json({ error: err.message || 'Failed to complete upload.' });
  }
});

app.post('/api/s3/multipart/abort', async (req, res) => {
  const { key, uploadId } = req.body || {};
  if (key && uploadId) {
    await abortMultipartUpload({ key, uploadId });
  }
  res.json({ ok: true });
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
