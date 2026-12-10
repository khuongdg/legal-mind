/**
 * Chuẩn hóa văn bản tiếng Việt về NFC, chữ thường và gộp khoảng trắng thừa.
 */
export function normalizeVietnameseText(value: string): string {
  return value.normalize("NFC").toLocaleLowerCase("vi").replace(/\s+/g, " ").trim();
}

/**
 * Chuẩn hóa dấu thanh tiếng Việt (quy ước cũ/mới như òa/oà, úy/uý) để đối chiếu nguyên văn.
 */
export function normalizeVietnameseSourceText(value: string): string {
  let normalized = normalizeVietnameseText(value);
  const toneGroups = ["àèìòùỳ", "áéíóúý", "ảẻỉỏủỷ", "ãẽĩõũỹ", "ạẹịọụỵ"];
  const oTones = ["ò", "ó", "ỏ", "õ", "ọ"];
  const uTones = ["ù", "ú", "ủ", "ũ", "ụ"];

  for (let toneIndex = 0; toneIndex < toneGroups.length; toneIndex++) {
    for (const markedVowel of toneGroups[toneIndex]) {
      const baseVowel = markedVowel.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const toneOnO = `${oTones[toneIndex]}${baseVowel}`;
      const toneOnU = `${uTones[toneIndex]}${baseVowel}`;
      normalized = normalized.replaceAll(`o${markedVowel}`, toneOnO).replaceAll(`u${markedVowel}`, toneOnU);
    }
  }

  return normalized;
}

/**
 * Loại bỏ toàn bộ dấu tiếng Việt và chuyển đ -> d để so khớp từ khóa không dấu.
 */
export function stripVietnameseDiacritics(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Trích xuất các giá trị số (hỗ trợ cả dấu phẩy và dấu chấm thập phân) từ văn bản.
 */
export function extractNumbers(value: string): Set<string> {
  const result = new Set<string>();
  for (const match of value.matchAll(/\d+(?:[.,]\d+)?/g)) {
    const raw = match[0].replace(",", ".");
    result.add(raw);
    const num = Number(raw);
    if (!Number.isNaN(num)) {
      result.add(String(num));
    }
  }
  return result;
}

/**
 * Tách một đoạn trích dẫn thành các vế/câu độc lập (loại bỏ dấu đầu dòng và dấu câu cuối).
 */
export function splitQuoteParts(quote: string): string[] {
  return quote
    .split(/(?<=[.!?;:\n])\s+|(?:\.\.\.|…)/u)
    .map((part) =>
      part
        .trim()
        .replace(/^(?:[-*•]+|\d+[a-zđ]?\.|[a-zđ]\))\s+/i, "")
        .replace(/[.;:,…]+$/, "")
        .trim()
    )
    .filter((part) => part.length >= 8);
}

