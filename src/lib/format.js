export function formatRupiah(amount) {
  const numeric = Number(amount) || 0;
  return `Rp ${numeric.toLocaleString("id-ID")}`;
}

export function parsePriceNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const cleaned = value.replace(/\D/g, "");
    return cleaned ? Number(cleaned) : 0;
  }
  return 0;
}

export function formatDateTime(isoString) {
  if (!isoString) return "-";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDateTimeWIB(isoString) {
  if (!isoString) return "-";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "-";
  const formatted = date
    .toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
    .replace(/(\d{2})\.(\d{2})$/, "$1:$2");
  return `${formatted} WIB`;
}

export function formatDate(dateString) {
  if (!dateString) return "-";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return dateString;
  return date.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export const ORDER_STATUS_META = {
  awaiting_store_confirmation: {
    label: "Menunggu Konfirmasi Toko",
    className: "bg-slate-100 text-slate-800 border border-slate-300",
  },
  pending_payment: {
    label: "Menunggu Pembayaran",
    className: "bg-amber-100 text-amber-800 border border-amber-200",
  },
  waiting_verification: {
    label: "Menunggu Verifikasi Admin",
    className: "bg-blue-100 text-blue-800 border border-blue-200",
  },
  paid: {
    label: "Pembayaran Lunas",
    className: "bg-emerald-100 text-emerald-800 border border-emerald-200",
  },
  processing: {
    label: "Sedang Diproses",
    className: "bg-indigo-100 text-indigo-800 border border-indigo-200",
  },
  shipped: {
    label: "Dalam Pengiriman",
    className: "bg-purple-100 text-purple-800 border border-purple-200",
  },
  completed: {
    label: "Selesai",
    className: "bg-green-100 text-green-800 border border-green-200",
  },
  cancelled: {
    label: "Dibatalkan",
    className: "bg-red-100 text-red-800 border border-red-200",
  },
};

export const PAYMENT_STATUS_META = {
  not_ready: {
    label: "Menunggu Tagihan Final",
    className: "bg-slate-100 text-slate-700 border border-slate-300",
  },
  unpaid: {
    label: "Belum Dibayar",
    className: "bg-amber-100 text-amber-800 border border-amber-200",
  },
  overdue: {
    label: "Batas Pembayaran Terlewati",
    className: "bg-red-100 text-red-800 border border-red-200",
  },
  waiting_verification: {
    label: "Menunggu Verifikasi Admin",
    className: "bg-blue-100 text-blue-800 border border-blue-200",
  },
  verified: {
    label: "Terverifikasi",
    className: "bg-emerald-100 text-emerald-800 border border-emerald-200",
  },
  rejected: {
    label: "Bukti Ditolak",
    className: "bg-red-100 text-red-800 border border-red-200",
  },
};

export const VERIFICATION_STATUS_META = {
  pending: {
    label: "Menunggu Verifikasi Admin",
    className: "bg-blue-100 text-blue-800 border border-blue-200",
  },
  approved: {
    label: "Disetujui",
    className: "bg-emerald-100 text-emerald-800 border border-emerald-200",
  },
  rejected: {
    label: "Ditolak",
    className: "bg-red-100 text-red-800 border border-red-200",
  },
};

export function normalizeWhatsAppNumber(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  return digits;
}
