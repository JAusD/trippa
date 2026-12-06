import { FileStore } from "./store-file.js";
import { FirestoreStore } from "./store-firestore.js";
import type { Store } from "./store.js";

/**
 * Wählt die Speicherschicht über Umgebungsvariablen:
 *   TRIPPA_STORE=firestore  + TRIPPA_SERVICE_ACCOUNT=/pfad/service-account.json
 *   TRIPPA_STORE=file       + TRIPPA_DATA_DIR=/pfad/ordner   (Standard: ./data)
 */
export function storeFromEnv(env: NodeJS.ProcessEnv = process.env): Store {
  const kind = env.TRIPPA_STORE ?? (env.TRIPPA_SERVICE_ACCOUNT ? "firestore" : "file");
  if (kind === "firestore") {
    return new FirestoreStore({ serviceAccountPath: env.TRIPPA_SERVICE_ACCOUNT, projectId: env.TRIPPA_PROJECT_ID });
  }
  return new FileStore(env.TRIPPA_DATA_DIR ?? "data");
}

export function actorFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env.TRIPPA_USER ?? "ki-agent";
}
