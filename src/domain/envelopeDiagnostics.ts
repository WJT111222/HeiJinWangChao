export const envelopeTreatments = [
  'unclosed_blocks', 'untagged_preface', 'tag_whitespace', 'fullwidth_brackets', 'thinking_case',
  'code_fence', 'missing_body_delimiters', 'missing_open_tag', 'identical_blocks', 'partial_closing_tag',
] as const;
export type EnvelopeTreatment = typeof envelopeTreatments[number];
