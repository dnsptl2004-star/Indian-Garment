const DEFAULT_DEBOUNCE_MS = 30000;

/**
 * Create a debounced, fail-safe scheduler for Vercel Deploy Hook rebuilds.
 * Keeps the hook URL out of logs and never throws on network errors.
 */
export function createVercelDeployScheduler({
  debounceMs = DEFAULT_DEBOUNCE_MS,
  getHookUrl = () => process.env.VERCEL_DEPLOY_HOOK_URL,
  fetchImpl = (...args) => globalThis.fetch(...args),
  logger = console,
} = {}) {
  let pendingTimer = null;
  let pendingReasons = new Set();

  const flush = async () => {
    const reasons = Array.from(pendingReasons);
    pendingReasons.clear();
    pendingTimer = null;

    const hookUrl = String(getHookUrl() || "").trim();
    if (!hookUrl) return { status: "skipped", reasons };

    try {
      const res = await fetchImpl(hookUrl, {
        method: "POST",
        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
      });
      const summary = reasons.join(",") || "catalog-change";
      if (!res?.ok) {
        logger.warn(`⚠️ Vercel deploy hook returned HTTP ${res?.status ?? "unknown"} (${summary})`);
        return { status: "failed", httpStatus: res?.status, reasons };
      }
      logger.log(`🚀 Triggered Vercel deploy hook (${summary}): HTTP ${res.status}`);
      return { status: "triggered", httpStatus: res.status, reasons };
    } catch (err) {
      const summary = reasons.join(",") || "catalog-change";
      logger.warn(`⚠️ Vercel deploy hook failed (${summary}): ${err?.message || "request error"}`);
      return { status: "failed", error: err?.message || "request error", reasons };
    }
  };

  const schedule = (reason = "catalog-change") => {
    const hookUrl = String(getHookUrl() || "").trim();
    if (!hookUrl) return { scheduled: false, reason: "not_configured" };

    pendingReasons.add(String(reason || "catalog-change"));
    if (pendingTimer) clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      flush().catch(() => {});
    }, Math.max(0, Number(debounceMs) || 0));
    if (typeof pendingTimer.unref === "function") pendingTimer.unref();

    return { scheduled: true, debounceMs };
  };

  const cancel = () => {
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    pendingReasons.clear();
  };

  return { schedule, flush, cancel };
}

const defaultScheduler = createVercelDeployScheduler();

export function scheduleVercelDeployRebuild(reason = "catalog-change") {
  return defaultScheduler.schedule(reason);
}
