import {
  CreateJobResponseSchema,
  ErrorResponseSchema,
  HealthSchema,
  JobStatusSchema,
  type Health,
  type JobStatus,
} from "./schemas";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

function toError(status: number, body: unknown): ApiError {
  const parsed = ErrorResponseSchema.safeParse(body);
  if (parsed.success) return new ApiError(parsed.data.error.code, parsed.data.error.message, status);
  return new ApiError("HTTP_" + status, `The server answered with HTTP ${status}.`, status);
}

async function call(path: string, init: RequestInit = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(API_URL + path, init);
  } catch {
    throw new ApiError("NETWORK", "Could not reach the server. Check your connection and try again.", 0);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw toError(res.status, body);
  return body;
}

export async function getHealth(signal?: AbortSignal): Promise<Health> {
  return HealthSchema.parse(await call("/health", { signal, cache: "no-store" }));
}

export async function submitLink(link: string, code: string) {
  const body = await call("/analyses", {
    method: "POST",
    headers: { "content-type": "application/json", "x-access-code": code },
    body: JSON.stringify({ link }),
  });
  return CreateJobResponseSchema.parse(body).id;
}

/** XHR instead of fetch so the page can show upload progress. The file goes straight to the API. */
export function uploadFile(file: File, code: string, onProgress: (fraction: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", API_URL + "/analyses");
    xhr.setRequestHeader("x-access-code", code);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onerror = () => reject(new ApiError("NETWORK", "The upload was interrupted. Check your connection and try again.", 0));
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300) {
        const parsed = CreateJobResponseSchema.safeParse(body);
        return parsed.success ? resolve(parsed.data.id) : reject(new ApiError("BAD_RESPONSE", "Unexpected server response.", xhr.status));
      }
      reject(toError(xhr.status, body));
    };
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

export async function getJob(id: string, code: string): Promise<JobStatus> {
  const body = await call(`/analyses/${encodeURIComponent(id)}`, { headers: { "x-access-code": code }, cache: "no-store" });
  const parsed = JobStatusSchema.safeParse(body);
  if (!parsed.success)
    throw new ApiError("BAD_RESPONSE", "The server sent a result this page cannot read. The page and server versions may differ; reload the page and try again.", 200);
  return parsed.data;
}
