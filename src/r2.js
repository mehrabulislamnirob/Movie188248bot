import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'node:crypto';

function getStorageConfig() {
  // Supports generic S3-compatible providers (e.g. Backblaze B2) or Cloudflare R2
  const endpoint =
    process.env.S3_ENDPOINT ||
    (process.env.R2_ACCOUNT_ID
      ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
      : '');
  const region = process.env.S3_REGION || 'auto';
  const accessKeyId = process.env.S3_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID || '';
  const secretAccessKey =
    process.env.S3_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY || '';
  const bucketName = process.env.S3_BUCKET_NAME || process.env.R2_BUCKET_NAME || '';
  const publicUrl = process.env.S3_PUBLIC_URL || process.env.R2_PUBLIC_URL || '';

  return { endpoint, region, accessKeyId, secretAccessKey, bucketName, publicUrl };
}

/**
 * Checks whether S3-compatible cloud storage (Backblaze B2, R2, etc.) is configured.
 */
export function isR2Configured() {
  const cfg = getStorageConfig();
  return Boolean(
    cfg.endpoint && cfg.accessKeyId && cfg.secretAccessKey && cfg.bucketName && cfg.publicUrl
  );
}

let s3Client = null;

function getClient() {
  if (!s3Client) {
    const cfg = getStorageConfig();
    s3Client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
  }
  return s3Client;
}

/**
 * Generates a presigned PUT URL so the browser/Mini App uploads directly to cloud storage
 * without buffering large video files through the Node.js server.
 */
export async function createPresignedUpload({ filename, contentType, roomId }) {
  if (!isR2Configured()) {
    throw new Error('Cloud storage is not configured on the server.');
  }

  const cfg = getStorageConfig();
  const safeName = (filename || 'video.mp4').replace(/[^a-zA-Z0-9._-]/g, '_');
  const id = crypto.randomBytes(6).toString('hex');
  const key = `rooms/${roomId || 'general'}/${id}-${safeName}`;

  const command = new PutObjectCommand({
    Bucket: cfg.bucketName,
    Key: key,
    ContentType: contentType || 'video/mp4',
  });

  const uploadUrl = await getSignedUrl(getClient(), command, { expiresIn: 3600 });
  const basePublicUrl = cfg.publicUrl.replace(/\/+$/, '');
  const streamUrl = `${basePublicUrl}/${key}`;

  return { uploadUrl, streamUrl, key };
}
