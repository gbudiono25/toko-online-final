// ============================================================================
// Supabase Edge Function: send-order-email
// Mengirim email transaksional ProMarket untuk 7 tahap transaksi (pelanggan & admin)
// Mendukung Resend (RESEND_API_KEY) atau Brevo (BREVO_API_KEY) melalui Supabase Secrets.
// Kredensial tidak pernah disimpan atau terekspos di frontend.
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const VALID_EVENTS = new Set([
  "order_created",
  "bill_confirmed",
  "payment_submitted",
  "payment_approved",
  "payment_rejected",
  "order_shipped",
  "order_completed",
]);

function formatRupiah(amount: number | string | null | undefined): string {
  const num = Number(amount) || 0;
  return `Rp ${num.toLocaleString("id-ID")}`;
}

function formatDateTimeWIB(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return (
    d
      .toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
      .replace(/(\d{2})\.(\d{2})$/, "$1:$2") + " WIB"
  );
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildItemsTableHtml(items: Array<Record<string, unknown>>): string {
  if (!items.length) return "";
  const rows = items
    .map(
      (item) => `
      <tr>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">
          <strong>${escapeHtml(item.product_name)}</strong>
          <div style="font-size:12px;color:#64748b;">Varian: ${escapeHtml(item.variant_name || "Default")}</div>
        </td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:center;">${escapeHtml(item.quantity)}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">${formatRupiah(item.unit_price as number)}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;"><strong>${formatRupiah(item.subtotal as number)}</strong></td>
      </tr>`
    )
    .join("");

  return `
    <table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:14px;">
      <thead>
        <tr style="background:#f8fafc;text-align:left;">
          <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Produk</th>
          <th style="padding:8px;border-bottom:1px solid #cbd5e1;text-align:center;">Qty</th>
          <th style="padding:8px;border-bottom:1px solid #cbd5e1;text-align:right;">Harga</th>
          <th style="padding:8px;border-bottom:1px solid #cbd5e1;text-align:right;">Subtotal</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function buildBanksHtml(banks: Array<Record<string, unknown>>): string {
  if (!banks.length) {
    return `<p style="color:#b45309;">Silakan hubungi admin toko untuk informasi rekening tujuan.</p>`;
  }
  return banks
    .map(
      (b) => `
      <div style="padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;margin-bottom:8px;background:#f8fafc;">
        <div style="font-weight:700;color:#041627;">Bank ${escapeHtml(b.bank_name)}</div>
        <div style="font-family:monospace;font-size:16px;font-weight:700;color:#0058be;">${escapeHtml(b.account_number)}</div>
        <div style="font-size:13px;color:#475569;">a.n. ${escapeHtml(b.account_holder)}${b.branch_name ? ` — ${escapeHtml(b.branch_name)}` : ""}</div>
      </div>`
    )
    .join("");
}

function buildEmailContent({
  eventType,
  recipientType,
  order,
  items,
  banks,
  settings,
  latestConfirmation,
  orderUrl,
  adminUrl,
}: {
  eventType: string;
  recipientType: "customer" | "admin";
  order: Record<string, unknown>;
  items: Array<Record<string, unknown>>;
  banks: Array<Record<string, unknown>>;
  settings: Record<string, unknown>;
  latestConfirmation: Record<string, unknown> | null;
  orderUrl: string;
  adminUrl: string;
}) {
  const storeName = String(settings?.store_name || "ProMarket");
  const orderNumber = String(order.order_number || "");
  const customerName = String(order.customer_name || "Pelanggan");
  const itemsHtml = buildItemsTableHtml(items);
  const linkUrl = recipientType === "admin" ? adminUrl : orderUrl;
  const linkLabel =
    recipientType === "admin"
      ? "Buka Admin Console"
      : "Buka Halaman Detail Pesanan";

  let subject = `[${storeName}] Pembaruan Pesanan ${orderNumber}`;
  let heading = `Pembaruan Pesanan ${orderNumber}`;
  let bodyIntro = "";
  let extraBlock = "";

  switch (eventType) {
    case "order_created":
      subject =
        recipientType === "admin"
          ? `[${storeName}] Pesanan Baru Masuk — ${orderNumber}`
          : `[${storeName}] Pesanan ${orderNumber} Diterima (Menunggu Konfirmasi Toko)`;
      heading =
        recipientType === "admin"
          ? `Pesanan Baru: ${orderNumber}`
          : `Terima Kasih, Pesanan Anda Telah Diterima`;
      bodyIntro =
        recipientType === "admin"
          ? `<p>Pesanan baru dari <strong>${escapeHtml(customerName)}</strong> (${escapeHtml(order.customer_phone)}) perlu diperiksa ketersediaan stok &amp; ditetapkan ongkos kirimnya.</p>`
          : `<p>Halo <strong>${escapeHtml(customerName)}</strong>, pesanan Anda telah kami terima dengan status <strong>MENUNGGU KONFIRMASI TOKO</strong>. Toko sedang memeriksa ketersediaan produk dan menentukan ongkos kirim. <strong>Mohon jangan melakukan transfer terlebih dahulu</strong> sampai tagihan final dikonfirmasi.</p>`;
      extraBlock = `
        <p><strong>Subtotal Produk:</strong> ${formatRupiah(order.subtotal as number)}<br/>
        <strong>Ongkos Kirim:</strong> Rp 0 — menunggu konfirmasi toko<br/>
        <strong>Metode Pengiriman Dipilih:</strong> ${escapeHtml(order.shipping_method)}</p>
      `;
      break;

    case "bill_confirmed":
      subject =
        recipientType === "admin"
          ? `[${storeName}] Tagihan Final Dikonfirmasi — ${orderNumber}`
          : `[${storeName}] Tagihan Final Siap Dibayar — ${orderNumber}`;
      heading = `Tagihan Final Pesanan ${orderNumber}`;
      bodyIntro =
        recipientType === "admin"
          ? `<p>Tagihan final untuk pesanan <strong>${orderNumber}</strong> (${escapeHtml(customerName)}) telah dikonfirmasi dan stok telah ditahan hingga batas pembayaran.</p>`
          : `<p>Halo <strong>${escapeHtml(customerName)}</strong>, pesanan Anda telah dikonfirmasi oleh toko dan kini berstatus <strong>MENUNGGU PEMBAYARAN</strong>. Silakan lakukan transfer sesuai rincian tagihan final di bawah sebelum batas waktu berakhir.</p>`;
      extraBlock = `
        <div style="padding:12px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;margin:12px 0;">
          <p style="margin:4px 0;"><strong>Subtotal Produk:</strong> ${formatRupiah(order.subtotal as number)}</p>
          <p style="margin:4px 0;"><strong>Ongkos Kirim Final (${escapeHtml(order.shipping_method)}):</strong> ${formatRupiah(order.shipping_cost as number)}</p>
          ${Number(order.service_fee) > 0 ? `<p style="margin:4px 0;"><strong>Biaya Lain:</strong> ${formatRupiah(order.service_fee as number)}</p>` : ""}
          ${Number(order.discount_amount) > 0 ? `<p style="margin:4px 0;color:#b91c1c;"><strong>Diskon:</strong> - ${formatRupiah(order.discount_amount as number)}</p>` : ""}
          <p style="margin:8px 0 4px;font-size:16px;"><strong>Total Tagihan Final: <span style="color:#0058be;">${formatRupiah(order.total_amount as number)}</span></strong></p>
          <p style="margin:4px 0;color:#b45309;"><strong>Batas Waktu Pembayaran:</strong> ${formatDateTimeWIB(order.payment_due_at as string)}</p>
          ${order.delivery_vehicle_info ? `<p style="margin:4px 0;"><strong>Info Mobil Toko:</strong> ${escapeHtml(order.delivery_vehicle_info)}</p>` : ""}
          ${order.delivery_schedule_note ? `<p style="margin:4px 0;"><strong>Jadwal Pengiriman:</strong> ${escapeHtml(order.delivery_schedule_note)}</p>` : ""}
          ${order.bill_admin_note ? `<p style="margin:4px 0;"><strong>Catatan Toko:</strong> ${escapeHtml(order.bill_admin_note)}</p>` : ""}
        </div>
        ${
          recipientType === "customer"
            ? `<h3 style="margin:16px 0 8px;color:#041627;">Rekening Tujuan Transfer</h3>
               ${buildBanksHtml(banks)}
               ${settings?.payment_instructions ? `<p style="font-size:13px;color:#475569;">${escapeHtml(settings.payment_instructions)}</p>` : ""}`
            : ""
        }
      `;
      break;

    case "payment_submitted":
      subject =
        recipientType === "admin"
          ? `[${storeName}] Bukti Pembayaran Baru — ${orderNumber}`
          : `[${storeName}] Bukti Pembayaran Diterima — ${orderNumber}`;
      heading =
        recipientType === "admin"
          ? `Bukti Transfer Masuk: ${orderNumber}`
          : `Bukti Pembayaran Anda Telah Diterima`;
      bodyIntro =
        recipientType === "admin"
          ? `<p>Pelanggan <strong>${escapeHtml(customerName)}</strong> telah mengunggah bukti transfer untuk pesanan <strong>${orderNumber}</strong>. Silakan verifikasi melalui menu Admin &gt; Pembayaran.</p>`
          : `<p>Halo <strong>${escapeHtml(customerName)}</strong>, bukti transfer Anda telah kami terima dan berstatus <strong>MENUNGGU VERIFIKASI ADMIN</strong>. Kami akan segera memeriksa mutasi rekening.</p>`;
      extraBlock = latestConfirmation
        ? `<p><strong>Pengirim:</strong> ${escapeHtml(latestConfirmation.sender_account_name)}<br/>
           <strong>Jumlah Transfer:</strong> ${formatRupiah(latestConfirmation.transfer_amount as number)}<br/>
           <strong>Tanggal Transfer:</strong> ${escapeHtml(latestConfirmation.transfer_date)}</p>`
        : "";
      break;

    case "payment_approved":
      subject = `[${storeName}] Pembayaran Disetujui & Pesanan Diproses — ${orderNumber}`;
      heading = `Pembayaran Disetujui: ${orderNumber}`;
      bodyIntro =
        recipientType === "admin"
          ? `<p>Pembayaran pesanan <strong>${orderNumber}</strong> telah diverifikasi dan status pesanan kini <strong>DIPROSES</strong>.</p>`
          : `<p>Halo <strong>${escapeHtml(customerName)}</strong>, pembayaran Anda sebesar <strong>${formatRupiah(order.total_amount as number)}</strong> telah diverifikasi (<strong>LUNAS</strong>). Pesanan Anda kini berstatus <strong>DIPROSES</strong>.</p>`;
      break;

    case "payment_rejected":
      subject = `[${storeName}] Bukti Pembayaran Ditolak — ${orderNumber}`;
      heading = `Bukti Pembayaran Ditolak: ${orderNumber}`;
      bodyIntro =
        recipientType === "admin"
          ? `<p>Bukti pembayaran pesanan <strong>${orderNumber}</strong> telah ditolak.</p>`
          : `<p>Halo <strong>${escapeHtml(customerName)}</strong>, bukti pembayaran yang Anda kirim belum dapat disetujui. Silakan unggah bukti transfer pengganti melalui halaman detail pesanan.</p>`;
      extraBlock = latestConfirmation?.admin_note
        ? `<div style="padding:10px 12px;border:1px solid #fecaca;background:#fef2f2;color:#991b1b;border-radius:8px;margin:12px 0;">
             <strong>Alasan Penolakan:</strong> ${escapeHtml(latestConfirmation.admin_note)}
           </div>`
        : "";
      break;

    case "order_shipped":
      subject = `[${storeName}] Pesanan Anda Telah Dikirim — ${orderNumber}`;
      heading = `Pesanan Dikirim: ${orderNumber}`;
      bodyIntro = `<p>Halo <strong>${escapeHtml(customerName)}</strong>, pesanan <strong>${orderNumber}</strong> kini berstatus <strong>DIKIRIM</strong> (${escapeHtml(order.shipping_method)}).</p>`;
      extraBlock = `
        ${order.tracking_number ? `<p><strong>Nomor Resi:</strong> <span style="font-family:monospace;">${escapeHtml(order.tracking_number)}</span></p>` : ""}
        ${order.delivery_vehicle_info ? `<p><strong>Info Mobil Toko:</strong> ${escapeHtml(order.delivery_vehicle_info)}</p>` : ""}
        ${order.delivery_schedule_note ? `<p><strong>Jadwal Pengiriman:</strong> ${escapeHtml(order.delivery_schedule_note)}</p>` : ""}
      `;
      break;

    case "order_completed":
      subject = `[${storeName}] Pesanan Selesai — ${orderNumber}`;
      heading = `Pesanan Selesai: ${orderNumber}`;
      bodyIntro = `<p>Halo <strong>${escapeHtml(customerName)}</strong>, pesanan <strong>${orderNumber}</strong> telah berstatus <strong>SELESAI</strong>. Terima kasih telah berbelanja di ${escapeHtml(storeName)}!</p>`;
      break;
  }

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#0b1c30;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
      <div style="border-bottom:2px solid #041627;padding-bottom:12px;margin-bottom:16px;">
        <h2 style="margin:0;color:#041627;">${escapeHtml(storeName)}</h2>
      </div>
      <h3 style="margin-top:0;color:#041627;">${heading}</h3>
      ${bodyIntro}
      ${itemsHtml}
      ${extraBlock}
      <div style="margin:24px 0;">
        <a href="${escapeHtml(linkUrl)}" style="display:inline-block;padding:12px 20px;background:#0058be;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;">
          ${linkLabel}
        </a>
      </div>
      <p style="font-size:12px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:12px;">
        Email ini dikirim secara otomatis oleh sistem ${escapeHtml(storeName)}. Simpan tautan di atas untuk membuka kembali detail pesanan Anda.
      </p>
    </div>
  `;

  return { subject, html };
}

async function sendViaProvider({
  to,
  subject,
  html,
  storeName,
}: {
  to: string;
  subject: string;
  html: string;
  storeName: string;
}): Promise<{ provider: string; messageId: string }> {
  const resendKey = Deno.env.get("RESEND_API_KEY") || "";
  const brevoKey = Deno.env.get("BREVO_API_KEY") || "";
  const emailFrom = Deno.env.get("EMAIL_FROM") || "";

  if (resendKey) {
    if (!emailFrom) {
      throw new Error("EMAIL_FROM belum dikonfigurasi pada Supabase Secrets.");
    }
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: `${storeName} <${emailFrom}>`,
        to: [to],
        subject,
        html,
      }),
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(body?.message || `Resend error (${resp.status})`);
    }
    return { provider: "resend", messageId: String(body?.id || "") };
  }

  if (brevoKey) {
    if (!emailFrom) {
      throw new Error("EMAIL_FROM belum dikonfigurasi pada Supabase Secrets.");
    }
    const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": brevoKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sender: { name: storeName, email: emailFrom },
        to: [{ email: to }],
        subject,
        htmlContent: html,
      }),
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(body?.message || `Brevo error (${resp.status})`);
    }
    return { provider: "brevo", messageId: String(body?.messageId || "") };
  }

  throw new Error(
    "Layanan email transaksional belum dikonfigurasi. Tambahkan RESEND_API_KEY atau BREVO_API_KEY serta EMAIL_FROM pada Supabase Edge Function Secrets."
  );
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ ok: false, error: "Supabase environment tidak lengkap." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const body = await req.json();
    const {
      order_id,
      order_number,
      access_token,
      event_type,
      event_ref,
      site_url,
      retry_log_id,
    } = body || {};

    // Mode Retry untuk 1 baris email_logs tertentu (khusus admin)
    if (retry_log_id) {
      const { data: logRow, error: logErr } = await adminClient
        .from("email_logs")
        .select("*")
        .eq("id", retry_log_id)
        .single();

      if (logErr || !logRow) {
        return new Response(
          JSON.stringify({ ok: false, error: "Log email tidak ditemukan." }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (logRow.status === "sent") {
        return new Response(
          JSON.stringify({ ok: true, skipped: true, reason: "Email sudah terkirim sebelumnya." }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: order } = await adminClient
        .from("orders")
        .select("*")
        .eq("id", logRow.order_id)
        .single();

      if (!order) {
        return new Response(
          JSON.stringify({ ok: false, error: "Pesanan terkait tidak ditemukan." }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const [{ data: items }, { data: banks }, { data: settings }, { data: confs }] =
        await Promise.all([
          adminClient.from("order_items").select("*").eq("order_id", order.id),
          adminClient.from("bank_accounts").select("*").eq("is_active", true).order("sort_order"),
          adminClient.from("store_settings").select("*").eq("id", 1).maybeSingle(),
          adminClient
            .from("payment_confirmations")
            .select("*")
            .eq("order_id", order.id)
            .order("created_at", { ascending: false })
            .limit(1),
        ]);

      const baseUrl = String(site_url || Deno.env.get("SITE_URL") || "").replace(/\/$/, "");
      const orderUrl = `${baseUrl}/order/${encodeURIComponent(order.order_number)}?token=${encodeURIComponent(order.access_token)}`;
      const adminUrl = `${baseUrl}/admin/orders`;
      const content = buildEmailContent({
        eventType: logRow.event_type,
        recipientType: logRow.recipient_type,
        order,
        items: items || [],
        banks: banks || [],
        settings: settings || {},
        latestConfirmation: confs?.[0] || null,
        orderUrl,
        adminUrl,
      });

      try {
        const sent = await sendViaProvider({
          to: logRow.recipient_email,
          subject: content.subject,
          html: content.html,
          storeName: String(settings?.store_name || "ProMarket"),
        });

        await adminClient
          .from("email_logs")
          .update({
            status: "sent",
            provider: sent.provider,
            provider_message_id: sent.messageId,
            error_message: null,
            attempt_count: (logRow.attempt_count || 0) + 1,
            sent_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", logRow.id);

        return new Response(
          JSON.stringify({ ok: true, status: "sent", provider: sent.provider }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await adminClient
          .from("email_logs")
          .update({
            status: "failed",
            error_message: errMsg,
            attempt_count: (logRow.attempt_count || 0) + 1,
            updated_at: new Date().toISOString(),
          })
          .eq("id", logRow.id);

        return new Response(
          JSON.stringify({ ok: false, status: "failed", error: errMsg }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    if (!event_type || !VALID_EVENTS.has(event_type)) {
      return new Response(
        JSON.stringify({ ok: false, error: "event_type tidak valid." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Ambil pesanan secara aman (validasi access_token atau admin)
    let orderQuery = adminClient.from("orders").select("*");
    if (order_id) {
      orderQuery = orderQuery.eq("id", order_id);
    } else if (order_number) {
      orderQuery = orderQuery.eq("order_number", order_number);
    } else {
      return new Response(
        JSON.stringify({ ok: false, error: "order_id atau order_number wajib diisi." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: order, error: orderErr } = await orderQuery.single();
    if (orderErr || !order) {
      return new Response(
        JSON.stringify({ ok: false, error: "Pesanan tidak ditemukan." }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Verifikasi pemanggil: cocok access_token (guest) ATAU JWT admin terautentikasi
    let authorized = Boolean(access_token && access_token === order.access_token);
    if (!authorized) {
      const authHeader = req.headers.get("Authorization") || "";
      const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
      if (jwt) {
        const { data: userData } = await adminClient.auth.getUser(jwt);
        if (userData?.user?.id) {
          const { data: adminRow } = await adminClient
            .from("admin_users")
            .select("user_id")
            .eq("user_id", userData.user.id)
            .maybeSingle();
          if (adminRow) authorized = true;
        }
      }
    }

    if (!authorized) {
      return new Response(
        JSON.stringify({ ok: false, error: "Akses tidak diizinkan." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const [{ data: items }, { data: banks }, { data: settings }, { data: confs }] =
      await Promise.all([
        adminClient.from("order_items").select("*").eq("order_id", order.id),
        adminClient.from("bank_accounts").select("*").eq("is_active", true).order("sort_order"),
        adminClient.from("store_settings").select("*").eq("id", 1).maybeSingle(),
        adminClient
          .from("payment_confirmations")
          .select("*")
          .eq("order_id", order.id)
          .order("created_at", { ascending: false })
          .limit(1),
      ]);

    const baseUrl = String(site_url || Deno.env.get("SITE_URL") || "").replace(/\/$/, "");
    const orderUrl = `${baseUrl}/order/${encodeURIComponent(order.order_number)}?token=${encodeURIComponent(order.access_token)}`;
    const adminUrl = `${baseUrl}/admin/orders`;
    const refKey = String(event_ref || order.updated_at || "v1");

    const targets: Array<{ type: "customer" | "admin"; email: string }> = [];
    if (order.customer_email) {
      targets.push({ type: "customer", email: String(order.customer_email).trim() });
    }
    if (settings?.contact_email) {
      targets.push({ type: "admin", email: String(settings.contact_email).trim() });
    }

    const results = [];
    for (const target of targets) {
      const idempotencyKey = `${order.id}:${event_type}:${target.type}:${refKey}`;
      const content = buildEmailContent({
        eventType: event_type,
        recipientType: target.type,
        order,
        items: items || [],
        banks: banks || [],
        settings: settings || {},
        latestConfirmation: confs?.[0] || null,
        orderUrl,
        adminUrl,
      });

      // Cek apakah email dengan idempotency_key yang sama sudah terkirim
      const { data: existingLog } = await adminClient
        .from("email_logs")
        .select("*")
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();

      if (existingLog?.status === "sent") {
        results.push({
          recipient: target.type,
          status: "skipped_already_sent",
        });
        continue;
      }

      let logId = existingLog?.id;
      let attemptCount = existingLog?.attempt_count || 0;

      if (!logId) {
        const { data: inserted } = await adminClient
          .from("email_logs")
          .insert({
            order_id: order.id,
            event_type,
            recipient_type: target.type,
            recipient_email: target.email,
            subject: content.subject,
            idempotency_key: idempotencyKey,
            status: "pending",
            attempt_count: 0,
          })
          .select("id")
          .single();
        logId = inserted?.id;
      }

      try {
        const sent = await sendViaProvider({
          to: target.email,
          subject: content.subject,
          html: content.html,
          storeName: String(settings?.store_name || "ProMarket"),
        });

        if (logId) {
          await adminClient
            .from("email_logs")
            .update({
              status: "sent",
              provider: sent.provider,
              provider_message_id: sent.messageId,
              error_message: null,
              attempt_count: attemptCount + 1,
              sent_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq("id", logId);
        }

        results.push({ recipient: target.type, status: "sent", provider: sent.provider });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (logId) {
          await adminClient
            .from("email_logs")
            .update({
              status: "failed",
              error_message: errMsg,
              attempt_count: attemptCount + 1,
              updated_at: new Date().toISOString(),
            })
            .eq("id", logId);
        }
        results.push({ recipient: target.type, status: "failed", error: errMsg });
      }
    }

    return new Response(
      JSON.stringify({ ok: true, results }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    return new Response(
      JSON.stringify({ ok: false, error: errMsg }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
