import { z } from "zod";
import { type McpHost, ToolError } from "./host.ts";
import { fence } from "./untrusted.ts";
import { READ, type WorkTool, workTool } from "./work-tools.ts";

export const CODE_INSTRUCTIONS =
  "Code: read_code and write_code are for what HTML and CSS cannot do: a React component (something interactive or drawn, such as a 3D scene, a calculator, a chart) or a server function (an address under /api/ that uses a secret or another service). Prefer native elements for everything else: people can edit those by hand.";

const GUIDE = `A component: code/components/Name.tsx
import { defineProps, type PropValues } from "@pagestead/sdk";
export const props = defineProps({
  title: { type: "text", default: "Hello" },
  speed: { type: "number", default: 1, min: 0, max: 5 },
  tone: { type: "select", options: ["light", "dark"], default: "light" },
});
export default function Name({ title }: PropValues<typeof props>) { return <div>{title}</div>; }
- Every prop is a control in the Inspector; give each a default. Style with the site's tokens: style={{ color: "var(--color-text)" }}.
- It is first drawn on the server: use window and document only inside useEffect and event handlers.
- Put it on a page as its tag, with insert_html: <c-name title="Hi" load="visible"></c-name> (get_site_overview lists the tags).

A server function: code/functions/contact.ts answers at /api/contact, orders/[id].ts at /api/orders/:id
import type { FunctionContext } from "@pagestead/sdk/functions";
export async function POST(request: Request, { params, env, content, email, store }: FunctionContext) { return { ok: true }; }
- env.NAME reads a secret, which a person enters in the Studio under Code. Never write a secret into a file, and never return one.
- content.list/create/update/remove read and change entries, store.get/set/add keep small values, email.send({ to, subject, text }) sends mail. Check everything a visitor sends.
- To run on a schedule: export const schedule = "0 8 * * *" (UTC) and export async function scheduled(context).

A file may import other files in code/ and the packages listed below; a person adds packages.`;

export function codeTools(host: McpHost): WorkTool[] {
  const { code } = host;
  if (!code) return [];
  const Path = z
    .string()
    .min(1)
    .max(200)
    .describe('"code/components/PriceSlider.tsx" or "code/functions/contact.ts".');
  return [
    workTool(
      "read_code",
      {
        title: "Read the site's code",
        description:
          "The React components and server functions of the site. Without a path: the files, the npm packages, what does not build, and how a component and a function are written; call it so before you write one. With a path: that file. Read-only.",
        inputSchema: z.object({ path: Path.optional() }),
        annotations: READ,
      },
      async ({ path }) => {
        if (path !== undefined) return fence(await code.read(path));
        const { files, packages, problems } = await code.list();
        return [
          `Files: ${files.length > 0 ? files.map(({ path, waiting }) => `${path}${waiting ? " (waits to be allowed)" : ""}`).join(", ") : "none"}`,
          `Packages: ${packages.join(", ") || "none"}`,
          ...(problems.length > 0 ? [`Problems:\n${fence(problems.join("\n"))}`] : []),
          "",
          GUIDE,
        ].join("\n");
      },
    ),
    workTool(
      "write_code",
      {
        title: "Write a component or a server function",
        description:
          "Write one file of code: a React component in code/components/ or a server function in code/functions/. Give the whole text. Read the file first when it exists. The answer says whether it builds. A person has to allow code by an AI before it runs on the site; until then the editor shows a component, and visitors do not see it.",
        inputSchema: z.object({
          path: Path,
          text: z.string().min(1).max(200_000).describe("The whole file."),
        }),
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async ({ path, text }) => {
        const { problems, tag } = await code.write(path, text);
        if (problems.length > 0)
          throw new ToolError(
            `Written, but it does not work yet:\n${problems.join("\n")}\nFix it and write the file again.`,
          );
        return `Written, and it builds.${tag ? ` Put it on a page as <${tag}></${tag}>.` : ""} It waits for a person: say in your answer that they have to allow it under "Code" in the Studio before it ${tag ? "appears on" : "runs for"} the site.`;
      },
    ),
  ];
}
