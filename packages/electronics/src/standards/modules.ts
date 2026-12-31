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
  /**
   * The chip's GPIO number behind each pin, by the pin's name here, where the board prints another name ("D2" is
   * GPIO5). Code written for the board needs these (#1089). Unset where the printed name is the GPIO number.
   */
  gpio?: Record<string, number>;
  /**
   * How the board is fed, where its own pages say: the range its input pin takes, and the pin that only carries
   * power from the USB socket. Pins by the first name on the symbol. The mistakes list checks both (#1095).
   */
  power?: {
    vin?: { pin: string; min: number; max: number };
    usbOnly?: string;
    /** The USB power pin is not joined to anything until pads under the board are soldered. */
    usbNeedsPads?: boolean;
  };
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

const BOOT = "A boot pin: what is joined to it at power-up can stop the board starting.";
/** What any free pin of an ESP32-C3 can do: its signals go to any pin through the chip's pin matrix. */
const ANY: StandardPin["jobs"] = ["pwm", "i2c-sda", "i2c-scl", "uart-tx", "uart-rx", "spi", "digital"];

/**
 * Espressif's ESP32-C3-DevKitM-1: a small wifi and Bluetooth board, 3.3 V pins. Eight pins are free to hand out.
 * The three boot pins, the two USB pins and the serial pair the board loads programs through are named and kept
 * back. IO5 is not given analogue input: it is the chip's second converter, which the datasheet says does not work
 * on some chip revisions. The chip has six PWM channels in all.
 */
export const ESP32_C3_DEVKITM_1: ModulePins = {
  name: "ESP32-C3-DevKitM-1",
  volts: 3.3,
  pins: [
    p("IO0", ["analogue-in", ...ANY]),
    p("IO1", ["analogue-in", ...ANY]),
    p("IO2", ["analogue-in", ...ANY], { avoid: BOOT }),
    p("IO3", ["analogue-in", ...ANY]),
    p("IO4", ["analogue-in", ...ANY]),
    p("IO5", ANY),
    p("IO6", ANY),
    p("IO7", ANY),
    p("IO8", ANY, { avoid: `${BOOT} It also drives the board's own light.` }),
    p("IO9", ANY, { avoid: BOOT }),
    p("IO10", ANY),
    p("IO18", ["digital"], { avoid: "One of the chip's own USB pins." }),
    p("IO19", ["digital"], { avoid: "One of the chip's own USB pins." }),
    p("TX", ["uart-tx", "digital"], { avoid: "The chip's first serial port, where it prints as it starts." }),
    p("RX", ["uart-rx", "digital"], { avoid: "The chip's first serial port, which programs can be loaded through." }),
  ],
  sources: [
    {
      title:
        "Espressif, ESP32-C3-DevKitM-1 user guide: header tables J1 and J3 (IO0 to IO10, IO18, IO19, TX GPIO21 U0TXD, RX GPIO20 U0RXD), GPIO2, GPIO8 and GPIO9 are strapping pins, RGB LED driven by GPIO8",
      url: "https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32c3/esp32-c3-devkitm-1/user_guide.html",
      checked: "2026-12-31",
    },
    {
      title:
        "Espressif, ESP32-C3 series datasheet: boot configurations (GPIO2, GPIO8, GPIO9), ADC1 on GPIO0 to GPIO4, ADC2 on GPIO5 not operable on some revisions, GPIO18 and GPIO19 are USB by default, signals mapped to any pin through the GPIO matrix, six LED PWM channels",
      url: "https://documentation.espressif.com/esp32-c3_datasheet_en.pdf",
      checked: "2026-12-31",
    },
    {
      title: "MicroPython, quick reference for the ESP32: PWM on all output-enabled pins, any output-capable pins for I2C, any GPIO for hardware UARTs",
      url: "https://docs.micropython.org/en/latest/esp32/quickref.html",
      checked: "2026-12-31",
    },
  ],
};

const S3_BOOT = "A boot pin of the board's chip: what is joined to it at power-up can stop the board starting.";

/**
 * The Arduino Nano ESP32 (ESP32-S3): the Nano's shape with wifi and Bluetooth, 3.3 V pins. Pins are named as printed.
 * A4 and A5 are "SDA" and "SCL" here, the first name on the library symbol's pins "SDA/A4" and "SCL/A5". B0 and B1
 * are the chip's two boot pins and are kept back. Only the jobs Arduino's datasheet gives a pin are listed for the
 * buses (serial on D0 and D1, SPI on D10 to D13, I2C on A4 and A5), though the chip can move them. VIN takes 6 to 21 V.
 */
export const ARDUINO_NANO_ESP32: ModulePins = {
  name: "Arduino Nano ESP32",
  volts: 3.3,
  pins: [
    p("D0", ["uart-rx", "digital"]),
    p("D1", ["uart-tx", "digital"]),
    p("D2", ["pwm", "digital"]),
    p("D3", ["pwm", "digital"]),
    p("D4", ["pwm", "digital"]),
    p("D5", ["pwm", "digital"]),
    p("D6", ["pwm", "digital"]),
    p("D7", ["pwm", "digital"]),
    p("D8", ["pwm", "digital"]),
    p("D9", ["pwm", "digital"]),
    p("D10", ["spi", "pwm", "digital"]),
    p("D11", ["spi", "pwm", "digital"]),
    p("D12", ["spi", "pwm", "digital"]),
    p("D13", ["spi", "digital"], { note: "Has the board's own light on it." }),
    p("A0", ["analogue-in", "digital"]),
    p("A1", ["analogue-in", "digital"]),
    p("A2", ["analogue-in", "digital"]),
    p("A3", ["analogue-in", "digital"]),
    p("SDA", ["i2c-sda", "analogue-in", "digital"], { note: "Printed A4." }),
    p("SCL", ["i2c-scl", "analogue-in", "digital"], { note: "Printed A5." }),
    p("A6", ["analogue-in", "digital"]),
    p("A7", ["analogue-in", "digital"]),
    p("B0", ["digital"], { avoid: S3_BOOT }),
    p("B1", ["digital"], { avoid: S3_BOOT }),
  ],
  // prettier-ignore
  gpio: {
    D0: 44, D1: 43, D2: 5, D3: 6, D4: 7, D5: 8, D6: 9, D7: 10, D8: 17, D9: 18, D10: 21, D11: 38, D12: 47, D13: 48,
    A0: 1, A1: 2, A2: 3, A3: 4, SDA: 11, SCL: 12, A6: 13, A7: 14,
  },
  power: { vin: { pin: "VIN", min: 6, max: 21 }, usbOnly: "VUSB" },
  sources: [
    {
      title:
        'Arduino Nano ESP32 datasheet ABX00083: 14 digital pins (21 with analogue), 8 analogue; I2C on A4 (SDA) and A5 (SCL); SPI on D13 SCK, D12 CIPO, D11 COPI, D10 CS; serial on D1 TX and D0 RX; all pins 3.3 V; headers with BOOT0 and BOOT1; DL2 is the SCK light; VIN 6 to 21 V; 5 V only on VBUS, straight from the USB socket, and "while powering the board via the VIN pin, the VBUS pin is not activated"',
      url: "https://docs.arduino.cc/resources/datasheets/ABX00083-datasheet.pdf",
      checked: "2026-12-31",
    },
    {
      title:
        "Arduino Help Center, Select pin numbering for Nano ESP32 in Arduino IDE: the GPIO number of each pin (D0 44, D1 43, D2 5 to D7 10, D8 17, D9 18, D10 21, D11 38, D12 47, D13 48, A0 1 to A3 4, A4 11, A5 12, A6 13, A7 14)",
      url: "https://support.arduino.cc/hc/en-us/articles/10483225565980-Select-pin-numbering-for-Nano-ESP32-in-Arduino-IDE",
      checked: "2026-12-31",
    },
    {
      title: "Arduino Nano ESP32 schematic ABX00083: GPIO0 and GPIO46 are boot pinstraps of the ESP32-S3R8",
      url: "https://docs.arduino.cc/resources/schematics/ABX00083-schematics.pdf",
      checked: "2026-12-31",
    },
    {
      title: "MicroPython, quick reference for the ESP32: PWM on all output-enabled pins",
      url: "https://docs.micropython.org/en/latest/esp32/quickref.html",
      checked: "2026-12-31",
    },
  ],
};

const I2C_ONLY = "For I2C only: the board's own motion sensor and security chip are on these two lines.";
const NINA_IN = "An input only, read through the board's radio module, and for 0 to 2.7 V.";

/**
 * The Arduino Nano RP2040 Connect: the Nano's shape with an RP2040 and a wifi and Bluetooth module, 3.3 V pins.
 * A4 and A5 ("SDA" and "SCL" here, as on the library symbol) are given I2C alone, and A6 and A7 analogue input alone,
 * as Arduino's pages say. A6 and A7 are kept back and have no GPIO number: they are on the radio module, not the
 * RP2040, so code reads them another way and they stop at 2.7 V. The 5 V pin
 * (VUSB) is off until its pads under the board are soldered.
 */
export const ARDUINO_NANO_RP2040_CONNECT: ModulePins = {
  name: "Arduino Nano RP2040 Connect",
  volts: 3.3,
  pins: [
    p("D0", ["uart-rx"]),
    p("D1", ["uart-tx"]),
    p("D2", ["pwm", "digital"]),
    p("D3", ["pwm", "digital"], { note: "Its inside pull-up cannot be used." }),
    p("D4", ["pwm", "digital"]),
    p("D5", ["pwm", "digital"]),
    p("D6", ["pwm", "digital"]),
    p("D7", ["pwm", "digital"]),
    p("D8", ["pwm", "digital"]),
    p("D9", ["pwm", "digital"]),
    p("D10", ["spi", "pwm", "digital"]),
    p("D11", ["spi", "pwm", "digital"]),
    p("D12", ["spi", "pwm", "digital"]),
    p("D13", ["spi", "digital"], { note: "Has the board's own light on it." }),
    p("A0", ["analogue-in", "pwm", "digital"]),
    p("A1", ["analogue-in", "pwm", "digital"]),
    p("A2", ["analogue-in", "pwm", "digital"]),
    p("A3", ["analogue-in", "pwm", "digital"]),
    p("SDA", ["i2c-sda"], { note: `Printed A4. ${I2C_ONLY}` }),
    p("SCL", ["i2c-scl"], { note: `Printed A5. ${I2C_ONLY}` }),
    p("A6", ["analogue-in"], { avoid: NINA_IN }),
    p("A7", ["analogue-in"], { avoid: NINA_IN }),
  ],
  // prettier-ignore
  gpio: {
    D0: 1, D1: 0, D2: 25, D3: 15, D4: 16, D5: 17, D6: 18, D7: 19, D8: 20, D9: 21, D10: 5, D11: 7, D12: 4, D13: 6,
    A0: 26, A1: 27, A2: 28, A3: 29, SDA: 12, SCL: 13,
  },
  power: { vin: { pin: "VIN", min: 4, max: 20 }, usbOnly: "VUSB", usbNeedsPads: true },
  sources: [
    {
      title: "Arduino Nano RP2040 Connect datasheet ABX00053: headers, A4 to A7 on the Nina W102, I2C on A4 and A5, 3.3 V, VIN 4 to 20 V",
      url: "https://docs.arduino.cc/resources/datasheets/ABX00053-datasheet.pdf",
      checked: "2026-12-31",
    },
    {
      title: "Arduino, Nano RP2040 Connect cheat sheet: PWM on all but A4 to A7, A4 and A5 for I2C only, A6 and A7 inputs only, VUSB pads",
      url: "https://docs.arduino.cc/tutorials/nano-rp2040-connect/rp2040-01-technical-reference",
      checked: "2026-12-31",
    },
    {
      title: "Arduino Help Center, About the analog pins on Nano RP2040 Connect: A4 to A7 input only, 0 to 2.7 V",
      url: "https://support.arduino.cc/hc/en-us/articles/7454007471004-About-the-analog-pins-on-Nano-RP2040-Connect",
      checked: "2026-12-31",
    },
    {
      title: "OpenMV MicroPython, Arduino Nano RP2040 Connect quick reference: the RP2040 GPIO behind each pin",
      url: "https://docs.openmv.io/openmvcam/quickref/arduino-nano-rp2040-connect.html",
      checked: "2026-12-31",
    },
  ],
};

/**
 * The Arduino Nano Every (ATmega4809): the Nano's shape and 5 V, with its own pins for PWM (D11 has none, unlike the
 * classic Nano) and A6 and A7 usable as on and off pins. Pins are named as on the library symbol.
 */
export const ARDUINO_NANO_EVERY: ModulePins = {
  name: "Arduino Nano Every",
  volts: 5,
  pins: [
    p("RX1", ["uart-rx"]),
    p("TX1", ["uart-tx"]),
    p("D2", ["digital"]),
    p("D3", ["pwm", "digital"]),
    p("D4", ["digital"]),
    p("D5", ["pwm", "digital"]),
    p("D6", ["pwm", "digital"]),
    p("D7", ["digital"]),
    p("D8", ["digital"]),
    p("D9", ["pwm", "digital"]),
    p("D10", ["pwm", "digital"]),
    p("MOSI", ["spi", "digital"]),
    p("MISO", ["spi", "digital"]),
    p("SCK", ["spi", "digital"]),
    p("A0", ["analogue-in", "digital"]),
    p("A1", ["analogue-in", "digital"]),
    p("A2", ["analogue-in", "digital"]),
    p("A3", ["analogue-in", "digital"]),
    p("SDA", ["i2c-sda", "analogue-in", "digital"]),
    p("SCL", ["i2c-scl", "analogue-in", "digital"]),
    p("A6", ["analogue-in", "digital"]),
    p("A7", ["analogue-in", "digital"]),
  ],
  power: { vin: { pin: "VIN", min: 4.5, max: 21 } },
  sources: [
    {
      title: "Arduino Nano Every datasheet ABX00028: pin table, PWM on D3, D5, D6, D9, D10, 5 V compatible, regulator input 4.5 to 21 V",
      url: "https://docs.arduino.cc/resources/datasheets/ABX00028-datasheet.pdf",
      checked: "2026-12-31",
    },
  ],
};

export const MODULES: ModulePins[] = [ARDUINO_NANO, ARDUINO_NANO_EVERY, ESP32_C3_DEVKITM_1, ARDUINO_NANO_ESP32, ARDUINO_NANO_RP2040_CONNECT];

/** The pin table of a module, by its name in the library. Only an exact name: each Nano is another board. */
export const moduleOf = (defName: string | undefined): ModulePins | undefined => MODULES.find((m) => m.name === defName);

/** A module's pin by the name on its symbol: "D0/RX" is D0. */
export const modulePin = (m: ModulePins | undefined, pinName: string): StandardPin | undefined => {
  const first = pinName.split("/")[0]!.trim().toUpperCase();
  return m?.pins.find((x) => x.name === first);
};
