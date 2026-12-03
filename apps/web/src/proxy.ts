import { type NextRequest, NextResponse } from 'next/server';

const LOGIN_PATH = '/admin/login';

/**
 * Optimistic check only: no `sid` cookie → straight to the login page.
 * The real check (is the session valid?) happens in the admin layout via the API.
 */
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === LOGIN_PATH || request.cookies.has('sid')) {
    return NextResponse.next();
  }
  const url = request.nextUrl.clone();
  url.pathname = LOGIN_PATH;
  url.search = '';
  return NextResponse.redirect(url);
}

export const config = {
  matcher: '/admin/:path*',
};
