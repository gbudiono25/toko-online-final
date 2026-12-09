import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { supabase, isSupabaseConfigured } from "../lib/supabase";

const AuthContext = createContext(null);

async function checkAdminRecord(userId) {
  if (!supabase || !userId) return { isAdmin: false, profile: null };
  const { data, error } = await supabase
    .from("admin_users")
    .select("user_id, full_name, role")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !data) {
    return { isAdmin: false, profile: null };
  }
  return { isAdmin: true, profile: data };
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [user, setUser] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminProfile, setAdminProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  const syncSession = useCallback(async (nextSession) => {
    setSession(nextSession);
    const nextUser = nextSession?.user ?? null;
    setUser(nextUser);

    if (nextUser) {
      const result = await checkAdminRecord(nextUser.id);
      setIsAdmin(result.isAdmin);
      setAdminProfile(result.profile);
    } else {
      setIsAdmin(false);
      setAdminProfile(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return;
    }

    let isMounted = true;

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (isMounted) {
          syncSession(data?.session ?? null);
        }
      })
      .catch(() => {
        if (isMounted) setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (isMounted) {
        syncSession(nextSession);
      }
    });

    return () => {
      isMounted = false;
      subscription?.unsubscribe();
    };
  }, [syncSession]);

  const signIn = useCallback(async (email, password) => {
    if (!supabase) {
      throw new Error("Konfigurasi Supabase belum aktif.");
    }
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw error;
    const adminCheck = await checkAdminRecord(data.user?.id);
    setSession(data.session);
    setUser(data.user);
    setIsAdmin(adminCheck.isAdmin);
    setAdminProfile(adminCheck.profile);
    return { user: data.user, isAdmin: adminCheck.isAdmin };
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setSession(null);
    setUser(null);
    setIsAdmin(false);
    setAdminProfile(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        isAdmin,
        adminProfile,
        loading,
        signIn,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
