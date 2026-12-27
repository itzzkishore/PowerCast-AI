/**
 * Powercast AI - Middleware
 * Handle authentication and protected routes
 */
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Routes that require authentication when Supabase Auth is enabled
// (includes "/" because the main tabbed dashboard renders at the root path)
const PROTECTED_ROUTES = ["/", "/dashboard", "/forecasts", "/plants", "/scenarios", "/optimize", "/data"];

// Routes that should redirect to dashboard if authenticated
const AUTH_ROUTES = ["/login", "/signup", "/forgot-password"];

function isProtectedPath(path: string): boolean {
  return PROTECTED_ROUTES.some((route) =>
    route === "/" ? path === "/" : path.startsWith(route)
  );
}

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const path = request.nextUrl.pathname;
  const isAuthRoute = AUTH_ROUTES.some((route) => path.startsWith(route));
  const protectedRoute = isProtectedPath(path);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const demoAllowed =
    process.env.NEXT_PUBLIC_ALLOW_DEMO_AUTH === "true" &&
    process.env.NODE_ENV !== "production";

  // When Supabase is unconfigured:
  // - In non-production with explicit NEXT_PUBLIC_ALLOW_DEMO_AUTH=true, allow local demo.
  // - In production, fail closed and redirect protected routes to /login?error=auth_unconfigured.
  if (!supabaseUrl || !supabaseAnonKey) {
    if (protectedRoute && !demoAllowed && process.env.NODE_ENV === "production") {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("error", "auth_unconfigured");
      return NextResponse.redirect(url);
    }
    return supabaseResponse;
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  // Refresh session if expired
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Redirect to login if accessing protected route without auth
  if (protectedRoute && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("redirectTo", path);
    return NextResponse.redirect(url);
  }

  // Redirect to dashboard if accessing auth route while authenticated
  if (isAuthRoute && user) {
    const redirectTo = request.nextUrl.searchParams.get("redirectTo") || "/";
    const url = request.nextUrl.clone();
    url.pathname = redirectTo;
    url.searchParams.delete("redirectTo");
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder
     * - api routes (handled separately)
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
