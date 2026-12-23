/**
 * Starts a dedicated local MongoDB instance for Rainbow.
 *
 * The API uses multi-document transactions, which MongoDB only allows on a
 * replica set. A default Windows MongoDB service runs standalone, so this
 * script runs a separate single-node replica set just for Rainbow:
 *
 *   port     27020 (does not touch the MongoDB service on 27017)
 *   data     backend/.mongo-data
 *   replSet  rainbow-rs
 *
 * Usage:  npm run db:local         (keep this terminal open)
 * Then:   MONGODB_URI=mongodb://127.0.0.1:27020/rainbow_local?replicaSet=rainbow-rs
 *
 * Override the mongod binary with MONGOD_PATH, the port with LOCAL_MONGO_PORT.
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.LOCAL_MONGO_PORT) || 27020;
const replSet = 'rainbow-rs';
const dataDir = path.resolve(__dirname, '../.mongo-data');

function findMongod() {
  if (process.env.MONGOD_PATH) return process.env.MONGOD_PATH;
  if (process.platform === 'win32') {
    const root = 'C:\\Program Files\\MongoDB\\Server';
    if (fs.existsSync(root)) {
      const versions = fs.readdirSync(root).sort((a, b) => parseFloat(b) - parseFloat(a));
      for (const v of versions) {
        const candidate = path.join(root, v, 'bin', 'mongod.exe');
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return 'mongod';
}

async function initiateReplicaSet() {
  const uri = `mongodb://127.0.0.1:${port}/?directConnection=true`;
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 1000 }).asPromise();
      const admin = conn.db.admin();
      try {
        await admin.command({ replSetGetStatus: 1 });
        console.log(`Replica set "${replSet}" already initiated.`);
      } catch (err) {
        if (/no replset config|NotYetInitialized/i.test(err.message) || err.codeName === 'NotYetInitialized') {
          await admin.command({
            replSetInitiate: { _id: replSet, members: [{ _id: 0, host: `127.0.0.1:${port}` }] },
          });
          console.log(`Replica set "${replSet}" initiated.`);
        } else {
          throw err;
        }
      }
      await conn.close();
      console.log(`\nRainbow MongoDB ready: mongodb://127.0.0.1:${port}/rainbow_local?replicaSet=${replSet}\n`);
      return;
    } catch (err) {
      if (attempt === 30) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

fs.mkdirSync(dataDir, { recursive: true });
const mongod = findMongod();
console.log(`Starting ${mongod} on port ${port} (data: ${dataDir})`);

const child = spawn(
  mongod,
  ['--port', String(port), '--bind_ip', '127.0.0.1', '--dbpath', dataDir, '--replSet', replSet, '--quiet'],
  { stdio: ['ignore', 'ignore', 'inherit'] }
);

child.on('error', (err) => {
  console.error(`Could not start mongod (${err.message}). Set MONGOD_PATH to your mongod executable.`);
  process.exit(1);
});
child.on('exit', (code) => {
  console.log(`mongod exited with code ${code}`);
  process.exit(code ?? 0);
});

const stop = () => child.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

initiateReplicaSet().catch((err) => {
  console.error(`Failed to initiate replica set: ${err.message}`);
  stop();
});
