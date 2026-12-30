import { expect, test } from "bun:test";
import { capacitySnapshot, ServerCapacity } from "./serverCapacity";

test("rooms are reserved up to the maximum and freed on release", () => {
  const capacity = new ServerCapacity(1, 10);
  expect(capacity.tryReserveRoom()).toBe(true);
  expect(capacity.tryReserveRoom()).toBe(false);
  expect(capacity.activeRooms).toBe(1);
  capacity.releaseRoom();
  expect(capacity.tryReserveRoom()).toBe(true);
});

test("a client over its IP limit is not counted as connected", () => {
  const capacity = new ServerCapacity(1, 1);
  expect(capacity.tryConnect("a")).toBe(true);
  expect(capacity.tryConnect("a")).toBe(false);
  expect(capacity.tryConnect("b")).toBe(true);
  expect(capacity.connectedClients).toBe(2);
  capacity.disconnect("a");
  expect(capacity.connectedClients).toBe(1);
  expect(capacity.tryConnect("a")).toBe(true);
});

test("instances do not share counts", () => {
  const first = new ServerCapacity(1, 1);
  const second = new ServerCapacity(1, 1);
  first.tryReserveRoom();
  first.tryConnect("a");
  expect(second.activeRooms).toBe(0);
  expect(second.tryConnect("a")).toBe(true);
});

test("capacity snapshot reports availability", () => {
  expect(capacitySnapshot(3, 10)).toEqual({ sessions: 3, maxSessions: 10, availableSessions: 7 });
});

test("capacity snapshot clamps availability at zero", () => {
  expect(capacitySnapshot(12, 10)).toEqual({ sessions: 12, maxSessions: 10, availableSessions: 0 });
});
