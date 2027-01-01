#!/usr/bin/env node
import { getDb, seedDatabase } from '../src/db.js';

const db = getDb();
const res = seedDatabase(db);
console.log(`✅ Seeded SQLite database: ${res.papers} papers, ${res.questions} questions.`);
