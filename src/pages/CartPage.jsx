import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useCart } from "../context/CartContext";
import MaterialIcon from "../components/MaterialIcon";
import { formatRupiah, parsePriceNumber } from "../lib/format";

export default function CartPage() {
  const navigate = useNavigate();
  const {
    items,
    totalQty,
    subtotal,
    promoCode,
    discountAmount,
    applyPromoCode,
    updateQty,
    setItemQty,
    removeFromCart,
  } = useCart();

  const [promoInput, setPromoInput] = useState(promoCode || "");
  const [promoMessage, setPromoMessage] = useState(
    promoCode
      ? {
          type: "success",
          text: `Kode ${promoCode} sedang diterapkan (-${formatRupiah(discountAmount)}).`,
        }
      : null
  );

  const hasItems = items.length > 0;
  const estimatedSubtotalAfterDiscount = hasItems
    ? Math.max(0, subtotal - discountAmount)
    : 0;

  const handleApplyPromo = (e) => {
    e.preventDefault();
    const result = applyPromoCode(promoInput);
    if (!result.message) {
      setPromoMessage(null);
      return;
    }
    setPromoMessage({
      type: result.ok ? "success" : "error",
      text: result.message,
    });
  };

  return (
    <main className="max-w-container-max mx-auto px-gutter py-lg min-h-screen">
      {/* Stepper 2 Langkah */}
      <div className="flex flex-wrap items-center gap-xs text-xs font-semibold text-on-surface-variant mb-md">
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary text-white">
          1. Keranjang
        </span>
        <MaterialIcon name="chevron_right" className="text-[16px]" />
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-container text-on-surface-variant">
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
            Keranjang Belanja
          </h1>
          <p className="text-body-sm text-on-surface-variant">
            Periksa daftar produk dan jumlah pesanan Anda sebelum melanjutkan ke tahap pemesanan.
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-lg">
        {/* Left Column: Daftar Produk */}
        <div className="lg:col-span-8 space-y-md">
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
        </div>

        {/* Right Column: Kupon & Ringkasan */}
        <div className="lg:col-span-4">
          <div className="sticky top-24 space-y-md">
            {/* Kupon */}
            <form
              onSubmit={handleApplyPromo}
              className="bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-sm"
            >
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
                  type="submit"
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
            </form>

            {/* Ringkasan Belanja */}
            <div className="bg-white p-md rounded-xl border border-outline-variant shadow-sm space-y-md">
              <h2 className="font-headline-sm text-lg text-primary">
                Ringkasan Belanja
              </h2>
              <div className="space-y-sm text-body-sm">
                <div className="flex justify-between text-on-surface-variant">
                  <span>Subtotal Produk ({totalQty} barang)</span>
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
                  <span className="italic text-xs">Akan dikonfirmasi toko</span>
                </div>
                <hr className="border-outline-variant" />
                <div className="flex justify-between items-center pt-xs">
                  <span className="font-bold text-primary">
                    Subtotal Sementara
                  </span>
                  <span className="font-bold text-secondary text-xl">
                    {formatRupiah(estimatedSubtotalAfterDiscount)}
                  </span>
                </div>
              </div>

              <div className="rounded-lg bg-surface-container-low border border-outline-variant p-sm text-xs text-on-surface-variant flex items-start gap-xs">
                <MaterialIcon
                  name="info"
                  className="text-secondary text-[16px] mt-0.5 flex-shrink-0"
                />
                <span>
                  Belum termasuk ongkos kirim. Setelah pesanan dibuat, toko akan mengecek ketersediaan stok dan mengonfirmasi tagihan final sebelum Anda melakukan transfer.
                </span>
              </div>

              <button
                type="button"
                disabled={!hasItems}
                onClick={() => navigate("/checkout")}
                className="w-full bg-secondary text-white py-md rounded-xl font-bold text-base hover:bg-secondary-container hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-xs"
              >
                <span>Lanjut ke Pemesanan</span>
                <MaterialIcon name="arrow_forward" className="text-[20px]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
