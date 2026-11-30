import { TABLE } from "../../a11y/readingSettings/prepaint.ts";
import { READING_SETTING_LABELS as labels } from "../../a11y/readingSettings/schema.ts";

export type AppReadingPreference = {
  key: string;
  attribute: string;
  title: string;
  help?: string;
  defaultValue: string;
  options: { value: string; label: string }[];
};

const names: Record<string, Record<string, string>> = {
  readingOnly: { off: "Off", on: "On" },
  measure: {
    default: labels.measureDefault,
    narrow: labels.measureNarrow,
    wide: labels.measureWide,
  },
  contrast: { default: labels.contrastDefault, high: labels.contrastHigh },
  paragraphSpacing: { default: labels.spacingDefault, relaxed: labels.spacingRelaxed },
};

/** The native picker and its bridge use the same keys, defaults and allowed values as pre-paint. */
export const APP_READING_PREFERENCES: AppReadingPreference[] = TABLE.map((row) => {
  const field = row.dataset as keyof typeof labels;
  return {
    key: row.key,
    attribute: "data-" + row.dataset.replace(/[A-Z]/g, (char) => "-" + char.toLowerCase()),
    title: labels[field],
    ...(field === "readingOnly" ? { help: labels.readingOnlyHelp } : {}),
    defaultValue: row.defaultValue,
    options: row.allowed.map((value) => ({
      value,
      label: field === "typeScale" ? value + "%" : (names[field]?.[value] ?? value),
    })),
  };
});
