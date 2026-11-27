/**
 * Daily salary roll-over. Once per day (shortly after midnight in APP_TIMEZONE), and once at
 * startup, every active booking's salary for the current month is recomputed and its snapshot
 * stored; in the first days of a month the previous month is refreshed too (and marked final).
 * Open dashboards get a live "salary changed" event, so "days so far / projected" move to the new day.
 *
 * Safe with several API replicas: the work is idempotent (snapshots are upserts).
 */
import { activeSalaryBookings, refreshSalary } from "../services/salary-service.js";
import { addMonths, monthOf, todayIn } from "../utils/dates.js";
import { isMongoReady } from "../utils/live.js";
import { applyOverdueDeposits } from "../services/wallet-service.js";

let lastRunDay = null;
let running = false;

export const runDailySalary = async () => {
  if (running || !isMongoReady()) return null;
  running = true;
  const today = todayIn();
  const month = monthOf(today);
  const months = Number(today.slice(8, 10)) <= 3 ? [addMonths(month, -1), month] : [month];
  let updated = 0;
  try {
    for (const booking of await activeSalaryBookings()) {
      for (const m of months) {
        if (m < monthOf(new Date(booking.start_date).toISOString().slice(0, 10))) continue;
        if (await refreshSalary(booking, m, "daily")) updated++;
      }
    }
    // A month still unpaid DEPOSIT_GRACE_DAYS after it ended is paid from the booking deposit
    const covered = await applyOverdueDeposits();
    if (covered) console.log(`🔐 Paid overdue salary from the deposit on ${covered} booking(s)`);
    lastRunDay = today;
    console.log(`💰 Daily salary update for ${today}: ${updated} statement(s) refreshed`);
  } catch (err) {
    console.warn(`⚠️  Daily salary update failed: ${err.message}`);
  } finally {
    running = false;
  }
  return updated;
};

/** Checks every 5 minutes whether the day changed; runs once shortly after startup. */
export const startDailySalaryJob = () => {
  if (process.env.SALARY_DAILY_JOB === "false") return () => {};
  const startup = setTimeout(runDailySalary, 20_000);
  const tick = setInterval(() => {
    if (todayIn() !== lastRunDay) void runDailySalary();
  }, 5 * 60_000);
  startup.unref?.();
  tick.unref?.();
  return () => {
    clearTimeout(startup);
    clearInterval(tick);
  };
};
