#!/bin/sh
# Copies the compiled AFTERLIGHT engine (JS + .d.ts) and the synthetic fixture into src/vendor.
# afterlight/engine stays the single source of truth; src/vendor is generated and git-ignored.
set -eu
here="$(cd "$(dirname "$0")/.." && pwd)"
engine="$here/../engine"
(cd "$engine" && npm run -s build)
rm -rf "$here/src/vendor"
mkdir -p "$here/src/vendor/engine"
cp -R "$engine/build/src/." "$here/src/vendor/engine/"
{ printf '// GENERATED from engine/fixtures/demo-scenario.v1.json — SYNTHETIC data.\nexport default '; cat "$engine/fixtures/demo-scenario.v1.json"; printf ';\n'; } > "$here/src/vendor/fixture.js"
printf 'declare const fixture: unknown;\nexport default fixture;\n' > "$here/src/vendor/fixture.d.ts"
echo "vendored engine and fixture into src/vendor"
