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

export async function createOrder(payload) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Konfigurasi Supabase belum aktif.");
  }

  const { data, error } = await supabase.rpc("create_order", {
    p_payload: payload,
  });

  if (error) throw error;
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

export async function fetchAdminOrders({ orderStatus = "all", paymentStatus = "all", search = "" } = {}) {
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

export async function updateAdminOrderStatus(orderId, { order_status, tracking_number }) {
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
