-- ============================================================================
-- ProMarket: Migrasi Alur Pemesanan -> Konfirmasi Tagihan Toko -> Pembayaran
-- Batas Pembayaran: H+2 pkl. 23:59 WIB (Asia/Jakarta)
-- Jalankan file ini di Supabase SQL Editor setelah supabase-orders-payments.sql
-- Catatan: Tidak menghapus atau mengubah data rekening bank / profil toko Anda.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Pembaruan Kolom & Constraint Tabel public.orders
-- ----------------------------------------------------------------------------
alter table public.orders
  add column if not exists bill_confirmed_at timestamptz,
  add column if not exists bill_confirmed_by uuid references auth.users(id) on delete set null,
  add column if not exists bill_admin_note text,
  add column if not exists client_request_id text;

create unique index if not exists idx_orders_client_request_id
  on public.orders(client_request_id)
  where client_request_id is not null;

alter table public.orders
  alter column payment_due_at drop not null;

alter table public.orders
  drop constraint if exists orders_order_status_check;

alter table public.orders
  add constraint orders_order_status_check
  check (
    order_status in (
      'awaiting_store_confirmation',
      'pending_payment',
      'waiting_verification',
      'paid',
      'processing',
      'shipped',
      'completed',
      'cancelled'
    )
  );

alter table public.orders
  alter column order_status set default 'awaiting_store_confirmation';

-- Backfill pesanan lama (yang dibuat sebelum migrasi) agar tetap terbaca konsisten
update public.orders
set bill_confirmed_at = created_at
where bill_confirmed_at is null
  and order_status in ('pending_payment', 'waiting_verification', 'paid', 'processing', 'shipped', 'completed');

-- ----------------------------------------------------------------------------
-- 2. Fungsi Helper Batas Pembayaran: H+2 pkl. 23:59:59 WIB (Asia/Jakarta)
-- ----------------------------------------------------------------------------
create or replace function public.calculate_payment_deadline_wib(p_base timestamptz default now())
returns timestamptz
language sql
immutable
as $$
  select (
    (((p_base at time zone 'Asia/Jakarta')::date + 2)::timestamp + time '23:59:59')
    at time zone 'Asia/Jakarta'
  );
$$;

-- ----------------------------------------------------------------------------
-- 3. Pembaruan RPC create_order (Tahap Pemesanan — Belum Memilih Rekening)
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

  if trim(coalesce(p_payload->>'shipping_address', '')) = '' then
    raise exception 'Alamat pengiriman wajib diisi.';
  end if;

  if trim(coalesce(p_payload->>'shipping_city', '')) = '' then
    raise exception 'Kota/Kabupaten wajib diisi.';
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

  -- Total sementara (ongkir = 0 & biaya layanan = 0 sampai toko mengonfirmasi tagihan final)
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
    bank_account_id,
    bank_name_snapshot,
    bank_account_number_snapshot,
    bank_account_holder_snapshot,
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
    nullif(trim(coalesce(p_payload->>'customer_email', '')), ''),
    trim(p_payload->>'shipping_address'),
    trim(p_payload->>'shipping_city'),
    nullif(trim(coalesce(p_payload->>'shipping_postal_code', '')), ''),
    nullif(trim(coalesce(p_payload->>'shipping_notes', '')), ''),
    coalesce(nullif(trim(p_payload->>'shipping_method'), ''), 'Reguler (akan dikonfirmasi toko)'),
    0,
    nullif(v_promo_code, ''),
    v_discount,
    0,
    v_subtotal,
    v_provisional_total,
    'bank_transfer',
    null,
    null,
    null,
    null,
    'awaiting_store_confirmation',
    'unpaid',
    null,
    null
  )
  returning id into v_order_id;

  -- Simpan order_items (stok belum dikurangi saat pembuatan pesanan)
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
    'bill_confirmed_at', null,
    'payment_due_at', null
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC Baru: confirm_order_bill (Khusus Admin — Konfirmasi Ongkir & Tagihan Final)
--    Menetapkan batas pembayaran H+2 pkl. 23:59 WIB sejak waktu konfirmasi
-- ----------------------------------------------------------------------------
create or replace function public.confirm_order_bill(
  p_order_id uuid,
  p_shipping_cost numeric,
  p_shipping_method text default null,
  p_service_fee numeric default 0,
  p_admin_note text default null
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
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat mengonfirmasi tagihan final.';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id;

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

  v_final_total := greatest(0, v_order.subtotal + v_shipping + v_service - coalesce(v_order.discount_amount, 0));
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
    payment_due_at = v_due_at,
    order_status = 'pending_payment',
    updated_at = v_now
  where id = v_order.id
  returning * into v_order;

  return to_jsonb(v_order);
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. RPC Baru: extend_payment_deadline (Khusus Admin — Perpanjang H+2 pkl. 23:59 WIB)
-- ----------------------------------------------------------------------------
create or replace function public.extend_payment_deadline(
  p_order_id uuid,
  p_admin_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_now timestamptz := now();
  v_base timestamptz;
  v_new_due timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat memperpanjang batas pembayaran.';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id;

  if not found then
    raise exception 'Pesanan tidak ditemukan.';
  end if;

  if v_order.bill_confirmed_at is null or v_order.order_status = 'awaiting_store_confirmation' then
    raise exception 'Tagihan final belum dikonfirmasi toko.';
  end if;

  if v_order.order_status in ('cancelled', 'completed') then
    raise exception 'Batas pembayaran tidak dapat diperpanjang untuk pesanan yang dibatalkan atau selesai.';
  end if;

  if v_order.payment_status in ('verified', 'waiting_verification') then
    raise exception 'Pembayaran sudah diverifikasi atau sedang menunggu verifikasi.';
  end if;

  -- Jika sudah lewat batas waktu, hitung H+2 pkl. 23:59 WIB dari hari ini (now()).
  -- Jika belum lewat batas waktu, tambahkan +2 hari pkl. 23:59 WIB dari batas saat ini.
  v_base := greatest(v_now, coalesce(v_order.payment_due_at, v_now));
  v_new_due := public.calculate_payment_deadline_wib(v_base);

  update public.orders
  set
    payment_due_at = v_new_due,
    bill_admin_note = coalesce(nullif(trim(coalesce(p_admin_note, '')), ''), bill_admin_note),
    updated_at = v_now
  where id = v_order.id
  returning * into v_order;

  return to_jsonb(v_order);
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Pembaruan RPC get_order_by_token (Menyertakan Rekening Bank Aktif dari DB)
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

  return jsonb_build_object(
    'order', to_jsonb(v_order),
    'items', v_items,
    'confirmations', v_confirmations,
    'store_settings', v_settings,
    'bank_accounts', v_banks
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Pembaruan RPC submit_payment_confirmation
--    - Memblokir unggah bukti sebelum tagihan final dikonfirmasi
--    - Memblokir pengiriman berulang saat menunggu verifikasi
--    - Memblokir unggah setelah melewati payment_due_at
--    - Menyimpan rekening tujuan yang dipilih pelanggan saat konfirmasi pembayaran
-- ----------------------------------------------------------------------------
drop function if exists public.submit_payment_confirmation(text, text, text, text, numeric, date, text, text, text);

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
  p_bank_account_id uuid default null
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
    and access_token = trim(coalesce(p_access_token, ''));

  if not found then
    raise exception 'Pesanan tidak ditemukan atau kode akses tidak valid.';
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

  if trim(coalesce(p_sender_bank_name, '')) = '' or trim(coalesce(p_sender_account_name, '')) = '' then
    raise exception 'Bank pengirim dan nama pemilik rekening pengirim wajib diisi.';
  end if;

  if coalesce(p_transfer_amount, 0) <= 0 then
    raise exception 'Nominal transfer harus lebih dari 0.';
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
    customer_note,
    verification_status
  )
  values (
    v_order.id,
    v_target_bank_id,
    trim(p_sender_bank_name),
    trim(p_sender_account_name),
    p_transfer_amount,
    coalesce(p_transfer_date, (now() at time zone 'Asia/Jakarta')::date),
    nullif(trim(coalesce(p_proof_image_path, '')), ''),
    nullif(trim(coalesce(p_proof_image_url, '')), ''),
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

grant execute on function public.calculate_payment_deadline_wib(timestamptz) to anon, authenticated;
grant execute on function public.create_order(jsonb) to anon, authenticated;
grant execute on function public.get_order_by_token(text, text) to anon, authenticated;
grant execute on function public.submit_payment_confirmation(text, text, text, text, numeric, date, text, text, text, uuid) to anon, authenticated;
grant execute on function public.confirm_order_bill(uuid, numeric, text, numeric, text) to authenticated;
grant execute on function public.extend_payment_deadline(uuid, text) to authenticated;
