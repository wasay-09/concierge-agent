import { config } from '../config.js';
import { openDatabase } from '../db/index.js';
import { seedTenants } from './seed.js';

const db = openDatabase(config.databasePath);
const summary = seedTenants(db);

for (const tenant of summary.tenants) {
  process.stdout.write(
    `seeded ${tenant.name} (${tenant.id}): ${tenant.documents} documents, ${tenant.chunks} chunks\n`,
  );
}
if (summary.tenants.length === 0) {
  process.stdout.write('no tenant folders found under seed/tenants\n');
}
db.close();
