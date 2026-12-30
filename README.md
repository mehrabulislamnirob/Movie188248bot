# Watch Together Telegram Bot

A lightweight Telegram Bot + Telegram Mini App for watching videos together in sync—designed so your partner's phone uses **minimal ROM** (no full video download required).

## Features
- **Shared Playback Control:** Either person can Play, Pause, or Seek (`-10s` / `+10s`), synced in real time over WebSockets.
- **Mode 1 — Cloud / Direct Link:** Paste any direct video URL (`.mp4`, `.webm`, `.m3u8`) or upload to **Cloudflare R2** (10 GB free tier). Video streams in chunks via HTTP Range requests.
- **Mode 2 — Direct P2P (WebRTC):** Pick a video from your device and stream it directly to your partner—**0 bytes** stored on her phone, no cloud upload needed.

## Quick Setup

1. **Create a Telegram Bot**
   - Message [@BotFather](https://t.me/BotFather) on Telegram and run `/newbot`.
   - Copy the Bot Token.

2. **Configure `.env`**
   ```bash
   cp .env.example .env
   ```
   Fill in:
   - `BOT_TOKEN` = your token from `@BotFather`
   - `PUBLIC_URL` = your HTTPS URL (required by Telegram for Mini App buttons; e.g., Render/Railway URL or a `cloudflared tunnel` URL)

3. **Run Locally**
   ```bash
   pnpm install
   pnpm start
   ```

4. **Optional: Enable Cloudflare R2 Uploads (10 GB Free)**
   - Create a free Cloudflare R2 bucket and enable Public Access (`r2.dev` or custom domain).
   - Add a **CORS policy** on the R2 bucket allowing `PUT` and `GET` from your `PUBLIC_URL` (with `AllowedHeaders: ["*"]`).
   - Fill in `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, and `R2_PUBLIC_URL` in `.env`.
