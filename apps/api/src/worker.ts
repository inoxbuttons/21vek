import { bootstrap } from './bootstrap.js';
import { WorkerModule } from './worker.module.js';

// HTTP у worker нужен только для health checks, порт наружу не публикуется.
await bootstrap(WorkerModule);
