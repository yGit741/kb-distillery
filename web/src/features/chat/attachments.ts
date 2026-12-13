/** Chat attachments (agent mode): images and documents uploaded to the chat's session dir, sent by id with a turn. */
export interface Uploaded {
  id: string;
  name: string;
  kind: "text" | "pdf" | "image";
  bytes: number;
}

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** A pasted screenshot comes as `image.png`: give it a name that says what it is and when. */
export function pastedName(file: File, now = new Date()): string {
  if (file.name && file.name !== "image.png") return file.name;
  const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
  const p = (n: number) => String(n).padStart(2, "0");
  return `screenshot-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.${ext}`;
}

/** POST /api/chat/attachments; throws with the server's message. */
export async function uploadAttachment(session: string, file: File, name = file.name): Promise<Uploaded> {
  const body = new FormData();
  body.append("session", session);
  body.append("file", file, name);
  const res = await fetch("/api/chat/attachments", { method: "POST", body });
  const data = (await res.json().catch(() => ({}))) as Partial<Uploaded> & { error?: string };
  if (!res.ok || !data.id) throw new Error(data.error || `upload failed (${res.status})`);
  return data as Uploaded;
}
