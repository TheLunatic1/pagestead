/**
 * The Studio of a server at home is often opened as `http://192.168.1.20:4321`. A browser
 * takes some features away from such an address; these are the ones the Studio needs.
 * Has to be the first import: other modules use them while they load.
 */

if (typeof crypto.randomUUID !== "function")
  crypto.randomUUID = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };

if (!navigator.clipboard) {
  const refused = () => Promise.reject(new DOMException("needs https", "NotAllowedError"));
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText, write: refused, read: refused, readText: refused },
  });
}

/** The old way to copy, which works anywhere. */
async function writeText(text: string): Promise<void> {
  const active = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.style.cssText = "position:fixed;opacity:0";
  // Inside an open dialog: everything outside one cannot be focused.
  (active?.closest("dialog, [role=dialog]") ?? document.body).append(field);
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  if (active instanceof HTMLElement) active.focus();
  if (!copied) throw new DOMException("could not copy", "NotAllowedError");
}
