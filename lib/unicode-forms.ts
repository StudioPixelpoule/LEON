/**
 * The Unicode forms a file name can take on disk.
 *
 * "é" can be stored as one character (NFC, the usual form on Linux and
 * Windows) or as "e" followed by a combining accent (NFD, the form a Mac
 * writes). Both look the same, but Linux compares file names byte by byte:
 * a path in one form does not find a file stored in the other.
 */

/**
 * The forms to try for a path or a name, most likely first and without
 * duplicates: as received, then NFC, then NFD. A plain ASCII value has a
 * single form.
 */
export function unicodeForms(value: string): string[] {
  const forms = [value]
  for (const form of [value.normalize('NFC'), value.normalize('NFD')]) {
    if (!forms.includes(form)) forms.push(form)
  }
  return forms
}
