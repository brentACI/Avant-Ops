import { describe, expect, it } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import { audienceOk, iapJwtRequired, verifiedIapEmail } from "@/lib/iap";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const AUD = "/projects/1099317411441/locations/us-west1/services/avant-ops";

function jwt(claims: Record<string, unknown>, key = privateKey, kid = "k1") {
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: "ES256", kid, typ: "JWT" })}.${b64({ iss: "https://cloud.google.com/iap", aud: AUD, email: "pat@avantclimbing.com", iat: now, exp: now + 600, ...claims })}`;
  return `${head}.${sign("sha256", Buffer.from(head), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}
const deps = { keys: async () => ({ k1: pem }) as never, env: { K_SERVICE: "avant-ops" } as unknown as NodeJS.ProcessEnv };

describe("IAP signed sign-in token", () => {
  it("accepts IAP's token for this service and returns its email", async () => {
    expect(await verifiedIapEmail(jwt({}), deps)).toBe("pat@avantclimbing.com");
  });
  it("refuses a missing, forged, expired, wrong-issuer or other-service token", async () => {
    expect(await verifiedIapEmail(null, deps)).toBeNull();
    expect(await verifiedIapEmail(jwt({}, other), deps)).toBeNull();
    expect(await verifiedIapEmail(jwt({ exp: Math.floor(Date.now() / 1000) - 3600, iat: Math.floor(Date.now() / 1000) - 7200 }), deps)).toBeNull();
    expect(await verifiedIapEmail(jwt({ iss: "https://evil.example" }), deps)).toBeNull();
    expect(await verifiedIapEmail(jwt({ aud: "/projects/1/locations/us-west1/services/avant-hq-connector" }), deps)).toBeNull();
  });
  it("matches the audience to this Cloud Run service, or IAP_AUDIENCE when set", () => {
    expect(audienceOk(AUD, { K_SERVICE: "avant-ops" } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(audienceOk(AUD, { K_SERVICE: "other" } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(audienceOk(AUD, { IAP_AUDIENCE: "/projects/2/global/backendServices/9" } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
  it("is required in production only, with an emergency off switch", () => {
    expect(iapJwtRequired({ NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(iapJwtRequired({ NODE_ENV: "production", IAP_JWT: "off" } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(iapJwtRequired({ NODE_ENV: "development" } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
});
