import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'node:crypto';

/**
 * Checks whether Cloudflare R2 environment variables are configured.
 */
export function isR2Configured() {
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_BUCKET_NAME &&
      process.env.R2_PUBLIC_URL
  );
}

let s3Client = null;

function getClient() {
  if (!s3Client) {
    s3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3Client;
}

/**
 * Generates a presigned PUT URL so the browser/Mini App uploads directly to R2
 * without buffering large video files through the Node.js server.
 */
export async function createPresignedUpload({ filename, contentType, roomId }) {
  if (!isR2Configured()) {
    throw new Error('Cloudflare R2 is not configured on the server.');
  }

  const safeName = (filename || 'video.mp4').replace(/[^a-zA-Z0-9._-]/g, '_');
  const id = crypto.randomBytes(6).toString('hex');
  const key = `rooms/${roomId || 'general'}/${id}-${safeName}`;

  const command = new PutObjectCommand({
    Bucket: process.env.R2_BUCKET_NAME,
    Key: key,
    ContentType: contentType || 'video/mp4',
  });

  const uploadUrl = await getSignedUrl(getClient(), command, { expiresIn: 3600 });
  const basePublicUrl = process.env.R2_PUBLIC_URL.replace(/\/+$/, '');
  const streamUrl = `${basePublicUrl}/${key}`;

  return { uploadUrl, streamUrl, key };
}
