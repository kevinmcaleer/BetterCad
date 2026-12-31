/** Every Ask AI eval, by id (#976). Add a case here and `npm run eval:ai -- --case <id>` runs it. */
import { JIGSAW_ROBOT } from "./jigsawRobot";
import { RP2350_ROBOT } from "./rp2350Robot";
import type { EvalCase } from "./types";

export const CASES: EvalCase[] = [RP2350_ROBOT, JIGSAW_ROBOT];
