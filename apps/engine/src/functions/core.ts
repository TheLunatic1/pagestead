/** What a host gives functions to work with: `params`, `ip` and `member` come from the request. */
export interface Services {
  env: Record<string, string>;
  content: object;
  email: object;
  store: object;
}

export interface FunctionInfo {
  route: string;
  methods: string[];
  schedule: string | null;
  events: string[];
  /** Why it cannot run: it threw while it was loaded. */
  problem?: string;
}

export interface FunctionSet {
  info(): Promise<FunctionInfo[]>;
  /** The answer, or null when no function has this address. */
  fetch(request: Request, ip: string | null, member?: object | null): Promise<Response | null>;
  scheduled(route: string): Promise<void>;
  event(name: string, data: unknown): Promise<void>;
}

/**
 * The same for every host: which function answers, and how. It is put into bundles as text
 * (`bundle.ts`), so it uses nothing from outside itself.
 */
export function createFunctions(
  modules: Record<string, () => Promise<Record<string, unknown>>>,
  services: Services,
): FunctionSet {
  const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
  type Loaded = Record<string, (...args: unknown[]) => unknown> & {
    schedule?: unknown;
    on?: unknown;
  };
  const load = (route: string) => modules[route]!() as Promise<Loaded>;
  const parts = (path: string) => path.split("/").filter(Boolean);
  // "/orders/new" is asked before "/orders/[id]".
  const rank = (route: string) =>
    parts(route)
      .map((part) => (part.startsWith("[") ? "1" : "0"))
      .join("");
  const routes = Object.keys(modules).sort((a, b) =>
    rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0,
  );

  function match(pathname: string): { route: string; params: Record<string, string> } | null {
    let given: string[];
    try {
      given = parts(pathname).map(decodeURIComponent);
    } catch {
      return null;
    }
    for (const route of routes) {
      const wanted = parts(route);
      if (wanted.length !== given.length) continue;
      const params: Record<string, string> = {};
      const fits = wanted.every((part, i) => {
        if (!part.startsWith("[")) return part === given[i];
        params[part.slice(1, -1)] = given[i]!;
        return true;
      });
      if (fits) return { route, params };
    }
    return null;
  }

  const context = (
    params: Record<string, string> = {},
    ip: string | null = null,
    member: object | null = null,
  ) => ({
    ...services,
    params,
    ip,
    member,
  });

  return {
    info: () =>
      Promise.all(
        routes.map(async (route) => {
          try {
            const module = await load(route);
            return {
              route,
              methods: METHODS.filter((method) => typeof module[method] === "function"),
              schedule:
                typeof module.schedule === "string" && typeof module.scheduled === "function"
                  ? module.schedule
                  : null,
              events:
                Array.isArray(module.on) && typeof module.event === "function"
                  ? module.on.map(String)
                  : [],
            };
          } catch (error) {
            return {
              route,
              methods: [],
              schedule: null,
              events: [],
              problem: error instanceof Error ? error.message : String(error),
            };
          }
        }),
      ),

    async fetch(request, ip, member) {
      const found = match(new URL(request.url).pathname);
      if (!found) return null;
      try {
        const module = await load(found.route);
        const has = (method: string) => typeof module[method] === "function";
        const method = request.method === "HEAD" && !has("HEAD") ? "GET" : request.method;
        if (!METHODS.includes(method) || !has(method)) {
          const allow = METHODS.filter(has).join(", ");
          return Response.json(
            { error: `use ${allow || "another address"}` },
            { status: 405, headers: { Allow: allow } },
          );
        }
        const answer = await module[method]!(request, context(found.params, ip, member));
        if (answer instanceof Response) return answer;
        if (answer === undefined || answer === null) return new Response(null, { status: 204 });
        return typeof answer === "string" ? new Response(answer) : Response.json(answer);
      } catch (error) {
        console.error(`${request.method} ${found.route} failed:`, error);
        // What went wrong is for the log: it may hold what visitors should not see.
        return Response.json({ error: "something went wrong" }, { status: 500 });
      }
    },

    async scheduled(route) {
      await (await load(route)).scheduled!(context());
    },

    async event(name, data) {
      for (const route of routes)
        try {
          const module = await load(route);
          if (Array.isArray(module.on) && module.on.includes(name) && module.event)
            await module.event({ name, data }, context());
        } catch (error) {
          console.error(`${route} failed on "${name}":`, error);
        }
    },
  };
}
