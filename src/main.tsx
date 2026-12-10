import { installTavernFetch } from './presets/tavern/fetch';
import { startAssistant } from './presets/tavern/hostState';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { requestStoragePersistence } from './services/storage/storagePersistence';
import './app/styles.css';

installTavernFetch();
void startAssistant();

const root = document.getElementById('root');

if (!root) {
  throw new Error('页面缺少应用挂载节点 #root');
}

const storagePersistence = requestStoragePersistence();
createRoot(root).render(
  <StrictMode>
    <App storagePersistence={storagePersistence} />
  </StrictMode>,
);
