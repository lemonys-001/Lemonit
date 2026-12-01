/**
 * Top-level error boundary.
 *
 * Photo mode used to be able to unmount the entire app (an unstable zustand
 * selector produced React #185), and because the chosen mode is persisted, every
 * reload booted straight back into the crash. A render bug must never be able to
 * blank the product or lock the user out, so this catches it, offers a way back
 * to the video editor, and clears the persisted mode.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { IconLemon } from './Icons';

interface Props { children: ReactNode }
interface State { error: Error | null; info: string | null }

const MODE_KEY = 'lemonit-mode';

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, info: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[lemonit] render crashed', error, info.componentStack);
    this.setState({ info: info.componentStack?.split('\n').slice(0, 4).join('\n') ?? null });
    // Never boot back into the screen that just crashed.
    try { localStorage.setItem(MODE_KEY, 'video'); } catch { /* private mode */ }
  }

  private backToVideo = () => {
    try { localStorage.setItem(MODE_KEY, 'video'); } catch { /* noop */ }
    location.reload();
  };

  private reload = () => { location.reload(); };

  render() {
    const { error, info } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash-screen" role="alert">
        <div className="crash-card">
          <IconLemon />
          <h1>Something went wrong</h1>
          <p>
            The editor hit an unexpected error and stopped rendering this screen.
            Your projects and media are saved locally and are not affected.
          </p>
          <div className="crash-actions">
            <button className="btn primary" onClick={this.backToVideo} data-autofocus>
              Back to video editor
            </button>
            <button className="btn" onClick={this.reload}>Reload</button>
          </div>
          <details className="crash-details">
            <summary>Technical details</summary>
            <code>{error.message || String(error)}</code>
            {info && <pre>{info}</pre>}
          </details>
        </div>
      </div>
    );
  }
}
