import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export async function* modelSnapshots(
  model: string,
  cwd: string,
  edit = false,
) {
  if (model === "apple") {
    const child = spawn(
      "swift",
      ["tests/e2e/canvas-model.swift", edit ? "edit" : "design"],
      {
        cwd,
        stdio: ["ignore", "pipe", "inherit"],
        timeout: 90000,
      },
    );
    const done = new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", resolve);
    });
    try {
      for await (const line of createInterface({ input: child.stdout }))
        yield JSON.parse(line) as string;
      if ((await done) !== 0)
        throw Error("Apple model unavailable or interrupted");
    } finally {
      if (child.exitCode === null) child.kill();
    }
    return;
  }
  const endpoint = new URL(
    process.env.VIBEGRID_CANVAS_CHAT_URL ??
      "http://127.0.0.1:18967/v1/chat/completions",
  );
  if (
    endpoint.protocol !== "https:" &&
    !(
      endpoint.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
    )
  )
    throw Error("Use HTTPS or loopback");
  const key = process.env.VIBEGRID_CANVAS_TEST_KEY;
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(90000),
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: "Bearer " + key } : {}),
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 768,
      stream: true,
      messages: [
        {
          role: "system",
          content: edit
            ? "Respond only with one six-digit CSS hex color starting with #."
            : "Only output HTML. No markdown, script, explanation or code fences.",
        },
        {
          role: "user",
          content: edit
            ? "Choose one navy background for the Plan card from this palette: #000080, #102040, #16284a. Output only the chosen hex value."
            : "Design a small plan card. Use a main containing a div with inline styles. Inside the div put an h1 reading Plan and a paragraph reading Start here. End after closing main.",
        },
      ],
    }),
  });
  if (!response.ok || !response.body)
    throw Error("Model stream HTTP " + response.status);
  let pending = "",
    html = "",
    finish = false;
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value: bytes } = await reader.read();
      if (done) break;
      pending += decoder.decode(bytes, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const raw = line.slice(5).trim();
        if (raw === "[DONE]") {
          if (!html) throw Error("Empty generation");
          return;
        }
        const part = JSON.parse(raw);
        if (part.error) throw Error("Provider reported a streaming error");
        const choice = part.choices?.[0];
        if (choice?.finish_reason === "length")
          throw Error("Truncated generation");
        if (choice?.finish_reason === "stop") finish = true;
        const text = choice?.delta?.content;
        if (typeof text === "string" && text) {
          html += text;
          yield html;
        }
      }
    }
  } finally {
    await reader.cancel();
  }
  if (!finish) throw Error("Stream disconnected before completion");
}
