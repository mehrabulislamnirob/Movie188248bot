import { Bot, InlineKeyboard } from 'grammy';
import crypto from 'node:crypto';

function generateRoomCode() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function buildAppUrl(publicUrl, roomId) {
  const base = publicUrl.replace(/\/+$/, '');
  return `${base}/?room=${encodeURIComponent(roomId)}`;
}

/**
 * Starts the Telegram Bot using grammy.
 * Returns null if BOT_TOKEN is not configured yet.
 */
export function startBot({ token, publicUrl }) {
  if (!token) {
    console.warn('[bot] BOT_TOKEN not set in .env — running web/sync server only.');
    return null;
  }

  const bot = new Bot(token);
  let botUsername = '';

  bot.api
    .getMe()
    .then((me) => {
      botUsername = me.username || '';
      console.log(`[bot] Logged in as @${botUsername}`);
    })
    .catch((err) => {
      console.error('[bot] Failed to fetch bot info (check BOT_TOKEN):', err.message);
    });

  async function sendRoomInvite(ctx, roomId) {
    const appUrl = buildAppUrl(publicUrl, roomId);
    const isHttps = appUrl.startsWith('https://');

    const kb = new InlineKeyboard();
    if (isHttps) {
      kb.webApp('🎬 Open Watch Room', appUrl).row();
    }
    if (botUsername) {
      const shareText = `Join my Watch Together room! Tap /join_${roomId} or open room ${roomId}`;
      kb.url(
        '💌 Invite Partner',
        `https://t.me/share/url?url=${encodeURIComponent(
          `https://t.me/${botUsername}?start=room_${roomId}`
        )}&text=${encodeURIComponent(shareText)}`
      );
    }

    const lines = [
      `🎬 *Watch Room Ready!*`,
      `Room Code: \`${roomId}\``,
      ``,
      `• *Low-ROM friendly:* Video streams without downloading the full file to her phone.`,
      `• *Shared control:* Either of you can Play, Pause, or Seek.`,
      ``,
      isHttps
        ? `Tap *Open Watch Room* below, or forward this invite to your partner.`
        : `⚠️ \`PUBLIC_URL\` is currently \`${publicUrl}\`. Telegram requires an *HTTPS* URL for Mini App buttons. Open \`${appUrl}\` in a browser to test locally, or deploy with HTTPS.`,
    ];

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'Markdown',
      reply_markup: kb,
    });
  }

  bot.command('start', async (ctx) => {
    const payload = (ctx.match || '').trim();
    if (payload.toUpperCase().startsWith('ROOM_')) {
      const roomId = payload.slice(5).toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (roomId) {
        return sendRoomInvite(ctx, roomId);
      }
    }

    const roomId = generateRoomCode();
    return sendRoomInvite(ctx, roomId);
  });

  bot.command(['watch', 'new'], async (ctx) => {
    const roomId = generateRoomCode();
    return sendRoomInvite(ctx, roomId);
  });

  bot.command('join', async (ctx) => {
    const roomId = (ctx.match || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!roomId) {
      return ctx.reply('Usage: `/join ROOMCODE` (for example `/join A1B2C3`)', {
        parse_mode: 'Markdown',
      });
    }
    return sendRoomInvite(ctx, roomId);
  });

  bot.hears(/^\/join_([A-Za-z0-9]+)$/, async (ctx) => {
    const roomId = ctx.match[1].toUpperCase();
    return sendRoomInvite(ctx, roomId);
  });

  bot.catch((err) => {
    console.error('[bot] Error:', err.message);
  });

  bot.start();
  return bot;
}
