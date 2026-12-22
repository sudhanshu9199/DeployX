import crypto from "node:crypto";

const API_URL = process.env.API_URL ?? "http://localhost:4000/api/webhooks/github";
const SECRET = process.env.GITHUB_WEBHOOK_SECRET ?? "dev-secret-change-me";
const DELIVERY_ID = `deliv-test-${Date.now()}`;

function sign(rawBody) {
  return "sha256=" + crypto.createHmac("sha256", SECRET).update(rawBody).digest("hex");
}

async function send(label, bodyObj, headers = {}) {
  const rawBody = JSON.stringify(bodyObj);
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": "push",
      "X-GitHub-Delivery": DELIVERY_ID,
      "X-Hub-Signature-256": sign(rawBody),
      ...headers,
    },
    body: rawBody,
  });

  const text = await res.text();
  console.log(`[${label}] HTTP ${res.status} -> ${text}`);
}

const pushPayload = {
  ref: "refs/heads/main",
  after: "da77ee78d49dbbdccce814927214f02a832da33d",
  deleted: false,
  repository: {
    full_name: "sudhanshu9199/DeployX",
    clone_url: "https://github.com/sudhanshu9199/DeployX.git",
  },
};

await send("1. INVALID SIG (expect 401)", pushPayload, {
  "X-Hub-Signature-256": "sha256=badsignature",
});

await send("2. VALID PUSH (expect 202)", pushPayload);

await send("3. DUPLICATE DELIVERY (expect 200 duplicate)", pushPayload);

await send(
  "4. DELETED BRANCH (expect 200 ignored)",
  { ...pushPayload, deleted: true, after: "0000000000000000000000000000000000000000" },
  { "X-GitHub-Delivery": `${DELIVERY_ID}-deleted` }
);
