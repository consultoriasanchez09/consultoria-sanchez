// electron-builder's own dependency walker nests shared packages under a single
// parent. Node then cannot find them from the other packages that need them
// (the Windows crash: call-bind-apply-helpers). Returning false tells
// electron-builder to leave node_modules alone. scripts/stage-prod-modules.js
// copies npm's production tree into the app instead.
async function beforeBuild() {
  return false;
}

module.exports = { beforeBuild };
