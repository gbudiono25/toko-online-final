import { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import { formatRupiah, parsePriceNumber } from "../lib/format";

const CART_STORAGE_KEY = "promarket_cart_v1";
const PROMO_STORAGE_KEY = "promarket_promo_v1";
const CartContext = createContext(null);

function loadStoredCart() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => {
      const unitPrice = parsePriceNumber(item.unitPrice ?? item.price);
      return {
        ...item,
        unitPrice,
        price: formatRupiah(unitPrice),
        qty: Math.max(1, Number(item.qty) || 1),
      };
    });
  } catch {
    return [];
  }
}

function loadStoredPromo() {
  try {
    return localStorage.getItem(PROMO_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function CartProvider({ children }) {
  const [items, setItems] = useState(loadStoredCart);
  const [promoCode, setPromoCode] = useState(loadStoredPromo);
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // ignore storage quota errors
    }
  }, [items]);

  useEffect(() => {
    try {
      if (promoCode) {
        localStorage.setItem(PROMO_STORAGE_KEY, promoCode);
      } else {
        localStorage.removeItem(PROMO_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, [promoCode]);

  const showToast = useCallback((message) => {
    setToast(message);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 2800);
  }, []);

  const addToCart = useCallback(
    (product) => {
      const unitPrice = parsePriceNumber(
        product?.unitPrice ?? product?.priceNumber ?? product?.price
      );
      const normalizedProduct = {
        ...product,
        id: product?.id ?? `${product?.name ?? "product"}-${unitPrice}`,
        productId: product?.productId ?? product?.id ?? null,
        variantId: product?.variantId ?? null,
        variantName: product?.variantName ?? "Default",
        name: product?.name ?? "Produk",
        unitPrice,
        price: formatRupiah(unitPrice),
        qty: 1,
      };

      setItems((prev) => {
        const existing = prev.find((it) => it.id === normalizedProduct.id);
        if (existing) {
          return prev.map((it) =>
            it.id === normalizedProduct.id ? { ...it, qty: it.qty + 1 } : it
          );
        }
        return [...prev, { ...normalizedProduct, qty: 1 }];
      });
      showToast(`${normalizedProduct.name} ditambahkan ke keranjang`);
    },
    [showToast]
  );

  const updateQty = useCallback((id, delta) => {
    setItems((prev) =>
      prev
        .map((item) => {
          if (item.id !== id) return item;
          const nextQty = item.qty + delta;
          return nextQty <= 0 ? null : { ...item, qty: nextQty };
        })
        .filter(Boolean)
    );
  }, []);

  const setItemQty = useCallback((id, qty) => {
    const parsed = Math.floor(Number(qty) || 1);
    if (parsed <= 0) {
      setItems((prev) => prev.filter((item) => item.id !== id));
      return;
    }
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, qty: parsed } : item))
    );
  }, []);

  const removeFromCart = useCallback(
    (id) => {
      setItems((prev) => prev.filter((item) => item.id !== id));
      showToast("Produk dihapus dari keranjang");
    },
    [showToast]
  );

  const applyPromoCode = useCallback((rawCode) => {
    const normalized = String(rawCode || "").trim().toUpperCase();
    if (!normalized) {
      setPromoCode("");
      return { ok: true, code: "", message: "" };
    }
    if (normalized === "PROMONTHLY") {
      setPromoCode("PROMONTHLY");
      return {
        ok: true,
        code: "PROMONTHLY",
        message: "Kode PROMONTHLY berhasil diterapkan (-Rp 50.000).",
      };
    }
    setPromoCode("");
    return {
      ok: false,
      code: "",
      message: `Kode promo "${normalized}" tidak valid.`,
    };
  }, []);

  const clearPromoCode = useCallback(() => {
    setPromoCode("");
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
    setPromoCode("");
  }, []);

  const totalQty = items.reduce((sum, it) => sum + it.qty, 0);
  const subtotal = items.reduce(
    (sum, it) => sum + parsePriceNumber(it.unitPrice ?? it.price) * it.qty,
    0
  );
  const discountAmount =
    items.length > 0 && promoCode === "PROMONTHLY" ? 50000 : 0;

  return (
    <CartContext.Provider
      value={{
        items,
        addToCart,
        updateQty,
        setItemQty,
        removeFromCart,
        clearCart,
        totalQty,
        subtotal,
        promoCode,
        discountAmount,
        applyPromoCode,
        clearPromoCode,
        toast,
        showToast,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
