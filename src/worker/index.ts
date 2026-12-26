import { parseHost, isPublicShortSlug, firstPathSegment } from "../shared/routing";
import { resolveWorkerConfig } from "../shared/config";
import { handleAppleAppSiteAssociation } from "./aasa";
import {
  handleAddPasskeyOptions,
  handleAddPasskeyVerify,
  handleDeletePasskey,
  handleGetPrfWrap,
  handleListPasskeys,
  handleLoginOptions,
  handleLoginVerify,
  handleLogout,
  handlePutPrfWrap,
  handleRecoveryMaterial,
  handleRenamePasskey,
  handleSession,
  handleSetupComplete,
  handleSetupRegisterOptions,
  handleSetupStatus,
  getSession,
  requireSession,
} from "./auth";
import {
  handleCreateEnrollment,
  handleEnrollComplete,
  handleEnrollRegisterOptions,
  handleEnrollmentStatus,
  handleListEnrollments,
  handleRevokeEnrollment,
} from "./enroll";
import { handleGetSettings, handlePatchSettings, handlePublicInstance, readInstanceSettings } from "./settings";
import {
  handleCreateCollection,
  handleCreateNote,
  handleCreateToken,
  handleDeleteNote,
  handleGetAttachment,
  handleGetNote,
  handleListCollections,
  handleListNotes,
  handleListTokens,
  handlePendingShare,
  handlePublishNote,
  handleRevokeToken,
  handleUnpublishNote,
  handleUpdateCollection,
  handleUpdateNote,
  handleUploadAttachment,
  storePendingShare,
} from "./api";
import {
  authenticateBot,
  handleBotCreateNote,
  handleBotGetNote,
  handleBotListCollections,
  handleBotListNotes,
  handleBotUploadAttachment,
} from "./bot";
import { assertSameOrigin, error, json } from "./http";
import { renderCollectionHome, renderPublicAttachment, renderPublicNote } from "./ssr";

async function handleShare(request: Request, env: Env): Promise<Response> {
  const session = await getSession(env, request);
  if (!session) {
    return Response.redirect(new URL("/?login=1", request.url).toString(), 302);
  }
  const form = await request.formData();
  const files: { name: string; type: string; dataBase64: string }[] = [];
  for (const value of form.getAll("files")) {
    if (value instanceof File) {
      const bytes = new Uint8Array(await value.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      files.push({ name: value.name, type: value.type, dataBase64: btoa(binary) });
    }
  }
  await storePendingShare(env, session.id, {
    title: String(form.get("title") || ""),
    text: String(form.get("text") || ""),
    url: String(form.get("url") || ""),
    files,
  });
  return Response.redirect(new URL("/?shared=1", request.url).toString(), 303);
}

async function handleApi(request: Request, env: Env, pathname: string): Promise<Response> {
  const method = request.method.toUpperCase();

  if (pathname === "/api/health" && method === "GET") {
    const settings = await readInstanceSettings(env);
    return json({ ok: true, name: settings.appName });
  }
  if (pathname === "/api/setup/status" && method === "GET") return handleSetupStatus(env);
  if (pathname === "/api/instance" && method === "GET") return handlePublicInstance(env);
  if (pathname === "/api/auth/session" && method === "GET") return handleSession(request, env);
  const enrollStatusMatch = pathname.match(/^\/api\/enroll\/([^/]+)$/);
  if (enrollStatusMatch && method === "GET") return handleEnrollmentStatus(env, decodeURIComponent(enrollStatusMatch[1]!));

  if (pathname.startsWith("/api/v1/")) {
    const token = await authenticateBot(request, env);
    if (token instanceof Response) return token;
    if (pathname === "/api/v1/collections" && method === "GET") return handleBotListCollections(env, token);
    if (pathname === "/api/v1/notes" && method === "GET") return handleBotListNotes(request, env, token);
    if (pathname === "/api/v1/notes" && method === "POST") return handleBotCreateNote(request, env, token);
    if (pathname === "/api/v1/attachments" && method === "POST") return handleBotUploadAttachment(request, env, token);
    const noteMatch = pathname.match(/^\/api\/v1\/notes\/([^/]+)$/);
    if (noteMatch && method === "GET") return handleBotGetNote(env, token, noteMatch[1]!);
    return error("Not found", 404);
  }

  const mutating = method !== "GET" && method !== "HEAD";
  if (mutating && !assertSameOrigin(request) && !pathname.startsWith("/api/setup") && pathname !== "/api/auth/login/verify") {
    // Login/setup still check origin below for cookie issuance paths.
  }
  if (mutating && request.headers.get("origin") && !assertSameOrigin(request)) {
    return error("Invalid origin", 403);
  }

  if (pathname === "/api/setup/register/options" && method === "POST") return handleSetupRegisterOptions(request, env);
  if (pathname === "/api/setup/complete" && method === "POST") return handleSetupComplete(request, env);
  if (pathname === "/api/auth/login/options" && method === "POST") return handleLoginOptions(request, env);
  if (pathname === "/api/auth/login/verify" && method === "POST") return handleLoginVerify(request, env);
  if (pathname === "/api/auth/logout" && method === "POST") return handleLogout(request, env);
  if (pathname === "/api/enroll/register/options" && method === "POST") return handleEnrollRegisterOptions(request, env);
  if (pathname === "/api/enroll/complete" && method === "POST") return handleEnrollComplete(request, env);

  const session = await requireSession(env, request);
  if (session instanceof Response) return session;

  if (pathname === "/api/auth/register/options" && method === "POST") return handleAddPasskeyOptions(request, env);
  if (pathname === "/api/auth/register/verify" && method === "POST") return handleAddPasskeyVerify(request, env);
  if (pathname === "/api/auth/passkeys" && method === "GET") return handleListPasskeys(env);
  const passkeyMatch = pathname.match(/^\/api\/auth\/passkeys\/([^/]+)$/);
  if (passkeyMatch && method === "PATCH") return handleRenamePasskey(request, env, passkeyMatch[1]!);
  if (passkeyMatch && method === "DELETE") return handleDeletePasskey(env, passkeyMatch[1]!);

  if (pathname === "/api/settings" && method === "GET") return handleGetSettings(env);
  if (pathname === "/api/settings" && method === "PATCH") return handlePatchSettings(request, env);

  if (pathname === "/api/auth/enrollments" && method === "POST") return handleCreateEnrollment(request, env);
  if (pathname === "/api/auth/enrollments" && method === "GET") return handleListEnrollments(env);
  const enrollmentMatch = pathname.match(/^\/api\/auth\/enrollments\/([^/]+)$/);
  if (enrollmentMatch && method === "DELETE") return handleRevokeEnrollment(env, enrollmentMatch[1]!);

  if (pathname === "/api/keys/recovery" && method === "GET") return handleRecoveryMaterial(env);
  if (pathname === "/api/keys/prf" && method === "PUT") return handlePutPrfWrap(request, env);
  const prfMatch = pathname.match(/^\/api\/keys\/prf\/([^/]+)$/);
  if (prfMatch && method === "GET") return handleGetPrfWrap(env, prfMatch[1]!);

  if (pathname === "/api/collections" && method === "GET") return handleListCollections(env);
  if (pathname === "/api/collections" && method === "POST") return handleCreateCollection(request, env);
  const collectionMatch = pathname.match(/^\/api\/collections\/([^/]+)$/);
  if (collectionMatch && method === "PATCH") return handleUpdateCollection(request, env, collectionMatch[1]!);

  if (pathname === "/api/notes" && method === "GET") return handleListNotes(request, env);
  if (pathname === "/api/notes" && method === "POST") return handleCreateNote(request, env);
  const noteMatch = pathname.match(/^\/api\/notes\/([^/]+)$/);
  if (noteMatch && method === "GET") return handleGetNote(env, noteMatch[1]!);
  if (noteMatch && method === "PATCH") return handleUpdateNote(request, env, noteMatch[1]!);
  if (noteMatch && method === "DELETE") return handleDeleteNote(env, noteMatch[1]!);
  const publishMatch = pathname.match(/^\/api\/notes\/([^/]+)\/publish$/);
  if (publishMatch && method === "POST") return handlePublishNote(request, env, publishMatch[1]!);
  const unpublishMatch = pathname.match(/^\/api\/notes\/([^/]+)\/unpublish$/);
  if (unpublishMatch && method === "POST") return handleUnpublishNote(env, unpublishMatch[1]!);

  if (pathname === "/api/attachments" && method === "POST") return handleUploadAttachment(request, env);
  const attachmentMatch = pathname.match(/^\/api\/attachments\/([^/]+)$/);
  if (attachmentMatch && method === "GET") return handleGetAttachment(env, attachmentMatch[1]!);

  if (pathname === "/api/tokens" && method === "GET") return handleListTokens(env);
  if (pathname === "/api/tokens" && method === "POST") return handleCreateToken(request, env);
  const tokenMatch = pathname.match(/^\/api\/tokens\/([^/]+)$/);
  if (tokenMatch && method === "DELETE") return handleRevokeToken(env, tokenMatch[1]!);

  if (pathname === "/api/share/pending" && method === "GET") return handlePendingShare(env, session.id);

  return error("Not found", 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const aasa = handleAppleAppSiteAssociation(request, env);
    if (aasa) return aasa;

    const hostHeader = request.headers.get("host") || url.host;
    const config = resolveWorkerConfig(env);
    const hostRoute = parseHost(hostHeader, config.appHostname, config.baseDomain);

    if (url.pathname.startsWith("/public-attachments/")) {
      return renderPublicAttachment(env, firstPathSegment(url.pathname.slice("/public-attachments".length)));
    }

    if (hostRoute.kind === "collection") {
      if (url.pathname.startsWith("/public-attachments/")) {
        return renderPublicAttachment(env, url.pathname.split("/")[2] || "");
      }
      if (url.pathname === "/" || url.pathname === "") {
        return renderCollectionHome(env, request, hostRoute.slug);
      }
      if (isPublicShortSlug(url.pathname)) {
        return renderPublicNote(env, request, firstPathSegment(url.pathname), hostRoute.slug);
      }
      return new Response("Not found", { status: 404 });
    }

    if (url.pathname === "/share" && request.method === "POST") {
      return handleShare(request, env);
    }

    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url.pathname);
      } catch (err) {
        console.error(JSON.stringify({ message: "api_error", error: err instanceof Error ? err.message : String(err) }));
        return error("Internal server error", 500);
      }
    }

    if (isPublicShortSlug(url.pathname) && request.method === "GET") {
      const slug = firstPathSegment(url.pathname);
      const published = await env.DB.prepare("SELECT note_id FROM public_notes WHERE short_slug = ?").bind(slug).first();
      if (published) return renderPublicNote(env, request, slug);
    }

    if (hostRoute.kind === "unknown" && url.hostname !== "localhost") {
      // Fall through to the app shell for workers.dev and preview hosts.
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
