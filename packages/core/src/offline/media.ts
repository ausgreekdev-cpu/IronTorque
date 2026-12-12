import type { Uuid } from "../domain.js";
import {
  assertValidOrgId,
  type IronTorqueDB,
  type MediaKind,
  type MediaRow,
} from "./tenantDb.js";

/**
 * Media offload rules (hard requirement):
 *  - IndexedDB stores metadata + a local URI only — never raw base64 photos.
 *  - Android: files live in Capacitor Filesystem `Directory.Data`, referenced
 *    as `file://…` URIs.
 *  - Web: the Blob itself is stored by reference in `media_blobs`, referenced
 *    as `dexie://media/<id>`.
 *  - Upload target path is always `{org_id}/{job_id}/{uuid}.jpg`-style, which
 *    is exactly what the Supabase Storage RLS policies enforce.
 */

export const STORAGE_BUCKETS: Record<MediaKind, string> = {
  photo: "inspection-photos",
  signature: "signatures",
  document: "job-docs",
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function assertNoInlineBinary(value: unknown, path = "record"): void {
  if (typeof value === "string") {
    if (value.startsWith("data:")) {
      throw new Error(
        `Inline binary (data URI) is forbidden in IndexedDB at ${path}; store a file/blob reference instead`,
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertNoInlineBinary(item, `${path}[${i}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      if (/base64/i.test(key)) {
        throw new Error(
          `Field "${key}" at ${path} looks like base64 media; store a file/blob reference instead`,
        );
      }
      assertNoInlineBinary(entry, `${path}.${key}`);
    }
  }
}

export function buildStoragePath(
  orgId: string,
  jobId: string,
  fileName: string,
): string {
  assertValidOrgId(orgId);
  if (!UUID_RE.test(jobId)) throw new Error(`Invalid job_id (expected UUID): ${jobId}`);
  if (!fileName || fileName.includes("/") || fileName.includes("..")) {
    throw new Error(`Invalid storage file name: ${fileName}`);
  }
  return `${orgId}/${jobId}/${fileName}`;
}

export interface RegisterMediaInput {
  org_id: Uuid;
  job_id: Uuid;
  inspection_id?: Uuid | null;
  kind: MediaKind;
  local_uri: string;
  /** Web only: Blob stored by reference. Android passes the file:// URI instead. */
  blob?: Blob;
}

export async function registerLocalMedia(
  db: IronTorqueDB,
  input: RegisterMediaInput,
): Promise<MediaRow> {
  assertValidOrgId(input.org_id);
  if (input.local_uri.startsWith("data:")) {
    throw new Error("local_uri must be a file/blob reference, never a data URI");
  }
  const row: MediaRow = {
    id: crypto.randomUUID(),
    org_id: input.org_id,
    job_id: input.job_id,
    inspection_id: input.inspection_id ?? null,
    kind: input.kind,
    local_uri: input.local_uri,
    storage_bucket: null,
    storage_path: null,
    status: "local",
    created_at: new Date().toISOString(),
  };
  await db.transaction("rw", db.media, db.media_blobs, async () => {
    await db.media.put(row);
    if (input.blob) {
      await db.media_blobs.put({ id: row.id, blob: input.blob });
    }
  });
  return row;
}

export async function markMediaUploaded(
  db: IronTorqueDB,
  mediaId: string,
  bucket: string,
  storagePath: string,
): Promise<void> {
  await db.media.update(mediaId, {
    status: "uploaded",
    storage_bucket: bucket,
    storage_path: storagePath,
  });
}

/** Resolve a web `dexie://media/<id>` reference back to a live object URL. */
export async function resolveWebMediaObjectUrl(
  db: IronTorqueDB,
  localUri: string,
): Promise<string | null> {
  const prefix = "dexie://media/";
  if (!localUri.startsWith(prefix)) return null;
  const id = localUri.slice(prefix.length);
  const row = await db.media_blobs.get(id);
  return row ? URL.createObjectURL(row.blob) : null;
}
