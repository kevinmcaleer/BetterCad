/**
 * A guest app, such as Jigsaw, asks before it uses an AI key you saved for BetterCad (#1096). The answer is kept on
 * this device, and Settings can change it.
 */
export type GuestAnswer = "yes" | "no";

const keyOf = (guest: string) => `bettercad.ai.guest.${guest.toLowerCase()}`;

/** What you said, or null when you have not been asked or the browser keeps nothing. */
export function guestAnswer(guest: string): GuestAnswer | null {
  try {
    const v = localStorage.getItem(keyOf(guest));
    return v === "yes" || v === "no" ? v : null;
  } catch {
    return null;
  }
}

export function keepGuestAnswer(guest: string, answer: GuestAnswer): void {
  try {
    localStorage.setItem(keyOf(guest), answer);
  } catch {
    // Private mode: it asks again next time.
  }
}
