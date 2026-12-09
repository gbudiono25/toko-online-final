import { supabase, isSupabaseConfigured } from "../lib/supabase";

export async function fetchProducts() {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Konfigurasi Supabase (.env) belum diisi.");
  }

  const { data, error } = await supabase
    .from("products")
    .select("*, product_variants(id, name, sku, price, stock_quantity, is_active)")
    .order("created_at", { ascending: false });

  if (error) {
    // Fallback query jika relasi product_variants belum tersedia
    const fallbackRes = await supabase
      .from("products")
      .select("*")
      .order("created_at", { ascending: false });
    if (fallbackRes.error) {
      throw fallbackRes.error;
    }
    return fallbackRes.data;
  }

  return data;
}
