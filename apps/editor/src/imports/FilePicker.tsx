import { Button } from "@pagestead/ui";
import { FileUp } from "lucide-react";
import { useRef } from "react";

export function FilePicker({
  label,
  accept,
  onPick,
  disabled,
  testId,
}: {
  label: string;
  accept: string;
  onPick(file: File): void;
  disabled?: boolean;
  testId: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button disabled={disabled} onClick={() => input.current?.click()} data-testid={testId}>
        <FileUp size={13} /> {label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        data-testid={`${testId}-input`}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onPick(file);
        }}
      />
    </>
  );
}
