/** The secret of an `otpauth://` URI in groups of four, for typing it into an authenticator app. */
export function manualKey(otpauthUri: string): string {
  const secret = new URL(otpauthUri).searchParams.get('secret');
  if (!secret) throw new Error('The otpauth URI holds no secret');
  return secret.match(/.{1,4}/g)!.join(' ');
}
