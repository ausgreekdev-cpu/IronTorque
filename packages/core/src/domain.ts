import { z } from "zod";

/**
 * IronTorque Ops v5 domain model.
 *
 * Every tenant-owned record carries `org_id`. The database enforces this with
 * zero-join JWT claims (`active_org_id`); these types mirror the Postgres
 * schema in `supabase/migrations/` 1:1 so client and server never drift.
 */

export const orgRoleSchema = z.enum([
  "owner",
  "dispatcher",
  "mechanic",
  "client_viewer",
]);
export type OrgRole = z.infer<typeof orgRoleSchema>;

export const uuidSchema = z.string().uuid();
export type Uuid = z.infer<typeof uuidSchema>;

export interface Organization {
  id: Uuid;
  name: string;
  slug: string;
  abn: string | null;
  status: "active" | "suspended" | "cancelled";
  created_at: string;
}

export interface OrgMember {
  org_id: Uuid;
  user_id: Uuid;
  role: OrgRole;
  is_active_org: boolean;
}

export type SubscriptionProvider = "stripe" | "google_play" | "manual";
export type SubscriptionStatus =
  | "active"
  | "trialing"
  | "past_due"
  | "canceled"
  | "inactive";

export interface OrgSubscription {
  org_id: Uuid;
  provider: SubscriptionProvider;
  status: SubscriptionStatus;
  plan_tier: string | null;
  seat_limit: number | null;
  current_period_end: string | null;
  external_customer_id: string | null;
  external_sub_id: string | null;
  updated_at: string;
}

export type IntegrationProvider = "xero" | "teltonika" | "samsara";

export interface OrgIntegration {
  id: Uuid;
  org_id: Uuid;
  provider: IntegrationProvider;
  /** Supabase Vault secret id — plaintext tokens never leave the server. */
  vault_secret_id: Uuid | null;
  webhook_secret_hash: string | null;
  config: Record<string, unknown>;
  enabled: boolean;
}

/** Claims injected into the JWT `app_metadata` by `custom_access_token_hook`. */
export interface IronTorqueClaims {
  active_org_id?: Uuid;
  org_role?: OrgRole;
}

/**
 * Fields present on every operational (synced) table.
 * `deleted_at` doubles as the offline tombstone marker.
 */
export interface TenantRecord {
  id: Uuid;
  org_id: Uuid;
  created_at: string;
  updated_at: string;
  server_updated_at: string;
  deleted_at: string | null;
}

export type JobStatus =
  | "draft"
  | "scheduled"
  | "in_progress"
  | "on_hold"
  | "completed"
  | "cancelled";

export interface JobRecord extends TenantRecord {
  title: string;
  status: JobStatus;
  asset_id: Uuid | null;
  customer_name: string | null;
  description: string | null;
  scheduled_at: string | null;
}

export interface AssetRecord extends TenantRecord {
  label: string;
  vin_or_serial: string | null;
  kind: string | null;
  depot: string | null;
}

export type InspectionResult = "pass" | "fail" | "advisory";

export interface InspectionRecord extends TenantRecord {
  job_id: Uuid;
  asset_id: Uuid | null;
  result: InspectionResult;
  notes: string | null;
  /** Storage object paths only — never base64 payloads. See offline/media.ts. */
  photo_paths: string[];
}

export interface PartRecord extends TenantRecord {
  job_id: Uuid | null;
  sku: string;
  description: string | null;
  qty: number;
  unit_price_cents: number | null;
}

export interface TimesheetRecord extends TenantRecord {
  user_id: Uuid;
  job_id: Uuid | null;
  started_at: string;
  ended_at: string | null;
  notes: string | null;
}

export interface SyncLogRecord extends TenantRecord {
  table_name: string;
  record_id: Uuid;
  client_mutation_id: Uuid;
  message: string | null;
}

export interface QuoteRecord extends TenantRecord {
  job_id: Uuid;
  status: "draft" | "sent" | "accepted" | "declined";
  total_cents: number;
}

export interface InvoiceRecord extends TenantRecord {
  job_id: Uuid;
  status: "draft" | "issued" | "paid" | "overdue" | "void";
  total_cents: number;
}

/** Read-only DTO returned by the client-portal token endpoint. Nothing else. */
export interface ClientPortalJobDto {
  job: {
    id: Uuid;
    title: string;
    status: JobStatus;
    scheduled_at: string | null;
    updated_at: string;
  };
  quotes: Array<Pick<QuoteRecord, "id" | "status" | "total_cents">>;
  invoices: Array<Pick<InvoiceRecord, "id" | "status" | "total_cents">>;
}

export const jobCreateSchema = z
  .object({
    org_id: uuidSchema,
    title: z.string().min(1).max(200),
    status: z
      .enum(["draft", "scheduled", "in_progress", "on_hold", "completed", "cancelled"])
      .default("draft"),
    asset_id: uuidSchema.nullable().optional(),
    customer_name: z.string().max(200).nullable().optional(),
    description: z.string().max(5000).nullable().optional(),
    scheduled_at: z.string().datetime().nullable().optional(),
  })
  .strict();
export type JobCreateInput = z.infer<typeof jobCreateSchema>;
