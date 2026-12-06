// One-time helper: run on YOUR computer to get a Google refresh token.
//
//   GOOGLE_CLIENT_ID=xxx GOOGLE_CLIENT_SECRET=yyy npm run get-token
//
// The OAuth client must be of type "Desktop app" (Google Cloud Console →
// APIs & Services → Credentials → Create credentials → OAuth client ID).

const http = require('http');
const { URL } = require('url');
const { google } = require('googleapis');

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  console.error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.');
  process.exit(1);
}

const PORT = 53682;
const redirectUri = `http://localhost:${PORT}`;
const oauth = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, redirectUri);

const authUrl = oauth.generateAuthUrl({
  access_type: 'offline',
  prompt: 'consent', // forces a refresh token to be returned
  scope: ['https://www.googleapis.com/auth/drive'],
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, redirectUri);
  const code = url.searchParams.get('code');
  if (!code) {
    res.end('Waiting for Google sign-in…');
    return;
  }
  try {
    const { tokens } = await oauth.getToken(code);
    res.end('Done! You can close this tab and go back to the terminal.');
    console.log('\nYour refresh token (put this in GOOGLE_REFRESH_TOKEN on Render):\n');
    console.log(tokens.refresh_token);
    console.log();
  } catch (e) {
    res.end('Something went wrong: ' + e.message);
    console.error(e);
  } finally {
    server.close();
  }
});

server.listen(PORT, () => {
  console.log('Open this URL in your browser and sign in with the Google account that owns the Drive folder:\n');
  console.log(authUrl + '\n');
});
