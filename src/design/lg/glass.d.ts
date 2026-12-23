// Types for the liquid glass kit (glass.js, kept as delivered).
export interface GlassOptions { depth?: number; bezel?: number; blur?: number; ior?: number; zoom?: number; fringe?: number; saturate?: number; radius?: number }
export interface GlassHandle { set(next: GlassOptions): void; appear(ms?: number): void; destroy(): void }
export const canRefract: boolean;
export function glass(el: HTMLElement, options?: GlassOptions): GlassHandle;
export function light(root?: Document | HTMLElement): void;
export function adapt(el: HTMLElement, scroller?: Window | HTMLElement): void;
export function glassSwitch(root: HTMLElement, onChange?: (index: number, item: HTMLButtonElement) => void): { choose(i: number, silent?: boolean): void };
export function backdrop(colors: string[], strength?: number): HTMLDivElement;
export function stripes(on?: boolean): void;
export function glassDoctor(): { ok: boolean; pieces: number; general: string[]; rows: { el: string; problems: string[] }[] };
