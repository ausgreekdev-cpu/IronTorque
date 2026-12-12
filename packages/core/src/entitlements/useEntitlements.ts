import { useCallback, useEffect, useState } from "react";
import type { Uuid } from "../domain.js";
import type { EntitlementCacheRow } from "../offline/tenantDb.js";
import {
  EntitlementService,
  isEntitlementValid,
} from "./entitlements.js";

export type EntitlementState = "loading" | "active" | "inactive" | "unavailable";

/**
 * React binding over EntitlementService: live-refreshes when possible,
 * otherwise evaluates the cached snapshot under the 7-day grace rule.
 */
export function useEntitlements(
  service: EntitlementService | null,
  orgId: Uuid | null,
): {
  state: EntitlementState;
  snapshot: EntitlementCacheRow | null;
  refresh: () => Promise<void>;
} {
  const [snapshot, setSnapshot] = useState<EntitlementCacheRow | null>(null);
  const [state, setState] = useState<EntitlementState>("loading");

  const refresh = useCallback(async () => {
    if (!service || !orgId) {
      setState("unavailable");
      return;
    }
    setState("loading");
    try {
      const live = await service.refresh(orgId);
      const effective = live ?? (await service.getCached(orgId));
      setSnapshot(effective);
      setState(isEntitlementValid(effective) ? "active" : "inactive");
    } catch {
      const cached = await service.getCached(orgId);
      setSnapshot(cached);
      setState(isEntitlementValid(cached) ? "active" : "inactive");
    }
  }, [service, orgId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { state, snapshot, refresh };
}
