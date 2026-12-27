import type * as React from "react";

/** The little Markdown a reply uses, as elements: never as HTML, which would run what it says. */

function inline(text: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) => {
    // biome-ignore-start lint/suspicious/noArrayIndexKey: the parts of one line have no other name
    if (part.startsWith("**") && part.length > 4)
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.length > 2) return <code key={i}>{part.slice(1, -1)}</code>;
    // biome-ignore-end lint/suspicious/noArrayIndexKey: as above
    return part;
  });
}

export function Markdown({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const { ordered, items } = list;
    const rows = items.map((item, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: a list that only grows at its end
      <li key={i}>{inline(item)}</li>
    ));
    blocks.push(
      ordered ? <ol key={blocks.length}>{rows}</ol> : <ul key={blocks.length}>{rows}</ul>,
    );
    list = null;
  };
  for (const line of text.split("\n")) {
    const bullet = /^\s*(?:[-*]|(\d+)\.)\s+(.*)$/.exec(line);
    if (bullet) {
      const ordered = bullet[1] !== undefined;
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push(bullet[2] ?? "");
      continue;
    }
    flush();
    if (line.trim() === "") continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    blocks.push(
      <p key={blocks.length}>
        {heading ? <strong>{inline(heading[1] ?? "")}</strong> : inline(line)}
      </p>,
    );
  }
  flush();
  return <div className="ai-text">{blocks}</div>;
}
