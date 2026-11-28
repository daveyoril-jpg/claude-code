import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { DepotProvider } from './ui/DepotContext';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DepotProvider>
      <App />
    </DepotProvider>
  </StrictMode>,
);
