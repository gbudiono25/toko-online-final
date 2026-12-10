import { useEffect, useState, useCallback } from "react";
import MaterialIcon from "../../components/MaterialIcon";
import {
  fetchAdminOrders,
  confirmAdminOrderBill,
  extendAdminPaymentDeadline,
  updateAdminOrderFulfillment,
  releaseExpiredStockReservations,
} from "../../services/orders";
import { fetchStoreSettings } from "../../services/storeSettings";
import {
  triggerOrderEmail,
  retryOrderEmail,
  fetchOrderEmailLogs,
  broadcastOrderUpdate,
} from "../../services/emailNotifications";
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

const SHIPPING_PRESETS = [
  "Reguler (J&T / JNE / SiCepat)",
  "Ekspres / Next Day",
  "Kurir Instan / Same Day",
  "Kargo (barang besar/berat)",
  "Mobil Toko",
  "Lainnya",
];

const ORDER_STATUS_OPTIONS = [
  { value: "awaiting_store_confirmation", label: "Perlu Konfirmasi Toko" },
  { value: "pending_payment", label: "Menunggu Pembayaran" },
  { value: "waiting_verification", label: "Menunggu Verifikasi" },
  { value: "processing", label: "Diproses" },
  { value: "shipped", label: "Dikirim" },
  { value: "completed", label: "Selesai" },
  { value: "cancelled", label: "Dibatalkan" },
];

const FULFILLMENT_STATUS_OPTIONS = [
  { value: "processing", label: "Diproses" },
  { value: "shipped", label: "Dikirim" },
  { value: "completed", label: "Selesai" },
  { value: "cancelled", label: "Dibatalkan" },
];

const EMAIL_STATUS_BADGE = {
  sent: "bg-emerald-100 text-emerald-800 border border-emerald-200",
  pending: "bg-blue-100 text-blue-800 border border-blue-200",
  failed: "bg-red-100 text-red-800 border border-red-200",
};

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

function resolveShippingSelect(rawMethod) {
  const value = String(rawMethod || "").trim();
  const matched = SHIPPING_PRESETS.find(
    (preset) => preset !== "Lainnya" && preset.toLowerCase() === value.toLowerCase()
  );
  if (matched) return { select: matched, custom: "" };
  if (value.toLowerCase().includes("mobil toko")) {
    return { select: "Mobil Toko", custom: "" };
  }
  if (!value) return { select: SHIPPING_PRESETS[0], custom: "" };
  return { select: "Lainnya", custom: value };
}

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState([]);
  const [defaultServiceFee, setDefaultServiceFee] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [maintenanceMsg, setMaintenanceMsg] = useState(null);

  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [search, setSearch] = useState("");

  const [selectedOrder, setSelectedOrder] = useState(null);
  const [emailLogs, setEmailLogs] = useState([]);
  const [retryingLogId, setRetryingLogId] = useState(null);

  // State Konfirmasi Pesanan & Tagihan Final
  const [shippingSelect, setShippingSelect] = useState(SHIPPING_PRESETS[0]);
  const [shippingCustom, setShippingCustom] = useState("");
  const [billShippingCost, setBillShippingCost] = useState("0");
  const [billServiceFee, setBillServiceFee] = useState("0");
  const [billAdminNote, setBillAdminNote] = useState("");
  const [billTrackingNumber, setBillTrackingNumber] = useState("");
  const [vehicleInfo, setVehicleInfo] = useState("");
  const [scheduleNote, setScheduleNote] = useState("");
  const [showRevisionForm, setShowRevisionForm] = useState(false);
  const [revisionReason, setRevisionReason] = useState("");
  const [confirmingBill, setConfirmingBill] = useState(false);
  const [billMsg, setBillMsg] = useState(null);

  const [extendingDeadline, setExtendingDeadline] = useState(false);
  const [extendMsg, setExtendMsg] = useState(null);

  // State Pengiriman Pesanan (Section G)
  const [fulfillmentStatus, setFulfillmentStatus] = useState("processing");
  const [fulfillmentResi, setFulfillmentResi] = useState("");
  const [fulfillmentVehicle, setFulfillmentVehicle] = useState("");
  const [fulfillmentSchedule, setFulfillmentSchedule] = useState("");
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

  const loadEmailLogsForOrder = useCallback(async (orderId) => {
    if (!orderId) return;
    const logs = await fetchOrderEmailLogs(orderId);
    setEmailLogs(logs);
  }, []);

  const openDetail = (order) => {
    setSelectedOrder(order);
    const resolvedShip = resolveShippingSelect(order.shipping_method);
    setShippingSelect(resolvedShip.select);
    setShippingCustom(resolvedShip.custom);
    setBillShippingCost(String(Number(order.shipping_cost) || 0));
    const initialServiceFee = isBillConfirmed(order)
      ? Number(order.service_fee) || 0
      : Number(order.service_fee) || defaultServiceFee;
    setBillServiceFee(String(initialServiceFee));
    setBillAdminNote(order.bill_admin_note || "");
    setBillTrackingNumber(order.tracking_number || "");
    setVehicleInfo(order.delivery_vehicle_info || "");
    setScheduleNote(order.delivery_schedule_note || "");
    setShowRevisionForm(false);
    setRevisionReason("");
    setBillMsg(null);
    setExtendMsg(null);

    setFulfillmentStatus(
      FULFILLMENT_STATUS_OPTIONS.some((o) => o.value === order.order_status)
        ? order.order_status
        : "processing"
    );
    setFulfillmentResi(order.tracking_number || "");
    setFulfillmentVehicle(order.delivery_vehicle_info || "");
    setFulfillmentSchedule(order.delivery_schedule_note || "");
    setStatusMsg(null);
    setEmailLogs([]);
    loadEmailLogsForOrder(order.id);
  };

  const handleReleaseExpired = async () => {
    setMaintenanceMsg(null);
    const released = await releaseExpiredStockReservations();
    setMaintenanceMsg(
      released > 0
        ? `Berhasil melepaskan reservasi stok dari ${released} pesanan kedaluwarsa.`
        : "Tidak ada reservasi stok kedaluwarsa yang perlu dilepaskan."
    );
    loadOrders();
  };

  const handleConfirmBill = async (e) => {
    e.preventDefault();
    if (!selectedOrder) return;

    if (!canAdminEditBill(selectedOrder, selectedOrder.payment_confirmations)) {
      setBillMsg({
        type: "error",
        text: "Tagihan terkunci karena bukti pembayaran sudah dikirim atau pembayaran telah diverifikasi.",
      });
      return;
    }

    const alreadyConfirmed = isBillConfirmed(selectedOrder);
    if (alreadyConfirmed && !revisionReason.trim()) {
      setBillMsg({
        type: "error",
        text: "Alasan koreksi tagihan wajib diisi agar perubahan tercatat dan diinformasikan kepada pelanggan.",
      });
      return;
    }

    const resolvedShippingMethod =
      shippingSelect === "Lainnya"
        ? shippingCustom.trim()
        : shippingSelect;

    if (!resolvedShippingMethod) {
      setBillMsg({
        type: "error",
        text: "Isi nama ekspedisi/pengiriman terlebih dahulu.",
      });
      return;
    }

    setConfirmingBill(true);
    setBillMsg(null);
    try {
      const updated = await confirmAdminOrderBill(selectedOrder.id, {
        shipping_cost: Number(billShippingCost) || 0,
        shipping_method: resolvedShippingMethod,
        service_fee: Number(billServiceFee) || 0,
        admin_note: billAdminNote,
        tracking_number: billTrackingNumber,
        delivery_vehicle_info:
          shippingSelect === "Mobil Toko" ? vehicleInfo : "",
        delivery_schedule_note:
          shippingSelect === "Mobil Toko" ? scheduleNote : "",
        revision_reason: alreadyConfirmed ? revisionReason.trim() : null,
      });

      const merged = { ...selectedOrder, ...updated };
      setSelectedOrder(merged);
      setShowRevisionForm(false);
      setRevisionReason("");
      setOrders((prev) =>
        prev.map((o) => (o.id === merged.id ? merged : o))
      );

      // 1. Broadcast real-time ke halaman pelanggan yang sedang terbuka
      broadcastOrderUpdate(merged.order_number, "bill_confirmed");

      // 2. Kirim email tagihan final ke pelanggan & notifikasi admin (non-blocking terhadap DB)
      const emailRes = await triggerOrderEmail({
        orderId: merged.id,
        orderNumber: merged.order_number,
        eventType: "bill_confirmed",
        eventRef: merged.bill_confirmed_at || new Date().toISOString(),
      });
      await loadEmailLogsForOrder(merged.id);

      const emailSummary = emailRes.delivered
        ? "Email tagihan final berhasil dikirim."
        : `Catatan email: ${emailRes.warning || "belum terkirim (cek log email di bawah untuk kirim ulang)."}`;

      setBillMsg({
        type: "success",
        text: `Pesanan & tagihan final ${formatRupiah(
          merged.total_amount
        )} berhasil dikonfirmasi (stok ditahan, batas bayar ${formatDateTimeWIB(
          merged.payment_due_at
        )}). ${emailSummary}`,
      });
    } catch (err) {
      setBillMsg({
        type: "error",
        text: err?.message || "Gagal mengonfirmasi pesanan & tagihan final.",
      });
    } finally {
      setConfirmingBill(false);
    }
  };

  const handleExtendDeadline = async () => {
    if (!selectedOrder) return;
    const ok = window.confirm(
      "Perpanjang batas pembayaran pesanan ini menjadi H+2 pkl. 23:59 WIB tanpa mengubah nilai tagihan?"
    );
    if (!ok) return;

    setExtendingDeadline(true);
    setExtendMsg(null);
    try {
      const updated = await extendAdminPaymentDeadline(selectedOrder.id, {
        admin_note: billAdminNote || "Batas pembayaran diperpanjang oleh admin",
      });
      const merged = { ...selectedOrder, ...updated };
      setSelectedOrder(merged);
      setOrders((prev) =>
        prev.map((o) => (o.id === merged.id ? merged : o))
      );
      broadcastOrderUpdate(merged.order_number, "deadline_extended");
      setExtendMsg({
        type: "success",
        text: `Batas pembayaran diperpanjang hingga ${formatDateTimeWIB(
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

  const handleSaveFulfillment = async (e) => {
    e.preventDefault();
    if (!selectedOrder) return;
    setUpdatingStatus(true);
    setStatusMsg(null);
    try {
      const updated = await updateAdminOrderFulfillment(selectedOrder.id, {
        order_status: fulfillmentStatus,
        tracking_number: fulfillmentResi,
        delivery_vehicle_info: fulfillmentVehicle,
        delivery_schedule_note: fulfillmentSchedule,
      });
      const merged = { ...selectedOrder, ...updated };
      setSelectedOrder(merged);
      setOrders((prev) =>
        prev.map((o) => (o.id === merged.id ? merged : o))
      );

      broadcastOrderUpdate(merged.order_number, `status_${fulfillmentStatus}`);

      let emailNote = "";
      if (fulfillmentStatus === "shipped" || fulfillmentStatus === "completed") {
        const ev =
          fulfillmentStatus === "shipped" ? "order_shipped" : "order_completed";
        const emailRes = await triggerOrderEmail({
          orderId: merged.id,
          orderNumber: merged.order_number,
          eventType: ev,
          eventRef: `${ev}-${merged.updated_at || Date.now()}`,
        });
        await loadEmailLogsForOrder(merged.id);
        emailNote = emailRes.delivered
          ? " Email status pengiriman terkirim."
          : ` (${emailRes.warning || "Email belum terkirim."})`;
      }

      setStatusMsg({
        type: "success",
        text: `Status pesanan diperbarui.${emailNote}`,
      });
    } catch (err) {
      setStatusMsg({
        type: "error",
        text: err?.message || "Gagal memperbarui status pengiriman.",
      });
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleRetryEmail = async (logId) => {
    setRetryingLogId(logId);
    try {
      await retryOrderEmail(logId);
      if (selectedOrder?.id) {
        await loadEmailLogsForOrder(selectedOrder.id);
      }
    } catch (err) {
      console.error("[Email Retry] Gagal:", err);
    } finally {
      setRetryingLogId(null);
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
            Periksa stok pesanan masuk, tetapkan ongkos kirim (termasuk Mobil Toko), konfirmasi tagihan final, dan kelola pengiriman.
          </p>
        </div>
        <div className="flex flex-wrap gap-xs">
          <button
            type="button"
            onClick={handleReleaseExpired}
            className="inline-flex items-center gap-xs bg-white border border-outline-variant hover:border-amber-500 px-sm py-xs rounded-lg text-xs font-bold text-on-surface-variant hover:text-amber-800 transition-colors"
          >
            <MaterialIcon name="inventory_2" className="text-[16px]" />
            Lepas Reservasi Kedaluwarsa
          </button>
          <button
            type="button"
            onClick={loadOrders}
            className="inline-flex items-center gap-xs bg-white border border-outline-variant hover:border-secondary px-sm py-xs rounded-lg text-xs font-bold text-primary transition-colors"
          >
            <MaterialIcon name="refresh" className="text-[16px]" />
            Muat Ulang
          </button>
        </div>
      </header>

      {maintenanceMsg && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-sm py-xs text-xs text-blue-900">
          {maintenanceMsg}
        </div>
      )}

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
            Menunggu Verifikasi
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
            placeholder="Cari nomor pesanan, nama, no. WA, atau email..."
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
          <option value="verified">Disetujui / Lunas</option>
          <option value="rejected">Ditolak</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-sm text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Orders Table — 9 Kolom Lengkap Sesuai Bagian C */}
      <div className="bg-white rounded-xl border border-outline-variant shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body-sm border-collapse">
            <thead>
              <tr className="bg-surface-container-low border-b border-outline-variant text-[11px] text-on-surface-variant uppercase">
                <th className="py-sm px-sm">No. Pesanan &amp; Tanggal</th>
                <th className="py-sm px-sm">Nama Pelanggan</th>
                <th className="py-sm px-sm">No. WhatsApp</th>
                <th className="py-sm px-sm text-right">Subtotal</th>
                <th className="py-sm px-sm text-right">Ongkos Kirim</th>
                <th className="py-sm px-sm text-right">Total Tagihan</th>
                <th className="py-sm px-sm">Status Pesanan</th>
                <th className="py-sm px-sm">Status Pembayaran</th>
                <th className="py-sm px-sm text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {loading ? (
                <tr>
                  <td
                    colSpan={9}
                    className="py-lg text-center text-on-surface-variant"
                  >
                    Memuat data pesanan...
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="py-lg text-center text-on-surface-variant"
                  >
                    Belum ada pesanan yang sesuai filter.
                  </td>
                </tr>
              ) : (
                orders.map((order) => {
                  const billOk = isBillConfirmed(order);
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
                      <td className="py-sm px-sm whitespace-nowrap">
                        <p className="font-mono font-bold text-primary text-xs">
                          {order.order_number}
                        </p>
                        <p className="text-[11px] text-on-surface-variant">
                          {formatDateTime(order.created_at)}
                        </p>
                      </td>
                      <td className="py-sm px-sm font-semibold text-primary">
                        {order.customer_name}
                      </td>
                      <td className="py-sm px-sm text-xs text-on-surface-variant whitespace-nowrap">
                        {order.customer_phone}
                      </td>
                      <td className="py-sm px-sm text-right whitespace-nowrap text-xs">
                        {formatRupiah(order.subtotal)}
                      </td>
                      <td className="py-sm px-sm text-right whitespace-nowrap text-xs">
                        {billOk ? (
                          formatRupiah(order.shipping_cost)
                        ) : (
                          <span className="italic text-amber-700">
                            Menunggu
                          </span>
                        )}
                      </td>
                      <td className="py-sm px-sm text-right whitespace-nowrap font-bold text-secondary">
                        {formatRupiah(order.total_amount)}
                      </td>
                      <td className="py-sm px-sm">
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${oMeta.className}`}
                        >
                          {oMeta.label}
                        </span>
                      </td>
                      <td className="py-sm px-sm">
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${pMeta.className}`}
                        >
                          {pMeta.label}
                        </span>
                      </td>
                      <td className="py-sm px-sm text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDetail(order)}
                          className={`px-sm py-1 rounded-lg text-xs font-bold transition-colors ${
                            billOk
                              ? "bg-surface-container-low border border-outline-variant hover:border-secondary text-primary"
                              : "bg-secondary text-white hover:bg-secondary-container"
                          }`}
                        >
                          {billOk ? "Detail" : "Konfirmasi Tagihan"}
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

      {/* MODAL DETAIL PESANAN & KONFIRMASI TAGIHAN FINAL */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-sm">
          <div className="bg-white rounded-2xl border border-outline-variant shadow-xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-md space-y-md">
            <div className="flex items-start justify-between gap-sm border-b border-outline-variant pb-sm">
              <div>
                <h3 className="font-headline-sm text-lg text-primary font-bold">
                  Detail Pesanan {selectedOrder.order_number}
                </h3>
                <p className="text-xs text-on-surface-variant">
                  Dibuat: {formatDateTimeWIB(selectedOrder.created_at)}
                  {selectedOrder.bill_confirmed_at && (
                    <>
                      {" "}
                      • Tagihan Final Dikonfirmasi:{" "}
                      {formatDateTimeWIB(selectedOrder.bill_confirmed_at)}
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

            {/* Data Pelanggan & Status */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-md text-body-sm">
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase text-on-surface-variant">
                  Data Pelanggan &amp; Alamat
                </p>
                <p className="font-bold text-primary">
                  {selectedOrder.customer_name}
                </p>
                <p className="text-xs">WA: {selectedOrder.customer_phone}</p>
                <p className="text-xs">
                  Email: {selectedOrder.customer_email || "-"}
                </p>
                <p className="text-xs text-on-surface-variant">
                  {selectedOrder.shipping_address}, {selectedOrder.shipping_city}{" "}
                  {selectedOrder.shipping_postal_code || ""}
                </p>
                {selectedOrder.shipping_notes && (
                  <p className="text-xs italic text-on-surface-variant">
                    Catatan pelanggan: {selectedOrder.shipping_notes}
                  </p>
                )}
                {normalizeWhatsAppNumber(selectedOrder.customer_phone) && (
                  <a
                    href={`https://wa.me/${normalizeWhatsAppNumber(
                      selectedOrder.customer_phone
                    )}?text=${encodeURIComponent(
                      `Halo ${selectedOrder.customer_name}, kami dari ProMarket terkait pesanan ${selectedOrder.order_number}.`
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
                  Ringkasan Status &amp; Pengiriman
                </p>
                <p className="text-xs">
                  Metode Pengiriman Dipilih:{" "}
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
                {selectedOrder.stock_reserved_at &&
                  !selectedOrder.stock_released_at && (
                    <p className="text-[11px] font-semibold text-indigo-700">
                      Stok ditahan sejak{" "}
                      {formatDateTimeWIB(selectedOrder.stock_reserved_at)}
                    </p>
                  )}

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
                          <MaterialIcon
                            name="more_time"
                            className="text-[16px]"
                          />
                          {extendingDeadline
                            ? "Memperpanjang..."
                            : "Perpanjang Batas Pembayaran"}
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

            {/* Daftar Produk */}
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
                      <strong>{item.product_name}</strong>{" "}
                      <span className="text-xs text-on-surface-variant">
                        ({item.variant_name || "Default"}) • {item.quantity} ×{" "}
                        {formatRupiah(item.unit_price)}
                      </span>
                    </span>
                    <span className="font-semibold">
                      {formatRupiah(item.subtotal)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* BAGIAN 1: FORMULIR KONFIRMASI PESANAN & TAGIHAN FINAL */}
            <div className="border-t border-outline-variant pt-sm space-y-sm">
              <div className="flex flex-wrap items-center justify-between gap-sm">
                <p className="text-xs font-bold uppercase text-primary">
                  1. Konfirmasi Pesanan &amp; Tagihan Final
                </p>
                {isBillConfirmed(selectedOrder) &&
                  canAdminEditBill(
                    selectedOrder,
                    selectedOrder.payment_confirmations || []
                  ) && (
                    <button
                      type="button"
                      onClick={() => setShowRevisionForm((v) => !v)}
                      className="text-xs font-bold text-secondary hover:underline"
                    >
                      {showRevisionForm
                        ? "Tutup Koreksi Tagihan"
                        : "Koreksi Tagihan (Tercatat)"}
                    </button>
                  )}
              </div>

              {!canAdminEditBill(
                selectedOrder,
                selectedOrder.payment_confirmations || []
              ) ? (
                <div className="rounded-lg border border-outline-variant bg-surface-container-low p-sm text-xs text-on-surface-variant space-y-1">
                  <p className="font-semibold text-primary">
                    Tagihan Final Terkunci —{" "}
                    {formatRupiah(selectedOrder.total_amount)} (Subtotal{" "}
                    {formatRupiah(selectedOrder.subtotal)} + Ongkir{" "}
                    {formatRupiah(selectedOrder.shipping_cost)}
                    {Number(selectedOrder.service_fee) > 0
                      ? ` + Biaya Lain ${formatRupiah(selectedOrder.service_fee)}`
                      : ""}
                    )
                  </p>
                  <p>
                    Nominal tagihan tidak dapat diubah diam-diam karena bukti pembayaran sudah dikirim pelanggan atau pembayaran telah disetujui.
                  </p>
                </div>
              ) : isBillConfirmed(selectedOrder) && !showRevisionForm ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-sm text-xs text-emerald-900 space-y-1">
                  <p className="font-bold">
                    Tagihan Final Sudah Dikonfirmasi:{" "}
                    {formatRupiah(selectedOrder.total_amount)}
                  </p>
                  <p>
                    Pengiriman: <strong>{selectedOrder.shipping_method}</strong>{" "}
                    (Ongkir {formatRupiah(selectedOrder.shipping_cost)}, Biaya
                    Lain {formatRupiah(selectedOrder.service_fee)}). Jika perlu
                    koreksi sebelum pelanggan mengunggah bukti, gunakan tombol{" "}
                    <strong>Koreksi Tagihan (Tercatat)</strong> di kanan atas.
                  </p>
                </div>
              ) : (
                <form
                  onSubmit={handleConfirmBill}
                  className="rounded-xl bg-surface-container-low border border-outline-variant p-sm space-y-sm"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-sm">
                    <div>
                      <label className="block text-xs font-semibold text-primary mb-1">
                        Ekspedisi / Pengiriman{" "}
                        <span className="text-error">*</span>
                      </label>
                      <select
                        value={shippingSelect}
                        onChange={(e) => setShippingSelect(e.target.value)}
                        className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                      >
                        {SHIPPING_PRESETS.map((preset) => (
                          <option key={preset} value={preset}>
                            {preset}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-primary mb-1">
                        Ongkos Kirim Final (Rp){" "}
                        <span className="text-error">*</span>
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
                        Biaya Layanan / Lain (Rp, opsional)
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

                  {shippingSelect === "Lainnya" && (
                    <div>
                      <label className="block text-xs font-semibold text-primary mb-1">
                        Nama Ekspedisi / Pengiriman Lainnya{" "}
                        <span className="text-error">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={shippingCustom}
                        onChange={(e) => setShippingCustom(e.target.value)}
                        placeholder="Masukkan nama kurir / metode pengiriman"
                        className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                      />
                    </div>
                  )}

                  {shippingSelect === "Mobil Toko" && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm rounded-lg bg-white border border-secondary/30 p-sm">
                      <div>
                        <label className="block text-xs font-semibold text-primary mb-1">
                          Keterangan Kendaraan / Pengiriman (Mobil Toko)
                        </label>
                        <input
                          type="text"
                          value={vehicleInfo}
                          onChange={(e) => setVehicleInfo(e.target.value)}
                          placeholder="Contoh: Mobil Box Toko — Driver Andi"
                          className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-primary mb-1">
                          Catatan Jadwal Pengiriman (Mobil Toko)
                        </label>
                        <input
                          type="text"
                          value={scheduleNote}
                          onChange={(e) => setScheduleNote(e.target.value)}
                          placeholder="Contoh: Kirim besok pukul 10:00–13:00 WIB"
                          className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                    <div>
                      <label className="block text-xs font-semibold text-primary mb-1">
                        Catatan Konfirmasi untuk Pelanggan (Opsional)
                      </label>
                      <input
                        type="text"
                        value={billAdminNote}
                        onChange={(e) => setBillAdminNote(e.target.value)}
                        placeholder="Contoh: Stok tersedia, siap kirim setelah bayar"
                        className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-primary mb-1">
                        Nomor Resi (Opsional — dapat diisi nanti)
                      </label>
                      <input
                        type="text"
                        value={billTrackingNumber}
                        onChange={(e) => setBillTrackingNumber(e.target.value)}
                        placeholder="Opsional"
                        className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                      />
                    </div>
                  </div>

                  {isBillConfirmed(selectedOrder) && (
                    <div>
                      <label className="block text-xs font-semibold text-error mb-1">
                        Alasan Koreksi Tagihan (Wajib dicatat){" "}
                        <span className="text-error">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={revisionReason}
                        onChange={(e) => setRevisionReason(e.target.value)}
                        placeholder="Jelaskan alasan koreksi ongkir/biaya agar tercatat di audit log"
                        className="w-full bg-white border border-red-300 rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-error"
                      />
                    </div>
                  )}

                  {/* Kalkulasi Real-time */}
                  <div className="rounded-lg bg-white border border-outline-variant p-sm flex flex-wrap items-center justify-between gap-sm text-xs">
                    <div className="text-on-surface-variant">
                      Subtotal {formatRupiah(selectedOrder.subtotal)} + Ongkir{" "}
                      {formatRupiah(billShippingCost)} + Biaya Lain{" "}
                      {formatRupiah(billServiceFee)}
                      {Number(selectedOrder.discount_amount) > 0
                        ? ` - Diskon ${formatRupiah(selectedOrder.discount_amount)}`
                        : ""}
                    </div>
                    <div className="font-bold text-secondary text-base">
                      Total Tagihan Final: {formatRupiah(previewFinalTotal)}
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
                      <MaterialIcon
                        name="check_circle"
                        className="text-[16px]"
                      />
                      {confirmingBill
                        ? "Memproses..."
                        : isBillConfirmed(selectedOrder)
                          ? "SIMPAN KOREKSI & KONFIRMASI TAGIHAN FINAL"
                          : "KONFIRMASI PESANAN & TAGIHAN FINAL"}
                    </button>
                  </div>
                </form>
              )}

              {/* Riwayat Koreksi Tagihan bila ada */}
              {Array.isArray(selectedOrder.order_bill_revisions) &&
                selectedOrder.order_bill_revisions.length > 0 && (
                  <div className="rounded-lg border border-outline-variant p-xs text-xs space-y-1">
                    <p className="font-bold text-primary">
                      Riwayat Koreksi Tagihan ({selectedOrder.order_bill_revisions.length})
                    </p>
                    {selectedOrder.order_bill_revisions.map((rev) => (
                      <p key={rev.id} className="text-on-surface-variant">
                        {formatDateTimeWIB(rev.created_at)}: {formatRupiah(rev.previous_total)} →{" "}
                        <strong>{formatRupiah(rev.new_total)}</strong> ({rev.reason})
                      </p>
                    ))}
                  </div>
                )}
            </div>

            {/* BAGIAN 2: PENGIRIMAN PESANAN (SETELAH PEMBAYARAN DISETUJUI ATAU PEMBATALAN) */}
            <form
              onSubmit={handleSaveFulfillment}
              className="border-t border-outline-variant pt-sm space-y-sm"
            >
              <p className="text-xs font-bold uppercase text-primary">
                2. Pengiriman &amp; Status Pesanan (Terpisah dari Verifikasi Pembayaran)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Status Pengiriman / Pesanan
                  </label>
                  <select
                    value={fulfillmentStatus}
                    onChange={(e) => setFulfillmentStatus(e.target.value)}
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm bg-white outline-none focus:ring-2 focus:ring-secondary"
                  >
                    {FULFILLMENT_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Nomor Resi Ekspedisi (Opsional)
                  </label>
                  <input
                    type="text"
                    value={fulfillmentResi}
                    onChange={(e) => setFulfillmentResi(e.target.value)}
                    placeholder="Nomor resi pengiriman"
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Keterangan Mobil Toko (Opsional)
                  </label>
                  <input
                    type="text"
                    value={fulfillmentVehicle}
                    onChange={(e) => setFulfillmentVehicle(e.target.value)}
                    placeholder="Plat / nama driver armada toko"
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Jadwal Pengiriman (Opsional)
                  </label>
                  <input
                    type="text"
                    value={fulfillmentSchedule}
                    onChange={(e) => setFulfillmentSchedule(e.target.value)}
                    placeholder="Estimasi tiba / jadwal antar"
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
                  {updatingStatus ? "Menyimpan..." : "Simpan Status Pengiriman"}
                </button>
              </div>
            </form>

            {/* BAGIAN 3: LOG EMAIL TRANSAKSIONAL & RETRY */}
            <div className="border-t border-outline-variant pt-sm space-y-xs">
              <p className="text-xs font-bold uppercase text-on-surface-variant">
                Log Notifikasi Email ({emailLogs.length})
              </p>
              {emailLogs.length === 0 ? (
                <p className="text-xs text-on-surface-variant">
                  Belum ada catatan pengiriman email untuk pesanan ini.
                </p>
              ) : (
                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {emailLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-lg border border-outline-variant px-sm py-xs text-xs flex flex-wrap items-center justify-between gap-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-primary">
                          {log.event_type} ({log.recipient_type}: {log.recipient_email})
                        </span>
                        {log.error_message && (
                          <p className="text-[11px] text-error truncate max-w-md">
                            {log.error_message}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-xs">
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                            EMAIL_STATUS_BADGE[log.status] ||
                            EMAIL_STATUS_BADGE.pending
                          }`}
                        >
                          {log.status}
                        </span>
                        {log.status === "failed" && (
                          <button
                            type="button"
                            disabled={retryingLogId === log.id}
                            onClick={() => handleRetryEmail(log.id)}
                            className="text-[11px] font-bold text-secondary hover:underline disabled:opacity-50"
                          >
                            {retryingLogId === log.id ? "Mengirim..." : "Kirim Ulang"}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
