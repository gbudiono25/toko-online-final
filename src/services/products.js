import { supabase, isSupabaseConfigured } from "../lib/supabase.js";

const PRODUCT_IMAGES_BUCKET = "product-images";
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export const PRODUCT_UNIT_OPTIONS = [
  "pcs",
  "unit",
  "box",
  "pack",
  "set",
  "kg",
  "gram",
  "liter",
  "lusin",
];

/**
 * Validasi payload produk di sisi klien (selaras dengan validasi database RPC).
 */
export function validateProductPayload(
  payload,
  existingProducts = [],
  editingId = null
) {
  const sku = String(payload?.sku || "").trim();
  const name = String(payload?.name || "").trim();
  const regularPrice = Number(payload?.regular_price);
  const rawPromo =
    payload?.promo_price === "" || payload?.promo_price == null
      ? null
      : Number(payload.promo_price);
  const stockQty = Number(payload?.stock_quantity);

  if (!sku) return "SKU produk wajib diisi.";
  if (!name) return "Nama produk wajib diisi.";
  if (!payload?.category_id && !String(payload?.category || "").trim()) {
    return "Kategori produk wajib dipilih.";
  }
  if (!Number.isFinite(regularPrice) || regularPrice <= 0) {
    return "Harga normal harus lebih dari Rp 0.";
  }
  if (rawPromo !== null) {
    if (!Number.isFinite(rawPromo) || rawPromo <= 0) {
      return "Harga promo harus lebih dari Rp 0 (atau kosongkan jika tidak promo).";
    }
    if (rawPromo >= regularPrice) {
      return "Harga promo harus lebih rendah daripada harga normal.";
    }
  }
  if (!Number.isInteger(stockQty) || stockQty < 0) {
    return "Stok harus berupa bilangan bulat minimal 0.";
  }

  const duplicateSku = existingProducts.find(
    (p) =>
      p.id !== editingId &&
      String(p.sku || "").trim().toLowerCase() === sku.toLowerCase()
  );
  if (duplicateSku) {
    return `SKU "${sku}" sudah digunakan oleh produk "${duplicateSku.name}". Gunakan SKU yang unik.`;
  }

  return null;
}

export function canDeleteProductPermanently(product) {
  return (Number(product?.transaction_count) || 0) === 0;
}

/**
 * Katalog Konsumen Publik — hanya mengambil produk AKTIF (is_active = true).
 */
export async function fetchProducts() {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Konfigurasi Supabase (.env) belum diisi.");
  }

  const { data, error } = await supabase
    .from("products")
    .select(
      "*, product_variants(id, name, sku, price, stock_quantity, is_active)"
    )
    .eq("is_active", true)
    .order("is_featured", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    // Fallback kompatibel bila kolom is_active / is_featured belum dimigrasi
    const fallbackRes = await supabase
      .from("products")
      .select(
        "*, product_variants(id, name, sku, price, stock_quantity, is_active)"
      )
      .order("created_at", { ascending: false });
    if (fallbackRes.error) {
      const plainRes = await supabase
        .from("products")
        .select("*")
        .order("created_at", { ascending: false });
      if (plainRes.error) throw plainRes.error;
      return (plainRes.data || []).filter((p) => p.is_active !== false);
    }
    return (fallbackRes.data || []).filter((p) => p.is_active !== false);
  }

  return data || [];
}

/**
 * Manajemen Produk Admin — menampilkan semua produk (aktif & nonaktif) + statistik transaksi.
 */
export async function fetchAdminProducts() {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase.rpc("fetch_admin_products_with_stats");
  if (!error && Array.isArray(data)) {
    return data;
  }

  // Fallback jika migrasi v3 belum dijalankan
  const { data: rows, error: fallbackErr } = await supabase
    .from("products")
    .select("*, product_variants(id, sku, stock_quantity, reserved_quantity)")
    .order("created_at", { ascending: false });

  if (fallbackErr) throw fallbackErr;

  return (rows || []).map((p) => {
    const firstVar = Array.isArray(p.product_variants)
      ? p.product_variants[0]
      : null;
    const regularPrice =
      Number(p.regular_price) ||
      (p.old_price && Number(p.old_price) > Number(p.price)
        ? Number(p.old_price)
        : Number(p.price) || 0);
    const promoPrice =
      p.promo_price != null
        ? Number(p.promo_price)
        : p.old_price && Number(p.old_price) > Number(p.price)
          ? Number(p.price)
          : null;

    return {
      ...p,
      sku: p.sku || firstVar?.sku || "",
      regular_price: regularPrice,
      promo_price: promoPrice,
      unit: p.unit || "pcs",
      stock_quantity:
        p.stock_quantity != null
          ? Number(p.stock_quantity)
          : Number(firstVar?.stock_quantity || 0),
      reserved_quantity: Number(firstVar?.reserved_quantity || 0),
      is_active: p.is_active ?? true,
      is_featured: p.is_featured ?? false,
      category_name: p.category || "-",
      transaction_count: 0,
    };
  });
}

export async function fetchProductStockMovements(productId) {
  if (!supabase || !productId) return [];

  const { data, error } = await supabase
    .from("stock_movements")
    .select("*")
    .eq("product_id", productId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) return [];
  return data || [];
}

export async function uploadProductImage(file, skuHint = "product") {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");
  if (!file) throw new Error("Pilih file gambar produk terlebih dahulu.");

  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    throw new Error("Format foto produk harus JPG, PNG, atau WebP.");
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw new Error("Ukuran foto produk maksimal 5 MB.");
  }

  const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
  const safePrefix = String(skuHint || "product")
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, "")
    .slice(0, 32);
  const uniqueId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 10)
      : Math.random().toString(36).slice(2, 10);
  const filePath = `products/${safePrefix || "item"}-${Date.now()}-${uniqueId}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .upload(filePath, file, {
      cacheControl: "3600",
      upsert: false,
    });

  if (uploadError) {
    console.error("[Products] Upload foto gagal:", uploadError);
    throw new Error(
      "Gagal mengunggah foto produk. Pastikan migrasi supabase-v3-products-categories.sql (bucket product-images) sudah dijalankan."
    );
  }

  const { data: publicData } = supabase.storage
    .from(PRODUCT_IMAGES_BUCKET)
    .getPublicUrl(filePath);

  return {
    path: filePath,
    publicUrl: publicData?.publicUrl || "",
  };
}

export async function deleteProductImage(imagePath) {
  if (!supabase || !imagePath) return;
  try {
    await supabase.storage.from(PRODUCT_IMAGES_BUCKET).remove([imagePath]);
  } catch {
    // Non-blocking cleanup
  }
}

export async function saveAdminProduct(payload) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase.rpc("save_admin_product", {
    p_payload: payload,
  });

  if (error) {
    const msg = String(error.message || "");
    if (msg.includes("Could not find the function public.save_admin_product")) {
      throw new Error(
        "Fungsi save_admin_product belum tersedia di database. Jalankan file supabase-v3-products-categories.sql di Supabase SQL Editor terlebih dahulu."
      );
    }
    throw error;
  }
  return data;
}

export async function toggleAdminProductActive(productId, nextActive) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase
    .from("products")
    .update({
      is_active: Boolean(nextActive),
      updated_at: new Date().toISOString(),
    })
    .eq("id", productId)
    .select("*")
    .single();

  if (error) {
    if (String(error.message || "").includes("is_active")) {
      throw new Error(
        "Kolom is_active belum tersedia. Jalankan supabase-v3-products-categories.sql di Supabase SQL Editor terlebih dahulu."
      );
    }
    throw error;
  }

  // Sinkronisasi status varian default (non-blocking)
  await supabase
    .from("product_variants")
    .update({
      is_active: Boolean(nextActive),
      updated_at: new Date().toISOString(),
    })
    .eq("product_id", productId);

  return data;
}

export async function toggleAdminProductFeatured(productId, nextFeatured) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase
    .from("products")
    .update({
      is_featured: Boolean(nextFeatured),
      updated_at: new Date().toISOString(),
    })
    .eq("id", productId)
    .select("*")
    .single();

  if (error) {
    if (String(error.message || "").includes("is_featured")) {
      throw new Error(
        "Kolom is_featured belum tersedia. Jalankan supabase-v3-products-categories.sql di Supabase SQL Editor terlebih dahulu."
      );
    }
    throw error;
  }
  return data;
}

export async function deleteAdminProduct(productId) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum aktif.");

  const { data, error } = await supabase.rpc("delete_admin_product", {
    p_product_id: productId,
  });

  if (error) {
    const msg = String(error.message || "");
    if (msg.includes("Could not find the function public.delete_admin_product")) {
      throw new Error(
        "Fungsi delete_admin_product belum tersedia. Jalankan supabase-v3-products-categories.sql di Supabase SQL Editor terlebih dahulu."
      );
    }
    throw error;
  }

  if (data?.image_path) {
    await deleteProductImage(data.image_path);
  }
  return data;
}
