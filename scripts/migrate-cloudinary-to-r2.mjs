#!/usr/bin/env node
// One-off migration: property images from Cloudinary to Cloudflare R2.
//
//   node scripts/migrate-cloudinary-to-r2.mjs --dry-run   list what would be copied, change nothing
//   node scripts/migrate-cloudinary-to-r2.mjs             copy the files and rewrite the links in MongoDB
//
// Safe to re-run: only links that still point to res.cloudinary.com are touched.
// The files stay on Cloudinary, nothing is deleted there.
//
// IMPORTANT: deploy the code that allows the R2 host in next.config.mjs (images.remotePatterns) BEFORE running this
// without --dry-run, otherwise next/image would reject the new links on the live site.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DRY_RUN = process.argv.includes("--dry-run");

for (const line of fs.readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && process.env[m[1]] === undefined) {
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2").trim();
  }
}
for (const key of ["MONGODB_URI", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME", "R2_PUBLIC_URL"]) {
  if (!process.env[key]) throw new Error(`${key} is missing in .env`);
}

const publicUrl = process.env.R2_PUBLIC_URL.replace(/\/$/, "");
const s3 = new S3Client({
  region: "auto",
  endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  },
});

console.log(DRY_RUN ? "== DRY RUN: nothing will be written ==" : "== MIGRATING ==");

const client = await new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 }).connect();
const properties = client.db().collection("properties");

let copied = 0;
let failed = 0;

for (const property of await properties.find({ images: /res\.cloudinary\.com/ }).toArray()) {
  const images = [...property.images];

  for (let i = 0; i < images.length; i++) {
    const url = images[i];
    if (!url.includes("res.cloudinary.com")) continue;

    // .../propertypulse/abc123.jpg -> property-pulse/migrated/abc123.jpg
    const fileName = decodeURIComponent(new URL(url).pathname.split("/").at(-1));
    const key = `property-pulse/migrated/${fileName}`;

    if (DRY_RUN) {
      console.log(`would copy  ${property.name.slice(0, 28).padEnd(28)} ${fileName}`);
      copied++;
      continue;
    }

    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`download failed (HTTP ${res.status})`);
      const body = Buffer.from(await res.arrayBuffer());
      await s3.send(
        new PutObjectCommand({
          Bucket: process.env.R2_BUCKET_NAME,
          Key: key,
          Body: body,
          ContentType: res.headers.get("content-type") || "image/jpeg",
        })
      );
      images[i] = `${publicUrl}/${key}`;
      copied++;
      console.log(`copied      ${property.name.slice(0, 28).padEnd(28)} ${fileName}`);
    } catch (error) {
      failed++;
      console.log(`FAILED      ${property.name.slice(0, 28).padEnd(28)} ${fileName}: ${error.message}`);
    }
  }

  if (!DRY_RUN && images.some((u, i) => u !== property.images[i])) {
    await properties.updateOne({ _id: property._id }, { $set: { images } });
  }
}

console.log(`\n${DRY_RUN ? "Would copy" : "Copied"}: ${copied} images, failed: ${failed}`);

if (!DRY_RUN) {
  const left = await properties.countDocuments({ images: /res\.cloudinary\.com/ });
  const urls = (await properties.find({ images: /r2\.dev/ }).toArray()).flatMap((p) => p.images).filter((u) => u.startsWith(publicUrl));
  let broken = 0;
  for (const u of new Set(urls)) {
    const r = await fetch(u);
    await r.arrayBuffer();
    if (!r.ok) broken++;
  }
  console.log(`Properties still linking to Cloudinary: ${left}`);
  console.log(`R2 image check: ${new Set(urls).size} unique URLs, ${broken} broken`);
  process.exitCode = failed || left || broken ? 1 : 0;
}

await client.close();
process.exit(process.exitCode ?? 0);
