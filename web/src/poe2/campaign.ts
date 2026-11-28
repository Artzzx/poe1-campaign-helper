// PoE2 campaign model + auto-progress matching.
//
// Data: ExileCompass's act files (see data/ATTRIBUTION.md). Progress is a set
// of ticked objective ids; the "current" objective is the first unticked one.
//
// Matching rules (adapted from ExileCompass's campaignEdges.ts, which was
// tuned against a full real campaign log):
//  - Zones are matched by their [SCENE] name (scenes.json).
//  - Hubs/towns only count when they are the very next zone on the route:
//    you go back to town constantly (selling, portals) and that must never
//    skip anything.
//  - Other zones match forward without limit inside the current act, and up
//    to LOOKAHEAD zones into the next act.
//  - If the same zone also appears *behind* you in the act and that is
//    nearer, you went back — do nothing.
//  - NPC dialogue lines (dialogue.json) are forward-only and move you to the
//    objective they belong to (the line fires AT the objective, so it is not
//    ticked itself).

import act1 from "./data/act1.json";
import act2 from "./data/act2.json";
import act3 from "./data/act3.json";
import act4 from "./data/act4.json";
import scenesJson from "./data/scenes.json";
import dialogueJson from "./data/dialogue.json";

export interface Objective {
  id: string;
  text: string;
  optional?: boolean;
  league?: boolean;
  reward?: string;
  notes?: string[];
}

export interface Zone {
  id: string;
  name: string;
  objectives: Objective[];
}

export interface Act {
  number: number;
  name: string;
  enabled?: boolean;
  tips?: { text: string; league?: boolean }[];
  zones: Zone[];
}

// Acts 5–6 arrive with 1.0 (2026-12-11): add their files here when the
// upstream data is filled in.
export const ACTS: Act[] = [act1, act2, act3, act4] as Act[];

const SCENES: Record<string, string> = scenesJson;
const DIALOGUE: Record<string, string[]> = dialogueJson;

export const HUB_SCENES = new Set([
  "Clearfell Encampment",
  "The Ardura Caravan",
  "Ziggurat Encampment",
  "Kingsmarch",
  "The Refuge",
  "Holten",
  "The Khari Bazaar",
  "The Glade",
]);

export const LOOKAHEAD = 10;

export interface FlatZone {
  index: number;
  actIndex: number;
  act: Act;
  zone: Zone;
  scene?: string;
  /** Indexes into `steps` */
  first: number;
  last: number;
}

export interface Step {
  index: number;
  zoneIndex: number;
  objective: Objective;
}

export interface Campaign {
  zones: FlatZone[];
  steps: Step[];
}

/** Flatten the acts. `includeLeague` false drops league-only objectives. */
export function buildCampaign(includeLeague: boolean): Campaign {
  const zones: FlatZone[] = [];
  const steps: Step[] = [];
  ACTS.forEach((act, actIndex) => {
    if (act.enabled === false) return;
    for (const zone of act.zones) {
      const objectives = zone.objectives.filter((o) => includeLeague || !o.league);
      const fz: FlatZone = {
        index: zones.length,
        actIndex,
        act,
        zone,
        scene: SCENES[zone.id]?.trim(),
        first: steps.length,
        last: steps.length + objectives.length - 1,
      };
      zones.push(fz);
      for (const objective of objectives)
        steps.push({ index: steps.length, zoneIndex: fz.index, objective });
    }
  });
  return { zones, steps };
}

/** Zone the player is "at" given the current step (or the last zone). */
export function zoneOfStep(c: Campaign, current: number): number {
  if (current < 0) return c.zones.length - 1;
  return c.steps[current].zoneIndex;
}

/**
 * New zone index for a logged scene, or null to stay put.
 * `from` is the zone of the current step.
 */
export function matchScene(c: Campaign, from: number, rawScene: string): number | null {
  const scene = rawScene.trim();
  const here = c.zones[from];
  if (!here) return null;
  if (here.scene === scene) return null;

  if (HUB_SCENES.has(scene)) {
    for (let i = from + 1; i < c.zones.length; i++) {
      if (!c.zones[i].scene) continue;
      return c.zones[i].scene === scene ? i : null;
    }
    return null;
  }

  let best: number | null = null;
  let bestDist = Infinity;
  let dist = 0;
  for (let i = from + 1; i < c.zones.length; i++) {
    const z = c.zones[i];
    if (!z.scene) continue;
    dist++;
    if (z.actIndex !== here.actIndex && dist > LOOKAHEAD) break;
    if (z.scene === scene) {
      best = i;
      bestDist = dist;
      break;
    }
  }
  if (best === null) return null;

  // Went back to a zone you already passed in this act?
  dist = 0;
  for (let i = from - 1; i >= 0; i--) {
    const z = c.zones[i];
    if (z.actIndex !== here.actIndex) break;
    if (!z.scene) continue;
    dist++;
    if (dist >= bestDist) break;
    if (z.scene === scene) return null;
  }
  return best;
}

export function normalizeDialogue(s: string) {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

interface Anchor {
  stepIndex: number;
  zoneIndex: number;
  speaker: string;
  text: string;
}

export function buildAnchors(c: Campaign): Anchor[] {
  const anchors: Anchor[] = [];
  for (const step of c.steps) {
    for (const line of DIALOGUE[step.objective.id] ?? []) {
      const i = line.indexOf(": ");
      if (i <= 0) continue;
      anchors.push({
        stepIndex: step.index,
        zoneIndex: step.zoneIndex,
        speaker: normalizeDialogue(line.slice(0, i)),
        text: normalizeDialogue(line.slice(i + 2)),
      });
    }
  }
  return anchors;
}

/** Step index an NPC line moves you to (forward only), or null. */
export function matchDialogue(
  c: Campaign,
  anchors: Anchor[],
  current: number,
  speaker: string,
  text: string
): number | null {
  if (current < 0) return null;
  const sp = normalizeDialogue(speaker);
  const tx = normalizeDialogue(text);
  if (!sp || !tx) return null;
  const here = c.zones[c.steps[current].zoneIndex];
  for (const a of anchors) {
    if (a.stepIndex <= current) continue;
    const zone = c.zones[a.zoneIndex];
    if (zone.actIndex !== here.actIndex && a.zoneIndex - here.index > LOOKAHEAD) break;
    if (a.speaker === sp && tx.startsWith(a.text)) return a.stepIndex;
  }
  return null;
}
