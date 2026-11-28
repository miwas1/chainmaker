import path from "node:path";

const SPECIFIER_PATTERNS = [
  /\bimport\s+(?:type\s+)?[^'"]*?\bfrom\s*["']([^"']+)["']/g,
  /\bexport\s+(?:type\s+)?[^'"]*?\bfrom\s*["']([^"']+)["']/g,
  /\bimport\s*["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
];

/** Module specifiers used by a source file (static, side-effect, dynamic and require). */
export function importSpecifiers(source: string): string[] {
  const found = new Set<string>();
  for (const pattern of SPECIFIER_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      if (match[1]) found.add(match[1]);
    }
  }
  return [...found];
}

export interface ImportRule {
  /** Absolute directory the importing file belongs to. */
  ownerDir: string;
  /** Relative imports must stay inside these directories. */
  allowedRelativeRoots: string[];
  /** Bare specifiers (package names) that are forbidden. */
  forbiddenPackages: Set<string>;
}

/** Returns a message for each import in `file` that breaks `rule`. */
export function checkImports(file: string, source: string, rule: ImportRule): string[] {
  const problems: string[] = [];
  for (const spec of importSpecifiers(source)) {
    if (spec.startsWith(".") || spec.startsWith("/")) {
      const target = path.resolve(path.dirname(file), spec);
      const ok = rule.allowedRelativeRoots.some(
        (root) => target === root || target.startsWith(root + path.sep),
      );
      if (!ok) problems.push(`${file}: relative import "${spec}" leaves its allowed folder`);
      continue;
    }
    const pkgName = spec.startsWith("@")
      ? spec.split("/").slice(0, 2).join("/")
      : spec.split("/")[0];
    if (pkgName && rule.forbiddenPackages.has(pkgName)) {
      problems.push(`${file}: imports forbidden package "${pkgName}"`);
    }
  }
  return problems;
}
