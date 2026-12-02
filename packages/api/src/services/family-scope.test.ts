import { describe, expect, it } from "vitest";
import {
  deviceRecord,
  FAMILY,
  fakeWorld,
  MemoryClaims,
  MemoryDevices,
  MemoryLogger,
  MemoryPhotos,
} from "../../test/fakes";
import { ConflictError } from "./errors";
import {
  FamilyClaims,
  familyDevices,
  familyLogger,
  familyPhotos,
  familyResources,
} from "./family-scope";

describe("familyPhotos", () => {
  it("keeps every key under the family's prefix", async () => {
    const bucket = new MemoryPhotos();
    const photos = familyPhotos(bucket, "rivera");
    const bytes = new Uint8Array([1]);
    await photos.put("photos/lola/a.jpg", bytes, "image/jpeg");
    expect([...bucket.objects.keys()]).toEqual(["families/rivera/photos/lola/a.jpg"]);
    expect(await photos.exists("photos/lola/a.jpg")).toBe(true);
    expect(await photos.get("photos/lola/a.jpg")).toEqual(bytes);
    expect(await photos.presign("photos/lola/a.jpg", 60)).toBe(
      "https://photos.example/families/rivera/photos/lola/a.jpg?ttl=60",
    );
    expect(await photos.presignPut("x.jpg", "image/jpeg", "ab", 60)).toContain(
      "/families/rivera/x.jpg?",
    );
    // Another family's object, even at the same relative key, is out of reach.
    await bucket.put("families/oak/photos/lola/a.jpg", bytes, "image/jpeg");
    await photos.delete("photos/lola/a.jpg");
    expect([...bucket.objects.keys()]).toEqual(["families/oak/photos/lola/a.jpg"]);
    expect(await photos.exists("photos/lola/a.jpg")).toBe(false);
  });
});

describe("familyDevices", () => {
  it("shows a family only its own credentials and keeps it from writing others'", async () => {
    const all = new MemoryDevices();
    await all.put(deviceRecord({ id: "a".repeat(16), familyId: "oak" }));
    await all.put(deviceRecord({ id: "b".repeat(16), familyId: "rivera" }));
    const home = familyDevices(all, "oak");
    expect((await home.list()).map((d) => d.id)).toEqual(["a".repeat(16)]);
    expect(await home.get("b".repeat(16))).toBeNull();
    expect(await home.get("a".repeat(16))).not.toBeNull();
    await expect(
      home.put(deviceRecord({ id: "c".repeat(16), familyId: "rivera" })),
    ).rejects.toThrow(/another family/);
    // Not even by claiming the id for itself.
    await expect(home.put(deviceRecord({ id: "b".repeat(16), familyId: "oak" }))).rejects.toThrow(
      /another family/,
    );
    expect(all.items.get("b".repeat(16))?.familyId).toBe("rivera");
    await home.put(deviceRecord({ id: "a".repeat(16), familyId: "oak", name: "Den" }));
    expect(all.items.get("a".repeat(16))?.name).toBe("Den");
  });
});

describe("familyResources", () => {
  it("lists the calendars and the folders of the family and its active frames", () => {
    const settings = { ...FAMILY, slideshowFolderId: "FamilyFolder01" };
    const frames = [
      deviceRecord({ settings: { slideshowFolderId: "KitchenFolder1", greetingName: null } }),
      deviceRecord({
        revokedAt: "x",
        settings: { slideshowFolderId: "OldFolder00001", greetingName: null },
      }),
      deviceRecord({
        role: "agent",
        settings: { slideshowFolderId: "AgentFolder001", greetingName: null },
      }),
      deviceRecord({ settings: { slideshowFolderId: "FamilyFolder01", greetingName: null } }),
    ];
    expect(familyResources(settings, frames)).toEqual([
      "calendar:maya@cal",
      "calendar:family@cal",
      "folder:FamilyFolder01",
      "folder:KitchenFolder1",
    ]);
    expect(familyResources(null, [])).toEqual([]);
  });
});

describe("FamilyClaims", () => {
  it("claims all or nothing, and frees what is no longer used", async () => {
    const store = new MemoryClaims();
    const home = new FamilyClaims(store, "oak");
    const rivera = new FamilyClaims(store, "rivera");
    await home.acquire(["calendar:a", "folder:F"]);
    await expect(rivera.acquire(["calendar:b", "folder:F"])).rejects.toBeInstanceOf(ConflictError);
    await expect(rivera.acquire(["folder:F"])).rejects.toThrow(
      "Drive folder F is already used by another family",
    );
    await expect(rivera.acquire(["calendar:a"])).rejects.toThrow(
      "Google calendar a is already used by another family",
    );
    // The refused attempt left calendar:b unclaimed.
    expect(await store.listFor("rivera")).toEqual([]);
    await home.acquire(["calendar:a", "folder:F"]); // already held: fine
    await home.releaseExcept(["calendar:a"]);
    await rivera.acquire(["folder:F"]);
    expect(store.owners).toEqual(
      new Map([
        ["calendar:a", "oak"],
        ["folder:F", "rivera"],
      ]),
    );
  });
});

describe("familyLogger", () => {
  it("names the family on every line", () => {
    const logger = new MemoryLogger();
    const log = familyLogger(logger, "rivera");
    log.info("a", { x: 1 });
    log.warn("b");
    log.error("c");
    expect(logger.lines).toEqual([
      { level: "info", message: "a", fields: { familyId: "rivera", x: 1 } },
      { level: "warn", message: "b", fields: { familyId: "rivera" } },
      { level: "error", message: "c", fields: { familyId: "rivera" } },
    ]);
  });
});

describe("a frame's family", () => {
  it("sets a frame's folder only if no other family uses it", async () => {
    const w = fakeWorld();
    const rivera = w.addFamily("rivera", {
      ...structuredClone(FAMILY),
      kids: [],
      sharedCalendarIds: [],
    });
    await rivera.services.family.updateSettings({
      timezone: "Europe/Madrid",
      slideshowFolderId: "RiveraFolder01",
    });
    const { device } = await w.home.devices.register({ name: "Kitchen" });
    await expect(
      w.home.devices.updateSettings(device.id, { slideshowFolderId: "RiveraFolder01" }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(w.devices.items.get(device.id)?.settings.slideshowFolderId).toBeNull();
    await w.home.devices.updateSettings(device.id, { slideshowFolderId: "KitchenFolder1" });
    expect(w.claims.owners.get("folder:KitchenFolder1")).toBe("oak");
    // Changing it again frees the old one.
    await w.home.devices.updateSettings(device.id, { slideshowFolderId: null });
    expect(w.claims.owners.has("folder:KitchenFolder1")).toBe(false);
  });

  it("is required to register one", async () => {
    const w = fakeWorld();
    await expect(w.services.credentials.register({ name: "x" })).rejects.toThrow(/needs a family/);
  });

  it("is required to authenticate (records from before families work nowhere)", async () => {
    const w = fakeWorld();
    const { device, token } = await w.home.devices.register({ name: "Frame" });
    const record = w.devices.items.get(device.id);
    if (record) w.devices.items.set(device.id, { ...record, familyId: "" });
    expect(await w.services.credentials.authenticate(token)).toBeNull();
  });
});
