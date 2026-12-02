import { type FamilyInfo, FamilyInput } from "@kids-dash/core";
import { ConflictError, NotFoundError } from "./errors";
import type { Clock, FamilyStore, Logger } from "./ports";

export interface FamiliesServiceDeps {
  clock: Clock;
  families: FamilyStore;
  logger: Logger;
}

/** The families this deployment serves; operator-only (never reachable by an agent). */
export class FamiliesService {
  constructor(private readonly deps: FamiliesServiceDeps) {}

  list(): Promise<FamilyInfo[]> {
    return this.deps.families.list();
  }

  /** A new, empty family; its settings come next (PUT .../settings). */
  async create(input: unknown): Promise<FamilyInfo> {
    const family = { ...FamilyInput.parse(input), createdAt: this.deps.clock.now().toISOString() };
    if (!(await this.deps.families.create(family))) {
      throw new ConflictError(`There is already a family ${family.id}`);
    }
    this.deps.logger.info("family created", { familyId: family.id });
    return family;
  }

  /** The family, or NotFoundError; every family-scoped admin route checks this first. */
  async require(id: string): Promise<FamilyInfo> {
    const family = await this.deps.families.get(id);
    if (!family) throw new NotFoundError(`No family ${id}`);
    return family;
  }

  /**
   * Runs a scheduled job once per family, all at once. A family whose run
   * fails is logged and reported; the others are unaffected.
   */
  async forEach<T>(job: string, run: (familyId: string) => Promise<T>) {
    const families = await this.deps.families.list();
    const results = await Promise.allSettled(families.map((f) => run(f.id)));
    const out: Record<string, T | { error: string }> = {};
    results.forEach((result, i) => {
      const familyId = families[i]?.id ?? "";
      if (result.status === "fulfilled") {
        out[familyId] = result.value;
      } else {
        this.deps.logger.error(`${job} failed`, { familyId, error: String(result.reason) });
        out[familyId] = { error: String(result.reason) };
      }
    });
    return out;
  }
}
