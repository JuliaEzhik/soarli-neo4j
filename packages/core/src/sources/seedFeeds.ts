import type { FeedConfig } from "./types.ts";

/** German tech companies with verified public ATS feeds (checked Nov 2026). */
export const SEED_FEEDS: FeedConfig[] = [
  { id: "greenhouse-n26", type: "greenhouse", company: "N26", token: "n26", city: "Berlin", enabled: true },
  { id: "greenhouse-getyourguide", type: "greenhouse", company: "GetYourGuide", token: "getyourguide", city: "Berlin", enabled: true },
  { id: "greenhouse-contentful", type: "greenhouse", company: "Contentful", token: "contentful", city: "Berlin", enabled: true },
  { id: "greenhouse-celonis", type: "greenhouse", company: "Celonis", token: "celonis", city: "Munich", enabled: true },
  { id: "greenhouse-traderepublicbank", type: "greenhouse", company: "Trade Republic", token: "traderepublicbank", city: "Berlin", enabled: true },
  { id: "greenhouse-hellofresh", type: "greenhouse", company: "HelloFresh", token: "hellofresh", city: "Berlin", enabled: false },
  { id: "greenhouse-sumup", type: "greenhouse", company: "SumUp", token: "sumup", city: "Berlin", enabled: false },
  { id: "greenhouse-raisin", type: "greenhouse", company: "Raisin", token: "raisin", city: "Berlin", enabled: false },
  { id: "greenhouse-flix", type: "greenhouse", company: "Flix", token: "flix", city: "Munich", enabled: false },
  { id: "greenhouse-commercetools", type: "greenhouse", company: "commercetools", token: "commercetools", city: "Munich", enabled: false },
  { id: "greenhouse-solarisbank", type: "greenhouse", company: "Solaris", token: "solarisbank", city: "Berlin", enabled: false },
  { id: "greenhouse-moonfare", type: "greenhouse", company: "Moonfare", token: "moonfare", city: "Berlin", enabled: false },
  { id: "greenhouse-spryker", type: "greenhouse", company: "Spryker", token: "spryker", city: "Berlin", enabled: false },
  { id: "greenhouse-wunderflats", type: "greenhouse", company: "Wunderflats", token: "wunderflats", city: "Berlin", enabled: false },
  { id: "greenhouse-helsing", type: "greenhouse", company: "Helsing", token: "helsing", city: "Munich", enabled: false },
  { id: "greenhouse-isaraerospace", type: "greenhouse", company: "Isar Aerospace", token: "isaraerospace", city: "Munich", enabled: false },
  { id: "lever-researchgate", type: "lever", company: "ResearchGate", token: "researchgate", city: "Berlin", enabled: true },
  { id: "lever-finn", type: "lever", company: "FINN", token: "finn", city: "Munich", enabled: true },
  { id: "personio-personio", type: "personio", company: "Personio", token: "personio", city: "Munich", enabled: true },
  { id: "personio-1komma5grad", type: "personio", company: "1KOMMA5°", token: "1komma5grad", city: "Hamburg", enabled: false },
  { id: "personio-holidu", type: "personio", company: "Holidu", token: "holidu", city: "Munich", enabled: false },
  { id: "personio-ottonova", type: "personio", company: "ottonova", token: "ottonova", city: "Munich", enabled: false },
];
