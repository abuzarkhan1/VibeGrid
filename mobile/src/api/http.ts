import type { Http } from "../app/ports"

export const fetchHttp: Http = async ({ method, url, headers, body, signal }) => {
  const response = await fetch(url, {
    method,
    headers,
    body: body as never,
    signal,
    credentials: "omit",
    redirect: "error",
  } as RequestInit)
  return {
    status: response.status,
    url: response.url,
    header: name => response.headers.get(name),
    text: () => response.text(),
    bytes: async () => new Uint8Array(await response.arrayBuffer()),
  }
}
