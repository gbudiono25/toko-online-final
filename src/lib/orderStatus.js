export const PAYMENT_DEADLINE_RULE_LABEL = "H+2 pkl. 23:59 WIB";

/**
 * Menghitung batas pembayaran H+2 pkl. 23:59:59 WIB (UTC+7 / Asia/Jakarta)
 * dari waktu referensi (baseDate).
 */
export function calculatePaymentDeadlineWIB(baseDate = new Date()) {
  const base = baseDate instanceof Date ? baseDate : new Date(baseDate);
  if (Number.isNaN(base.getTime())) return null;

  // Konversi waktu ke zona WIB (UTC+7, tidak ada DST di Indonesia)
  const wibOffsetMs = 7 * 60 * 60 * 1000;
  const wibDate = new Date(base.getTime() + wibOffsetMs);
  const year = wibDate.getUTCFullYear();
  const month = wibDate.getUTCMonth();
  const day = wibDate.getUTCDate() + 2;

  // 23:59:59 WIB == 16:59:59 UTC pada tanggal yang sama
  const dueUtcMs = Date.UTC(year, month, day, 23, 59, 59, 0) - wibOffsetMs;
  return new Date(dueUtcMs);
}

/**
 * Menentukan apakah tagihan final sudah dikonfirmasi oleh toko.
 * Pesanan baru yang masih berstatus 'awaiting_store_confirmation' atau belum memiliki
 * timestamp bill_confirmed_at dianggap belum siap dibayar.
 */
export function isBillConfirmed(order) {
  if (!order) return false;
  if (order.order_status === "awaiting_store_confirmation") return false;
  return Boolean(order.bill_confirmed_at);
}

/**
 * Memeriksa apakah sudah ada konfirmasi pembayaran yang sedang menunggu verifikasi
 * atau sudah disetujui.
 */
export function hasActiveOrApprovedConfirmation(confirmations = []) {
  return (confirmations || []).some(
    (c) =>
      c.verification_status === "pending" ||
      c.verification_status === "approved"
  );
}

/**
 * Memeriksa apakah batas waktu pembayaran (H+2 pkl. 23:59 WIB sejak bill_confirmed_at)
 * telah terlewati.
 *
 * Aturan penting:
 * - Tidak pernah menganggap terlambat jika tagihan belum dikonfirmasi.
 * - Tidak pernah menganggap terlambat jika pelanggan sudah mengirim bukti tepat waktu
 *   (status waiting_verification / verified / ada bukti pending atau approved).
 * - Tidak membatalkan atau mengubah pesanan secara otomatis.
 */
export function isPaymentOverdue(order, confirmations = [], now = new Date()) {
  if (!order) return false;
  if (!isBillConfirmed(order)) return false;
  if (!order.payment_due_at) return false;
  if (
    order.payment_status === "waiting_verification" ||
    order.payment_status === "verified"
  ) {
    return false;
  }
  if (
    order.order_status === "cancelled" ||
    order.order_status === "completed"
  ) {
    return false;
  }
  if (hasActiveOrApprovedConfirmation(confirmations)) {
    return false;
  }

  const dueTime = new Date(order.payment_due_at).getTime();
  if (Number.isNaN(dueTime)) return false;
  return now.getTime() > dueTime;
}

/**
 * Menentukan apakah tombol "Konfirmasi Pembayaran" boleh aktif bagi pelanggan.
 */
export function canCustomerSubmitPayment(
  order,
  confirmations = [],
  now = new Date()
) {
  if (!order) return false;
  if (!isBillConfirmed(order)) return false;
  if (order.order_status === "cancelled") return false;
  if (
    order.payment_status !== "unpaid" &&
    order.payment_status !== "rejected"
  ) {
    return false;
  }
  if (hasActiveOrApprovedConfirmation(confirmations)) return false;
  if (isPaymentOverdue(order, confirmations, now)) return false;
  return true;
}

/**
 * Menentukan apakah admin masih diperbolehkan menetapkan/mengubah tagihan final.
 * Tagihan terkunci bila bukti pembayaran sudah dikirim atau pembayaran sudah disetujui.
 */
export function canAdminEditBill(order, confirmations = []) {
  if (!order) return false;
  if (
    order.payment_status === "waiting_verification" ||
    order.payment_status === "verified"
  ) {
    return false;
  }
  if (
    order.order_status === "cancelled" ||
    order.order_status === "completed" ||
    order.order_status === "paid" ||
    order.order_status === "processing" ||
    order.order_status === "shipped"
  ) {
    return false;
  }
  if (hasActiveOrApprovedConfirmation(confirmations)) return false;
  return true;
}

/**
 * Menentukan apakah admin dapat memperpanjang batas pembayaran (H+2 pkl. 23:59 WIB).
 */
export function canAdminExtendDeadline(order, confirmations = []) {
  if (!order) return false;
  if (!isBillConfirmed(order)) return false;
  if (
    order.order_status === "cancelled" ||
    order.order_status === "completed"
  ) {
    return false;
  }
  if (
    order.payment_status === "verified" ||
    order.payment_status === "waiting_verification"
  ) {
    return false;
  }
  if (hasActiveOrApprovedConfirmation(confirmations)) return false;
  return true;
}

/**
 * Menghitung total tagihan final secara konsisten.
 */
export function computeFinalTotal({
  subtotal = 0,
  shippingCost = 0,
  serviceFee = 0,
  discountAmount = 0,
}) {
  const s = Number(subtotal) || 0;
  const ship = Math.max(0, Number(shippingCost) || 0);
  const fee = Math.max(0, Number(serviceFee) || 0);
  const disc = Math.max(0, Number(discountAmount) || 0);
  return Math.max(0, s + ship + fee - disc);
}

/**
 * Mengembalikan kunci status pembayaran yang ditampilkan ke pengguna.
 */
export function isExactPaymentAmount(transferAmount, finalTotal) {
  const paid = Number(transferAmount);
  const due = Number(finalTotal);
  if (!Number.isFinite(paid) || !Number.isFinite(due)) return false;
  if (paid <= 0 || due <= 0) return false;
  return paid === due;
}

export function getEffectivePaymentStatusKey(
  order,
  confirmations = [],
  now = new Date()
) {
  if (!order) return "unpaid";
  if (!isBillConfirmed(order)) return order.payment_status || "unpaid";
  if (isPaymentOverdue(order, confirmations, now)) return "overdue";
  return order.payment_status || "unpaid";
}
