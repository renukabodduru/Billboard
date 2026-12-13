"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  RotateCcw,
  UploadCloud,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import type { Receipt } from "@/types/database";

type QueueItemStatus = "queued" | "uploading" | "extracting" | "done" | "error";

interface UploadQueueItem {
  localId: string;
  file: File;
  previewUrl: string | null;
  progress: number;
  status: QueueItemStatus;
  error?: string;
  receipt?: Receipt;
}

interface ReceiptUploaderProps {
  geminiConfigured: boolean;
  onUploadComplete: () => void;
}

export function ReceiptUploader({
  geminiConfigured,
  onUploadComplete,
}: ReceiptUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const previewUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const uploadSingleFile = useCallback(
    (item: UploadQueueItem) => {
      setQueue((prev) =>
        prev.map((q) =>
          q.localId === item.localId
            ? { ...q, status: "uploading", progress: 0, error: undefined }
            : q
        )
      );

      const formData = new FormData();
      formData.append("files", item.file);

      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/receipts");

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const pct = Math.round((event.loaded / event.total) * 100);
          setQueue((prev) =>
            prev.map((q) =>
              q.localId === item.localId
                ? {
                    ...q,
                    progress: pct,
                    status: pct >= 100 ? "extracting" : "uploading",
                  }
                : q
            )
          );
        }
      };

      xhr.onload = () => {
        try {
          const payload = JSON.parse(xhr.responseText);
          const result = payload.results?.[0];
          if (xhr.status >= 200 && xhr.status < 300 && result?.ok) {
            setQueue((prev) =>
              prev.map((q) =>
                q.localId === item.localId
                  ? {
                      ...q,
                      progress: 100,
                      status: "done",
                      receipt: result.receipt,
                    }
                  : q
              )
            );
            onUploadComplete();
          } else {
            setQueue((prev) =>
              prev.map((q) =>
                q.localId === item.localId
                  ? {
                      ...q,
                      status: "error",
                      error:
                        result?.error ||
                        payload.error ||
                        "Upload or extraction failed.",
                    }
                  : q
              )
            );
          }
        } catch {
          setQueue((prev) =>
            prev.map((q) =>
              q.localId === item.localId
                ? {
                    ...q,
                    status: "error",
                    error: "Unexpected server response.",
                  }
                : q
            )
          );
        }
      };

      xhr.onerror = () => {
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === item.localId
              ? {
                  ...q,
                  status: "error",
                  error: "Network error during upload.",
                }
              : q
          )
        );
      };

      xhr.send(formData);
    },
    [onUploadComplete]
  );

  const enqueueFiles = useCallback(
    (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const newItems: UploadQueueItem[] = files.map((file) => {
        const isImage = file.type.startsWith("image/");
        const previewUrl = isImage ? URL.createObjectURL(file) : null;
        if (previewUrl) previewUrlsRef.current.push(previewUrl);
        return {
          localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          file,
          previewUrl,
          progress: 0,
          status: "queued",
        };
      });

      setQueue((prev) => [...newItems, ...prev]);
      newItems.forEach((item) => uploadSingleFile(item));
    },
    [uploadSingleFile]
  );

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) {
      enqueueFiles(e.dataTransfer.files);
    }
  }

  function removeQueueItem(localId: string) {
    setQueue((prev) => prev.filter((item) => item.localId !== localId));
  }

  return (
    <div className="space-y-4">
      {!geminiConfigured && (
        <Alert variant="warning">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>GEMINI_API_KEY not configured yet</AlertTitle>
          <AlertDescription>
            Files will still upload securely and capture OCR text, but AI
            extraction requires setting <code>GEMINI_API_KEY</code> in{" "}
            <code>.env.local</code>. You can click <strong>Retry</strong> on any
            receipt after adding the key.
          </AlertDescription>
        </Alert>
      )}

      <Card
        className={cn(
          "border-2 border-dashed transition-all duration-150",
          dragging
            ? "border-blue-400 bg-[#eff6ff]/60"
            : "border-zinc-200 hover:border-zinc-300 bg-white"
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <CardContent className="flex flex-col items-center justify-center py-10 px-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#dbeafe] bg-[#eff6ff] text-[#1d4ed8]">
            <UploadCloud className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-zinc-900">
            Drop receipts here, or browse multiple files
          </h2>
          <p className="mt-1.5 text-xs text-zinc-500 max-w-md">
            Supports JPG, JPEG, PNG, WEBP screenshots, and PDF invoices up to 15
            MB each. Originals are stored privately and extracted with OCR +
            Gemini JSON.
          </p>

          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.pdf"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) {
                enqueueFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />

          <div className="mt-5 flex items-center gap-3">
            <Button
              type="button"
              size="sm"
              onClick={() => inputRef.current?.click()}
            >
              Select receipt files
            </Button>
          </div>
        </CardContent>
      </Card>

      {queue.length > 0 && (
        <Card>
          <CardContent className="p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-zinc-700">
                Upload Queue ({queue.length})
              </p>
              <button
                type="button"
                onClick={() => setQueue([])}
                className="text-xs text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                Clear finished
              </button>
            </div>

            <div className="space-y-2">
              {queue.map((item) => (
                <div
                  key={item.localId}
                  className="flex items-center gap-3 rounded-xl border border-zinc-200/80 bg-[#fcfcfd] p-3"
                >
                  {item.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.previewUrl}
                      alt={item.file.name}
                      className="h-10 w-10 rounded-lg object-cover border border-zinc-200 shrink-0"
                    />
                  ) : (
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#ede9fe] bg-[#f5f3ff] text-[#6d28d9] shrink-0">
                      <FileText className="h-4 w-4" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-medium text-zinc-900">
                        {item.file.name}
                      </p>
                      <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                        {(item.file.size / 1024).toFixed(0)} KB
                      </span>
                    </div>

                    {(item.status === "uploading" ||
                      item.status === "extracting") && (
                      <div className="mt-1.5 space-y-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
                          <div
                            className="h-full bg-blue-500 transition-all duration-200"
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                        <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                          <Loader2 className="h-3 w-3 animate-spin text-blue-600" />
                          {item.status === "uploading"
                            ? `Uploading (${item.progress}%)...`
                            : "Running OCR & Gemini structured extraction..."}
                        </p>
                      </div>
                    )}

                    {item.status === "done" && (
                      <p className="mt-1 flex items-center gap-1.5 text-[11px] text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {item.receipt?.status === "failed"
                          ? "Stored (AI extraction failed — check receipt warnings)"
                          : item.receipt?.merchant_name
                            ? `Extracted: ${item.receipt.merchant_name}`
                            : "Uploaded & processed"}
                      </p>
                    )}

                    {item.status === "error" && (
                      <p className="mt-1 text-[11px] text-red-600">
                        {item.error}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {item.status === "error" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => uploadSingleFile(item)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Retry
                      </Button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeQueueItem(item.localId)}
                      className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
                      aria-label="Dismiss"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
