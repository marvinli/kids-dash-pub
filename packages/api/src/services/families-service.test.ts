import { describe, expect, it } from "vitest";
import { fakeWorld } from "../../test/fakes";
import { ConflictError, NotFoundError } from "./errors";

describe("FamiliesService", () => {
  it("creates families with unique ids and finds them", async () => {
    const w = fakeWorld();
    const created = await w.services.families.create({ id: "rivera", name: " The Riveras " });
    expect(created).toEqual({
      id: "rivera",
      name: "The Riveras",
      createdAt: "2026-11-16T12:42:00.000Z",
    });
    expect((await w.services.families.list()).map((f) => f.id)).toEqual(["oak", "rivera"]);
    expect(await w.services.families.require("rivera")).toEqual(created);
    await expect(w.services.families.require("nobody")).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      w.services.families.create({ id: "rivera", name: "Again" }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(w.services.families.create({ id: "Bad Id", name: "x" })).rejects.toThrow();
  });

  it("runs a job for every family and reports each one's outcome", async () => {
    const w = fakeWorld();
    w.addFamily("rivera");
    const out = await w.services.families.forEach("job", async (id) => {
      if (id === "rivera") throw new Error("boom");
      return id.length;
    });
    expect(out).toEqual({ oak: 3, rivera: { error: "Error: boom" } });
  });
});
