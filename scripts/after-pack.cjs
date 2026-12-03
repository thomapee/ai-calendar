// electron-builder afterPack: Electron's default_app.asar (its demo app, which runs whatever is
// named on the command line) is never AI日曆's, so it is not shipped.
const { rmSync } = require("node:fs");
const path = require("node:path");

exports.default = async ({ appOutDir }) => {
  rmSync(path.join(appOutDir, "resources", "default_app.asar"), {
    force: true,
  });
};
