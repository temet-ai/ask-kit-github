import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeGh } from "../gh.mjs";
import ciFailure from "../scripts/ci-failure.mjs";
import prStatus from "../scripts/pr-status.mjs";
import find from "../scripts/find.mjs";
import activity from "../scripts/activity.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "watch-github-"));
const oldPath = process.env.PATH;
const logFile = path.join(tmp, "calls.jsonl");
try {
  fs.writeFileSync(path.join(tmp, "gh"), `#!${process.execPath}
import fs from "node:fs";
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(a) + "\\n");
if (a[0] === "api") {
  if (a[1] === "graphql") console.log(JSON.stringify({data:{repository:{pullRequest:{reviewThreads:{nodes:[]}}}}}));
  else if (a[1].endsWith("/contents/folder")) console.log("[]");
  else if (a[1].includes("/contents/")) console.log(JSON.stringify({type:"file",encoding:"base64",path:"src/watch lantern.mjs",sha:"1234567",content:Buffer.from("export const lantern = 'brass';\\n").toString("base64")}));
  else if (a[1].startsWith("search/")) console.log(JSON.stringify({total_count:0,items:[]}));
  else console.log(JSON.stringify({full_name:"ankh/watch"}));
} else if (a[1] === "list") console.log("[]");
else if (a.includes("--log-failed")) console.log("watch\\ttest\\t2026-01-01T00:00:00Z failed: WATCH-12");
else if (a[0] === "run") console.log(JSON.stringify({databaseId:12,workflowName:"watch",jobs:[{databaseId:1,name:"watch",conclusion:"failure",steps:[]}]}));
else console.log(JSON.stringify({number:12,statusCheckRollup:[],reviews:[],comments:[]}));
`, { mode: 0o755 });
  process.env.PATH = tmp + path.delimiter + oldPath;
  const gh = makeGh({ repo: null, cwd: tmp, push() {} });
  const scoped = gh.at("ankh/watch");
  assert.equal(gh.repo, null);
  assert.equal(scoped.repo, "ankh/watch");
  assert.throws(() => gh.at("--help"), /owner\/name/);
  assert.equal((await scoped.api("repos/{owner}/{repo}")).full_name, "ankh/watch");
  const read = scoped.file;
  assert.equal((await read("src/watch lantern.mjs", { ref: "watch/lantern" })).text, "export const lantern = 'brass';\n");
  await assert.rejects(read("folder"), /needs a file/);
  assert.match((await scoped.log(12, { failed: true })).text, /WATCH-12/);
  const failed = await ciFailure({ gh }, { repo: "ankh/watch", run: 12 });
  assert.deepEqual(failed.failedJobs[0].errors, ["failed: WATCH-12"]);
  assert.equal((await prStatus({ gh }, { repo: "ankh/watch", pr: 12 })).number, 12);
  assert.match((await find({ gh }, { repo: "ankh/watch", query: "lantern" })).query, /repo:ankh\/watch/);
  await assert.rejects(find({ gh }, { query: "lantern" }), /needs `repo/);
  await activity({ gh }, { repo: "ankh/watch" });
  const calls = fs.readFileSync(logFile, "utf8").trim().split("\n").map(JSON.parse);
  for (const args of calls.filter((a) => a[0] !== "api")) assert.deepEqual(args.slice(-2), ["-R", "ankh/watch"]);
  assert.ok(calls.some((a) => a[0] === "api" && a[1] === "repos/ankh/watch"));
  assert.ok(calls.some((a) => a[1] === "repos/ankh/watch/contents/src/watch%20lantern.mjs?ref=watch%2Flantern"));
  assert.ok(calls.some((a) => a.includes("o=ankh") && a.includes("n=watch")));
  await scoped.run("pr", "list", "-R", "ankh/guild");
  const last = JSON.parse(fs.readFileSync(logFile, "utf8").trim().split("\n").at(-1));
  assert.deepEqual(last, ["pr", "list", "-R", "ankh/guild"]);

  // GitHub has no is:all; it matched nothing, so "all" means no state qualifier.
  assert.equal((await find({ gh }, { repo: "ankh/watch", query: "lantern", state: "all" })).query, "repo:ankh/watch lantern");
  assert.equal((await find({ gh }, { repo: "ankh/watch", query: "lantern", state: "closed", kind: "issue" })).query, "repo:ankh/watch lantern is:issue is:closed");
  // run() keeps the client's repository where gh would take the folder's, and reads search with GET.
  const callsFrom = (n) => fs.readFileSync(logFile, "utf8").trim().split("\n").slice(n).map(JSON.parse);
  const before = fs.readFileSync(logFile, "utf8").trim().split("\n").length;
  await scoped.run("api", "repos/{owner}/{repo}/contents/app");
  await scoped.run("api", "search/issues", "-f", "q=repo:ankh/watch lantern");
  await scoped.run("api", "repos/{owner}/{repo}/issues", "-f", "title=Lantern");
  await scoped.run("api", "search/issues", "-f", "q=x", "-X", "GET");
  await scoped.run("repo", "view", "--json", "nameWithOwner");
  await scoped.run("repo", "view", "ankh/guild", "--json", "nameWithOwner");
  await gh.run("api", "repos/{owner}/{repo}");
  assert.deepEqual(callsFrom(before), [
    ["api", "repos/ankh/watch/contents/app"],
    ["api", "search/issues", "-f", "q=repo:ankh/watch lantern", "--method", "GET"],
    ["api", "repos/ankh/watch/issues", "-f", "title=Lantern"],
    ["api", "search/issues", "-f", "q=x", "-X", "GET"],
    ["repo", "view", "ankh/watch", "--json", "nameWithOwner"],
    ["repo", "view", "ankh/guild", "--json", "nameWithOwner"],
    ["api", "repos/{owner}/{repo}"],
  ]);
  console.log("ok: named repositories work outside a checkout for all four scripts, in run() and in find's state");
} finally {
  process.env.PATH = oldPath;
  fs.rmSync(tmp, { recursive: true, force: true });
}
