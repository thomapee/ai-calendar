import path from "node:path";

/**
 * The environment additions that make `python` in the AI's PowerShell the bundled one and keep
 * its files out of the home folder: the python folder first on PATH, no user site-packages,
 * UTF-8, `.pyc` and matplotlib caches under `userData`, and our matplotlibrc (Chinese fonts).
 * The PATH key keeps the casing the environment already uses (`Path` on Windows).
 */
export function pythonEnv(
  pythonDir: string,
  userData: string,
  env: NodeJS.ProcessEnv,
): Record<string, string> {
  const pathKey =
    Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "PATH";
  const current = env[pathKey];
  return {
    [pathKey]: current ? `${pythonDir};${current}` : pythonDir,
    PYTHONNOUSERSITE: "1",
    PYTHONUTF8: "1",
    PYTHONPYCACHEPREFIX: path.join(userData, "pycache"),
    MATPLOTLIBRC: path.join(pythonDir, "matplotlibrc"),
    MPLCONFIGDIR: path.join(userData, "matplotlib"),
  };
}

/** Written by scripts/fetch-python.mjs as its last step, so a half-built folder has none. */
export const PYTHON_STAMP = ".stamp";

/** Whether `pythonDir` holds a finished build: python.exe and the stamp. */
export function hasBundledPython(
  pythonDir: string,
  exists: (file: string) => boolean,
): boolean {
  return (
    exists(path.join(pythonDir, "python.exe")) &&
    exists(path.join(pythonDir, PYTHON_STAMP))
  );
}
