# Panduan Setup Supabase ProMarket

## 1. Setup Tabel Produk Awal
1. Buka proyek Supabase Anda di Dashboard.
2. Masuk ke **SQL Editor**.
3. Jalankan isi file `supabase-schema.sql` (jika tabel `products` belum ada).

## 2. Setup Sistem Pesanan, Pembayaran Transfer Manual, & Panel Admin
1. Di **SQL Editor**, jalankan isi file `supabase-orders-payments.sql` (jika belum pernah dijalankan).
2. Selanjutnya, jalankan isi file **`supabase-order-confirmation-flow.sql`** untuk mengaktifkan alur:
   - Pemesanan terpisah dari pembayaran (`awaiting_store_confirmation`).
   - Penetapan ongkos kirim & konfirmasi tagihan final oleh admin (`confirm_order_bill`).
   - Batas pembayaran **H+2 pkl. 23:59 WIB** (`calculate_payment_deadline_wib`).
   - Tombol perpanjangan batas pembayaran oleh admin (`extend_payment_deadline`).
3. Pastikan bucket **`payment-proofs`** muncul di menu **Storage**.

## 3. Membuat Akun Admin
1. Masuk ke **Authentication → Users → Add user → Create new user**.
2. Isi email dan password admin Anda (centang **Auto Confirm User**).
3. Jalankan perintah berikut di **SQL Editor** (ganti dengan email admin Anda):
   ```sql
   insert into public.admin_users (user_id, full_name, role)
   select id, 'Admin ProMarket', 'admin'
   from auth.users
   where email = 'EMAIL_ADMIN_ANDA@domain.com'
   on conflict (user_id) do nothing;
   ```
4. Buka aplikasi di `http://localhost:5173/admin/login`, lalu kelola profil toko & rekening bank resmi melalui menu **Profil Toko & Pembayaran** (`/admin/settings`).
