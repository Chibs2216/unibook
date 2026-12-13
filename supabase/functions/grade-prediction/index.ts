import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { callLLM, INVALID_MODEL_MESSAGE, isConfigured, resolveModel } from "../_shared/llm.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const RATE_LIMIT = Number(Deno.env.get("AI_ADVICE_RATE_LIMIT_PER_HOUR") || "4");

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}
function fail(status: number, code: string, message: string): Response {
  return json(status, { error: { code, message } });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail(405, "method_not_allowed", "Use POST.");

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return fail(401, "unauthenticated", "Sign in first.");
  const token = authHeader.replace(/^Bearer\s+/i, "");

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: claimsData, error: claimsError } = await admin.auth.getClaims(token);
  if (claimsError || !claimsData?.claims?.sub) return fail(401, "unauthenticated", "Your session has expired. Sign in again.");
  const userId = claimsData.claims.sub as string;

  const userClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: account } = await userClient.rpc("get_my_account");
  if (!account || account.status !== "active") return fail(403, "forbidden", "Your account is not active.");
  if (account.mfa?.required && !account.mfa?.satisfied) return fail(403, "mfa_required", "Verify with your authenticator app first.");
  if (account.role !== "student") return fail(403, "forbidden", "Grade insights are for student accounts.");

  let requested: unknown;
  try {
    const raw = await req.text();
    if (raw.length > 2000) return fail(413, "too_large", "That request is too large.");
    if (raw.trim()) { const b = JSON.parse(raw); if (b && typeof b === "object") requested = (b as { model?: unknown }).model; }
  } catch {  }
  const model = resolveModel(requested);
  if (!model) return fail(400, "invalid_model", INVALID_MODEL_MESSAGE);

  const { data: insights, error: insightsError } = await userClient.rpc("grade_insights");
  if (insightsError || !insights) {
    console.error("grade_insights failed", insightsError?.message);
    return fail(500, "internal", "Your grade insights couldn't be calculated.");
  }
  const courses = (insights.courses ?? []) as Record<string, unknown>[];
  if (!courses.length) return json(200, { insights, advice: null, reason: "no_grades" });

  const { data: setting } = await admin.from("app_settings").select("value").eq("key", "ai_summaries_enabled").maybeSingle();
  const configured = isConfigured();
  if ((setting && setting.value === false) || !configured) {
    return json(200, { insights, advice: null, reason: !configured ? "ai_unavailable" : "ai_disabled" });
  }

  const allowed = await admin.rpc("consume_ai_quota", { p_user: userId, p_feature: "grade-prediction", p_limit: RATE_LIMIT, p_window_seconds: 3600 });
  if (allowed.error) { console.error("quota check failed", allowed.error.message); return json(200, { insights, advice: null, reason: "ai_unavailable" }); }
  if (!allowed.data) return fail(429, "rate_limited", "You've reached the hourly limit for AI study advice. Your projections above are still up to date.");

  const compact = courses.map((c) => ({
    course: `${c.code} ${c.title}`,
    credits: c.credits,
    current_percent: c.current_pct,
    recent_percent: c.recent_pct,
    projected_percent: c.projected_pct,
    projected_letter: c.projected_letter,
    best_case_percent: c.best_case_pct,
    worst_case_percent: c.worst_case_pct,
    points_still_to_be_graded: c.remaining_points,
    next_letter: c.next_letter,
    average_needed_on_remaining_work_percent: c.needed_avg_pct,
    attendance_percent: c.attendance_pct,
    overdue_assignments: c.overdue,
    upcoming_assignments: c.upcoming,
    risk: c.risk,
  }));
  const system = [
    "You are the UniBook study coach for a university student.",
    "You are given projections already calculated from the student's released grades and attendance. Do not recalculate them or invent numbers, courses, deadlines or grades.",
    "Projections are estimates, not promises. Say so once, briefly.",
    "Write plain text, no markdown headings. Start with one or two sentences on the overall picture, then for each course that needs attention (risk watch or at_risk, an overdue assignment, low attendance, or a next grade within reach) give one short, concrete recommendation.",
    "Be encouraging and practical. Mention attendance only when it is below 85 percent. Keep the whole answer under 220 words. Reply in English.",
  ].join(" ");

  const r = await callLLM({
    system,
    messages: [{ role: "user", content: `Current GPA ${insights.current_gpa ?? "n/a"}, projected GPA ${insights.projected_gpa ?? "n/a"}.\n<courses>\n${JSON.stringify(compact)}\n</courses>` }],
    maxTokens: 1200,
    model,
    anthropicDefaultModel: "claude-sonnet-5-5",
  });
  if (!r.ok) {
    return json(200, { insights, advice: null, reason: r.kind === "busy" ? "ai_busy" : r.kind === "error" ? "ai_error" : "ai_unavailable" });
  }
  return json(200, { insights, advice: r.text, reason: null, model: r.model });
});
