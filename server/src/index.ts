import { createApp } from './app.js';
import { env } from './config/env.js';
import { startAlertsPolling } from './modules/alerts/alerts.service.js';
import { recoverPendingProofs } from './modules/proofs/proofs.service.js';
import { startTelegramBot } from './modules/telegram/telegram.service.js';

createApp().listen(env.PORT, () => {
  console.log(`CargoPulse API: http://localhost:${env.PORT}`);
  startAlertsPolling();
  startTelegramBot();
  recoverPendingProofs().catch((error) => console.error('Recovering pending proofs failed', error));
});
