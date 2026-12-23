import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

const DATA_DIR = path.resolve(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "ops.db");

fs.mkdirSync(DATA_DIR, { recursive: true });
if (fs.existsSync(DB_PATH)) {
  fs.unlinkSync(DB_PATH);
}

const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE services (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    owner_team TEXT NOT NULL,
    tier TEXT NOT NULL
  );

  CREATE TABLE deployments (
    id INTEGER PRIMARY KEY,
    service_id INTEGER NOT NULL,
    version TEXT NOT NULL,
    deployed_by TEXT NOT NULL,
    deployed_at TEXT NOT NULL,
    rolled_back INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (service_id) REFERENCES services(id)
  );

  CREATE TABLE incidents (
    id INTEGER PRIMARY KEY,
    service_id INTEGER NOT NULL,
    severity TEXT NOT NULL,
    downtime_minutes INTEGER NOT NULL,
    cost_usd REAL NOT NULL,
    root_cause TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    FOREIGN KEY (service_id) REFERENCES services(id)
  );
`);

db.exec(`
  INSERT INTO services (id, name, owner_team, tier) VALUES
    (1, 'payments-api', 'Checkout Squad', 'critical'),
    (2, 'kafka-broker', 'Platform Infra', 'critical'),
    (3, 'auth-gateway', 'Security Core', 'critical'),
    (4, 'notification-worker', 'Growth Team', 'standard');

  INSERT INTO deployments (service_id, version, deployed_by, deployed_at, rolled_back) VALUES
    (1, 'v2.14.0', 'Sara Ali', '2026-11-10', 0),
    (1, 'v2.15.0', 'Bilal Raza', '2026-11-18', 1),
    (2, 'v3.4.1', 'Jamshaid Khan', '2026-11-22', 0),
    (3, 'v1.9.2', 'Ayesha Noor', '2026-12-01', 0),
    (4, 'v1.3.0', 'Omar Farooq', '2026-12-04', 1);

  INSERT INTO incidents (service_id, severity, downtime_minutes, cost_usd, root_cause, occurred_at) VALUES
    (1, 'P1', 85, 18400.50, 'TypeORM connection pool timeout misconfiguration', '2026-11-18'),
    (2, 'P1', 45, 12250.00, 'kafka-broker-03 OOMKilled during rebalance', '2026-11-22'),
    (1, 'P2', 20, 3100.00, 'Redis retry storm under checkout spike', '2026-11-29'),
    (3, 'P2', 15, 1950.00, 'JWT key rotation cache miss', '2026-12-02'),
    (4, 'P3', 30, 420.00, 'SMTP rate limit exceeded during digest batch', '2026-12-04');
`);

db.close();
console.log(`Seeded SQLite database at ${DB_PATH}`);
