import type { BuildIndex } from "./types.js";

const GENERATED_FORMAT = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium" });

/**
 * Default content for the bottom sheet: source attribution (CC BY 4.0 + OSM
 * ODbL). This is shown until an address search or map selection replaces it.
 */
export function renderInfoPanel(index: BuildIndex): void {
  const container = document.getElementById("bottom-sheet-content");
  if (!container) return;

  const { sourceCsv, generatedAt, provisional } = index;
  const years = [...new Set(sourceCsv.dataDate.match(/\d{4}(?=-)/g) ?? [])].join("/");
  const link = (url: string, text: string) => `<a href="${url}" rel="noopener" target="_blank">${text}</a>`;
  const provisionalLine = provisional
    ? `Termine ${provisional.year} (vorläufig): ${link(provisional.url, "bonnorange")}<br />`
    : "";

  container.innerHTML = `
    <h2>Quellen</h2>
    <p>
      Termine ${years}: ${link(sourceCsv.url, "bonnorange AöR / opendata.bonn.de")}
      (${link("https://creativecommons.org/licenses/by/4.0/deed.de", "CC BY 4.0")})<br />
      ${provisionalLine}
      Karte: © ${link("https://www.openstreetmap.org/copyright", "OpenStreetMap-Mitwirkende")} (ODbL)<br />
      Stand: ${GENERATED_FORMAT.format(new Date(generatedAt))}
    </p>
  `;
}
