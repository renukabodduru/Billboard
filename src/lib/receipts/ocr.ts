import os from "node:os";

export interface OcrExtractionResult {
  text: string;
  method: "pdf-text" | "tesseract" | "none";
  warning?: string;
}

const OCR_TIMEOUT_MS = 18_000;

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("OCR timed out")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function extractDocumentText(
  buffer: Buffer,
  mimeType: string
): Promise<OcrExtractionResult> {
  if (mimeType === "application/pdf") {
    try {
      const { extractText } = await import("unpdf");
      const result = await withTimeout(
        extractText(new Uint8Array(buffer), { mergePages: true }),
        OCR_TIMEOUT_MS
      );
      const rawText = Array.isArray(result.text)
        ? result.text.join("\n")
        : (result.text ?? "");
      const cleaned = rawText.trim();
      return {
        text: cleaned,
        method: "pdf-text",
        warning:
          cleaned.length === 0
            ? "PDF has no embedded text layer; relying on Gemini multimodal vision."
            : undefined,
      };
    } catch (error) {
      return {
        text: "",
        method: "none",
        warning: `PDF text extraction skipped: ${error instanceof Error ? error.message : "unknown error"
          }`,
      };
    }
  }

  if (mimeType.startsWith("image/")) {
    if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
      return { text: "", method: "none" };
    }
    try {
      const { createWorker } = await import("tesseract.js");
      const text = await withTimeout(
        (async () => {
          const worker = await createWorker("eng", undefined, {
            cachePath: os.tmpdir(),
          });
          try {
            const {
              data: { text: recognized },
            } = await worker.recognize(buffer);
            return recognized.trim();
          } finally {
            await worker.terminate();
          }
        })(),
        OCR_TIMEOUT_MS
      );
      return {
        text,
        method: "tesseract",
        warning:
          text.length === 0
            ? "OCR produced no readable text; relying on Gemini vision."
            : undefined,
      };
    } catch (error) {
      return {
        text: "",
        method: "none",
        warning: `Image OCR unavailable (${error instanceof Error ? error.message : "unknown error"
          }); relying on Gemini vision.`,
      };
    }
  }

  return { text: "", method: "none" };
}
