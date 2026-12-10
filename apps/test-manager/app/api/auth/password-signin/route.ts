import { NextRequest, NextResponse } from "next/server";
import { authenticateWithPassword, ensurePasswordUser } from "@/lib/password-auth";
import { getAuth } from "@/lib/auth";
import { withSharedDatabase } from "@/lib/shared-database";
import { randomBytes, createHmac } from "node:crypto";
import { getPrisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function signCookie(value: string, secret: string): string {
  const signature = createHmac("sha256", secret)
    .update(value)
    .digest("base64url");
  return `${value}.${signature}`;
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
      const db = getPrisma();
      
      const sessionToken = randomBytes(32).toString("base64url");
      const sessionId = randomBytes(16).toString("hex");
      const expiresAt = new Date(Date.now() + auth.options.session.expiresIn * 1000);
      
      await db.session.create({
        data: {
          id: sessionId,
          token: sessionToken,
          userId: user.id,
          expiresAt,
          ipAddress: ip,
          userAgent: request.headers.get("user-agent") || undefined,
        },
      });

      const response = NextResponse.json({ success: true });
      
      const signedToken = signCookie(sessionToken, auth.options.secret);
      const cookieName = `${auth.options.advanced.cookiePrefix}.session_token`;
      const isSecure = auth.options.baseURL.startsWith("https://");
      
      const cookieAttributes = [
        `${cookieName}=${signedToken}`,
        "Path=/",
        "HttpOnly",
        "SameSite=Lax",
        `Max-Age=${auth.options.session.expiresIn}`,
      ];
      
      if (isSecure) {
        cookieAttributes.push("Secure");
      }
      
      response.headers.set("Set-Cookie", cookieAttributes.join("; "));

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
