import { Component, type ReactNode } from "react";

/** Keeps one broken page from blanking the whole app during the demo. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main role="alert" className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-serif text-2xl">Something went wrong on this page</h1>
        <p className="mt-2 text-sm text-muted">{this.state.error.message}</p>
        <button onClick={() => location.reload()} className="mt-6 rounded-md border border-line px-3 py-1.5 text-sm hover:border-accent">Reload</button>
      </main>
    );
  }
}
