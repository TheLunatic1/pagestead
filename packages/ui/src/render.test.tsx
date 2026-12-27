import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Button,
  ColorField,
  ContextMenu,
  Field,
  IconButton,
  Input,
  Kbd,
  Menu,
  NumberField,
  Popover,
  Segmented,
  Select,
  Tabs,
  Tooltip,
  TooltipProvider,
} from "./index.ts";

// Server rendering needs no DOM, so it checks the markup contract (roles, names, test ids)
// and that every Base UI part is assembled in a way the library accepts.
const noop = () => {};

describe("markup", () => {
  it("renders buttons with their state", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Button variant="primary" size="sm" active className="extra">
          Publish
        </Button>
        <IconButton label="Undo" shortcut="Ctrl+Z" active={false}>
          <svg />
        </IconButton>
      </TooltipProvider>,
    );
    expect(html).toContain('class="ui-btn ui-btn--primary ui-btn--sm extra"');
    expect(html).toContain('data-active="true"');
    expect(html).toContain('aria-label="Undo"');
    expect(html).toContain('aria-pressed="false"');
  });

  it("puts the name and test id on the input elements", () => {
    const html = renderToStaticMarkup(
      <>
        <Input value="hello" aria-label="Name" mono invalid prefix="#" />
        <NumberField
          value=""
          placeholder="auto"
          ariaLabel="Width"
          data-testid="width"
          label="W"
          units={["px", "%"]}
          defaultUnit="px"
          onCommit={noop}
        />
        <ColorField value="#ff7500" ariaLabel="Fill" data-testid="fill" onCommit={noop} />
      </>,
    );
    expect(html).toMatch(/<input[^>]*aria-label="Name"[^>]*value="hello"/);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toMatch(/<input[^>]*aria-label="Width"[^>]*data-testid="width"/);
    expect(html).toContain('aria-label="Width unit"');
    expect(html).toMatch(/<input[^>]*aria-label="Fill"[^>]*data-testid="fill"[^>]*value="#ff7500"/);
    expect(html).toContain("background:#ff7500");
  });

  it("shows the label, the raw value or the placeholder in a select", () => {
    const options = [
      { value: "flex", label: "Flex" },
      { value: "grid", label: "Grid" },
    ];
    const render = (value: string) =>
      renderToStaticMarkup(
        <Select
          value={value}
          onChange={noop}
          options={options}
          placeholder="Display"
          ariaLabel="Display"
          data-testid="display"
        />,
      );
    expect(render("grid")).toContain(">Grid<");
    expect(render("inline-flex")).toContain(">inline-flex<");
    expect(render("")).toContain(">Display<");
    expect(render("grid")).toContain('data-testid="display"');
  });

  it("gives segmented controls and tabs one tab stop on the selected option", () => {
    const html = renderToStaticMarkup(
      <>
        <Segmented
          ariaLabel="Align"
          value="center"
          onChange={noop}
          options={[
            { value: "left", label: "Left", icon: <svg /> },
            { value: "center", label: "Center", icon: <svg /> },
          ]}
        />
        <Tabs
          value="style"
          onChange={noop}
          items={[
            { value: "style", label: "Style" },
            { value: "settings", label: "Settings" },
          ]}
        />
      </>,
    );
    expect(html).toContain('role="radiogroup" aria-label="Align"');
    expect(html).toMatch(/role="radio" aria-checked="true" aria-label="Center" tabindex="0"/);
    expect(html).toMatch(/role="radio" aria-checked="false" aria-label="Left" tabindex="-1"/);
    expect(html).toMatch(/role="tab" aria-selected="true" tabindex="0"/);
    expect(html).toMatch(/role="tab" aria-selected="false" tabindex="-1"/);
  });

  it("renders triggers for the popups and nothing for a closed context menu", () => {
    const html = renderToStaticMarkup(
      <>
        <Menu
          trigger={<Button>More</Button>}
          items={[
            { type: "label", label: "Layer" },
            { id: "duplicate", label: "Duplicate", shortcut: "Ctrl+D", onSelect: noop },
            { type: "separator" },
            { id: "delete", label: "Delete", danger: true, onSelect: noop },
          ]}
        />
        <Popover trigger={<Button>Open</Button>}>content</Popover>
        <Tooltip content="Hint">
          <Button>Hover</Button>
        </Tooltip>
        <Field label="Gap" hint="Space between items">
          <Kbd>G</Kbd>
        </Field>
        <ContextMenu open={false} x={0} y={0} items={[]} onClose={noop} />
      </>,
    );
    expect(html).toContain(">More</button>");
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain(">Open</button>");
    expect(html).toContain('class="ui-field__label ui-micro">Gap<');
    expect(html).toContain('<kbd class="ui-kbd">G</kbd>');
    expect(html).not.toContain('role="menu"');
  });
});
