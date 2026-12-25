// ─── Central API base URL ─────────────────────────────────────────────────
// In development: VITE_API_URL is empty → Vite proxy routes /api → localhost:5000
// In production:  set VITE_API_URL=https://your-backend.onrender.com in your host's env
export const API = import.meta.env.VITE_API_URL || '';
