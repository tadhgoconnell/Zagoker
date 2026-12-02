import type { AvatarKey } from "@/config/avatars";

/** A bot's picture, by personality (the same set as practice). */
const AVATARS: Record<string, AvatarKey> = {
  shark: "gem",
  maniac: "flame",
  rock: "diamond",
  station: "heart",
  trapper: "star",
  bluffer: "bolt",
  gambler: "rocket",
  grinder: "crown",
};

export const botAvatar = (style: string | null | undefined): AvatarKey => AVATARS[style ?? ""] ?? "bolt";
