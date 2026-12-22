// Built-in style presets bundled with the app.
//
// Each preset is a local image the user can drop onto the canvas as a starting
// point or style reference. The URLs are resolved by Vite at build time
// (relative to the entry), so they work in the dev harness and a published
// bundle alike — no network required.

import bauhaus from "../assets/styles/bauhaus.jpg";
import cyberpunk from "../assets/styles/cyberpunk.jpg";
import gradient from "../assets/styles/gradient.jpg";
import inkwash from "../assets/styles/inkwash.jpg";
import isometric from "../assets/styles/isometric.jpg";
import oil from "../assets/styles/oil.jpg";
import risograph from "../assets/styles/risograph.jpg";
import watercolor from "../assets/styles/watercolor.jpg";

/** Coarse buckets used by the style picker chips. */
export type StyleCategory = "Painting" | "Graphic" | "Digital";

export const STYLE_CATEGORIES: StyleCategory[] = ["Painting", "Graphic", "Digital"];

export interface StylePreset {
  id: string;
  name: string;
  category: StyleCategory;
  /** Bundled asset URL. */
  url: string;
}

export const STYLE_PRESETS: StylePreset[] = [
  { id: "watercolor", name: "Soft Blossom", category: "Painting", url: watercolor },
  { id: "oil", name: "Golden Hour Oil", category: "Painting", url: oil },
  { id: "inkwash", name: "Zen Ink Wash", category: "Painting", url: inkwash },
  { id: "bauhaus", name: "Bauhaus Poster", category: "Graphic", url: bauhaus },
  { id: "risograph", name: "Riso Tropicana", category: "Graphic", url: risograph },
  { id: "cyberpunk", name: "Cyberpunk Neon", category: "Digital", url: cyberpunk },
  { id: "isometric", name: "Cozy Isometric", category: "Digital", url: isometric },
  { id: "gradient", name: "Abstract Flow", category: "Digital", url: gradient },
];
