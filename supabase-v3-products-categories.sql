-- ============================================================================
-- ProMarket / Khania Online Store v3:
-- Manajemen Produk (CRUD), Manajemen Kategori, Foto Produk, & Stock Movements
-- Aman dijalankan ulang (idempotent), tidak merusak data atau modul transaksi.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Pembaruan Tabel public.categories
-- ----------------------------------------------------------------------------
alter table public.categories
  add column if not exists description text,
  add column if not exists is_active boolean not null default true,
  add column if not exists sort_order integer not null default 0,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

-- Pastikan kolom pendukung di public.product_variants juga tersedia
alter table public.product_variants
  add column if not exists reserved_quantity integer not null default 0,
  add column if not exists is_active boolean not null default true,
  add column if not exists updated_at timestamptz not null default now();

-- RLS Kategori: publik hanya baca kategori aktif; admin penuh
drop policy if exists "allow_read_access_to_categories" on public.categories;
drop policy if exists "categories_public_read_active" on public.categories;
create policy "categories_public_read_active" on public.categories
  for select using (is_active = true or public.is_admin());

drop policy if exists "admin_write_categories" on public.categories;
create policy "admin_write_categories" on public.categories
  for all using (public.is_admin()) with check (public.is_admin());

-- ----------------------------------------------------------------------------
-- 2. Pembaruan Tabel public.products (SKU unik, harga normal/promo, satuan, stok, aktif, unggulan)
-- ----------------------------------------------------------------------------
alter table public.products
  add column if not exists category_id uuid references public.categories(id) on delete set null,
  add column if not exists sku text,
  add column if not exists description text,
  add column if not exists regular_price numeric not null default 0,
  add column if not exists promo_price numeric,
  add column if not exists old_price numeric,
  add column if not exists unit text not null default 'pcs',
  add column if not exists stock_quantity integer not null default 0,
  add column if not exists is_active boolean not null default true,
  add column if not exists is_featured boolean not null default false,
  add column if not exists badge_text text,
  add column if not exists badge_type text,
  add column if not exists image_url text,
  add column if not exists image_path text,
  add column if not exists alt_text text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

-- Backfill aman untuk produk yang sudah ada agar konsisten
update public.products p
set
  regular_price = case
    when coalesce(p.regular_price, 0) > 0 then p.regular_price
    when p.old_price is not null and p.old_price > p.price then p.old_price
    else coalesce(p.price, 0)
  end,
  promo_price = case
    when p.promo_price is not null then p.promo_price
    when p.old_price is not null and p.old_price > p.price then p.price
    else null
  end,
  sku = coalesce(
    nullif(trim(p.sku), ''),
    (
      select nullif(trim(pv.sku), '')
      from public.product_variants pv
      where pv.product_id = p.id
      order by pv.created_at asc
      limit 1
    ),
    'SKU-' || upper(substr(replace(p.id::text, '-', ''), 1, 8))
  ),
  stock_quantity = case
    when p.stock_quantity > 0 then p.stock_quantity
    else coalesce(
      (
        select pv.stock_quantity
        from public.product_variants pv
        where pv.product_id = p.id
        order by pv.created_at asc
        limit 1
      ),
      0
    )
  end,
  category_id = coalesce(
    p.category_id,
    (
      select c.id
      from public.categories c
      where lower(trim(c.name)) = lower(trim(p.category))
      limit 1
    )
  );

-- Constraint & Indeks Unik SKU (case-insensitive)
create unique index if not exists idx_products_sku_unique
  on public.products (lower(trim(sku)))
  where sku is not null and trim(sku) <> '';

alter table public.products
  drop constraint if exists products_regular_price_nonnegative,
  drop constraint if exists products_promo_price_valid,
  drop constraint if exists products_stock_nonnegative;

alter table public.products
  add constraint products_regular_price_nonnegative check (regular_price >= 0),
  add constraint products_promo_price_valid check (promo_price is null or promo_price >= 0),
  add constraint products_stock_nonnegative check (stock_quantity >= 0);

-- RLS Produk: produk nonaktif TIDAK muncul di katalog konsumen publik
drop policy if exists "allow_read_access_to_products" on public.products;
drop policy if exists "products_public_read_active" on public.products;
create policy "products_public_read_active" on public.products
  for select using (is_active = true or public.is_admin());

drop policy if exists "admin_write_products" on public.products;
create policy "admin_write_products" on public.products
  for all using (public.is_admin()) with check (public.is_admin());

-- ----------------------------------------------------------------------------
-- 3. Tabel Riwayat Pergerakan Stok (public.stock_movements)
-- ----------------------------------------------------------------------------
create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  variant_id uuid references public.product_variants(id) on delete set null,
  movement_type text not null
    check (
      movement_type in (
        'initial',
        'manual_adjustment',
        'restock',
        'order_reserved',
        'order_sold',
        'order_released'
      )
    ),
  quantity_change integer not null,
  stock_before integer not null default 0,
  stock_after integer not null default 0,
  note text,
  reference_id uuid,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_stock_movements_product_id
  on public.stock_movements(product_id, created_at desc);

alter table public.stock_movements enable row level security;

drop policy if exists "stock_movements_admin_all" on public.stock_movements;
create policy "stock_movements_admin_all" on public.stock_movements
  for all using (public.is_admin()) with check (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4. Storage Bucket untuk Foto Produk (public.product-images)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "public_read_product_images" on storage.objects;
create policy "public_read_product_images"
  on storage.objects for select
  using (bucket_id = 'product-images');

drop policy if exists "admin_upload_product_images" on storage.objects;
create policy "admin_upload_product_images"
  on storage.objects for insert
  with check (bucket_id = 'product-images' and public.is_admin());

drop policy if exists "admin_update_product_images" on storage.objects;
create policy "admin_update_product_images"
  on storage.objects for update
  using (bucket_id = 'product-images' and public.is_admin())
  with check (bucket_id = 'product-images' and public.is_admin());

drop policy if exists "admin_delete_product_images" on storage.objects;
create policy "admin_delete_product_images"
  on storage.objects for delete
  using (bucket_id = 'product-images' and public.is_admin());

-- ----------------------------------------------------------------------------
-- 5. RPC Admin: Daftar Produk beserta Statistik Transaksi & Stok Tertahan
-- ----------------------------------------------------------------------------
create or replace function public.fetch_admin_products_with_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat melihat data manajemen produk.';
  end if;

  select coalesce(
    jsonb_agg(
      to_jsonb(p) || jsonb_build_object(
        'category_name', coalesce(c.name, p.category),
        'transaction_count', coalesce(tx.cnt, 0),
        'reserved_quantity', coalesce(vr.reserved_qty, 0)
      )
      order by p.created_at desc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.products p
  left join public.categories c on c.id = p.category_id
  left join lateral (
    select count(*)::integer as cnt
    from public.order_items oi
    where oi.product_id = p.id
  ) tx on true
  left join lateral (
    select coalesce(sum(pv.reserved_quantity), 0)::integer as reserved_qty
    from public.product_variants pv
    where pv.product_id = p.id
  ) vr on true;

  return v_result;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. RPC Admin: Daftar Kategori beserta Jumlah Produk Terkait
-- ----------------------------------------------------------------------------
create or replace function public.fetch_admin_categories_with_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat melihat data kategori.';
  end if;

  select coalesce(
    jsonb_agg(
      to_jsonb(c) || jsonb_build_object(
        'product_count', coalesce(pc.cnt, 0)
      )
      order by c.sort_order asc, c.name asc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.categories c
  left join lateral (
    select count(*)::integer as cnt
    from public.products p
    where p.category_id = c.id
       or (p.category_id is null and lower(trim(p.category)) = lower(trim(c.name)))
  ) pc on true;

  return v_result;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. RPC Admin: Simpan Produk Baru / Edit Produk (Atomik + SKU Unik + Stock Movement)
-- ----------------------------------------------------------------------------
create or replace function public.save_admin_product(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_sku text := trim(coalesce(p_payload->>'sku', ''));
  v_name text := trim(coalesce(p_payload->>'name', ''));
  v_category_id uuid;
  v_category_name text := trim(coalesce(p_payload->>'category', ''));
  v_description text := nullif(trim(coalesce(p_payload->>'description', '')), '');
  v_regular_price numeric := coalesce((p_payload->>'regular_price')::numeric, 0);
  v_promo_price numeric;
  v_active_price numeric;
  v_old_price numeric;
  v_unit text := coalesce(nullif(trim(coalesce(p_payload->>'unit', '')), ''), 'pcs');
  v_stock integer := coalesce((p_payload->>'stock_quantity')::integer, 0);
  v_is_active boolean := coalesce((p_payload->>'is_active')::boolean, true);
  v_is_featured boolean := coalesce((p_payload->>'is_featured')::boolean, false);
  v_image_url text := nullif(trim(coalesce(p_payload->>'image_url', '')), '');
  v_image_path text := nullif(trim(coalesce(p_payload->>'image_path', '')), '');
  v_alt_text text := coalesce(nullif(trim(coalesce(p_payload->>'alt_text', '')), ''), v_name);
  v_badge_text text;
  v_badge_type text;
  v_stock_note text := nullif(trim(coalesce(p_payload->>'stock_note', '')), '');
  v_movement_type text := coalesce(nullif(trim(coalesce(p_payload->>'stock_movement_type', '')), ''), 'manual_adjustment');
  v_existing public.products%rowtype;
  v_saved public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_discount_pct integer;
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat mengelola produk.';
  end if;

  if v_sku = '' then
    raise exception 'SKU produk wajib diisi.';
  end if;

  if v_name = '' then
    raise exception 'Nama produk wajib diisi.';
  end if;

  if v_regular_price <= 0 then
    raise exception 'Harga normal harus lebih dari Rp 0.';
  end if;

  if nullif(trim(coalesce(p_payload->>'promo_price', '')), '') is not null then
    v_promo_price := (p_payload->>'promo_price')::numeric;
    if v_promo_price <= 0 then
      raise exception 'Harga promo harus lebih dari Rp 0 (atau kosongkan jika tidak promo).';
    end if;
    if v_promo_price >= v_regular_price then
      raise exception 'Harga promo harus lebih rendah dari harga normal.';
    end if;
  else
    v_promo_price := null;
  end if;

  if v_stock < 0 then
    raise exception 'Stok tidak boleh bernilai negatif.';
  end if;

  -- Parse UUID opsional
  if nullif(trim(coalesce(p_payload->>'id', '')), '') is not null then
    v_id := (p_payload->>'id')::uuid;
  end if;

  if nullif(trim(coalesce(p_payload->>'category_id', '')), '') is not null then
    v_category_id := (p_payload->>'category_id')::uuid;
    select name into v_category_name from public.categories where id = v_category_id;
    if not found then
      raise exception 'Kategori yang dipilih tidak ditemukan.';
    end if;
  end if;

  if v_category_name = '' then
    raise exception 'Kategori produk wajib dipilih.';
  end if;

  -- Cek keunikan SKU (case-insensitive)
  if exists (
    select 1
    from public.products p
    where lower(trim(p.sku)) = lower(v_sku)
      and (v_id is null or p.id <> v_id)
  ) then
    raise exception 'SKU "%" sudah digunakan oleh produk lain. Gunakan SKU yang unik.', v_sku;
  end if;

  -- Sinkronisasi harga jual & badge katalog
  v_active_price := coalesce(v_promo_price, v_regular_price);
  v_old_price := case when v_promo_price is not null then v_regular_price else null end;

  if v_promo_price is not null then
    v_discount_pct := round(((v_regular_price - v_promo_price) / v_regular_price) * 100);
    v_badge_text := 'SALE ' || v_discount_pct || '%';
    v_badge_type := 'error';
  elsif v_is_featured then
    v_badge_text := 'UNGGULAN';
    v_badge_type := 'secondary';
  else
    v_badge_text := null;
    v_badge_type := null;
  end if;

  if v_id is null then
    -- CREATE produk baru
    insert into public.products (
      sku,
      name,
      category,
      category_id,
      description,
      regular_price,
      promo_price,
      price,
      old_price,
      unit,
      stock_quantity,
      is_active,
      is_featured,
      badge_text,
      badge_type,
      image_url,
      image_path,
      alt_text
    )
    values (
      v_sku,
      v_name,
      v_category_name,
      v_category_id,
      v_description,
      v_regular_price,
      v_promo_price,
      v_active_price,
      v_old_price,
      v_unit,
      v_stock,
      v_is_active,
      v_is_featured,
      v_badge_text,
      v_badge_type,
      v_image_url,
      v_image_path,
      v_alt_text
    )
    returning * into v_saved;

    -- Sinkronisasi varian default agar modul pemesanan & reservasi stok tetap konsisten
    insert into public.product_variants (
      product_id,
      name,
      sku,
      price,
      stock_quantity,
      is_active
    )
    values (
      v_saved.id,
      'Default',
      v_sku,
      v_active_price,
      v_stock,
      v_is_active
    )
    returning * into v_variant;

    -- Catat riwayat stok awal
    insert into public.stock_movements (
      product_id,
      variant_id,
      movement_type,
      quantity_change,
      stock_before,
      stock_after,
      note,
      created_by
    )
    values (
      v_saved.id,
      v_variant.id,
      'initial',
      v_stock,
      0,
      v_stock,
      coalesce(v_stock_note, 'Stok awal saat penambahan produk'),
      auth.uid()
    );
  else
    -- UPDATE produk existing
    select * into v_existing
    from public.products
    where id = v_id
    for update;

    if not found then
      raise exception 'Produk yang akan diperbarui tidak ditemukan.';
    end if;

    -- Cek apakah stok baru lebih kecil dari stok yang sedang direservasi oleh pesanan aktif
    select * into v_variant
    from public.product_variants
    where product_id = v_id
    order by created_at asc
    limit 1
    for update;

    if found and coalesce(v_variant.reserved_quantity, 0) > v_stock then
      raise exception 'Stok baru (%) tidak boleh kurang dari stok yang sedang ditahan oleh pesanan aktif (%).',
        v_stock, v_variant.reserved_quantity;
    end if;

    update public.products
    set
      sku = v_sku,
      name = v_name,
      category = v_category_name,
      category_id = v_category_id,
      description = v_description,
      regular_price = v_regular_price,
      promo_price = v_promo_price,
      price = v_active_price,
      old_price = v_old_price,
      unit = v_unit,
      stock_quantity = v_stock,
      is_active = v_is_active,
      is_featured = v_is_featured,
      badge_text = v_badge_text,
      badge_type = v_badge_type,
      image_url = v_image_url,
      image_path = v_image_path,
      alt_text = v_alt_text,
      updated_at = now()
    where id = v_id
    returning * into v_saved;

    -- Sinkronisasi varian default
    if v_variant.id is not null then
      update public.product_variants
      set
        sku = v_sku,
        price = v_active_price,
        stock_quantity = v_stock,
        is_active = v_is_active,
        updated_at = now()
      where id = v_variant.id;
    else
      insert into public.product_variants (
        product_id,
        name,
        sku,
        price,
        stock_quantity,
        is_active
      )
      values (
        v_saved.id,
        'Default',
        v_sku,
        v_active_price,
        v_stock,
        v_is_active
      )
      returning * into v_variant;
    end if;

    -- Catat riwayat perubahan stok jika jumlah stok berubah
    if coalesce(v_existing.stock_quantity, 0) <> v_stock then
      insert into public.stock_movements (
        product_id,
        variant_id,
        movement_type,
        quantity_change,
        stock_before,
        stock_after,
        note,
        created_by
      )
      values (
        v_saved.id,
        v_variant.id,
        case
          when v_movement_type in ('initial', 'manual_adjustment', 'restock') then v_movement_type
          else 'manual_adjustment'
        end,
        v_stock - coalesce(v_existing.stock_quantity, 0),
        coalesce(v_existing.stock_quantity, 0),
        v_stock,
        coalesce(v_stock_note, 'Penyesuaian stok melalui Manajemen Produk'),
        auth.uid()
      );
    end if;
  end if;

  return to_jsonb(v_saved);
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC Admin: Hapus Permanen Produk (DIBLOKIR jika pernah dipakai di transaksi)
-- ----------------------------------------------------------------------------
create or replace function public.delete_admin_product(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_product public.products%rowtype;
  v_tx_count integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat menghapus produk.';
  end if;

  select * into v_product
  from public.products
  where id = p_product_id
  for update;

  if not found then
    raise exception 'Produk tidak ditemukan.';
  end if;

  select count(*)::integer into v_tx_count
  from public.order_items
  where product_id = p_product_id;

  if v_tx_count > 0 then
    raise exception 'Produk "%" tidak dapat dihapus permanen karena sudah digunakan dalam % riwayat transaksi. Gunakan fitur Nonaktifkan produk.',
      v_product.name, v_tx_count;
  end if;

  delete from public.products where id = p_product_id;

  return jsonb_build_object(
    'deleted', true,
    'id', p_product_id,
    'image_path', v_product.image_path
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPC Admin: Hapus Kategori (DIBLOKIR jika masih dipakai oleh produk)
-- ----------------------------------------------------------------------------
create or replace function public.delete_admin_category(p_category_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_category public.categories%rowtype;
  v_prod_count integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak: hanya admin yang dapat menghapus kategori.';
  end if;

  select * into v_category
  from public.categories
  where id = p_category_id
  for update;

  if not found then
    raise exception 'Kategori tidak ditemukan.';
  end if;

  select count(*)::integer into v_prod_count
  from public.products p
  where p.category_id = p_category_id
     or (p.category_id is null and lower(trim(p.category)) = lower(trim(v_category.name)));

  if v_prod_count > 0 then
    raise exception 'Kategori "%" tidak dapat dihapus karena masih digunakan oleh % produk. Gunakan fitur Nonaktifkan kategori.',
      v_category.name, v_prod_count;
  end if;

  delete from public.categories where id = p_category_id;

  return jsonb_build_object(
    'deleted', true,
    'id', p_category_id
  );
end;
$$;

grant execute on function public.fetch_admin_products_with_stats() to authenticated;
grant execute on function public.fetch_admin_categories_with_stats() to authenticated;
grant execute on function public.save_admin_product(jsonb) to authenticated;
grant execute on function public.delete_admin_product(uuid) to authenticated;
grant execute on function public.delete_admin_category(uuid) to authenticated;
