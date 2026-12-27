"use client";

/**
 * Powercast AI - Auth Hook
 * React hook for Supabase authentication
 */
import { useEffect, useState, useCallback } from "react";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type { User, Session, AuthError } from "@supabase/supabase-js";

// =========================================
// Types
// =========================================

interface AuthState {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isDemoMode: boolean;
  sessionExpired: boolean;
  error: AuthError | null;
}

interface SignUpCredentials {
  email: string;
  password: string;
  name?: string;
}

interface SignInCredentials {
  email: string;
  password: string;
}

/**
 * Demo identity is ONLY permitted outside production when explicitly opted in
 * via NEXT_PUBLIC_ALLOW_DEMO_AUTH=true. It can never activate in production.
 */
export function isDemoAuthAllowed(): boolean {
  return (
    process.env.NEXT_PUBLIC_ALLOW_DEMO_AUTH === "true" &&
    process.env.NODE_ENV !== "production"
  );
}

// =========================================
// Explicit Dev-Only Demo User
// =========================================

const DEMO_USER: User = {
  id: "demo-user",
  email: "demo@powercast.ai",
  app_metadata: {},
  user_metadata: { name: "Demo User (Local Dev)" },
  aud: "authenticated",
  created_at: new Date().toISOString(),
};

const DEMO_SESSION: Session = {
  access_token: "",
  refresh_token: "",
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  token_type: "bearer",
  user: DEMO_USER,
};

function isSessionExpired(session: Session | null): boolean {
  if (!session?.expires_at) return false;
  return session.expires_at * 1000 <= Date.now();
}

// =========================================
// Hook
// =========================================

export function useAuth() {
  const [state, setState] = useState<AuthState>({
    user: null,
    session: null,
    isLoading: true,
    isAuthenticated: false,
    isDemoMode: false,
    sessionExpired: false,
    error: null,
  });

  const supabase = getSupabaseClient();
  const demoAllowed = isDemoAuthAllowed();

  // Initialize auth state
  useEffect(() => {
    if (!isSupabaseConfigured) {
      if (demoAllowed) {
        setState({
          user: DEMO_USER,
          session: DEMO_SESSION,
          isLoading: false,
          isAuthenticated: true,
          isDemoMode: true,
          sessionExpired: false,
          error: null,
        });
      } else {
        // Fail closed: never silently fabricate a demo user when auth is unconfigured
        setState({
          user: null,
          session: null,
          isLoading: false,
          isAuthenticated: false,
          isDemoMode: false,
          sessionExpired: false,
          error: null,
        });
      }
      return;
    }

    if (!supabase) {
      setState((prev) => ({ ...prev, isLoading: false }));
      return;
    }

    // Get initial session
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      const expired = isSessionExpired(session);
      setState({
        user: expired ? null : (session?.user ?? null),
        session: expired ? null : session,
        isLoading: false,
        isAuthenticated: !expired && !!session?.user,
        isDemoMode: false,
        sessionExpired: expired,
        error: error,
      });
    });

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      const expired = isSessionExpired(session);
      setState({
        user: expired ? null : (session?.user ?? null),
        session: expired ? null : session,
        isLoading: false,
        isAuthenticated: !expired && !!session?.user,
        isDemoMode: false,
        sessionExpired: expired || (event === "SIGNED_OUT" && false),
        error: null,
      });
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [supabase, demoAllowed]);

  // Sign up with email/password
  const signUp = useCallback(
    async ({ email, password, name }: SignUpCredentials) => {
      if (!isSupabaseConfigured || !supabase) {
        if (demoAllowed) {
          setState({
            user: { ...DEMO_USER, email, user_metadata: { name } },
            session: DEMO_SESSION,
            isLoading: false,
            isAuthenticated: true,
            isDemoMode: true,
            sessionExpired: false,
            error: null,
          });
          return { data: { user: DEMO_USER, session: DEMO_SESSION }, error: null };
        }
        const err = new Error("Supabase authentication is not configured.") as AuthError;
        setState((prev) => ({ ...prev, isLoading: false, error: err }));
        return { data: null, error: err };
      }

      setState((prev) => ({ ...prev, isLoading: true, error: null }));

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { name },
        },
      });

      if (error) {
        setState((prev) => ({ ...prev, isLoading: false, error }));
      }

      return { data, error };
    },
    [supabase, demoAllowed]
  );

  // Sign in with email/password
  const signIn = useCallback(
    async ({ email, password }: SignInCredentials) => {
      if (!isSupabaseConfigured || !supabase) {
        if (demoAllowed) {
          setState({
            user: { ...DEMO_USER, email },
            session: DEMO_SESSION,
            isLoading: false,
            isAuthenticated: true,
            isDemoMode: true,
            sessionExpired: false,
            error: null,
          });
          return { data: { user: DEMO_USER, session: DEMO_SESSION }, error: null };
        }
        const err = new Error("Supabase authentication is not configured.") as AuthError;
        setState((prev) => ({ ...prev, isLoading: false, error: err }));
        return { data: null, error: err };
      }

      setState((prev) => ({ ...prev, isLoading: true, error: null, sessionExpired: false }));

      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setState((prev) => ({ ...prev, isLoading: false, error }));
      }

      return { data, error };
    },
    [supabase, demoAllowed]
  );

  // Sign out
  const signOut = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) {
      setState({
        user: null,
        session: null,
        isLoading: false,
        isAuthenticated: false,
        isDemoMode: false,
        sessionExpired: false,
        error: null,
      });
      return { error: null };
    }

    setState((prev) => ({ ...prev, isLoading: true }));

    const { error } = await supabase.auth.signOut();

    if (error) {
      setState((prev) => ({ ...prev, isLoading: false, error }));
    }

    return { error };
  }, [supabase]);

  // Sign in with OAuth (Google, GitHub, etc.)
  const signInWithOAuth = useCallback(
    async (provider: "google" | "github" | "azure") => {
      if (!isSupabaseConfigured || !supabase) {
        // Demo mode - not supported
        return { data: null, error: new Error("OAuth not available in demo mode") };
      }

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });

      return { data, error };
    },
    [supabase]
  );

  // Reset password
  const resetPassword = useCallback(
    async (email: string) => {
      if (!isSupabaseConfigured || !supabase) {
        return { data: null, error: new Error("Password reset not available in demo mode") };
      }

      const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/reset-password`,
      });

      return { data, error };
    },
    [supabase]
  );

  return {
    ...state,
    signUp,
    signIn,
    signOut,
    signInWithOAuth,
    resetPassword,
    isConfigured: isSupabaseConfigured,
  };
}

/**
 * Helper hook to require authentication
 * Redirects to login if not authenticated
 */
export function useRequireAuth(redirectTo: string = "/login") {
  const auth = useAuth();

  useEffect(() => {
    if (!auth.isLoading && !auth.isAuthenticated) {
      // Redirect to login
      window.location.href = redirectTo;
    }
  }, [auth.isLoading, auth.isAuthenticated, redirectTo]);

  return auth;
}
