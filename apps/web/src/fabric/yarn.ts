export type Rgb = readonly [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as unknown as Rgb;

export const WOOL = {
  ground: "#dfe8ec",
  sky: "#6fb1de",
  marigold: "#e99a1c",
  lilac: "#a58ad6",
  fern: "#5c9e5f",
  rose: "#e2557b",
  spruce: "#1f5a51",
  clay: "#c9714a",
} as const;
export type Wool = keyof typeof WOOL;
export const yarn = (name: Wool): Rgb => rgb(WOOL[name]);

/** Which wool each app is knitted in. The same everywhere: fabric, lists and dots. */
export const APP_WOOL: Record<string, Wool> = {
  calendar: "sky",
  mail: "clay",
  files: "marigold",
  github: "fern",
  chat: "lilac",
  slack: "lilac",
  pay: "rose",
  paypal: "rose",
  gcal: "sky",
  gmail: "clay",
  gdrive: "marigold",
  food: "rose",
  takeback: "spruce",
};
export const woolOf = (app: string): Wool => APP_WOOL[app] ?? "spruce";
