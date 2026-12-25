import dotenv from 'dotenv';
import mongoose from 'mongoose';
import connectDB from './config/db.js';
import { runSeed } from './controllers/seedController.js';

dotenv.config();

async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error('❌ Database seeding is disabled in production.');
    process.exit(1);
  }

  await connectDB();
  const summary = await runSeed();
  console.log('✅ Development database seeded:', summary);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('❌ Seed script failed:', err.message);
  process.exit(1);
});

