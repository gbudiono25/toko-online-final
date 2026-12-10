import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useCart } from "../context/CartContext";
import MaterialIcon from "../components/MaterialIcon";
import { formatRupiah, parsePriceNumber } from "../lib/format";
import { createOrder, saveRecentOrder } from "../services/orders";
import { triggerOrderEmail } from "../services/emailNotifications";

function generateRequestId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const SHIPPING_PREFERENCES = [
  {
    id: "reg",
    name: "Reguler (J&T / JNE / SiCepat)",
    desc: "Estimasi 2-4 hari kerja — ongkos kirim dikonfirmasi toko",
  },
  {
    id: "exp",
    name: "Ekspres / Next Day",
    desc: "Pengiriman lebih cepat — ongkos kirim dikonfirmasi toko",
  },
  {
    id: "inst",
    name: "Kurir Instan / Same Day",
    desc: "Khusus area terjangkau — ongkos kirim dikonfirmasi toko",
  },
  {
    id: "cargo",
    name: "Kargo (barang besar/berat)",
    desc: "Hemat untuk paket besar/berat — ongkos kirim dikonfirmasi toko",
  },
  {
    id: "mobil_toko",
    name: "Mobil Toko",
    desc: "Pengiriman langsung armada toko — jadwal & biaya dikonfirmasi toko",
  },
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function CheckoutPage() {
  const navigate = useNavigate();
  const {
    items,
    totalQty,
    subtotal,
    promoCode,
    discountAmount,
    clearCart,
    showToast,
  } = useCart();

  const [shippingPref, setShippingPref] = useState(SHIPPING_PREFERENCES[0].id);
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
  const submittingRef = useRef(false);
  const clientRequestIdRef = useRef(generateRequestId());

  const cartSignature = items
    .map((it) => `${it.id}:${it.qty}`)
    .join("|")
    .concat(`|${promoCode}`);

  useEffect(() => {
    clientRequestIdRef.current = generateRequestId();
  }, [cartSignature]);

  const hasItems = items.length > 0;
  const selectedShipping =
    SHIPPING_PREFERENCES.find((s) => s.id === shippingPref) ||
    SHIPPING_PREFERENCES[0];
  const provisionalTotal = hasItems
    ? Math.max(0, subtotal - discountAmount)
    : 0;

  const handleFieldChange = (field) => (e) => {
    setCustomer((prev) => ({ ...prev, [field]: e.target.value }));
    if (submitError) setSubmitError(null);
  };

  const handleCreateOrder = async (e) => {
    e.preventDefault();
    if (submittingRef.current || submitting) return;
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
    if (!customer.email.trim() || !EMAIL_REGEX.test(customer.email.trim())) {
      setSubmitError("Alamat email yang valid wajib diisi untuk pengiriman ringkasan & tautan pesanan.");
      return;
    }
    if (!customer.address.trim() || !customer.city.trim()) {
      setSubmitError("Alamat lengkap dan Kota/Kabupaten wajib diisi.");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        client_request_id: clientRequestIdRef.current,
        customer_name: customer.name.trim(),
        customer_phone: customer.phone.trim(),
        customer_email: customer.email.trim(),
        shipping_address: customer.address.trim(),
        shipping_city: customer.city.trim(),
        shipping_postal_code: customer.postalCode.trim(),
        shipping_notes: customer.notes.trim(),
        shipping_method: selectedShipping.name,
        shipping_cost: 0,
        promo_code: promoCode || "",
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
      if (!created?.order_number || !created?.access_token) {
        throw new Error("Respons server tidak lengkap saat membuat pesanan.");
      }

      saveRecentOrder({
        orderNumber: created.order_number,
        accessToken: created.access_token,
        totalAmount: created.total_amount ?? provisionalTotal,
        customerName: customer.name.trim(),
        createdAt: new Date().toISOString(),
      });

      // Picu email ringkasan pesanan & notifikasi admin secara non-blocking
      triggerOrderEmail({
        orderId: created.id,
        orderNumber: created.order_number,
        accessToken: created.access_token,
        eventType: "order_created",
        eventRef: created.id,
      });

      clearCart();
      clientRequestIdRef.current = generateRequestId();
      showToast(`Pesanan ${created.order_number} berhasil dibuat!`);
      navigate(
        `/order/${encodeURIComponent(created.order_number)}?token=${encodeURIComponent(
          created.access_token
        )}`
      );
    } catch (err) {
      console.error("[Checkout] Gagal membuat pesanan:", err);
      setSubmitError(
        err?.message ||
          "Pesanan belum dapat diproses saat ini. Silakan coba lagi beberapa saat."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!hasItems) {
    return (
      <main className="max-w-2xl mx-auto px-gutter py-xl min-h-[60vh]">
        <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-lg text-center space-y-sm">
          <MaterialIcon
            name="shopping_bag"
            className="text-[48px] text-outline-variant"
          />
          <h1 className="font-headline-sm text-lg text-primary">
            Keranjang Belanja Kosong
          </h1>
          <p className="text-body-sm text-on-surface-variant">
            Silakan pilih produk terlebih dahulu sebelum membuat pesanan.
          </p>
          <div className="flex justify-center gap-sm pt-xs">
            <Link
              to="/"
              className="bg-secondary text-white px-md py-xs rounded-lg font-label-md text-sm hover:bg-secondary-container"
            >
              Lihat Katalog Produk
            </Link>
            <Link
              to="/orders"
              className="border border-outline-variant text-primary px-md py-xs rounded-lg font-label-md text-sm hover:border-secondary"
            >
              Pesanan Saya
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="max-w-container-max mx-auto px-gutter py-lg min-h-screen">
      {/* Stepper */}
      <div className="flex flex-wrap items-center gap-xs text-xs font-semibold text-on-surface-variant mb-md">
        <Link
          to="/cart"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-container text-secondary hover:underline"
        >
          1. Keranjang
        </Link>
        <MaterialIcon name="chevron_right" className="text-[16px]" />
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary text-white">
          2. Pemesanan
        </span>
        <MaterialIcon name="chevron_right" className="text-[16px]" />
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-container text-on-surface-variant">
          3. Konfirmasi &amp; Pembayaran
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-sm mb-md">
        <div>
          <h1 className="font-headline-sm text-headline-sm text-primary">
            Pemesanan
          </h1>
          <p className="text-body-sm text-on-surface-variant">
            Lengkapi data pengiriman Anda untuk mengirim pesanan. Pembayaran baru dilakukan setelah toko mengonfirmasi stok dan ongkos kirim final.
          </p>
        </div>
        <Link
          to="/cart"
          className="text-secondary font-label-md text-sm flex items-center gap-xs hover:underline"
        >
          <MaterialIcon name="arrow_back" className="text-[18px]" />
          Kembali ke Keranjang
        </Link>
      </div>

      <form
        onSubmit={handleCreateOrder}
        className="grid grid-cols-1 lg:grid-cols-12 gap-lg"
      >
        {/* Left Column */}
        <div className="lg:col-span-8 space-y-md">
          {/* Data Penerima & Alamat Pengiriman */}
          <div className="bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-md">
            <h2 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
              <MaterialIcon name="person_pin_circle" className="text-secondary" />
              Data Penerima &amp; Alamat Pengiriman
            </h2>
            <p className="text-xs text-on-surface-variant">
              Tidak perlu mendaftar akun. Email dan nomor WhatsApp aktif digunakan untuk mengirim ringkasan pesanan, tagihan final, serta tautan aman untuk membuka detail pesanan Anda.
            </p>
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
                  Email <span className="text-error">*</span>
                </label>
                <input
                  type="email"
                  required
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
                  placeholder="Patokan rumah / pesan untuk toko"
                  className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary focus:border-secondary outline-none"
                />
              </div>
            </div>
          </div>

          {/* Pilihan Metode Pengiriman (termasuk Mobil Toko) */}
          <div className="bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-md">
            <div className="flex flex-wrap items-center justify-between gap-xs">
              <h2 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
                <MaterialIcon name="local_shipping" className="text-secondary" />
                Pilihan Metode Pengiriman
              </h2>
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                Ongkos kirim akan dikonfirmasi toko
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
              {SHIPPING_PREFERENCES.map((opt) => (
                <label
                  key={opt.id}
                  className={`relative flex cursor-pointer rounded-lg border p-sm transition-colors ${
                    shippingPref === opt.id
                      ? "border-secondary bg-surface-container-low ring-1 ring-secondary"
                      : "border-outline-variant hover:bg-surface-container-low"
                  }`}
                >
                  <input
                    checked={shippingPref === opt.id}
                    className="hidden"
                    name="shippingPref"
                    type="radio"
                    value={opt.id}
                    onChange={(e) => setShippingPref(e.target.value)}
                  />
                  <div className="w-full space-y-0.5">
                    <div className="flex items-center justify-between gap-xs">
                      <p className="font-bold text-primary text-sm">{opt.name}</p>
                      {shippingPref === opt.id && (
                        <MaterialIcon
                          name="check_circle"
                          className="text-secondary text-[18px]"
                          fill={1}
                        />
                      )}
                    </div>
                    <p className="text-xs text-on-surface-variant">{opt.desc}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Bagian Pemesanan & Informasi Tahap Pembayaran */}
          <div className="bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-md">
            <h2 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
              <MaterialIcon name="assignment" className="text-secondary" />
              Pemesanan &amp; Tahap Pembayaran
            </h2>

            <div className="rounded-xl bg-surface-container-low border border-outline-variant p-md space-y-xs text-body-sm">
              <p className="font-bold text-primary flex items-center gap-xs">
                <MaterialIcon
                  name="account_balance"
                  className="text-secondary text-[20px]"
                />
                Transfer Bank Manual (Setelah Konfirmasi Toko)
              </p>
              <p className="text-on-surface-variant text-xs leading-relaxed">
                Pada tahap ini Anda <strong>belum perlu melakukan transfer</strong> dan belum perlu memilih rekening atau mengunggah bukti bayar. Setelah pesanan dibuat, toko akan memeriksa ketersediaan stok serta menetapkan ongkos kirim dan tagihan final. Informasi rekening tujuan dan batas pembayaran <strong>H+2 pkl. 23:59 WIB</strong> akan dikirim melalui email serta tampil otomatis di halaman detail pesanan Anda.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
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
                    <MaterialIcon
                      name="account_balance_wallet"
                      className="text-sm"
                    />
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

        {/* Right Column: Ringkasan Pemesanan */}
        <div className="lg:col-span-4">
          <div className="sticky top-24 bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-md">
            <h2 className="font-headline-sm text-lg text-primary">
              Ringkasan Pemesanan
            </h2>

            <div className="divide-y divide-outline-variant/60 max-h-60 overflow-y-auto pr-1">
              {items.map((item) => {
                const unitPrice = parsePriceNumber(item.unitPrice ?? item.price);
                return (
                  <div
                    key={item.id}
                    className="py-xs flex justify-between gap-sm text-body-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-primary line-clamp-1">
                        {item.name}
                      </p>
                      <p className="text-xs text-on-surface-variant">
                        {item.qty} × {formatRupiah(unitPrice)}
                      </p>
                    </div>
                    <p className="font-semibold text-primary whitespace-nowrap">
                      {formatRupiah(unitPrice * item.qty)}
                    </p>
                  </div>
                );
              })}
            </div>

            <hr className="border-outline-variant" />

            <div className="space-y-sm text-body-sm">
              <div className="flex justify-between text-on-surface-variant">
                <span>Subtotal ({totalQty} barang)</span>
                <span>{formatRupiah(subtotal)}</span>
              </div>
              {discountAmount > 0 && (
                <div className="flex justify-between text-error font-medium">
                  <span>Diskon Promo ({promoCode})</span>
                  <span>- {formatRupiah(discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-on-surface-variant">
                <span>Ongkos Kirim</span>
                <span className="font-medium text-amber-800">
                  Rp 0 (Dikonfirmasi toko)
                </span>
              </div>
              <hr className="border-outline-variant" />
              <div className="flex justify-between items-center pt-xs">
                <div>
                  <span className="font-bold text-primary block">
                    Total Sementara
                  </span>
                  <span className="text-[11px] text-on-surface-variant">
                    Belum termasuk ongkos kirim final
                  </span>
                </div>
                <span className="font-bold text-secondary text-xl">
                  {formatRupiah(provisionalTotal)}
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
              disabled={!hasItems || submitting}
              className="w-full bg-secondary text-white py-md rounded-xl font-bold text-lg hover:bg-secondary-container hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-xs"
            >
              {submitting ? (
                <>
                  <MaterialIcon
                    name="progress_activity"
                    className="animate-spin text-[20px]"
                  />
                  Mengirim Pesanan...
                </>
              ) : (
                <>
                  <MaterialIcon name="send" className="text-[20px]" />
                  Buat Pesanan
                </>
              )}
            </button>

            <p className="text-[11px] text-center text-on-surface-variant">
              Pesanan Anda akan diperiksa oleh toko sebelum tagihan final diterbitkan.
            </p>
          </div>
        </div>
      </form>
    </main>
  );
}
