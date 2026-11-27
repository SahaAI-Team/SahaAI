export type Method = "GET" | "POST" | "PUT" | "PATCH";

export interface GatewayResult {
  ok: boolean;
  status: number;
  data: unknown;
}

export interface GatewayClient {
  call(
    method: Method,
    path: string,
    token: string,
    body?: unknown,
  ): Promise<GatewayResult>;
}

/** Calls the platform APIs through the gateway, as the caller (their JWT is forwarded). */
export class HttpGatewayClient implements GatewayClient {
  constructor(
    private baseUrl: string,
    private fetchImpl: typeof fetch = fetch,
    private timeoutMs = 8000,
  ) {}

  async call(method: Method, path: string, token: string, body?: unknown) {
    try {
      const res = await this.fetchImpl(new URL(path, this.baseUrl), {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const data = await res.json().catch(() => null);
      return { ok: res.ok, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: { message: "The service did not respond" } };
    }
  }
}
