import { useEffect, useState, useCallback } from "react";
import { useOutletContext } from "react-router-dom";
import MaterialIcon from "../../components/MaterialIcon";
import {
  fetchAdminPaymentConfirmations,
  verifyPaymentConfirmation,
  getPaymentProofSignedUrl,
  downloadPaymentProof,
} from "../../services/payments";
import {
  broadcastOrderUpdate,
  triggerOrderEmail,
} from "../../services/emailNotifications";
import {
  formatRupiah,
  formatDateTime,
  formatDate,
  VERIFICATION_STATUS_META,
} from "../../lib/format";

const TABS = [
  { id: "pending", label: "Menunggu Verifikasi" },
  { id: "approved", label: "Disetujui" },
  { id: "rejected", label: "Ditolak" },
  { id: "all", label: "Semua" },
];

export default function AdminPaymentsPage() {
  const outletCtx = useOutletContext() || {};
  const [activeTab, setActiveTab] = useState("pending");
  const [confirmations, setConfirmations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [selectedConf, setSelectedConf] = useState(null);
  const [adminNote, setAdminNote] = useState("");
  const [busyAction, setBusyAction] = useState(false);
  const [modalFeedback, setModalFeedback] = useState(null);

  const [signedPreview, setSignedPreview] = useState(null); // { url, isPdf, fileName }
  const [loadingProof, setLoadingProof] = useState(false);

  const loadConfirmations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminPaymentConfirmations({ status: activeTab });
      setConfirmations(data);
    } catch (err) {
      setError(err?.message || "Gagal memuat daftar pembayaran.");
    } finally {
      setLoading(false);
    }
  }, [activeTab]);

  useEffect(() => {
    loadConfirmations();
  }, [loadConfirmations]);

  const openDetailModal = (conf) => {
    setSelectedConf(conf);
    setAdminNote(conf.admin_note || "");
    setModalFeedback(null);
    setSignedPreview(null);
  };

  const getFileName = (conf) => {
    if (conf?.proof_file_name) return conf.proof_file_name;
    if (conf?.proof_image_path) {
      return conf.proof_image_path.split("/").pop() || "bukti-transfer";
    }
    return "-";
  };

  const getDestinationBank = (conf) => {
    const bank = conf?.bank_accounts;
    const order = conf?.orders || {};
    if (bank) {
      return `Bank ${bank.bank_name} — ${bank.account_number} (a.n. ${bank.account_holder})`;
    }
    if (order.bank_name_snapshot) {
      return `Bank ${order.bank_name_snapshot} — ${order.bank_account_number_snapshot} (a.n. ${order.bank_account_holder_snapshot || "-"})`;
    }
    return "-";
  };

  const handleViewProof = async (conf) => {
    const proofPath = conf?.proof_image_path;
    if (!proofPath) {
      setModalFeedback({
        type: "error",
        text: "Path file bukti pembayaran tidak ditemukan.",
      });
      return;
    }

    setLoadingProof(true);
    setModalFeedback(null);
    try {
      const url = await getPaymentProofSignedUrl(proofPath, 300);
      const fileName = getFileName(conf);
      const isPdf =
        fileName.toLowerCase().endsWith(".pdf") ||
        proofPath.toLowerCase().endsWith(".pdf");

      if (isPdf) {
        window.open(url, "_blank", "noopener,noreferrer");
      } else {
        setSignedPreview({ url, isPdf: false, fileName });
      }
    } catch (err) {
      setModalFeedback({
        type: "error",
        text: err?.message || "Gagal membuka bukti pembayaran.",
      });
    } finally {
      setLoadingProof(false);
    }
  };

  const handleDownloadProof = async (conf) => {
    const proofPath = conf?.proof_image_path;
    if (!proofPath) {
      setModalFeedback({
        type: "error",
        text: "Path file bukti pembayaran tidak ditemukan.",
      });
      return;
    }

    setLoadingProof(true);
    setModalFeedback(null);
    try {
      await downloadPaymentProof(proofPath, getFileName(conf));
    } catch (err) {
      setModalFeedback({
        type: "error",
        text: err?.message || "Gagal mengunduh file bukti pembayaran.",
      });
    } finally {
      setLoadingProof(false);
    }
  };

  const handleDecision = async (decision) => {
    if (!selectedConf) return;
    const order = selectedConf.orders || {};
    const trimmedNote = adminNote.trim();

    if (decision === "rejected" && !trimmedNote) {
      setModalFeedback({
        type: "error",
        text: "Alasan penolakan wajib diisi sebelum menolak pembayaran.",
      });
      return;
    }

    if (decision === "approved") {
      const confirmed = window.confirm(
        `Verifikasi pembayaran untuk ${order.order_number} sebesar ${formatRupiah(
          selectedConf.transfer_amount
        )}?\n\nPastikan nominal, tanggal transfer, dan rekening tujuan sudah cocok dengan mutasi rekening. Menyetujui akan mengubah status pembayaran menjadi LUNAS, status pesanan menjadi DIPROSES, dan mengurangi stok produk secara atomik.`
      );
      if (!confirmed) return;
    }

    setBusyAction(true);
    setModalFeedback(null);
    try {
      await verifyPaymentConfirmation({
        confirmationId: selectedConf.id,
        decision,
        adminNote: trimmedNote,
      });

      if (order.order_number) {
        broadcastOrderUpdate(
          order.order_number,
          decision === "approved" ? "payment_approved" : "payment_rejected"
        );
      }

      const emailRes = await triggerOrderEmail({
        orderId: order.id,
        orderNumber: order.order_number,
        eventType:
          decision === "approved" ? "payment_approved" : "payment_rejected",
        eventRef: `${selectedConf.id}-${decision}`,
      });

      await loadConfirmations();
      outletCtx.refreshPendingCount?.();

      const emailHint = emailRes.delivered
        ? " Email notifikasi berhasil dikirim."
        : ` (${emailRes.warning || "Email notifikasi belum terkirim."})`;

      setModalFeedback({
        type: "success",
        text:
          decision === "approved"
            ? `Pembayaran disetujui (LUNAS), status pesanan DIPROSES, dan stok telah dikurangi.${emailHint}`
            : `Pembayaran ditolak dengan alasan tercatat. Pelanggan dapat mengunggah bukti pengganti.${emailHint}`,
      });

      setSelectedConf((prev) =>
        prev
          ? {
              ...prev,
              verification_status: decision,
              admin_note: trimmedNote,
              verified_at: new Date().toISOString(),
            }
          : null
      );
    } catch (err) {
      setModalFeedback({
        type: "error",
        text: err?.message || "Gagal memproses verifikasi pembayaran.",
      });
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-md max-w-7xl">
      <header className="flex flex-wrap items-end justify-between gap-sm">
        <div>
          <h2 className="font-headline-md text-headline-md text-primary font-bold">
            Pembayaran
          </h2>
          <p className="text-body-sm text-on-surface-variant">
            Verifikasi bukti transfer pelanggan, unduh dokumen bukti secara aman, dan setujui pembayaran agar pesanan diproses.
          </p>
        </div>
        <button
          type="button"
          onClick={loadConfirmations}
          className="inline-flex items-center gap-xs bg-white border border-outline-variant hover:border-secondary px-sm py-xs rounded-lg text-xs font-bold text-primary transition-colors"
        >
          <MaterialIcon name="refresh" className="text-[16px]" />
          Muat Ulang
        </button>
      </header>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-xs">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-md py-xs rounded-lg text-xs font-bold transition-colors ${
              activeTab === tab.id
                ? "bg-secondary text-white"
                : "bg-white border border-outline-variant text-on-surface-variant hover:border-secondary"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-sm text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Tabel Daftar Pembayaran — 9 Kolom Sesuai Bagian F */}
      <div className="bg-white rounded-xl border border-outline-variant shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body-sm border-collapse">
            <thead>
              <tr className="bg-surface-container-low border-b border-outline-variant text-[11px] text-on-surface-variant uppercase">
                <th className="py-sm px-sm">No. Pesanan</th>
                <th className="py-sm px-sm">Tanggal Pesanan</th>
                <th className="py-sm px-sm">Nama Pelanggan</th>
                <th className="py-sm px-sm">No. WhatsApp</th>
                <th className="py-sm px-sm text-right">Jumlah Transfer</th>
                <th className="py-sm px-sm">Tanggal Transfer</th>
                <th className="py-sm px-sm">File Bukti</th>
                <th className="py-sm px-sm">Status Verifikasi</th>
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
                    Memuat data pembayaran...
                  </td>
                </tr>
              ) : confirmations.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="py-lg text-center text-on-surface-variant"
                  >
                    Tidak ada data pembayaran pada kategori ini.
                  </td>
                </tr>
              ) : (
                confirmations.map((conf) => {
                  const order = conf.orders || {};
                  const vMeta =
                    VERIFICATION_STATUS_META[conf.verification_status] ||
                    VERIFICATION_STATUS_META.pending;
                  return (
                    <tr
                      key={conf.id}
                      className="hover:bg-surface-container-low/40"
                    >
                      <td className="py-sm px-sm font-mono font-bold text-primary text-xs whitespace-nowrap">
                        {order.order_number || "-"}
                      </td>
                      <td className="py-sm px-sm text-xs text-on-surface-variant whitespace-nowrap">
                        {formatDateTime(order.created_at)}
                      </td>
                      <td className="py-sm px-sm font-semibold text-primary">
                        {order.customer_name || "-"}
                      </td>
                      <td className="py-sm px-sm text-xs text-on-surface-variant whitespace-nowrap">
                        {order.customer_phone || "-"}
                      </td>
                      <td className="py-sm px-sm text-right font-bold text-secondary whitespace-nowrap">
                        {formatRupiah(conf.transfer_amount)}
                      </td>
                      <td className="py-sm px-sm text-xs whitespace-nowrap">
                        {formatDate(conf.transfer_date)}
                      </td>
                      <td className="py-sm px-sm text-xs text-on-surface-variant max-w-[160px] truncate">
                        {getFileName(conf)}
                      </td>
                      <td className="py-sm px-sm">
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${vMeta.className}`}
                        >
                          {vMeta.label}
                        </span>
                      </td>
                      <td className="py-sm px-sm text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDetailModal(conf)}
                          className="bg-secondary text-white hover:bg-secondary-container px-sm py-1 rounded-lg text-xs font-bold transition-colors"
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

      {/* POP-UP DETAIL PEMBAYARAN (Bagian A–E) */}
      {selectedConf && (() => {
        const order = selectedConf.orders || {};
        const items = order.order_items || [];
        const vMeta =
          VERIFICATION_STATUS_META[selectedConf.verification_status] ||
          VERIFICATION_STATUS_META.pending;
        const amountMatches =
          Number(selectedConf.transfer_amount) === Number(order.total_amount);

        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-sm">
            <div className="bg-white rounded-2xl border border-outline-variant shadow-xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-md space-y-md">
              <div className="flex items-start justify-between gap-sm border-b border-outline-variant pb-sm">
                <div className="flex flex-wrap items-center gap-xs">
                  <h3 className="font-headline-sm text-lg text-primary font-bold">
                    Detail Pembayaran — {order.order_number || "-"}
                  </h3>
                  <span
                    className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${vMeta.className}`}
                  >
                    {vMeta.label}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedConf(null)}
                  className="p-1 text-on-surface-variant hover:text-primary"
                >
                  <MaterialIcon name="close" />
                </button>
              </div>

              {/* A. Data Pelanggan & C. Data Transfer */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-md text-body-sm">
                <div className="rounded-xl bg-surface-container-low border border-outline-variant p-sm space-y-1">
                  <p className="text-xs font-bold uppercase text-primary">
                    A. Data Pelanggan
                  </p>
                  <p className="font-bold text-primary">
                    {order.customer_name || "-"}
                  </p>
                  <p className="text-xs">WA: {order.customer_phone || "-"}</p>
                  <p className="text-xs">
                    Email: {order.customer_email || "-"}
                  </p>
                  <p className="text-xs text-on-surface-variant">
                    Alamat: {order.shipping_address || "-"},{" "}
                    {order.shipping_city || ""}{" "}
                    {order.shipping_postal_code || ""}
                  </p>
                </div>

                <div className="rounded-xl border border-outline-variant p-sm space-y-1">
                  <p className="text-xs font-bold uppercase text-primary">
                    C. Data Transfer
                  </p>
                  <p className="text-xs">
                    Nama Pengirim:{" "}
                    <strong>
                      {selectedConf.sender_account_name}
                      {selectedConf.sender_bank_name
                        ? ` (${selectedConf.sender_bank_name})`
                        : ""}
                    </strong>
                  </p>
                  <p className="text-xs">
                    Jumlah Transfer:{" "}
                    <strong
                      className={
                        amountMatches ? "text-emerald-700" : "text-error"
                      }
                    >
                      {formatRupiah(selectedConf.transfer_amount)}
                    </strong>{" "}
                    {amountMatches ? (
                      <span className="text-[10px] font-bold text-emerald-700">
                        (Sesuai Tagihan)
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-error">
                        (Tidak Sesuai!)
                      </span>
                    )}
                  </p>
                  <p className="text-xs">
                    Tanggal Transfer: {formatDate(selectedConf.transfer_date)}
                  </p>
                  <p className="text-xs">
                    Rekening Tujuan:{" "}
                    <strong>{getDestinationBank(selectedConf)}</strong>
                  </p>
                  <p className="text-xs">
                    Nama File Bukti:{" "}
                    <strong className="font-mono">
                      {getFileName(selectedConf)}
                    </strong>
                  </p>
                  {selectedConf.customer_note && (
                    <p className="text-xs italic text-on-surface-variant">
                      Catatan Pembeli: {selectedConf.customer_note}
                    </p>
                  )}
                </div>
              </div>

              {/* B. Ringkasan Pesanan */}
              <div className="rounded-xl border border-outline-variant p-sm space-y-xs text-body-sm">
                <p className="text-xs font-bold uppercase text-primary">
                  B. Ringkasan Pesanan ({order.order_number})
                </p>
                <div className="divide-y divide-outline-variant/60 text-xs">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="py-1 flex justify-between gap-sm"
                    >
                      <span>
                        {item.product_name} ({item.variant_name || "Default"}) ×{" "}
                        {item.quantity}
                      </span>
                      <span className="font-semibold">
                        {formatRupiah(item.subtotal)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="pt-xs border-t border-outline-variant text-xs space-y-0.5">
                  <div className="flex justify-between text-on-surface-variant">
                    <span>Subtotal</span>
                    <span>{formatRupiah(order.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-on-surface-variant">
                    <span>Ongkos Kirim ({order.shipping_method || "-"})</span>
                    <span>{formatRupiah(order.shipping_cost)}</span>
                  </div>
                  {Number(order.service_fee) > 0 && (
                    <div className="flex justify-between text-on-surface-variant">
                      <span>Biaya Lain</span>
                      <span>{formatRupiah(order.service_fee)}</span>
                    </div>
                  )}
                  {Number(order.discount_amount) > 0 && (
                    <div className="flex justify-between text-error">
                      <span>Diskon</span>
                      <span>- {formatRupiah(order.discount_amount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-primary text-sm pt-1">
                    <span>Total Tagihan Final</span>
                    <span className="text-secondary">
                      {formatRupiah(order.total_amount)}
                    </span>
                  </div>
                </div>
              </div>

              {/* D. Fasilitas Bukti (Aman Khusus Admin) */}
              <div className="rounded-xl bg-surface-container-low border border-outline-variant p-sm space-y-sm">
                <div className="flex flex-wrap items-center justify-between gap-sm">
                  <p className="text-xs font-bold uppercase text-primary">
                    D. Fasilitas Bukti Pembayaran (Akses Aman Admin)
                  </p>
                  <div className="flex flex-wrap gap-xs">
                    <button
                      type="button"
                      disabled={loadingProof || !selectedConf.proof_image_path}
                      onClick={() => handleViewProof(selectedConf)}
                      className="bg-secondary text-white px-sm py-xs rounded-lg text-xs font-bold hover:bg-secondary-container disabled:opacity-50 inline-flex items-center gap-1"
                    >
                      <MaterialIcon name="visibility" className="text-[16px]" />
                      LIHAT BUKTI
                    </button>
                    <button
                      type="button"
                      disabled={loadingProof || !selectedConf.proof_image_path}
                      onClick={() => handleDownloadProof(selectedConf)}
                      className="bg-white border border-primary text-primary px-sm py-xs rounded-lg text-xs font-bold hover:bg-primary hover:text-white disabled:opacity-50 inline-flex items-center gap-1 transition-colors"
                    >
                      <MaterialIcon name="download" className="text-[16px]" />
                      DOWNLOAD BUKTI
                    </button>
                  </div>
                </div>

                {signedPreview?.url && (
                  <div className="pt-xs">
                    <img
                      src={signedPreview.url}
                      alt={signedPreview.fileName}
                      className="max-h-72 mx-auto rounded-lg border border-outline-variant bg-white object-contain"
                    />
                  </div>
                )}
              </div>

              {/* E. Tombol Tindakan */}
              <div className="border-t border-outline-variant pt-sm space-y-sm">
                <p className="text-xs font-bold uppercase text-primary">
                  E. Verifikasi Pembayaran
                </p>

                {selectedConf.verification_status === "pending" ? (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-primary mb-1">
                        Catatan / Alasan Penolakan (wajib diisi jika memilih Tolak Pembayaran)
                      </label>
                      <input
                        type="text"
                        value={adminNote}
                        onChange={(e) => setAdminNote(e.target.value)}
                        placeholder="Catatan verifikasi atau alasan penolakan yang akan dikirim ke pelanggan"
                        className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                      />
                    </div>

                    {modalFeedback && (
                      <div
                        className={`rounded-lg px-sm py-xs text-xs font-medium ${
                          modalFeedback.type === "success"
                            ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                            : "bg-red-50 border border-red-200 text-red-700"
                        }`}
                      >
                        {modalFeedback.text}
                      </div>
                    )}

                    <div className="flex flex-wrap justify-end gap-xs pt-xs">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setSelectedConf(null)}
                        className="border border-outline-variant px-md py-xs rounded-lg text-xs font-bold text-primary"
                      >
                        Tutup
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleDecision("rejected")}
                        className="bg-error text-white px-md py-xs rounded-lg text-xs font-bold hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1"
                      >
                        <MaterialIcon name="cancel" className="text-[16px]" />
                        Tolak Pembayaran
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleDecision("approved")}
                        className="bg-emerald-600 text-white px-md py-xs rounded-lg text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1"
                      >
                        <MaterialIcon
                          name="verified"
                          className="text-[16px]"
                        />
                        Verifikasi Pembayaran
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-xs text-on-surface-variant space-y-1">
                      <p>
                        Status Verifikasi:{" "}
                        <strong className="text-primary">{vMeta.label}</strong>
                      </p>
                      <p>
                        Waktu Verifikasi:{" "}
                        {formatDateTime(selectedConf.verified_at)}
                      </p>
                      {selectedConf.admin_note && (
                        <p>
                          Catatan Admin:{" "}
                          <strong className="text-primary">
                            {selectedConf.admin_note}
                          </strong>
                        </p>
                      )}
                    </div>
                    {modalFeedback && (
                      <div
                        className={`rounded-lg px-sm py-xs text-xs font-medium ${
                          modalFeedback.type === "success"
                            ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                            : "bg-red-50 border border-red-200 text-red-700"
                        }`}
                      >
                        {modalFeedback.text}
                      </div>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setSelectedConf(null)}
                        className="border border-outline-variant px-md py-xs rounded-lg text-xs font-bold text-primary"
                      >
                        Tutup
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
