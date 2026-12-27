import { useEffect, useState } from "react";

/** A text of any length; what was written counts once the field is left. */
export function Field(props: {
  label: string;
  value: string;
  onCommit(value: string): void;
  lang?: string;
  "data-testid"?: string;
}) {
  const { label, value, onCommit, lang } = props;
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <textarea
      className="ui-input lang-field"
      aria-label={label}
      lang={lang}
      dir="auto"
      rows={1}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
      data-testid={props["data-testid"]}
    />
  );
}
