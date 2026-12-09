import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import MaterialIcon from "../../components/MaterialIcon";
import { isSupabaseConfigured } from "../../lib/supabase";

export default function AdminLoginPage() {
  const { user, isAdmin, signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = location.state?.from?.pathname || "/admin/orders";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  if (user && isAdmin) {
    return <Navigate to={redirectTo} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await signIn(email, password);
      if (result.isAdmin) {
        navigate(redirectTo, { replace: true });
      } else {
        navigate("/admin/orders", { replace: true });
      }
    } catch (err) {
      setError(err?.message || "Email atau password salah.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-gutter py-lg">
      <div className="max-w-md w-full bg-white rounded-2xl border border-outline-variant shadow-sm p-lg space-y-md">
        <div className="text-center space-y-xs">
          <div className="w-12 h-12 mx-auto rounded-xl bg-primary text-white flex items-center justify-center">
            <MaterialIcon name="admin_panel_settings" className="text-[28px]" />
          </div>
          <h1 className="font-headline-sm text-headline-sm text-primary">
            Login Admin ProMarket
          </h1>
          <p className="text-body-sm text-on-surface-variant">
            Masuk menggunakan akun Supabase Auth yang terdaftar sebagai admin.
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-sm text-xs text-amber-900">
            Konfigurasi Supabase di file <code>.env</code> belum diisi.
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-sm">
          <div>
            <label className="block text-xs font-semibold text-primary mb-1">
              Email Admin
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@promarket.id"
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-primary mb-1">
              Password
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full border border-outline-variant rounded-lg px-sm py-xs text-body-sm focus:ring-2 focus:ring-secondary outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-sm py-xs text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !isSupabaseConfigured}
            className="w-full bg-secondary text-white py-sm rounded-xl font-bold hover:bg-secondary-container transition-colors disabled:opacity-50"
          >
            {submitting ? "Memproses..." : "Masuk ke Admin Console"}
          </button>
        </form>

        <div className="text-center pt-xs border-t border-outline-variant">
          <Link
            to="/"
            className="text-xs font-semibold text-on-surface-variant hover:text-secondary inline-flex items-center gap-1"
          >
            <MaterialIcon name="arrow_back" className="text-[16px]" />
            Kembali ke Toko Publik
          </Link>
        </div>
      </div>
    </div>
  );
}
