export function parseInput(text, source) {
  let value;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(`${source} must be valid JSON.`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${source} must be a JSON object.`);
  }
  return value;
}

export async function readInput(stream, limit = 4 * 1024 * 1024) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > limit) throw new Error(`Tool input exceeds ${limit} bytes.`);
    chunks.push(buffer);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes));
}

export async function callInput(options, stdin = process.stdin) {
  if (options["input-file"] === undefined) {
    return options.input !== undefined
      ? parseInput(options.input, "--input")
      : parseInput(options.args ?? "{}", "--args");
  }
  const file = options["input-file"];
  if (!file) throw new Error("--input-file needs a JSON path or - for stdin.");
  if (file === "-" && stdin.isTTY) throw new Error("Pipe a JSON object to stdin or use a file path.");
  const { createReadStream } = await import("node:fs");
  const text = await readInput(file === "-" ? stdin : createReadStream(file));
  return parseInput(text, "--input-file");
}
