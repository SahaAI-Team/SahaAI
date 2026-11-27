import { ForbiddenToolError } from "../../errors.js";

export type Role = "household" | "worker" | "admin";
export const ROLES: readonly Role[] = ["household", "worker", "admin"];

/** Server-side source of truth. Mirrors the role gates on the main API routes. */
export const TOOL_POLICY = {
  search_knowledge: { roles: ["household", "worker", "admin"], mutating: false },
  find_workers: { roles: ["household", "admin"], mutating: false },
  list_my_bookings: { roles: ["household", "worker", "admin"], mutating: false },
  preview_booking: { roles: ["household"], mutating: false }, // summary + deposit, books nothing
  create_booking: { roles: ["household"], mutating: true }, // needs a confirmation from an earlier turn
  update_booking_status: { roles: ["household", "worker", "admin"], mutating: true },
  get_attendance: { roles: ["household", "worker"], mutating: false },
  mark_attendance: { roles: ["household"], mutating: true }, // only the owner marks attendance
  request_attendance: { roles: ["worker"], mutating: true }, // worker asks the owner to confirm a day
  respond_attendance_request: { roles: ["household"], mutating: true },
  get_salary: { roles: ["household", "worker"], mutating: false }, // live salary from attendance
  record_cash_payment: { roles: ["household"], mutating: true }, // online payment needs the in-app Razorpay checkout
  submit_review: { roles: ["household"], mutating: true },
  file_complaint: { roles: ["household"], mutating: true }, // saved at once, shows under Complaints
  list_my_complaints: { roles: ["household", "worker"], mutating: false },
  get_wallet: { roles: ["household", "worker"], mutating: false },
  preview_salary_payment: { roles: ["household"], mutating: false }, // saves a pending payment, pays nothing
  preview_withdrawal: { roles: ["worker"], mutating: false }, // saves a pending withdrawal, sends nothing
  confirm_payment: { roles: ["household", "worker"], mutating: true }, // needs a preview from an earlier turn
} as const satisfies Record<string, { roles: readonly Role[]; mutating: boolean }>;

export type ToolName = keyof typeof TOOL_POLICY;

export const isKnownTool = (name: string): name is ToolName => Object.hasOwn(TOOL_POLICY, name);

export const isToolAllowed = (role: string, name: string): boolean =>
  isKnownTool(name) && (TOOL_POLICY[name].roles as readonly string[]).includes(role);

/** Called at execution time with the role from the verified JWT, never from model output. */
export const assertToolAllowed = (role: string, name: string): void => {
  if (!isToolAllowed(role, name)) throw new ForbiddenToolError(name, role);
};
