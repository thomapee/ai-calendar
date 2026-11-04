import { rmSync } from "node:fs";

/** Every run starts from an empty database, never the developer's real one. */
export default function globalSetup() {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    rmSync(`.data/e2e.db${suffix}`, { force: true });
  }
}
