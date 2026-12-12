import { Capacitor } from "@capacitor/core";
import { getTenantDB, type MediaKind, type Uuid } from "@irontorque/core";

/**
 * File storage adapter: Capacitor Filesystem (`Directory.Data`) on native
 * Android; Dexie blob references on web (via the tenant media tables).
 *
 * Hard rule enforced here and in @irontorque/core: IndexedDB never stores
 * raw base64 photos. On native the base64 string exists only transiently
 * as the Filesystem plugin's transfer encoding — the bytes land in a real
 * app-private file and IndexedDB keeps only metadata + the file URI.
 */

export interface SaveMediaContext {
  org_id?: Uuid;
  job_id?: Uuid;
  inspection_id?: Uuid | null;
  kind?: MediaKind;
}

export interface SavedMedia {
  uri: string;
  path: string;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("File read failed"));
    reader.readAsDataURL(blob);
  });
  return dataUrl.split(",")[1] ?? "";
}

export async function saveMediaBytes(
  bytes: Blob,
  fileName: string,
  context: SaveMediaContext = {},
): Promise<SavedMedia> {
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory } = await import("@capacitor/filesystem");
    const path = `media/${fileName}`;
    const result = await Filesystem.writeFile({
      path,
      data: await blobToBase64(bytes),
      directory: Directory.Data,
      recursive: true,
    });
    return { uri: result.uri, path };
  }

  if (context.org_id && context.job_id) {
    const db = getTenantDB(context.org_id);
    const id = crypto.randomUUID() as Uuid;
    await db.transaction("rw", db.media, db.media_blobs, async () => {
      await db.media_blobs.put({ id, blob: bytes });
      await db.media.put({
        id,
        org_id: context.org_id!,
        job_id: context.job_id!,
        inspection_id: context.inspection_id ?? null,
        kind: context.kind ?? "photo",
        local_uri: `dexie://media/${id}`,
        storage_bucket: null,
        storage_path: null,
        status: "local",
        created_at: new Date().toISOString(),
      });
    });
    return { uri: `dexie://media/${id}`, path: `dexie://media/${id}` };
  }

  // Dev-preview fallback (no tenant context): session-scoped object URL.
  return { uri: URL.createObjectURL(bytes), path: fileName };
}

/** Resolve a saved web `dexie://media/<id>` reference (or blob: URL) to a Blob. */
export async function resolveMediaBlob(
  uri: string,
  orgId?: Uuid,
): Promise<Blob | null> {
  const prefix = "dexie://media/";
  if (uri.startsWith(prefix) && orgId) {
    const row = await getTenantDB(orgId).media_blobs.get(uri.slice(prefix.length));
    return row?.blob ?? null;
  }
  if (uri.startsWith("blob:")) {
    const res = await fetch(uri).catch(() => null);
    return res?.ok ? res.blob() : null;
  }
  return null;
}
