import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  variant?: 'fullscreen' | 'screen';
  sectionName?: string;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, State> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected terminal error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(
      `[SAPPHIER ErrorBoundary${this.props.sectionName ? `:${this.props.sectionName}` : ''}] caught:`,
      error,
      info.componentStack
    );
  }

  private handleResetView = () => {
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      const isScreen = this.props.variant === 'screen';
      const title = isScreen
        ? `Section Recovery${this.props.sectionName ? ` (${this.props.sectionName})` : ''}`
        : 'Terminal Runtime Exception';

      return (
        <div
          className={
            isScreen
              ? 'py-10 px-4 flex items-center justify-center'
              : 'min-h-screen bg-[#090D1A] text-[#F8FAFC] flex items-center justify-center p-6'
          }
        >
          <div className="max-w-lg w-full bg-[#111827] border border-[#FF3366]/40 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-[#FF3366]">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <div>
                <h2 className="text-base font-extrabold tracking-tight">{title}</h2>
                <p className="text-[11px] text-[#94A3B8]">
                  Other terminal modules, cached data, and surveillance settings remain intact.
                </p>
              </div>
            </div>
            <p className="text-xs text-[#94A3B8] leading-relaxed font-mono break-words bg-[#090D1A] p-3 rounded-lg border border-[#283548]">
              {this.state.message}
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              {isScreen && (
                <button
                  type="button"
                  onClick={this.handleResetView}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1E293B] hover:bg-[#283548] border border-[#283548] text-[#F8FAFC] text-xs font-bold transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#11CDEF]" />
                  Retry Section
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  window.location.reload();
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#5E72E4] hover:bg-[#4F63D8] text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reload Terminal
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
