/** Serialize atomic bridge snapshot writes and report a persistent failure once. */
import { mkdir, rename, writeFile } from 'node:fs/promises';

/**
 * Create the queued file writer used by the DSH status bridge.
 * @param {{ userRoot: string, bridgePath: string, pluginName: string, logger?: { warn?: (message: string) => void } }} options
 * @returns {(body: string) => void} Queue one atomic snapshot write.
 */
export function createBridgeWriter({ userRoot, bridgePath, pluginName, logger }) {
  let writeQueue = Promise.resolve();
  let warnedWrite = false;

  return (body) => {
    const tempPath = `${bridgePath}.${process.pid}.tmp`;
    writeQueue = writeQueue
      .then(async () => {
        await mkdir(userRoot, { recursive: true });
        await writeFile(tempPath, body, 'utf8');
        await rename(tempPath, bridgePath);
      })
      .catch((error) => {
        if (!warnedWrite) {
          warnedWrite = true;
          logger?.warn?.(
            `[${pluginName}] Failed to write bridge state: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      });
  };
}
