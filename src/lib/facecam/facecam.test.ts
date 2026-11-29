import { describe, expect, it } from "vitest";
import { cleanIceServers } from "./ice-servers";
import { parseMessage } from "./mesh";

describe("face cam messages", () => {
  const me = "user-a";

  it("ignores its own messages and junk", () => {
    expect(parseMessage({ type: "hello", from: me, cam: true }, me)).toBeNull();
    expect(parseMessage(null, me)).toBeNull();
    expect(parseMessage("hello", me)).toBeNull();
    expect(parseMessage({ type: "hello" }, me)).toBeNull();
    expect(parseMessage({ type: "explode", from: "b" }, me)).toBeNull();
    expect(parseMessage({ type: "hello", from: "x".repeat(65) }, me)).toBeNull();
  });

  it("answers a hello meant for everyone or for it, not one meant for someone else", () => {
    expect(parseMessage({ type: "hello", from: "b", cam: true }, me)).toEqual({ type: "hello", from: "b", cam: true, reply: false });
    expect(parseMessage({ type: "hello", from: "b", cam: false, to: me }, me)).toMatchObject({ type: "hello", from: "b" });
    expect(parseMessage({ type: "hello", from: "b", cam: false, to: "user-c" }, me)).toBeNull();
  });

  it("takes connection set-up only when addressed to it, and only well formed", () => {
    const offer = { type: "offer", sdp: "v=0..." };
    expect(parseMessage({ type: "sdp", from: "b", to: me, description: offer }, me)).toEqual({
      type: "sdp",
      from: "b",
      to: me,
      description: offer,
    });
    expect(parseMessage({ type: "sdp", from: "b", to: "user-c", description: offer }, me)).toBeNull();
    expect(parseMessage({ type: "sdp", from: "b", to: me, description: { type: "rollback", sdp: "" } }, me)).toBeNull();
    expect(parseMessage({ type: "sdp", from: "b", to: me, description: { type: "offer", sdp: 1 } }, me)).toBeNull();
    expect(parseMessage({ type: "ice", from: "b", to: me, candidate: null }, me)).toMatchObject({ candidate: null });
    expect(parseMessage({ type: "ice", from: "b", to: me, candidate: { candidate: "candidate:1 1 udp ..." } }, me)).not.toBeNull();
    expect(parseMessage({ type: "ice", from: "b", to: me, candidate: "candidate:1" }, me)).toBeNull();
    expect(parseMessage({ type: "ice", from: "b", to: "user-c", candidate: null }, me)).toBeNull();
  });

  it("reads camera on/off strictly", () => {
    expect(parseMessage({ type: "cam", from: "b", on: true }, me)).toEqual({ type: "cam", from: "b", on: true });
    expect(parseMessage({ type: "cam", from: "b", on: "yes" }, me)).toEqual({ type: "cam", from: "b", on: false });
  });
});

describe("relay server list", () => {
  it("keeps STUN and TURN addresses with their credentials, dropping port 53", () => {
    expect(
      cleanIceServers([
        { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] },
        {
          urls: [
            "turn:turn.cloudflare.com:3478?transport=udp",
            "turn:turn.cloudflare.com:53?transport=udp",
            "turns:turn.cloudflare.com:443?transport=tcp",
          ],
          username: "u",
          credential: "c",
        },
      ]),
    ).toEqual([
      { urls: ["stun:stun.cloudflare.com:3478"] },
      { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" },
    ]);
  });

  it("accepts a single server object, and drops anything unusable", () => {
    expect(cleanIceServers({ urls: "turn:t.example:3478", username: "u", credential: "c" })).toEqual([
      { urls: ["turn:t.example:3478"], username: "u", credential: "c" },
    ]);
    expect(cleanIceServers([{ urls: "stun:s.example:53" }, null, 5, { urls: [7] }, { username: "u" }])).toEqual([]);
    expect(cleanIceServers(undefined)).toEqual([]);
  });
});
