import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { v2 as cloudinary } from 'cloudinary';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMAGE_DIMENSION = 8000;
export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

export const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');

const FOLDER_BY_KIND = {
  cover: 'zerowait/restaurants/covers',
  logo: 'zerowait/restaurants/logos',
  menu: 'zerowait/menu-items',
};

const LOCAL_SUBDIR_BY_KIND = {
  cover: path.join('restaurants', 'covers'),
  logo: path.join('restaurants', 'logos'),
  menu: 'menu-items',
};

const TRANSFORM_BY_KIND = {
  cover: { width: 1200, height: 600, crop: 'fill', gravity: 'auto', quality: 'auto', fetch_format: 'auto' },
  logo: { width: 300, height: 300, crop: 'fill', gravity: 'auto', quality: 'auto', fetch_format: 'auto' },
  menu: { width: 600, height: 450, crop: 'fill', gravity: 'auto', quality: 'auto', fetch_format: 'auto' },
};

export class ImageValidationError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'ImageValidationError';
    this.statusCode = statusCode;
  }
}

export class StorageConfigError extends Error {
  constructor(message, statusCode = 503) {
    super(message);
    this.name = 'StorageConfigError';
    this.statusCode = statusCode;
  }
}

let customCloudinaryClient = null;
let overrideProviderMode = null;

export function setImageStorageTestOverrides({ cloudinaryClient = null, providerMode = null } = {}) {
  customCloudinaryClient = cloudinaryClient;
  overrideProviderMode = providerMode;
}

export function resetImageStorageTestOverrides() {
  customCloudinaryClient = null;
  overrideProviderMode = null;
}

function isPlaceholderSecret(val = '') {
  const s = String(val).trim();
  if (!s) return true;
  return /^(replace_|your_|example|demo_|changeme|xxx)/i.test(s);
}

export function hasCloudinaryConfig() {
  return (
    !isPlaceholderSecret(process.env.CLOUDINARY_CLOUD_NAME) &&
    !isPlaceholderSecret(process.env.CLOUDINARY_API_KEY) &&
    !isPlaceholderSecret(process.env.CLOUDINARY_API_SECRET)
  );
}

export function resolveStorageProvider() {
  if (overrideProviderMode) return overrideProviderMode;
  if (customCloudinaryClient) return 'cloudinary';
  if (hasCloudinaryConfig()) return 'cloudinary';

  const explicit = (process.env.IMAGE_STORAGE_PROVIDER || '').trim().toLowerCase();
  if (explicit === 'cloudinary' || process.env.NODE_ENV === 'production') {
    throw new StorageConfigError(
      'Cloudinary image storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.'
    );
  }
  return 'local';
}

function getCloudinaryClient() {
  if (customCloudinaryClient) return customCloudinaryClient;
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  return cloudinary;
}

function parsePngDimensions(buf) {
  if (buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i++) {
    if (buf[i] !== sig[i]) return null;
  }
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { format: 'png', ext: '.png', width, height };
}

function parseJpegDimensions(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
    return null;
  }
  let pos = 2;
  while (pos + 3 < buf.length) {
    while (pos < buf.length && buf[pos] !== 0xff) pos++;
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) break;
    const marker = buf[pos];
    pos++;

    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      continue;
    }
    if (marker === 0xda) break; // Image scan data reached before any SOF frame header
    if (pos + 1 >= buf.length) break;
    const segLen = buf.readUInt16BE(pos);
    if (segLen < 2) break;

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof) {
      if (pos + 7 >= buf.length) break;
      const height = buf.readUInt16BE(pos + 3);
      const width = buf.readUInt16BE(pos + 5);
      return { format: 'jpg', ext: '.jpg', width, height };
    }
    pos += segLen;
  }
  throw new ImageValidationError('Malformed or corrupted JPEG image file.');
}

function parseWebpDimensions(buf) {
  if (
    buf.length < 25 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return null;
  }
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') {
    if (buf.length < 30) throw new ImageValidationError('Malformed WebP image file.');
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return { format: 'webp', ext: '.webp', width, height };
  }
  if (chunk === 'VP8L') {
    if (buf.length < 25) throw new ImageValidationError('Malformed WebP image file.');
    const b0 = buf[21];
    const b1 = buf[22];
    const b2 = buf[23];
    const b3 = buf[24];
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return { format: 'webp', ext: '.webp', width, height };
  }
  if (chunk === 'VP8X') {
    if (buf.length < 30) throw new ImageValidationError('Malformed WebP image file.');
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { format: 'webp', ext: '.webp', width, height };
  }
  throw new ImageValidationError('Unsupported or malformed WebP image chunk.');
}

/**
 * Inspect buffer signature + pixel dimensions + MIME type strictly on the backend.
 */
export function validateAndInspectImageFile(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw new ImageValidationError('Uploaded image file is empty or missing.');
  }

  if (file.buffer.length > MAX_IMAGE_BYTES || (file.size && file.size > MAX_IMAGE_BYTES)) {
    throw new ImageValidationError('Image file exceeds maximum allowed size of 5 MB.', 413);
  }

  const mime = (file.mimetype || '').toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    throw new ImageValidationError('Unsupported file format. Only JPG, JPEG, PNG, and WEBP images are allowed.');
  }

  const buf = file.buffer;
  const parsed = parsePngDimensions(buf) || parseWebpDimensions(buf) || parseJpegDimensions(buf);
  if (!parsed) {
    throw new ImageValidationError('File content does not match a valid JPG, PNG, or WEBP image.');
  }

  const mimeMatches =
    (parsed.format === 'png' && mime === 'image/png') ||
    (parsed.format === 'webp' && mime === 'image/webp') ||
    (parsed.format === 'jpg' && (mime === 'image/jpeg' || mime === 'image/jpg'));

  if (!mimeMatches) {
    throw new ImageValidationError('Uploaded file signature does not match the declared image MIME type.');
  }

  if (
    !Number.isFinite(parsed.width) ||
    !Number.isFinite(parsed.height) ||
    parsed.width <= 0 ||
    parsed.height <= 0 ||
    parsed.width > MAX_IMAGE_DIMENSION ||
    parsed.height > MAX_IMAGE_DIMENSION
  ) {
    throw new ImageValidationError(`Image dimensions must be between 1x1 and ${MAX_IMAGE_DIMENSION}x${MAX_IMAGE_DIMENSION} pixels.`);
  }

  return parsed;
}

function uploadBufferToCloudinary(client, buffer, kind) {
  const folder = FOLDER_BY_KIND[kind] || FOLDER_BY_KIND.menu;
  const transformation = TRANSFORM_BY_KIND[kind] || TRANSFORM_BY_KIND.menu;
  const publicIdPrefix = crypto.randomBytes(12).toString('hex');

  return new Promise((resolve, reject) => {
    const stream = client.uploader.upload_stream(
      {
        folder,
        public_id: publicIdPrefix,
        resource_type: 'image',
        transformation: [transformation],
      },
      (err, result) => {
        if (err || !result) {
          return reject(err || new Error('Cloudinary upload failed cleanly without a response.'));
        }
        resolve({
          url: result.secure_url || result.url,
          publicId: result.public_id,
          provider: 'cloudinary',
          width: result.width,
          height: result.height,
          bytes: result.bytes,
          format: result.format,
        });
      }
    );
    stream.end(buffer);
  });
}

async function uploadBufferToLocalDisk(fileBuffer, kind, ext) {
  const subdir = LOCAL_SUBDIR_BY_KIND[kind] || LOCAL_SUBDIR_BY_KIND.menu;
  const targetDir = path.resolve(UPLOADS_ROOT, subdir);
  await fs.promises.mkdir(targetDir, { recursive: true });

  const safeFileName = `${Date.now()}-${crypto.randomBytes(10).toString('hex')}${ext}`;
  const fullPath = path.resolve(targetDir, safeFileName);
  if (!fullPath.startsWith(UPLOADS_ROOT + path.sep)) {
    throw new ImageValidationError('Invalid upload target path.');
  }

  await fs.promises.writeFile(fullPath, fileBuffer);
  const relPosix = path.posix.join(subdir.replace(/\\/g, '/'), safeFileName);
  return {
    url: `/uploads/${relPosix}`,
    publicId: relPosix,
    provider: 'local',
  };
}

/**
 * Validate and upload a single image file for kind = 'cover' | 'logo' | 'menu'.
 */
export async function uploadManagedImage(file, kind = 'menu') {
  const inspected = validateAndInspectImageFile(file);
  const provider = resolveStorageProvider();

  if (provider === 'cloudinary') {
    const client = getCloudinaryClient();
    return uploadBufferToCloudinary(client, file.buffer, kind);
  }

  return uploadBufferToLocalDisk(file.buffer, kind, inspected.ext);
}

/**
 * Normalize an existing DB field ({ url, publicId, provider } or legacy imageUrl string).
 */
export function resolveCurrentAsset(subdoc, legacyUrl = '') {
  if (subdoc && subdoc.url) {
    return {
      url: subdoc.url,
      publicId: subdoc.publicId || '',
      provider: subdoc.provider && subdoc.provider !== 'none'
        ? subdoc.provider
        : (subdoc.url.startsWith('/uploads/') ? 'local' : 'external'),
    };
  }
  const clean = typeof legacyUrl === 'string' ? legacyUrl.trim() : '';
  if (!clean) return { url: '', publicId: '', provider: 'none' };
  if (clean.startsWith('/uploads/')) {
    const rel = clean.slice('/uploads/'.length);
    return { url: clean, publicId: rel, provider: 'local' };
  }
  return { url: clean, publicId: '', provider: 'external' };
}

/**
 * Safely delete a managed asset from Cloudinary or local disk.
 * Never deletes shared placeholder paths or external URLs.
 */
export async function deleteManagedImage(asset, { strict = false } = {}) {
  if (!asset || !asset.url) return { deleted: false, skipped: true };
  if (asset.url.startsWith('/placeholders/')) return { deleted: false, skipped: true };

  const provider = asset.provider;
  if (!provider || provider === 'none' || provider === 'external' || !asset.publicId) {
    return { deleted: false, skipped: true };
  }

  try {
    if (provider === 'local') {
      const target = path.resolve(UPLOADS_ROOT, asset.publicId);
      if (!target.startsWith(UPLOADS_ROOT + path.sep)) {
        throw new Error('Blocked unsafe local asset path deletion.');
      }
      await fs.promises.unlink(target).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
      });
      return { deleted: true, provider: 'local' };
    }

    if (provider === 'cloudinary') {
      const client = getCloudinaryClient();
      const resp = await client.uploader.destroy(asset.publicId, { resource_type: 'image' });
      if (resp && (resp.result === 'ok' || resp.result === 'not found')) {
        return { deleted: true, provider: 'cloudinary', result: resp.result };
      }
      throw new Error(`Unexpected Cloudinary delete result: ${resp?.result || 'unknown'}`);
    }

    return { deleted: false, skipped: true };
  } catch (err) {
    if (strict) throw err;
    console.error(`[ImageStorage] Warning: failed to clean up asset (${provider}:${asset.publicId}):`, err.message);
    return { deleted: false, warning: err.message };
  }
}

/**
 * Safe image replacement lifecycle:
 *  1) Validate + upload new image first (if fails, old asset and DB are untouched)
 *  2) Caller runs DB update callback with newAsset
 *  3) If DB update fails, attempt rollback cleanup of the newly uploaded asset
 *  4) After DB update succeeds, attempt non-blocking cleanup of previous managed asset
 */
export async function replaceManagedAsset({ file, kind, oldAsset, persistFn }) {
  const newAsset = await uploadManagedImage(file, kind);

  let updatedRecord;
  try {
    updatedRecord = await persistFn(newAsset);
  } catch (dbErr) {
    // DB failed -> avoid leaving orphan newly uploaded file
    await deleteManagedImage(newAsset, { strict: false });
    throw dbErr;
  }

  let cleanupResult = { deleted: false, skipped: true };
  if (oldAsset && oldAsset.publicId && oldAsset.publicId !== newAsset.publicId) {
    cleanupResult = await deleteManagedImage(oldAsset, { strict: false });
  }

  return { newAsset, updatedRecord, cleanupResult };
}
