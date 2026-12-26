import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { base64UrlToBytes, bytesToBase64Url, randomBytes, sha256Hex } from "../shared/bytes";
import { ENROLL_TTL_MS, enrollmentIsActive } from "../shared/enroll";
import { resolveWorkerConfig } from "../shared/config";
import { getOwner, rpFromRequest, createSession } from "./auth";
import { error, json, now, readJson, sessionCookie } from "./http";
import { readInstanceSettings } from "./settings";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

interface EnrollmentRow {
  id: string;
  token_hash: string;
  wrapped_master_key: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
  revoked_at: number | null;
}

async function storeChallenge(env: Env, challenge: string, purpose: string): Promise<string> {
  const challengeId = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO webauthn_challenges (id, challenge, purpose, expires_at) VALUES (?, ?, ?, ?)",
  )
    .bind(challengeId, challenge, purpose, now() + CHALLENGE_TTL_MS)
    .run();
  return challengeId;
}

async function takeChallenge(env: Env, challengeId: string, purpose: string): Promise<string | null> {
  const row = await env.DB.prepare(
    "SELECT challenge, purpose, expires_at FROM webauthn_challenges WHERE id = ?",
  )
    .bind(challengeId)
    .first<{ challenge: string; purpose: string; expires_at: number }>();
  await env.DB.prepare("DELETE FROM webauthn_challenges WHERE id = ?").bind(challengeId).run();
  if (!row || row.purpose !== purpose || row.expires_at < now()) return null;
  return row.challenge;
}

async function loadEnrollment(env: Env, token: string): Promise<EnrollmentRow | null> {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  return env.DB.prepare("SELECT * FROM device_enrollments WHERE token_hash = ?")
    .bind(tokenHash)
    .first<EnrollmentRow>();
}

export async function handleCreateEnrollment(request: Request, env: Env): Promise<Response> {
  const owner = await getOwner(env);
  if (!owner) return error("Setup required", 409);
  const body = await readJson<{ wrappedMasterKey?: unknown }>(request);
  if (!body.wrappedMasterKey) return error("Wrapped master key is required");
  const token = bytesToBase64Url(randomBytes(32));
  const ts = now();
  const enrollmentId = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO device_enrollments (id, token_hash, wrapped_master_key, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(enrollmentId, await sha256Hex(token), JSON.stringify(body.wrappedMasterKey), ts, ts + ENROLL_TTL_MS)
    .run();
  return json({ id: enrollmentId, token, expiresAt: ts + ENROLL_TTL_MS });
}

export async function handleListEnrollments(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    "SELECT id, created_at, expires_at, used_at, revoked_at FROM device_enrollments ORDER BY created_at DESC LIMIT 20",
  ).all();
  return json({ enrollments: results ?? [] });
}

export async function handleRevokeEnrollment(env: Env, enrollmentId: string): Promise<Response> {
  await env.DB.prepare("UPDATE device_enrollments SET revoked_at = ? WHERE id = ? AND used_at IS NULL")
    .bind(now(), enrollmentId)
    .run();
  return json({ ok: true });
}

export async function handleEnrollmentStatus(env: Env, token: string): Promise<Response> {
  const row = await loadEnrollment(env, token);
  if (!row || !enrollmentIsActive(row, now())) return error("Enrollment invite is invalid or expired", 404);
  const settings = await readInstanceSettings(env);
  return json({
    ok: true,
    expiresAt: row.expires_at,
    appName: settings.appName || resolveWorkerConfig(env).appName,
  });
}

export async function handleEnrollRegisterOptions(request: Request, env: Env): Promise<Response> {
  const owner = await getOwner(env);
  if (!owner) return error("Setup required", 409);
  const body = await readJson<{ token?: string }>(request);
  const row = await loadEnrollment(env, body.token || "");
  if (!row || !enrollmentIsActive(row, now())) return error("Enrollment invite is invalid or expired", 404);
  const { results } = await env.DB.prepare("SELECT id FROM passkeys").all<{ id: string }>();
  const { rpID } = rpFromRequest(request, env);
  const settings = await readInstanceSettings(env);
  const options = await generateRegistrationOptions({
    rpName: settings.appName,
    rpID,
    userName: owner.display_name,
    userDisplayName: owner.display_name,
    userID: base64UrlToBytes(owner.webauthn_user_id),
    attestationType: "none",
    excludeCredentials: (results ?? []).map((passkey) => ({ id: passkey.id })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    extensions: { prf: {} } as Record<string, unknown>,
  });
  const challengeId = await storeChallenge(
    env,
    JSON.stringify({ challenge: options.challenge, enrollmentId: row.id }),
    "enroll-passkey",
  );
  return json({ challengeId, options });
}

export async function handleEnrollComplete(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{
    token?: string;
    challengeId: string;
    attestation: unknown;
    name?: string;
  }>(request);
  const row = await loadEnrollment(env, body.token || "");
  if (!row || !enrollmentIsActive(row, now())) return error("Enrollment invite is invalid or expired", 404);
  const stored = await takeChallenge(env, body.challengeId, "enroll-passkey");
  if (!stored) return error("Challenge expired", 400);
  const parsed = JSON.parse(stored) as { challenge: string; enrollmentId: string };
  if (parsed.enrollmentId !== row.id) return error("Enrollment invite mismatch", 400);

  const { rpID, origin } = rpFromRequest(request, env);
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.attestation as never,
      expectedChallenge: parsed.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
    });
  } catch (err) {
    return error(err instanceof Error ? err.message : "Passkey registration failed", 400);
  }
  if (!verification.verified || !verification.registrationInfo) {
    return error("Passkey registration failed", 400);
  }

  const consumed = await env.DB.prepare(
    "UPDATE device_enrollments SET used_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?",
  )
    .bind(now(), row.id, now())
    .run();
  if (!consumed.meta.changes) return error("Enrollment invite is invalid or expired", 404);

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  await env.DB.prepare(
    `INSERT INTO passkeys (id, public_key, counter, device_type, backed_up, transports, name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      credential.id,
      bytesToBase64Url(credential.publicKey),
      credential.counter,
      credentialDeviceType,
      credentialBackedUp ? 1 : 0,
      JSON.stringify(credential.transports ?? []),
      body.name?.trim() || "New device",
      now(),
    )
    .run();

  const token = await createSession(env);
  return json(
    {
      ok: true,
      wrappedMasterKey: JSON.parse(row.wrapped_master_key),
    },
    200,
    { "set-cookie": sessionCookie(token, request, SESSION_TTL_MS / 1000) },
  );
}
