import { NextResponse } from "next/server";
import { getPasswordLogins } from "@/lib/password-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const logins = getPasswordLogins();
  return NextResponse.json({ enabled: logins.length > 0 });
}
