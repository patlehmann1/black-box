import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

const COOKIE = "blackbox_owner";
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MIN_TOKEN_LENGTH = 24;

function ownerToken(): string | null {
  const token = process.env.OWNER_TOKEN;
  if (!token) return null;
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`OWNER_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters.`);
  return token;
}

/** Without a token, local development is open and production has no owner at all. */
const isOpenDevelopment = () => !ownerToken() && process.env.NODE_ENV === "development";

const digest = (value: string) => createHash("sha256").update(value).digest();
const matches = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

function sign(token: string, expires: string): string {
  return createHmac("sha256", token).update(`owner:${expires}`).digest("hex");
}

export async function isOwner(): Promise<boolean> {
  const value = (await cookies()).get(COOKIE)?.value;
  const token = ownerToken();
  if (!token) return isOpenDevelopment();
  const [expires, signature] = value?.split(".") ?? [];
  return Boolean(expires && signature) && Number(expires) > Date.now() && matches(signature, sign(token, expires));
}

export async function signIn(candidate: string): Promise<boolean> {
  const token = ownerToken();
  if (!token || !matches(candidate, token)) return false;
  const expires = String(Date.now() + SESSION_SECONDS * 1000);
  (await cookies()).set(COOKIE, `${expires}.${sign(token, expires)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_SECONDS,
    path: "/",
  });
  return true;
}

export async function signOut(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

export function canIngest(authorization: string | null): boolean {
  const token = ownerToken();
  if (!token) return isOpenDevelopment();
  return Boolean(authorization) && matches(authorization!, `Bearer ${token}`);
}
