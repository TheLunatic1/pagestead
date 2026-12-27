/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

/**
 * Runs inside the page being looked at, sent there as text: it may use nothing from outside
 * its own body. Finds what can be measured: things that stick out, text that cannot be read,
 * what is missing for search engines and screen readers.
 */
export async function inspectPage(): Promise<{ height: number; issues: string[] }> {
  const MAX_EACH = 6;
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  await Promise.race([document.fonts.ready, wait(3000)]);
  // Pictures further down load when they come near the window.
  for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 20_000); y += 700) {
    scrollTo(0, y);
    await wait(15);
  }
  scrollTo(0, 0);
  await Promise.race([
    Promise.all([...document.images].map((image) => image.decode().catch(() => {}))),
    wait(4000),
  ]);

  const issues: string[] = [];
  const wide = innerWidth;
  const name = (element: Element) => {
    const words = (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    const alt = element.getAttribute("alt") ?? element.getAttribute("src") ?? "";
    return `<${element.localName}>${words || alt ? ` "${words || alt.slice(0, 60)}"` : ""}`;
  };
  const report = (what: string, found: string[]) => {
    if (found.length === 0) return;
    const more = found.length > MAX_EACH ? ` and ${found.length - MAX_EACH} more` : "";
    issues.push(`${what}: ${found.slice(0, MAX_EACH).join("; ")}${more}`);
  };
  const shown = [...document.body.querySelectorAll<HTMLElement>("*")].filter((element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && element.checkVisibility({ checkOpacity: true });
  });

  // ---- What sticks out
  if (document.documentElement.scrollWidth > wide + 1) {
    const clipped = (element: Element) => {
      for (let at = element.parentElement; at && at !== document.body; at = at.parentElement)
        if (getComputedStyle(at).overflowX !== "visible") return true;
      return false;
    };
    const out = shown.filter(
      (element) => element.getBoundingClientRect().right > wide + 1 && !clipped(element),
    );
    const outer = out.filter((element) => !out.includes(element.parentElement as HTMLElement));
    issues.push(
      `The page scrolls sideways (${document.documentElement.scrollWidth}px wide at ${wide}px)`,
    );
    report("Sticks out to the right", outer.map(name));
  }

  // ---- Text
  const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (color: string): number[] => {
    if (!pen) return [0, 0, 0, 0];
    pen.canvas.width = 1;
    pen.canvas.height = 1;
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = pen.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const light = (color: number[]) => {
    const [r = 0, g = 0, b = 0] = color.map((part) => {
      const share = part / 255;
      return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const over = (top: number[], under: number[]) => {
    const share = top[3] ?? 1;
    return [0, 1, 2].map((i) => (top[i] ?? 0) * share + (under[i] ?? 0) * (1 - share));
  };
  /** The color behind an element, or nothing when it is a picture or a gradient. */
  const behind = (element: Element): number[] | undefined => {
    const layers: number[][] = [];
    for (let at: Element | null = element; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.backgroundImage !== "none") return undefined;
      if (style.position === "absolute" || style.position === "fixed") {
        const solid = rgba(style.backgroundColor);
        // What lies under something placed freely is not its parent.
        if (solid[3] !== 1) return undefined;
      }
      const color = rgba(style.backgroundColor);
      if (color[3] === 0) continue;
      layers.push(color);
      if (color[3] === 1) break;
    }
    return layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255]);
  };
  const texts = shown.filter((element) =>
    [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()),
  );
  const pale: string[] = [];
  const tiny: string[] = [];
  const cut: string[] = [];
  for (const element of texts.slice(0, 1500)) {
    const style = getComputedStyle(element);
    const size = Number.parseFloat(style.fontSize);
    if (size < 11) tiny.push(`${name(element)} ${size}px`);
    if (
      style.overflowX === "hidden" &&
      style.textOverflow !== "ellipsis" &&
      element.scrollWidth > element.clientWidth + 2
    )
      cut.push(name(element));
    const ground = behind(element);
    if (!ground || style.backgroundClip === "text") continue;
    const [a, b] = [light(over(rgba(style.color), ground)), light(ground)];
    const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const large = size >= 24 || (size >= 18.6 && Number(style.fontWeight) >= 700);
    if (contrast < (large ? 3 : 4.5)) pale.push(`${name(element)} ${contrast.toFixed(1)}:1`);
  }
  report("Hard to read, too little contrast (4.5:1 is needed, 3:1 for large text)", pale);
  report("Very small text", tiny);
  report("Text is cut off", cut);

  const boxes = texts
    .filter((element) => !texts.some((other) => other !== element && other.contains(element)))
    .slice(0, 400)
    .map((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return { element, box: range.getBoundingClientRect() };
    });
  const crossing: string[] = [];
  for (const [i, a] of boxes.entries())
    for (const b of boxes.slice(i + 1)) {
      const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
      const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      if (across > 4 && down > 6) crossing.push(`${name(a.element)} and ${name(b.element)}`);
    }
  report("Text lies over other text", crossing);

  if (wide < 600)
    report(
      "Hard to hit with a finger (under 24px)",
      shown
        .filter((element) => {
          if (!element.matches("a[href], button, input, select, summary")) return false;
          const box = element.getBoundingClientRect();
          return (
            (box.width < 24 || box.height < 24) && getComputedStyle(element).display !== "inline"
          );
        })
        .map(name),
    );

  // ---- What is missing
  report(
    "Pictures that do not load",
    [...document.images].filter((image) => image.complete && !image.naturalWidth).map(name),
  );
  report(
    'Pictures without an alt text (alt="" for decoration)',
    [...document.images].filter((image) => !image.hasAttribute("alt")).map(name),
  );
  report(
    "Links and buttons without words",
    shown
      .filter(
        (element) =>
          element.matches("a[href], button") &&
          !element.textContent?.trim() &&
          !element.getAttribute("aria-label") &&
          !element.getAttribute("title") &&
          !element.querySelector("img[alt]:not([alt='']), svg title"),
      )
      .map(name),
  );
  report(
    "Form fields without a label",
    [...document.querySelectorAll<HTMLInputElement>("input, select, textarea")]
      .filter(
        (field) =>
          !["hidden", "submit", "button"].includes(field.type) &&
          !field.labels?.length &&
          !field.getAttribute("aria-label") &&
          !field.getAttribute("aria-labelledby") &&
          field.checkVisibility(),
      )
      .map(name),
  );
  report(
    "Links that lead nowhere",
    [...document.querySelectorAll("a")]
      .filter((link) => ["", "#", null].includes(link.getAttribute("href")))
      .map(name),
  );
  const headings = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")];
  const first = headings.filter((heading) => heading.localName === "h1").length;
  if (first !== 1) issues.push(`The page has ${first} h1 headings; it should have one`);
  report(
    "Headings that skip a level",
    headings
      .filter((heading, i) => {
        const before = headings[i - 1];
        return before && Number(heading.localName[1]) > Number(before.localName[1]) + 1;
      })
      .map(name),
  );
  if (!document.title.trim()) issues.push("The page has no title");
  if (!document.querySelector("meta[name='description'][content]:not([content=''])"))
    issues.push("The page has no description for search engines (page.update, meta.description)");

  return { height: Math.ceil(document.documentElement.scrollHeight), issues };
}
