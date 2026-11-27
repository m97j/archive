import { type Static, Type } from "@sinclair/typebox";

const identifier = Type.String({ format: "uuid" });
const editableText = (maxLength: number) =>
  Type.String({ minLength: 1, maxLength, pattern: "^(?=[^\\u0000]*\\S)[^\\u0000]*$" });

export const SITE_TARGET_NAMES = [
  "home",
  "archive",
  "about",
  "work",
  "research",
  "docs",
  "logs",
] as const;
const systemTargetName = Type.Union([
  Type.Literal("home"),
  Type.Literal("archive"),
  Type.Literal("about"),
  Type.Literal("work"),
  Type.Literal("research"),
  Type.Literal("docs"),
  Type.Literal("logs"),
]);
export const SiteLinkTargetSchema = Type.Union([
  Type.Object(
    { kind: Type.Literal("system"), name: systemTargetName },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal("content"), contentId: identifier },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal("external"), url: Type.String({ minLength: 9, maxLength: 2048 }) },
    { additionalProperties: false },
  ),
]);
export type SiteLinkTarget = Static<typeof SiteLinkTargetSchema>;

export const SiteLinkSchema = Type.Object(
  { label: editableText(100), target: SiteLinkTargetSchema },
  { additionalProperties: false },
);
export type SiteLink = Static<typeof SiteLinkSchema>;

const sectionProps = {
  visible: Type.Boolean(),
  title: Type.Optional(editableText(120)),
  eyebrow: Type.Optional(editableText(120)),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 12 })),
  links: Type.Optional(Type.Array(SiteLinkSchema, { maxItems: 8 })),
  lead: Type.Optional(
    Type.Object(
      { ...SiteLinkSchema.properties, description: editableText(500) },
      { additionalProperties: false },
    ),
  ),
};
export const SiteSectionSchema = Type.Object(
  {
    kind: Type.Union([
      Type.Literal("projects"),
      Type.Literal("latest"),
      Type.Literal("recommended"),
    ]),
    ...sectionProps,
  },
  { additionalProperties: false },
);
export type SiteSection = Static<typeof SiteSectionSchema>;

export const SiteHeaderItemSchema = Type.Object(
  { ...SiteLinkSchema.properties, mobile: Type.Boolean(), group: Type.Optional(editableText(60)) },
  { additionalProperties: false },
);
export type SiteHeaderItem = Static<typeof SiteHeaderItemSchema>;

export const SiteConfigurationSchema = Type.Object(
  {
    hero: Type.Object(
      {
        eyebrow: editableText(100),
        first: editableText(140),
        last: editableText(140),
        description: editableText(800),
        primary: SiteLinkSchema,
        secondary: SiteLinkSchema,
      },
      { additionalProperties: false },
    ),
    sections: Type.Array(SiteSectionSchema, { maxItems: 3 }),
    header: Type.Array(SiteHeaderItemSchema, { maxItems: 10 }),
  },
  { additionalProperties: false },
);
export type SiteConfiguration = Static<typeof SiteConfigurationSchema>;

export const PublicSiteConfigurationSchema = Type.Object({
  config: SiteConfigurationSchema,
  contentPaths: Type.Record(identifier, Type.String()),
  revisionId: Type.Union([identifier, Type.Null()]),
});
export type PublicSiteConfiguration = Static<typeof PublicSiteConfigurationSchema>;

export function safeSiteExternalUrl(value: string): boolean {
  if (!value.startsWith("https://") || /[\s\\]/.test(value)) return false;
  if (
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code <= 0x1f || code === 0x7f;
    })
  )
    return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}
