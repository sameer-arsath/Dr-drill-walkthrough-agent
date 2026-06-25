import pg from 'pg';
const { Pool } = pg;

const connectionString = process.env.DATABASE_URL;

export const pool = new Pool(
  connectionString
    ? { connectionString }
    : {
        host: process.env.SQL_HOST || 'localhost',
        user: process.env.SQL_USER || 'dr_user',
        password: process.env.SQL_PASSWORD || 'dr_password',
        database: process.env.SQL_DB_NAME || 'dr_agent',
        port: parseInt(process.env.SQL_PORT || '5432', 10),
      }
);

pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL connection pool client:', err);
});

// Parameterized typed query wrapper to force parameterized queries
export async function query<T = any>(text: string, params?: any[]): Promise<T[]> {
  const client = await pool.connect();
  try {
    const res = await client.query(text, params);
    return res.rows;
  } finally {
    client.release();
  }
}

// Transaction helper for atomic multiple SQL operations
export async function transaction<T>(callback: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
