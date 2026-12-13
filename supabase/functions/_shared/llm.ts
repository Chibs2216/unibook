
const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
const DEFAULT_MODEL = "gemini-2.5-flash";
const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-5-5";

export const AI_MODELS = [
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "Best quality, slowest", thinkingBudget: 256, extraOutput: 1024 },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", hint: "Balanced", thinkingBudget: 512, extraOutput: 0 },
  { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite", hint: "Fastest, cheapest", thinkingBudget: 512, extraOutput: 0 },
] as const;
export type AiModelId = typeof AI_MODELS[number]["id"];
export const AI_MODEL_IDS: readonly string[] = AI_MODELS.map((m) => m.id);

export function defaultModel(): string {
  return Deno.env.get("AI_MODEL") || DEFAULT_MODEL;
}

export function resolveModel(requested: unknown): string | null {
  if (requested === undefined || requested === null || requested === "") return defaultModel();
  if (typeof requested === "string" && AI_MODEL_IDS.includes(requested)) return requested;
  return null;
}
export const INVALID_MODEL_MESSAGE = `Choose one of: ${AI_MODELS.map((m) => m.id).join(", ")}.`;
const TIMEOUT_MS = 90_000;

export type Part = { type: "text"; text: string } | { type: "pdf"; base64: string; name?: string };
export type Msg = { role: "user" | "assistant"; content: string | Part[] };

export type LLMResult =
  | { ok: true; text: string; model: string }
  | { ok: false; kind: "unconfigured" | "unreachable" | "busy" | "error"; status?: number };

const vertexApiKey = () => Deno.env.get("GCP_API_KEY") || Deno.env.get("AI_API_KEY") || "";
const isVertex = () => (Deno.env.get("AI_PROVIDER") || "").toLowerCase() === "vertex";

export function isConfigured(): boolean {
  if (isVertex()) return Boolean(vertexApiKey() || Deno.env.get("GCP_SERVICE_ACCOUNT_JSON"));
  return Boolean(Deno.env.get("AI_API_KEY") || Deno.env.get("ANTHROPIC_API_KEY"));
}

function effortConfig(model: string): Record<string, unknown> {
  return /^claude-(haiku|sonnet|opus)-[5-9]|^claude-(fable|mythos)-/.test(model) ? { output_config: { effort: "low" } } : {};
}

function fromStatus(status: number): LLMResult {
  if (status === 429 || status === 529 || status >= 500) return { ok: false, kind: "busy", status };
  return { ok: false, kind: "error", status };
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<Response | null> {
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return null;
  }
}

export async function callLLM(opts: {
  system: string;
  messages: Msg[];
  maxTokens: number;
  anthropicDefaultModel?: string;
  model?: string;
}): Promise<LLMResult> {
  if (isVertex()) return await callVertex(opts);
  const aiKey = Deno.env.get("AI_API_KEY");
  if (aiKey) return await callOpenAICompat(aiKey, opts);
  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (anthropicKey) return await callAnthropic(anthropicKey, opts);
  return { ok: false, kind: "unconfigured" };
}

async function callOpenAICompat(apiKey: string, opts: { system: string; messages: Msg[]; maxTokens: number; model?: string }): Promise<LLMResult> {
  const base = (Deno.env.get("AI_BASE_URL") || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const isGemini = base.includes("generativelanguage.googleapis.com");
  const model = isGemini && opts.model ? opts.model : defaultModel();

  const messages: unknown[] = [{ role: "system", content: opts.system }];
  for (const m of opts.messages) {
    if (typeof m.content === "string") { messages.push({ role: m.role, content: m.content }); continue; }
    messages.push({
      role: m.role,
      content: m.content.map((p) =>
        p.type === "text"
          ? { type: "text", text: p.text }
          : { type: "file", file: { filename: p.name || "material.pdf", file_data: `data:application/pdf;base64,${p.base64}` } }
      ),
    });
  }

  const res = await post(`${base}/chat/completions`, { authorization: `Bearer ${apiKey}` }, {
    model,
    messages,
    max_tokens: opts.maxTokens,
    ...(isGemini ? { reasoning_effort: "low" } : {}),
  });
  if (!res) return { ok: false, kind: "unreachable" };
  if (!res.ok) {
    console.error("llm error", res.status, (await res.text()).slice(0, 300));
    return fromStatus(res.status);
  }
  const data = await res.json().catch(() => null);
  const text = String(data?.choices?.[0]?.message?.content ?? "").trim();
  if (!text) return { ok: false, kind: "error", status: 200 };
  return { ok: true, text, model };
}

async function callAnthropic(apiKey: string, opts: { system: string; messages: Msg[]; maxTokens: number; anthropicDefaultModel?: string }): Promise<LLMResult> {
  const model = Deno.env.get("ANTHROPIC_MODEL") || opts.anthropicDefaultModel || DEFAULT_ANTHROPIC_MODEL;
  const messages = opts.messages.map((m) => ({
    role: m.role,
    content: typeof m.content === "string"
      ? m.content
      : m.content.map((p) =>
        p.type === "text"
          ? { type: "text", text: p.text }
          : { type: "document", source: { type: "base64", media_type: "application/pdf", data: p.base64 } }
      ),
  }));
  const res = await post("https://api.anthropic.com/v1/messages", { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }, {
    model, max_tokens: opts.maxTokens, system: opts.system, messages, ...effortConfig(model),
  });
  if (!res) return { ok: false, kind: "unreachable" };
  if (!res.ok) {
    console.error("anthropic error", res.status, (await res.text()).slice(0, 300));
    return fromStatus(res.status);
  }
  const data = await res.json().catch(() => null);
  const text = (data?.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n").trim();
  if (!text) return { ok: false, kind: "error", status: 200 };
  return { ok: true, text, model };
}

type SA = { client_email: string; private_key: string; project_id?: string };
let cachedToken: { token: string; exp: number } | null = null;
let cachedKey: { pem: string; key: CryptoKey } | null = null;

function b64url(data: ArrayBuffer | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function parseSA(): SA | null {
  try {
    const sa = JSON.parse(Deno.env.get("GCP_SERVICE_ACCOUNT_JSON") || "");
    if (typeof sa?.client_email === "string" && typeof sa?.private_key === "string") return sa;
  } catch {  }
  return null;
}

async function importKey(pem: string): Promise<CryptoKey> {
  if (cachedKey?.pem === pem) return cachedKey.key;
  const der = Uint8Array.from(atob(pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  cachedKey = { pem, key };
  return key;
}

async function getVertexToken(sa: SA): Promise<string | "unreachable" | null> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.exp - 60 > now) return cachedToken.token;
  try {
    const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = b64url(JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }));
    const key = await importKey(sa.private_key);
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claims}`));
    const assertion = `${header}.${claims}.${b64url(sig)}`;
    let res: Response;
    try {
      res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      return "unreachable";
    }
    if (!res.ok) {
      console.error("vertex token error", res.status, (await res.text().catch(() => "")).slice(0, 200));
      return null;
    }
    const data = await res.json().catch(() => null);
    if (!data?.access_token) { console.error("vertex token error: no access_token"); return null; }
    cachedToken = { token: data.access_token, exp: now + (Number(data.expires_in) || 3600) };
    return cachedToken.token;
  } catch (e) {
    console.error("vertex token mint failed:", e instanceof Error ? e.name : "error");
    return null;
  }
}

async function callVertex(opts: { system: string; messages: Msg[]; maxTokens: number; model?: string }): Promise<LLMResult> {
  const model = opts.model || defaultModel();
  let url: string;
  let auth: Record<string, string>;
  const apiKey = vertexApiKey();
  if (apiKey) {
    url = `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent`;
    auth = { "x-goog-api-key": apiKey };
  } else {
    const sa = parseSA();
    if (!sa) { console.error("vertex: no API key and GCP_SERVICE_ACCOUNT_JSON missing or invalid"); return { ok: false, kind: "unconfigured" }; }
    const project = Deno.env.get("GCP_PROJECT_ID") || sa.project_id;
    if (!project) { console.error("vertex: no GCP_PROJECT_ID and no project_id in key"); return { ok: false, kind: "unconfigured" }; }
    const location = Deno.env.get("GCP_LOCATION") || "us-central1";
    const host = location === "global" ? "aiplatform.googleapis.com" : `${location}-aiplatform.googleapis.com`;
    url = `https://${host}/v1/projects/${project}/locations/${location}/publishers/google/models/${model}:generateContent`;
    const token = await getVertexToken(sa);
    if (token === "unreachable") return { ok: false, kind: "unreachable" };
    if (!token) return { ok: false, kind: "error", status: 401 };
    auth = { authorization: `Bearer ${token}` };
  }

  const contents = opts.messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: typeof m.content === "string"
      ? [{ text: m.content }]
      : m.content.map((p) => p.type === "text" ? { text: p.text } : { inlineData: { mimeType: "application/pdf", data: p.base64 } }),
  }));
  const known = AI_MODELS.find((m) => m.id === model);
  const thinking = known
    ? { thinkingConfig: { thinkingBudget: known.thinkingBudget } }
    : /gemini-2\.5-flash/.test(model) ? { thinkingConfig: { thinkingBudget: 512 } } : {};
  const res = await post(url, auth, {
    systemInstruction: { parts: [{ text: opts.system }] },
    contents,
    generationConfig: { maxOutputTokens: opts.maxTokens + (known?.extraOutput ?? 0), ...thinking },
  });
  if (!res) return { ok: false, kind: "unreachable" };
  if (!res.ok) {
    if (res.status === 401 && !apiKey) cachedToken = null;
    console.error("vertex error", res.status, (await res.text()).slice(0, 300));
    return fromStatus(res.status);
  }
  const data = await res.json().catch(() => null);
  const parts = (data?.candidates?.[0]?.content?.parts ?? []) as { text?: string; thought?: boolean }[];
  const text = parts.filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
  if (!text) return { ok: false, kind: "error", status: 200 };
  return { ok: true, text, model };
}
