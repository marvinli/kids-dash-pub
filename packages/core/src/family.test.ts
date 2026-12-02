import { describe, expect, it } from "vitest";
import { Settings, SleepWindow, todayColumns } from "./family";

describe("SleepWindow", () => {
  it("accepts overnight and same-day windows but not empty ones", () => {
    expect(SleepWindow.safeParse({ start: "20:00", end: "06:00" }).success).toBe(true);
    expect(SleepWindow.safeParse({ start: "13:00", end: "14:30" }).success).toBe(true);
    expect(SleepWindow.safeParse({ start: "20:00", end: "20:00" }).success).toBe(false);
    expect(SleepWindow.safeParse({ start: "8pm", end: "06:00" }).success).toBe(false);
  });

  it("defaults to no sleep in settings", () => {
    expect(Settings.parse({ timezone: "UTC" }).sleep).toBeNull();
  });
});

describe("slideshowFolderId", () => {
  it("accepts Drive folder ids and defaults to none", () => {
    expect(Settings.parse({ timezone: "UTC" }).slideshowFolderId).toBeNull();
    const id = "1AbC-d_EfGhIjKlMnOpQrStUv";
    expect(Settings.parse({ timezone: "UTC", slideshowFolderId: id }).slideshowFolderId).toBe(id);
    expect(
      Settings.safeParse({ timezone: "UTC", slideshowFolderId: "../etc/passwd" }).success,
    ).toBe(false);
  });
});

describe("today's columns", () => {
  const kids = [
    { id: "ava", name: "Ava", color: "blue" },
    { id: "leo", name: "Leo", color: "green" },
  ];

  it("defaults to every kid, in order", () => {
    const settings = Settings.parse({ timezone: "UTC", kids });
    expect(settings.today).toBeNull();
    expect(todayColumns(settings)).toEqual([
      { kind: "kid", kidId: "ava" },
      { kind: "kid", kidId: "leo" },
    ]);
  });

  it("can show one kid and a camera, and drops kids that are gone", () => {
    const today = [
      { kind: "kid", kidId: "ava" },
      { kind: "camera", title: " Front door " },
      { kind: "kid", kidId: "gone" },
    ];
    const settings = Settings.parse({ timezone: "UTC", kids, today });
    expect(todayColumns(settings)).toEqual([
      { kind: "kid", kidId: "ava" },
      { kind: "camera", title: "Front door" },
    ]);
  });

  it("allows one to three columns, and titled cameras only", () => {
    const camera = { kind: "camera", title: "Yard" };
    expect(Settings.safeParse({ timezone: "UTC", today: [] }).success).toBe(false);
    expect(Settings.safeParse({ timezone: "UTC", today: Array(4).fill(camera) }).success).toBe(
      false,
    );
    expect(
      Settings.safeParse({ timezone: "UTC", today: [{ kind: "camera", title: "" }] }).success,
    ).toBe(false);
    expect(Settings.safeParse({ timezone: "UTC", today: [{ kind: "clock" }] }).success).toBe(false);
  });
});
