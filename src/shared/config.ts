export const DEFAULT_APP_NAME = "D1 Notes";
export const DEFAULT_APP_HOSTNAME = "notes.example.com";
export const DEFAULT_BASE_DOMAIN = "example.com";
export const PLACEHOLDER_D1_DATABASE_ID = "00000000-0000-0000-0000-000000000001";

export interface WorkerPublicConfig {
  appName: string;
  appHostname: string;
  baseDomain: string;
}

export interface WorkerConfigEnv {
  APP_NAME?: string;
  APP_HOSTNAME?: string;
  BASE_DOMAIN?: string;
}

function clean(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

export function resolveWorkerConfig(env: WorkerConfigEnv = {}): WorkerPublicConfig {
  return {
    appName: clean(env.APP_NAME, DEFAULT_APP_NAME),
    appHostname: clean(env.APP_HOSTNAME, DEFAULT_APP_HOSTNAME).toLowerCase(),
    baseDomain: clean(env.BASE_DOMAIN, DEFAULT_BASE_DOMAIN).toLowerCase(),
  };
}
