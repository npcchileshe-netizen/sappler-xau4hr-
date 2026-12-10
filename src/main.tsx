import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Targeted safeguard: prevent stale Vite HMR client WebSocket disconnect rejections
// from bubbling up as unhandled application-level promise rejections, while keeping
// all application and Twelve Data WebSocket errors fully visible.
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : '';
    const stack = reason instanceof Error ? reason.stack ?? '' : '';

    const isViteHmrWsRejection =
      message.includes('WebSocket closed without opened') &&
      (stack.includes('/@vite/client') || stack.includes('vite-hmr'));

    if (isViteHmrWsRejection) {
      event.preventDefault();
      console.debug('[ViteHMR] Preview HMR WebSocket is disabled; ignored stale HMR disconnect.');
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
