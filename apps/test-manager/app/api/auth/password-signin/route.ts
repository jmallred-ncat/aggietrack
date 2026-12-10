import { NextRequest, NextResponse } from "next/server";
import { authenticateWithPassword, ensurePasswordUser } from "@/lib/password-auth";
import { getAuth } from "@/lib/auth";
import { withSharedDatabase } from "@/lib/shared-database";
import { createHmac } from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function serializeCookie(name: string, value: string, options: {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
  path?: string;
  maxAge?: number;
}): string {
  const parts = [`${name}=${value}`];
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  if (options.path) parts.push(`Path=${options.path}`);
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  return parts.join("; ");
}

export async function POST(request: NextRequest) {
  return withSharedDatabase(async () => {
    try {
      const body = await request.json();
      const { username, password } = body;

      if (typeof username !== "string" || typeof password !== "string") {
        return NextResponse.json(
          { error: "Invalid request." },
          { status: 400 }
        );
      }

      const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || 
                 request.headers.get("x-real-ip") || 
                 "unknown";

      const result = await authenticateWithPassword(username, password, ip);
      
      if (!result.success) {
        return NextResponse.json(
          { error: result.error },
          { status: 401 }
        );
      }

      const user = await ensurePasswordUser(result.login);
      
      const auth = getAuth();
      const ctx = await auth.$context;
      
      const session = await ctx.internalAdapter.createSession(user.id);

      const response = NextResponse.json({ success: true });
      
      const signature = createHmac("sha256", ctx.secret)
        .update(session.token)
        .digest("base64");
      const signedToken = `${session.token}.${signature}`;
      
      const cookieName = ctx.authCookies.sessionToken.name;
      const maxAge = Math.floor((session.expiresAt.getTime() - Date.now()) / 1000);
      const isSecure = ctx.baseURL.startsWith("https://");
      
      const cookie = serializeCookie(cookieName, signedToken, {
        httpOnly: true,
        secure: isSecure,
        sameSite: "Lax",
        path: "/",
        maxAge,
      });
      
      response.headers.set("Set-Cookie", cookie);

      return response;
    } catch (error) {
      console.error("Password sign-in error:", error);
      return NextResponse.json(
        { error: "An error occurred during sign-in." },
        { status: 500 }
      );
    }
  });
}
