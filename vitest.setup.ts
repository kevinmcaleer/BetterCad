import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";

// Let the event loop turn after every test. Kernel tests block for seconds at a time, and a file of them run back
// to back for over a minute starves the runner's messages to its reporter, which then fails the whole run with
// `[vitest-worker]: Timeout calling "onTaskUpdate"` although every test passed. The timer is taken here, before any
// test can swap it for a fake one.
const later = globalThis.setTimeout;
afterEach(() => new Promise<void>((done) => void later(done, 0)));
