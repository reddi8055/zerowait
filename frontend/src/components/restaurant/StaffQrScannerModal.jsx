import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { AlertCircle, Camera, CheckCircle, QrCode, X } from 'lucide-react';
import { API } from '@/lib/api';

export default function StaffQrScannerModal({ isOpen, onClose, onSuccess }) {
  const scannerRef = useRef(null);
  const processingRef = useRef(false);
  const onSuccessRef = useRef(onSuccess);
  const [cameraStatus, setCameraStatus] = useState('Starting camera...');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [manualPayload, setManualPayload] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const elementId = 'zw-staff-customer-qr-scanner';

  useEffect(() => {
    onSuccessRef.current = onSuccess;
  }, [onSuccess]);

  const submitScannedPayload = async (rawPayload, stopScannerFn = null) => {
    const trimmed = String(rawPayload || '').trim();
    if (!trimmed) {
      setError('Please scan or paste a customer booking QR code.');
      return;
    }

    setSubmitting(true);
    setError('');
    setSuccessMsg('');
    setCameraStatus('Verifying customer booking QR...');

    try {
      const res = await fetch(`${API}/api/bookings/scan-checkin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ qrPayload: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Customer QR could not be verified.');
        setCameraStatus('Ready — scan customer booking QR again');
        processingRef.current = false;
        return;
      }

      if (stopScannerFn) {
        await stopScannerFn();
      }
      setSuccessMsg(data.message || 'Customer checked in! Pre-ordered food sent to kitchen.');
      onSuccessRef.current?.(data);
    } catch {
      setError('Network error while checking in customer QR.');
      setCameraStatus('Ready — scan customer booking QR');
      processingRef.current = false;
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    processingRef.current = false;

    const scanner = new Html5Qrcode(elementId);
    scannerRef.current = scanner;

    const stopScanner = async () => {
      try {
        if (scanner.isScanning) await scanner.stop();
      } catch {
        // Ignore if browser already released the stream
      }
    };

    (async () => {
      try {
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          async (decodedText) => {
            if (processingRef.current || !active) return;
            processingRef.current = true;
            await submitScannedPayload(decodedText, stopScanner);
          },
          () => {}
        );
        if (active) setCameraStatus('Point camera at customer booking QR code');
      } catch {
        if (active) {
          setCameraStatus('Camera unavailable — paste customer QR pass code below');
        }
      }
    })();

    return () => {
      active = false;
      stopScanner();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleManualSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    await submitScannedPayload(manualPayload);
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-zinc-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="zw-staff-scanner-title"
    >
      <div className="bg-white border border-[var(--rp-border)] rounded-2xl w-full max-w-md p-5 sm:p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#EA580C] flex items-center gap-1.5">
              <Camera size={14} /> Venue Arrival Check-In
            </p>
            <h2 id="zw-staff-scanner-title" className="text-lg font-bold text-[var(--rp-text)] mt-0.5">
              Scan Customer Booking QR
            </h2>
            <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
              Verifies the customer&apos;s confirmed table and releases pre-ordered food to the kitchen queue.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customer QR scanner"
            className="p-2 rounded-xl bg-[var(--rp-bg)] text-[var(--rp-text-secondary)] hover:text-[var(--rp-text)]"
          >
            <X size={18} />
          </button>
        </div>

        <div id={elementId} className="overflow-hidden rounded-xl border border-[var(--rp-border)] bg-zinc-900 min-h-[190px]" />

        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--rp-text-secondary)]">
          <QrCode size={15} className="text-[#F97316] shrink-0" />
          <span>{cameraStatus}</span>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs font-semibold text-[#DC2626]">
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="flex items-start gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs font-semibold text-[#16A34A]">
            <CheckCircle size={15} className="shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Desktop / No-Camera Code Fallback */}
        <form onSubmit={handleManualSubmit} className="pt-2 border-t border-[var(--rp-border)] space-y-2">
          <label htmlFor="zw-manual-qr-input" className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--rp-text-secondary)]">
            Or enter / paste customer QR code
          </label>
          <div className="flex gap-2">
            <input
              id="zw-manual-qr-input"
              type="text"
              value={manualPayload}
              onChange={(e) => setManualPayload(e.target.value)}
              placeholder="ZEROWAIT:v1:..."
              className="flex-1 px-3 py-2 rounded-xl border border-[var(--rp-border)] text-xs font-mono text-[var(--rp-text)]"
            />
            <button
              type="submit"
              disabled={submitting || !manualPayload.trim()}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold rp-btn-primary disabled:opacity-50"
            >
              {submitting ? 'Verifying...' : 'Check In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
