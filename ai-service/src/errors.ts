export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "error",
  ) {
    super(message);
  }
}

export class ForbiddenToolError extends Error {
  constructor(
    public tool: string,
    public role: string,
  ) {
    super(`Role '${role}' may not call tool '${tool}'`);
  }
}
