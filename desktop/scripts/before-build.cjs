// electron-builder `beforeBuild` hook. Resolving to false tells it node_modules are handled
// outside electron-builder: it then neither rebuilds native modules nor copies the web app's
// production dependencies into app.asar. The main process uses only Node and Electron
// built-ins; the server's dependencies are staged into desktop/build/server.
module.exports = async () => false;
