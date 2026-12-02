import type { SyncResult } from "../services/sync-service";
import { lazyServices, type Services } from "./wiring";

/** Scheduled by EventBridge: refresh the calendar and weather snapshots. */
export function createSyncHandler(services: () => Pick<Services, "families" | "forFamily">) {
  return async (): Promise<Record<string, SyncResult | { error: string }>> => {
    const s = services();
    return s.families.forEach("sync", (familyId) => s.forFamily(familyId).sync.run());
  };
}

export const handler = createSyncHandler(lazyServices);
