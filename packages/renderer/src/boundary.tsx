import { Component, type ReactNode } from "react";

/** The visible stand-in for something that could not be drawn. Canvas only. */
export function IssueCard(props: { title: string; detail?: string; nodeId?: string }): ReactNode {
  const { title, detail } = props;
  return (
    <div
      data-n={props.nodeId}
      data-cms-issue=""
      role="alert"
      style={{
        boxSizing: "border-box",
        padding: "12px 14px",
        border: "1px dashed #d92d20",
        borderRadius: "6px",
        background: "#fef3f2",
        color: "#7a271a",
        font: "13px/1.4 system-ui, sans-serif",
        textAlign: "left",
      }}
    >
      <strong>{title}</strong>
      {detail ? (
        <pre
          style={{
            margin: "6px 0 0",
            font: "12px/1.4 ui-monospace, monospace",
            whiteSpace: "pre-wrap",
          }}
        >
          {detail}
        </pre>
      ) : null}
    </div>
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface BoundaryProps {
  /** What failed, for the card: the component's tag. */
  label: string;
  /** canvas shows a card; publish shows nothing. */
  mode: "canvas" | "publish";
  /** A change to any of these retries a failed render (the node was edited, the component swapped). */
  resetKeys?: readonly unknown[];
  children?: ReactNode;
}

interface BoundaryState {
  error: unknown;
  failed: boolean;
}

/** Contains a broken code component so the rest of the page keeps rendering. */
export class ComponentBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { error: null, failed: false };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error, failed: true };
  }

  override componentDidUpdate(previous: BoundaryProps): void {
    const before = previous.resetKeys ?? [];
    const now = this.props.resetKeys ?? [];
    const changed = before.length !== now.length || before.some((key, i) => key !== now[i]);
    if (this.state.failed && changed) this.setState({ error: null, failed: false });
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (this.props.mode !== "canvas") return null;
    return (
      <IssueCard
        title={`${this.props.label} failed to render`}
        detail={errorMessage(this.state.error)}
      />
    );
  }
}
