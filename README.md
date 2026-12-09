# TeleCloud Web (100% Serverless)

A 100% serverless browser version of TeleCloud powered by GramJS (MTProto over WebSocket), React, and Vite.

## Deploy to GitHub Pages (Free)
1. Create a new GitHub repository and upload/push all files from this folder.
2. (Optional) Add `TG_API_ID` and `TG_API_HASH` in **Settings → Secrets and variables → Actions** (or enter them directly on the login screen).
3. Enable **Settings → Pages → Source: GitHub Actions**.
4. The included `.github/workflows/deploy.yml` will automatically build and publish your site.

## Deploy to Vercel (Free)
1. Import the repository into Vercel (Framework Preset: Vite).
2. Optional env vars: `VITE_TG_API_ID` and `VITE_TG_API_HASH`.
3. Click **Deploy**.

## Local Development
```bash
npm install
npm run dev
```
