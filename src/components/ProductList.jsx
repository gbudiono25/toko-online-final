import { useEffect, useState } from "react";
import MaterialIcon from "./MaterialIcon";
import ProductCard from "./ProductCard";
import FilterSidebar from "./FilterSidebar";
import { fetchProducts } from "../services/products";
import { products as fallbackProducts } from "../data";

export default function ProductList() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fallbackNotice, setFallbackNotice] = useState(null);

  useEffect(() => {
    let isMounted = true;

    async function loadProducts() {
      try {
        const data = await fetchProducts();
        const normalized = (data || []).map((product) => ({
          id: product.id,
          name: product.name,
          category: product.category,
          rating: Number(product.rating) || 0,
          reviewCount: product.review_count ?? 0,
          price: `Rp ${Number(product.price || 0).toLocaleString("id-ID")}`,
          oldPrice: product.old_price
            ? `Rp ${Number(product.old_price).toLocaleString("id-ID")}`
            : null,
          badge: product.badge_text
            ? {
                text: product.badge_text,
                type: product.badge_type || "secondary",
              }
            : null,
          image: product.image_url,
          alt: product.alt_text,
        }));
        if (isMounted) {
          setProducts(normalized);
          setFallbackNotice(null);
        }
      } catch (err) {
        console.warn("Gagal memuat produk dari Supabase, menggunakan data lokal:", err);
        if (isMounted) {
          setProducts(fallbackProducts);
          setFallbackNotice(err?.message || "Server Supabase tidak dapat dijangkau");
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    loadProducts();

    return () => {
      isMounted = false;
    };
  }, []);

  if (loading) {
    return (
      <p className="px-gutter max-w-container-max mx-auto mt-xl text-on-surface-variant">
        Memuat produk...
      </p>
    );
  }

  return (
    <section className="px-gutter max-w-container-max mx-auto mt-xl">
      {fallbackNotice && (
        <div className="mb-md rounded-xl border border-amber-300 bg-amber-50 px-md py-sm text-amber-900 text-body-sm flex items-center gap-sm">
          <MaterialIcon name="info" className="text-[20px] text-amber-600 flex-shrink-0" />
          <span>
            Menampilkan data produk lokal karena server Supabase tidak dapat dijangkau ({fallbackNotice}). Periksa status proyek Supabase atau konfigurasi file <code>.env</code> untuk sinkronisasi database.
          </span>
        </div>
      )}

      <div className="flex flex-col md:flex-row gap-lg">
        <FilterSidebar />

        <div className="flex-1">
          <div className="flex justify-between items-center mb-md">
            <p className="text-body-sm text-on-surface-variant">
              Menampilkan{" "}
              <span className="font-bold text-on-surface">
                {products.length} Produk
              </span>{" "}
              Terbaik
            </p>
            <div className="flex items-center gap-sm">
              <span className="text-body-sm text-on-surface-variant">
                Urutkan:
              </span>
              <select className="bg-white border border-outline-variant rounded px-sm py-xs text-body-sm outline-none focus:ring-1 focus:ring-secondary">
                <option>Terpopuler</option>
                <option>Terbaru</option>
                <option>Harga Terendah</option>
                <option>Harga Tertinggi</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-md">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>

          <div className="mt-xl flex justify-center items-center gap-sm">
            <button className="w-10 h-10 flex items-center justify-center rounded-lg border border-outline-variant hover:border-secondary transition-all">
              <MaterialIcon name="chevron_left" />
            </button>
            <button className="w-10 h-10 flex items-center justify-center rounded-lg bg-secondary text-on-secondary font-label-md">
              1
            </button>
            <button className="w-10 h-10 flex items-center justify-center rounded-lg border border-outline-variant hover:border-secondary font-label-md">
              2
            </button>
            <button className="w-10 h-10 flex items-center justify-center rounded-lg border border-outline-variant hover:border-secondary font-label-md">
              3
            </button>
            <span className="text-outline-variant">...</span>
            <button className="w-10 h-10 flex items-center justify-center rounded-lg border border-outline-variant hover:border-secondary transition-all">
              <MaterialIcon name="chevron_right" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
