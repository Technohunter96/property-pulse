// Cloudflare R2 (S3-compatible) storage for property images.

import crypto from "crypto";
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";

const PREFIX = "property-pulse";
const MAX_SIZE = 5 * 1024 * 1024; // 5 MB per image

const ALLOWED_TYPES = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

let client;

function getClient() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = process.env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
    throw new Error("R2 credentials are not configured");
  }
  if (!client) {
    client = new S3Client({
      region: "auto",
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return client;
}

function getPublicUrl() {
  if (!process.env.R2_PUBLIC_URL) throw new Error("R2_PUBLIC_URL is not configured");
  return process.env.R2_PUBLIC_URL.replace(/\/$/, "");
}

// Returns an error message for an unacceptable upload, or null when it is fine.
export function validateImage(file) {
  if (!ALLOWED_TYPES[file.type]) return "Only JPG, PNG and WebP images are allowed";
  if (file.size > MAX_SIZE) return "Each image must be at most 5 MB";
  return null;
}

// Uploads an image (a File from FormData) and returns its public URL.
export async function uploadImageToR2(file) {
  const buffer = Buffer.from(await file.arrayBuffer());
  const key = `${PREFIX}/${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ALLOWED_TYPES[file.type]}`;

  await getClient().send(
    new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: key,
      Body: buffer,
      ContentType: file.type,
    })
  );

  return `${getPublicUrl()}/${key}`;
}

// Deletes an image by its public URL. URLs that are not ours (e.g. old Cloudinary links) are ignored.
export async function deleteImageFromR2(url) {
  const base = `${getPublicUrl()}/`;
  if (typeof url !== "string" || !url.startsWith(base)) return false;

  await getClient().send(
    new DeleteObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: url.slice(base.length),
    })
  );
  return true;
}
