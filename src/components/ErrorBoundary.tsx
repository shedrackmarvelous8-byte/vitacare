import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred in Vitecare.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Vitecare ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh bg-[#FFF9F6] text-[#2A1F1D] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-3xl bg-[#FBE8E8] border border-[#EFE1DA] p-6 space-y-4">
            <h1 className="text-[22px] font-bold text-[#2A1F1D]">Something went wrong</h1>
            <p className="text-[15px] text-[#5C4B47]">
              Vitecare encountered a display error. Your health data remains safe.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-5 rounded-xl bg-[#C44736] hover:bg-[#AD3B2B] text-white text-[15px] font-semibold"
            >
              Reload Vitecare
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
