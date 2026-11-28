// Typed access to the API exposed by overlay/preload.cjs.
// When the app runs in a normal browser, `window.overlay` is undefined and
// the overlay view still works as a compact page (just without hotkeys,
// click-through or Client.txt auto-advance).

export type HotkeyAction = "next" | "back" | "toggleLayout";

export interface AreaEvent {
  areaId: string;
  level: number;
  /** true when read from history at startup, not a fresh zone change */
  initial: boolean;
}

export interface SceneEvent {
  scene: string;
  initial: boolean;
}

export interface LevelEvent {
  name: string;
  cls: string;
  level: number;
  initial?: boolean;
}

export interface DialogueEvent {
  speaker: string;
  text: string;
}

export interface OverlayState {
  game: "poe1" | "poe2";
  clickThrough: boolean;
  hotkeys: Record<string, string>;
  hotkeyErrors: string[];
  clientLogPath: string | null;
  lastArea: AreaEvent | null;
  lastScene: SceneEvent | null;
  /** latest level per character, most recently levelled last */
  levels: LevelEvent[];
}

export interface OverlayBridge {
  isElectron: true;
  getState(): Promise<OverlayState>;
  getBounds(): Promise<{ x: number; y: number; width: number; height: number }>;
  setBounds(bounds: {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  }): void;
  setClickThrough(value: boolean): void;
  openGuide(): void;
  hide(): void;
  chooseClientLog(): void;
  onHotkey(cb: (action: HotkeyAction) => void): () => void;
  onArea(cb: (event: AreaEvent) => void): () => void;
  onState(cb: (state: OverlayState) => void): () => void;
  // PoE2
  onScene(cb: (event: SceneEvent) => void): () => void;
  onLevel(cb: (event: LevelEvent) => void): () => void;
  onDialogue(cb: (event: DialogueEvent) => void): () => void;
  listBuilds(): Promise<{ dir: string; files: { name: string; mtime: number }[] }>;
  readBuild(name: string): Promise<string>;
  openBuildFile(): Promise<string | null>;
}

declare global {
  interface Window {
    overlay?: OverlayBridge;
  }
}

export const bridge: OverlayBridge | undefined =
  typeof window !== "undefined" ? window.overlay : undefined;
