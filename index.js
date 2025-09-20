const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const Tesseract = require("tesseract.js");
const axios = require("axios");
const { extractAccountIfsc } = require("./parseApi");
//const parserApi = require("./parseApi");


const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
//app.use(parserApi);
const PORT = 3000;

// Upload setup (store file temporarily in "uploads")
const upload = multer({ dest: "uploads/" });

// Path to tessdata folder
const TESSDATA_DIR = path.resolve(__dirname, "tessdata");

// Health check route
app.get("/", (req, res) => {
  res.send("MICR OCR API is running...");
});

// OCR endpoint (POST image)
app.post("/ocr", upload.single("cheque"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded" });
  }

  try {
    const imagePath = req.file.path;

    // Run OCR with E13B traineddata
    const { data: { text } } = await Tesseract.recognize(
      imagePath,
      "e13b",  // using e13b MICR model
      // "eng+e13b",
      {
        langPath: TESSDATA_DIR, // 👈 point to your tessdata folder
        logger: m => console.log(m), // optional progress log
      }
    );

    // Cleanup uploaded file
    
    const newOutput = cleanMICRText(text);
    const kg = normalizeMICR(text)
    // const numbers = (kg.match(/\d+/g) || []).map(n => n.trim());
    //  const extraData =extractExtraFields(text);

    //const extraData = await extractAcc(text);
    const micrNormalized = normalizeMICR(text);    
    let fields = extractMicrFields(micrNormalized);
    fields = postProcessFields(fields);

    // Now run ENG OCR (you already have this)
    const { data: { text: engText, words } } = await Tesseract.recognize(
      imagePath,
      "eng",
      { langPath: TESSDATA_DIR, logger: m => console.log("ENG:", m) }
    );

    const extraData = extractAccountIfsc(engText, words || [], fields.shortAccNo);
    fs.unlinkSync(imagePath);
    //let fields = extractMicrFields(kg);
    //fields =  postProcessFields(fields);
    //console.log("Normalized MICR:", extraData);
    res.json({
      success: true,
      //micrText: text.trim(),
      //cleanedText: newOutput,
      normalizedText: kg,
      fields: { ...fields, accountNo: extraData.accountNo, ifsc: extraData.ifsc},

    });
  } catch (err) {
    console.error("❌ OCR Error:", err);
    res.status(500).json({ error: "OCR failed", details: err.message });
  }
});





//--------------------

// app.post("/ocr", upload.single("cheque"), async (req, res) => {
//   if (!req.file) {
//     return res.status(400).json({ error: "No file uploaded" });
//   }

//   const imagePath = req.file.path;

//   try {
//     // ---- Pass 1: MICR with e13b ----
//     const { data: { text: micrText } } = await Tesseract.recognize(
//       imagePath,
//       "e13b",
//       {
//         langPath: TESSDATA_DIR,
//         logger: m => console.log("MICR:", m.status, m.progress)
//       }
//     );

//     const micrNormalized = normalizeMICR(micrText);
//     let fields = extractMicrFields(micrNormalized);
//     fields = postProcessFields(fields);

//     // ---- Pass 2: Normal text with eng ----
//     const { data: { text: fullText } } = await Tesseract.recognize(
//       imagePath,
//       "eng",
//       {
//         langPath: TESSDATA_DIR,
//         logger: m => console.log("ENG:", m.status, m.progress)
//       }
//     );

//     const extraData = extractExtraFields(fullText);

//     // Cleanup
//     fs.unlinkSync(imagePath);

//     res.json({
//       success: true,
//       micrNormalized,
//       fields: { ...fields, ...extraData },
//     });

//   } catch (err) {
//     console.error("❌ OCR Error:", err);
//     res.status(500).json({ error: "OCR failed", details: err.message });
//   }
// });


// Start server
app.listen(PORT, () => {
  console.log(`✅ Server listening: http://localhost:${PORT}`);
});




function cleanMICRText(text) {
  // Replace MICR symbols with spaces/digits where possible
  return text
    .replace(/[^0-9]/g, "")  // keep only numbers
    .replace(/\s+/g, " ")    // normalize spaces
    .trim();
}


// function normalizeMICR(text) {
//   return text
//     .replace(/</g, " ")   // MICR "transit" → space
//     .replace(/;/g, " ")   // similar
//     .replace(/=/g, "-")   // common OCR confusion
//     .replace(/[^0-9 -]/g, "");  // allow digits + dash
// }


// function extractMICRFields(text) {
//   // Match sequences of digits
//   const numbers = text.match(/\d+/g) || [];

//   if (numbers.length < 4) {
//     return {
//       chequeNo: null,
//       micrCode: null,
//       shortAccNo: null,
//       transactionCode: null,
//       rawNumbers: numbers
//     };
//   }

//   // Take last 4 detected numbers
//   const chequeNo = numbers[numbers.length - 4];
//   const micrCode = numbers[numbers.length - 3];
//   const shortAccNo = numbers[numbers.length - 2];
//   const transactionCode = numbers[numbers.length - 1];

//   return {
//     chequeNo,
//     micrCode,
//     shortAccNo,
//     transactionCode,
//     rawNumbers: numbers
//   };
// }



// --- Normalizer ---
function normalizeMICR(text) {
  return text
    .replace(/[<;\u003C]/g, " ")   // transit-like symbols -> space
    .replace(/[=]/g, " ")          // equal often OCR confusion -> space
    .replace(/[^0-9\s-]/g, " ")    // keep only digits/space/dash
    .replace(/-+/g, " ")           // collapse dashes
    .replace(/\s+/g, " ")
    .trim();
}

// --- Extractor ---
function extractMicrFields(normalizedText) {
  const nums = (normalizedText.match(/\d+/g) || []).map(n => n.trim());
  if (nums.length === 0) {
    return { chequeNo: null, micrCode: null, shortAccNo: null, transactionCode: null, rawNumbers: nums };
  }

  const tail = nums.slice(Math.max(0, nums.length - 12));
  let micrIdx = -1;

  // Find MICR (prefer 9-digit)
  for (let i = tail.length - 1; i >= 0; i--) {
    if (tail[i].length === 9) { micrIdx = i; break; }
  }
  if (micrIdx === -1) {
    for (let i = tail.length - 1; i >= 0; i--) {
      if (tail[i].length >= 7 && tail[i].length <= 10) { micrIdx = i; break; }
    }
  }

  let chequeNo = null, micrCode = null, shortAccNo = null, transactionCode = null;

  if (micrIdx !== -1) {
    micrCode = tail[micrIdx];

    // Cheque (6-digit preferred, fallback 4–7 digits)
    for (let i = micrIdx - 1; i >= Math.max(0, micrIdx - 5); i--) {
      if (tail[i].length === 6) { chequeNo = tail[i]; break; }
    }
    if (!chequeNo) {
      for (let i = micrIdx - 1; i >= Math.max(0, micrIdx - 6); i--) {
        if (tail[i].length >= 4 && tail[i].length <= 7) { chequeNo = tail[i]; break; }
      }
    }

    // Short account
    for (let i = micrIdx + 1; i <= Math.min(tail.length - 1, micrIdx + 5); i++) {
      if (tail[i].length >= 4 && tail[i].length <= 7) { shortAccNo = tail[i]; break; }
    }

    // Transaction
    let transIdx = shortAccNo ? tail.indexOf(shortAccNo) + 1 : micrIdx + 1;
    if (transIdx >= 0 && transIdx < tail.length && tail[transIdx].length <= 3) {
      transactionCode = tail[transIdx];
    }
  }

  // Contiguous pattern fallback
  if (!chequeNo || !micrCode || !shortAccNo || !transactionCode) {
    for (let i = 0; i <= nums.length - 4; i++) {
      const [a, b, c, d] = [nums[i], nums[i + 1], nums[i + 2], nums[i + 3]];
      if (a.length >= 4 && a.length <= 7 &&
        b.length >= 7 && b.length <= 10 &&
        c.length >= 4 && c.length <= 7 &&
        d.length >= 1 && d.length <= 3) {
        chequeNo = chequeNo || a;
        micrCode = micrCode || b;
        shortAccNo = shortAccNo || c;
        transactionCode = transactionCode || d;
        break;
      }
    }
  }

  // Last-4 fallback
  if ((!chequeNo || !micrCode || !shortAccNo || !transactionCode) && nums.length >= 4) {
    const last4 = nums.slice(-4);
    chequeNo = chequeNo || last4[0];
    micrCode = micrCode || last4[1];
    shortAccNo = shortAccNo || last4[2];
    transactionCode = transactionCode || last4[3];
  }

  return { chequeNo, micrCode, shortAccNo, transactionCode, rawNumbers: nums };
}

// function extractFields(numbers) {
//   let chequeNo = null;
//   let micrCode = null;
//   let shortAccNo = null;
//   let transactionCode = null;

//   // Cheque number: first 6 digits
//   for (let i = 0; i < numbers.length; i++) {
//     if (/^\d{6}$/.test(numbers[i])) {
//       chequeNo = numbers[i];
//       break;
//     }
//   }

//   // MICR Code: 9-digit number
//   for (let i = 0; i < numbers.length; i++) {
//     if (/^\d{9}$/.test(numbers[i])) {
//       micrCode = numbers[i];
//       break;
//     }
//   }

//   // Transaction code: last 2 digits
//   for (let i = numbers.length - 1; i >= 0; i--) {
//     if (/^\d{2}$/.test(numbers[i])) {
//       transactionCode = numbers[i];
//       break;
//     }
//   }

//   // Short Account Number: only if valid 6-digit found between MICR and transaction code
//   const micrIndex = numbers.indexOf(micrCode);
//   const txnIndex = numbers.indexOf(transactionCode);

//   if (micrIndex !== -1 && txnIndex !== -1) {
//     for (let i = micrIndex + 1; i < txnIndex; i++) {
//       if (/^\d{6}$/.test(numbers[i])) {
//         shortAccNo = numbers[i];
//         break;
//       }
//     }
//   }

//   return { chequeNo, micrCode, shortAccNo, transactionCode, rawNumbers: numbers };
// }




function postProcessFields(fields) {
  let { chequeNo, micrCode, shortAccNo, transactionCode } = fields;

  // Fix length issues
  if (chequeNo && chequeNo.length === 6) {
    chequeNo = chequeNo.replace(/^64[48]/, "642"); // common 8/2 confusion
  }

  if (micrCode && micrCode.length === 9) {
    micrCode = micrCode.replace(/^4009/, "4000"); // fix 9 → 0 in MICR
  }

  if (shortAccNo && shortAccNo.length === 5) {
    shortAccNo = shortAccNo.padStart(6, "0"); // ensure 6 digits
  }

  if (transactionCode && transactionCode.length < 2) {
    transactionCode = transactionCode.padStart(2, "0");
  }

  return { chequeNo, micrCode, shortAccNo, transactionCode };
}


// meet.google.com/mvm-jvdq-owo

//-- For extracting Account number and IFSC from MICR code --//
function extractExtraFields(fullText) {
  let accountNo = null;
  let ifsc = null;

  // Account No (look for "A/c No" or standalone long number 9–18 digits)
  const accMatch = fullText.match(/(?:A\/c\s*No\.?|Account\s*No\.?)\s*[:\-]?\s*(\d{9,18})/i);
  if (accMatch) {
    accountNo = accMatch[1];
  } else {
    const longNum = fullText.match(/\b\d{9,18}\b/);
    if (longNum) accountNo = longNum[0];
  }

  // IFSC Code
  const ifscMatch = fullText.match(/\b[A-Z]{4}0[A-Z0-9]{6}\b/);
  if (ifscMatch) {
    ifsc = ifscMatch[0];
  }

  return { accountNo, ifsc };
}

const extractAcc = async (text) => {
  let extraData = {};
  try {
    const parserResp = await axios.post("http://localhost:3000/parse-bank-details", {
      ocrText: text
    });

    //console.log("Parser API response:", parserResp.data);
    if (parserResp.data.success) {
      extraData = parserResp.data.fields;
    }
  } catch (e) {
    console.error("Parser API failed:", e.message);
  }
  console.log("Parser API response:", extraData);
  return extraData;
}