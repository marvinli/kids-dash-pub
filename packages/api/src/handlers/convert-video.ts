import { FamilyId, SLIDE_KINDS } from "@kids-dash/core";
import { z } from "zod";
import { lazyServices, type Services } from "./wiring";

/** What the sync sends: the Drive item to convert, and whose slideshow it is for. */
const Event = z.object({
  familyId: FamilyId,
  sourceId: z.string().min(1),
  version: z.string().min(1),
  kind: z.enum(SLIDE_KINDS),
  sizeBytes: z.number().nullable(),
  durationMs: z.number().nullable(),
});

/** Invoked asynchronously by the sync: converts one slideshow video for the frame. */
export function createConvertVideoHandler(services: () => Pick<Services, "forFamily">) {
  return async (event: unknown): Promise<void> => {
    const { familyId, ...item } = Event.parse(event);
    await services().forFamily(familyId).videos.convert(item);
  };
}

export const handler = createConvertVideoHandler(lazyServices);
