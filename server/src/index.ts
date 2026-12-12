import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, '../../.data');
const CLIENT_DIST_DIR = path.resolve(__dirname, '../../client/dist');

const { app, brainService } = createApp({
  dataDir: DATA_DIR,
  staticClientDir: CLIENT_DIST_DIR,
});

await brainService.init();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[SpeedQuiz] Server listening on http://0.0.0.0:${PORT}`);
  console.log(`[SpeedQuiz] Data directory: ${DATA_DIR}`);
});
