import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransport,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import { base64UrlToBytes, bytesToBase64Url, randomBytes, sha256Hex } from "../shared/bytes";
import { clearSessionCookie, error, getCookie, id, json, now, readJson, sessionCookie } from "./http";

import { resolveWorkerConfig } from "../shared/config";
import { normalizeInstanceSettings, type InstanceSettings } from "../shared/instance";
import { readInstanceSettings, writeInstanceSettings } from "./settings";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export interface OwnerRow {
  id: string;
  display_name: string;
  webauthn_user_id: string;
  master_public_key: string;
  recovery_wrapped_private_key: string;
  created_at: number;
}

interface PasskeyRow {
  id: string;
  public_key: string;
  counter: number;
  transports: string | null;
}

export function rpFromRequest(request: Request, env: Env): { rpID: string; origin: string } {
  const url = new URL(request.url);
  const hostHeader = request.headers.get("host") || url.host;
  const hostname = hostHeader.split(":")[0]!.toLowerCase();
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return { rpID: "localhost", origin: `${url.protocol}//${hostHeader}` };
  }
  const appHostname = resolveWorkerConfig(env).appHostname;
  if (hostname === appHostname) {
    return { rpID: appHostname, origin: `https://${appHostname}` };
  }
  return { rpID: hostname, origin: `${url.protocol}//${hostHeader}` };
}

export async function getOwner(env: Env): Promise<OwnerRow | null> {
  return env.DB.prepare("SELECT * FROM owner LIMIT 1").first<OwnerRow>();
}

async function listPasskeys(env: Env): Promise<PasskeyRow[]> {
  const { results } = await env.DB.prepare("SELECT id, public_key, counter, transports FROM passkeys").all<PasskeyRow>();
  return results ?? [];
}

async function storeChallenge(env: Env, challenge: string, purpose: string): Promise<string> {
  const challengeId = id();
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

export async function createSession(env: Env): Promise<string> {
  const token = bytesToBase64Url(randomBytes(32));
  const tokenHash = await sha256Hex(token);
  const ts = now();
  await env.DB.prepare(
    "INSERT INTO sessions (id, token_hash, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(id(), tokenHash, ts, ts + SESSION_TTL_MS, ts)
    .run();
  return token;
}

export async function getSession(env: Env, request: Request): Promise<{ id: string } | null> {
  const token = getCookie(request, "d1notes_session");
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT id, expires_at FROM sessions WHERE token_hash = ?",
  )
    .bind(tokenHash)
    .first<{ id: string; expires_at: number }>();
  if (!row || row.expires_at < now()) return null;
  await env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").bind(now(), row.id).run();
  return { id: row.id };
}

export async function requireSession(env: Env, request: Request): Promise<{ id: string } | Response> {
  const session = await getSession(env, request);
  if (!session) return error("Authentication required", 401);
  return session;
}

export async function handleSetupStatus(env: Env): Promise<Response> {
  const owner = await getOwner(env);
  const settings = await readInstanceSettings(env);
  const config = resolveWorkerConfig(env);
  return json({
    needsSetup: !owner,
    displayName: owner?.display_name ?? null,
    masterPublicKey: owner?.master_public_key ?? null,
    appName: settings.appName || config.appName,
    settings,
  });
}

export async function handleSetupRegisterOptions(request: Request, env: Env): Promise<Response> {
  if (await getOwner(env)) return error("Setup already completed", 409);
  const body = await readJson<{ displayName?: string; appName?: string }>(request);
  const displayName = body.displayName?.trim();
  if (!displayName) return error("Display name is required");
  const { rpID } = rpFromRequest(request, env);
  const settings = await readInstanceSettings(env);
  const rpName = body.appName?.trim() || settings.appName;
  const userId = randomBytes(16);
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userName: displayName,
    userDisplayName: displayName,
    userID: userId,
    attestationType: "none",
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "preferred",
    },
    extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
  });
  const challengeId = await storeChallenge(
    env,
    JSON.stringify({ challenge: options.challenge, userId: bytesToBase64Url(userId), displayName }),
    "setup",
  );
  return json({ challengeId, options });
}

export async function handleSetupComplete(request: Request, env: Env): Promise<Response> {
  if (await getOwner(env)) return error("Setup already completed", 409);
  const body = await readJson<{
    challengeId: string;
    attestation: unknown;
    masterPublicKey: string;
    recoveryWrappedPrivateKey: unknown;
    passkeyName?: string;
    settings?: Partial<InstanceSettings>;
  }>(request);
  const stored = await takeChallenge(env, body.challengeId, "setup");
  if (!stored) return error("Setup challenge expired", 400);
  const parsed = JSON.parse(stored) as { challenge: string; userId: string; displayName: string };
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

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  const ts = now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO owner (id, display_name, webauthn_user_id, master_public_key, recovery_wrapped_private_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(
      id(),
      parsed.displayName,
      parsed.userId,
      body.masterPublicKey,
      JSON.stringify(body.recoveryWrappedPrivateKey),
      ts,
    ),
    env.DB.prepare(
      `INSERT INTO passkeys (id, public_key, counter, device_type, backed_up, transports, name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      credential.id,
      bytesToBase64Url(credential.publicKey),
      credential.counter,
      credentialDeviceType,
      credentialBackedUp ? 1 : 0,
      JSON.stringify(credential.transports ?? []),
      body.passkeyName || "Primary passkey",
      ts,
    ),
  ]);

  const config = resolveWorkerConfig(env);
  const settings = normalizeInstanceSettings(
    {
      ...body.settings,
      displayName: parsed.displayName,
      appName: body.settings?.appName || config.appName,
    },
    config.appName,
  );
  settings.displayName = parsed.displayName;
  await writeInstanceSettings(env, settings);

  const token = await createSession(env);
  return json(
    { ok: true, settings: await readInstanceSettings(env) },
    200,
    { "set-cookie": sessionCookie(token, request, SESSION_TTL_MS / 1000) },
  );
}

export async function handleLoginOptions(request: Request, env: Env): Promise<Response> {
  const owner = await getOwner(env);
  if (!owner) return error("Setup required", 409);
  const passkeys = await listPasskeys(env);
  const { rpID } = rpFromRequest(request, env);
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "preferred",
    allowCredentials: passkeys.map((passkey) => ({
      id: passkey.id,
      transports: passkey.transports ? (JSON.parse(passkey.transports) as AuthenticatorTransport[]) : undefined,
    })),
    extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
  });
  const challengeId = await storeChallenge(env, options.challenge, "login");
  return json({ challengeId, options });
}

export async function handleLoginVerify(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ challengeId: string; assertion: { id: string } }>(request);
  const challenge = await takeChallenge(env, body.challengeId, "login");
  if (!challenge) return error("Login challenge expired", 400);
  const passkey = await env.DB.prepare("SELECT * FROM passkeys WHERE id = ?")
    .bind(body.assertion.id)
    .first<PasskeyRow>();
  if (!passkey) return error("Unknown passkey", 400);

  const credential: WebAuthnCredential = {
    id: passkey.id,
    publicKey: base64UrlToBytes(passkey.public_key),
    counter: passkey.counter,
    transports: passkey.transports ? (JSON.parse(passkey.transports) as AuthenticatorTransport[]) : undefined,
  };
  const { rpID, origin } = rpFromRequest(request, env);
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: body.assertion as never,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential,
    });
  } catch (err) {
    return error(err instanceof Error ? err.message : "Passkey authentication failed", 400);
  }
  if (!verification.verified) return error("Passkey authentication failed", 400);

  await env.DB.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?")
    .bind(verification.authenticationInfo.newCounter, now(), passkey.id)
    .run();

  const token = await createSession(env);
  return json(
    { ok: true },
    200,
    { "set-cookie": sessionCookie(token, request, SESSION_TTL_MS / 1000) },
  );
}

export async function handleAddPasskeyOptions(request: Request, env: Env): Promise<Response> {
  const owner = await getOwner(env);
  if (!owner) return error("Setup required", 409);
  const passkeys = await listPasskeys(env);
  const { rpID } = rpFromRequest(request, env);
  const settings = await readInstanceSettings(env);
  const options = await generateRegistrationOptions({
    rpName: settings.appName,
    rpID,
    userName: owner.display_name,
    userDisplayName: owner.display_name,
    userID: base64UrlToBytes(owner.webauthn_user_id),
    attestationType: "none",
    excludeCredentials: passkeys.map((passkey) => ({ id: passkey.id })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
  });
  const challengeId = await storeChallenge(env, options.challenge, "add-passkey");
  return json({ challengeId, options });
}

export async function handleAddPasskeyVerify(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ challengeId: string; attestation: unknown; name?: string }>(request);
  const challenge = await takeChallenge(env, body.challengeId, "add-passkey");
  if (!challenge) return error("Challenge expired", 400);
  const { rpID, origin } = rpFromRequest(request, env);
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.attestation as never,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
    });
  } catch (err) {
    return error(err instanceof Error ? err.message : "Passkey registration failed", 400);
  }
  if (!verification.verified || !verification.registrationInfo) {
    return error("Passkey registration failed", 400);
  }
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
      body.name?.trim() || "Passkey",
      now(),
    )
    .run();
  return json({ ok: true, id: credential.id });
}

export async function handleListPasskeys(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    "SELECT id, name, device_type, backed_up, created_at, last_used_at FROM passkeys ORDER BY created_at ASC",
  ).all();
  return json({ passkeys: results ?? [] });
}

export async function handleRenamePasskey(request: Request, env: Env, passkeyId: string): Promise<Response> {
  const body = await readJson<{ name?: string }>(request);
  const name = body.name?.trim();
  if (!name) return error("Passkey name is required");
  const existing = await env.DB.prepare("SELECT id FROM passkeys WHERE id = ?").bind(passkeyId).first();
  if (!existing) return error("Passkey not found", 404);
  await env.DB.prepare("UPDATE passkeys SET name = ? WHERE id = ?").bind(name, passkeyId).run();
  return json({ ok: true });
}

export async function handleDeletePasskey(env: Env, passkeyId: string): Promise<Response> {
  const count = await env.DB.prepare("SELECT COUNT(*) as n FROM passkeys").first<{ n: number }>();
  if ((count?.n ?? 0) <= 1) return error("Keep at least one passkey", 400);
  await env.DB.prepare("DELETE FROM passkeys WHERE id = ?").bind(passkeyId).run();
  await env.DB.prepare("DELETE FROM prf_wraps WHERE credential_id = ?").bind(passkeyId).run();
  return json({ ok: true });
}

export async function handleLogout(request: Request, env: Env): Promise<Response> {
  const token = getCookie(request, "d1notes_session");
  if (token) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  }
  return json({ ok: true }, 200, { "set-cookie": clearSessionCookie(request) });
}

export async function handleSession(request: Request, env: Env): Promise<Response> {
  const session = await getSession(env, request);
  const owner = await getOwner(env);
  const settings = await readInstanceSettings(env);
  return json({
    authenticated: Boolean(session),
    needsSetup: !owner,
    displayName: owner?.display_name ?? null,
    masterPublicKey: owner?.master_public_key ?? null,
    appName: settings.appName,
    settings,
  });
}

export async function handleRecoveryMaterial(env: Env): Promise<Response> {
  const owner = await getOwner(env);
  if (!owner) return error("Setup required", 409);
  return json({
    masterPublicKey: owner.master_public_key,
    recoveryWrappedPrivateKey: JSON.parse(owner.recovery_wrapped_private_key),
  });
}

export async function handlePutPrfWrap(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ credentialId: string; wrappedPrivateKey: unknown; salt: string }>(request);
  await env.DB.prepare(
    `INSERT INTO prf_wraps (credential_id, wrapped_private_key, salt, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(credential_id) DO UPDATE SET wrapped_private_key = excluded.wrapped_private_key, salt = excluded.salt`,
  )
    .bind(body.credentialId, JSON.stringify(body.wrappedPrivateKey), body.salt, now())
    .run();
  return json({ ok: true });
}

export async function handleGetPrfWrap(env: Env, credentialId: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT wrapped_private_key, salt FROM prf_wraps WHERE credential_id = ?")
    .bind(credentialId)
    .first<{ wrapped_private_key: string; salt: string }>();
  if (!row) return error("No PRF wrap for this passkey", 404);
  return json({ wrappedPrivateKey: JSON.parse(row.wrapped_private_key), salt: row.salt });
}

// Local type alias so we can pass PRF extension without importing DOM lib in the worker tsconfig.
type AuthenticationExtensionsClientInputs = Record<string, unknown>;

