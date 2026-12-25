# ZeroWait — Restaurant Table Reservation & Advance Food Pre-Ordering Platform

ZeroWait is a MERN-stack application allowing customers to book tables, pre-order food, pay an advance, track live kitchen preparation, and settle remaining balances while enabling restaurant staff and admins to manage tables, menus, appearance media, and kitchen workflows.

---

## Core Architecture & Roles
- **Customer (`user`)**: Register/login, browse restaurants, select time slots and tables, pre-order dishes with special instructions, pay 30% advance, track live 5-step preparation progress, and pay the remaining balance once served.
- **Restaurant (`restaurant`)**: Manage cover photo, logo, menu items (with dish photos, descriptions, prep times), live operational table statuses (`AVAILABLE`, `RESERVED`, `OCCUPIED`, `CLEANING`, `UNAVAILABLE`), Kitchen Display System (`Due for Preparation`, `Upcoming`, `Preparing`, `Ready to Serve`, `Served`), and counter balance settlement.
- **Admin (`admin`)**: Create, edit, inspect, and delete restaurants (including optional cover & logo upload) and view platform statistics.

---

## Image Management & Storage Configuration

### Supported Formats & Limits
- Allowed formats: **JPG, JPEG, PNG, WEBP**
- Maximum upload size: **5 MB** per image
- Validation checks MIME types, binary magic-byte signatures, empty/corrupt buffers, and image pixel dimensions (`<= 8000x8000`). SVGs, PDFs, GIFs, and executables are rejected.

### Production Setup: Cloudinary (Recommended)
1. Create a free account at [Cloudinary](https://cloudinary.com/).
2. Copy your **Cloud Name**, **API Key**, and **API Secret** from the Cloudinary Console Dashboard.
3. Add them to `backend/.env`:
   ```env
   CLOUDINARY_CLOUD_NAME=your_cloud_name
   CLOUDINARY_API_KEY=your_api_key
   CLOUDINARY_API_SECRET=your_api_secret
   IMAGE_STORAGE_PROVIDER=cloudinary
   ```
4. Restart the backend server:
   ```bash
   cd backend
   npm run dev
   ```
5. Uploaded images are stored in separate folders:
   - Covers: `zerowait/restaurants/covers` (transformed to ~1200x600, auto format & quality)
   - Logos: `zerowait/restaurants/logos` (transformed to ~300x300, auto format & quality)
   - Dish photos: `zerowait/menu-items` (transformed to ~600x450, auto format & quality)

### Local Development Storage Behavior
- If `CLOUDINARY_*` environment variables are omitted in development (`NODE_ENV !== 'production'`), `imageStorage.js` stores uploaded images safely on local disk under `backend/uploads/restaurants/covers`, `backend/uploads/restaurants/logos`, and `backend/uploads/menu-items` (gitignored via `backend/uploads/`).
- In `production`, or when `IMAGE_STORAGE_PROVIDER=cloudinary` without valid credentials, uploads fail cleanly with HTTP `503` rather than silently relying on ephemeral hosting disks.

---

## Restaurant Owner Image Workflows
- **Cover Photo & Logo**: Open **Restaurant Portal → Settings → Restaurant Appearance** (or click **Appearance** in the banner), pick a JPG/PNG/WEBP file directly from your laptop or phone, preview before uploading, save to replace existing assets safely, or confirm removal to revert to built-in SVG placeholders.
- **Dish Photos**:
  - Open **Menu → Add Menu Item**, fill dish details and optional description, choose a food photo from your device, preview or cancel before saving, and click **Add to Menu**.
  - Click **Edit / Photo** on any dish card to update details without overwriting the current image, upload a replacement photo, or click **Remove Photo** to remove only the photo while preserving the dish.

---

## Local Setup & Run Commands

### Backend
```bash
cd backend
cp .env.example .env   # Configure MONGO_URI and JWT_SECRET
npm install
npm run seed           # Development only
npm run dev            # http://localhost:5000
```

### Frontend
```bash
cd frontend
npm install
npm run dev            # http://localhost:5173 or http://localhost:5174
npm run build
```

