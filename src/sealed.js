const encoder = new TextEncoder();

export function randomToken() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

export function base64url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function key(secret) {
  return crypto.subtle.importKey("raw", await digest(secret), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(secret, purpose, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(purpose) },
    await key(secret), encoder.encode(JSON.stringify(value))
  );
  return base64url(iv) + "." + base64url(new Uint8Array(encrypted));
}

export async function open(secret, purpose, value) {
  if (!value || !/^[\w-]{16}\.[\w-]+$/.test(value)) return null;
  const [iv, encrypted] = value.split(".").map(part => Buffer.from(part, "base64url"));
  try {
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(purpose) }, await key(secret), encrypted
    );
    return JSON.parse(new TextDecoder().decode(decrypted));
  } catch {
    return null;
  }
}
