import { Navigate, useLocation, Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import MaterialIcon from "../MaterialIcon";

export default function AdminRoute({ children }) {
  const { user, isAdmin, loading, signOut } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-on-surface-variant">
        Memeriksa sesi admin...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/admin/login" state={{ from: location }} replace />;
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-gutter">
        <div className="max-w-lg w-full bg-white rounded-xl border border-outline-variant shadow-sm p-md space-y-md">
          <div className="flex items-center gap-sm text-error">
            <MaterialIcon name="gpp_bad" className="text-[28px]" />
            <h1 className="font-headline-sm text-lg">Akses Admin Ditolak</h1>
          </div>
          <p className="text-body-sm text-on-surface-variant">
            Akun <strong>{user.email}</strong> berhasil login, tetapi belum terdaftar di tabel{" "}
            <code>public.admin_users</code> pada Supabase.
          </p>
          <div className="rounded-lg bg-surface-container-low border border-outline-variant p-sm text-xs space-y-1">
            <p className="font-semibold text-primary">
              Jalankan SQL ini di Supabase SQL Editor untuk memberi akses admin:
            </p>
            <pre className="overflow-x-auto bg-white p-xs rounded border border-outline-variant text-[11px]">
{`insert into public.admin_users (user_id, full_name, role)
values ('${user.id}', 'Admin ProMarket', 'admin')
on conflict (user_id) do nothing;`}
            </pre>
          </div>
          <div className="flex flex-wrap gap-sm">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="bg-secondary text-white px-md py-xs rounded-lg font-label-md text-sm hover:bg-secondary-container"
            >
              Muat Ulang
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              className="border border-outline-variant text-primary px-md py-xs rounded-lg font-label-md text-sm hover:border-error hover:text-error"
            >
              Keluar
            </button>
            <Link
              to="/"
              className="border border-outline-variant text-on-surface-variant px-md py-xs rounded-lg font-label-md text-sm hover:border-secondary"
            >
              Kembali ke Toko
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return children;
}
