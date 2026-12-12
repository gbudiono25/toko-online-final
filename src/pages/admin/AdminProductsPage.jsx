import { useEffect, useState, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import MaterialIcon from "../../components/MaterialIcon";
import {
  fetchAdminProducts,
  fetchProductStockMovements,
  saveAdminProduct,
  toggleAdminProductActive,
  toggleAdminProductFeatured,
  deleteAdminProduct,
  uploadProductImage,
  deleteProductImage,
  validateProductPayload,
  canDeleteProductPermanently,
  PRODUCT_UNIT_OPTIONS,
} from "../../services/products";
import { fetchAdminCategories } from "../../services/categories";
import { formatRupiah, formatDateTimeWIB } from "../../lib/format";

const EMPTY_PRODUCT_FORM = {
  id: null,
  sku: "",
  name: "",
  category_id: "",
  category: "",
  description: "",
  regular_price: "",
  promo_price: "",
  unit: "pcs",
  stock_quantity: "0",
  is_active: true,
  is_featured: false,
  image_url: "",
  image_path: "",
  stock_movement_type: "manual_adjustment",
  stock_note: "",
};

const MOVEMENT_LABELS = {
  initial: { label: "Stok Awal", className: "bg-blue-100 text-blue-800" },
  restock: { label: "Restock", className: "bg-emerald-100 text-emerald-800" },
  manual_adjustment: {
    label: "Penyesuaian Admin",
    className: "bg-amber-100 text-amber-800",
  },
  order_reserved: {
    label: "Reservasi Pesanan",
    className: "bg-indigo-100 text-indigo-800",
  },
  order_sold: { label: "Terjual", className: "bg-purple-100 text-purple-800" },
  order_released: {
    label: "Lepas Reservasi",
    className: "bg-slate-100 text-slate-800",
  },
};

export default function AdminProductsPage() {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [feedback, setFeedback] = useState(null);

  // Filter & Search
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [featuredFilter, setFeaturedFilter] = useState("all");

  // Modal Tambah / Edit
  const [showFormModal, setShowFormModal] = useState(false);
  const [form, setForm] = useState(EMPTY_PRODUCT_FORM);
  const [initialEditStock, setInitialEditStock] = useState(0);
  const [originalImagePath, setOriginalImagePath] = useState("");
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  // Modal Detail + Stock History
  const [detailProduct, setDetailProduct] = useState(null);
  const [stockHistory, setStockHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [busyId, setBusyId] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [prodsData, catsData] = await Promise.all([
        fetchAdminProducts(),
        fetchAdminCategories().catch(() => []),
      ]);
      setProducts(prodsData);
      setCategories(catsData);
    } catch (err) {
      setError(err?.message || "Gagal memuat data produk.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    return () => {
      if (photoPreview && photoPreview.startsWith("blob:")) {
        URL.revokeObjectURL(photoPreview);
      }
    };
  }, [photoPreview]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (q) {
        const matchName = String(p.name || "").toLowerCase().includes(q);
        const matchSku = String(p.sku || "").toLowerCase().includes(q);
        if (!matchName && !matchSku) return false;
      }
      if (categoryFilter !== "all") {
        const matchById = p.category_id === categoryFilter;
        const selectedCat = categories.find((c) => c.id === categoryFilter);
        const matchByName =
          selectedCat &&
          String(p.category_name || p.category || "").toLowerCase() ===
            String(selectedCat.name || "").toLowerCase();
        if (!matchById && !matchByName) return false;
      }
      if (statusFilter === "active" && !p.is_active) return false;
      if (statusFilter === "inactive" && p.is_active) return false;
      if (featuredFilter === "featured" && !p.is_featured) return false;
      return true;
    });
  }, [products, categories, search, categoryFilter, statusFilter, featuredFilter]);

  const kpis = useMemo(() => {
    const total = products.length;
    const active = products.filter((p) => p.is_active).length;
    const inactive = total - active;
    const featured = products.filter((p) => p.is_featured).length;
    const lowStock = products.filter(
      (p) => p.is_active && Number(p.stock_quantity || 0) <= 5
    ).length;
    return { total, active, inactive, featured, lowStock };
  }, [products]);

  const openCreateModal = () => {
    const firstActiveCat =
      categories.find((c) => c.is_active) || categories[0] || null;
    setForm({
      ...EMPTY_PRODUCT_FORM,
      category_id: firstActiveCat?.id || "",
      category: firstActiveCat?.name || "",
    });
    setInitialEditStock(0);
    setOriginalImagePath("");
    setPhotoFile(null);
    if (photoPreview && photoPreview.startsWith("blob:")) {
      URL.revokeObjectURL(photoPreview);
    }
    setPhotoPreview("");
    setFormError(null);
    setShowFormModal(true);
  };

  const openEditModal = (product) => {
    const regularPrice =
      Number(product.regular_price) ||
      (product.old_price && Number(product.old_price) > Number(product.price)
        ? Number(product.old_price)
        : Number(product.price) || 0);
    const promoPrice =
      product.promo_price != null && Number(product.promo_price) > 0
        ? String(product.promo_price)
        : product.old_price && Number(product.old_price) > Number(product.price)
          ? String(product.price)
          : "";
    const matchedCat =
      categories.find((c) => c.id === product.category_id) ||
      categories.find(
        (c) =>
          String(c.name || "").toLowerCase() ===
          String(product.category_name || product.category || "").toLowerCase()
      );

    setForm({
      id: product.id,
      sku: product.sku || "",
      name: product.name || "",
      category_id: matchedCat?.id || product.category_id || "",
      category: matchedCat?.name || product.category_name || product.category || "",
      description: product.description || "",
      regular_price: String(regularPrice),
      promo_price: promoPrice,
      unit: product.unit || "pcs",
      stock_quantity: String(Number(product.stock_quantity) || 0),
      is_active: product.is_active !== false,
      is_featured: Boolean(product.is_featured),
      image_url: product.image_url || "",
      image_path: product.image_path || "",
      stock_movement_type: "manual_adjustment",
      stock_note: "",
    });
    setInitialEditStock(Number(product.stock_quantity) || 0);
    setOriginalImagePath(product.image_path || "");
    setPhotoFile(null);
    if (photoPreview && photoPreview.startsWith("blob:")) {
      URL.revokeObjectURL(photoPreview);
    }
    setPhotoPreview(product.image_url || "");
    setFormError(null);
    setShowFormModal(true);
  };

  const openDetailModal = async (product) => {
    setDetailProduct(product);
    setStockHistory([]);
    setLoadingHistory(true);
    try {
      const history = await fetchProductStockMovements(product.id);
      setStockHistory(history);
    } finally {
      setLoadingHistory(false);
    }
  };

  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    if (photoPreview && photoPreview.startsWith("blob:")) {
      URL.revokeObjectURL(photoPreview);
    }
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
    setFormError(null);
  };

  const handleRemovePhoto = () => {
    if (photoPreview && photoPreview.startsWith("blob:")) {
      URL.revokeObjectURL(photoPreview);
    }
    setPhotoFile(null);
    setPhotoPreview("");
    setForm((prev) => ({ ...prev, image_url: "", image_path: "" }));
  };

  const handleSaveProduct = async (e) => {
    e.preventDefault();
    setFormError(null);

    const validationError = validateProductPayload(form, products, form.id);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setSaving(true);
    try {
      let nextImageUrl = form.image_url?.trim() || "";
      let nextImagePath = form.image_path || "";

      if (photoFile) {
        const uploaded = await uploadProductImage(
          photoFile,
          form.sku || form.name
        );
        nextImageUrl = uploaded.publicUrl;
        nextImagePath = uploaded.path;
      }

      const selectedCat = categories.find((c) => c.id === form.category_id);

      await saveAdminProduct({
        id: form.id || null,
        sku: form.sku.trim(),
        name: form.name.trim(),
        category_id: form.category_id || null,
        category: selectedCat?.name || form.category || "",
        description: form.description.trim(),
        regular_price: Number(form.regular_price),
        promo_price:
          form.promo_price === "" || form.promo_price == null
            ? null
            : Number(form.promo_price),
        unit: form.unit.trim() || "pcs",
        stock_quantity: Number(form.stock_quantity),
        is_active: Boolean(form.is_active),
        is_featured: Boolean(form.is_featured),
        image_url: nextImageUrl || null,
        image_path: nextImagePath || null,
        alt_text: form.name.trim(),
        stock_movement_type: form.stock_movement_type,
        stock_note: form.stock_note.trim() || null,
      });

      // Hapus file foto lama di Storage jika diganti atau dihapus
      if (originalImagePath && originalImagePath !== nextImagePath) {
        await deleteProductImage(originalImagePath);
      }

      setShowFormModal(false);
      setFeedback({
        type: "success",
        text: form.id
          ? `Produk "${form.name.trim()}" berhasil diperbarui.`
          : `Produk baru "${form.name.trim()}" berhasil ditambahkan.`,
      });
      await loadData();
    } catch (err) {
      setFormError(err?.message || "Gagal menyimpan data produk.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (product) => {
    const nextState = !product.is_active;
    const actionLabel = nextState ? "aktifkan" : "nonaktifkan";
    if (!nextState) {
      const ok = window.confirm(
        `Nonaktifkan produk "${product.name}"? Produk nonaktif tidak akan muncul di katalog konsumen, namun riwayat transaksinya tetap aman.`
      );
      if (!ok) return;
    }

    setBusyId(product.id);
    setFeedback(null);
    try {
      await toggleAdminProductActive(product.id, nextState);
      setFeedback({
        type: "success",
        text: `Produk "${product.name}" berhasil di${actionLabel}.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err?.message || `Gagal meng${actionLabel} produk.`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleFeatured = async (product) => {
    setBusyId(product.id);
    setFeedback(null);
    try {
      await toggleAdminProductFeatured(product.id, !product.is_featured);
      await loadData();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err?.message || "Gagal mengubah status produk unggulan.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePermanent = async (product) => {
    if (!canDeleteProductPermanently(product)) {
      setFeedback({
        type: "error",
        text: `Produk "${product.name}" sudah memiliki ${product.transaction_count} riwayat transaksi sehingga tidak dapat dihapus permanen. Gunakan tombol Nonaktifkan.`,
      });
      return;
    }

    const ok = window.confirm(
      `Hapus permanen produk "${product.name}" (SKU: ${product.sku})?\n\nTindakan ini tidak dapat dibatalkan.`
    );
    if (!ok) return;

    setBusyId(product.id);
    setFeedback(null);
    try {
      await deleteAdminProduct(product.id);
      setFeedback({
        type: "success",
        text: `Produk "${product.name}" berhasil dihapus permanen.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err?.message || "Gagal menghapus produk.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const stockChangedInEdit =
    Boolean(form.id) && Number(form.stock_quantity) !== initialEditStock;

  const previewDiscountPct =
    Number(form.regular_price) > 0 &&
    Number(form.promo_price) > 0 &&
    Number(form.promo_price) < Number(form.regular_price)
      ? Math.round(
          ((Number(form.regular_price) - Number(form.promo_price)) /
            Number(form.regular_price)) *
            100
        )
      : 0;

  return (
    <div className="space-y-md max-w-7xl">
      <header className="flex flex-wrap items-end justify-between gap-sm">
        <div>
          <h2 className="font-headline-md text-headline-md text-primary font-bold">
            Manajemen Produk
          </h2>
          <p className="text-body-sm text-on-surface-variant">
            Kelola katalog produk, SKU unik, harga normal &amp; promo, foto produk, stok, status aktif, dan produk unggulan.
          </p>
        </div>
        <div className="flex flex-wrap gap-xs">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-xs bg-white border border-outline-variant hover:border-secondary px-sm py-xs rounded-lg text-xs font-bold text-primary transition-colors"
          >
            <MaterialIcon name="refresh" className="text-[16px]" />
            Muat Ulang
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-xs bg-secondary text-white hover:bg-secondary-container px-md py-xs rounded-lg text-xs font-bold transition-colors shadow-sm"
          >
            <MaterialIcon name="add" className="text-[18px]" />
            Tambah Produk
          </button>
        </div>
      </header>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-sm">
        <div className="bg-white rounded-xl border border-outline-variant p-sm shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Total Produk
          </p>
          <p className="font-headline-sm text-2xl font-bold text-primary mt-1">
            {kpis.total}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-sm shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Produk Aktif
          </p>
          <p className="font-headline-sm text-2xl font-bold text-emerald-700 mt-1">
            {kpis.active}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-sm shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Nonaktif
          </p>
          <p className="font-headline-sm text-2xl font-bold text-slate-600 mt-1">
            {kpis.inactive}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-sm shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Produk Unggulan
          </p>
          <p className="font-headline-sm text-2xl font-bold text-secondary mt-1">
            {kpis.featured}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-sm shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Stok Menipis (≤ 5)
          </p>
          <p className="font-headline-sm text-2xl font-bold text-amber-700 mt-1">
            {kpis.lowStock}
          </p>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-xl px-md py-sm text-xs font-medium flex items-center justify-between gap-sm ${
            feedback.type === "success"
              ? "bg-emerald-50 border border-emerald-200 text-emerald-900"
              : "bg-red-50 border border-red-200 text-red-800"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100"
          >
            <MaterialIcon name="close" className="text-[16px]" />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-sm text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Search & Filters */}
      <div className="bg-white rounded-xl border border-outline-variant p-sm shadow-sm flex flex-wrap gap-sm items-center">
        <div className="flex-1 min-w-[220px] relative">
          <MaterialIcon
            name="search"
            className="text-outline absolute left-3 top-1/2 -translate-y-1/2 text-[18px]"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama produk atau SKU..."
            className="w-full border border-outline-variant rounded-lg pl-9 pr-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="border border-outline-variant rounded-lg px-sm py-xs text-body-sm bg-white outline-none focus:ring-2 focus:ring-secondary"
        >
          <option value="all">Semua Kategori</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="border border-outline-variant rounded-lg px-sm py-xs text-body-sm bg-white outline-none focus:ring-2 focus:ring-secondary"
        >
          <option value="all">Semua Status</option>
          <option value="active">Aktif</option>
          <option value="inactive">Nonaktif</option>
        </select>
        <select
          value={featuredFilter}
          onChange={(e) => setFeaturedFilter(e.target.value)}
          className="border border-outline-variant rounded-lg px-sm py-xs text-body-sm bg-white outline-none focus:ring-2 focus:ring-secondary"
        >
          <option value="all">Semua Produk</option>
          <option value="featured">Unggulan Saja</option>
        </select>
      </div>

      {/* Tabel Produk */}
      <div className="bg-white rounded-xl border border-outline-variant shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body-sm border-collapse">
            <thead>
              <tr className="bg-surface-container-low border-b border-outline-variant text-[11px] text-on-surface-variant uppercase">
                <th className="py-sm px-sm">Produk &amp; SKU</th>
                <th className="py-sm px-sm">Kategori</th>
                <th className="py-sm px-sm text-right">Harga Normal / Promo</th>
                <th className="py-sm px-sm text-center">Stok &amp; Satuan</th>
                <th className="py-sm px-sm text-center">Unggulan</th>
                <th className="py-sm px-sm">Status</th>
                <th className="py-sm px-sm text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {loading ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-lg text-center text-on-surface-variant"
                  >
                    Memuat daftar produk...
                  </td>
                </tr>
              ) : filteredProducts.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-lg text-center text-on-surface-variant"
                  >
                    Belum ada produk yang sesuai filter.
                  </td>
                </tr>
              ) : (
                filteredProducts.map((product) => {
                  const deletable = canDeleteProductPermanently(product);
                  const regPrice =
                    Number(product.regular_price) || Number(product.price) || 0;
                  const promoPrice =
                    product.promo_price != null && Number(product.promo_price) > 0
                      ? Number(product.promo_price)
                      : null;

                  return (
                    <tr
                      key={product.id}
                      className={`hover:bg-surface-container-low/40 ${
                        !product.is_active ? "opacity-75 bg-slate-50/60" : ""
                      }`}
                    >
                      <td className="py-sm px-sm">
                        <div className="flex items-center gap-sm min-w-[230px]">
                          <div className="w-12 h-12 rounded-lg border border-outline-variant bg-surface-container-low overflow-hidden flex-shrink-0 flex items-center justify-center">
                            {product.image_url ? (
                              <img
                                src={product.image_url}
                                alt={product.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <MaterialIcon
                                name="image"
                                className="text-outline-variant text-[22px]"
                              />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="font-bold text-primary line-clamp-1">
                              {product.name}
                            </p>
                            <div className="flex flex-wrap items-center gap-1 mt-0.5">
                              <span className="font-mono text-[11px] text-on-surface-variant bg-surface-container px-1.5 py-0.5 rounded">
                                {product.sku || "-"}
                              </span>
                              {Number(product.transaction_count) > 0 && (
                                <span
                                  title="Produk ini memiliki riwayat transaksi dan tidak dapat dihapus permanen"
                                  className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200"
                                >
                                  {product.transaction_count} transaksi
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-sm px-sm text-xs font-semibold text-primary whitespace-nowrap">
                        {product.category_name || product.category || "-"}
                      </td>
                      <td className="py-sm px-sm text-right whitespace-nowrap">
                        {promoPrice ? (
                          <div>
                            <p className="font-bold text-secondary">
                              {formatRupiah(promoPrice)}
                            </p>
                            <p className="text-[11px] text-on-surface-variant line-through">
                              {formatRupiah(regPrice)}
                            </p>
                          </div>
                        ) : (
                          <p className="font-bold text-primary">
                            {formatRupiah(regPrice)}
                          </p>
                        )}
                      </td>
                      <td className="py-sm px-sm text-center whitespace-nowrap">
                        <span
                          className={`font-bold ${
                            Number(product.stock_quantity || 0) <= 5
                              ? "text-amber-700"
                              : "text-primary"
                          }`}
                        >
                          {Number(product.stock_quantity || 0)}
                        </span>{" "}
                        <span className="text-xs text-on-surface-variant">
                          {product.unit || "pcs"}
                        </span>
                        {Number(product.reserved_quantity) > 0 && (
                          <p className="text-[10px] text-indigo-700 font-medium">
                            ({product.reserved_quantity} ditahan)
                          </p>
                        )}
                      </td>
                      <td className="py-sm px-sm text-center">
                        <button
                          type="button"
                          disabled={busyId === product.id}
                          onClick={() => handleToggleFeatured(product)}
                          title={
                            product.is_featured
                              ? "Hapus dari produk unggulan"
                              : "Jadikan produk unggulan"
                          }
                          className={`p-1 rounded-lg transition-colors ${
                            product.is_featured
                              ? "text-amber-500 hover:bg-amber-50"
                              : "text-outline-variant hover:text-amber-500"
                          }`}
                        >
                          <MaterialIcon
                            name="star"
                            className="text-[20px]"
                            fill={product.is_featured ? 1 : 0}
                          />
                        </button>
                      </td>
                      <td className="py-sm px-sm">
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${
                            product.is_active
                              ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                              : "bg-slate-200 text-slate-700 border border-slate-300"
                          }`}
                        >
                          {product.is_active ? "Aktif" : "Nonaktif"}
                        </span>
                      </td>
                      <td className="py-sm px-sm text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => openDetailModal(product)}
                          className="text-xs font-bold text-primary border border-outline-variant hover:border-secondary px-2 py-1 rounded-lg"
                        >
                          Detail
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(product)}
                          className="text-xs font-bold text-secondary border border-secondary/30 hover:bg-secondary hover:text-white px-2 py-1 rounded-lg transition-colors"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busyId === product.id}
                          onClick={() => handleToggleActive(product)}
                          className="text-xs font-bold text-amber-800 border border-amber-300 hover:bg-amber-100 px-2 py-1 rounded-lg disabled:opacity-50"
                        >
                          {product.is_active ? "Nonaktifkan" : "Aktifkan"}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === product.id || !deletable}
                          onClick={() => handleDeletePermanent(product)}
                          title={
                            deletable
                              ? "Hapus permanen produk"
                              : "Tidak dapat dihapus permanen karena sudah ada riwayat transaksi"
                          }
                          className={`text-xs font-bold px-2 py-1 rounded-lg ${
                            deletable
                              ? "text-error border border-red-200 hover:bg-red-50"
                              : "text-outline-variant border border-outline-variant/50 cursor-not-allowed opacity-60"
                          }`}
                        >
                          Hapus
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL TAMBAH / EDIT PRODUK */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-sm">
          <div className="bg-white rounded-2xl border border-outline-variant shadow-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-md space-y-md">
            <div className="flex items-start justify-between gap-sm border-b border-outline-variant pb-sm">
              <div>
                <h3 className="font-headline-sm text-lg text-primary font-bold">
                  {form.id ? "Edit Produk" : "Tambah Produk Baru"}
                </h3>
                <p className="text-xs text-on-surface-variant">
                  Pastikan SKU unik. Perubahan stok akan tercatat otomatis pada riwayat stok.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="p-1 text-on-surface-variant hover:text-primary"
              >
                <MaterialIcon name="close" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="space-y-md">
              {/* Foto Produk */}
              <div className="rounded-xl bg-surface-container-low border border-outline-variant p-sm space-y-sm">
                <p className="text-xs font-bold uppercase text-primary">
                  Foto Produk
                </p>
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-md">
                  <div className="w-28 h-28 rounded-xl border border-outline-variant bg-white overflow-hidden flex-shrink-0 flex items-center justify-center">
                    {photoPreview ? (
                      <img
                        src={photoPreview}
                        alt="Preview produk"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <MaterialIcon
                        name="add_photo_alternate"
                        className="text-outline-variant text-[36px]"
                      />
                    )}
                  </div>
                  <div className="flex-1 w-full space-y-xs">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handlePhotoChange}
                      className="w-full text-xs border border-dashed border-secondary/60 rounded-lg p-xs bg-white cursor-pointer"
                    />
                    <p className="text-[11px] text-on-surface-variant">
                      Format JPG, PNG, atau WebP (maks. 5 MB). Atau tempel URL gambar di bawah:
                    </p>
                    <div className="flex gap-xs">
                      <input
                        type="url"
                        value={form.image_url}
                        onChange={(e) => {
                          setPhotoFile(null);
                          setPhotoPreview(e.target.value);
                          setForm((prev) => ({
                            ...prev,
                            image_url: e.target.value,
                            image_path: "",
                          }));
                        }}
                        placeholder="https://... (opsional jika tidak upload file)"
                        className="flex-1 bg-white border border-outline-variant rounded-lg px-sm py-1 text-xs outline-none focus:ring-2 focus:ring-secondary"
                      />
                      {photoPreview && (
                        <button
                          type="button"
                          onClick={handleRemovePhoto}
                          className="text-xs font-bold text-error border border-red-200 bg-white hover:bg-red-50 px-sm py-1 rounded-lg"
                        >
                          Hapus Foto
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Field Utama */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    SKU (Unik) <span className="text-error">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.sku}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, sku: e.target.value }))
                    }
                    placeholder="Contoh: KHN-ELK-001"
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm font-mono outline-none focus:ring-2 focus:ring-secondary"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-primary">
                      Kategori <span className="text-error">*</span>
                    </label>
                    <Link
                      to="/admin/categories"
                      className="text-[11px] font-semibold text-secondary hover:underline"
                    >
                      + Kelola Kategori
                    </Link>
                  </div>
                  <select
                    required
                    value={form.category_id}
                    onChange={(e) => {
                      const cat = categories.find(
                        (c) => c.id === e.target.value
                      );
                      setForm((prev) => ({
                        ...prev,
                        category_id: e.target.value,
                        category: cat?.name || prev.category,
                      }));
                    }}
                    className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                  >
                    <option value="">-- Pilih Kategori --</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                        {!cat.is_active ? " (Nonaktif)" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Nama Produk <span className="text-error">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, name: e.target.value }))
                    }
                    placeholder="Contoh: Headset Wireless Pro Noise Cancelling"
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Deskripsi Produk
                  </label>
                  <textarea
                    rows={3}
                    value={form.description}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        description: e.target.value,
                      }))
                    }
                    placeholder="Spesifikasi utama, bahan, garansi, dan kelengkapan produk..."
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Harga Normal (Rp) <span className="text-error">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={form.regular_price}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        regular_price: e.target.value,
                      }))
                    }
                    placeholder="Contoh: 250000"
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Harga Promo (Rp, opsional)
                    {previewDiscountPct > 0 && (
                      <span className="ml-1 text-error font-bold">
                        (Hemat {previewDiscountPct}%)
                      </span>
                    )}
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={form.promo_price}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        promo_price: e.target.value,
                      }))
                    }
                    placeholder="Kosongkan jika tidak promo"
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Satuan <span className="text-error">*</span>
                  </label>
                  <select
                    value={form.unit}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, unit: e.target.value }))
                    }
                    className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                  >
                    {PRODUCT_UNIT_OPTIONS.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Stok <span className="text-error">*</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={form.stock_quantity}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        stock_quantity: e.target.value,
                      }))
                    }
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                  />
                </div>

                {(stockChangedInEdit || !form.id) && (
                  <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-sm rounded-lg bg-amber-50/70 border border-amber-200 p-sm">
                    {stockChangedInEdit && (
                      <div>
                        <label className="block text-xs font-semibold text-primary mb-1">
                          Jenis Perubahan Stok ({initialEditStock} →{" "}
                          {form.stock_quantity})
                        </label>
                        <select
                          value={form.stock_movement_type}
                          onChange={(e) =>
                            setForm((prev) => ({
                              ...prev,
                              stock_movement_type: e.target.value,
                            }))
                          }
                          className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-xs outline-none focus:ring-2 focus:ring-secondary"
                        >
                          <option value="restock">Restock (Stok Masuk)</option>
                          <option value="manual_adjustment">
                            Penyesuaian Stok Manual
                          </option>
                        </select>
                      </div>
                    )}
                    <div className={stockChangedInEdit ? "" : "sm:col-span-2"}>
                      <label className="block text-xs font-semibold text-primary mb-1">
                        Catatan Riwayat Stok (Opsional)
                      </label>
                      <input
                        type="text"
                        value={form.stock_note}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            stock_note: e.target.value,
                          }))
                        }
                        placeholder={
                          form.id
                            ? "Contoh: Stok opname / barang masuk dari supplier"
                            : "Contoh: Stok awal pembukaan katalog"
                        }
                        className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-xs outline-none focus:ring-2 focus:ring-secondary"
                      />
                    </div>
                  </div>
                )}

                <div className="sm:col-span-2 flex flex-wrap gap-lg pt-xs">
                  <label className="flex items-center gap-xs text-xs font-semibold text-primary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.is_active}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          is_active: e.target.checked,
                        }))
                      }
                      className="rounded border-outline-variant text-secondary focus:ring-secondary"
                    />
                    Status Aktif (tampil di katalog konsumen)
                  </label>
                  <label className="flex items-center gap-xs text-xs font-semibold text-primary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.is_featured}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          is_featured: e.target.checked,
                        }))
                      }
                      className="rounded border-outline-variant text-secondary focus:ring-secondary"
                    />
                    Produk Unggulan
                  </label>
                </div>
              </div>

              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-sm py-xs text-xs text-red-700">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-sm pt-sm border-t border-outline-variant">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setShowFormModal(false)}
                  className="border border-outline-variant px-md py-xs rounded-lg text-xs font-bold text-primary"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-secondary text-white px-md py-xs rounded-lg text-xs font-bold hover:bg-secondary-container disabled:opacity-50 inline-flex items-center gap-1"
                >
                  {saving ? (
                    <>
                      <MaterialIcon
                        name="progress_activity"
                        className="animate-spin text-[16px]"
                      />
                      Menyimpan...
                    </>
                  ) : (
                    <>
                      <MaterialIcon name="save" className="text-[16px]" />
                      {form.id ? "Simpan Perubahan" : "Simpan Produk"}
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DETAIL PRODUK + RIWAYAT STOK */}
      {detailProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-sm">
          <div className="bg-white rounded-2xl border border-outline-variant shadow-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-md space-y-md">
            <div className="flex items-start justify-between gap-sm border-b border-outline-variant pb-sm">
              <div>
                <div className="flex flex-wrap items-center gap-xs">
                  <h3 className="font-headline-sm text-lg text-primary font-bold">
                    {detailProduct.name}
                  </h3>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                      detailProduct.is_active
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {detailProduct.is_active ? "Aktif" : "Nonaktif"}
                  </span>
                  {detailProduct.is_featured && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                      Unggulan
                    </span>
                  )}
                </div>
                <p className="text-xs font-mono text-on-surface-variant mt-0.5">
                  SKU: {detailProduct.sku || "-"} • Kategori:{" "}
                  {detailProduct.category_name || detailProduct.category || "-"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailProduct(null)}
                className="p-1 text-on-surface-variant hover:text-primary"
              >
                <MaterialIcon name="close" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-md text-body-sm">
              <div className="sm:col-span-4">
                <div className="aspect-square rounded-xl border border-outline-variant bg-surface-container-low overflow-hidden flex items-center justify-center">
                  {detailProduct.image_url ? (
                    <img
                      src={detailProduct.image_url}
                      alt={detailProduct.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <MaterialIcon
                      name="image"
                      className="text-outline-variant text-[48px]"
                    />
                  )}
                </div>
              </div>
              <div className="sm:col-span-8 space-y-xs text-xs">
                <div className="grid grid-cols-2 gap-xs rounded-xl bg-surface-container-low border border-outline-variant p-sm">
                  <div>
                    <span className="text-on-surface-variant block">
                      Harga Normal
                    </span>
                    <strong className="text-primary text-sm">
                      {formatRupiah(
                        detailProduct.regular_price || detailProduct.price
                      )}
                    </strong>
                  </div>
                  <div>
                    <span className="text-on-surface-variant block">
                      Harga Promo
                    </span>
                    <strong className="text-secondary text-sm">
                      {detailProduct.promo_price
                        ? formatRupiah(detailProduct.promo_price)
                        : "-"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-on-surface-variant block">
                      Stok Tersedia / Satuan
                    </span>
                    <strong className="text-primary text-sm">
                      {Number(detailProduct.stock_quantity || 0)}{" "}
                      {detailProduct.unit || "pcs"}
                      {Number(detailProduct.reserved_quantity) > 0
                        ? ` (${detailProduct.reserved_quantity} ditahan)`
                        : ""}
                    </strong>
                  </div>
                  <div>
                    <span className="text-on-surface-variant block">
                      Riwayat Transaksi
                    </span>
                    <strong className="text-primary text-sm">
                      {Number(detailProduct.transaction_count || 0)} item pesanan
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="font-bold text-primary block mb-0.5">
                    Deskripsi
                  </span>
                  <p className="text-on-surface-variant whitespace-pre-line">
                    {detailProduct.description || "Belum ada deskripsi produk."}
                  </p>
                </div>
              </div>
            </div>

            {/* Riwayat Pergerakan Stok (stock_movements) */}
            <div className="border-t border-outline-variant pt-sm space-y-xs">
              <h4 className="text-xs font-bold uppercase text-primary flex items-center gap-1">
                <MaterialIcon name="history" className="text-[16px] text-secondary" />
                Riwayat Pergerakan Stok (Stock Movement)
              </h4>
              {loadingHistory ? (
                <p className="text-xs text-on-surface-variant">
                  Memuat riwayat stok...
                </p>
              ) : stockHistory.length === 0 ? (
                <p className="text-xs text-on-surface-variant">
                  Belum ada catatan pergerakan stok untuk produk ini.
                </p>
              ) : (
                <div className="overflow-x-auto border border-outline-variant rounded-lg">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-surface-container-low border-b border-outline-variant text-[10px] uppercase text-on-surface-variant">
                        <th className="py-1.5 px-2">Waktu</th>
                        <th className="py-1.5 px-2">Tipe</th>
                        <th className="py-1.5 px-2 text-right">Perubahan</th>
                        <th className="py-1.5 px-2 text-right">Stok</th>
                        <th className="py-1.5 px-2">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant/60">
                      {stockHistory.map((mv) => {
                        const meta = MOVEMENT_LABELS[mv.movement_type] || {
                          label: mv.movement_type,
                          className: "bg-slate-100 text-slate-800",
                        };
                        const delta = Number(mv.quantity_change) || 0;
                        return (
                          <tr key={mv.id}>
                            <td className="py-1.5 px-2 whitespace-nowrap text-on-surface-variant">
                              {formatDateTimeWIB(mv.created_at)}
                            </td>
                            <td className="py-1.5 px-2 whitespace-nowrap">
                              <span
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${meta.className}`}
                              >
                                {meta.label}
                              </span>
                            </td>
                            <td
                              className={`py-1.5 px-2 text-right font-bold ${
                                delta >= 0 ? "text-emerald-700" : "text-error"
                              }`}
                            >
                              {delta > 0 ? `+${delta}` : delta}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono">
                              {mv.stock_before} → <strong>{mv.stock_after}</strong>
                            </td>
                            <td className="py-1.5 px-2 text-on-surface-variant">
                              {mv.note || "-"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-sm pt-xs border-t border-outline-variant">
              <button
                type="button"
                onClick={() => {
                  const target = detailProduct;
                  setDetailProduct(null);
                  openEditModal(target);
                }}
                className="bg-secondary text-white px-md py-xs rounded-lg text-xs font-bold hover:bg-secondary-container"
              >
                Edit Produk
              </button>
              <button
                type="button"
                onClick={() => setDetailProduct(null)}
                className="border border-outline-variant px-md py-xs rounded-lg text-xs font-bold text-primary"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
