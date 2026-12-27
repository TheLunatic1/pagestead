// @vitest-environment happy-dom
// biome-ignore-all lint/correctness/noComponentHookFactories: each call makes one version of a component, as each build of a site does
import { RUNTIME_KEY, type RuntimeModules } from "@pagestead/canvas-protocol";
import type * as ReactTypes from "react";
import { act, type ComponentType, memo, Component as ReactComponent, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adopt, installRuntime, resetRefresh } from "./components.tsx";

/**
 * Components here are written the way a site's bundle runs them: their hooks come from
 * the React the canvas hands out (`installRuntime`), not from an import of their own.
 */
let R: typeof ReactTypes;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  installRuntime();
  const modules = (globalThis as unknown as Record<symbol, RuntimeModules>)[
    Symbol.for(RUNTIME_KEY)
  ];
  R = modules?.react as unknown as typeof ReactTypes;
});

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  resetRefresh();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** What the canvas does with a build: adopt the component, draw the page with the result. */
function show(component: ComponentType<any>, props: Record<string, unknown> = {}): void {
  act(() => {
    const Shown = adopt("c-test", component);
    root.render(<Shown {...props} />);
  });
}
const click = () => act(() => host.querySelector("button")?.click());
const text = () => host.textContent;

function counter(label: string, start = 0) {
  return function Counter(): ReactNode {
    const [count, setCount] = R.useState(start);
    return (
      <button type="button" onClick={() => setCount(count + 1)}>
        {label} {count}
      </button>
    );
  };
}

describe("a component whose code changed", () => {
  it("keeps its state when the new code uses the same hooks", () => {
    show(counter("Clicks"));
    click();
    click();
    expect(text()).toBe("Clicks 2");
    show(counter("Taps"));
    expect(text()).toBe("Taps 2");
    // And it is the new code that runs from here on.
    click();
    expect(text()).toBe("Taps 3");
  });

  it("draws the new code at once, before the page is drawn again", () => {
    show(counter("Clicks"));
    click();
    act(() => {
      adopt("c-test", counter("Taps"));
    });
    expect(text()).toBe("Taps 1");
  });

  it("is the same wrapper while the state can stay, and a new one when it cannot", () => {
    const first = counter("A");
    const Wrapper = adopt("c-test", first);
    expect(adopt("c-test", first)).toBe(Wrapper);
    act(() => root.render(<Wrapper />));
    expect(adopt("c-test", counter("B"))).toBe(Wrapper);
    expect(adopt("c-test", counter("B", 5))).not.toBe(Wrapper);
  });

  it("starts over when the initial state changed", () => {
    show(counter("Clicks", 0));
    click();
    show(counter("Clicks", 10));
    expect(text()).toBe("Clicks 10");
  });

  it("starts over when a hook was added, removed or exchanged", () => {
    function Two(): ReactNode {
      const [count, setCount] = R.useState(0);
      const [on] = R.useState(true);
      return (
        <button type="button" onClick={() => setCount(count + 1)}>
          Two {count} {String(on)}
        </button>
      );
    }
    function WithRef(): ReactNode {
      const ref = R.useRef(7);
      return <button type="button">Ref {ref.current}</button>;
    }
    show(counter("One"));
    click();
    show(Two);
    expect(text()).toBe("Two 0 true");
    click();
    show(counter("One"));
    expect(text()).toBe("One 0");
    click();
    show(WithRef);
    expect(text()).toBe("Ref 7");
  });

  it("looks inside custom hooks", () => {
    const useToggle = () => R.useState(false);
    const useCount = () => R.useState(0);
    function A(): ReactNode {
      const [count, setCount] = useCount();
      return (
        <button type="button" onClick={() => setCount(count + 1)}>
          A {count}
        </button>
      );
    }
    function B(): ReactNode {
      const [count] = useCount();
      return <button type="button">B {count}</button>;
    }
    function C(): ReactNode {
      const [on] = useToggle();
      return <button type="button">C {String(on)}</button>;
    }
    show(A);
    click();
    show(B);
    expect(text()).toBe("B 1");
    show(C);
    expect(text()).toBe("C false");
  });

  it("runs effects and memos again after a swap, with the new code", () => {
    const log: string[] = [];
    const version = (name: string) =>
      function Effects(): ReactNode {
        const [count, setCount] = R.useState(0);
        const made = R.useMemo(() => `${name} memo`, []);
        R.useEffect(() => {
          log.push(`${name} on`);
          return () => {
            log.push(`${name} off`);
          };
        }, []);
        return (
          <button type="button" onClick={() => setCount(count + 1)}>
            {made} {count}
          </button>
        );
      };
    show(version("old"));
    click();
    // A render of the same code does not run an effect with no dependencies again.
    expect(log).toEqual(["old on"]);
    show(version("new"));
    expect(text()).toBe("new memo 1");
    expect(log).toEqual(["old on", "old off", "new on"]);
    click();
    expect(log).toEqual(["old on", "old off", "new on"]);
  });

  it("keeps the props it is drawn with, and its children", () => {
    const greeting = (word: string) =>
      function Greeting(props: { name: string; children?: ReactNode }): ReactNode {
        const [count, setCount] = R.useState(0);
        return (
          <button type="button" onClick={() => setCount(count + 1)}>
            {word} {props.name} {count} {props.children}
          </button>
        );
      };
    const First = adopt("c-test", greeting("Hello"));
    act(() =>
      root.render(
        <First name="Ada">
          <i>!</i>
        </First>,
      ),
    );
    click();
    const Second = adopt("c-test", greeting("Goodbye"));
    act(() =>
      root.render(
        <Second name="Ada">
          <i>!</i>
        </Second>,
      ),
    );
    expect(text()).toBe("Goodbye Ada 1 !");
  });

  it("reads context where the component stands, before and after", () => {
    const Theme = R.createContext("light");
    const themed = (label: string) =>
      function Themed(): ReactNode {
        const theme = R.useContext(Theme);
        const [count, setCount] = R.useState(0);
        return (
          <button type="button" onClick={() => setCount(count + 1)}>
            {label} {theme} {count}
          </button>
        );
      };
    const draw = (component: ComponentType<any>) => {
      const Shown = adopt("c-test", component);
      act(() =>
        root.render(
          <Theme.Provider value="dark">
            <Shown />
          </Theme.Provider>,
        ),
      );
    };
    draw(themed("A"));
    click();
    draw(themed("B"));
    expect(text()).toBe("B dark 1");
  });

  it("mounts anew what cannot be compared: a component that throws when called alone", () => {
    const Needed = R.createContext<{ label: string } | null>(null);
    const strict = (word: string) =>
      function Strict(): ReactNode {
        const value = R.useContext(Needed);
        if (!value) throw new Error("no provider");
        const [count, setCount] = R.useState(0);
        return (
          <button type="button" onClick={() => setCount(count + 1)}>
            {word} {value.label} {count}
          </button>
        );
      };
    const draw = (component: ComponentType<any>) => {
      const Shown = adopt("c-test", component);
      act(() =>
        root.render(
          <Needed.Provider value={{ label: "x" }}>
            <Shown />
          </Needed.Provider>,
        ),
      );
    };
    draw(strict("A"));
    click();
    expect(text()).toBe("A x 1");
    draw(strict("B"));
    expect(text()).toBe("B x 0");
  });

  it("leaves classes and memo() to React, which mounts a new one anew", () => {
    class Klass extends ReactComponent {
      override render(): ReactNode {
        return <button type="button">class</button>;
      }
    }
    expect(adopt("c-test", Klass)).toBe(Klass);
    const Memo = memo(counter("memo"));
    expect(adopt("c-test", Memo)).toBe(Memo);
    show(Memo);
    click();
    expect(text()).toBe("memo 1");
    show(memo(counter("memo")));
    expect(text()).toBe("memo 0");
    // Back to a plain function: nothing of the memo's is taken over.
    show(counter("plain"));
    expect(text()).toBe("plain 0");
  });

  it("gets a new wrapper after it threw, so the boundary above can try again", () => {
    class Boundary extends ReactComponent<{ of: unknown; children: ReactNode }> {
      override state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      override componentDidUpdate(previous: { of: unknown }): void {
        if (this.state.failed && previous.of !== this.props.of) this.setState({ failed: false });
      }
      override render(): ReactNode {
        return this.state.failed ? "failed" : this.props.children;
      }
    }
    const draw = (component: ComponentType<any>) => {
      const Shown = adopt("c-test", component);
      act(() =>
        root.render(
          <Boundary of={Shown}>
            <Shown />
          </Boundary>,
        ),
      );
    };
    const broken = (): ReactNode => {
      R.useState(0);
      throw new Error("typo");
    };
    const quiet = console.error;
    console.error = () => {};
    try {
      draw(counter("ok"));
      draw(broken);
      expect(text()).toBe("failed");
    } finally {
      console.error = quiet;
    }
    draw(counter("ok"));
    expect(text()).toBe("ok 0");
  });

  it("does not disturb a component whose code did not change", () => {
    let renders = 0;
    const Same = (): ReactNode => {
      renders++;
      const [count] = R.useState(3);
      return <button type="button">same {count}</button>;
    };
    show(Same);
    const before = renders;
    expect(adopt("c-test", Same)).toBe(adopt("c-test", Same));
    expect(renders).toBe(before);
  });

  it("looking at which hooks a component uses runs no effect and keeps no state", () => {
    const effects: string[] = [];
    const version = (name: string) =>
      function Careful(): ReactNode {
        const [value] = R.useState(() => `${name} initial`);
        const id = R.useId();
        const ref = R.useRef(1);
        const [pending] = R.useTransition();
        const callback = R.useCallback(() => name, []);
        R.useLayoutEffect(() => {
          effects.push(name);
        }, []);
        return (
          <button type="button">
            {value} {typeof id} {ref.current} {String(pending)} {callback()}
          </button>
        );
      };
    show(version("one"));
    expect(text()).toBe("one initial string 1 false one");
    // Same hooks, same initializer: the state stays, and the looking ran no effect and
    // left no state of its own behind.
    show(version("two"));
    expect(text()).toBe("one initial string 1 false two");
    expect(effects).toEqual(["one", "two"]);
  });
});
