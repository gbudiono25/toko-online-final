import { supabase, isSupabaseConfigured } from "../lib/supabase";

export async function fetchProducts() {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Konfigurasi Supabase (.env) belum diisi.");
  }

  const { data, error } = await supabase
    .from("products")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

  return data;
}
