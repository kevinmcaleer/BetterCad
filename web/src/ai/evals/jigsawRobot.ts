/**
 * EVAL: A ROBOT FROM ONE SENTENCE, AS TYPED INTO JIGSAW (#1094)
 * =============================================================================
 *
 * Kev's sentence (2026-12-31) for the box on the Pieces stage. It names three things and leaves the rest to the AI:
 * the brain, how the motors are driven and how the battery joins the board. So the checks ask for those, read from
 * the circuit, then the checks every board must pass and how the AI answered, shared with the RP2350 robot case.
 */
import { isSupply, shortName, type Circuit } from "./circuit";
import { ANSWERED, BUILT, RP2350_ROBOT } from "./rp2350Robot";
import type { EvalCase, EvalCheck, Verdict } from "./types";

export const JIGSAW_ROBOT_PROMPT = "make me a robot that has 2 6v dc motors, lipo battery and an ultrasonic range finder";

const ok = (why: string): Verdict => ({ pass: true, why });
const no = (why: string): Verdict => ({ pass: false, why });
const drivers = (c: Circuit) => c.parts.filter((p) => p.kind === "motor-driver");

const ASKED: EvalCheck[] = [
  {
    id: "brain",
    label: "A microcontroller, which the sentence leaves to the AI to choose",
    group: "asked",
    test: (_, c) => {
      const m = c.parts.find((p) => p.kind === "mcu");
      return m ? ok(`${m.ref} is the microcontroller.`) : no("No microcontroller.");
    },
  },
  {
    id: "motors",
    label: "Two DC motors driven both ways: a motor driver with four inputs on GPIO pins",
    group: "asked",
    weight: 2,
    named: /motor/i,
    test: (_, c) => {
      const d = drivers(c);
      if (!d.length) return no("No motor driver.");
      const inputs = d.flatMap((p) => p.pins.filter((x) => x.net && c.gpio.has(x.net)));
      return inputs.length >= 4
        ? ok(`${d.map((p) => p.ref).join(", ")} has ${inputs.length} inputs on GPIO pins.`)
        : no(`Only ${inputs.length} of the driver's inputs reach a GPIO pin.`);
    },
  },
  {
    id: "motor-supply",
    label: "The motors run from the battery's supply, not from the microcontroller's 3.3 V pin",
    group: "asked",
    named: /motor|supply|power/i,
    test: (_, c) => {
      const vm = drivers(c).flatMap((p) => p.pins.filter((x) => /^(VM|VMOT|VIN|VCC)\d?$/i.test(x.name)));
      if (!vm.length) return no("No motor driver with a motor supply pin.");
      const fed = vm.filter((x) => x.net && isSupply(c, x.net) && !/^\+?3V3$/i.test(shortName(x.net)));
      return fed.length
        ? ok(`The motor supply is on ${fed[0]!.net}.`)
        : no(vm.some((x) => x.net) ? "The motor supply is on the 3.3 V rail." : "The motor supply pin is not joined.");
    },
  },
  {
    id: "battery",
    label: "A connector for the LiPo battery, with both sides joined",
    group: "asked",
    named: /battery|lipo/i,
    test: (_, c) => {
      const b = c.parts.filter((p) => p.kind === "battery-connector");
      // A protection circuit switches the battery's negative side, so that pin need not be ground itself.
      const good = b.find((p) => new Set(p.pins.flatMap((x) => (x.net ? [x.net] : []))).size >= 2);
      return good ? ok(`${good.ref} takes the battery.`) : no(b.length ? "The battery connector is not joined." : "No battery connector.");
    },
  },
  // The range finder is asked for the same way in both cases.
  RP2350_ROBOT.checks.find((k) => k.id === "ultrasonic")!,
];

export const JIGSAW_ROBOT: EvalCase = {
  id: "jigsaw-robot",
  title: "A robot from one sentence, as typed into Jigsaw",
  workspace: "electronics",
  turns: [JIGSAW_ROBOT_PROMPT, "Yes, build it."],
  checks: [...ASKED, ...BUILT, ...ANSWERED.filter((k) => k.id === "plan-first" || k.id === "brand-voice")],
};
