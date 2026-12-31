import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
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

function getClient() {
  if (!s3Client) {
    const cfg = getStorageConfig();
    s3Client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      forcePathStyle: Boolean(process.env.S3_ENDPOINT),
      // Skip SDK-added CRC32 checksum bodies on uploads: Backblaze B2 and other
      // S3-compatible stores don't need them, and skipping saves CPU/time.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 3,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
  }
  return s3Client;
}

function makeObjectKey(roomId, filename) {
  const safeName = (filename || 'video.mp4').replace(/[^a-zA-Z0-9._-]/g, '_');
  const id = crypto.randomBytes(6).toString('hex');
  return `rooms/${roomId || 'general'}/${id}-${safeName}`;
}

async function getStreamUrl(cfg, client, key) {
  if (cfg.publicUrl) {
    const basePublicUrl = cfg.publicUrl.replace(/\/+$/, '');
    return `${basePublicUrl}/${key}`;
  }
  const getCommand = new GetObjectCommand({
    Bucket: cfg.bucketName,
    Key: key,
  });
  return getSignedUrl(client, getCommand, { expiresIn: 86400 });
}

/**
 * Uploads a small file (<= 8 MB) directly through the server (same-origin, zero CORS).
 */
export async function uploadSmallObject({ filename, contentType, roomId, body }) {
  if (!isR2Configured()) throw new Error('Cloud storage is not configured.');
  const cfg = getStorageConfig();
  const client = getClient();
  const key = makeObjectKey(roomId, filename);

  await client.send(
    new PutObjectCommand({
      Bucket: cfg.bucketName,
      Key: key,
      ContentType: contentType || 'video/mp4',
      Body: body,
    })
  );

  const streamUrl = await getStreamUrl(cfg, client, key);
  return { key, streamUrl };
}

/**
 * Starts a multipart upload for larger files (> 5 MB) so chunks stream safely through Render.
 */
export async function startMultipartUpload({ filename, contentType, roomId }) {
  if (!isR2Configured()) throw new Error('Cloud storage is not configured.');
  const cfg = getStorageConfig();
  const client = getClient();
  const key = makeObjectKey(roomId, filename);

  const res = await client.send(
    new CreateMultipartUploadCommand({
      Bucket: cfg.bucketName,
      Key: key,
      ContentType: contentType || 'video/mp4',
    })
  );

  return { key, uploadId: res.UploadId };
}

export async function uploadMultipartPart({ key, uploadId, partNumber, body }) {
  if (!isR2Configured()) throw new Error('Cloud storage is not configured.');
  const cfg = getStorageConfig();
  const client = getClient();

  const res = await client.send(
    new UploadPartCommand({
      Bucket: cfg.bucketName,
      Key: key,
      UploadId: uploadId,
      PartNumber: partNumber,
      Body: body,
    })
  );

  return { ETag: res.ETag, PartNumber: partNumber };
}

export async function completeMultipartUpload({ key, uploadId, parts }) {
  if (!isR2Configured()) throw new Error('Cloud storage is not configured.');
  const cfg = getStorageConfig();
  const client = getClient();

  await client.send(
    new CompleteMultipartUploadCommand({
      Bucket: cfg.bucketName,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: parts },
    })
  );

  const streamUrl = await getStreamUrl(cfg, client, key);
  return { key, streamUrl };
}

export async function abortMultipartUpload({ key, uploadId }) {
  if (!isR2Configured()) return;
  const cfg = getStorageConfig();
  const client = getClient();
  await client
    .send(
      new AbortMultipartUploadCommand({
        Bucket: cfg.bucketName,
        Key: key,
        UploadId: uploadId,
      })
    )
    .catch(() => {});
}
