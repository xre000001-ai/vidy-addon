// Shared upstream constants & headers for the MovieBox backend (h5-api.aoneroom.com),
// the API behind movieboxonline.net, netnaija.film and officialmoviebox.com.

export const API = "https://h5-api.aoneroom.com";
export const SITE = "https://movieboxonline.net";

export const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";

export function commonHeaders(referer) {
  return {
    "User-Agent": UA,
    Accept: "application/json",
    "X-Client-Info": '{"timezone":"Africa/Lagos"}',
    Origin: SITE,
    Referer: referer || SITE + "/",
  };
}
