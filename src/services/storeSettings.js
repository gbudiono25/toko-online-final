import { supabase, isSupabaseConfigured } from "../lib/supabase";

export const DEFAULT_STORE_SETTINGS = {
  id: 1,
  store_name: "ProMarket",
  store_tagline: "Solusi Belanja Profesional",
  whatsapp_number: "628123456789",
  contact_email: "cs@promarket.id",
  store_address: "Jakarta, Indonesia",
  default_service_fee: 2000,
  payment_deadline_hours: 24,
  payment_instructions:
    "Silakan transfer sesuai total tagihan ke rekening bank tujuan yang dipilih, lalu unggah bukti transfer Anda agar pesanan segera diverifikasi oleh admin.",
};

export async function fetchStoreSettings() {
  if (!isSupabaseConfigured || !supabase) {
    return DEFAULT_STORE_SETTINGS;
  }

  const { data, error } = await supabase
    .from("store_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();

  if (error || !data) {
    return DEFAULT_STORE_SETTINGS;
  }

  return { ...DEFAULT_STORE_SETTINGS, ...data };
}

export async function updateStoreSettings(payload) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const updateBody = {
    id: 1,
    store_name: payload.store_name?.trim() || "ProMarket",
    store_tagline: payload.store_tagline?.trim() || "",
    whatsapp_number: payload.whatsapp_number?.trim() || "628123456789",
    contact_email: payload.contact_email?.trim() || "",
    store_address: payload.store_address?.trim() || "",
    default_service_fee: Number(payload.default_service_fee) || 0,
    payment_deadline_hours: Math.max(1, Number(payload.payment_deadline_hours) || 24),
    payment_instructions: payload.payment_instructions?.trim() || "",
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from("store_settings")
    .upsert(updateBody, { onConflict: "id" })
    .select("*")
    .single();

  if (error) throw error;
  return data;
}

export async function fetchBankAccounts({ activeOnly = true } = {}) {
  if (!isSupabaseConfigured || !supabase) {
    return [];
  }

  let query = supabase
    .from("bank_accounts")
    .select("*")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  if (activeOnly) {
    query = query.eq("is_active", true);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function createBankAccount(payload) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase
    .from("bank_accounts")
    .insert({
      bank_name: payload.bank_name.trim(),
      account_number: payload.account_number.trim(),
      account_holder: payload.account_holder.trim(),
      branch_name: payload.branch_name?.trim() || null,
      is_active: payload.is_active ?? true,
      sort_order: Number(payload.sort_order) || 0,
    })
    .select("*")
    .single();

  if (error) throw error;
  return data;
}

export async function updateBankAccount(id, payload) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase
    .from("bank_accounts")
    .update({
      bank_name: payload.bank_name.trim(),
      account_number: payload.account_number.trim(),
      account_holder: payload.account_holder.trim(),
      branch_name: payload.branch_name?.trim() || null,
      is_active: Boolean(payload.is_active),
      sort_order: Number(payload.sort_order) || 0,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select("*")
    .single();

  if (error) throw error;
  return data;
}

export async function deleteBankAccount(id) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");
  const { error } = await supabase.from("bank_accounts").delete().eq("id", id);
  if (error) throw error;
}
