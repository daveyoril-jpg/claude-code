import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { DepotProvider } from './ui/DepotContext';
import { SyncProvider } from './ui/SyncContext';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DepotProvider>
      <SyncProvider>
        <App />
      </SyncProvider>
    </DepotProvider>
  </StrictMode>,
);
