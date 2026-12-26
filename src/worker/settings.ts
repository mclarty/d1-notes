import { resolveWorkerConfig } from "../shared/config";
import {
  defaultInstanceSettings,
  INSTANCE_SETTINGS_ID,
  normalizeInstanceSettings,
  type InstanceSettings,
} from "../shared/instance";
import { error, json, now, readJson } from "./http";

async function getOwnerDisplayName(env: Env): Promise<{ id: string; display_name: string } | null> {
  return env.DB.prepare("SELECT id, display_name FROM owner LIMIT 1").first<{ id: string; display_name: string }>();
}

interface SettingsRow {
  id: string;
  app_name: string;
  date_format: string;
  theme: string;
  public_notes_enabled: number;
  default_collection_name: string;
  updated_at: number;
}

export async function readInstanceSettings(env: Env): Promise<InstanceSettings> {
  const config = resolveWorkerConfig(env);
  const owner = await getOwnerDisplayName(env);
  const row = await env.DB.prepare("SELECT * FROM instance_settings WHERE id = ?")
    .bind(INSTANCE_SETTINGS_ID)
    .first<SettingsRow>();
  const defaults = defaultInstanceSettings(config.appName);
  if (!row) {
    return {
      ...defaults,
      displayName: owner?.display_name ?? null,
    };
  }
  return normalizeInstanceSettings(
    {
      appName: row.app_name,
      displayName: owner?.display_name ?? null,
      dateFormat: row.date_format as InstanceSettings["dateFormat"],
      theme: row.theme as InstanceSettings["theme"],
      publicNotesEnabled: Boolean(row.public_notes_enabled),
      defaultCollectionName: row.default_collection_name,
    },
    config.appName,
  );
}

export async function writeInstanceSettings(env: Env, settings: InstanceSettings): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO instance_settings (id, app_name, date_format, theme, public_notes_enabled, default_collection_name, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       app_name = excluded.app_name,
       date_format = excluded.date_format,
       theme = excluded.theme,
       public_notes_enabled = excluded.public_notes_enabled,
       default_collection_name = excluded.default_collection_name,
       updated_at = excluded.updated_at`,
  )
    .bind(
      INSTANCE_SETTINGS_ID,
      settings.appName,
      settings.dateFormat,
      settings.theme,
      settings.publicNotesEnabled ? 1 : 0,
      settings.defaultCollectionName,
      now(),
    )
    .run();
}

export async function handlePublicInstance(env: Env): Promise<Response> {
  const owner = await getOwnerDisplayName(env);
  const settings = await readInstanceSettings(env);
  const config = resolveWorkerConfig(env);
  return json({
    needsSetup: !owner,
    appName: settings.appName || config.appName,
    displayName: owner ? settings.displayName : null,
    dateFormat: settings.dateFormat,
    theme: settings.theme,
    publicNotesEnabled: settings.publicNotesEnabled,
    defaultCollectionName: settings.defaultCollectionName,
    appHostname: config.appHostname,
    baseDomain: config.baseDomain,
  });
}

export async function handleGetSettings(env: Env): Promise<Response> {
  return json({ settings: await readInstanceSettings(env) });
}

export async function handlePatchSettings(request: Request, env: Env): Promise<Response> {
  const owner = await getOwnerDisplayName(env);
  if (!owner) return error("Setup required", 409);
  const current = await readInstanceSettings(env);
  const body = await readJson<Partial<InstanceSettings>>(request);
  const next = normalizeInstanceSettings({ ...current, ...body, displayName: body.displayName ?? current.displayName }, current.appName);
  if (!next.appName) return error("App name is required");
  if (body.displayName !== undefined) {
    const displayName = body.displayName?.trim() || "";
    if (!displayName) return error("Display name is required");
    next.displayName = displayName;
    await env.DB.prepare("UPDATE owner SET display_name = ? WHERE id = ?").bind(displayName, owner.id).run();
  }
  await writeInstanceSettings(env, next);
  return json({ settings: await readInstanceSettings(env) });
}
