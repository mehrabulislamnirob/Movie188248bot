import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  PutBucketCorsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'node:crypto';

function getStorageConfig() {
  let endpoint =
    process.env.S3_ENDPOINT ||
    (process.env.R2_ACCOUNT_ID
      ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
      : '');
  if (endpoint && !/^https?:\/\//i.test(endpoint)) {
    endpoint = `https://${endpoint}`;
  }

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
 * S3_PUBLIC_URL is optional: if omitted, presigned GET URLs are used for Private buckets.
 */
export function isR2Configured() {
  const cfg = getStorageConfig();
  return Boolean(cfg.endpoint && cfg.accessKeyId && cfg.secretAccessKey && cfg.bucketName);
}

let s3Client = null;
let corsConfigured = false;

function getClient() {
  if (!s3Client) {
    const cfg = getStorageConfig();
    s3Client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      forcePathStyle: Boolean(process.env.S3_ENDPOINT),
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
  }
  return s3Client;
}

/**
 * Ensures S3 CORS rules allow browser PUT/GET/HEAD uploads (needed for Backblaze B2,
 * because B2's web UI radio buttons only set B2-native CORS, not S3 CORS).
 */
async function ensureBucketCors(client, bucketName) {
  if (corsConfigured) return;
  corsConfigured = true;
  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: bucketName,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedHeaders: ['*'],
              AllowedMethods: ['GET', 'PUT', 'HEAD'],
              AllowedOrigins: ['*'],
              ExposeHeaders: ['ETag'],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      })
    );
    console.log('[s3] Bucket CORS rules configured for S3 uploads.');
  } catch (err) {
    console.warn('[s3] Could not auto-set bucket CORS:', err.message);
  }
}

/**
 * Generates a presigned PUT URL for direct upload and a stream URL
 * (either public URL or a 24h presigned GET URL for Private buckets).
 */
export async function createPresignedUpload({ filename, contentType, roomId }) {
  if (!isR2Configured()) {
    throw new Error('Cloud storage is not configured on the server.');
  }

  const cfg = getStorageConfig();
  const safeName = (filename || 'video.mp4').replace(/[^a-zA-Z0-9._-]/g, '_');
  const id = crypto.randomBytes(6).toString('hex');
  const key = `rooms/${roomId || 'general'}/${id}-${safeName}`;

  const client = getClient();
  await ensureBucketCors(client, cfg.bucketName);

  const putCommand = new PutObjectCommand({
    Bucket: cfg.bucketName,
    Key: key,
    ContentType: contentType || 'video/mp4',
  });

  const uploadUrl = await getSignedUrl(client, putCommand, { expiresIn: 3600 });

  let streamUrl;
  if (cfg.publicUrl) {
    const basePublicUrl = cfg.publicUrl.replace(/\/+$/, '');
    streamUrl = `${basePublicUrl}/${key}`;
  } else {
    const getCommand = new GetObjectCommand({
      Bucket: cfg.bucketName,
      Key: key,
    });
    streamUrl = await getSignedUrl(client, getCommand, { expiresIn: 86400 });
  }

  return { uploadUrl, streamUrl, key };
}
