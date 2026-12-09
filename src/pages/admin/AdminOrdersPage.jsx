import { useEffect, useState, useCallback } from "react";
import MaterialIcon from "../../components/MaterialIcon";
import {
  fetchAdminOrders,
  updateAdminOrderStatus,
} from "../../services/orders";
import {
  formatRupiah,
  formatDateTime,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
  normalizeWhatsAppNumber,
} from "../../lib/format";

const ORDER_STATUS_OPTIONS = [
  { value: "pending_payment", label: "Menunggu Pembayaran" },
  { value: "waiting_verification", label: "Menunggu Verifikasi" },
  { value: "paid", label: "Pembayaran Lunas" },
  { value: "processing", label: "Sedang Diproses" },
  { value: "shipped", label: "Dalam Pengiriman" },
  { value: "completed", label: "Selesai" },
  { value: "cancelled", label: "Dibatalkan" },
];

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [search, setSearch] = useState("");

  const [selectedOrder, setSelectedOrder] = useState(null);
  const [nextStatus, setNextStatus] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [updating, setUpdating] = useState(false);
  const [updateMsg, setUpdateMsg] = useState(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminOrders({
        orderStatus: statusFilter,
        paymentStatus: paymentFilter,
        search,
      });
      setOrders(data);
    } catch (err) {
      setError(err?.message || "Gagal memuat daftar pesanan.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, paymentFilter, search]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const openDetail = (order) => {
    setSelectedOrder(order);
    setNextStatus(order.order_status);
    setTrackingNumber(order.tracking_number || "");
    setUpdateMsg(null);
  };

  const handleSaveOrderStatus = async (e) => {
    e.preventDefault();
    if (!selectedOrder) return;
    setUpdating(true);
    setUpdateMsg(null);
    try {
      const updated = await updateAdminOrderStatus(selectedOrder.id, {
        order_status: nextStatus,
        tracking_number: trackingNumber,
      });
      setSelectedOrder(updated);
      setOrders((prev) =>
        prev.map((o) => (o.id === updated.id ? updated : o))
      );
      setUpdateMsg({ type: "success", text: "Status pesanan diperbarui." });
    } catch (err) {
      setUpdateMsg({
        type: "error",
        text: err?.message || "Gagal memperbarui status pesanan.",
      });
    } finally {
      setUpdating(false);
    }
  };

  const totalRevenue = orders
    .filter((o) => o.payment_status === "verified" && o.order_status !== "cancelled")
    .reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);
  const pendingPayCount = orders.filter((o) => o.payment_status === "unpaid").length;
  const waitingVerifCount = orders.filter(
    (o) => o.payment_status === "waiting_verification"
  ).length;
  const completedCount = orders.filter((o) => o.order_status === "completed").length;

  return (
    <div className="space-y-md">
      <header className="flex flex-wrap items-end justify-between gap-sm">
        <div>
          <h2 className="font-headline-md text-headline-md text-primary font-bold">
            Manajemen Pesanan
          </h2>
          <p className="text-body-sm text-on-surface-variant">
            Pantau pesanan masuk, perbarui status pengiriman, dan input nomor resi.
          </p>
        </div>
        <button
          type="button"
          onClick={loadOrders}
          className="inline-flex items-center gap-xs bg-white border border-outline-variant hover:border-secondary px-sm py-xs rounded-lg text-xs font-bold text-primary transition-colors"
        >
          <MaterialIcon name="refresh" className="text-[16px]" />
          Muat Ulang
        </button>
      </header>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-md">
        <div className="bg-white rounded-xl border border-outline-variant p-md shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Omzet Terverifikasi
          </p>
          <p className="font-headline-sm text-2xl font-bold text-primary mt-1">
            {formatRupiah(totalRevenue)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-md shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Total Pesanan Ditampilkan
          </p>
          <p className="font-headline-sm text-2xl font-bold text-primary mt-1">
            {orders.length}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-md shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Menunggu Verifikasi / Bayar
          </p>
          <p className="font-headline-sm text-2xl font-bold text-secondary mt-1">
            {waitingVerifCount} / {pendingPayCount}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-md shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Pesanan Selesai
          </p>
          <p className="font-headline-sm text-2xl font-bold text-emerald-700 mt-1">
            {completedCount}
          </p>
        </div>
      </div>

      {/* Filters */}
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
            placeholder="Cari nomor pesanan, nama, atau no. HP..."
            className="w-full border border-outline-variant rounded-lg pl-9 pr-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="border border-outline-variant rounded-lg px-sm py-xs text-body-sm bg-white outline-none focus:ring-2 focus:ring-secondary"
        >
          <option value="all">Semua Status Pesanan</option>
          {ORDER_STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <select
          value={paymentFilter}
          onChange={(e) => setPaymentFilter(e.target.value)}
          className="border border-outline-variant rounded-lg px-sm py-xs text-body-sm bg-white outline-none focus:ring-2 focus:ring-secondary"
        >
          <option value="all">Semua Status Bayar</option>
          <option value="unpaid">Belum Dibayar</option>
          <option value="waiting_verification">Menunggu Verifikasi</option>
          <option value="verified">Terverifikasi</option>
          <option value="rejected">Ditolak</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-sm text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Orders Table */}
      <div className="bg-white rounded-xl border border-outline-variant shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body-sm border-collapse">
            <thead>
              <tr className="bg-surface-container-low border-b border-outline-variant text-xs text-on-surface-variant uppercase">
                <th className="py-sm px-md">Pesanan</th>
                <th className="py-sm px-sm">Pelanggan</th>
                <th className="py-sm px-sm">Total &amp; Bank</th>
                <th className="py-sm px-sm">Pembayaran</th>
                <th className="py-sm px-sm">Status Pesanan</th>
                <th className="py-sm px-md text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-lg text-center text-on-surface-variant">
                    Memuat data pesanan...
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-lg text-center text-on-surface-variant">
                    Belum ada pesanan yang sesuai filter.
                  </td>
                </tr>
              ) : (
                orders.map((order) => {
                  const oMeta =
                    ORDER_STATUS_META[order.order_status] ||
                    ORDER_STATUS_META.pending_payment;
                  const pMeta =
                    PAYMENT_STATUS_META[order.payment_status] ||
                    PAYMENT_STATUS_META.unpaid;
                  return (
                    <tr key={order.id} className="hover:bg-surface-container-low/40">
                      <td className="py-sm px-md">
                        <p className="font-mono font-bold text-primary text-xs">
                          {order.order_number}
                        </p>
                        <p className="text-[11px] text-on-surface-variant">
                          {formatDateTime(order.created_at)}
                        </p>
                      </td>
                      <td className="py-sm px-sm">
                        <p className="font-semibold text-primary">
                          {order.customer_name}
                        </p>
                        <p className="text-xs text-on-surface-variant">
                          {order.customer_phone}
                        </p>
                      </td>
                      <td className="py-sm px-sm">
                        <p className="font-bold text-secondary">
                          {formatRupiah(order.total_amount)}
                        </p>
                        <p className="text-xs text-on-surface-variant">
                          Bank {order.bank_name_snapshot || "-"}
                        </p>
                      </td>
                      <td className="py-sm px-sm">
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${pMeta.className}`}
                        >
                          {pMeta.label}
                        </span>
                      </td>
                      <td className="py-sm px-sm">
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${oMeta.className}`}
                        >
                          {oMeta.label}
                        </span>
                      </td>
                      <td className="py-sm px-md text-right">
                        <button
                          type="button"
                          onClick={() => openDetail(order)}
                          className="bg-surface-container-low border border-outline-variant hover:border-secondary text-primary px-sm py-1 rounded-lg text-xs font-bold transition-colors"
                        >
                          Detail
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

      {/* Modal Detail Pesanan */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-sm">
          <div className="bg-white rounded-2xl border border-outline-variant shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-md space-y-md">
            <div className="flex items-start justify-between gap-sm border-b border-outline-variant pb-sm">
              <div>
                <h3 className="font-headline-sm text-lg text-primary font-bold">
                  Detail Pesanan {selectedOrder.order_number}
                </h3>
                <p className="text-xs text-on-surface-variant">
                  Dibuat: {formatDateTime(selectedOrder.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-1 text-on-surface-variant hover:text-primary"
              >
                <MaterialIcon name="close" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-md text-body-sm">
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase text-on-surface-variant">
                  Pelanggan &amp; Alamat
                </p>
                <p className="font-bold text-primary">{selectedOrder.customer_name}</p>
                <p>{selectedOrder.customer_phone}</p>
                {selectedOrder.customer_email && <p>{selectedOrder.customer_email}</p>}
                <p className="text-on-surface-variant">
                  {selectedOrder.shipping_address}, {selectedOrder.shipping_city}{" "}
                  {selectedOrder.shipping_postal_code || ""}
                </p>
                {selectedOrder.shipping_notes && (
                  <p className="text-xs italic text-on-surface-variant">
                    Catatan: {selectedOrder.shipping_notes}
                  </p>
                )}
                <a
                  href={`https://wa.me/${normalizeWhatsAppNumber(
                    selectedOrder.customer_phone
                  )}?text=${encodeURIComponent(
                    `Halo ${selectedOrder.customer_name}, kami dari Admin ProMarket terkait pesanan ${selectedOrder.order_number}.`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:underline pt-1"
                >
                  <MaterialIcon name="chat" className="text-[16px]" />
                  Hubungi via WhatsApp
                </a>
              </div>
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase text-on-surface-variant">
                  Pembayaran &amp; Ekspedisi
                </p>
                <p>
                  Ekspedisi: <strong>{selectedOrder.shipping_method}</strong>
                </p>
                <p>
                  Bank Tujuan:{" "}
                  <strong>
                    Bank {selectedOrder.bank_name_snapshot} ({selectedOrder.bank_account_number_snapshot})
                  </strong>
                </p>
                <p>
                  Total Tagihan:{" "}
                  <strong className="text-secondary">
                    {formatRupiah(selectedOrder.total_amount)}
                  </strong>
                </p>
              </div>
            </div>

            <div className="border-t border-outline-variant pt-sm">
              <p className="text-xs font-bold uppercase text-on-surface-variant mb-xs">
                Daftar Produk ({selectedOrder.order_items?.length || 0})
              </p>
              <div className="divide-y divide-outline-variant/60 text-body-sm">
                {(selectedOrder.order_items || []).map((item) => (
                  <div key={item.id} className="py-xs flex justify-between gap-sm">
                    <span>
                      {item.product_name}{" "}
                      <span className="text-xs text-on-surface-variant">
                        × {item.quantity}
                      </span>
                    </span>
                    <span className="font-semibold">
                      {formatRupiah(item.subtotal)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Update Status Form */}
            <form
              onSubmit={handleSaveOrderStatus}
              className="border-t border-outline-variant pt-sm space-y-sm"
            >
              <p className="text-xs font-bold uppercase text-on-surface-variant">
                Perbarui Status Pesanan &amp; Pengiriman
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Status Pesanan
                  </label>
                  <select
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value)}
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm bg-white outline-none focus:ring-2 focus:ring-secondary"
                  >
                    {ORDER_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Nomor Resi (Opsional)
                  </label>
                  <input
                    type="text"
                    value={trackingNumber}
                    onChange={(e) => setTrackingNumber(e.target.value)}
                    placeholder="Masukkan nomor resi ekspedisi"
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                  />
                </div>
              </div>

              {updateMsg && (
                <p
                  className={`text-xs font-medium ${
                    updateMsg.type === "success"
                      ? "text-emerald-700"
                      : "text-error"
                  }`}
                >
                  {updateMsg.text}
                </p>
              )}

              <div className="flex justify-end gap-sm">
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  className="border border-outline-variant px-md py-xs rounded-lg text-xs font-bold text-primary"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={updating}
                  className="bg-secondary text-white px-md py-xs rounded-lg text-xs font-bold hover:bg-secondary-container disabled:opacity-50"
                >
                  {updating ? "Menyimpan..." : "Simpan Status"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
