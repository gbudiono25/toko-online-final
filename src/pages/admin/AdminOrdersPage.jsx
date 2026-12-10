import { useEffect, useState, useCallback } from "react";
import MaterialIcon from "../../components/MaterialIcon";
import {
  fetchAdminOrders,
  confirmAdminOrderBill,
  extendAdminPaymentDeadline,
  updateAdminOrderStatus,
} from "../../services/orders";
import { fetchStoreSettings } from "../../services/storeSettings";
import {
  formatRupiah,
  formatDateTime,
  formatDateTimeWIB,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
  normalizeWhatsAppNumber,
} from "../../lib/format";
import {
  isBillConfirmed,
  isPaymentOverdue,
  canAdminEditBill,
  canAdminExtendDeadline,
  computeFinalTotal,
  getEffectivePaymentStatusKey,
} from "../../lib/orderStatus";

const ORDER_STATUS_OPTIONS = [
  { value: "awaiting_store_confirmation", label: "Perlu Konfirmasi Toko" },
  { value: "pending_payment", label: "Menunggu Pembayaran" },
  { value: "waiting_verification", label: "Menunggu Verifikasi Admin" },
  { value: "paid", label: "Pembayaran Lunas" },
  { value: "processing", label: "Sedang Diproses" },
  { value: "shipped", label: "Dalam Pengiriman" },
  { value: "completed", label: "Selesai" },
  { value: "cancelled", label: "Dibatalkan" },
];

function getAdminOrderStatusMeta(status) {
  if (status === "awaiting_store_confirmation") {
    return {
      label: "Perlu Konfirmasi Toko",
      className: "bg-amber-100 text-amber-900 border border-amber-300",
    };
  }
  return (
    ORDER_STATUS_META[status] || ORDER_STATUS_META.awaiting_store_confirmation
  );
}

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState([]);
  const [defaultServiceFee, setDefaultServiceFee] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [search, setSearch] = useState("");

  const [selectedOrder, setSelectedOrder] = useState(null);

  // State Konfirmasi Tagihan Final
  const [billShippingMethod, setBillShippingMethod] = useState("");
  const [billShippingCost, setBillShippingCost] = useState("0");
  const [billServiceFee, setBillServiceFee] = useState("0");
  const [billAdminNote, setBillAdminNote] = useState("");
  const [confirmingBill, setConfirmingBill] = useState(false);
  const [billMsg, setBillMsg] = useState(null);
  const [extendingDeadline, setExtendingDeadline] = useState(false);
  const [extendMsg, setExtendMsg] = useState(null);

  // State Update Status Pesanan & Resi (terpisah dari Status Pembayaran)
  const [nextStatus, setNextStatus] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, settings] = await Promise.all([
        fetchAdminOrders({
          orderStatus: statusFilter,
          paymentStatus: paymentFilter,
          search,
        }),
        fetchStoreSettings().catch(() => null),
      ]);
      setOrders(data);
      if (settings && settings.default_service_fee != null) {
        setDefaultServiceFee(Number(settings.default_service_fee) || 0);
      }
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
    setBillShippingMethod(order.shipping_method || "");
    setBillShippingCost(String(Number(order.shipping_cost) || 0));
    const initialServiceFee = isBillConfirmed(order)
      ? Number(order.service_fee) || 0
      : Number(order.service_fee) || defaultServiceFee;
    setBillServiceFee(String(initialServiceFee));
    setBillAdminNote("");
    setBillMsg(null);
    setExtendMsg(null);

    setNextStatus(order.order_status);
    setTrackingNumber(order.tracking_number || "");
    setStatusMsg(null);
  };

  const handleConfirmBill = async (e) => {
    e.preventDefault();
    if (!selectedOrder) return;

    if (!canAdminEditBill(selectedOrder, selectedOrder.payment_confirmations)) {
      setBillMsg({
        type: "error",
        text: "Tagihan tidak dapat diubah karena bukti pembayaran sudah dikirim atau pembayaran telah diverifikasi.",
      });
      return;
    }

    if (isBillConfirmed(selectedOrder)) {
      const ok = window.confirm(
        "Tagihan final pesanan ini sudah pernah dikonfirmasi. Mengonfirmasi ulang akan memperbarui nilai tagihan final dan mengatur ulang batas pembayaran menjadi H+2 pkl. 23:59 WIB. Lanjutkan?"
      );
      if (!ok) return;
    }

    setConfirmingBill(true);
    setBillMsg(null);
    try {
      const updated = await confirmAdminOrderBill(selectedOrder.id, {
        shipping_cost: Number(billShippingCost) || 0,
        shipping_method: billShippingMethod,
        service_fee: Number(billServiceFee) || 0,
        admin_note: billAdminNote,
      });

      const merged = {
        ...selectedOrder,
        ...updated,
      };
      setSelectedOrder(merged);
      setNextStatus(merged.order_status);
      setOrders((prev) =>
        prev.map((o) => (o.id === merged.id ? merged : o))
      );
      setBillMsg({
        type: "success",
        text: `Tagihan final ${formatRupiah(
          merged.total_amount
        )} dikonfirmasi. Batas pembayaran ditetapkan hingga ${formatDateTimeWIB(
          merged.payment_due_at
        )}.`,
      });
    } catch (err) {
      setBillMsg({
        type: "error",
        text: err?.message || "Gagal mengonfirmasi tagihan final.",
      });
    } finally {
      setConfirmingBill(false);
    }
  };

  const handleExtendDeadline = async () => {
    if (!selectedOrder) return;
    const ok = window.confirm(
      "Perpanjang batas pembayaran pesanan ini hingga H+2 pkl. 23:59 WIB tanpa mengubah nilai tagihan?"
    );
    if (!ok) return;

    setExtendingDeadline(true);
    setExtendMsg(null);
    try {
      const updated = await extendAdminPaymentDeadline(selectedOrder.id, {
        admin_note: billAdminNote || "Batas pembayaran diperpanjang oleh admin",
      });
      const merged = {
        ...selectedOrder,
        ...updated,
      };
      setSelectedOrder(merged);
      setOrders((prev) =>
        prev.map((o) => (o.id === merged.id ? merged : o))
      );
      setExtendMsg({
        type: "success",
        text: `Batas pembayaran berhasil diperpanjang hingga ${formatDateTimeWIB(
          merged.payment_due_at
        )}.`,
      });
    } catch (err) {
      setExtendMsg({
        type: "error",
        text: err?.message || "Gagal memperpanjang batas pembayaran.",
      });
    } finally {
      setExtendingDeadline(false);
    }
  };

  const handleSaveOrderStatus = async (e) => {
    e.preventDefault();
    if (!selectedOrder) return;
    setUpdatingStatus(true);
    setStatusMsg(null);
    try {
      const updated = await updateAdminOrderStatus(selectedOrder.id, {
        order_status: nextStatus,
        tracking_number: trackingNumber,
      });
      setSelectedOrder(updated);
      setOrders((prev) =>
        prev.map((o) => (o.id === updated.id ? updated : o))
      );
      setStatusMsg({ type: "success", text: "Status pesanan diperbarui." });
    } catch (err) {
      setStatusMsg({
        type: "error",
        text: err?.message || "Gagal memperbarui status pesanan.",
      });
    } finally {
      setUpdatingStatus(false);
    }
  };

  const awaitingConfirmCount = orders.filter(
    (o) => !isBillConfirmed(o) && o.order_status !== "cancelled"
  ).length;
  const waitingPayCount = orders.filter(
    (o) =>
      isBillConfirmed(o) &&
      o.payment_status === "unpaid" &&
      o.order_status !== "cancelled"
  ).length;
  const waitingVerifCount = orders.filter(
    (o) => o.payment_status === "waiting_verification"
  ).length;
  const totalRevenue = orders
    .filter(
      (o) => o.payment_status === "verified" && o.order_status !== "cancelled"
    )
    .reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);

  const previewFinalTotal = selectedOrder
    ? computeFinalTotal({
        subtotal: selectedOrder.subtotal,
        shippingCost: billShippingCost,
        serviceFee: billServiceFee,
        discountAmount: selectedOrder.discount_amount,
      })
    : 0;

  return (
    <div className="space-y-md">
      <header className="flex flex-wrap items-end justify-between gap-sm">
        <div>
          <h2 className="font-headline-md text-headline-md text-primary font-bold">
            Manajemen Pesanan
          </h2>
          <p className="text-body-sm text-on-surface-variant">
            Periksa pesanan masuk, tetapkan ongkos kirim &amp; konfirmasi tagihan final (batas bayar H+2 pkl. 23:59 WIB), serta kelola status pengiriman.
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
            Perlu Konfirmasi Toko
          </p>
          <p className="font-headline-sm text-2xl font-bold text-amber-700 mt-1">
            {awaitingConfirmCount}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-md shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Menunggu Pembayaran
          </p>
          <p className="font-headline-sm text-2xl font-bold text-primary mt-1">
            {waitingPayCount}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-md shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Menunggu Verifikasi Bukti
          </p>
          <p className="font-headline-sm text-2xl font-bold text-secondary mt-1">
            {waitingVerifCount}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-outline-variant p-md shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant">
            Omzet Terverifikasi
          </p>
          <p className="font-headline-sm text-2xl font-bold text-emerald-700 mt-1">
            {formatRupiah(totalRevenue)}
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
          <option value="all">Semua Status Pembayaran</option>
          <option value="unpaid">Belum Dibayar</option>
          <option value="waiting_verification">Menunggu Verifikasi</option>
          <option value="verified">Terverifikasi</option>
          <option value="rejected">Bukti Ditolak</option>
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
                <th className="py-sm px-sm">Tagihan</th>
                <th className="py-sm px-sm">Status Pesanan</th>
                <th className="py-sm px-sm">Status Pembayaran</th>
                <th className="py-sm px-md text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {loading ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-lg text-center text-on-surface-variant"
                  >
                    Memuat data pesanan...
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-lg text-center text-on-surface-variant"
                  >
                    Belum ada pesanan yang sesuai filter.
                  </td>
                </tr>
              ) : (
                orders.map((order) => {
                  const billOk = isBillConfirmed(order);
                  const overdue = isPaymentOverdue(
                    order,
                    order.payment_confirmations || []
                  );
                  const oMeta = getAdminOrderStatusMeta(order.order_status);
                  const pKey = getEffectivePaymentStatusKey(
                    order,
                    order.payment_confirmations || []
                  );
                  const pMeta =
                    PAYMENT_STATUS_META[pKey] || PAYMENT_STATUS_META.unpaid;

                  return (
                    <tr
                      key={order.id}
                      className="hover:bg-surface-container-low/40"
                    >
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
                        {billOk ? (
                          <>
                            <p className="font-bold text-secondary">
                              {formatRupiah(order.total_amount)}
                            </p>
                            <p className="text-[11px] text-on-surface-variant">
                              Ongkir: {formatRupiah(order.shipping_cost)}
                              {overdue ? " • Lewat batas" : ""}
                            </p>
                          </>
                        ) : (
                          <>
                            <p className="font-semibold text-on-surface-variant">
                              Subtotal {formatRupiah(order.subtotal)}
                            </p>
                            <p className="text-[11px] text-amber-700 font-medium">
                              Ongkir belum ditetapkan
                            </p>
                          </>
                        )}
                      </td>
                      <td className="py-sm px-sm">
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${oMeta.className}`}
                        >
                          {oMeta.label}
                        </span>
                      </td>
                      <td className="py-sm px-sm">
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${pMeta.className}`}
                        >
                          {pMeta.label}
                        </span>
                      </td>
                      <td className="py-sm px-md text-right">
                        <button
                          type="button"
                          onClick={() => openDetail(order)}
                          className="bg-surface-container-low border border-outline-variant hover:border-secondary text-primary px-sm py-1 rounded-lg text-xs font-bold transition-colors"
                        >
                          {billOk ? "Kelola" : "Konfirmasi Tagihan"}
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

      {/* Modal Detail & Konfirmasi Tagihan Final */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-sm">
          <div className="bg-white rounded-2xl border border-outline-variant shadow-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-md space-y-md">
            <div className="flex items-start justify-between gap-sm border-b border-outline-variant pb-sm">
              <div>
                <h3 className="font-headline-sm text-lg text-primary font-bold">
                  Detail Pesanan {selectedOrder.order_number}
                </h3>
                <p className="text-xs text-on-surface-variant">
                  Dibuat: {formatDateTime(selectedOrder.created_at)}
                  {selectedOrder.bill_confirmed_at && (
                    <>
                      {" "}
                      • Tagihan Dikonfirmasi:{" "}
                      {formatDateTime(selectedOrder.bill_confirmed_at)}
                    </>
                  )}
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

            {/* Info Pelanggan & Ringkasan Status Terpisah */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-md text-body-sm">
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase text-on-surface-variant">
                  Pelanggan &amp; Alamat
                </p>
                <p className="font-bold text-primary">
                  {selectedOrder.customer_name}
                </p>
                <p>{selectedOrder.customer_phone}</p>
                {selectedOrder.customer_email && (
                  <p>{selectedOrder.customer_email}</p>
                )}
                <p className="text-on-surface-variant">
                  {selectedOrder.shipping_address}, {selectedOrder.shipping_city}{" "}
                  {selectedOrder.shipping_postal_code || ""}
                </p>
                {selectedOrder.shipping_notes && (
                  <p className="text-xs italic text-on-surface-variant">
                    Catatan: {selectedOrder.shipping_notes}
                  </p>
                )}
                {normalizeWhatsAppNumber(selectedOrder.customer_phone) && (
                  <a
                    href={`https://wa.me/${normalizeWhatsAppNumber(
                      selectedOrder.customer_phone
                    )}?text=${encodeURIComponent(
                      `Halo ${selectedOrder.customer_name}, informasi terkait pesanan ${selectedOrder.order_number}.`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:underline pt-1"
                  >
                    <MaterialIcon name="chat" className="text-[16px]" />
                    Hubungi Pelanggan via WhatsApp
                  </a>
                )}
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-bold uppercase text-on-surface-variant">
                  Status Terpisah
                </p>
                <p className="text-xs">
                  Metode Pengiriman:{" "}
                  <strong className="text-primary">
                    {selectedOrder.shipping_method || "-"}
                  </strong>
                </p>
                <p className="text-xs">
                  Status Pesanan:{" "}
                  <strong className="text-primary">
                    {getAdminOrderStatusMeta(selectedOrder.order_status).label}
                  </strong>
                </p>
                <p className="text-xs">
                  Status Pembayaran:{" "}
                  <strong className="text-primary">
                    {(
                      PAYMENT_STATUS_META[
                        getEffectivePaymentStatusKey(
                          selectedOrder,
                          selectedOrder.payment_confirmations || []
                        )
                      ] || PAYMENT_STATUS_META.unpaid
                    ).label}
                  </strong>
                </p>
                {isBillConfirmed(selectedOrder) &&
                  selectedOrder.payment_due_at && (
                    <div className="space-y-1.5 pt-1">
                      <p className="text-xs text-on-surface-variant">
                        Batas Pembayaran (H+2 pkl. 23:59 WIB):{" "}
                        <strong className="text-primary">
                          {formatDateTimeWIB(selectedOrder.payment_due_at)}
                        </strong>
                      </p>
                      {canAdminExtendDeadline(
                        selectedOrder,
                        selectedOrder.payment_confirmations || []
                      ) && (
                        <button
                          type="button"
                          disabled={extendingDeadline}
                          onClick={handleExtendDeadline}
                          className={`inline-flex items-center gap-1 px-sm py-1 rounded-lg text-xs font-bold transition-colors disabled:opacity-50 ${
                            isPaymentOverdue(
                              selectedOrder,
                              selectedOrder.payment_confirmations || []
                            )
                              ? "bg-amber-600 text-white hover:bg-amber-700"
                              : "bg-white border border-secondary text-secondary hover:bg-secondary hover:text-white"
                          }`}
                        >
                          <MaterialIcon name="more_time" className="text-[16px]" />
                          {extendingDeadline
                            ? "Memperpanjang..."
                            : "Perpanjang Batas Pembayaran (H+2 pkl. 23:59 WIB)"}
                        </button>
                      )}
                      {extendMsg && (
                        <p
                          className={`text-xs font-medium ${
                            extendMsg.type === "success"
                              ? "text-emerald-700"
                              : "text-error"
                          }`}
                        >
                          {extendMsg.text}
                        </p>
                      )}
                    </div>
                  )}
              </div>
            </div>

            {/* Daftar Item */}
            <div className="border-t border-outline-variant pt-sm">
              <p className="text-xs font-bold uppercase text-on-surface-variant mb-xs">
                Daftar Produk ({selectedOrder.order_items?.length || 0})
              </p>
              <div className="divide-y divide-outline-variant/60 text-body-sm">
                {(selectedOrder.order_items || []).map((item) => (
                  <div
                    key={item.id}
                    className="py-xs flex justify-between gap-sm"
                  >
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

            {/* Bagian 1: Penetapan Ongkos Kirim & Konfirmasi Tagihan Final */}
            <div className="border-t border-outline-variant pt-sm space-y-sm">
              <div className="flex items-center justify-between gap-sm">
                <p className="text-xs font-bold uppercase text-primary">
                  1. Penetapan Ongkos Kirim &amp; Konfirmasi Tagihan Final
                </p>
                {isBillConfirmed(selectedOrder) && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                    Tagihan Final Sudah Dikonfirmasi
                  </span>
                )}
              </div>

              {canAdminEditBill(
                selectedOrder,
                selectedOrder.payment_confirmations || []
              ) ? (
                <form
                  onSubmit={handleConfirmBill}
                  className="rounded-xl bg-surface-container-low border border-outline-variant p-sm space-y-sm"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-sm">
                    <div>
                      <label className="block text-xs font-semibold text-primary mb-1">
                        Ekspedisi / Pengiriman
                      </label>
                      <input
                        type="text"
                        required
                        value={billShippingMethod}
                        onChange={(e) => setBillShippingMethod(e.target.value)}
                        className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-primary mb-1">
                        Ongkos Kirim Final (Rp)
                      </label>
                      <input
                        type="number"
                        min="0"
                        required
                        value={billShippingCost}
                        onChange={(e) => setBillShippingCost(e.target.value)}
                        className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-primary mb-1">
                        Biaya Layanan / Lain (Rp)
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={billServiceFee}
                        onChange={(e) => setBillServiceFee(e.target.value)}
                        className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-primary mb-1">
                      Catatan Konfirmasi / Koreksi Tagihan (Opsional)
                    </label>
                    <input
                      type="text"
                      value={billAdminNote}
                      onChange={(e) => setBillAdminNote(e.target.value)}
                      placeholder="Contoh: Stok tersedia, tarif J&T Reguler ke Jakarta Selatan"
                      className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-sm pt-xs border-t border-outline-variant/60 text-body-sm">
                    <div className="text-xs text-on-surface-variant">
                      Subtotal {formatRupiah(selectedOrder.subtotal)}
                      {Number(selectedOrder.discount_amount) > 0
                        ? ` - Diskon ${formatRupiah(selectedOrder.discount_amount)}`
                        : ""}{" "}
                      + Ongkir {formatRupiah(billShippingCost)}
                      {Number(billServiceFee) > 0
                        ? ` + Biaya Lain ${formatRupiah(billServiceFee)}`
                        : ""}
                    </div>
                    <div className="font-bold text-secondary text-base">
                      Total Final: {formatRupiah(previewFinalTotal)}
                    </div>
                  </div>

                  {billMsg && (
                    <p
                      className={`text-xs font-medium ${
                        billMsg.type === "success"
                          ? "text-emerald-700"
                          : "text-error"
                      }`}
                    >
                      {billMsg.text}
                    </p>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={confirmingBill}
                      className="bg-secondary text-white px-md py-xs rounded-lg text-xs font-bold hover:bg-secondary-container disabled:opacity-50 inline-flex items-center gap-1"
                    >
                      <MaterialIcon name="check_circle" className="text-[16px]" />
                      {confirmingBill
                        ? "Mengonfirmasi..."
                        : isBillConfirmed(selectedOrder)
                          ? "Perbarui & Konfirmasi Ulang Tagihan Final"
                          : "Konfirmasi Tagihan Final (Batas Bayar H+2 pkl. 23:59 WIB)"}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="rounded-lg border border-outline-variant bg-surface-container-low p-sm text-xs text-on-surface-variant space-y-1">
                  <p className="font-semibold text-primary">
                    Tagihan final terkunci ({formatRupiah(selectedOrder.total_amount)})
                  </p>
                  <p>
                    Tagihan tidak dapat diubah secara diam-diam karena bukti pembayaran sudah dikirim pelanggan atau pembayaran telah disetujui/pesanan selesai.
                  </p>
                </div>
              )}
            </div>

            {/* Bagian 2: Update Status Pesanan & Resi */}
            <form
              onSubmit={handleSaveOrderStatus}
              className="border-t border-outline-variant pt-sm space-y-sm"
            >
              <p className="text-xs font-bold uppercase text-primary">
                2. Perbarui Status Pesanan &amp; Pengiriman
              </p>
              <p className="text-[11px] text-on-surface-variant">
                Status pembayaran diverifikasi secara terpisah melalui menu{" "}
                <strong>Verifikasi Pembayaran</strong>.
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

              {statusMsg && (
                <p
                  className={`text-xs font-medium ${
                    statusMsg.type === "success"
                      ? "text-emerald-700"
                      : "text-error"
                  }`}
                >
                  {statusMsg.text}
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
                  disabled={updatingStatus}
                  className="bg-primary text-white px-md py-xs rounded-lg text-xs font-bold hover:bg-primary-container disabled:opacity-50"
                >
                  {updatingStatus ? "Menyimpan..." : "Simpan Status Pesanan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
