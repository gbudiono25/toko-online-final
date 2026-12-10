-- ============================================================================
-- ProMarket v2: Penyempurnaan Transaksi, Reservasi Stok, Bucket Private,
--               Audit Koreksi Tagihan, Mobil Toko, dan Log Email Transaksional
-- Jalankan file ini di Supabase SQL Editor setelah migrasi sebelumnya.
-- Aman dijalankan ulang (idempotent), tidak menghapus data pesanan/produk/rekening.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Reservasi Stok Anti-Overselling pada public.product_variants
-- ----------------------------------------------------------------------------
alter table public.product_variants
  add column if not exists reserved_quantity integer not null default 0;

update public.product_variants
set reserved_quantity = 0
where reserved_quantity < 0;

alter table public.product_variants
  drop constraint if exists product_variants_stock_nonnegative,
  drop constraint if exists product_variants_reserved_nonnegative,
  drop constraint if exists product_variants_reserved_lte_stock;

alter table public.product_variants
  add constraint product_variants_stock_nonnegative check (stock_quantity >= 0),
  add constraint product_variants_reserved_nonnegative check (reserved_quantity >= 0),
  add constraint product_variants_reserved_lte_stock check (reserved_quantity <= stock_quantity);

-- ----------------------------------------------------------------------------
-- 2. Kolom Tambahan pada public.orders & public.payment_confirmations
-- ----------------------------------------------------------------------------
alter table public.orders
  add column if not exists delivery_vehicle_info text,
  add column if not exists delivery_schedule_note text,
  add column if not exists stock_reserved_at timestamptz,
  add column if not exists stock_released_at timestamptz;

alter table public.payment_confirmations
  add column if not exists proof_file_name text;

-- ----------------------------------------------------------------------------
-- 3. Tabel Audit Koreksi Tagihan (public.order_bill_revisions)
-- ----------------------------------------------------------------------------
create table if not exists public.order_bill_revisions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  previous_shipping_cost numeric not null default 0,
  new_shipping_cost numeric not null default 0,
  previous_service_fee numeric not null default 0,
  new_service_fee numeric not null default 0,
  previous_total numeric not null default 0,
  new_total numeric not null default 0,
  reason text not null,
  revised_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_order_bill_revisions_order_id
  on public.order_bill_revisions(order_id, created_at desc);

alter table public.order_bill_revisions enable row level security;

drop policy if exists "order_bill_revisions_admin_all" on public.order_bill_revisions;
create policy "order_bill_revisions_admin_all" on public.order_bill_revisions
  for all using (public.is_admin()) with check (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4. Tabel Antrean & Audit Email Transaksional (public.email_logs)
-- ----------------------------------------------------------------------------
create table if not exists public.email_logs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id) on delete cascade,
  event_type text not null
    check (
      event_type in (
        'order_created',
        'bill_confirmed',
        'payment_submitted',
        'payment_approved',
        'payment_rejected',
        'order_shipped',
        'order_completed'
      )
    ),
  recipient_type text not null check (recipient_type in ('customer', 'admin')),
  recipient_email text not null,
  subject text not null,
  idempotency_key text not null unique,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  provider text,
  provider_message_id text,
  error_message text,
  attempt_count integer not null default 0,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_email_logs_order_id on public.email_logs(order_id, created_at desc);
create index if not exists idx_email_logs_status on public.email_logs(status, created_at desc);

alter table public.email_logs enable row level security;

drop policy if exists "email_logs_admin_all" on public.email_logs;
create policy "email_logs_admin_all" on public.email_logs
  for all using (public.is_admin()) with check (public.is_admin());

-- ----------------------------------------------------------------------------
-- 5. Keamanan Bucket Storage payment-proofs -> PRIVATE (Akses Hanya Admin)
-- ----------------------------------------------------------------------------
update storage.buckets
set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
where id = 'payment-proofs';

drop policy if exists "public_read_payment_proofs" on storage.objects;
drop policy if exists "admin_read_payment_proofs" on storage.objects;
create policy "admin_read_payment_proofs"
  on storage.objects for select
  using (bucket_id = 'payment-proofs' and public.is_admin());

drop policy if exists "public_upload_payment_proofs" on storage.objects;
create policy "public_upload_payment_proofs"
  on storage.objects for insert
  with check (bucket_id = 'payment-proofs');

drop policy if exists "admin_delete_payment_proofs" on storage.objects;
create policy "admin_delete_payment_proofs"
  on storage.objects for delete
  using (bucket_id = 'payment-proofs' and public.is_admin());

-- ----------------------------------------------------------------------------
-- 6. Helper Internal: Lepas Reservasi Stok untuk 1 Pesanan (Atomik)
-- ----------------------------------------------------------------------------
create or replace function public.release_order_stock_reservation(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_item record;
  v_variant_id uuid;
begin
  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    return;
  end if;

  if v_order.stock_reserved_at is null or v_order.stock_released_at is not null then
    return;
  end if;

  for v_item in
    select product_id, variant_id, quantity
    from public.order_items
    where order_id = v_order.id
  loop
    v_variant_id := v_item.variant_id;
    if v_variant_id is null and v_item.product_id is not null then
      select pv.id into v_variant_id
      from public.product_variants pv
      where pv.product_id = v_item.product_id
      order by pv.created_at asc
      limit 1;
    end if;

    if v_variant_id is not null then
      update public.product_variants
      set
        reserved_quantity = greatest(0, reserved_quantity - v_item.quantity),
        updated_at = now()
      where id = v_variant_id;
    end if;
  end loop;

  update public.orders
  set
    stock_released_at = now(),
    updated_at = now()
  where id = v_order.id;
end;
$$;

-- Lepas reservasi stok pesanan yang melewati batas waktu pembayaran tanpa bukti aktif
-- (TIDAK menghapus pesanan; riwayat transaksi tetap tersimpan)
create or replace function public.release_expired_stock_reservations()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order record;
  v_count integer := 0;
begin
  for v_order in
    select o.id
    from public.orders o
    where o.stock_reserved_at is not null
      and o.stock_released_at is null
      and o.payment_due_at is not null
      and now() > o.payment_due_at
      and o.payment_status in ('unpaid', 'rejected')
      and o.order_status not in ('cancelled', 'completed', 'paid', 'processing', 'shipped')
      and not exists (
        select 1
        from public.payment_confirmations pc
        where pc.order_id = o.id
          and pc.verification_status in ('pending', 'approved')
      )
  loop
    perform public.release_order_stock_reservation(v_order.id);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Pembaruan RPC create_order (Email WAJIB, Mobil Toko, Idempotent)
-- ----------------------------------------------------------------------------
create or replace function public.create_order(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_existing public.orders%rowtype;
  v_client_request_id text := nullif(trim(coalesce(p_payload->>'client_request_id', '')), '');
  v_customer_email text := trim(coalesce(p_payload->>'customer_email', ''));
  v_order_id uuid;
  v_order_number text;
  v_access_token text;
  v_subtotal numeric := 0;
  v_promo_code text := upper(trim(coalesce(p_payload->>'promo_code', '')));
  v_discount numeric := 0;
  v_provisional_total numeric := 0;
  v_item jsonb;
  v_qty integer;
  v_unit_price numeric;
  v_product_id uuid;
  v_variant_id uuid;
  v_db_product record;
  v_attempt integer := 0;
begin
  if v_client_request_id is not null then
    select * into v_existing
    from public.orders
    where client_request_id = v_client_request_id;

    if found then
      return jsonb_build_object(
        'id', v_existing.id,
        'order_number', v_existing.order_number,
        'access_token', v_existing.access_token,
        'total_amount', v_existing.total_amount,
        'order_status', v_existing.order_status,
        'payment_status', v_existing.payment_status,
        'bill_confirmed_at', v_existing.bill_confirmed_at,
        'payment_due_at', v_existing.payment_due_at,
        'deduplicated', true
      );
    end if;
  end if;

  if jsonb_typeof(p_payload->'items') <> 'array' or jsonb_array_length(p_payload->'items') = 0 then
    raise exception 'Keranjang belanja tidak boleh kosong.';
  end if;

  if trim(coalesce(p_payload->>'customer_name', '')) = '' then
    raise exception 'Nama lengkap wajib diisi.';
  end if;

  if trim(coalesce(p_payload->>'customer_phone', '')) = '' then
    raise exception 'Nomor WhatsApp/HP wajib diisi.';
  end if;

  if v_customer_email = '' or v_customer_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Alamat email yang valid wajib diisi.';
  end if;

  if trim(coalesce(p_payload->>'shipping_address', '')) = '' then
    raise exception 'Alamat pengiriman wajib diisi.';
  end if;

  if trim(coalesce(p_payload->>'shipping_city', '')) = '' then
    raise exception 'Kota/Kabupaten wajib diisi.';
  end if;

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

  v_provisional_total := greatest(0, v_subtotal - v_discount);

  loop
    v_attempt := v_attempt + 1;
    v_order_number := 'PM-'
      || to_char(now() at time zone 'Asia/Jakarta', 'YYYYMMDD')
      || '-'
      || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    exit when not exists (
      select 1 from public.orders where order_number = v_order_number
    ) or v_attempt >= 5;
  end loop;

  v_access_token := replace(gen_random_uuid()::text, '-', '');

  insert into public.orders (
    client_request_id,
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
    order_status,
    payment_status,
    bill_confirmed_at,
    payment_due_at
  )
  values (
    v_client_request_id,
    v_order_number,
    v_access_token,
    trim(p_payload->>'customer_name'),
    trim(p_payload->>'customer_phone'),
    v_customer_email,
    trim(p_payload->>'shipping_address'),
    trim(p_payload->>'shipping_city'),
    nullif(trim(coalesce(p_payload->>'shipping_postal_code', '')), ''),
    nullif(trim(coalesce(p_payload->>'shipping_notes', '')), ''),
    coalesce(nullif(trim(p_payload->>'shipping_method'), ''), 'Reguler (J&T / JNE / SiCepat)'),
    0,
    nullif(v_promo_code, ''),
    v_discount,
    0,
    v_subtotal,
    v_provisional_total,
    'bank_transfer',
    'awaiting_store_confirmation',
    'unpaid',
    null,
    null
  )
  returning id into v_order_id;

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
    'total_amount', v_provisional_total,
    'order_status', 'awaiting_store_confirmation',
    'payment_status', 'unpaid',
    'bill_confirmed_at', null,
    'payment_due_at', null
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. Pembaruan RPC confirm_order_bill
--    - 1 transaksi atomik: jenis kirim, Mobil Toko, ongkir, biaya lain, resi,
--      total final, status MENUNGGU PEMBAYARAN, batas H+2 pkl. 23:59 WIB,
--      reservasi stok anti-overselling, dan audit log jika berupa koreksi!
-- ----------------------------------------------------------------------------
drop function if exists public.confirm_order_bill(uuid, numeric, text, numeric, text);

create or replace function public.confirm_order_bill(
  p_order_id uuid,
  p_shipping_cost numeric,
  p_shipping_method text default null,
  p_service_fee numeric default 0,
  p_admin_note text default null,
  p_tracking_number text default null,
  p_delivery_vehicle_info text default null,
  p_delivery_schedule_note text default null,
  p_revision_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_has_locked_conf boolean;
  v_now timestamptz := now();
  v_due_at timestamptz;
  v_shipping numeric := greatest(0, coalesce(p_shipping_cost, 0));
  v_service numeric := greatest(0, coalesce(p_service_fee, 0));
  v_final_total numeric;
  v_is_revision boolean := false;
  v_item record;
  v_variant public.product_variants%rowtype;
  v_variant_id uuid;
  v_available integer;
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat mengonfirmasi pesanan & tagihan final.';
  end if;

  -- Bebaskan reservasi stok dari pesanan lain yang sudah kedaluwarsa terlebih dahulu
  perform public.release_expired_stock_reservations();

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Pesanan tidak ditemukan.';
  end if;

  if v_order.order_status in ('cancelled', 'completed', 'paid', 'processing', 'shipped') then
    raise exception 'Tagihan tidak dapat diubah pada status pesanan saat ini.';
  end if;

  if v_order.payment_status in ('waiting_verification', 'verified') then
    raise exception 'Tagihan terkunci karena bukti pembayaran sudah dikirim atau pembayaran telah diverifikasi.';
  end if;

  select exists (
    select 1
    from public.payment_confirmations pc
    where pc.order_id = v_order.id
      and pc.verification_status in ('pending', 'approved')
  ) into v_has_locked_conf;

  if v_has_locked_conf then
    raise exception 'Tagihan terkunci karena sudah terdapat konfirmasi pembayaran aktif/disetujui.';
  end if;

  v_is_revision := (v_order.bill_confirmed_at is not null);
  if v_is_revision and trim(coalesce(p_revision_reason, '')) = '' then
    raise exception 'Tagihan sudah pernah dikonfirmasi. Alasan koreksi tagihan wajib diisi agar tercatat.';
  end if;

  v_final_total := greatest(0, v_order.subtotal + v_shipping + v_service - coalesce(v_order.discount_amount, 0));

  -- Reservasi stok secara atomik jika belum ditahan (atau sudah sempat dilepas)
  if v_order.stock_reserved_at is null or v_order.stock_released_at is not null then
    for v_item in
      select id, product_id, variant_id, product_name, quantity
      from public.order_items
      where order_id = v_order.id
      order by created_at asc
    loop
      v_variant_id := v_item.variant_id;
      if v_variant_id is null and v_item.product_id is not null then
        select pv.id into v_variant_id
        from public.product_variants pv
        where pv.product_id = v_item.product_id
          and pv.is_active = true
        order by pv.created_at asc
        limit 1;
      end if;

      if v_variant_id is not null then
        select * into v_variant
        from public.product_variants
        where id = v_variant_id
        for update;

        if found then
          v_available := v_variant.stock_quantity - v_variant.reserved_quantity;
          if v_available < v_item.quantity then
            raise exception 'Stok tidak mencukupi untuk produk "%": tersedia %, dibutuhkan %.',
              v_item.product_name, v_available, v_item.quantity;
          end if;

          update public.product_variants
          set
            reserved_quantity = reserved_quantity + v_item.quantity,
            updated_at = v_now
          where id = v_variant.id;

          -- Catat variant_id yang direservasi bila belum terisi di order_items
          if v_item.variant_id is null then
            update public.order_items
            set variant_id = v_variant.id
            where id = v_item.id;
          end if;
        end if;
      end if;
    end loop;
  end if;

  -- Catat log koreksi bila merupakan perubahan tagihan pasca-konfirmasi
  if v_is_revision then
    insert into public.order_bill_revisions (
      order_id,
      previous_shipping_cost,
      new_shipping_cost,
      previous_service_fee,
      new_service_fee,
      previous_total,
      new_total,
      reason,
      revised_by
    )
    values (
      v_order.id,
      coalesce(v_order.shipping_cost, 0),
      v_shipping,
      coalesce(v_order.service_fee, 0),
      v_service,
      coalesce(v_order.total_amount, 0),
      v_final_total,
      trim(p_revision_reason),
      auth.uid()
    );
  end if;

  -- Tetapkan batas pembayaran H+2 pkl. 23:59 WIB (tetap konsisten jika hanya revisi minor sebelum overdue)
  v_due_at := public.calculate_payment_deadline_wib(v_now);

  update public.orders
  set
    shipping_cost = v_shipping,
    shipping_method = coalesce(nullif(trim(coalesce(p_shipping_method, '')), ''), shipping_method),
    service_fee = v_service,
    total_amount = v_final_total,
    bill_confirmed_at = v_now,
    bill_confirmed_by = auth.uid(),
    bill_admin_note = nullif(trim(coalesce(p_admin_note, '')), ''),
    tracking_number = coalesce(nullif(trim(coalesce(p_tracking_number, '')), ''), tracking_number),
    delivery_vehicle_info = nullif(trim(coalesce(p_delivery_vehicle_info, '')), ''),
    delivery_schedule_note = nullif(trim(coalesce(p_delivery_schedule_note, '')), ''),
    stock_reserved_at = coalesce(
      case when stock_released_at is not null then null else stock_reserved_at end,
      v_now
    ),
    stock_released_at = null,
    payment_due_at = v_due_at,
    order_status = 'pending_payment',
    updated_at = v_now
  where id = v_order.id
  returning * into v_order;

  return to_jsonb(v_order);
end;
$$;

-- ----------------------------------------------------------------------------
-- 9. Pembaruan RPC submit_payment_confirmation
--    - Validasi nominal transfer WAJIB SAMA PERSIS dengan total tagihan final
--    - Simpan nama file asli bukti transfer (proof_file_name)
-- ----------------------------------------------------------------------------
drop function if exists public.submit_payment_confirmation(text, text, text, text, numeric, date, text, text, text, uuid);

create or replace function public.submit_payment_confirmation(
  p_order_number text,
  p_access_token text,
  p_sender_bank_name text,
  p_sender_account_name text,
  p_transfer_amount numeric,
  p_transfer_date date,
  p_proof_image_path text,
  p_proof_image_url text,
  p_customer_note text default null,
  p_bank_account_id uuid default null,
  p_proof_file_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_conf public.payment_confirmations%rowtype;
  v_bank public.bank_accounts%rowtype;
  v_has_pending boolean;
  v_target_bank_id uuid;
begin
  select * into v_order
  from public.orders
  where order_number = trim(p_order_number)
    and access_token = trim(coalesce(p_access_token, ''))
  for update;

  if not found then
    raise exception 'Pesanan tidak ditemukan atau tautan akses tidak valid.';
  end if;

  if v_order.order_status = 'cancelled' then
    raise exception 'Pesanan yang sudah dibatalkan tidak dapat dikonfirmasi pembayarannya.';
  end if;

  if v_order.order_status = 'awaiting_store_confirmation' or v_order.bill_confirmed_at is null then
    raise exception 'Tagihan final belum dikonfirmasi oleh toko. Anda belum dapat mengunggah bukti pembayaran.';
  end if;

  if v_order.payment_status = 'verified' then
    raise exception 'Pembayaran untuk pesanan ini sudah diverifikasi.';
  end if;

  if v_order.payment_status = 'waiting_verification' then
    raise exception 'Bukti pembayaran Anda sedang menunggu verifikasi admin.';
  end if;

  select exists (
    select 1
    from public.payment_confirmations pc
    where pc.order_id = v_order.id
      and pc.verification_status = 'pending'
  ) into v_has_pending;

  if v_has_pending then
    raise exception 'Bukti pembayaran sebelumnya masih menunggu verifikasi admin.';
  end if;

  if v_order.payment_due_at is not null and now() > v_order.payment_due_at then
    raise exception 'Batas waktu pembayaran telah terlewati. Silakan hubungi toko sebelum melakukan transfer.';
  end if;

  if trim(coalesce(p_sender_account_name, '')) = '' then
    raise exception 'Nama pengirim/rekening asal wajib diisi.';
  end if;

  if nullif(trim(coalesce(p_proof_image_path, '')), '') is null then
    raise exception 'Bukti transfer wajib diunggah.';
  end if;

  if coalesce(p_transfer_amount, 0) <> coalesce(v_order.total_amount, 0) then
    raise exception 'Jumlah pembayaran (Rp %) harus sama persis dengan total tagihan final (Rp %).',
      coalesce(p_transfer_amount, 0), coalesce(v_order.total_amount, 0);
  end if;

  v_target_bank_id := coalesce(p_bank_account_id, v_order.bank_account_id);
  if v_target_bank_id is not null then
    select * into v_bank
    from public.bank_accounts
    where id = v_target_bank_id
      and is_active = true;

    if not found then
      raise exception 'Rekening bank tujuan yang dipilih tidak valid atau tidak aktif.';
    end if;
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
    proof_file_name,
    customer_note,
    verification_status
  )
  values (
    v_order.id,
    v_target_bank_id,
    coalesce(nullif(trim(coalesce(p_sender_bank_name, '')), ''), 'Transfer Bank'),
    trim(p_sender_account_name),
    p_transfer_amount,
    coalesce(p_transfer_date, (now() at time zone 'Asia/Jakarta')::date),
    trim(p_proof_image_path),
    null, -- Bucket private: akses melalui Signed URL khusus admin
    coalesce(nullif(trim(coalesce(p_proof_file_name, '')), ''), split_part(trim(p_proof_image_path), '/', 3)),
    nullif(trim(coalesce(p_customer_note, '')), ''),
    'pending'
  )
  returning * into v_conf;

  update public.orders
  set
    bank_account_id = coalesce(v_target_bank_id, bank_account_id),
    bank_name_snapshot = coalesce(v_bank.bank_name, bank_name_snapshot),
    bank_account_number_snapshot = coalesce(v_bank.account_number, bank_account_number_snapshot),
    bank_account_holder_snapshot = coalesce(v_bank.account_holder, bank_account_holder_snapshot),
    payment_status = 'waiting_verification',
    order_status = 'waiting_verification',
    updated_at = now()
  where id = v_order.id;

  return to_jsonb(v_conf);
end;
$$;

-- ----------------------------------------------------------------------------
-- 10. Pembaruan RPC verify_payment_confirmation
--     - Saat DISETUJUI: payment_status = 'verified', order_status = 'processing' (DIPROSES),
--       kurangi stock_quantity secara atomik & lepas reserved_quantity tanpa stok negatif!
--     - Saat DITOLAK: wajib alasan, payment_status = 'rejected', order_status = 'pending_payment'
-- ----------------------------------------------------------------------------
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
  v_order public.orders%rowtype;
  v_item record;
  v_variant_id uuid;
  v_variant public.product_variants%rowtype;
  v_was_reserved boolean;
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat memverifikasi pembayaran.';
  end if;

  if p_decision not in ('approved', 'rejected') then
    raise exception 'Keputusan verifikasi tidak valid.';
  end if;

  select * into v_conf
  from public.payment_confirmations
  where id = p_confirmation_id
  for update;

  if not found then
    raise exception 'Data konfirmasi pembayaran tidak ditemukan.';
  end if;

  if v_conf.verification_status <> 'pending' then
    raise exception 'Konfirmasi pembayaran ini sudah diproses sebelumnya.';
  end if;

  if p_decision = 'rejected' and trim(coalesce(p_admin_note, '')) = '' then
    raise exception 'Alasan penolakan wajib diisi saat menolak pembayaran.';
  end if;

  select * into v_order
  from public.orders
  where id = v_conf.order_id
  for update;

  if not found then
    raise exception 'Pesanan terkait tidak ditemukan.';
  end if;

  if p_decision = 'approved' then
    v_was_reserved := (v_order.stock_reserved_at is not null and v_order.stock_released_at is null);

    -- Kurangi stok aktual secara atomik & lepaskan reservasi
    for v_item in
      select product_id, variant_id, product_name, quantity
      from public.order_items
      where order_id = v_order.id
      order by created_at asc
    loop
      v_variant_id := v_item.variant_id;
      if v_variant_id is null and v_item.product_id is not null then
        select pv.id into v_variant_id
        from public.product_variants pv
        where pv.product_id = v_item.product_id
          and pv.is_active = true
        order by pv.created_at asc
        limit 1;
      end if;

      if v_variant_id is not null then
        select * into v_variant
        from public.product_variants
        where id = v_variant_id
        for update;

        if found then
          if v_variant.stock_quantity < v_item.quantity then
            raise exception 'Stok aktual tidak mencukupi untuk "%": tersisa %, dibutuhkan %.',
              v_item.product_name, v_variant.stock_quantity, v_item.quantity;
          end if;

          update public.product_variants
          set
            stock_quantity = stock_quantity - v_item.quantity,
            reserved_quantity = case
              when v_was_reserved then greatest(0, reserved_quantity - v_item.quantity)
              else least(reserved_quantity, stock_quantity - v_item.quantity)
            end,
            updated_at = now()
          where id = v_variant.id;
        end if;
      end if;
    end loop;

    update public.payment_confirmations
    set
      verification_status = 'approved',
      verified_by = auth.uid(),
      verified_at = now(),
      admin_note = nullif(trim(coalesce(p_admin_note, '')), ''),
      updated_at = now()
    where id = v_conf.id
    returning * into v_conf;

    update public.orders
    set
      payment_status = 'verified',
      order_status = case
        when order_status in ('pending_payment', 'waiting_verification', 'paid') then 'processing'
        else order_status
      end,
      stock_released_at = case
        when v_was_reserved then now()
        else stock_released_at
      end,
      updated_at = now()
    where id = v_order.id;
  else
    update public.payment_confirmations
    set
      verification_status = 'rejected',
      verified_by = auth.uid(),
      verified_at = now(),
      admin_note = trim(p_admin_note),
      updated_at = now()
    where id = v_conf.id
    returning * into v_conf;

    update public.orders
    set
      payment_status = 'rejected',
      order_status = 'pending_payment',
      updated_at = now()
    where id = v_order.id;
  end if;

  return to_jsonb(v_conf);
end;
$$;

-- ----------------------------------------------------------------------------
-- 11. RPC Admin Update Status Pengiriman (melepas reservasi jika dibatalkan)
-- ----------------------------------------------------------------------------
create or replace function public.update_order_fulfillment(
  p_order_id uuid,
  p_order_status text,
  p_tracking_number text default null,
  p_delivery_vehicle_info text default null,
  p_delivery_schedule_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat mengubah status pengiriman.';
  end if;

  if p_order_status not in (
    'awaiting_store_confirmation',
    'pending_payment',
    'waiting_verification',
    'paid',
    'processing',
    'shipped',
    'completed',
    'cancelled'
  ) then
    raise exception 'Status pesanan tidak valid.';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Pesanan tidak ditemukan.';
  end if;

  if p_order_status = 'cancelled' then
    perform public.release_order_stock_reservation(v_order.id);
  end if;

  update public.orders
  set
    order_status = p_order_status,
    tracking_number = nullif(trim(coalesce(p_tracking_number, '')), ''),
    delivery_vehicle_info = coalesce(nullif(trim(coalesce(p_delivery_vehicle_info, '')), ''), delivery_vehicle_info),
    delivery_schedule_note = coalesce(nullif(trim(coalesce(p_delivery_schedule_note, '')), ''), delivery_schedule_note),
    updated_at = now()
  where id = v_order.id
  returning * into v_order;

  return to_jsonb(v_order);
end;
$$;

-- ----------------------------------------------------------------------------
-- 12. Pembaruan RPC get_order_by_token (Menyertakan order_bill_revisions & tanpa token terbuka)
-- ----------------------------------------------------------------------------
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
  v_banks jsonb;
  v_revisions jsonb;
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

  select coalesce(jsonb_agg(to_jsonb(ba) order by ba.sort_order asc, ba.created_at asc), '[]'::jsonb)
  into v_banks
  from public.bank_accounts ba
  where ba.is_active = true;

  select coalesce(jsonb_agg(to_jsonb(br) order by br.created_at desc), '[]'::jsonb)
  into v_revisions
  from public.order_bill_revisions br
  where br.order_id = v_order.id;

  return jsonb_build_object(
    'order', to_jsonb(v_order) - 'access_token',
    'items', v_items,
    'confirmations', v_confirmations,
    'store_settings', v_settings,
    'bank_accounts', v_banks,
    'bill_revisions', v_revisions
  );
end;
$$;

grant execute on function public.release_order_stock_reservation(uuid) to authenticated;
grant execute on function public.release_expired_stock_reservations() to authenticated;
grant execute on function public.create_order(jsonb) to anon, authenticated;
grant execute on function public.get_order_by_token(text, text) to anon, authenticated;
grant execute on function public.submit_payment_confirmation(text, text, text, text, numeric, date, text, text, text, uuid, text) to anon, authenticated;
grant execute on function public.confirm_order_bill(uuid, numeric, text, numeric, text, text, text, text, text) to authenticated;
grant execute on function public.update_order_fulfillment(uuid, text, text, text, text) to authenticated;
