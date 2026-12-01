import { describe, expect, it } from "vitest";
import {
  buildAgentContext,
  getClinicAvailability,
  listAddons,
  listChildren,
  listOpenPrograms,
  proposeSelection,
} from "@/lib/chat-agent/catalog";
import type { AppState, Child, Player, Session } from "@/lib/types";

const clinic = (id: string, week: number, over: Partial<Session> = {}): Session => ({
  id,
  programId: "prog-1",
  year: 2027,
  month: 7,
  week,
  status: "trending",
  available: true,
  capacity: 10,
  priceUsd: 300,
  ...over,
});

const child: Child = {
  id: "kid-1",
  parentUserId: "parent-1",
  name: "Mia Private",
  email: "mia.private@example.com",
  grade: "4",
  level: "beginner",
};

const enrolledPlayer: Player = {
  id: "kid-1",
  name: "Mia Private",
  email: "mia.private@example.com",
  grade: "4",
  level: "beginner",
  programIds: ["prog-1"],
  sessionIds: ["clinic-enrolled"],
  parentUserId: "parent-1",
};

const state: AppState = {
  programs: [
    { id: "prog-1", name: "Summer Camp 2027", description: "Six weeks", year: 2027, status: "trending", open: true, startMonth: 7, endMonth: 8, location: "Main Gym" },
    { id: "prog-closed", name: "Fall League", year: 2027, status: "trending", open: false, startMonth: 9, endMonth: 11 },
    { id: "prog-2", name: "Winter Skills", year: 2027, status: "trending", open: true, startMonth: 12, endMonth: 12 },
  ],
  sessions: [
    clinic("clinic-1", 1),
    clinic("clinic-2", 2),
    clinic("clinic-full", 3, { capacity: 2 }),
    clinic("clinic-off", 4, { available: false }),
    clinic("clinic-enrolled", 5),
    clinic("clinic-other-program", 1, { programId: "prog-2" }),
  ],
  players: [enrolledPlayer],
  seatCounts: { "clinic-full": 2 },
};

const ctx = () => buildAgentContext(state, [child]);

describe("buildAgentContext and listChildren", () => {
  it("exposes only ref, grade and level to the model", () => {
    const listed = listChildren(ctx());
    expect(listed).toEqual([{ ref: "child_1", grade: "4", level: "beginner" }]);
    const text = JSON.stringify(listed);
    for (const secret of ["Mia", "private", "kid-1", "parent-1", "@"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("records which clinics a child is already enrolled in", () => {
    expect(ctx().children[0]).toMatchObject({
      ref: "child_1",
      childId: "kid-1",
      enrolledClinicIds: ["clinic-enrolled"],
    });
  });

  it("numbers several children in order", () => {
    const second: Child = { ...child, id: "kid-2", name: "Sam", email: "s@example.com" };
    expect(buildAgentContext(state, [child, second]).children.map((c) => c.ref)).toEqual(["child_1", "child_2"]);
  });
});

describe("listOpenPrograms", () => {
  it("lists only open programs", () => {
    const names = listOpenPrograms(ctx()).map((p) => p.name);
    expect(names).toContain("Summer Camp 2027");
    expect(names).not.toContain("Fall League");
  });
});

describe("getClinicAvailability", () => {
  it("omits unavailable and full clinics and reports spots left", () => {
    const result = getClinicAvailability(ctx(), "prog-1");
    if ("error" in result) throw new Error(result.error);
    const ids = result.map((c) => c.clinicId);
    expect(ids).toEqual(expect.arrayContaining(["clinic-1", "clinic-2"]));
    expect(ids).not.toContain("clinic-full");
    expect(ids).not.toContain("clinic-off");
    expect(result.find((c) => c.clinicId === "clinic-1")).toMatchObject({ priceUsd: 300, spotsLeft: 10 });
  });

  it("errors for an unknown or closed program", () => {
    expect(getClinicAvailability(ctx(), "nope")).toHaveProperty("error");
    expect(getClinicAvailability(ctx(), "prog-closed")).toHaveProperty("error");
  });
});

describe("listAddons", () => {
  it("lists the gear catalog with sizes", () => {
    const addons = listAddons();
    expect(addons.map((a) => a.skuId)).toEqual(["tshirt", "shorts"]);
    expect(addons[0].sizes).toContain("YM");
  });
});

describe("proposeSelection", () => {
  const base = { childRef: "child_1", programId: "prog-1", clinicIds: ["clinic-1", "clinic-2"] };

  it("builds a proposal with the total including add-ons", () => {
    const result = proposeSelection(ctx(), { ...base, addons: [{ skuId: "tshirt", size: "YM", quantity: 1 }] });
    if ("error" in result) throw new Error(result.error);
    expect(result.proposal).toMatchObject({
      childId: "kid-1",
      childRef: "child_1",
      programId: "prog-1",
      programName: "Summer Camp 2027",
      addons: [{ skuId: "tshirt", size: "YM", quantity: 1 }],
      totalUsd: 625, // 2 x $300 + $25 t-shirt
    });
    expect(result.proposal.clinics.map((c) => c.clinicId)).toEqual(["clinic-1", "clinic-2"]);
  });

  it.each([
    ["an unknown child ref", { ...base, childRef: "child_9" }],
    ["a closed program", { ...base, programId: "prog-closed" }],
    ["an unknown program", { ...base, programId: "nope" }],
    ["a clinic from another program", { ...base, clinicIds: ["clinic-other-program"] }],
    ["a full clinic", { ...base, clinicIds: ["clinic-full"] }],
    ["an unavailable clinic", { ...base, clinicIds: ["clinic-off"] }],
    ["a clinic the child is already enrolled in", { ...base, clinicIds: ["clinic-enrolled"] }],
    ["no clinics", { ...base, clinicIds: [] }],
    ["an invented clinic id", { ...base, clinicIds: ["made-up"] }],
    ["a bad add-on", { ...base, addons: [{ skuId: "hoodie", size: "YM", quantity: 1 }] }],
  ])("rejects %s", (_name, input) => {
    expect(proposeSelection(ctx(), input)).toHaveProperty("error");
  });
});
