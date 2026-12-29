import React from 'react';
import { IconRefresh } from './Icons.jsx';

/**
 * Last-resort UI boundary so a rendering bug in one view does not leave the whole
 * 开窍 panel blank. Resets automatically when the user navigates elsewhere.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    this.reset = this.reset.bind(this);
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Keep the failure diagnosable in the console without dumping a stack into the UI.
    try { console.error('[kaiqiao] UI error', error, info?.componentStack); } catch { /* ignore */ }
  }

  componentDidUpdate(prevProps, prevState) {
    // Auto-clear only when an error was already showing before this update. If the child threw
    // while navigating (error first appears in this update), keep the fallback instead of
    // immediately remounting the same broken view.
    if (this.state.error && prevState.error && prevProps.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  reset() {
    this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="app">
        <div className="app-body">
          <main className="home error-boundary">
            <div className="home-body">
              <div className="inline-notice error" role="alert">
                <div className="notice-icon" aria-hidden="true">!</div>
                <div className="notice-main">
                  <div className="notice-title">这个画面出了点问题</div>
                  <div className="notice-msg">开窍的界面遇到一个意外错误。已经保存的课程记录不会丢，可以重新加载这一块，或者回到首页换一道题。</div>
                  <div className="notice-actions">
                    <button type="button" className="btn primary sm" onClick={this.reset}><IconRefresh size={16} />重新加载</button>
                    {this.props.onHome && (
                      <button type="button" className="btn ghost sm" onClick={() => { this.props.onHome?.(); this.reset(); }}>回到首页</button>
                    )}
                    <button type="button" className="btn ghost sm" onClick={() => { try { window.location.reload(); } catch { /* ignore */ } }}>刷新页面</button>
                  </div>
                </div>
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }
}
