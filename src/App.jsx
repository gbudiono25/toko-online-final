import { lazy, Suspense } from "react";
import { CartProvider, useCart } from "./context/CartContext";
import { AuthProvider } from "./context/AuthContext";
import Header from "./components/Header";
import Hero from "./components/Hero";
import Categories from "./components/Categories";
import ProductList from "./components/ProductList";
import FeaturesBar from "./components/FeaturesBar";
import Footer from "./components/Footer";
import WhatsAppWidget from "./components/WhatsAppWidget";
import MaterialIcon from "./components/MaterialIcon";
import AdminRoute from "./components/admin/AdminRoute";
import AdminLayout from "./components/admin/AdminLayout";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router-dom";

const CartPage = lazy(() => import("./pages/CartPage"));
const CheckoutPage = lazy(() => import("./pages/CheckoutPage"));
const OrderPaymentPage = lazy(() => import("./pages/OrderPaymentPage"));
const OrdersHistoryPage = lazy(() => import("./pages/OrdersHistoryPage"));
const AdminLoginPage = lazy(() => import("./pages/admin/AdminLoginPage"));
const AdminProductsPage = lazy(() => import("./pages/admin/AdminProductsPage"));
const AdminCategoriesPage = lazy(() => import("./pages/admin/AdminCategoriesPage"));
const AdminOrdersPage = lazy(() => import("./pages/admin/AdminOrdersPage"));
const AdminPaymentsPage = lazy(() => import("./pages/admin/AdminPaymentsPage"));
const AdminSettingsPage = lazy(() => import("./pages/admin/AdminSettingsPage"));

function Toast() {
  const { toast } = useCart();
  if (!toast) return null;
  return (
    <div className="fixed bottom-6 left-6 z-[100] bg-primary text-on-primary px-md py-sm rounded-xl shadow-xl flex items-center gap-sm transition-all">
      <span className="w-6 h-6 bg-secondary rounded-full flex items-center justify-center">
        <MaterialIcon name="check" className="text-[16px]" />
      </span>
      <span className="text-sm font-label-md">{toast}</span>
    </div>
  );
}

function Home() {
  return (
    <>
      <main className="min-h-screen">
        <Hero />
        <Categories />
        <ProductList />
        <FeaturesBar />
      </main>
      <Footer />
      <WhatsAppWidget />
    </>
  );
}

function AppShell() {
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith("/admin");

  return (
    <div className="bg-background text-on-surface font-body selection:bg-secondary-container selection:text-on-secondary-container min-h-screen">
      {!isAdminRoute && <Header />}
      <Suspense
        fallback={
          <div className="min-h-[40vh] flex items-center justify-center text-on-surface-variant">
            Memuat halaman...
          </div>
        }
      >
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/orders" element={<OrdersHistoryPage />} />
          <Route path="/order/:orderNumber" element={<OrderPaymentPage />} />

          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route
            path="/admin"
            element={
              <AdminRoute>
                <AdminLayout />
              </AdminRoute>
            }
          >
            <Route index element={<Navigate to="/admin/orders" replace />} />
            <Route path="products" element={<AdminProductsPage />} />
            <Route path="categories" element={<AdminCategoriesPage />} />
            <Route path="orders" element={<AdminOrdersPage />} />
            <Route path="payments" element={<AdminPaymentsPage />} />
            <Route path="settings" element={<AdminSettingsPage />} />
          </Route>
        </Routes>
      </Suspense>
      {!isAdminRoute && <Toast />}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <BrowserRouter>
          <AppShell />
        </BrowserRouter>
      </CartProvider>
    </AuthProvider>
  );
}
