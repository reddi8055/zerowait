import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, CheckCircle, X, AlertCircle } from 'lucide-react';
import { API } from '@/lib/api';

export default function TableCheckInScanner({
  bookingId,
  bookingQrPayload,
  onClose,
  onSuccess,
}) {
  const scannerRef = useRef(null);
  const processingRef = useRef(false);
  const onSuccessRef = useRef(onSuccess);
  const [status, setStatus] = useState('Starting camera...');
  const [error, setError] = useState('');
  const elementId = `table-checkin-${bookingId}`;

  useEffect(() => {
    onSuccessRef.current = onSuccess;
  }, [onSuccess]);

  useEffect(() => {
    let active = true;
    const scanner = new Html5Qrcode(elementId);
    scannerRef.current = scanner;

    const stopScanner = async () => {
      try {
        if (scanner.isScanning) await scanner.stop();
      } catch {
        // Scanner may already be stopped by the browser.
      }
    };

    (async () => {
      try {
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          async (tableQrPayload) => {
            if (processingRef.current) return;
            processingRef.current = true;
            setStatus('Verifying check-in...');
            setError('');

            try {
              const res = await fetch(`${API}/api/bookings/${bookingId}/check-in`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ bookingQrPayload, tableQrPayload }),
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) {
                setError(data.error || 'Check-in could not be verified.');
                setStatus('Scan the table QR again');
                processingRef.current = false;
                return;
              }
              await stopScanner();
              if (active) onSuccessRef.current?.(data);
            } catch {
              setError('Network error while verifying check-in.');
              setStatus('Try again');
              processingRef.current = false;
            }
          },
          () => {}
        );
        if (active) setStatus('Point your camera at the table QR');
      } catch (err) {
        if (active) {
          setError(err?.message || 'Camera access is unavailable.');
          setStatus('Camera unavailable');
        }
      }
    })();

    return () => {
      active = false;
      stopScanner();
    };
  }, [bookingId, bookingQrPayload, elementId]);

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/70 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-widest text-orange-600 flex items-center gap-1.5">
              <Camera size={14} /> Arrival check-in
            </p>
            <h2 className="text-xl font-black text-slate-900 mt-1">Scan the table QR</h2>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl bg-slate-100 text-slate-600" aria-label="Close scanner">
            <X size={18} />
          </button>
        </div>

        <div id={elementId} className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-900" />

        {error ? (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">
            <AlertCircle size={17} className="shrink-0 mt-0.5" /> <span>{error}</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-600">
            <CheckCircle size={17} className="text-orange-500" /> {status}
          </div>
        )}

        <p className="text-xs text-slate-500 leading-relaxed">
          The table QR cannot independently prove physical presence if it is copied or shared. ZeroWait also verifies your signed booking pass, table assignment, restaurant, and reservation window.
        </p>
      </div>
    </div>
  );
}
