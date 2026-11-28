// PoE2 build import: GGG's official `.build` JSON and Path of Building (PoE2)
// share codes, normalized into one shape the overlay can gate by level.
//
// .build reference: https://www.pathofexile.com/developer/docs/game
// Real-export quirks (from ExileCompass's pob.ts, which handles live exports):
//  - exports use `items`, the docs use `inventory_slots` — accept both
//  - `level_interval` is [from, to]; [1, 100] means "always"
//  - gem ids: Metadata/Items/Gems/SkillGemEarthquake, SupportGemFastForward,
//    SupportGemMartialTempoTwo (→ "II"), SupportOlrothsConviction (no "Gem"),
//    SkillGemAscendancy…, …Player suffix
//  - additional_text carries <tag>{text} markup

import { decodeBase64Url } from "../utility";
import pako from "pako";

export interface BuildGem {
  name: string;
  support: boolean;
  fromLevel: number;
  note?: string;
}

export interface BuildSkill {
  key: string;
  main: BuildGem;
  supports: BuildGem[];
}

export interface BuildGear {
  key: string;
  slot: string;
  name: string;
  unique: boolean;
  fromLevel: number;
  lines: string[];
}

export interface BuildStage {
  id: string;
  title: string;
  skills: BuildSkill[];
}

export interface Build {
  source: "ggg" | "pob";
  name: string;
  author?: string;
  ascendancy?: string;
  description?: string;
  /** PoB: one per skill set (guides often use them per act). GGG: one. */
  stages: BuildStage[];
  activeStage: string;
  gear: BuildGear[];
  /** passive levels (fromLevel per planned node), GGG only */
  passiveLevels: number[];
  notes?: string;
  importedAt: number;
}

// ---------------------------------------------------------------------------
// Helpers

const TIER: Record<string, string> = { Two: "II", Three: "III", Four: "IV", Five: "V" };

export function humanizeGemId(id: string): string {
  const seg = id.split("/").pop() ?? id;
  let core = seg
    .replace(/^(SkillGem|SupportGem|Skill|Support)/, "")
    .replace(/^Ascendancy/, "")
    .replace(/Player$/, "");
  let tier = "";
  const t = core.match(/(Two|Three|Four|Five)$/);
  if (t) {
    tier = ` ${TIER[t[1]]}`;
    core = core.slice(0, -t[1].length);
  }
  const words = core
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim();
  return words ? words + tier : seg;
}

const isSupportId = (id: string) => /^Support/i.test(id.split("/").pop() ?? id);

function stripMarkup(text: string) {
  return text.replace(/<[^>]*>/g, "").replace(/[{}]/g, "").trim();
}

function fromLevelOf(interval: unknown): number {
  if (typeof interval === "number") return Math.max(1, interval);
  if (Array.isArray(interval) && typeof interval[0] === "number")
    return Math.max(1, interval[0]);
  return 1;
}

const asObj = <T extends { id: string }>(v: string | T): T =>
  (typeof v === "string" ? { id: v } : v) as T;

// ---------------------------------------------------------------------------
// GGG .build

interface GggSupport {
  id: string;
  additional_text?: string;
  level_interval?: unknown;
}
interface GggSkill extends GggSupport {
  support_skills?: (string | GggSupport)[];
}
interface GggSlot {
  inventory_id: string;
  unique_name?: string;
  additional_text?: string;
  level_interval?: unknown;
}
interface GggBuild {
  name?: string;
  author?: string;
  description?: string;
  ascendancy?: string;
  passives?: (string | { id: string; level_interval?: unknown })[];
  skills?: (string | GggSkill)[];
  items?: GggSlot[];
  inventory_slots?: GggSlot[];
}

export function parseGggBuild(json: GggBuild): Build {
  const skills: BuildSkill[] = [];
  const seen = new Set<string>();
  for (const raw of json.skills ?? []) {
    const s = asObj<GggSkill>(raw);
    if (!s.id || seen.has(s.id)) continue;
    seen.add(s.id);
    const main: BuildGem = {
      name: humanizeGemId(s.id),
      support: isSupportId(s.id),
      fromLevel: fromLevelOf(s.level_interval),
      note: s.additional_text ? stripMarkup(s.additional_text) : undefined,
    };
    const supports = (s.support_skills ?? []).map((r) => {
      const sp = asObj<GggSupport>(r);
      return {
        name: humanizeGemId(sp.id),
        support: true,
        fromLevel: fromLevelOf(sp.level_interval),
        note: sp.additional_text ? stripMarkup(sp.additional_text) : undefined,
      };
    });
    skills.push({ key: s.id, main, supports });
  }

  const gear: BuildGear[] = [];
  const slots = [...(json.items ?? []), ...(json.inventory_slots ?? [])];
  slots.forEach((slot, i) => {
    const lines = stripMarkup(slot.additional_text ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !/^-+$/.test(l));
    const name = slot.unique_name ?? lines.shift() ?? slot.inventory_id;
    gear.push({
      key: `${slot.inventory_id}-${i}`,
      slot: slot.inventory_id.replace(/1$/, ""),
      name,
      unique: !!slot.unique_name,
      fromLevel: fromLevelOf(slot.level_interval),
      lines,
    });
  });

  const passiveLevels = (json.passives ?? []).map((p) =>
    typeof p === "string" ? 1 : fromLevelOf(p.level_interval)
  );

  return {
    source: "ggg",
    name: json.name || "Imported build",
    author: json.author,
    ascendancy: json.ascendancy,
    description: json.description ? stripMarkup(json.description) : undefined,
    stages: [{ id: "build", title: "Build", skills }],
    activeStage: "build",
    gear,
    passiveLevels,
    importedAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Path of Building (PoE2) share code: base64url(zlib(XML))

async function inflate(code: string): Promise<string> {
  // Same decoding as the PoE1 importer (components/BuildImportForm/pob.ts).
  return new TextDecoder().decode(pako.inflate(decodeBase64Url(code.trim())));
}

export function parsePobXml(xml: string): Build {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror"))
    throw new Error("Not a valid Path of Building export.");
  const buildEl = doc.querySelector("Build");
  const skillsEl = doc.querySelector("Skills");

  const readSkills = (root: Element): BuildSkill[] => {
    const out: BuildSkill[] = [];
    root.querySelectorAll("Skill").forEach((skillEl, i) => {
      if (skillEl.getAttribute("enabled") === "false") return;
      const gems = Array.from(skillEl.querySelectorAll("Gem"))
        .filter((g) => g.getAttribute("enabled") !== "false")
        .map((g) => {
          const id = g.getAttribute("gemId") ?? "";
          const name = g.getAttribute("nameSpec") ?? humanizeGemId(id);
          return {
            name,
            support: id ? isSupportId(id) : /support/i.test(name),
            fromLevel: 1,
          };
        })
        .filter((g) => g.name);
      if (!gems.length) return;
      const mainIdx = gems.findIndex((g) => !g.support);
      const main = gems[mainIdx >= 0 ? mainIdx : 0];
      out.push({
        key: `${main.name}-${i}`,
        main,
        supports: gems.filter((g) => g !== main),
      });
    });
    return out;
  };

  const sets = Array.from(doc.querySelectorAll("SkillSet"));
  const stages: BuildStage[] = sets.length
    ? sets.map((s, i) => ({
        id: s.getAttribute("id") ?? String(i + 1),
        title: s.getAttribute("title") || `Skill set ${i + 1}`,
        skills: readSkills(s),
      }))
    : [{ id: "1", title: "Skills", skills: skillsEl ? readSkills(skillsEl) : [] }];

  const active = skillsEl?.getAttribute("activeSkillSet") ?? stages[0]?.id ?? "1";
  const cls = buildEl?.getAttribute("className") ?? "";
  const asc = buildEl?.getAttribute("ascendClassName") ?? "";

  return {
    source: "pob",
    name: [asc && asc !== "None" ? asc : cls, buildEl?.getAttribute("level") && `Lv ${buildEl.getAttribute("level")}`]
      .filter(Boolean)
      .join(" · ") || "Path of Building import",
    ascendancy: asc && asc !== "None" ? asc : cls || undefined,
    stages,
    activeStage: stages.some((s) => s.id === active) ? active : stages[0]?.id ?? "1",
    gear: [],
    passiveLevels: [],
    notes: doc.querySelector("Notes")?.textContent?.trim() || undefined,
    importedAt: Date.now(),
  };
}

/** Accepts .build JSON text, a raw PoB code, or PoB XML. */
export async function importBuild(input: string): Promise<Build> {
  const text = input.trim();
  if (!text) throw new Error("Nothing to import.");
  if (text.startsWith("{")) {
    try {
      return parseGggBuild(JSON.parse(text));
    } catch (e) {
      throw new Error("That .build file isn't valid JSON.");
    }
  }
  if (text.startsWith("<")) return parsePobXml(text);
  if (/^https?:\/\//.test(text))
    throw new Error(
      "Links aren't supported here: open it in Path of Building 2 and copy the export code instead."
    );
  let xml: string;
  try {
    xml = await inflate(text);
  } catch {
    throw new Error("Couldn't decode that code. Copy the full export code from Path of Building 2.");
  }
  return parsePobXml(xml);
}

// ---------------------------------------------------------------------------
// Persistence

const BUILD_KEY = "poe2-build";

export function loadBuild(): Build | null {
  try {
    const raw = localStorage.getItem(BUILD_KEY);
    return raw ? (JSON.parse(raw) as Build) : null;
  } catch {
    return null;
  }
}

export function saveBuild(build: Build | null) {
  try {
    if (build) localStorage.setItem(BUILD_KEY, JSON.stringify(build));
    else localStorage.removeItem(BUILD_KEY);
  } catch {}
}
