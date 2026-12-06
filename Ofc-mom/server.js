const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const crypto = require('crypto');
const path = require('path');
const QRCode = require('qrcode');
const drive = require('./drive');

const PORT = process.env.PORT || 3000;
const EVENT_TITLE = process.env.EVENT_TITLE || 'Share Your Photos';
const MAX_FILE_MB = Number(process.env.MAX_FILE_MB || 25);
const MAX_PHOTOS = Number(process.env.MAX_PHOTOS || 150); // how many the display wall keeps
const UPLOAD_PASSCODE = process.env.UPLOAD_PASSCODE || ''; // optional
const DISPLAY_PASSCODE = process.env.DISPLAY_PASSCODE || ''; // optional

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Render sits behind a proxy (for correct https URLs)

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 20 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error(`"${file.originalname}" is not an image`));
  },
});

// ---------- In-memory photo store for the live display ----------
// Each entry: { id, uploader, caption, createdAt, driveId, image (Buffer|null) }
const photos = [];
const byId = new Map();

function addPhoto(photo, { front = true } = {}) {
  if (front) photos.unshift(photo);
  else photos.push(photo);
  byId.set(photo.id, photo);
  while (photos.length > MAX_PHOTOS) byId.delete(photos.pop().id);
}

function publicPhoto(p) {
  return { id: p.id, uploader: p.uploader, caption: p.caption, createdAt: p.createdAt, url: `/photo/${p.id}` };
}

// Phone photos: auto-rotate from EXIF, shrink to a screen-friendly JPEG, strip metadata.
async function makeDisplayImage(buffer) {
  return sharp(buffer, { failOn: 'none' })
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
}

// ---------- Server-Sent Events for real-time updates ----------
const clients = new Set();

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}

setInterval(() => {
  for (const res of clients) res.write(': ping\n\n');
}, 25000).unref();

function checkPasscode(expected) {
  return (req, res, next) => {
    if (!expected) return next();
    const given = req.get('x-passcode') || req.query.code || '';
    const a = Buffer.from(String(given));
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
    res.status(401).json({ error: 'Wrong or missing passcode' });
  };
}

// ---------- Routes ----------
app.get('/health', (_req, res) => res.json({ ok: true, drive: drive.enabled, photos: photos.length }));

app.get('/config', (_req, res) =>
  res.json({
    title: EVENT_TITLE,
    maxFileMb: MAX_FILE_MB,
    needsUploadCode: Boolean(UPLOAD_PASSCODE),
    needsDisplayCode: Boolean(DISPLAY_PASSCODE),
  })
);

// QR code pointing at the upload page (shown on the display wall).
// Set PUBLIC_URL to your site address; otherwise it is guessed from the request.
app.get('/qr.svg', async (req, res) => {
  const base = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get('host')}`;
  const svg = await QRCode.toString(base.replace(/\/$/, '') + '/', { type: 'svg', margin: 1, color: { dark: '#000000', light: '#ffffff' } });
  res.set('Content-Type', 'image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(svg);
});

app.get('/display', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'display.html')));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.get('/events', checkPasscode(DISPLAY_PASSCODE), (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  res.write(`event: init\ndata: ${JSON.stringify(photos.map(publicPhoto))}\n\n`);
  clients.add(res);
  req.on('close', () => clients.delete(res));
});

app.get('/photo/:id', async (req, res) => {
  const p = byId.get(req.params.id);
  if (!p) return res.sendStatus(404);
  try {
    if (!p.image && p.driveId) {
      // Photo from before a restart: fetch it from Drive once and cache it.
      p.image = await makeDisplayImage(await drive.download(p.driveId));
    }
    if (!p.image) return res.sendStatus(404);
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(p.image);
  } catch (err) {
    console.error('photo fetch failed', p.id, err.message);
    res.sendStatus(502);
  }
});

app.post('/upload', checkPasscode(UPLOAD_PASSCODE), (req, res) => {
  upload.array('photos', 20)(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'No photos received' });

    const uploader = String(req.body.name || '').trim().slice(0, 60);
    const caption = String(req.body.caption || '').trim().slice(0, 140);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');

    const results = await Promise.all(
      req.files.map(async (file, i) => {
        const id = crypto.randomUUID();
        const result = { file: file.originalname, display: false, drive: false };

        // 1) Live display
        let image = null;
        try {
          image = await makeDisplayImage(file.buffer);
          result.display = true;
        } catch (e) {
          console.warn('could not process for display:', file.originalname, e.message);
        }

        // 2) Google Drive (original file, untouched)
        let driveId = null;
        if (drive.enabled) {
          try {
            const safeName = (uploader || 'guest').replace(/[^\w\- ]+/g, '').trim() || 'guest';
            const meta = await drive.uploadFile({
              buffer: file.buffer,
              filename: `${stamp}_${safeName}_${i + 1}_${file.originalname}`,
              mimeType: file.mimetype,
              description: [uploader && `From: ${uploader}`, caption].filter(Boolean).join('\n') || undefined,
              appProperties: { uploader: uploader.slice(0, 50), caption: caption.slice(0, 60), displayId: id },
            });
            driveId = meta.id;
            result.drive = true;
          } catch (e) {
            console.error('Drive upload failed:', file.originalname, e.message);
            result.driveError = 'Could not save to Google Drive';
          }
        }

        if (image) {
          const photo = { id, uploader, caption, createdAt: Date.now(), driveId, image };
          addPhoto(photo);
          broadcast('photo', publicPhoto(photo));
        }
        return result;
      })
    );

    const ok = results.some((r) => r.display || r.drive);
    res.status(ok ? 200 : 500).json({ results, driveEnabled: drive.enabled });
  });
});

// Refill the display wall from Drive after a restart (Render's disk/memory is not persistent).
async function preloadFromDrive() {
  if (!drive.enabled) return;
  try {
    const files = await drive.listRecent(Math.min(MAX_PHOTOS, 60));
    for (const f of files) {
      const props = f.appProperties || {};
      addPhoto(
        {
          id: props.displayId || f.id,
          uploader: props.uploader || '',
          caption: props.caption || '',
          createdAt: Date.parse(f.createdTime) || Date.now(),
          driveId: f.id,
          image: null,
        },
        { front: false }
      );
    }
    console.log(`Preloaded ${files.length} photos from Google Drive`);
  } catch (e) {
    console.error('Preload from Drive failed:', e.message);
  }
}

app.listen(PORT, () => {
  console.log(`Photo wall running on port ${PORT} (Google Drive ${drive.enabled ? 'enabled' : 'NOT configured'})`);
  preloadFromDrive();
});
