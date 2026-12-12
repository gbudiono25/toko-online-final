import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import MaterialIcon from "../MaterialIcon";
import { useAuth } from "../../context/AuthContext";
import { fetchPendingPaymentCount } from "../../services/payments";

export default function AdminLayout() {
  const { user, adminProfile, signOut } = useAuth();
  const navigate = useNavigate();
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    let isMounted = true;
    fetchPendingPaymentCount()
      .then((count) => {
        if (isMounted) setPendingCount(count);
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, []);

  const handleLogout = async () => {
    await signOut();
    navigate("/admin/login");
  };

  const navItems = [
    {
      to: "/admin/products",
      icon: "inventory_2",
      label: "Produk",
    },
    {
      to: "/admin/categories",
      icon: "category",
      label: "Kategori",
    },
    {
      to: "/admin/orders",
      icon: "shopping_bag",
      label: "Pesanan",
    },
    {
      to: "/admin/payments",
      icon: "payments",
      label: "Pembayaran",
      badge: pendingCount,
    },
    {
      to: "/admin/settings",
      icon: "store",
      label: "Profil Toko & Pembayaran",
    },
  ];

  return (
    <div className="min-h-screen bg-background text-on-surface flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 lg:fixed lg:inset-y-0 lg:left-0 bg-surface-container-low border-b lg:border-b-0 lg:border-r border-outline-variant flex flex-col p-sm gap-xs z-40">
        <div className="px-sm py-sm flex items-center justify-between lg:block">
          <div>
            <h1 className="font-headline-sm text-xl text-primary font-bold">
              Admin Console
            </h1>
            <p className="text-xs text-on-surface-variant">
              ProMarket Control Panel
            </p>
          </div>
          <Link
            to="/"
            className="lg:hidden text-xs font-bold text-secondary hover:underline"
          >
            Lihat Toko
          </Link>
        </div>

        <nav className="flex-1 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible mt-xs">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `rounded-lg flex items-center justify-between px-sm py-2.5 gap-sm font-label-md text-sm whitespace-nowrap transition-all ${
                  isActive
                    ? "bg-secondary text-on-secondary shadow-sm"
                    : "text-on-surface-variant hover:bg-surface-variant hover:text-primary"
                }`
              }
            >
              <span className="flex items-center gap-sm">
                <MaterialIcon name={item.icon} className="text-[20px]" />
                <span>{item.label}</span>
              </span>
              {item.badge > 0 && (
                <span className="bg-error text-white text-[11px] font-bold px-2 py-0.5 rounded-full">
                  {item.badge}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="hidden lg:block mt-auto pt-sm border-t border-outline-variant space-y-xs">
          <div className="px-sm py-xs">
            <p className="text-xs font-bold text-primary truncate">
              {adminProfile?.full_name || "Admin ProMarket"}
            </p>
            <p className="text-[11px] text-on-surface-variant truncate">
              {user?.email}
            </p>
          </div>
          <Link
            to="/"
            className="w-full border border-outline-variant bg-white text-primary py-2 rounded-lg font-label-md text-xs hover:border-secondary transition-colors flex items-center justify-center gap-xs"
          >
            <MaterialIcon name="storefront" className="text-[18px]" />
            Lihat Toko Publik
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full bg-primary text-on-primary py-2 rounded-lg font-label-md text-xs hover:bg-primary-container transition-colors flex items-center justify-center gap-xs"
          >
            <MaterialIcon name="logout" className="text-[18px]" />
            Keluar
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 lg:ml-64 p-md lg:p-lg min-h-screen">
        <Outlet context={{ refreshPendingCount: () => fetchPendingPaymentCount().then(setPendingCount).catch(() => {}) }} />
      </main>
    </div>
  );
}
