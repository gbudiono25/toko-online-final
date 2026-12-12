import { useEffect, useState } from "react";
import MaterialIcon from "./MaterialIcon";
import ProductCard from "./ProductCard";
import FilterSidebar from "./FilterSidebar";
import { fetchProducts } from "../services/products";
import { products as fallbackProducts } from "../data";

const ITEMS_PER_PAGE = 6;

export default function ProductList() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fallbackNotice, setFallbackNotice] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [paginationNotice, setPaginationNotice] = useState(null);

  useEffect(() => {
    let isMounted = true;

    async function loadProducts() {
      try {
        const data = await fetchProducts();
        const activeOnly = (data || []).filter((product) => product.is_active !== false);
        const normalized = activeOnly.map((product) => {
          const activeVariant = Array.isArray(product.product_variants)
            ? product.product_variants.find((v) => v.is_active) || product.product_variants[0]
            : null;
          const unitPrice = Number(product.price || 0);
          return {
            id: product.id,
            productId: product.id,
            variantId: activeVariant?.id || null,
            variantName: activeVariant?.name || "Default",
            name: product.name,
            category: product.category,
            rating: Number(product.rating) || 0,
            reviewCount: product.review_count ?? 0,
            unitPrice,
            price: `Rp ${unitPrice.toLocaleString("id-ID")}`,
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
          };
        });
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

  const totalPages = Math.max(1, Math.ceil(products.length / ITEMS_PER_PAGE));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * ITEMS_PER_PAGE;
  const paginatedProducts = products.slice(startIndex, startIndex + ITEMS_PER_PAGE);
  const displayPageCount = Math.max(totalPages, 3);
  const pageNumbers = Array.from({ length: displayPageCount }, (_, i) => i + 1);

  const handlePageChange = (targetPage) => {
    if (targetPage < 1) {
      setPaginationNotice("Anda sudah berada di halaman pertama.");
      return;
    }

    if (targetPage > totalPages) {
      setPaginationNotice(
        `Tidak ada data produk di halaman ${targetPage}. Saat ini total produk hanya ${products.length} item (${totalPages} halaman).`
      );
      return;
    }

    setCurrentPage(targetPage);
    setPaginationNotice(null);
  };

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
            {paginatedProducts.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>

          <div className="mt-xl flex flex-col items-center gap-sm">
            <div className="flex justify-center items-center gap-sm">
              <button
                type="button"
                aria-label="Halaman sebelumnya"
                onClick={() => handlePageChange(safeCurrentPage - 1)}
                className="w-10 h-10 flex items-center justify-center rounded-lg border border-outline-variant hover:border-secondary transition-all"
              >
                <MaterialIcon name="chevron_left" />
              </button>
              {pageNumbers.map((page) => {
                const isActive = page === safeCurrentPage;
                const isEmptyPage = page > totalPages;
                return (
                  <button
                    key={page}
                    type="button"
                    onClick={() => handlePageChange(page)}
                    className={`w-10 h-10 flex items-center justify-center rounded-lg font-label-md transition-all ${
                      isActive
                        ? "bg-secondary text-on-secondary"
                        : isEmptyPage
                          ? "border border-outline-variant text-on-surface-variant/60 hover:border-secondary"
                          : "border border-outline-variant hover:border-secondary"
                    }`}
                  >
                    {page}
                  </button>
                );
              })}
              <button
                type="button"
                aria-label="Halaman berikutnya"
                onClick={() => handlePageChange(safeCurrentPage + 1)}
                className="w-10 h-10 flex items-center justify-center rounded-lg border border-outline-variant hover:border-secondary transition-all"
              >
                <MaterialIcon name="chevron_right" />
              </button>
            </div>

            {paginationNotice && (
              <p className="text-body-sm text-secondary bg-secondary/10 border border-secondary/20 rounded-lg px-md py-xs flex items-center gap-xs">
                <MaterialIcon name="info" className="text-[18px]" />
                <span>{paginationNotice}</span>
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
