import { useEffect, useState } from "react";
import { X, Download, Loader2, FileText } from "lucide-react";
import { fetchResumeFile, fetchResumeText, fetchJdFile, fetchJdText } from "../api.js";

/**
 * Right-hand side panel that previews a resume or the JD and offers a download.
 *
 *  - "Preview": the original PDF rendered by the browser (when the server still has the file)
 *  - "Text":    the extracted text (resumes are shown with contact details masked as XXX)
 *  - Download:  the original file, or the extracted text as .txt if the file is gone
 *
 * The parent renders it with key={kind + id}, so switching document remounts it.
 */
export default function PreviewPanel({ target, onClose, offsetRight = 0 }) {
  const isJd = target.kind === "jd";

  const [tab, setTab] = useState("preview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState(null); // { blob, contentType, url }

  useEffect(() => {
    let cancelled = false;
    let objectUrl = null;

    (async () => {
      try {
        const [fileResult, textResult] = await Promise.all([
          (isJd ? fetchJdFile() : fetchResumeFile(target.id)).catch(() => null),
          (isJd ? fetchJdText() : fetchResumeText(target.id)).catch(() => null),
        ]);

        if (cancelled) return;

        if (fileResult) {
          objectUrl = URL.createObjectURL(fileResult.blob);
          setFile({ ...fileResult, url: objectUrl });
        }
        if (textResult) setText(textResult.text || "");
        if (!fileResult && !textResult) setError("This document is no longer available.");
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load the document.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const canRenderPdf = Boolean(file && file.contentType.includes("pdf"));
  const activeTab = canRenderPdf ? tab : "text";

  const handleDownload = () => {
    let blob;
    let filename;

    if (file) {
      blob = file.blob;
      filename = target.name;
    } else {
      blob = new Blob([text], { type: "text/plain" });
      filename = `${target.name.replace(/\.[^.]+$/, "")}.txt`;
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <aside
      className="fixed top-0 h-full w-[min(560px,94vw)] bg-white border-l border-slate-200 shadow-2xl z-40 flex flex-col"
      style={{ right: offsetRight }}
      aria-label={isJd ? "Job description preview" : "Resume preview"}
    >
      <div className="flex items-center gap-3 px-5 py-4 border-b border-slate-200">
        <div className="w-8 h-8 rounded-lg bg-indigo-50 flex items-center justify-center flex-shrink-0">
          <FileText size={16} className="text-indigo-500" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs uppercase tracking-wide text-slate-400">
            {isJd ? "Job description" : "Resume"}
          </p>
          <p className="font-semibold text-slate-900 truncate" title={target.name}>
            {target.name}
          </p>
        </div>
        <button
          onClick={handleDownload}
          disabled={loading || (!file && !text)}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-700 disabled:opacity-30"
          title={file ? "Download the original file" : "Download the extracted text"}
        >
          <Download size={13} />
          Download
        </button>
        <button
          onClick={onClose}
          className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg"
          aria-label="Close preview"
        >
          <X size={16} />
        </button>
      </div>

      <div className="flex gap-1 px-5 pt-3 border-b border-slate-100">
        {[
          ["preview", "Preview", canRenderPdf],
          ["text", "Text", true],
        ].map(([id, label, enabled]) => (
          <button
            key={id}
            disabled={!enabled}
            onClick={() => setTab(id)}
            className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              activeTab === id
                ? "border-indigo-500 text-indigo-600"
                : "border-transparent text-slate-400 hover:text-slate-700 disabled:opacity-30 disabled:hover:text-slate-400"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-hidden">
        {loading ? (
          <div className="h-full flex items-center justify-center text-slate-400 text-sm gap-2">
            <Loader2 size={16} className="animate-spin" /> Loading…
          </div>
        ) : error ? (
          <p className="p-6 text-sm text-rose-600">{error}</p>
        ) : activeTab === "preview" ? (
          <iframe
            title={`Preview of ${target.name}`}
            src={file.url}
            className="w-full h-full border-0"
          />
        ) : (
          <div className="h-full overflow-y-auto p-5">
            {!file && (
              <p className="mb-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                The original file is no longer on the server (it was restarted or reset), so
                the extracted text is shown instead.
              </p>
            )}
            {!isJd && (
              <p className="mb-3 text-xs text-slate-400">
                Contact details are masked as XXX in this text.
              </p>
            )}
            <pre className="whitespace-pre-wrap break-words text-sm text-slate-700 font-sans leading-relaxed">
              {text || "No text available."}
            </pre>
          </div>
        )}
      </div>
    </aside>
  );
}