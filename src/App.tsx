// Root app component
// @author cline

import { useState, useEffect } from 'react';
import AppLayout from './components/AppLayout';
import { loadConfig, saveConfig } from './services/storage';
import type { AppConfig } from './types';

function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    (async () => {
      const cfg = await loadConfig();
      setConfig(cfg);
      setIsReady(true);
    })();
  }, []);

  const handleConfigChange = async (nextConfig: AppConfig) => {
    await saveConfig(nextConfig);
    setConfig(nextConfig);
  };

  if (!isReady || !config) {
    return (
      <div style={{ padding: '2rem', fontFamily: 'system-ui, sans-serif' }}>
        Loading ACE++...
      </div>
    );
  }

  return <AppLayout config={config} onConfigChange={handleConfigChange} />;
}

export default App;
