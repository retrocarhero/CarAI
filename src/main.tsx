import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import './index.css';
import { AuthProvider } from './contexts/AuthContext';
import { registerServiceWorker } from './lib/pwa';
import { RouterProvider } from './website/router';
import { WebsiteApp } from './website/WebsiteApp';

const LazyNativeApp = lazy(() => import('./App'));

registerServiceWorker();

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

const isNative = Capacitor.isNativePlatform();

createRoot(rootEl).render(
  <StrictMode>
    <AuthProvider>
      {isNative ? (
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-[#F5F7FB] text-sm font-medium text-slate-600">
              Loading Car AI…
            </div>
          }
        >
          <LazyNativeApp />
        </Suspense>
      ) : (
        <RouterProvider>
          <WebsiteApp />
        </RouterProvider>
      )}
    </AuthProvider>
  </StrictMode>,
);
