import multer from 'multer';
import { ALLOWED_MIME_TYPES, MAX_IMAGE_BYTES } from '../utils/imageStorage.js';

const memoryStorage = multer.memoryStorage();

const imageFileFilter = (_req, file, cb) => {
  const mime = (file?.mimetype || '').toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    const err = new Error('Only JPG, JPEG, PNG, and WEBP image files are allowed.');
    err.statusCode = 400;
    return cb(err, false);
  }
  cb(null, true);
};

const baseUpload = multer({
  storage: memoryStorage,
  fileFilter: imageFileFilter,
  limits: {
    fileSize: MAX_IMAGE_BYTES,
    files: 2,
  },
});

function formatMulterError(err, res) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Image file too large. Maximum allowed size is 5 MB.' });
    }
    return res.status(400).json({ error: err.message || 'Invalid file upload request.' });
  }
  const status = err.statusCode || 400;
  return res.status(status).json({ error: err.message || 'Invalid image upload.' });
}

export function uploadSingleImage(fieldName = 'image') {
  const handler = baseUpload.single(fieldName);
  return (req, res, next) => {
    handler(req, res, (err) => {
      if (err) return formatMulterError(err, res);
      next();
    });
  };
}

export function uploadOptionalImage(fieldName = 'image') {
  const handler = baseUpload.single(fieldName);
  return (req, res, next) => {
    if (!req.is('multipart/form-data')) return next();
    handler(req, res, (err) => {
      if (err) return formatMulterError(err, res);
      next();
    });
  };
}

export function uploadOptionalRestaurantMedia(req, res, next) {
  if (!req.is('multipart/form-data')) return next();
  const handler = baseUpload.fields([
    { name: 'coverImage', maxCount: 1 },
    { name: 'logo', maxCount: 1 },
  ]);
  handler(req, res, (err) => {
    if (err) return formatMulterError(err, res);
    next();
  });
}

