export function redactSensitive(text: string, secrets: string[]): string {
  let output = text;
  const unique = [...new Set(secrets.filter((secret) => secret.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  for (const secret of unique) {
    output = output.split(secret).join("[REDACTED]");
  }
  return output;
}
