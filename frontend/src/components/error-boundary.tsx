import { Component, type ErrorInfo, type ReactNode } from "react";
import { messages } from "../i18n";
import { Button } from "./ui/button";

/**
 * Catches a render error anywhere in Maison, so one broken screen shows a
 * message with a way out instead of an empty panel.
 */
export class ErrorBoundary extends Component<
  {
    /** Read when the fallback renders, as the language arrives after mount. */
    language: () => string;
    children: ReactNode;
  },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Maison failed to render", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const t = messages(this.props.language());
    return (
      <div
        role="alert"
        className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <h1 className="text-lg font-semibold tracking-tight">
          {t.crashTitle}
        </h1>
        <p className="text-sm text-pretty text-muted-foreground">
          {t.crashDescription}
        </p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <Button
            className="min-h-11"
            onClick={() => this.setState({ failed: false })}
          >
            {t.retry}
          </Button>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => location.reload()}
          >
            {t.crashReload}
          </Button>
        </div>
      </div>
    );
  }
}
