import { timingSafeEqual } from "node:crypto";
import { Pool } from "pg";

const branchUrl = new URL(process.env.DATABASE_URL);
branchUrl.pathname = "/se1151_preview";
const pool = new Pool({connectionString: branchUrl.toString(), max: 2, connectionTimeoutMillis: 8000});

export default async function handle(request) {
  const key = process.env.REMINDER_TRIGGER_KEY;
  const expected = Buffer.from(`/run/${key}`);
  const actual = Buffer.from(new URL(request.url).pathname);
  if (!key || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return new Response(null, {status: 404});
  }
  try {
    await pool.query("SELECT public.send_reservation_reminders()");
    return new Response(null, {status: 204});
  } catch (error) {
    console.error("Reminder check failed", error.code ?? "database_error");
    return new Response(null, {status: 503});
  }
}
