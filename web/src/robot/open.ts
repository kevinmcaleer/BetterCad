import { readZip } from "./zipRead";
import { robotDoc, type OpenedRobot } from "./robotDoc";

export { robotNotice } from "./robotDoc";

/** A robot's .zip as a model, ready to open. Loaded when the first robot is. */
export async function readRobot(name: string, bytes: ArrayBuffer): Promise<OpenedRobot> {
  return robotDoc(await readZip(new Uint8Array(bytes)), name);
}
