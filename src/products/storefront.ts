export const categories = [
  'serum',
  'cream',
  'cleanser',
  'toner',
  'eye-care',
  'mask',
  'sunscreen',
  'mist',
  'exfoliant',
  'ampoule',
  'bundle',
  'other',
] as const;
export type Category = (typeof categories)[number];
export const concerns = [
  'acne-pores',
  'pigmentation',
  'anti-aging',
  'hydration',
  'glow',
] as const;
export type Concern = (typeof concerns)[number];
export type Language = 'en' | 'ar';

export function localized(
  lang: Language,
  en: string | null,
  ar: string | null,
  legacy: string | null = null,
) {
  const values = lang === 'ar' ? [ar, en, legacy] : [en, legacy, ar];
  return values.find((value) => value?.trim()) ?? null;
}
