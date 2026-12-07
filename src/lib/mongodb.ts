import mongoose from "mongoose";

const mongooseGlobal = globalThis as typeof globalThis & {
  __clothestownMongooseConnectionPromise?: Promise<void>;
};

export async function connectDB() {
  const MONGODB_URI = process.env.MONGODB_URI || process.env.MONGO_URI;

  if (!MONGODB_URI) {
    throw new Error("Please define MONGODB_URI or MONGO_URI in your environment.");
  }

  if (mongoose.connection.readyState === 1) return;

  const pendingConnection =
    mongooseGlobal.__clothestownMongooseConnectionPromise ??
    (mongooseGlobal.__clothestownMongooseConnectionPromise = (
      mongoose.connection.readyState === 2
        ? mongoose.connection.asPromise()
        : mongoose.connect(MONGODB_URI)
    )
      .then(() => undefined)
      .catch((error: unknown) => {
        mongooseGlobal.__clothestownMongooseConnectionPromise = undefined;
        throw error;
      }));

  try {
    await pendingConnection;
  } finally {
    if (mongooseGlobal.__clothestownMongooseConnectionPromise === pendingConnection) {
      mongooseGlobal.__clothestownMongooseConnectionPromise = undefined;
    }
  }
}

export async function isMongoAvailable() {
  try {
    await connectDB();
    return true;
  } catch {
    return false;
  }
}

export default connectDB;
