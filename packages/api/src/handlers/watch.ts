import type { WatchResult } from "../services/watch-service";
import { lazyServices, type Services } from "./wiring";

/** Scheduled by EventBridge: email when a frame goes offline or comes back. */
export function createWatchHandler(services: () => Pick<Services, "families" | "forFamily">) {
  return async (): Promise<Record<string, WatchResult | { error: string }>> => {
    const s = services();
    return s.families.forEach("watch", (familyId) => s.forFamily(familyId).watch.run());
  };
}

export const handler = createWatchHandler(lazyServices);
