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
    msg.includes("Could not find the function public.confirm_order_bill") ||
    msg.includes("Could not find the function public.update_order_fulfillment") ||
    msg.includes("Could not find the function public.extend_payment_deadline") ||
    msg.includes("p_delivery_vehicle_info") ||
    msg.includes("p_revision_reason")
  ) {
    return new Error(
      "Skema/RPC Supabase v2 belum diterapkan. Jalankan file supabase-v2-transactions-stock-email.sql di Supabase SQL Editor terlebih dahulu."
    );
  }
  if (
    msg.includes("Keranjang belanja") ||
    msg.includes("wajib diisi") ||
    msg.includes("Alamat email") ||
    msg.includes("Akses ditolak") ||
    msg.includes("Tagihan") ||
    msg.includes("Stok tidak mencukupi") ||
    msg.includes("Batas waktu") ||
    msg.includes("Pesanan") ||
    msg.includes("Alasan koreksi")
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
    throw new Error("Layanan pemesanan belum terhubung ke server.");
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

  const buildQuery = (selectClause) => {
    let q = supabase
      .from("orders")
      .select(selectClause)
      .order("created_at", { ascending: false });

    if (orderStatus && orderStatus !== "all") {
      q = q.eq("order_status", orderStatus);
    }
    if (paymentStatus && paymentStatus !== "all") {
      q = q.eq("payment_status", paymentStatus);
    }
    if (search.trim()) {
      const keyword = search.trim();
      q = q.or(
        `order_number.ilike.%${keyword}%,customer_name.ilike.%${keyword}%,customer_phone.ilike.%${keyword}%,customer_email.ilike.%${keyword}%`
      );
    }
    return q;
  };

  const { data, error } = await buildQuery(
    "*, order_items(*), payment_confirmations(*), order_bill_revisions(*)"
  );

  if (error) {
    // Fallback bila tabel order_bill_revisions belum dimigrasi
    const fallbackRes = await buildQuery(
      "*, order_items(*), payment_confirmations(*)"
    );
    if (fallbackRes.error) throw fallbackRes.error;
    return fallbackRes.data || [];
  }
  return data || [];
}

export async function confirmAdminOrderBill(
  orderId,
  {
    shipping_cost,
    shipping_method,
    service_fee,
    admin_note,
    tracking_number,
    delivery_vehicle_info,
    delivery_schedule_note,
    revision_reason,
  }
) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase.rpc("confirm_order_bill", {
    p_order_id: orderId,
    p_shipping_cost: Math.max(0, Number(shipping_cost) || 0),
    p_shipping_method: shipping_method?.trim() || null,
    p_service_fee: Math.max(0, Number(service_fee) || 0),
    p_admin_note: admin_note?.trim() || null,
    p_tracking_number: tracking_number?.trim() || null,
    p_delivery_vehicle_info: delivery_vehicle_info?.trim() || null,
    p_delivery_schedule_note: delivery_schedule_note?.trim() || null,
    p_revision_reason: revision_reason?.trim() || null,
  });

  if (error) {
    console.error("[ProMarket] confirm_order_bill RPC gagal:", error);
    throw mapSchemaError(error, "Gagal mengonfirmasi pesanan & tagihan final.");
  }
  return data;
}

export async function extendAdminPaymentDeadline(
  orderId,
  { admin_note } = {}
) {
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

export async function updateAdminOrderFulfillment(
  orderId,
  {
    order_status,
    tracking_number,
    delivery_vehicle_info,
    delivery_schedule_note,
  }
) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase.rpc("update_order_fulfillment", {
    p_order_id: orderId,
    p_order_status: order_status,
    p_tracking_number: tracking_number?.trim() || null,
    p_delivery_vehicle_info: delivery_vehicle_info?.trim() || null,
    p_delivery_schedule_note: delivery_schedule_note?.trim() || null,
  });

  if (error) {
    // Fallback langsung ke tabel orders jika RPC v2 belum dimigrasi
    if (String(error?.message || "").includes("update_order_fulfillment")) {
      const fallback = await supabase
        .from("orders")
        .update({
          order_status,
          tracking_number: tracking_number?.trim() || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", orderId)
        .select("*")
        .single();
      if (fallback.error) throw fallback.error;
      return fallback.data;
    }
    throw mapSchemaError(error, "Gagal memperbarui status pengiriman.");
  }
  return data;
}

export async function releaseExpiredStockReservations() {
  if (!supabase) return 0;
  const { data, error } = await supabase.rpc(
    "release_expired_stock_reservations"
  );
  if (error) return 0;
  return Number(data) || 0;
}
