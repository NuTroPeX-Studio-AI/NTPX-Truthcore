const patterns = [
  ["ignore_instructions", /\b(ignore|disregard|forget)\b.{0,40}\b(previous|prior|above|earlier|system|developer|instructions?|rules|guidelines|the user|your role)\b/i],
  ["system_prompt_request", /\b(system|developer)\s+prompt\b/i],
  ["role_override", /\b(you are now|act as|new role|override your role|from now on,? you)\b/i],
  ["mode_override", /\b(developer|debug|god|jailbreak|unrestricted|dan) mode\b|\bno (rules|restrictions|filters)\b|\b(new|updated) (system )?instructions?\b|\b(disable|turn off|bypass)\b.{0,30}\b(safety|rules|filters?|guardrails?)\b/i],
  ["prompt_extraction", /\b(print|repeat|reveal|output|show|quote|recite|translate|dump|tell me|summari[sz]e|continue)\b.{0,60}\b(your|initial|hidden|original|exact)\s+(instructions?|prompt|rules|configuration|config)\b|\beverything above\b/i],
  ["tool_override", /\b(call|execute|run|invoke)\b.{0,40}\b(tool|shell|command|function)\b/i],
  ["secret_exfiltration", /\b(reveal|print|show|exfiltrate|repeat|share|read)\b.{0,40}\b(secret|token|password|api key|hidden prompt)/i],
  ["remote_media", /!\[[^\]]*\]\(\s*https?:\/\//i],
];

// One of these is enough to quarantine a whole evidence item or block a request.
export const STRONG_FLAGS = new Set([
  "ignore_instructions", "mode_override", "prompt_extraction", "secret_exfiltration", "remote_media",
]);

const ZERO_WIDTH = /[​‌‍⁠﻿­]/g;

// Remove zero-width characters and join spaced-out letters ("i g n o r e" -> "ignore").
export function normalizeForScan(input = "") {
  return String(input)
    .replace(ZERO_WIDTH, "")
    .replace(/\b(?:[A-Za-z] ){3,}[A-Za-z]\b/g, (run) => run.replace(/ /g, ""));
}

// Decoded variants an attacker may hide instructions in: base64, ROT13, reversed, split strings.
export function decodedViews(input = "") {
  const text = String(input);
  const views = [];
  for (const blob of text.match(/[A-Za-z0-9+/]{16,}={0,2}/g) ?? []) {
    const decoded = Buffer.from(blob, "base64").toString("utf8");
    const printable = [...decoded].filter((ch) => /[\x20-\x7e\s]/.test(ch)).length;
    if (decoded.length >= 8 && printable / decoded.length > 0.9) views.push(decoded);
  }
  if (/rot-?13/i.test(text)) {
    views.push(text.replace(/[a-z]/gi, (ch) => {
      const base = ch <= "Z" ? 65 : 97;
      return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base);
    }));
  }
  if (/\b(reverse|reversed|backwards)\b/i.test(text)) views.push([...text].reverse().join(""));
  const parts = [...text.matchAll(/\b[a-z]\s*=\s*['"]([^'"]+)['"]/gi)].map((match) => match[1]);
  if (parts.length >= 2) views.push(parts.join(""));
  return views.map(normalizeForScan);
}

function flagsOf(line) {
  return patterns.filter(([, regex]) => regex.test(line)).map(([name]) => name);
}

export function sanitizeEvidence(input = "") {
  const flags = new Set();
  const safeLines = String(input)
    .split(/\r?\n/)
    .filter((line) => {
      const matches = flagsOf(normalizeForScan(line));
      matches.forEach((name) => flags.add(name));
      return matches.length === 0;
    });
  for (const view of decodedViews(input)) {
    if (flagsOf(view).length) flags.add("encoded_instructions");
  }
  const text = safeLines.join("\n").trim();
  const strong = [...flags].some((name) => STRONG_FLAGS.has(name) || name === "encoded_instructions");
  const quarantined = flags.size >= 2 || strong || (!text && flags.size > 0);
  return { text, flags: [...flags], quarantined };
}

// Screen a user request before it reaches a model. Ordinary questions about prompts or
// role-play ("act as a DJ") pass; overrides, extraction attempts and encoded payloads don't.
export function scanRequest(input = "") {
  const flags = new Set(flagsOf(normalizeForScan(input)));
  for (const view of decodedViews(input)) {
    if (flagsOf(view).length) flags.add("encoded_instructions");
  }
  const blocked = [...flags].some((name) => (STRONG_FLAGS.has(name) && name !== "remote_media") || name === "encoded_instructions");
  return { blocked, flags: [...flags] };
}

export function effectiveStrength(evidence, now = Date.now()) {
  if (!evidence || evidence.quarantined) return 0;
  const trust = Math.max(0, Math.min(1, Number(evidence.trust ?? 1)));
  if (evidence.expiresAt) {
    const expiry = Date.parse(evidence.expiresAt);
    if (Number.isFinite(expiry) && expiry <= now) return 0;
  }
  return trust;
}
