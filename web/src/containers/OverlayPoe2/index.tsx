// Path of Exile 2 overlay: campaign objectives for the zone you're in,
// auto-advanced from Client.txt, plus level-gated gems/gear from your build.

import { DialogueEvent, LevelEvent, OverlayState, SceneEvent, bridge } from "../../overlay/bridge";
import {
  Build,
  BuildGear,
  BuildGem,
  BuildSkill,
  importBuild,
  loadBuild,
  saveBuild,
} from "../../poe2/build";
import {
  buildAnchors,
  buildCampaign,
  matchDialogue,
  matchScene,
  zoneOfStep,
} from "../../poe2/campaign";
import { DragHeader, IconButton, ResizeGrip } from "../Overlay";
import base from "../Overlay/styles.module.css";
import styles from "./styles.module.css";
import classNames from "classnames";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FiCheck,
  FiChevronLeft,
  FiChevronRight,
  FiEyeOff,
  FiLayers,
  FiLock,
  FiSettings,
  FiUnlock,
} from "react-icons/fi";

// ---------------------------------------------------------------------------
// Local storage

function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? { ...initial, ...JSON.parse(raw) } : initial;
    } catch {
      return initial;
    }
  });
  const update = useCallback(
    (patch: Partial<T>) =>
      setValue((v) => {
        const next = { ...v, ...patch };
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {}
        return next;
      }),
    [key]
  );
  return [value, update] as const;
}

function useStoredSet(key: string) {
  const [set, setSet] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(key) || "[]"));
    } catch {
      return new Set();
    }
  });
  const replace = useCallback(
    (next: Set<string>) => {
      setSet(next);
      try {
        localStorage.setItem(key, JSON.stringify([...next]));
      } catch {}
    },
    [key]
  );
  return [set, replace] as const;
}

interface Prefs {
  opacity: number;
  fontScale: number;
  autoAdvance: boolean;
  includeLeague: boolean;
  showBuild: boolean;
  character: string; // "" = most recently levelled character
}

const DEFAULT_PREFS: Prefs = {
  opacity: 0.75,
  fontScale: 1,
  autoAdvance: true,
  includeLeague: false, // league quests (e.g. Farrow's runes) go stale every league
  showBuild: true,
  character: "",
};

// ---------------------------------------------------------------------------

export default function OverlayPoe2() {
  const [prefs, setPrefs] = useStored<Prefs>("overlay-poe2-prefs", DEFAULT_PREFS);
  const [done, setDone] = useStoredSet("poe2-progress");
  const [acked, setAcked] = useStoredSet("poe2-build-ack");
  const [build, setBuildState] = useState<Build | null>(loadBuild);
  const [showSettings, setShowSettings] = useState(false);
  const [bridgeState, setBridgeState] = useState<OverlayState | null>(null);
  const [liveScene, setLiveScene] = useState<string | null>(null);
  const [levels, setLevels] = useState<LevelEvent[]>([]);

  const campaign = useMemo(() => buildCampaign(prefs.includeLeague), [prefs.includeLeague]);
  const anchors = useMemo(() => buildAnchors(campaign), [campaign]);
  const current = campaign.steps.findIndex((s) => !done.has(s.objective.id));
  const zoneIndex = zoneOfStep(campaign, current);
  const zone = campaign.zones[zoneIndex];
  const nextZone = campaign.zones[zoneIndex + 1];

  const character = prefs.character
    ? levels.find((l) => l.name === prefs.character)
    : levels[levels.length - 1];
  const level = character?.level ?? null;

  const setBuild = (b: Build | null) => {
    saveBuild(b);
    setBuildState(b);
    setAcked(new Set());
  };

  // --- progress mutations --------------------------------------------------

  const live = useRef({ campaign, anchors, current, done, prefs });
  live.current = { campaign, anchors, current, done, prefs };
  const lastAuto = useRef<{ from: number; to: number } | null>(null);

  const setRange = useCallback(
    (from: number, to: number, value: boolean) => {
      const { campaign, done } = live.current;
      const next = new Set(done);
      for (let i = from; i <= to; i++) {
        const id = campaign.steps[i]?.objective.id;
        if (!id) continue;
        if (value) next.add(id);
        else next.delete(id);
      }
      setDone(next);
    },
    [setDone]
  );

  const next = useCallback(() => {
    lastAuto.current = null;
    const { current } = live.current;
    if (current >= 0) setRange(current, current, true);
  }, [setRange]);

  const back = useCallback(() => {
    const { current, campaign } = live.current;
    const auto = lastAuto.current;
    lastAuto.current = null;
    const end = current === -1 ? campaign.steps.length : current;
    if (auto && auto.to === end - 1) return setRange(auto.from, auto.to, false);
    if (end > 0) setRange(end - 1, end - 1, false);
  }, [setRange]);

  /** Tick everything from the current step up to (not including) `target`. */
  const advanceTo = useCallback(
    (target: number) => {
      const { current } = live.current;
      if (current < 0 || target <= current) return;
      setRange(current, target - 1, true);
      lastAuto.current = { from: current, to: target - 1 };
    },
    [setRange]
  );

  const onScene = useCallback(
    (ev: SceneEvent) => {
      setLiveScene(ev.scene);
      const { campaign, current, prefs } = live.current;
      if (ev.initial || !prefs.autoAdvance || current < 0) return;
      const from = zoneOfStep(campaign, current);
      const z = matchScene(campaign, from, ev.scene);
      if (z !== null && z > from) advanceTo(campaign.zones[z].first);
    },
    [advanceTo]
  );

  const onDialogue = useCallback(
    (ev: DialogueEvent) => {
      const { campaign, anchors, current, prefs } = live.current;
      if (!prefs.autoAdvance) return;
      const s = matchDialogue(campaign, anchors, current, ev.speaker, ev.text);
      if (s !== null) advanceTo(s);
    },
    [advanceTo]
  );

  const onLevel = useCallback((ev: LevelEvent) => {
    setLevels((ls) => [...ls.filter((l) => l.name !== ev.name), ev]);
  }, []);

  useEffect(() => {
    if (!bridge) return;
    bridge.getState().then((s) => {
      setBridgeState(s);
      if (s.lastScene) setLiveScene(s.lastScene.scene);
      setLevels(s.levels ?? []);
    });
    const offs = [
      bridge.onState(setBridgeState),
      bridge.onScene(onScene),
      bridge.onDialogue(onDialogue),
      bridge.onLevel(onLevel),
      bridge.onHotkey((action) => {
        if (action === "next") next();
        if (action === "back") back();
        if (action === "toggleLayout") setPrefs({ showBuild: !live.current.prefs.showBuild });
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [onScene, onDialogue, onLevel, next, back, setPrefs]);

  useEffect(() => {
    document.documentElement.classList.add("overlay-mode");
    return () => document.documentElement.classList.remove("overlay-mode");
  }, []);

  const jumpToZone = (index: number) => {
    lastAuto.current = null;
    const first = campaign.zones[index].first;
    const nextDone = new Set<string>();
    campaign.steps.forEach((s) => {
      if (s.index < first) nextDone.add(s.objective.id);
    });
    setDone(nextDone);
  };

  const toggleStep = (i: number) => {
    lastAuto.current = null;
    setRange(i, i, !done.has(campaign.steps[i].objective.id));
  };

  const locked = bridgeState?.clickThrough ?? false;
  const finished = current === -1;
  const zoneSteps = zone ? campaign.steps.slice(zone.first, zone.last + 1) : [];
  const offRoute = liveScene && zone?.scene && liveScene !== zone.scene;

  return (
    <div
      className={classNames(base.overlay, { [base.locked]: locked })}
      style={{ "--overlay-alpha": prefs.opacity, fontSize: `${prefs.fontScale}em` } as React.CSSProperties}
    >
      <DragHeader>
        <div className={base.title}>
          <span className={base.section}>
            {finished ? "Campaign complete" : `${zone.act.name} · ${zone.zone.name}`}
          </span>
          {level !== null && <span className={base.count}>Lv {level}</span>}
        </div>
        <div className={base.toolbar} data-nodrag>
          <IconButton title="Previous objective" onClick={back}>
            <FiChevronLeft />
          </IconButton>
          <IconButton title="Complete objective" onClick={next}>
            <FiChevronRight />
          </IconButton>
          <IconButton
            title="Toggle build panel"
            active={prefs.showBuild}
            onClick={() => setPrefs({ showBuild: !prefs.showBuild })}
          >
            <FiLayers />
          </IconButton>
          <IconButton title="Settings" active={showSettings} onClick={() => setShowSettings(!showSettings)}>
            <FiSettings />
          </IconButton>
          {bridge && (
            <>
              <IconButton title="Lock (click-through). Unlock with the hotkey." onClick={() => bridge!.setClickThrough(true)}>
                <FiUnlock />
              </IconButton>
              <IconButton title="Hide overlay" onClick={() => bridge!.hide()}>
                <FiEyeOff />
              </IconButton>
            </>
          )}
        </div>
        {locked && (
          <span className={base.lockBadge} title="Click-through on">
            <FiLock />
          </span>
        )}
      </DragHeader>

      <div className={styles.scroll}>
        {showSettings && (
          <Settings
            prefs={prefs}
            setPrefs={setPrefs}
            bridgeState={bridgeState}
            levels={levels}
            campaign={campaign}
            zoneIndex={zoneIndex}
            onJump={jumpToZone}
            onReset={() => setDone(new Set())}
            build={build}
            setBuild={setBuild}
            liveScene={liveScene}
          />
        )}

        {offRoute && <div className={styles.where}>You're in: {liveScene}</div>}

        {finished ? (
          <p className={styles.empty}>Acts 1–4 complete. Acts 5–6 arrive with 1.0.</p>
        ) : (
          <ol className={styles.objectives}>
            {zoneSteps.map((s) => {
              const isDone = done.has(s.objective.id);
              const isCurrent = s.index === current;
              const o = s.objective;
              return (
                <li
                  key={o.id}
                  className={classNames(styles.objective, {
                    [styles.done]: isDone,
                    [styles.current]: isCurrent,
                  })}
                  onClick={() => toggleStep(s.index)}
                >
                  <span className={styles.check}>{isDone ? <FiCheck /> : null}</span>
                  <div className={styles.body}>
                    <div>
                      {o.text}
                      {o.optional && <span className={styles.tag}>optional</span>}
                      {o.league && <span className={styles.tag}>league</span>}
                    </div>
                    {o.reward && <div className={styles.reward}>{o.reward}</div>}
                    {isCurrent && o.notes?.map((n, i) => (
                      <div key={i} className={styles.note}>
                        {n}
                      </div>
                    ))}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {!finished && nextZone && (
          <div className={styles.nextZone}>
            Next: {nextZone.zone.name}
            {nextZone.actIndex !== zone.actIndex && ` (${nextZone.act.name})`}
          </div>
        )}

        {prefs.showBuild && build && (
          <BuildPanel
            build={build}
            level={level}
            acked={acked}
            setAcked={setAcked}
            onStage={(id) => setBuild({ ...build, activeStage: id })}
          />
        )}
        {prefs.showBuild && !build && (
          <p className={styles.empty}>No build loaded. Gear icon → Build.</p>
        )}
      </div>

      {bridge && <ResizeGrip />}
    </div>
  );
}

// ---------------------------------------------------------------------------

const gemKey = (skill: BuildSkill, gem: BuildGem) => `${skill.key}|${gem.name}`;

function BuildPanel({
  build,
  level,
  acked,
  setAcked,
  onStage,
}: {
  build: Build;
  level: number | null;
  acked: Set<string>;
  setAcked: (s: Set<string>) => void;
  onStage: (id: string) => void;
}) {
  const lvl = level ?? Infinity;
  const stage = build.stages.find((s) => s.id === build.activeStage) ?? build.stages[0];
  const skills = (stage?.skills ?? []).filter((s) => s.main.fromLevel <= lvl);

  const upcoming: { level: number; label: string; key: string }[] = [];
  if (level !== null) {
    for (const s of stage?.skills ?? []) {
      if (s.main.fromLevel > lvl)
        upcoming.push({ level: s.main.fromLevel, label: s.main.name, key: s.key });
      for (const sp of s.supports)
        if (sp.fromLevel > lvl && s.main.fromLevel <= sp.fromLevel)
          upcoming.push({ level: sp.fromLevel, label: `${sp.name} → ${s.main.name}`, key: gemKey(s, sp) });
    }
    for (const g of build.gear)
      if (g.fromLevel > lvl) upcoming.push({ level: g.fromLevel, label: `${g.slot}: ${g.name}`, key: g.key });
    upcoming.sort((a, b) => a.level - b.level);
  }
  const gear = build.gear.filter((g) => g.fromLevel <= lvl);
  const passivesNow = build.passiveLevels.filter((l) => l <= lvl).length;

  const ackSkill = (s: BuildSkill) => {
    const next = new Set(acked);
    [s.main, ...s.supports].filter((g) => g.fromLevel <= lvl).forEach((g) => next.add(gemKey(s, g)));
    setAcked(next);
  };

  return (
    <div className={styles.build}>
      <div className={styles.buildHeader}>
        <span className={styles.buildName} title={build.description}>
          {build.name}
        </span>
        {build.stages.length > 1 && (
          <select
            className={styles.select}
            value={stage?.id}
            onChange={(e) => onStage(e.target.value)}
            data-nodrag
          >
            {build.stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        )}
      </div>

      {skills.map((s) => {
        const gems = [s.main, ...s.supports.filter((g) => g.fromLevel <= lvl)];
        const fresh = gems.some((g) => !acked.has(gemKey(s, g)));
        return (
          <div
            key={s.key}
            className={classNames(styles.skill, { [styles.fresh]: fresh && level !== null })}
            onClick={() => ackSkill(s)}
            title={fresh ? "Click when socketed" : undefined}
          >
            <span className={styles.gemMain}>{s.main.name}</span>
            {gems.length > 1 && (
              <span className={styles.gemSupports}>
                {" "}
                +{" "}
                {gems
                  .slice(1)
                  .map((g) => g.name)
                  .join(", ")}
              </span>
            )}
            {s.main.note && <div className={styles.note}>{s.main.note}</div>}
          </div>
        );
      })}
      {skills.length === 0 && <p className={styles.empty}>No gems for this level yet.</p>}

      {gear.length > 0 && (
        <div className={styles.gear}>
          {gear.map((g: BuildGear) => (
            <div key={g.key} title={g.lines.join("\n")}>
              <span className={styles.slot}>{g.slot}</span>{" "}
              <span className={g.unique ? styles.unique : undefined}>{g.name}</span>
            </div>
          ))}
        </div>
      )}

      {build.passiveLevels.length > 0 && level !== null && (
        <div className={styles.muted}>
          Passives planned by Lv {level}: {passivesNow}/{build.passiveLevels.length}
        </div>
      )}

      {upcoming.length > 0 && (
        <div className={styles.upcoming}>
          {upcoming.slice(0, 4).map((u) => (
            <div key={u.key}>
              <span className={styles.lv}>Lv {u.level}</span> {u.label}
            </div>
          ))}
        </div>
      )}
      {level === null && (
        <div className={styles.muted}>Level unknown until your next level-up: showing everything.</div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function Settings({
  prefs,
  setPrefs,
  bridgeState,
  levels,
  campaign,
  zoneIndex,
  onJump,
  onReset,
  build,
  setBuild,
  liveScene,
}: {
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  bridgeState: OverlayState | null;
  levels: LevelEvent[];
  campaign: ReturnType<typeof buildCampaign>;
  zoneIndex: number;
  onJump: (index: number) => void;
  onReset: () => void;
  build: Build | null;
  setBuild: (b: Build | null) => void;
  liveScene: string | null;
}) {
  const [files, setFiles] = useState<{ name: string; mtime: number }[] | null>(null);
  const [paste, setPaste] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const refresh = () => bridge?.listBuilds().then((r) => setFiles(r.files));
  useEffect(() => {
    refresh();
  }, []);

  const tryImport = async (text: string | null) => {
    if (!text) return;
    setError(null);
    try {
      setBuild(await importBuild(text));
      setPaste("");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className={base.settings} data-nodrag>
      <label>
        Background
        <input type="range" min={0.2} max={1} step={0.05} value={prefs.opacity}
          onChange={(e) => setPrefs({ opacity: Number(e.target.value) })} />
      </label>
      <label>
        Text size
        <input type="range" min={0.8} max={1.6} step={0.05} value={prefs.fontScale}
          onChange={(e) => setPrefs({ fontScale: Number(e.target.value) })} />
      </label>
      <label>
        <input type="checkbox" checked={prefs.autoAdvance}
          onChange={(e) => setPrefs({ autoAdvance: e.target.checked })} />
        Auto-advance from Client.txt
      </label>
      <label>
        <input type="checkbox" checked={prefs.includeLeague}
          onChange={(e) => setPrefs({ includeLeague: e.target.checked })} />
        Show league-mechanic objectives
      </label>

      <label>
        Zone
        <select className={styles.select} value={zoneIndex} onChange={(e) => onJump(Number(e.target.value))}>
          {campaign.zones.map((z) => (
            <option key={z.zone.id} value={z.index}>
              {z.act.name} · {z.zone.name}
            </option>
          ))}
        </select>
      </label>

      {levels.length > 0 && (
        <label>
          Character
          <select className={styles.select} value={prefs.character}
            onChange={(e) => setPrefs({ character: e.target.value })}>
            <option value="">Latest levelled</option>
            {levels.map((l) => (
              <option key={l.name} value={l.name}>
                {l.name} ({l.cls} {l.level})
              </option>
            ))}
          </select>
        </label>
      )}

      <div className={styles.section}>Build</div>
      {build && (
        <div className={base.settingsRow}>
          <span className={base.muted}>
            {build.name} ({build.source === "ggg" ? ".build" : "PoB"})
          </span>
          <button className={base.textButton} onClick={() => setBuild(null)}>
            Remove
          </button>
        </div>
      )}
      {bridge && (
        <>
          <div className={base.settingsRow}>
            <span className={base.muted}>BuildPlanner folder</span>
            <span>
              <button className={base.textButton} onClick={refresh}>Refresh</button>{" "}
              <button className={base.textButton} onClick={async () => tryImport(await bridge!.openBuildFile())}>
                Open…
              </button>
            </span>
          </div>
          {files?.length === 0 && <div className={base.muted}>No .build files there yet.</div>}
          {files?.slice(0, 6).map((f) => (
            <button key={f.name} className={styles.fileButton}
              onClick={async () => tryImport(await bridge!.readBuild(f.name))}>
              {f.name.replace(/\.build$/i, "")}
            </button>
          ))}
        </>
      )}
      <textarea
        className={styles.paste}
        placeholder="…or paste a Path of Building 2 code / .build JSON"
        value={paste}
        onChange={(e) => setPaste(e.target.value)}
        rows={2}
      />
      {paste && (
        <button className={base.textButton} onClick={() => tryImport(paste)}>
          Import
        </button>
      )}
      {error && <div className={base.error}>{error}</div>}

      <div className={styles.section}>Game log</div>
      {bridge && (
        <div className={base.settingsRow}>
          <span className={base.muted}>
            Client.txt: {bridgeState?.clientLogPath ? (liveScene ? "connected" : "watching…") : "not found"}
          </span>
          <button className={base.textButton} onClick={() => bridge!.chooseClientLog()}>
            Choose…
          </button>
        </div>
      )}
      {bridgeState && (
        <div className={base.hotkeys}>
          {Object.entries(bridgeState.hotkeys).map(([action, key]) => (
            <div key={action}>
              <kbd>{key}</kbd> {HOTKEY_LABELS[action] ?? action}
            </div>
          ))}
          {bridgeState.hotkeyErrors.map((err) => (
            <div key={err} className={base.error}>
              {err}
            </div>
          ))}
        </div>
      )}
      <button
        className={base.textButton}
        onClick={() => {
          if (confirmReset) {
            onReset();
            setConfirmReset(false);
          } else setConfirmReset(true);
        }}
      >
        {confirmReset ? "Click again to reset all progress" : "Reset progress"}
      </button>
    </div>
  );
}

const HOTKEY_LABELS: Record<string, string> = {
  next: "complete objective",
  back: "previous objective",
  toggleLayout: "toggle build panel",
  toggleClickThrough: "lock / unlock",
  toggleVisible: "show / hide",
};
