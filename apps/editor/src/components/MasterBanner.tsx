import { instancesOf } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { Button, IconButton, Menu } from "@pagestead/ui";
import { ArrowLeft, Check, MoreHorizontal, Plus } from "lucide-react";
import { useCallback, useState } from "react";
import { t } from "../i18n.ts";
import { dispatch, leaveComponent, setVariantEdit, useDoc, useUi } from "../session.ts";
import { Prompt } from "../theme/shared.tsx";

interface Info {
  name: string;
  uses: number;
  variants: { id: string; name: string; group: string }[];
}

/**
 * Shown over the canvas while a component's master is on it: what is being edited, how
 * far the edit reaches, the way back to the page, and the component's variants. Picking
 * a variant draws the master in it and sends every style edit to that variant.
 */
export function MasterBanner() {
  const { componentId, editing, variantId } = useUi((s) => ({
    componentId: s.pageId,
    editing: s.returnPageId !== null,
    variantId: s.variantEdit,
  }));
  const info = JSON.parse(
    useDoc(
      useCallback(
        (doc: Document) => {
          const component = editing ? doc.components[componentId] : undefined;
          if (!component) return "null";
          const found: Info = {
            name: component.name,
            uses: instancesOf(doc, component.id).length,
            variants: component.variants.map(({ id, name, group }) => ({ id, name, group })),
          };
          return JSON.stringify(found);
        },
        [componentId, editing],
      ),
    ),
  ) as Info | null;
  const [prompt, setPrompt] = useState<"name" | "group" | null>(null);
  if (!info) return null;
  const current = info.variants.find((variant) => variant.id === variantId);
  const add = () => {
    const taken = info.variants.map((variant) => variant.name);
    let n = info.variants.length + 1;
    while (taken.includes(t("components.variant.name", { n }))) n++;
    const result = dispatch("component.addVariant", {
      id: componentId,
      name: t("components.variant.name", { n }),
      group: current?.group ?? info.variants[0]?.group ?? t("components.group"),
    });
    const made = (result as { variantId?: unknown } | undefined)?.variantId;
    if (typeof made === "string") setVariantEdit(made);
  };
  return (
    <div className="cmp-banner" data-testid="component-banner" data-variant={variantId ?? ""}>
      <Button size="sm" variant="primary" data-testid="component-back" onClick={leaveComponent}>
        <ArrowLeft size={13} />
        {t("components.banner.back")}
      </Button>
      <div className="cmp-banner-text">
        <strong data-testid="component-banner-name">
          {t("components.banner", { name: info.name })}
        </strong>
        <span>
          {current
            ? t("components.variant.editing", { name: current.name })
            : info.uses === 0
              ? t("components.banner.unused")
              : info.uses === 1
                ? t("components.banner.uses.one")
                : t("components.banner.uses", { count: info.uses })}
        </span>
      </div>
      <div className="cmp-banner-variants">
        <span className="ui-micro">{t("components.variant")}</span>
        <Button
          size="sm"
          active={variantId === null}
          data-testid="variant-pick-base"
          onClick={() => setVariantEdit(null)}
        >
          {t("components.variant.base")}
        </Button>
        {info.variants.map((variant) => (
          <Button
            key={variant.id}
            size="sm"
            active={variant.id === variantId}
            title={variant.group}
            data-testid={`variant-pick-${variant.id}`}
            onClick={() => setVariantEdit(variant.id)}
          >
            {variant.name}
          </Button>
        ))}
        <IconButton
          size="sm"
          label={t("components.variant.add")}
          data-testid="variant-add"
          onClick={add}
        >
          <Plus size={13} />
        </IconButton>
        {current && (
          <>
            <Menu
              align="end"
              items={[
                {
                  id: "rename",
                  label: t("components.variant.rename"),
                  onSelect: () => setPrompt("name"),
                },
                {
                  id: "group",
                  label: t("components.variant.group"),
                  onSelect: () => setPrompt("group"),
                },
                {
                  id: "delete",
                  label: t("components.variant.delete"),
                  danger: true,
                  onSelect: () =>
                    dispatch("component.removeVariant", { id: componentId, variantId: current.id }),
                },
              ]}
              trigger={
                <IconButton size="sm" label={current.name} data-testid="variant-menu">
                  <MoreHorizontal size={13} />
                </IconButton>
              }
            />
            <Button
              size="sm"
              variant="primary"
              data-testid="variant-done"
              onClick={() => setVariantEdit(null)}
            >
              <Check size={13} />
              {t("components.variant.done")}
            </Button>
          </>
        )}
      </div>
      <Prompt
        open={prompt === "name" && current !== undefined}
        title={t("components.variant.rename")}
        label={t("components.rename.label")}
        initial={current?.name ?? ""}
        confirm={t("components.rename.confirm")}
        problem={(text) => (text.trim() === "" || text.length > 40 ? "" : null)}
        onClose={() => setPrompt(null)}
        onSubmit={(name) =>
          current &&
          dispatch("component.updateVariant", { id: componentId, variantId: current.id, name })
        }
        data-testid="variant-rename"
      />
      <Prompt
        open={prompt === "group" && current !== undefined}
        title={t("components.variant.group")}
        label={t("components.variant.group.label")}
        initial={current?.group ?? ""}
        confirm={t("components.variant.group.confirm")}
        problem={(text) => (text.trim() === "" || text.length > 40 ? "" : null)}
        onClose={() => setPrompt(null)}
        onSubmit={(group) =>
          current &&
          dispatch("component.updateVariant", { id: componentId, variantId: current.id, group })
        }
        data-testid="variant-group"
      />
    </div>
  );
}
