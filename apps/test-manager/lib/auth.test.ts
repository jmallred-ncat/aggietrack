import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createPrisma } from "./prisma";
import { createTestAuth, trustedOriginsFor } from "./auth";
import { seedAdmin } from "./seed-admin";
import { personalEmail } from "./email-policy";
import { claimNameMessage } from "./members";
import { render } from "react-email";
import { MagicLinkEmail } from "../emails/magic-link";

test("personal email policy rejects academic addresses consistently", () => {
  assert.equal(personalEmail(" Person@Gmail.com "), "person@gmail.com");
  for (const email of ["tester@aggies.ncat.edu", "tester@AGGIES.NCAT.EDU", "tester@ncat.edu", "tester@sub.aggies.ncat.edu", "tester@example.edu", "tester@school.edu.uk", "invalid-email"]) assert.throws(() => personalEmail(email));
});

test("magic links create siloed verified sessions and cannot be replayed or used after expiry", async () => {
  const directory = mkdtempSync(join(tmpdir(), "test-manager-auth-"));
  const db = createPrisma(`file:${join(directory, "isolated.db")}`);
  const links: string[] = [];
  const baseURL = "http://127.0.0.1:3999";
  try {
    for (const migration of readdirSync(resolve("prisma/migrations")).filter(name => !name.endsWith(".toml")).sort()) for (const sql of readFileSync(resolve("prisma/migrations", migration, "migration.sql"), "utf8").split(";").filter(sql => sql.trim())) await db.$executeRawUnsafe(sql);
    const auth = createTestAuth({ db, secret: "isolated-testing-secret-32-characters-long", baseURL, linkLimit: 20, sendMagicLink: async ({ url }) => { links.push(url); } });
    const requestLink = (email: string) => auth.handler(new Request(`${baseURL}/api/auth/sign-in/magic-link`, { method: "POST", headers: { "Content-Type": "application/json", Origin: baseURL }, body: JSON.stringify({ email, name: "Synthetic tester", callbackURL: "/", errorCallbackURL: "/sign-in" }) }));
    assert.equal((await requestLink("tester@aggies.ncat.edu")).status, 400);
    assert.equal((await requestLink("tester@example.test")).status, 403);
    assert.equal(links.length, 0);
    assert.equal(await db.user.count(), 0);
    await seedAdmin(db, "tester@example.test");
    assert.equal((await db.user.findUnique({ where: { email: "tester@example.test" } }))?.emailVerified, false);
    const unnamed = await auth.handler(new Request(`${baseURL}/api/auth/sign-in/magic-link`, { method: "POST", headers: { "Content-Type": "application/json", Origin: baseURL }, body: JSON.stringify({ email: "tester@example.test", callbackURL: "/" }) }));
    assert.equal(unnamed.status, 400);
    assert.match(await unnamed.text(), new RegExp(claimNameMessage));
    assert.equal((await requestLink("stranger@example.test")).status, 403);
    assert.equal((await requestLink("tester@example.test")).status, 200);
    assert.equal((await db.user.findUnique({ where: { email: "tester@example.test" } }))?.name, "Synthetic tester");
    const token = new URL(links[0]).searchParams.get("token")!;
    const stored = await db.verification.findFirstOrThrow();
    assert(!stored.identifier.includes(token));
    const verified = await auth.handler(new Request(links[0]));
    assert.equal(verified.status, 302);
    const setCookies = verified.headers.getSetCookie();
    assert(setCookies.some(cookie => cookie.includes("aggietrack-test-manager.session_token=")));
    const cookie = setCookies.map(value => value.split(";")[0]).join("; ");
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    assert.equal(session?.user.email, "tester@example.test");
    assert.equal(session?.user.emailVerified, true);
    assert.equal(session?.user.role, "admin");
    assert.equal(await auth.api.getSession({ headers: new Headers({ cookie: cookie.replaceAll("aggietrack-test-manager.", "better-auth.") }) }), null);
    const replay = await auth.handler(new Request(links[0]));
    assert(replay.headers.get("location")?.includes("error=INVALID_TOKEN"));
    assert.equal(await db.session.count(), 1);
    assert.equal((await requestLink("other@example.test")).status, 403);
    assert.equal(links.length, 1);
    const created = await auth.api.createUser({ body: { email: "other@example.test", name: "Teammate", role: "user" }, headers: new Headers({ cookie, origin: baseURL }) });
    assert.equal(created?.user.role, "user");
    assert.equal((await requestLink("other@example.test")).status, 200);
    await db.verification.updateMany({ data: { expiresAt: new Date(Date.now() - 60000) } });
    const expired = await auth.handler(new Request(links[1]));
    assert(expired.headers.get("location")?.includes("error="));
    assert.equal(await db.user.count(), 2);
    assert.equal((await db.user.findUnique({ where: { email: "other@example.test" } }))?.emailVerified, false);
    const returning = await auth.handler(new Request(`${baseURL}/api/auth/sign-in/magic-link`, { method: "POST", headers: { "Content-Type": "application/json", Origin: baseURL }, body: JSON.stringify({ email: "tester@example.test", name: "Someone else", callbackURL: "/" }) }));
    assert.equal(returning.status, 200);
    assert.equal((await db.user.findUnique({ where: { email: "tester@example.test" } }))?.name, "Synthetic tester");
    const invited = await auth.handler(new Request(`${baseURL}/api/auth/sign-in/magic-link`, { method: "POST", headers: { "Content-Type": "application/json", Origin: baseURL }, body: JSON.stringify({ email: "other@example.test", callbackURL: "/" }) }));
    assert.equal(invited.status, 200);
    assert.equal((await db.user.findUnique({ where: { email: "other@example.test" } }))?.name, "Teammate");
    const signout = await auth.handler(new Request(`${baseURL}/api/auth/sign-out`, { method: "POST", headers: { cookie, Origin: baseURL, "Content-Type": "application/json" }, body: "{}" }));
    assert.equal(signout.status, 200);
    assert.equal(await auth.api.getSession({ headers: new Headers({ cookie }) }), null);
    const rejectedOrigin = await auth.handler(new Request(`${baseURL}/api/auth/sign-in/magic-link`, { method: "POST", headers: { Origin: "https://untrusted.example", "Content-Type": "application/json" }, body: JSON.stringify({ email: "other@example.test" }) }));
    assert.equal(rejectedOrigin.status, 403);
    assert.deepEqual(trustedOriginsFor(baseURL), ["http://127.0.0.1:3999", "http://localhost:3999"]);
    assert.deepEqual(trustedOriginsFor("https://testing.example"), ["https://testing.example"]);
    const deliveryFailure = createTestAuth({ db, secret: "isolated-testing-secret-32-characters-long", baseURL, linkLimit: 20, sendMagicLink: async () => { throw new Error("Synthetic provider failure"); } });
    const failed = await deliveryFailure.handler(new Request(`${baseURL}/api/auth/sign-in/magic-link`, { method: "POST", headers: { Origin: baseURL, "Content-Type": "application/json" }, body: JSON.stringify({ email: "tester@example.test" }) }));
    assert.equal(failed.status, 500);
  } finally { await db.$disconnect(); rmSync(directory, { recursive: true, force: true }); }
});

test("React Email renders the magic-link button, expiry, and plain text", async () => {
  const email = MagicLinkEmail({ url: "https://testing.example/api/auth/magic-link/verify?token=synthetic" });
  const html = await render(email);
  const text = await render(email, { plainText: true });
  assert(html.includes("https://testing.example/api/auth/magic-link/verify?token=synthetic"));
  assert(text.includes("10 minutes"));
  assert(text.includes("can be used once"));
});

test("password authentication creates sessions accepted by Better Auth", async () => {
  const { hashPassword } = await import("./password-auth");
  const { randomBytes, createHmac } = await import("node:crypto");
  
  const directory = mkdtempSync(join(tmpdir(), "test-manager-password-"));
  const db = createPrisma(`file:${join(directory, "isolated.db")}`);
  const baseURL = "http://127.0.0.1:3998";
  const originalLogins = process.env.TM_PASSWORD_LOGINS;
  const originalSecret = process.env.TEST_MANAGER_AUTH_SECRET;
  
  try {
    for (const migration of readdirSync(resolve("prisma/migrations")).filter(name => !name.endsWith(".toml")).sort()) {
      for (const sql of readFileSync(resolve("prisma/migrations", migration, "migration.sql"), "utf8").split(";").filter(sql => sql.trim())) {
        await db.$executeRawUnsafe(sql);
      }
    }
    
    const testSecret = randomBytes(32).toString("hex");
    process.env.TEST_MANAGER_AUTH_SECRET = testSecret;
    
    const testPassword = "test-password-123";
    const passwordHash = await hashPassword(testPassword);
    process.env.TM_PASSWORD_LOGINS = JSON.stringify([
      { username: "khogan", name: "Karreem Hogan", passwordHash, role: "user" }
    ]);
    
    const auth = createTestAuth({ db, secret: testSecret, baseURL });
    const ctx = await auth.$context;
    
    const { authenticateWithPassword } = await import("./password-auth");
    
    const wrongPasswordResult = await authenticateWithPassword("khogan", "wrong-password", "127.0.0.1");
    assert.equal(wrongPasswordResult.success, false);
    assert.equal(wrongPasswordResult.error, "Invalid username or password.");
    
    const correctResult = await authenticateWithPassword("khogan", testPassword, "127.0.0.1");
    assert.equal(correctResult.success, true);
    if (!correctResult.success) return;
    
    const user = await db.user.create({
      data: {
        id: randomBytes(16).toString("hex"),
        email: "khogan@users.test.aggietrack.space",
        name: "Karreem Hogan",
        emailVerified: true,
        role: "user",
      },
    });
    assert.equal(user.email, "khogan@users.test.aggietrack.space");
    assert.equal(user.name, "Karreem Hogan");
    assert.equal(user.emailVerified, true);
    
    const session = await ctx.internalAdapter.createSession(user.id);
    
    assert.ok(session.token, "Session should have a token");
    assert.ok(session.expiresAt, "Session should have an expiry");
    
    const signature = createHmac("sha256", testSecret)
      .update(session.token)
      .digest("base64");
    const signedToken = `${session.token}.${signature}`;
    
    const cookieName = ctx.authCookies.sessionToken.name;
    const cookie = `${cookieName}=${signedToken}`;
    
    const retrievedSession = await auth.api.getSession({ headers: new Headers({ cookie }) });
    
    assert.ok(retrievedSession, "Session should be retrievable");
    assert.equal(retrievedSession.user.id, user.id, "Session should belong to the test user");
    assert.equal(retrievedSession.user.email, user.email, "Session user email should match");
    assert.equal(retrievedSession.user.name, "Karreem Hogan", "Session user name should match");
    
  } finally {
    await db.$disconnect();
    rmSync(directory, { recursive: true, force: true });
    if (originalLogins !== undefined) process.env.TM_PASSWORD_LOGINS = originalLogins;
    else delete process.env.TM_PASSWORD_LOGINS;
    if (originalSecret !== undefined) process.env.TEST_MANAGER_AUTH_SECRET = originalSecret;
    else delete process.env.TEST_MANAGER_AUTH_SECRET;
  }
});
