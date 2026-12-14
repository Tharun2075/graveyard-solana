// Main-thread side of the engine worker. The worker (and the 3 MB dataset it loads) starts only when asked:
// after the page has loaded and gone idle, or on the first control change, whichever comes first.
import type { CustomOpts, CustomResult, GridRow, ViewOpts, ViewResult } from "./model.ts";
import type { ReplayView, WorkerIn, WorkerOut } from "./messages.ts";

type Pending<T> = { resolve: (v: T) => void; reject: (e: Error) => void; onProgress?: (stage: string, done: number, total: number) => void };

export class EngineClient {
  private w: Worker | null = null;
  private seq = 0;
  private views = new Map<number, Pending<ViewResult>>();
  private replays = new Map<number, Pending<ReplayView>>();
  private customs = new Map<number, Pending<CustomResult>>();
  private readyWaiters: (() => void)[] = [];
  ready = false;
  readyMs = 0;
  dataError: string | null = null;
  onState: (() => void) | null = null;

  private grid: GridRow[];
  constructor(grid: GridRow[]) { this.grid = grid; }

  start(): void {
    if (this.w) return;
    this.w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "graveyard-engine" });
    this.w.onmessage = (ev: MessageEvent<WorkerOut>) => this.onMessage(ev.data);
    this.w.onerror = (ev) => { this.dataError = ev.message || "the engine worker failed to start"; this.failAll(this.dataError); };
    this.post({ type: "init", grid: this.grid });
    this.onState?.();
  }

  get started(): boolean { return this.w !== null; }

  whenReady(): Promise<void> {
    if (this.ready) return Promise.resolve();
    this.start();
    return new Promise((r) => this.readyWaiters.push(r));
  }

  view(opts: ViewOpts): Promise<ViewResult> {
    this.start();
    const id = ++this.seq;
    return new Promise((resolve, reject) => { this.views.set(id, { resolve, reject }); this.post({ type: "view", id, opts }); });
  }

  replay(address: string, sample: boolean, onProgress?: Pending<ReplayView>["onProgress"]): Promise<ReplayView> {
    this.start();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.replays.set(id, { resolve, reject, onProgress });
      this.post({ type: "replay", id, address, sample });
    });
  }

  /** "Try your own rule": survivors-only vs with-dead-coins for any inputs. */
  custom(opts: CustomOpts): Promise<CustomResult> {
    this.start();
    const id = ++this.seq;
    return new Promise((resolve, reject) => { this.customs.set(id, { resolve, reject }); this.post({ type: "custom", id, opts }); });
  }

  private post(m: WorkerIn) { this.w?.postMessage(m); }

  private failAll(msg: string) {
    for (const p of [...this.views.values(), ...this.replays.values(), ...this.customs.values()]) p.reject(new Error(msg));
    this.views.clear(); this.replays.clear(); this.customs.clear();
    this.onState?.();
  }

  private onMessage(m: WorkerOut) {
    switch (m.type) {
      case "ready":
        this.ready = true; this.readyMs = m.ms;
        for (const r of this.readyWaiters.splice(0)) r();
        this.onState?.();
        break;
      case "view": this.views.get(m.id)?.resolve(m.view); this.views.delete(m.id); break;
      case "replay-progress": this.replays.get(m.id)?.onProgress?.(m.stage, m.done, m.total); break;
      case "replay": this.replays.get(m.id)?.resolve(m.result); this.replays.delete(m.id); break;
      case "custom": this.customs.get(m.id)?.resolve(m.result); this.customs.delete(m.id); break;
      case "error":
        if (m.scope === "data") { this.dataError = m.message; this.failAll(m.message); break; }
        if (m.id != null) {
          const p = (m.scope === "replay" ? this.replays : m.scope === "custom" ? this.customs : this.views).get(m.id);
          p?.reject(new Error(m.message));
          this.replays.delete(m.id); this.views.delete(m.id); this.customs.delete(m.id);
        }
        break;
    }
  }
}
