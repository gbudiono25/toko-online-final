import { useEffect, useState, useCallback, useMemo } from "react";
import MaterialIcon from "../../components/MaterialIcon";
import {
  fetchAdminCategories,
  createAdminCategory,
  updateAdminCategory,
  toggleAdminCategoryActive,
  deleteAdminCategory,
  slugifyCategory,
  validateCategoryPayload,
  canDeleteCategory,
} from "../../services/categories";

const EMPTY_CATEGORY_FORM = {
  name: "",
  slug: "",
  description: "",
  sort_order: 0,
  is_active: true,
};

export default function AdminCategoriesPage() {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const [form, setForm] = useState(EMPTY_CATEGORY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminCategories();
      setCategories(data);
    } catch (err) {
      setError(err?.message || "Gagal memuat daftar kategori.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  const stats = useMemo(() => {
    const total = categories.length;
    const active = categories.filter((c) => c.is_active !== false).length;
    return { total, active, inactive: total - active };
  }, [categories]);

  const handleNameChange = (value) => {
    setForm((prev) => ({
      ...prev,
      name: value,
      slug: slugTouched ? prev.slug : slugifyCategory(value),
    }));
  };

  const handleEdit = (cat) => {
    setEditingId(cat.id);
    setSlugTouched(true);
    setForm({
      name: cat.name || "",
      slug: cat.slug || "",
      description: cat.description || "",
      sort_order: cat.sort_order ?? 0,
      is_active: cat.is_active !== false,
    });
    setFeedback(null);
  };

  const handleReset = () => {
    setEditingId(null);
    setSlugTouched(false);
    setForm(EMPTY_CATEGORY_FORM);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFeedback(null);

    const validationError = validateCategoryPayload(form, categories, editingId);
    if (validationError) {
      setFeedback({ type: "error", text: validationError });
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateAdminCategory(editingId, form);
        setFeedback({
          type: "success",
          text: `Kategori "${form.name.trim()}" berhasil diperbarui.`,
        });
      } else {
        await createAdminCategory(form);
        setFeedback({
          type: "success",
          text: `Kategori baru "${form.name.trim()}" berhasil ditambahkan.`,
        });
      }
      handleReset();
      await loadCategories();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err?.message || "Gagal menyimpan kategori.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (cat) => {
    const nextState = !(cat.is_active !== false);
    if (!nextState) {
      const ok = window.confirm(
        `Nonaktifkan kategori "${cat.name}"? Kategori nonaktif tidak ditampilkan di pilihan kategori publik.`
      );
      if (!ok) return;
    }

    setBusyId(cat.id);
    setFeedback(null);
    try {
      await toggleAdminCategoryActive(cat.id, nextState);
      setFeedback({
        type: "success",
        text: `Kategori "${cat.name}" berhasil ${
          nextState ? "diaktifkan" : "dinonaktifkan"
        }.`,
      });
      await loadCategories();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err?.message || "Gagal mengubah status kategori.",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (cat) => {
    if (!canDeleteCategory(cat)) {
      setFeedback({
        type: "error",
        text: `Kategori "${cat.name}" masih digunakan oleh ${cat.product_count} produk sehingga tidak dapat dihapus. Gunakan fitur Nonaktifkan.`,
      });
      return;
    }

    const ok = window.confirm(
      `Hapus permanen kategori "${cat.name}"? Tindakan ini tidak dapat dibatalkan.`
    );
    if (!ok) return;

    setBusyId(cat.id);
    setFeedback(null);
    try {
      await deleteAdminCategory(cat.id);
      if (editingId === cat.id) handleReset();
      setFeedback({
        type: "success",
        text: `Kategori "${cat.name}" berhasil dihapus.`,
      });
      await loadCategories();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err?.message || "Gagal menghapus kategori.",
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-md max-w-5xl">
      <header className="flex flex-wrap items-end justify-between gap-sm">
        <div>
          <h2 className="font-headline-md text-headline-md text-primary font-bold">
            Manajemen Kategori Produk
          </h2>
          <p className="text-body-sm text-on-surface-variant">
            Tambah, ubah, nonaktifkan, atau hapus kategori yang belum digunakan oleh produk.
          </p>
        </div>
        <button
          type="button"
          onClick={loadCategories}
          className="inline-flex items-center gap-xs bg-white border border-outline-variant hover:border-secondary px-sm py-xs rounded-lg text-xs font-bold text-primary transition-colors"
        >
          <MaterialIcon name="refresh" className="text-[16px]" />
          Muat Ulang
        </button>
      </header>

      {/* KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-sm">
        <div className="bg-white rounded-xl border border-outline-variant p-sm shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Total Kategori
          </p>
          <p className="font-headline-sm text-2xl font-bold text-primary mt-1">
            {stats.total}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-sm shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Kategori Aktif
          </p>
          <p className="font-headline-sm text-2xl font-bold text-emerald-700 mt-1">
            {stats.active}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-sm shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Kategori Nonaktif
          </p>
          <p className="font-headline-sm text-2xl font-bold text-slate-600 mt-1">
            {stats.inactive}
          </p>
        </div>
      </div>

      {/* Form Tambah / Edit Kategori */}
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-sm"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-headline-sm text-base text-primary font-bold flex items-center gap-xs">
            <MaterialIcon name="category" className="text-secondary text-[20px]" />
            {editingId ? "Edit Kategori" : "Tambah Kategori Baru"}
          </h3>
          {editingId && (
            <button
              type="button"
              onClick={handleReset}
              className="text-xs font-semibold text-on-surface-variant hover:text-error"
            >
              Batal Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
          <div>
            <label className="block text-xs font-semibold text-primary mb-1">
              Nama Kategori <span className="text-error">*</span>
            </label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="Contoh: Aksesoris Kantor"
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-primary mb-1">
              Slug URL <span className="text-error">*</span>
            </label>
            <input
              type="text"
              required
              value={form.slug}
              onChange={(e) => {
                setSlugTouched(true);
                setForm((prev) => ({
                  ...prev,
                  slug: slugifyCategory(e.target.value),
                }));
              }}
              placeholder="contoh: aksesoris-kantor"
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm font-mono outline-none focus:ring-2 focus:ring-secondary"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-primary mb-1">
              Deskripsi (Opsional)
            </label>
            <input
              type="text"
              value={form.description}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, description: e.target.value }))
              }
              placeholder="Keterangan singkat kategori produk"
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-sm pt-xs">
          <div className="flex flex-wrap items-center gap-md">
            <label className="flex items-center gap-xs text-xs font-semibold text-primary cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, is_active: e.target.checked }))
                }
                className="rounded border-outline-variant text-secondary focus:ring-secondary"
              />
              Aktif
            </label>
            <label className="flex items-center gap-xs text-xs text-on-surface-variant">
              Urutan:
              <input
                type="number"
                value={form.sort_order}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, sort_order: e.target.value }))
                }
                className="w-16 border border-outline-variant rounded px-2 py-0.5 text-xs"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="bg-secondary text-white px-md py-xs rounded-lg text-xs font-bold hover:bg-secondary-container disabled:opacity-50"
          >
            {saving
              ? "Menyimpan..."
              : editingId
                ? "Simpan Perubahan"
                : "+ Tambah Kategori"}
          </button>
        </div>
      </form>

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

      {/* Tabel Kategori */}
      <div className="bg-white rounded-xl border border-outline-variant shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body-sm border-collapse">
            <thead>
              <tr className="bg-surface-container-low border-b border-outline-variant text-[11px] text-on-surface-variant uppercase">
                <th className="py-sm px-md">Nama Kategori</th>
                <th className="py-sm px-sm">Slug</th>
                <th className="py-sm px-sm text-center">Jumlah Produk</th>
                <th className="py-sm px-sm">Status</th>
                <th className="py-sm px-md text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {loading ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-lg text-center text-on-surface-variant"
                  >
                    Memuat data kategori...
                  </td>
                </tr>
              ) : categories.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-lg text-center text-on-surface-variant"
                  >
                    Belum ada kategori. Tambahkan kategori pertama di atas.
                  </td>
                </tr>
              ) : (
                categories.map((cat) => {
                  const isActive = cat.is_active !== false;
                  const deletable = canDeleteCategory(cat);
                  return (
                    <tr
                      key={cat.id}
                      className={`hover:bg-surface-container-low/40 ${
                        !isActive ? "opacity-75 bg-slate-50/60" : ""
                      }`}
                    >
                      <td className="py-sm px-md">
                        <p className="font-bold text-primary">{cat.name}</p>
                        {cat.description && (
                          <p className="text-xs text-on-surface-variant">
                            {cat.description}
                          </p>
                        )}
                      </td>
                      <td className="py-sm px-sm font-mono text-xs text-on-surface-variant">
                        {cat.slug}
                      </td>
                      <td className="py-sm px-sm text-center">
                        <span className="font-bold text-primary">
                          {Number(cat.product_count || 0)}
                        </span>{" "}
                        <span className="text-xs text-on-surface-variant">
                          produk
                        </span>
                      </td>
                      <td className="py-sm px-sm">
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                            isActive
                              ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                              : "bg-slate-200 text-slate-700 border border-slate-300"
                          }`}
                        >
                          {isActive ? "Aktif" : "Nonaktif"}
                        </span>
                      </td>
                      <td className="py-sm px-md text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => handleEdit(cat)}
                          className="text-xs font-bold text-secondary border border-secondary/30 hover:bg-secondary hover:text-white px-2 py-1 rounded-lg transition-colors"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busyId === cat.id}
                          onClick={() => handleToggleActive(cat)}
                          className="text-xs font-bold text-amber-800 border border-amber-300 hover:bg-amber-100 px-2 py-1 rounded-lg disabled:opacity-50"
                        >
                          {isActive ? "Nonaktifkan" : "Aktifkan"}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === cat.id || !deletable}
                          onClick={() => handleDelete(cat)}
                          title={
                            deletable
                              ? "Hapus kategori"
                              : "Tidak dapat dihapus karena masih digunakan produk"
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
    </div>
  );
}
