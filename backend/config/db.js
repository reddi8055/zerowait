import mongoose from 'mongoose';
import dotenv from 'dotenv';

dotenv.config();

const connectDB = async () => {
  const mongoUri = process.env.MONGO_URI;

  if (!mongoUri || !mongoUri.trim()) {
    console.error('❌ Database configuration error: MONGO_URI environment variable is missing.');
    console.error('   Set MONGO_URI in backend/.env (see backend/.env.example).');
    process.exit(1);
  }

  try {
    const conn = await mongoose.connect(mongoUri.trim());
    console.log(`MongoDB Connected: ${conn.connection.host} (db: ${conn.connection.name})`);
  } catch (error) {
    console.error(`❌ MongoDB connection error: ${error.message}`);
    process.exit(1);
  }
};

export default connectDB;
