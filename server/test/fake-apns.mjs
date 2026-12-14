// A stand-in for Apple's push service (APNs) for the relay tests: a throwaway P-256 key (what the relay holds as
// APNS_KEY), and a local HTTP server that checks the relay's ES256 token and records every push. Tokens in `gone`
// answer 410 Unregistered, as Apple does for an app that was deleted.
import http from 'node:http';
import crypto from 'node:crypto';

export const TEST_TOPIC = 'app.example.real';

export async function startFakeApns() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const env = {
    APNS_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    APNS_KEY_ID: 'TESTKEY123',
    APNS_TEAM_ID: 'TESTTEAM12',
    APNS_TOPICS: `other.example.app, ${TEST_TOPIC}`,
  };
  const pushes = [];
  const gone = new Set();
  const jwtOk = (auth) => {
    const m = /^bearer ([^.]+)\.([^.]+)\.([^.]+)$/.exec(auth || '');
    if (!m) return false;
    const head = JSON.parse(Buffer.from(m[1], 'base64url'));
    const claims = JSON.parse(Buffer.from(m[2], 'base64url'));
    const sigOk = crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url'));
    return sigOk && head.alg === 'ES256' && head.kid === env.APNS_KEY_ID && claims.iss === env.APNS_TEAM_ID && Math.abs(claims.iat - Date.now() / 1000) < 60;
  };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const m = /^\/(prod|sandbox)\/3\/device\/([0-9a-f]+)$/.exec(req.url);
    const push = { host: m?.[1], token: m?.[2], headers: req.headers, jwtOk: jwtOk(req.headers.authorization), body: raw };
    pushes.push(push);
    const answer = (status, reason) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(reason ? JSON.stringify({ reason }) : '');
    };
    if (!m) return answer(404, 'BadPath');
    if (!push.jwtOk) return answer(403, 'InvalidProviderToken');
    if (gone.has(push.token)) return answer(410, 'Unregistered');
    answer(200);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    pushes,
    gone,
    relay: { env, hosts: { production: `${base}/prod`, sandbox: `${base}/sandbox` } },
    close: () => new Promise((r) => server.close(() => r())),
  };
}
