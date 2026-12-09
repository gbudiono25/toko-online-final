# Panduan Setup Supabase ProMarket

## 1. Setup Tabel Produk Awal
1. Buka proyek Supabase Anda di Dashboard.
2. Masuk ke **SQL Editor**.
3. Jalankan isi file `supabase-schema.sql` (jika tabel `products` belum ada).

## 2. Setup Sistem Pesanan, Pembayaran Transfer Manual, & Panel Admin
1. Di **SQL Editor**, jalankan seluruh isi file `supabase-orders-payments.sql`.
2. Pastikan tabel berikut muncul di **Table Editor**:
   - `admin_users`
   - `store_settings`
   - `bank_accounts`
   - `orders`
   - `order_items`
   - `payment_confirmations`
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
4. Buka aplikasi di `http://localhost:5173/admin/login` untuk masuk ke **Admin Console**.
