/**
 * Face cams: every player at the table connects directly to every other
 * (a "mesh"), with one video channel each way. Pure browser code, no React,
 * no Supabase: the signaller that carries set-up messages is passed in, so
 * the same code runs over Supabase Realtime on the site and over a local
 * channel in tests.
 *
 * Negotiation follows the WebRTC "perfect negotiation" pattern: of each
 * pair, the player with the smaller id is "polite" and gives way when both
 * offer at once. The other side creates the single video channel. Turning a
 * camera on or off just swaps the track on that channel, so nothing needs
 * renegotiating; a short "cam" message tells the others to show or hide it.
 */

export type CamMessage =
  /** `to`: only that player should answer (reconnecting one failed link). */
  | { type: "hello"; from: string; cam: boolean; reply?: boolean; to?: string }
  | { type: "bye"; from: string }
  | { type: "cam"; from: string; on: boolean }
  | { type: "sdp"; from: string; to: string; description: RTCSessionDescriptionInit }
  | { type: "ice"; from: string; to: string; candidate: RTCIceCandidateInit | null };

export interface Signaller {
  send(message: CamMessage): void;
  /** Returns an unsubscribe function. */
  subscribe(handler: (message: CamMessage) => void): () => void;
}

/** Small and smooth enough to read a face; light on phone data and iPads. */
export const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: "user",
    width: { ideal: 320 },
    height: { ideal: 240 },
    frameRate: { ideal: 15, max: 15 },
  },
};
const MAX_BITRATE = 250_000;

type Peer = {
  id: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  camOn: boolean;
  stream: MediaStream | null;
};

/** Is this a well-formed message from someone else? Payloads come from the network. */
export function parseMessage(raw: unknown, self: string): CamMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.from !== "string" || m.from === self || m.from.length > 64) return null;
  switch (m.type) {
    case "hello":
      if (m.to !== undefined && m.to !== self) return null;
      return { type: "hello", from: m.from, cam: m.cam === true, reply: m.reply === true };
    case "bye":
      return { type: "bye", from: m.from };
    case "cam":
      return { type: "cam", from: m.from, on: m.on === true };
    case "sdp": {
      const d = m.description as Record<string, unknown> | undefined;
      if (m.to !== self || !d || (d.type !== "offer" && d.type !== "answer") || typeof d.sdp !== "string") return null;
      return { type: "sdp", from: m.from, to: self, description: { type: d.type, sdp: d.sdp } };
    }
    case "ice": {
      if (m.to !== self) return null;
      const c = m.candidate as RTCIceCandidateInit | null;
      if (c !== null && (typeof c !== "object" || typeof c.candidate !== "string")) return null;
      return { type: "ice", from: m.from, to: self, candidate: c };
    }
    default:
      return null;
  }
}

export class FaceCamMesh {
  private peers = new Map<string, Peer>();
  private track: MediaStreamTrack | null = null;
  private unsubscribe: (() => void) | null = null;
  private stopped = false;

  constructor(
    private readonly self: string,
    private readonly signaller: Signaller,
    private readonly iceServers: RTCIceServer[],
    /** Called whenever a remote face appears, disappears or changes. */
    private readonly onChange: () => void,
  ) {}

  start() {
    this.unsubscribe = this.signaller.subscribe((raw) => {
      const m = parseMessage(raw, this.self);
      if (m) void this.handle(m).catch((e) => console.warn("Face cam:", e));
    });
    this.signaller.send({ type: "hello", from: this.self, cam: this.track !== null });
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.signaller.send({ type: "bye", from: this.self });
    this.unsubscribe?.();
    for (const p of this.peers.values()) p.pc.close();
    this.peers.clear();
    this.onChange();
  }

  /** Show this camera track to everyone (or null to stop showing). */
  async setTrack(track: MediaStreamTrack | null) {
    this.track = track;
    await Promise.all([...this.peers.values()].map((p) => this.attach(p)));
    this.signaller.send({ type: "cam", from: this.self, on: track !== null });
  }

  /** Live faces of the other players, by player id. */
  faces(): Map<string, MediaStream> {
    const out = new Map<string, MediaStream>();
    for (const p of this.peers.values()) if (p.camOn && p.stream) out.set(p.id, p.stream);
    return out;
  }

  /** Connection state per player, for diagnostics and tests. */
  states(): Record<string, RTCPeerConnectionState> {
    return Object.fromEntries([...this.peers.values()].map((p) => [p.id, p.pc.connectionState]));
  }

  private async handle(m: CamMessage) {
    if (this.stopped) return;
    switch (m.type) {
      case "hello": {
        // A first hello means they (re)joined: any old connection is stale.
        if (!m.reply) this.drop(m.from);
        const peer = this.peer(m.from);
        peer.camOn = m.cam;
        if (!m.reply) this.signaller.send({ type: "hello", from: this.self, cam: this.track !== null, reply: true });
        this.onChange();
        return;
      }
      case "bye": {
        this.drop(m.from);
        return;
      }
      case "cam": {
        this.peer(m.from).camOn = m.on;
        this.onChange();
        return;
      }
      case "sdp": {
        const peer = this.peer(m.from);
        const { pc } = peer;
        const collision = m.description.type === "offer" && (peer.makingOffer || pc.signalingState !== "stable");
        peer.ignoreOffer = !peer.polite && collision;
        if (peer.ignoreOffer) return;
        await pc.setRemoteDescription(m.description);
        if (m.description.type === "offer") {
          await this.attach(peer); // answer with our camera on the same channel
          await pc.setLocalDescription();
          this.signaller.send({ type: "sdp", from: this.self, to: m.from, description: pc.localDescription!.toJSON() });
        }
        return;
      }
      case "ice": {
        const peer = this.peer(m.from);
        try {
          await peer.pc.addIceCandidate(m.candidate ?? undefined);
        } catch (e) {
          if (!peer.ignoreOffer) throw e;
        }
        return;
      }
    }
  }

  /** The connection to a player, created on first contact. */
  private peer(id: string): Peer {
    const existing = this.peers.get(id);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const peer: Peer = { id, pc, polite: this.self < id, makingOffer: false, ignoreOffer: false, camOn: false, stream: null };
    this.peers.set(id, peer);

    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        this.signaller.send({ type: "sdp", from: this.self, to: id, description: pc.localDescription!.toJSON() });
      } catch (e) {
        console.warn("Face cam offer failed:", e);
      } finally {
        peer.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) =>
      this.signaller.send({ type: "ice", from: this.self, to: id, candidate: candidate ? candidate.toJSON() : null });
    pc.ontrack = ({ track }) => {
      peer.stream = new MediaStream([track]);
      this.onChange();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") void this.limitBitrate(peer);
      if (pc.connectionState === "failed") {
        // Start over with just this player. If they are still here, the hello
        // reconnects the two of you; everyone else's connections are untouched.
        this.drop(id);
        if (!this.stopped) this.signaller.send({ type: "hello", from: this.self, cam: this.track !== null, to: id });
      }
    };

    // One side of each pair creates the shared video channel (and so makes
    // the first offer); the other side picks it up from that offer.
    if (!peer.polite) {
      pc.addTransceiver("video", { direction: "sendrecv" });
      void this.attach(peer);
    }
    return peer;
  }

  /** Puts the current camera track (or none) on the pair's video channel. */
  private async attach(peer: Peer) {
    const transceiver = peer.pc.getTransceivers().find((t) => t.receiver.track.kind === "video");
    if (!transceiver) return;
    if (transceiver.direction !== "sendrecv") transceiver.direction = "sendrecv";
    if (transceiver.sender.track !== this.track) await transceiver.sender.replaceTrack(this.track);
    await this.limitBitrate(peer);
  }

  private async limitBitrate(peer: Peer) {
    for (const sender of peer.pc.getSenders()) {
      const params = sender.getParameters();
      if (!params.encodings?.length) continue;
      params.encodings[0].maxBitrate = MAX_BITRATE;
      params.encodings[0].maxFramerate = 15;
      await sender.setParameters(params).catch(() => {});
    }
  }

  private drop(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    peer.pc.close();
    this.peers.delete(id);
    this.onChange();
  }
}
