// The packager defaults to 1.0 in both targets, independently of manifest.json.
export function versionSafariProject(source, version, format) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Expected a numeric release version");
  const modern = format === "project.xcproj";
  for (const key of ["MARKETING_VERSION", "CURRENT_PROJECT_VERSION"]) {
    const pattern = modern
      ? new RegExp('("' + key + '"\\s*:\\s*")[\\d.]+(")', "g")
      : new RegExp('(' + key + '\\s*=\\s*)[\\d.]+(;)', "g");
    if (source.match(pattern)?.length !== (modern ? 2 : 4)) {
      throw new Error(`Unexpected ${key} settings in ${format}`);
    }
    source = source.replace(pattern, (_, prefix, suffix) => prefix + version + suffix);
  }
  // Xcode otherwise inherits the build machine's OS for the containing app.
  const deployment = modern
    ? /("MACOSX_DEPLOYMENT_TARGET"\s*:\s*")[\d.]+(")/g
    : /(MACOSX_DEPLOYMENT_TARGET\s*=\s*)[\d.]+(;)/g;
  if (!deployment.test(source)) throw new Error("Missing macOS deployment target");
  return source.replace(deployment, (_, prefix, suffix) => prefix + "26.0" + suffix);
}

// Xcode's templates sign each source file with the Mac account's full name
// ("//  Created by <name> on <date>."). Drop that line so the generated
// project carries no personal name or build date.
export function stripAuthorHeader(source) {
  return source.replace(/^\/\/[ \t]*Created by .*\r?\n/gm, "");
}
