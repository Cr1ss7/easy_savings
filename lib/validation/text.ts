/**
 * Utilidades de texto compartidas por la validación del servidor y por la
 * importación de Excel (que corre en el navegador). Módulo puro.
 */

/** Longitud máxima de un nombre (igual que el CHECK de la base de datos). */
export const MAX_NAME_LENGTH = 80;

/**
 * Caracteres de control o invisibles que no se permiten en nombres.
 * Rangos: C0 (0x00–0x1F), DEL + C1 (0x7F–0x9F), separadores de línea/párrafo
 * (0x2028, 0x2029) y caracteres invisibles o de control bidireccional
 * ("Trojan Source": 0x200B–0x200F, 0x202A–0x202E, 0x2060–0x2064, 0x2066–0x2069,
 * 0xFEFF), que permiten disfrazar un nombre en la interfaz o en el Excel exportado,
 * y sustitutos sueltos (0xD800–0xDFFF, texto mal formado).
 * (Se comparan códigos numéricos: no hay literales invisibles en el código fuente.)
 */
export function isControlChar(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2064) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff ||
    // Mitad de un par sustituto sin su pareja (texto UTF-16 mal formado): no es
    // un carácter válido y Postgres no puede guardarlo.
    (code >= 0xd800 && code <= 0xdfff)
  );
}

export function hasControlChars(value: string): boolean {
  for (const char of value) {
    if (isControlChar(char.codePointAt(0)!)) return true;
  }
  return false;
}

/**
 * Limpia un nombre que viene de un archivo: los saltos de línea y tabuladores
 * pasan a espacio, el resto de caracteres de control o invisibles se quitan,
 * se normaliza a NFC, se colapsan los espacios y se recorta a 80 caracteres.
 * Devuelve también qué se cambió (para avisar en la vista previa).
 */
export function sanitizeName(raw: string): {
  value: string;
  stripped: boolean;
  truncated: boolean;
} {
  let stripped = false;
  let out = "";
  for (const char of raw) {
    const code = char.codePointAt(0)!;
    if (code === 0x09 || code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029) {
      out += " ";
    } else if (isControlChar(code)) {
      stripped = true;
    } else {
      out += char;
    }
  }
  // NFC después de quitar invisibles: así una letra y su tilde separadas por un
  // carácter invisible vuelven a unirse ("e" + tilde → "é").
  out = out.normalize("NFC").replace(/\s+/g, " ").trim();
  // Zod mide en unidades UTF-16 (`string.length`): se recorta con esa misma
  // medida, sin partir nunca un emoji (par sustituto) por la mitad.
  const truncated = out.length > MAX_NAME_LENGTH;
  if (truncated) {
    let cut = "";
    for (const char of out) {
      if (cut.length + char.length > MAX_NAME_LENGTH) break;
      cut += char;
    }
    out = cut.trim();
  }
  return { value: out, stripped, truncated };
}

/**
 * Clave para comparar nombres sin importar mayúsculas, tildes ni espacios:
 * "  Alimentación " y "alimentacion" → "alimentacion".
 */
export function nameKey(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}
