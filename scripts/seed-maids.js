import "dotenv/config";
import bcrypt from "bcryptjs";
import { connectDB, mongoose } from "../src/db/db-connect.js";
import { User } from "../src/models/user-model.js";
import {
  WorkerProfile,
  createWorkerProfile,
} from "../src/models/worker-profile-model.js";

// Every seeded account logs in with SEED_MAID_PASSWORD from .env (never stored in the code).
const requireEnv = (name) => {
  const v = process.env[name];
  if (!v) {
    console.error(`Set ${name} in .env first (see .env.example). Demo passwords are never stored in the code.`);
    process.exit(1);
  }
  return v;
};
const PASSWORD = requireEnv("SEED_MAID_PASSWORD");

const MAIDS = [
  ["Sunita Devi", "Pune", "Kothrud", 8, 180, 4.7, 88, ["cleaning", "mopping", "utensils"], "Reliable and punctual, 8 years in apartments."],
  ["Lakshmi Bai", "Pune", "Hinjewadi", 5, 150, 4.3, 79, ["cleaning", "laundry"], "Quick and tidy; comfortable with 2-3 BHK homes."],
  ["Meena Kumari", "Pune", "Baner", 12, 220, 4.9, 95, ["deep cleaning", "kitchen", "laundry"], "Experienced with deep cleaning and kitchen organisation."],
  ["Rekha Sharma", "Mumbai", "Andheri", 6, 200, 4.5, 84, ["cleaning", "utensils", "ironing"], "Trusted by families for 6 years."],
  ["Savita Yadav", "Mumbai", "Powai", 10, 250, 4.8, 92, ["deep cleaning", "laundry", "elderly help"], "Gentle with elders, thorough cleaner."],
  ["Geeta Pawar", "Mumbai", "Thane", 3, 140, 4.0, 68, ["mopping", "utensils"], "Newer but hardworking and honest."],
  ["Pushpa Rani", "Delhi", "Dwarka", 9, 190, 4.6, 86, ["cleaning", "cooking assist", "laundry"], "Handles daily chores and light cooking help."],
  ["Kavita Singh", "Delhi", "Saket", 7, 210, 4.4, 81, ["cleaning", "utensils", "ironing"], "Comfortable with large homes."],
  ["Anita Verma", "Delhi", "Rohini", 4, 160, 4.1, 72, ["mopping", "dusting"], "Available mornings, very punctual."],
  ["Radha Nair", "Bangalore", "Whitefield", 11, 240, 4.9, 96, ["deep cleaning", "kitchen", "laundry"], "Speaks Kannada, Hindi and English."],
  ["Shanta Gowda", "Bangalore", "Indiranagar", 6, 200, 4.5, 83, ["cleaning", "utensils"], "Steady, careful and quiet worker."],
  ["Jyothi Reddy", "Bangalore", "Koramangala", 2, 170, 3.9, 65, ["mopping", "laundry"], "Eager to learn, flexible timings."],
  ["Bhagya Lakshmi", "Hyderabad", "Gachibowli", 8, 180, 4.6, 87, ["cleaning", "cooking assist"], "Good with families with young kids."],
  ["Vijaya Rao", "Hyderabad", "Madhapur", 5, 165, 4.2, 76, ["cleaning", "ironing"], "Careful with delicate items."],
  ["Parvati Devi", "Chennai", "Adyar", 13, 230, 4.9, 97, ["deep cleaning", "elderly help", "kitchen"], "13 years' experience; highly recommended."],
  ["Malathi Raj", "Chennai", "T Nagar", 6, 175, 4.3, 78, ["cleaning", "utensils", "laundry"], "Reliable and always on time."],
  ["Sarla Joshi", "Pune", "Wakad", 7, 185, 4.4, 82, ["cleaning", "laundry", "utensils"], "Prefers morning shifts."],
  ["Nirmala Patil", "Nashik", "College Road", 9, 130, 4.6, 85, ["deep cleaning", "mopping"], "Thorough and trusted by many households."],
];

// Shape the AI service's availability filter understands: { monday: ["morning", ...], ... }
const availabilityFor = (i) => {
  const slots = i % 2 === 0 ? ["morning", "evening"] : ["morning", "afternoon"];
  return Object.fromEntries(
    ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].map((d) => [d, slots]),
  );
};

const slug = (n) => n.toLowerCase().replace(/[^a-z]+/g, ".");

await connectDB();
const passwordHash = await bcrypt.hash(PASSWORD, 10);
let created = 0;

for (const [i, [name, city, area, years, rate, rating, score, skills, bio]] of MAIDS.entries()) {
  const email = `${slug(name)}@sahaai.test`;
  const existing = await User.findOne({ email });
  if (existing) {
    // Re-runs also refresh availability and reset the password to SEED_MAID_PASSWORD
    existing.password = passwordHash;
    await existing.save();
    await WorkerProfile.updateOne({ user_id: existing._id }, { availability: availabilityFor(i) });
    continue;
  }

  const user = await User.create({
    full_name: name,
    email,
    phone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`,
    password: passwordHash,
    role: "worker",
    is_verified: true,
  });
  const profile = await createWorkerProfile(user.id, {
    serviceType: "maid",
    skills,
    bio,
    experienceYears: years,
    hourlyRate: rate,
    city,
    area,
    availability: availabilityFor(i),
  });
  await WorkerProfile.updateOne(
    { _id: profile.id },
    { avg_rating: rating, reliability_score: score, is_verified: true },
  );
  created++;
}

const total = await WorkerProfile.countDocuments({ service_type: "maid" });
console.log(`Seeded ${created} new maid(s); ${total} maid profiles in DB. Password for all: SEED_MAID_PASSWORD from .env`);
await mongoose.disconnect();
