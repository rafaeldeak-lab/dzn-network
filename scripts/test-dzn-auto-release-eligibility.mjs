
import assert from "node:assert/strict";
import test from "node:test";
import { assessChangeSet, assessGitRange } from "./dzn-auto-release-eligibility.mjs";
const old = "a".repeat(40);
const next = "b".repeat(40);
const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(12)]);
const record = (path, status = "M", mode = "100644") => ":100644 "+mode+" "+old+" "+next+" "+status+"\0"+path+"\0";
const read = () => png;

test("permits only small replacements of existing raster artwork in the approved paths", () => {
  const path = "public/media/player-hub/network-events.png";
  assert.deepEqual(assessChangeSet(record(path), read), { eligible:true, reason:"artwork_scope_only", paths:[path] });
  assert.equal(assessChangeSet(record(path), () => Buffer.from("<svg>no</svg>11")).eligible, false);
  assert.equal(assessChangeSet(record(path), () => Buffer.concat([png, Buffer.alloc(2*1024*1024)])).eligible, false);
});

test("fails closed when eligible artwork is mixed with sensitive, unknown or executable changes", () => {
  const safe = record("public/images/games/cards/circuit-forge-card-v1.png");
  for (const path of [".github/workflows/ci.yml","AGENTS.md","wrangler.toml","functions/api/stripe/go.ts","migrations/0118_x.sql","public/_routes.json","public/media/pricing/example.png","public/media/player-hub/art.svg","public/media/player-hub/../art.png","components/servers/live-server-rail.tsx"]) {
    assert.equal(assessChangeSet(safe+record(path), read).eligible,false,path);
  }
});

test("rejects empty scopes, additions, removals, symlinks, rename and oversized change sets", () => {
  const path = "public/media/player-hub/network-events.png";
  for (const input of ["", record(path,"A"), record(path,"D"), record(path,"R100"), record(path,"M","120000"), record(path).slice(0,-1), record(path).repeat(4)]) {
    assert.equal(assessChangeSet(input,read).eligible,false);
  }
});

test("rejects branch names, malformed SHAs and unverifiable refs", () => {
  assert.equal(assessGitRange("main","HEAD").eligible,false);
  assert.equal(assessGitRange(old,old).eligible,false);
  assert.equal(assessGitRange(old,next).eligible,false);
});

