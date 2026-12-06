// Google Drive integration.
//
// Two ways to authenticate (pick one, via environment variables):
//
// 1. OAuth refresh token (recommended for personal Gmail accounts):
//      GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN
//    Files are uploaded as YOU and count against your Drive storage.
//    Run `npm run get-token` locally to obtain the refresh token.
//
// 2. Service account (only works with a Shared Drive on Google Workspace,
//    because service accounts have no storage quota of their own):
//      GOOGLE_SERVICE_ACCOUNT_JSON  (the whole JSON key, as one line)
//
// In both cases set GOOGLE_DRIVE_FOLDER_ID to the folder that receives photos.

const { google } = require('googleapis');
const { Readable } = require('stream');

const FOLDER_ID = process.env.GOOGLE_DRIVE_FOLDER_ID;

function buildAuth() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GOOGLE_SERVICE_ACCOUNT_JSON } = process.env;

  if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && GOOGLE_REFRESH_TOKEN) {
    const oauth = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET);
    oauth.setCredentials({ refresh_token: GOOGLE_REFRESH_TOKEN });
    return oauth;
  }

  if (GOOGLE_SERVICE_ACCOUNT_JSON) {
    const creds = JSON.parse(GOOGLE_SERVICE_ACCOUNT_JSON);
    return new google.auth.GoogleAuth({
      credentials: creds,
      scopes: ['https://www.googleapis.com/auth/drive'],
    });
  }

  return null;
}

const auth = buildAuth();
const drive = auth && FOLDER_ID ? google.drive({ version: 'v3', auth }) : null;

const enabled = Boolean(drive);

// Drive limits each appProperty to 124 bytes (key + value, UTF-8).
function clampProps(props = {}) {
  const out = {};
  for (const [k, v] of Object.entries(props)) {
    let val = String(v ?? '');
    while (Buffer.byteLength(k + val, 'utf8') > 120) val = val.slice(0, -1);
    out[k] = val;
  }
  return out;
}

async function uploadFile({ buffer, filename, mimeType, description, appProperties }) {
  if (!drive) return null;
  const res = await drive.files.create({
    requestBody: {
      name: filename,
      parents: [FOLDER_ID],
      description,
      appProperties: clampProps(appProperties),
    },
    media: { mimeType, body: Readable.from(buffer) },
    fields: 'id, name, webViewLink',
    supportsAllDrives: true,
  });
  return res.data;
}

// Most recent images in the folder, used to refill the display wall after a restart.
async function listRecent(limit = 40) {
  if (!drive) return [];
  const res = await drive.files.list({
    q: `'${FOLDER_ID}' in parents and trashed = false and mimeType contains 'image/'`,
    orderBy: 'createdTime desc',
    pageSize: limit,
    fields: 'files(id, name, description, appProperties, createdTime, mimeType)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  return res.data.files || [];
}

async function download(fileId) {
  const res = await drive.files.get(
    { fileId, alt: 'media', supportsAllDrives: true },
    { responseType: 'arraybuffer' }
  );
  return Buffer.from(res.data);
}

module.exports = { enabled, uploadFile, listRecent, download };
