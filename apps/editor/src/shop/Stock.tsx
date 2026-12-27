import { Button, IconButton, Input } from "@pagestead/ui";
import { Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { ApiError, api, engineSite, errorText } from "../engine.ts";
import { t } from "../i18n.ts";
import { notify } from "../session.ts";

export interface StockProduct {
  id: string;
  title: string;
  digital: boolean;
  files: { id: string; name: string; size: number }[];
  stock: { variant: string; count: number | null }[];
}

/** Small enough for every limit on the way. */
const PIECE = 1024 * 1024;

async function upload(product: string, file: File, progress: (done: number) => void) {
  const { id } = await api<{ id: string }>("POST", "store/files", {
    product,
    name: file.name,
    size: file.size,
  });
  try {
    for (let at = 0; at < file.size; at += PIECE) {
      const answer = await fetch(
        `/_api/store/files/${id}?at=${at}&site=${encodeURIComponent(engineSite() ?? "")}`,
        { method: "PUT", credentials: "same-origin", body: file.slice(at, at + PIECE) },
      );
      if (!answer.ok)
        throw new ApiError("upload", t("error.http", { status: answer.status }), answer.status);
      progress(Math.min(1, (at + PIECE) / file.size));
    }
  } catch (error) {
    await api("DELETE", `store/files/${id}`).catch(() => undefined);
    throw error;
  }
}

export function Stock({
  products,
  changed,
}: {
  products: StockProduct[];
  changed(): Promise<void>;
}) {
  const fail = (error: unknown) => notify(errorText(error), "error");
  if (products.length === 0) return <p className="insp-note">{t("shop.stock.none")}</p>;
  return (
    <>
      <p className="insp-note">{t("shop.stock")}</p>
      {products.map((product) => (
        <section key={product.id} className="shop-product" data-testid="shop-product">
          <strong>{product.title}</strong>
          <div className="shop-stock">
            {product.stock.map(({ variant, count }) => (
              <div key={variant}>
                {variant && <span>{variant}</span>}
                <Input
                  aria-label={t("shop.stock.of", { name: variant || product.title })}
                  inputMode="numeric"
                  value={count === null ? "" : String(count)}
                  onCommit={(value) => {
                    const next = value.trim() === "" ? null : Number(value);
                    void api("PUT", "store/stock", {
                      product: product.id,
                      variant,
                      count: next,
                    }).then(changed, (error) => {
                      fail(error);
                      void changed();
                    });
                  }}
                />
              </div>
            ))}
          </div>
          {(product.digital || product.files.length > 0) && (
            <Files product={product} changed={changed} fail={fail} />
          )}
        </section>
      ))}
    </>
  );
}

function Files(props: {
  product: StockProduct;
  changed(): Promise<void>;
  fail(error: unknown): void;
}) {
  const { product, changed, fail } = props;
  const input = useRef<HTMLInputElement>(null);
  const [done, setDone] = useState<number | null>(null);
  return (
    <div className="shop-files">
      {product.files.map((file) => (
        <span key={file.id}>
          {file.name}
          <IconButton
            size="sm"
            label={t("shop.file.remove", { name: file.name })}
            onClick={() => void api("DELETE", `store/files/${file.id}`).then(changed, fail)}
          >
            <Trash2 size={12} />
          </IconButton>
        </span>
      ))}
      <Button
        size="sm"
        variant="ghost"
        disabled={done !== null}
        onClick={() => input.current?.click()}
      >
        <Upload size={12} /> {done === null ? t("shop.file.add") : `${Math.round(done * 100)}%`}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setDone(0);
          void upload(product.id, file, setDone)
            .then(changed, fail)
            .finally(() => setDone(null));
        }}
        data-testid="shop-file"
      />
      <small>{t("shop.file.hint")}</small>
    </div>
  );
}
