// parserApi.js
const express = require("express");
const router = express.Router();

// function extractExtraFields(fullText) {
//   let accountNo = null;
//   let ifsc = null;

//   // Account No (look for "A/c No" or long standalone number)
//   const accMatch = fullText.match(/(?:A\/c\s*No\.?|Account\s*No\.?)\s*[:\-]?\s*(\d{9,18})/i);
//   if (accMatch) {
//     accountNo = accMatch[1];
//   } else {
//     const longNum = fullText.match(/\b\d{9,18}\b/);
//     if (longNum) accountNo = longNum[0];
//   }

//   // IFSC Code
//   const ifscMatch = fullText.match(/\b[A-Z]{4}0[A-Z0-9]{6}\b/);
//   if (ifscMatch) {
//     ifsc = ifscMatch[0];
//   }

//   return { accountNo, ifsc };
// }

// API endpoint



// Try to extract accountNo and IFSC from full OCR text + word list, using shortAcc as strong signal.
exports.extractAccountIfsc = (fullText, words = [], shortAcc = null) =>{
  let accountNo = null;
  let ifsc = null;

  // 1) IFSC (simple reliable regex)
  const ifscMatch = fullText.match(/\b[A-Z]{4}0[A-Z0-9]{6}\b/);
  if (ifscMatch) ifsc = ifscMatch[0];

  // 2) Build numeric candidates from full text (keep sequences of digits, allow spaces/dashes inside)
  const rawCandidates = Array.from(new Set(
    (fullText.match(/\d[\d\s\-]{6,20}\d/g) || []).map(s => s.replace(/[\s\-]/g, ""))
  )).filter(Boolean);

  // 3) If shortAcc available, prefer candidate that endsWith shortAcc
  if (shortAcc && rawCandidates.length) {
    const found = rawCandidates.find(c => c.endsWith(shortAcc));
    if (found) {
      accountNo = found;
      return { accountNo, ifsc };
    }
  }

  // 4) If no match, check neighbors of words that look like "A/c" "Account" "Ac."
  if (words && words.length) {
    // Normalize words to plain text
    const wordTexts = words.map(w => (w.text || "").trim());

    // find index of label token 'A/c' or 'Ac' or 'Account'
    let idx = wordTexts.findIndex(t => /^(A\/?c\.?|Ac|A\/c|Account)$/i.test(t.replace(/\W+/g, "")));
    if (idx === -1) {
      idx = wordTexts.findIndex(t => /Account/i.test(t));
    }

    if (idx !== -1) {
      // look rightwards for numeric-looking words to combine
      let collected = "";
      for (let i = idx + 1; i < Math.min(wordTexts.length, idx + 8); i++) {
        const cleaned = wordTexts[i].replace(/[^0-9]/g, "");
        if (!cleaned) continue;
        collected += cleaned;
        // if collected length reasonable, return it
        if (collected.length >= 8 && collected.length <= 20) {
          accountNo = collected;
          return { accountNo, ifsc };
        }
      }
    }
  }

  // 5) Fallback: prefer candidate with length 10-18 or the longest candidate
  if (!accountNo && rawCandidates.length) {
    accountNo = rawCandidates.find(c => c.length >= 10 && c.length <= 18) || rawCandidates.sort((a,b)=>b.length-a.length)[0];
  }

  return { accountNo, ifsc };
}




// router.post("/parse-bank-details", (req, res) => {
//   const { ocrText } = req.body;
//   if (!ocrText) {
//     return res.status(400).json({ success: false, message: "ocrText is required" });
//   }

//   const details = extractAccountIfsc(ocrText);
//   console.log("Extracted Details:", details);
//   res.json({ success: true, fields: details });
// });

// module.exports = router;
