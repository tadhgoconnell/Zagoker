"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * A live face. Muted and inline so it plays on iPhone and iPad without a tap;
 * your own camera is mirrored, the way people expect to see themselves.
 */
export function FaceVideo({ stream, mirrored = false, className }: { stream: MediaStream; mirrored?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => {});
  }, [stream]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      aria-hidden="true"
      className={cn("size-full object-cover", mirrored && "-scale-x-100", className)}
    />
  );
}
