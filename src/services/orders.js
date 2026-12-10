import { supabase, isSupabaseConfigured } from "../lib/supabase";

const RECENT_ORDERS_KEY = "promarket_recent_orders_v1";

export function getRecentOrders() {
  try {
    const raw = localStorage.getItem(RECENT_ORDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveRecentOrder(entry) {
  try {
    const existing = getRecentOrders().filter(
      (item) => item.orderNumber !== entry.orderNumber
    );
    const next = [entry, ...existing].slice(0, 20);
    localStorage.setItem(RECENT_ORDERS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function getSavedTokenForOrder(orderNumber) {
  const found = getRecentOrders().find((item) => item.orderNumber === orderNumber);
  return found?.accessToken || "";
}

function mapSchemaError(error, fallbackMessage) {
  const msg = String(error?.message || "");
  if (msg.includes("gen_random_bytes")) {
    return new Error(
      "Sistem pemesanan sedang dalam perbaikan konfigurasi database. Silakan coba beberapa saat lagi atau hubungi admin toko."
    );
  }
  if (
    msg.includes("Rekening bank tujuan tidak valid") ||
    msg.includes("Could not find the function public.confirm_order_bill") ||
    msg.includes("Could not find the function public.extend_payment_deadline") ||
    msg.includes("bill_confirmed_at") ||
    msg.includes("awaiting_store_confirmation")
  ) {
    return new Error(
      "Sistem pemesanan belum sepenuhnya diperbarui di database. Silakan jalankan file migrasi SQL di Supabase SQL Editor terlebih dahulu."
    );
  }
  if (
    msg.includes("Keranjang belanja") ||
    msg.includes("wajib diisi") ||
    msg.includes("Akses ditolak") ||
    msg.includes("Tagihan") ||
    msg.includes("Batas waktu") ||
    msg.includes("Pesanan")
  ) {
    return new Error(msg);
  }
  return new Error(fallbackMessage);
}

export async function createOrder(payload) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Layanan pemesanan belum terhubung ke server.");
  }

  const { data, error } = await supabase.rpc("create_order", {
    p_payload: payload,
  });

  if (error) {
    console.error("[ProMarket] create_order RPC gagal:", error);
    throw mapSchemaError(
      error,
      "Pesanan belum dapat diproses saat ini. Silakan coba lagi beberapa saat."
    );
  }
  return data;
}

export async function fetchOrderByToken(orderNumber, accessToken) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Konfigurasi Supabase belum aktif.");
  }

  const { data, error } = await supabase.rpc("get_order_by_token", {
    p_order_number: orderNumber,
    p_access_token: accessToken || "",
  });

  if (error) throw error;
  return data;
}

export async function fetchAdminOrders({
  orderStatus = "all",
  paymentStatus = "all",
  search = "",
} = {}) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  let query = supabase
    .from("orders")
    .select("*, order_items(*), payment_confirmations(*)")
    .order("created_at", { ascending: false });

  if (orderStatus && orderStatus !== "all") {
    query = query.eq("order_status", orderStatus);
  }

  if (paymentStatus && paymentStatus !== "all") {
    query = query.eq("payment_status", paymentStatus);
  }

  if (search.trim()) {
    const keyword = search.trim();
    query = query.or(
      `order_number.ilike.%${keyword}%,customer_name.ilike.%${keyword}%,customer_phone.ilike.%${keyword}%`
    );
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function confirmAdminOrderBill(
  orderId,
  { shipping_cost, shipping_method, service_fee, admin_note }
) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase.rpc("confirm_order_bill", {
    p_order_id: orderId,
    p_shipping_cost: Math.max(0, Number(shipping_cost) || 0),
    p_shipping_method: shipping_method?.trim() || null,
    p_service_fee: Math.max(0, Number(service_fee) || 0),
    p_admin_note: admin_note?.trim() || null,
  });

  if (error) {
    throw mapSchemaError(error, "Gagal mengonfirmasi tagihan final pesanan.");
  }
  return data;
}

export async function extendAdminPaymentDeadline(orderId, { admin_note } = {}) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase.rpc("extend_payment_deadline", {
    p_order_id: orderId,
    p_admin_note: admin_note?.trim() || null,
  });

  if (error) {
    throw mapSchemaError(error, "Gagal memperpanjang batas pembayaran.");
  }
  return data;
}

export async function updateAdminOrderStatus(
  orderId,
  { order_status, tracking_number }
) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const updateBody = {
    order_status,
    tracking_number: tracking_number?.trim() || null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from("orders")
    .update(updateBody)
    .eq("id", orderId)
    .select("*, order_items(*), payment_confirmations(*)")
    .single();

  if (error) throw error;
  return data;
}
