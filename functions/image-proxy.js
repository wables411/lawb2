// Same-origin image proxy for canvas work (the meme generator draws NFT art onto a
// <canvas> and exports it, which needs CORS-clean pixels). None of the hosts the
// NFT APIs hand us send Access-Control-Allow-Origin — ipfs.io / scatter.art also
// rate-limit browsers with 429s — so the browser fetches the image from HERE.
//
// Allowlisted hosts only (this is not an open proxy). Responses are cached at the
// CDN for a day, so repeat views of the same image cost no function time.

const ALLOWED_HOSTS = new Set([
  'ipfs.io',
  'dweb.link',
  'gateway.pinata.cloud',
  'cloudflare-ipfs.com',
  'gateway.pinit.io',
  'www.scatter.art',
  'scatter.art',
  'nft-cdn.alchemy.com',
  'nft2-cdn.alchemy.com',
  'i.seadn.io',
  'openseauserdata.com',
  'res.cloudinary.com',
  'arweave.net',
  'img-cdn.magiceden.dev',
  'pfp.remilia.net',
]);

// ipfs.io rate-limits; when a gateway URL 429s, retry the same CID on the next one.
const IPFS_GATEWAYS = ['https://ipfs.io', 'https://dweb.link', 'https://gateway.pinit.io'];
const MAX_BYTES = 12 * 1024 * 1024;

function ipfsPath(u) {
  const m = u.pathname.match(/^\/(ipfs|ipns)\/(.+)$/);
  return m ? `/${m[1]}/${m[2]}${u.search || ''}` : null;
}

async function fetchImage(url) {
  const res = await fetch(url, {
    headers: { accept: 'image/*,*/*;q=0.8', 'user-agent': 'lawb.xyz image proxy' },
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
  });
  return res;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: 'GET only' };
  }
  const raw = (event.queryStringParameters || {}).url;
  if (!raw) return { statusCode: 400, body: 'missing url' };

  let target;
  try {
    target = new URL(raw.startsWith('ipfs://') ? `https://ipfs.io/ipfs/${raw.slice(7)}` : raw);
  } catch {
    return { statusCode: 400, body: 'bad url' };
  }
  if (target.protocol !== 'https:' || !ALLOWED_HOSTS.has(target.hostname)) {
    return { statusCode: 403, body: 'host not allowed' };
  }

  const candidates = [target.toString()];
  const ip = ipfsPath(target);
  if (ip) {
    for (const g of IPFS_GATEWAYS) {
      const alt = `${g}${ip}`;
      if (!candidates.includes(alt)) candidates.push(alt);
    }
  }

  let last = null;
  for (const url of candidates) {
    try {
      const res = await fetchImage(url);
      if (res.status === 429 || res.status >= 500) {
        last = res;
        continue;
      }
      if (!res.ok) return { statusCode: res.status, body: `upstream ${res.status}` };
      const type = res.headers.get('content-type') || 'application/octet-stream';
      if (!type.startsWith('image/')) return { statusCode: 415, body: `not an image (${type})` };
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_BYTES) return { statusCode: 413, body: 'image too large' };
      return {
        statusCode: 200,
        headers: {
          'Content-Type': type,
          'Cache-Control': 'public, max-age=86400, s-maxage=604800',
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        },
        body: buf.toString('base64'),
        isBase64Encoded: true,
      };
    } catch (e) {
      last = e;
    }
  }
  const status = last && typeof last.status === 'number' ? last.status : 502;
  return { statusCode: status === 429 ? 503 : status, body: 'upstream unavailable' };
};
