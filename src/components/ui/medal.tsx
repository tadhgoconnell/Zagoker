"use client";

import { createContext, useContext } from "react";
import { cn } from "@/lib/utils";

const MedalistsContext = createContext<readonly string[]>([]);

/** Makes the current top three (lowercased usernames, gold first) known to every avatar. */
export function MedalsProvider({ medalists, children }: { medalists: readonly string[]; children: React.ReactNode }) {
  return <MedalistsContext.Provider value={medalists}>{children}</MedalistsContext.Provider>;
}

/** Flat facets, lit from the upper left like the crown: [light, mid, dark]. */
const METALS = [
  { name: "Gold", place: "most chips", face: ["#f7d978", "#f2c94c", "#c8961f"] },
  { name: "Silver", place: "2nd most chips", face: ["#f1f3f1", "#c9cfcb", "#8f9894"] },
  { name: "Bronze", place: "3rd most chips", face: ["#e8a66b", "#c8843d", "#8d5726"] },
] as const;

/**
 * A gold, silver or bronze medal worn on the picture of the top three players
 * by chips, like the crown. Nothing for everyone else.
 */
export function MedalBadge({ username, className }: { username: string; className?: string }) {
  const place = useContext(MedalistsContext).indexOf(username.toLowerCase());
  if (place < 0 || place > 2) return null;
  const { name, place: what, face } = METALS[place];
  const [light, mid, dark] = face;
  return (
    <span
      role="img"
      aria-label={`${name} medal: ${what}`}
      title={`${name} medal: ${what}`}
      data-medal={place + 1}
      className={cn("absolute -right-[20%] -bottom-[16%] w-[60%] drop-shadow-[0_1px_1px_rgb(0_0_0/0.7)]", className)}
    >
      <svg viewBox="0 0 20 24" className="block w-full" aria-hidden="true">
        {/* Ribbon in the house greens, outlined so it shows on green pictures. */}
        <polygon points="5,0 15,0 13,9 7,9" fill="#0a0c0b" stroke="#0a0c0b" strokeWidth="1.6" strokeLinejoin="round" />
        <polygon points="5,0 10,0 12,9 7,9" fill="#5ded51" />
        <polygon points="10,0 15,0 13,9 8,9" fill="#23731d" />
        {/* The medal: an octagon cut into flat facets, with a dark rim. */}
        <polygon points="7,8 13,8 17,12 17,17 13,21 7,21 3,17 3,12" fill={mid} stroke="#0a0c0b" strokeWidth="1.6" strokeLinejoin="round" />
        <polygon points="7,8 13,8 10,14.5" fill={light} />
        <polygon points="3,12 7,8 10,14.5 3,17" fill={light} />
        <polygon points="17,12 17,17 10,14.5 13,8" fill={mid} />
        <polygon points="3,17 7,21 13,21 10,14.5" fill={dark} />
        <polygon points="13,21 17,17 10,14.5" fill={dark} />
        <polygon points="10,11.5 12.6,14.5 10,17.5 7.4,14.5" fill={light} stroke={dark} strokeWidth="0.5" />
      </svg>
    </span>
  );
}
