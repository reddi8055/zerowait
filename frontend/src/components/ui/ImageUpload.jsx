import { useEffect, useId, useRef, useState } from 'react';
import { Image as ImageIcon, Trash2, Upload, X, AlertCircle } from 'lucide-react';
import { DEFAULT_RESTAURANT_COVER, DEFAULT_RESTAURANT_LOGO, getDefaultFoodImage } from '@/lib/utils';

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_BYTES = 5 * 1024 * 1024;

export default function ImageUpload({
  label,
  hint = 'JPG, JPEG, PNG, WEBP — Max 5 MB',
  currentUrl = '',
  selectedFile = null,
  onSelectFile,
  onClearSelected,
  onDeleteExisting,
  disabled = false,
  loading = false,
  error = '',
  variant = 'food', // 'cover' | 'logo' | 'food'
  fallbackUrl = '',
  deleteConfirmText = 'Remove this image? A default placeholder image will be shown afterward.',
}) {
  const inputId = useId();
  const inputRef = useRef(null);
  const [localError, setLocalError] = useState('');
  const [previewObjectUrl, setPreviewObjectUrl] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [imgBroken, setImgBroken] = useState(false);

  // Clean up object URLs on replacement or unmount to prevent memory leaks
  useEffect(() => {
    return () => {
      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
    };
  }, [previewObjectUrl]);

  const effectiveFallback =
    fallbackUrl ||
    (variant === 'cover'
      ? DEFAULT_RESTAURANT_COVER
      : variant === 'logo'
      ? DEFAULT_RESTAURANT_LOGO
      : getDefaultFoodImage('main'));

  const handleFilePicked = (file) => {
    if (!file || disabled || loading) return;
    setLocalError('');
    setConfirmDelete(false);
    setImgBroken(false);

    if (!ALLOWED_TYPES.has((file.type || '').toLowerCase())) {
      setLocalError('Unsupported format. Please select a JPG, JPEG, PNG, or WEBP image.');
      return;
    }
    if (file.size === 0) {
      setLocalError('Selected file is empty.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setLocalError('File exceeds maximum allowed size of 5 MB.');
      return;
    }

    const nextObjUrl = URL.createObjectURL(file);
    setPreviewObjectUrl(nextObjUrl);
    onSelectFile?.(file);
  };

  const handleClearPending = () => {
    setLocalError('');
    setImgBroken(false);
    if (inputRef.current) inputRef.current.value = '';
    setPreviewObjectUrl('');
    onClearSelected?.();
  };

  const activePreviewUrl = selectedFile && previewObjectUrl
    ? previewObjectUrl
    : (currentUrl || effectiveFallback);

  const displaySrc = imgBroken ? effectiveFallback : activePreviewUrl;
  const hasSavedImage = Boolean(currentUrl);
  const combinedError = error || localError;

  const previewClass =
    variant === 'logo'
      ? 'w-20 h-20 rounded-2xl object-cover border border-gray-200 bg-white shrink-0'
      : variant === 'cover'
      ? 'w-full sm:w-48 h-28 rounded-xl object-cover border border-gray-200 bg-white shrink-0'
      : 'w-24 h-20 rounded-xl object-cover border border-gray-200 bg-white shrink-0';

  return (
    <div className="space-y-2">
      {label && (
        <label htmlFor={inputId} className="block text-xs font-bold text-gray-500 uppercase tracking-wider">
          {label}
        </label>
      )}

      <input
        id={inputId}
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        disabled={disabled || loading}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFilePicked(f);
        }}
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer?.files?.[0];
          if (f) handleFilePicked(f);
        }}
        className="border-2 border-dashed border-gray-200 rounded-2xl p-4 bg-gray-50/70 flex flex-col sm:flex-row sm:items-center gap-4"
      >
        <div className="relative flex items-center justify-center">
          {displaySrc ? (
            <img
              src={displaySrc}
              alt={label || 'Selected preview'}
              onError={() => setImgBroken(true)}
              className={previewClass}
            />
          ) : (
            <div className={`${previewClass} flex items-center justify-center bg-gray-100`}>
              <ImageIcon size={24} className="text-gray-400" />
            </div>
          )}
        </div>

        <div className="flex-1 space-y-2">
          <div>
            <p className="text-sm font-bold text-gray-800">
              {loading
                ? 'Uploading image...'
                : selectedFile
                ? `Selected: ${selectedFile.name}`
                : hasSavedImage
                ? 'Current uploaded image'
                : 'No custom image uploaded yet (using default fallback)'}
            </p>
            <p className="text-xs text-gray-500">{hint}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={disabled || loading}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-900 text-white hover:bg-primary transition-colors disabled:opacity-50"
            >
              <Upload size={13} />
              {selectedFile || hasSavedImage ? 'Change Photo' : 'Select Photo'}
            </button>

            {selectedFile && (
              <button
                type="button"
                disabled={disabled || loading}
                onClick={handleClearPending}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white border border-gray-200 text-gray-700 hover:bg-gray-100 disabled:opacity-50"
              >
                <X size={13} /> Cancel Selection
              </button>
            )}

            {!selectedFile && hasSavedImage && onDeleteExisting && !confirmDelete && (
              <button
                type="button"
                disabled={disabled || loading}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 disabled:opacity-50"
              >
                <Trash2 size={13} /> Remove Photo
              </button>
            )}
          </div>

          {confirmDelete && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 space-y-2">
              <p className="text-xs font-semibold text-red-800">{deleteConfirmText}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    setConfirmDelete(false);
                    await onDeleteExisting?.();
                  }}
                  className="px-3 py-1 rounded-lg text-xs font-bold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                >
                  Confirm Remove
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-1 rounded-lg text-xs font-bold bg-white border border-gray-200 text-gray-700 hover:bg-gray-100"
                >
                  Keep Photo
                </button>
              </div>
            </div>
          )}

          {combinedError && (
            <p className="text-xs font-semibold text-red-600 flex items-center gap-1">
              <AlertCircle size={13} className="shrink-0" />
              <span>{combinedError}</span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

