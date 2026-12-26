export function requireConfiguredSecret(name, env = process.env) {
  const secret = String(env[name] || '').trim();
  if (!secret) throw new Error(`${name} is required.`);
  if (secret.length < 32) throw new Error(`${name} must be at least 32 characters.`);
  if (/^(replace|change|your|example|test)/i.test(secret)) {
    throw new Error(`${name} is not safe for use.`);
  }
  return secret;
}

export function validateStartupSecrets(env = process.env) {
  const jwtSecret = requireConfiguredSecret('JWT_SECRET', env);
  const qrSecret = requireConfiguredSecret('QR_TOKEN_SECRET', env);
  if (jwtSecret === qrSecret) {
    throw new Error('JWT_SECRET and QR_TOKEN_SECRET must be different values.');
  }
}

export function isDemoPaymentsAllowed(env = process.env) {
  return env.NODE_ENV === 'development' && env.ALLOW_DEMO_PAYMENTS === 'true';
}
