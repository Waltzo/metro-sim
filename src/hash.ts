import { createHash } from "node:crypto";

export function canonicalHash(input: unknown): string {
  const json = JSON.stringify(input, (_, value) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  });
  return createHash("sha256").update(json).digest("hex");
}
