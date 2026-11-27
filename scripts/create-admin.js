/**
 * Creates (or resets the password of) an admin account. Public signup can never create
 * admins, so this is the only way to get one for the Admin › Complaints page.
 *
 *   npm run create-admin                                  # admin@sahaai.local / Admin@12345
 *   ADMIN_EMAIL=me@x.com ADMIN_PASSWORD=Secret#123 npm run create-admin
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { connectDB, mongoose } from "../src/db/db-connect.js";
import { User } from "../src/models/user-model.js";

const email = (process.env.ADMIN_EMAIL || "admin@sahaai.local").toLowerCase().trim();
const password = process.env.ADMIN_PASSWORD || "Admin@12345";
const fullName = process.env.ADMIN_NAME || "SahaAI Admin";

await connectDB();
const hash = await bcrypt.hash(password, 10);
const existing = await User.findOne({ email });
if (existing) {
  existing.role = "admin";
  existing.password = hash;
  existing.is_verified = true;
  await existing.save();
  console.log(`Updated existing user ${email} -> admin (password reset).`);
} else {
  await User.create({ full_name: fullName, email, password: hash, role: "admin", is_verified: true });
  console.log(`Created admin ${email}.`);
}
console.log(`Log in with: ${email} / ${password}`);
await mongoose.disconnect();
