import { clerkMiddleware } from "@clerk/tanstack-react-start/server";
import { createStart, createMiddleware } from "@tanstack/react-start";
import { handleMcpHttpRequest } from "./lib/mcpServer";
import {
  getCorsHeaders,
  handleWellKnownProtectedResource,
  handleWellKnownAuthServer,
  handleOAuthRegister,
  handleOAuthToken,
} from "./lib/oauthServer";
import { checkRateLimit, type RateLimitName } from "./lib/rateLimit";
import { withSecurityHeaders } from "./lib/securityHeaders";
import { clientIp, getOrigin } from "./lib/serverConfig";

function rateLimitFor(pathname: string, method: string): RateLimitName | null {
  if (method !== "POST") return null;
  if (pathname === "/oauth/register") return "register";
  if (pathname === "/oauth/token") return "token";
  if (pathname === "/mcp" || pathname === "/api/mcp") return "mcp";
  return null;
}

function tooManyRequests(retryAfterSeconds: number): Response {
  return Response.json(
    { error: "rate_limited", error_description: "Too many requests, slow down." },
    {
      status: 429,
      headers: { ...getCorsHeaders(), "Retry-After": String(retryAfterSeconds) },
    },
  );
}

/**
 * API responses carry tokens or decrypted financial data, so they must never
 * be stored by a browser or proxy. Responses that set their own policy (the
 * public metadata documents) keep it.
 */
function withoutCaching(response: Response): Response {
  if (response.headers.has("Cache-Control")) return response;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function routeApi(request: Request, pathname: string): Promise<Response | null> {
  const limitName = rateLimitFor(pathname, request.method.toUpperCase());
  if (limitName) {
    const result = checkRateLimit(limitName, clientIp(request));
    if (!result.ok) return tooManyRequests(result.retryAfterSeconds);
  }

  if (pathname === "/.well-known/oauth-protected-resource") return handleWellKnownProtectedResource(request);
  if (pathname === "/.well-known/oauth-authorization-server") return handleWellKnownAuthServer(request);
  if (pathname === "/oauth/register") return handleOAuthRegister(request);
  if (pathname === "/oauth/token") return handleOAuthToken(request);
  if (pathname === "/mcp" || pathname === "/api/mcp") return handleMcpHttpRequest(request);
  return null;
}

const securityMiddleware = createMiddleware().server(async ({ request, next }) => {
  const isHttps = getOrigin(request).startsWith("https://");
  const pathname = new URL(request.url).pathname;

  const apiResponse = await routeApi(request, pathname);
  if (apiResponse) return withSecurityHeaders(withoutCaching(apiResponse), isHttps);

  const result = await next();
  return { ...result, response: withSecurityHeaders(result.response, isHttps) };
});

export const startInstance = createStart(() => {
  return {
    requestMiddleware: [securityMiddleware, clerkMiddleware()],
  };
});
