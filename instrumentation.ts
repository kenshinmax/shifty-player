/**
 * Runs once per Next.js server instance. Boots the async payment-verification
 * worker (requirement 2): confirm-enrollment and the Stripe webhook only
 * enqueue; this loop verifies payments and enrolls players in the background.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertPersistentStore } = await import("@/lib/mongo");
  assertPersistentStore();
  // Start OpenTelemetry (Splunk export) first so the worker and every API
  // route share the global tracer/meter providers. No-ops unless enabled
  // via environment variables (see documentation/planned/otel-splunk-implementation-plan.md).
  const { startOtel } = await import("@/lib/otel");
  await startOtel();
  const { startPaymentVerificationWorker } = await import(
    "@/lib/payment-verification"
  );
  startPaymentVerificationWorker();
}

/** Logs unhandled route/render errors: path and error type only, never the message. */
export async function onRequestError(
  error: unknown,
  request: { path: string; method: string },
) {
  const { errorFields, logger } = await import("@/lib/logger");
  logger.error("request failed", {
    "http.method": request.method,
    path: request.path.split("?")[0],
    ...errorFields(error),
  });
}
