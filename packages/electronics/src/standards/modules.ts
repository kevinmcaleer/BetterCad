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
  power?: { vin?: { pin: string; min: number; max: number }; usbOnly?: string };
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

export const MODULES: ModulePins[] = [ARDUINO_NANO, ESP32_C3_DEVKITM_1, ARDUINO_NANO_ESP32];

/** The pin table of a module, by its name in the library. Only an exact name: a Nano Every is another board. */
export const moduleOf = (defName: string | undefined): ModulePins | undefined => MODULES.find((m) => m.name === defName);

/** A module's pin by the name on its symbol: "D0/RX" is D0. */
export const modulePin = (m: ModulePins | undefined, pinName: string): StandardPin | undefined => {
  const first = pinName.split("/")[0]!.trim().toUpperCase();
  return m?.pins.find((x) => x.name === first);
};
