-- ============================================================================
-- ProMarket: Perbaikan RPC create_order (Fix "function gen_random_bytes(integer) does not exist")
-- + Dukungan Idempotency (client_request_id) agar 1 klik tidak membuat pesanan ganda
-- Aman dijalankan ulang (idempotent), tidak menghapus data atau mengubah RLS.
-- ============================================================================

-- 1. Tambah kolom opsional client_request_id untuk mencegah duplikasi akibat klik ulang / retry
alter table public.orders
  add column if not exists client_request_id text;

create unique index if not exists idx_orders_client_request_id
  on public.orders(client_request_id)
  where client_request_id is not null;

-- 2. Perbarui RPC create_order agar memakai gen_random_uuid() bawaan PostgreSQL
--    (tidak bergantung pada lokasi schema ekstensi pgcrypto / extensions.gen_random_bytes)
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
  -- Cegah duplikasi bila client_request_id yang sama dikirim ulang (klik ganda / retry jaringan)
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

  -- Total sementara: ongkos kirim awal = 0 & biaya layanan = 0 sampai toko mengonfirmasi tagihan final
  v_provisional_total := greatest(0, v_subtotal - v_discount);

  -- Generate nomor pesanan unik & token akses menggunakan gen_random_uuid() bawaan PostgreSQL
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

  -- Simpan order_items (stok TIDAK dikurangi saat pesanan baru dibuat)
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

grant execute on function public.create_order(jsonb) to anon, authenticated;
