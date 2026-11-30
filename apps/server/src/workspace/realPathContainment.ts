// @effect-diagnostics nodeBuiltinImport:off -- Containment is lexical path math.
import * as NodePath from "node:path";

/** True when `candidatePath` is `realRoot` or one of its descendants. */
export function isContainedPath(realRoot: string, candidatePath: string): boolean {
  const relativePath = NodePath.relative(realRoot, candidatePath);
  return (
    relativePath === "" ||
    (relativePath !== ".." &&
      !relativePath.startsWith(`..${NodePath.sep}`) &&
      !NodePath.isAbsolute(relativePath))
  );
}
