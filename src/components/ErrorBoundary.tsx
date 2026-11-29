import React from "react";
import { AlertTriangle, Copy, RefreshCw } from "lucide-react";

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
  copied: boolean;
}

export default class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: "",
      errorStack: "",
      copied: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || "An unexpected interface error occurred.",
      errorStack: error?.stack || "",
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("Unhandled UI error:", error, info.componentStack);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleCopy = async () => {
    const details = `${this.state.errorMessage}\n\n${this.state.errorStack}`;
    try {
      await navigator.clipboard.writeText(details);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="flex h-full min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--text-primary)]">
        <div className="w-full max-w-lg rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-[var(--status-error)]" />
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-semibold text-[var(--text-primary)]">
                Something went wrong
              </h1>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                The Di2 to ROUVY interface encountered an unexpected error. Your
                saved settings and profiles are safe.
              </p>
              <p className="mt-3 rounded-lg bg-[var(--bg-elevated)] px-3 py-2 font-mono text-[13px] text-[var(--text-primary)]">
                {this.state.errorMessage}
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => void this.handleCopy()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              <Copy className="h-4 w-4" />
              {this.state.copied ? "Copied" : "Copy Error"}
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              <RefreshCw className="h-4 w-4" />
              Reload App
            </button>
          </div>
        </div>
      </main>
    );
  }
}
