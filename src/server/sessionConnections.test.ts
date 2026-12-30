import { expect, test } from "bun:test";
import type { ServerMessage } from "@model/protocol";
import { SessionConnections } from "./sessionConnections";

const message: ServerMessage = { type: "error", message: "hi" };

test("a second socket replaces the first, whose later disconnect is ignored", () => {
  const sent: string[] = [];
  const connections = new SessionConnections(clientId => sent.push(clientId));

  expect(connections.connect("socket-1", "alice")).toEqual({ reconnecting: false });
  expect(connections.connect("socket-2", "alice")).toEqual({ reconnecting: true });
  expect(connections.disconnect("socket-1")).toBeNull();
  connections.sendTo("alice", message);
  expect(sent).toEqual(["socket-2"]);

  expect(connections.disconnect("socket-2")).toBe("alice");
  expect(connections.size).toBe(0);
});

test("a filtered broadcast reaches only the matching participants", () => {
  const broadcasts: string[][] = [];
  const connections = new SessionConnections(() => {}, clientIds => broadcasts.push(clientIds));
  connections.connect("socket-1", "alice");
  connections.connect("socket-2", "bob");

  connections.broadcast(message);
  connections.broadcast(message, participantId => participantId === "bob");
  expect(broadcasts).toEqual([["socket-1", "socket-2"], ["socket-2"]]);
});
