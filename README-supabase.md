# Panduan Setup Supabase ProMarket

## 1. Setup Skema Database (Urutan Eksekusi di SQL Editor)
1. `supabase-schema.sql` — tabel produk, kategori, dan varian awal.
2. `supabase-orders-payments.sql` — tabel pesanan, profil toko, rekening bank, pembayaran, admin, dan storage bucket.
3. `supabase-order-confirmation-flow.sql` — pemisahan alur pemesanan vs pembayaran dan batas waktu **H+2 pkl. 23:59 WIB**.
4. `supabase-fix-create-order.sql` — perbaikan `gen_random_uuid()` & idempotency `client_request_id`.
5. **`supabase-v2-transactions-stock-email.sql`** — reservasi stok anti-overselling (`reserved_quantity`), pengiriman **Mobil Toko**, audit koreksi tagihan (`order_bill_revisions`), bucket `payment-proofs` **private** (akses Signed URL khusus admin), tabel antrean email (`email_logs`), dan pembaruan seluruh RPC atomik.
6. **`supabase-v3-products-categories.sql`** — Manajemen Produk (CRUD, SKU unik, harga normal/promo, satuan, stok, status aktif/nonaktif, produk unggulan), Manajemen Kategori (aktif/nonaktif, proteksi hapus), Storage bucket **`product-images`**, dan tabel **`stock_movements`** untuk riwayat pergerakan stok.

## 2. Membuat Akun Admin
1. Masuk ke **Authentication → Users → Add user → Create new user** (centang **Auto Confirm User**).
2. Daftarkan akun tersebut ke `public.admin_users` melalui **SQL Editor**:
   ```sql
   insert into public.admin_users (user_id, full_name, role)
   select id, 'Admin ProMarket', 'admin'
   from auth.users
   where email = 'EMAIL_ADMIN_ANDA@domain.com'
   on conflict (user_id) do nothing;
   ```
3. Login di `http://localhost:5173/admin/login`, lalu isi data resmi toko (email kontak admin, WhatsApp, rekening bank) melalui **Profil Toko & Pembayaran** (`/admin/settings`).

## 3. Deploy Layanan Email Transaksional (Supabase Edge Function)
File Edge Function tersedia di `supabase/functions/send-order-email/index.ts`.

1. Deploy Edge Function (menggunakan Supabase CLI `npx supabase functions deploy send-order-email --no-verify-jwt` atau langsung melalui **Supabase Dashboard → Edge Functions → Deploy a new function** bernama `send-order-email`).
2. Tambahkan **Secrets** di **Supabase Dashboard → Edge Functions → Secrets** (JANGAN pernah ditaruh di `.env` frontend):
   - `EMAIL_FROM` = alamat pengirim terverifikasi (mis. `order@domainanda.com`)
   - `SITE_URL` = URL website Anda (mis. `http://localhost:5173` atau domain produksi)
   - Salah satu provider API Key:
     - `RESEND_API_KEY` *(jika menggunakan Resend)*, **atau**
     - `BREVO_API_KEY` *(jika menggunakan Brevo)*
   *(Catatan: `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` sudah disediakan otomatis oleh runtime Supabase Edge Functions).*
