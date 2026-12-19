export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

interface ChatCompletionBody {
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  max_tokens?: number;
  temperature?: number;
  reasoning_effort?: string;
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: { content?: string | null };
    delta?: { content?: string | null };
  }>;
  error?: { code?: string; message?: string; param?: string; reason?: string };
  request_id?: string;
}

const BASE_URL = (process.env.FREEAI_BASE_URL || "https://www.freeai.com/api/v1").replace(/\/+$/, "");
const MODEL = process.env.FREEAI_MODEL || "auto/chat:free";
const TIMEOUT_MS = Number(process.env.FREEAI_TIMEOUT_MS || 90_000);

export class FreeAIError extends Error {
  status: number;
  code?: string;
  retryAfter?: number;
  requestId?: string;

  constructor(message: string, status: number, code?: string, retryAfter?: number, requestId?: string) {
    super(message);
    this.name = "FreeAIError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
    this.requestId = requestId;
  }
}

interface PendingResponse {
  response: Response;
  dispose: () => void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

async function readError(response: Response): Promise<{ message: string; code?: string; retryAfter?: number; requestId?: string }> {
  const raw = await response.text().catch(() => "");
  let parsed: ChatCompletionResponse | undefined;
  try {
    parsed = JSON.parse(raw) as ChatCompletionResponse;
  } catch {
    // Non-JSON error body.
  }

  return {
    message: parsed?.error?.message || raw.slice(0, 300) || `FreeAI returned HTTP ${response.status}`,
    code: parsed?.error?.code,
    retryAfter: parseRetryAfter(response.headers.get("retry-after")),
    requestId: parsed?.request_id || response.headers.get("x-request-id") || undefined,
  };
}

function shouldRetry(status: number, retryAfter?: number) {
  if (status === 429) return retryAfter === undefined || retryAfter <= 10;
  return status === 502 || status === 503 || status === 504;
}

function withoutReasoningEffort(body: ChatCompletionBody): ChatCompletionBody {
  const { reasoning_effort: _reasoningEffort, ...rest } = body;
  return rest;
}

async function requestCompletion(
  body: ChatCompletionBody,
  signal: AbortSignal | undefined,
  attempt = 0
): Promise<PendingResponse> {
  const apiKey = process.env.FREEAI_API_KEY;
  if (!apiKey) {
    throw new FreeAIError("FREEAI_API_KEY is not configured", 500, "missing_api_key");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const onAbort = () => controller.abort();

  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });

  const dispose = () => {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onAbort);
  };

  try {
    const response = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const error = await readError(response);
      const retryAfter = error.retryAfter;
      dispose();

      if (attempt < 2 && shouldRetry(response.status, retryAfter)) {
        const delay = retryAfter ?? (response.status === 429 ? 2 : 1) * 2 ** attempt;
        await sleep(Math.min(delay, 10) * 1000);
        return requestCompletion(body, signal, attempt + 1);
      }

      // FreeAI occasionally rejects a request at the upstream provider even when
      // it is valid. Retry once; on a second rejection, drop reasoning_effort in
      // case the routed model does not support it.
      const rejected = response.status === 400 && (
        error.code === "request_rejected" ||
        error.code === "unsupported_parameter" ||
        error.code === "invalid_parameter"
      );
      if (attempt < 2 && rejected) {
        await sleep(error.code === "request_rejected" ? 400 : 200);
        const nextBody = error.code === "request_rejected" && attempt === 0
          ? body
          : withoutReasoningEffort(body);
        return requestCompletion(nextBody, signal, attempt + 1);
      }

      throw new FreeAIError(error.message, response.status, error.code, retryAfter, error.requestId);
    }

    return { response, dispose };
  } catch (error) {
    dispose();
    if (error instanceof FreeAIError) throw error;
    if (controller.signal.aborted) {
      throw new FreeAIError(
        signal?.aborted ? "Request cancelled" : "FreeAI request timed out",
        504,
        signal?.aborted ? "cancelled" : "upstream_timeout"
      );
    }
    throw new FreeAIError("Could not reach FreeAI", 502, "network_error");
  }
}

function parseEvent(event: string): string | "done" | null {
  const data = event
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");

  if (!data) return null;
  if (data === "[DONE]") return "done";

  let payload: ChatCompletionResponse;
  try {
    payload = JSON.parse(data) as ChatCompletionResponse;
  } catch {
    return null;
  }

  if (payload.error) {
    throw new FreeAIError(payload.error.message || "FreeAI stream error", 502, payload.error.code);
  }

  const content = payload.choices?.[0]?.delta?.content;
  return typeof content === "string" && content.length > 0 ? content : null;
}

export interface StreamOptions {
  maxTokens?: number;
  temperature?: number;
  reasoningEffort?: string;
  signal?: AbortSignal;
}

/**
 * Yields text deltas from a FreeAI chat completion.
 * The caller can forward each delta directly to its own SSE/plain-text stream.
 */
export async function* streamChat(
  messages: ChatMessage[],
  options: StreamOptions = {}
): AsyncGenerator<string> {
  const { response, dispose } = await requestCompletion(
    {
      model: MODEL,
      messages,
      stream: true,
      max_tokens: options.maxTokens ?? 1200,
      temperature: options.temperature ?? 0.25,
      reasoning_effort: options.reasoningEffort ?? "none",
    },
    options.signal
  );

  const reader = response.body?.getReader();
  if (!reader) {
    dispose();
    throw new FreeAIError("FreeAI returned an empty response body", 502, "empty_body");
  }

  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      let boundary = buffer.match(/\r?\n\r?\n/);
      while (boundary && boundary.index !== undefined) {
        const event = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);

        const result = parseEvent(event);
        if (result === "done") return;
        if (result) yield result;

        boundary = buffer.match(/\r?\n\r?\n/);
      }
    }

    if (buffer.trim()) {
      const result = parseEvent(buffer);
      if (result && result !== "done") yield result;
    }
  } finally {
    dispose();
    reader.releaseLock();
  }
}

export interface TextOptions {
  maxTokens?: number;
  temperature?: number;
  reasoningEffort?: string;
  signal?: AbortSignal;
}

/** Non-streaming completion, used for small planning/classification calls. */
export async function completeText(messages: ChatMessage[], options: TextOptions = {}): Promise<string> {
  const { response, dispose } = await requestCompletion(
    {
      model: MODEL,
      messages,
      stream: false,
      max_tokens: options.maxTokens ?? 400,
      temperature: options.temperature ?? 0,
      reasoning_effort: options.reasoningEffort ?? "none",
    },
    options.signal
  );

  try {
    const payload = (await response.json()) as ChatCompletionResponse;
    if (payload.error) {
      throw new FreeAIError(payload.error.message || "FreeAI error", 502, payload.error.code);
    }
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string") {
      throw new FreeAIError("FreeAI returned an empty completion", 502, "empty_completion");
    }
    return content;
  } finally {
    dispose();
  }
}
