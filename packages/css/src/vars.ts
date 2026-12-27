/**
 * `var(--name)` references inside declaration values. Found by walking the value the way
 * a tokenizer does, so a name inside a string, a comment or a url() is left alone.
 */

interface VarRef {
  name: string;
  /** Where the name (without the dashes) starts and ends in the value. */
  start: number;
  end: number;
}

const NAME_CHAR = /[A-Za-z0-9_-]/;

function scan(value: string): VarRef[] {
  const refs: VarRef[] = [];
  let i = 0;
  const n = value.length;
  while (i < n) {
    const ch = value[i]!;
    if (ch === "\\") i += 2;
    else if (ch === '"' || ch === "'") {
      i++;
      while (i < n && value[i] !== ch) i += value[i] === "\\" ? 2 : 1;
      i++;
    } else if (ch === "/" && value[i + 1] === "*") {
      const end = value.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
    } else if (
      (ch === "u" || ch === "U") &&
      /^url\(\s*[^"'\s]/i.test(value.slice(i, i + 64)) &&
      !NAME_CHAR.test(value[i - 1] ?? "")
    ) {
      while (i < n && value[i] !== ")") i += value[i] === "\\" ? 2 : 1;
      i++;
    } else if (
      (ch === "v" || ch === "V") &&
      value.slice(i, i + 4).toLowerCase() === "var(" &&
      !NAME_CHAR.test(value[i - 1] ?? "")
    ) {
      let at = i + 4;
      while (at < n && /\s/.test(value[at]!)) at++;
      if (value[at] === "-" && value[at + 1] === "-") {
        const start = at + 2;
        let end = start;
        while (end < n && NAME_CHAR.test(value[end]!)) end++;
        let after = end;
        while (after < n && /\s/.test(value[after]!)) after++;
        // Only a whole name counts: `--brand` is not a use of `--bran`.
        if (end > start && (value[after] === ")" || value[after] === ","))
          refs.push({ name: value.slice(start, end), start, end });
        i = end;
      } else i = at;
    } else i++;
  }
  return refs;
}

/** Names of the custom properties a value reads with `var()`, in order, with repeats. */
export function varRefs(value: string): string[] {
  if (!value.includes("--")) return [];
  return scan(value).map((ref) => ref.name);
}

/** True when the value reads `--name` with `var()`. */
export function usesVar(value: string, name: string): boolean {
  return value.includes(name) && varRefs(value).includes(name);
}

/** The value with every `var(--from…)` reading `--to` instead. Everything else is untouched. */
export function renameVar(value: string, from: string, to: string): string {
  if (!value.includes(from)) return value;
  let out = "";
  let at = 0;
  for (const ref of scan(value)) {
    if (ref.name !== from) continue;
    out += value.slice(at, ref.start) + to;
    at = ref.end;
  }
  return out + value.slice(at);
}

/**
 * The value with every `var(--name)` or `var(--name, fallback)` replaced by `replacement`:
 * what a declaration keeps when the token it read is deleted.
 */
export function inlineVar(value: string, name: string, replacement: string): string {
  if (!value.includes(name)) return value;
  let out = "";
  let at = 0;
  for (const ref of scan(value)) {
    if (ref.name !== name || ref.start < at) continue;
    const open = value.lastIndexOf("(", ref.start);
    const from = open - 3;
    // Find the parenthesis that closes this var(), past any nested fallback.
    let depth = 0;
    let end = open;
    for (; end < value.length; end++) {
      const ch = value[end];
      if (ch === "(") depth++;
      else if (ch === ")" && --depth === 0) break;
    }
    if (end >= value.length) continue;
    out += value.slice(at, from) + replacement;
    at = end + 1;
  }
  return out + value.slice(at);
}
