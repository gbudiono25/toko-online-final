import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import MaterialIcon from "../components/MaterialIcon";
import { getRecentOrders } from "../services/orders";
import { formatRupiah, formatDateTime } from "../lib/format";

export default function OrdersHistoryPage() {
  const navigate = useNavigate();
  const recentOrders = getRecentOrders();
  const [orderNumber, setOrderNumber] = useState("");
  const [accessToken, setAccessToken] = useState("");

  const handleLookup = (e) => {
    e.preventDefault();
    if (!orderNumber.trim()) return;
    const query = accessToken.trim()
      ? `?token=${encodeURIComponent(accessToken.trim())}`
      : "";
    navigate(`/order/${encodeURIComponent(orderNumber.trim())}${query}`);
  };

  return (
    <main className="max-w-3xl mx-auto px-gutter py-lg min-h-[70vh] space-y-md">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-headline-sm text-headline-sm text-primary">
            Pesanan Saya
          </h1>
          <p className="text-body-sm text-on-surface-variant">
            Cek status pembayaran, instruksi transfer, atau unggah bukti transfer Anda.
          </p>
        </div>
        <Link
          to="/"
          className="text-sm font-label-md text-secondary hover:underline flex items-center gap-xs"
        >
          <MaterialIcon name="arrow_back" className="text-[18px]" />
          Katalog
        </Link>
      </div>

      {/* Form Cari Pesanan */}
      <form
        onSubmit={handleLookup}
        className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-sm"
      >
        <h2 className="font-headline-sm text-base text-primary">
          Buka Pesanan dengan Nomor Pesanan
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
          <input
            type="text"
            required
            value={orderNumber}
            onChange={(e) => setOrderNumber(e.target.value)}
            placeholder="Nomor Pesanan (mis. PM-20261208-XXXXXX)"
            className="border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
          />
          <input
            type="text"
            value={accessToken}
            onChange={(e) => setAccessToken(e.target.value)}
            placeholder="Kode Akses (opsional jika tersimpan di browser ini)"
            className="border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
          />
        </div>
        <button
          type="submit"
          className="bg-secondary text-white px-md py-xs rounded-lg font-label-md text-sm hover:bg-secondary-container transition-colors"
        >
          Lihat Status Pesanan
        </button>
      </form>

      {/* Daftar Pesanan Tersimpan di Browser */}
      <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-sm">
        <h2 className="font-headline-sm text-base text-primary">
          Riwayat Pesanan di Perangkat Ini ({recentOrders.length})
        </h2>
        {recentOrders.length === 0 ? (
          <p className="text-body-sm text-on-surface-variant py-md text-center">
            Belum ada pesanan yang dibuat dari perangkat ini.
          </p>
        ) : (
          <div className="divide-y divide-outline-variant">
            {recentOrders.map((item) => (
              <div
                key={item.orderNumber}
                className="py-sm flex flex-wrap items-center justify-between gap-sm"
              >
                <div>
                  <p className="font-bold text-primary font-mono text-sm">
                    {item.orderNumber}
                  </p>
                  <p className="text-xs text-on-surface-variant">
                    {item.customerName || "Pelanggan"} •{" "}
                    {formatDateTime(item.createdAt)} •{" "}
                    <strong className="text-secondary">
                      {formatRupiah(item.totalAmount)}
                    </strong>
                  </p>
                </div>
                <Link
                  to={`/order/${encodeURIComponent(
                    item.orderNumber
                  )}?token=${encodeURIComponent(item.accessToken || "")}`}
                  className="bg-surface-container-low border border-outline-variant hover:border-secondary text-primary px-sm py-xs rounded-lg text-xs font-bold transition-colors"
                >
                  Detail &amp; Pembayaran
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
