import mongoose from "mongoose";

/**
 * MongoDB connection (Mongoose).
 * Reads the connection string from MONGODB_URI in .env.
 */
const connectDB = async () => {
  try {
    // The URI has no database name, which would fall back to the shared "test" DB
    // (it can hold unrelated collections/indexes), so always pin a dedicated one.
    const conn = await mongoose.connect(process.env.MONGODB_URI, {
      dbName: process.env.MONGODB_DB || "sahaai",
    });
    console.log(`✅ MongoDB connected: ${conn.connection.host}`);
  } catch (error) {
    console.error("❌ MongoDB connection failed:", error.message);
    process.exit(1);
  }
};

mongoose.connection.on("disconnected", () => {
  console.warn("⚠️  MongoDB disconnected");
});

export { mongoose, connectDB };
