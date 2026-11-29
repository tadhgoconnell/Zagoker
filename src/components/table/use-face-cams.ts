"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CAMERA_CONSTRAINTS, FaceCamMesh, type CamMessage, type Signaller } from "@/lib/facecam/mesh";
import { apiCall } from "@/lib/game/client";
import { createClient } from "@/lib/supabase/client";

export type FaceCams = {
  /** Whether face cams are available here (seated at a private table, connected). */
  ready: boolean;
  /** The player's own camera, while it is on. */
  local: MediaStream | null;
  /** Other players' faces, by user id. */
  remote: Map<string, MediaStream>;
  cameraOn: boolean;
  toggleCamera: () => Promise<void>;
  /** The viewer chose not to see anyone's face. */
  hidden: boolean;
  setHidden: (hidden: boolean) => void;
};

function cameraError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Camera access is blocked. Allow the camera for this site in your browser settings (on iPad: Settings → Safari → Camera), then try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device.";
  if (name === "NotReadableError") return "The camera is being used by another app.";
  return "The camera could not be started.";
}

/**
 * Face cams for one table: joins the table's private set-up channel on
 * Supabase Realtime (the database lets in only players seated at this
 * private table), then connects directly to the other players' devices.
 */
export function useFaceCams({
  tableId,
  userId,
  enabled,
  onError,
}: {
  tableId: string;
  userId: string;
  enabled: boolean;
  /** Told when the camera cannot start, in words for the player. */
  onError: (message: string) => void;
}): FaceCams {
  const [ready, setReady] = useState(false);
  const [local, setLocal] = useState<MediaStream | null>(null);
  const [remote, setRemote] = useState<Map<string, MediaStream>>(new Map());
  const [hidden, setHidden] = useState(false);
  const mesh = useRef<FaceCamMesh | null>(null);
  const localRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const supabase = createClient();
    const channel = supabase.channel(`cam:${tableId}`, { config: { private: true, broadcast: { self: false } } });
    const handlers = new Set<(m: CamMessage) => void>();
    const signaller: Signaller = {
      send: (message) => void channel.send({ type: "broadcast", event: "cam", payload: message }),
      subscribe: (handler) => {
        handlers.add(handler);
        return () => handlers.delete(handler);
      },
    };
    channel.on("broadcast", { event: "cam" }, ({ payload }) => {
      for (const h of handlers) h(payload as CamMessage);
    });

    void (async () => {
      const ice = await apiCall<{ iceServers: RTCIceServer[] }>(`/api/tables/${tableId}/ice`);
      if (cancelled || !ice.ok) return;
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel.subscribe((status) => {
        if (status !== "SUBSCRIBED" || cancelled || mesh.current) return;
        const m = new FaceCamMesh(userId, signaller, ice.data.iceServers, () => setRemote(m.faces()));
        mesh.current = m;
        m.start();
        const track = localRef.current?.getVideoTracks()[0] ?? null;
        if (track) void m.setTrack(track);
        setReady(true);
      });
    })();

    return () => {
      cancelled = true;
      mesh.current?.stop();
      mesh.current = null;
      // Leaving the seat or the table turns the camera off.
      localRef.current?.getTracks().forEach((t) => t.stop());
      localRef.current = null;
      setLocal(null);
      setReady(false);
      setRemote(new Map());
      void supabase.removeChannel(channel);
    };
  }, [enabled, tableId, userId]);

  const toggleCamera = useCallback(async () => {
    if (localRef.current) {
      localRef.current.getTracks().forEach((t) => t.stop());
      localRef.current = null;
      setLocal(null);
      await mesh.current?.setTrack(null);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS);
      localRef.current = stream;
      setLocal(stream);
      await mesh.current?.setTrack(stream.getVideoTracks()[0] ?? null);
    } catch (e) {
      onError(cameraError(e));
    }
  }, [onError]);

  return { ready, local, remote, cameraOn: local !== null, toggleCamera, hidden, setHidden };
}
