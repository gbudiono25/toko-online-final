import { supabase, isSupabaseConfigured } from "../lib/supabase.js";

export function slugifyCategory(text) {
  return String(text || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function validateCategoryPayload(payload, existingCategories = [], editingId = null) {
  const name = String(payload?.name || "").trim();
  const slug = slugifyCategory(payload?.slug || name);

  if (!name) {
    return "Nama kategori wajib diisi.";
  }
  if (!slug) {
    return "Slug kategori tidak valid.";
  }

  const dupName = existingCategories.find(
    (c) =>
      c.id !== editingId &&
      String(c.name || "").trim().toLowerCase() === name.toLowerCase()
  );
  if (dupName) {
    return `Nama kategori "${name}" sudah digunakan.`;
  }

  const dupSlug = existingCategories.find(
    (c) =>
      c.id !== editingId &&
      String(c.slug || "").trim().toLowerCase() === slug.toLowerCase()
  );
  if (dupSlug) {
    return `Slug "${slug}" sudah digunakan oleh kategori lain.`;
  }

  return null;
}

export function canDeleteCategory(category) {
  return (Number(category?.product_count) || 0) === 0;
}

export async function fetchActiveCategories() {
  if (!isSupabaseConfigured || !supabase) return [];

  const { data, error } = await supabase
    .from("categories")
    .select("*")
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });

  if (error) {
    const fallback = await supabase
      .from("categories")
      .select("*")
      .order("name", { ascending: true });
    if (fallback.error) throw fallback.error;
    return fallback.data || [];
  }
  return data || [];
}

export async function fetchAdminCategories() {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase.rpc("fetch_admin_categories_with_stats");
  if (!error && Array.isArray(data)) {
    return data;
  }

  // Fallback jika migrasi v3 belum dijalankan
  const { data: rows, error: fallbackErr } = await supabase
    .from("categories")
    .select("*")
    .order("name", { ascending: true });

  if (fallbackErr) throw fallbackErr;
  return (rows || []).map((c) => ({
    ...c,
    is_active: c.is_active ?? true,
    sort_order: c.sort_order ?? 0,
    product_count: 0,
  }));
}

export async function createAdminCategory(payload) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const name = String(payload.name || "").trim();
  const slug = slugifyCategory(payload.slug || name);
  if (!name || !slug) {
    throw new Error("Nama dan slug kategori wajib diisi.");
  }

  const { data, error } = await supabase
    .from("categories")
    .insert({
      name,
      slug,
      description: payload.description?.trim() || null,
      is_active: payload.is_active ?? true,
      sort_order: Number(payload.sort_order) || 0,
    })
    .select("*")
    .single();

  if (error) {
    if (String(error.message || "").toLowerCase().includes("duplicate")) {
      throw new Error("Nama atau slug kategori sudah digunakan.");
    }
    throw error;
  }
  return data;
}

export async function updateAdminCategory(id, payload) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const name = String(payload.name || "").trim();
  const slug = slugifyCategory(payload.slug || name);
  if (!name || !slug) {
    throw new Error("Nama dan slug kategori wajib diisi.");
  }

  const { data, error } = await supabase
    .from("categories")
    .update({
      name,
      slug,
      description: payload.description?.trim() || null,
      is_active: Boolean(payload.is_active),
      sort_order: Number(payload.sort_order) || 0,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select("*")
    .single();

  if (error) {
    if (String(error.message || "").toLowerCase().includes("duplicate")) {
      throw new Error("Nama atau slug kategori sudah digunakan.");
    }
    throw error;
  }
  return data;
}

export async function toggleAdminCategoryActive(id, nextActive) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase
    .from("categories")
    .update({
      is_active: Boolean(nextActive),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select("*")
    .single();

  if (error) {
    if (String(error.message || "").includes("is_active")) {
      throw new Error(
        "Kolom is_active pada categories belum tersedia. Jalankan supabase-v3-products-categories.sql di Supabase SQL Editor terlebih dahulu."
      );
    }
    throw error;
  }
  return data;
}

export async function deleteAdminCategory(id) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase.rpc("delete_admin_category", {
    p_category_id: id,
  });

  if (error) {
    const msg = String(error.message || "");
    if (msg.includes("Could not find the function public.delete_admin_category")) {
      throw new Error(
        "Fungsi delete_admin_category belum tersedia. Jalankan supabase-v3-products-categories.sql di Supabase SQL Editor terlebih dahulu."
      );
    }
    throw error;
  }
  return data;
}
