import type { Sourced, StandardPin } from "./types";

/**
 * What the pins of a microcontroller module can do, for the modules Join it for me knows beyond the Pico family
 * (#943). Like a board standard's pin table, nothing here is guessed: each table names the pages it was read from.
 */
export interface ModulePins {
  /** The module's name in the library, which is how a placed part is matched: "Arduino Nano". */
  name: string;
  /** The voltage its pins work at. */
  volts: number;
  /** By the name printed on the board. A pin's number is not used: `pin` repeats the name. */
  pins: StandardPin[];
  sources: Sourced[];
}

const p = (name: string, jobs: StandardPin["jobs"], more: Partial<StandardPin> = {}): StandardPin => ({ pin: name, name, jobs, ...more });
const NO_PWM_WITH_SERVOS = { job: "pwm" as const, when: "servos" as const, why: "The Servo library takes the timer that gives D9 and D10 their PWM." };

/**
 * The classic Arduino Nano (ATmega328P). A6 and A7 are given the one job the datasheet lists for them, analogue
 * input, so they are never handed out as on and off pins.
 */
export const ARDUINO_NANO: ModulePins = {
  name: "Arduino Nano",
  volts: 5,
  pins: [
    p("D0", ["uart-rx", "digital"], { avoid: "Used by USB when you upload a sketch." }),
    p("D1", ["uart-tx", "digital"], { avoid: "Used by USB when you upload a sketch." }),
    p("D2", ["digital"]),
    p("D3", ["pwm", "digital"]),
    p("D4", ["digital"]),
    p("D5", ["pwm", "digital"]),
    p("D6", ["pwm", "digital"]),
    p("D7", ["digital"]),
    p("D8", ["digital"]),
    p("D9", ["pwm", "digital"], { loses: NO_PWM_WITH_SERVOS }),
    p("D10", ["pwm", "digital"], { loses: NO_PWM_WITH_SERVOS }),
    p("D11", ["pwm", "digital"]),
    p("D12", ["digital"]),
    p("D13", ["digital"], { note: "Has the Nano's own light on it." }),
    p("A0", ["analogue-in", "digital"]),
    p("A1", ["analogue-in", "digital"]),
    p("A2", ["analogue-in", "digital"]),
    p("A3", ["analogue-in", "digital"]),
    p("A4", ["i2c-sda", "analogue-in", "digital"]),
    p("A5", ["i2c-scl", "analogue-in", "digital"]),
    p("A6", ["analogue-in"]),
    p("A7", ["analogue-in"]),
  ],
  sources: [
    {
      title: "Arduino Nano datasheet A000005: pin tables (D0/RX0, D1/TX1, D2 to D13, A0 to A7), UART TTL (5V)",
      url: "https://docs.arduino.cc/resources/datasheets/A000005-datasheet.pdf",
      checked: "2026-12-22",
    },
    {
      title: "Arduino Help Center, Use PWM output with Arduino: UNO (R3 and earlier), Nano, Mini on 3, 5, 6, 9, 10, 11",
      url: "https://support.arduino.cc/hc/en-us/articles/9350537961500-Use-PWM-output-with-Arduino",
      checked: "2026-12-22",
    },
    {
      title: "Arduino reference, Wire: Nano on A4 (SDA), A5 (SCL)",
      url: "https://reference.arduino.cc/reference/en/language/functions/communication/wire/",
      checked: "2026-12-22",
    },
  ],
};

export const MODULES: ModulePins[] = [ARDUINO_NANO];

/** The pin table of a module, by its name in the library. Only an exact name: a Nano ESP32 is another board. */
export const moduleOf = (defName: string | undefined): ModulePins | undefined => MODULES.find((m) => m.name === defName);

/** A module's pin by the name on its symbol: "D0/RX" is D0. */
export const modulePin = (m: ModulePins | undefined, pinName: string): StandardPin | undefined => {
  const first = pinName.split("/")[0]!.trim().toUpperCase();
  return m?.pins.find((x) => x.name === first);
};
