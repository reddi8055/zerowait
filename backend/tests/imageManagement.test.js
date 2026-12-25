import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_IMAGE_BYTES,
  ImageValidationError,
  StorageConfigError,
  UPLOADS_ROOT,
  validateAndInspectImageFile,
  uploadManagedImage,
  replaceManagedAsset,
  deleteManagedImage,
  resolveCurrentAsset,
  setImageStorageTestOverrides,
  resetImageStorageTestOverrides,
} from '../utils/imageStorage.js';

// Valid minimal 1x1 PNG buffer
function createValidPngBuffer() {
  return Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
  );
}

// Valid minimal 1x1 JPEG buffer (SOI + APP0 + SOF0 1x1 + EOI)
function createValidJpegBuffer() {
  return Buffer.from(
    'ffd8ffe000104a46494600010101004800480000ffc0000b080001000101011100ffd9',
    'hex'
  );
}

// Valid minimal WebP lossless 1x1 header (RIFF + WEBP + VP8L)
function createValidWebpBuffer() {
  const buf = Buffer.alloc(26, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(18, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8L', 12, 'ascii');
  buf.writeUInt32LE(5, 16);
  buf[20] = 0x2f; // VP8L signature byte
  // 14-bit width - 1 = 0, height - 1 = 0 => 1x1
  return buf;
}

test.afterEach(() => {
  resetImageStorageTestOverrides();
});

test('accepts valid PNG, JPEG, and WEBP image signatures with exact pixel dimensions', () => {
  const pngMeta = validateAndInspectImageFile({
    mimetype: 'image/png',
    size: 67,
    buffer: createValidPngBuffer(),
  });
  assert.equal(pngMeta.format, 'png');
  assert.equal(pngMeta.width, 1);
  assert.equal(pngMeta.height, 1);

  const jpgMeta = validateAndInspectImageFile({
    mimetype: 'image/jpeg',
    size: 35,
    buffer: createValidJpegBuffer(),
  });
  assert.equal(jpgMeta.format, 'jpg');
  assert.equal(jpgMeta.width, 1);
  assert.equal(jpgMeta.height, 1);

  const webpMeta = validateAndInspectImageFile({
    mimetype: 'image/webp',
    size: 26,
    buffer: createValidWebpBuffer(),
  });
  assert.equal(webpMeta.format, 'webp');
  assert.equal(webpMeta.width, 1);
  assert.equal(webpMeta.height, 1);
});

test('rejects empty, oversized, SVG, spoofed PDF/EXE, and unsupported MIME files', () => {
  assert.throws(
    () => validateAndInspectImageFile({ mimetype: 'image/png', size: 0, buffer: Buffer.alloc(0) }),
    ImageValidationError
  );

  assert.throws(
    () => validateAndInspectImageFile({
      mimetype: 'image/png',
      size: MAX_IMAGE_BYTES + 1,
      buffer: Buffer.alloc(MAX_IMAGE_BYTES + 1),
    }),
    (err) => err instanceof ImageValidationError && err.statusCode === 413
  );

  assert.throws(
    () => validateAndInspectImageFile({
      mimetype: 'image/svg+xml',
      size: 20,
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    }),
    ImageValidationError
  );

  // Spoofed MIME: PDF bytes pretending to be image/jpeg
  assert.throws(
    () => validateAndInspectImageFile({
      mimetype: 'image/jpeg',
      size: 16,
      buffer: Buffer.from('%PDF-1.7\nmalicious'),
    }),
    ImageValidationError
  );

  // Declared PNG MIME carrying valid JPEG bytes -> signature mismatch rejected
  assert.throws(
    () => validateAndInspectImageFile({
      mimetype: 'image/png',
      size: 35,
      buffer: createValidJpegBuffer(),
    }),
    ImageValidationError
  );
});

test('uploads to mocked Cloudinary folders cleanly and throws 503 when unconfigured in cloudinary mode', async () => {
  const uploadedCalls = [];
  const mockCloud = {
    uploader: {
      upload_stream: (opts, cb) => {
        uploadedCalls.push(opts);
        return {
          end: () =>
            cb(null, {
              secure_url: `https://res.cloudinary.com/demo/image/upload/v1/${opts.folder}/${opts.public_id}.png`,
              public_id: `${opts.folder}/${opts.public_id}`,
              width: 1200,
              height: 600,
              bytes: 67,
              format: 'png',
            }),
        };
      },
      destroy: async () => ({ result: 'ok' }),
    },
  };

  setImageStorageTestOverrides({ cloudinaryClient: mockCloud, providerMode: 'cloudinary' });

  const cover = await uploadManagedImage(
    { mimetype: 'image/png', originalname: '../../evil.png', size: 67, buffer: createValidPngBuffer() },
    'cover'
  );
  assert.equal(cover.provider, 'cloudinary');
  assert.ok(cover.url.startsWith('https://'));
  assert.ok(cover.publicId.startsWith('zerowait/restaurants/covers/'));
  assert.equal(uploadedCalls[0].folder, 'zerowait/restaurants/covers');

  // Unconfigured cloudinary mode -> explicit 503 StorageConfigError
  const prev = {
    cloud: process.env.CLOUDINARY_CLOUD_NAME,
    key: process.env.CLOUDINARY_API_KEY,
    secret: process.env.CLOUDINARY_API_SECRET,
    mode: process.env.IMAGE_STORAGE_PROVIDER,
  };
  try {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
    process.env.IMAGE_STORAGE_PROVIDER = 'cloudinary';
    resetImageStorageTestOverrides();
    await assert.rejects(
      () => uploadManagedImage({ mimetype: 'image/png', size: 67, buffer: createValidPngBuffer() }, 'menu'),
      (err) => err instanceof StorageConfigError && err.statusCode === 503
    );
  } finally {
    if (prev.cloud !== undefined) process.env.CLOUDINARY_CLOUD_NAME = prev.cloud;
    if (prev.key !== undefined) process.env.CLOUDINARY_API_KEY = prev.key;
    if (prev.secret !== undefined) process.env.CLOUDINARY_API_SECRET = prev.secret;
    if (prev.mode !== undefined) process.env.IMAGE_STORAGE_PROVIDER = prev.mode;
    else delete process.env.IMAGE_STORAGE_PROVIDER;
  }
});

test('replaceManagedAsset preserves old image on upload failure and rolls back new orphan on DB failure', async () => {
  const destroyed = [];
  let shouldFailUpload = true;

  const mockCloud = {
    uploader: {
      upload_stream: (opts, cb) => ({
        end: () => {
          if (shouldFailUpload) return cb(new Error('Simulated network upload timeout'));
          cb(null, {
            secure_url: `https://res.cloudinary.com/demo/image/upload/${opts.folder}/new_id.png`,
            public_id: `${opts.folder}/new_id`,
          });
        },
      }),
      destroy: async (publicId) => {
        destroyed.push(publicId);
        return { result: 'ok' };
      },
    },
  };

  setImageStorageTestOverrides({ cloudinaryClient: mockCloud, providerMode: 'cloudinary' });

  const oldAsset = { url: 'https://res.cloudinary.com/demo/old.png', publicId: 'zerowait/menu-items/old_id', provider: 'cloudinary' };
  let dbCalls = 0;

  // 1) Upload failure: old asset & DB untouched
  await assert.rejects(() =>
    replaceManagedAsset({
      file: { mimetype: 'image/png', size: 67, buffer: createValidPngBuffer() },
      kind: 'menu',
      oldAsset,
      persistFn: async () => {
        dbCalls++;
        return null;
      },
    })
  );
  assert.equal(dbCalls, 0);
  assert.deepEqual(destroyed, []);

  // 2) DB failure after upload succeeds -> new orphan asset cleaned up, old asset untouched
  shouldFailUpload = false;
  await assert.rejects(() =>
    replaceManagedAsset({
      file: { mimetype: 'image/png', size: 67, buffer: createValidPngBuffer() },
      kind: 'menu',
      oldAsset,
      persistFn: async () => {
        throw new Error('MongoDB write failure');
      },
    })
  );
  assert.deepEqual(destroyed, ['zerowait/menu-items/new_id']);

  // 3) Full success -> old managed asset cleaned up cleanly
  destroyed.length = 0;
  const result = await replaceManagedAsset({
    file: { mimetype: 'image/png', size: 67, buffer: createValidPngBuffer() },
    kind: 'menu',
    oldAsset,
    persistFn: async (asset) => ({ _id: '123', image: asset }),
  });
  assert.equal(result.newAsset.publicId, 'zerowait/menu-items/new_id');
  assert.deepEqual(destroyed, ['zerowait/menu-items/old_id']);
});

test('never deletes external URLs, shared fallback placeholders, or traversal paths', async () => {
  const destroyed = [];
  setImageStorageTestOverrides({
    cloudinaryClient: {
      uploader: {
        destroy: async (id) => {
          destroyed.push(id);
          return { result: 'ok' };
        },
      },
    },
    providerMode: 'cloudinary',
  });

  const ext = resolveCurrentAsset(null, 'https://example.com/photo.jpg');
  assert.equal(ext.provider, 'external');
  assert.equal((await deleteManagedImage(ext, { strict: true })).skipped, true);

  const ph = { url: '/placeholders/food-main.svg', publicId: 'food-main.svg', provider: 'none' };
  assert.equal((await deleteManagedImage(ph, { strict: true })).skipped, true);
  assert.deepEqual(destroyed, []);

  // Path traversal rejected safely
  await assert.rejects(
    () => deleteManagedImage({ url: '/uploads/../../secret.txt', publicId: '../../secret.txt', provider: 'local' }, { strict: true }),
    /Blocked unsafe/
  );
});

test('local storage writes generated filename inside uploads and cleans up safely', async () => {
  setImageStorageTestOverrides({ providerMode: 'local' });
  const uploaded = await uploadManagedImage(
    { mimetype: 'image/jpeg', originalname: '../../hack.jpg', size: 35, buffer: createValidJpegBuffer() },
    'logo'
  );
  assert.equal(uploaded.provider, 'local');
  assert.ok(uploaded.url.startsWith('/uploads/restaurants/logos/'));
  const diskFile = path.resolve(UPLOADS_ROOT, uploaded.publicId);
  assert.equal(fs.existsSync(diskFile), true);

  const del = await deleteManagedImage(uploaded, { strict: true });
  assert.equal(del.deleted, true);
  assert.equal(fs.existsSync(diskFile), false);
});

