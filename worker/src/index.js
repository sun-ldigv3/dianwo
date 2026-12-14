import { ApiError, handleRequest } from "./routes.js";

function corsHeaders(request, env) {
  // Same-origin deployments need no credentials flag; a wildcard keeps the
  // public read-only share APIs usable from other hosts. Set CORS_ORIGIN when
  // the frontend is served from a fixed different origin.
  const origin = env.CORS_ORIGIN || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    ...(origin === "*" ? {} : { "Access-Control-Allow-Credentials": "true", Vary: "Origin" }),
  };
}

function errorResponse(error, request, env) {
  const status = error instanceof ApiError ? error.status : 500;
  const payload = {
    error: status === 500 ? "服务器暂时不可用" : error.message,
    code: error instanceof ApiError ? error.code : "internal",
  };
  if (status === 500) console.error(error);
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(request, env) },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    try {
      const response = await handleRequest(request, env);
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(corsHeaders(request, env))) headers.set(key, value);
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      return errorResponse(error, request, env);
    }
  },
};