import PDFDocument from 'pdfkit';
import { resolveBookingBillingSnapshot, roundCurrency } from './pricing.js';
import { resolveApprovalStatus } from './scheduling.js';

function formatPaymentMethodLabel(mode) {
  const map = {
    razorpay: 'Razorpay (Online)',
    demo: 'Demo / Test Settlement',
    cash_counter: 'Cash Collected at Counter',
    cash_collected: 'Cash Collected',
    upi_collected: 'UPI Collected',
    card_collected: 'Card Collected',
    other_manual: 'Other Manual Payment',
    none: 'None',
  };
  return map[mode] || 'Recorded Settlement';
}

function formatTableLabelFromDoc(bookingDoc) {
  const populated = Array.isArray(bookingDoc?.tableIds)
    ? bookingDoc.tableIds.filter((t) => t && typeof t === 'object' && t.tableName)
    : [];
  if (populated.length > 0) return populated.map((t) => t.tableName).join(' + ');
  if (Array.isArray(bookingDoc?.tableSnapshots) && bookingDoc.tableSnapshots.length > 0) {
    return bookingDoc.tableSnapshots.map((t) => t.tableName || 'Table').join(' + ');
  }
  return bookingDoc?.tableDisplayLabel || 'Not assigned';
}

/**
 * Builds a clean, authoritative digital receipt payload using ONLY the booking's
 * persisted billing snapshot (never re-evaluating against newer restaurant settings).
 * Never fabricates missing tax registration numbers or gateway IDs.
 */
export function buildDigitalReceiptData(bookingDoc, restaurantDoc = null, { includeCustomerDetails = true } = {}) {
  const restaurant = restaurantDoc || (bookingDoc?.restaurantId && typeof bookingDoc.restaurantId === 'object'
    ? bookingDoc.restaurantId
    : {});
  const snap = resolveBookingBillingSnapshot(bookingDoc);
  const approvalStatus = resolveApprovalStatus(bookingDoc);

  const isCancelledOrRejected = approvalStatus === 'rejected' || bookingDoc?.status === 'cancelled';
  const isPaid = snap.paymentStatus === 'paid' && !isCancelledOrRejected && snap.remainingAmount <= 0;

  let receiptState = 'ESTIMATED / PARTIALLY PAID BILL';
  if (bookingDoc?.refundStatus === 'refunded' || snap.paymentStatus === 'refunded') {
    receiptState = 'REFUNDED RESERVATION STATEMENT';
  } else if (isCancelledOrRejected) {
    receiptState = 'CANCELLED / REJECTED STATEMENT';
  } else if (isPaid) {
    receiptState = snap.gst?.enabled && snap.gst?.registrationNumber
      ? 'FINAL TAX RECEIPT (PAID)'
      : 'FINAL PAID RECEIPT';
  } else if (snap.paymentStatus === 'unpaid' || bookingDoc?.status === 'pending') {
    receiptState = 'UNPAID PROFORMA BILL';
  }

  const bookingIdStr = bookingDoc?._id?.toString ? bookingDoc._id.toString() : String(bookingDoc?._id || '');
  const receiptId = bookingDoc?.receiptNumber || (bookingIdStr ? `ZW-${bookingIdStr.slice(-8).toUpperCase()}` : '');
  const whenVal = bookingDoc?.reservationStart || bookingDoc?.bookingTime || bookingDoc?.createdAt;

  return {
    brand: 'ZeroWait',
    receiptId,
    receiptState,
    isPaid,
    isEstimated: !isPaid,
    isLegacyFallback: Boolean(snap.isLegacyFallback),
    currency: snap.currency || 'INR',
    bookingId: bookingIdStr,
    approvalStatus,
    bookingStatus: bookingDoc?.status || 'confirmed',
    refundStatus: bookingDoc?.refundStatus || 'not_required',
    refundAmount: roundCurrency(bookingDoc?.refundAmount || 0),
    generatedAt: new Date().toISOString(),
    finalizedAt: snap.finalizedAt || bookingDoc?.remainingPaidAt || null,
    reservationDateTime: whenVal ? new Date(whenVal).toISOString() : null,
    numberOfPeople: Number(bookingDoc?.numberOfPeople || 1),
    tablesLabel: formatTableLabelFromDoc(bookingDoc),
    restaurant: {
      name: restaurant?.name || 'Restaurant',
      address: restaurant?.address || '',
      city: restaurant?.city || '',
      phone: restaurant?.phone || '',
      gstRegistrationNumber: snap.gst?.enabled ? (snap.gst?.registrationNumber || '') : '',
    },
    customer: includeCustomerDetails
      ? {
          name: bookingDoc?.recipient?.name || bookingDoc?.customerName || 'Guest',
          bookingFor: bookingDoc?.bookingFor === 'guest' ? 'Someone Else' : 'Myself',
        }
      : {
          name: bookingDoc?.recipient?.name || bookingDoc?.customerName || 'Guest',
          bookingFor: bookingDoc?.bookingFor === 'guest' ? 'Someone Else' : 'Myself',
        },
    items: snap.items || [],
    subtotal: roundCurrency(snap.subtotal),
    gst: {
      enabled: Boolean(snap.gst?.enabled),
      percentage: snap.gst?.percentage ?? null,
      registrationNumber: snap.gst?.enabled ? (snap.gst?.registrationNumber || '') : '',
      amount: roundCurrency(snap.gst?.amount || 0),
    },
    serviceCharge: {
      enabled: Boolean(snap.serviceCharge?.enabled),
      type: snap.serviceCharge?.type || 'percentage',
      value: roundCurrency(snap.serviceCharge?.value || 0),
      amount: roundCurrency(snap.serviceCharge?.amount || 0),
    },
    additionalCharges: Array.isArray(snap.additionalCharges) ? snap.additionalCharges : [],
    additionalChargesTotal: roundCurrency(snap.additionalChargesTotal || 0),
    tipAmount: roundCurrency(snap.tipAmount || 0),
    advancePayment: snap.advancePayment || {
      type: 'percentage',
      value: null,
      amount: roundCurrency(snap.advanceAmount || 0),
    },
    totalAmount: roundCurrency(snap.totalAmount || 0),
    advanceAmount: roundCurrency(snap.advanceAmount || 0),
    finalCollectedAmount: roundCurrency(snap.finalCollectedAmount || 0),
    overpaidAmount: roundCurrency(snap.overpaidAmount || 0),
    remainingAmount: roundCurrency(snap.remainingAmount || 0),
    paymentStatus: snap.paymentStatus || 'partial',
    advancePaymentMode: bookingDoc?.paymentMode || 'demo',
    advancePaymentId: bookingDoc?.razorpayPaymentId || '',
    finalPaymentMode: bookingDoc?.remainingPaymentMode || 'none',
    finalPaymentModeLabel: formatPaymentMethodLabel(
      bookingDoc?.remainingPaymentMode && bookingDoc.remainingPaymentMode !== 'none'
        ? bookingDoc.remainingPaymentMode
        : (bookingDoc?.paymentMode || 'none')
    ),
    finalPaymentId: bookingDoc?.remainingPaymentId || '',
  };
}

function formatInrAscii(amount) {
  return `Rs. ${roundCurrency(amount).toFixed(2)}`;
}

function formatPdfDate(isoValue) {
  if (!isoValue) return 'N/A';
  const d = new Date(isoValue);
  if (Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * Renders a crisp, printable multi-page-safe PDF Buffer for the digital receipt using PDFKit.
 */
export function generateReceiptPdfBuffer(receipt) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 96; // 595.28 - 96 = ~499
    const ensureSpace = (needed = 40) => {
      if (doc.y + needed > doc.page.height - 60) {
        doc.addPage();
      }
    };

    // Header
    doc.fontSize(20).font('Helvetica-Bold').fillColor('#EA580C').text(receipt.brand || 'ZeroWait');
    doc.moveDown(0.15);
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#18181B').text(receipt.restaurant?.name || 'Restaurant', {
      width: pageWidth,
    });
    if (receipt.restaurant?.address || receipt.restaurant?.city) {
      doc.fontSize(9.5).font('Helvetica').fillColor('#52525B').text(
        [receipt.restaurant.address, receipt.restaurant.city].filter(Boolean).join(', '),
        { width: pageWidth }
      );
    }
    if (receipt.restaurant?.phone) {
      doc.fontSize(9.5).text(`Phone: ${receipt.restaurant.phone}`, { width: pageWidth });
    }
    if (receipt.restaurant?.gstRegistrationNumber) {
      doc.fontSize(9.5).text(`GSTIN: ${receipt.restaurant.gstRegistrationNumber}`, { width: pageWidth });
    }

    doc.moveDown(0.6);
    doc.rect(48, doc.y, pageWidth, 24).fill(receipt.isPaid ? '#F0FDF4' : '#FFFBEB');
    doc.fillColor(receipt.isPaid ? '#16A34A' : '#B45309').font('Helvetica-Bold').fontSize(10).text(
      receipt.receiptState,
      58,
      doc.y + 7,
      { width: pageWidth - 20 }
    );
    doc.y += 14;
    doc.fillColor('#18181B');
    doc.moveDown(0.6);

    // Metadata grid
    doc.font('Helvetica').fontSize(9.5).fillColor('#3F3F46');
    doc.text(`Receipt No: ${receipt.receiptId || 'N/A'}`, { continued: true, width: pageWidth / 2 });
    doc.text(`Booking ID: ${receipt.bookingId}`, { align: 'right', width: pageWidth / 2 });
    doc.text(`Customer: ${receipt.customer?.name || 'Guest'}`, { continued: true, width: pageWidth / 2 });
    doc.text(`Guests: ${receipt.numberOfPeople} | Tables: ${receipt.tablesLabel}`, { align: 'right', width: pageWidth / 2 });
    doc.text(`Reservation: ${formatPdfDate(receipt.reservationDateTime)}`, { continued: true, width: pageWidth / 2 });
    doc.text(
      `${receipt.finalizedAt ? 'Paid On' : 'Generated'}: ${formatPdfDate(receipt.finalizedAt || receipt.generatedAt)}`,
      { align: 'right', width: pageWidth / 2 }
    );

    doc.moveDown(0.8);
    doc.moveTo(48, doc.y).lineTo(48 + pageWidth, doc.y).strokeColor('#E4E4E7').stroke();
    doc.moveDown(0.6);

    // Items table header
    ensureSpace(40);
    const colItemW = pageWidth - 190;
    const yHeader = doc.y;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#71717A');
    doc.text('ITEM', 48, yHeader, { width: colItemW });
    doc.text('QTY', 48 + colItemW, yHeader, { width: 40, align: 'right' });
    doc.text('RATE', 48 + colItemW + 45, yHeader, { width: 65, align: 'right' });
    doc.text('AMOUNT', 48 + colItemW + 115, yHeader, { width: 75, align: 'right' });
    doc.y = yHeader + 16;
    doc.moveTo(48, doc.y).lineTo(48 + pageWidth, doc.y).strokeColor('#E4E4E7').stroke();
    doc.moveDown(0.4);

    if (!receipt.items || receipt.items.length === 0) {
      doc.font('Helvetica-Oblique').fontSize(9.5).fillColor('#71717A').text('Table reservation only (no pre-ordered items)');
    } else {
      for (const item of receipt.items) {
        const nameText = String(item.name || 'Dish');
        const nameHeight = doc.font('Helvetica').fontSize(9.5).heightOfString(nameText, { width: colItemW });
        ensureSpace(Math.max(18, nameHeight + 6));
        const rowY = doc.y;
        doc.font('Helvetica').fontSize(9.5).fillColor('#18181B').text(nameText, 48, rowY, { width: colItemW });
        doc.text(String(item.quantity), 48 + colItemW, rowY, { width: 40, align: 'right' });
        doc.text(formatInrAscii(item.unitPrice), 48 + colItemW + 45, rowY, { width: 65, align: 'right' });
        doc.text(formatInrAscii(item.lineTotal), 48 + colItemW + 115, rowY, { width: 75, align: 'right' });
        doc.y = rowY + Math.max(16, nameHeight + 4);
      }
    }

    doc.moveDown(0.4);
    doc.moveTo(48, doc.y).lineTo(48 + pageWidth, doc.y).strokeColor('#E4E4E7').stroke();
    doc.moveDown(0.6);

    const printSummaryRow = (label, valueStr, bold = false, color = '#18181B') => {
      ensureSpace(18);
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10.5 : 9.5).fillColor(color);
      doc.text(label, 48, y, { width: pageWidth - 130 });
      doc.text(valueStr, 48 + pageWidth - 125, y, { width: 125, align: 'right' });
      doc.y = y + (bold ? 18 : 15);
    };

    printSummaryRow('Food Subtotal', formatInrAscii(receipt.subtotal));
    if (receipt.gst?.enabled || receipt.gst?.amount > 0) {
      const gstLabel = receipt.gst?.percentage !== null && receipt.gst?.percentage !== undefined
        ? `GST (${receipt.gst.percentage}%)`
        : 'GST';
      printSummaryRow(gstLabel, formatInrAscii(receipt.gst.amount));
    }
    if (receipt.serviceCharge?.enabled || receipt.serviceCharge?.amount > 0) {
      const scLabel = receipt.serviceCharge.type === 'percentage'
        ? `Service Charge (${receipt.serviceCharge.value}%)`
        : 'Service Charge';
      printSummaryRow(scLabel, formatInrAscii(receipt.serviceCharge.amount));
    }
    for (const ch of receipt.additionalCharges || []) {
      const chLabel = ch.type === 'percentage' ? `${ch.name} (${ch.value}%)` : ch.name;
      printSummaryRow(chLabel, formatInrAscii(ch.amount));
    }
    if (receipt.tipAmount > 0) {
      printSummaryRow('Customer Tip (Optional)', formatInrAscii(receipt.tipAmount));
    }

    doc.moveDown(0.2);
    doc.moveTo(48, doc.y).lineTo(48 + pageWidth, doc.y).strokeColor('#D4D4D8').stroke();
    doc.moveDown(0.4);
    printSummaryRow('Total Bill', formatInrAscii(receipt.totalAmount), true, '#18181B');
    printSummaryRow('Advance Paid', formatInrAscii(receipt.advanceAmount), false, '#16A34A');
    if (receipt.finalCollectedAmount > 0) {
      printSummaryRow(`Final Collected (${receipt.finalPaymentModeLabel})`, formatInrAscii(receipt.finalCollectedAmount), false, '#16A34A');
    }
    if (receipt.overpaidAmount > 0) {
      printSummaryRow('Credit / Overpayment Recorded', formatInrAscii(receipt.overpaidAmount), false, '#2563EB');
    }
    printSummaryRow(
      'Remaining Payable',
      formatInrAscii(receipt.remainingAmount),
      true,
      receipt.remainingAmount > 0 ? '#DC2626' : '#16A34A'
    );

    if (receipt.refundStatus && receipt.refundStatus !== 'not_required') {
      doc.moveDown(0.4);
      printSummaryRow(
        `Refund Status (${receipt.refundStatus.replace(/_/g, ' ')})`,
        formatInrAscii(receipt.refundAmount),
        false,
        '#B45309'
      );
    }

    doc.moveDown(1);
    doc.font('Helvetica').fontSize(8.5).fillColor('#71717A').text(
      'Generated by ZeroWait Smart Dining Platform. Thank you for dining with us!',
      48,
      doc.y,
      { width: pageWidth, align: 'center' }
    );

    doc.end();
  });
}

