import { expect, test } from "bun:test";
import { SessionRoster } from "./sessionRoster";

function rosterWith(slots: Record<string, string>, observers: string[] = []): SessionRoster {
  const roster = new SessionRoster();
  roster.addSlots(["mt", "ot"]);
  for (const [playerId, participantId] of Object.entries(slots)) roster.slots.set(playerId, participantId);
  for (const observerId of observers) roster.observers.add(observerId);
  return roster;
}

test("a slot claimed after the pull was frozen is not part of that pull", () => {
  const roster = rosterWith({ mt: "alice" });
  roster.freezeForPull();
  roster.slots.set("ot", "bob");

  expect(roster.playerFor("bob")).toBe("ot");
  expect(roster.inPull("bob")).toBe(false);
  roster.freezeForPull();
  expect(roster.pullPlayerFor("bob")).toBe("ot");
});

test("leaving the pull keeps the claimed seat and reports whether anything changed", () => {
  const roster = rosterWith({ mt: "alice" }, ["carol"]);
  roster.freezeForPull();

  expect(roster.leavePull("alice")).toBe(true);
  expect(roster.leavePull("carol")).toBe(true);
  expect(roster.leavePull("alice")).toBe(false);
  expect(roster.playerFor("alice")).toBe("mt");
  expect(roster.pullParticipants()).toEqual([]);
});

test("releasing seats frees the slot and the observer seat", () => {
  const roster = rosterWith({ mt: "alice" }, ["alice"]);
  roster.releaseSeats("alice");
  expect(roster.hasClaimedSlot()).toBe(false);
  expect(roster.observers.size).toBe(0);
});
