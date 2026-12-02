import { html, type Raw } from "../html";
import { backdropImage, type Light } from "../sky";

/** One painting at a time: no scrolling or gallery full of decoded full-size images. */
export function backgroundsSheet(
  names: readonly string[],
  selected: string,
  light: Light,
  ink: "dark" | "light",
): Raw {
  const at = names.indexOf(selected);
  const title = selected.replace(/\b\w/g, (c) => c.toUpperCase()).replaceAll("-", " ");
  return html`<div class="backgrounds-sheet" data-ink="${ink}" role="dialog" aria-modal="true" aria-label="Background images" data-action="noop">
    ${at >= 0 ? html`<div class="backgrounds-painting" role="img" aria-label="${title}, ${light}" style="background-image:${backdropImage(selected, { from: light, to: light, amount: 0 })}"></div>` : ""}
    <header class="backgrounds-top">
      <div><h2>${at >= 0 ? title : "Background images"}</h2><p>${at >= 0 ? `${at + 1} of ${names.length}` : "Backgrounds are getting ready…"}</p></div>
      <button type="button" class="nav-button header-button" data-action="close-sheet">Back to dashboard</button>
    </header>
    <footer class="backgrounds-controls">
      <button type="button" class="nav-button header-button" data-action="background-step" data-step="-1" aria-label="Previous background"${names.length < 2 ? html` disabled` : ""}>← Previous</button>
      <div class="backgrounds-lights" role="group" aria-label="Time of day">${(["day", "dusk", "night"] as const).map((value) => html`<button type="button" class="nav-button header-button" data-action="background-light" data-light="${value}" aria-pressed="${value === light}">${value[0]?.toUpperCase()}${value.slice(1)}</button>`)}</div>
      <button type="button" class="nav-button header-button" data-action="background-step" data-step="1" aria-label="Next background"${names.length < 2 ? html` disabled` : ""}>Next →</button>
    </footer>
  </div>`;
}
