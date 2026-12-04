import { Component, type ErrorInfo, type ReactNode } from "react";
import { cn } from "cn";
import { crashMessages } from "../i18n";
import { Button } from "./ui/button";

/** Whether a screen's code failed to download, in each browser's wording. */
export function isChunkLoadError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /dynamically imported module|importing a module script failed|unable to preload|failed to fetch/i.test(
      error.message,
    )
  );
}

/**
 * Catches a render error in Maison, so one broken screen shows a message
 * with a way out instead of an empty panel. Around a single screen it keeps
 * the tab bar in place.
 */
export class ErrorBoundary extends Component<
  {
    /** Read when the fallback renders, as the language arrives after mount. */
    language: () => string;
    /** Sits inside the page instead of filling the panel. */
    inline?: boolean;
    children: ReactNode;
  },
  { failed: boolean; chunk: boolean }
> {
  state = { failed: false, chunk: false };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, chunk: isChunkLoadError(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Maison failed to render", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const t = crashMessages(this.props.language());
    const { chunk } = this.state;
    return (
      <div
        role="alert"
        className={cn(
          "mx-auto flex max-w-sm flex-col items-center justify-center gap-3 p-6 text-center",
          this.props.inline ? "min-h-[50dvh]" : "min-h-dvh",
        )}
      >
        <h1 className="text-lg font-semibold tracking-tight">
          {t.crashTitle}
        </h1>
        <p className="text-sm text-pretty text-muted-foreground">
          {chunk ? t.crashOutdated : t.crashDescription}
        </p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {/* A failed download stays failed until the page loads again. */}
          {!chunk && (
            <Button
              className="min-h-11"
              onClick={() => this.setState({ failed: false })}
            >
              {t.retry}
            </Button>
          )}
          <Button
            variant={chunk ? "default" : "outline"}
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
