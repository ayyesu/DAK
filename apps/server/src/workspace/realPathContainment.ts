// @effect-diagnostics nodeBuiltinImport:off -- Containment is lexical path math.
import * as path from "node:path";

/** True when `candidatePath` is `realRoot` or one of its descendants. */
export function isContainedPath(realRoot: string, candidatePath: string): boolean {
  const relativePath = path.relative(realRoot, candidatePath);
  return (
    relativePath === "" ||
    (relativePath !== ".." &&
      !relativePath.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relativePath))
  );
}
