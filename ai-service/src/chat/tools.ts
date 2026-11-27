import { z } from "zod";
import type { ToolSpec } from "../infra/llm.js";
import type { Retriever } from "../rag/retriever.js";
import { SERVICE_TYPES } from "../rag/retriever.js";
import type { BookingConfirmations, PendingKind } from "./confirmations.js";
import type { GatewayClient, Method } from "./gateway.js";
import { devanagariToLatin, nameScore } from "./names.js";
import { TOOL_POLICY, type ToolName } from "./guardrails/permissions.js";

export interface ToolContext {
  user: { id: string; role: string; token: string };
  gateway: GatewayClient;
  retriever: Retriever;
  /** App language: knowledge docs in this language are preferred. */
  lang?: "en" | "hi" | "mr";
  /** Previewed bookings awaiting the user's yes (see confirmations.ts). Required to book. */
  confirmations?: BookingConfirmations;
  /** Id of the current chat turn: a booking must have been previewed in an earlier one. */
  turnId?: string;
}

/** Shape the frontend WorkerCard already understands, plus ids needed to book. */
export interface WorkerCardData {
  id: string; // WorkerProfile id: used by /app/workers/:id
  user_id: string; // worker's user id: what bookings use
  full_name: string | null;
  service_type: string;
  bio: string | null;
  skills: string[];
  experience_years: number;
  city: string | null;
  area: string | null;
  hourly_rate: number | null;
  avg_rating: number;
  reliability_score: number;
  is_verified: boolean;
}

export interface ToolOutcome {
  ok: boolean;
  detail: string; // short, user-safe
  data: unknown;
  /** Server-built UI payload (never model-written), streamed to the client as a `workers` event. */
  workers?: WorkerCardData[];
}

interface ToolDef {
  description: string;
  schema: z.ZodObject<z.ZodRawShape>;
  run(args: any, ctx: ToolContext): Promise<ToolOutcome>;
}

export const MAX_WORKER_RESULTS = 8;

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, "must be a 24-character id");
const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "must be an ISO date");

/** The details of a booking: shared by preview_booking and create_booking. */
const bookingFields = {
  workerId: objectId,
  serviceType: z.enum(SERVICE_TYPES),
  scheduleType: z.enum(["one_time", "recurring", "hourly"]).default("one_time"),
  frequency: z.enum(["daily", "weekly", "monthly"]).optional(),
  hours: z.number().min(0.5).max(12).optional(), // hourly bookings: length of each visit
  startTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "must be HH:MM")
    .optional(), // when each visit starts (required by the API for every booking)
  endTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "must be HH:MM")
    .optional(), // one_time / recurring: when each visit ends
  startDate: isoDate,
  endDate: isoDate.optional(),
  notes: z.string().max(500).optional(),
};

const NOT_CONFIRMED: Record<string, string> = {
  missing:
    "not booked: there is no previewed booking waiting. Call preview_booking, read the summary to the user and wait for their yes.",
  same_turn:
    "not booked: the user hasn't answered the summary yet. Ask them to confirm and wait for their reply.",
  expired: "not booked: the summary is more than 30 minutes old. Call preview_booking again and ask again.",
};

/** Same booking details, ignoring free-text notes. */
const sameBooking = (x: Record<string, unknown>, y: Record<string, unknown>) => {
  const key = (o: Record<string, unknown>) =>
    JSON.stringify(
      Object.entries(o)
        .filter(([k, v]) => k !== "notes" && v !== undefined && v !== null)
        .sort(([p], [q]) => p.localeCompare(q)),
    );
  return key(x) === key(y);
};

const viaGateway = async (
  ctx: ToolContext,
  method: Method,
  path: string,
  body?: unknown,
): Promise<ToolOutcome> => {
  const r = await ctx.gateway.call(method, path, ctx.user.token, body);
  const message = (r.data as { message?: string } | null)?.message;
  return {
    ok: r.ok,
    detail: r.ok ? "ok" : (message ?? `request failed (${r.status || "no response"})`),
    data: r.data,
  };
};

// NOTE: the caller's identity (household id, worker id, role) is never a tool argument;
// the downstream API derives it from the forwarded JWT.
const DEFS: Record<ToolName, ToolDef> = {
  search_knowledge: {
    description:
      "Search the SahaAI help centre (FAQ and policies: booking, hourly pricing, attendance, payments, reviews, complaints, reliability score, cancellation, profiles, accounts). Call this before answering any question about how SahaAI works.",
    schema: z.object({ query: z.string().min(1).max(500) }),
    async run({ query }, ctx) {
      const hits = await ctx.retriever.retrieveKnowledge({
        target: "knowledge",
        query,
        k: 4,
        filters: {},
        ...(ctx.lang ? { lang: ctx.lang } : {}),
      });
      return {
        ok: true,
        detail: "ok",
        data: hits.map((h) => ({ title: h.title, content: h.content.slice(0, 1200) })),
      };
    },
  },
  find_workers: {
    description:
      "Find and rank workers matching a need. Filters are optional. If the user names a specific worker, put the name exactly as they said it (any script, e.g. 'सुनीता देवी') in `name`.",
    schema: z.object({
      query: z.string().max(500).optional(), // what they need, e.g. "deep cleaning in Kothrud"
      name: z.string().max(100).optional(), // a specific worker the user named

      serviceType: z.enum(SERVICE_TYPES).optional(),
      city: z.string().max(80).optional(),
      day: z
        .enum(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"])
        .optional(),
      slot: z.string().max(30).optional(),
    }),
    async run(a, ctx) {
      const filters = {
        ...(a.serviceType ? { serviceType: a.serviceType } : {}),
        ...(a.city ? { city: a.city } : {}),
        ...(a.day ? { availability: { day: a.day, ...(a.slot ? { slot: a.slot } : {}) } } : {}),
      };
      let hits;
      if (a.name) {
        // Look the person up by name (Devanagari or any spelling), not by meaning
        const latin = devanagariToLatin(a.name);
        const byName = async (f: typeof filters) =>
          (await ctx.retriever.retrieveWorkers({ target: "workers", query: `${latin} ${a.query ?? ""}`.trim(), k: 30, filters: f }))
            .map((h) => ({ h, score: nameScore(a.name!, h.fullName ?? "") }))
            .filter((x) => x.score > 0)
            .sort((x, y) => y.score - x.score);
        let named = await byName(filters);
        if (!named.length && Object.keys(filters).length) named = await byName({}); // the filters may be what excluded them
        const best = named[0]?.score ?? 0;
        hits = named.filter((x) => x.score === best).slice(0, MAX_WORKER_RESULTS).map((x) => x.h);
        if (!hits.length) {
          return { ok: true, detail: "ok", workers: [], data: { matches: [], note: `No worker named "${a.name}" was found.` } };
        }
      } else {
        const query = a.query?.trim() || [a.serviceType, a.city].filter(Boolean).join(" ") || "domestic worker";
        hits = await ctx.retriever.retrieveWorkers({ target: "workers", query, k: MAX_WORKER_RESULTS, filters });
      }
      return {
        ok: true,
        detail: "ok",
        workers: hits.map(
          (h): WorkerCardData => ({
            id: h.id,
            user_id: h.userId,
            full_name: h.fullName ?? null,
            service_type: h.serviceType,
            bio: h.bio,
            skills: h.skills,
            experience_years: h.experienceYears,
            city: h.city,
            area: h.area,
            hourly_rate: h.hourlyRate,
            avg_rating: h.avgRating,
            reliability_score: h.reliabilityScore,
            is_verified: h.isVerified ?? false,
          }),
        ),
        data: hits.map((h) => ({
          workerId: h.userId,
          name: h.fullName ?? null,
          serviceType: h.serviceType,
          skills: h.skills,
          city: h.city,
          area: h.area,
          hourlyRate: h.hourlyRate,
          experienceYears: h.experienceYears,
          avgRating: h.avgRating,
          reliabilityScore: h.reliabilityScore,
        })),
      };
    },
  },
  list_my_bookings: {
    description: "List the caller's bookings.",
    schema: z.object({}),
    run: (_a, ctx) => viaGateway(ctx, "GET", "/api/v1/bookings/my"),
  },
  preview_booking: {
    description:
      "STEP 1 of booking (household only). Checks a booking and saves it as waiting for the user's yes; returns a summary and the wallet deposit it needs. Nothing is booked. Every booking needs a daily time slot: for one_time/recurring give startTime AND endTime (HH:MM; presets: morning 07:00-11:00, afternoon 12:00-16:00, evening 17:00-21:00). scheduleType 'hourly' instead needs hours (0.5-12) and startTime. Ask the user for the date or time if they haven't said it. Pass workerName so the summary can name them.",
    schema: z.object({ ...bookingFields, workerName: z.string().max(100).optional() }),
    async run({ workerName, ...a }, ctx) {
      const { notes: _notes, ...details } = a;
      const quote = await viaGateway(ctx, "POST", "/api/v1/wallet/deposit-quote", details);
      if (!quote.ok) return quote;
      const q = ((quote.data as { data?: Record<string, number> } | null)?.data ?? {}) as Record<string, number>;
      const shortfall = Number(q.shortfall ?? 0);
      // Only the amount that will actually be held, stated plainly (a "shortfall: 0" field got read out as "₹0 deposit")
      const deposit =
        shortfall > 0
          ? { deposit_needed_rs: q.amount, wallet_balance_rs: q.available, must_add_rs: shortfall }
          : { deposit_held_from_wallet_rs: q.amount, deposit_percent: q.percent };

      if (ctx.confirmations && shortfall <= 0) {
        // Same booking already read out in an earlier turn: the user's latest message IS the answer.
        // (Without this the model tends to re-preview on "हो" / "हाँ" and ask again in a loop.)
        const pending = await ctx.confirmations.latest(ctx.turnId ?? "");
        if (pending.ok && sameBooking(pending.args, a)) {
          return {
            ok: true,
            detail: "already shown to the user",
            data: {
              booked: false,
              already_shown: true,
              next_step:
                "The user already heard this exact summary. Their latest message is their answer: if it means yes (yes, ok, haan, हाँ, हो, होय, ठीक है, ठीक आहे, चालेल, कर दो, करा), call create_booking NOW. If it means no, ask what to change.",
            },
          };
        }
        await ctx.confirmations.save(a, ctx.turnId ?? "");
      }
      return {
        ok: true,
        detail: "preview only: nothing booked",
        data: {
          booked: false,
          worker: workerName ?? null,
          details,
          ...deposit,
          next_step:
            shortfall > 0
              ? `The wallet doesn't have enough for the deposit. Tell the user to add Rs ${shortfall} in the app (Payments > Wallet > Add money), then ask again. Do not ask to confirm yet.`
              : `Read this summary to the user in their language: worker name, service, date, time, and that Rs ${q.amount} will be held from their wallet as a deposit. Ask them to confirm. Call create_booking only after they say yes in their NEXT message.`,
        },
      };
    },
  },
  create_booking: {
    description:
      "STEP 2 of booking (household only). Books exactly what preview_booking saved. Takes no details. Only call it when the user's latest message clearly agrees to the summary you read out (yes / ok / haan / हाँ / हो / ठीक है / book it). If they want changes, call preview_booking again instead. If the API says the slot clashes or is outside the worker's availability, tell the user and ask for another time.",
    schema: z.object({}),
    async run(_a, ctx) {
      if (!ctx.confirmations) return { ok: false, detail: NOT_CONFIRMED.missing!, data: null };
      const claim = await ctx.confirmations.latest(ctx.turnId ?? "");
      if (!claim.ok) return { ok: false, detail: NOT_CONFIRMED[claim.reason] ?? "not booked", data: null };
      await ctx.confirmations.markUsed(claim.id); // one "yes" books once, even if the API call fails
      return viaGateway(ctx, "POST", "/api/v1/bookings", claim.args);
    },
  },
  update_booking_status: {
    description: "Accept, reject, complete or cancel a booking.",
    schema: z.object({
      bookingId: objectId,
      status: z.enum(["accepted", "rejected", "completed", "cancelled"]),
    }),
    run: (a, ctx) =>
      viaGateway(ctx, "PATCH", `/api/v1/bookings/${a.bookingId}/status`, { status: a.status }),
  },
  get_attendance: {
    description: "Show attendance records and a summary (days present/absent, hours, amount due) for a booking.",
    schema: z.object({
      bookingId: objectId,
      month: z.string().regex(/^\d{4}-\d{2}$/, "must be YYYY-MM").optional(),
    }),
    run: (a, ctx) =>
      viaGateway(ctx, "GET", `/api/v1/bookings/${a.bookingId}/attendance${a.month ? `?month=${a.month}` : ""}`),
  },
  mark_attendance: {
    description:
      "Mark a worker present or absent on a date for a booking. Only the booking owner (household) can do this.",
    schema: z.object({
      bookingId: objectId,
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD"),
      status: z.enum(["present", "absent"]),
      hours: z.number().min(0).max(24).optional(),
    }),
    run: ({ bookingId, ...body }, ctx) =>
      viaGateway(ctx, "PUT", `/api/v1/bookings/${bookingId}/attendance`, body),
  },
  request_attendance: {
    description:
      "Worker only: ask the owner to confirm attendance for a date they weren't around to mark. A short explanatory note is required, e.g. 'Owner not present'.",
    schema: z.object({
      bookingId: objectId,
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD"),
      note: z.string().min(1).max(500),
    }),
    run: ({ bookingId, ...body }, ctx) =>
      viaGateway(ctx, "POST", `/api/v1/bookings/${bookingId}/attendance/request`, body),
  },
  respond_attendance_request: {
    description: "Owner only: approve or reject a worker's attendance request for a date.",
    schema: z.object({
      bookingId: objectId,
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD"),
      decision: z.enum(["approve", "reject"]),
    }),
    run: ({ bookingId, date, decision }, ctx) =>
      viaGateway(ctx, "PATCH", `/api/v1/bookings/${bookingId}/attendance/${date}/request`, { decision }),
  },
  get_salary: {
    description:
      "Show the salary for a booking and month, calculated live from attendance: agreed pay (hourly / per visit / monthly with paid leaves), earned so far, projected for the month, deductions for absences, amount paid and balance due. Use it for questions like 'how much do I owe' or 'how much have I earned'.",
    schema: z.object({
      bookingId: objectId,
      month: z.string().regex(/^\d{4}-\d{2}$/, "must be YYYY-MM").optional(),
    }),
    run: async (a, ctx) => {
      const r = await viaGateway(ctx, "GET", `/api/v1/bookings/${a.bookingId}/salary${a.month ? `?month=${a.month}` : ""}`);
      // The day-by-day list is for the app's chart; the model only needs the totals
      if (r.ok && r.data && typeof r.data === "object") {
        const { daily: _daily, ...summary } = r.data as Record<string, unknown>;
        return { ...r, data: summary };
      }
      return r;
    },
  },
  record_cash_payment: {
    description:
      "Household only: record a salary payment made in CASH (outside the app) for a booking and month. Online payments can't be made from chat: tell the user to open the booking and tap Pay (Razorpay checkout: UPI, card, netbanking).",
    schema: z.object({
      bookingId: objectId,
      amount: z.number().positive().max(1_000_000),
      month: z.string().regex(/^\d{4}-\d{2}$/, "must be YYYY-MM").optional(),
      note: z.string().max(300).optional(),
    }),
    run: (a, ctx) => viaGateway(ctx, "POST", "/api/v1/payments/cash", a),
  },
  submit_review: {
    description: "Submit a rating and comment for a completed booking (household only).",
    schema: z.object({
      bookingId: objectId,
      rating: z.number().int().min(1).max(5),
      comment: z.string().max(1000).optional(),
    }),
    run: (a, ctx) => viaGateway(ctx, "POST", "/api/v1/reviews", a),
  },
  file_complaint: {
    description:
      "Household only: FILE a complaint against a worker. It is saved at once and shows in the app under Complaints, where the SahaAI team reviews it. Use the user's own words for description. Give workerName exactly as the user said it (any script), or workerId; bookingId if known. If the user hasn't said what went wrong, ask first.",
    schema: z.object({
      description: z.string().min(5).max(4000),
      workerName: z.string().max(100).optional(),
      workerId: objectId.optional(),
      bookingId: objectId.optional(),
    }),
    async run(a, ctx) {
      let workerId = a.workerId;
      let bookingId = a.bookingId;
      let workerName: string | null = null;
      if (!workerId) {
        if (!a.workerName) return { ok: false, detail: "ask the user which worker the complaint is about", data: null };
        // The complaint is about someone they booked: find them among the household's own bookings
        const r = await ctx.gateway.call("GET", "/api/v1/bookings/my", ctx.user.token);
        const list = ((r.data as { data?: any[] } | null)?.data ?? []) as any[];
        const scored = list
          .map((b) => ({ b, score: nameScore(a.workerName!, b.worker_name ?? "") }))
          .filter((x) => x.score > 0)
          .sort((x, y) => y.score - x.score);
        if (!scored.length) {
          return { ok: false, detail: `no booking with a worker named "${a.workerName}" was found`, data: null };
        }
        const best = scored.filter((x) => x.score === scored[0]!.score);
        const ids = new Set(best.map((x) => String(x.b.worker_id)));
        if (ids.size > 1) {
          return {
            ok: false,
            detail: "more than one worker matches that name: ask which one",
            data: { candidates: [...new Set(best.map((x) => x.b.worker_name))] },
          };
        }
        workerId = String(best[0]!.b.worker_id);
        workerName = best[0]!.b.worker_name ?? null;
        bookingId ??= String(best[0]!.b.id ?? best[0]!.b._id); // newest booking with them
      }
      const r = await viaGateway(ctx, "POST", "/api/v1/complaints", { workerId, bookingId, description: a.description });
      if (!r.ok) return r;
      const c = ((r.data as { data?: Record<string, unknown> } | null)?.data ?? {}) as Record<string, unknown>;
      return {
        ...r,
        detail: "complaint filed",
        data: { filed: true, complaint_id: c.id ?? c._id, worker: workerName, status: c.status ?? "open", where_to_see_it: "Complaints tab in the app" },
      };
    },
  },
  list_my_complaints: {
    description: "List the complaints the user has filed (household) or that concern them, with their status (open / reviewing / resolved).",
    schema: z.object({}),
    run: (_a, ctx) => viaGateway(ctx, "GET", "/api/v1/complaints/my"),
  },
  get_wallet: {
    description:
      "Show the user's SahaAI wallet: balance, money held as booking deposits, recent activity; for workers also the payout method and payouts.",
    schema: z.object({}),
    async run(_a, ctx) {
      const r = await viaGateway(ctx, "GET", "/api/v1/wallet");
      if (!r.ok) return r;
      const w = ((r.data as { data?: any } | null)?.data ?? {}) as any;
      return {
        ...r,
        data: {
          // held deposits are NOT part of the balance: they were already taken out of it
          available_balance_rs: w.balance,
          locked_in_booking_deposits_rs_not_included_in_balance: w.held,
          deposits: w.deposits,
          payout_method: w.payout_method?.label ?? null,
          auto_payout: w.auto_payout,
          recent: (w.entries ?? []).slice(0, 5),
          payouts: (w.payouts ?? []).slice(0, 3),
        },
      };
    },
  },
  preview_salary_payment: {
    description:
      "STEP 1 of paying a worker's salary FROM THE WALLET (household only). Checks the amount due for the booking and month and whether the wallet covers it, and saves the payment as waiting for the user's yes. Nothing is paid yet. Use list_my_bookings to get bookingId. amount is optional (default: the full amount due).",
    schema: z.object({
      bookingId: objectId,
      month: z.string().regex(/^\d{4}-\d{2}$/, "must be YYYY-MM").optional(),
      amount: z.number().positive().max(1_000_000).optional(),
    }),
    async run(a, ctx) {
      const sal = await viaGateway(ctx, "GET", `/api/v1/bookings/${a.bookingId}/salary${a.month ? `?month=${a.month}` : ""}`);
      if (!sal.ok) return sal;
      const s = ((sal.data as { data?: any } | null)?.data ?? {}) as any;
      const due = Number(s.balance_due ?? 0);
      const month = a.month ?? s.month;
      if (due < 1) return { ok: true, detail: "nothing due", data: { nothing_due: true, month } };
      const amount = Math.min(a.amount ?? due, due);
      const wal = await viaGateway(ctx, "GET", "/api/v1/wallet");
      const balance = Number(((wal.data as { data?: any } | null)?.data ?? {}).balance ?? 0);
      if (balance < amount) {
        return {
          ok: true,
          detail: "wallet too low",
          data: { due_rs: due, wallet_balance_rs: balance, must_add_rs: Math.ceil(amount - balance), month,
            next_step: `Tell the user to add Rs ${Math.ceil(amount - balance)} in the app (Payments > Wallet > Add money) first, or pay by UPI/card from the booking page.` },
        };
      }
      if (ctx.confirmations) await ctx.confirmations.save({ bookingId: a.bookingId, month, amount }, ctx.turnId ?? "", Date.now(), "wallet_payment");
      return {
        ok: true,
        detail: "preview only: nothing paid",
        data: {
          paid: false, month, amount_rs: amount, due_rs: due, wallet_balance_rs: balance,
          next_step: `Tell the user: Rs ${amount} salary for ${month} will be paid from their wallet to the worker. Ask them to confirm. Call confirm_payment only after they say yes in their NEXT message.`,
        },
      };
    },
  },
  preview_withdrawal: {
    description:
      "STEP 1 of a worker withdrawing their earnings to their bank/UPI (worker only). Checks the balance and payout method and saves the withdrawal as waiting for the user's yes. Nothing is sent yet. amount is optional (default: the whole balance).",
    schema: z.object({ amount: z.number().positive().max(1_000_000).optional() }),
    async run(a, ctx) {
      const wal = await viaGateway(ctx, "GET", "/api/v1/wallet");
      if (!wal.ok) return wal;
      const w = ((wal.data as { data?: any } | null)?.data ?? {}) as any;
      const balance = Number(w.balance ?? 0);
      if (!w.payout_method) {
        return { ok: true, detail: "no payout method", data: { balance_rs: balance,
          next_step: "Tell the worker to add their UPI ID or bank account first: Earnings > Wallet > Payout method." } };
      }
      if (balance < 1) return { ok: true, detail: "nothing to withdraw", data: { balance_rs: balance } };
      const amount = Math.min(a.amount ?? balance, balance);
      if (ctx.confirmations) await ctx.confirmations.save({ amount }, ctx.turnId ?? "", Date.now(), "withdraw");
      return {
        ok: true,
        detail: "preview only: nothing sent",
        data: {
          sent: false, amount_rs: amount, balance_rs: balance, to: w.payout_method.label,
          next_step: `Tell the worker: Rs ${amount} will be sent to ${w.payout_method.label}. Ask them to confirm. Call confirm_payment only after they say yes in their NEXT message.`,
        },
      };
    },
  },
  confirm_payment: {
    description:
      "STEP 2 for money: carries out exactly what preview_salary_payment or preview_withdrawal saved. Takes no details. Only call it when the user's latest message clearly agrees (yes / ok / haan / हाँ / हो / होय / ठीक है / pay it / send it).",
    schema: z.object({}),
    async run(_a, ctx) {
      if (!ctx.confirmations) return { ok: false, detail: "not paid: nothing is waiting for confirmation", data: null };
      const kinds: PendingKind[] = ctx.user.role === "worker" ? ["withdraw"] : ["wallet_payment"];
      const claim = await ctx.confirmations.latest(ctx.turnId ?? "", Date.now(), kinds);
      if (!claim.ok) {
        const why: Record<string, string> = {
          missing: "not paid: nothing is waiting for confirmation. Preview it first and ask the user.",
          same_turn: "not paid: the user hasn't answered yet. Ask them to confirm and wait for their reply.",
          expired: "not paid: the summary is more than 30 minutes old. Preview it again.",
        };
        return { ok: false, detail: why[claim.reason] ?? "not paid", data: null };
      }
      await ctx.confirmations.markUsed(claim.id); // one yes moves money once
      return claim.kind === "withdraw"
        ? viaGateway(ctx, "POST", "/api/v1/wallet/withdraw", claim.args)
        : viaGateway(ctx, "POST", "/api/v1/payments/wallet", claim.args);
    },
  },
};

export const getToolDef = (name: ToolName) => DEFS[name];

export const toolSpecsForRole = (role: string): ToolSpec[] =>
  (Object.keys(DEFS) as ToolName[])
    .filter((n) => (TOOL_POLICY[n].roles as readonly string[]).includes(role))
    .map((n) => ({ name: n, description: DEFS[n].description, schema: DEFS[n].schema }));
