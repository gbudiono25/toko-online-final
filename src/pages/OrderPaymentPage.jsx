import { useEffect, useState, useCallback, useRef } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import MaterialIcon from "../components/MaterialIcon";
import {
  formatRupiah,
  formatDateTime,
  formatDateTimeWIB,
  formatDate,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
  VERIFICATION_STATUS_META,
  normalizeWhatsAppNumber,
} from "../lib/format";
import {
  isBillConfirmed,
  isPaymentOverdue,
  canCustomerSubmitPayment,
  isExactPaymentAmount,
  getEffectivePaymentStatusKey,
} from "../lib/orderStatus";
import {
  fetchOrderByToken,
  getSavedTokenForOrder,
  saveRecentOrder,
} from "../services/orders";
import { fetchBankAccounts } from "../services/storeSettings";
import {
  uploadPaymentProof,
  submitPaymentConfirmation,
} from "../services/payments";
import {
  subscribeOrderUpdates,
  triggerOrderEmail,
} from "../services/emailNotifications";
import { useCart } from "../context/CartContext";

function todayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export default function OrderPaymentPage() {
  const { orderNumber } = useParams();
  const [searchParams] = useSearchParams();
  const { showToast } = useCart();

  const initialToken =
    searchParams.get("token") || getSavedTokenForOrder(orderNumber) || "";

  const [accessToken, setAccessToken] = useState(initialToken);
  const [tokenInput, setTokenInput] = useState("");
  const [orderBundle, setOrderBundle] = useState(null);
  const [activeBanks, setActiveBanks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [showProofModal, setShowProofModal] = useState(false);
  const [selectedBankId, setSelectedBankId] = useState("");
  const [senderBankName, setSenderBankName] = useState("");
  const [senderAccountName, setSenderAccountName] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferDate, setTransferDate] = useState(todayIsoDate);
  const [customerNote, setCustomerNote] = useState("");
  const [proofFile, setProofFile] = useState(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [formError, setFormError] = useState(null);

  const loadOrder = useCallback(
    async (tokenToUse, { silent = false } = {}) => {
      if (!orderNumber) return;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const [result, banksData] = await Promise.all([
          fetchOrderByToken(orderNumber, tokenToUse),
          fetchBankAccounts({ activeOnly: true }).catch(() => []),
        ]);

        if (!result || !result.order) {
          if (!silent) {
            setOrderBundle(null);
            setError(
              "Pesanan tidak ditemukan atau tautan akses tidak valid. Buka kembali melalui tautan aman yang dikirim ke email Anda."
            );
          }
          return;
        }

        const resolvedBanks =
          Array.isArray(result.bank_accounts) && result.bank_accounts.length > 0
            ? result.bank_accounts
            : banksData;

        setOrderBundle(result);
        setActiveBanks(resolvedBanks);
        if (resolvedBanks.length > 0) {
          setSelectedBankId((prev) => {
            if (prev && resolvedBanks.some((b) => b.id === prev)) return prev;
            if (
              result.order.bank_account_id &&
              resolvedBanks.some((b) => b.id === result.order.bank_account_id)
            ) {
              return result.order.bank_account_id;
            }
            return resolvedBanks[0].id;
          });
        }
        setTransferAmount(String(result.order.total_amount || ""));

        if (tokenToUse) {
          saveRecentOrder({
            orderNumber: result.order.order_number,
            accessToken: tokenToUse,
            totalAmount: result.order.total_amount,
            customerName: result.order.customer_name,
            createdAt: result.order.created_at,
          });
        }
      } catch (err) {
        if (!silent) {
          setError(err?.message || "Gagal memuat detail pesanan.");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [orderNumber]
  );

  useEffect(() => {
    loadOrder(accessToken);
  }, [accessToken, loadOrder]);

  // Supabase Realtime Broadcast + polling ringan untuk pembaruan status otomatis
  useEffect(() => {
    if (!orderNumber || !accessToken) return undefined;

    const unsubscribe = subscribeOrderUpdates(orderNumber, () => {
      loadOrder(accessToken, { silent: true });
    });

    const interval = setInterval(() => {
      loadOrder(accessToken, { silent: true });
    }, 20000);

    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [orderNumber, accessToken, loadOrder]);

  useEffect(() => {
    return () => {
      if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
    };
  }, [proofPreviewUrl]);

  const handleCopy = async (text, label) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(String(text));
      showToast(`${label} berhasil disalin`);
    } catch {
      showToast(`Gagal menyalin ${label}`);
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0] || null;
    if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
    setProofFile(file);
    if (file && file.type.startsWith("image/")) {
      setProofPreviewUrl(URL.createObjectURL(file));
    } else {
      setProofPreviewUrl("");
    }
  };

  const openConfirmationModal = () => {
    setFormError(null);
    if (orderBundle?.order?.total_amount != null) {
      setTransferAmount(String(orderBundle.order.total_amount));
    }
    setShowProofModal(true);
  };

  const handleSubmitProof = async (e) => {
    e.preventDefault();
    if (submittingRef.current || submitting) return;
    setFormError(null);

    const order = orderBundle?.order;
    const confirmations = orderBundle?.confirmations || [];
    if (!canCustomerSubmitPayment(order, confirmations)) {
      setFormError(
        "Konfirmasi pembayaran tidak dapat dikirim pada status pesanan saat ini."
      );
      return;
    }

    if (activeBanks.length > 0 && !selectedBankId) {
      setFormError("Pilih rekening tujuan transfer terlebih dahulu.");
      return;
    }
    if (!senderAccountName.trim()) {
      setFormError("Nama pengirim / pemilik rekening asal wajib diisi.");
      return;
    }
    if (!isExactPaymentAmount(transferAmount, order.total_amount)) {
      setFormError(
        `Jumlah pembayaran harus sama persis dengan total tagihan final (${formatRupiah(
          order.total_amount
        )}). Pembayaran sebagian tidak didukung.`
      );
      return;
    }
    if (!proofFile) {
      setFormError("Bukti transfer (JPG, PNG, WebP, atau PDF) wajib diunggah.");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const uploaded = await uploadPaymentProof(proofFile, orderNumber);
      const savedConf = await submitPaymentConfirmation({
        orderNumber,
        accessToken,
        bankAccountId: selectedBankId || null,
        senderBankName: senderBankName.trim() || "Transfer Bank",
        senderAccountName: senderAccountName.trim(),
        transferAmount: Number(transferAmount),
        transferDate,
        proofImagePath: uploaded.path,
        proofFileName: uploaded.fileName,
        customerNote: customerNote.trim(),
      });

      // Picu email konfirmasi bukti diterima (pelanggan & admin) secara non-blocking
      triggerOrderEmail({
        orderId: order.id,
        orderNumber: order.order_number,
        accessToken,
        eventType: "payment_submitted",
        eventRef: savedConf?.id || new Date().toISOString(),
      });

      showToast("Bukti pembayaran berhasil dikirim! Menunggu verifikasi admin.");
      setShowProofModal(false);
      setProofFile(null);
      if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
      setProofPreviewUrl("");
      setCustomerNote("");
      await loadOrder(accessToken);
    } catch (err) {
      setFormError(err?.message || "Gagal mengirim bukti pembayaran.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <main className="max-w-container-max mx-auto px-gutter py-xl min-h-[60vh]">
        <p className="text-on-surface-variant">Memuat detail pesanan...</p>
      </main>
    );
  }

  if (error || !orderBundle?.order) {
    return (
      <main className="max-w-xl mx-auto px-gutter py-xl min-h-[60vh] space-y-md">
        <div className="bg-white rounded-xl border border-outline-variant p-md shadow-sm space-y-md">
          <div className="flex items-center gap-sm text-error">
            <MaterialIcon name="error" className="text-[24px]" />
            <h1 className="font-headline-sm text-lg">
              Akses Pesanan {orderNumber}
            </h1>
          </div>
          <p className="text-body-sm text-on-surface-variant">{error}</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAccessToken(tokenInput.trim());
            }}
            className="space-y-sm"
          >
            <label className="block text-xs font-semibold text-primary">
              Kode Akses Pesanan (dari Email)
            </label>
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Masukkan kode akses dari tautan email Anda"
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
            />
            <div className="flex gap-sm">
              <button
                type="submit"
                className="bg-secondary text-white px-md py-xs rounded-lg font-label-md text-sm hover:bg-secondary-container transition-colors"
              >
                Buka Pesanan
              </button>
              <Link
                to="/orders"
                className="border border-outline-variant text-primary px-md py-xs rounded-lg font-label-md text-sm hover:border-secondary transition-colors"
              >
                Pesanan Saya
              </Link>
            </div>
          </form>
        </div>
      </main>
    );
  }

  const { order, items = [], confirmations = [], store_settings } = orderBundle;
  const settings = store_settings || null;
  const billConfirmed = isBillConfirmed(order);
  const paymentOverdue = isPaymentOverdue(order, confirmations);
  const allowSubmitPayment = canCustomerSubmitPayment(order, confirmations);
  const effectivePaymentKey = getEffectivePaymentStatusKey(order, confirmations);

  const orderMeta =
    ORDER_STATUS_META[order.order_status] ||
    ORDER_STATUS_META.awaiting_store_confirmation;
  const paymentMeta =
    PAYMENT_STATUS_META[effectivePaymentKey] || PAYMENT_STATUS_META.unpaid;

  const latestRejected = confirmations.find(
    (c) => c.verification_status === "rejected"
  );
  const latestPending = confirmations.find(
    (c) => c.verification_status === "pending"
  );

  const waNumber = normalizeWhatsAppNumber(settings?.whatsapp_number);
  const storeName = settings?.store_name || "ProMarket";
  const waText = encodeURIComponent(
    `Halo Admin ${storeName}, saya ingin menanyakan pesanan ${order.order_number} atas nama ${order.customer_name}.`
  );

  const getBankLabel = (bankId) => {
    const found = activeBanks.find((b) => b.id === bankId);
    if (found) {
      return `Bank ${found.bank_name} — ${found.account_number} (a.n. ${found.account_holder})`;
    }
    if (order.bank_name_snapshot) {
      return `Bank ${order.bank_name_snapshot} — ${order.bank_account_number_snapshot}`;
    }
    return "-";
  };

  return (
    <main className="max-w-container-max mx-auto px-gutter py-lg min-h-screen space-y-md">
      {/* 1. HEADER & STATUS PESANAN / PEMBAYARAN TERPISAH */}
      <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-sm">
        <div className="flex flex-wrap items-start justify-between gap-sm">
          <div className="space-y-xs">
            <div className="flex flex-wrap items-center gap-xs">
              <h1 className="font-headline-sm text-headline-sm text-primary">
                Pesanan {order.order_number}
              </h1>
              <span
                className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${orderMeta.className}`}
              >
                Pesanan: {orderMeta.label}
              </span>
              <span
                className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${paymentMeta.className}`}
              >
                Pembayaran: {paymentMeta.label}
              </span>
            </div>
            <p className="text-body-sm text-on-surface-variant">
              Waktu Pemesanan:{" "}
              <strong>{formatDateTimeWIB(order.created_at)}</strong>
              {billConfirmed && order.bill_confirmed_at && (
                <>
                  {" "}
                  • Tagihan Dikonfirmasi:{" "}
                  <strong>{formatDateTimeWIB(order.bill_confirmed_at)}</strong>
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-sm">
            <button
              type="button"
              onClick={() => loadOrder(accessToken)}
              className="text-xs font-bold text-primary border border-outline-variant hover:border-secondary px-sm py-xs rounded-lg inline-flex items-center gap-1"
            >
              <MaterialIcon name="refresh" className="text-[16px]" />
              Perbarui Status
            </button>
            <Link
              to="/orders"
              className="text-xs font-label-md text-on-surface-variant hover:text-secondary flex items-center gap-1"
            >
              <MaterialIcon name="receipt_long" className="text-[16px]" />
              Pesanan Saya
            </Link>
          </div>
        </div>

        {/* Pemberitahuan Sebelum Konfirmasi Toko */}
        {!billConfirmed && order.order_status !== "cancelled" && (
          <div className="rounded-xl border border-blue-200 bg-blue-50 p-md text-blue-950 flex items-start gap-sm">
            <MaterialIcon
              name="inventory"
              className="text-blue-600 text-[22px] mt-0.5 flex-shrink-0"
            />
            <div className="space-y-1 text-body-sm">
              <p className="font-bold">MENUNGGU KONFIRMASI TOKO</p>
              <p>
                Pesanan Anda telah diterima. Toko sedang memeriksa ketersediaan produk dan menentukan ongkos kirim.{" "}
                <strong>Mohon jangan melakukan transfer terlebih dahulu.</strong> Informasi tagihan final akan dikirim setelah toko mengonfirmasi pesanan Anda.
              </p>
              <p className="text-xs text-blue-900">
                Halaman ini akan diperbarui secara otomatis saat toko mengonfirmasi tagihan, dan tautan aman juga dikirimkan ke email Anda (<strong>{order.customer_email || "-"}</strong>).
              </p>
              {waNumber && (
                <a
                  href={`https://wa.me/${waNumber}?text=${waText}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 mt-xs text-xs font-bold text-emerald-700 hover:underline"
                >
                  <MaterialIcon name="chat" className="text-[16px]" />
                  Hubungi Toko via WhatsApp
                </a>
              )}
            </div>
          </div>
        )}

        {/* Pemberitahuan Kedaluwarsa */}
        {billConfirmed && paymentOverdue && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-md text-red-950 flex items-start gap-sm">
            <MaterialIcon
              name="event_busy"
              className="text-red-600 text-[22px] mt-0.5 flex-shrink-0"
            />
            <div className="space-y-1 text-body-sm">
              <p className="font-bold">Batas Pembayaran Terlewati</p>
              <p>
                Batas waktu pembayaran (<strong>{formatDateTimeWIB(order.payment_due_at)}</strong>) telah terlewati dan pesanan tidak dibatalkan secara otomatis. Silakan hubungi toko sebelum melakukan transfer untuk memastikan ketersediaan barang.
              </p>
              {waNumber && (
                <a
                  href={`https://wa.me/${waNumber}?text=${waText}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 mt-xs bg-[#25D366] text-white px-sm py-xs rounded-lg text-xs font-bold hover:opacity-90"
                >
                  <MaterialIcon name="chat" className="text-[16px]" />
                  Hubungi Toko via WhatsApp
                </a>
              )}
            </div>
          </div>
        )}

        {/* Pemberitahuan Menunggu Verifikasi */}
        {billConfirmed &&
          !paymentOverdue &&
          order.payment_status === "waiting_verification" && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-md text-blue-950 flex items-start gap-sm">
              <MaterialIcon
                name="hourglass_top"
                className="text-blue-600 text-[22px] mt-0.5 flex-shrink-0"
              />
              <div className="text-body-sm space-y-1">
                <p className="font-bold">Bukti Pembayaran Diterima — Menunggu Verifikasi Admin</p>
                <p>
                  Bukti transfer Anda telah diterima dan sedang dicocokkan dengan mutasi rekening. Pengiriman ulang dinonaktifkan selama proses verifikasi berlangsung.
                </p>
                {latestPending && (
                  <p className="text-xs text-blue-900">
                    Ringkasan bukti: Pengirim{" "}
                    <strong>{latestPending.sender_account_name}</strong> sebesar{" "}
                    <strong>{formatRupiah(latestPending.transfer_amount)}</strong> pada{" "}
                    {formatDate(latestPending.transfer_date)}
                    {latestPending.proof_file_name
                      ? ` • File: ${latestPending.proof_file_name}`
                      : ""}
                    .
                  </p>
                )}
              </div>
            </div>
          )}

        {/* Pemberitahuan Ditolak */}
        {billConfirmed &&
          !paymentOverdue &&
          order.payment_status === "rejected" &&
          latestRejected && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-md text-red-950 flex items-start gap-sm">
              <MaterialIcon
                name="warning"
                className="text-red-600 text-[22px] mt-0.5 flex-shrink-0"
              />
              <div className="space-y-1 text-body-sm">
                <p className="font-bold">Bukti Pembayaran Ditolak oleh Admin</p>
                <p>
                  <strong>Alasan penolakan:</strong>{" "}
                  {latestRejected.admin_note ||
                    "Silakan periksa kembali nominal atau kejelasan bukti transfer."}
                </p>
                <p className="text-xs">
                  Anda dapat mengunggah bukti pengganti dengan menekan tombol{" "}
                  <strong>KONFIRMASI PEMBAYARAN</strong> di bawah sebelum batas waktu berakhir.
                </p>
              </div>
            </div>
          )}

        {/* Pemberitahuan Lunas / Pengiriman */}
        {order.payment_status === "verified" && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-md text-emerald-950 flex items-start gap-sm">
            <MaterialIcon
              name="check_circle"
              className="text-emerald-600 text-[22px] mt-0.5 flex-shrink-0"
              fill={1}
            />
            <div className="text-body-sm space-y-1">
              <p className="font-bold">
                Pembayaran Disetujui / Lunas — Status Pesanan: {orderMeta.label}
              </p>
              {order.tracking_number && (
                <p>
                  Nomor Resi Pengiriman:{" "}
                  <strong className="font-mono">{order.tracking_number}</strong>
                </p>
              )}
              {order.delivery_vehicle_info && (
                <p>
                  Pengiriman Mobil Toko:{" "}
                  <strong>{order.delivery_vehicle_info}</strong>
                </p>
              )}
              {order.delivery_schedule_note && (
                <p>
                  Jadwal Pengiriman:{" "}
                  <strong>{order.delivery_schedule_note}</strong>
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 2. RINGKASAN BARANG & TAGIHAN / DATA PELANGGAN */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-lg">
        <div className="lg:col-span-7 space-y-md">
          {/* Daftar Barang */}
          <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-sm">
            <h2 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
              <MaterialIcon name="shopping_bag" className="text-secondary" />
              Ringkasan Barang ({items.length})
            </h2>
            <div className="divide-y divide-outline-variant">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="py-sm flex justify-between items-start gap-sm text-body-sm"
                >
                  <div>
                    <p className="font-semibold text-primary">
                      {item.product_name}
                    </p>
                    <p className="text-xs text-on-surface-variant">
                      Varian: {item.variant_name || "Default"} • Jumlah: {item.quantity} ×{" "}
                      {formatRupiah(item.unit_price)}
                    </p>
                  </div>
                  <p className="font-semibold text-primary whitespace-nowrap">
                    {formatRupiah(item.subtotal)}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* 3. REKENING TUJUAN, INSTRUKSI, BATAS WAKTU & TOMBOL KONFIRMASI PEMBAYARAN */}
          {billConfirmed && (
            <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-md">
              <div className="flex flex-wrap items-center justify-between gap-sm">
                <h2 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
                  <MaterialIcon name="account_balance" className="text-secondary" />
                  Rekening Tujuan &amp; Instruksi Pembayaran
                </h2>
                {waNumber && (
                  <a
                    href={`https://wa.me/${waNumber}?text=${waText}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-xs bg-[#25D366] text-white px-sm py-xs rounded-lg text-xs font-bold hover:opacity-90 transition-opacity"
                  >
                    <MaterialIcon name="chat" className="text-[16px]" />
                    Hubungi Toko via WA
                  </a>
                )}
              </div>

              {/* Batas Waktu Pembayaran */}
              {order.payment_due_at && (
                <div
                  className={`rounded-xl border p-sm flex flex-wrap items-center justify-between gap-sm ${
                    paymentOverdue
                      ? "bg-red-50 border-red-200 text-red-900"
                      : "bg-amber-50 border-amber-200 text-amber-950"
                  }`}
                >
                  <div className="flex items-center gap-xs text-body-sm">
                    <MaterialIcon name="schedule" className="text-[20px]" />
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide">
                        Batas Waktu Pembayaran (H+2 pkl. 23:59 WIB)
                      </p>
                      <p className="font-bold text-base">
                        {formatDateTimeWIB(order.payment_due_at)}
                      </p>
                    </div>
                  </div>
                  {paymentOverdue && (
                    <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-red-100 text-red-800 border border-red-200">
                      Batas Pembayaran Terlewati
                    </span>
                  )}
                </div>
              )}

              {settings?.payment_instructions && (
                <p className="text-body-sm text-on-surface-variant whitespace-pre-line">
                  {settings.payment_instructions}
                </p>
              )}

              {order.bill_admin_note && (
                <div className="rounded-lg bg-surface-container-low border border-outline-variant p-sm text-xs text-primary">
                  <strong>Catatan Konfirmasi Toko:</strong> {order.bill_admin_note}
                </div>
              )}

              {/* Daftar Rekening dari Pengaturan Toko */}
              <div className="space-y-sm">
                <p className="text-xs font-bold uppercase text-on-surface-variant">
                  Rekening Resmi Toko (Transfer Bank Manual)
                </p>
                {activeBanks.length === 0 ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-sm text-xs text-amber-900">
                    Daftar rekening bank tujuan belum tersedia di pengaturan toko. Silakan hubungi admin toko.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                    {activeBanks.map((bank) => (
                      <div
                        key={bank.id}
                        className="rounded-xl bg-surface-container-low border border-outline-variant p-sm space-y-1"
                      >
                        <div className="flex items-center justify-between gap-xs">
                          <span className="font-bold text-primary text-sm">
                            Bank {bank.bank_name}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(
                                bank.account_number,
                                `Nomor rekening ${bank.bank_name}`
                              )
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-secondary hover:underline"
                          >
                            <MaterialIcon name="content_copy" className="text-[14px]" />
                            Salin
                          </button>
                        </div>
                        <p className="font-mono font-bold text-base text-primary">
                          {bank.account_number}
                        </p>
                        <p className="text-xs text-on-surface-variant">
                          a.n. <strong>{bank.account_holder}</strong>
                          {bank.branch_name ? ` • ${bank.branch_name}` : ""}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Tombol Utama: KONFIRMASI PEMBAYARAN */}
              {allowSubmitPayment && (
                <div className="pt-xs border-t border-outline-variant">
                  <button
                    type="button"
                    onClick={openConfirmationModal}
                    className="w-full bg-secondary text-white py-sm rounded-xl font-bold text-base hover:bg-secondary-container transition-all flex items-center justify-center gap-xs shadow-sm"
                  >
                    <MaterialIcon name="upload_file" className="text-[20px]" />
                    {order.payment_status === "rejected"
                      ? "KONFIRMASI PEMBAYARAN (UNGGAH BUKTI PENGGANTI)"
                      : "KONFIRMASI PEMBAYARAN"}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Riwayat Bukti Pembayaran (Tanpa URL publik karena bucket private) */}
          {confirmations.length > 0 && (
            <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-sm">
              <h3 className="font-headline-sm text-base text-primary">
                Riwayat Konfirmasi Pembayaran ({confirmations.length})
              </h3>
              <div className="space-y-sm">
                {confirmations.map((conf) => {
                  const vMeta =
                    VERIFICATION_STATUS_META[conf.verification_status] ||
                    VERIFICATION_STATUS_META.pending;
                  return (
                    <div
                      key={conf.id}
                      className="rounded-lg border border-outline-variant p-sm space-y-1 text-body-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-xs">
                        <span className="font-bold text-primary">
                          {conf.sender_account_name}
                          {conf.sender_bank_name ? ` (${conf.sender_bank_name})` : ""}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${vMeta.className}`}
                        >
                          {vMeta.label}
                        </span>
                      </div>
                      {conf.bank_account_id && (
                        <p className="text-xs text-on-surface-variant">
                          Rekening Tujuan: {getBankLabel(conf.bank_account_id)}
                        </p>
                      )}
                      <p className="text-xs text-on-surface-variant">
                        Jumlah Transfer:{" "}
                        <strong>{formatRupiah(conf.transfer_amount)}</strong> • Tanggal:{" "}
                        {formatDate(conf.transfer_date)}
                      </p>
                      {conf.proof_file_name && (
                        <p className="text-xs text-on-surface-variant flex items-center gap-1">
                          <MaterialIcon name="attach_file" className="text-[14px]" />
                          File Bukti: <strong>{conf.proof_file_name}</strong> (tersimpan aman)
                        </p>
                      )}
                      {conf.admin_note && (
                        <p className="text-xs text-red-700 font-medium">
                          Catatan Admin: {conf.admin_note}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Kolom Kanan: Tagihan Final & Data Pelanggan */}
        <div className="lg:col-span-5 space-y-md">
          <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-md">
            <h2 className="font-headline-sm text-lg text-primary">
              {billConfirmed ? "Rincian Tagihan Final" : "Ringkasan Pesanan Sementara"}
            </h2>
            <div className="space-y-sm text-body-sm">
              <div className="flex justify-between text-on-surface-variant">
                <span>Subtotal Produk</span>
                <span>{formatRupiah(order.subtotal)}</span>
              </div>

              {Number(order.discount_amount) > 0 && (
                <div className="flex justify-between text-error font-medium">
                  <span>Diskon ({order.promo_code})</span>
                  <span>- {formatRupiah(order.discount_amount)}</span>
                </div>
              )}

              {billConfirmed ? (
                <>
                  <div className="flex justify-between text-on-surface-variant">
                    <span>Ongkos Kirim Final ({order.shipping_method})</span>
                    <span>{formatRupiah(order.shipping_cost)}</span>
                  </div>
                  {Number(order.service_fee) > 0 && (
                    <div className="flex justify-between text-on-surface-variant">
                      <span>Biaya Lain / Layanan</span>
                      <span>{formatRupiah(order.service_fee)}</span>
                    </div>
                  )}
                  <hr className="border-outline-variant" />
                  <div className="flex items-center justify-between gap-sm pt-xs">
                    <div>
                      <span className="font-bold text-primary text-base block">
                        Total Tagihan Final
                      </span>
                      <span className="text-xs text-on-surface-variant">
                        Dikonfirmasi {formatDateTimeWIB(order.bill_confirmed_at)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-secondary text-2xl block">
                        {formatRupiah(order.total_amount)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(order.total_amount, "Total tagihan final")
                        }
                        className="text-xs font-bold text-secondary hover:underline inline-flex items-center gap-1"
                      >
                        <MaterialIcon name="content_copy" className="text-[14px]" />
                        Salin Nominal
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex justify-between text-on-surface-variant">
                    <span>Ongkos Kirim ({order.shipping_method})</span>
                    <span className="font-medium text-amber-800">
                      Rp 0 — menunggu konfirmasi toko
                    </span>
                  </div>
                  <hr className="border-outline-variant" />
                  <div className="flex items-center justify-between gap-sm pt-xs">
                    <div>
                      <span className="font-bold text-primary text-base block">
                        Total Sementara
                      </span>
                      <span className="text-xs text-on-surface-variant">
                        belum termasuk ongkos kirim final
                      </span>
                    </div>
                    <span className="font-bold text-primary text-xl">
                      {formatRupiah(order.total_amount)}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-xs text-body-sm">
            <h3 className="font-headline-sm text-base text-primary mb-xs">
              Data Pelanggan &amp; Pengiriman
            </h3>
            <p className="font-bold text-primary">{order.customer_name}</p>
            <p className="text-on-surface-variant">{order.customer_phone}</p>
            {order.customer_email && (
              <p className="text-on-surface-variant">{order.customer_email}</p>
            )}
            <p className="text-on-surface-variant">
              {order.shipping_address}, {order.shipping_city}
              {order.shipping_postal_code ? ` ${order.shipping_postal_code}` : ""}
            </p>
            <p className="text-xs text-primary pt-1">
              Jenis Pengiriman: <strong>{order.shipping_method || "-"}</strong>
            </p>
            {order.delivery_vehicle_info && (
              <p className="text-xs text-on-surface-variant">
                Info Mobil Toko: <strong>{order.delivery_vehicle_info}</strong>
              </p>
            )}
            {order.delivery_schedule_note && (
              <p className="text-xs text-on-surface-variant">
                Jadwal Pengiriman: <strong>{order.delivery_schedule_note}</strong>
              </p>
            )}
            {order.tracking_number && (
              <p className="text-xs text-on-surface-variant">
                Nomor Resi:{" "}
                <strong className="font-mono text-primary">
                  {order.tracking_number}
                </strong>
              </p>
            )}
            {order.shipping_notes && (
              <p className="text-xs text-on-surface-variant italic">
                Catatan: {order.shipping_notes}
              </p>
            )}
          </div>

          {/* Info Akses Aman (TIDAK menampilkan token terbuka) */}
          <div className="text-xs text-on-surface-variant bg-white border border-outline-variant rounded-xl p-sm flex items-start gap-xs">
            <MaterialIcon
              name="lock"
              className="text-secondary text-[16px] mt-0.5 flex-shrink-0"
            />
            <span>
              Tautan aman untuk membuka kembali pesanan <strong>{order.order_number}</strong> dikirim ke email terdaftar Anda (<strong>{order.customer_email || "-"}</strong>) dan tersimpan pada menu <strong>Pesanan Saya</strong> di perangkat ini.
            </span>
          </div>
        </div>
      </div>

      {/* MODAL FORMULIR KONFIRMASI PEMBAYARAN PELANGGAN */}
      {showProofModal && allowSubmitPayment && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-sm">
          <div className="bg-white rounded-2xl border border-outline-variant shadow-xl max-w-xl w-full max-h-[92vh] overflow-y-auto p-md space-y-md">
            <div className="flex items-start justify-between gap-sm border-b border-outline-variant pb-sm">
              <div>
                <h2 className="font-headline-sm text-lg text-primary font-bold">
                  Konfirmasi Pembayaran
                </h2>
                <p className="text-xs text-on-surface-variant">
                  Pastikan jumlah transfer sesuai persis dengan total tagihan final.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowProofModal(false)}
                className="p-1 text-on-surface-variant hover:text-primary"
              >
                <MaterialIcon name="close" />
              </button>
            </div>

            {/* Data Otomatis dari Pesanan */}
            <div className="rounded-xl bg-surface-container-low border border-outline-variant p-sm grid grid-cols-1 sm:grid-cols-2 gap-xs text-xs">
              <div>
                <span className="text-on-surface-variant block">Nomor Pesanan</span>
                <strong className="font-mono text-primary">{order.order_number}</strong>
              </div>
              <div>
                <span className="text-on-surface-variant block">Total Tagihan Final</span>
                <strong className="text-secondary text-sm">
                  {formatRupiah(order.total_amount)}
                </strong>
              </div>
              <div>
                <span className="text-on-surface-variant block">Nama Pelanggan</span>
                <strong className="text-primary">{order.customer_name}</strong>
              </div>
              <div>
                <span className="text-on-surface-variant block">WhatsApp / Email</span>
                <strong className="text-primary block">
                  {order.customer_phone}
                </strong>
                <span className="text-on-surface-variant">{order.customer_email}</span>
              </div>
            </div>

            <form onSubmit={handleSubmitProof} className="space-y-sm">
              {activeBanks.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Rekening Tujuan <span className="text-error">*</span>
                  </label>
                  <select
                    required
                    value={selectedBankId}
                    onChange={(e) => setSelectedBankId(e.target.value)}
                    className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                  >
                    {activeBanks.map((bank) => (
                      <option key={bank.id} value={bank.id}>
                        Bank {bank.bank_name} — {bank.account_number} (a.n.{" "}
                        {bank.account_holder})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Nama Pengirim / Rekening Asal{" "}
                    <span className="text-error">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={senderAccountName}
                    onChange={(e) => setSenderAccountName(e.target.value)}
                    placeholder="Sesuai nama di bukti transfer"
                    className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Bank Pengirim (Opsional)
                  </label>
                  <input
                    type="text"
                    value={senderBankName}
                    onChange={(e) => setSenderBankName(e.target.value)}
                    placeholder="Contoh: BCA / Mandiri / BRI"
                    className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Jumlah Pembayaran (Rp){" "}
                    <span className="text-error">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                  />
                  <p className="text-[11px] text-on-surface-variant mt-0.5">
                    Harus sama persis: {formatRupiah(order.total_amount)}
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Tanggal Pembayaran <span className="text-error">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-primary mb-1">
                  Bukti Transfer (JPG, PNG, WebP, atau PDF — maks. 5 MB){" "}
                  <span className="text-error">*</span>
                </label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  required
                  onChange={handleFileChange}
                  className="w-full text-body-sm border border-dashed border-secondary/60 rounded-lg p-sm bg-surface-container-low cursor-pointer"
                />
                {proofPreviewUrl && (
                  <div className="mt-sm">
                    <img
                      src={proofPreviewUrl}
                      alt="Preview bukti transfer"
                      className="max-h-48 rounded-lg border border-outline-variant object-contain bg-white"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-primary mb-1">
                  Catatan Tambahan (Opsional)
                </label>
                <input
                  type="text"
                  value={customerNote}
                  onChange={(e) => setCustomerNote(e.target.value)}
                  placeholder="Contoh: Transfer via mobile banking"
                  className="w-full bg-white border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                />
              </div>

              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-sm py-xs text-xs text-red-700">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-sm pt-xs border-t border-outline-variant">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setShowProofModal(false)}
                  className="border border-outline-variant px-md py-xs rounded-lg text-xs font-bold text-primary"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="bg-secondary text-white px-md py-xs rounded-lg text-xs font-bold hover:bg-secondary-container disabled:opacity-50 inline-flex items-center gap-1"
                >
                  {submitting ? (
                    <>
                      <MaterialIcon
                        name="progress_activity"
                        className="animate-spin text-[16px]"
                      />
                      Mengirim...
                    </>
                  ) : (
                    <>
                      <MaterialIcon name="send" className="text-[16px]" />
                      KIRIM BUKTI PEMBAYARAN
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
