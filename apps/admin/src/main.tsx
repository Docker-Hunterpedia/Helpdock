import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppProviders } from './app/providers.tsx';
import { csatTokenFromPath, unsubscribeTokenFromPath } from './app/route-paths.js';
import { AppRoutes } from './app/routes.tsx';
import { listenForInstallPrompt } from './install/installable.js';
import { registerServiceWorker } from './install/service-worker.js';
import { CsatApp } from './screens/csat/csat-app.tsx';
import { UnsubscribeApp } from './screens/unsubscribe/unsubscribe-app.tsx';
import { leaveLoadedLayers } from './ui/use-history-layer.js';

const container = document.getElementById('root');
if (!container) {
  throw new Error('index.html must contain #root');
}

// M1-12: a customer following a rating link gets the rating page alone, never
// the staff app around it (`screens/csat/csat-app.tsx` says why).
const csatToken = csatTokenFromPath(window.location.pathname);
// M14-11: the same for the link in a notification email's footer.
const unsubscribeToken = unsubscribeTokenFromPath(window.location.pathname);

// M17-06: the staff app alone is installable. The browser's install question can
// arrive before React has mounted, so it is caught here.
if (csatToken === null && unsubscribeToken === null) {
  listenForInstallPrompt();
  registerServiceWorker();
  // M17-07: a reload keeps the history but not what a phone's sheet held.
  leaveLoadedLayers(window.history);
}

createRoot(container).render(
  <StrictMode>
    {unsubscribeToken !== null ? (
      <UnsubscribeApp token={unsubscribeToken} search={window.location.search} />
    ) : csatToken === null ? (
      <AppProviders>
        <AppRoutes />
      </AppProviders>
    ) : (
      <CsatApp token={csatToken} search={window.location.search} />
    )}
  </StrictMode>,
);
