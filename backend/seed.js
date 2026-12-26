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
  if (process.env.ALLOW_DESTRUCTIVE_SEED !== 'true') {
    console.error('❌ Destructive seeding is disabled. Set ALLOW_DESTRUCTIVE_SEED=true explicitly.');
    process.exit(1);
  }
  if (process.env.SEED_CONFIRMATION !== 'WIPE_DATABASE') {
    console.error('❌ Set SEED_CONFIRMATION=WIPE_DATABASE to confirm the destructive seed.');
    process.exit(1);
  }

  await connectDB();
  const summary = await runSeed({ confirmation: process.env.SEED_CONFIRMATION });
  console.log('✅ Development database seeded:', summary);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('❌ Seed script failed:', err.message);
  process.exit(1);
});

