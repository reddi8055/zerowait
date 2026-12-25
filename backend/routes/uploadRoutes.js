import express from 'express';
import { protect, authorize } from '../middleware/authMiddleware.js';
import { uploadSingleImage } from '../middleware/uploadMiddleware.js';
import {
  uploadManagedImage,
  ImageValidationError,
  StorageConfigError,
} from '../utils/imageStorage.js';

const router = express.Router();

// POST /api/upload — Upload a validated single image (cover | logo | menu)
router.post('/', protect, authorize('restaurant', 'admin'), uploadSingleImage('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided.' });
    }
    const rawKind = String(req.query?.kind || req.body?.kind || 'menu').toLowerCase();
    const kind = ['cover', 'logo', 'menu'].includes(rawKind) ? rawKind : 'menu';

    const uploaded = await uploadManagedImage(req.file, kind);
    return res.json({
      imageUrl: uploaded.url,
      url: uploaded.url,
      publicId: uploaded.publicId,
      provider: uploaded.provider,
    });
  } catch (err) {
    if (err instanceof ImageValidationError || err instanceof StorageConfigError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[Upload] Failed to upload image:', err);
    return res.status(500).json({ error: 'Failed to process image upload.' });
  }
});

export default router;
