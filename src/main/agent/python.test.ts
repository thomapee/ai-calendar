import path from "node:path";
import { hasBundledPython, pythonEnv } from "./python";

describe("pythonEnv", () => {
  const py = path.join("C:\\App", "resources", "python");
  const data = "C:\\Users\\王 小明\\AppData\\Roaming\\AI日曆";

  it("puts the python folder first on PATH and keeps the rest", () => {
    const env = pythonEnv(py, data, { PATH: "C:\\Windows;C:\\x" });
    expect(env.PATH).toBe(`${py};C:\\Windows;C:\\x`);
  });

  it("keeps the casing Windows gave the variable, without a second PATH", () => {
    const env = pythonEnv(py, data, { Path: "C:\\Windows" });
    expect(env.Path).toBe(`${py};C:\\Windows`);
    expect(Object.keys(env).filter((k) => k.toLowerCase() === "path")).toEqual([
      "Path",
    ]);
  });

  it("works when PATH is missing or empty", () => {
    expect(pythonEnv(py, data, {}).PATH).toBe(py);
    expect(pythonEnv(py, data, { PATH: "" }).PATH).toBe(py);
  });

  it("keeps Python and matplotlib out of the home folder", () => {
    const env = pythonEnv(py, data, { PATH: "C:\\Windows" });
    expect(env).toMatchObject({
      PYTHONNOUSERSITE: "1",
      PYTHONUTF8: "1",
      PYTHONPYCACHEPREFIX: path.join(data, "pycache"),
      MATPLOTLIBRC: path.join(py, "matplotlibrc"),
      MPLCONFIGDIR: path.join(data, "matplotlib"),
    });
  });

  it("does not change the env it is given", () => {
    const env = { PATH: "C:\\Windows" };
    pythonEnv(py, data, env);
    expect(env).toEqual({ PATH: "C:\\Windows" });
  });
});

describe("hasBundledPython", () => {
  const dir = path.join("C:\App", "resources", "python");
  const has = (...present: string[]) => {
    const set = new Set(present.map((f) => path.join(dir, f)));
    return hasBundledPython(dir, (p) => set.has(p));
  };

  it("needs python.exe and the build stamp", () => {
    expect(has("python.exe", ".stamp")).toBe(true);
  });

  it("is not satisfied by python.exe alone (an unfinished build)", () => {
    expect(has("python.exe")).toBe(false);
    expect(has(".stamp")).toBe(false);
    expect(has()).toBe(false);
  });
});
