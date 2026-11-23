// electron-builder afterPack hook: gives the packed exe the app's icon and version info.
// Done with resedit (pure JS) because electron-builder's own rcedit step does not run here.
const fs = require("node:fs");
const path = require("node:path");
const ResEdit = require("resedit");

const NAME = "AI日曆";

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;

  const exeName =
    context.packager.platformSpecificBuildOptions.executableName ??
    context.packager.config.executableName ??
    context.packager.appInfo.productFilename;
  const exePath = path.join(context.appOutDir, `${exeName}.exe`);
  const version = context.packager.appInfo.version;
  const icons = ResEdit.Data.IconFile.from(
    fs.readFileSync(
      path.join(context.packager.projectDir, "build", "icon.ico"),
    ),
  ).icons.map((item) => item.data);

  // The exe has no signature; ignoreCert keeps resedit from rejecting a PE it cannot parse one in.
  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), {
    ignoreCert: true,
  });
  const res = ResEdit.NtExecutableResource.from(exe);

  // Replace every icon group Electron ships (usually one) so no stale icon stays.
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const targets = groups.length
    ? groups.map((group) => ({ id: group.id, lang: group.lang }))
    : [{ id: 1, lang: 1033 }];
  for (const { id, lang } of targets) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
      res.entries,
      id,
      lang,
      icons,
    );
  }

  const info =
    ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] ??
    ResEdit.Resource.VersionInfo.createEmpty();
  const language = info.getAllLanguagesForStringValues()[0] ?? {
    lang: 1033,
    codepage: 1200,
  };
  info.setFileVersion(version);
  info.setProductVersion(version);
  info.setStringValues(language, {
    CompanyName: NAME,
    FileDescription: NAME,
    FileVersion: version,
    InternalName: exeName,
    LegalCopyright: "",
    OriginalFilename: `${exeName}.exe`,
    ProductName: NAME,
    ProductVersion: version,
  });
  info.outputToResourceEntries(res.entries);

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
};
