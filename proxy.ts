/**
 * Logs every API call (method and path, no query string, headers or body).
 * Status codes and durations are on the OpenTelemetry HTTP spans; handler
 * errors are logged by onRequestError in instrumentation.ts.
 */
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { logger } from "@/lib/logger";

export function proxy(request: NextRequest) {
  logger.info("api request", {
    "http.method": request.method,
    path: request.nextUrl.pathname,
  });
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };
