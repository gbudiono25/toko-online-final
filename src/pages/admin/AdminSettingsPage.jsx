import { useEffect, useState, useCallback } from "react";
import MaterialIcon from "../../components/MaterialIcon";
import {
  fetchStoreSettings,
  updateStoreSettings,
  fetchBankAccounts,
  createBankAccount,
  updateBankAccount,
  deleteBankAccount,
  EMPTY_STORE_SETTINGS,
} from "../../services/storeSettings";

const EMPTY_BANK_FORM = {
  bank_name: "",
  account_number: "",
  account_holder: "",
  branch_name: "",
  sort_order: 0,
  is_active: true,
};

export default function AdminSettingsPage() {
  const [settings, setSettings] = useState(EMPTY_STORE_SETTINGS);
  const [banks, setBanks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState(null);

  const [bankForm, setBankForm] = useState(EMPTY_BANK_FORM);
  const [editingBankId, setEditingBankId] = useState(null);
  const [savingBank, setSavingBank] = useState(false);
  const [bankFeedback, setBankFeedback] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsData, banksData] = await Promise.all([
        fetchStoreSettings(),
        fetchBankAccounts({ activeOnly: false }),
      ]);
      setSettings(settingsData || EMPTY_STORE_SETTINGS);
      setBanks(banksData);
    } catch (err) {
      setSettingsFeedback({
        type: "error",
        text: err?.message || "Gagal memuat pengaturan toko.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsFeedback(null);
    try {
      const updated = await updateStoreSettings(settings);
      setSettings(updated);
      setSettingsFeedback({
        type: "success",
        text: "Profil toko & pengaturan pembayaran berhasil disimpan.",
      });
    } catch (err) {
      setSettingsFeedback({
        type: "error",
        text: err?.message || "Gagal menyimpan profil toko.",
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleEditBank = (bank) => {
    setEditingBankId(bank.id);
    setBankForm({
      bank_name: bank.bank_name || "",
      account_number: bank.account_number || "",
      account_holder: bank.account_holder || "",
      branch_name: bank.branch_name || "",
      sort_order: bank.sort_order ?? 0,
      is_active: Boolean(bank.is_active),
    });
    setBankFeedback(null);
  };

  const handleResetBankForm = () => {
    setEditingBankId(null);
    setBankForm(EMPTY_BANK_FORM);
  };

  const handleSubmitBank = async (e) => {
    e.preventDefault();
    setSavingBank(true);
    setBankFeedback(null);
    try {
      if (editingBankId) {
        await updateBankAccount(editingBankId, bankForm);
        setBankFeedback({
          type: "success",
          text: "Rekening bank berhasil diperbarui.",
        });
      } else {
        await createBankAccount(bankForm);
        setBankFeedback({
          type: "success",
          text: "Rekening bank baru berhasil ditambahkan.",
        });
      }
      handleResetBankForm();
      const refreshed = await fetchBankAccounts({ activeOnly: false });
      setBanks(refreshed);
    } catch (err) {
      setBankFeedback({
        type: "error",
        text: err?.message || "Gagal menyimpan rekening bank.",
      });
    } finally {
      setSavingBank(false);
    }
  };

  const handleToggleBankActive = async (bank) => {
    try {
      await updateBankAccount(bank.id, {
        ...bank,
        is_active: !bank.is_active,
      });
      const refreshed = await fetchBankAccounts({ activeOnly: false });
      setBanks(refreshed);
    } catch (err) {
      setBankFeedback({
        type: "error",
        text: err?.message || "Gagal mengubah status rekening.",
      });
    }
  };

  const handleDeleteBank = async (bank) => {
    const confirmed = window.confirm(
      `Hapus rekening Bank ${bank.bank_name} (${bank.account_number})?`
    );
    if (!confirmed) return;
    try {
      await deleteBankAccount(bank.id);
      if (editingBankId === bank.id) handleResetBankForm();
      const refreshed = await fetchBankAccounts({ activeOnly: false });
      setBanks(refreshed);
      setBankFeedback({
        type: "success",
        text: `Rekening Bank ${bank.bank_name} berhasil dihapus.`,
      });
    } catch (err) {
      setBankFeedback({
        type: "error",
        text: err?.message || "Gagal menghapus rekening bank.",
      });
    }
  };

  if (loading) {
    return (
      <p className="text-on-surface-variant">Memuat pengaturan toko...</p>
    );
  }

  return (
    <div className="space-y-lg max-w-5xl">
      <header>
        <h2 className="font-headline-md text-headline-md text-primary font-bold">
          Profil Toko &amp; Pembayaran
        </h2>
        <p className="text-body-sm text-on-surface-variant">
          Kelola informasi toko, nomor WhatsApp resmi, biaya layanan, dan daftar rekening tujuan transfer bank manual.
        </p>
      </header>

      {/* Form Profil Toko */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-md"
      >
        <h3 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
          <MaterialIcon name="store" className="text-secondary" />
          Informasi Profil Toko &amp; Aturan Pembayaran
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-sm">
          <div>
            <label className="block text-xs font-semibold text-primary mb-1">
              Nama Toko
            </label>
            <input
              type="text"
              required
              value={settings.store_name || ""}
              onChange={(e) =>
                setSettings((prev) => ({ ...prev, store_name: e.target.value }))
              }
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-primary mb-1">
              Tagline Toko
            </label>
            <input
              type="text"
              value={settings.store_tagline || ""}
              onChange={(e) =>
                setSettings((prev) => ({
                  ...prev,
                  store_tagline: e.target.value,
                }))
              }
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-primary mb-1">
              Nomor WhatsApp Toko (format 628xxx)
            </label>
            <input
              type="text"
              value={settings.whatsapp_number || ""}
              onChange={(e) =>
                setSettings((prev) => ({
                  ...prev,
                  whatsapp_number: e.target.value,
                }))
              }
              placeholder="Masukkan nomor WhatsApp resmi toko"
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-primary mb-1">
              Email Kontak
            </label>
            <input
              type="email"
              value={settings.contact_email || ""}
              onChange={(e) =>
                setSettings((prev) => ({
                  ...prev,
                  contact_email: e.target.value,
                }))
              }
              placeholder="Masukkan email resmi toko"
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-primary mb-1">
              Biaya Layanan Default (Rp, 0 jika tidak ada)
            </label>
            <input
              type="number"
              min="0"
              value={settings.default_service_fee ?? 0}
              onChange={(e) =>
                setSettings((prev) => ({
                  ...prev,
                  default_service_fee: e.target.value,
                }))
              }
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-primary mb-1">
              Aturan Batas Waktu Transfer
            </label>
            <div className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm bg-surface-container-low text-primary font-semibold">
              H+2 pkl. 23:59 WIB (sejak konfirmasi tagihan final)
            </div>
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-primary mb-1">
              Alamat Toko
            </label>
            <input
              type="text"
              value={settings.store_address || ""}
              onChange={(e) =>
                setSettings((prev) => ({
                  ...prev,
                  store_address: e.target.value,
                }))
              }
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-primary mb-1">
              Instruksi Pembayaran (tampil setelah tagihan final dikonfirmasi)
            </label>
            <textarea
              rows={3}
              value={settings.payment_instructions || ""}
              onChange={(e) =>
                setSettings((prev) => ({
                  ...prev,
                  payment_instructions: e.target.value,
                }))
              }
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
            />
          </div>
        </div>

        {settingsFeedback && (
          <div
            className={`rounded-lg px-sm py-xs text-xs font-medium ${
              settingsFeedback.type === "success"
                ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                : "bg-red-50 border border-red-200 text-red-700"
            }`}
          >
            {settingsFeedback.text}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingSettings}
            className="bg-secondary text-white px-md py-xs rounded-lg font-label-md text-sm hover:bg-secondary-container transition-colors disabled:opacity-50"
          >
            {savingSettings ? "Menyimpan..." : "Simpan Profil Toko"}
          </button>
        </div>
      </form>

      {/* Manajemen Rekening Bank */}
      <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-md">
        <h3 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
          <MaterialIcon name="account_balance" className="text-secondary" />
          Rekening Bank Transfer Manual ({banks.length})
        </h3>

        <form
          onSubmit={handleSubmitBank}
          className="rounded-xl bg-surface-container-low border border-outline-variant p-md space-y-sm"
        >
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold text-primary">
              {editingBankId ? "Edit Rekening Bank" : "Tambah Rekening Bank Baru"}
            </p>
            {editingBankId && (
              <button
                type="button"
                onClick={handleResetBankForm}
                className="text-xs text-on-surface-variant hover:text-error"
              >
                Batal Edit
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-sm">
            <input
              type="text"
              required
              placeholder="Nama Bank"
              value={bankForm.bank_name}
              onChange={(e) =>
                setBankForm((prev) => ({ ...prev, bank_name: e.target.value }))
              }
              className="bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
            />
            <input
              type="text"
              required
              placeholder="Nomor Rekening"
              value={bankForm.account_number}
              onChange={(e) =>
                setBankForm((prev) => ({
                  ...prev,
                  account_number: e.target.value,
                }))
              }
              className="bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
            />
            <input
              type="text"
              required
              placeholder="Atas Nama"
              value={bankForm.account_holder}
              onChange={(e) =>
                setBankForm((prev) => ({
                  ...prev,
                  account_holder: e.target.value,
                }))
              }
              className="bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
            />
            <input
              type="text"
              placeholder="Cabang (opsional)"
              value={bankForm.branch_name}
              onChange={(e) =>
                setBankForm((prev) => ({
                  ...prev,
                  branch_name: e.target.value,
                }))
              }
              className="bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-sm pt-xs">
            <div className="flex items-center gap-md">
              <label className="flex items-center gap-xs text-xs font-semibold text-primary cursor-pointer">
                <input
                  type="checkbox"
                  checked={bankForm.is_active}
                  onChange={(e) =>
                    setBankForm((prev) => ({
                      ...prev,
                      is_active: e.target.checked,
                    }))
                  }
                  className="rounded border-outline-variant text-secondary focus:ring-secondary"
                />
                Aktif (tampil setelah tagihan final dikonfirmasi)
              </label>
              <label className="flex items-center gap-xs text-xs text-on-surface-variant">
                Urutan:
                <input
                  type="number"
                  value={bankForm.sort_order}
                  onChange={(e) =>
                    setBankForm((prev) => ({
                      ...prev,
                      sort_order: e.target.value,
                    }))
                  }
                  className="w-16 bg-white border border-outline-variant rounded px-2 py-0.5 text-xs"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={savingBank}
              className="bg-primary text-white px-md py-xs rounded-lg font-label-md text-xs hover:bg-primary-container transition-colors disabled:opacity-50"
            >
              {savingBank
                ? "Menyimpan..."
                : editingBankId
                  ? "Simpan Perubahan"
                  : "+ Tambah Rekening"}
            </button>
          </div>
        </form>

        {bankFeedback && (
          <div
            className={`rounded-lg px-sm py-xs text-xs font-medium ${
              bankFeedback.type === "success"
                ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                : "bg-red-50 border border-red-200 text-red-700"
            }`}
          >
            {bankFeedback.text}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-body-sm border-collapse">
            <thead>
              <tr className="border-b border-outline-variant text-xs text-on-surface-variant uppercase">
                <th className="py-xs pr-sm">Bank</th>
                <th className="py-xs pr-sm">Nomor Rekening</th>
                <th className="py-xs pr-sm">Atas Nama</th>
                <th className="py-xs pr-sm">Status</th>
                <th className="py-xs text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {banks.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-md text-center text-on-surface-variant"
                  >
                    Belum ada rekening bank. Tambahkan rekening resmi toko di atas.
                  </td>
                </tr>
              ) : (
                banks.map((bank) => (
                  <tr
                    key={bank.id}
                    className="hover:bg-surface-container-low/50"
                  >
                    <td className="py-sm pr-sm font-bold text-primary">
                      {bank.bank_name}
                      {bank.branch_name && (
                        <span className="block text-[11px] font-normal text-on-surface-variant">
                          {bank.branch_name}
                        </span>
                      )}
                    </td>
                    <td className="py-sm pr-sm font-mono font-semibold">
                      {bank.account_number}
                    </td>
                    <td className="py-sm pr-sm">{bank.account_holder}</td>
                    <td className="py-sm pr-sm">
                      <button
                        type="button"
                        onClick={() => handleToggleBankActive(bank)}
                        className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                          bank.is_active
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-gray-100 text-gray-600"
                        }`}
                      >
                        {bank.is_active ? "Aktif" : "Nonaktif"}
                      </button>
                    </td>
                    <td className="py-sm text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleEditBank(bank)}
                        className="text-xs font-semibold text-secondary hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBank(bank)}
                        className="text-xs font-semibold text-error hover:underline"
                      >
                        Hapus
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
