export function allowedAppOrigin(request, env = Deno.env) {
  const origin = request.headers.get('origin') || 'http://localhost:3002';
  const allowed = [
    env.get('APP_ORIGIN') || 'http://localhost:3002',
    env.get('APP_LEGACY_ORIGIN'),
    'http://127.0.0.1:3002',
  ];
  return allowed.includes(origin) ? origin : null;
}
