import { supabase, isSupabaseConfigured } from "../lib/supabase";

const PAYMENT_PROOFS_BUCKET = "payment-proofs";
const MAX_PROOF_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
];

export async function uploadPaymentProof(file, orderNumber) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Konfigurasi Supabase belum aktif.");
  }

  if (!file) {
    throw new Error("Pilih file bukti transfer terlebih dahulu.");
  }

  if (!ALLOWED_MIME_TYPES.includes(file.type)) {
    throw new Error("Format file harus JPG, PNG, WebP, atau PDF.");
  }

  if (file.size > MAX_PROOF_SIZE_BYTES) {
    throw new Error("Ukuran file maksimal 5 MB.");
  }

  const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
  const safeOrder = String(orderNumber || "order").replace(/[^a-zA-Z0-9-_]/g, "");
  const filePath = `orders/${safeOrder}/${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(PAYMENT_PROOFS_BUCKET)
    .upload(filePath, file, {
      cacheControl: "3600",
      upsert: false,
    });

  if (uploadError) throw uploadError;

  const { data: publicData } = supabase.storage
    .from(PAYMENT_PROOFS_BUCKET)
    .getPublicUrl(filePath);

  return {
    path: filePath,
    publicUrl: publicData?.publicUrl || "",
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
  proofImageUrl,
  customerNote,
}) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Konfigurasi Supabase belum aktif.");
  }

  const rpcPayload = {
    p_order_number: orderNumber,
    p_access_token: accessToken,
    p_sender_bank_name: senderBankName,
    p_sender_account_name: senderAccountName,
    p_transfer_amount: Number(transferAmount),
    p_transfer_date: transferDate,
    p_proof_image_path: proofImagePath || null,
    p_proof_image_url: proofImageUrl || null,
    p_customer_note: customerNote || null,
  };

  if (bankAccountId) {
    rpcPayload.p_bank_account_id = bankAccountId;
  }

  const { data, error } = await supabase.rpc(
    "submit_payment_confirmation",
    rpcPayload
  );

  if (error) {
    const msg = String(error?.message || "");
    if (msg.includes("p_bank_account_id")) {
      throw new Error(
        "Fungsi submit_payment_confirmation di Supabase perlu diperbarui melalui migrasi SQL sebelum mengirim pilihan rekening tujuan."
      );
    }
    throw error;
  }
  return data;
}

export async function fetchAdminPaymentConfirmations({ status = "all" } = {}) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  let query = supabase
    .from("payment_confirmations")
    .select(
      "*, bank_accounts(id, bank_name, account_number, account_holder), orders(id, order_number, customer_name, customer_phone, customer_email, subtotal, shipping_cost, service_fee, discount_amount, total_amount, order_status, payment_status, bank_name_snapshot, bank_account_number_snapshot, bank_account_holder_snapshot, bill_confirmed_at, created_at, payment_due_at)"
    )
    .order("created_at", { ascending: false });

  if (status && status !== "all") {
    query = query.eq("verification_status", status);
  }

  const { data, error } = await query;
  if (error) {
    // Fallback query jika kolom bill_confirmed_at belum dimigrasi
    const fallbackQuery = supabase
      .from("payment_confirmations")
      .select(
        "*, bank_accounts(id, bank_name, account_number, account_holder), orders(id, order_number, customer_name, customer_phone, customer_email, subtotal, shipping_cost, service_fee, discount_amount, total_amount, order_status, payment_status, bank_name_snapshot, bank_account_number_snapshot, bank_account_holder_snapshot, created_at, payment_due_at)"
      )
      .order("created_at", { ascending: false });
    const finalQuery =
      status && status !== "all"
        ? fallbackQuery.eq("verification_status", status)
        : fallbackQuery;
    const fallbackRes = await finalQuery;
    if (fallbackRes.error) throw fallbackRes.error;
    return fallbackRes.data || [];
  }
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
