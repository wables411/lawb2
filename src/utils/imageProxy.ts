// Same-origin retry for remote images the browser refuses to render.
//
// Some IPFS/marketplace gateways answer with `Cross-Origin-Resource-Policy: same-origin`,
// which Chrome reports as net::ERR_BLOCKED_BY_RESPONSE.NotSameOrigin — the <img> just
// fails (owner console, 2026-09-22: 384.jpg / 1015.jpg on a profile). functions/image-proxy
// already fetches those hosts server-side and re-serves them with permissive headers.
//
// Deliberately used as an ON-ERROR retry, not as the default src: a direct hit costs us
// nothing, while routing every NFT thumbnail through the function would add invocations
// and bandwidth on a site that has had runaway hosting bills.

/** Same-origin proxy URL for a remote image (allowlisted hosts only, CDN-cached a day). */
export const proxiedImage = (url: string): string =>
  `/.netlify/functions/image-proxy?url=${encodeURIComponent(url)}`;

/**
 * onError handler for an <img>: try the proxy once, then fall back to `fallbackSrc`.
 * Marks the element so a proxy failure can't loop.
 */
export function retryImageThroughProxy(
  img: HTMLImageElement,
  originalSrc: string,
  fallbackSrc: string,
): void {
  if (!originalSrc || !/^https?:\/\//i.test(originalSrc) || img.dataset.proxyTried === '1') {
    if (img.src !== fallbackSrc) img.src = fallbackSrc;
    return;
  }
  img.dataset.proxyTried = '1';
  img.src = proxiedImage(originalSrc);
}
