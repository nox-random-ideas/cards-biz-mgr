import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { photosBytes } from './platform.js';

const NAME = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_BYTES = 6 * 1024 * 1024;

export function photoPath(dir, url) {
  const name = String(url || '').split('/').pop();
  if (!NAME.test(name)) return null;
  return path.join(dir, name);
}

export function readPhoto(dir, url) {
  const p = photoPath(dir, url);
  if (!p || !fs.existsSync(p)) return null;
  const ext = p.split('.').pop();
  const mediaType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  return { data: fs.readFileSync(p), mediaType };
}

/** Card photos live on the server's persistent disk (/home/data/photos on Azure). */
export function createPhotos(dir, quotaBytes = Infinity) {
  fs.mkdirSync(dir, { recursive: true });
  const r = express.Router();

  // Body: { data: "data:image/jpeg;base64,...." }. The browser shrinks photos before upload.
  r.post('/photos', express.json({ limit: '9mb' }), (req, res) => {
    const m = String(req.body?.data || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return res.status(400).json({ error: "That doesn't look like a photo." });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length < 100) return res.status(400).json({ error: 'Photo is empty.' });
    if (buf.length > MAX_BYTES) return res.status(413).json({ error: 'Photo is too big.' });
    // Check the file really is the image type it claims to be.
    const sig = buf.subarray(0, 12);
    const isJpg = sig[0] === 0xff && sig[1] === 0xd8;
    const isPng = sig.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const isWebp = sig.subarray(0, 4).toString() === 'RIFF' && sig.subarray(8, 12).toString() === 'WEBP';
    if (!(isJpg || isPng || isWebp)) return res.status(400).json({ error: "That doesn't look like a photo." });
    if (photosBytes(dir) + buf.length > quotaBytes) return res.status(507).json({ error: 'This shop is out of photo space. Delete some old cards with photos, or contact support.' });
    const ext = isJpg ? 'jpg' : isPng ? 'png' : 'webp';
    const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(dir, name), buf);
    res.status(201).json({ url: `/api/photos/${name}` });
  });

  r.get('/photos/:name', (req, res) => {
    const p = photoPath(dir, req.params.name);
    if (!p || !fs.existsSync(p)) return res.status(404).json({ error: 'Photo not found' });
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.sendFile(p);
  });

  return r;
}

export { TYPES };
