// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NumberField, type NumberFieldProps } from "./NumberField.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;
let mounts = 0;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const UNITS = ["px", "%", "ms"] as const;

async function mount(props: Partial<NumberFieldProps> & { value: string }) {
  const onCommit = vi.fn<(value: string) => void>();
  // A key of its own, so a second mount in one test is a fresh field and not a re-render.
  mounts++;
  await act(async () =>
    root.render(
      <NumberField key={mounts} ariaLabel="Size" defaultUnit="px" onCommit={onCommit} {...props} />,
    ),
  );
  const input = container.querySelector("input");
  if (!input) throw new Error("no input");
  return { input, onCommit, unit: () => container.querySelector(".ui-num__unit")?.textContent };
}

/** Types as a person does: focus, replace the text, then the given key or a blur. */
async function type(input: HTMLInputElement, text: string, end: "Enter" | "blur" = "Enter") {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => input.focus());
  await act(async () => {
    setValue?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    if (end === "blur") input.blur();
    else input.dispatchEvent(new KeyboardEvent("keydown", { key: end, bubbles: true }));
  });
}

async function press(input: HTMLInputElement, key: string) {
  await act(async () => input.focus());
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

describe("NumberField beside a unit picker", () => {
  it("shows what an expression comes to in a compact box, and the expression to edit", async () => {
    const value = "var(--space-6, 24px)";
    const { input, onCommit } = await mount({ value, placeholder: "24px", compact: true });
    expect(input.value).toBe("24");
    expect(input.title).toBe(value);
    await act(async () => input.focus());
    expect(input.value).toBe(value);
    await act(async () => input.blur());
    expect(input.value).toBe("24");
    expect(onCommit).not.toHaveBeenCalled();
    expect((await mount({ value, placeholder: "24px" })).input.value).toBe(value);
  });

  it("shows the number alone, and the unit only in the picker", async () => {
    const { input, unit } = await mount({ value: "200ms", units: UNITS });
    expect(input.value).toBe("200");
    expect(unit()).toBe("ms");
  });

  it("keeps showing the number alone while the field has the focus", async () => {
    const { input } = await mount({ value: "50%", units: UNITS });
    await act(async () => input.focus());
    expect(input.value).toBe("50");
  });

  it("shows the unit in the box when there is no picker to say it", async () => {
    const { input } = await mount({ value: "200ms" });
    expect(input.value).toBe("200ms");
  });

  it("shows keywords and functions as they are", async () => {
    expect((await mount({ value: "auto", units: UNITS })).input.value).toBe("auto");
    expect((await mount({ value: "calc(1rem + 2px)", units: UNITS })).input.value).toBe(
      "calc(1rem + 2px)",
    );
  });

  it("drops the unit from the placeholder too, and hints it in the picker", async () => {
    const { input, unit } = await mount({ value: "", placeholder: "16px", units: UNITS });
    expect(input.placeholder).toBe("16");
    expect(unit()).toBe("px");
  });

  it("gives a bare number the unit the picker shows", async () => {
    const { input, onCommit } = await mount({ value: "50%", units: UNITS });
    await type(input, "60");
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("60%");
  });

  it("takes a typed unit over the one shown", async () => {
    const first = await mount({ value: "50%", units: UNITS });
    await type(first.input, "12px");
    expect(first.onCommit).toHaveBeenCalledExactlyOnceWith("12px");
    expect(first.input.value).toBe("12");

    const second = await mount({ value: "12px", units: UNITS });
    await type(second.input, "50%", "blur");
    expect(second.onCommit).toHaveBeenCalledExactlyOnceWith("50%");
  });

  it("gives a bare number the default unit when the value has none to keep", async () => {
    const unset = await mount({ value: "", units: UNITS });
    await type(unset.input, "24");
    expect(unset.onCommit).toHaveBeenCalledExactlyOnceWith("24px");

    const keyword = await mount({ value: "auto", units: UNITS });
    await type(keyword.input, "24");
    expect(keyword.onCommit).toHaveBeenCalledExactlyOnceWith("24px");
  });

  it("does not commit when the same number is typed again or nothing is typed", async () => {
    const { input, onCommit } = await mount({ value: "50%", units: UNITS });
    await type(input, "50");
    await act(async () => input.focus());
    await act(async () => input.blur());
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("steps with the arrow keys in the unit shown", async () => {
    const { input, onCommit } = await mount({ value: "200ms", units: UNITS, step: 10 });
    await press(input, "ArrowUp");
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("210ms");
    expect(input.value).toBe("210");
  });

  it("passes typed keywords through", async () => {
    const { input, onCommit } = await mount({ value: "12px", units: UNITS });
    await type(input, "auto");
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("auto");
  });
});
