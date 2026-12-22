/** Puts text on the clipboard; false when the browser refuses or has none, so no button says "Copied" by mistake. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
