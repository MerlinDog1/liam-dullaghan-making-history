// Single source of URL values: links.json. Shared validation with tools/set-links.mjs.
export const releaseHosts = Object.freeze({
  spotify: ["open.spotify.com"],
  apple: ["music.apple.com"],
  youtube: ["music.youtube.com", "www.youtube.com", "youtube.com", "youtu.be"],
  amazon: ["music.amazon.co.uk", "music.amazon.com", "music.amazon.de",
    "music.amazon.fr", "music.amazon.it", "music.amazon.es", "music.amazon.co.jp",
    "music.amazon.ca", "music.amazon.com.au", "music.amazon.in", "music.amazon.com.br"],
  tidal: ["tidal.com", "listen.tidal.com"],
  deezer: ["deezer.com", "www.deezer.com", "link.deezer.com"],
  bandcamp: ["bandcamp.com", "*.bandcamp.com"],
  facebook: ["facebook.com", "www.facebook.com", "m.facebook.com"],
  instagram: ["instagram.com", "www.instagram.com"],
});

export function validateReleaseLink(service, value) {
  const hosts = releaseHosts[service];
  if (!hosts || typeof value !== "string") throw new Error("Unknown service or non-text URL: " + service);
  if (!value.trim()) return "";
  const url = new URL(value.trim());
  const allowed = hosts.some(host => host.startsWith("*.")
    ? url.hostname.endsWith(host.slice(1)) && url.hostname !== host.slice(2)
    : url.hostname === host);
  if (url.protocol !== "https:" || url.username || url.password || url.port || !allowed) {
    throw new Error(service + ": use an HTTPS URL on " + hosts.join(", ") + " (no credentials or custom port)");
  }
  return url.href;
}

export function applyReleaseLinks(config, root = document) {
  root.querySelectorAll("[data-release-link]").forEach(link => {
    let url = "";
    try {
      url = validateReleaseLink(link.dataset.releaseLink, config[link.dataset.releaseLink] ?? "");
    } catch {
      // A malformed/manual config must never create a broken or unsafe link.
    }
    link.hidden = !url;
    if (url) link.href = url;
    else link.removeAttribute("href");
  });
}

if (typeof document !== "undefined") {
  fetch(new URL("./links.json", import.meta.url), { cache: "no-store" })
    .then(response => {
      if (!response.ok) throw new Error("Release links unavailable");
      return response.json();
    })
    .then(config => applyReleaseLinks(config && typeof config === "object" ? config : {}))
    .catch(() => applyReleaseLinks({}))
    .finally(() => { document.documentElement.dataset.releaseLinksReady = "true"; });
}
