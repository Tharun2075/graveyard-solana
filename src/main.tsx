import { render } from "preact";
import "@fontsource/instrument-serif/latin-400.css";
import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/geist-mono/wght.css";
import "@fontsource/inter/latin-400.css";
import "./tokens.css";
import "./styles.css";
import { App } from "./app.tsx";
import type { Boot } from "./messages.ts";

const root = document.getElementById("app")!;

// First paint comes from one small precomputed file (the pre-declared default run, ~8 KB compressed);
// the engine and its full dataset load later, in a worker.
fetch("/data/view-default.json")
  .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<Boot>; })
  .then((boot) => {
    root.textContent = "";
    render(<App boot={boot} />, root);
    performance.mark("graveyard:first-render");
  })
  .catch((e: Error) => {
    root.innerHTML = "";
    const p = document.createElement("p");
    p.className = "fatal";
    p.textContent = `The result data did not load (${e.message}). Reload the page; if it keeps failing, the CSV is at /data/graveyard.csv.`;
    root.append(p);
  });
