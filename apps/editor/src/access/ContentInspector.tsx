import { nodeLabel } from "@pagestead/canvas-protocol";
import { componentOf } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { Input } from "@pagestead/ui";
import { useCallback } from "react";
import { linkOf } from "../canvas-actions.ts";
import { InstanceSection } from "../components/InspectorSections.tsx";
import { t } from "../i18n.ts";
import { Section } from "../inspector/rows.tsx";
import { ImageUpload } from "../panels/FloatingToolbar.tsx";
import { setContent, useDoc, useUi } from "../session.ts";
import { useCan } from "./access.ts";
import "./access.css";

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** What someone who writes, and does not design, can change about the selected element. */
export function ContentInspector() {
  const write = useCan("content.write");
  const id = useUi((s) => (s.selection.length === 1 ? s.selection[0] : undefined));
  const info = useDoc(
    useCallback(
      (doc: Document) => {
        const node = id === undefined ? undefined : doc.nodes[id];
        if (!node) return null;
        const link = linkOf(doc, node.id);
        const image = node.tag?.toLowerCase() === "img";
        return {
          id: node.id,
          label: nodeLabel(doc, node.id),
          instance: componentOf(doc, node) !== undefined,
          image,
          boundImage: image && node.bindings.src !== undefined,
          src: text(node.props.src),
          alt: text(node.props.alt),
          linkId: link && doc.nodes[link.id]?.bindings.href === undefined ? link.id : "",
          href: link?.href ?? "",
        };
      },
      [id],
    ),
  );
  if (!info || !write)
    return (
      <div className="panel inspector" data-testid="content-inspector">
        <p className="panel-empty">{t(write ? "access.inspect.empty" : "access.inspect.viewer")}</p>
      </div>
    );
  return (
    <div className="panel inspector" data-testid="content-inspector" data-node={info.id}>
      <div className="panel-head insp-head">
        <div className="insp-title">
          <strong>{info.label}</strong>
        </div>
      </div>
      <div className="panel-body ui-scroll" key={info.id}>
        {info.instance && <InstanceSection id={info.id} />}
        {info.image && (
          <Section name="content-image" title={t("access.inspect.image")}>
            <div className="access-fields">
              {info.boundImage ? (
                <p className="access-hint">{t("access.inspect.bound")}</p>
              ) : (
                <>
                  <ImageUpload id={info.id} />
                  <span className="ui-micro">{t("access.inspect.src")}</span>
                  <Input
                    mono
                    aria-label={t("access.inspect.src")}
                    value={info.src}
                    onCommit={(src) => setContent(info.id, { src: src.trim() })}
                    data-testid="content-src"
                  />
                </>
              )}
              <span className="ui-micro">{t("action.alt")}</span>
              <Input
                aria-label={t("action.alt")}
                value={info.alt}
                onCommit={(alt) => setContent(info.id, { alt })}
                data-testid="content-alt"
              />
            </div>
          </Section>
        )}
        {info.linkId !== "" && (
          <Section name="content-link" title={t("action.link")}>
            <div className="access-fields">
              <Input
                mono
                aria-label={t("action.link")}
                placeholder={t("action.link.placeholder")}
                value={info.href}
                onCommit={(href) => setContent(info.linkId, { href: href.trim() || null })}
                data-testid="content-href"
              />
            </div>
          </Section>
        )}
        {!info.instance && <p className="access-hint access-note">{t("access.inspect.text")}</p>}
      </div>
    </div>
  );
}
