const FUNCTION_PREFIX = "/.netlify/functions/codeguard-api";
const SAFE_ROUTES = [
  /^\/api\/(?:health|demos|state)$/,
  /^\/api\/session\/[a-f0-9]{20}$/,
  /^\/api\/(?:validate|minimize|checkout|analyze|correction|backup|restore|export|compare)$/,
  /^\/api\/(?:project\/delete|history\/clear)$/
];

export async function handler(event) {
  const suffix = event.path.startsWith(FUNCTION_PREFIX)
    ? event.path.slice(FUNCTION_PREFIX.length)
    : event.path.startsWith("/api/") ? event.path : "";
  const apiPath = suffix.split("?")[0];
  if (!SAFE_ROUTES.some((route) => route.test(apiPath))) {
    return response(404, { error: "Not found." });
  }
  if (!["GET", "POST"].includes(event.httpMethod)) {
    return response(405, { error: "Method not allowed." });
  }

  const configuredBackend = process.env.CODEGUARD_BACKEND_URL;
  if (!configuredBackend) {
    return response(503, { error: "Set CODEGUARD_BACKEND_URL to the protected Render service URL." });
  }

  let backend;
  try {
    backend = new URL(configuredBackend);
  } catch {
    return response(500, { error: "CODEGUARD_BACKEND_URL is invalid." });
  }
  if (
    !["https:", "http:"].includes(backend.protocol)
    || backend.username
    || backend.password
    || (backend.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(backend.hostname))
    || backend.pathname !== "/"
  ) {
    return response(500, { error: "Backend URL must be an HTTPS origin without credentials or a path." });
  }

  const target = new URL(apiPath, backend.origin);
  if (event.rawQuery) target.search = event.rawQuery;
  const incomingHeaders = Object.fromEntries(
    Object.entries(event.headers || {}).map(([name, value]) => [name.toLowerCase(), value])
  );
  const headers = {
    accept: incomingHeaders.accept || "application/json",
    origin: backend.origin
  };
  if (incomingHeaders.authorization) headers.authorization = incomingHeaders.authorization;
  if (incomingHeaders["content-type"]) headers["content-type"] = incomingHeaders["content-type"];

  let upstream;
  try {
    upstream = await fetch(target, {
      method: event.httpMethod,
      headers,
      body: event.httpMethod === "POST" ? (event.isBase64Encoded
        ? Buffer.from(event.body || "", "base64")
        : event.body || "{}") : undefined,
      signal: AbortSignal.timeout(15_000),
      redirect: "manual"
    });
  } catch (error) {
    console.error("CodeGuard backend proxy request failed:", error.name || "network error");
    return response(502, { error: "The protected CodeGuard backend is unavailable." });
  }

  return {
    statusCode: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    },
    body: await upstream.text()
  };
}

function response(statusCode, body) {
  return {
    statusCode,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    },
    body: JSON.stringify(body)
  };
}
