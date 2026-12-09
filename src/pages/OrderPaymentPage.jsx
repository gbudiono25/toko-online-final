import { useEffect, useState, useCallback } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import MaterialIcon from "../components/MaterialIcon";
import {
  formatRupiah,
  formatDateTime,
  formatDate,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
  VERIFICATION_STATUS_META,
  normalizeWhatsAppNumber,
} from "../lib/format";
import {
  fetchOrderByToken,
  getSavedTokenForOrder,
  saveRecentOrder,
} from "../services/orders";
import {
  uploadPaymentProof,
  submitPaymentConfirmation,
} from "../services/payments";
import { DEFAULT_STORE_SETTINGS } from "../services/storeSettings";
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
  const [tokenInput, setTokenInput] = useState(initialToken);
  const [orderBundle, setOrderBundle] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [senderBankName, setSenderBankName] = useState("");
  const [senderAccountName, setSenderAccountName] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferDate, setTransferDate] = useState(todayIsoDate);
  const [customerNote, setCustomerNote] = useState("");
  const [proofFile, setProofFile] = useState(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const loadOrder = useCallback(
    async (tokenToUse) => {
      if (!orderNumber) return;
      setLoading(true);
      setError(null);
      try {
        const result = await fetchOrderByToken(orderNumber, tokenToUse);
        if (!result || !result.order) {
          setOrderBundle(null);
          setError(
            "Pesanan tidak ditemukan atau kode akses tidak cocok. Silakan periksa kembali kode akses pesanan Anda."
          );
          return;
        }
        setOrderBundle(result);
        setTransferAmount((prev) => prev || String(result.order.total_amount || ""));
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
        setError(err?.message || "Gagal memuat detail pesanan.");
      } finally {
        setLoading(false);
      }
    },
    [orderNumber]
  );

  useEffect(() => {
    loadOrder(accessToken);
  }, [accessToken, loadOrder]);

  useEffect(() => {
    return () => {
      if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
    };
  }, [proofPreviewUrl]);

  const handleCopy = async (text, label) => {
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

  const handleSubmitProof = async (e) => {
    e.preventDefault();
    setFormError(null);

    if (!senderBankName.trim() || !senderAccountName.trim()) {
      setFormError("Bank pengirim dan nama pemilik rekening pengirim wajib diisi.");
      return;
    }
    if (!Number(transferAmount) || Number(transferAmount) <= 0) {
      setFormError("Nominal transfer harus lebih dari 0.");
      return;
    }
    if (!proofFile) {
      setFormError("Silakan unggah foto/screenshot atau PDF bukti transfer.");
      return;
    }

    setSubmitting(true);
    try {
      const uploaded = await uploadPaymentProof(proofFile, orderNumber);
      await submitPaymentConfirmation({
        orderNumber,
        accessToken,
        senderBankName: senderBankName.trim(),
        senderAccountName: senderAccountName.trim(),
        transferAmount: Number(transferAmount),
        transferDate,
        proofImagePath: uploaded.path,
        proofImageUrl: uploaded.publicUrl,
        customerNote: customerNote.trim(),
      });

      showToast("Bukti transfer berhasil dikirim! Menunggu verifikasi admin.");
      setProofFile(null);
      if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
      setProofPreviewUrl("");
      setCustomerNote("");
      await loadOrder(accessToken);
    } catch (err) {
      setFormError(err?.message || "Gagal mengirim konfirmasi pembayaran.");
    } finally {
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
            <h1 className="font-headline-sm text-lg">Akses Pesanan {orderNumber}</h1>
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
              Kode Akses Pesanan
            </label>
            <input
              type="text"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Tempel kode akses pesanan Anda"
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm outline-none focus:ring-2 focus:ring-secondary"
            />
            <div className="flex gap-sm">
              <button
                type="submit"
                className="bg-secondary text-white px-md py-xs rounded-lg font-label-md hover:bg-secondary-container transition-colors"
              >
                Buka Pesanan
              </button>
              <Link
                to="/orders"
                className="border border-outline-variant text-primary px-md py-xs rounded-lg font-label-md hover:border-secondary transition-colors"
              >
                Riwayat Pesanan
              </Link>
            </div>
          </form>
        </div>
      </main>
    );
  }

  const { order, items = [], confirmations = [], store_settings } = orderBundle;
  const settings = { ...DEFAULT_STORE_SETTINGS, ...(store_settings || {}) };
  const orderMeta =
    ORDER_STATUS_META[order.order_status] || ORDER_STATUS_META.pending_payment;
  const paymentMeta =
    PAYMENT_STATUS_META[order.payment_status] || PAYMENT_STATUS_META.unpaid;
  const latestRejected = confirmations.find(
    (c) => c.verification_status === "rejected"
  );
  const canSubmitProof =
    order.order_status !== "cancelled" &&
    (order.payment_status === "unpaid" || order.payment_status === "rejected");

  const waNumber = normalizeWhatsAppNumber(settings.whatsapp_number);
  const waText = encodeURIComponent(
    `Halo Admin ${settings.store_name}, saya ingin konfirmasi pembayaran untuk pesanan ${order.order_number} sebesar ${formatRupiah(
      order.total_amount
    )} atas nama ${order.customer_name}.`
  );

  return (
    <main className="max-w-container-max mx-auto px-gutter py-lg min-h-screen space-y-md">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <div>
          <div className="flex flex-wrap items-center gap-xs">
            <h1 className="font-headline-sm text-headline-sm text-primary">
              Pesanan {order.order_number}
            </h1>
            <span
              className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${orderMeta.className}`}
            >
              {orderMeta.label}
            </span>
            <span
              className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${paymentMeta.className}`}
            >
              Pembayaran: {paymentMeta.label}
            </span>
          </div>
          <p className="text-body-sm text-on-surface-variant mt-1">
            Dibuat pada {formatDateTime(order.created_at)} • Batas bayar:{" "}
            <strong>{formatDateTime(order.payment_due_at)}</strong>
          </p>
        </div>
        <div className="flex items-center gap-sm">
          <Link
            to="/orders"
            className="text-sm font-label-md text-on-surface-variant hover:text-secondary flex items-center gap-xs"
          >
            <MaterialIcon name="receipt_long" className="text-[18px]" />
            Pesanan Saya
          </Link>
          <Link
            to="/"
            className="text-sm font-label-md text-secondary hover:underline flex items-center gap-xs"
          >
            <MaterialIcon name="storefront" className="text-[18px]" />
            Belanja Lagi
          </Link>
        </div>
      </div>

      {/* Alert Status Khusus */}
      {order.payment_status === "rejected" && latestRejected && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-md text-red-900 flex items-start gap-sm">
          <MaterialIcon name="warning" className="text-red-600 text-[22px] mt-0.5" />
          <div className="space-y-1 text-body-sm">
            <p className="font-bold">Bukti pembayaran sebelumnya ditolak oleh admin.</p>
            <p>
              <strong>Alasan:</strong>{" "}
              {latestRejected.admin_note || "Silakan periksa kembali nominal atau kejelasan bukti transfer."}
            </p>
            <p className="text-xs">
              Anda dapat mengunggah ulang bukti transfer yang benar melalui formulir di bawah.
            </p>
          </div>
        </div>
      )}

      {order.payment_status === "waiting_verification" && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-md text-blue-900 flex items-start gap-sm">
          <MaterialIcon name="hourglass_top" className="text-blue-600 text-[22px] mt-0.5" />
          <div className="text-body-sm">
            <p className="font-bold">Bukti transfer Anda sedang diverifikasi admin.</p>
            <p>
              Terima kasih telah mengunggah bukti transfer. Kami akan memproses pesanan Anda segera setelah pembayaran terkonfirmasi.
            </p>
          </div>
        </div>
      )}

      {order.payment_status === "verified" && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-md text-emerald-900 flex items-start gap-sm">
          <MaterialIcon name="check_circle" className="text-emerald-600 text-[22px] mt-0.5" fill={1} />
          <div className="text-body-sm">
            <p className="font-bold">Pembayaran Anda telah terverifikasi!</p>
            {order.tracking_number ? (
              <p>
                Nomor Resi Pengiriman: <strong className="font-mono">{order.tracking_number}</strong>
              </p>
            ) : (
              <p>Pesanan sedang disiapkan untuk pengiriman.</p>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-lg">
        {/* Left: Instruksi Transfer & Form Konfirmasi */}
        <div className="lg:col-span-7 space-y-md">
          {/* Kartu Instruksi Transfer */}
          <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-md">
            <div className="flex items-center justify-between gap-sm">
              <h2 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
                <MaterialIcon name="account_balance" className="text-secondary" />
                Instruksi Transfer Bank Manual
              </h2>
              <a
                href={`https://wa.me/${waNumber}?text=${waText}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-xs bg-[#25D366] text-white px-sm py-xs rounded-lg text-xs font-bold hover:opacity-90 transition-opacity"
              >
                <MaterialIcon name="chat" className="text-[16px]" />
                Konfirmasi via WA
              </a>
            </div>

            <p className="text-body-sm text-on-surface-variant">
              {settings.payment_instructions}
            </p>

            <div className="rounded-xl bg-surface-container-low border border-outline-variant p-md space-y-sm">
              <div className="flex items-center justify-between gap-sm">
                <div>
                  <p className="text-xs text-on-surface-variant">Bank Tujuan</p>
                  <p className="font-bold text-primary text-lg">
                    Bank {order.bank_name_snapshot || "-"}
                  </p>
                </div>
                <span className="text-xs font-semibold text-secondary bg-white border border-outline-variant px-2.5 py-1 rounded-lg">
                  Transfer Manual
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-sm pt-xs border-t border-outline-variant/60">
                <div>
                  <p className="text-xs text-on-surface-variant">Nomor Rekening</p>
                  <p className="font-mono font-bold text-xl text-primary tracking-wide">
                    {order.bank_account_number_snapshot || "-"}
                  </p>
                  <p className="text-xs text-on-surface-variant">
                    Atas Nama: <strong>{order.bank_account_holder_snapshot || "-"}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(order.bank_account_number_snapshot, "Nomor rekening")
                  }
                  className="inline-flex items-center gap-xs bg-white border border-secondary text-secondary px-sm py-xs rounded-lg text-xs font-bold hover:bg-secondary hover:text-white transition-colors"
                >
                  <MaterialIcon name="content_copy" className="text-[16px]" />
                  Salin Rekening
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-sm pt-xs border-t border-outline-variant/60">
                <div>
                  <p className="text-xs text-on-surface-variant">
                    Total yang Harus Ditransfer
                  </p>
                  <p className="font-bold text-2xl text-secondary">
                    {formatRupiah(order.total_amount)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(order.total_amount, "Nominal transfer")}
                  className="inline-flex items-center gap-xs bg-white border border-secondary text-secondary px-sm py-xs rounded-lg text-xs font-bold hover:bg-secondary hover:text-white transition-colors"
                >
                  <MaterialIcon name="content_copy" className="text-[16px]" />
                  Salin Nominal
                </button>
              </div>
            </div>

            <div className="text-xs text-on-surface-variant bg-surface-container/60 rounded-lg p-sm flex items-start gap-xs">
              <MaterialIcon name="bookmark" className="text-secondary text-[16px] mt-0.5" />
              <span>
                Simpan Nomor Pesanan (<strong>{order.order_number}</strong>) dan Kode Akses (
                <code className="font-mono bg-white px-1 rounded">{accessToken || order.access_token}</code>
                ) untuk membuka kembali halaman ini kapan saja.
              </span>
            </div>
          </div>

          {/* Form Upload Bukti Transfer */}
          {canSubmitProof && (
            <form
              onSubmit={handleSubmitProof}
              className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-md"
            >
              <h2 className="font-headline-sm text-lg text-primary flex items-center gap-xs">
                <MaterialIcon name="upload_file" className="text-secondary" />
                Konfirmasi &amp; Upload Bukti Transfer
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Bank Pengirim <span className="text-error">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={senderBankName}
                    onChange={(e) => setSenderBankName(e.target.value)}
                    placeholder="Contoh: BCA / Mandiri / BRI"
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Nama Pemilik Rekening Pengirim <span className="text-error">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={senderAccountName}
                    onChange={(e) => setSenderAccountName(e.target.value)}
                    placeholder="Sesuai nama di bukti transfer"
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Nominal Ditransfer (Rp) <span className="text-error">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Tanggal Transfer <span className="text-error">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Upload Bukti Transfer (JPG/PNG/WebP/PDF, maks. 5 MB){" "}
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
                        className="max-h-56 rounded-lg border border-outline-variant object-contain"
                      />
                    </div>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-primary mb-1">
                    Catatan Tambahan (Opsional)
                  </label>
                  <input
                    type="text"
                    value={customerNote}
                    onChange={(e) => setCustomerNote(e.target.value)}
                    placeholder="Contoh: Transfer via m-BCA pukul 14:20"
                    className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
                  />
                </div>
              </div>

              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-sm py-xs text-xs text-red-700">
                  {formError}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full bg-secondary text-white py-sm rounded-xl font-bold hover:bg-secondary-container transition-all disabled:opacity-50 flex items-center justify-center gap-xs"
              >
                {submitting ? (
                  <>
                    <MaterialIcon name="progress_activity" className="animate-spin text-[18px]" />
                    Mengunggah Bukti...
                  </>
                ) : (
                  <>
                    <MaterialIcon name="send" className="text-[18px]" />
                    Kirim Bukti Pembayaran
                  </>
                )}
              </button>
            </form>
          )}

          {/* Riwayat Konfirmasi */}
          {confirmations.length > 0 && (
            <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-sm">
              <h3 className="font-headline-sm text-base text-primary">
                Riwayat Konfirmasi Transfer ({confirmations.length})
              </h3>
              <div className="space-y-sm">
                {confirmations.map((conf) => {
                  const vMeta =
                    VERIFICATION_STATUS_META[conf.verification_status] ||
                    VERIFICATION_STATUS_META.pending;
                  return (
                    <div
                      key={conf.id}
                      className="rounded-lg border border-outline-variant p-sm flex flex-col sm:flex-row justify-between gap-sm"
                    >
                      <div className="space-y-1 text-body-sm">
                        <div className="flex flex-wrap items-center gap-xs">
                          <span className="font-bold text-primary">
                            {conf.sender_bank_name} — {conf.sender_account_name}
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${vMeta.className}`}
                          >
                            {vMeta.label}
                          </span>
                        </div>
                        <p className="text-xs text-on-surface-variant">
                          Nominal: <strong>{formatRupiah(conf.transfer_amount)}</strong> •
                          Tanggal: {formatDate(conf.transfer_date)}
                        </p>
                        {conf.customer_note && (
                          <p className="text-xs text-on-surface-variant">
                            Catatan Anda: {conf.customer_note}
                          </p>
                        )}
                        {conf.admin_note && (
                          <p className="text-xs text-red-700 font-medium">
                            Catatan Admin: {conf.admin_note}
                          </p>
                        )}
                      </div>
                      {conf.proof_image_url && (
                        <a
                          href={conf.proof_image_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-bold text-secondary hover:underline flex items-center gap-1 self-start"
                        >
                          <MaterialIcon name="image" className="text-[16px]" />
                          Lihat Bukti
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right: Ringkasan Pesanan & Alamat */}
        <div className="lg:col-span-5 space-y-md">
          <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-md">
            <h2 className="font-headline-sm text-lg text-primary">
              Rincian Pesanan
            </h2>
            <div className="divide-y divide-outline-variant">
              {items.map((item) => (
                <div key={item.id} className="py-xs flex justify-between gap-sm text-body-sm">
                  <div>
                    <p className="font-semibold text-primary">{item.product_name}</p>
                    <p className="text-xs text-on-surface-variant">
                      {item.quantity} × {formatRupiah(item.unit_price)}
                    </p>
                  </div>
                  <p className="font-semibold text-primary">
                    {formatRupiah(item.subtotal)}
                  </p>
                </div>
              ))}
            </div>
            <hr className="border-outline-variant" />
            <div className="space-y-1 text-body-sm">
              <div className="flex justify-between text-on-surface-variant">
                <span>Subtotal</span>
                <span>{formatRupiah(order.subtotal)}</span>
              </div>
              <div className="flex justify-between text-on-surface-variant">
                <span>Ongkos Kirim ({order.shipping_method})</span>
                <span>{formatRupiah(order.shipping_cost)}</span>
              </div>
              {Number(order.discount_amount) > 0 && (
                <div className="flex justify-between text-error">
                  <span>Diskon ({order.promo_code})</span>
                  <span>- {formatRupiah(order.discount_amount)}</span>
                </div>
              )}
              <div className="flex justify-between text-on-surface-variant">
                <span>Biaya Layanan</span>
                <span>{formatRupiah(order.service_fee)}</span>
              </div>
              <div className="flex justify-between font-bold text-primary text-base pt-xs border-t border-outline-variant">
                <span>Total Tagihan</span>
                <span className="text-secondary">{formatRupiah(order.total_amount)}</span>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-xs text-body-sm">
            <h3 className="font-headline-sm text-base text-primary mb-xs">
              Alamat Pengiriman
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
            {order.shipping_notes && (
              <p className="text-xs text-on-surface-variant italic">
                Catatan: {order.shipping_notes}
              </p>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
