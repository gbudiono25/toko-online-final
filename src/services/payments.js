import { supabase, isSupabaseConfigured } from "../lib/supabase";

const PAYMENT_PROOFS_BUCKET = "payment-proofs";
const MAX_PROOF_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
];

function sanitizeFileName(rawName) {
  return String(rawName || "bukti-transfer")
    .replace(/[^\w.\-() ]+/g, "_")
    .slice(0, 120);
}

export async function uploadPaymentProof(file, orderNumber) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Layanan unggah bukti belum terhubung ke server.");
  }

  if (!file) {
    throw new Error("Bukti transfer wajib diunggah.");
  }

  if (!ALLOWED_MIME_TYPES.includes(file.type)) {
    throw new Error("Format file harus JPG, PNG, WebP, atau PDF.");
  }

  if (file.size > MAX_PROOF_SIZE_BYTES) {
    throw new Error("Ukuran file maksimal 5 MB.");
  }

  const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
  const safeOrder = String(orderNumber || "order").replace(/[^a-zA-Z0-9-_]/g, "");
  const uniqueToken =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 10);
  const filePath = `orders/${safeOrder}/${Date.now()}-${uniqueToken}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(PAYMENT_PROOFS_BUCKET)
    .upload(filePath, file, {
      cacheControl: "3600",
      upsert: false,
    });

  if (uploadError) {
    console.error("[ProMarket] Upload bukti transfer gagal:", uploadError);
    throw new Error("Gagal mengunggah file bukti transfer. Silakan coba lagi.");
  }

  return {
    path: filePath,
    fileName: sanitizeFileName(file.name),
  };
}

export async function submitPaymentConfirmation({
  orderNumber,
  accessToken,
  bankAccountId,
  senderBankName,
  senderAccountName,
  transferAmount,
  transferDate,
  proofImagePath,
  proofFileName,
  customerNote,
}) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Konfigurasi Supabase belum aktif.");
  }

  const rpcPayload = {
    p_order_number: orderNumber,
    p_access_token: accessToken,
    p_sender_bank_name: senderBankName || "Transfer Bank",
    p_sender_account_name: senderAccountName,
    p_transfer_amount: Number(transferAmount),
    p_transfer_date: transferDate,
    p_proof_image_path: proofImagePath,
    p_proof_image_url: null,
    p_customer_note: customerNote || null,
    p_bank_account_id: bankAccountId || null,
    p_proof_file_name: proofFileName || null,
  };

  const { data, error } = await supabase.rpc(
    "submit_payment_confirmation",
    rpcPayload
  );

  if (error) {
    console.error("[ProMarket] submit_payment_confirmation RPC gagal:", error);
    const msg = String(error?.message || "");
    if (msg.includes("p_proof_file_name")) {
      throw new Error(
        "Skema/RPC Supabase v2 belum diterapkan. Jalankan supabase-v2-transactions-stock-email.sql terlebih dahulu."
      );
    }
    throw error;
  }
  return data;
}

/**
 * Menghasilkan Signed URL berbatas waktu (5 menit) khusus admin terautentikasi
 * untuk melihat bukti transfer pada bucket private payment-proofs.
 */
export async function getPaymentProofSignedUrl(proofPath, expiresInSeconds = 300) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");
  if (!proofPath) throw new Error("Path bukti transfer tidak tersedia.");

  const { data, error } = await supabase.storage
    .from(PAYMENT_PROOFS_BUCKET)
    .createSignedUrl(proofPath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    console.error("[ProMarket] createSignedUrl gagal:", error);
    throw new Error(
      "Gagal membuka bukti transfer secara aman. Pastikan Anda login sebagai admin."
    );
  }
  return data.signedUrl;
}

/**
 * Mengunduh file bukti transfer asli secara aman khusus admin.
 */
export async function downloadPaymentProof(proofPath, downloadFileName) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");
  if (!proofPath) throw new Error("Path bukti transfer tidak tersedia.");

  const { data: blob, error } = await supabase.storage
    .from(PAYMENT_PROOFS_BUCKET)
    .download(proofPath);

  if (error || !blob) {
    console.error("[ProMarket] download bukti transfer gagal:", error);
    throw new Error("Gagal mengunduh file bukti transfer.");
  }

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download =
    downloadFileName || proofPath.split("/").pop() || "bukti-pembayaran";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export async function fetchAdminPaymentConfirmations({ status = "all" } = {}) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const selectClause =
    "*, bank_accounts(id, bank_name, account_number, account_holder), orders(id, order_number, customer_name, customer_phone, customer_email, shipping_address, shipping_city, shipping_postal_code, shipping_method, subtotal, shipping_cost, service_fee, discount_amount, total_amount, order_status, payment_status, bank_name_snapshot, bank_account_number_snapshot, bank_account_holder_snapshot, bill_confirmed_at, created_at, payment_due_at, order_items(*))";

  let query = supabase
    .from("payment_confirmations")
    .select(selectClause)
    .order("created_at", { ascending: false });

  if (status && status !== "all") {
    query = query.eq("verification_status", status);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function fetchPendingPaymentCount() {
  if (!supabase) return 0;
  const { count, error } = await supabase
    .from("payment_confirmations")
    .select("id", { count: "exact", head: true })
    .eq("verification_status", "pending");

  if (error) return 0;
  return count || 0;
}

export async function verifyPaymentConfirmation({
  confirmationId,
  decision,
  adminNote,
}) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase.rpc("verify_payment_confirmation", {
    p_confirmation_id: confirmationId,
    p_decision: decision,
    p_admin_note: adminNote || null,
  });

  if (error) throw error;
  return data;
}
