import dotenv from "dotenv";
import { MongoClient } from "mongodb";
import bcrypt from "bcryptjs";

dotenv.config();

const uri = process.env.MONGO_URI;
const adminEmail = String(process.env.ADMIN_SEED_EMAIL || "").trim().toLowerCase();
const adminPassword = String(process.env.ADMIN_SEED_PASSWORD || "");
const resetExisting = String(process.env.ADMIN_SEED_RESET || "").trim().toLowerCase() === "true";

if (!uri) {
  console.error("❌ MONGO_URI missing in environment variables");
  process.exit(1);
}

if (!adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
  console.error("❌ ADMIN_SEED_EMAIL env var is required (must be a valid email address)");
  process.exit(1);
}

if (adminPassword.length < 12) {
  console.error("❌ ADMIN_SEED_PASSWORD env var is required (minimum 12 characters)");
  process.exit(1);
}

async function seedAdmin() {
  const client = new MongoClient(uri);

  try {
    await client.connect();
    const db = client.db();
    const users = db.collection("users");

    const existing = await users.findOne({ email: adminEmail });
    if (existing && !resetExisting) {
      if (existing.role !== "admin") {
        await users.updateOne(
          { _id: existing._id },
          { $set: { role: "admin", updatedAt: new Date() } }
        );
      }
      console.log("✅ Existing admin login preserved (set ADMIN_SEED_RESET=true to rotate password)");
      return;
    }

    const hashedPassword = await bcrypt.hash(adminPassword, 12);
    const result = await users.updateOne(
      { email: adminEmail },
      {
        $set: {
          name: String(process.env.ADMIN_SEED_NAME || "Admin").trim() || "Admin",
          email: adminEmail,
          password: hashedPassword,
          role: "admin",
          updatedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    );

    if (result.upsertedCount > 0) console.log("✅ Admin created");
    else console.log("⚡ Admin password rotated");
  } catch (err) {
    console.error("❌ Seed error:", err.message);
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}

seedAdmin();
