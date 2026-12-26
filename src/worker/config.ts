import { resolveWorkerConfig, type WorkerPublicConfig } from "../shared/config";

export function workerConfig(env: Env): WorkerPublicConfig {
  return resolveWorkerConfig(env);
}
