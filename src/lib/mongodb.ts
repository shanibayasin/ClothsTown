import mongoose from "mongoose";

const CLOTHSTOWN_DATABASE_NAME = "clothestown";

const mongooseGlobal = globalThis as typeof globalThis & {
  __clothestownMongooseConnectionPromise?: Promise<void>;
};

export async function connectDB() {
  const MONGODB_URI = process.env.MONGODB_URI || process.env.MONGO_URI;

  if (!MONGODB_URI) {
    throw new Error("Please define MONGODB_URI or MONGO_URI in your environment.");
  }

  if (mongoose.connection.readyState === 1) {
    if (mongoose.connection.db?.databaseName !== CLOTHSTOWN_DATABASE_NAME) {
      throw new Error(`MongoDB connection must use the "${CLOTHSTOWN_DATABASE_NAME}" database.`);
    }
    return;
  }

  const pendingConnection =
    mongooseGlobal.__clothestownMongooseConnectionPromise ??
    (mongooseGlobal.__clothestownMongooseConnectionPromise = (
      mongoose.connection.readyState === 2
        ? mongoose.connection.asPromise()
        : mongoose.connect(MONGODB_URI, { dbName: CLOTHSTOWN_DATABASE_NAME })
    )
      .then(() => undefined)
      .catch((error: unknown) => {
        mongooseGlobal.__clothestownMongooseConnectionPromise = undefined;
        throw error;
      }));

  try {
    await pendingConnection;
    if (mongoose.connection.db?.databaseName !== CLOTHSTOWN_DATABASE_NAME) {
      throw new Error(`MongoDB connection must use the "${CLOTHSTOWN_DATABASE_NAME}" database.`);
    }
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
