function bytes(base64) {
  if (typeof base64 !== "string" || !/^[a-zA-Z0-9+/]*={0,2}$/.test(base64) || base64.length % 4 !== 0) {
    throw new Error("Expected padded base64 file data");
  }
  return Buffer.from(base64, "base64");
}

function multipart(body) {
  const form = new FormData();
  for (const [name, value] of Object.entries(body)) {
    for (const part of Array.isArray(value) ? value : [value]) {
      if (part && typeof part === "object" && "base64" in part) {
        if (!part.filename) throw new Error("File parts require a filename");
        const blob = new Blob([bytes(part.base64)], { type: part.type ?? "application/octet-stream" });
        form.append(name, blob, part.filename);
      } else if (typeof part === "object") {
        form.append(name, new Blob([JSON.stringify(part)], { type: "application/json" }));
      } else {
        form.append(name, String(part));
      }
    }
  }
  return form;
}

export function encode(body, media, headers) {
  if (body === undefined) return;
  const type = media && media !== "*/*" ? media.replace(/;qs=[\d.]+$/, "") : "application/json";
  const mime = type.split(";")[0].toLowerCase();
  if (mime === "multipart/form-data" || mime === "application/x-www-form-urlencoded") {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Expected a form object");
    if (mime === "multipart/form-data") return multipart(body);
    headers.set("content-type", type);
    return new URLSearchParams(body);
  }
  headers.set("content-type", type);
  if (mime.endsWith("/json") || mime.endsWith("+json")) return JSON.stringify(body);
  if (typeof body === "string") return body;
  return bytes(body?.base64);
}

/** TOPdesk couldn't be reached, didn't answer in time or sent something unreadable. */
export class TopdeskFault extends Error {
  name = "TopdeskFault";
}

export async function decode(response, binary = false) {
  if (!response.body) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 8 * 1024 * 1024) {
      throw Object.assign(new Error("TOPdesk response exceeded 8 MiB. Request a smaller page."), { tooLarge: true });
    }
    chunks.push(chunk);
  }
  if (!size) return null;
  const data = Buffer.concat(chunks);
  const type = response.headers.get("content-type")?.split(";")[0].toLowerCase() ?? "";
  if (binary) return { base64: data.toString("base64") };
  if (type.endsWith("json")) {
    try {
      return JSON.parse(data.toString());
    } catch {
      throw new TopdeskFault("Invalid JSON from TOPdesk (HTTP " + response.status + ")");
    }
  }
  if (type.startsWith("text/") || type.endsWith("xml")) return data.toString();
  return { base64: data.toString("base64") };
}
