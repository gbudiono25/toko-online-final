import { useEffect, useState, useCallback } from "react";
import { useOutletContext } from "react-router-dom";
import MaterialIcon from "../../components/MaterialIcon";
import {
  fetchAdminPaymentConfirmations,
  verifyPaymentConfirmation,
} from "../../services/payments";
import {
  formatRupiah,
  formatDateTime,
  formatDate,
  VERIFICATION_STATUS_META,
  ORDER_STATUS_META,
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

  const [notesById, setNotesById] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [actionErrorById, setActionErrorById] = useState({});
  const [previewImage, setPreviewImage] = useState(null);

  const loadConfirmations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminPaymentConfirmations({ status: activeTab });
      setConfirmations(data);
    } catch (err) {
      setError(err?.message || "Gagal memuat data konfirmasi pembayaran.");
    } finally {
      setLoading(false);
    }
  }, [activeTab]);

  useEffect(() => {
    loadConfirmations();
  }, [loadConfirmations]);

  const handleDecision = async (conf, decision) => {
    const note = (notesById[conf.id] || "").trim();
    if (decision === "rejected" && !note) {
      setActionErrorById((prev) => ({
        ...prev,
        [conf.id]:
          "Isi alasan penolakan pada kolom Catatan Admin terlebih dahulu.",
      }));
      return;
    }

    setBusyId(conf.id);
    setActionErrorById((prev) => ({ ...prev, [conf.id]: null }));
    try {
      await verifyPaymentConfirmation({
        confirmationId: conf.id,
        decision,
        adminNote: note,
      });
      await loadConfirmations();
      outletCtx.refreshPendingCount?.();
    } catch (err) {
      setActionErrorById((prev) => ({
        ...prev,
        [conf.id]: err?.message || "Gagal memproses verifikasi pembayaran.",
      }));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-md max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-sm">
        <div>
          <h2 className="font-headline-md text-headline-md text-primary font-bold">
            Verifikasi Pembayaran Transfer Bank
          </h2>
          <p className="text-body-sm text-on-surface-variant">
            Cocokkan mutasi rekening toko dengan bukti transfer pelanggan sebelum menyetujui pembayaran dan memotong stok.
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

      {loading ? (
        <p className="text-on-surface-variant">Memuat antrean verifikasi...</p>
      ) : confirmations.length === 0 ? (
        <div className="bg-white rounded-xl border border-outline-variant p-xl text-center space-y-xs">
          <MaterialIcon
            name="task_alt"
            className="text-[40px] text-outline-variant"
          />
          <p className="text-on-surface-variant font-medium">
            Tidak ada data konfirmasi pembayaran pada kategori ini.
          </p>
        </div>
      ) : (
        <div className="space-y-md">
          {confirmations.map((conf) => {
            const order = conf.orders || {};
            const targetBank = conf.bank_accounts || null;
            const bankDisplay = targetBank
              ? `Bank ${targetBank.bank_name} (${targetBank.account_number})`
              : order.bank_name_snapshot
                ? `Bank ${order.bank_name_snapshot} (${order.bank_account_number_snapshot})`
                : "-";
            const vMeta =
              VERIFICATION_STATUS_META[conf.verification_status] ||
              VERIFICATION_STATUS_META.pending;
            const oMeta =
              ORDER_STATUS_META[order.order_status] ||
              ORDER_STATUS_META.waiting_verification;
            const amountMatches =
              Number(conf.transfer_amount) === Number(order.total_amount);
            const isPdf = String(conf.proof_image_url || "")
              .toLowerCase()
              .endsWith(".pdf");

            return (
              <div
                key={conf.id}
                className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-md"
              >
                <div className="flex flex-wrap items-center justify-between gap-sm border-b border-outline-variant pb-sm">
                  <div className="flex flex-wrap items-center gap-xs">
                    <span className="font-mono font-bold text-primary">
                      {order.order_number || "-"}
                    </span>
                    <span
                      className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${vMeta.className}`}
                    >
                      Bukti: {vMeta.label}
                    </span>
                    <span
                      className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${oMeta.className}`}
                    >
                      Pesanan: {oMeta.label}
                    </span>
                    {!amountMatches && (
                      <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                        Nominal Berbeda
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-on-surface-variant">
                    Dikirim: {formatDateTime(conf.created_at)}
                  </span>
                </div>

                {/* Perbandingan Side-by-Side */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-md text-body-sm">
                  {/* Sisi Tagihan Final */}
                  <div className="lg:col-span-4 rounded-lg bg-surface-container-low p-sm space-y-1">
                    <p className="text-xs font-bold uppercase text-on-surface-variant">
                      Tagihan Final Pesanan
                    </p>
                    <p className="font-bold text-primary">
                      {order.customer_name}
                    </p>
                    <p className="text-xs text-on-surface-variant">
                      {order.customer_phone}
                    </p>
                    <p className="pt-1">
                      Rekening Tujuan: <strong>{bankDisplay}</strong>
                    </p>
                    <p className="text-xs text-on-surface-variant">
                      Subtotal {formatRupiah(order.subtotal)} + Ongkir{" "}
                      {formatRupiah(order.shipping_cost)}
                      {Number(order.service_fee) > 0
                        ? ` + Biaya Lain ${formatRupiah(order.service_fee)}`
                        : ""}
                    </p>
                    <p>
                      Total Tagihan Final:{" "}
                      <strong className="text-secondary text-base">
                        {formatRupiah(order.total_amount)}
                      </strong>
                    </p>
                  </div>

                  {/* Sisi Laporan Pelanggan */}
                  <div className="lg:col-span-4 rounded-lg border border-outline-variant p-sm space-y-1">
                    <p className="text-xs font-bold uppercase text-on-surface-variant">
                      Data Transfer Pelanggan
                    </p>
                    <p>
                      Bank Pengirim: <strong>{conf.sender_bank_name}</strong>
                    </p>
                    <p>
                      Atas Nama: <strong>{conf.sender_account_name}</strong>
                    </p>
                    <p>
                      Nominal Ditransfer:{" "}
                      <strong
                        className={
                          amountMatches
                            ? "text-emerald-700 text-base"
                            : "text-amber-700 text-base"
                        }
                      >
                        {formatRupiah(conf.transfer_amount)}
                      </strong>
                    </p>
                    <p>Tanggal Transfer: {formatDate(conf.transfer_date)}</p>
                    {conf.customer_note && (
                      <p className="text-xs text-on-surface-variant italic">
                        Catatan: {conf.customer_note}
                      </p>
                    )}
                  </div>

                  {/* Sisi Bukti Transfer */}
                  <div className="lg:col-span-4 rounded-lg border border-outline-variant p-sm flex flex-col items-center justify-center gap-xs bg-surface">
                    <p className="text-xs font-bold uppercase text-on-surface-variant self-start">
                      Bukti Transfer
                    </p>
                    {!conf.proof_image_url ? (
                      <p className="text-xs text-on-surface-variant py-md">
                        Tidak ada file bukti terlampir.
                      </p>
                    ) : isPdf ? (
                      <a
                        href={conf.proof_image_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-xs bg-white border border-secondary text-secondary px-sm py-xs rounded-lg text-xs font-bold hover:bg-secondary hover:text-white transition-colors my-md"
                      >
                        <MaterialIcon
                          name="picture_as_pdf"
                          className="text-[18px]"
                        />
                        Buka Dokumen PDF
                      </a>
                    ) : (
                      <>
                        <img
                          src={conf.proof_image_url}
                          alt="Bukti transfer"
                          onClick={() => setPreviewImage(conf.proof_image_url)}
                          className="max-h-40 w-full object-contain rounded cursor-zoom-in border border-outline-variant bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => setPreviewImage(conf.proof_image_url)}
                          className="text-xs font-semibold text-secondary hover:underline"
                        >
                          Perbesar Bukti
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Aksi Verifikasi */}
                {conf.verification_status === "pending" ? (
                  <div className="border-t border-outline-variant pt-sm space-y-xs">
                    <div className="flex flex-col sm:flex-row gap-sm">
                      <input
                        type="text"
                        value={notesById[conf.id] || ""}
                        onChange={(e) =>
                          setNotesById((prev) => ({
                            ...prev,
                            [conf.id]: e.target.value,
                          }))
                        }
                        placeholder="Catatan admin (opsional untuk Setujui, wajib diisi jika Tolak)"
                        className="flex-1 border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
                      />
                      <div className="flex gap-xs">
                        <button
                          type="button"
                          disabled={busyId === conf.id}
                          onClick={() => handleDecision(conf, "approved")}
                          className="bg-emerald-600 text-white px-md py-xs rounded-lg text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1"
                        >
                          <MaterialIcon
                            name="check_circle"
                            className="text-[16px]"
                          />
                          Setujui
                        </button>
                        <button
                          type="button"
                          disabled={busyId === conf.id}
                          onClick={() => handleDecision(conf, "rejected")}
                          className="bg-error text-white px-md py-xs rounded-lg text-xs font-bold hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1"
                        >
                          <MaterialIcon name="cancel" className="text-[16px]" />
                          Tolak
                        </button>
                      </div>
                    </div>
                    {actionErrorById[conf.id] && (
                      <p className="text-xs text-error font-medium">
                        {actionErrorById[conf.id]}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="border-t border-outline-variant pt-xs text-xs text-on-surface-variant flex flex-wrap justify-between gap-xs">
                    <span>
                      Diverifikasi pada: {formatDateTime(conf.verified_at)}
                    </span>
                    {conf.admin_note && (
                      <span className="font-medium text-primary">
                        Catatan Admin: {conf.admin_note}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Lightbox Preview Gambar */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-md cursor-zoom-out"
        >
          <img
            src={previewImage}
            alt="Preview bukti transfer penuh"
            className="max-h-[90vh] max-w-[90vw] rounded-xl shadow-2xl object-contain bg-white"
          />
        </div>
      )}
    </div>
  );
}
