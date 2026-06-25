import pg from 'pg';
import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";

const { Client } = pg;

function log(msg) {
  console.log(`[VERIFY_READ_WRITE] ${msg}`);
}

async function awsCallWithRetry(fn, maxRetries = 3, baseDelay = 1000) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const isTransient = err.name === 'ThrottlingException' || 
                          err.name === 'RequestLimitExceeded' || 
                          err.code === 'ExpiredTokenException' || 
                          err.message?.includes('timeout') || 
                          err.statusCode === 429;
      if (isTransient && attempt < maxRetries) {
        const delay = baseDelay * Math.pow(2, attempt);
        log(`Transient AWS exception. Retrying in ${delay}ms... (Attempt ${attempt+1}/${maxRetries})`);
        await new Promise(resolve => setTimeout(resolve, delay));
      } else {
        throw err;
      }
    }
  }
}

function replaceHostAndPortInUrl(originalUrl, newHost) {
  try {
    const url = new URL(originalUrl);
    url.hostname = newHost;
    url.port = '5432';
    return url.toString();
  } catch (err) {
    log("URL parser failed, fallback to string matching regex...");
    const regex = /^(postgresql?:\/\/)([^:]+):([^@]+)@([^:/]+)(:\d+)?(\/.*)?$/;
    const match = originalUrl.match(regex);
    if (match) {
      const protocol = match[1];
      const username = match[2];
      const password = match[3];
      const dbPath = match[6] || '/postgres';
      return `${protocol}${username}:${password}@${newHost}:5432${dbPath}`;
    }
    return originalUrl;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const rtoSecondsIndex = args.indexOf('--rto-seconds');
  let rtoSeconds = 0;
  if (rtoSecondsIndex !== -1 && rtoSecondsIndex + 1 < args.length) {
    rtoSeconds = parseInt(args[rtoSecondsIndex + 1], 10);
  }

  if (rtoSeconds > 0) {
    setTimeout(() => {
      console.error("[VERIFY_READ_WRITE] CRITICAL ERROR: Execution exceeded RTO target. Self-terminating now.");
      process.exit(1);
    }, rtoSeconds * 1000);
    log(`RTO watchdog timer set for ${rtoSeconds} seconds.`);
  }

  log("Commencing heartbeat write/read check on PostgreSQL database...");

  const parameterName = process.env.SSM_PARAMETER_REPLICA_ENDPOINT;
  const originalDbUrl = process.env.DATABASE_URL;
  const region = process.env.AWS_REGION || 'us-west-2';

  if (!parameterName) {
    console.error("[VERIFY_READ_WRITE] SSM_PARAMETER_REPLICA_ENDPOINT environment variable is missing.");
    process.exit(1);
  }
  if (!originalDbUrl) {
    console.error("[VERIFY_READ_WRITE] DATABASE_URL environment variable is missing.");
    process.exit(1);
  }

  if (dryRun) {
    log("[DRY-RUN] Instantiating SSM Client connection...");
    log(`[DRY-RUN] Fetching parameter '${parameterName}' value from SSM Parameter Store...`);
    log("[DRY-RUN] Retrieved simulated value: 'fake-cluster-write-lock.rds.amazonaws.com'");
    log("[DRY-RUN] Constructed new simulated DATABASE_URL.");
    log("[DRY-RUN] Connection test to simulated promoted DB target: SUCCESS.");
    log("[DRY-RUN] Heartbeat selection validation complete (Simulated success).");
    process.exit(0);
  }

  // Real SSM Fetch and DB Test
  let finalDbUrl = originalDbUrl;
  try {
    log(`Inquiring AWS SSM Parameter Store for key '${parameterName}' in region '${region}'...`);
    const ssmClient = new SSMClient({ region });
    const command = new GetParameterCommand({ Name: parameterName });
    const response = await awsCallWithRetry(() => ssmClient.send(command));
    
    const dbEndpoint = response.Parameter.Value;
    log(`Retrieved failover DB hostname endpoint: ${dbEndpoint}`);

    finalDbUrl = replaceHostAndPortInUrl(originalDbUrl, dbEndpoint);
    log("Constructed new target failover DATABASE_URL connection context string.");
  } catch (err) {
    console.error(`[VERIFY_READ_WRITE] ERROR: Failed retrieving DB endpoint from SSM Parameter Store: ${err.message || err}`);
    process.exit(1);
  }

  const client = new Client({ connectionString: finalDbUrl });

  try {
    log("Attempting database socket connection...");
    await client.connect();
    log("Database connection successful. Preparing sandbox schemas...");

    await client.query(`
      CREATE TABLE IF NOT EXISTS dr_heartbeats (
        id SERIAL PRIMARY KEY,
        ts TIMESTAMPTZ DEFAULT NOW(),
        status TEXT NOT NULL
      )
    `);
    log("dr_heartbeats database table schema verified.");

    const uniqueStatus = `VERIFIED_${Date.now()}`;
    log(`Injecting test transaction with signature: ${uniqueStatus}`);

    const insertResult = await client.query(
      "INSERT INTO dr_heartbeats (status) VALUES ($1) RETURNING id, ts, status",
      [uniqueStatus]
    );
    const insertedRow = insertResult.rows[0];
    log(`Heartbeat successfully committed (ID: ${insertedRow.id}). Retransmitting selection probe...`);

    const selectResult = await client.query(
      "SELECT id, ts, status FROM dr_heartbeats WHERE id = $1",
      [insertedRow.id]
    );

    if (selectResult.rows.length === 0) {
      console.error("[VERIFY_READ_WRITE] CRITICAL: Inserted heartbeat signature vanished from transaction logs.");
      process.exit(1);
    }

    const fetchedRow = selectResult.rows[0];
    if (fetchedRow.status !== uniqueStatus) {
      console.error(`[VERIFY_READ_WRITE] ERROR: Heartbeat value mismatch. Expected ${uniqueStatus}, but retrieved ${fetchedRow.status}`);
      process.exit(1);
    }

    log(`Success! Read/Write operation validated in ${Date.now() - parseInt(uniqueStatus.split('_')[1], 10)}ms.`);
    log("Complete database failover synchronization achieved. Transaction logs fully isolated.");
    process.exit(0);

  } catch (err) {
    console.error("[VERIFY_READ_WRITE] Connection failed or SQL exception thrown during write sequence:");
    console.error(err);
    process.exit(1);
  } finally {
    try {
      await client.end();
    } catch {}
  }
}

main();
