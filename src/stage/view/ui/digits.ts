/** Numbers as the game's screens write them (TextMeshProExtensions.GetSpriteAssetText, 0x4B0EA80 and 0x4B0EC68). */
export function number(n: number | bigint): string {
  const s = String(n < 0 ? -n : n).replace(/\d/g, "<sprite=$&>");
  return n < 0 ? `<sprite name="12">${s}` : s;
}
/** a string of digits and signs; with `gray`, the zeros before the number are the sheet's gray ones */
export function digits(text: string, gray = false): string {
  let out = "";
  for (const c of text) {
    if (/\d/.test(c)) {
      if (gray && c === "0") out += '<sprite name="17">';
      else {
        gray = false;
        out += `<sprite=${c}>`;
      }
    } else if (c === ",") out += gray ? '<sprite name="18">' : '<sprite name="10">';
    else if (c === ".") out += '<sprite name="11">';
    else if (c === "-") out += '<sprite name="12">';
    else if (c === ":") out += '<sprite name="13">';
    else throw new Error(`no digit for ${c}`);
  }
  return out;
}
export const grouped = (n: bigint, width = 0): string => String(n).padStart(width, "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
