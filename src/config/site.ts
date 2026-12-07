/**
 * Single source of truth for branding and product-wide constants.
 * Change the brand name here and it updates everywhere.
 */
export const siteConfig = {
  name: "Zagoker",
  /** Two-part wordmark used by the logo: "ZAG" + "OKER". */
  wordmark: { lead: "ZAG", tail: "OKER" },
  tagline: "Texas Hold'em with friends. Free chips, real competition.",
  description:
    "Zagoker is a free online multiplayer Texas Hold'em platform. Create a private room, share the code and play with friends in real time using virtual chips only.",
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
} as const;

/** Game-wide rules that both the server and the UI need to agree on. */
export const gameConfig = {
  /** Virtual chips granted exactly once at registration. */
  startingChips: 10_000,
  /** Free chips claimable once every 24 hours. Must match claim_daily_bonus() in the database. */
  dailyBonus: 1_000,
  minPlayers: 2,
  maxPlayers: 9,
} as const;

export const routes = {
  home: "/",
  /** Guest entry: pick a name and play, no account needed. */
  play: "/play",
  login: "/login",
  register: "/register",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  profile: "/profile",
  lobby: "/lobby",
  practice: "/practice",
  blackjack: "/blackjack",
  roulette: "/roulette",
  leaderboard: "/leaderboard",
  handRankings: "/hand-rankings",
  player: (username: string) => `/players/${encodeURIComponent(username)}`,
} as const;

export const mainNav = [
  { label: "Practice", href: routes.practice },
  { label: "Blackjack", href: routes.blackjack },
  { label: "Roulette", href: routes.roulette },
  { label: "Leaderboard", href: routes.leaderboard },
  { label: "Hand rankings", href: routes.handRankings },
  // A section of the home page: in the footer and the menu, not the top bar.
  { label: "How it works", href: "/#how-it-works", topBar: false },
] as const;
