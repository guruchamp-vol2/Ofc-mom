# Live Photo Wall

Guests open the site on their phones and upload photos. Each photo goes to **two places at once**:

1. **Google Drive**: the original, full-quality file is saved in a folder you choose.
2. **The live display** (`/display`): the photo flies onto the big screen in a spotlight with sparkles, then settles into a wall of polaroids.

Everything runs as a single **Render Web Service**.

| Page | What it is |
|---|---|
| `/` | Upload page (mobile-friendly; take a photo or pick several from the gallery, add name and message) |
| `/display` | Live wall for a TV or projector. Click once for full screen. Shows a QR code that points to the upload page. |
| `/health` | Health check |

### Display options (URL parameters)
- `/display?hold=7000`: how long each new photo stays in the spotlight, in ms (default 5000)
- `/display?replay=20000`: after this much idle time, replay an older photo (default 15000; `0` turns it off)
- `/display?qr=0`: hide the QR code

---

## 1. Set up Google Drive (one time)

Service accounts can't store files in a personal Gmail Drive, so the app uploads **as you** using an OAuth refresh token.

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create a project (or pick an existing one).
2. **APIs & Services → Library**: enable the **Google Drive API**.
3. **APIs & Services → OAuth consent screen**: choose *External*, fill in the app name, and add your own Gmail as a **Test user**. Then **publish the app** ("In production"). Test-mode refresh tokens expire after 7 days. An unverified app is fine for your own account; you just click through a warning.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**, application type **Desktop app**. Copy the **Client ID** and **Client secret**.
5. Create a folder in Google Drive for the photos and open it. The folder ID is the last part of the URL:
   `https://drive.google.com/drive/folders/`**`1AbCdEfGh...`**
6. On your own computer, inside this repo:
   ```bash
   npm install
   GOOGLE_CLIENT_ID=xxx GOOGLE_CLIENT_SECRET=yyy npm run get-token
   ```
   Open the link it prints, sign in with the Google account that owns the folder, and copy the **refresh token** it prints.

> Using Google Workspace with a Shared Drive? You can use a service account instead: set `GOOGLE_SERVICE_ACCOUNT_JSON` (the whole key file contents) rather than the three OAuth variables, and add the service account as a member of the Shared Drive.

## 2. Deploy to Render

**Option A, Blueprint (easiest):** In Render, click **New → Blueprint**, pick this repo, and Render reads `render.yaml`. Fill in the secret values when asked.

**Option B, by hand:** **New → Web Service**, pick this repo, then:
- Runtime: **Node**
- Build command: `npm ci`
- Start command: `npm start`
- Health check path: `/health`

If deploying with the **Docker** runtime instead, keep the repository root as the build context and use the root-level `Dockerfile`. It packages the app from `Ofc-mom/`.

### Environment variables

| Variable | Required | Description |
|---|---|---|
| `GOOGLE_DRIVE_FOLDER_ID` | yes | The Drive folder that receives photos |
| `GOOGLE_CLIENT_ID` | yes* | OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | yes* | OAuth client secret |
| `GOOGLE_REFRESH_TOKEN` | yes* | From `npm run get-token` |
| `EVENT_TITLE` | no | Heading on both pages (default "Share Your Photos") |
| `UPLOAD_PASSCODE` | no | If set, guests must enter it to upload |
| `DISPLAY_PASSCODE` | no | If set, the display asks for it (or use `/display?code=...`) |
| `MAX_FILE_MB` | no | Per-photo size limit (default 25) |
| `MAX_PHOTOS` | no | How many photos the live wall keeps in memory (default 150) |
| `PUBLIC_URL` | no | URL encoded in the QR code. Defaults to your Render URL, so set it only if you use a custom domain. |

\* or `GOOGLE_SERVICE_ACCOUNT_JSON` for a Shared Drive.

If Drive isn't configured, the app still runs and the live wall works. Photos just aren't saved anywhere permanent.

### Notes
- **The blueprint uses the free instance.** Consider switching to Starter for the event: Free instances go to sleep after 15 minutes without traffic, which cuts the live connection and adds a slow wake-up.
- Render's disk and memory are wiped on every restart or deploy. Drive is the permanent copy. On startup the server reloads the most recent photos from the Drive folder, so the wall refills on its own.
- Phone photos are rotated correctly and resized for the screen. The original goes to Drive untouched.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000 and http://localhost:3000/display
```
Put the environment variables in your shell to test with Drive.
