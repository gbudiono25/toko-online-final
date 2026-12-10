import { supabase, isSupabaseConfigured } from "../lib/supabase";

export async function triggerOrderEmail({
  orderId,
  orderNumber,
  accessToken,
  eventType,
  eventRef,
}) {
  if (!isSupabaseConfigured || !supabase) {
    return {
      delivered: false,
      warning: "Layanan email belum terhubung (Supabase belum dikonfigurasi).",
    };
  }

  try {
    const siteUrl =
      typeof window !== "undefined" ? window.location.origin : "";
    const { data, error } = await supabase.functions.invoke(
      "send-order-email",
      {
        body: {
          order_id: orderId || null,
          order_number: orderNumber || null,
          access_token: accessToken || null,
          event_type: eventType,
          event_ref: eventRef || new Date().toISOString(),
          site_url: siteUrl,
        },
      }
    );

    if (error) {
      console.warn("[Email] Edge Function send-order-email gagal:", error);
      return {
        delivered: false,
        warning:
          "Email notifikasi belum terkirim (pastikan Edge Function send-order-email & secret email sudah aktif).",
      };
    }

    const results = Array.isArray(data?.results) ? data.results : [];
    const anyFailed = results.some((r) => r.status === "failed");
    const anySent = results.some(
      (r) => r.status === "sent" || r.status === "skipped_already_sent"
    );

    if (anyFailed) {
      const firstErr =
        results.find((r) => r.status === "failed")?.error ||
        "Pengiriman email gagal.";
      return {
        delivered: false,
        partial: anySent,
        results,
        warning: `Sebagian/semua email gagal dikirim: ${firstErr}`,
      };
    }

    return {
      delivered: anySent,
      results,
      warning: anySent ? null : "Tidak ada alamat email tujuan yang terdaftar.",
    };
  } catch (err) {
    console.warn("[Email] Pengecualian saat memicu email:", err);
    return {
      delivered: false,
      warning: "Layanan email belum aktif atau tidak dapat dijangkau.",
    };
  }
}

export async function retryOrderEmail(logId) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error("Konfigurasi Supabase belum aktif.");
  }

  const siteUrl = typeof window !== "undefined" ? window.location.origin : "";
  const { data, error } = await supabase.functions.invoke("send-order-email", {
    body: {
      retry_log_id: logId,
      site_url: siteUrl,
    },
  });

  if (error) throw error;
  return data;
}

export async function fetchOrderEmailLogs(orderId) {
  if (!isSupabaseConfigured || !supabase || !orderId) return [];
  const { data, error } = await supabase
    .from("email_logs")
    .select("*")
    .eq("order_id", orderId)
    .order("created_at", { ascending: false });

  if (error) return [];
  return data || [];
}

/**
 * Mengirim sinyal ringan via Supabase Realtime Broadcast (tanpa data sensitif)
 * agar halaman pelanggan yang sedang terbuka langsung memuat ulang status terbaru
 * melalui RPC get_order_by_token yang aman.
 */
export async function broadcastOrderUpdate(orderNumber, eventType = "updated") {
  if (!isSupabaseConfigured || !supabase || !orderNumber) return;

  try {
    const channelName = `order-updates:${orderNumber}`;
    const channel = supabase.channel(channelName);
    await new Promise((resolve) => {
      const timeout = setTimeout(resolve, 1500);
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          clearTimeout(timeout);
          resolve();
        }
      });
    });
    await channel.send({
      type: "broadcast",
      event: "order_changed",
      payload: { eventType, at: new Date().toISOString() },
    });
    await supabase.removeChannel(channel);
  } catch {
    // Non-blocking: pelanggan tetap memiliki auto-refresh & tombol Perbarui Status
  }
}

export function subscribeOrderUpdates(orderNumber, onUpdate) {
  if (!isSupabaseConfigured || !supabase || !orderNumber) {
    return () => {};
  }

  const channelName = `order-updates:${orderNumber}`;
  const channel = supabase
    .channel(channelName)
    .on("broadcast", { event: "order_changed" }, () => {
      onUpdate?.();
    })
    .subscribe();

  return () => {
    supabase.removeChannel(channel).catch(() => {});
  };
}
