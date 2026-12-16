# Winston logging with OpenTelemetry log shipping

Status: implemented 2026-12-11 (approved in chat).

## Goal

Standard server-side logging with winston: every record goes to the console, and
a copy is shipped to the OpenTelemetry collector (Grafana/Loki side). Every API
call and every payment-verification step is logged.

## Design

- `lib/logger.ts`: winston logger (`LOG_LEVEL`, default `info`). Console output
  goes through `console.error/warn/log` (pretty in dev, JSON in production).
  `errorFields(error)` returns only the error type/code, never the message.
- Log shipping reuses the Splunk OTel distribution already started in
  `lib/otel.ts`: `logging` is enabled, its winston instrumentation attaches an
  OTel transport to every logger and adds `trace_id`/`span_id`.
  `SanitizingLogRecordProcessor` runs first and redacts every attribute not on a
  reviewed allowlist and truncates long bodies (same approach as spans).
- Logs always use OTLP/HTTP, so use the collector's HTTP port (4318) with
  `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`; traces, metrics and logs then share
  one endpoint (the SDK appends /v1/traces, /v1/metrics, /v1/logs).
- `proxy.ts` (Next 16 successor to middleware) logs method and path of every
  `/api/*` request (no query string, headers or body). Status and duration are on
  the OTel HTTP spans. `onRequestError` in `instrumentation.ts` logs unhandled
  errors (path, method, error type).
- The 13 `console.*` calls in the app were replaced with the logger. The
  bootstrap error in `lib/otel.ts` stays a plain `console.error` (it reports a
  failure of the telemetry pipeline itself).
- Payment verification logs its lifecycle (enrolled, retry scheduled, failed)
  with org id, payment intent id and attempt count. Only log calls were added;
  payment logic is unchanged.
- `winston` is a direct dependency (it was already installed via
  `@splunk/otel`) and is in `serverExternalPackages` so the instrumentation can
  patch it.

## Privacy rules

Never log request bodies, names, emails, tokens or whole error objects.
HubSpot failures log the path and status, not the response body.

## Risks / notes

- The collector needs a `logs` pipeline and an exporter (for example Loki).
- Console output is unchanged when OpenTelemetry is off.
- Winston writes asynchronously, so tests that spy on console wait one tick.
