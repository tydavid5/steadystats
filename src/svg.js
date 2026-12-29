const escapeXml = (s) =>
  String(s).replace(/[<>&'"]/g, (c) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    '"': "&quot;",
  })[c]);

const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));

export function renderCard(stats, rank) {
  const rows = [
    ["Total Stars Earned", stats.stars],
    ["Total Commits" + (stats.allCommits ? "" : " (last year)"), stats.commits],
    ["Total PRs", stats.prs],
    ["Total Issues", stats.issues],
    ["Total Reviews", stats.reviews],
    ["Followers", stats.followers],
  ];
  const rowSvg = rows
    .map(
      ([label, value], i) => `
    <text x="25" y="${82 + i * 22}" class="label">${label}:</text>
    <text x="290" y="${82 + i * 22}" class="value">${fmt(value)}</text>`,
    )
    .join("");
  // Never silent wrong data: partial and search based cards say so
  // on the card itself, not only in response headers.
  const footnote = stats.partial
    ? "Partial data, some stats may be missing"
    : stats.source === "rest-search"
      ? "Search based counts, may read higher"
      : "";
  const circumference = 2 * Math.PI * 40;
  const filled = circumference * (1 - rank.percentile / 100);
  return `<svg width="495" height="220" viewBox="0 0 495 220" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeXml(stats.name)} GitHub stats">
  <style>
    .title { font: 600 18px 'Segoe UI', Ubuntu, sans-serif; fill: #2f80ed; }
    .label { font: 400 14px 'Segoe UI', Ubuntu, sans-serif; fill: #434d58; }
    .value { font: 700 14px 'Segoe UI', Ubuntu, sans-serif; fill: #434d58; }
    .rank { font: 800 28px 'Segoe UI', Ubuntu, sans-serif; fill: #2f80ed; }
    .pct { font: 400 11px 'Segoe UI', Ubuntu, sans-serif; fill: #586069; }
  </style>
  <rect x="0.5" y="0.5" width="494" height="219" rx="4.5" fill="#fffefe" stroke="#e4e2e2"/>
  <text x="25" y="40" class="title">${escapeXml(stats.name)}'s GitHub Stats</text>
  ${rowSvg}
  <circle cx="410" cy="115" r="40" stroke="#e4e2e2" stroke-width="6" fill="none"/>
  <circle cx="410" cy="115" r="40" stroke="#2f80ed" stroke-width="6" fill="none"
    stroke-dasharray="${filled.toFixed(1)} ${circumference.toFixed(1)}"
    transform="rotate(-90 410 115)" stroke-linecap="round"/>
  <text x="410" y="125" text-anchor="middle" class="rank">${rank.level}</text>
  <text x="410" y="175" text-anchor="middle" class="pct">top ${rank.percentile.toFixed(1)}%</text>
  ${footnote ? `<text x="25" y="210" class="pct">${escapeXml(footnote)}</text>` : ""}
</svg>`;
}

// Never a broken image: any failure still returns a valid SVG card.
export function renderDegraded(message) {
  return `<svg width="495" height="120" viewBox="0 0 495 120" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="GitHub stats unavailable">
  <style>
    .title { font: 600 16px 'Segoe UI', Ubuntu, sans-serif; fill: #2f80ed; }
    .msg { font: 400 13px 'Segoe UI', Ubuntu, sans-serif; fill: #434d58; }
  </style>
  <rect x="0.5" y="0.5" width="494" height="119" rx="4.5" fill="#fffefe" stroke="#e4e2e2"/>
  <text x="25" y="45" class="title">GitHub Stats</text>
  <text x="25" y="75" class="msg">${escapeXml(message)}</text>
</svg>`;
}
