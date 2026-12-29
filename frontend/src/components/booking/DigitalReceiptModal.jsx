import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle, Download, Printer, Receipt, X } from 'lucide-react';
import { API } from '@/lib/api';

function formatInr(val) {
  return `₹${Number(val || 0).toFixed(2)}`;
}

function formatDateTime(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatRefundStatusLabel(status) {
  const map = {
    not_required: 'No refund required',
    refund_initiated: 'Online refund initiated (Razorpay)',
    refunded: 'Refund completed',
    manual_refund_required: 'Manual refund required (Demo / Offline settlement)',
    refund_failed: 'Automatic refund failed — manual settlement required',
  };
  return map[status] || status || 'No refund required';
}

export default function DigitalReceiptModal({ isOpen, bookingId, onClose }) {
  const [fetchState, setFetchState] = useState({ bookingId: '', data: null, error: '' });
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState('');

  useEffect(() => {
    if (!isOpen || !bookingId) return undefined;
    let active = true;
    fetch(`${API}/api/bookings/${bookingId}/receipt`, { credentials: 'include' })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => {
        if (!active) return;
        if (!ok) {
          setFetchState({
            bookingId,
            data: null,
            error: body?.error || 'Could not load digital receipt.',
          });
          return;
        }
        setFetchState({ bookingId, data: body, error: '' });
      })
      .catch(() => {
        if (active) {
          setFetchState({
            bookingId,
            data: null,
            error: 'Network error while fetching receipt details.',
          });
        }
      });

    return () => {
      active = false;
    };
  }, [isOpen, bookingId]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !bookingId) return null;

  const loading = fetchState.bookingId !== bookingId;
  const receipt = fetchState.bookingId === bookingId ? fetchState.data : null;
  const loadError = fetchState.bookingId === bookingId ? fetchState.error : '';

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = async () => {
    if (downloadingPdf) return;
    setPdfError('');
    setDownloadingPdf(true);
    try {
      const res = await fetch(`${API}/api/bookings/${bookingId}/receipt/pdf`, {
        credentials: 'include',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setPdfError(body?.error || 'Could not generate PDF receipt.');
        return;
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ZeroWait-Receipt-${receipt?.receiptId || String(bookingId).slice(-8)}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch {
      setPdfError('Network error while downloading PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const items = Array.isArray(receipt?.items) ? receipt.items : [];
  const additionalCharges = Array.isArray(receipt?.additionalCharges) ? receipt.additionalCharges : [];

  return (
    <div
      className="fixed inset-0 z-[110] bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto print:bg-white print:p-0 print:static"
      role="dialog"
      aria-modal="true"
      aria-labelledby="zw-receipt-modal-title"
    >
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .zw-printable-receipt, .zw-printable-receipt * { visibility: visible !important; }
          .zw-printable-receipt {
            position: absolute !important;
            inset: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            box-shadow: none !important;
            border: none !important;
            padding: 20px !important;
          }
        }
      `}</style>

      <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-zinc-200 overflow-hidden my-auto zw-printable-receipt">
        {/* Top Action Bar (hidden in print) */}
        <div className="px-5 py-3.5 bg-zinc-50 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex items-center gap-2 font-bold text-sm text-zinc-900">
            <Receipt size={17} className="text-orange-600" />
            <span id="zw-receipt-modal-title">Digital Receipt &amp; Bill Statement</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {receipt && (
              <>
                <button
                  type="button"
                  onClick={handlePrint}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100"
                >
                  <Printer size={14} /> Print
                </button>
                <button
                  type="button"
                  disabled={downloadingPdf}
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-50"
                >
                  <Download size={14} /> {downloadingPdf ? 'Preparing PDF...' : 'Download PDF'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => onClose?.()}
              aria-label="Close receipt modal"
              className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/70"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-7 max-h-[82vh] overflow-y-auto space-y-5 print:max-h-none print:overflow-visible">
          {pdfError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700 flex items-center gap-2 print:hidden">
              <AlertCircle size={15} /> {pdfError}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-sm font-semibold text-zinc-500">
              Loading digital receipt...
            </div>
          ) : loadError ? (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm font-semibold text-red-700 flex items-center gap-2">
              <AlertCircle size={17} /> {loadError}
            </div>
          ) : receipt && (
            <>
              {/* Header */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-zinc-200 pb-4">
                <div className="space-y-1">
                  <p className="text-xs font-black uppercase tracking-widest text-orange-600">
                    {receipt.brand || 'ZeroWait'}
                  </p>
                  <h2 className="text-xl font-black text-zinc-900">{receipt.restaurant?.name}</h2>
                  {(receipt.restaurant?.address || receipt.restaurant?.city) && (
                    <p className="text-xs text-zinc-500">
                      {[receipt.restaurant.address, receipt.restaurant.city].filter(Boolean).join(', ')}
                    </p>
                  )}
                  {receipt.restaurant?.phone && (
                    <p className="text-xs text-zinc-500">Phone: {receipt.restaurant.phone}</p>
                  )}
                  {receipt.restaurant?.gstRegistrationNumber && (
                    <p className="text-xs font-semibold text-zinc-700">
                      GSTIN: {receipt.restaurant.gstRegistrationNumber}
                    </p>
                  )}
                </div>

                <div className="sm:text-right space-y-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wide border ${
                      receipt.isPaid
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : receipt.approvalStatus === 'rejected' || receipt.bookingStatus === 'cancelled'
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {receipt.isPaid ? <CheckCircle size={13} /> : null}
                    {receipt.receiptState}
                  </span>
                  <p className="text-xs font-mono text-zinc-700">Receipt #: {receipt.receiptId}</p>
                  <p className="text-xs font-mono text-zinc-500">Booking ID: {receipt.bookingId}</p>
                </div>
              </div>

              {/* Meta grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-zinc-50 border border-zinc-200 rounded-xl p-3.5">
                <div className="space-y-1">
                  <p className="text-zinc-500">
                    Guest / Customer: <span className="font-bold text-zinc-900">{receipt.customer?.name}</span>
                  </p>
                  <p className="text-zinc-500">
                    Booking Mode: <span className="font-semibold text-zinc-800">{receipt.customer?.bookingFor}</span>
                  </p>
                  <p className="text-zinc-500">
                    Approval Status: <span className="font-bold uppercase text-zinc-900">{receipt.approvalStatus}</span>
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-zinc-500">
                    Tables / Party: <span className="font-bold text-zinc-900">{receipt.tablesLabel} ({receipt.numberOfPeople} guests)</span>
                  </p>
                  <p className="text-zinc-500">
                    Reservation Time: <span className="font-semibold text-zinc-800">{formatDateTime(receipt.reservationDateTime)}</span>
                  </p>
                  <p className="text-zinc-500">
                    {receipt.finalizedAt ? 'Settled On: ' : 'Issued On: '}
                    <span className="font-semibold text-zinc-800">{formatDateTime(receipt.finalizedAt || receipt.generatedAt)}</span>
                  </p>
                </div>
              </div>

              {/* Line Items */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">Pre-Ordered Food Items</h3>
                {items.length === 0 ? (
                  <p className="text-xs text-zinc-500 italic bg-zinc-50 border border-zinc-200 rounded-xl p-3">
                    Table reservation only — no pre-ordered food items.
                  </p>
                ) : (
                  <div className="border border-zinc-200 rounded-xl overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-zinc-50 text-zinc-600 border-b border-zinc-200">
                        <tr>
                          <th className="text-left px-3 py-2 font-bold">Item</th>
                          <th className="text-right px-3 py-2 font-bold">Qty</th>
                          <th className="text-right px-3 py-2 font-bold">Rate</th>
                          <th className="text-right px-3 py-2 font-bold">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {items.map((item, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-2 font-medium text-zinc-900">{item.name}</td>
                            <td className="px-3 py-2 text-right text-zinc-600">{item.quantity}</td>
                            <td className="px-3 py-2 text-right text-zinc-600">{formatInr(item.unitPrice)}</td>
                            <td className="px-3 py-2 text-right font-semibold text-zinc-900">{formatInr(item.lineTotal)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Itemized Billing Summary */}
              <div className="border border-zinc-200 rounded-xl p-4 space-y-2 text-xs">
                <div className="flex justify-between text-zinc-700">
                  <span>Food Subtotal</span>
                  <span className="font-semibold">{formatInr(receipt.subtotal)}</span>
                </div>

                {(receipt.gst?.enabled || Number(receipt.gst?.amount || 0) > 0) && (
                  <div className="flex justify-between text-zinc-600">
                    <span>
                      GST{receipt.gst?.percentage !== null && receipt.gst?.percentage !== undefined ? ` (${receipt.gst.percentage}%)` : ''}
                    </span>
                    <span>{formatInr(receipt.gst?.amount)}</span>
                  </div>
                )}

                {(receipt.serviceCharge?.enabled || Number(receipt.serviceCharge?.amount || 0) > 0) && (
                  <div className="flex justify-between text-zinc-600">
                    <span>
                      Service Charge ({receipt.serviceCharge?.type === 'percentage'
                        ? `${receipt.serviceCharge.value}%`
                        : formatInr(receipt.serviceCharge?.value)})
                    </span>
                    <span>{formatInr(receipt.serviceCharge?.amount)}</span>
                  </div>
                )}

                {additionalCharges.map((ch, idx) => (
                  <div key={idx} className="flex justify-between text-zinc-600">
                    <span>
                      {ch.name} ({ch.type === 'percentage' ? `${ch.value}%` : formatInr(ch.value)})
                    </span>
                    <span>{formatInr(ch.amount)}</span>
                  </div>
                ))}

                {/* Tip shown separately from taxes/charges */}
                {Number(receipt.tipAmount || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700 font-medium pt-1 border-t border-dashed border-zinc-200">
                    <span>Optional Customer Tip (No tax applied)</span>
                    <span>{formatInr(receipt.tipAmount)}</span>
                  </div>
                )}

                <div className="flex justify-between text-sm font-black text-zinc-900 pt-2 border-t border-zinc-200">
                  <span>Total Bill</span>
                  <span>{formatInr(receipt.totalAmount)}</span>
                </div>

                <div className="flex justify-between text-zinc-600 pt-1">
                  <span>
                    Advance Paid (
                    {receipt.advancePayment?.type === 'fixed'
                      ? `Fixed · ${receipt.advancePaymentMode}`
                      : receipt.advancePayment?.value !== null && receipt.advancePayment?.value !== undefined
                      ? `${receipt.advancePayment.value}% · ${receipt.advancePaymentMode}`
                      : receipt.advancePaymentMode}
                    )
                  </span>
                  <span className="font-semibold text-emerald-700">-{formatInr(receipt.advanceAmount)}</span>
                </div>

                {Number(receipt.finalCollectedAmount || 0) > 0 && (
                  <div className="flex justify-between text-zinc-600">
                    <span>Final Settlement ({receipt.finalPaymentModeLabel})</span>
                    <span className="font-semibold text-emerald-700">-{formatInr(receipt.finalCollectedAmount)}</span>
                  </div>
                )}

                {Number(receipt.overpaidAmount || 0) > 0 && (
                  <div className="flex justify-between text-amber-700 font-semibold">
                    <span>Recorded Overpayment</span>
                    <span>{formatInr(receipt.overpaidAmount)}</span>
                  </div>
                )}

                <div className="flex justify-between text-sm font-black pt-2 border-t border-zinc-200">
                  <span>Remaining Balance Due</span>
                  <span className={Number(receipt.remainingAmount || 0) <= 0 ? 'text-emerald-700' : 'text-orange-700'}>
                    {formatInr(receipt.remainingAmount)}
                  </span>
                </div>
              </div>

              {(receipt.approvalStatus === 'rejected' || (receipt.refundStatus && receipt.refundStatus !== 'not_required')) && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs space-y-1 text-red-900">
                  <p className="font-bold">Refund &amp; Cancellation Status</p>
                  <p>
                    Status: <strong>{formatRefundStatusLabel(receipt.refundStatus)}</strong>
                    {Number(receipt.refundAmount || 0) > 0 ? ` (${formatInr(receipt.refundAmount)})` : ''}
                  </p>
                </div>
              )}

              <p className="text-[11px] text-zinc-400 text-center">
                {receipt.isPaid
                  ? 'Paid in full. Historical billing configuration at booking time is preserved on this receipt.'
                  : 'Estimated summary — optional charges & final balance are subject to final settlement at the restaurant.'}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

