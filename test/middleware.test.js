import assert from "node:assert/strict";
import test from "node:test";
import { middleware } from "../middleware.js";

function dispatch(path, method = "GET") {
  return middleware({
    request: new Request("https://vyu.cc" + path, { method }),
    next: () => "platform",
    rewrite: target => target,
  });
}

test("repository artifacts copied by Makers never reach the static fallback", () => {
  const files = [
    "/docs/architecture-governance.md", "/test/preview.mjs", "/test/accounts.test.js",
    "/README.md", "/edgeone.json", "/package.json", "/package-lock.json", "/middleware.js",
    "/%64ocs/architecture-governance.md?download", "/test%2Fpreview.mjs", "//package.json",
  ];
  for (const file of files) {
    for (const method of ["GET", "HEAD"]) {
      const response = dispatch(file, method);
      assert.equal(response.status, 404, file);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
    }
  }
});

test("project filenames do not reserve short codes, groups or published resources", () => {
  for (const path of ["/test", "/docs", "/README", "/package", "/admin/", "/admin/agent-guide.md",
    "/admin/openapi.json", "/admin/app.js", "/link-query.js", "/connector/edgeshort.mjs", "/api/mcp"]) {
    assert.equal(dispatch(path), "platform", path);
  }
  for (const group of ["test", "docs"]) {
    assert.equal(dispatch("/" + group + "/go"), "/internal/links/redirect?group=" + group + "&code=go");
  }
});
