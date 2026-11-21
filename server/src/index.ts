import { createApp } from './app.js';
import { env } from './config/env.js';
import { recoverPendingProofs } from './modules/proofs/proofs.service.js';

createApp().listen(env.PORT, () => {
  console.log(`CargoPulse API: http://localhost:${env.PORT}`);
  recoverPendingProofs().catch((error) => console.error('Recovering pending proofs failed', error));
});
