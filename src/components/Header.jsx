import MaterialIcon from "./MaterialIcon";
import { useCart } from "../context/CartContext";
import { Link, useNavigate, useLocation } from "react-router-dom";

export default function Header() {
  const { totalQty } = useCart();
  const navigate = useNavigate();
  const location = useLocation();

  const handleCartClick = (event) => {
    event.preventDefault();
    navigate("/cart");
  };

  return (
    <header className="bg-surface w-full top-0 sticky z-50 border-b border-outline-variant shadow-sm h-20 flex items-center transition-all duration-300">
      <nav className="flex justify-between items-center px-gutter max-w-container-max mx-auto w-full gap-md">
        <div className="flex items-center gap-sm">
          <Link
            to="/"
            className="font-headline-sm text-headline-sm font-bold text-primary hover:text-secondary transition-colors"
          >
            ProMarket
          </Link>
        </div>

        <div className="flex-1 max-w-xl relative group">
          <div className="absolute inset-y-0 left-0 pl-sm flex items-center pointer-events-none">
            <MaterialIcon name="search" className="text-outline" />
          </div>
          <input
            className="w-full bg-surface-container-low border border-outline-variant rounded-xl py-2 pl-10 pr-sm focus:ring-2 focus:ring-secondary focus:border-transparent transition-all outline-none font-body-sm"
            placeholder="Cari elektronik, fashion, atau perlengkapan kantor..."
            type="text"
          />
        </div>

        <div className="hidden lg:flex items-center gap-md">
          <Link
            className={`font-body-md text-body-md transition-colors pb-1 ${
              location.pathname === "/"
                ? "text-secondary font-semibold border-b-2 border-secondary"
                : "text-on-surface-variant hover:text-secondary"
            }`}
            to="/"
          >
            Katalog
          </Link>
          <Link
            className={`font-body-md text-body-md transition-colors pb-1 ${
              location.pathname.startsWith("/orders") ||
              location.pathname.startsWith("/order/")
                ? "text-secondary font-semibold border-b-2 border-secondary"
                : "text-on-surface-variant hover:text-secondary"
            }`}
            to="/orders"
          >
            Pesanan Saya
          </Link>
          <Link
            className="font-body-md text-body-md text-on-surface-variant hover:text-secondary transition-colors pb-1"
            to="/admin"
          >
            Admin
          </Link>
        </div>

        <div className="flex items-center gap-sm">
          <Link
            to="/orders"
            title="Riwayat & Status Pesanan"
            className="p-xs text-on-surface-variant hover:text-secondary transition-colors relative"
          >
            <MaterialIcon name="receipt_long" />
          </Link>
          <button
            type="button"
            title="Keranjang Belanja"
            onClick={handleCartClick}
            className="p-xs text-on-surface-variant hover:text-secondary transition-colors relative"
          >
            <MaterialIcon name="shopping_cart" />
            {totalQty > 0 && (
              <span className="absolute top-0 right-0 bg-secondary text-on-secondary text-[10px] w-4 h-4 flex items-center justify-center rounded-full">
                {totalQty}
              </span>
            )}
          </button>
          <Link
            to="/admin"
            title="Admin Console"
            className="p-xs text-on-surface-variant hover:text-secondary transition-colors"
          >
            <MaterialIcon name="admin_panel_settings" />
          </Link>
        </div>
      </nav>
    </header>
  );
}
