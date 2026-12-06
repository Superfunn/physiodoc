import { readEnv } from "@/lib/env/check";
import { guardLocal } from "@/lib/http/local-request";
import { activeLabels, loadConfig, skillState } from "@/lib/workspace/store";

export async function GET(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const env = readEnv(process.env);
  const config = await loadConfig();
  const skill = await skillState();
  return Response.json({
    aiReady: Boolean(env.xaiApiKey),
    calendarConfigured: Boolean(env.tasksUrl || env.icsUrl),
    skill: skill.state,
    labels: await activeLabels(config),
    config,
  });
}
