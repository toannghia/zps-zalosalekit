/**
 * Các hãng AI dùng để tự trả lời khách. Danh mục lấy theo ZPS Bot: Claude gọi qua SDK chính thức của Anthropic,
 * các hãng còn lại qua API tương thích OpenAI Chat Completions (fetch thuần).
 * Khoá API do quản trị viên đơn vị nhập trong trang Trợ lý AI (lưu mã hoá), không lấy từ .env.
 */
import Anthropic from "@anthropic-ai/sdk";

export type ProviderId = "anthropic" | "openai" | "gemini" | "deepseek" | "openrouter" | "custom";

export type ProviderInfo = {
  label: string;
  kind: "anthropic" | "openai";
  needsKey: boolean;
  baseUrl: string;
  baseUrlEditable: boolean;
  models: { id: string; label: string }[];
};

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  anthropic: {
    label: "Anthropic Claude",
    kind: "anthropic",
    needsKey: true,
    baseUrl: "",
    baseUrlEditable: false,
    models: [
      { id: "claude-opus-5-5", label: "Claude Opus 5.5 — chất lượng cao nhất" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 — cân bằng" },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 — nhanh, rẻ" },
    ],
  },
  openai: {
    label: "OpenAI GPT",
    kind: "openai",
    needsKey: true,
    baseUrl: "https://api.openai.com/v1",
    baseUrlEditable: false,
    models: [
      { id: "gpt-4.1", label: "GPT-4.1" },
      { id: "gpt-4.1-mini", label: "GPT-4.1 mini" },
    ],
  },
  gemini: {
    label: "Google Gemini",
    kind: "openai",
    needsKey: true,
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    baseUrlEditable: false,
    models: [
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
    ],
  },
  deepseek: {
    label: "DeepSeek",
    kind: "openai",
    needsKey: true,
    baseUrl: "https://api.deepseek.com/v1",
    baseUrlEditable: false,
    models: [{ id: "deepseek-chat", label: "DeepSeek Chat" }],
  },
  openrouter: {
    label: "OpenRouter (nhiều hãng qua một khoá)",
    kind: "openai",
    needsKey: true,
    baseUrl: "https://openrouter.ai/api/v1",
    baseUrlEditable: false,
    models: [{ id: "qwen/qwen-2.5-72b-instruct", label: "Qwen 2.5 72B" }],
  },
  custom: {
    label: "Tương thích OpenAI khác (Ollama, vLLM… tự nhập URL)",
    kind: "openai",
    needsKey: false,
    baseUrl: "",
    baseUrlEditable: true,
    models: [],
  },
};

export const isProvider = (v: unknown): v is ProviderId => typeof v === "string" && Object.hasOwn(PROVIDERS, v);

export type ChatTurn = { role: "user" | "assistant"; content: string };
export type CompletionRequest = {
  provider: ProviderId;
  model: string;
  apiKey: string;
  baseUrl: string;
  system: { stable: string; dynamic: string };
  messages: ChatTurn[];
};
export type Completion = { text: string; tokensIn: number; tokensOut: number; model: string };

/** Mọi lời gọi AI đi qua giao diện này (test thay bằng AI giả). */
export interface AiClient {
  complete(req: CompletionRequest): Promise<Completion>;
}

export class AiError extends Error {}

const anthropicClients = new Map<string, Anthropic>();
function anthropicFor(apiKey: string) {
  let c = anthropicClients.get(apiKey);
  if (!c) {
    c = new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 });
    anthropicClients.set(apiKey, c);
  }
  return c;
}

async function completeAnthropic(req: CompletionRequest): Promise<Completion> {
  const res = await anthropicFor(req.apiKey).beta.messages.create({
    model: req.model,
    max_tokens: 4096,
    // Lời nhắn chat ngắn: effort thấp cho nhanh và rẻ. Mô hình từ chối thì máy chủ tự chuyển mô hình dự phòng.
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [
      { type: "text", text: req.system.stable, cache_control: { type: "ephemeral" } },
      { type: "text", text: req.system.dynamic },
    ],
    messages: req.messages,
  });
  if (res.stop_reason === "refusal") throw new AiError("AI từ chối trả lời");
  const text = res.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("\n")
    .trim();
  const u = res.usage;
  return {
    text,
    tokensIn: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
    tokensOut: u.output_tokens ?? 0,
    model: res.model,
  };
}

async function completeOpenAi(req: CompletionRequest): Promise<Completion> {
  const base = (PROVIDERS[req.provider].baseUrlEditable ? req.baseUrl : PROVIDERS[req.provider].baseUrl).replace(/\/$/, "");
  if (!base) throw new AiError("Chưa nhập địa chỉ máy chủ AI");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (req.apiKey) headers.authorization = `Bearer ${req.apiKey}`;
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ model: req.model, max_tokens: 1024, messages: [{ role: "system", content: `${req.system.stable}\n\n${req.system.dynamic}` }, ...req.messages] }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
    model?: string;
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  if (!res.ok) throw new AiError(`AI ${res.status}: ${data.error?.message ?? "lỗi không rõ"}`);
  return {
    text: String(data.choices?.[0]?.message?.content ?? "").trim(),
    tokensIn: data.usage?.prompt_tokens ?? 0,
    tokensOut: data.usage?.completion_tokens ?? 0,
    model: data.model ?? req.model,
  };
}

export const realAiClient: AiClient = {
  complete: (req) => (PROVIDERS[req.provider].kind === "anthropic" ? completeAnthropic(req) : completeOpenAi(req)),
};
