import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useCart } from "../context/CartContext";
import MaterialIcon from "../components/MaterialIcon";
import { formatRupiah, parsePriceNumber } from "../lib/format";
import {
  fetchBankAccounts,
  fetchStoreSettings,
  DEFAULT_STORE_SETTINGS,
} from "../services/storeSettings";
import { createOrder, saveRecentOrder } from "../services/orders";

const SHIPPING_OPTIONS = [
  {
    id: "reg",
    name: "J&T Express (Regular)",
    eta: "Estimasi 2-3 hari kerja",
    price: 25000,
  },
  {
    id: "ons",
    name: "SiCepat BEST (Overnight)",
    eta: "Estimasi besok sampai",
    price: 45000,
  },
  {
    id: "inst",
    name: "Gojek/Grab Instant",
    eta: "Estimasi 2-4 jam",
    price: 85000,
  },
  {
    id: "cargo",
    name: "JNE Trucking (Cargo)",
    eta: "Estimasi 5-7 hari kerja",
    price: 12000,
  },
];

export default function CartPage() {
  const navigate = useNavigate();
  const {
    items,
    totalQty,
    subtotal,
    updateQty,
    setItemQty,
    removeFromCart,
    clearCart,
    showToast,
  } = useCart();

  const [shipping, setShipping] = useState("reg");
  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState("");
  const [promoMessage, setPromoMessage] = useState(null);

  const [storeSettings, setStoreSettings] = useState(DEFAULT_STORE_SETTINGS);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [bankLoading, setBankLoading] = useState(true);
  const [bankError, setBankError] = useState(null);
  const [selectedBankId, setSelectedBankId] = useState("");

  const [customer, setCustomer] = useState({
    name: "",
    phone: "",
    email: "",
    address: "",
    city: "",
    postalCode: "",
    notes: "",
  });

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);

  useEffect(() => {
    let isMounted = true;

    async function loadCheckoutConfig() {
      setBankLoading(true);
      setBankError(null);
      try {
        const [settingsData, banksData] = await Promise.all([
          fetchStoreSettings(),
          fetchBankAccounts({ activeOnly: true }),
        ]);
        if (!isMounted) return;
        setStoreSettings(settingsData);
        setBankAccounts(banksData);
        if (banksData.length > 0) {
          setSelectedBankId((prev) => prev || banksData[0].id);
        }
      } catch (err) {
        if (!isMounted) return;
        setBankError(
          err?.message ||
            "Gagal memuat rekening bank tujuan. Pastikan migrasi SQL pesanan & pembayaran sudah dijalankan."
        );
      } finally {
        if (isMounted) setBankLoading(false);
      }
    }

    loadCheckoutConfig();
    return () => {
      isMounted = false;
    };
  }, []);

  const selectedShipping =
    SHIPPING_OPTIONS.find((s) => s.id === shipping) || SHIPPING_OPTIONS[0];

  const hasItems = items.length > 0;
  const discount =
    hasItems && appliedPromo === "PROMONTHLY" ? 50000 : 0;
  const serviceFee = hasItems
    ? Number(storeSettings.default_service_fee ?? 2000)
    : 0;
  const shippingCost = hasItems ? selectedShipping.price : 0;
  const total = hasItems
    ? Math.max(0, subtotal + shippingCost + serviceFee - discount)
    : 0;

  const handleApplyPromo = (e) => {
    e.preventDefault();
    const code = promoInput.trim().toUpperCase();
    if (!code) {
      setAppliedPromo("");
      setPromoMessage(null);
      return;
    }
    if (code === "PROMONTHLY") {
      setAppliedPromo("PROMONTHLY");
      setPromoMessage({
        type: "success",
        text: "Kode PROMONTHLY berhasil diterapkan (-Rp 50.000).",
      });
    } else {
      setAppliedPromo("");
      setPromoMessage({
        type: "error",
        text: `Kode promo "${code}" tidak valid.`,
      });
    }
  };

  const handleFieldChange = (field) => (e) => {
    setCustomer((prev) => ({ ...prev, [field]: e.target.value }));
    if (submitError) setSubmitError(null);
  };

  const handleCheckout = async (e) => {
    e.preventDefault();
    setSubmitError(null);

    if (!hasItems) {
      setSubmitError("Keranjang masih kosong. Tambahkan produk terlebih dahulu.");
      return;
    }
    if (!customer.name.trim()) {
      setSubmitError("Nama lengkap penerima wajib diisi.");
      return;
    }
    if (!customer.phone.trim()) {
      setSubmitError("Nomor WhatsApp/HP wajib diisi.");
      return;
    }
    if (!customer.address.trim() || !customer.city.trim()) {
      setSubmitError("Alamat lengkap dan Kota/Kabupaten wajib diisi.");
      return;
    }
    if (!selectedBankId) {
      setSubmitError(
        "Silakan pilih rekening bank tujuan transfer manual terlebih dahulu."
      );
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        customer_name: customer.name.trim(),
        customer_phone: customer.phone.trim(),
        customer_email: customer.email.trim(),
        shipping_address: customer.address.trim(),
        shipping_city: customer.city.trim(),
        shipping_postal_code: customer.postalCode.trim(),
        shipping_notes: customer.notes.trim(),
        shipping_method: selectedShipping.name,
        shipping_cost: selectedShipping.price,
        promo_code: appliedPromo || "",
        bank_account_id: selectedBankId,
        items: items.map((item) => ({
          product_id: item.productId || item.id,
          variant_id: item.variantId || null,
          product_name: item.name,
          variant_name: item.variantName || "Default",
          unit_price: parsePriceNumber(item.unitPrice ?? item.price),
          quantity: item.qty,
          image_url: item.image || null,
        })),
      };

      const created = await createOrder(payload);

      saveRecentOrder({
        orderNumber: created.order_number,
        accessToken: created.access_token,
        totalAmount: created.total_amount,
        customerName: customer.name.trim(),
        createdAt: new Date().toISOString(),
      });

      clearCart();
      showToast(`Pesanan ${created.order_number} berhasil dibuat!`);
      navigate(
        `/order/${encodeURIComponent(created.order_number)}?token=${encodeURIComponent(
          created.access_token
        )}`
      );
    } catch (err) {
      setSubmitError(
        err?.message ||
          "Gagal membuat pesanan. Pastikan migrasi SQL supabase-orders-payments.sql sudah dijalankan."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="max-w-container-max mx-auto px-gutter py-lg min-h-screen">
      <div className="flex flex-wrap items-center justify-between gap-sm mb-md">
        <div>
          <h1 className="font-headline-sm text-headline-sm text-primary">
            Keranjang Belanja &amp; Checkout
          </h1>
          <p className="text-body-sm text-on-surface-variant">
            Periksa pesanan Anda, lengkapi alamat pengiriman, dan pilih bank tujuan transfer.
          </p>
        </div>
        <Link
          to="/"
          className="text-secondary font-label-md text-sm flex items-center gap-xs hover:underline"
        >
          <MaterialIcon name="arrow_back" className="text-[18px]" />
          Lanjut Belanja
        </Link>
      </div>

      <form onSubmit={handleCheckout} className="grid grid-cols-1 lg:grid-cols-12 gap-lg">
        {/* Left Column */}
        <div className="lg:col-span-8 space-y-md">
          {/* Daftar Produk di Keranjang */}
          <div className="bg-white rounded-xl border border-outline-variant overflow-hidden shadow-sm">
            {!hasItems && (
              <div className="p-lg text-center space-y-sm">
                <MaterialIcon
                  name="shopping_cart"
                  className="text-[48px] text-outline-variant"
                />
                <p className="text-on-surface-variant font-medium">
                  Keranjang belanja Anda masih kosong.
                </p>
                <Link
                  to="/"
                  className="inline-flex items-center gap-xs bg-secondary text-white px-md py-xs rounded-lg font-label-md hover:bg-secondary-container transition-colors"
                >
                  <MaterialIcon name="storefront" className="text-[18px]" />
                  Lihat Katalog Produk
                </Link>
              </div>
            )}

            {items.map((item) => {
              const unitPrice = parsePriceNumber(item.unitPrice ?? item.price);
              return (
                <div
                  key={item.id}
                  className="p-md flex flex-col sm:flex-row gap-md border-b last:border-b-0 border-outline-variant items-center sm:items-start"
                >
                  <div className="w-28 h-28 flex-shrink-0 bg-surface-container-low rounded-lg overflow-hidden border border-outline-variant">
                    {item.image ? (
                      <img
                        src={item.image}
                        alt={item.alt || item.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-on-surface-variant text-xs">
                        No Image
                      </div>
                    )}
                  </div>
                  <div className="flex-grow w-full space-y-xs text-center sm:text-left">
                    <div className="flex justify-between items-start gap-sm">
                      <h3 className="font-headline-sm text-lg text-primary">
                        {item.name}
                      </h3>
                      <button
                        type="button"
                        onClick={() => removeFromCart(item.id)}
                        title="Hapus produk"
                        className="text-error hover:opacity-80 transition-opacity p-1"
                      >
                        <MaterialIcon name="delete" />
                      </button>
                    </div>
                    <p className="text-body-sm text-on-surface-variant">
                      Varian: {item.variantName || "Default"}
                    </p>
                    <p className="text-primary font-bold text-lg">
                      {formatRupiah(unitPrice)}
                    </p>
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-md pt-xs">
                      <div className="flex items-center border border-outline rounded-lg bg-surface-container-lowest overflow-hidden">
                        <button
                          type="button"
                          onClick={() => updateQty(item.id, -1)}
                          aria-label="Kurangi jumlah"
                          className="px-sm py-base hover:bg-surface-variant transition-colors font-bold"
                        >
                          -
                        </button>
                        <input
                          className="w-14 text-center border-none bg-transparent focus:ring-0 font-bold"
                          min="1"
                          type="number"
                          value={item.qty}
                          onChange={(e) => setItemQty(item.id, e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => updateQty(item.id, 1)}
                          aria-label="Tambah jumlah"
                          className="px-sm py-base hover:bg-surface-variant transition-colors font-bold"
                        >
                          +
                        </button>
                      </div>
                      <span className="text-on-surface-variant text-body-sm">
                        Subtotal:{" "}
                        <strong className="text-primary">
                          {formatRupiah(unitPrice * item.qty)}
                        </strong>
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Data Penerima & Alamat Pengiriman */}
          <div className="bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-md">
            <h2 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
              <MaterialIcon name="person_pin_circle" className="text-secondary" />
              Data Penerima &amp; Alamat Pengiriman
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
              <div>
                <label className="block text-xs font-semibold text-primary mb-1">
                  Nama Lengkap <span className="text-error">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={customer.name}
                  onChange={handleFieldChange("name")}
                  placeholder="Contoh: Budi Santoso"
                  className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary focus:border-secondary outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-primary mb-1">
                  No. WhatsApp / HP <span className="text-error">*</span>
                </label>
                <input
                  type="tel"
                  required
                  value={customer.phone}
                  onChange={handleFieldChange("phone")}
                  placeholder="Contoh: 081234567890"
                  className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary focus:border-secondary outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-primary mb-1">
                  Email (Opsional)
                </label>
                <input
                  type="email"
                  value={customer.email}
                  onChange={handleFieldChange("email")}
                  placeholder="nama@email.com"
                  className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary focus:border-secondary outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-primary mb-1">
                  Kota / Kabupaten <span className="text-error">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={customer.city}
                  onChange={handleFieldChange("city")}
                  placeholder="Contoh: Jakarta Selatan"
                  className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary focus:border-secondary outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-primary mb-1">
                  Alamat Lengkap <span className="text-error">*</span>
                </label>
                <textarea
                  rows={2}
                  required
                  value={customer.address}
                  onChange={handleFieldChange("address")}
                  placeholder="Nama jalan, nomor rumah/gedung, RT/RW, kecamatan..."
                  className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary focus:border-secondary outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-primary mb-1">
                  Kode Pos (Opsional)
                </label>
                <input
                  type="text"
                  value={customer.postalCode}
                  onChange={handleFieldChange("postalCode")}
                  placeholder="Contoh: 12190"
                  className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary focus:border-secondary outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-primary mb-1">
                  Catatan Pengiriman (Opsional)
                </label>
                <input
                  type="text"
                  value={customer.notes}
                  onChange={handleFieldChange("notes")}
                  placeholder="Patokan rumah / pesan kurir"
                  className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary focus:border-secondary outline-none"
                />
              </div>
            </div>
          </div>

          {/* Shipping */}
          <div className="bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-md">
            <h2 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
              <MaterialIcon name="local_shipping" className="text-secondary" />
              Pilih Ekspedisi Pengiriman
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
              {SHIPPING_OPTIONS.map((opt) => (
                <label
                  key={opt.id}
                  className={`relative flex cursor-pointer rounded-lg border p-md transition-colors ${
                    shipping === opt.id
                      ? "border-secondary bg-surface-container-low"
                      : "border-outline-variant hover:bg-surface-container-low"
                  }`}
                >
                  <input
                    checked={shipping === opt.id}
                    className="hidden"
                    name="shipping"
                    type="radio"
                    value={opt.id}
                    onChange={(e) => setShipping(e.target.value)}
                  />
                  <div className="flex w-full items-center justify-between gap-sm">
                    <div>
                      <p className="font-bold text-primary text-sm">{opt.name}</p>
                      <p className="text-xs text-on-surface-variant">{opt.eta}</p>
                    </div>
                    <p className="text-secondary font-bold text-sm">
                      {formatRupiah(opt.price)}
                    </p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Payment: Manual Bank Transfer */}
          <div className="bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-md">
            <div className="flex flex-wrap items-center justify-between gap-xs">
              <h2 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
                <MaterialIcon name="account_balance" className="text-secondary" />
                Metode Pembayaran — Transfer Bank Manual
              </h2>
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-secondary/10 text-secondary">
                Verifikasi Manual Admin
              </span>
            </div>

            {bankLoading ? (
              <p className="text-body-sm text-on-surface-variant">
                Memuat daftar rekening bank tujuan...
              </p>
            ) : bankError ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-sm text-amber-900 text-body-sm">
                {bankError}
              </div>
            ) : bankAccounts.length === 0 ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-sm text-amber-900 text-body-sm">
                Belum ada rekening bank aktif yang diatur oleh admin. Silakan tambahkan rekening di menu{" "}
                <strong>Admin → Profil Toko &amp; Pembayaran</strong>.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                {bankAccounts.map((bank) => {
                  const isSelected = selectedBankId === bank.id;
                  return (
                    <label
                      key={bank.id}
                      className={`cursor-pointer rounded-xl border p-sm transition-all flex items-start gap-sm ${
                        isSelected
                          ? "border-secondary bg-surface-container-low ring-1 ring-secondary"
                          : "border-outline-variant hover:border-secondary/60"
                      }`}
                    >
                      <input
                        type="radio"
                        name="bankAccount"
                        value={bank.id}
                        checked={isSelected}
                        onChange={() => setSelectedBankId(bank.id)}
                        className="mt-1 text-secondary focus:ring-secondary"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-xs">
                          <span className="font-bold text-primary text-sm">
                            Bank {bank.bank_name}
                          </span>
                          {isSelected && (
                            <MaterialIcon
                              name="check_circle"
                              className="text-secondary text-[18px]"
                              fill={1}
                            />
                          )}
                        </div>
                        <p className="font-mono text-sm font-semibold text-on-surface mt-0.5">
                          {bank.account_number}
                        </p>
                        <p className="text-xs text-on-surface-variant truncate">
                          a.n. {bank.account_holder}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}

            {/* Opsi Lain: Segera Hadir */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm pt-xs">
              <div className="flex items-center justify-between gap-sm border border-outline-variant/60 bg-surface-container-low/50 p-sm rounded-lg opacity-60 cursor-not-allowed">
                <div className="flex items-center gap-sm">
                  <div className="w-8 h-8 rounded-full bg-outline/30 text-on-surface-variant flex items-center justify-center">
                    <MaterialIcon name="qr_code_2" className="text-sm" />
                  </div>
                  <span className="font-semibold text-sm text-on-surface-variant">
                    QRIS
                  </span>
                </div>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-outline-variant/40 text-on-surface-variant">
                  Segera Hadir
                </span>
              </div>
              <div className="flex items-center justify-between gap-sm border border-outline-variant/60 bg-surface-container-low/50 p-sm rounded-lg opacity-60 cursor-not-allowed">
                <div className="flex items-center gap-sm">
                  <div className="w-8 h-8 rounded-full bg-outline/30 text-on-surface-variant flex items-center justify-center">
                    <MaterialIcon name="account_balance_wallet" className="text-sm" />
                  </div>
                  <span className="font-semibold text-sm text-on-surface-variant">
                    E-Wallet
                  </span>
                </div>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-outline-variant/40 text-on-surface-variant">
                  Segera Hadir
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column */}
        <div className="lg:col-span-4">
          <div className="sticky top-24 space-y-md">
            {/* Promo */}
            <div className="bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-sm">
              <label className="font-bold text-primary text-sm">
                Kupon &amp; Diskon
              </label>
              <div className="flex gap-xs">
                <input
                  className="flex-grow border border-outline rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary focus:border-secondary outline-none transition-all"
                  placeholder="Masukkan kode promo"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value)}
                  type="text"
                />
                <button
                  type="button"
                  onClick={handleApplyPromo}
                  className="bg-primary text-white px-md py-xs rounded-lg font-bold text-sm hover:bg-primary-container transition-colors"
                >
                  Terapkan
                </button>
              </div>
              {promoMessage && (
                <p
                  className={`text-xs font-medium ${
                    promoMessage.type === "success"
                      ? "text-emerald-700"
                      : "text-error"
                  }`}
                >
                  {promoMessage.text}
                </p>
              )}
              <div className="flex items-center gap-xs p-xs bg-surface-container border border-dashed border-secondary rounded-lg">
                <MaterialIcon
                  name="confirmation_number"
                  className="text-secondary text-sm"
                />
                <span className="text-xs text-on-surface-variant font-medium">
                  Hemat Rp 50.000 dengan &quot;PROMONTHLY&quot;
                </span>
              </div>
            </div>

            {/* Summary */}
            <div className="bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-md">
              <h2 className="font-headline-sm text-lg text-primary">
                Ringkasan Belanja
              </h2>
              <div className="space-y-sm text-body-sm">
                <div className="flex justify-between text-on-surface-variant">
                  <span>Total Harga ({totalQty} barang)</span>
                  <span>{formatRupiah(subtotal)}</span>
                </div>
                <div className="flex justify-between text-on-surface-variant">
                  <span>Total Ongkos Kirim</span>
                  <span>{formatRupiah(shippingCost)}</span>
                </div>
                {discount > 0 && (
                  <div className="flex justify-between text-error font-medium">
                    <span>Diskon Promo ({appliedPromo})</span>
                    <span>- {formatRupiah(discount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-on-surface-variant">
                  <span>Biaya Layanan</span>
                  <span>{formatRupiah(serviceFee)}</span>
                </div>
                <hr className="border-outline-variant" />
                <div className="flex justify-between items-center pt-xs">
                  <span className="font-bold text-primary text-lg">
                    Total Tagihan
                  </span>
                  <span className="font-bold text-secondary text-xl">
                    {formatRupiah(total)}
                  </span>
                </div>
              </div>

              {submitError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-sm py-xs text-xs text-red-700">
                  {submitError}
                </div>
              )}

              <button
                type="submit"
                disabled={!hasItems || submitting || !selectedBankId}
                className="w-full bg-secondary text-white py-md rounded-xl font-bold text-lg hover:bg-secondary-container hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-xs"
              >
                {submitting ? (
                  <>
                    <MaterialIcon name="progress_activity" className="animate-spin text-[20px]" />
                    Membuat Pesanan...
                  </>
                ) : (
                  <>
                    <MaterialIcon name="payments" className="text-[20px]" />
                    Bayar Sekarang
                  </>
                )}
              </button>

              <div className="flex items-center justify-center gap-xs text-[10px] text-outline uppercase tracking-widest font-bold pt-xs">
                <MaterialIcon name="verified_user" className="text-xs" />
                Transfer Bank Manual &amp; Verifikasi Admin
              </div>
            </div>
          </div>
        </div>
      </form>
    </main>
  );
}
