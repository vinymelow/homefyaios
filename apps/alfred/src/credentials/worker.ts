/** O worker do "testar conexão" no processo dono da credencial (T-707). Um pedido malformado é descartado: nunca vai funcionar. */
import type { CredentialReader } from '@homefy/contracts';
import type { Pool } from '@homefy/db';
import type { Logger } from '../lib/logger';
import { noopLogger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { CredentialTestJob, credentialTestQueue } from './queues';
import type { CredentialTester } from './tester';

export async function registerCredentialTestWorker(options: {
  reader: CredentialReader;
  jobs: JobQueue;
  db: Pool;
  tester: CredentialTester;
  logger?: Logger;
  pollingIntervalSeconds?: number;
}): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<object>({
    name: `credential-test-${options.reader}`,
    queue: credentialTestQueue(options.reader),
    jobs: options.jobs,
    db: options.db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (queued) => {
      const parsed = CredentialTestJob.safeParse(queued.data);
      if (!parsed.success) {
        log.error({ jobId: queued.id }, 'pedido de teste de credencial malformado descartado');
        return;
      }
      await options.tester.run(parsed.data);
    },
  });
}
