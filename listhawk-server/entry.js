// What Cloudflare runs: only the server itself. Cloudflare refuses a Worker that also exports plain values, as worker.js does for its tests.
export {default} from "./worker.js";
