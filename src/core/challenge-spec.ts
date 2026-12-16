import { z } from "zod";
import { hash, uuid } from "./witness.js";

const pins = z
  .array(z.object({ runId: uuid, sha256: hash }).strict())
  .min(1)
  .max(8);
const unique = (values: string[]) => new Set(values).size === values.length;
export const companions = [
  "companion_1_visible",
  "companion_2_visible",
  "companion_3_visible",
  "companion_4_visible",
] as const;
const assertion = z.enum(["page_loaded", "no_exceptions", "requested_reveal", ...companions]);
export type Assertion = z.infer<typeof assertion>;
export const specSchema = z
  .object({
    schemaVersion: z.literal("testcapabilities.challenge-spec.v1"),
    before: pins,
    candidate: pins,
    button: hash,
    anchors: z.array(hash).min(1).max(5).refine(unique),
    assertions: z.array(assertion).min(1).max(7).refine(unique),
  })
  .strict()
  .refine((s) => !companions.slice(s.anchors.length - 1).some((c) => s.assertions.includes(c)));
export type Spec = z.infer<typeof specSchema>;
