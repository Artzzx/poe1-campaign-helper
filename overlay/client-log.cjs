// Tails Path of Exile's Client.txt and emits the area you load into.
//
// Every zone load writes a line like:
//   2026/11/13 12:00:00 123 abc [DEBUG Client 1234] Generating level 2 area "1_1_2" with seed 123
// The quoted value is the internal area id, the same id the route files use
// ({enter|1_1_2}), so we never have to match on zone names (which repeat
// between Act 1-5 and Act 6-10).
//
// PoE2 also needs (verified against ExileCompass, which is tested on a live
// PoE2 client):
//   [INFO Client 1] [SCENE] Set Source [The Grelwood]      zone display name
//   [INFO Client 1] : Marc (Witch) is now level 12          level-up
//   [INFO Client 1] Una: Welcome to the Grelwood...         NPC dialogue
// PoE2 route data is keyed by scene name, and dialogue anchors narrow
// progress down to a single objective inside a zone.
//
// This only READS the log file the game writes for itself — the same
// approach used by established overlays (Awakened PoE Trade, Exile-UI).

const fs = require("node:fs");
const { EventEmitter } = require("node:events");

const AREA_RE = /Generating level (\d+) area "([^"]+)"/;
const SCENE_RE = /\[SCENE\] Set Source \[(.+?)\]/;
const INFO_RE = /\[INFO Client \d+\] (.*)$/;
const LEVEL_UP_RE = /^: (.+?) \(([^)]+)\) is now level (\d+)$/;
const DIALOGUE_RE = /^([^:[]{1,60}): (.+)$/;
const CHAT_SIGIL_RE = /^[&#$%@^]/; // player chat channels — never NPC lines

/** One log line → zero or one event `{ type, ...payload }`. */
function parseLine(line) {
  let m = AREA_RE.exec(line);
  if (m) return { type: "area", areaId: m[2], level: Number(m[1]) };
  m = SCENE_RE.exec(line);
  if (m) return m[1] === "(null)" ? null : { type: "scene", scene: m[1].trim() };
  m = INFO_RE.exec(line);
  if (!m) return null;
  const payload = m[1];
  m = LEVEL_UP_RE.exec(payload);
  if (m) return { type: "level", name: m[1], cls: m[2], level: Number(m[3]) };
  if (CHAT_SIGIL_RE.test(payload)) return null;
  m = DIALOGUE_RE.exec(payload);
  if (m) return { type: "dialogue", speaker: m[1], text: m[2] };
  return null;
}
const POLL_MS = 500;
const HISTORY_BYTES = 512 * 1024; // look back this far for the current zone
const MAX_CHUNK = 1024 * 1024;

class ClientLogWatcher extends EventEmitter {
  constructor() {
    super();
    this.path = null;
    this.position = 0;
    this.partial = "";
    this.timer = null;
    this.reading = false;
  }

  async start(path) {
    this.stop();
    this.path = path;
    this.partial = "";
    try {
      const size = await this.currentSize();
      this.position = size;
      await this.emitLastKnownArea(size);
    } catch (err) {
      this.emit("error", err);
      this.position = 0;
    }
    this.timer = setInterval(() => this.poll(), POLL_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async emitLastKnownArea(size) {
    const start = Math.max(0, size - HISTORY_BYTES);
    const text = await this.readRange(start, size);
    const lines = text.split(/\r?\n/);
    let area = null;
    let scene = null;
    const levels = new Map(); // character name → latest level-up event
    for (let i = lines.length - 1; i >= 0; i--) {
      const ev = parseLine(lines[i]);
      if (!ev) continue;
      if (ev.type === "area" && !area) area = ev;
      if (ev.type === "scene" && !scene) scene = ev;
      if (ev.type === "level" && !levels.has(ev.name)) levels.set(ev.name, ev);
    }
    // Oldest first, so the most recent character ends up "current".
    for (const ev of [...levels.values()].reverse())
      this.emit("level", { ...ev, initial: true });
    if (scene) this.emit("scene", { scene: scene.scene, initial: true });
    if (area) this.emit("area", { areaId: area.areaId, level: area.level, initial: true });
  }

  async poll() {
    if (this.reading || !this.path) return;
    this.reading = true;
    try {
      const size = await this.currentSize();
      if (size < this.position) {
        // File was truncated / recreated (game reinstall, log cleared).
        this.position = 0;
        this.partial = "";
      }
      // If we fell far behind, skip to the tail instead of replaying it all.
      if (size - this.position > MAX_CHUNK) this.position = size - MAX_CHUNK;
      // Read until EOF instead of up to `size`: the size can lag behind what
      // the game has already written (see currentSize).
      const text = await this.readFrom(this.position);
      if (text.length > 0) {
        const lines = (this.partial + text).split(/\r?\n/);
        this.partial = lines.pop() ?? "";
        for (const line of lines) {
          const ev = parseLine(line);
          if (ev) this.emit(ev.type, { ...ev, initial: false });
        }
      }
    } catch (err) {
      // Missing file etc. — keep polling quietly; the game may not be installed yet.
    } finally {
      this.reading = false;
    }
  }

  // Size from an open handle (fstat). A path-based fs.stat on Windows can
  // return the size cached in the directory entry, which NTFS doesn't update
  // while PoE keeps Client.txt open and appends to it: the log then looks
  // frozen at whatever size it had when the game opened it.
  async currentSize() {
    const handle = await fs.promises.open(this.path, "r");
    try {
      return (await handle.stat()).size;
    } finally {
      await handle.close();
    }
  }

  /** Reads from `start` to the real end of the file and advances position. */
  async readFrom(start) {
    const handle = await fs.promises.open(this.path, "r");
    try {
      const chunks = [];
      let position = start;
      for (;;) {
        const buffer = Buffer.alloc(64 * 1024);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
        if (bytesRead === 0) break;
        chunks.push(buffer.subarray(0, bytesRead));
        position += bytesRead;
      }
      this.position = position;
      return Buffer.concat(chunks).toString("utf8");
    } finally {
      await handle.close();
    }
  }

  async readRange(start, end) {
    const length = end - start;
    if (length <= 0) return "";
    const handle = await fs.promises.open(this.path, "r");
    try {
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, start);
      return buffer.toString("utf8");
    } finally {
      await handle.close();
    }
  }
}

/** Common install locations, checked in order. */
function defaultClientLogCandidates(game = "poe1") {
  if (process.platform !== "win32") return [];
  if (game === "poe2") {
    return [
      "C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2",
      "C:\\Program Files\\Grinding Gear Games\\Path of Exile 2",
      "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2",
      "C:\\Program Files\\Steam\\steamapps\\common\\Path of Exile 2",
      "C:\\SteamLibrary\\steamapps\\common\\Path of Exile 2",
      "D:\\SteamLibrary\\steamapps\\common\\Path of Exile 2",
      "C:\\Program Files\\Epic Games\\pathofexile2",
    ].map((r) => `${r}\\logs\\Client.txt`);
  }
  const roots = [
    "C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile",
    "C:\\Program Files\\Grinding Gear Games\\Path of Exile",
    "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile",
    "C:\\Program Files\\Steam\\steamapps\\common\\Path of Exile",
    "C:\\SteamLibrary\\steamapps\\common\\Path of Exile",
    "D:\\SteamLibrary\\steamapps\\common\\Path of Exile",
    "C:\\Program Files\\Epic Games\\pathofexile",
  ];
  return roots.map((r) => `${r}\\logs\\Client.txt`);
}

function findClientLog(game = "poe1") {
  return defaultClientLogCandidates(game).find((p) => fs.existsSync(p)) ?? null;
}

module.exports = { ClientLogWatcher, findClientLog, parseLine, AREA_RE };
