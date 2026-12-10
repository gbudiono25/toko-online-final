-- ============================================================================
-- ProMarket: Sistem Pemesanan, Pembayaran Transfer Bank Manual, & Panel Admin
-- Jalankan file ini di Supabase SQL Editor setelah supabase-schema.sql
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Tabel Admin Users & Helper Otorisasi RLS
-- ----------------------------------------------------------------------------
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default 'Admin ProMarket',
  role text not null default 'admin',
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.admin_users
    where user_id = auth.uid()
  );
$$;

-- ----------------------------------------------------------------------------
-- 2. Tabel Profil Toko & Pengaturan Pembayaran (Singleton id = 1)
-- ----------------------------------------------------------------------------
create table if not exists public.store_settings (
  id integer primary key default 1 check (id = 1),
  store_name text not null default 'ProMarket',
  store_tagline text not null default 'Solusi Belanja Profesional',
  whatsapp_number text not null default '628123456789',
  contact_email text not null default 'cs@promarket.id',
  store_address text not null default 'Jakarta, Indonesia',
  default_service_fee numeric not null default 2000,
  payment_deadline_hours integer not null default 24 check (payment_deadline_hours > 0),
  payment_instructions text not null default 'Silakan lakukan transfer sesuai total tagihan ke rekening bank tujuan yang dipilih, lalu unggah bukti transfer Anda pada halaman ini agar pesanan segera diverifikasi admin.',
  updated_at timestamptz not null default now()
);

insert into public.store_settings (id)
values (1)
on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- 3. Tabel Rekening Bank Transfer Manual
-- ----------------------------------------------------------------------------
create table if not exists public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  bank_name text not null,
  account_number text not null,
  account_holder text not null,
  branch_name text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.bank_accounts (bank_name, account_number, account_holder, branch_name, is_active, sort_order)
select v.bank_name, v.account_number, v.account_holder, v.branch_name, v.is_active, v.sort_order
from (
  values
    ('BCA', '1234567890', 'PT ProMarket Indonesia', 'KCU Jakarta Pusat', true, 1),
    ('Mandiri', '1400012345678', 'PT ProMarket Indonesia', 'KC Sudirman', true, 2),
    ('BNI', '0192837465', 'PT ProMarket Indonesia', 'KC Thamrin', true, 3),
    ('BRI', '001201001234567', 'PT ProMarket Indonesia', 'KC Gatot Subroto', true, 4)
) as v(bank_name, account_number, account_holder, branch_name, is_active, sort_order)
where not exists (select 1 from public.bank_accounts);

-- ----------------------------------------------------------------------------
-- 4. Tabel Pesanan (Orders) & Detail Item Pesanan (Order Items)
-- ----------------------------------------------------------------------------
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique,
  access_token text not null,
  customer_name text not null,
  customer_phone text not null,
  customer_email text,
  shipping_address text not null,
  shipping_city text not null,
  shipping_postal_code text,
  shipping_notes text,
  shipping_method text not null,
  shipping_cost numeric not null default 0,
  promo_code text,
  discount_amount numeric not null default 0,
  service_fee numeric not null default 0,
  subtotal numeric not null default 0,
  total_amount numeric not null default 0,
  payment_method text not null default 'bank_transfer',
  bank_account_id uuid references public.bank_accounts(id) on delete set null,
  bank_name_snapshot text,
  bank_account_number_snapshot text,
  bank_account_holder_snapshot text,
  order_status text not null default 'pending_payment'
    check (order_status in ('pending_payment', 'waiting_verification', 'paid', 'processing', 'shipped', 'completed', 'cancelled')),
  payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'waiting_verification', 'verified', 'rejected')),
  tracking_number text,
  payment_due_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_orders_order_number on public.orders(order_number);
create index if not exists idx_orders_created_at on public.orders(created_at desc);
create index if not exists idx_orders_status on public.orders(order_status, payment_status);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  variant_id uuid references public.product_variants(id) on delete set null,
  product_name text not null,
  variant_name text not null default 'Default',
  unit_price numeric not null default 0,
  quantity integer not null check (quantity > 0),
  subtotal numeric not null default 0,
  image_url text,
  created_at timestamptz not null default now()
);

create index if not exists idx_order_items_order_id on public.order_items(order_id);

-- ----------------------------------------------------------------------------
-- 5. Tabel Konfirmasi & Verifikasi Pembayaran Transfer Bank
-- ----------------------------------------------------------------------------
create table if not exists public.payment_confirmations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  bank_account_id uuid references public.bank_accounts(id) on delete set null,
  sender_bank_name text not null,
  sender_account_name text not null,
  transfer_amount numeric not null check (transfer_amount > 0),
  transfer_date date not null default current_date,
  proof_image_path text,
  proof_image_url text,
  customer_note text,
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'approved', 'rejected')),
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_payment_confirmations_order_id on public.payment_confirmations(order_id);
create index if not exists idx_payment_confirmations_status on public.payment_confirmations(verification_status, created_at desc);

-- ----------------------------------------------------------------------------
-- 6. Storage Bucket untuk Bukti Transfer
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'payment-proofs',
  'payment-proofs',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do nothing;

drop policy if exists "public_upload_payment_proofs" on storage.objects;
create policy "public_upload_payment_proofs"
  on storage.objects for insert
  with check (bucket_id = 'payment-proofs');

drop policy if exists "public_read_payment_proofs" on storage.objects;
create policy "public_read_payment_proofs"
  on storage.objects for select
  using (bucket_id = 'payment-proofs');

drop policy if exists "admin_delete_payment_proofs" on storage.objects;
create policy "admin_delete_payment_proofs"
  on storage.objects for delete
  using (bucket_id = 'payment-proofs' and public.is_admin());

-- ----------------------------------------------------------------------------
-- 7. Row Level Security (RLS) - Memperketat tabel lama & melindungi tabel baru
-- ----------------------------------------------------------------------------
alter table public.admin_users enable row level security;
alter table public.store_settings enable row level security;
alter table public.bank_accounts enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payment_confirmations enable row level security;

-- Perketat policy tulis pada tabel produk/kategori/varian (publik hanya boleh SELECT)
drop policy if exists "allow_insert_access_to_categories" on public.categories;
drop policy if exists "allow_update_access_to_categories" on public.categories;
drop policy if exists "allow_delete_access_to_categories" on public.categories;
drop policy if exists "admin_write_categories" on public.categories;
create policy "admin_write_categories" on public.categories
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "allow_insert_access_to_products" on public.products;
drop policy if exists "allow_update_access_to_products" on public.products;
drop policy if exists "allow_delete_access_to_products" on public.products;
drop policy if exists "admin_write_products" on public.products;
create policy "admin_write_products" on public.products
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "allow_insert_access_to_product_variants" on public.product_variants;
drop policy if exists "allow_update_access_to_product_variants" on public.product_variants;
drop policy if exists "allow_delete_access_to_product_variants" on public.product_variants;
drop policy if exists "admin_write_product_variants" on public.product_variants;
create policy "admin_write_product_variants" on public.product_variants
  for all using (public.is_admin()) with check (public.is_admin());

-- Policy admin_users
drop policy if exists "admin_users_read_self" on public.admin_users;
create policy "admin_users_read_self" on public.admin_users
  for select using (user_id = auth.uid() or public.is_admin());

-- Policy store_settings
drop policy if exists "store_settings_public_read" on public.store_settings;
create policy "store_settings_public_read" on public.store_settings
  for select using (true);

drop policy if exists "store_settings_admin_write" on public.store_settings;
create policy "store_settings_admin_write" on public.store_settings
  for all using (public.is_admin()) with check (public.is_admin());

-- Policy bank_accounts
drop policy if exists "bank_accounts_public_read" on public.bank_accounts;
create policy "bank_accounts_public_read" on public.bank_accounts
  for select using (is_active = true or public.is_admin());

drop policy if exists "bank_accounts_admin_write" on public.bank_accounts;
create policy "bank_accounts_admin_write" on public.bank_accounts
  for all using (public.is_admin()) with check (public.is_admin());

-- Policy orders, order_items, payment_confirmations (Admin akses penuh; pelanggan melalui RPC aman)
drop policy if exists "orders_admin_all" on public.orders;
create policy "orders_admin_all" on public.orders
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "order_items_admin_all" on public.order_items;
create policy "order_items_admin_all" on public.order_items
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "payment_confirmations_admin_all" on public.payment_confirmations;
create policy "payment_confirmations_admin_all" on public.payment_confirmations
  for all using (public.is_admin()) with check (public.is_admin());

-- ----------------------------------------------------------------------------
-- 8. RPC Aman untuk Pelanggan & Admin
-- ----------------------------------------------------------------------------

-- 8A. Buat Pesanan Baru (Guest Checkout)
create or replace function public.create_order(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_bank record;
  v_settings record;
  v_order_id uuid;
  v_order_number text;
  v_access_token text;
  v_subtotal numeric := 0;
  v_shipping_cost numeric := coalesce((p_payload->>'shipping_cost')::numeric, 0);
  v_promo_code text := upper(trim(coalesce(p_payload->>'promo_code', '')));
  v_discount numeric := 0;
  v_service_fee numeric := 2000;
  v_total numeric := 0;
  v_deadline_hours integer := 24;
  v_due_at timestamptz;
  v_item jsonb;
  v_qty integer;
  v_unit_price numeric;
  v_product_id uuid;
  v_variant_id uuid;
  v_db_product record;
begin
  if jsonb_typeof(p_payload->'items') <> 'array' or jsonb_array_length(p_payload->'items') = 0 then
    raise exception 'Keranjang belanja tidak boleh kosong.';
  end if;

  if trim(coalesce(p_payload->>'customer_name', '')) = '' then
    raise exception 'Nama lengkap wajib diisi.';
  end if;

  if trim(coalesce(p_payload->>'customer_phone', '')) = '' then
    raise exception 'Nomor WhatsApp/HP wajib diisi.';
  end if;

  if trim(coalesce(p_payload->>'shipping_address', '')) = '' then
    raise exception 'Alamat pengiriman wajib diisi.';
  end if;

  if trim(coalesce(p_payload->>'shipping_city', '')) = '' then
    raise exception 'Kota/Kabupaten wajib diisi.';
  end if;

  select * into v_bank
  from public.bank_accounts
  where id = (p_payload->>'bank_account_id')::uuid
    and is_active = true;

  if not found then
    raise exception 'Rekening bank tujuan tidak valid atau tidak aktif.';
  end if;

  select * into v_settings from public.store_settings where id = 1;
  if found then
    v_service_fee := coalesce(v_settings.default_service_fee, 2000);
    v_deadline_hours := coalesce(v_settings.payment_deadline_hours, 24);
  end if;

  -- Hitung subtotal (validasi harga ke tabel products bila product_id UUID valid)
  for v_item in select * from jsonb_array_elements(p_payload->'items')
  loop
    v_qty := greatest(1, coalesce((v_item->>'quantity')::integer, 1));
    v_unit_price := coalesce((v_item->>'unit_price')::numeric, 0);

    begin
      v_product_id := (v_item->>'product_id')::uuid;
    exception when others then
      v_product_id := null;
    end;

    if v_product_id is not null then
      select id, price into v_db_product from public.products where id = v_product_id;
      if found then
        v_unit_price := v_db_product.price;
      end if;
    end if;

    v_subtotal := v_subtotal + (v_unit_price * v_qty);
  end loop;

  if v_promo_code = 'PROMONTHLY' and v_subtotal > 0 then
    v_discount := 50000;
  end if;

  v_total := greatest(0, v_subtotal + v_shipping_cost + v_service_fee - v_discount);
  v_order_number := 'PM-' || to_char(now() at time zone 'Asia/Jakarta', 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_access_token := replace(gen_random_uuid()::text, '-', '');
  v_due_at := now() + make_interval(hours => v_deadline_hours);

  insert into public.orders (
    order_number,
    access_token,
    customer_name,
    customer_phone,
    customer_email,
    shipping_address,
    shipping_city,
    shipping_postal_code,
    shipping_notes,
    shipping_method,
    shipping_cost,
    promo_code,
    discount_amount,
    service_fee,
    subtotal,
    total_amount,
    payment_method,
    bank_account_id,
    bank_name_snapshot,
    bank_account_number_snapshot,
    bank_account_holder_snapshot,
    order_status,
    payment_status,
    payment_due_at
  )
  values (
    v_order_number,
    v_access_token,
    trim(p_payload->>'customer_name'),
    trim(p_payload->>'customer_phone'),
    nullif(trim(coalesce(p_payload->>'customer_email', '')), ''),
    trim(p_payload->>'shipping_address'),
    trim(p_payload->>'shipping_city'),
    nullif(trim(coalesce(p_payload->>'shipping_postal_code', '')), ''),
    nullif(trim(coalesce(p_payload->>'shipping_notes', '')), ''),
    coalesce(nullif(trim(p_payload->>'shipping_method'), ''), 'J&T Express (Regular)'),
    v_shipping_cost,
    nullif(v_promo_code, ''),
    v_discount,
    v_service_fee,
    v_subtotal,
    v_total,
    'bank_transfer',
    v_bank.id,
    v_bank.bank_name,
    v_bank.account_number,
    v_bank.account_holder,
    'pending_payment',
    'unpaid',
    v_due_at
  )
  returning id into v_order_id;

  -- Simpan order_items
  for v_item in select * from jsonb_array_elements(p_payload->'items')
  loop
    v_qty := greatest(1, coalesce((v_item->>'quantity')::integer, 1));
    v_unit_price := coalesce((v_item->>'unit_price')::numeric, 0);

    begin
      v_product_id := (v_item->>'product_id')::uuid;
    exception when others then
      v_product_id := null;
    end;

    begin
      v_variant_id := (v_item->>'variant_id')::uuid;
    exception when others then
      v_variant_id := null;
    end;

    if v_product_id is not null then
      select id, price into v_db_product from public.products where id = v_product_id;
      if found then
        v_unit_price := v_db_product.price;
      else
        v_product_id := null;
      end if;
    end if;

    insert into public.order_items (
      order_id,
      product_id,
      variant_id,
      product_name,
      variant_name,
      unit_price,
      quantity,
      subtotal,
      image_url
    )
    values (
      v_order_id,
      v_product_id,
      v_variant_id,
      coalesce(nullif(trim(v_item->>'product_name'), ''), 'Produk'),
      coalesce(nullif(trim(v_item->>'variant_name'), ''), 'Default'),
      v_unit_price,
      v_qty,
      v_unit_price * v_qty,
      nullif(trim(coalesce(v_item->>'image_url', '')), '')
    );
  end loop;

  return jsonb_build_object(
    'id', v_order_id,
    'order_number', v_order_number,
    'access_token', v_access_token,
    'total_amount', v_total,
    'payment_due_at', v_due_at
  );
end;
$$;

-- 8B. Ambil Detail Pesanan Pelanggan Berdasarkan Nomor Pesanan + Token Akses
create or replace function public.get_order_by_token(
  p_order_number text,
  p_access_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_order public.orders%rowtype;
  v_items jsonb;
  v_confirmations jsonb;
  v_settings jsonb;
begin
  select * into v_order
  from public.orders
  where order_number = trim(p_order_number)
    and (access_token = trim(coalesce(p_access_token, '')) or public.is_admin());

  if not found then
    return null;
  end if;

  select coalesce(jsonb_agg(to_jsonb(oi) order by oi.created_at asc), '[]'::jsonb)
  into v_items
  from public.order_items oi
  where oi.order_id = v_order.id;

  select coalesce(jsonb_agg(to_jsonb(pc) order by pc.created_at desc), '[]'::jsonb)
  into v_confirmations
  from public.payment_confirmations pc
  where pc.order_id = v_order.id;

  select to_jsonb(ss) into v_settings
  from public.store_settings ss
  where ss.id = 1;

  return jsonb_build_object(
    'order', to_jsonb(v_order),
    'items', v_items,
    'confirmations', v_confirmations,
    'store_settings', v_settings
  );
end;
$$;

-- 8C. Kirim Konfirmasi & Bukti Transfer oleh Pelanggan
create or replace function public.submit_payment_confirmation(
  p_order_number text,
  p_access_token text,
  p_sender_bank_name text,
  p_sender_account_name text,
  p_transfer_amount numeric,
  p_transfer_date date,
  p_proof_image_path text,
  p_proof_image_url text,
  p_customer_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_conf public.payment_confirmations%rowtype;
begin
  select * into v_order
  from public.orders
  where order_number = trim(p_order_number)
    and access_token = trim(coalesce(p_access_token, ''));

  if not found then
    raise exception 'Pesanan tidak ditemukan atau kode akses tidak valid.';
  end if;

  if v_order.order_status = 'cancelled' then
    raise exception 'Pesanan yang sudah dibatalkan tidak dapat dikonfirmasi pembayarannya.';
  end if;

  if v_order.payment_status = 'verified' then
    raise exception 'Pembayaran untuk pesanan ini sudah diverifikasi.';
  end if;

  if trim(coalesce(p_sender_bank_name, '')) = '' or trim(coalesce(p_sender_account_name, '')) = '' then
    raise exception 'Bank pengirim dan nama pemilik rekening pengirim wajib diisi.';
  end if;

  if coalesce(p_transfer_amount, 0) <= 0 then
    raise exception 'Nominal transfer harus lebih dari 0.';
  end if;

  insert into public.payment_confirmations (
    order_id,
    bank_account_id,
    sender_bank_name,
    sender_account_name,
    transfer_amount,
    transfer_date,
    proof_image_path,
    proof_image_url,
    customer_note,
    verification_status
  )
  values (
    v_order.id,
    v_order.bank_account_id,
    trim(p_sender_bank_name),
    trim(p_sender_account_name),
    p_transfer_amount,
    coalesce(p_transfer_date, current_date),
    nullif(trim(coalesce(p_proof_image_path, '')), ''),
    nullif(trim(coalesce(p_proof_image_url, '')), ''),
    nullif(trim(coalesce(p_customer_note, '')), ''),
    'pending'
  )
  returning * into v_conf;

  update public.orders
  set
    payment_status = 'waiting_verification',
    order_status = 'waiting_verification',
    updated_at = now()
  where id = v_order.id;

  return to_jsonb(v_conf);
end;
$$;

-- 8D. Verifikasi Pembayaran oleh Admin (Approve / Reject + Potong Stok)
create or replace function public.verify_payment_confirmation(
  p_confirmation_id uuid,
  p_decision text,
  p_admin_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conf public.payment_confirmations%rowtype;
  v_item record;
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat memverifikasi pembayaran.';
  end if;

  if p_decision not in ('approved', 'rejected') then
    raise exception 'Keputusan verifikasi tidak valid.';
  end if;

  select * into v_conf
  from public.payment_confirmations
  where id = p_confirmation_id;

  if not found then
    raise exception 'Data konfirmasi pembayaran tidak ditemukan.';
  end if;

  if p_decision = 'rejected' and trim(coalesce(p_admin_note, '')) = '' then
    raise exception 'Alasan penolakan wajib diisi saat menolak pembayaran.';
  end if;

  update public.payment_confirmations
  set
    verification_status = p_decision,
    verified_by = auth.uid(),
    verified_at = now(),
    admin_note = nullif(trim(coalesce(p_admin_note, '')), ''),
    updated_at = now()
  where id = p_confirmation_id
  returning * into v_conf;

  if p_decision = 'approved' then
    update public.orders
    set
      payment_status = 'verified',
      order_status = case
        when order_status in ('pending_payment', 'waiting_verification') then 'paid'
        else order_status
      end,
      updated_at = now()
    where id = v_conf.order_id;

    -- Potong stok pada product_variants jika tersedia
    for v_item in
      select product_id, variant_id, quantity
      from public.order_items
      where order_id = v_conf.order_id
    loop
      if v_item.variant_id is not null then
        update public.product_variants
        set stock_quantity = greatest(0, stock_quantity - v_item.quantity),
            updated_at = now()
        where id = v_item.variant_id;
      elsif v_item.product_id is not null then
        update public.product_variants
        set stock_quantity = greatest(0, stock_quantity - v_item.quantity),
            updated_at = now()
        where id = (
          select pv.id
          from public.product_variants pv
          where pv.product_id = v_item.product_id and pv.is_active = true
          order by pv.created_at asc
          limit 1
        );
      end if;
    end loop;
  else
    update public.orders
    set
      payment_status = 'rejected',
      order_status = 'pending_payment',
      updated_at = now()
    where id = v_conf.order_id;
  end if;

  return to_jsonb(v_conf);
end;
$$;

grant execute on function public.create_order(jsonb) to anon, authenticated;
grant execute on function public.get_order_by_token(text, text) to anon, authenticated;
grant execute on function public.submit_payment_confirmation(text, text, text, text, numeric, date, text, text, text) to anon, authenticated;
grant execute on function public.verify_payment_confirmation(uuid, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- CATATAN SETUP ADMIN (Jalankan setelah membuat user di Authentication > Users)
-- Ganti email di bawah dengan email akun admin Anda:
-- ----------------------------------------------------------------------------
-- insert into public.admin_users (user_id, full_name, role)
-- select id, 'Admin ProMarket', 'admin'
-- from auth.users
-- where email = 'admin@promarket.id'
-- on conflict (user_id) do nothing;
