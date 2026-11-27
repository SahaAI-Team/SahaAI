/**
 * Copies the passwords in .env into the database, so logins match after you edit .env:
 *   DEMO_PASSWORD       -> demo households *@home.sahaai.test and workers *@worker.sahaai.test
 *   SEED_MAID_PASSWORD  -> seeded maids *@sahaai.test (e.g. sunita.devi@sahaai.test)
 * Run:  node scripts/sync-demo-passwords.js
 */
import "dotenv/config";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";

const GROUPS = [
  { env: "DEMO_PASSWORD", label: "demo account(s)", email: /@(home|worker)\.sahaai\.test$/ },
  { env: "SEED_MAID_PASSWORD", label: "maid account(s)", email: /^[^@]+@sahaai\.test$/ },
];

await mongoose.connect(process.env.MONGODB_URI, { dbName: process.env.MONGODB_DB || "sahaai" });
const users = mongoose.connection.collection("users");
for (const g of GROUPS) {
  const password = process.env[g.env];
  if (!password) {
    console.log(`${g.env} is not set in .env, skipped.`);
    continue;
  }
  const res = await users.updateMany({ email: { $regex: g.email } }, { $set: { password: await bcrypt.hash(password, 10) } });
  console.log(`Updated ${res.modifiedCount} ${g.label} to ${g.env}.`);
}
await mongoose.disconnect();
