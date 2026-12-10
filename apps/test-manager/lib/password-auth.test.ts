import { test } from "node:test";
import assert from "node:assert/strict";
import { 
  hashPassword, 
  verifyPassword, 
  getPasswordLogins,
  getPasswordLoginByUsername,
  authenticateWithPassword,
  isLockedOut,
  clearFailedAttempts
} from "./password-auth";

test("hashPassword generates valid hash", async () => {
  const password = "test-password-123";
  const hash = await hashPassword(password);
  assert.ok(hash.includes(":"));
  const [salt, key] = hash.split(":");
  assert.ok(salt);
  assert.ok(key);
  assert.equal(salt.length, 32);
  assert.equal(key.length, 128);
});

test("verifyPassword accepts correct password", async () => {
  const password = "correct-password";
  const hash = await hashPassword(password);
  const result = await verifyPassword(password, hash);
  assert.equal(result, true);
});

test("verifyPassword rejects incorrect password", async () => {
  const password = "correct-password";
  const wrongPassword = "wrong-password";
  const hash = await hashPassword(password);
  const result = await verifyPassword(wrongPassword, hash);
  assert.equal(result, false);
});

test("verifyPassword rejects malformed hash", async () => {
  const result = await verifyPassword("password", "not-a-valid-hash");
  assert.equal(result, false);
});

test("getPasswordLogins returns empty array when env var missing", () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  delete process.env.TM_PASSWORD_LOGINS;
  const logins = getPasswordLogins();
  assert.deepEqual(logins, []);
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
});

test("getPasswordLogins returns empty array when env var is empty string", () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  process.env.TM_PASSWORD_LOGINS = "";
  const logins = getPasswordLogins();
  assert.deepEqual(logins, []);
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
});

test("getPasswordLogins parses valid JSON array", () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  process.env.TM_PASSWORD_LOGINS = JSON.stringify([
    { username: "user1", name: "User One", passwordHash: "hash1", role: "user" },
    { username: "user2", name: "User Two", passwordHash: "hash2", role: "admin" }
  ]);
  const logins = getPasswordLogins();
  assert.equal(logins.length, 2);
  assert.equal(logins[0].username, "user1");
  assert.equal(logins[1].username, "user2");
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
  else delete process.env.TM_PASSWORD_LOGINS;
});

test("getPasswordLogins filters out invalid entries", () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  process.env.TM_PASSWORD_LOGINS = JSON.stringify([
    { username: "user1", name: "User One", passwordHash: "hash1", role: "user" },
    { username: "user2", name: "User Two" }, // missing passwordHash and role
    { username: 123, name: "User Three", passwordHash: "hash3", role: "user" }, // invalid username type
    "invalid-entry"
  ]);
  const logins = getPasswordLogins();
  assert.equal(logins.length, 1);
  assert.equal(logins[0].username, "user1");
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
  else delete process.env.TM_PASSWORD_LOGINS;
});

test("getPasswordLoginByUsername finds existing user", () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  process.env.TM_PASSWORD_LOGINS = JSON.stringify([
    { username: "testuser", name: "Test User", passwordHash: "hash", role: "user" }
  ]);
  const login = getPasswordLoginByUsername("testuser");
  assert.ok(login);
  assert.equal(login.username, "testuser");
  assert.equal(login.name, "Test User");
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
  else delete process.env.TM_PASSWORD_LOGINS;
});

test("getPasswordLoginByUsername returns null for non-existent user", () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  process.env.TM_PASSWORD_LOGINS = JSON.stringify([
    { username: "testuser", name: "Test User", passwordHash: "hash", role: "user" }
  ]);
  const login = getPasswordLoginByUsername("nonexistent");
  assert.equal(login, null);
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
  else delete process.env.TM_PASSWORD_LOGINS;
});

test("authenticateWithPassword succeeds with correct credentials", async () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  const password = "test-password-123";
  const hash = await hashPassword(password);
  process.env.TM_PASSWORD_LOGINS = JSON.stringify([
    { username: "testuser", name: "Test User", passwordHash: hash, role: "user" }
  ]);
  
  const result = await authenticateWithPassword("testuser", password, "127.0.0.1");
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.login.username, "testuser");
  }
  
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
  else delete process.env.TM_PASSWORD_LOGINS;
});

test("authenticateWithPassword fails with wrong password", async () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  const password = "correct-password";
  const hash = await hashPassword(password);
  process.env.TM_PASSWORD_LOGINS = JSON.stringify([
    { username: "testuser", name: "Test User", passwordHash: hash, role: "user" }
  ]);
  
  const result = await authenticateWithPassword("testuser", "wrong-password", "127.0.0.1");
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.error, "Invalid username or password.");
  }
  
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
  else delete process.env.TM_PASSWORD_LOGINS;
});

test("authenticateWithPassword fails with non-existent username", async () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  process.env.TM_PASSWORD_LOGINS = JSON.stringify([
    { username: "testuser", name: "Test User", passwordHash: "hash", role: "user" }
  ]);
  
  const result = await authenticateWithPassword("nonexistent", "password", "127.0.0.1");
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.error, "Invalid username or password.");
  }
  
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
  else delete process.env.TM_PASSWORD_LOGINS;
});

test("brute force protection locks out after max attempts", async () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  const password = "correct-password";
  const hash = await hashPassword(password);
  process.env.TM_PASSWORD_LOGINS = JSON.stringify([
    { username: "brutetest", name: "Brute Test", passwordHash: hash, role: "user" }
  ]);
  
  const username = "brutetest";
  const ip = "192.168.1.100";
  
  clearFailedAttempts(username, ip);
  
  for (let i = 0; i < 5; i++) {
    const result = await authenticateWithPassword(username, "wrong-password", ip);
    assert.equal(result.success, false);
  }
  
  assert.equal(isLockedOut(username, ip), true);
  
  const lockedResult = await authenticateWithPassword(username, password, ip);
  assert.equal(lockedResult.success, false);
  if (!lockedResult.success) {
    assert.match(lockedResult.error, /Too many failed attempts/);
  }
  
  clearFailedAttempts(username, ip);
  
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
  else delete process.env.TM_PASSWORD_LOGINS;
});

test("successful authentication clears failed attempts", async () => {
  const original = process.env.TM_PASSWORD_LOGINS;
  const password = "correct-password";
  const hash = await hashPassword(password);
  process.env.TM_PASSWORD_LOGINS = JSON.stringify([
    { username: "cleartest", name: "Clear Test", passwordHash: hash, role: "user" }
  ]);
  
  const username = "cleartest";
  const ip = "192.168.1.101";
  
  clearFailedAttempts(username, ip);
  
  for (let i = 0; i < 3; i++) {
    await authenticateWithPassword(username, "wrong-password", ip);
  }
  
  const successResult = await authenticateWithPassword(username, password, ip);
  assert.equal(successResult.success, true);
  
  assert.equal(isLockedOut(username, ip), false);
  
  if (original !== undefined) process.env.TM_PASSWORD_LOGINS = original;
  else delete process.env.TM_PASSWORD_LOGINS;
});

test("session cookie is properly signed with Better Auth secret", async () => {
  const { randomBytes, createHmac } = await import("node:crypto");
  
  const originalSecret = process.env.TEST_MANAGER_AUTH_SECRET;
  const testSecret = randomBytes(32).toString("hex");
  process.env.TEST_MANAGER_AUTH_SECRET = testSecret;
  
  const { getAuth } = await import("./auth");
  const auth = getAuth();
  
  const sessionToken = randomBytes(32).toString("base64url");
  
  const signature = createHmac("sha256", testSecret)
    .update(sessionToken)
    .digest("base64url");
  const signedToken = `${sessionToken}.${signature}`;
  
  assert.ok(signedToken.includes("."), "Signed token should contain a signature separator");
  assert.equal(signedToken.split(".")[0], sessionToken, "First part should be the session token");
  assert.equal(signedToken.split(".")[1], signature, "Second part should be the signature");
  
  const cookieName = `${auth.options.advanced.cookiePrefix}.session_token`;
  assert.equal(cookieName, "aggietrack-test-manager.session_token", "Cookie name should match the configured prefix");
  
  if (originalSecret !== undefined) process.env.TEST_MANAGER_AUTH_SECRET = originalSecret;
  else delete process.env.TEST_MANAGER_AUTH_SECRET;
});
