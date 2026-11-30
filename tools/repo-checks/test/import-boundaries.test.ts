import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkImports, importSpecifiers } from "../src/imports";
import {
  packageDirs,
  productDirs,
  readPackageName,
  repoRoot,
  sourceFiles,
  toolAndServicePackageNames,
} from "../src/repo";

describe("importSpecifiers", () => {
  it("finds static, type, side-effect, re-export, dynamic and require imports", () => {
    const source = [
      'import a from "a";',
      'import type { B } from "@scope/b/sub";',
      'import "./side-effect";',
      'export { c } from "../c";',
      'const d = await import("d");',
      'const e = require("e");',
    ].join("\n");
    expect(importSpecifiers(source).sort()).toEqual(
      ["../c", "./side-effect", "@scope/b/sub", "a", "d", "e"].sort(),
    );
  });

  it("flags relative escapes and forbidden packages", () => {
    const owner = path.join(repoRoot, "packages", "core");
    const file = path.join(owner, "src", "x.ts");
    const problems = checkImports(
      file,
      'import x from "../../../products/demo/pack";\nimport "demo";',
      {
        ownerDir: owner,
        allowedRelativeRoots: [owner],
        forbiddenPackages: new Set(["demo"]),
      },
    );
    expect(problems).toHaveLength(2);
  });
});

const products = productDirs();
const productNames = new Set(products.map(readPackageName));
const toolAndServiceNames = new Set(toolAndServicePackageNames());

describe("packages/* never import from products/*", () => {
  for (const dir of packageDirs()) {
    it(path.basename(dir), () => {
      const problems = sourceFiles(dir).flatMap((file) =>
        checkImports(file, readFileSync(file, "utf8"), {
          ownerDir: dir,
          // Relative imports stay inside the package; other packages are reached by name.
          allowedRelativeRoots: [dir],
          forbiddenPackages: new Set([...productNames, ...toolAndServiceNames]),
        }),
      );
      expect(problems).toEqual([]);
    });
  }
});

describe.runIf(products.length > 0)(
  "products import only @kit/*, third-party packages and their own folder",
  () => {
    for (const dir of products) {
      it(path.basename(dir), () => {
        const own = readPackageName(dir);
        const others = new Set([...productNames].filter((name) => name !== own));
        const problems = sourceFiles(dir).flatMap((file) =>
          checkImports(file, readFileSync(file, "utf8"), {
            ownerDir: dir,
            allowedRelativeRoots: [dir],
            forbiddenPackages: new Set([...others, ...toolAndServiceNames]),
          }),
        );
        expect(problems).toEqual([]);
      });
    }
  },
);
