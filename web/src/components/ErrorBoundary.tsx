import { Component, type ReactNode } from 'react';
import { noteDisplayError } from '../lib/displayErrors.ts';

type Props = {
  /** the address: another one is a new try */
  at?: string;
  fallback: (retry: () => void) => ReactNode;
  children: ReactNode;
};

/** When something inside cannot be drawn, only this part gives way to `fallback`. React knows this only as a class. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(err: unknown) {
    noteDisplayError(err);
  }

  componentDidUpdate(before: Props) {
    if (this.state.failed && before.at !== this.props.at) this.retry();
  }

  retry = () => this.setState({ failed: false });

  render() {
    return this.state.failed ? this.props.fallback(this.retry) : this.props.children;
  }
}
