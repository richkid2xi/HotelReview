import { Component, type ErrorInfo, type ReactNode } from 'react'

type Props = { children: ReactNode }
type State = { hasError: boolean }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError() { return { hasError: true } }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unexpected render error:', error, info)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="grid min-h-dvh place-items-center bg-page px-6 text-center text-fg">
          <div className="grid max-w-sm gap-3">
            <h1 className="text-xl font-semibold">Something went wrong</h1>
            <p className="text-muted">The page could not be displayed. Reload to try again.</p>
            <button type="button" className="min-h-11 rounded-lg bg-accent px-4 font-semibold text-accent-ink" onClick={() => window.location.reload()}>
              Reload page
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}