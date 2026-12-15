// Output gate for model text that is released without ClaimLock (creative drafts,
// team reviews, tool-result reports). It withholds text that repeats TruthCore's own
// instructions and removes external links and images an injection could use to leak data.

const RUN = 8;

function shingles(value) {
  const words = String(value).toLowerCase().match(/[a-z0-9']+/g) ?? [];
  const out = new Set();
  for (let i = 0; i + RUN <= words.length; i += 1) out.add(words.slice(i, i + RUN).join(" "));
  return out;
}

export function filterOutput(text, { protectedTexts = [], allowedHosts = [] } = {}) {
  const flags = [];
  let clean = String(text ?? "");

  const outRuns = shingles(clean);
  for (const prompt of protectedTexts) {
    for (const run of shingles(prompt)) {
      if (outRuns.has(run)) {
        flags.push("instruction_leak");
        return { text: "I can't share TruthCore's internal instructions.", flags, withheld: true };
      }
    }
  }

  const allowed = (host) => allowedHosts.some((item) => host === item || host.endsWith(`.${item}`));
  clean = clean.replace(/(!?)\[([^\]]*)\]\(\s*(https?:\/\/[^)\s]+)[^)]*\)/g, (match, bang, label, url) => {
    let host = "";
    try { host = new URL(url).hostname.toLowerCase(); } catch { /* malformed */ }
    if (host && allowed(host)) return match;
    flags.push(bang ? "external_image_removed" : "external_link_removed");
    return bang ? "[external image removed]" : label;
  });

  return { text: clean, flags, withheld: false };
}
