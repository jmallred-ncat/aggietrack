import { NextRequest, NextResponse } from "next/server";
import { authenticateWithPassword, ensurePasswordUser } from "@/lib/password-auth";
import { getPrisma } from "@/lib/prisma";
import { withSharedDatabase } from "@/lib/shared-database";
import { randomBytes } from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
      
      const db = getPrisma();
      const sessionToken = randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 60 * 60 * 24 * 7 * 1000);
      
      await db.session.create({
        data: {
          id: randomBytes(16).toString("hex"),
          token: sessionToken,
          userId: user.id,
          expiresAt,
          ipAddress: ip,
          userAgent: request.headers.get("user-agent") || undefined,
        },
      });

      const response = NextResponse.json({ success: true });
      
      const sessionCookie = `aggietrack-test-manager.session_token=${sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 7}`;
      response.headers.set("Set-Cookie", sessionCookie);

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
