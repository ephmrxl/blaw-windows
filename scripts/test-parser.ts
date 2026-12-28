// Unit test untuk parser undang-undangan Indonesia dengan teks OCR rusak.
import { assessTextLayerQuality, parseIndonesianRegulationPages, analyzeParsedArticles, normalizeArticleKey, stripRepeatingHeadersAndFooters } from "../src/lib/legal-parser";

// Fixture teks OCR rusak yang disebutkan dalam persyaratan:
// - REPUBUK INDONESI,A -3
// - REFUBUK INDONESIA -5
// - INDONE$I,A -7
// - 3. Peke{a/Buruh. . . 
// - pen5rusunan
// - l*mbaga
// - mengakibat}an
// - seb"san

const OCR_DAMAGED_TEXT = `
PRESIDEN REPUBUK INDONESI,A -3

3. Peke{a/Buruh untuk setiap orang mengetahuinya

Disahkan di
Pen5rusunan

mengakibat}an

seb"san
`;

// Test 1: assessTextLayerQuality mendeteksi anomalikan
console.log("=== Test 1: assessTextLayerQuality ===");
const articles = parseIndonesianRegulationPages([OCR_DAMAGED_TEXT]);
const quality = assessTextLayerQuality(articles);
console.log("Quality score:", quality.qualityScore);
console.log("Warning message:", quality.warningMessage);
console.log("Anomaly ratio:", quality.anomalyRatio);
console.log("Problematic keys:", quality.problematicKeys);
console.log("Quality score < 50:", quality.qualityScore < 50);
console.log("Expected: qualityScore < 50 (detected as damaged), warningMessage present");
console.log("");

// Test 2: normalizeArticleKey
console.log("=== Test 2: normalizeArticleKey ===");
console.log("normalizeArticleKey('Pasal 1'):", normalizeArticleKey("Pasal 1"));
console.log("normalizeArticleKey('pasal 27A'):", normalizeArticleKey("pasal 27A"));
console.log("normalizeArticleKey('27'):", normalizeArticleKey("27"));
console.log("");

// Test 3: stripRepeatingHeadersAndFooters Membersihkan header/footer
console.log("=== Test 3: stripRepeatingHeadersAndFooters ===");
const { cleanedText, removedLines } = stripRepeatingHeadersAndFooters([OCR_DAMAGED_TEXT]);
console.log("Removed lines:", removedLines);
console.log("Contains REPUBUK:", cleanedText.includes("REPUBUK"));
console.log("Contains Peke:", cleanedText.includes("Peke"));
console.log("");

// Test 4: analyzeParsedArticles mendeteksi masalah
console.log("=== Test 4: analyzeParsedArticles ===");
const qualityReport = analyzeParsedArticles(
  articles,
  { explanationKeys: quality.problematicKeys }
);
console.log("Quality OK:", qualityReport.ok);
console.log("Total issues:", qualityReport.issues.length);
qualityReport.issues.forEach((issue) => {
  console.log(`  - ${issue.id}: ${issue.type} (${issue.severity}): ${issue.message}`);
});
console.log("");

// Test 5: Test pola header Lembaran Negara
console.log("=== Test 5: Lembaran Negara header patterns ===");
const testLines = [
  "PRESIDEN REPUBLIK INDONESIA",
  "REPUBUK INDONESI,A",
  "REFUBUK INDONESIA",
  "INDONE$I,A -7",
  "3. Peke{a/Buruh",
  "pen5rusunan",
  "l*mbaga",
  "mengakibat}an",
  "seb\"san",
  "Pasal 1",
  "BAB I",
];
testLines.forEach((line) => {
  const isHeader = /^PRESIDEN\s+REPUBLIK\s+INDONESA/.test(line) ||
    /^REPUBUK/.test(line) ||
    /^INDONE\$/.test(line);
  const isCatchword = /^\d+\.\s+[A-Z]/.test(line) || /^\d+\.\s+\(\d/.test(line);
  console.log(`"${line}" -> isHeader: ${isHeader}, isCatchword: ${isCatchword}`);
});

console.log("\n=== Semua test selesai ===");