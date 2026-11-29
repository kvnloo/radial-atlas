// Shared settings for the optional online clients (social, party, cast). `api` is the base path of the
// serverless relay (Sound Atlas: "/api"); null means no relay is deployed for this site, and every client
// call fails at once without touching the network, so likes, rooms and casting degrade quietly.
export const CFG = { api: null, ns: "atlas", name: "Atlas" };
export function configure(o = {}) { Object.assign(CFG, o); return CFG; }
export const online = () => !!CFG.api;
