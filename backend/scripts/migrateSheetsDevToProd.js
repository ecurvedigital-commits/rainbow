/**
 * Copies the Sheets module (sheets, sheetevents) and Purchase Orders from one
 * database to another on the same cluster. Reels, users and all other data in the
 * target are not touched.
 *
 *   node scripts/migrateSheetsDevToProd.js            dry run (reads only)
 *   node scripts/migrateSheetsDevToProd.js --apply    copy for real
 *
 * Options: --from=<db> (default reel_inventory_dev) --to=<db> (default reel_inventory_prod)
 * Uses MONGODB_URI from backend/.env.
 *
 * User references (created_by, performed_by, prepared_by, ...) are remapped by
 * username to the target's users. sheater_reel_id is remapped by reel_no. The
 * stored *_name fields are copied as they are, so names always show correctly.
 * The target must have no sheets / sheet events / purchase orders yet.
 */
import 'dotenv/config';
import dns from 'dns';
import mongoose from 'mongoose';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const FROM = args.from || 'reel_inventory_dev';
const TO = args.to || 'reel_inventory_prod';
const APPLY = 'apply' in args;

const COLLECTIONS = ['sheets', 'sheetevents', 'purchase_orders'];
const USER_FIELDS = {
  sheets: ['created_by'],
  sheetevents: ['performed_by', 'approved_by'],
  purchase_orders: ['prepared_by', 'submitted_by', 'approved_by', 'rejected_by', 'cancelled_by'],
};
const COUNTERS = { sheets: 'sheet_sr_no', purchase_orders: 'po_sr_no' };

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set in backend/.env');
  if (process.platform === 'win32') dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
  if (FROM === TO) throw new Error('--from and --to must be different databases');

  const conn = await mongoose.createConnection(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 }).asPromise();
  const src = conn.useDb(FROM).db;
  const dst = conn.useDb(TO).db;
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}: ${FROM}  ->  ${TO}\n`);

  // Target must be empty for these collections (never overwrite or duplicate).
  for (const name of COLLECTIONS) {
    const n = await dst.collection(name).countDocuments();
    if (n > 0) throw new Error(`${TO}.${name} already has ${n} documents. Stopping so nothing is duplicated.`);
  }

  // User id map by username.
  const srcUsers = await src.collection('users').find({}, { projection: { username: 1, name: 1 } }).toArray();
  const dstUsers = await dst.collection('users').find({}, { projection: { username: 1 } }).toArray();
  const dstByUsername = new Map(dstUsers.map((u) => [String(u.username).toLowerCase(), u._id]));
  const userMap = new Map();
  const unmatchedUsers = new Set();
  for (const u of srcUsers) {
    const target = dstByUsername.get(String(u.username).toLowerCase());
    if (target) userMap.set(String(u._id), target);
  }

  // Reel id map by reel_no (only when the reel_no is unique in the target).
  const srcReels = await src.collection('reels').find({}, { projection: { reel_no: 1 } }).toArray();
  const dstReelCount = new Map();
  const dstReelId = new Map();
  for (const r of await dst.collection('reels').find({}, { projection: { reel_no: 1 } }).toArray()) {
    dstReelCount.set(r.reel_no, (dstReelCount.get(r.reel_no) || 0) + 1);
    dstReelId.set(r.reel_no, r._id);
  }
  const srcReelNo = new Map(srcReels.map((r) => [String(r._id), r.reel_no]));
  const reelStats = { mapped: 0, cleared: 0 };

  const docs = {};
  for (const name of COLLECTIONS) {
    docs[name] = await src.collection(name).find({}).toArray();
    for (const doc of docs[name]) {
      for (const field of USER_FIELDS[name]) {
        if (!doc[field]) continue;
        const mapped = userMap.get(String(doc[field]));
        if (mapped) doc[field] = mapped;
        else unmatchedUsers.add(srcUsers.find((u) => String(u._id) === String(doc[field]))?.username || String(doc[field]));
      }
      if (name === 'sheets' && doc.sheater_reel_id) {
        const reelNo = srcReelNo.get(String(doc.sheater_reel_id));
        if (reelNo && dstReelCount.get(reelNo) === 1) {
          doc.sheater_reel_id = dstReelId.get(reelNo);
          reelStats.mapped += 1;
        } else {
          doc.sheater_reel_id = null;
          reelStats.cleared += 1;
        }
      }
    }
    console.log(`  ${name.padEnd(16)} ${String(docs[name].length).padStart(6)} documents to copy`);
  }

  // Sheet events must point at copied sheets.
  const sheetIds = new Set(docs.sheets.map((s) => String(s._id)));
  const orphanEvents = docs.sheetevents.filter((e) => !sheetIds.has(String(e.sheet_id))).length;

  console.log(`\n  users matched by username: ${userMap.size}/${srcUsers.length}`);
  if (unmatchedUsers.size) {
    console.log(`  users not found in ${TO} (ids kept, names still shown): ${[...unmatchedUsers].join(', ')}`);
  }
  console.log(`  sheater reels remapped: ${reelStats.mapped}, cleared (no unique match): ${reelStats.cleared}`);
  if (orphanEvents) console.log(`  warning: ${orphanEvents} sheet events point to a sheet that does not exist`);

  const counterPlan = {};
  for (const [name, key] of Object.entries(COUNTERS)) {
    const maxSr = docs[name].reduce((m, d) => Math.max(m, Number(d.sr_no) || 0), 0);
    const srcCounter = await src.collection('counters').findOne({ _id: key });
    counterPlan[key] = Math.max(maxSr, Number(srcCounter?.seq || 0));
  }
  console.log(`  counters to set: ${JSON.stringify(counterPlan)}`);

  if (!APPLY) {
    console.log('\nDry run only. Nothing was written. Run again with --apply to copy.');
    await conn.close();
    return;
  }

  const session = await conn.startSession();
  try {
    await session.withTransaction(async () => {
      for (const name of COLLECTIONS) {
        if (docs[name].length) await dst.collection(name).insertMany(docs[name], { session, ordered: true });
      }
      // Next sr_no continues after the copied records.
      for (const [key, value] of Object.entries(counterPlan)) {
        await dst.collection('counters').updateOne({ _id: key }, { $max: { seq: value } }, { upsert: true, session });
      }
    });
  } finally {
    await session.endSession();
  }

  for (const name of COLLECTIONS) {
    console.log(`  ${TO}.${name}: ${await dst.collection(name).countDocuments()} documents`);
  }
  console.log('\nDone. Now run: npm run db:indexes');
  await conn.close();
}

main().catch((err) => {
  console.error(`\nStopped: ${err.message}`);
  process.exit(1);
});
